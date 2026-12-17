# lab/rq2 — harness thí nghiệm RQ2 (T142)

So sánh **Station Suggestion** (`sort=smart`) với **nearest compatible station** (`sort=distance`) trên 50 trạm mô phỏng, ba kịch bản tải **quiet / peak / faulty station**. Mỗi kịch bản ≥ 200 request (bản cuối: 500 request × 3 seed).

**Cách làm (từ 02/12/2026): ghi tuyến Vietmap thật một lần, chạy lại offline.** `record-routes.mjs` gọi Vietmap thật một lần cho mỗi khung giờ và lưu phản hồi; `run.mjs --replay` chạy Driver API thật với Vietmap bị chặn bằng undici MockAgent trả đúng phản hồi đã ghi. Không tốn Route khi chạy lại nên tăng được cỡ mẫu và số seed. Chỉ số chính là **Time until charged** (tổng thời gian tới lúc sạc xong, form v1.3 §3.3 H2); chỉ số phụ là **Time until charging starts** (thuật ngữ theo `GLOSSARY.md`).

Dụng cụ đo, không phải sản phẩm. Không sửa mã CSMS, không chỉnh ngưỡng để số đẹp (`../README.md`).

| Nguồn                                                                        | Nội dung                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phiếu đăng ký v1.3 (`docs/requirements/registration-form-v1.3.md`), ADR-0015 | RQ2, O3; "50 simulated stations, same scenarios and seeds for both rankings; thresholds fixed before evaluation"                                                          |
| SRS NFR-RES-04                                                               | ≥ 200 request mỗi kịch bản quiet / peak / faulty station; báo thời gian tới lúc bắt đầu sạc và tới mức pin đích; cam kết là chạy và báo cáo, không cam kết phải cải thiện |
| `docs/demo/DIEN-TAP-BM04.md` (F-03 và RQ2)                                   | Đối chứng là trạm tương thích gần nhất; ghi `ranking_source` và `road_estimate`                                                                                           |
| Tracker T142 (D-Y; đổi phương án 02/12, bổ sung 12/12), BM04 RF-11           | Ghi tuyến một lần ở 2 khung giờ (≤ 450 Route mỗi lần, 10 Route/phút, RQ2 tối đa 900/ngày), chạy lại offline 500 request × 3 seed                                          |
| ADR-0024 / ADR-0025                                                          | Smart không còn `brief`; tuyến thiếu → `unavailable` (hoặc `route_coverage.partial`)                                                                                      |

| Trạng thái (14/12/2026) | |
|---|---|
| Harness ghi / chạy lại, unit test, chạy lại với file mẫu 3 tuyến | Xong |
| Ghi thử 12 Route | 21:16 ngày 13/12 |
| Ghi tuyến lần 1, ngoài giờ cao điểm (`routes-recorded-2026-12-13-evening.json`) | 21:21–22:06 ngày 13/12, 444 Route, 444 HTTP 200 |
| Ghi tuyến lần 2, cao điểm buổi sáng (`routes-recorded-2026-12-14-peak-morning.json`) | 07:00–08:26 ngày 14/12, 444 Route, 444 HTTP 200; thời gian lái dài hơn lần 1 trung bình 4,4 % |
| quiet / peak / faulty × 3 seed × 500 request cho mỗi file tuyến | Xong: `results/replay-2026-12-13-evening/`, `results/replay-2026-12-14-peak-morning/` |
| Tham số kịch bản | Ân đồng ý 02/12; đóng băng trong `meta.json` của mỗi lượt |

Lần ghi 1 làm buổi tối thay vì 14:00; lần ghi 2 làm cao điểm buổi sáng thay vì 17:30–19:00 (tracker cho phép ghi lần 2 sáng 14/12, ghi rõ giờ). Ghi bằng key Vietmap riêng của Nghĩa (`--own-key`), không dùng quota chung.

## Các file

