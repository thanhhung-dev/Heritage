# Observability

Compose chạy Prometheus, Loki, Grafana và Alloy trên `heritage-network`. Chỉ Grafana bind loopback. Prometheus, Loki và Alloy không publish cổng. Không còn Langfuse, ClickHouse, MinIO hay Tempo trong Compose. SDK Langfuse trong backend vẫn fail-open khi `LANGFUSE_ENABLED=false`.

Promtail hết LTS ngày 2026-02-28. `observability/promtail.yaml` chỉ còn để tham chiếu; log đi qua `observability/alloy.alloy`.

## Chạy

Từ repository root, sau khi `.env` đã có `POSTGRES_PASSWORD`:

```bash
docker compose up -d prometheus loki alloy grafana
```

Grafana: `http://127.0.0.1:3001` (user/password mặc định `admin` / `admin`, đổi bằng `GRAFANA_ADMIN_USER` và `GRAFANA_ADMIN_PASSWORD`). Dashboard **Heritage Observability Baseline** đọc Prometheus. Explore dùng datasource Loki, selector `{service="heritage-api"}`. `correlation_id` nằm trong JSON, không phải label.

Prometheus scrape `backend:8000/internal/metrics` mỗi 15 giây. Retention Prometheus và Loki là 7 ngày. Dừng stack, giữ volume:

```bash
docker compose stop prometheus loki alloy grafana
```

Không dùng `down -v` nếu muốn giữ dữ liệu.

## Smoke

```bash
GRAFANA_URL=http://127.0.0.1:3001 ./observability/smoke.sh local
```

Script gửi một correlation ID, đợi ID đó trong Loki, và kiểm tra Prometheus/Loki/Alloy không bị publish. Staging dùng `GRAFANA_TOKEN` hoặc `GRAFANA_AUTH`; không hard-code secret vào script.
