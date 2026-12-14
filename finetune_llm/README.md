# Fine-tune và đánh giá HeritageGraph

Thư mục này dùng Qwen3-4B, **QLoRA 4-bit** và chỉ tính loss trên lượt trả lời
assistant cuối cùng. Đây là workflow riêng với `pipelines/training/` (LoRA
FP16/BF16). Chọn một workflow cho mỗi run; không trộn dataset theo contract cũ
`source_ids`/`follow_up_questions` với trainer này. Không đổi base model giữa
train, merge và export.

Fine-tune học cách đọc nguồn, tổng hợp và tư vấn, diễn đạt tiếng Việt, báo thiếu
bằng chứng và xuất JSON. Backend thực hiện RAG và Tavily. Với tư vấn, backend
truy xuất cả hai trước khi đưa bằng chứng cho model. Training script không tự
thu thập web hoặc coi nội dung teacher sinh ra là một nguồn lịch sử.

## 1. Chuẩn bị và chia nguồn

CSV có các cột:

| Cột | Nội dung |
| --- | --- |
| `question`, `context`, `answer` | Bắt buộc. `context` là nội dung nguồn nội bộ, có thể là một chuỗi, danh sách chuỗi hoặc các block `[Passage id]`. |
| `web_context` | Nội dung web thực đã thu thập và được review; dùng cho mẫu tư vấn có cả nguồn nội bộ và web. Không lấy câu trả lời teacher làm nguồn. |
| `document_id`, `source_id`, `source_url` | Nên có để giữ mọi đoạn cùng tài liệu trong một split. |
| `heritage_id` | Có thể dùng với `--group_by heritage_id` để giữ nguyên di tích ngoài tập train. |
| `scenario` | Tùy chọn: `grounded`, `partial`, `advice`, `multi_source`, `multi_turn_or_social`, `abstain_or_scope`. Với convert, đây chỉ là nhãn nhóm báo cáo. |
| `answer_type` | Tùy chọn cho convert: `answered`, `conversation`, `insufficient_evidence`, `out_of_scope`. |

Chia theo nguồn **trước** khi thêm đoạn nhiễu hoặc gọi teacher. Các hàng có cùng
ID tài liệu, URL nguồn, đoạn nội bộ/web trùng hoặc cùng câu hỏi được gom vào cùng
nhóm, kể cả liên kết bắc cầu. `--group_by` thêm một tiêu chí nhóm bắt buộc;
kiểm tra đoạn trùng vẫn được giữ. Tỷ lệ valid là mục tiêu gần đúng theo kích thước
nhóm. Nếu chỉ có một nhóm độc lập, chương trình dừng thay vì rò rỉ train/valid.
Đoạn giống nhau theo nội dung được phát hiện; các bản diễn đạt khác của một tài
liệu cần có cùng ID/URL. Người chuẩn bị dữ liệu vẫn phải kiểm tra nguồn.

Convert offline, không gọi API:

```bash
python finetune_llm/gen_data.py --mode convert \
  --input_csv /path/to/reviewed.csv \
  --output_file data/run-01/train.jsonl --valid_file data/run-01/valid.jsonl
```

Convert giữ câu trả lời có sẵn, không tự viết lại hoặc tự thêm câu hỏi tiếp nối.
Các câu trả lời cũ phải được review để khớp prompt. `no` được chuyển thành
`insufficient_evidence`; không mặc định mọi CSV chưa có context là mẫu lịch sử
có căn cứ. Output mặc định không append hoặc ghi đè. Chỉ dùng `--overwrite` khi
chủ động thay thế run cũ.

Sinh bằng teacher **có gọi API** (chỉ chạy khi đã quyết định chi phí và dữ liệu):

```bash
export OPENAI_API_KEY=...
python finetune_llm/gen_data.py --mode generate \
  --input_csv /path/to/reviewed.csv \
  --output_file data/run-01/train.jsonl --valid_file data/run-01/valid.jsonl
```

