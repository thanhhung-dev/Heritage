# Tour Manager và 3D Studio — backend authoring

## Phạm vi

Backend tái sử dụng CRUD di sản/scene, upload R2, audio, audit và Studio hiện có.
Đợt này bổ sung tổng hợp Tour Manager, nhập JSON Dev Studio và trả cấu hình authoring
trong API content/preview/public. Frontend chưa được nối API trong đợt này.

Migration `apps/backend/migrations/2026-12-02_admin_scene_workspace.sql` tạo bảng
`admin_scene_workspace` cho cấu hình authoring bổ sung. Cấu hình mặt nước nằm trong
`admin_scene_workspace.settings.water`, camera authoring nằm trong `settings.camera`.
Đây là nguồn cấu hình của API đợt này; không đọc/ghi cột `scene.water` trong migration
mặt nước trước đó. Các cột camera hiện có vẫn lưu vị trí/target và camera path.

Trước khi dùng Admin Studio trên API database, áp dụng migration workspace.
Endpoint `GET /api/admin/scenes/{scene_id}/studio` yêu cầu `admin_scene_workspace`;
lưu cấu hình còn yêu cầu `admin_audit_event`, còn đăng ký model yêu cầu
`admin_asset_upload` và `admin_audit_event`. Các bảng này không tự tạo khi khởi động;
nếu thiếu, API trả 503.
Xem [quy trình rollout Admin backend](../../../docs/admin-backend-rollout-2026-12-02.md)
để áp dụng các migration SQL theo thứ tự trên đúng database.

API public vẫn đọc được di sản cũ khi chưa có bảng workspace (camera mặc định, không có nước).

## Luồng tạo nội dung

1. `POST /api/admin/heritages`: tạo di sản draft.
2. Upload qua `/api/admin/assets/uploads` và hoàn tất xác minh upload theo contract hiện có.
3. `PATCH /api/admin/heritages/{id}`: gắn tài nguyên cấp di sản bằng `expected_updated_at`.
4. `POST /api/admin/heritages/{id}/scenes`: thêm scene. `sequence=-1` là overview;
   các scene tour dùng sequence từ 0. `/scenes/order` sắp xếp với `expected_scene_ids`.
5. `GET /api/admin/heritages/{id}/workspace`: lấy storyboard và các việc còn thiếu.
6. `GET /api/admin/scenes/{scene_id}/studio`: lấy cấu hình và signature mới nhất.
7. `PUT /api/admin/scenes/{scene_id}/studio`: lưu editor, hoặc `POST .../studio/import`
   để nhập JSON Dev Studio.
8. `GET /api/admin/scenes/{scene_id}/preview`: xem payload tour gồm cả di sản draft.
9. `GET /api/admin/heritages/{id}/readiness`, rồi
   `POST /api/admin/heritages/{id}/publish` với `expected_updated_at` và `publish_state`.

Các endpoint quản trị yêu cầu Bearer token ADMIN và trả `Cache-Control: private, no-store`.

## Tour Manager workspace

`GET /api/admin/heritages/{heritage_id}/workspace` trả:

- `heritage`: thông tin di sản theo DTO admin hiện có.
- `scenes`: thứ tự sequence, overview trước; mỗi scene gồm metadata, `models`,
  `model_source` (`exterior`, `interior`, `scene`, `missing`), `configured` và `issues`.
- `readiness`: giữ `ready` và `issues: string[]` tương thích trước đó;
  thêm `details: [{scene_id, field, code, message}]` để giao diện điều hướng đến chỗ sửa.
- `edit_visibility: "immediate"`: thay đổi đã lưu áp dụng ngay vào dữ liệu đang phục vụ.

Nếu scene chọn interior thì cần interior model, không lấy exterior thay thế để báo sẵn sàng.
Readiness kiểm tra asset reference/allowlist, cặp camera hợp lệ và cấu hình nước;
không tải model từ mạng để xác minh hình học hoặc tình trạng HTTP.
Overview cũng được kiểm tra nếu tồn tại. Readiness không thay đổi dữ liệu.

## Nhập file Dev Studio v1

`POST /api/admin/scenes/{scene_id}/studio/import`

