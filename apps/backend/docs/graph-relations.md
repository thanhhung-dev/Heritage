# Hỏi đáp quan hệ lịch sử với index Microsoft GraphRAG

Luồng chat dùng graph đã dựng sẵn để tìm thêm passage chứng minh quan hệ.
Đây là adapter truy xuất cục bộ từ artifact Microsoft GraphRAG, không phải
Microsoft Local Search/DRIFT. Không gọi Global Search hoặc LLM để duyệt graph.

```text
Câu hỏi có quan hệ + phạm vi máy chủ xác thực
  → OpenSearch hybrid
  → nhận diện tên thực thể có trong index, tìm đường tối đa 2 cạnh
  → đọc tối đa 8 passage graph từ OpenSearch, kiểm tra nguồn hiện tại
  → gộp, bỏ trùng, rerank nếu bật (giữ trần candidate hiện có)
  → chọn tối đa một nhóm bằng chứng quan hệ đầy đủ trong top-k
  → chọn trích đoạn nguyên văn, fit toàn prompt bằng tokenizer model
  → Qwen trả lời JSON, kiểm tra đủ citation của nhóm
```

## Điều kiện và cấu hình

```dotenv
GRAPHRAG_ENABLED=true
GRAPHRAG_RELATION_ENABLED=true
GRAPHRAG_AREA_ROOTS={"lang-tu-duc":"graphrag/runs/tu-duc-relations-001"}
```

Chỉ đường dẫn do operator cấu hình được đọc. Một câu hỏi đang trong khu chỉ dùng
snapshot riêng của đúng khu, không fallback sang graph toàn cục. Chat không có khu
có thể dùng `GRAPHRAG_ROOT` nếu cấu hình một snapshot toàn cục.
`GRAPHRAG_ENABLED=false` tắt cả mở rộng và gắn graph context;
`GRAPHRAG_RELATION_ENABLED=false` chỉ tắt mở rộng ứng viên.
Không có snapshot hợp lệ thì dùng hybrid và ghi log lý do.

Pipeline index mới xuất `graph-index.json` schema 2: tên thực thể, source/target có
hướng, mô tả quan hệ và passage nguồn. Mô tả do model sinh là gợi ý trong artifact,
không được coi là bằng chứng hay tự chèn vào prompt. `index-ready.json` ràng buộc
checksum của index và manifest. Nhánh chat xác minh bucket, object key,
content hash, SHA-256 text và phạm vi mỗi passage được lấy thêm. Một nguồn thiếu,
cũ hoặc ra ngoài allowlist làm cả đường quan hệ đó không hợp lệ.

Snapshot cũ vẫn dùng được với Global Search; mở rộng quan hệ yêu cầu schema 2.
Tạo snapshot mới theo hướng dẫn [GraphRAG](../../../graphrag/README.md), không sửa
snapshot đã publish:

```bash
python -m pipelines.graph.microsoft_graphrag export \
  --root graphrag/runs/tu-duc-relations-001 --active-area-id lang-tu-duc \
  --env-file .env --limit 20
.venv-graphrag/bin/python -m pipelines.graph.microsoft_graphrag index \
  --root graphrag/runs/tu-duc-relations-001 --env-file .env
```

Export đọc OpenSearch hiện tại; cần kiểm tra các passage đã gắn đúng khu trước.
Index gọi LLM nhiều lần và cần môi trường SDK riêng, chỉ chạy khi chủ động chuẩn bị
dữ liệu. Nếu chỉ cần tạo artifact từ bảng Parquet cũ, hãy dùng bản sao snapshot
riêng và kiểm tra lại toàn bộ trước khi publish; không chạy `graph-index` tại
snapshot đang phục vụ.

## Bằng chứng và giới hạn

Nhận diện tên dựa trên chuỗi chuẩn hóa dấu/chữ hoa có ranh giới từ. Tên khu thêm
vào query được dùng làm phạm vi, không tự trở thành thực thể thứ ba. Với câu chỉ
đối tượng bằng “này”, ưu tiên nhãn cổ vật/cảnh đã gắn vào query. Tên trùng trong
snapshot hoặc hơn hai thực thể rõ ràng thì bỏ mở rộng và giữ hybrid.
Chưa hỗ trợ tự hợp nhất bí danh hoặc phân giải tên trùng bằng model.

