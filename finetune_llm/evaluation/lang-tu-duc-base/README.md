# Đánh giá base — Lăng Tự Đức trước

## Phạm vi

- 5 cuộc hội thoại khách du lịch: sở thích/thời gian, nhu cầu nhóm, khả năng tiếp cận, thời tiết, giá vé/giờ mở cửa.
- 5 cuộc hội thoại tìm hiểu sâu: tên gọi, công năng điện Lương Khiêm, vai trò soạn/khắc văn bia, bố cục và suy luận động cơ, kiểm chứng chuyện kể.
- Mỗi cuộc có 3 lượt hỏi; tổng 30 lượt. Bắt đầu cuộc mới với lịch sử rỗng.
- Chỉ có câu hỏi. Các tiền đề trong câu hỏi cần được model kiểm tra, không phải dữ kiện lịch sử đã xác nhận.
- Chưa chạy base; các ô kết quả và review để trống.

## Files

- QUESTIONS.md: đọc và rà câu hỏi.
- cases.jsonl: 10 chuỗi câu hỏi, không tương thích trực tiếp loader đòi assistant reference trong test_model.py.
- first-turn-requests.jsonl: 10 phong bì request lượt đầu, có method/path/body; khi gọi HTTP chỉ gửi phần body dưới dạng JSON.
- manual-review.csv: 30 dòng để lưu câu trả lời, thời gian và chấm sau khi chạy.

## Gửi vào backend local

Dùng POST http://localhost:8000/api/chat nếu backend thực tế chạy ở địa chỉ đó. Không tự giả định cổng đã được khởi động.

Lượt đầu của mỗi cuộc dùng body trong first-turn-requests.jsonl. Không có scene/marker nên không thêm tour_context hoặc tự đoán heritage_id.

Lượt 2 dùng message từ turns[1], cùng use_rag=true và active_area_id=lang-tu-duc, conversation_context gồm:

1. user: câu hỏi lượt 1.
2. assistant: trường answer THỰC nhận từ backend ở lượt 1.

Lượt 3 dùng message từ turns[2], conversation_context gồm 4 message user/assistant của hai lượt trước. Không đưa toàn bộ JSON response làm nội dung assistant; dùng answer. Mỗi message lịch sử tối đa 2.000 ký tự, tổng tối đa 6.000 ký tự theo ChatRequest. Nếu vượt giới hạn hoặc có HTTP lỗi, lưu lỗi và dừng cuộc đó; ghi các lượt còn lại là không chạy do phụ thuộc, không bịa lịch sử và không tự retry/cắt ngầm.

Lưu chính xác request, HTTP status, response, answer_type, sources, thời gian end-to-end từng lượt và lỗi. Không gửi rubric/đáp án vào model. Không đo riêng thời gian generation từ thời gian HTTP toàn backend.

## Phân biệt số đo

Gọi /api/chat đo cả pipeline backend, bao gồm các lời gọi phân giải ngữ cảnh, retrieval/web và sinh đáp án; không gọi kết quả này là benchmark riêng LLM.

Để đo riêng LLM sau này, cần ghi prompt messages thực cùng bằng chứng đã dùng và raw output model. Backend hiện chỉ trả response đã xử lý nên HTTP 200 hoặc response JSON hợp lệ chưa chứng minh raw JSON của LLM hợp lệ. Không lấy nó điền metric Valid JSON của model.

Chưa xác minh model đang phục vụ là base hay adapter. Trước khi ghi báo cáo Base, lưu tên/checkpoint, hash artifact nếu có, runtime, quantization và cấu hình đang phục vụ. Không coi nhãn thư mục là bằng chứng danh tính model.

Bộ này không có ground truth. Phải review nhãn theo input/policy/evidence và kiểm chứng nội dung trước khi tính accuracy/F1. Tỷ lệ tư vấn/hỏi sâu đạt dựa trên các cột review thực; ô trống nghĩa là chưa chấm. Xem hướng dẫn review chung ở ../persona-baseline-draft/README.md.

Nếu dùng những câu này để sửa prompt hoặc dữ liệu train, gọi là bộ phát triển/validation; giữ bộ khác độc lập cho kết quả cuối.
