# Tăng tải đến 1.000 người và ghi nhận ngưỡng lỗi

Chạy từ repository root, dùng Locust trong môi trường riêng đã có. Bắt buộc
chỉ định URL API (không thêm /api), slug và thư mục output mới cho từng lượt:

```bash
.amp/in/locust-venv/bin/python scripts/loadtest/run_stress.py \
  --url https://your-staging-api.example.com \
  --slug lang-tu-duc \
  --output /tmp/heritage-stress-run-01
```

HTTPS cho staging; HTTP chỉ chấp nhận localhost, 127.0.0.1 hoặc ::1. Script không
biết URL nào là production: người chạy phải chọn đúng môi trường được phép đo.
Không tự cài dependency, bật dịch vụ, chạy hằng ngày hoặc thay đổi database.
Ctrl+C yêu cầu dừng và giữ phần báo cáo đã ghi. Không tái sử dụng output cũ.

## Chạy bằng giao diện web

```bash
.amp/in/locust-venv/bin/python scripts/loadtest/run_stress.py \
  --url https://your-staging-api.example.com \
  --slug lang-tu-duc \
  --output /tmp/heritage-stress-web-01 \
  --web --web-port 8090
```

Mở http://127.0.0.1:8090 trên máy chạy Locust. Lệnh chỉ mở dashboard, chưa tạo
tải. Kiểm tra Host trùng URL đã truyền, rồi bấm Start/Start swarming. Lịch
StressShape điều khiển số người, tốc độ tăng và thời gian; không nhập 1.000
người trực tiếp để nhảy qua các mức. Xem Statistics (RPS, failures, response
time), Charts (số người, RPS, độ trễ) và Failures để theo dõi trực tiếp.

Đến ngưỡng hoặc kết thúc lịch tải, người dùng ảo dừng nhưng dashboard vẫn mở.
Có thể bấm Stop sớm để dừng thủ công; summary ghi interrupted. report.html
được ghi khi lượt chạy dừng, không cần đóng dashboard. Ctrl+C tại terminal
để tắt dashboard. Mỗi lần launch chỉ chạy một lượt: muốn chạy lại, dừng tiến
trình và dùng thư mục output mới để tránh trộn log.

Mặc định port 8089; dùng 8090 như ví dụ nếu demo Locust cũ đang chiếm 8089.
Dashboard bind 127.0.0.1, không mở ra mạng công cộng. Đổi Host trong form bị
từ chối để phép đo luôn dùng đúng máy đích chỉ định. Không thêm --web thì
launcher tiếp tục chạy terminal và bắt đầu tải ngay như trước.

## Lịch tải và ngưỡng

- Tăng **10 → 50 → 100 → 250 → 500 → 750 → 1.000** phiên đồng thời, thêm 10
  người/giây. Giữ mỗi mức **120 giây sau khi đạt số người thực tế**.
- Hành trình: GET danh sách, nghỉ 2–5 giây, GET tour, nghỉ 10–30 giây.
  Chỉ đo hai API đọc; không đăng nhập, chatbot, tải model hay render 3D.
  Đây là closed workload: 1.000 phiên không phải 1.000 request/giây.
- Mỗi giây xét request đã hoàn tất trong **cửa sổ trượt 10 giây**, tối thiểu
  20 mẫu. Ngưỡng: **lỗi ≥5% hoặc p95 ≥5.000 ms**, xét cả tổng và từng route.
  JSON/nội dung sai và timeout 15 giây đều là lỗi, không chỉ HTTP 5xx.
- Nếu luôn có ít nhất một ngưỡng bị vượt trong **30 giây liên tục**, ghi
  snapshot rồi dừng. Đang vượt ngưỡng thì không lên mức tải tiếp theo.
  Task đang chạy có tối đa 20 giây để hoàn tất sau lệnh dừng.
- Nếu không giữ được số người mục tiêu sau thời gian ramp dự kiến cộng 60
  giây, dừng với generator_target_not_reached. Toàn lượt giới hạn 25 phút,
  kể cả khi không đủ mẫu. Không tự tăng thêm sau mức 1.000.
- Chỉ hỗ trợ một LocalRunner. Không dùng master/worker/processes vì bộ ngưỡng
  này chưa tổng hợp distributed. CPU/RAM trong log là của máy tạo tải; cần
  đối chiếu Grafana/server metrics để xác định bottleneck phía server.

## Kết quả

| File | Nội dung |
| --- | --- |
| summary.json | Lý do dừng, snapshot cuối, mức tải hoàn tất và mức sạch gần nhất |
| timeline.jsonl | Mỗi giây: người mục tiêu/thực tế, RPS, lỗi, p95/p99 từng route, CPU/RAM generator |
| timeline.csv | Timeline dạng bảng để mở Excel/vẽ biểu đồ |
| locust_stats.csv, locust_stats_history.csv | Thống kê và lịch sử từng endpoint |
| locust_failures.csv, locust.log | Nhóm lỗi và log tăng tải/dừng |
| report.html | Báo cáo tổng hợp Locust |

Timeline flush mỗi giây, summary ghi qua file tạm rồi thay thế nguyên tử.
HTML được lưu khi dừng ở chế độ web; CSV tổng kết cần shutdown hoàn tất; kill cưỡng bức/mất điện có thể mất
phần chưa ghi. Log chỉ lưu thống kê, không lưu response payload/token.

**threshold_exceeded** là vượt ngưỡng chất lượng đã chọn, không chứng minh
server crash. last_sample cho biết số người thực tế lúc phát hiện.
last_completed_stage_users là mức giữ đủ thời gian; last_clean_completed_stage_users
là mức hoàn tất không ghi nhận vượt ngưỡng trong các snapshot. Chúng chỉ là
quan sát của một lượt, không bảo đảm sức chứa an toàn. CPU generator cao
có thể khiến phép đo không phản ánh giới hạn server.

**maximum_completed_without_threshold** nghĩa là đã giữ đủ mức 1.000 mà chưa
chạm điều kiện dừng; không tuyên bố tìm được giới hạn. interrupted, time_limit
hoặc monitor_error là lượt chưa hoàn tất. Exit code 2 khi dừng sớm; Locust có
thể trả 1 nếu có request lỗi lẻ dù hoàn tất. Đọc summary thay vì chỉ xem exit code.

Kiểm tra offline, không gửi HTTP hoặc tạo người dùng:

```bash
.amp/in/locust-venv/bin/python -m unittest discover \
  -s scripts/loadtest -p 'test_stress*.py'
```
