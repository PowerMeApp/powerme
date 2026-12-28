# PowerMe staging (T04 / T84)

Hạ tầng staging theo kiến trúc ARCH-2 (Report 4, Figure 2): **một VPS Ubuntu 24.04 ở Singapore, Docker Compose**, TLS tự cấp bởi Caddy, ảnh Docker build trên GitHub Actions và kéo từ GHCR.

> **Trạng thái (10/11/2026): đang chạy thật** tại `https://powerme-staging.japaneast.cloudapp.azure.com` (VM Azure Japan East, xem [`AZURE.md`](AZURE.md)). `deploy.sh` đã chạy thật từ `review-4`; từ `review-7` workflow `deploy-staging.yml` tự deploy khi đẩy tag. Kiến trúc ghi Singapore nhưng thực tế là Japan East (policy subscription chặn Singapore). Mục [Đã kiểm và chưa kiểm](#đã-kiểm-và-chưa-kiểm) bên dưới ghi trạng thái lúc viết cấu hình (trước khi có VM); phần đã chạy thật xem `AZURE.md` mục 11.
>
> **Deploy tay trên VM:** workflow để repo ở trạng thái `git checkout --detach <sha>`, nên đừng `git pull`; làm `git fetch --tags --force origin && git checkout --detach <tag>` rồi `./deploy.sh <tag>`.

> **Đường nhanh để dựng staging trên Azure (Azure for Students, tên miền miễn phí): xem [`AZURE.md`](AZURE.md).** Có `cloud-init.yaml` (dán vào "Custom data" khi tạo VM: tự cài Docker, tạo user `deploy`, clone repo) và `init-env.sh` (sinh `.env` với mật khẩu ngẫu nhiên). Cả hai đã chạy trên Azure thật (04/11).

## Những gì có trong thư mục này

| File | Việc |
|---|---|
| `docker-compose.yml` | Caddy 2.11.7 + CSMS + Postgres 16.4 (+ simulator ở profile `sim`). Mỗi dịch vụ chỉ nhận biến nó cần qua `environment:` |
| `Caddyfile` | TLS (Let's Encrypt). **Chỉ** proxy `/ocpp/*` (WebSocket) và `/health`. Không proxy console vận hành |
| `.env.example` | Mẫu cấu hình; sao thành `.env` trên VPS. Toàn giá trị giả |
| `deploy.sh` | Sao lưu DB → pull ảnh → migrate → (seed) → khởi động → kiểm sức khoẻ → tự lùi ảnh khi an toàn |
| `rollback.sh` | Lùi về tag trước, hoặc khôi phục DB từ bản sao lưu |
| `seed.sh` | Nạp lại dữ liệu mẫu / xoá sạch DB rồi nạp lại (`--reset`) |
| `lib.sh` | Hàm dùng chung (đọc/ghi `.env` an toàn, kiểm sức khoẻ) |
| `init-env.sh` | Sinh `.env` với secret ngẫu nhiên; `--add-missing` bổ sung biến mới cho `.env` cũ (BE-27) |
| `DEV-ACCESS.md` | Dev (Sơn) dùng DB + Driver API staging qua SSH tunnel; cảnh báo; phương án B |
| `add-dev-tunnel-key.sh` | Thêm khoá SSH của dev vào user tunnel `devtunnel` (azureuser + sudo) |
| `create-dev-db-role.sh` | Tạo role Postgres `app_dev` (đọc/ghi bảng, không DDL/superuser) cho dev |
| `../../apps/csms/Dockerfile` | Ảnh `powerme-csms` (nhiều tầng, base `node:24.18.1-alpine3.24`, user `node`, có `HEALTHCHECK`) |
| `../../simulator/d1-hmi/Dockerfile` | Ảnh `powerme-simulator` (trụ giả lập D1 + HMI) |
| `../../apps/dashboard/Dockerfile`, `Caddyfile` | Ảnh `powerme-dashboard` (BE-46): build Vite, phục vụ file tĩnh bằng Caddy nội bộ :8080 |
| `../../.github/workflows/deploy-staging.yml` | Tự deploy sau CI main thành công; hỗ trợ tag/chạy tay, bật bằng `STAGING_ENABLED` |
| `../../apps/csms/scripts/migrate.mjs`, `seed-demo.mjs` | Migrate và seed chạy bên trong ảnh csms |

```
internet ──443/80──▶ Caddy ──/ocpp/*──▶ csms:9000 (OCPP-J, Basic Auth kiểm lúc upgrade) ──▶ postgres:5432
                       │──/health──▶ csms:3000/health            (chỉ đường dẫn này)
                       │──/api/driver/v1/*──▶ csms:3000           (BE-45: Driver API, JWT tài xế)
                       │──/api/{auth,operator,admin}/v1/*──▶ csms:3000 (BE-46: Operator/Admin API, JWT dashboard)
                       │──/price-simulator, /price-simulator/*──▶ 404 tại Caddy (T257: đã gỡ trang công khai)
                       │──/api… khác──▶ 404 tại Caddy             (console chưa xác thực KHÔNG ra)
                       └── còn lại──▶ dashboard:8080              (BE-46: trang dashboard, file tĩnh)
VPS 127.0.0.1:3000 ──▶ console vận hành (KHÔNG ra internet; xem bằng SSH tunnel)
VPS 127.0.0.1:8100 ──▶ HMI simulator   (profile sim; SSH tunnel, hoặc từ QA-17 https://DOMAIN/sim/ có Basic Auth)
VPS 127.0.0.1:3000/api/driver/v1 ──▶ Driver API cho app tài xế (cùng listener console; từ BE-45 cũng ra internet qua Caddy)
VPS 127.0.0.1:3000/api/{auth,operator,admin}/v1 ──▶ Operator/Admin API (cùng listener; từ BE-46 cũng ra internet qua Caddy)
VPS 127.0.0.1:5432 ──▶ postgres     (BE-27; chỉ loopback, dev vào bằng tunnel với role app_dev)
```

### Khác với bộ khung ban đầu (và lý do)

| Bộ khung | Ở đây | Lý do |
|---|---|---|
| Dịch vụ `dashboard`, route mặc định proxy tới nó | **Bỏ**. Caddy trả một dòng chữ nêu địa chỉ wss | `apps/dashboard` chưa có mã build. **Thêm lại khi WP4 có build** (Dockerfile, compose, Caddyfile, matrix workflow) |
| `handle /api/*`, `/realtime*` proxy tới csms | **Bỏ** | Console (`/api/admin/*`, gồm POST ngắt kết nối và RemoteStop) chưa có xác thực — proxy ra là mở bảng điều khiển cho cả internet. Không có REST/realtime cho app trong repo. Thêm route khi `users` + `RolesGuard` có |
| Redis | **Bỏ** | `apps/csms` không dùng Redis |
| `JWT_SECRET`, `VNPAY_*`, `EINVOICE_*`, `ROUTING_API_KEY`, `HTTP_PORT`, `REDIS_URL` | **Bỏ** (chỉ còn ghi chú "chưa dùng" trong `.env.example`) | Code không đọc các biến này. Về sau: `VNPAY_*` đã vào compose (T32 Phần 6); `EINVOICE_STUB_MODE` / `EINVOICE_STUB_DELAY_MS` code có đọc từ T32 Phần 7 (stub hoá đơn), compose không truyền nên dùng mặc định `success` / `0` |
| `env_file: .env` | `environment:` tường minh cho từng dịch vụ | `env_file` đưa mọi secret vào mọi container |
| `pnpm db:migrate`, `pnpm db:seed:demo` | `node scripts/migrate.mjs`, `node scripts/seed-demo.mjs` | Repo dùng npm; hai script này là mới |
| `HEALTH_PATH=/api/v1/health` | `GET /health` (mới) trên console, kiểm trong container; thêm kiểm công khai `/ocpp/HEALTHCHECK` | Endpoint cũ không tồn tại |
| `postgres:16.4` | `postgres:16.4-alpine` | Khớp `infra/docker-compose.yml` và CI |
| Seed không có credential | `DEMO_CHARGE_POINT_PASSWORD` bắt buộc | `ALLOW_LEGACY_NO_CREDENTIAL=false` ⇒ trụ không credential bị 401 |
| `JWT_SECRET` chung | `DRIVER_API_JWT_*` chỉ cho csms, `DRIVER_API_DEV_AUTH` cố định `false` (BE-27) | Driver API (BE-21/22) đọc đúng các biến này; dev auth (`X-Driver-Id`) là giả danh, không được bật trên staging |
| `JWT_SECRET` chung cho dashboard | `DASHBOARD_JWT_*` riêng, chỉ cho csms (T128) | ADR-0018: khoá/issuer/audience riêng của dashboard; token tài xế bị RolesGuard trả 403 |

## Việc phải làm BẰNG TAY (không có gì trong repo tự làm được)

Phân công dưới đây là **đề xuất**; nhóm điều chỉnh. Cột "Ai" theo bộ khung gốc (Ân lo hạ tầng) và quyền admin repo (Trí).

| # | Việc | Ai (đề xuất) |
|---|---|---|
| 1 | **Quyết ngân sách:** VPS bằng ngân sách chung hay credit của trường (agenda 2.5 với GVHD); ghi nhận chấp nhận đơn giản hoá PDPL nếu dữ liệu ở Singapore | Nhóm (Ân + Trí) |
| 2 | **Thuê VPS Singapore**, Ubuntu 24.04, khoảng 2 vCPU / 4 GB (amd64 — workflow build `linux/amd64`) | Ân |
| 3 | **DNS A record** (ví dụ `staging.<tên-miền>`) trỏ về IP của VPS. Phải xong trước lần deploy đầu, nếu không Let's Encrypt không cấp được chứng chỉ | Ân |
| 4 | Mở cổng **22, 80, 443** ở firewall của nhà cung cấp. Đừng mở 3000, 5432, 8100 (compose chỉ gắn 3000/8100 vào loopback, nhưng đừng dựa vào đó) | Ân |
| 5 | Cài **Docker Engine + Compose plugin** (theo hướng dẫn chính thức cho Ubuntu 24.04), `git`, `curl` | Ân |
| 6 | Tạo **user deploy** thuộc nhóm `docker`; thêm **khoá công khai SSH của CI** vào `~/.ssh/authorized_keys`. Sinh cặp khoá riêng cho CI (`ssh-keygen -t ed25519`), không dùng lại khoá cá nhân | Ân |
| 7 | `git clone https://github.com/PowerMeApp/powerme.git ~/powerme` (repo public, không cần khoá) | Ân |
| 8 | Tạo `infra/staging/.env` từ `.env.example`, điền secret thật (xem [Checklist](#checklist-lần-deploy-đầu)). **Không commit, không gửi qua chat** | Ân |
| 9 | **Chọn và làm: ảnh GHCR công khai** (khuyến nghị) — sau lần build đầu, GitHub → Organization `PowerMeApp` → Packages → `powerme-csms` và `powerme-simulator` → *Package settings* → *Change visibility* → Public. Không có secret trong ảnh (mã nguồn đã public). Org có thể chặn gói công khai; khi đó dùng phương án 9b | Trí (admin org) |
| 9b | *Phương án dự phòng:* ảnh private ⇒ trên VPS chạy `docker login ghcr.io -u <user>` với **PAT chỉ có quyền `read:packages`** (đọc token từ stdin, không để trong lịch sử shell) | Ân |
| 10 | GitHub → Settings → **Environments** → tạo `staging` (nên bật *Required reviewers* để deploy cần người bấm duyệt) | Trí |
| 11 | Secrets (trong environment `staging`): `STAGING_HOST` (IP/tên miền VPS), `STAGING_USER` (user deploy), `STAGING_SSH_KEY` (khoá **riêng** của CI) | Trí |
| 12 | Repository **variable** `STAGING_ENABLED` = `true`. **Chỉ đặt sau khi lần deploy đầu bằng tay thành công.** Chưa đặt thì push tag chỉ build ảnh, job deploy bị bỏ qua, workflow vẫn xanh | Trí |
| 13 | Lần deploy đầu **bằng tay** trên VPS (có `--seed`); CI không làm được vì chưa có `.env` | Ân |
| 14 | Quy ước sao lưu ngoài VPS (xem [Rủi ro](#rủi-ro-và-giới-hạn-thật)); chưa có gì tự động | Nhóm |

## Checklist lần deploy đầu

1. Xong các việc 2–8 ở trên. Điền `.env`:
   - `DOMAIN` — tên miền thật; `REGISTRY=ghcr.io/powermeapp` (viết thường).
   - `POSTGRES_PASSWORD` — `openssl rand -hex 24` (chỉ chữ/số; nằm trong `DATABASE_URL`).
   - `DEMO_CHARGE_POINT_PASSWORD` — `openssl rand -base64 24` (>= 16 ký tự; bắt buộc để seed và chạy simulator).
   - `TAG` để nguyên; `deploy.sh` tự ghi.
2. **Tag phải được tạo SAU khi PR này vào `main`.** Các tag cũ (`review-2`, `review-2-v0`) không có Dockerfile nên build sẽ lỗi. Đẩy một tag mới (ví dụ `review-3`) — việc này kích hoạt workflow build ảnh (deploy vẫn bị bỏ qua vì `STAGING_ENABLED` chưa đặt). Tag là hành động của người có quyền; tài liệu này không tự đẩy tag.
3. Làm việc 9 (gói GHCR công khai) hoặc 9b. Kiểm: `docker pull ghcr.io/powermeapp/powerme-csms:review-3` chạy được trên VPS.
4. Trên VPS:
   ```bash
   cd ~/powerme && git fetch --tags --force origin && git checkout --detach refs/tags/review-3
   cd infra/staging && cp -n .env.example .env   # chỉ lần đầu; rồi sửa .env
   ./deploy.sh review-3 --seed
   ```
5. Kiểm tay: `curl -s https://<DOMAIN>/health` → `{"ok":true,"db":true}`; trụ lạ phải bị từ chối (`curl -i -H 'Upgrade: websocket' -H 'Connection: Upgrade' -H 'Sec-WebSocket-Version: 13' -H "Sec-WebSocket-Key: $(openssl rand -base64 16)" https://<DOMAIN>/ocpp/HEALTHCHECK` → 404).
6. Chạy thử với simulator (mục dưới) để thấy trụ `RH24D1-00001` nối qua wss với mật khẩu.
7. Đặt việc 12 (`STAGING_ENABLED=true`) và secrets việc 11 rồi thử một lần `workflow_dispatch`.

## Tự deploy sau CI trên main

Sau khi merge PR vào `main`, workflow `CI` kiểm tra commit vừa merge. Khi toàn bộ CI thành công,
`deploy-staging` build bốn image (CSMS, dashboard, trụ giả lập và Driver App web) với tag
`main-<full SHA>` và checkout đúng SHA đó trên VPS trước khi
chạy `deploy.sh`. CI lỗi, bị huỷ hoặc chạy cho PR không kích hoạt build/deploy tự động.

Cần giữ repository variable `STAGING_ENABLED=true`, secrets `VIETMAP_TILE_KEY` và các secrets của
môi trường `staging`: `STAGING_HOST`, `STAGING_USER`, `STAGING_SSH_KEY`. Environment yêu cầu reviewer
sẽ chờ duyệt; bỏ yêu cầu này nếu muốn staging hoàn toàn tự động.

Các lượt deploy dùng chung concurrency group và không huỷ lượt đang chạy giữa migration. Trước
khi deploy tự động, VPS kiểm tra SHA còn là HEAD của `main`; lượt CI cũ hoàn thành muộn sẽ được bỏ
qua. Tag image `main-<SHA>` không phải git tag: khi cần checkout tay, dùng SHA tương ứng. Vẫn có thể
push tag `review-*` / `v*` hoặc chạy `workflow_dispatch` với một git tag để deploy chủ động.

Deploy tự động sao lưu DB, chạy migration và kiểm tra health theo script hiện tại; không seed/reset
DB. `.env` và `SEPAY_EINVOICE_REF_PREFIX` trên VPS được giữ nguyên.

Kiểm tra cấu hình: `node --test scripts/deploy-staging.test.mjs`.

## Dùng hằng ngày

Chạy trong `infra/staging` trên VPS.

| Việc | Lệnh |
|---|---|
| Deploy một tag (CI làm khi có `STAGING_ENABLED`) | `./deploy.sh review-3` |
| Deploy kèm nạp dữ liệu mẫu | `./deploy.sh review-3 --seed` |
| Deploy kèm simulator | `./deploy.sh review-3 --sim` (tự bật nếu simulator đang chạy) |
| Áp lại dữ liệu mẫu, xoay mật khẩu trụ demo (đổi `DEMO_CHARGE_POINT_PASSWORD` rồi chạy) | `./seed.sh` |
| Như trên nhưng không nạp dữ liệu app tài xế | `./seed.sh --no-app` |
| `.env` cũ thiếu biến mới (khoá JWT Driver API, mật khẩu tài xế mẫu) — không đổi mật khẩu cũ | `./init-env.sh --add-missing` rồi `./deploy.sh <tag> --seed` |
| Xoay mật khẩu tài xế mẫu | sửa `DEMO_DRIVER_PASSWORD` trong `.env` rồi `./seed.sh` |
| Bật đăng nhập dashboard trên `.env` cũ (T128) | `./init-env.sh --add-missing` rồi `./deploy.sh <tag> --seed` ([mục Dashboard](#đăng-nhập-dashboard-t128-fe-01a)) |
| Xoay mật khẩu admin/staff mẫu | sửa `DEMO_STAFF_PASSWORD` trong `.env` rồi `./seed.sh` |
| Cho dev vào DB/Driver API | [`DEV-ACCESS.md`](DEV-ACCESS.md) |
| Về trạng thái đầu cho kịch bản DS-01..DS-10 (**xoá toàn bộ DB**) | `./seed.sh --reset` |
| Lùi ảnh (chỉ khi an toàn, xem dưới) | `./rollback.sh` |
| Khôi phục DB rồi lùi ảnh | `./rollback.sh --restore-db backups/pre-<tag>-<giờ>.dump` |
| Nhật ký | `docker compose logs -f csms` |
| Trạng thái | `docker compose ps` |

`deploy.sh` từ chối chạy nếu `.env` còn `change-me`/`staging.example.com`, thiếu biến, hoặc giá trị sai dạng. Nó ghi `.env` (dòng `TAG=`) bằng bash thuần, không qua `sed`, nên giá trị chứa `& | \ /` không bị hỏng. Sao lưu DB trước khi migrate nằm ở `backups/` (giữ 10 bản).

## Xem console vận hành qua SSH tunnel

Console (`/api/admin/*`, trang tổng quan, POST ngắt kết nối / RemoteStop) **chưa có xác thực** nên không bao giờ đi qua Caddy. Trong container nó bind `0.0.0.0` (cần để cổng publish của Docker tới được), nhưng compose chỉ publish nó ra **`127.0.0.1:3000` của VPS**. Từ máy bạn:

```bash
ssh -L 3000:127.0.0.1:3000 <user>@<DOMAIN>
# rồi mở http://127.0.0.1:3000 trên máy bạn
```

Đừng đổi `ports` thành `3000:3000` và đừng thêm route console vào Caddyfile. Không dùng `docker compose` publish `0.0.0.0`.

> **Lệch so với yêu cầu ban đầu:** yêu cầu là console bind `127.0.0.1` trong container. Làm vậy thì SSH tunnel không bao giờ tới được (loopback của container không phải loopback của VPS). Giải pháp ở đây giữ cùng mục tiêu — không ra internet — bằng cách bind `0.0.0.0` trong container và publish chỉ ra loopback VPS. Đánh đổi: các container khác trong mạng compose (caddy, postgres, simulator) có thể gọi `csms:3000`; Caddy không có route tới đó. Mặc định của chính CSMS vẫn là `127.0.0.1` (`CONSOLE_HOST`), chỉ compose đặt `0.0.0.0`.

## Chạy simulator (profile `sim`)

Simulator là trụ D1 giả lập có HMI, nối `wss://<DOMAIN>/ocpp` với Basic Auth (`CP_ID=RH24D1-00001`, mật khẩu = `DEMO_CHARGE_POINT_PASSWORD`).

```bash
docker compose --profile sim up -d simulator      # hoặc ./deploy.sh <tag> --sim
ssh -L 8100:127.0.0.1:8100 <user>@<DOMAIN>        # rồi mở http://127.0.0.1:8100
```

Yêu cầu: đã `--seed` (để trụ tồn tại và có credential), `DEMO_CHARGE_POINT_PASSWORD` đúng. Nếu VPS không tự nối được IP công khai của chính nó (hairpin NAT), đặt `SIM_CSMS_URL=ws://csms:9000/ocpp` trong `.env` (đường trong mạng compose, không qua TLS — chỉ để demo). HMI cũng chưa có xác thực nên chỉ publish ra loopback như console.

**QA-17 — mở HMI không cần tunnel:** Caddy proxy `https://<DOMAIN>/sim/` → `simulator:8100` sau Basic Auth (`SIM_HMI_USER` + `SIM_HMI_HASH` trong `.env`, cách tạo hash xem `.env.example`). Chưa đặt `SIM_HMI_HASH` thì compose dùng hash của một mật khẩu ngẫu nhiên đã bỏ → `/sim/` coi như đóng. Đổi mật khẩu: sửa `.env` rồi `docker compose up -d caddy`. Trang HMI dùng URL tương đối nên chạy được cả ở gốc (tunnel) lẫn dưới `/sim/`. Tắt hẳn: xoá khối `/sim` trong `Caddyfile`. Đầu đọc RFID USB trên trang trụ cũng dùng `/sim/`. Compose chỉ cho route đọc thẻ nhận kết nối từ service Caddy với Origin `https://<DOMAIN>` chính xác.

## Rollback

`rollback.sh` có hai chế độ; chọn sai sẽ gây hỏng.

**Migration không đảo ngược được bằng lùi ảnh.** Migration 0001 và 0003 có `ALTER TYPE … ADD VALUE` (Postgres không có `DROP VALUE`: `payment_mode.unattributed`, `reconciliation_record_type.conflict/late_sample` ở 0001; `loyalty_transaction_type.restore` ở 0003); 0001 đổi tên cột (`cp_timestamp`); 0002 chỉ thêm cột và sửa dữ liệu `lifecycle`; 0003 đặt `NOT NULL` cho `top_ups.gateway_reference`/`expires_at`, thay UNIQUE sổ cái theo top-up và thêm CHECK. Ảnh cũ viết cho schema cũ sẽ lỗi trên schema mới (ví dụ ảnh trước 0003 INSERT `top_ups` không có `expires_at` sẽ bị từ chối). **Cụ thể: ảnh `review-2-v0` KHÔNG tương thích schema sau 0001** — không lùi về nó và không deploy nó lên DB đã migrate. Lùi qua 0003 chỉ đúng bằng `--restore-db` (bản sao lưu chụp trước lần deploy áp 0003).

- `deploy.sh` ghi lại migration nào mỗi lần deploy đã áp (`.deploy/migrated_<tag>`).
- `./rollback.sh` (lùi ảnh) **từ chối** nếu lần deploy đang chạy đã áp migration, và in danh sách file; với file có `RENAME`/`DROP`/`ALTER TYPE`/`SET NOT NULL`/`ALTER COLUMN` nó cảnh báo thêm là không additive. Phát hiện này chỉ là gợi ý theo từ khoá, không thay cho việc đọc migration.
- `./rollback.sh --force` bỏ chốt đó (chỉ dùng khi biết ảnh cũ chạy được với schema mới).
- `./rollback.sh --restore-db backups/pre-<tag>-<giờ>.dump` — cách đúng để lùi qua migration. Bản `pre-<tag>-*` được chụp **trước** lần deploy `<tag>`. Script dừng csms, **xoá và tạo lại** DB, `pg_restore`, rồi lùi ảnh. **Dữ liệu ghi sau lúc sao lưu (phiên sạc, thẻ…) sẽ mất.** Phải gõ `RESTORE` để xác nhận (hoặc `--yes`).
- `deploy.sh` khi kiểm sức khoẻ thất bại: nếu lần deploy **không** áp migration thì tự lùi ảnh về tag cũ; nếu **có** migration thì KHÔNG tự lùi, in lệnh khôi phục.

## Biến môi trường

Compose chỉ truyền cho `csms` những biến mà `apps/csms/src/config.ts` đọc: `DATABASE_URL` (ghép từ `POSTGRES_*`), `OCPP_PORT` (9000), `OCPP_PUBLIC_URL` (`wss://$DOMAIN/ocpp`), `CONSOLE_ENABLED`/`CONSOLE_HOST`/`CONSOLE_PORT`, `ALLOW_LEGACY_NO_CREDENTIAL` (**cố định `false`**, không đọc từ `.env`), `OFFLINE_GRACE_S` và các biến timeout/đối soát (có mặc định, xem `.env.example`). `OFFLINE_GRACE_S` mặc định 120 (WP1 chốt ngày 26/10/2026, ADR-0016).

**Driver API (BE-27).** `DRIVER_API_JWT_SECRET_BASE64` (base64 chuẩn của ≥ 32 byte ngẫu nhiên), `DRIVER_API_JWT_ISSUER` (`powerme-staging`), `DRIVER_API_JWT_AUDIENCE` (`powerme-driver-app`), `DRIVER_API_REFRESH_TTL_S` (trống = 30 ngày) đi từ `.env` vào csms; `DRIVER_API_DEV_AUTH` **cố định `false`** trong compose. `./init-env.sh` sinh ba biến JWT cho `.env` mới; `.env` cũ dùng `./init-env.sh --add-missing` (chỉ thêm biến còn trống, không đổi `POSTGRES_PASSWORD` hay mật khẩu trụ, không in giá trị, chạy lại không đổi gì).

`check_env` (lib.sh) **cảnh báo, không dừng** khi cả ba biến JWT trống: CI deploy bằng `.env` đang có trên VM, `.env` tạo trước BE-27 chưa có các biến này, và CSMS vẫn khởi động (chỉ `/api/driver` trả 503 `auth_unavailable`) — dừng thì deploy tự động đang chạy sẽ đỏ dù không có gì hỏng. `check_env` **dừng** khi đặt thiếu một trong ba hoặc sai dạng (khoá không phải base64 chuẩn ≥ 32 byte, TTL ngoài 3600..7776000, `DEMO_DRIVER_PASSWORD` < 12 ký tự): `loadDriverApiConfig` sẽ ném lỗi lúc khởi động, nên chặn trước sao lưu/migrate rẻ hơn để deploy hỏng ở bước kiểm sức khoẻ.

`DEMO_DRIVER_PASSWORD` (≥ 12 ký tự, `init-env.sh` sinh 16 hex) **không** vào container csms; chỉ vào lệnh seed (`run_csms_script`). Trống thì seed bỏ qua đặt mật khẩu và cảnh báo.

**Dashboard (T128, FE-01a, ADR-0018).** `DASHBOARD_JWT_SECRET_BASE64` (base64 chuẩn của ≥ 32 byte, khoá **riêng**, khác Driver API), `DASHBOARD_JWT_ISSUER` (`powerme-staging-dashboard`), `DASHBOARD_JWT_AUDIENCE` (`powerme-dashboard`) đi từ `.env` vào csms (mặc định trống). Cùng luật với Driver API (`loadDashboardAuthConfig`, `apps/csms/src/users/auth.ts`): trống cả ba → CSMS chạy, `/api/auth/v1/login` trả 503 `auth_unavailable`; thiếu một hoặc khoá sai dạng → CSMS **không khởi động**. Vì vậy `check_env` **cảnh báo** khi trống cả ba (deploy tự động bằng `.env` cũ vẫn xanh) và **dừng** khi thiếu một, khoá không phải base64 chuẩn ≥ 32 byte, issuer/audience có ký tự lạ, khoá trùng `DRIVER_API_JWT_SECRET_BASE64`, hoặc `DEMO_STAFF_PASSWORD` ngoài 12..128 ký tự. `init-env.sh` sinh cả bộ cho `.env` mới; `--add-missing` chỉ thêm biến còn trống.

`DEMO_STAFF_PASSWORD` (12..128 ký tự, `init-env.sh` sinh 16 hex, giá trị riêng) **không** vào container csms; chỉ vào lệnh seed. Seed băm nó bằng đúng hàm scrypt mà `StaffAccounts.login` dùng để kiểm rồi ghi cho các tài khoản dashboard mẫu (mục dưới). Trống thì seed bỏ qua và cảnh báo.

`VIETMAP_SEARCH_API_KEY` và `SMART_SEARCH_*` chưa truyền vào compose: smart search dùng mặc định trong code; `/places/*` trả 503 `provider_unavailable` trên staging.

## Dữ liệu mẫu cho app tài xế (BE-27)

`./deploy.sh <tag> --seed` và `./seed.sh` chạy `seed-demo.mjs`, lần lượt nạp `seed.sql`, `seed-app.sql` và `seed-history.sql` từ `apps/csms/demo/`. Tài khoản lịch sử T232 `app.history@powerme.test` dùng cùng `DEMO_DRIVER_PASSWORD` với ba tài xế mẫu BE-27. Mốc lịch sử được tính ở lần nạp đầu hoặc reset, các lần nạp lại giữ dữ liệu phát sinh. `--no-app` chỉ nạp `seed.sql`.

| Email | SĐT (giả, BE-30) | Kịch bản BM04 | Credit | Điểm | Xe (★ mặc định) |
|---|---|---|---|---|---|
| `app.ds01@powerme.test` | `+84900000101` | DS-01 đủ tiền, sạc được | 200.000 VND | 0 | ★ VinFast VF 8 Plus (CCS2) `51K-901.01`; Nissan Leaf (CHAdeMO) `51K-901.02` |
| `app.ds02@powerme.test` | `+84900000102` | DS-02 thiếu tiền (< `CHARGE_MINIMUM_START_VND` 50.000) → `topuprequired` | 30.000 VND | 0 | ★ VinFast VF e34 (CCS2) `51K-902.01` |
| `app.ds03@powerme.test` | `+84900000103` | DS-03 có điểm (≥ 500 điểm tối thiểu để dùng khi nạp) | 100.000 VND | 600 (hạn 12 tháng từ lần seed đầu) | ★ Hyundai Ioniq 5 (CCS2, không VinFast) `51K-903.01`; Wuling HongGuang MiniEV (Type2) `51K-903.02` |

Mật khẩu: một mật khẩu chung = `DEMO_DRIVER_PASSWORD` trong `.env` trên VM. **Không ghi ở đây, không có trong repo**; Trí gửi riêng. Đăng nhập bằng email hoặc SĐT (BE-30: `{"phone_number": "0900000101", "password": ...}` — `0900 000 101`, `+84900000101` đều được). SĐT là số giả, không gọi / nhắn được; số đã có người khác dùng thì seed để trống thay vì lỗi. Hai tài xế `driver.demo@powerme.test` (`+84900000001`), `driver2.demo@powerme.test` (`+84900000002`) của `seed.sql` không có mật khẩu và không có xe (giữ cho demo thẻ RFID `DEMO-CARD-0001`/`0002`, không đăng nhập app được).

Trạm (operator mẫu `0312345678`, biểu giá theo khung giờ của `seed.sql`: 2.800 / 3.800 / 5.500 VND/kWh). Toạ độ là vị trí gần đúng của địa danh thật; tên, công suất là giả.

| Mã | Khu vực | VinFast-only | Trụ (súng) |
|---|---|---|---|
| `HCM-APP-Q1-01` | Bến Thành, Q1 | | DC 120 (CCS2 120 + CCS2 60), AC 22 (Type2) |
| `HCM-APP-Q3-01` | Hồ Con Rùa, Q3 | | DC 60 (CCS2 60 + CHAdeMO 50) |
| `HCM-APP-Q10-01` | Vạn Hạnh Mall, Q10 | | AC 7 (Type2 ×2) |
| `HCM-APP-PN-01` | Phan Xích Long, Phú Nhuận | | DC 30 (CCS2) |
| `HCM-APP-BT-01` | Landmark 81, Bình Thạnh | | DC 120 (CCS2 60 ×2) |
| `HCM-APP-TD-01` | Thảo Điền, Thủ Đức | | DC 50 (CCS2 + CHAdeMO), AC 22 (Type2 ×2) |
| `HCM-APP-Q7-01` | Crescent Mall, Q7 | có | DC 150 (CCS2 150 + 75) |
| `HCM-APP-TD-02` | Vinhomes Grand Park, Thủ Đức | có | DC 60 (CCS2 ×2), AC 11 (Type2 ×2) |
| `HCM-APP-TB-01` | Cộng Hoà, Tân Bình | có | DC 60 (CCS2 ×2) |
| `HCM-APP-TD-03` | Nhà Văn hoá Sinh viên, Làng Đại học | | DC 60 (CCS2 ×2) — luôn mất kết nối |
| `HCM-APP-TD-04` | Ga metro Đại học Quốc gia ("Metro Làng Đại học") | | DC 120 (CCS2 120 + CCS2 60) — **trụ `PMAPP-TD-04A` được nối thường trực** (BE-41, xem dưới) |

Tổng: 11 trạm, 14 trụ, 26 súng; 8 mẫu xe (VinFast VF 3 / VF 5 Plus / VF e34 / VF 8 Plus, Hyundai Ioniq 5, BYD Atto 3, Nissan Leaf, Wuling HongGuang MiniEV — thông số gần đúng); 3 tài xế, 5 xe.

**Trạng thái súng:** trụ `PMAPP-*` ở `in_service` nhưng **không có credential và chưa từng kết nối OCPP**, nên app thấy `driver_status = offline` và không bắt đầu sạc được ở đó. Trạng thái súng chỉ đến từ OCPP (StatusNotification), seed không giả. Chỉ trụ demo `RH24D1-00001` (`HCM-DEMO-01`, Q1) có trạng thái sống khi simulator chạy. Trụ chưa từng kết nối không sinh cảnh báo Offline (OfflineAlertService bỏ qua `last_message_at` và `online_changed_at` cùng NULL).

**Trụ luôn nối (BE-41).** Để app có một trạm online và bấm sạc thử được mà không cần ai chạy simulator, staging có dịch vụ `demo-station`: trụ kịch bản `app` (`apps/csms/demo/scripted-station.mjs`) nối bằng serial `PMAPP-TD-04A` (trạm `HCM-APP-TD-04`, mã in trên trụ `PM-DC120-HCM-1101`), trả lời `RemoteStartTransaction` / `RemoteStopTransaction` và gửi MeterValues mỗi 10 s (330 Wh mỗi nhịp, khoảng 120 kW). `./seed.sh` ghi credential cho trụ này bằng `DEMO_CHARGE_POINT_PASSWORD`.

```bash
cd ~/powerme/infra/staging
./seed.sh                                                      # một lần sau khi deploy tag có BE-41
docker compose --profile demo-station up -d demo-station       # bật; deploy.sh giữ nó chạy ở các lần sau
docker compose --profile demo-station logs --tail 20 demo-station
docker compose --profile demo-station stop demo-station        # tắt (trạm về mất kết nối sau OFFLINE_GRACE_S)
```

Giới hạn: đây không phải firmware thật và không thay simulator. Trụ rớt khi CSMS khởi động lại (deploy) rồi tự nối lại sau vài giây; phiên đang sạc lúc đó thành `orphaned` và được đối soát khi trụ nối lại. Sau `./seed.sh --reset` phải chạy lại hai lệnh đầu. Mọi trụ `PMAPP-*` khác, kể cả `PMAPP-TD-03A` ở Nhà Văn hoá Sinh viên, vẫn mất kết nối.

## VNPay sandbox trên staging (T32, BE-43)

**Trạng thái 17/11/2026:** `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` và `VNPAY_RETURN_URL` đã đặt trong `.env` trên VM (không có trong repo). Caddy mở đúng hai đường: `https://<DOMAIN>/billing/vnpay/ipn` (khai trên cổng merchant VNPay) và `/billing/vnpay/return`. Đã kiểm từ internet: IPN không có chữ ký trả `{"RspCode":"97"}`, trang return trả HTML, `/billing/<khác>` và mọi `/api/*` vẫn rơi về dòng chữ mặc định. Tạo top-up qua Driver API trả 201 kèm `payment_url` của sandbox.

**Giới hạn đã đo: VM không gọi ra được máy chủ VNPay sandbox.** Từ VM (Azure Japan East), kết nối TCP tới `sandbox.vnpayment.vn:443` bị treo tới hết giờ, cả từ máy chủ lẫn từ container `csms` (`UND_ERR_CONNECT_TIMEOUT`); cùng lúc đó VM vẫn vào được Google và Vietmap, và máy dev ở Việt Nam gọi cùng URL nhận 200 sau 0,7 s. Hệ quả:

- **querydr (vòng quét top-up quá hạn) không hoạt động trên staging.** Top-up thử #254 (17/11): 6 lần hỏi đều `reason=timeout`, tới hết lịch mới `expired` (06:16, tức 60 phút sau `expires_at` thay vì 2 phút).
- Tài xế bỏ dở một lần nạp sẽ bị chặn tạo top-up mới (`pending_top_up_confirming`) trong khoảng 1 giờ. Khi demo: đừng bỏ dở giữa chừng; muốn trình bày ca huỷ thì bấm Huỷ ở trang VNPay để IPN báo về.
- Chiều VNPay → staging (IPN) là kết nối vào, không bị ảnh hưởng bởi việc này; **chưa kiểm bằng một lần thanh toán thật** (cần người mở `payment_url` và trả bằng thẻ thử).
- Đường hỏi lại VNPay vì vậy chỉ được kiểm ở test tự động và ở lần thử sandbox của Khang từ máy ở Việt Nam (16/11), không phải trên staging.

Cách gỡ (chưa làm): cho CSMS gọi VNPay qua một proxy đặt ở Việt Nam, hoặc hỏi VNPay có chặn dải IP nước ngoài không.

**Khi `Caddyfile` đổi:** `deploy.sh` so mã băm của file và tự tạo lại container Caddy (trụ đang nối rớt vài giây). Trước BE-43, container giữ bản Caddyfile cũ qua mọi lần deploy vì file được bind mount riêng lẻ.

## Đăng nhập dashboard (T128, FE-01a)

Màn 16 (staff Operator) và 26 (Admin) gọi `POST /api/auth/v1/login`, rồi `GET /api/operator/v1/me` hoặc `GET /api/admin/v1/me` với `Authorization: Bearer <token>` (access 900 s, làm mới bằng `POST /api/auth/v1/refresh` tới 12 giờ sau đăng nhập — T125; hợp đồng: [`docs/api/OPERATOR-ADMIN-API-HOP-DONG.md`](../../docs/api/OPERATOR-ADMIN-API-HOP-DONG.md)). Các route này nằm trên **cùng listener cổng 3000 với console chưa xác thực**. Từ BE-46 chúng ra internet qua Caddy theo **đúng ba tiền tố có JWT** (mục "Dashboard ra internet"). **Vẫn không thêm `/api/*` vào Caddyfile**: proxy cả `/api` là mở luôn `/api/admin/*` của console (ngắt kết nối trụ, RemoteStop, onboarding) cho mọi người.

**Bật trên VM có `.env` cũ** (người có quyền `deploy`):

```bash
cd ~/powerme/infra/staging
./init-env.sh --add-missing        # thêm DASHBOARD_JWT_* + DEMO_STAFF_PASSWORD; không đổi mật khẩu cũ, không in giá trị
./deploy.sh <tag> --seed           # csms nhận ba biến mới; seed đặt mật khẩu cho hai tài khoản mẫu
```

Tag phải chứa #118 (FE-01a) và PR T128 này. Chưa chạy `--add-missing` thì deploy vẫn xanh (chỉ cảnh báo) và đăng nhập trả 503 `auth_unavailable`.

**Tài khoản mẫu** (`seed.sql`, cũng là người thao tác WF-05 `CONSOLE_ACTOR_*`):

| Email | Vai trò | Vào |
|---|---|---|
| `admin.demo@powerme.test` | `admin` | màn 26, `/api/admin/v1/*` |
| `staff.demo@powerme.test` | `operator_staff`, `manager` của operator mẫu `0312345678` (Cong ty PowerMe Demo) | màn 16, `/api/operator/v1/*` |

Seed đầy đủ tạo một tài khoản Operator cho mỗi trạm mẫu. `staff.demo@powerme.test` quản lý
`HCM-DEMO-01`; `staff.onboard.demo@powerme.test` quản lý `HCM-ONB-FPT-01`. Các trạm mẫu còn
lại dùng `staff.<mã trạm viết thường>@powerme.test`, ví dụ
`staff.hcm-app-td-04@powerme.test` quản lý Metro Làng Đại học. Seed giữ các phân công đã có.
Với trạm tạo thủ công, Admin gán tài khoản trên màn quản lý tài khoản.
Dùng `./seed.sh --site-staff-only` để chỉ tạo tài khoản còn thiếu trên DB hiện có, giữ nguyên
tài khoản, mật khẩu và dữ liệu nghiệp vụ đã có.

Mật khẩu chung = `DEMO_STAFF_PASSWORD` trong `.env` trên VM. **Không ghi ở đây, không có trong repo**; Trí gửi riêng. Tài xế (`app.ds0x@…`) đăng nhập dashboard nhận 401 như sai mật khẩu.

**Kiểm qua tunnel** (`ssh -N -L 3000:127.0.0.1:3000 …`, xem [`DEV-ACCESS.md`](DEV-ACCESS.md#d-đăng-nhập-dashboard-t128)):

```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:3000/api/auth/v1/login -H 'content-type: application/json' \
  -d '{"email":"staff.demo@powerme.test","password":"<mật khẩu nhận riêng>"}' | sed -E 's/.*"access_token":"([^"]+)".*/\1/')
curl -s http://127.0.0.1:3000/api/operator/v1/me -H "authorization: Bearer $TOKEN"   # 200; /api/admin/v1/me với token này → 403
```

**CORS qua tunnel: không bị chặn.** `operator-api.http.ts` chỉ nhận header `Origin` khớp `http(s)://localhost|127.0.0.1|[::1]` với **mọi cổng**, và bỏ qua kiểm khi không có `Origin`. Qua tunnel: `curl`/Postman không gửi `Origin` → chạy; dashboard chạy Vite trên máy dev (`CSMS_URL=http://127.0.0.1:3000 npm run dev -w @powerme/dashboard`, hoặc cổng tunnel khác) gọi `/api` cùng origin qua proxy của Vite, `Origin` là `http://127.0.0.1:5173`/`http://localhost:5173` → hợp lệ; gọi thẳng `http://127.0.0.1:3000` từ trang `localhost:<cổng bất kỳ>` cũng hợp lệ. Origin khác bị 403 `forbidden_origin`; từ BE-46 `https://<DOMAIN>` được nhận qua `DASHBOARD_ALLOWED_ORIGINS` (cố định trong compose).

## Bảo mật: những điều thật

- **Basic Auth qua wss nhờ Caddy TLS** — đây mới là chỗ OCPP Security Profile 2 trở thành thật: mật khẩu trụ (hash scrypt trong DB) được kiểm lúc nâng cấp WebSocket và đi trong TLS. Trước đó (CSMS chạy `ws://`) mật khẩu đi trần. Profile 3 (chứng chỉ máy khách) chưa làm.
- Chưa có TLS giữa Caddy và csms (cùng mạng Docker, cùng máy).
- `ALLOW_LEGACY_NO_CREDENTIAL=false` cố định: trụ không có credential bị 401.
- `/health` công khai trả đúng `{"ok":true,"db":true}` hoặc 503, không lộ phiên bản. Đây là đường dẫn console duy nhất ra ngoài.
- Địa chỉ IP trụ trong log của CSMS sẽ là IP của Caddy (CSMS không đọc `X-Forwarded-For`).
- Secret nằm trong `.env` trên VPS (quyền 600 do script đặt khi sửa); `gitleaks` chạy trên PR nhưng không bảo vệ VPS.

## Rủi ro và giới hạn thật

1. **Console vận hành không xác thực.** Ai có SSH vào VPS (hoặc chạy được container trong mạng compose) là ngắt được kết nối trụ và gửi RemoteStop. Chỉ chấp nhận được vì không ra internet.
2. **Dashboard ra internet từ BE-46**, Driver API từ BE-45 — chỉ các tiền tố có JWT; console vẫn chung listener và vẫn không ra internet (Caddy trả 404 mọi `/api…` khác).
3. **Một máy, không HA.** Postgres và CSMS cùng VPS; VPS chết là staging chết. CSMS giữ trạng thái kết nối trong RAM nên mỗi lần restart trụ nối lại (ân hạn `OFFLINE_GRACE_S`).
4. **Sao lưu chỉ nằm trên cùng VPS** (`backups/`, 10 bản, chụp trước mỗi deploy). Mất VPS là mất cả dữ liệu lẫn sao lưu. Chưa có sao lưu định kỳ hay ngoài máy.
5. **Chưa có giám sát/cảnh báo.** `/health` công khai cho phép gắn dịch vụ giám sát ngoài (ví dụ UptimeRobot) — chưa gắn. Chưa gom log; Docker giữ 5×10 MB mỗi dịch vụ.
6. Lùi ảnh không đảo được migration (mục Rollback).
7. Cấp chứng chỉ Let's Encrypt cần DNS đúng và cổng 80 mở; sai nhiều lần dính giới hạn tần suất của họ. Chứng chỉ nằm trong volume `caddy_data` — `docker compose down -v` sẽ xoá nó.
8. `docker compose down -v` xoá luôn DB (`pgdata`). Đừng dùng `-v`.
9. Ảnh simulator kéo theo dependency của csms (vài chục MB) vì simulator không có `package.json` riêng.
10. Seed demo dùng một trụ sống và dữ liệu mẫu cố định; giá trong `seed.sql` là giá mẫu. Trạm cho app (`seed-app.sql`) là giả và luôn offline.
11. Workflow dùng action bên thứ ba `appleboy/ssh-action` (ghim `v1.2.5`) cầm khoá SSH của CI. Hạn chế bằng environment `staging` có người duyệt và user deploy không có sudo.
12. **Postgres publish ra `127.0.0.1:5432` của VM (BE-27).** Ai có SSH vào VM (kể cả user `devtunnel`) là tới được cổng DB; vẫn cần mật khẩu role. Dev dùng role `app_dev` (không DDL/superuser), không dùng `POSTGRES_USER`. Docker < 28 có lỗi cho máy cùng mạng L2 tới được cổng publish ở 127.0.0.1; trên Azure không có máy lạ cùng L2, và NSG chỉ mở 22/80/443.
13. **Cổng 3000 qua tunnel = console không xác thực.** Dev vào Driver API cũng vào được console. Chấp nhận cho nhóm phát triển; không cấp `devtunnel` cho người ngoài nhóm.

## Đã kiểm và chưa kiểm

**Đã kiểm (mô phỏng trên Windows, không có Docker):**
- `bash -n` và ShellCheck 0.11.0 sạch cho `lib.sh`, `deploy.sh`, `rollback.sh`, `seed.sh`.
- YAML của compose và workflow parse được; `actionlint` 1.7.12 sạch cho workflow; mọi `${…}` trong compose đều có trong `.env.example`.
- Chuỗi lệnh của `apps/csms/Dockerfile` (`npm ci --ignore-scripts`, build, `npm ci --omit=dev -w @powerme/csms`, chỉ copy các đường dẫn Dockerfile copy) chạy trong thư mục sạch; sau đó `migrate.mjs`, `seed-demo.mjs` và `node dist/main.js` chạy lên Postgres nhúng: `/health` 200, trụ không mật khẩu / sai mật khẩu bị 401, đúng mật khẩu nhận BootNotification Accepted, console chỉ lắng nghe `127.0.0.1` (khi không đặt `CONSOLE_HOST`). Số liệu cụ thể nằm trong mô tả PR.
- Logic `deploy.sh`/`rollback.sh`/`seed.sh` với `docker`, `curl`, `sleep` **giả**: từ chối `.env` mẫu, tag lạ, thiếu mật khẩu seed; deploy thành công; từ chối lùi ảnh sau migration; tự lùi khi không có migration; không tự lùi khi có migration; migrate lỗi giữa chừng trả `TAG` về cũ; `--restore-db`; `set_env` với ký tự đặc biệt; mật khẩu không xuất hiện trên argv của `docker`.

**BE-27 (Driver API, tunnel, dữ liệu app) — đã kiểm trên Windows, Postgres 17 nhúng:** `init-env.sh` tạo mới / từ chối ghi đè / `--add-missing` trên `.env` đầy đủ (không đổi byte nào) và trên `.env` trước BE-27 (thêm 4 biến, giữ `POSTGRES_PASSWORD` và `DEMO_PILLAR_PASSWORD`); `check_env` cảnh báo khi thiếu cả ba biến JWT, dừng khi thiếu một/khoá ngắn/không chuẩn/TTL sai; seed app chạy 3 lần không nhân đôi dòng; CSMS chạy với env như compose: đăng nhập tài xế mẫu, `/me`, `/stations` gần Q1, bắt đầu và dừng phiên trên trụ demo (simulator), DS-02 nhận `topuprequired`. Số liệu ở mô tả PR. **Chưa:** `docker compose up` với publish `127.0.0.1:5432`, `ssh -N` thật qua `devtunnel`, psql 16 thật chạy `create-dev-db-role.sh`.

**T128 (đăng nhập dashboard) — đã kiểm trên Windows, Postgres 17 nhúng:** `init-env.sh` tạo mới sinh đủ bộ `DASHBOARD_JWT_*` + `DEMO_STAFF_PASSWORD` (khoá 44 ký tự, khác khoá Driver API, `loadDashboardAuthConfig` nhận: 32 byte); `--add-missing` trên `.env` trước T128 thêm đúng 4 biến, giữ nguyên `POSTGRES_PASSWORD`, biến Driver API và mật khẩu trụ; chạy lần 2 không đổi byte nào; `check_env` cảnh báo khi trống cả ba, dừng khi thiếu issuer/khoá, khoá 16 byte, thiếu `=`, base64url, trùng khoá Driver API, audience có khoảng trắng, `DEMO_STAFF_PASSWORD` 8 ký tự. Seed: không biến → cảnh báo, không đặt; 8 ký tự → thoát 2; có biến chạy 2 lần (và `--no-app`) → 2/2 tài khoản có hash, số user/admin/staff không đổi. CSMS chạy với env như compose: staff đăng nhập → `/api/operator/v1/me` 200, token staff vào `/api/admin/v1/me` 403; admin → `/api/admin/v1/me` 200; sai mật khẩu 401; `Origin: http://localhost:5173` 200, preflight `http://127.0.0.1:5173` 204; `Origin: https://<DOMAIN>` 403. **Chưa:** chạy trên VM.

**CHƯA kiểm được (cần Docker/VPS/GitHub thật):**
- `docker build` thật của hai Dockerfile (lỗi cú pháp Dockerfile, lớp cache, quyền file, `HEALTHCHECK` chạy trong alpine, user `node`).
- `docker compose config`/`up` thật; việc Compose chấp nhận cú pháp lồng `${SIM_CSMS_URL:-wss://${DOMAIN}/ocpp}` và `up --wait`.
- Caddyfile chưa được Caddy parse; chưa cấp chứng chỉ Let's Encrypt; chưa thử WebSocket qua Caddy; chưa thử `handle /health`.
- SSH deploy từ CI; kéo ảnh từ GHCR; quyền gói GHCR; ssh-action `v1.2.5`; `environment: staging`.
- Hành vi trên Ubuntu 24.04 (bash 5.2 thì cùng họ với bản đã thử, nhưng `flock`, `docker compose` plugin, `curl` chưa thử thật); simulator nối qua wss thật; hairpin NAT.
- `pg_dump`/`pg_restore` thật qua `docker compose exec` (script chỉ được thử với bản giả).

## Driver API ra internet (BE-45, 25/11/2026)

App tài xế trên điện thoại thật dùng bản release, chỉ nhận `https`, nên không gọi được Driver API qua tunnel. Caddy mở **đúng** tiền tố `https://<DOMAIN>/api/driver/v1/*` (quyết định của Trí theo uỷ quyền của Ân). Cấu hình app: `API_BASE_URL = https://<DOMAIN>/api/driver/v1`.

Vì sao không mở luôn console dù chung listener cổng 3000:

- Caddy chỉ khớp `/api/driver/v1/*` (sau khi chuẩn hoá đường dẫn); mọi đường khác vẫn rơi về dòng chữ mặc định. **Vẫn không thêm `/api/*`.**
- CSMS (`console.server.ts`) chuyển MỌI URL bắt đầu `/api/driver/` sang listener Driver API; listener này khớp route chính xác, nên không bao giờ rơi vào console.
- Lớp chặn ở Caddy: URI gốc chứa `..`, `%2e`, `%2f` hoặc `%5c` → 400 trước khi proxy. Ca nguy hiểm `/api/admin/../driver/v1/x` (chuẩn hoá thì khớp Driver API nhưng URI gốc là đường vòng) bị chặn. Đã thử trên Caddy 2.11.7 cùng bản staging: đường hợp lệ qua; `../` và `%2e%2e` rơi về dòng chữ; `%2F`, `%5c` và `/api/admin/../driver/…` → 400.
- Mọi route trừ `/auth/*` cần JWT tài xế; CORS chỉ nhận origin localhost nên trang web lạ bị 403 `forbidden_origin` (app native không gửi `Origin`).
- `DRIVER_API_TRUST_PROXY: 'true'` cố định trong compose: bộ khoá đăng nhập theo IP (20 lần sai / 60 s → khoá 15 phút) và `vnp_IpAddr` lấy IP client từ giá trị cuối của `X-Forwarded-For` do Caddy thêm. Thiếu dòng này mọi tài xế chung IP của Caddy và một người lạ khoá được đăng nhập của cả nhóm.

Giới hạn: đăng ký tài khoản (`/auth/register`) cũng ra internet — ai biết URL đều tạo được tài khoản tài xế trên staging (có giới hạn theo IP). Chấp nhận cho demo; muốn khoá thì chặn `/api/driver/v1/auth/register` ở Caddy.

## Dashboard ra internet (BE-46, 25/11/2026)

Hội đồng và nhóm xem dashboard ở `https://<DOMAIN>/` (màn 16 staff: `/operator/login`, màn 26 admin: `/admin/login`; tài khoản mẫu ở mục "Đăng nhập dashboard"). Quyết định của Trí theo uỷ quyền của Ân.

- **Image `powerme-dashboard`** (`apps/dashboard/Dockerfile`): `vite build` rồi Caddy nội bộ phục vụ `/srv` trên :8080 (không TLS, không admin API, chỉ `expose` trong mạng compose). `/assets/*` cache 1 năm (tên có hash), file thiếu → 404; đường khác → `index.html` (SPA), `no-store`. CSP `default-src 'self'` (không CDN), `frame-ancestors 'none'`.
- **Caddy chính**: `/api/{driver,auth,operator,admin}/v1/*` → csms:3000; mọi `/api…` khác → 404 tại Caddy; còn lại → dashboard. Chặn 400 trước khi proxy khi URI gốc có `..`/`%2e`/`%2f`/`%5c`, không bắt đầu đúng chữ thường `/api/<…>/v1/`, hoặc có `%` trong path — vì Caddy khớp không phân biệt hoa/thường còn CSMS thì có (`/API/driver/v1/x` lọt qua Caddy sẽ rơi vào console; đã thử trên staging review-25: console trả 404, không lộ gì, nhưng vẫn chặn).
- **CSMS**: `DASHBOARD_ALLOWED_ORIGINS=https://${DOMAIN}` (chỉ origin https chính xác, sai định dạng thì CSMS không khởi động). Đăng nhập dashboard (5 lần sai / email+IP) lấy IP từ giá trị cuối `X-Forwarded-For` khi `DRIVER_API_TRUST_PROXY=true` — cùng lý do BE-45. Console (`/api/admin/*` không `v1`) vẫn chỉ nhận Origin localhost.
- **Không có trang giả lập giá công khai** (T257, BR-P69): tài xế chỉ thấy giá ước tính của súng đã chọn trong app. `/price-simulator` và `/price-simulator/*` trả 404 tại Caddy (không rơi vào dashboard), `/api/public/*` 404 theo luật `/api…` khác. Giả lập giá chỉ còn ở màn Admin `/admin/price-simulator` (T234, API `/api/admin/v1/pricing/*`, cần đăng nhập Admin).
- **Driver App web**: `/driver/` phục vụ Flutter dưới subpath riêng và gọi API cùng domain. Actions cần repository variable `STAGING_PUBLIC_ORIGIN=https://<DOMAIN>` và `DRIVER_WEB_CONSENT_VERSION` theo chính sách staging (hiện `wp3-test-v1`). Tile key dùng secret Tile-only `VIETMAP_TILE_KEY`; không đưa Search/Route key hay JWT secret vào web. Compose cấu hình `DRIVER_API_ALLOWED_ORIGINS=https://${DOMAIN}`: domain khác vẫn bị từ chối, JWT vẫn bắt buộc.
- **Deploy/rollback**: `deploy.sh` kéo và bật `csms dashboard driver-web caddy`, kiểm cả trang web, config và preflight API. Caddy không phụ thuộc giao diện nên lỗi UI không chặn OCPP/API. Tag chưa có image Driver web thì dừng service đó khi rollback. Từ T257, sau bước bật, `deploy.sh` dừng và xoá container `price-simulator` mồ côi (lọc nhãn `com.docker.compose.project` + `com.docker.compose.service=price-simulator`, không dùng `--remove-orphans`); không có thì bỏ qua, lỗi chỉ cảnh báo. Lùi về tag cũ không bật lại trang công khai vì compose và Caddyfile đang checkout không còn service đó.
- **Đã thử** trên VM bằng `caddy:2.11.7-alpine` với hai Caddyfile (cổng tạm, không đụng staging): API hợp lệ qua; `/API/…`, `/api/ADMIN/…`, `/%61pi/…`, `%2F` → 400; `..`, `%2e%2e`, `/api/admin/stations`, `/api`, `/api/driver/v2/x` → 404; `/`, `/operator/charge-points` → index.html; asset có → 200, thiếu → 404; header CSP/X-Frame-Options/no-store có.
