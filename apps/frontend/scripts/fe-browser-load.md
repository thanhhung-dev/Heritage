# Dashboard và kiểm thử FE deploy bằng trình duyệt

`fe-browser-load.mjs` mở Chrome headless, mỗi người dùng là một browser context
riêng có một page. Mỗi 20 context dùng một tiến trình Chrome. Đây là phiên
trình duyệt thực thi JavaScript/WebGL, không phải HTTP VU, không phải 1.000
thiết bị vật lý hay 1.000 tiến trình Chrome. Không cài dependencies hoặc tự deploy.

## Đầu vào và điều kiện chạy

- URL FE đã deploy được phép tạo tải; không suy ra URL FE từ URL API.
- Chrome và Playwright có sẵn. Đặt `PLAYWRIGHT_MODULE` đến `playwright/index.mjs`
  hiện có; xem `benchmark-3d.md`.
- Bản deploy phải có điểm đo `?benchmark=1`, mốc `model-ready`, `model-error`
  và buffer frame như `features/tour/three/benchmark.ts`. Thiếu điểm đo sẽ timeout,
  không được ghi thành công. Script không tự đưa code local lên deploy.
- Máy chạy tải phải đủ RAM/GPU/CPU/băng thông. Dùng pilot để định cỡ; không mở
  ngay 1.000 tour trên M4 16 GiB. Nếu cần nhiều máy, phải bổ sung điều phối và
  đồng bộ thời gian trước khi tuyên bố 1.000 phiên đồng thời trên cả cụm.
- Tài nguyên model/audio thật được tải từ CDN/R2; cần tính băng thông. Model
  trong báo cáo local khoảng 163 MB, 1.000 lần tải mới tương đương khoảng
  163 GB chỉ riêng model; đây là phép nhân từ local, chưa phải traffic đo deploy.

## Chạy từ apps/frontend

Pilot một phiên, kiểm tra dashboard và log rồi mới tăng tải:

```bash
node scripts/fe-browser-load.mjs --origin https://YOUR-FE-HOST \
  --slug lang-tu-duc --max 1 --hold 30 --output /tmp/heritage-fe-deploy-pilot
```

Sau khi xác nhận pilot, máy chạy tải và phạm vi tạo tải phù hợp:

```bash
node scripts/fe-browser-load.mjs --origin https://YOUR-FE-HOST \
  --slug lang-tu-duc --max 1000 --hold 120 --spawn 1 \
  --output /tmp/heritage-fe-deploy-1000
```

Mỗi output phải là thư mục mới. Mặc định `--max 1`, không tự tạo 1.000 phiên.
Lịch: 1 → 10 → 50 → 100 → 250 → 500 → 750 → 1.000 (cắt ở `--max`).
Mỗi mức giữ tối thiểu `--hold` giây và yêu cầu từng phiên có ít nhất một lượt
hoàn tất trong khoảng giữ tải. Các phiên lặp hành trình cho đến khi kết thúc.
`--spawn` là tốc độ tối đa (tạo context chậm có thể làm tốc độ thực tế thấp hơn).

Hành trình: Home → Explore → Library → tour Tự Đức → Start → ba scene.
Kiểm tra đúng origin/path, main hiển thị, không tràn ngang, model ready,
loading overlay hết và có renderer submission sau mỗi lần chọn scene.
Desktop/mobile viewport xen kẽ; mobile vẫn dùng Chrome desktop và GPU của
máy tạo tải, không giả lập đầy đủ thiết bị/mobile network. Không đăng nhập,
chat, ghi dữ liệu hoặc sửa backend.

Dashboard ghi số context đang chạy, không coi session chưa mở hoặc chỉ được
cấu hình là tải đạt được. Việc giữ context mở không có nghĩa mọi context
đang gửi request cùng thời điểm. Render submission không chứng nhận pixel/GPU
hoàn tất; chụp hình/kiểm tra chức năng và FPS riêng trước/sau lượt tải bằng
`benchmark-3d.mjs`, không lấy FPS dưới tranh GPU làm hiệu năng thiết bị thật.

## Điều kiện dừng và bằng chứng

- Trong 30 giây liên tục: CPU toàn máy ≥95%, RAM trống <8%, event loop lag
  ≥2.000 ms, hoặc ≥5% lượt thất bại trong cửa sổ 10 giây với ít nhất 20 lượt.
- Page crash, browser disconnect, lỗi khởi tạo, không đạt số context sau ramp
  cộng timeout và 60 giây, hoặc không đủ coverage sau hold cộng 6 timeout.
- Giới hạn toàn lượt 60 phút; Ctrl+C/SIGTERM lưu phần đã chạy.
- Đây là điều kiện bảo vệ lượt đo, chưa phải SLO đã thống nhất. Lỗi JS, HTTP
  ≥400, lỗi mạng không phải ERR_ABORTED làm lượt hành trình thất bại. Request
  bị hủy được đếm riêng vì navigation có thể hủy audio/prefetch.

`dashboard.html` tự refresh 5 giây khi đang chạy, có thể mở trực tiếp.
`summary.json` cập nhật mỗi giây qua file tạm/rename. `timeline.jsonl`,
`pages.jsonl`, `events.jsonl` chứa bằng chứng theo thời gian. Metrics percentile
giới hạn 20.000 mẫu gần nhất mỗi phép đo, không tách cold/warm; không tính
RPS từ số hành trình. Kết quả exit 2 khi chưa hoàn tất hoặc có lỗi quan sát.
Không xuất headers/token/query của request. Xem lại tên host/path trước khi chia sẻ.
CPU/RAM là của máy tạo tải; cần đối chiếu Grafana server để quy kết bottleneck.

Tạo dashboard đối chiếu báo cáo local đã có, không gửi HTTP:

```bash
node scripts/fe-dashboard.mjs \
  --ui /tmp/heritage-fe-check-20261213/ui-report.json \
  --three /tmp/heritage-fe-check-20261213/desktop-3d/report.json \
  --output /tmp/heritage-fe-dashboard-20261213
```

Lượt tải có thể nhận `--local-summary /path/to/local-summary.json` để hiện cả
hai môi trường. Hoặc xuất lại dashboard với `fe-dashboard.mjs --load summary.json`
cùng hai đầu vào local.

Kiểm tra offline (không mở Chrome/gửi HTTP):

```bash
node --test tests/fe-browser-load.test.mjs
```

RAM trống lấy từ hệ điều hành, chưa phản ánh đầy đủ cache có thể thu hồi trên macOS. Chạm ngưỡng này là lý do dừng thận trọng, không chứng minh website quá tải.
