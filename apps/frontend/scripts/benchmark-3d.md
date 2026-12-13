# Benchmark tải model và render 3D

Chạy từ `apps/frontend/`, với frontend có điểm đo benchmark này và di sản có
model truy cập được. Script mở Chrome riêng, chạy tuần tự cold/warm rồi đóng
browser. Không tự build, khởi động server hoặc chạy Locust. Nên đo bản
production build đã được chuẩn bị, vì Next dev có thêm chi phí compile/HMR.

## Chuẩn bị Playwright

Không thêm dependency vào ứng dụng. Dùng package Playwright đã có trên máy:

```bash
export PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs
```

Nếu chưa có, người vận hành có thể cài riêng sau khi cho phép cài công cụ:

```bash
mkdir -p /tmp/heritage-browser-tools
npm install --prefix /tmp/heritage-browser-tools playwright
export PLAYWRIGHT_MODULE=/tmp/heritage-browser-tools/node_modules/playwright/index.mjs
```

Chrome cần được cài sẵn. Mặc định dùng `--channel chrome`, hiện cửa sổ thật.
`--channel chromium` dùng Chromium do Playwright quản lý nếu đã cài.
`--headless` được ghi riêng trong report; không gộp kết quả với phép đo có cửa sổ.

## Chạy

```bash
node scripts/benchmark-3d.mjs \
  --origin http://localhost:3000 \
  --slug lang-tu-duc \
  --seconds 10 \
  --timeout 180 \
  --output /tmp/heritage-3d-report
```

Thay origin/slug bằng môi trường có quyền đo. Script không đổi dữ liệu backend.
Mỗi lần chạy tạo context trình duyệt mới (browser-cold), rồi điều hướng lại
trong cùng context (browser-warm). Cold chỉ nói về cache trình duyệt mới, không
phải cache CDN/R2/backend. Warm không đảm bảo cache hit: kiểm tra cache flags,
status và bytes trong report. Không dùng routing vì nó làm mất hiệu lực HTTP cache.

Chờ model ban đầu sẵn sàng và lượt hoàn thiện texture kết thúc, bấm Start rồi
chọn tối đa ba scene đầu qua các tab điều hướng thật. Mỗi cửa sổ đo gồm click,
chuyển cảnh và playback trong số giây đã chọn; không ép vẽ thêm frame hay đổi
camera controls. Scene thiếu audio/camera chuyển động có thể đứng yên: FPS
thấp khi đó không chứng minh GPU yếu. Giữ Chrome foreground, không đổi tab hoặc
thu nhỏ. Chạy từng benchmark một để các browser không tranh GPU.

## Báo cáo

- `report.json`: CPU/RAM, browser/GPU/viewport, mốc load, request model/decoder
  kể cả Range (duration, bytes trên đường truyền, cache flags), lỗi và frame thô.
- `scenes.csv`: các mốc load và thống kê từng scene của mỗi lượt cache.
- `browser-cold.png`, `browser-warm.png`: screenshot cuối lượt thành công.

Mốc dùng `performance.now()`, tính từ navigation:

| Mốc | Ý nghĩa |
| --- | --- |
| engine-start | Bắt đầu tạo engine |
| model-attached | Model ban đầu đã gắn vào scene |
| model-ready | Engine báo ready sau bước chuẩn bị shader |
| first-model-render | Lần đầu CPU gửi lệnh vẽ có model |
| textures-settled | Callback tải texture ban đầu kết thúc |
| refinement-drained | Hết tác vụ sharpen sau một lượt render/tick |
| first-post-refinement-render | Lần vẽ đầu sau refine/sharpen |

Mốc first-post-refinement-render là tùy chọn: scene đứng yên có thể ngừng vẽ
ngay khi sharpen xong. Script chờ refinement-drained, không ép thêm frame.

`textures-settled` không chứng nhận mọi texture đều tốt: loader hiện có thể
nuốt lỗi nâng texture. HTTP/request failures hỗ trợ chẩn đoán nhưng lỗi
transcode nền có thể không phản ánh qua callback. Benchmark giữ nguyên loader.
`first-model-render` không phải thời điểm pixel xuất hiện trên màn hình hay GPU
hoàn thành. `cpuSubmit*` chỉ là thời gian chạy hàm renderer.render, không phải GPU time.

`renderedFps` = số lần render / toàn bộ cửa sổ đo. Frame intervals lấy từ các
lần thực sự render và giữ gap lớn, không clamp delta. Khoảng đứng yên/chờ tải
vẫn nằm trong cửa sổ, cần đối chiếu scene và frame thô. Kèm min/max pixel ratio,
draw calls và triangles vì ứng dụng tự thích ứng độ phân giải. p95/p99 phải
đi kèm số mẫu; không suy ra sức chứa hệ thống hoặc cam kết 60 FPS. Chưa đo VRAM.

Chỉ query `?benchmark=1` tại landing mới bật điểm đo. Tour thường không tạo
buffer frame. Mỗi scene giới hạn 20.000 mẫu; tràn buffer, tab ẩn, không có frame
hoặc lỗi model khiến lượt đo fail. Thiếu điểm đo/model sẽ timeout. Exit code 1
khi lượt đo fail; report vẫn giữ phần đã chạy. URL resource bỏ query/fragment,
không xuất headers/token; xem lại thông tin môi trường trước khi chia sẻ report.
Request model bị ERR_ABORTED chỉ được coi là đã phục hồi khi cùng URL có request
2xx hoàn tất trong lượt đó; vẫn lưu cả request bị hủy để kiểm tra vòng đời dev.
