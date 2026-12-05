# Microsoft GraphRAG — index, quan hệ lịch sử và Global Search

Package chính thức `graphrag==3.3.0` xây index thực thể/quan hệ và community reports.
Chat dùng adapter cục bộ từ index để tìm passage chứng minh quan hệ lịch sử, không
gọi Global Search. Endpoint Global Search riêng dành cho câu tổng quan.
Xem [tích hợp hỏi đáp quan hệ và cấu hình Kaggle](../apps/backend/docs/graph-relations.md).

```text
OpenSearch passage text + checksum + phạm vi khu
  → snapshot input + source-manifest.json
  → Microsoft GraphRAG workflows → Parquet/community reports
  → /api/graphrag/query → Global Search → answer + community provenance về R2
```

## Phạm vi MVP

- Global Search riêng và adapter truy xuất quan hệ từ index; **chưa có Microsoft Local/DRIFT Search**.
- Dùng OpenAI-compatible completion server 8080 hiện có; không tự bật/thay model.
- Chạy các workflow chính thức, bỏ claims và text embeddings vì Global Search không cần vector index. BGE của luồng hybrid giữ nguyên.
- Một request GraphRAG mỗi backend process; request trùng lúc nhận 503 thay vì dồn tải model. Với nhiều backend workers, giới hạn này không phải khóa toàn hệ thống.
- GraphRAG chạy subprocess trong `.venv-graphrag`, không đưa pandas/pyarrow/LiteLLM vào môi trường backend.
- Snapshot chỉ sẵn sàng sau khi indexing không có workflow error, bảng không rỗng và có đầy đủ lineage về manifest. Không phục vụ snapshot đang index hoặc đã bị sửa sau khi publish.
- Index/Global Search cần worker/venv riêng, chưa được đóng gói trong backend image. Chat chỉ cần mount snapshot đã publish và đọc passage OpenSearch, không chạy worker.

## 1. Cài môi trường riêng (Python 3.12)

Chạy tại thư mục gốc repository:

```bash
uv venv .venv-graphrag --python 3.12
uv pip install --python .venv-graphrag/bin/python -r graphrag/requirements.txt
```

Package có nhiều dependency. Không cài vào `.venv` đang phục vụ backend. Phiên bản GraphRAG được pin, nhưng đây chưa phải transitive lockfile cho mọi platform.

## 2. Xuất một snapshot nhỏ từ OpenSearch

Môi trường export cần dependencies backend và cấu hình `OPENSEARCH_URL`,
`OPENSEARCH_INDEX`, cùng username/password nếu server yêu cầu, trong environment
hoặc `.env`:

```bash
.venv/bin/python -m pipelines.graph.microsoft_graphrag export \
  --root graphrag/runs/thien-mu-001 --env-file .env --limit 5
```

Mặc định chọn theo passage ID tăng dần. Muốn chọn chính xác thêm `--passage-ids 18 19 20 21 22`; kiểm tra ID thuộc dữ liệu bạn muốn trước khi chạy. `--limit` vẫn áp dụng khi chỉ định ID.

Export chỉ đọc OpenSearch và tạo dữ liệu local; không sửa hoặc xóa nguồn. Mỗi
passage thành file `passage-<id>.txt`, kèm manifest chứa passage ID, bucket,
object key, content hash, SHA-256 text và nhãn. Thêm `--active-area-id lang-tu-duc`
để tạo snapshot riêng của khu; mọi nguồn phải có tag đúng khu. Đường dẫn snapshot
phải chưa tồn tại; lỗi đọc nguồn không publish snapshot một phần.

## 3. Kiểm tra cấu hình rồi lập chỉ mục

`settings.yaml` được copy từ `graphrag/settings.example.yaml` lúc export. Các biến completion mặc định dùng server local; có thể đặt trong `.env`:

```dotenv
GRAPHRAG_MODEL=local-model
GRAPHRAG_API_BASE=http://127.0.0.1:8080/v1
GRAPHRAG_LLM_API_KEY=local-not-a-secret
```

Nếu server kiểm tra model ID, dùng ID từ `GET http://127.0.0.1:8080/v1/models`. Nếu dùng dịch vụ bên ngoài, cấu hình URL/key phù hợp và xét quyền gửi dữ liệu ra ngoài trước khi index. Script không tự chuyển sang nhà cung cấp trả phí.

```bash
.venv-graphrag/bin/python -m pipelines.graph.microsoft_graphrag index \
  --root graphrag/runs/thien-mu-001 --env-file .env
```

**Indexing gọi LLM nhiều lần, không phải một lần cho cả kho.** Bắt đầu từ 2–5 đoạn, kiểm tra tải và chất lượng trước khi tăng. Cấu hình mẫu dùng concurrency 1 và context budget nhỏ; budget là phần dữ liệu, không phải toàn bộ prompt cộng output. Model phải làm được extraction theo định dạng và community report JSON. Chat thông thường chạy được không bảo đảm GraphRAG indexing thành công.

Chỉ khi hoàn tất mới có `index-ready.json`. Bảng graph rỗng hoặc extraction lỗi thì không publish; không tạo dữ liệu giả để vượt kiểm tra. Không sửa/reindex snapshot đang phục vụ: export một thư mục mới, index, kiểm tra rồi đổi `GRAPHRAG_ROOT`. Không chỉnh settings của snapshot đã publish.

## 4. Query trực tiếp và bật endpoint

Trước khi bật backend, kiểm tra worker:

```bash
printf '%s' '{"message":"Những chủ đề chính trong tập tài liệu này là gì?","community_level":0}' | \
  .venv-graphrag/bin/python -m pipelines.graph.microsoft_graphrag query \
    --root graphrag/runs/thien-mu-001 --env-file .env
```