| File                                   | Việc                                                                                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `record-routes.mjs`                    | Ghi tuyến Vietmap thật: 37 điểm đi (cách trạm ≥ 300 m) × 12 trạm gần nhất = 444 Route, 10 Route/phút, dừng ngay khi 401/403/423/429. Ghi `routes-recorded-<ngày>-<khung giờ>.json`, không có apikey                |
| `replay.mjs`                           | Chặn Vietmap bằng undici MockAgent, trả tuyến đã ghi theo cặp điểm; cặp không có trả 404                                                                                                                           |
| `run.mjs`                              | Dựng Postgres nhúng (cổng 55437, DB `powerme_rq2`) + migration + 50 trạm, rồi Driver API thật trong tiến trình. Chạy vòng request (`--replay <file>` để chạy offline), ghi `rows.jsonl`, `meta.json`, `summary.md` |
| `replay-all.mjs`                       | Chạy đủ kịch bản × seed cho một file tuyến, ghi bảng từng seed và gộp                                                                                                                                              |
| `scenarios.mjs`                        | Tham số ba kịch bản; chọn tập điểm đi (`pickOrigins`), rút điểm đi, SoC và tải theo seed (hàm thuần)                                                                                                               |
| `score.mjs`                            | Chấm Time until charging starts / Time until charged theo sự thật nền (hàm thuần)                                                                                                                                  |
| `analyze.mjs`                          | Gộp một hoặc nhiều `rows.jsonl` thành `summary.md` / `summary.csv` (không cần CSMS)                                                                                                                                |
| `*.spec.mjs`, `fixtures/routes-3.json` | Unit test (không cần mạng), chạy cùng `npm test -w @powerme/csms`                                                                                                                                                  |

Tái dùng:

- `../nfr-res-01/road-points.json`: 50 điểm đường thật ở Thủ Đức, ODbL.
- Hàm `seed` và `observeProvider` chép từ `../nfr-res-01/local.mjs`.
- `../rq1/prng.mjs` cho seed; `wilson` từ `../rq1/metrics.mjs`.
- `ensureBuilt` / `portOpen` từ `../rq1/local-csms.mjs`; `../../demo/db-embedded.mjs`.

## Ghi tuyến và chạy lại

Từ `apps/csms`, sau `npm ci`. `run.mjs` tự build CSMS nếu `dist/` cũ.

```bash
# 0. Kế hoạch ghi (0 Route): 37 điểm đi, 444 cặp
node lab/rq2/record-routes.mjs --plan

# 1. Trước mỗi lần ghi: xem số Route còn lại trên Vietmap Console, nhắn Sơn (phần của Sơn 500/ngày).
#    Ghi thử 12 Route của điểm đi đầu; kiểm dòng cuối in "CSMS nhận cả 12 tuyến".
node lab/rq2/record-routes.mjs --window normal --trial --route-remaining <số trên Console>

# 2. Ghi đủ (khoảng 45 phút). Bị dừng (423/429, Ctrl-C) thì chạy lại cùng lệnh với --resume.
node lab/rq2/record-routes.mjs --window normal --route-remaining <số trên Console>   # ~14:00
node lab/rq2/record-routes.mjs --window peak   --route-remaining <số trên Console>   # 17:30–19:00

# 3. Bản sơ bộ: 200 request × 1 seed
node lab/rq2/replay-all.mjs --routes lab/rq2/routes-recorded-<ngày>-normal.json \
     --requests 200 --seeds 20261120 --out lab/rq2/results/replay-<ngày>-normal-preliminary

# 4. Bản cuối: 500 request × seed 20261120, 20261121, 20261122, cho từng file tuyến
node lab/rq2/replay-all.mjs --routes lab/rq2/routes-recorded-<ngày>-normal.json
node lab/rq2/replay-all.mjs --routes lab/rq2/routes-recorded-<ngày>-peak.json

# Kiểm luồng không cần mạng
node lab/rq2/run.mjs --scenario faulty --replay lab/rq2/fixtures/routes-3.json --requests 4 --out /tmp/rq2-fx
```