```json
{
  "expected_signature": "<signature 64 ký tự từ GET studio>",
  "draft": {
    "version": 1,
    "heritageSlug": "test-heritage",
    "sceneId": 1,
    "sceneKey": "s1",
    "title": "Cổng chính",
    "description": "Nội dung đã biên tập",
    "start": {"position": [1, 2, 3], "target": [0, 0, 0], "up": [0, 1, 0], "fov": 55},
    "end": {"position": [4, 5, 6], "target": [0, 0, 0], "up": [0, 1, 0], "fov": 60},
    "durationSeconds": 18,
    "useAB": true,
    "water": {"position": [0, 0, 0], "size": [100, 200], "effect": "fft", "waves": 0.6}
  }
}
```

`sceneKey` được suy ra từ sequence hiện tại: overview `s0`, scene đầu `s1`.
File xuất trước khi sắp xếp lại scene có thể bị từ chối; mở lại đúng scene và xuất file mới.
Signature phải lấy khi mở nội dung để chỉnh sửa; khi có 409, tải lại và đối chiếu thay đổi,
không tự lấy signature mới rồi ghi đè file cũ mà bỏ qua review.

- 200: trả `StudioState` đã lưu cùng signature mới.
- 401/403: chưa đăng nhập hoặc thiếu quyền ADMIN.
- 404: scene không tồn tại.
- 409: signature cũ, cần tải lại và đối chiếu.
- 422: file sai phiên bản, sai danh tính scene, thiếu hai pose A/B, vector/FOV/nước sai,
  hoặc chế độ path chưa có GLB camera path đã đăng ký.
- 503: thiếu bảng Admin workspace/audit.

Nhập A/B cập nhật title, description, hai pose, up, FOV và thời lượng trong cùng giao dịch;
chọn easing `linear` giống preview Dev Studio, tắt loop và xóa keyframes cũ.
Nhập `useAB=false` giữ camera path/cấu hình camera đã đăng ký, chỉ nhập metadata và nước;
không dùng file này để đăng ký URL GLB mới.
Giữ nguyên audio, model, môi trường, vùng khám phá và hotspot hiện có.
Audit dùng sự kiện `studio.update` hiện có. Lỗi trước commit không để lại metadata lưu dở.

## Quy tắc nước và dữ liệu cho trình xem

Cả `PUT studio` và import đều phân biệt:

- Bỏ qua `water`: giữ cấu hình hiện tại (hỗ trợ client/file cũ).
- `water: null`: tắt nước.
- Object hợp lệ: thay toàn bộ cấu hình nước.

Nước có `position` 3 số hữu hạn trong ±1.000.000, `size` 2 số dương ≤1.000.000;
`color` dạng `#RRGGBB`, `effect: "fft"`, `waves` 0–3, `foam` 0–1,
`unitScale` >0 đến 1000, `seaState: river|storm`, `quality: economy|balanced`.
Các lựa chọn không có giá trị được lược bỏ trong JSON response.

API content public, `/tour`, admin content và preview cùng trả `scene.water` và các trường
camera bổ sung: `duration_sec`, `easing`, `fov`, `loop`, `keyframes`,
`start_up`, `end_up`, `start_fov`, `end_fov`. Các trường camera cũ được giữ nguyên.
Backend truyền dữ liệu này; frontend cần nối client/editor và cập nhật player để sử dụng
các trường camera mới. Chưa có kiểm tra render 3D ở đợt backend.

## Giới hạn xuất bản

Chưa có snapshot nháp độc lập với bản xuất bản. Sửa scene/Studio của di sản đã published
có hiệu lực ngay trong API public; muốn biên tập kín, chuyển di sản về draft trước.
Không đổi retrieval, AI pipeline, database production hay cấu hình triển khai.

## Model xuất hiện theo lời thuyết minh

`scene_highlight` lưu `start_seconds` (số giây hữu hạn, ≥ 0, mặc định 0) và
`end_seconds` (null hoặc số giây hữu hạn lớn hơn `start_seconds`). API content
trả hai trường này trong `scene.highlights`; OpenAPI được sinh từ `SceneHighlightOut`.
`GET /api/heritages/{slug}/tour` ánh xạ sang `playback[sceneKey].timedHighlights`
với tên `startSeconds` / `endSeconds` mà frontend đang dùng, không đổi contract player.
Model hiển thị khi `startSeconds ≤ thời gian narration < endSeconds`; null nghĩa là
không có mốc ẩn, model được dọn khi chuyển scene. Tua lùi áp dụng lại cùng khoảng thời gian.
Các highlight cũ giữ mặc định 0/null, nên vẫn xuất hiện ngay từ đầu scene.

