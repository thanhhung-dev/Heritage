# Heritage: frontend + backend tren EC2

Bo file nay thay the bo template trong Downloads. Chua deploy, chua tao schema,
chua nhap du lieu va chua sua CORS tren Cloudflare. Khong dung `setup-host.sh`
cu: may hien tai da co Docker, Compose va driver Tesla T4.

## 1. Vi tri file va source

Can source repo day du, khong chi bon file cau hinh. Clone repo vao thu muc moi
tren EC2; dung branch/commit ban muon demo. Neu repo private, dung co che GitHub
authentication cua ban; khong dan token vao chat hay URL clone.

```bash
mkdir -p ~/heritage-demo
cd ~/heritage-demo
git clone --branch develop --single-branch https://github.com/thanhhung-dev/Heritage.git source
```

Upload TAT CA file trong bo nay vao `s3://heritagia-s3/deploy/`, gom ca
`.env.example`, `frontend.Dockerfile`, `frontend.Dockerfile.dockerignore`
va `r2-cors.json`. Giu bucket S3 private. Sau do tren EC2:

```bash
mkdir -p ~/heritage-demo/source/deploy/ec2
aws s3 cp s3://heritagia-s3/deploy/ ~/heritage-demo/source/deploy/ec2/ --recursive
cd ~/heritage-demo/source/deploy/ec2
ls -la
```

Tat ca lenh Compose ben duoi chay TAI thu muc `source/deploy/ec2`.
Khong chay Compose local o repo root. Dung `sudo docker` neu `ssm-user`
chua co quyen Docker.

## 2. Dien .env va chuan bi model

```bash
cp .env.example .env
chmod 600 .env
nano .env
```

- `DOMAIN=worldheritagea.tech` phai khop DNS A record va Elastic IP GAN VOI
  instance nay. EC2 public IP va DNS da tung khac nhau: kiem tra lai truoc HTTPS.
- Tao ba secret hex doc lap cho `POSTGRES_PASSWORD`, `REDIS_PASSWORD`,
  `JWT_SECRET_KEY`; co the chay `openssl rand -hex 32` ba lan. Khong gui secret.
- Dien R2 credentials va ten bucket thuc te. Ten `knowledge-heritage`, `heritage`
  la gia tri trong template repo, can doi chieu voi tai khoan R2 cua ban.
- Frontend duoc build voi `https://worldheritagea.tech/api`; cac ket noi DB,
  Redis, OpenSearch va llama.cpp dung ten service noi bo.
- Giữ nguyen model + LoRA dang dung trong repo, khong tu thay model. Can upload
  ca model nen va adapter len S3. `.env.example` giu ten tu Compose hien tai;
  doi chieu voi file thuc te truoc khi chay. Thu muc `/data/models` phai ton tai
  va chua ca hai file; llama.cpp mount read-only. S3 URI model chua duoc cung cap.
- Thu muc model khong tu dong tai tu S3. Khi da co S3 URI, tao thu muc va tai
  tung file ve dung ten. Vi du (THAY URI truoc khi chay):

```bash
sudo mkdir -p /data/models
sudo chown "$(id -u):$(id -g)" /data/models
# aws s3 cp s3://heritagia-s3/models/TEN_MODEL.gguf /data/models/TEN_MODEL.gguf
```

IAM role cua EC2 can quyen doc cac object S3 tren. Khong can `aws configure`
neu instance role da du quyen. R2 credentials khac AWS instance role.

## 3. CORS backend va R2 la hai cau hinh rieng

Backend dung `CORS_ORIGINS` trong `.env`: da liet ke domain goc, domain dev
va preview Vercel hien tai. Khong them dau `/` cuoi origin. Caddy khong tu
chen CORS header; backend xu ly preflight.

R2: Cloudflare -> R2 -> bucket chua `TuDuc/tucDuc.glb` -> Settings -> CORS Policy.
Them origins tu `r2-cors.json` vao policy hien co. Neu chua co policy, dan nguyen
noi dung file. Giu lai rules/origins/PUT da co neu ung dung dang can upload;
file nay chi cap GET/HEAD cho media, khong thay the quyen upload dang su dung.
Khong cau hinh CORS cua bucket AWS S3 deploy de sua loi file `r2.dev`.