Key Vietmap đọc từ `VIETMAP_SEARCH_API_KEY` trong `infra/.env`, chỉ khi ghi; không bao giờ ghi ra file tuyến hay file kết quả (`loadRoutes` từ chối file có chuỗi `apikey=`). Gặp 423 / 429 thì dừng và báo, không thử lại liên tục.

File tuyến: `{ recorded_at, finished_at, window, origin_seed, origins, routes: { "<lat,lng>|<lat,lng>": { status, at, body } } }`; khoá cặp giống `point()` của `src/driver/vietmap.ts`, tham số giống `route()` (`vehicle=car`, `points_encoded=true`, `annotations=congestion,congestion_distance`).

Tham số `run.mjs`:

| Tham số                                | Mặc định                                     | Ý nghĩa                                                 |
| -------------------------------------- | -------------------------------------------- | ------------------------------------------------------- |
| `--scenario`                           | (bắt buộc)                                   | `quiet` \| `peak` \| `faulty`                           |
| `--requests`                           | `200`                                        | Số request của kịch bản                                 |
| `--seed`                               | `20261120`                                   | Seed gốc, **dùng chung cho ba kịch bản** (Q17)          |
| `--replay`                             | —                                            | File tuyến đã ghi; không cần key, interval mặc định 0   |
| `--start-index`                        | `0`                                          | Chạy tiếp từ request k                                  |
| `--interval-ms`                        | `60000` (`0` khi replay)                     | Khoảng cách giữa hai request; chạy thật tối thiểu 60000 |
| `--route-budget` / `--route-remaining` | `850` / —                                    | Chỉ khi chạy thật với Vietmap                           |
| `--pg-port`                            | `55437`                                      | Cổng Postgres nhúng riêng                               |
| `--out`                                | `lab/rq2/results/<ngày>-<kịch bản>[-replay]` | Thư mục kết quả                                         |
| `--dry-run`                            | tắt                                          | Không key, không replay: smart không có tuyến           |

## Kết quả (14/12/2026)

Tóm tắt cuối: `results/final-summary.md` / `.csv` (mỗi dòng = lần ghi × kịch bản; n = 1500 = 3 seed × 500). Chỉ số: **finish** = Time until charged (chỉ số chính), **start** = Time until charging starts (chỉ số phụ); phút tiết kiệm = trạm gần nhất − gợi ý (dương = gợi ý sớm hơn); better / equal / worse theo ±1 phút; request thiếu tuyến (kể cả một phần) tính là unavailable, vẫn nằm trong n.

| Thư mục / file | Nội dung |
|---|---|
| `routes-recorded-2026-12-13-evening.json.gz` | Lần ghi 1, 444 tuyến |
| `routes-recorded-2026-12-14-peak-morning.json.gz` | Lần ghi 2, 444 tuyến |
| `routes-recorded-2026-12-13-normal-trial.json.gz` | Ghi thử 12 tuyến (không dùng cho kết quả) |
| `results/replay-<lần ghi>/<kịch bản>/seed-<n>/` | `rows.jsonl.gz` (log thô), `meta.json`, `summary.md` / `.csv` |
| `results/replay-<lần ghi>/<kịch bản>/` | Gộp 3 seed + bảng từng seed |

Log thô và file tuyến lưu dạng `.gz` (gói nghiên cứu RQ2 nằm trong repo theo Report 1); `loadRoutes`, `analyze.mjs`, `final-summary.mjs` đọc thẳng `.gz`. Bản không nén bị `.gitignore`. Dựng lại tóm tắt từ log thô, hoặc chạy lại từ file tuyến:

```bash
node lab/rq2/final-summary.mjs lab/rq2/results/replay-2026-12-13-evening \
     lab/rq2/results/replay-2026-12-14-peak-morning --out /tmp/rq2-check
node lab/rq2/replay-all.mjs --routes lab/rq2/routes-recorded-2026-12-13-evening.json.gz --out /tmp/rq2-rerun
```