Triển khai cần duyệt môi trường database trước, theo thứ tự:

1. Áp dụng Alembic revision `20261212_scene_highlight_timing` trên đúng database,
   trước khi chạy backend mới. ORM mới yêu cầu hai cột timing; không có fallback
   tự tạo schema khi khởi động.
2. Áp dụng riêng file nội dung `apps/backend/data/db/seed_cung_an_dinh_visitors.sql`
   nếu muốn gắn ba nhân vật đã upload R2 vào Cung An Định s5. Migration cấu trúc
   không tự thêm ba nhân vật này.
3. Chạy backend mới và frontend; mở `/content/cung-an-dinh/s5` không cần query preview.

File seed tìm scene theo slug `cung-an-dinh` và `sequence=4` (route s5), không dùng ID
cố định. Thiếu scene hoặc có nhiều kết quả sẽ hủy giao dịch. File thêm những URL còn
thiếu, không ghi đè vị trí/timing đã chỉnh cho URL hiện có và không xóa highlight khác;
khóa scene trong giao dịch để tránh hai lần chạy file cùng thêm trùng.
Các model dùng nguyên vị trí/hướng xoay/tỷ lệ của preview đã duyệt:

| File trên R2, thư mục `storage/hue/cung-an-dinh/models/visitors/` | Bắt đầu | Kết thúc |
| --- | --- | --- |
| `photographer.glb` | 3 giây | null |
| `pose-v.glb` | 4 giây | null |
| `pose-casual.glb` | 5 giây | null |

Chưa có CRUD timing trong Admin Studio ở phạm vi này. Việc sửa dữ liệu vẫn cần
quy trình database được phê duyệt; không thêm seed vào startup hay vào deploy hook.
Downgrade migration sẽ xóa timing đã biên tập, cần sao lưu trước nếu rollback.

## Kiểm thử

Chạy targeted tests bằng môi trường Python đã có dependencies backend:

```sh
python -m pytest apps/backend/tests/test_tour_authoring.py \
  apps/backend/tests/test_admin_studio.py apps/backend/tests/test_admin_scenes.py \
  apps/backend/tests/test_admin_heritages.py apps/backend/tests/test_admin_audio.py \
  apps/backend/tests/test_scene_config_api.py apps/backend/tests/test_scene_config_schema.py -q
```

Các test HTTP dùng SQLite tạm, xác thực thực và database session riêng; không cần R2,
LLM hoặc kết nối PostgreSQL production. Chưa kiểm thử khóa đồng thời trên PostgreSQL.

### Kết quả xác minh trong đợt triển khai

- Targeted run trên 7 file nêu trên: **44 passed, 20 subtests passed**.
- Coverage theo dòng trên 5 module được đo: **92% tổng**; `schemas/scene_authoring.py`,
  `schemas/admin_tour.py`, `services/scene_authoring.py` 100%, `services/admin_studio.py`
  91%, `services/heritage_readiness.py` 87%. Đo với concurrency `greenlet,thread` để
  theo dõi đúng SQLAlchemy async và FastAPI TestClient.
- Dùng Python 3.12 và các package tương thích đã có trong cache trên máy; không cài hay
  nâng cấp dependency, không chạy full suite/build hoặc dịch vụ bên ngoài.
- Bộ public cũ `test_heritage_api.py` còn **7 failure/subfailure, 30 passed,
  16 subtests passed** do fixture `VoiceClip` thiếu `captions_url`.
  Chạy riêng source trước thay đổi trong thư mục tạm tái hiện đúng 7 lỗi đó.
  Không sửa fixture ngoài phạm vi. Các test public mới trong `test_tour_authoring.py`
  kiểm tra thực tế import → database → public content/tour và chặn draft đều qua.
- `git diff --check -- apps/backend` sạch.
