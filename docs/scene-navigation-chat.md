# Thuật toán gợi ý chuyển cảnh trong Tour Chat

Tài liệu mô tả kiến trúc và thuật toán đầu–cuối cho tính năng **gợi ý chuyển cảnh trước khi giải thích** trong trải nghiệm tham quan 3D của HeritageGraph.

## 1. Nguyên tắc thiết kế

- **Tách biệt định tuyến (routing) và trả lời (answering)**: Danh mục cảnh (tên cảnh, mô tả, điểm tương tác) chỉ dùng để chọn cảnh gợi ý, **tuyệt đối không** trở thành bằng chứng lịch sử (`sources` luôn rỗng `[]` ở lượt gợi ý).
- **Chỉ gợi ý cảnh có thật thuộc đúng di sản đã công bố**: ID cảnh bị khóa bằng `enum` động trong JSON Schema của model và được kiểm tra lại ở backend cùng trích dẫn nguyên văn (`match`) từ metadata cảnh.
- **Không tự ý chuyển cảnh**: Frontend chỉ hiển thị tối đa 3 nút `"Đến [tên cảnh]"` kèm nút `"Giải thích ngay tại đây"`.
- **Giữ nguyên lịch sử riêng từng cảnh**: Mỗi cảnh vẫn có cuộc trò chuyện độc lập (`account + heritage + area + scene` với tài khoản đăng nhập; `localStorage` theo `scope` từng cảnh với khách vãng lai). Chỉ câu hỏi đang chờ (`SceneHandoff`) đi qua ranh giới chuyển cảnh.
- **Tương thích ngược & an toàn lỗi**: Client cũ không gửi `scene_navigation` đi thẳng luồng trả lời bình thường; mọi lỗi planner (JSON hỏng, cắt ngắn, timeout) đều rơi về luồng trả lời hiện tại. Không đổi database schema hay chiến lược retrieval.

---

## 2. Sơ đồ luồng tổng thể

```mermaid
flowchart TD
    U["Người dùng gửi câu hỏi tại cảnh hiện tại"] --> FE1["Frontend đính kèm scene_navigation (suggest hoặc reply)"]
    FE1 --> BE1["Backend: resolve_tour_context()"]
    BE1 --> BE2["Tải danh mục cảnh đã công bố cùng heritage_id (<=40 cảnh, <=4 highlights/cảnh)"]
    BE2 --> BE3["prepare_navigation()"]

    BE3 --> C1{"action là arrived hay answer_here?"}
    C1 -- "Có" --> CONT["continuation_request(): bỏ qua planner, xóa highlight cũ, trả lời ngay câu đang chờ"]
    C1 -- "Không (suggest / reply)" --> C2{"Có other_scenes và trong phạm vi area?"}
    C2 -- "Không" --> RAG["Luồng trả lời RAG / Companion hiện tại"]
    C2 -- "Có" --> BROAD{"Lịch trình, tổng quan, so sánh hoặc xã giao?"}
    BROAD -- "Có" --> RAG
    BROAD -- "Không" --> LLM["Gọi LLM với JSON Schema NavigationPlan"]

    LLM --> C3{"decision == answer_here và action == reply?"}
    C3 -- "Có" --> CONT
    C3 -- "Không" --> C4{"current_scene_matches == true hoặc decision != suggest?"}
    C4 -- "Có" --> RAG
    C4 -- "Không" --> VAL["Kiểm chứng từng destination thuộc other_scenes và match có trong metadata"]

    VAL --> C5{"Còn ít nhất 1 cảnh hợp lệ?"}
    C5 -- "Không" --> RAG
    C5 -- "Có" --> VERIFY["Xác minh vị trí chủ thể: current_scene và các cảnh đích đã kiểm tra"]
    VERIFY --> VOK{"placement=elsewhere và có trích dẫn cảnh đích hợp lệ?"}
    VOK -- "Không / lỗi / không chắc" --> RAG
    VOK -- "Có" --> OFFER["Trả answer_type=suggestion, needs_user_choice=true, sources=[], scene_navigation (<=3 cảnh)"]

    OFFER --> UI["Frontend hiện thẻ 'Đến [tên cảnh]' + lý do + 'Giải thích ngay tại đây'"]
    UI --> ACT1["Bấm 'Đến [tên cảnh]'"]
    UI --> ACT2["Bấm 'Giải thích ngay tại đây'"]
    UI --> ACT3["Nhập câu hỏi mới"]

    ACT1 --> MOVE["Lưu SceneHandoff ở TourChatSession, retire lời mời cũ, router.push(cảnh đích)"]
    MOVE --> READY{"Cảnh đích isSceneReady && !sceneError && lịch sử chat đã sẵn sàng?"}
    READY -- "Lỗi tải cảnh" --> ERR["Hiện navigationNotice lỗi + nút 'Giải thích ngay tại đây', không tự gửi"]
    READY -- "Sẵn sàng" --> ARR["takeHandoff() 1 lần -> gửi action=arrived + target_scene_id"]
    ARR --> CONT

    ACT2 --> HERE["Xóa handoff, retire lời mời -> gửi action=answer_here"]
    HERE --> CONT

    ACT3 --> CANCEL["Xóa handoff, retire lời mời -> gửi action=reply kèm pending_question"]
    CANCEL --> BE3
```