Sau khi luu, DevTools -> Network -> Disable cache va tai lai. Neu dung R2 custom
domain co cache, purge object cache theo huong dan Cloudflare. Thanh cong khi
GET voi `Origin: https://worldheritagea.tech` tra header
`Access-Control-Allow-Origin: https://worldheritagea.tech` (200/206 deu hop le).

## 4. Kiem tra va build (thuc hien khi da dien cau hinh)

Security Group chi mo TCP 80/443. Khong mo DB, Redis, OpenSearch, LLM ra Internet.
Khong co service nao ngoai Caddy publish port. Backend/embedding/reranker dung
CPU theo image backend hien tai; chi llama.cpp duoc cap GPU.

```bash
sudo docker compose config --quiet
sudo docker info --format '{{json .Runtimes}}'
sysctl vm.max_map_count
```

Docker runtimes can ho tro NVIDIA. Neu chua co, dung lai de cai NVIDIA Container
Toolkit theo huong dan chinh thuc; `nvidia-smi` tren host chua du chung minh
container su dung duoc GPU. OpenSearch can `vm.max_map_count` toi thieu 262144;
neu thap hon, can cau hinh host truoc khi khoi dong.

```bash
sudo docker compose build backend frontend
sudo docker compose --profile setup run --rm --no-deps reranker-prepare
sudo docker compose up -d db redis opensearch llm
sudo docker compose ps
```

Prepare tai dung PhoRanker va VnCoreNLP theo code hien tai; lan dau can Internet.
BGE-M3 duoc nap lan dau khi backend khoi dong, cache trong volume `hf_cache`.
Build/preparation co the ton thoi gian va RAM tren g4dn.xlarge; chay tung buoc.

## 5. Database va du lieu: dung lai tai day de thong nhat

PostgreSQL moi chua co schema/du lieu Heritage. Khong chay migration, restore
hay seed tu dong trong Compose. Can xac dinh nguon database dump, du lieu demo
va OpenSearch index hien tai; thong nhat cach chuyen truoc khi thuc hien.
Chuyen R2 media khong tu mang theo database hay search index.

Chi SAU KHI schema/du lieu da duoc chuan bi va xac nhan, chay:

```bash
sudo docker compose up -d backend context-worker frontend caddy
sudo docker compose ps
sudo docker compose logs --tail=80 backend frontend caddy
```

## 6. Kiem tra va cap nhat

```bash
curl -I https://worldheritagea.tech
curl -fsS https://worldheritagea.tech/api/health
curl -fsS https://worldheritagea.tech/api/heritages
curl -i -X OPTIONS https://worldheritagea.tech/api/heritages \
  -H 'Origin: https://dev.worldheritagea.tech' \
  -H 'Access-Control-Request-Method: GET' \
  -H 'Access-Control-Request-Headers: authorization,content-type'
curl -I 'https://pub-2fc54e5237344dc9b845f2ff2c9309f8.r2.dev/TuDuc/tucDuc.glb' \
  -H 'Origin: https://worldheritagea.tech'
```

Caddy giu `/api` cho FastAPI, chuyen `/api/admin/r2/*` va `/api/proxy/*`
toi Next.js; SSE duoc stream ngay. Thu dang nhap, danh sach di san, 3D, audio,
thu vien R2 va chat co citation. Google Sign-In can JavaScript origin moi
trong Google Cloud Console neu su dung tinh nang nay.

Sau khi thay CORS `.env`, tao lai rieng backend va worker:

```bash
sudo docker compose up -d --no-deps --no-build --force-recreate backend context-worker
```

Doi DOMAIN hoac Google client ID can build lai frontend vi NEXT_PUBLIC duoc
dong goi luc build. Doi DOMAIN can tao lai Caddy de nhan env moi.
Khong dung `down -v`, khong xoa volume database. Khong upload `.env` da dien
secret len Git/S3. File Downloads goc va cau hinh local repo khong bi ghi de.