Không đưa secret vào CSV hoặc commit token. Các script đọc biến môi trường hiện
có; không tự load `.env`. Mẫu `advice` chỉ được chọn ngẫu nhiên khi có `web_context`
và nguồn nội bộ. `multi_source` cần ít nhất hai đoạn khác nhau; hai đoạn không đồng
nghĩa với hai nguồn độc lập. Dùng cột `scenario` để chủ động phân bổ các nhóm cần
đánh giá. Chưa có nguồn web thì không tạo nguồn giả để đủ tỷ lệ.

Chương trình kiểm tra cả hai split trước khi ghi output. Teacher hoặc kiểm tra
thất bại sẽ dừng; không âm thầm gán nhãn khác để nhận mẫu. Không dùng output
teacher ngay để train mà chưa review nguồn, nhãn và cách tư vấn.

## 2. Quy tắc nhãn

- `answered`: giải đáp được yêu cầu chính, hoặc tư vấn có căn cứ từ nguồn truy xuất.
- `insufficient_evidence`: thiếu dữ kiện cần xác minh trong yêu cầu; backend có thể
  dùng nhãn này để tìm bổ sung. Vẫn có thể trả lời phần đã biết trong `answer`.
- `conversation`: xã giao hoặc nhớ lại hội thoại; không coi lịch sử chat là sử liệu.
- `out_of_scope`: vượt phạm vi tour thực sự được máy chủ ấn định.

Ví dụ nguồn chỉ ghi người **soạn** văn bia: hỏi người **khắc** phải báo thiếu;
không biến người soạn thành người khắc. Mẫu partial không còn ép `answered` khi
một yêu cầu cần xác minh còn thiếu. Nếu tài liệu thực sự đã có đủ dữ kiện, teacher
được dùng `answered`.

Nguồn mâu thuẫn: nêu khác biệt. Web không tìm được: không nói đã kiểm chứng. Giá
vé/giờ mở cửa cần nguồn phù hợp ngày hỏi; không học thuộc một mức giá làm sự thật
vĩnh viễn. Lời khuyên về phân bổ thời gian là đề xuất, không phải số đo thời gian
đi bộ. Mỗi đáp án phải kết thúc bằng câu hỏi tiếp nối liên quan; dấu `?` chỉ là
kiểm tra định dạng, chưa chứng minh câu hỏi đó hữu ích.

## 3. Kiểm tra trước train

```bash
python finetune_llm/finetune.py --validate_only \
  --train_file data/run-01/train.jsonl --valid_file data/run-01/valid.jsonl \
  --audit_report outputs/run-01/audit.json
```

Lệnh này chạy bằng thư viện Python chuẩn, không tải model, không gọi API. Nó kiểm
tra schema/hội thoại, prompt hiện tại, đáp án có câu hỏi kết thúc, nhãn/URL lộ ra,
mẫu trùng và đoạn nguồn trùng giữa hai tập. Lỗi trả exit code 1. Nó không tự chứng
minh dữ kiện đúng hoặc nhãn thiếu bằng chứng đúng về nội dung.

Muốn đo token, dùng tokenizer đã có trên máy (cần Transformers đã được cài):

```bash
python finetune_llm/finetune.py --validate_only \
  --train_file data/run-01/train.jsonl --valid_file data/run-01/valid.jsonl \
  --tokenizer_path /path/to/local-tokenizer --max_length 2048
```

Không có tokenizer thì báo `token_check=not_run`, không ước lượng token bằng ký tự.
Trainer giữ assistant-only loss và bỏ mẫu quá dài thay vì cắt JSON. Theo dõi số
mẫu bị bỏ trong từng split; nếu nhóm tư vấn bị bỏ nhiều, rút gọn nguồn hoặc điều
chỉnh context theo khả năng GPU và cấu hình phục vụ.

Giữ một **test set độc lập** ngoài train/valid, cùng định dạng `messages`. Không
chọn checkpoint theo test rồi tiếp tục gọi tập đó là test độc lập.

## 4. Đo base và fine-tune

Các lệnh dưới chạy inference bằng vLLM, cần môi trường GPU và dependencies tương
ứng đã được chuẩn bị. Không phải unit test nhẹ. Dùng cùng test set, template,
ngân sách output, seed và cấu hình sinh cho mọi model/checkpoint:

