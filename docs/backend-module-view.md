# Module View — backend HeritageGraph theo lớp

Đây là cấu trúc **as-built** sau khi chuyển package. Mũi tên biểu thị import hoặc lời gọi, không phải thứ tự chạy của một request hay quy tắc phụ thuộc tuyệt đối. `app.py`, `members_app.py` và `__main__.py` vẫn là các entry point hiện có; `include_router()` nằm trong `app.py`, không có package `routing/` riêng.

```text
┌──────────────────────────────────────── apps/backend/ ────────────────────────────────────────┐
│ app.py (FastAPI) ── include_router() ──▶ api/ (HTTP controllers) ↔ schemas/ (DTO Pydantic)   │
│                                                │                                               │
│                                   ┌────────────┴───────────┐                                   │
│                                   ▼                        ▼                                   │
│                          services/ (nghiệp vụ)     ai/ (retrieval, answering, ingestion)      │
│                                   │                        │                                   │
│                                   ▼                        ▼                                   │
│                    data/ (DB session + ORM)       integrations/ (adapter ngoài)                │
│                                                                                               │
│ shared/ (config, security, observability, utilities) phục vụ nhiều package;                 │
│ workers/context.py là entry point riêng cho context worker.                                 │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
             │                                         │
             ▼                                         ▼
       PostgreSQL                         Redis · OpenSearch · R2 · llama.cpp server · SMTP
                                         MS GraphRAG (tùy chọn, từ services/graphrag.py)
```

`data/db` + `data/models` và `data/common/db` + `data/common/models` **giữ hai SQLAlchemy Base độc lập**; tên package `common` chỉ phân biệt nhánh cũ, không có ý nghĩa gộp bảng hay schema. `integrations/providers` chứa embedding/reranker và facade LLM hiện hữu; `ai/` giữ xử lý câu trả lời, truy xuất và nạp tri thức. `shared/common` giữ riêng các implementation config/security/observability còn được code sử dụng.

Đây là phân nhóm module theo vai trò, **không phải** chuyển sang Clean/Hexagonal thuần: một số router vẫn dùng trực tiếp repository hoặc adapter, và service có thể gọi AI/adapter. PostgreSQL, Redis, OpenSearch, Cloudflare R2, SMTP và runtime mô hình là hệ thống phụ thuộc bên ngoài, không phải các tầng mã nguồn. GraphRAG chỉ tham gia các đường được bật/cấu hình; không phải mọi câu chat đều đi qua nó.