---

## 3. Thuật toán phía Backend

### Bước 1: Chuẩn bị danh mục cảnh (`apps/backend/services/tour_guide.py`)
- Trong `resolve_tour_context(request, db)`: chỉ tải danh mục cảnh khi `request.scene_navigation.action in {"suggest", "reply"}`.
- Truy vấn `navigation_scenes(heritage_id, db)`:
  - Lấy tối đa 40 cảnh thuộc `heritage_id` với `Heritage.publish_state == "published"`, sắp theo `Scene.sequence`.
  - Tạo `scene_key = f"s{row.sequence + 1}"` (overview `sequence = -1` → `s0`, các cảnh tiếp theo `s1, s2, ...`), cắt gọn `scene_title` (≤ 200 ký tự) và `description` (≤ 300 ký tự).
  - Lấy tối đa 4 `InteractiveHighlight` không rỗng (`popup_title`, `popup_text`, ≤ 200 ký tự) cho mỗi cảnh.
  - Danh mục này được gắn vào `TourReplyContext.navigation_scenes` với `exclude=True` nên không bao giờ bị lộ ra API response hay lưu vào DB.

### Bước 2: Định tuyến cảnh (`apps/backend/services/tour_navigation.py`)
Hàm `prepare_navigation(request, reply_context, generate, generation_details)` chạy ở đầu `_answer_in_area()` trong `apps/backend/services/tour_chat.py`:

1. **Nhánh tiếp tục (`arrived` / `answer_here`)**:
   - Bỏ qua hoàn toàn bước gọi model định tuyến để không bao giờ mời chuyển cảnh lần 2.
   - Tạo `continuation_request(request, intent.question)`: thay `message` bằng câu hỏi đã giữ, đặt `scene_navigation = None`, xóa `conversation_context = []`, xóa `highlight_id` và `story_id` cũ (tránh áp bộ lọc highlight của cảnh trước sang câu hỏi mới).
2. **Kiểm tra điều kiện định tuyến (`suggest` / `reply`)**:
   - Nếu câu hỏi ngoài phạm vi khu vực (`question_outside_area`) hoặc không có cảnh nào khác ngoài cảnh hiện tại (`other_scenes` rỗng) → trả về `(request, None)` để đi luồng trả lời bình thường.
   - Câu hỏi tư vấn/lịch trình, tổng quan, so sánh và một số lời xã giao được nhận diện cục bộ thì đi thẳng luồng trả lời, không gọi planner. Việc này chỉ bỏ lời mời chuyển cảnh; câu trả lời vẫn qua cơ chế retrieval/kiểm chứng hiện hành. Câu hỏi đã phân giải từ planner cũng được kiểm tra lại.