```bash
python finetune_llm/test_model.py --model_path /path/to/base \
  --test_file data/run-01/test.jsonl --max_model_len 4096 --max_tokens 768 \
  --output_csv outputs/run-01/base.csv --output_jsonl outputs/run-01/base.jsonl \
  --report outputs/run-01/base.report.json
python finetune_llm/test_model.py --model_path /path/to/merged-model \
  --test_file data/run-01/test.jsonl --max_model_len 4096 --max_tokens 768 \
  --output_csv outputs/run-01/tuned.csv --output_jsonl outputs/run-01/tuned.jsonl \
  --report outputs/run-01/tuned.report.json
```

Báo cáo ghi JSON hợp lệ, độ chính xác nhãn trên mẫu có nhãn, precision/recall/F1
cho `insufficient_evidence`, câu hỏi kết thúc, nhãn/URL lộ ra, độ dài đáp án,
truncation và latency p50/p95. Không có dữ liệu đo thì dùng `null`, không ghi
100%. JSON sai hoặc reasoning ngoài JSON được tính là lỗi như backend.
Latency đo lượt sinh gồm template/tokenization và inference, không gồm load model,
RAG hay Tavily; không coi đó là latency end-to-end của sản phẩm. Những lượt đầu có
thể chịu chi phí warmup; cần cùng điều kiện phần cứng khi so sánh tốc độ.

So sánh offline bằng JSONL đã xuất (không gọi model):

```bash
python finetune_llm/evaluate_finetuned_model.py \
  --results outputs/run-01/tuned.jsonl --baseline outputs/run-01/base.jsonl \
  --output outputs/run-01/comparison.json
```

So sánh từ chối tập mẫu, input, nhãn, reference hoặc cấu hình sinh khác nhau;
không chỉ chấm trên phần giao nhau. CSV vẫn dùng để xem kết quả và báo cáo đơn
lẻ; dùng JSONL đầy đủ metadata cho so sánh.

## 5. Chấm nội dung và chọn checkpoint

Mặc định báo cáo chỉ có đo tự động. Để gọi API chấm nội dung một cách rõ ràng:

```bash
python finetune_llm/evaluate_finetuned_model.py \
  --results outputs/run-01/tuned.jsonl \
  --judge_model gpt-4o-mini --output outputs/run-01/content-review.json
```

Model chấm được xem nguồn, câu hỏi, dự đoán và reference. Điểm bám nguồn, đầy đủ,
tư vấn và câu hỏi tiếp nối nằm trong `model_judgment`, tách khỏi `automatic`.
Nó không kiểm chứng lịch sử và không thay thế review của người am hiểu. Mẫu chấm
sai schema/không hợp lệ được ghi lỗi và không cộng vào điểm trung bình. Lỗi API
không được báo là đã chấm thành công.
Nếu có cả `--baseline` và `--judge_model`, chương trình chấm cả hai lượt bằng cùng
model/rubric; số lượt gọi API tăng theo tổng số mẫu của hai file. Hội thoại được
đưa cho model chấm để hiểu tham chiếu, không dùng như bằng chứng lịch sử.

Chọn checkpoint bằng valid và review các nhóm khó: soạn/khắc, nguồn cùng chủ đề
nhưng sai đối tượng, nhiều nguồn mâu thuẫn, thiếu một ý, nguồn nhiễu, tư vấn bị
ràng buộc thời gian, giờ mở cửa cũ, hội thoại nối mạch và phạm vi tour. Không chọn
chỉ vì loss nhỏ nhất hay lời văn trôi chảy. Bản đã merge/export GGUF còn phải được
kiểm tra qua llama.cpp và backend với cùng các tình huống trước khi sử dụng.

## Kiểm thử mã công cụ

```bash
python -m unittest discover -s finetune_llm/tests -v
```

Các test dùng dữ kiện giả định, teacher/tokenizer/inference giả lập; không gọi
API, không tải model và không chứng minh chất lượng một model đã train.
