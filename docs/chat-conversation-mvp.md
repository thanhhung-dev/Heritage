# Hội thoại và bộ nhớ AI — MVP HeritageGraph

MVP giữ một hội thoại đang tiếp tục cho mỗi cảnh trong tour: tài khoản lưu trong PostgreSQL, khách lưu trên trình duyệt. Đợt 0–2 chỉ triển khai lưu/khôi phục; tóm tắt phần cũ kết hợp lượt gần nhất là thiết kế cho giai đoạn sau, chưa được bật.

Ngày tổng hợp: 30/11/2026. Nguồn quyết định: [phiên vấn đáp về hội thoại](https://ampcode.com/threads/T-01a22d5c-47aa-7791-83f5-f615dbb221d7).

**Trạng thái:** đã triển khai source cục bộ bước 0–2 và kiểm thử API/service trong môi trường cô lập: 56/58 test backend qua, hai lỗi test có sẵn đã tái hiện trên code gốc; kiểm tra concurrency/rollback trên PostgreSQL tạm qua. Chưa nghiệm thu triển khai thật, chưa chạy migration, chưa làm summary, chưa commit/push/deploy. Chi tiết tại mục 7.

> **Thay đổi yêu cầu ngày 01/12/2026:** `/content/lang-tu-duc/s0` và `/content/lang-tu-duc/s2` có phiên chat riêng. Chuyển cảnh khôi phục phiên của cảnh đích; cảnh chưa chat hiển thị trống. Quyết định này thay thế yêu cầu chia theo tour và giữ chung chat khi đổi scene trong các ghi chép triển khai cũ bên dưới. Đổi mode/điểm tương tác trong cùng cảnh vẫn giữ phiên. Lịch sử tour cũ không có danh tính cảnh được giữ nguyên, không tự gán vào một cảnh bất kỳ.
>
> Source đã thêm phạm vi scene cho khách và tài khoản. Tài khoản cần backend mới và migration `20261201_scene_conversations`; chưa chạy migration hoặc nghiệm thu trên server thật.

## 1. Những quyết định đã thống nhất

| Nội dung | Quyết định |
| --- | --- |
| Đơn vị hội thoại | Mỗi cảnh trong mỗi tour một hội thoại riêng; s0 → s2 → s0 khôi phục chat s0, quay lại s2 khôi phục chat s2. |
| Đổi cảnh trong cùng tour | Đổi sang phiên của cảnh đích; cảnh chưa có lịch sử hiển thị chat trống. |
| Tài khoản đã đăng nhập | Lưu DB; cùng tài khoản có thể mở lại trên thiết bị khác. |
| Khách chưa đăng nhập | Lưu lịch sử trên trình duyệt đang dùng; không hứa đồng bộ thiết bị. |
| Khách đăng nhập | Bỏ ngữ cảnh chat khách khỏi phiên đang hiển thị; chuyển sang hội thoại của tài khoản ở tour đó. Không import hoặc gộp chat khách. |
| Tài khoản chưa có chat của tour | Bắt đầu hội thoại mới của tài khoản, không dùng lịch sử khách làm ngữ cảnh. |
| Bộ nhớ AI | Tóm tắt phần cũ + các lượt gần nhất; mục tiêu là nhớ ý chính, không bảo đảm nhớ nguyên văn mọi chi tiết. |
| Thời điểm tóm tắt | Chỉ khi gần chạm ngân sách ngữ cảnh; không tóm tắt mỗi lượt hoặc chỉ vì người dùng quay lại sau nhiều ngày. |
| Ưu tiên xử lý | Không bắt câu trả lời hiện tại chờ tóm tắt; ưu tiên lượt chat hơn tác vụ tóm tắt đang chờ. |
| Hết hạn khách | Đồng ý mốc 7 ngày không hoạt động. |

**Phạm vi thời hạn lưu:** mốc 7 ngày được hiểu là áp dụng cho khách, theo phương án đã đưa ra trong vấn đáp. Với tài khoản, giữ đề xuất không tự xóa lịch sử vì không hoạt động trong MVP và cho phép xóa chủ động; đây chưa phải chính sách lưu trữ dài hạn đã được pháp lý hoặc doanh nghiệp phê duyệt.

“Chuyển phiên khi đăng nhập” không có nghĩa xóa hội thoại cũ của tài khoản. Nếu tài khoản đã chat ở tour A, đăng nhập tại A sẽ khôi phục chat A của tài khoản.

## 2. Mã hội thoại, lịch sử và bộ nhớ là ba thứ khác nhau

- **Conversation ID:** mã định danh một hội thoại. Nó không phải token đăng nhập, không tự cấp quyền đọc dữ liệu và không khiến model tự nhớ.
- **Lịch sử hội thoại:** tin nhắn gốc và metadata để người dùng xem lại. Tài khoản lấy từ DB; khách lấy từ bộ nhớ trình duyệt.
- **Ngữ cảnh AI:** phần dữ liệu ứng dụng đưa vào mỗi lần gọi model, gồm lịch sử được chọn, tóm tắt và ngữ cảnh hiện tại.
- **Phiên đăng nhập:** trạng thái xác thực. Hết hạn token không đồng nghĩa xóa lịch sử đã lưu.
- **Cache:** bản sao để tăng tốc. Cache hết hạn không đồng nghĩa hội thoại hết hạn.

Model không tự truy vấn DB bằng Conversation ID. Backend phải xác thực quyền sở hữu, lấy dữ liệu phù hợp và dựng ngữ cảnh cho model.

Các sản phẩm chat thường dùng lịch sử gần nhất, tóm tắt và/hoặc truy xuất tin nhắn cũ. Tài liệu này không khẳng định cách triển khai nội bộ của ChatGPT hay Claude.

## 3. Hiện trạng trước triển khai đã kiểm tra từ source

| Nguồn | Quan sát |
| --- | --- |
| `apps/frontend/features/chat/TourChatWidget.tsx` | Widget remount theo tour/tài khoản; scope truyền vào hook còn có cả scene. |
| `apps/frontend/hooks/useConversationSession.ts` | Tin nhắn ở React state; effect reset khi scope đổi; gửi lịch sử được giới hạn, chưa nối cơ chế lưu/khôi phục hội thoại. |
| `apps/frontend/services/chatService.ts` | Luồng có trạng thái xử lý gọi `/chat/stream`; có sẵn helper đọc lịch sử riêng. |
| `apps/frontend/lib/scene-chat-request.ts` | Chọn tối đa 6 tin nhắn, tổng 6.000 ký tự, tối đa 2.000 ký tự mỗi tin để gửi làm context. |
| `apps/frontend/lib/conversation-storage.ts` | Có helper lưu ID theo tài khoản/scope; helper này không đồng nghĩa giao diện hiện tại đã lưu lịch sử. |
| `apps/backend/api/chat.py` | `/api/chat/stream` gọi pipeline AI trực tiếp, không đi qua `ConversationService.send`. |
| `apps/backend/models/chat.py` | Có model `Conversation`, `ChatMessage` và dữ liệu citation/metadata. |
| `apps/backend/api/conversations.py` | Có API gửi/lưu, danh sách, đọc tin nhắn và xóa hội thoại của tài khoản. |
| `apps/backend/services/conversations.py` | Kiểm tra tài khoản/chủ sở hữu và phạm vi tour; khi tiếp tục hội thoại, đọc lịch sử phía server rồi lưu hai lượt cùng citation trong transaction. |
| `apps/backend/services/context_store.py` | Có cache Redis cho lịch sử giới hạn, TTL 24 giờ; PostgreSQL vẫn là nguồn chuẩn. Đây không phải bộ nhớ tóm tắt. |

**Kết luận:** không cần xây toàn bộ chức năng từ đầu. Cần nối luồng đang sử dụng với phần lưu/khôi phục, sửa ranh giới reset và bổ sung bộ nhớ tóm tắt.

Chưa xác minh schema/migration đã tồn tại trong DB runtime hoặc chức năng đang được deploy. Một số tài liệu cũ, chẳng hạn `docs/tour-guide-mvp.md`, mô tả luồng lưu hội thoại khác source hiện tại; khi triển khai cần đối chiếu lại, không coi mô tả cũ là bằng chứng runtime.

## 4. Thiết kế lưu trữ đề xuất

### Tài khoản: DB là nguồn chuẩn

- Tái sử dụng bảng hội thoại và tin nhắn hiện có; không tạo hệ thống session thứ hai chỉ để đổi tên.
- Phân tách hội thoại bằng chủ sở hữu và danh tính tour chuẩn do backend xác minh. Scene là một phần khóa chia hội thoại; backend xác minh scene thuộc đúng di sản.
- Khi vào tour, backend tìm hội thoại hiện hành của tài khoản tại tour đó. Không phụ thuộc ID trong localStorage để tìm lại chat trên thiết bị mới.
- Nếu người dùng chủ động bắt đầu hội thoại mới, hội thoại đó trở thành hội thoại hiện hành của tour. MVP chưa cần giao diện chọn nhiều hội thoại cũ.
- Lưu nội dung gốc, citation và metadata phản hồi cần thiết để khôi phục đúng UI. Hiển thị lịch sử có phân trang, không tải toàn bộ vô hạn.
- Kiểm tra quyền sở hữu ở mọi thao tác đọc, gửi, tóm tắt và xóa. UUID không thay thế xác thực.

### Khách: localStorage là lựa chọn MVP

- Giữ ID cục bộ, danh tính tour, tin nhắn, tóm tắt hợp lệ và thời điểm hoạt động gần nhất; không dùng ID khách làm quyền truy cập hội thoại tài khoản.
- Backend vẫn nhận dữ liệu khách để trả lời và tóm tắt, nhưng đề xuất không ghi lịch sử khách vào bảng hội thoại bền vững trong phạm vi này. Chính sách log hệ thống cần được kiểm tra riêng.
- Chỉ dùng được trong cùng trình duyệt/profile/origin. Xóa dữ liệu web, chế độ riêng tư hoặc giới hạn dung lượng có thể làm mất lịch sử.
- localStorage không có TTL tự động. Ứng dụng phải lưu timestamp và kiểm tra hạn khi đọc, tiếp tục chat và nhận thay đổi từ tab khác.
- Nếu storage không dùng được hoặc đầy, cho phép chat tạm trong bộ nhớ và báo không thể lưu; không âm thầm hứa đã lưu.
- Cần giới hạn kích thước lưu và dọn có kiểm soát; không thể hứa giữ lịch sử khách vô hạn chỉ bằng localStorage. Mức dung lượng cụ thể chốt lúc triển khai.

### Ranh giới đăng nhập/đăng xuất

- Khi khách đăng nhập, hủy hoặc bỏ qua phản hồi đang chạy của khách và nạp hội thoại tài khoản. Không để phản hồi trễ xuất hiện trong phiên mới.
- Đề xuất xóa vùng lịch sử/tóm tắt khách khi đăng nhập thành công để tránh xuất hiện lại khi đăng xuất. Quyết định này cụ thể hóa reset; chưa phải yêu cầu xóa dữ liệu đã được người dùng xác nhận riêng.
- Khi đăng xuất hoặc đổi tài khoản, không để lịch sử, tóm tắt hay phản hồi đang chờ của tài khoản trước lộ sang phiên sau. Không xóa lịch sử tài khoản trong DB chỉ vì đăng xuất.
- Cùng tài khoản mở nhiều tab/thiết bị phải có thứ tự tin nhắn ổn định; tránh tạo hai hội thoại hiện hành do hai lần mở tour đồng thời.

## 5. Chính sách 7 ngày không hoạt động

**Đề xuất cách tính:** tính riêng từng hội thoại khách, từ lần tương tác chat gần nhất. Gửi tin nhắn hoặc nhận phản hồi hợp lệ cập nhật hoạt động; chỉ mở trang, đọc lịch sử hay đổi tour không gia hạn.

- Đủ 7 × 24 giờ không hoạt động: hội thoại khách không được khôi phục; xóa tin nhắn, tóm tắt và metadata thuộc hội thoại đó khi ứng dụng kiểm tra.
- Ví dụ: hoạt động cuối 10:00 ngày 01/12 thì hết hạn lúc 10:00 ngày 08/12 nếu không có tương tác mới. Lưu timestamp tuyệt đối, không dùng ngày lịch hoặc múi giờ để cộng ngày.
- Trình duyệt đóng thì ứng dụng không thể bảo đảm xóa đúng thời điểm. Cam kết MVP là không sử dụng dữ liệu đã hết hạn khi ứng dụng hoạt động trở lại, không phải secure erase đúng giờ trên thiết bị.
- Hoạt động ở tour B không gia hạn chat A theo đề xuất tính riêng từng tour.
- Cache Redis 24 giờ hiện tại độc lập với chính sách này; cache miss phải đọc nguồn chuẩn, không reset chat tài khoản.

## 6. Bộ nhớ AI: tóm tắt phần cũ và giữ lượt gần nhất

### Nội dung cần giữ

Bản tóm tắt giữ chủ đề đã trao đổi, đối tượng được nhắc đến, sở thích người dùng thể hiện rõ trong hội thoại và câu hỏi chưa giải quyết. Không tự suy diễn sở thích, dữ kiện lịch sử hoặc tiến trình tham quan.

Ví dụ minh họa: “Khách đang hỏi về kiến trúc Lăng Tự Đức, đã trao đổi về Khiêm Cung và muốn giải thích ngắn.” Khi khách quay lại, câu “phần đó có gì đặc biệt?” có thể vẫn cần hỏi làm rõ nếu còn nhiều đối tượng hợp lý.

### Tóm tắt có ngưỡng, không chặn câu trả lời hiện tại

Ngân sách lịch sử phải nằm trong context window của model sau khi chừa chỗ cho chỉ dẫn hệ thống, ngữ cảnh tour, evidence, câu hỏi mới và token đầu ra. Không coi số ký tự là số token; không lấy giới hạn 6 tin nhắn hiện tại làm ngưỡng tóm tắt mặc định.

Đặt ngưỡng kích hoạt trước khi ngân sách lịch sử đầy để còn khoảng dự phòng nếu người dùng hỏi tiếp lúc summary chưa xong. Giá trị ngưỡng, giới hạn độ dài summary và phần dự phòng chỉ chốt sau khi đo tokenizer/model và tải thực tế; chưa ấn định một số token hoặc số tin nhắn tùy ý.

1. Khi nhận câu hỏi, dựng context từ summary còn hợp lệ, các lượt gần nhất chưa được summary bao phủ và ngữ cảnh hiện tại. Hội thoại ngắn chưa chạm ngưỡng không cần gọi model tóm tắt.
2. Trả lời và lưu lượt chat hợp lệ vào nguồn lưu tương ứng; không gọi tóm tắt đồng bộ như bước bắt buộc trước câu trả lời này.
3. Sau khi trả lời, nếu lịch sử chạm ngưỡng và có phần cũ cần gom, đăng ký tác vụ tóm tắt nền từ summary trước và đoạn tin nhắn chưa được bao phủ. Không đọc/tóm tắt lại toàn bộ lịch sử ở mỗi lần cập nhật.
4. Lưu summary cùng mốc tin nhắn cuối đã bao phủ, chỉ khi kết quả còn khớp hội thoại và phiên bản dữ liệu. Không để tác vụ chạy chậm ghi đè summary mới hoặc khôi phục dữ liệu đã xóa/hết hạn.
5. Lượt hỏi sau dùng summary mới nếu đã sẵn sàng; nếu chưa, dùng summary cũ và phần lịch sử gần nhất còn vừa ngân sách. Không vượt context window để cố giữ mọi tin; nếu thiếu thông tin cần thiết thì hỏi làm rõ, không giả vờ đã nhớ đầy đủ.

Chỉ đăng ký khi có thêm đoạn cần tóm tắt đủ để giải phóng ngân sách; dùng mốc bao phủ và khoảng dự phòng để tránh vừa tóm tắt xong lại tạo tác vụ ở từng tin nhắn tiếp theo. Mở lại hội thoại sau nhiều ngày không tự kích hoạt tóm tắt nếu chưa có nhu cầu theo ngưỡng.

Tài khoản lưu tóm tắt và mốc bao phủ trong DB. Khách lưu kết quả tóm tắt trong localStorage; nếu dùng model phía server để tóm tắt thì dữ liệu khách vẫn được gửi đến backend để xử lý. Không đặt API key model trong trình duyệt.

**Cần bổ sung contract:** schema hiện chỉ cho lịch sử 6 tin nhắn và chưa có trường tóm tắt chuyên biệt. Không nhét summary giả thành tin nhắn `system` hoặc lén vượt giới hạn hiện tại. Thiết kế trường lưu/DTO và migration, nếu cần, phải được duyệt trước khi thay đổi.

### Chất lượng, độ trễ và lỗi

- Lượt chat được ưu tiên trước tác vụ tóm tắt đang chờ khi chúng dùng chung tài nguyên inference. Không coi thứ tự đưa vào hàng đợi là đủ nếu scheduler/model không hỗ trợ ưu tiên.
- Mỗi hội thoại có tối đa một tác vụ tóm tắt đang chờ hoặc đang chạy. Các lượt mới đến trong lúc đó không tạo thêm hàng loạt tác vụ; sau khi hoàn tất mới kiểm tra lại nhu cầu cập nhật. Giới hạn tải nền toàn hệ thống để nhiều hội thoại không làm nghẽn chat.
- Tác vụ đã chạy trên model/GPU dùng chung vẫn có thể làm lượt chat mới phải chờ. Ưu tiên tác vụ đang chờ không đồng nghĩa có thể ngắt tác vụ đang chạy; không cam kết không tăng độ trễ nếu backend chưa hỗ trợ và chưa được đo.
- Tóm tắt có thêm chi phí inference. Summary có thể giảm token so với gửi toàn bộ lịch sử dài, nhưng so với luồng hiện chỉ gửi tối đa 6 tin nhắn, thêm summary không bảo đảm nhanh hơn. Mục tiêu chính là nhớ ý cũ tốt hơn.
- Đo ít nhất ba trường hợp: luồng hiện tại, có summary sẵn và có tác vụ tóm tắt chạy đồng thời với chat. Ghi thời gian đến câu trả lời và hoàn tất phản hồi, token đầu vào/đầu ra, thời gian chờ inference và chất lượng nhớ ý chính; không lấy sự kiện trạng thái xử lý làm bằng chứng AI đã trả lời. Chưa có số đo để cam kết SLA.
- Kiểm tra khả năng tái sử dụng phần xử lý nền hiện có trước khi thêm hạ tầng; cần mốc bao phủ, kiểm tra phiên bản và giới hạn tải ngay cả khi dùng lại worker. Với khách, phải lưu được kết quả về đúng phiên trình duyệt còn hợp lệ; không dựa vào trình duyệt luôn mở hoặc tác vụ nền luôn hoàn tất.
- Tóm tắt thất bại không được làm mất lịch sử gốc hoặc giả vờ đã nhớ phần cũ. Dùng context giới hạn còn hợp lệ và hỏi lại khi thiếu thông tin cần thiết.
- Bản tóm tắt có thể sai hoặc mất chi tiết. MVP nhớ ý chính, không cam kết trả lời nguyên văn chi tiết từ đầu một hội thoại dài.
- Không chuyển tóm tắt tour A sang tour B. Ngữ cảnh cảnh hiện tại luôn lấy từ lượt hỏi mới, không lấy vị trí cũ trong tóm tắt làm vị trí hiện tại.
- Lịch sử, summary và dữ liệu client là nội dung không đáng tin cậy về mặt chỉ dẫn. Không để chúng ghi đè quy tắc hệ thống, quyền truy cập, khóa tour hoặc Answer Gate.
- Dữ kiện di sản trong câu trả lời vẫn phải được kiểm chứng qua evidence/citation hiện có. Câu AI đã nói trước đây và bản tóm tắt không phải nguồn sử liệu.

## 7. Kế hoạch và tiến độ triển khai

### Phạm vi đã duyệt trong đợt này

Người dùng đã duyệt **bước 0–2: lưu/khôi phục hội thoại**, không làm summary và **không chạy migration**. Bước 3–5 vẫn là kế hoạch, chưa triển khai. Migration đợt này chỉ bổ sung `is_current` và index, không thêm trường summary.

| Bước | Tiến độ | Ghi chú kiểm chứng |
| --- | --- | --- |
| 0 — Contract/môi trường | Đã đối chiếu source/DTO và dựng môi trường kiểm thử cô lập | 8/8 test scope/DTO qua. Đã gỡ hai lỗi import `BigInteger`/`false` theo phê duyệt. Chưa xác minh schema DB đích; không chạy migration. Tokenizer/model summary hoãn. |
| 1 — DB + persisted SSE | Đã triển khai và kiểm thử cô lập; còn điều kiện phát hành | 48/50 test API hội thoại qua trên SQLite với auth/transaction thật và retrieval/model giả lập; hai lỗi provider có sẵn đã đối chiếu baseline. Kiểm tra service đồng thời/rollback/xung đột/timeout khóa trên PostgreSQL tạm qua. Migration chỉ tạo file. |
| 2 — Frontend + khách | Đã nối UI; đã kiểm tra trình duyệt với API giả lập | Scope theo tour, A → B → A/reload, guest TTL 7 ngày, Web Locks giữa tab, chuyển auth không import khách, restore/latest/load-older và lỗi JWT. Chưa nghiệm thu một luồng UI → API → PostgreSQL → model thật. |
| 3–5 — Summary/điều phối/đo model | Chưa được duyệt triển khai | Không tạo route, field hay worker summary trong đợt này. |

Adapter xác thực hội thoại đã được sửa để gọi `get_current_user` theo chữ ký hiện tại với payload/token/DB, giữ kiểm tra thu hồi token, khóa tài khoản và token version; không đổi chính sách đăng nhập.

**Chi tiết đã triển khai trong đợt 0–2:**

- Migration mới `20261130_12_current_conversation.py`, revision `20261130_current_conversation`, nối sau `20261129_metaverse_config`: chỉ thêm `is_current`, backfill hội thoại hợp lệ mới nhất và unique index có điều kiện. **Chỉ tạo file, chưa thực thi.** Backend mới cần schema này trước khi dùng trên DB thật; chưa được coi là sẵn sàng deploy.
- Route tài khoản mới không nhận lịch sử do client thay thế, kể cả mảng rỗng ở lần gửi đầu. Hội thoại không còn current trả xung đột; xóa current không hồi sinh hội thoại cũ. Legacy routes vẫn được giữ.
- Khách lưu envelope v1 riêng từng tour, tối đa 1 MiB theo ước lượng UTF-16; không cắt lịch sử âm thầm. Storage lỗi/đầy hoặc browser không có Web Locks: chỉ chat tạm trong trang và hiển thị cảnh báo. Không có worker summary.
- Đăng nhập thành công xóa namespace chat khách và nạp current của tài khoản; logout không xóa DB. Tin đang gửi/lỗi không được đưa vào ngữ cảnh khách như lượt đã thành công. Đổi scene chỉ đổi snapshot của lượt hỏi mới.
- Kiểm tra frontend có mục tiêu: **22/22 test qua** bằng `tsx --test tests/conversation-storage.test.ts tests/chat-service.test.ts tests/scene-chat-request.test.ts tests/tour-chat-scope.test.ts`. Một test DTO backend qua; 9 file Python thay đổi qua kiểm tra cú pháp AST. Lint các file frontend liên quan không có error, còn hai warning hook dependency/ref cleanup. `git diff --check` sạch.
- Kiểm tra browser dùng tour UI thật nhưng **API/LLM giả lập**, không chứng minh persistence, transaction hay auth trên server thật. Đã chạy A/B/A/reload/đổi scene, TTL, hai tab khách, account restore/latest/older giữ cuộn, logout và JWT lỗi chặn gửi, mobile thiếu Web Locks. Chuyển auth trong browser test được mô phỏng bằng storage/event, không phải luồng đăng nhập HTTP thật. Ảnh đã chụp/kiểm tra tại `.amp/in/artifacts/conversation-*.png`.

**Cập nhật sau phê duyệt hai import:** đã bổ sung `BigInteger` trong `models/admin.py` và `false` trong `models/scene.py`. Backend không còn bị chặn import. Kiểm thử phát hiện deadline mới làm mất số giây cấu hình trong thông báo 504; đã giữ lại số giây, không bỏ deadline tổng. Regression rollback của phiên mới dùng lỗi commit sau flush: lỗi model trong tour có thể trả abstention hợp lệ, nên không dùng nó để giả lập transaction thất bại. Test vẫn kiểm tra không phát result thành công, không lưu nửa lượt và current cũ không bị mất.

Kết quả `unittest -v apps.backend.tests.test_chat_conversation apps.backend.tests.test_tour_scope.ScopeContractTests`: **58 test chạy, 56 qua, 1 failure và 1 error**. Cụ thể 48/50 API test qua trên hai router, 8/8 contract/scope qua. Log tại `.amp/in/artifacts/conversation-backend-tests.log`; coverage gồm nhánh của riêng `api/conversations.py` và `services/conversations.py` là **84%**, không phải coverage toàn backend (`conversation-coverage.log`).

Hai lỗi còn lại đều ở test có sẵn `test_guest_context_and_provider_http_contract_are_connected`: router legacy gặp Prometheus metric trùng khi import provider; router refactored kỳ vọng 2 prompt messages nhưng nhận 3. Đã tái hiện đúng hai lỗi trên snapshot `HEAD` trong thư mục tạm, chỉ bổ sung hai import đã duyệt để baseline chạy được; không sửa hoặc skip chúng để làm kết quả xanh. Log đối chiếu tại `.amp/in/artifacts/conversation-provider-baseline.log`.

Kiểm tra bổ sung trên **PostgreSQL 17.9 Homebrew tạm biệt lập**, không kết nối DB dự án, không chạy Alembic/migration: tạo bảng test từ metadata rồi chạy service với session/connection thật. Đã qua năm nhóm tình huống: (1) first-send đồng thời dùng một current và lịch sử đúng thứ tự, tour khác không bị chặn chung; (2) lỗi commit khi mở mới rollback cặp tin và khôi phục current cũ; (3) ID archived bị từ chối, xóa current không hồi sinh lịch sử cũ; (4) hủy task gửi rollback và nhả khóa; (5) chờ advisory lock đủ hạn 5 giây trả conflict, không lưu lượt dang dở. Đây là 1 bài kiểm tra tạm gồm 5 nhóm tình huống, tách khỏi 58 test trên. PostgreSQL đã dừng và dữ liệu test đã dọn. Log giữ tại `.amp/in/artifacts/conversation-postgres-check.log`.

**Còn phải xác minh trước phát hành:** migration/backfill trên DB đích khi được duyệt, môi trường PostgreSQL 16 theo dự án và bộ dependencies đúng bản pin, luồng đầy đủ UI/API/DB/model thật và disconnect mạng SSE thực tế (khác việc hủy task service đã kiểm tra). Chưa chạy migration, model thật, full suite hoặc full build; chưa commit/push/deploy. Môi trường Python kiểm thử tận dụng wheel cache có sẵn, không cài dependency; SQLAlchemy cache 2.0.40 khác bản pin 2.0.54. Typecheck toàn frontend còn lỗi fixture `tests/tour-player.test.ts` thiếu `chatOpen`/`setChatOpen` có trước thay đổi này; không tự sửa ngoài phạm vi.

### 7.1. Phạm vi và các điểm cần xử lý từ source

Kế hoạch dưới đây được lập sau khi đọc router, service, worker, schema, migration, provider và tests. Bước 0–2 đã được duyệt triển khai theo tiến độ trên; bước 3–5 và các contract summary bên dưới vẫn chỉ là thiết kế. Không chạy model, migration hoặc Docker để xác minh runtime trong đợt này.

| Bằng chứng từ source/config | Hệ quả cho triển khai |
| --- | --- |
| `app.py` mount `api/chat.py`; có router song song ở `api/public/chat/router.py`, cùng dùng `mount_conversation_routes`. | Đặt contract lưu hội thoại chung ở adapter/service hiện có; không chỉ sửa router đang chạy rồi để router còn lại sai khác. |
| `/chat/stream` gọi pipeline trực tiếp; `/chat/message` mới đi qua service lưu DB. | Thêm đường streaming có lưu riêng, giữ route cũ cho tương thích. |
| `workers/context.py` ghi rõ không gọi LLM để tránh chiếm single slot. | Đây là cache worker, không phải summary worker sẵn dùng. Giữ nhiệm vụ cache; chỉ thêm tóm tắt sau khi có điều phối inference. |
| Compose khai báo model Qwen3-4B, context 4096, `-np 1`; backend cũng hỗ trợ in-process `llama_cpp`. | Chưa kết luận model/runtime thực tế. Không tăng context, đổi model hoặc GPU để né vấn đề. Tóm tắt nền ưu tiên triển khai cho `llama_server` có khả năng hủy request. |
| `core/llm.py` và `ai/providers/llm.py` đều có generation; provider HTTP dùng lại `core.llm.llama_http_post`. | Điều phối HTTP ở điểm chung để hai đường không tranh slot ngoài kiểm soát; không refactor gộp toàn bộ provider ngoài phạm vi. |
| `conversation_messages`, `dialogue_turns`, schema và helper frontend đều giới hạn lịch sử theo ký tự/số tin; retrieval của tour chỉ nhìn các câu hỏi gần. | Thêm summary ở schema thôi chưa đủ: phải nối tới prompt và phân giải đối tượng tìm kiếm, không làm giả một lượt `user` hoặc `system`. |
| `ConversationService` khóa hội thoại khi tiếp tục; chưa có khóa cho trường hợp hai client cùng tạo lần đầu. | Cần chọn hội thoại hiện hành phía server và bảo vệ thao tác tạo/đổi hiện hành ở DB. |
| `get_detail` mặc định trả trang đầu theo thứ tự cũ nhất; frontend chỉ lấy 100 tin. | Cần cách lấy trang mới nhất và tải thêm tin cũ; không khôi phục nhầm đầu lịch sử rồi bỏ mất phần vừa chat. |
| `AUTH_CHANGE_EVENT` chỉ phát trong cùng tab; hook còn dùng chung với chat độc lập. | Nghe thêm thay đổi auth qua `storage`; chỉ bật persistence mới cho tour, không đổi hành vi chat độc lập. |

### 7.2. Các lựa chọn kỹ thuật để duyệt cùng kế hoạch

- Khóa phạm vi là `(account_id, heritage_id, active_area_id chuẩn)`, không có scene/route alias. Khách dùng cùng danh tính tour trong namespace storage riêng, không tái sử dụng namespace ID tài khoản.
- Tài khoản chỉ lưu ID gợi ý ở trình duyệt nếu cần; không cache toàn bộ nội dung riêng tư trong localStorage. DB quyết định hội thoại hiện hành trên mọi thiết bị.
- Thêm cờ `is_current` vào hội thoại tour để việc bấm “Cuộc trò chuyện mới” không bị hội thoại cũ giành lại chỉ vì một tab cũ gửi thêm tin. Giữ tin cũ trong DB nhưng chưa thêm UI danh sách nhiều hội thoại.
- Chọn khóa transaction PostgreSQL theo phạm vi tài khoản/tour cho thao tác tạo, gửi và đổi hiện hành; index duy nhất có điều kiện là hàng rào cuối. Khóa phải có deadline, thứ tự lấy cố định và không dùng `asyncio.Lock` làm bảo đảm giữa nhiều process. Không khóa toàn bộ tài khoản nếu có thể khóa đúng tour.
- Khi bắt đầu mới trên tài khoản, chỉ đổi hiện hành sau lượt gửi thành công; không tạo hội thoại rỗng chỉ vì mở trang hoặc bấm nút. Trước khi gửi, giao diện giữ trạng thái bắt đầu mới cục bộ. Nếu rời trang trước lần gửi đầu thì chưa có hội thoại mới để khôi phục.
- Đề xuất chốt chi tiết reset khách bằng cách xóa namespace chat khách khi đăng nhập thành công. Đăng xuất bắt đầu khách trống; không xóa dữ liệu tài khoản trong DB. Đây là lựa chọn của kế hoạch để duyệt, không thực hiện xóa ở bước lập kế hoạch.
- Khách hết hạn theo từng tour, từ lần gửi/nhận chat hợp lệ gần nhất; chạy summary, mở trang và đọc lịch sử không gia hạn. Dùng version/generation để kết quả trễ không làm dữ liệu hết hạn sống lại.
- Tái sử dụng Redis hiện có cho điều phối và công việc summary; không thêm Celery, broker, vector DB hay model mới. Redis không có/không an toàn thì hoãn summary, không làm hỏng chat và không xóa lịch sử.
- Giữ nguyên `llama_cpp` cho chat hiện có; chưa bật tóm tắt nền trên nhánh này. Không khởi động thêm bản model in-process trong worker. Nếu môi trường nghiệm thu dùng nhánh này, phải giải quyết khả năng điều phối/hủy trước khi coi yêu cầu summary hoàn tất.

### 7.3. Contract API đề xuất — bổ sung, không thay route cũ

Tên trường/route dưới đây là thiết kế để duyệt. Các trường mới phải có default tương thích; cập nhật Pydantic/OpenAPI và types frontend trước khi nối UI. Không thêm `account_id` do client quyết định.

| Route | Contract và hành vi dự kiến |
| --- | --- |
| `GET /api/chat/conversations/current?heritage_id=…&active_area_id=…` | Bắt buộc JWT hợp lệ/tài khoản hoạt động; chuẩn hóa và xác minh tour. Trả `200` với `conversation: null` nếu chưa có, hoặc metadata hội thoại hiện hành. GET không tạo dữ liệu. |
| `POST /api/chat/message/stream` | Route SSE mới cho chat tour của tài khoản. Nhận câu hỏi, phạm vi, snapshot scene, `conversation_id` tùy chọn và `start_new=false`. Không có ID thì tìm/tạo hội thoại hiện hành trong transaction; `start_new=true` tạo phiên mới sau khi xử lý thành công. Cấm history/summary thay thế từ client, kể cả lượt tạo mới. |
| `GET /api/chat/conversations/{id}/messages` | Giữ `limit/offset` cũ; thêm chế độ lấy trang mới nhất và cursor `before` theo `(created_at, id)`. Trả thứ tự hiển thị từ cũ đến mới, `has_more` và cursor trước; không kết hợp cursor với offset tùy ý. |
| `POST /api/chat/summary` | Route tạm thời cho dữ liệu khách, không lưu hội thoại DB. Nhận summary trước, đoạn cần gom có ID/thứ tự, phạm vi và generation; payload giới hạn. Nếu đủ điều kiện và lấy được slot ưu tiên thấp thì xử lý, trả summary/mốc bao phủ. Nếu đang có chat hoặc không đủ điều kiện tài nguyên, trả `202` trạng thái deferred, không tạo job mồ côi để client phải polling. |
| `/api/chat`, `/api/chat/stream`, `/api/chat/message`, list/delete hiện có | Giữ contract cũ. Chỉ bổ sung summary khách tùy chọn cho chat tour transient khi bật tính năng; không tự bật lưu DB cho khách hoặc chat độc lập. Route cũ `/chat/message` vẫn giữ hành vi legacy để không phá client/test khác. |

SSE mới giữ tên stage/event hiện có. Chỉ phát `result` chứa `conversation_id`, `message_id`, nguồn và outcome sau khi cặp tin/citation commit thành công. Lỗi trước khi mở stream dùng HTTP status; lỗi sau khi mở dùng event `error` có status tương ứng, không gửi lại `result` thành công. Summary không phải stage mà người dùng phải chờ trước `result`.

Token sai/hết hạn không được âm thầm chuyển sang khách. Hội thoại đã bị phiên mới thay thế trả `409` trên đường tour mới và yêu cầu nạp hiện hành; ID khác chủ vẫn `403`, ID không tồn tại `404`. Delete hiện hành xóa kèm summary, không tự mở lại một hội thoại cũ đã ngừng hiện hành.

Với route summary khách, `202` chỉ mang nghĩa chưa xử lý, không hứa đã nhận job bền vững. Browser giữ tin gốc và chỉ thử lại vào cơ hội nhàn tiếp theo, có giới hạn/backoff; không tạo vòng polling liên tục. Header auth được gửi mà sai vẫn phải `401`; request của tài khoản không được dùng route này để thay summary trong DB.

### 7.4. Dữ liệu cần bổ sung và phương án tương thích

**Tách migration theo phạm vi đã duyệt:** đợt 0–2 đã tạo migration cộng thêm chỉ cho `is_current`/index/backfill, chưa chạy. Các trường summary trong bảng dưới dành cho bước 3 và phải có migration riêng sau khi được duyệt; không đưa vào migration 0–2. Parent quan sát từ source là `20261129_metaverse_config`, không phải xác nhận DB đích đang ở revision đó. Không sửa migration cũ hoặc tự chạy migration.

| Vị trí | Dữ liệu đề xuất |
| --- | --- |
| `Conversation` | `is_current` mặc định false cho dữ liệu/route không thuộc tour mới; `summary_text` nullable; `summary_through_message_id` nullable; `summary_version` mặc định 0. |
| Index | Unique có điều kiện cho một hội thoại hiện hành trên `(account_id, heritage_id, active_area_id)` khi chủ/tour có giá trị và `is_current=true`. Không áp uniqueness cho standalone hoặc guest legacy. |
| Mốc summary | ID phải thuộc chính hội thoại, là ranh giới một lượt hoàn chỉnh. Đọc đoạn sau mốc bằng thứ tự `(created_at, id)`, không so sánh UUID như số thứ tự thời gian. |
| Storage khách | Envelope có version schema, ID/generation cục bộ, danh tính tour, tin nhắn, `last_activity_at`, summary và mốc bao phủ. Tin lỗi/pending phân biệt với lượt thành công, không tự đưa request thất bại vào summary. |
| Redis | Tách namespace snapshot lịch sử khỏi pending/in-flight summary và admission inference. Lease có token chủ, TTL, gia hạn và giải phóng có điều kiện. Không đưa nội dung chat khách vào job DB hoặc result cache dùng chung. |

Với dữ liệu cũ: để summary rỗng; chưa tóm tắt hàng loạt trong migration. Migration đánh dấu hiện hành một lần cho hội thoại tài khoản mới nhất trong mỗi nhóm tour/area chuẩn hợp lệ, theo `(updated_at, id)`; không tự đoán tour cho hàng thiếu/sai scope. Sau đó GET chỉ đọc cờ, không backfill hoặc chọn lại từ hội thoại đã ngừng hiện hành, kể cả sau khi xóa current. Các hàng guest/standalone giữ nguyên, không xóa hoặc gán sang tài khoản.

Migration thêm cấu trúc/default/index và khởi tạo cờ hiện hành cho dữ liệu đủ điều kiện, không gộp/xóa tin hoặc sửa nội dung. Kiểm tra khả năng index lock trên DB đích trước khi xin chạy; không hứa migration không downtime nếu chưa đo kích thước dữ liệu.

### 7.5. Thứ tự triển khai và đầu ra từng bước

#### Bước 0 — Chốt contract và điều kiện môi trường

- Đối chiếu OpenAPI, Alembic revision, DB schema và cách deploy API/worker thật bằng kiểm tra chỉ đọc khi có quyền truy cập. Không tự khởi động Docker/model hoặc chạy benchmark nặng.
- Xác minh model, context thực, tokenizer API của llama server, số slot và các client cùng truy cập model. Compose 4096/1 slot chỉ là cấu hình trong repo.
- Viết DTO cho route mới, quy tắc xung đột hiện hành, trang lịch sử và payload summary khách. Chốt chính sách reset/hết hạn theo 7.2.
- Đầu ra: contract được duyệt, đường triển khai môi trường và cách đo token. Chưa ấn định ngưỡng summary trước khi có số đo; không thay inference backend.

#### Bước 1 — Lưu DB theo tour và streaming có transaction

- Sửa `apps/backend/models/chat.py`, thêm migration mới trong `apps/backend/migrations/versions/`; bổ sung DTO tại `api/public/chat/schemas.py` và re-export qua `schemas/chat.py` khi cần.
- Mở rộng `services/conversations.py`: tìm hiện hành, xử lý first-send/start-new, khóa phạm vi, kiểm tra ID/chủ/tour và đọc trang mới nhất. Giữ transaction cặp user/assistant/citation; lỗi inference/commit không đổi hội thoại hiện hành.
- Mở rộng `api/conversations.py` để mount route chung và truyền callback trạng thái vào pipeline. Chỉ thay `api/chat.py` và `api/public/chat/router.py` ở phần adapter cần thiết; tái sử dụng fallback, deadline và abort hiện có.
- Bao toàn bộ thời gian chờ khóa, inference và lưu bằng deadline hợp lệ. Không thêm khóa chờ vô hạn. Giữ khóa qua lượt xử lý theo mô hình service hiện tại cho MVP; không thêm hệ thống reserve/commit hai pha. Đo ảnh hưởng giữ connection/transaction lâu trước khi mở rộng tải.
- Khi disconnect trước commit, rollback và dừng inference nếu có thể; nếu DB đã commit nhưng client chưa nhận thì reload có thể thấy lượt đó. Không tự retry POST và không tuyên bố exactly-once khi chưa có idempotency contract.
- Đầu ra: API mới lưu/khôi phục đúng tour và trả SSE sau commit, chưa cần summary.

#### Bước 2 — Khôi phục frontend cho tài khoản và khách

- Sửa `features/chat/TourChatWidget.tsx`: scope theo tour chuẩn, bỏ scene khỏi khóa reset; vẫn chụp scene/mode/highlight lúc gửi. Giữ nhãn phản hồi gốc, không đổi nhãn cũ khi di chuyển.
- Sửa `hooks/useConversationSession.ts` và helper `lib/conversation-storage.ts`: các trạng thái khởi tạo/đang khôi phục/sẵn sàng/gửi/lỗi; chặn gửi trước khi biết hiện hành; quản lý generation và abort cho restore/send/new/auth/tour.
- Sửa `services/chatService.ts`, types liên quan: route tour persisted riêng, nhận ID thật từ SSE, khôi phục metadata/citation, tải trang mới nhất và cursor tin cũ. Giữ đường transient mặc định cho `ChatExperience.tsx` dùng chung hook.
- Với khách: lưu envelope theo tour, kiểm tra TTL khi load/send/visibility/storage, cập nhật hoạt động đúng quy tắc và báo lỗi lưu qua UI sẵn có. Hydrate sau mount để không đọc browser storage trong server render.
- Khi auth đổi ở cùng/khác tab: xóa state cũ trước khi tải chủ mới, không gửi history khách sang account. Khi JWT bị từ chối: yêu cầu đăng nhập lại, không chuyển nội dung tài khoản sang guest fallback.
- Hai tab khách dùng Web Locks API cho read-modify-write và quyền gửi theo hội thoại, kết hợp lease/generation để xử lý tab đóng. Kiểm tra hỗ trợ ở browser mục tiêu; nếu không có cơ chế atomic tương đương thì chỉ cho phiên tạm không đồng bộ với thông báo rõ, không giả vờ multi-tab an toàn bằng localStorage check-then-set.
- Chỉ thêm props cần thiết vào `ChatOverlayWidget.tsx`/`ChatMessageList.tsx` cho khôi phục/tải thêm; giữ thiết kế hiện tại. Khi prepend tin cũ giữ vị trí cuộn, không để effect luôn kéo về cuối. Không phục hồi camera/narration từ chat.
- Đầu ra: phần lưu/khôi phục và reset/hết hạn hoàn chỉnh trước khi bật summary.

#### Bước 3 — Ngân sách token và bộ nhớ tóm tắt riêng

- Mở rộng `services/chat_context.py` để chọn đoạn tin hoàn chỉnh, tính ngân sách và giữ ranh giới summary/history. Dữ liệu tài khoản lấy từ DB; cache chỉ là tối ưu.
- Bổ sung service riêng `services/conversation_memory.py` nếu cần để sở hữu chọn đoạn/cập nhật summary cho cả worker và route khách; không nhét prompt/tác vụ model vào router hoặc model ORM.
- Thêm summary dưới dạng dữ liệu riêng vào DTO và đường `services/tour_chat.py` → `core/llm.py`/`ai/providers/llm.py` → `ai/answering/conversation.py`. Không dùng summary như system instruction hoặc Passage; không tạo citation từ summary.
- Phân giải tham chiếu cũ trong câu hỏi tìm kiếm bằng summary chỉ như gợi ý đối tượng, ưu tiên câu hỏi/scene hiện tại; trường hợp mơ hồ phải hỏi lại. Không thay BM25/RRF/embedding/graph reranking. Nếu chỉ đưa summary vào bước trả lời mà retrieval vẫn không hiểu đối tượng thì chưa đạt yêu cầu.
- Dùng tokenizer của backend hiện tại trên prompt đã dựng và chừa token đầu ra; cache phép đếm chỉ khi hữu ích. Không gọi model sinh văn bản để đếm token; endpoint tokenizer và chat template phải được xác minh ở Bước 0.
- Nếu backlog dài hơn đầu vào một lần tóm tắt, lấy từng đoạn liên tiếp kết thúc ở cặp lượt hoàn chỉnh; chỉ tiến mốc qua đoạn thật sự đã xử lý. Chừa phần gần nhất nguyên văn, không cắt lặng lẽ một đoạn giữa rồi đánh dấu đã bao phủ tất cả.
- Nếu token hóa không khả dụng thì không bật summary theo ngưỡng chưa kiểm chứng; giữ đường context giới hạn đã có và báo hạn chế. Nếu prompt cố định/evidence đã vượt ngân sách thì báo lỗi có kiểm soát, không tự tăng context hay âm thầm sửa chiến lược retrieval.
- Snapshot Redis phải xét cả mốc tin mới nhất và version/mốc summary, hoặc bỏ qua snapshot cho context summary cho đến khi định dạng mới an toàn. Cache miss/Redis lỗi không làm mất memory DB.
- Đầu ra: dựng context và summary được kiểm thử với dữ liệu xác định, chưa tự chạy tác vụ nền vào GPU.

#### Bước 4 — Điều phối inference và thực thi summary có ngưỡng

- Bổ sung một thành phần có trách nhiệm riêng, dự kiến `core/inference_scheduler.py`, dùng Redis sẵn có để quản lý foreground đang chờ/đang dùng và quyền chạy summary trên cùng llama server. Đặt admission HTTP ở `core.llm.llama_http_post` để bao cả provider HTTP hiện tại; các call trực tiếp cùng GPU ngoài điểm này phải được nhận diện trước nghiệm thu.
- Quyết định cấp slot bằng thao tác Redis atomic, không đọc “không có chat” rồi tự start ở process khác. Foreground đăng ký trước khi chờ; background chỉ được bắt đầu khi không có foreground chờ/chạy và còn capacity. Lease có heartbeat/ownership, dọn sau crash và deadline; không dùng metric heartbeat worker làm khóa slot.
- Chỉ ưu tiên giữa các tác vụ chưa bắt đầu, không hứa preempt GPU. Tác vụ summary đang chạy bị giới hạn input/output/timeout để giới hạn mức ảnh hưởng; chat đến sau có thể phải chờ phần còn lại. Nếu mất lease/không còn xác nhận quyền chạy thì hủy/hoãn summary; không cho worker lặng lẽ tiếp tục chiếm model.
- Khi Redis down: không bắt đầu summary mới, chat vẫn giữ khả năng hoạt động hiện có. Tác vụ summary đã được model nhận có thể còn chạy trong thời gian hủy; phải đo và báo rủi ro, không cam kết zero contention. Khôi phục không phát lại vô hạn job cũ.
- Giữ `workers/context.py` làm cache worker. Thêm `workers/conversation_memory.py` cho tài khoản để tác vụ model không chặn heartbeat/cache hiện có; tái sử dụng `context_store.py` cho kết nối/lease/job phần phù hợp, không đổi định dạng hàng đợi snapshot đang có.
- Enqueue summary sau commit và sau khi result chat đã có thể gửi; DB lưu mốc/summary, Redis giữ job gọn với ID. Dedupe một pending/in-flight mỗi hội thoại; coalesce yêu cầu, retry có giới hạn, xử lý lại idempotent và đọc lại dữ liệu chuẩn khi chạy. Không giữ transaction DB mở suốt thời gian model tóm tắt.
- Redis enqueue lỗi không rollback câu trả lời đã commit. Lần chat hợp lệ sau có thể xét lại ngưỡng; không quét toàn bộ DB hoặc backfill summary hàng loạt trong MVP.
- Route khách `/chat/summary` chạy như request ưu tiên thấp sau câu trả lời, kết quả trả trực tiếp về browser; không cần job result store hay endpoint polling. Mỗi guest conversation chỉ một request summary, áp input/timeout và giới hạn tần suất; deferred không tự lặp ngay.
- Frontend kiểm tra lại owner/tour/generation/TTL và mốc bao phủ trước khi lưu kết quả khách. Đóng tab làm mất kết quả không làm mất tin gốc; lần nhàn tiếp theo có thể xét lại phần chưa tóm tắt.
- Đầu ra: account/guest đều có summary có ngưỡng, ưu tiên lượt chat, có đường lỗi và khả năng tắt summary độc lập.

#### Bước 5 — Kiểm thử tích hợp, đo model thật và cập nhật tài liệu

- Thực hiện ma trận 7.6 và checklist mục 8; chỉ chạy targeted checks sau khi có thay đổi source được duyệt. Không lấy mock làm chứng minh khả năng nhớ hoặc độ trễ model thật.
- Đo ba chế độ đã thống nhất trên cùng model/phần cứng/corpus và tập hội thoại; chốt ngưỡng, độ dài summary, dự phòng, timeout và concurrency nền từ kết quả. Có tình huống sửa ý trước đó, đổi cảnh, đại từ mơ hồ và nội dung độc hại trong chat.
- Kiểm tra bằng browser trên luồng tour thật: restore, load older, khách hết hạn, login/logout và phản hồi trễ. Nếu thêm giao diện loading/tải cũ/thông báo lỗi lưu thì chụp và xem ảnh các trạng thái đó; kiểm tra DOM/accessibility cho thao tác không đổi hình thức.
- Cập nhật `apps/backend/CHAT_API.md`, OpenAPI, `docs/tour-guide-mvp.md` và tài liệu MVP này trong phần liên quan. Không đổi các tài liệu kiến trúc khác chỉ để dọn mô tả cũ.
- Đầu ra: kết quả kiểm tra, số đo thực và giới hạn còn lại; chưa tự migrate/deploy/push.

### 7.6. Kiểm thử cụ thể và công cụ hiện có

| Nhóm | File hiện có cần mở rộng / file mới có lý do riêng | Kết quả cần quan sát |
| --- | --- | --- |
| Storage/frontend transport | `tests/conversation-storage.test.ts`, `tests/chat-service.test.ts`, `tests/scene-chat-request.test.ts`, `tests/tour-chat-scope.test.ts` trong frontend | Cách ly chủ/tour; ID SSE thật; lỗi auth; TTL ngay trước/đúng/sau hạn; request mới không mang lịch sử chủ cũ; giữ đường standalone. |
| Hook và lifecycle trình duyệt | Dùng browser thực với ứng dụng; chưa có React hook test harness trong tests đã đọc | A/B/A, đổi scene, refresh, login ở tab khác, hai tab khách gửi đồng thời, request trễ, prepend không nhảy cuộn. Không thay bằng test regex source để tuyên bố lifecycle đúng. |
| API/persistence | `test_chat_conversation.py`, `test_chat_api.py` | Atomic pair/citation, stream lỗi sau headers, current/new-current, rollback, xóa, ownership, tài khoản khóa, trang mới nhất và cursor không trùng/mất tin. |
| PostgreSQL concurrency/migration | Bổ sung test tích hợp đúng DB khi cần, không dựa SQLite để chứng minh locking | Hai first-send chỉ có một current; tab cũ nhận conflict; append/start-new/delete đồng thời không trộn dữ liệu; migration giữ nguyên tin cũ và route legacy. |
| Context và tour | `test_chat_context_regression.py`, `test_tour_context.py`, `test_tour_scope.py` | Summary giúp nối đối tượng, không thành evidence/system; scene hiện tại thắng vị trí cũ; correction trong tin mới không bị summary cũ lấn át. |
| Cache/worker/scheduler | Giữ `test_context_queue.py`; thêm `test_conversation_memory.py` và `test_inference_scheduler.py` nếu tạo hai trách nhiệm mới | Snapshot stale bị bỏ, mốc summary đơn điệu, job dedupe/crash recovery, ưu tiên foreground qua hai process, Redis lỗi hoãn summary nhưng chat không mất lịch sử. |
| Chất lượng/model | Fixture hội thoại và báo cáo đo có đầu vào/tiêu chí độc lập | Nhớ đúng ý cũ sau nhiều lần nén, không bịa khi thiếu chi tiết, không vượt tour/citation; so thời gian tới câu trả lời/hoàn tất khi summary đang chạy. |

Lệnh dự kiến dùng các công cụ đã có, **chưa chạy trong bước kế hoạch**:

- Từ `apps/frontend`: `./node_modules/.bin/tsx --test tests/conversation-storage.test.ts tests/chat-service.test.ts tests/scene-chat-request.test.ts tests/tour-chat-scope.test.ts`.
- Từ repo root, dùng Python environment hiện có: `python -m unittest apps.backend.tests.test_chat_conversation apps.backend.tests.test_chat_api apps.backend.tests.test_chat_context_regression apps.backend.tests.test_context_queue apps.backend.tests.test_tour_context apps.backend.tests.test_tour_scope`.
- Khi có các module test mới, chạy riêng module tương ứng rồi chạy lại nhóm bị ảnh hưởng. Tích hợp Redis/PostgreSQL dùng instance test cô lập được cho phép; không tự dựng toàn bộ Docker, cài dependency hoặc dùng DB production.
- Frontend hiện chỉ khai báo Node test runner + `tsx`; không giả định có sẵn Playwright/React Testing Library. Chọn browser tooling đã cài lúc thực hiện, xin duyệt riêng nếu thật sự thiếu dependency.

### 7.7. Thứ tự phụ thuộc, độ khó và cổng nghiệm thu

| Mốc | Phụ thuộc | Độ khó tương đối | Điều kiện chuyển bước |
| --- | --- | --- | --- |
| Contract/môi trường (0) | Duyệt kế hoạch | Trung bình | Rõ API, model/context/tokenizer và cách chạy test cô lập. |
| Lưu DB + stream (1) | 0; duyệt schema | Cao | Test persistence/ownership/current/concurrency đạt; giữ API cũ. |
| Khôi phục UI/guest (2) | 1 | Cao | A/B/A, scene, auth, TTL và browser lifecycle đúng. |
| Context/summary logic (3) | 0–2 | Cao | Ngân sách và ranh giới dữ liệu/evidence được kiểm tra; không chỉ thêm field DTO. |
| Scheduling/worker (4) | 3; Redis/inference được xác minh | Cao | Ưu tiên qua nhiều process, lỗi/crash/khách đóng tab được xử lý; chưa bật rộng. |
| Đo và nghiệm thu (5) | 1–4 | Cao | Có số đo model thật và tiêu chí mục 8; không hứa SLA chưa đo. |

Tổng thể là thay đổi liên quan frontend, backend, schema và tài nguyên model; không phải chỉ thêm Conversation ID. Không ước lượng số giờ chính xác trước khi kiểm tra môi trường và khả năng tokenizer/điều phối. Có thể nghiệm thu nội bộ phần lưu/khôi phục trước, nhưng không gọi toàn bộ MVP hoàn tất khi phần nhớ bằng summary chưa đạt.

### 7.8. Rủi ro, điều kiện dừng và phát hành

- **Không đủ context thực:** nếu chỉ dẫn/evidence đã chiếm gần hết 4096 token trong cấu hình hiện tại, phải đo và trình lại cách chia ngân sách. Không tự tăng context hoặc đổi model để ép summary vào.
- **Không kiểm soát mọi client cùng model:** nếu tiến trình bên ngoài bỏ qua admission, không thể bảo đảm ưu tiên. Chưa bật summary trên môi trường đó cho đến khi thống nhất đường truy cập; không tự đổi hạ tầng để khóa client khác.
- **Giữ transaction chờ model:** service hiện tại giữ transaction trong lúc inference. Đặt deadline, kiểm tra pool/lock khi chạy đồng thời; nếu không đáp ứng tải nghiệm thu thì báo cần thiết kế lại, không tự mở rộng thành job orchestration hai pha.
- **Giới hạn trình duyệt:** localStorage có quota, dữ liệu không được mã hóa riêng khỏi script cùng origin và người dùng chung browser; TTL là kiểm tra phía ứng dụng. Kiểm tra Web Locks và chốt giới hạn dung lượng trước nghiệm thu guest multi-tab.
- **Summary sai hoặc thiếu:** giữ tin gốc, giới hạn lời hứa nhớ, dùng ví dụ có correction và yêu cầu recall để đánh giá qua nhiều lần nén. Không lấy việc JSON hợp lệ làm bằng chứng summary đúng.
- **Log/trace:** `rag_observation` có chế độ capture nội dung. Kiểm tra cấu hình thực và không thêm log raw chat/summary; không gọi lịch sử khách “chỉ ở local” theo nghĩa dữ liệu không bao giờ tới backend.
- **Worker mới chưa được deploy:** kế hoạch chỉ tạo code/entrypoint và hướng dẫn khi được duyệt triển khai. Khai báo service/env trong Compose hoặc nền tảng deploy là thay đổi hạ tầng, cần phê duyệt bổ sung; không tự bật process dùng GPU.
- **Rollback:** giữ migration cộng thêm và route cũ, có cách tắt summary độc lập. Khi lỗi summary thì quay về chat giới hạn; không drop cột hoặc xóa lịch sử để rollback. Tính năng mới phải báo đúng khả năng đang bật, không tiếp tục hứa nhớ khi bị tắt.

Các hành động cần duyệt riêng sau khi viết code: chạy migration trên môi trường đích, khởi động worker/model hoặc benchmark tài nguyên chưa được cho phép, thay Compose/deploy config, triển khai và push. Duyệt kế hoạch không đồng nghĩa duyệt các thao tác đó.

## 8. Tiêu chí nghiệm thu khi triển khai

- [ ] Khách và tài khoản đều đi A → B → A mà chat A/B không trộn nhau; reload vẫn khôi phục đúng theo nguồn lưu của mình.
- [ ] s0 → s2 → s0 → s2 khôi phục riêng lịch sử từng cảnh; reload giữ đúng phiên, không trộn tin; phản hồi trễ không xuất hiện ở cảnh khác.
- [ ] Cùng tài khoản đăng nhập thiết bị khác khôi phục đúng chat tour, không cần localStorage của thiết bị cũ.
- [ ] Khách đăng nhập không mang câu hỏi, summary hoặc phản hồi đang chạy của khách sang tài khoản; có/không có chat tài khoản đều đúng.
- [ ] Đăng xuất, đổi tài khoản và phản hồi trễ không làm lộ lịch sử của chủ sở hữu trước.
- [ ] Khách ở ngay trước và đúng/sau mốc 7 ngày được xử lý khác nhau; hết hạn xóa cả summary, không chỉ tin nhắn.
- [ ] Mở lại trang không tự gia hạn nếu áp dụng quy tắc hoạt động đề xuất; chat tour B không gia hạn A.
- [ ] Hội thoại dài dùng được ý chính cũ sau reload; cập nhật summary không bỏ sót/trùng đoạn và không ghi đè summary mới bằng kết quả cũ.
- [ ] Ngay dưới ngưỡng không tạo tác vụ; chạm ngưỡng với đoạn chưa tóm tắt thì tạo một tác vụ sau câu trả lời. Mở lại chat không tự tóm tắt chỉ vì thời gian đã trôi qua.
- [ ] Nhiều lượt gửi liên tiếp không tạo quá một tác vụ chờ/chạy cho cùng hội thoại; tác vụ tóm tắt đang chờ nhường tài nguyên cho lượt chat.
- [ ] Khi summary chưa xong, context vẫn trong ngân sách và không giả vờ nhớ đoạn bị bỏ ra; kết quả tóm tắt đến sau khi xóa/hết hạn/đổi phiên không làm sống lại dữ liệu cũ.
- [ ] Lỗi summary/storage/cache không bị hiển thị nhầm là đã lưu hoặc đã nhớ đầy đủ; không mất dữ liệu tài khoản chỉ vì lỗi cache.
- [ ] ID của tài khoản khác, dữ liệu client sửa tay và summary chứa chỉ dẫn độc hại không vượt qua ownership/khóa tour/citation.
- [ ] Hai tab/thiết bị mở và gửi đồng thời không trộn thứ tự lượt, mất lượt hoặc tạo hai hội thoại hiện hành ngoài ý muốn.
- [ ] Đo độ trễ/token và chất lượng trên model thật cho luồng hiện tại, có summary sẵn và summary chạy đồng thời; dùng kết quả để chốt ngưỡng/dự phòng, không chỉ kiểm tra bằng mock.

## 9. Ngoài phạm vi MVP này

- Một hội thoại chung xuyên mọi tour; trí nhớ sở thích toàn tài khoản giữa các hội thoại.
- Tìm kiếm ngữ nghĩa toàn bộ tin nhắn cũ để nhớ chính xác từng chi tiết.
- Đồng bộ lịch sử khách giữa thiết bị hoặc import khách vào tài khoản.
- Giao diện quản lý nhiều hội thoại cho mỗi tour, chia sẻ chat, xuất dữ liệu hoặc phục hồi hội thoại đã xóa.
- Khôi phục camera, vị trí hoặc toàn bộ tiến trình tour chỉ từ lịch sử chat.
- Thay retrieval strategy, embedding model, inference backend hoặc nới quy tắc citation.
- Tự động áp dụng thay đổi cho chat độc lập ngoài tour; hook đang dùng chung nên khi sửa phải giữ nguyên hành vi ngoài phạm vi.

## Kết luận

Lưu DB cho tài khoản là phù hợp; localStorage cho khách là đánh đổi hợp lý để giữ MVP nhỏ. Cần tách rõ lưu lịch sử khỏi giới hạn context: hội thoại không phải bị xóa chỉ vì model không đọc hết được.

Ưu tiên nối lưu/khôi phục và ranh giới tài khoản/tour trước, sau đó bổ sung tóm tắt trong cùng phạm vi MVP. Chưa cần vector hóa lịch sử chat, bộ nhớ xuyên tour hoặc thêm dịch vụ lưu trữ mới.