Thời gian của cả hai bên tính theo trạng thái thật của kịch bản (chờ thật, trạm hỏng thật → đi vòng), không theo ước lượng `est_*` của thuật toán gợi ý. Raw rows được tạo bởi harness ở commit `8615e2e3` (ghi trong `meta.json`); cách đếm unavailable và `final-summary.mjs` thêm sau, chỉ đổi phần tổng hợp.

## Một request

1. **Tải.** Rút trạng thái 50 trạm theo `(seed, kịch bản, k)` rồi ghi vào DB:
   - trạng thái súng;
   - độ tươi: mọi trụ có `last_message_at = now()`; trạm cũ có `status_changed_at < online_changed_at`, nên Status Quality = stale;
   - FaultEvent OCPP đang mở cho trạm sự cố (bị ẩn khỏi cả hai cách xếp).
2. **Điểm đi + SoC** rút theo **cặp** (k = 2p, 2p + 1 dùng chung, Q3) **trong 37 điểm đã ghi tuyến**: điểm rút đều trong vùng Thủ Đức của `road-points.json` (4,7 × 3,5 km) bằng seed cố định 20261120 cho mọi seed chạy, **cách mọi trạm ≥ 300 m** để điểm đi không nằm trên trạm; Vietmap tự bắt điểm vào đường gần nhất. SoC 15–45 %, gửi `target_soc_percent=80` (app giới hạn 80 % theo #340).
3. **Hai lần gọi** cùng tài xế, cùng xe CCS2 (60 kWh, 320 km, 100 kW):
   - `sort=smart&location_consent=true&soc_percent=…&target_soc_percent=80`: trạm đầu tiên là lựa chọn của smart;
   - `sort=distance`: trạm đầu tiên là **nearest compatible station**, không xét trạng thái (Q1).
4. **Chấm** bằng sự thật nền (`score.mjs`):
   - lái xe của **cả hai bên** theo thời gian tuyến Vietmap đã ghi; chỉ khi thiếu tuyến mới dùng đường thẳng BR-P41 (× 1,3 ở 30 km/h) và đếm số ca;
   - smart `unavailable` (ADR-0024/0025): không chấm delta, báo tỉ lệ riêng;
   - cộng thời gian chờ thật;
   - trạm hỏng thì đi vòng một lần sang trạm dùng được gần nhất (Q12);
   - sạc `60 × (0,8 − SoC) ÷ min(kW súng, 100)` (Q6).

## Tham số kịch bản (Ân đồng ý 02/12/2026)

|                                       | quiet           | peak             | faulty station               |
| ------------------------------------- | --------------- | ---------------- | ---------------------------- |
| Súng rảnh                             | 80 %            | 25 %             | 80 % (trên các trạm còn lại) |
| Đang sạc, chờ thật                    | 20 %, 5–40 phút | 55 %, 10–60 phút | 20 %, 5–40 phút              |
| Sắp xong, chờ thật                    | 0 %             | 20 %, 0–10 phút  | 0 %                          |
| Có sự cố mở (CSMS ẩn)                 | 0               | 0                | 8 trạm (15 %)                |
| Báo rảnh, trạng thái cũ, thực tế hỏng | 0               | 0                | 5 trạm (10 %)                |

Thời gian chờ thật được rút ngẫu nhiên, **độc lập** với ước lượng hằng 30 / 5 phút của CSMS (Q4). Nếu dùng chính hằng số đó làm sự thật, smart luôn đoán đúng và kết quả bị thổi phồng.

## Đầu ra

`results/replay-<ngày>-<khung giờ>/<kịch bản>/seed-<n>/` (và `results/<ngày>-<kịch bản>/` khi chạy lẻ):

- `meta.json`: tham số, seed, commit, tọa độ và công suất trạm, cấu hình smart search;
- `rows.jsonl`: mỗi request một dòng `phase: request`, cuối file một dòng `phase: end`;
- `summary.md` / `summary.csv`.

Một dòng request gồm:

- `ranking_source`;
- `route_calls`: số Route Vietmap phát sinh ở request này;
- `smart` / `baseline`: trạm, trạng thái thật, `start_min`, `target_min`, có đi vòng không;
- `delta_*`: baseline − smart; **dương nghĩa là smart nhanh hơn**;
- `unavailable`, `route_coverage`, `replay_misses`: smart không có kết quả / chỉ có một phần tuyến / số tuyến thiếu trong file ghi;
- `drive_min`, `drive_source` (`road` | `straight`) mỗi bên, `straight_fallbacks`;
- `load`: sự thật nền của 50 trạm;
- `ranking`: toàn bộ thứ hạng smart, kèm `est_*` và `road_estimate`.

Báo cáo (Q11, Q13):

- trung bình, trung vị, p90 cho mỗi bên và cho delta;
- thắng / hoà (± 1 phút) / thua, kèm Wilson 95 % cho tỉ lệ thắng;
- tỉ lệ `unavailable`, số request smart chỉ có một phần tuyến (và bao nhiêu do file ghi thiếu), số ca lái xe theo đường thẳng;
- bảng từng seed và bảng gộp;
- không làm kiểm định giả thuyết.

## Chỗ lệch tài liệu và chỗ phải đoán

| Chỗ                                                                                                    | Cách harness làm                                |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| Phiếu v1.3 gọi ba kịch bản là idle / mixed / busy; SRS NFR-RES-04 gọi là quiet / peak / faulty station | Theo SRS (quyết định của Nghĩa, 18/11)          |
| `DIEN-TAP-BM04.md` ghi hạn mức Console 1500 Route/ngày; D-Y chia cho RQ2 tối đa 900                    | Ngân sách mặc định 850, chừa 500 cho NFR-RES-01 |
| Design Brief D3 / BR-P41 có "reliability penalty"; code chưa có                                        | Đo **bản đang chạy**, không có penalty          |
| Tài liệu không cho tỉ lệ tải, khoảng chờ hay vùng                                                      | Bảng trên; vùng Thủ Đức 4,7 × 3,5 km (Q20)      |
| "Nearest" tính theo gì                                                                                 | Khoảng cách đường thẳng của `sort=distance`     |

## Hạn chế

- **Lái xe ngắn.** Kịch bản trong một quận, quãng lái vài phút, nên phần chờ chiếm phần lớn thời gian.
- **Tuyến ghi tại hai thời điểm** (khung bình thường và giờ cao điểm). Trong một lượt chạy lại, giao thông không đổi theo giờ; kịch bản chỉ thay đổi tải trạm.
- **Điểm đi là điểm ngẫu nhiên trong vùng**, cách trạm gần nhất ≥ 300 m; không phải địa chỉ tài xế thật. Một số điểm có thể rơi vào chỗ không có đường; Vietmap bắt vào đường gần nhất nên quãng lái có thêm đoạn ngắn.
- **12 trạm gần nhất mỗi điểm đi.** CSMS định tuyến 6 trạm gần nhất còn dùng được; trong faulty (13 / 50 trạm bị loại) khoảng 1 % request cần trạm ngoài 12 trạm đã ghi, khi đó smart chỉ có một phần tuyến (`replay_missing`). Chặng đi vòng giữa hai trạm vẫn tính bằng đường thẳng.
- **Không mô hình hoá giảm công suất** khi pin gần đầy, cũng không tính hàng đợi giữa các tài xế.
- **Trạm "cũ" luôn hỏng thật** trong kịch bản faulty. Đây là ca xấu nhất cho đối chứng, vì trạm cũ nhưng vẫn chạy được thì không bị phạt.
- **Các request độc lập**: tải không phụ thuộc lựa chọn của request trước.
- **Mỗi trạm một trụ, một súng**, giống fixture của NFR-RES-01.