3. **Tách `current_scene` và `other_scenes` + ràng buộc JSON Schema**:
   - Payload gửi cho LLM tách rõ:
     - `current_scene`: đối tượng đầy đủ (`scene_id`, `scene_key`, `scene_title`, `description`, `highlights`) của cảnh người dùng đang đứng.
     - `other_scenes`: danh sách các cảnh còn lại trong cùng di sản.
     - `question`, `pending_question` (nếu `action == "reply"`), `area`, `dialogue`.
   - Khóa `enum` của `DestinationMatch.scene_id` chỉ gồm ID các cảnh trong `other_scenes`.
   - Thứ tự trường trong `NavigationPlan` được cố định để hỗ trợ constrained decoding với model nhỏ (Qwen 4B):
     1. `question: str` — làm rõ đại từ từ hội thoại nếu cần, không thêm dữ kiện.
     2. `current_scene_matches: bool` — đánh giá **cảnh đang đứng đã khớp trực tiếp chủ đề câu hỏi chưa** trước tiên.
     3. `destinations: list[DestinationMatch]` (tối đa 3 cảnh, mỗi mục gồm `scene_id` và `match` dài 5–160 ký tự).
     4. `decision: Literal["answer", "suggest", "answer_here"]`.
4. **Xử lý quyết định & kiểm chứng hậu kỳ (anti-hallucination)**:
   - Nếu gọi LLM lỗi hoặc output bị cắt ngắn (`truncated=True`) → ghi log cảnh báo và trả về `(request, None)` (rơi về luồng trả lời chuẩn).
   - Nếu `decision == "answer_here"` và `action == "reply"` → trả về `continuation_request(request, intent.question)` (trả lời ngay câu cũ khi người dùng gõ *"cứ giải thích ở đây"*).
   - Nếu `current_scene_matches == True` hoặc `decision != "suggest"` hoặc `result.question` ngoài phạm vi → trả về `(request, None)` (trả lời ngay tại cảnh hiện tại).
   - Với từng `match` trong `result.destinations`:
     - Chỉ giữ nếu `match.scene_id` tồn tại trong `other_scenes` và chưa trùng lặp.
     - Chuẩn hóa chuỗi (`normalized`) và xác minh `match.match` là **chuỗi con nguyên văn** nằm trong `[scene_title, description, *highlights]` của chính cảnh đó.
     - Tạo `SceneDestination(scene_id, scene_key, scene_title, reason=f"Liên quan: {match.match}")`.
   - Nếu danh sách hợp lệ rỗng → rơi về luồng trả lời chuẩn.
