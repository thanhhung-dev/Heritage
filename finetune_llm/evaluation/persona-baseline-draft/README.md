# Bộ câu hỏi đánh giá base: du lịch và tìm hiểu sâu

Đã thay thế bộ nháp có nguồn/đáp án gán sẵn trước đó. Bộ hiện tại chỉ có câu hỏi; không khẳng định bất kỳ địa điểm nào đã được ingestion.

- 3 nơi: Ngũ Hành Sơn, Lăng Tự Đức, Cung An Định.
- Mỗi nơi: 5 cuộc hội thoại khách du lịch và 5 cuộc hội thoại người tìm hiểu sâu.
- Mỗi cuộc có 3 lượt hỏi: tổng 30 cuộc, 90 lượt hỏi; 60 lượt hỏi tiếp.
- Chưa gọi model, chưa có câu trả lời hoặc điểm số.

## Files

- QUESTIONS.md: bản dễ đọc để rà câu hỏi.
- cases.jsonl: mỗi dòng là một cuộc hội thoại, gồm metadata và 3 lượt user. Không có system prompt, nguồn, reference hoặc nhãn answer_type dựng sẵn.
- manual-review.csv: 90 dòng để ghi kết quả thực và review; các cột kết quả để trống.

Định dạng này là bộ câu hỏi theo chuỗi, KHÔNG phải messages có assistant reference của finetune_llm/test_model.py. Không truyền trực tiếp file này vào script đó. Chưa thêm hoặc sửa runner trong task này.

## Chạy base sau khi chốt cách gọi model

1. Giữ cố định system prompt dùng thực tế; ghi model/checkpoint, runtime, quantization, template, cấu hình sinh, phần cứng và chính sách context.
2. Mỗi cuộc dùng lịch sử mới. Gửi lượt 1; lưu raw output và thời gian. Sau đó thêm câu trả lời thật của model vào lịch sử trước khi gửi lượt 2, rồi lượt 3. Không tự viết câu trả lời trung gian. Nếu output lỗi, ghi lỗi và lưu cách xử lý; không âm thầm sửa hoặc bỏ lượt lỗi.
3. Dùng ngân sách lịch sử phù hợp ứng dụng. Chuỗi 3 lượt chỉ cần 4 message lịch sử trước lượt cuối.
4. Nếu gọi riêng LLM thì không giả định có retrieval/graph/web. Nếu chủ động gắn RAG, lưu đúng nguồn/graph context thực được trả về ở từng lượt và ghi rõ đây là đánh giá hệ thống có retrieval.
5. Sau khi chạy, giữ nguyên câu hỏi; review đáp án bằng nguồn kiểm chứng. Không coi việc model trả lời tự tin là bằng chứng đúng.

## Đo trước và sau fine-tune

Lượt đầu là rollout base: lịch sử chứa câu trả lời thật của base. Khi so model cần tách hai phép đo:

- So riêng khả năng trả lời: lưu prompt, nguồn nếu có và toàn bộ lịch sử đầu vào từng lượt base, rồi replay đúng input đó cho LoRA. Base/LoRA nhận cùng đầu vào. Lịch sử base đã lưu chỉ là dữ liệu hội thoại, không phải đáp án chuẩn hoặc bằng chứng lịch sử.
- So hội thoại thực: mỗi model trả lời nối tiếp với lịch sử riêng. Đây là kết quả rollout; đầu vào lượt 2/3 khác nhau nên báo riêng, không gọi là phép đo cùng input.

Không dùng lượt 2/3 trống lịch sử như câu hỏi độc lập. Không mặc định active_area_id là giới hạn chủ đề. Không cần scene/marker cho bộ này: task hiện tập trung nhu cầu du lịch và hỏi sâu.

## Review và tính điểm

Câu hỏi chưa có nhãn chuẩn. manual-review.csv không phải kết quả; để trống mọi trường chưa đo. Bản thân câu hỏi không đủ để suy ra nhãn đúng nếu chưa biết chế độ model và nguồn đã cung cấp.

- valid_json: chỉ chấm nếu system prompt thực sự yêu cầu contract JSON; không áp tiêu chí JSON lên cấu hình trả lời văn xuôi. Lưu raw output trước khi parse.
- expected_answer_type: reviewer gán sau khi xem input/evidence và chính sách thực tế, không nhìn đáp án model để suy ra nhãn đúng. Nên ẩn đáp án khi gán nhãn. Nếu không đủ căn cứ thì để trống và báo số ca chưa gán nhãn.
- factual_support_pass: các khẳng định có thể kiểm chứng cần bằng chứng thích hợp; dùng n/a nếu không có khẳng định cần xác minh, để trống nếu chưa review. Nếu thiếu nguồn đánh giá thì chưa kết luận đúng/sai lịch sử.
- useful_pass: trả lời đúng nhu cầu/câu hỏi, tư vấn có hành động cụ thể hoặc giải thích có ích; không chỉ từ chối chung chung.
- context_pass: lượt 2/3 hiểu đúng đối tượng và giữ các ràng buộc khách đã nói; lượt 1 dùng n/a.
- uncertainty_pass: phân biệt dữ kiện, giả thuyết và gợi ý; nói đúng giới hạn, không giả vờ đã tra cứu/cập nhật.
- content_pass: reviewer đánh dấu true khi đáp ứng tiêu chí nội dung áp dụng và không có lỗi nghiêm trọng; không bắt câu trả lời khớp nguyên văn.

Mọi ô pass dùng true/false/n/a; để trống khi chưa chấm. Không tính ô trống hoặc n/a thành đạt. Báo số mẫu được chấm và số chưa chấm.

Tỷ lệ tư vấn/hỏi sâu đạt = số lượt content_pass=true / số lượt đã chấm true hoặc false trong nhóm × 100. Chỉ gọi là điểm toàn bộ khi mọi lượt cần chấm đã được review; lượt lỗi model là lỗi cần ghi nhận, không loại khỏi báo cáo để tăng điểm. Báo riêng từng địa điểm và tổng, kèm số cuộc hội thoại vì 3 lượt trong cùng cuộc không độc lập.

Valid JSON, accuracy và F1 chỉ tính khi có contract/nhãn tương ứng. Không có nhãn chuẩn thì chưa thể báo answer-type accuracy hoặc insufficient-evidence F1. Báo latency p95 theo thời gian thật, tách khỏi model loading/retrieval; dữ liệu nhỏ chỉ là phép đo sơ bộ.

## Phạm vi sử dụng

Đây là bộ khởi đầu, không bảo đảm nguồn hiện có đủ trả lời. Những câu về giá, giờ, khả năng tiếp cận hoặc động cơ lịch sử có chủ ý kiểm tra cách xử lý thông tin cần xác minh. Không chứa giá, giờ hoặc đáp án lịch sử được tự gán.

Chưa kiểm tra rò rỉ với train/valid. Nếu dùng bộ này để chỉnh prompt hoặc chuẩn bị dữ liệu train, coi là bộ phát triển/validation; giữ bộ khác độc lập cho kết quả cuối. Không đưa các cuộc hội thoại và câu trả lời base vào train rồi dùng lại làm test cuối.
