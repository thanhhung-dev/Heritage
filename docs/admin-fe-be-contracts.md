# Heritage Admin — FE Architecture & BE Integration Contracts

Tài liệu này tổng hợp ánh xạ giữa **thiết kế Figma (`node-id=223-5324`)**, **cấu trúc Frontend Admin (`apps/frontend/`)**, các **endpoint đang hoạt động trên `https://dev-api.worldheritagea.tech/api`**, và **hợp đồng REST chuẩn** đã cài sẵn trên FE để khi viết thêm Backend chỉ cần triển khai đúng DTO là tự động ăn khớp.

---

## 1. Cấu hình môi trường (`apps/frontend/.env.local`)

```dotenv
NEXT_PUBLIC_API_URL=https://dev-api.worldheritagea.tech/api
NEXT_PUBLIC_CHAT_API_URL=https://dev-api.worldheritagea.tech/api
NEXT_PUBLIC_HOME_CONTENT_MODE=heritage
NEXT_PUBLIC_HERITAGE_API_URL=https://dev-api.worldheritagea.tech/api
```

Tất cả Admin API client đều kế thừa `ADMIN_API_BASE_URL` (mặc định bằng `NEXT_PUBLIC_API_URL`) thông qua `apps/frontend/features/admin/api.ts` (tự gắn `Authorization: Bearer <admin_token>`, `Cache-Control: no-store`, không tự động retry các lệnh ghi).

---

## 2. Bản đồ Module FE Admin ↔ Figma ↔ Typed Client

| Màn hình Admin | Route Next.js | Frame Figma | Typed Contracts & Client |
| --- | --- | --- | --- |
| **Login Admin** | `/admin/login` | `303:214` | `features/admin-auth/admin-login.ts` |
| **Dashboard** | `/admin` | `991:439` | `features/admin/ops/{contracts.ts, client.ts}` (`DashboardPage.tsx`, `DashboardView.tsx`) |
| **Tours di sản (Danh sách, Tạo/Sửa, Media & 3D, Xóa)** | `/admin/heritages` (+ R2 browser tại `/admin/heritages/files`) | `1705:5362` – `1705:8466` | `features/admin/heritages/{contracts.ts, client.ts}` + `content-adapter.ts` (`HeritagesPage.tsx`, `HeritageEditorView.tsx`) |
| **Tour workspace — Kịch bản phân cảnh** | `/admin/tours?heritage={id}` | `1705:8556` | `features/admin/heritages/{contracts.ts, client.ts}` (`ToursPage.tsx`) |
| **3D Studio (Camera A→B, Path, Sky, Explore, Hotspots, Preview)** | `/admin/studio/[sceneId]` | `1705:9151` – `1705:11517` | `features/admin/heritages/{contracts.ts, client.ts}` (`StudioPage.tsx`, `StudioInspector.tsx`, `HotspotPanel.tsx`, `DraftPreviewPanel.tsx`) |
| **Audio & Transcript · Cue Editor** | `/admin/audio-transcript` | `1705:10724` | `features/admin/AudioTranscriptPage.tsx`, `AudioPanel.tsx`, `heritages/client.ts` |
| **Document library, Upload, Metadata, Details** | `/admin/documents`, `/upload`, `/metadata`, `/details` (+ R2 raw tại `/admin/documents/files`) | `999:18448`, `999:20173`, `1001:10456`, `1001:10725`, `1001:13376` | `services/knowledge.service.ts`, `services/rag.service.ts`, `features/knowledge/*` |
| **Pending review & Request changes** | `/admin/review-queue` | `1012:1574`, `1001:11056` | `features/admin/ops/{contracts.ts, client.ts}` (`ReviewsPage.tsx`) |
| **Ingestion & RAG Pipelines / Job details** | `/admin/ingestion` (`?job={jobId}`) | `999:19206`, `1001:11315` | `features/admin/rag/{contracts.ts, client.ts}` (`IngestionPage.tsx`) |
| **Members & Create member** | `/admin/members`, `/setup-password` | `999:19488`, `1001:11601` | `features/admin/members/{contracts.ts, client.ts}` (`MembersPage.tsx`) |
| **Roles & permissions** | `/admin/roles` | RBAC extension | `features/admin/ops/{contracts.ts, client.ts}` (`RolesPage.tsx`) |
| **Activity log** | `/admin/audit-log` | `999:19790` | `features/admin/ops/{contracts.ts, client.ts}` (`AuditPage.tsx`) |

---

## 3. Các Endpoint ĐÃ NỐI TRỰC TIẾP với `dev-api` hiện tại

1. **Auth & Identity**:
   - `POST /api/admin/login`, `POST /api/admin/logout`, `GET /api/auth/me`
2. **Tours di sản, Phân cảnh, Cấu hình 3D & Hotspots**:
   - `GET /api/heritages` (đọc danh sách 17 di sản thật từ PostgreSQL)
   - `GET /api/heritages/{heritage_slug}` (đọc chi tiết `overview`, `scenes`, `camera`, `sky`, `voice_clips` MP3/WebVTT trên R2, `interactive.highlights`)
   - `GET /api/admin/heritages/{heritage_id}/scenes` (`SceneList`: `{ items, next_after_sequence }`)
   - `POST /api/admin/heritages/{heritage_id}/scenes` (`{ title, description, sequence? }`)
   - `PATCH /api/admin/heritages/{heritage_id}/scenes/{scene_id}` (`{ title?, description? }`)
   - `DELETE /api/admin/heritages/{heritage_id}/scenes/{scene_id}`
   - `PATCH /api/admin/heritages/{heritage_id}/scenes/order` (`{ scene_ids, expected_scene_ids }`)
   - `GET /api/admin/scenes/{scene_id}/3d-config` & `PUT /api/admin/scenes/{scene_id}/3d-config` (`{ camera, sky_preset_id, model_asset_ids }`)
   - `GET /api/admin/interactive-highlights?scene_id=...`, `PATCH /api/admin/interactive-highlights/{highlight_id}` (`{ artifact_key }`), `GET/POST/DELETE /api/admin/interactive-highlights/{highlight_id}/passages`