5. **Xác minh vị trí chủ thể trước khi phát lời mời**:
   - Khi có cảnh đích hợp lệ và metadata cảnh hiện tại, gọi thêm một lượt model cùng inference backend, với `task=verify_placement` và schema `PlacementCheck`. Không đổi retrieval, database hoặc public API.
   - Payload gồm câu hỏi gốc, câu hỏi đã phân giải, lịch sử hội thoại đã giới hạn và câu hỏi đang chờ (nếu có), khu di sản, cảnh hiện tại và các cảnh đích đã kiểm tra. Giữ lịch sử để model kiểm chứng cách phân giải đại từ; không đưa toàn bộ danh mục để model chọn lại cảnh.
   - `placement=here`: chủ thể là nội dung tại cảnh hiện tại; `elsewhere`: chủ thể nằm trực tiếp tại cảnh đích; `answer`: câu hỏi không cần chuyển; `uncertain`: metadata không đủ kết luận. Prompt yêu cầu phân biệt tên gọi đồng nghĩa có căn cứ với việc chỉ nhắc tới/chỉ đường/phủ định hiện diện của chủ thể; nếu câu hỏi bị đổi mục tiêu thì trả `uncertain`.
   - Chỉ `elsewhere` mới được phép phát lời mời. Backend xác minh `destination_quotes[].quote` nằm trong metadata đúng cảnh đã được planner chọn, theo ranh giới từ sau chuẩn hóa. ID không thuộc danh sách được chọn không có hiệu lực. Trước khi phát lời mời, `current_quote`, nếu được cung cấp, cũng phải có trong cảnh hiện tại. Các nhánh không chuyển cảnh không dùng quote làm bằng chứng cho câu trả lời.
   - Các quyết định khác, thiếu metadata cảnh hiện tại, JSON lỗi, output cắt ngắn, quote sai hoặc lỗi gọi model đều đi luồng trả lời bình thường. Không chuyển cảnh khi chưa xác minh được.
   - Lượt kiểm chứng này có thể tăng latency cho các câu cần mời chuyển cảnh. Nó vẫn phụ thuộc đánh giá ngữ nghĩa của model; trích dẫn đúng metadata không chứng minh đánh giá ngữ nghĩa luôn đúng.
   - Nếu còn 1–3 cảnh được xác minh → trả về gói `suggestion`:
     - `answer_type: "suggestion"`, `needs_user_choice: True` (thỏa ràng buộc DB `chk_msg_citations` cho tin nhắn không có citation mà không cần migration), `sources: []`, `follow_up_questions: []`, `scene_navigation: SceneNavigationOffer`.

---

## 4. Thuật toán phía Frontend

### 4.1. Quản lý trạng thái vượt ranh giới cảnh (`apps/frontend/features/chat/TourChatWidget.tsx`)
- `TourChatWidget` mount `TourChatSession` theo khóa `${heritage.id}:${heritageSlug}:${authIdentity ?? "guest"}`. Khi đổi di sản hoặc đổi tài khoản, toàn bộ `handoff` và danh sách lời mời đã thu hồi (`retired`) bị hủy sạch.
- `TourChatSession` giữ 2 trạng thái nhẹ:
  - `handoff: SceneHandoff | null` (`messageId`, `originKey`, `question`, `destination`) + `pending` ref để đảm bảo tiêu thụ đúng 1 lần (`takeHandoff`).
  - `retired: Set<string>` để vô hiệu hóa lời mời cũ ngay lập tức (chặn double-click đồng bộ).
  - Nếu người dùng tự chuyển sang một cảnh thứ ba khác cả `originKey` lẫn `destination.scene_key`, `useEffect` tự hủy `handoff`.
- Bên trong, `AreaTourChat` vẫn mount theo `key={currentSceneKey}` để giữ nguyên cơ chế lịch sử độc lập từng cảnh và tự hủy (`AbortController.abort()`) mọi phản hồi cũ về muộn khi đổi cảnh.

### 4.2. Phát hiện cảnh đích sẵn sàng / lỗi (`heritage-tour.tsx` & `useTourPlayer.ts`)
- `useTourPlayer` chỉ báo cáo trạng thái `(currentSceneKey, ready, sceneError)` ra `HeritageTourContext` qua `reportSceneReadiness`, **không thay đổi** camera, controls hay logic tải mô hình 3D.
- `isSceneReady` chỉ `true` khi: đúng `currentSceneKey`, `ready === true`, không có `sceneError` / `modelError`, khớp `engine` và `playback` hiện hành.

### 4.3. Các luồng tương tác của người dùng
1. **Chọn `"Đến [tên cảnh]"` (`selectScene`)**:
   - Kiểm tra `canSend`, khớp `invitation.id`, xác minh `resolveSceneByKey(payload, destination.scene_key)?.id === destination.scene_id`, khác cảnh hiện tại, và `retire(messageId)` trả về `true` (chống bấm nhiều lần).
   - Lưu `handoff` rồi gọi `router.push(sceneUrl(heritageSlug, destination.scene_key))`.
