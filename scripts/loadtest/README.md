# Demo load test staging bằng Locust

Kịch bản tăng tải **10 đến 1.000 người đồng thời**, tự dừng và ghi log ngưỡng lỗi:
xem [hướng dẫn stress test](stress.md). Demo 1/3/5 bên dưới vẫn giữ nguyên.

Kịch bản [`staging.py`](staging.py) chỉ gọi **GET** `/api/heritages` rồi
`/api/heritages/{slug}/tour`. Mỗi người dùng ảo nghỉ 2–5 giây giữa hai request,
và 10–30 giây giữa hai lượt tham quan. Chọn **một** `LOADTEST_DAY` cho mỗi lần
chạy; Locust không tự lên mức ngày sau. Đây là **closed workload** nhỏ để demo
cách đo, không phải stress test hay bằng chứng về sức chứa tối đa.

| Ngày | Số bot tối đa | Thời gian chạy | Cửa sổ lấy số liệu |
| --- | ---: | ---: | --- |
| 1 | 1 | 5 phút | Sau 1 phút đầu, kiểm tra chức năng; mẫu quá ít để kết luận p99 |
| 2 | 3 | 22 phút | Sau 2 phút làm nóng, giữ 20 phút |
| 3 | 5 | 22 phút | Sau 2 phút làm nóng, giữ 20 phút |

Mỗi ngày tăng tối đa một bot mỗi giây đến mức đã chọn rồi giữ nguyên; hết thời
gian thì dừng. Ngày 2 và 3 chỉ chạy sau khi người phụ trách xem số liệu ngày
trước và xác nhận staging vẫn ổn. Không có tác vụ tự động chạy hàng ngày.

Script không đăng nhập, tạo dữ liệu, tải mô hình/âm thanh từ R2, render 3D,
gọi chatbot hoặc chạy frontend. Vì vậy kết quả chỉ phản ánh **hai API đọc**
trong môi trường và dữ liệu được chọn. Đo chat/model riêng; một slot llama.cpp
có thể làm tải AI chi phối hoàn toàn kết quả.

## Chuẩn bị trên máy chạy tải

Không cần cài Locust vào dependencies của backend. Từ repository root trên
macOS/Linux, tạo môi trường riêng (thư mục `.amp/in/` được Git exclude cục bộ):

```bash
python3 -m venv .amp/in/locust-venv
.amp/in/locust-venv/bin/python -m pip install locust
.amp/in/locust-venv/bin/locust --version
```

Trước khi chạy, xác nhận **bạn được phép tạo tải trên staging** và chọn slug
di sản đã xuất bản. URL là **origin HTTPS**, không thêm `/api`; không nhập URL
production hay token vào script. Thay URL ví dụ bằng địa chỉ staging hiện tại:

```bash
export STAGING_API_URL='https://your-staging-api.example.com'
export HERITAGE_SLUG='lang-tu-duc'
export LOADTEST_DAY=1  # đổi thành 2 hoặc 3 vào ngày tương ứng, sau khi duyệt kết quả
printf 'Target: %s/api/heritages/%s/tour\n' "$STAGING_API_URL" "$HERITAGE_SLUG"
curl -fsS "$STAGING_API_URL/api/heritages/$HERITAGE_SLUG/tour" -o /dev/null
```

Lệnh `curl` chỉ là một GET xác nhận route/dữ liệu trước khi demo. Nếu staging
không công khai hoặc cần VPN, chạy Locust từ máy truy cập được staging. Không
thay bằng localhost của máy chạy tải nếu backend thực tế chạy ở máy khác.

## Demo trên giao diện web

```bash
.amp/in/locust-venv/bin/locust -f scripts/loadtest/staging.py \
  --web-host 127.0.0.1 --web-port 8089
```

Mở <http://127.0.0.1:8089>, kiểm tra lại **Host** trùng với
`STAGING_API_URL`, rồi bấm **Start swarming**. Với custom shape, số VU/tốc độ
spawn/thời gian do `LOADTEST_DAY` quyết định; không chỉnh trên UI. Chỉ để một
lượt chạy cùng lúc, và bấm **Stop** ngay nếu staging có lỗi hoặc ảnh hưởng người
dùng khác. Dừng Locust, đổi `LOADTEST_DAY` rồi khởi động tiến trình mới cho ngày
tiếp theo; không đổi biến môi trường khi tiến trình cũ đang chạy.

Trong **Statistics**, đối chiếu hai dòng GET: số request, failures, RPS,
p95/p99 (các cột percentile) và thời gian trung bình. **Charts** cho thấy
số VU, RPS và độ trễ theo thời gian; **Failures** cho biết
HTTP lỗi, JSON sai hoặc thiếu nội dung. Có thể tải CSV từ **Download Data**;
đánh dấu phút bắt đầu/kết thúc khoảng đo, hoặc reset Statistics sau phút 1
(ngày 1) hay phút 2 (ngày 2/3) để không trộn warm-up vào percentile tổng.
Giữ kết quả của **từng ngày riêng**: thời điểm chạy, URL staging, slug, phiên
bản ứng dụng, cấu hình tài nguyên, phiên bản Locust, số mẫu, RPS, lỗi, p95/p99
từng route. Không công bố payload/dữ liệu cá nhân.

Đồng thời xem Grafana **Heritage Observability Baseline** (nếu stack
observability staging đã được bật): request/error/duration theo route và
CPU/RAM/backend, PostgreSQL, OpenSearch, Redis nếu có dashboard tương ứng.
Nếu p95/p99 tăng, xem cùng RPS và lỗi; nếu máy tạo tải quá bận, không quy lỗi
cho backend. Không dùng `/api/health` để thay cho hành trình thật.

## Giới hạn khi trình bày

- 1/3/5 VU là số **phiên đồng thời** theo ngày, không phải RPS. Với closed workload,
  response chậm sẽ khiến RPS giảm; điều này không đo sức chịu tải ở tốc độ
  người dùng đến cố định (open workload).
- Lượng mẫu trong năm phút có thể nhỏ: p99 đặc biệt dễ dao động. Trình bày
  số request và tỷ lệ lỗi bên cạnh percentile, không đặt SLO từ một lần demo.
- Không sang ngày 2/3 nếu xuất hiện lỗi 5xx, timeout, payload sai hoặc dấu hiệu
  staging/máy tạo tải bão hòa. Chưa có SLO được chốt nên báo số liệu thô, không
  tuyên bố đã đạt tải mục tiêu.
- Kết quả là của **staging cụ thể**, không suy ra năng lực production; cache,
  kích thước dữ liệu, cấu hình máy và kết nối mạng đều ảnh hưởng.
- Khi cần tìm breaking point, spike/soak hoặc tải chat, phải thiết kế kịch bản
  và giới hạn riêng rồi xin phê duyệt trước khi chạy lên dịch vụ dùng chung.