Sau khi index/query thành công, đặt trong `.env` rồi khởi động lại backend:

```dotenv
GRAPHRAG_ENABLED=true
GRAPHRAG_ROOT=graphrag/runs/thien-mu-001
GRAPHRAG_PYTHON=.venv-graphrag/bin/python
GRAPHRAG_QUERY_TIMEOUT=180
```

```bash
curl http://127.0.0.1:8000/api/graphrag/query \
  -H 'Content-Type: application/json' \
  -d '{"message":"Những chủ đề chính trong tập tài liệu này là gì?","community_level":0}'
```

Endpoint chỉ nhận câu hỏi và community level (mặc định 0), **không nhận đường dẫn file hoặc lệnh index từ client**. Chưa bật, snapshot lỗi, model lỗi, busy hoặc timeout trả 503 an toàn; không âm thầm giả làm kết quả hybrid. Timeout hủy worker; server LLM có thể còn cần thời gian phát hiện kết nối đã đóng. Câu hỏi trống/quá dài hoặc level ngoài 0–10 trả 422; level phải tồn tại trong snapshot.

## 5. Chat truy xuất quan hệ cục bộ, không gọi Global Search

`/api/chat` tìm hybrid rồi mở rộng tối đa 2 cạnh cho câu hỏi quan hệ, lấy passage
nguồn còn khớp snapshot trước khi rerank và chọn context. Giữ đủ nhóm bằng chứng
và citation của chuỗi. Chỉ bật mở rộng khi có snapshot schema 2 hợp lệ; lỗi graph
thì quay về hybrid và ghi lý do. `GRAPHRAG_RELATION_ENABLED=false` tắt mở rộng.

Câu tổng quan dùng `POST /api/graphrag/query`. Endpoint đó vẫn chạy `global_search`. Chat không gọi hộ.

Chat kiểm tra checksum graph-index/manifest và passage hiện tại. Endpoint Global
Search kiểm tra toàn bộ bảng snapshot. Tạo snapshot mới bằng pipeline index để có
schema 2; không sửa artifact đang publish. Tên quan hệ do model trích xuất không
thay thế passage gốc và chưa được kiểm chứng như một mệnh đề lịch sử.


## Dẫn nguồn và giới hạn tin cậy

Response của endpoint Global Search riêng có `answer`, `snapshot_id`, `context_reports`, `sources`, `source_scope="community_context"`, `grounding_verified=false`.

`sources` là **các passage thuộc community reports đã cấp cho truy vấn**, không phải khẳng định từng nguồn chứng minh từng câu. Global Search dùng report tổng hợp, không trực tiếp đọc lại passage R2 ở mỗi query. Model có thể tạo citation sai; adapter này không xác minh từng citation hay từng mệnh đề. Giữ nguyên `[Data: Reports (...)]` để đối chiếu với `context_reports`; report ID chỉ có ý nghĩa trong snapshot đó.

Với GraphRAG 3.3.0, report ID trong context là **community ID**, không phải UUID, chỉ số dòng hay `human_readable_id` của bảng report. Adapter nối community/level → text unit → document filename → manifest → passage R2; thiếu liên kết thì query thất bại, không tự đoán nguồn. Các quan hệ do LLM sinh vẫn cần kiểm tra trước khi coi là dữ kiện.

Trong Langfuse, xem `graphrag.request` → `graphrag.global_search`: câu hỏi, response, snapshot ID, community level, số report/nguồn và thời gian worker. `OBSERVABILITY_CONTENT_CAPTURE` vẫn kiểm soát nội dung. MVP này **chưa xuất từng lượt map/reduce, token usage hay chi phí bên trong subprocess** sang Langfuse. Không mặc định đây là trace generation chi tiết như luồng hybrid.

## Kiểm thử tích hợp

Hai môi trường có bộ kiểm thử riêng, không cần gọi model:

```bash
LANGFUSE_ENABLED=false .venv/bin/python -m unittest apps.backend.tests.test_microsoft_graphrag
.venv-graphrag/bin/python -m unittest pipelines.graph.test_microsoft_graphrag
```

Bộ đầu kiểm tra export, provenance, API, virtualenv isolation, lỗi subprocess, timeout và snapshot bị sửa. Bộ thứ hai dùng cấu hình, kiểu kết quả workflow và Parquet của SDK thật, nhưng stub lời gọi indexing/search để kiểm tra adapter độc lập với chất lượng LLM. Chúng không thay cho lần chạy index/query thật trên dữ liệu R2.

`apps.backend.tests.test_chat_graphrag` chạy với `PASSAGE_TEST_DATABASE_URL` trỏ PostgreSQL có pgvector. Bộ này dùng TEMP table, không ghi DB/R2 lâu dài; kiểm tra hợp nhất candidate, rerank, nguồn snapshot cũ/khác bucket và hybrid fallback. Tắt `GRAPHRAG_ENABLED=false` khi chạy các kiểm thử hybrid khác để không gọi model thật ngoài ý muốn; kiểm thử tích hợp tự bật GraphRAG với worker giả lập có kiểm soát.

## Nguồn API

- [Microsoft GraphRAG v3.3.0](https://github.com/microsoft/graphrag/releases/tag/v3.3.0)
- [Official build_index API](https://github.com/microsoft/graphrag/blob/v3.3.0/packages/graphrag/graphrag/api/index.py)
- [Official global_search API](https://github.com/microsoft/graphrag/blob/v3.3.0/packages/graphrag/graphrag/api/query.py)