2. **Tự giải thích khi đến nơi (`useEffect` trong `AreaTourChat`)**:
   - Chỉ chạy khi đồng thời thỏa: có `handoff`, `canSend` (lịch sử chat cảnh đích đã khôi phục xong và không đang gửi), `isSceneReady`, không có `sceneError`, và khớp cả `currentScene.id` lẫn `currentSceneKey` với `handoff.destination`.
   - Gọi `takeHandoff(handoff.messageId)` (xóa `handoff` ngay trong ref để không bao giờ gửi 2 lần), sau đó gửi `chat.send(question, undefined, { action: "arrived", question, target_scene_id })`.
3. **Cảnh đích tải lỗi (`sceneError`)**:
   - `isSceneReady` là `false` → không tự gửi giải thích.
   - Hiện `navigationNotice`: *"Chưa tải được [tên cảnh]. Mình chưa tự giải thích tiếp."* kèm nút `"Giải thích ngay tại đây"`.
4. **Bấm `"Giải thích ngay tại đây"` (`answerHere`)**:
   - Lấy `handoff?.question ?? invitation?.sceneNavigation?.question`, thu hồi lời mời, xóa `handoff`, gửi `{ action: "answer_here", question }`.
5. **Hỏi câu mới khi đang chờ chuyển cảnh hoặc có lời mời (`send`)**:
   - Xóa `handoff`, thu hồi lời mời cũ, gửi `{ action: "reply", question: waitingQuestion }` để backend phân biệt câu hỏi mới (thay thế câu cũ) với yêu cầu giải thích tại chỗ (tiếp tục câu cũ).

---

## 5. Ràng buộc an toàn & kiểm thử

- **Validate transport & storage**: `chatService.ts` và `conversation-storage.ts` kiểm tra định dạng `scene_id` (số nguyên dương), `scene_key` (`/^(s0|s[1-9][0-9]*)$/`), độ dài chuỗi và giới hạn 1–3 điểm đến; từ chối URL hoặc đường dẫn lạ.
- **Tách biệt với `follow_up_questions`**: `scene_navigation` là trường riêng trên `ChatOutcome`, không gộp vào `follow_up_questions` hay `suggestions` (disambiguation).
- **Test liên quan**:
  - Backend: `apps/backend/tests/test_tour_navigation.py`, `apps/backend/tests/test_tour_context.py`, `apps/backend/tests/test_chat_conversation.py`.
  - Frontend: `apps/frontend/tests/chat-service.test.ts`, `apps/frontend/tests/tour-scene-navigation.test.ts`.

### Hồi quy hai cảnh cùng chủ đề

- Trường hợp: đang ở S3 có tên “Khiêm Cung Ký – Lời tự thuật của nhà vua”, hỏi “Bia Khiêm Cung Ký là gì?”, và một cảnh khác cũng có metadata về bia.
- Lỗi tái hiện trong test: planner trả `current_scene_matches=false` cùng `decision=suggest`; code cũ xác minh metadata cảnh đích rồi vẫn trả lời mời chuyển cảnh, dù cảnh hiện tại cũng đã khớp.
- Backend hiện kiểm chứng ngữ nghĩa riêng trước khi phát lời mời, thay cho phép khớp cụm từ chung. Test bao phủ chủ đề trong tên/mô tả/highlight, cách gọi khác, chỉ đường tới nơi khác, tư vấn lịch trình tại S0, so sánh, lỗi/cắt ngắn output, quote bịa và ID đích không hợp lệ.
- Chưa có request/response hoặc output planner của lượt lỗi người dùng báo để kết luận chính lượt đó do model nhận sai hay client gửi sai cảnh. Test hồi quy xác nhận đường lỗi trong code bằng output planner giả lập, không phải bằng một lượt gọi model thật.
- Lệnh kiểm tra tập trung: `python -m unittest apps.backend.tests.test_tour_navigation -q`. Test tích hợp ở lớp ứng dụng xác nhận bỏ lời mời sẽ đi tiếp vào luồng trả lời hiện có với nguyên request; lịch trình không gọi planner, còn đề xuất được xác minh sẽ trả lời mời trước khi gọi luồng giải thích.