3. **Knowledge Documents, R2 Storage & Uploads**:
   - `GET /api/admin/storage/entries`, `POST/PATCH/DELETE /api/admin/storage/folders`
   - `POST /api/admin/uploads`, `POST /api/admin/uploads/{upload_id}/complete`
   - `GET /api/admin/documents`, `POST /api/admin/documents`, `GET/PATCH/DELETE /api/admin/documents/{document_id}`, `GET /chunks`, `GET /download-url`
4. **RAG Pipelines & Indexing Jobs**:
   - `GET/POST /api/admin/rag/pipelines`, `GET/PATCH/DELETE /api/admin/rag/pipelines/{pipeline_id}`
   - `POST /api/admin/rag/pipelines/{pipeline_id}/reindex` (`{ document_ids: UUID[] }`)
   - `GET /api/admin/rag/jobs/{job_id}`

---

## 4. Hợp đồng REST chuẩn cho các Endpoint BE tiếp theo (FE đã gắn sẵn)

Khi bạn viết thêm hoặc deploy các endpoint sau lên `dev-api`, FE sẽ tự động chuyển từ chế độ preview/local-draft sang lưu trực tiếp DB mà **không cần sửa lại component UI**:

### 4.1. Members (đã có sẵn code BE trong `apps/backend/api/admin/members.py` — chỉ cần deploy + chạy `2026-12-01_member_workspace.sql`)
- `GET /api/admin/members`, `GET /roles`, `GET /capabilities`, `GET /libraries`
- `POST /api/admin/members`, `PATCH /api/admin/members/{account_id}`, `POST /api/admin/members/{account_id}/setup-email`
- `POST /api/auth/setup-password`

### 4.2. Admin CRUD Di sản & Voice Clips (`features/admin/heritages/client.ts`)
- `POST /api/admin/heritages` — body: `AdminHeritageWritePayload` (`slug`, `title`, `tagline`, `headline`, `description`, `region`, `lat`, `lng`, `map_zoom`, `launch_date`, `publish_state`, các trường `*_url`), trả về `PublicHeritageOut`.
- `PATCH /api/admin/heritages/{heritage_id}` — body: `Partial<AdminHeritageWritePayload>` kèm `expected_updated_at`.
- `DELETE /api/admin/heritages/{heritage_id}` — body tùy chọn `{ expected_updated_at }`.
- `POST /api/admin/heritages/{heritage_id}/publish` — body `{ publish_state: "draft" | "pending_review" | "published", expected_updated_at }`.
- `POST /api/admin/scenes/{scene_id}/voice-clips` & `PUT /api/admin/scenes/{scene_id}/voice-clips/{clip_id}` — body `AdminVoiceClipWritePayload`:
  ```json
  {
    "voice_id": 1,
    "audio_url": "https://...",
    "captions_url": "https://...",
    "bubble_text": "...",
    "sort_order": 0,
    "vtt_content": "WEBVTT\n\n1\n00:00.000 --> 00:05.000\n..."
  }
  ```
  Response track includes `captions_vtt` (the validated body stored on `voice_clip`). Object storage is optional; `PUT /api/admin/scenes/{scene_id}/audio` still commits the text when R2 is unavailable. Tour playback reads `captionsVtt` from `GET /api/heritages/{slug}/tour`. Apply `apps/backend/migrations/2026-12-11_voice_clip_captions_vtt.sql` before deploy.

### 4.3. Dashboard, Review Queue, Roles RBAC & Activity Log (`features/admin/ops/client.ts`)
- `GET /api/admin/dashboard` → `DashboardSummary` (khi chưa deploy, FE tự tổng hợp số liệu thật từ `/api/heritages`, `/api/admin/documents`, `/api/admin/rag/pipelines`).
- `GET /api/admin/reviews?status=pending&limit=50` → `{ items: ReviewRecord[], next_cursor }`
- `POST /api/admin/reviews` → `{ document_id, expected_revision, note? }`
- `POST /api/admin/reviews/{review_id}/decision` → `{ status: "approved" | "changes_requested", note, expected_revision }`
- `GET /api/admin/roles`, `GET /api/admin/permissions`, `PUT /api/admin/roles/{role_id}/permissions` (`{ permissions: string[] }`)
- `GET /api/admin/audit-log?limit=50&before_id=...` → `{ items: AuditRecord[], next_before_id }`


## Backend completion, 2026-12-02

The versioned Admin implementation and deployment prerequisites are documented
in [the rollout guide](admin-backend-rollout-2026-12-02.md). Use its route table
for the current contracts. Studio uses `GET/PUT /admin/scenes/{id}/studio`;
scene audio uses aggregate `expected_signature` and all tracks. Indexing uses
`/admin/rag/pipelines` and durable `/admin/rag/jobs`, rather than the older
placeholder `/admin/ingestion/jobs`. There is no successful local-draft fallback
when deployed routes are missing. Runtime OpenAPI is generated from the typed
request and response models in `apps/backend/schemas/admin_*.py`.
