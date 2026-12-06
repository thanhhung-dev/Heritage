# Kế hoạch cache câu trả lời AI — MVP HeritageGraph

Mục tiêu là giảm xử lý lặp cho câu hỏi kiến thức công khai trong tour, không làm sai ngữ cảnh hoặc trộn lịch sử giữa khách. Người dùng đã chốt cache **1 giờ cố định, không gia hạn theo lượt hỏi**. Store Redis và pipeline bước 1–2 đã có; **bước 3 đã bổ sung và chạy kiểm thử cục bộ, chưa nghiệm thu đầy đủ trên stack thật**. Chưa bật runtime.

Ngày lập: 30/11/2026. Nguồn quyết định: [phiên vấn đáp](https://ampcode.com/threads/T-01a22d5c-47aa-7791-83f5-f615dbb221d7). Tài liệu liên quan: [lưu/khôi phục và bộ nhớ hội thoại](chat-conversation-mvp.md).

**Trạng thái cập nhật 01/12/2026 sau kiểm chứng Redis thật:** 9/9 nhóm kiểm chứng trên Redis container riêng qua, đã dọn container và xác minh cổng thử đóng. Lượt trước có 23/23 test cache qua; hồi quy targeted mở rộng 41 test có 38 qua, 2 fail + 1 error trùng ba lỗi tour baseline. Coverage lượt trước có branch: store 98%, service tour 81%, gộp hai module 85%; không phải toàn backend và lượt đo vẫn có test lỗi. Đợt Redis này chỉ cập nhật tài liệu, không sửa production code hoặc test giữ lại. Chưa bật answer cache của ứng dụng, chưa chạy migration, model, toàn bộ Compose, cài dependency, commit/push/deploy. Danh mục công khai/revision vận hành và nghiệm thu đầy đủ bước 3 vẫn còn thiếu.

**Trạng thái Git quan sát cuối đợt:** checkout được commit/merge từ bên ngoài trong lúc agent làm việc; source cache đã nằm trong [commit triển khai](https://github.com/thanhhung-dev/Heritage/commit/2b1a357) và `origin/develop`. Test bước 3 tại `test_tour_context.py`, `test_chat_conversation.py` và cập nhật tài liệu này vẫn chưa commit. Có code trên remote không chứng minh cache đã được bật hoặc deploy; đợt này không xác minh trạng thái production.

## 1. Quyết định đã chốt và phần cần duyệt

| Nội dung | Trạng thái và hành vi |
| --- | --- |
| Thời hạn cache | Đã chốt: 3.600 giây, tính từ lần lưu thành công của entry đó. |
| Gia hạn khi đọc | Đã chốt: không gia hạn, không ghi lại entry để giữ sống kết quả. |
| Hết hạn | Đã chốt: không dùng entry cũ; lượt hỏi tiếp theo xử lý lại và có thể tạo entry mới. |
| Quan hệ với lịch sử | Cache độc lập với lịch sử; hết hạn cache không xóa tin nhắn. Không đổi chính sách khách 7 ngày. |
| Nơi lưu | Store Redis độc lập, không thêm bảng DB hoặc dịch vụ vận hành. Đã kiểm chứng với Redis thử nghiệm riêng; không suy ra production đã bật cache. |
| Phạm vi MVP | Đã nối: chat tour có ngữ cảnh đã được backend xác minh, không có lịch sử, câu hỏi công khai đã duyệt; không cache mọi câu hỏi tự do. Danh mục thật chưa có dữ liệu. |
| Vị trí cache | Đã nối: sau khi lấy và dựng evidence hiện tại, trước inference tạo câu trả lời chính. Không bỏ qua retrieval. |
| Cách khớp | Đã nối: exact-match sau chuẩn hóa Unicode NFC và khoảng trắng; giữ hoa/thường, dấu và dấu câu. Chưa semantic cache. |
| Gợi ý hỏi tiếp | Đã nối: cache hit trả `follow_up_questions=[]`, không lấy gợi ý của người trước và không gọi planner để bù. Cache miss giữ hành vi hiện tại. |

Ví dụ hạn cố định: lưu thành công lúc 09:00 thì hết hạn lúc 10:00. Khách B hỏi lúc 09:15 và C hỏi lúc 09:59 không đổi mốc đó. Sau 10:00, một kết quả mới được tạo và lưu thành công lúc 10:05 sẽ có hạn riêng đến 11:05.

Một entry có thể biến mất sớm do Redis eviction/restart/lỗi hoặc bị vô hiệu hóa. Vì vậy, 1 giờ là thời gian tối đa tái sử dụng entry, không phải cam kết entry luôn tồn tại đủ 1 giờ. Hết TTL là không còn được phục vụ, không phải cam kết xóa pháp y khỏi mọi backup/AOF ngay tại thời điểm đó.

## 2. Hiện trạng đã đối chiếu từ source

| File | Quan sát và ý nghĩa đối với kế hoạch |
| --- | --- |
| `apps/backend/api/chat.py` | Router legacy có JSON và SSE; nhánh có `active_area_id` gọi `answer_in_area`. Không đặt cache riêng tại HTTP adapter. |
| `apps/backend/api/public/chat/router.py` | Router refactored cũng gọi cùng `answer_in_area` cho tour; provider/repository khác legacy. Cần kiểm tra cả hai đường khi triển khai. |
| `apps/backend/api/conversations.py` | Mount route lưu hội thoại, đưa lịch sử vào pipeline và xác minh ngữ cảnh tour. Cache không được đứng trước auth/ownership/context validation. |
| `apps/backend/services/conversations.py` | Tài khoản lấy lịch sử phía server; tạo ID tin nhắn/citation và commit trước khi trả kết quả. Phải giữ nguyên trên cache hit. |
| `apps/backend/services/tour_chat.py` | Sở hữu retrieval theo area, web fallback, lắp context, inference, Answer Gate và planner gợi ý. Đây là điểm tích hợp chung nhỏ nhất cho cache tour. |
| `apps/backend/services/tour_guide.py` | `resolve_tour_context` xác minh cảnh/di sản published, mode, highlight và mapping passage. `GUIDE_STORIES` đang là dictionary rỗng trong source khảo sát. |
| `apps/backend/services/passages.py`, `apps/backend/ai/retrieval/passages.py` | Có hai implementation retrieval; không thấy answer cache trong luồng này. Cache đặt phía service tour để tránh sửa cả hai repository. |
| `apps/backend/services/web_research.py` | Có cache evidence web trong bộ nhớ process, TTL 3.600 giây, giới hạn 128 entry. Đây không phải answer cache Redis; không sửa TTL/logic cache này trong task. |
| `apps/backend/services/context_store.py` | Redis lưu snapshot lịch sử giới hạn trong 24 giờ và hàng đợi context; có timeout kết nối/đọc và fallback. Không dùng namespace/hàng đợi này cho answer cache. |
| `apps/backend/requirements.txt`, `requirements.docker.txt`, `docker-compose.yml` | Repo đã khai báo Redis dependency/service. Compose cấu hình `maxmemory 128mb`, `volatile-lru`, AOF; answer cache sẽ chia sẻ dung lượng với snapshot. Đây là cấu hình source, chưa phải bằng chứng runtime. |
| `apps/backend/api/public/chat/schemas.py` | Response cho phép gợi ý rỗng; `TourReplyContext.passage_links` bị loại khỏi JSON. Khi fingerprint phải lấy mapping xác minh trực tiếp từ thuộc tính, không giả định `model_dump()` có trường này. |

Không suy luận rằng các câu hỏi phổ biến đang chiếm phần lớn traffic: chưa có số đo tần suất, cache hit rate hoặc latency thật. Chưa kiểm tra dịch vụ nào đang chạy hay môi trường deploy đang dùng router nào.

## 3. Giữ retrieval, chỉ tái sử dụng phần trả lời đủ điều kiện

### Lý do không trả ngay từ cache trước retrieval

MVP chưa có revision chung đã được kiểm chứng cho mọi lần đổi corpus, mapping highlight, prompt và model. Nếu chỉ khóa theo câu hỏi/tour rồi trả ngay, cache có thể đưa ra citation đã bị xóa hoặc câu trả lời dựa trên nội dung vừa thay đổi.

Đề xuất nhỏ hơn là vẫn lấy evidence theo pipeline hiện hành, dựng đúng context, rồi fingerprint nội dung thực sự được dùng. Nếu nguồn hoặc context đổi, cache key đổi và hệ thống tạo câu trả lời mới. Không thêm invalidation pipeline toàn hệ thống và không thay retrieval strategy.

**Giới hạn:** cache hit vẫn mất thời gian auth, DB/context validation, embedding, OpenSearch và GraphRAG nếu đang bật. Nhánh web research có thể vẫn gọi model đánh giá nguồn trước điểm tra cache. Không gọi kết quả này là “không gọi LLM lần nào” hay “bỏ toàn bộ RAG”. Phần được bỏ qua là inference trả lời chính và planner gợi ý sau đó.

### Điều kiện đọc và ghi cache dùng chung

Chỉ xét cache khi đồng thời thỏa các điều kiện sau:

- Có `heritage_id`, area chuẩn và `tour_context`; `reply_context` đã được backend xác minh. Request thiếu snapshot xác minh chạy bình thường, không suy đoán từ nhãn client.
- Lịch sử thực sự đưa vào pipeline rỗng. Với tài khoản, dùng lịch sử server đã nạp, không chỉ kiểm tra client có gửi `conversation_context` hay không. Khi summary được triển khai sau này, có summary cũng phải bypass cho đến khi thiết kế lại khóa.
- Câu hỏi thuộc tập câu hỏi kiến thức công khai đã duyệt. Không phải xã giao, nhắc lại hội thoại, yêu cầu cá nhân hóa hoặc câu phụ thuộc “ý vừa rồi”.
- Có evidence nội bộ hợp lệ trong area hiện tại; story nếu có phải đủ các nguồn bắt buộc. Không dùng answer cache khi có evidence web bổ sung hoặc khi web research không khả dụng do lỗi. Không biến kết quả tạm thiếu nguồn thành câu trả lời dùng chung.
- Phần sinh đáp án vẫn chỉ dùng evidence công khai và ngữ cảnh tour đã xác minh. Nếu sau này thêm dữ liệu theo quyền tài khoản, phải bypass hoặc thiết kế lại phân vùng quyền trước khi bật cache ở nhánh đó.
- Khi ghi, kết quả cuối cùng là `answered`, có nội dung và citation hợp lệ, qua Answer Gate, không bị cắt, không lỗi hoặc development mock.

**Cổng duyệt nội dung công khai:** lịch sử rỗng không chứng minh câu hỏi không chứa dữ liệu riêng; hash câu hỏi cũng không ẩn danh phần đáp án. Không dựa riêng vào regex tìm tên/email hoặc một model phân loại để cam kết không rò rỉ dữ liệu.

MVP đã nối cổng duyệt câu hỏi bằng `GuideStory.question` cùng scope và nguồn đã duyệt. Người dùng duyệt hướng kỹ thuật và bước nối pipeline, chưa cung cấp nội dung danh mục thật. `GUIDE_STORIES` hiện rỗng nên phải có nội dung thật được duyệt trước khi nghiệm thu cache hit trên sản phẩm; không tự bịa story/source ID hoặc mở cache toàn bộ free-form để tăng hit rate. Khi chưa có danh mục phù hợp, cache tắt/bypass và chat vẫn hoạt động như cũ.

Không cần đợi câu hỏi đạt N lần mới cache: câu hỏi đủ điều kiện có thể tạo entry ngay lần đầu; các lần sau trong hạn mới hưởng lợi. Đếm tần suất chỉ để đánh giá hiệu quả, chưa cần bảng thống kê hay job warm-up.

## 4. Khóa cache và dữ liệu lưu tối thiểu

### Khóa phân biệt đúng ngữ cảnh, nguồn và phiên bản inference

Namespace đề xuất: `heritage:ai:answer:v1:<digest>`. Digest được tính từ bản serialize ổn định có các thành phần:

1. Revision schema/cache policy và revision inference do backend quản lý; môi trường/corpus namespace để không dùng chéo staging/production hoặc hai backend khác cấu hình cùng Redis.
2. Câu hỏi chuẩn hóa NFC/khoảng trắng, ngôn ngữ tiếng Việt của MVP, lựa chọn `use_rag` nếu ảnh hưởng hành vi.
3. `heritage_id`, area chuẩn và snapshot server: scene ID/key/title, mode, highlight ID/title, story ID và mapping `passage_links` đầy đủ. Danh mục story được dùng cũng thuộc fingerprint khi ảnh hưởng chính sách kiểm tra nguồn.
4. Ngữ cảnh thật sự ảnh hưởng đáp án: narration/completed stories và `viewing_context`, cùng chuỗi context cuối cùng đưa vào inference. Không chỉ hash scene ID mà bỏ nhãn/nội dung đã đổi.
5. Evidence theo thứ tự được chọn: ID, text và metadata ổn định liên quan nguồn/phạm vi; graph context đã được chấp nhận. Không dùng riêng passage ID làm đại diện cho nội dung.

Không sort lại evidence/graph list nếu thứ tự đó đi vào prompt. Sort key của dictionary để tránh miss do thứ tự serialize; không dùng score tìm kiếm biến động làm danh tính nếu score không tham gia prompt/gate. Sources trả cho lượt hiện tại được dựng lại từ evidence hiện tại.

Không đặt account ID, token, conversation ID hoặc message ID vào khóa dùng chung. Việc bỏ account ID chỉ an toàn trong phạm vi câu hỏi/nguồn công khai đã giới hạn ở mục 3. Không ghi câu hỏi thô vào Redis key/log; digest cũng không phải cơ chế chống đoán nội dung.

### Payload không chứa lịch sử hoặc kết quả của transaction người khác

Chỉ lưu schema revision, phần đáp án đã qua kiểm tra và danh sách source ID đã trích. Nếu cần timestamp chẩn đoán thì chỉ lưu metadata kỹ thuật, không dùng nó để gia hạn.

Không lưu toàn bộ HTTP/SSE response, raw output chưa kiểm tra của model, token usage của người trước, history/summary, email/tên tài khoản, conversation/message/citation UUID, `reply_context` hoặc gợi ý hỏi tiếp.

Cache hit phải validate payload, đối chiếu source ID với evidence hiện tại và chạy lại các điều kiện gate cần thiết. Dựng `sources` và `reply_context` từ lượt hiện tại. Payload lỗi/không qua gate là miss, xử lý bình thường; không trả lỗi cache cho người dùng và không lặp gọi model vô hạn.

### Hết hạn và ghi đồng thời

- Ghi entry mới bằng thao tác Redis atomic có TTL 3.600 giây và chỉ ghi khi key chưa tồn tại, tương đương `SET ... NX EX 3600`.
- Cache hit chỉ đọc; không dùng `GETEX`, `EXPIRE`, touch hoặc ghi lại cùng nội dung. Không có sliding TTL, refresh-ahead hay phục vụ stale trong MVP.
- Nếu hai request cùng miss, cả hai có thể phải suy luận. Chỉ lần ghi thắng tạo entry; lần ghi thua không ghi đè hoặc kéo dài hạn của entry thắng.
- Entry hết hạn có thể được tạo mới bằng kết quả hợp lệ mới. Không ghi lại bản cache vừa đọc thành một entry mới để làm sống lại dữ liệu cũ.
- Không mở task cache nền sau khi request đã hủy. Việc Redis đã nhận lệnh ghi ngay trước cancellation có thể để lại entry công khai hợp lệ; điều này không được tạo lịch sử hay trả thành công giả cho request đã hủy.

MVP không thêm distributed single-flight/lock cho mọi câu hỏi. Vì vậy, không cam kết một burst cold-cache chỉ gọi model một lần. Nếu số đo cho thấy stampede là vấn đề chính thì trình riêng phương án coalescing, timeout và giải phóng lock; không làm cache lock ảnh hưởng thứ tự gửi hội thoại.

## 5. Đường chạy, Redis lỗi và lưu hội thoại

1. Giữ auth, ownership, xác minh current conversation và context như hiện tại. Lịch sử tài khoản được đọc trước khi quyết định cache eligibility.
2. Chạy retrieval, lọc scope, web policy và lắp evidence/context theo logic hiện tại. Lỗi nguồn giữ nguyên hành vi hiện tại; không dùng cache cũ để che lỗi kho tư liệu.
3. Nếu không đủ điều kiện cache, tiếp tục pipeline hiện tại hoàn toàn. Nếu đủ, tạo fingerprint và đọc Redis với thời gian chờ hữu hạn trong deadline chat chung.
4. Hit hợp lệ: không gọi inference chính/planner; kiểm tra lại gate, dựng response theo lượt hiện tại và gợi ý rỗng. Không phát status `synthesizing` nếu không thực sự tổng hợp bằng model.
5. Miss/lỗi Redis/payload không hợp lệ: inference và Answer Gate như hiện tại. Kết quả không đủ điều kiện tuyệt đối không được cache.
6. Lưu phần đáp án công khai hợp lệ bằng thao tác atomic; lỗi ghi cache không được làm mất một đáp án hợp lệ. Không retry Redis kéo dài request hoặc vượt `CHAT_TIMEOUT_SECONDS`.
7. Với tài khoản, `ConversationService` vẫn tạo ID mới cho hai tin nhắn/citation và commit trước SSE result. Cache hit không bỏ bước lưu DB. Với khách, frontend vẫn lưu tin nhắn của mình theo cơ chế hiện tại.

Đáp án công khai được cache ở service trước transaction lưu hội thoại kết thúc. Nếu commit DB thất bại sau đó, entry đáp án công khai có thể vẫn tồn tại; đây không phải bằng chứng đã lưu lịch sử thành công. Request đó vẫn lỗi/rollback, không trả IDs/result thành công. Không thêm transaction hai pha giữa Redis và PostgreSQL chỉ để buộc cache mất theo rollback.

Tái sử dụng cách cấu hình Redis hiện có, nhưng không biến `RedisContextStore` thành store nhiều trách nhiệm hoặc gọi vào `_client` private của nó. Module answer cache có client/timeout/lifecycle nhỏ riêng; chỉ dùng lại parser cấu hình Redis công khai khi phù hợp. Không thêm helper dùng một lần hoặc pool abstraction chung nếu chưa cần.

Đề xuất timeout Redis cùng cỡ cơ chế context hiện có: connect/read tối đa 0,2 giây mỗi loại và không tự retry. Tổng thời gian cache vẫn bị deadline chat hiện tại khống chế; kiểm thử đường Redis chậm thay vì suy luận 0,2 giây là giới hạn tổng của cả request.

Cache outage nên được bypass ngắn hạn theo pattern context hiện có để tránh mọi request đều đợi lỗi. Tắt tính năng phải bỏ toàn bộ đường đọc/ghi answer cache, không tắt cache context và không flush Redis.

## 6. Invalidation không kéo dài TTL

| Thay đổi | Hành vi đề xuất |
| --- | --- |
| Evidence được chọn đổi text/ID/thứ tự hoặc nguồn bị loại | Context/fingerprint đổi hoặc không còn đủ evidence; không dùng entry trước. |
| Mapping highlight, scene title, mode, story hoặc ngữ cảnh ảnh hưởng prompt đổi | Snapshot/fingerprint đổi; không dùng entry trước. |
| Prompt/model/schema/generation policy đổi | Tăng revision inference/cache và reload backend theo quy trình phát hành; mọi worker cùng cấu hình phải dùng đúng revision. |
| Model bị thay nóng nhưng backend không biết | Chưa thể bảo đảm invalidation; không bật shared cache trong chế độ này nếu chưa có revision đáng tin cậy. Tên model/URL cố định không đủ chứng minh weights không đổi. |
| Nội dung chỉ vừa cập nhật trong DB/index nhưng chưa được retrieval nhìn thấy | Cache phản ánh view nguồn mà pipeline đang thấy; không cam kết nhất quán mạnh hơn refresh/indexing hiện tại. |
| Cần ngừng dùng cache khẩn cấp | Tắt feature flag hoặc đổi revision namespace sau phê duyệt vận hành; không `FLUSHALL`, không đụng lịch sử. |

Đã bổ sung parser `ANSWER_CACHE_ENABLED` mặc định false và `ANSWER_CACHE_REVISION` là revision phát hành không bí mật. Cấu hình sai bị bỏ qua kèm log mã kỹ thuật; chưa cấu hình Redis thì không tạo store. Parser không làm app ngừng khởi động. TTL 3.600 giây là hằng số của MVP, không mở cấu hình thay đổi tùy ý. Bước 2 đã gắn factory vào lifespan của router chat: giữ store theo ứng dụng, đóng client khi shutdown, không tạo pool mỗi request. Không thay đổi biến môi trường runtime; nếu thiếu cấu hình hợp lệ thì không có store để đọc/ghi.

Đổi revision không xóa ngay entry cũ; entry không còn được tra và tự hết hạn theo TTL cũ. Không sửa biến môi trường đang chạy, Compose hoặc hạ tầng trong bước viết code nếu chưa được duyệt riêng.

## 7. Kế hoạch triển khai theo thứ tự

### Bước 0 — Duyệt contract và điều kiện kích hoạt

- [x] Khảo sát các đường tour, Redis và giới hạn response từ source; ghi kế hoạch này.
- [x] Ghi nhận TTL cố định 1 giờ đã được người dùng chốt.
- [x] Người dùng duyệt hướng kỹ thuật, store Redis trước, sau đó duyệt tiếp bước 2 nối pipeline; chưa cho phép bật runtime hoặc chạy migration.
- [ ] Duyệt tập câu hỏi công khai đủ điều kiện; xác định ai cung cấp/duyệt câu hỏi và mapping nguồn thật. Danh mục hiện rỗng là điều kiện chưa đủ để bật tính năng, không phải lỗi để tự điền dữ kiện lịch sử.
- [ ] Đối chiếu cách phát hành model/prompt để chốt revision tin cậy. Không có revision thì giữ cache tắt.

**Đầu ra:** contract nội bộ và bộ fixture kiểm thử công khai được duyệt. Không cần đổi REST/OpenAPI schema, DB schema hoặc frontend.

### Bước 1 — Store Redis độc lập, TTL không trượt

- [x] Thêm `apps/backend/integrations/answer_cache.py` sở hữu key/payload, đọc/ghi Redis hữu hạn và fail-open; không nhét vào context worker.
- [x] Bổ sung parsing enable/revision tại `apps/backend/shared/common/config.py` theo pattern sẵn có; không sửa bản cấu hình legacy.
- [x] Thêm và chạy `apps/backend/tests/test_answer_cache.py`: TTL biên, đọc nhiều lần, concurrent write không gia hạn, JSON/schema lỗi, config thiếu và Redis lỗi, dùng fake clock/Redis giả lập.

**Đầu ra bước 1:** store độc lập; thời điểm hoàn thành bước 1 chưa có caller. Bước 2 bên dưới đã nối caller và lifecycle, vẫn không bật env ngoài test hoặc cài thêm dependency.

**Chi tiết thực thi và kiểm chứng ngày 30/11/2026:**

- `CachedAnswer` chỉ nhận `version=1`, đáp án không rỗng và 1–8 source ID, mỗi ID tối đa 200 ký tự; từ chối field thừa như history hoặc conversation ID. Payload lưu/đọc giới hạn 64 KiB theo UTF-8, không chỉ đếm ký tự; đây là trần an toàn có dư địa so với output budget hiện tại, không tăng giới hạn generation. Giới hạn này không phải kiểm chứng tính công khai hoặc citation đúng: các gate đó vẫn thuộc bước 2.
- `RedisAnswerStore.load/save` nhận fingerprint JSON do caller cung cấp. Store serialize ổn định và hash cùng revision; chưa tự dựng snapshot tour, chuẩn hóa câu hỏi hoặc quyết định eligibility thay cho pipeline. Đổi revision/nội dung fingerprint tạo khóa khác; không sắp xếp lại list evidence.
- Ghi atomic `SET NX EX 3600`; load chỉ `GET`. Kiểm thử đọc ở giây 3.599 và đúng giây 3.600, ghi trễ không overwrite/gia hạn và entry mới sau expiry có TTL riêng. Kiểm thử hai writer bằng Redis giả lập; chưa coi đó là bằng chứng concurrency của Redis server thật.
- Read/write/close đều có timeout tổng cho thao tác bất đồng bộ 0,2 giây, thêm socket connect/read timeout 0,2 giây và Redis retry bằng 0. Lỗi Redis kích hoạt bypass 5 giây theo từng store, sau đó có thể phục hồi. Cancellation từ request vẫn được truyền ra, không bị biến thành cache miss/thành công.
- Factory chỉ tạo client lazy khi enable/revision/Redis config hợp lệ; không connect lúc khởi tạo. Caller giữ một store theo lifecycle ứng dụng và gọi `aclose()` lúc kết thúc, không tạo pool mới mỗi lượt chat. Hook này được bổ sung ở bước 2.
- Test đọc cả Redis response dạng chuỗi và bytes; payload sai JSON/version/schema, quá lớn hoặc Unicode lỗi được coi là miss. Log không in nội dung exception có thể chứa câu hỏi/credential.
- 10/10 test qua. Đã thực hiện RED vì thiếu implementation, rồi GREEN; kiểm tra bytes response cũng đã tái hiện lỗi trước khi sửa. Ruff kiểm tra ba file Python liên quan qua; diff không có lỗi whitespace.
- Coverage có branch: **98% của riêng `apps/backend/services/answer_cache.py`**, không phải toàn backend. Log kiểm thử và coverage tại `.amp/in/artifacts/answer-cache-store-tests.log` và `answer-cache-store-coverage.log`; log RED giữ riêng cùng thư mục.
- Môi trường kiểm thử: Python 3.12, dùng wheel có sẵn với **pydantic 2.13.5** và **redis 8.1.0** đúng pin dự án; không cài/nâng dependency. Đã dựng/đóng client Redis thật nhưng không gửi request mạng. TTL/lỗi/concurrency đang kiểm tra bằng giả lập, chưa chạy Redis server hoặc kiểm thử UI/API/model thật.

### Bước 2 — Nối vào service tour, giữ Answer Gate

- [x] Tại `apps/backend/services/tour_chat.py`, dùng gate chung cho nội dung/citation của hit và miss; không đổi retrieval hoặc nới Answer Gate.
- [x] Dùng snapshot server và context/evidence thực tế để tạo khóa; eligibility kiểm tra lịch sử thật và danh mục `GuideStory.question` đúng scope.
- [x] Cache miss giữ nguyên inference/retry hiện có, rồi mới ghi kết quả hợp lệ. Hit không gọi inference chính/planner và không lấy metadata của phiên cũ.
- [x] Giữ nguyên HTTP/SSE schema và luồng lưu tin nhắn. Sửa hai router để quản lý lifespan/truyền store, và `api/conversations.py` để chuyển store qua adapter có lịch sử server; không đổi `ConversationService`.
- [x] Log kỹ thuật hit/miss/rejected, bypass theo lý do hữu hạn, thời gian lookup/write; lỗi Redis do store log. Không log query/history/raw answer hoặc digest làm nhãn metric.

**Đầu ra đã kiểm tra bằng fixture:** câu hỏi công khai đủ điều kiện tái sử dụng được đáp án, nhưng mỗi tài khoản vẫn có lịch sử và IDs riêng. Không thêm câu hỏi/lịch sử thật vào catalog, không bật cache cho người dùng.

**Chi tiết thực thi và kiểm chứng 01/12/2026:**

- Fingerprint chứa câu hỏi NFC/khoảng trắng, heritage/area, snapshot server, `passage_links` lấy trực tiếp, story công khai cùng nguồn bắt buộc, scene/narration/completed stories, context cuối, accepted graph và evidence có thứ tự. Metadata nguồn trừ `score` tham gia khóa; nguồn trả về được dựng từ evidence hiện tại, nên score mới vẫn được trả dù cache hit.
- Bypass khi có lịch sử thực trong pipeline, thiếu snapshot xác minh, câu hỏi ngoài danh mục, thiếu evidence/nguồn bắt buộc, có web evidence, hoặc research không phải `disabled`/`not_needed`. Bỏ qua cả trường hợp đã tra web nhưng không tìm thấy nguồn. Development fallback nằm ngoài nhánh ghi cache; không cache kết quả fallback.
- Hit phải có mọi source ID thuộc evidence hiện tại, đủ nguồn của story công khai và qua cùng gate định dạng/citation hiện có. Payload bị từ chối trở thành miss; không tự xóa/overwrite entry hoặc gia hạn. Gate này không phải bộ kiểm chứng ngữ nghĩa mọi câu lịch sử; không nâng cam kết chất lượng vượt pipeline hiện tại.
- Hai router dùng `answer_cache_lifespan`; store chỉ được tạo khi cấu hình opt-in hợp lệ, đóng bằng `aclose()` lúc kết thúc. JSON/SSE truyền cùng store tới tour service, kể cả adapter persisted. Không đưa cache vào repository retrieval hoặc trộn với context cache.
- 20/20 test tập trung qua: 10 store, 8 pipeline, 2 bài tích hợp cùng kịch bản chạy trên hai router. Kiểm tra hit trả nội dung/citation hiện tại, gợi ý rỗng, không phát `synthesizing`, đổi nội dung/mapping/ngữ cảnh/graph/thứ tự nguồn phải miss, biến thể Unicode/khoảng trắng được khớp nhưng không bỏ dấu/đổi hoa thường, history/web bypass, Redis lỗi và cancellation, đáp án bị cắt/citation sai không được lưu.
- Bài HTTP dùng JWT và SQLite in-memory có transaction/ràng buộc thật: hai tài khoản nhận conversation/message ID riêng; không đọc/lưu chéo tài khoản; commit lỗi sau hit vẫn rollback và SSE không có result thành công; lượt tiếp theo lấy lịch sử server phải bypass. Kiểm tra guest JSON trên hai router và guest SSE ở router legacy. Retrieval/model, catalog, xác minh snapshot được fixture hóa; chưa gọi PostgreSQL, Redis server, model hoặc OpenSearch thật.
- **Giới hạn kiểm thử transport:** test mới cố định `Request.is_disconnected=False`, vẫn chạy wrapper nhưng không kiểm chứng disconnect. Khi thử polling thật trong TestClient, request treo tại cleanup watcher `_watch_llama_disconnect` hiện có; stack chẩn đoán được giữ ở `.amp/in/artifacts/answer-cache-http-diagnostic.log`. Không sửa watcher trong task cache. Cancellation ở store/pipeline đã được test riêng, không thay thế kiểm thử disconnect HTTP thật.
- Hồi quy mở rộng 38 test: **35 qua, 2 fail + 1 error**, trùng baseline 10 test tour trước khi sửa. Các test còn lỗi: `test_followup_uses_history_without_a_second_model_call` (planner làm tăng số gọi), `test_reviewed_story_requires_its_evidence_and_keeps_original_context` (gợi ý rỗng), `test_selected_badge_keeps_partial_answers_grounded_and_deselection_returns_to_p1` (đọc `context` từ lần gọi planner). Không sửa các test này để tạo kết quả xanh.
- Coverage có branch sau lượt hồi quy: **store 98%, tour service 80%, gộp hai module 85%**. Ruff qua cho `answer_cache.py`, `common/config.py`, `test_answer_cache.py`; lint phạm vi rộng chưa sạch ở import/Depends/broad exception và các đoạn test cũ, không thực hiện dọn style ngoài task. `git diff --check` qua.
- Log: `.amp/in/artifacts/answer-cache-pipeline-red.log`, `answer-cache-step2-tests.log`, `answer-cache-tour-baseline.log`, `answer-cache-step2-regression.log`, `answer-cache-step2-coverage.log`. RED đã quan sát khi pipeline chưa nhận store; không tạo checkpoint commit vì chưa được yêu cầu commit.
- Python 3.12 dùng wheel sẵn có, không cài dependency. Pydantic 2.13.5, Redis 8.1.0, FastAPI 0.141.1, SQLAlchemy 2.0.54 đúng pin dự án; TestClient dùng Starlette 1.7.0, AnyIO 4.9.0 và HTTPX 0.28.1. Có cảnh báo deprecation từ Starlette; chưa thay dependency runtime.

### Bước 3 — Kiểm thử contract, tích hợp và hiệu năng

- [x] Thêm/chạy targeted tests tại `test_tour_context.py`, `test_chat_conversation.py`; chạy lại store tests, bằng fixture như mục bước 2.
- [x] Bổ sung TTL xuyên pipeline ở giây 3.599/3.600, revision mới, gỡ câu hỏi khỏi catalog, thiếu nguồn bắt buộc và deadline chung cho cả đọc/ghi Redis.
- [x] Mở rộng kịch bản HTTP trên hai router: guest hit với xác minh scene từ SQLite, từ chối scene giả và di sản draft khi cache đã có entry; kiểm tra request lỗi không thêm lịch sử và lỗi commit thật sự được kích hoạt.
- [ ] Hoàn tất nghiệm thu hồi quy/transport trên stack thật. Luồng cache JSON/SSE của hai router đã kiểm tra bằng fixture, nhưng còn 3 lỗi baseline tour và giới hạn polling disconnect nêu trên; không tuyên bố toàn bộ backend xanh.
- [x] Theo phê duyệt bổ sung, xác minh TTL gán đúng 3.600 giây, không trượt, ghi atomic và hết hạn trên Redis thử nghiệm riêng; nhánh hết hạn được tăng tốc có ghi rõ bên dưới. Không dùng Redis production hoặc xóa dữ liệu dùng chung.
- [ ] Đo cùng bộ câu hỏi đã duyệt, cùng model/corpus/config cho cache tắt, cold miss và warm hit; tách lần khởi động model khỏi kết quả latency.
- [ ] Phân loại kết quả theo web research/GraphRAG bật hoặc tắt và theo lượng request đủ điều kiện. Không thay config vận hành hoặc chạy load test nặng nếu chưa được duyệt.

**Kết quả thực hiện bước 3 ngày 01/12/2026:**

- **23/23 test tập trung qua:** 10 store + 11 pipeline + 2 kịch bản HTTP cho hai router. Lượt cuối hoàn tất trong 1,310 giây; đây là thời gian chạy test bằng fixture, không phải latency sản phẩm hoặc số đo tăng tốc.
- **41 test hồi quy targeted: 38 qua, 2 fail + 1 error.** Nhóm chạy gồm toàn bộ `test_answer_cache`, `test_tour_context`, riêng `test_tour_scope.ScopeContractTests` và hai test cache HTTP. Ba lỗi vẫn đúng tên và biểu hiện baseline đã ghi ở bước 2; không sửa planner hoặc test cũ để tạo kết quả xanh.
- TTL qua pipeline: hit tại t0+3.599 trả đáp án cũ, đúng t0+3.600 tạo đáp án mới dù vừa đọc trước đó; đổi revision phải tạo đáp án riêng khi entry trước vẫn sống. Các mốc trong bài unittest này dùng clock giả lập, không chờ một giờ; kết quả Redis thật bổ sung được ghi riêng bên dưới.
- Xóa câu khỏi catalog phải bypass entry đã có. Catalog yêu cầu hai nguồn nhưng retrieval chỉ có một, hoặc model chỉ trích một trong hai nguồn, vẫn không được ghi đáp án dùng chung. Không thay catalog production.
- Redis GET hoặc SET bị treo không được kéo dài deadline chat: test đặt deadline 0,03 giây và quan sát lỗi 504, không có entry giả. Hủy khi đang đọc không được rơi xuống generation. Store tests vẫn kiểm tra lỗi Redis fail-open theo timeout riêng.
- HTTP guest hit dùng `resolve_tour_context` truy vấn SQLite thật sau các lượt ghi thành công; scene không tồn tại bị từ chối ở guest và account, di sản draft bị từ chối ở guest. Các lượt ghi account vẫn dùng snapshot fixture để không mở hai session độc lập trên cùng connection SQLite trong transaction ghi. PostgreSQL và disconnect HTTP thật vẫn chưa được kiểm chứng.
- Bổ sung assertion lỗi commit đã thực sự được kích hoạt, rồi kiểm tra rollback và SSE không phát result. Trong lần thử fixture ban đầu, validation dùng session SQLite thứ hai làm transaction ghi gặp IntegrityError trước commit; đã sửa cách bố trí fixture và chạy lại, lỗi được bơm ở commit hiện là SQLAlchemyError như dự định. Không coi lần chạy trước đó là bằng chứng kiểm thử commit.
- Một lượt chạy rộng hơn vô tình gồm cả `test_tour_scope.AreaApiTests` có thêm lỗi fixture và không tiến triển tại `test_dialogue_answer_is_kept_instead_of_an_area_refusal`. Đã dừng sau hai lần kiểm tra không có output mới, giữ log `answer-cache-step3-regression-partial.log`; lượt bị dừng không được tính vào kết quả 41 test hoặc báo là hoàn tất. Không kết luận nguyên nhân lần treo này khi chưa có stack riêng.
- Coverage branch: **store 98%, tour service 81%, gộp 85%** trên đúng hai module từ lượt 41 test có ba lỗi nói trên. Ruff qua cho store/config/store test; hai file test rộng còn lint cũ, không dọn ngoài scope. `git diff --check` qua. Không thay dependency; dùng Python 3.12 và wheel có sẵn như bước 2.
- Log tại `.amp/in/artifacts/answer-cache-step3-tests.log`, `answer-cache-step3-regression.log`, `answer-cache-step3-coverage.log`. Helper chạy test và dữ liệu coverage tạm được dọn sau khi hoàn tất; giữ lại log để đối chiếu.

**Kiểm chứng Redis thật theo phê duyệt bổ sung ngày 01/12/2026:**

- Người dùng duyệt Redis thử nghiệm riêng, vẫn không bật cache runtime và không chạy migration. Dùng image có sẵn `redis:7-alpine`, server **Redis 7.4.11**, Python client **redis 8.1.0**; không tải image hoặc cài dependency. Container chỉ bind `127.0.0.1:60755`, root filesystem read-only, `/data` là tmpfs, không volume, tắt RDB/AOF và giới hạn RAM 64 MiB. Không gắn dữ liệu hoặc dùng Redis hiện có.
- Kiểm chứng **9/9 nhóm qua**: factory khi flag tắt; TTL cố định/đọc/ghi trễ; ghi đồng thời; tách revision/scope/evidence; từ chối payload lỗi; hết hạn và tạo entry mới; pipeline cold/warm/expired; server chậm và phục hồi; server dừng nhưng pipeline vẫn trả đáp án. Đây là nhóm validation bằng script tạm, không cộng vào số test unittest hoặc coverage của lượt trước.
- Store được tạo bằng factory thật với dictionary cấu hình chỉ dùng trong process kiểm chứng; không sửa `os.environ`, `.env`, Compose hoặc khởi động ứng dụng. Dictionary có enable chỉ phục vụ kết nối thử. Nhánh flag false trả `None`, không tạo store.
- Sau lần save đầu, Redis trả `PTTL=3600000` ms. Đọc năm lần và một writer đến sau không đổi `PEXPIRETIME`: mốc đầu/cuối đều `1796101189114` ms; đáp án cũ không bị overwrite. Payload Redis đúng ba trường `version`, `answer`, `source_ids`.
- **8 lượt ghi đồng thời qua 2 client độc lập, đúng 1 lượt thắng**; đọc lại được nguyên đáp án của lượt thắng. Không coi đây là cam kết chỉ một inference trong cold burst: cache vẫn không có single-flight.
- Đổi revision, scene hoặc text evidence tạo miss, trong khi fingerprint gốc vẫn hit. Payload thêm trường `history` bị từ chối mà không đổi mốc hết hạn của key.
- **Không chờ đủ một giờ.** Sau khi đã đo TTL thật 3.600 giây và chứng minh mốc không trượt, chỉ rút hạn entry thử bằng `PEXPIRE 250`. Sau 350 ms, store trả miss và Redis `PTTL=-2` (key không còn). Save mới trả TTL `3599999` ms và đáp án mới đúng. Không đổi hằng số `ANSWER_TTL_SECONDS=3600`; chưa chứng minh độ ổn định bằng một lượt soak đủ giờ, restart/AOF hoặc eviction.
- Pipeline `answer_in_area` dùng Redis thật với fixture tour hiện có: ba lượt cold/warm/expired cho đúng nội dung/citation; warm trả gợi ý rỗng, tổng hai lần gọi generator giả lập. Retrieval, model, snapshot và catalog ở đây vẫn là fixture; không gọi model/OpenSearch/PostgreSQL thật hoặc chạy HTTP server. Lượt expired cũng tăng tốc TTL 250 ms, không giả lập đồng hồ Redis.
- `CLIENT PAUSE 450 ALL` trên container riêng làm lookup trả miss sau **200,93 ms** trong lượt đo; sau khi server phản hồi lại, store còn bypass trong cooldown rồi đọc lại đáp án thành công sau khi chờ 5,05 giây. Đây là một số đo failure path, không phải p50/p95 hay tốc độ chat. Dừng container thật rồi gọi pipeline vẫn nhận đúng đáp án/citation bằng nhánh xử lý bình thường, không lỗi chỉ vì Redis không kết nối được.
- Đã đóng client, dừng và tự xóa container `--rm`; kiểm tra Docker không còn container đó và kết nối thử tới cổng 60755 bị từ chối. Không xóa volume/dữ liệu dùng chung. Helper và file ID tạm được dọn; log kiểm chứng giữ tại `.amp/in/artifacts/answer-cache-real-redis.log`, log dọn tài nguyên tại `answer-cache-real-redis-cleanup.log`. `git diff --check` qua.

**Đầu ra còn thiếu:** disconnect HTTP thật, nghiệm thu PostgreSQL/model/corpus thật, đánh giá ba lỗi baseline và số đo tốc độ cache tắt/cold/warm. Kiểm chứng store với Redis thật không thay thế các phần này; chưa hứa mức tăng tốc hoặc tuyên bố toàn bộ bước 3 hoàn tất. Không bật answer cache của ứng dụng, không chạy model/toàn bộ Compose hoặc migration.

### Bước 4 — Tài liệu, nghiệm thu và điều kiện phát hành

- [ ] Cập nhật `apps/backend/CHAT_API.md` về cache nội bộ, các nhánh bypass, gợi ý có thể rỗng và persistence không đổi; không thêm field API chỉ để lộ cache internals.
- [x] Cập nhật tiến độ/checklist trong tài liệu này theo bước thực sự đã làm, gồm các giới hạn kiểm thử và việc chưa bật runtime.
- [ ] Chỉ đề nghị bật flag sau khi có danh mục công khai, revision, test và số đo đạt yêu cầu. Bật/deploy là hành động riêng cần duyệt.
- [ ] Cách rollback là tắt answer cache hoặc đổi revision; không rollback bằng xóa lịch sử, drop bảng hay thay model.

**Không có bước migration cho answer cache.** Điều này không có nghĩa migration của task lưu/khôi phục trước đã chạy hoặc không còn cần nữa.

## 8. Ma trận kiểm thử và tiêu chí nghiệm thu

| Trường hợp | Kết quả cần quan sát |
| --- | --- |
| Hai khách hỏi cùng câu công khai, cùng snapshot/evidence trong hạn | Lượt đầu miss; lượt sau hit. Nội dung/citation đúng, không chạy inference chính lần hai. |
| Lưu ở mốc t0, đọc ở t0+3.599 giây, đọc lại đúng t0+3.600 giây | Trước hạn hit; đúng/sau hạn miss. Lần đọc trước không đổi mốc hết hạn. |
| Nhiều lượt ghi cùng key sau cùng một cold miss | Entry thắng không bị overwrite/gia hạn bởi writer đến sau; chấp nhận nhiều inference khi cold burst. |
| Cùng passage ID nhưng đổi nội dung hoặc metadata nguồn ảnh hưởng đáp án | Không trả đáp án entry cũ. Test phải đổi text chứ không chỉ đổi ID. |
| Cùng câu nhưng khác heritage/area/scene/mode/highlight/story/narration hoặc mapping | Không dùng nhầm entry. Dùng ít nhất hai scope bất đối xứng để phát hiện thiếu thành phần khóa. |
| Hai chuỗi khác Unicode composition/khoảng trắng; hai chuỗi khác dấu tiếng Việt | Nhóm đầu có thể khớp sau chuẩn hóa; nhóm sau phải tách. Không dùng hàm bỏ dấu để tạo cache key. |
| Tài khoản có lịch sử server nhưng request không kèm history | Bypass shared cache; không nhầm đây là lượt đầu. Khách có context cũng bypass. |
| Câu tự do chứa tên/email/chỉ dẫn riêng, hoặc hỏi nhắc lại | Không thuộc danh mục công khai thì bypass, dù lịch sử rỗng. |
| Request giả scene/highlight, heritage chưa published hoặc ID hội thoại của tài khoản khác | Vẫn bị từ chối trước khi dùng cache; entry có sẵn không biến request thành hợp lệ. |
| Không có nguồn, source ID giả, JSON hỏng, trả lời bị cắt hoặc sai scope | Không ghi cache; payload cache không hợp lệ được coi là miss, không làm gate yếu đi. |
| Có nguồn web hoặc lỗi web research | Không ghi/dùng answer cache cho kết quả đó; không nhập nhằng với cache web hiện có. |
| Redis thiếu cấu hình, disconnect, read/write timeout, dữ liệu quá lớn/lỗi | Fallback đúng deadline, không làm câu trả lời/lịch sử thất bại chỉ vì cache. Chọn giới hạn payload khi code dựa trên output budget hiện có, không tạo thêm kho dữ liệu vô hạn. |
| Cache hit cho hai tài khoản khác nhau | Mỗi tài khoản nhận conversation/message/citation UUID của transaction riêng; không chứa UUID/tên/token của người trước. |
| Cache hit rồi commit DB lỗi hoặc client disconnect | Không phát SSE success/result giả, không lưu nửa lượt; cache entry công khai không được hiểu là history đã commit. |
| Gợi ý và status trên cache hit | Gợi ý rỗng được schema/UI chấp nhận; không giả phát các giai đoạn inference không chạy. |
| Đổi revision hoặc tắt flag | Revision mới miss; flag tắt không đọc/ghi answer cache. Context cache/lịch sử vẫn hoạt động. |

Kiểm thử giữ lại phải kiểm tra hành vi người dùng dựa vào: TTL, phân tách scope, citation, quyền sở hữu và lưu lịch sử. Có thể dùng spy đếm inference trong validation hiệu năng, nhưng không chỉ kiểm tra call count mà bỏ nội dung trả lời. Không khóa test vào tên helper hoặc số bước nội bộ.

Khi triển khai, chạy targeted tests của các file liên quan trước. Ghi baseline các lỗi provider/fixture đang tồn tại trong task trước; không bỏ qua hoặc sửa test chỉ để báo xanh. Môi trường DB thật của task lưu/khôi phục vẫn phải có schema phù hợp qua quy trình được duyệt; task cache không tự chạy migration để mở khóa kiểm thử đó.

### Số đo cần báo cáo, chưa đặt SLA tùy ý

- Thời gian nhận đáp án thực sự và hoàn tất response, tách khỏi SSE status đầu tiên; p50/p95 kèm số mẫu và cấu hình nếu đủ mẫu. Streaming hiện tại trả result, không mặc định có token streaming.
- Thời gian retrieval, web research, cache read/write, inference chính, planner và persistence; số lần inference và token sử dụng thực sự. Hit không được báo lại token usage của entry gốc như chi phí mới.
- Hit rate trên request đủ điều kiện và trên tổng traffic riêng biệt; tỷ lệ bypass theo lý do. Danh mục công khai nhỏ/lịch sử rỗng ít sẽ làm hiệu quả toàn hệ thống thấp dù warm hit nhanh.
- Lỗi/timeout, chất lượng citation, Redis memory/eviction và ảnh hưởng tới context snapshot/queue cùng instance. Không điều chỉnh memory/eviction policy dùng chung khi chưa được duyệt.

Điều kiện hoàn thành code: hành vi đúng theo ma trận, không đổi auth/ownership/retrieval/Answer Gate, không trộn dữ liệu và không làm lỗi cache thành lỗi chat. Điều kiện xác nhận hiệu quả: warm hit có số đo giảm latency hoặc chi phí inference trên cùng trường hợp kiểm soát; chưa có số đo thì chỉ báo đã hoàn thành cơ chế, chưa hứa mức tăng tốc.

## 9. Ngoài phạm vi và điểm cần người dùng duyệt tiếp

Không triển khai summary, semantic cache, lưu câu trả lời vĩnh viễn, cache mọi lượt hội thoại, tự gộp hai câu gần nghĩa, warm-up bằng model, hàng đợi inference mới, cache lock phân tán hoặc endpoint quản trị cache. Không đổi model/embedding/retrieval, tạo migration hay sửa frontend chỉ để hiển thị nhãn cache.

Các rủi ro chính: retrieval/web/planner có thể chiếm phần lớn latency; snapshot/evidence biến động làm giảm hit rate; Redis dùng chung có thể gây eviction context; danh mục câu hỏi công khai hiện chưa có dữ liệu; model thay nóng không có revision làm invalidation thiếu tin cậy. Đo và báo lại thay vì mở rộng phạm vi để ép cache có hiệu quả.

**Đã duyệt và thực hiện:** store Redis, nối pipeline bước 2, kiểm thử cục bộ bước 3 và kiểm chứng Redis container riêng đã dọn, cập nhật tài liệu. **Bước 3 chưa hoàn tất:** còn nghiệm thu transport/stack đầy đủ và benchmark model. Chưa bật tính năng. Trước khi bật cần chốt danh mục câu hỏi công khai, revision triển khai, xử lý/đánh giá các giới hạn kiểm thử còn lại; không tự mở cache toàn bộ free-form hoặc đổi phạm vi dùng dữ liệu riêng. TTL cố định 1 giờ đã chốt, không cần hỏi lại.

Phê duyệt bổ sung chỉ cho phép Redis thử nghiệm riêng đã thực hiện và dọn xong. Không tự cho phép thay cấu hình dùng chung, chạy migration của task trước, bật cache runtime, khởi động thêm dịch vụ/model, benchmark nặng, push hoặc deploy.
