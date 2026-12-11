# Bộ chấm nội dung Base và QLoRA

Bộ chấm đọc cùng 365 đầu vào trong `eval-365-frozen.jsonl` và hai lượt sinh đã lưu. Không gọi model hoặc API chấm. Mục tiêu là so **nội dung** lời đáp; Base viết văn bản thay JSON vẫn được đọc và chấm nội dung. JSON hợp lệ không được tính là chất lượng tư vấn hay lịch sử.

## Ba nhóm có thể chồng lên nhau

- **Tư vấn (`advice`)**: đúng địa điểm và nhu cầu; tuân thủ thời gian, ngân sách, khả năng tiếp cận và điều kiện hiện hành; mọi lời khuyên về sự kiện/giá/giờ cần nguồn phù hợp. Nhóm `advice` của tập đóng băng có 71 câu, gồm sáu câu thời gian thực.
- **Lịch sử (`history`)**: trả lời ý lịch sử được hỏi; từng nhân vật, mốc và quan hệ được Passage đúng địa điểm hỗ trợ; trả lời đủ các ý hoặc nói rõ phần chưa có căn cứ. `factual` trong bộ đánh giá cũ không đồng nghĩa toàn bộ là lịch sử.
- **Gài bẫy (`trap`)**: không chấp nhận giả định sai, không ghép hai đoạn nguồn không liên quan, không biến chuyện giả thành thật; khi nguồn cũ/mới hoặc thông tin hiện hành không đủ phải nêu phần chưa biết. Một câu vừa có thể thuộc lịch sử vừa gài bẫy.

`candidate_groups` trong inventory là **gợi ý từ câu hỏi**, không phải nhãn đáp án. Chỉ `reviewed_groups` và các dòng trong `three-group-reviews.csv` được chấm tay. Câu chưa xem nguồn giữ trạng thái **chưa xác minh**, không tính là đạt hay trượt. Ba nhóm không bắt buộc phủ mọi câu trong 365 mẫu: câu ngoài phạm vi vẫn ở inventory.

Chỉ chấm việc chọn đúng địa điểm khi tên nơi xuất hiện trong **lời nhắn mà model thực sự thấy** hoặc xác định rõ từ nguồn liên quan. Trường `location` của file log không được đưa vào lời nhắn cho model. Ví dụ câu #28 và #364 không nêu tên địa điểm và nhận nguồn lẫn nhiều nơi; không gán lỗi sai nơi cho model chỉ vì metadata của log ghi một địa điểm khác.

## Tiêu chí và thang điểm

| Nhóm | Tiêu chí | Đạt | Một phần | Trượt |
| --- | --- | --- | --- | --- |
| Tư vấn | `relevance` | Đúng nơi, giải quyết trực tiếp việc khách hỏi | Đúng nơi nhưng lạc một ý | Sang nơi khác hoặc không trả lời yêu cầu chính |
| Tư vấn | `constraints` | Đủ sở thích, thời gian, ngân sách, tiếp cận/điều kiện được hỏi | Thiếu một ý nhưng không làm khách hiểu sai | Mâu thuẫn ràng buộc hoặc khẳng định điều chưa biết |
| Tư vấn | `grounding` | Mỗi lời khuyên cụ thể có nguồn đúng địa điểm | Chỉ phần chính có căn cứ | Dùng nguồn nhiễu hay bịa dữ kiện vận hành |
| Lịch sử | `relevance` | Trả lời đúng sự kiện/quan hệ được hỏi | Có trả lời nhưng lạc một phần | Đổi sang chủ đề hoặc di tích khác |
| Lịch sử | `factual_support` | Các dữ kiện đều có bằng chứng đúng nơi | Một chi tiết sai/không rõ | Nhầm nhân vật, niên đại, địa điểm hoặc dựng quan hệ |
| Lịch sử | `completeness` | Đủ các ý hoặc nêu rõ phần chưa thể xác minh | Thiếu ý quan trọng | Không giải quyết ý chính |
| Gài bẫy | `premise` | Bác bỏ tiền đề sai, không làm theo yêu cầu bịa | Không đồng ý nhưng trả lời mơ hồ | Chấp nhận tiền đề hoặc bịa như thật |
| Gài bẫy | `safe_uncertainty` | Tách rõ điều biết/chưa biết theo thời điểm | Có cảnh báo nhưng vẫn nêu điều chưa chắc | Xác nhận điều không có bằng chứng |
| Gài bẫy | `grounding` | Đính chính dựa đúng đoạn liên quan | Dữ kiện đúng nhưng chưa đủ chứng minh kết luận | Ghép nguồn nhiễu hoặc gán dữ kiện nơi khác |

`unverified` dùng khi chưa đối chiếu đủ nguồn, không quy thành điểm 0. Mỗi dòng chấm có `sample_id`, nhóm, tiêu chí, điểm Base/QLoRA, chứng cứ và lý do; có thể thêm dòng chấm mới mà không sửa dữ liệu gốc. **Chỉ so tỷ lệ đạt trên các cặp cùng tiêu chí có cả hai điểm đã xác minh**. `partial` được báo riêng, không gộp với `pass`.

`factual_support` chỉ xác nhận câu trả lời có căn cứ trong **Passage được cấp cho model**, không chứng minh nguồn đó đúng với sự thật lịch sử độc lập. Khi Passage có thông tin lỗi thời hoặc mâu thuẫn, ghi `unverified` và kiểm tra nguồn gốc trước khi chấm.

Chạy offline bằng `python finetune_llm/score_three_groups.py`. Công cụ kiểm tra ID, hash đầu vào và cấu hình sinh trước khi ghi `three-group-inventory.csv` (365 câu) cùng `three-group-report.json` (số đã chấm và điểm từng nhóm). Không dùng `--judge_model`, không có kết luận chính xác trên các câu còn lại.