Mỗi request xét tối đa 8 đường, mỗi đường tối đa 2 cạnh, mỗi đỉnh duyệt tối đa 64
cạnh. Duyệt được cả hai chiều để tìm kết nối nhưng không đảo hướng quan hệ gốc.
Chỉ giữ một nhóm passage quan hệ đủ chỗ trong top-k; các câu cần trên 2 bước
hoặc nhiều nhóm đồng thời chưa được hỗ trợ. Câu hỏi thường không phát sinh
`get_passages` bổ sung. Candidate rerank không vượt cấu hình đang dùng.

Rerank coi đường quan hệ là một nhóm ở vị trí của thành viên có hạng tốt nhất;
đây là heuristic bảo toàn cầu nối, chưa phải bộ chấm điểm đường được huấn luyện.
Compaction dùng tên thực thể để chọn trích đoạn; nếu không giữ được đủ passage
của nhóm trong context chính thì bỏ cả nhóm. Token fitting cuối giữ metadata nhóm
qua alias citation; ngân sách không chứa nổi một nhóm thì bỏ cả nhóm hoặc từ chối
generation an toàn. Bộ đếm không tự bảo vệ passage chỉ vì câu có từ “liên quan”.

Nếu model cite một thành viên của nhóm mà thiếu thành viên khác, answer gate từ
chối kết quả. Đây là kiểm tra đủ nguồn, không phải xác minh ngữ nghĩa từng mệnh đề.
Nguồn có thể không hỗ trợ mô tả quan hệ do indexer suy ra; model phải đối chiếu
passage gốc, phân biệt liên hệ gián tiếp với quan hệ trực tiếp và không lấp mắt
xích thiếu bằng kiến thức ngoài nguồn. Không coi graph đảm bảo hết ảo giác.

## Demo với model trên Kaggle

Giữ backend/OpenSearch/index tại máy chạy ứng dụng. Kaggle chỉ chạy llama-server
có GPU với đúng GGUF và context đã cấu hình. Đặt `LLAMA_SERVER_URL` đến endpoint
server có thể truy cập từ backend; nếu dùng kênh chuyển tiếp riêng về localhost:

```dotenv
INFERENCE_BACKEND=llama_server
LLAMA_SERVER_URL=http://127.0.0.1:18080
LLM_CONTEXT_TOKENS=4096
```

Port 18080 là ví dụ cổng chuyển tiếp, không phải cổng tự được tạo. Chuẩn bị kênh
kết nối riêng hoặc proxy có kiểm soát truy cập; không mở public model server không
xác thực. Backend cần truy cập cả `/apply-template`, `/tokenize` và
`/v1/chat/completions`. Graph index offline có thể gọi cùng server bằng
`GRAPHRAG_API_BASE=<server>/v1`. Không chạy indexing và demo cùng lúc trên một
model server. Không cần cài SDK Microsoft vào môi trường backend để hỏi quan hệ.

Các thay đổi này không tự tạo tunnel, mở notebook, cài package, tải model hay
chạy index. Cần đo TTFT, tổng thời gian p50/p95 và chất lượng trên model/GPU thật.
So sánh cùng bộ câu hỏi với `GRAPHRAG_RELATION_ENABLED=false/true`; ghi tỷ lệ lấy
đủ nguồn, câu trả lời đúng và trích nguồn hỗ trợ từng mắt xích. Không chỉ đo số
câu trả lời được hoặc nguồn được chọn.

## Quan sát

Xem log `graph_relation_skipped`, `graph_relation_fallback`,
`graph_relation_selection`, `graph_context_skipped` và `passage_selection`.
Nguồn tham gia nhóm có `retrieval_methods` chứa `microsoft_graphrag`; nhãn này
chứng minh nguồn tham gia truy xuất, không chứng minh tính đúng của câu trả lời.
Lỗi phụ thuộc chỉ ghi loại lỗi, không log URL riêng, nội dung nguồn hay token.
