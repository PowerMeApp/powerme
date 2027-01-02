<!-- Sinh tự động bởi simulator/d1-hmi/scenarios/generate.mjs từ tree.json. -->

# Cây kịch bản simulator T251 (cho T263)

> **Không sửa tay, chạy generate.mjs.** Sửa `simulator/d1-hmi/scenarios/tree.json`, chạy `node simulator/d1-hmi/scenarios/generate.mjs`, commit `catalog.json` và file này. CI chạy `generate.mjs --check`.

58 kịch bản sinh từ 6 điểm rẽ (ADR-0032, mục "Cây kịch bản (PR D)"), seed 251, pairwise tham lam 50 ứng viên mỗi vòng. T263 ghi kết quả và minh chứng (ID phiên, ảnh, log) vào hai cột cuối của bảng chính, rồi chép sang Report 5.

## Cách chạy

**Offline (máy cá nhân, CI)**: trụ và CSMS giả chạy cùng tiến trình, mặc định ×480, kiểm tự động kỳ vọng phía trụ. Không cần DB. CI chạy toàn bộ ở ×240 (`--speed 240`) cho có biên.

```bash
node simulator/d1-hmi/scenarios/run.mjs                 # toàn bộ
node simulator/d1-hmi/scenarios/run.mjs --quick         # tập nhỏ: KB-02, KB-07, KB-08, KB-13, KB-30, KB-41, KB-50
node simulator/d1-hmi/scenarios/run.mjs KB-05 KB-12 --json kq.json
```

**HMI (local demo hoặc staging, cho T263)**: runner gọi HMI qua HTTP ở ×20, đọc trạng thái bằng `GET /api/<cpId>/state`, không đọc DB. Bước CSMS (dừng từ app, hết ngân sách, gửi profile) do người thao tác: runner in hướng dẫn rồi chờ Enter. Hết ca, runner in bảng minh chứng (KB, cpId, súng, transactionId, giờ mô phỏng bắt đầu/kết thúc, kWh).

```bash
node simulator/d1-hmi/scenarios/run.mjs --hmi http://127.0.0.1:8100 --cp <cpId> --list      # ca chạy được với model trụ này
node simulator/d1-hmi/scenarios/run.mjs --hmi http://127.0.0.1:8100 --cp <cpId> KB-05 KB-12 --json minh-chung.json
```

Chuẩn bị:

- **Local demo**: `node apps/csms/demo/run-demo.mjs` (HMI ở `127.0.0.1:8100`).
- **Staging**: HMI chỉ publish ra `127.0.0.1:8100` của VM (xem `infra/staging/DEV-ACCESS.md`). User `devtunnel` chưa forward cổng này: nhờ Trí mở thêm `permitopen`, rồi `ssh -L 8100:127.0.0.1:8100 …`. Cách khác: đi qua `/sim/` của Caddy có Basic Auth, truyền dạng `--hmi https://<user>:<mật-khẩu>@<domain>/sim`.
- Trụ phải khớp model của ca (`--list` lọc sẵn): trụ thêm từ dashboard mang model RHDC…; trụ AC dùng spec `ac22:22`. Ca "súng 2" cần trụ 2 súng.
- Thẻ: `DEMO-CARD-0001` (súng 1), `DEMO-CARD-0002` (súng 2) phải có trong seed CSMS.
- Ca "hết ngân sách": seed không có thẻ số dư thấp (hai thẻ demo đều 500.000 đ). Cần chuẩn bị trước tài xế số dư thấp gắn thẻ `DEMO-CARD-0001`; không chuẩn bị được thì ghi "cần kiểm ở T263".
- Ca "profile": CSMS chưa có lệnh gửi SetChargingProfile theo yêu cầu; không có công cụ gửi thì ghi "cần kiểm ở T263" cho kỳ vọng profile.
- Mất mạng: `drop` tính bằng **giây thật**, trụ thử nối lại mỗi 30 s thật. Ở ×20, rớt 60 s ≈ 20–30 phút mô phỏng offline; rớt 180 s ≈ 60–70 phút. Staging để `REPLAY_LOSS` mặc định 0,25: khi phát lại, trụ bỏ đúng ⌊n×0,25⌋ MeterValues (tất định, rải đều).
- Ca "SuspendedEV, rút súng sau 75 phút": CSMS đếm phí chiếm chỗ theo giờ nhận bản tin, không theo giờ mô phỏng. Chạy bằng runner ở ×20 thì 75 phút mô phỏng chưa tới 4 phút giờ thật → 0 đ. Muốn thấy phí thì tự cắm súng trên HMI và để đúng 75 phút giờ thật sau SuspendedEV.
- Ca "trụ nóng" đổi nhiệt độ môi trường lên 45 °C và trả về 30 °C khi xong. Nhiệt độ trụ còn lại từ ca trước làm số đo khác dự kiến: chờ trụ nguội trước khi chạy.

## Thống kê

| Chỉ số | Giá trị |
|---|---|
| Số ca | 58 (gieo rủi ro tiền 11, gieo trụ nóng 2, pairwise 45) |
| Cặp mức đã phủ / tổng cặp hợp lệ | 501 / 501 |
| Ca có mức [tiền] | 42 |
| Ca trụ nóng dự đoán ≥ 55 °C | 2 / 10 |
| Tổ hợp đầy đủ | 33600 |

Tổ hợp bị loại (đếm trên tích đầy đủ; một tổ hợp tính theo ràng buộc đầu tiên nó vi phạm):

| Ràng buộc | Số tổ hợp | Lý do |
|---|---|---|
| vehicle-gun | 840 | xe không cắm được súng của trụ (compatible() trong power-model.mjs; vd. vf3 không có type2) |
| gun2-needs-two-guns | 980 | trụ AC 22 kW chỉ có một súng, không cắm được súng 2 |
| offline-no-remote | 1560 | CSMS không gửi được RemoteStopTransaction tới trụ đang offline |
| reconnect-before-full | 176 | mất mạng rồi nối lại + đầy → Stop cần phiên đủ dài (≥ 35 phút mô phỏng) để trụ nối lại trước khi đầy |

## Các mức

- **Loại trụ**: RHDC60K-D1 · RHDC120K-YJ-EU (súng 200 A) · RHDC120K-D1 (súng 250 A) · RHDC160K-D1 · AC 22 kW (ac22:22)
- **Xe**: VinFast VF 3 · VinFast VF 5 Plus · VinFast VF 8 Plus · BYD Atto 3 · Hyundai Ioniq 5 · VinFast VF 6 Plus · Geely EX2 · BYD M6
- **Tình trạng pin**: mới 25 °C · SoH 85 · SoH 70 · lạnh 5 °C · nóng 47 °C
- **SoC đầu → mục tiêu**: 10→80 · 20→100 · 50→80 · 80→100
- **Sự kiện trong phiên**: không có · súng 2 cắm giữa phiên · CSMS gửi profile giới hạn · trụ nóng (môi trường 45 °C) · [tiền] mất mạng 60 s rồi nối lại · [tiền] mất mạng qua lúc kết thúc
- **Kết thúc**: đầy → Stop · [tiền] đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · tài xế dừng trên trụ · dừng từ app · [tiền] rút súng giữa phiên · [tiền] lỗi súng giữa phiên · [tiền] CSMS dừng vì hết ngân sách/ví

## Bảng chính

| KB | Trụ | Xe | Pin | SoC | Sự kiện | Kết thúc | [tiền] | Kỳ vọng phía trụ | Kỳ vọng CSMS/tiền | TC | Kết quả T263 | Minh chứng |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| KB-01 | AC 22 kW (ac22:22) | VinFast VF 5 Plus | SoH 70 | 10→80 | mất mạng 60 s rồi nối lại | đạt mục tiêu → SuspendedEV, rút súng sau 75 phút | có | Stop EVDisconnected · limitedBy vehicle · 18,243 kWh · có SuspendedEV · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit · phí chiếm chỗ: runner 0 đ (released), 75 phút giờ thật 60.000 đ | TC-F20-03, TC-F20-04, TC-F20-05 |  |  |
| KB-02 | RHDC120K-D1 (súng 250 A) | VinFast VF 6 Plus | SoH 85 | 50→80 | mất mạng 60 s rồi nối lại | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit |  |  |  |
| KB-03 | RHDC60K-D1 | VinFast VF 8 Plus | lạnh 5 °C | 80→100 | mất mạng 60 s rồi nối lại | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-04 | RHDC120K-YJ-EU (súng 200 A) | Hyundai Ioniq 5 | mới 25 °C | 20→100 | mất mạng 60 s rồi nối lại | CSMS dừng vì hết ngân sách/ví | có | Stop Remote · limitedBy charger · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit · rfid_stop_jobs credit_cutoff |  |  |  |
| KB-05 | RHDC120K-D1 (súng 250 A) | VinFast VF 3 | mới 25 °C | 80→100 | mất mạng qua lúc kết thúc | đạt mục tiêu → SuspendedEV, rút súng sau 75 phút | có | Stop EVDisconnected · limitedBy vehicle · 3,728 kWh · có SuspendedEV · phát lại: MeterValues thiếu ⌊n×0,25⌋, Stop gửi lúc offline | orphaned → reconciled/review · replay · 1 session_debit · phí chiếm chỗ: runner 0 đ (offline_stop) · mã: battery_nearly_full | TC-F20-03, TC-F20-04, TC-F20-05 |  |  |
| KB-06 | RHDC60K-D1 | VinFast VF 5 Plus | nóng 47 °C | 20→100 | mất mạng qua lúc kết thúc | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle · phát lại: MeterValues thiếu ⌊n×0,25⌋, Stop gửi lúc offline | orphaned → reconciled/review · replay · 1 session_debit |  |  |  |
| KB-07 | RHDC160K-D1 | Hyundai Ioniq 5 | SoH 70 | 50→80 | mất mạng qua lúc kết thúc | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle · phát lại: MeterValues thiếu ⌊n×0,25⌋, Stop gửi lúc offline | orphaned → reconciled/review · replay · 1 session_debit |  |  |  |
| KB-08 | RHDC120K-YJ-EU (súng 200 A) | BYD Atto 3 | lạnh 5 °C | 50→80 | không có | đạt mục tiêu → SuspendedEV, rút súng sau 75 phút | có | Stop EVDisconnected · limitedBy vehicle · 18,144 kWh · có SuspendedEV | reconciled · 1 session_debit · phí chiếm chỗ: runner 0 đ (released), 75 phút giờ thật 60.000 đ | TC-F20-03, TC-F20-04, TC-F20-05 |  |  |
| KB-09 | RHDC160K-D1 | Geely EX2 | mới 25 °C | 10→80 | không có | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle | reconciled · 1 session_debit |  |  |  |
| KB-10 | AC 22 kW (ac22:22) | BYD M6 | SoH 85 | 20→100 | không có | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle | reconciled · 1 session_debit |  |  |  |
| KB-11 | RHDC120K-D1 (súng 250 A) | VinFast VF 8 Plus | nóng 47 °C | 10→80 | không có | CSMS dừng vì hết ngân sách/ví | có | Stop Remote · limitedBy vehicle | reconciled · 1 session_debit · rfid_stop_jobs credit_cutoff |  |  |  |
| KB-12 | RHDC120K-D1 (súng 250 A) | Hyundai Ioniq 5 | lạnh 5 °C | 20→100 | trụ nóng (môi trường 45 °C) | dừng từ app |  | Stop Remote · limitedBy vehicle · Temperature tăng (dự kiến max 58,0 °C, công suất giảm) | reconciled · 1 session_debit · remote_commands RemoteStop · mã: station_limiting_power |  |  |  |
| KB-13 | RHDC60K-D1 | VinFast VF 8 Plus | mới 25 °C | 50→80 | trụ nóng (môi trường 45 °C) | tài xế dừng trên trụ |  | Stop Local · limitedBy charger · Temperature tăng (dự kiến max 58,4 °C, công suất giảm) | reconciled · 1 session_debit · mã: station_limiting_power |  |  |  |
| KB-14 | RHDC120K-YJ-EU (súng 200 A) | BYD M6 | SoH 70 | 80→100 | trụ nóng (môi trường 45 °C) | đầy → Stop |  | Stop Other · limitedBy vehicle · 7,756 kWh · Temperature tăng (dự kiến max 45,5 °C, dưới 55 °C) | reconciled · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-15 | RHDC160K-D1 | VinFast VF 5 Plus | SoH 85 | 80→100 | CSMS gửi profile giới hạn | tài xế dừng trên trụ |  | Stop Local · limitedBy vehicle · Offered ≤ 7 kW | reconciled · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-16 | AC 22 kW (ac22:22) | Geely EX2 | nóng 47 °C | 50→80 | CSMS gửi profile giới hạn | dừng từ app |  | Stop Remote · limitedBy vehicle · Offered ≤ 3 kW | reconciled · 1 session_debit · remote_commands RemoteStop |  |  |  |
| KB-17 | RHDC60K-D1 | Hyundai Ioniq 5 | SoH 85 | 10→80 | súng 2 cắm giữa phiên | đầy → Stop |  | Stop Other · limitedBy charger · 43,197 kWh · Offered súng 1 giảm | reconciled · 1 session_debit · mã: station_sharing_power | TC-F21-02 |  |  |
| KB-18 | AC 22 kW (ac22:22) | VinFast VF 6 Plus | lạnh 5 °C | 10→80 | mất mạng qua lúc kết thúc | tài xế dừng trên trụ | có | Stop Local · limitedBy vehicle · phát lại: MeterValues thiếu ⌊n×0,25⌋, Stop gửi lúc offline | orphaned → reconciled/review · replay · 1 session_debit |  |  |  |
| KB-19 | RHDC120K-D1 (súng 250 A) | BYD Atto 3 | SoH 70 | 20→100 | súng 2 cắm giữa phiên | tài xế dừng trên trụ |  | Stop Local · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · mã: station_sharing_power | TC-F21-02 |  |  |
| KB-20 | RHDC160K-D1 | VinFast VF 3 | lạnh 5 °C | 20→100 | CSMS gửi profile giới hạn | đầy → Stop |  | Stop Other · limitedBy vehicle · 14,912 kWh · Offered ≤ 6 kW | reconciled · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-21 | RHDC120K-YJ-EU (súng 200 A) | VinFast VF 6 Plus | nóng 47 °C | 80→100 | súng 2 cắm giữa phiên | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · mã: station_sharing_power, battery_nearly_full | TC-F21-02 |  |  |
| KB-22 | RHDC60K-D1 | VinFast VF 3 | SoH 70 | 80→100 | không có | dừng từ app |  | Stop Remote · limitedBy vehicle | reconciled · 1 session_debit · remote_commands RemoteStop · mã: battery_nearly_full |  |  |  |
| KB-23 | RHDC160K-D1 | BYD M6 | lạnh 5 °C | 50→80 | súng 2 cắm giữa phiên | CSMS dừng vì hết ngân sách/ví | có | Stop Remote · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · rfid_stop_jobs credit_cutoff · mã: station_sharing_power | TC-F21-02 |  |  |
| KB-24 | AC 22 kW (ac22:22) | BYD Atto 3 | SoH 85 | 80→100 | trụ nóng (môi trường 45 °C) | CSMS dừng vì hết ngân sách/ví | có | Stop Remote · limitedBy vehicle · Temperature tăng (dự kiến max 51,2 °C, dưới 55 °C) | reconciled · 1 session_debit · rfid_stop_jobs credit_cutoff |  |  |  |
| KB-25 | RHDC160K-D1 | BYD Atto 3 | nóng 47 °C | 10→80 | mất mạng 60 s rồi nối lại | dừng từ app | có | Stop Remote · limitedBy vehicle · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit · remote_commands RemoteStop |  |  |  |
| KB-26 | RHDC120K-D1 (súng 250 A) | BYD M6 | mới 25 °C | 10→80 | CSMS gửi profile giới hạn | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle · Offered ≤ 43 kW | reconciled · 1 session_debit |  |  |  |
| KB-27 | RHDC160K-D1 | VinFast VF 6 Plus | nóng 47 °C | 20→100 | trụ nóng (môi trường 45 °C) | đạt mục tiêu → SuspendedEV, rút súng sau 75 phút | có | Stop EVDisconnected · limitedBy vehicle · 47,680 kWh · có SuspendedEV · Temperature tăng (dự kiến max 50,4 °C, dưới 55 °C) | reconciled · 1 session_debit · phí chiếm chỗ: runner 0 đ (released), 75 phút giờ thật 80.000 đ · mã: battery_nearly_full | TC-F20-03, TC-F20-04, TC-F20-05 |  |  |
| KB-28 | RHDC120K-YJ-EU (súng 200 A) | VinFast VF 8 Plus | SoH 70 | 80→100 | CSMS gửi profile giới hạn | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle · Offered ≤ 7 kW | reconciled · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-29 | RHDC120K-YJ-EU (súng 200 A) | Geely EX2 | SoH 85 | 10→80 | mất mạng qua lúc kết thúc | đạt mục tiêu → SuspendedEV, rút súng sau 75 phút | có | Stop EVDisconnected · limitedBy vehicle · 22,015 kWh · có SuspendedEV · phát lại: MeterValues thiếu ⌊n×0,25⌋, Stop gửi lúc offline | orphaned → reconciled/review · replay · 1 session_debit · phí chiếm chỗ: runner 0 đ (offline_stop) | TC-F20-03, TC-F20-04, TC-F20-05 |  |  |
| KB-30 | RHDC120K-YJ-EU (súng 200 A) | VinFast VF 5 Plus | mới 25 °C | 50→80 | súng 2 cắm giữa phiên | dừng từ app |  | Stop Remote · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · remote_commands RemoteStop · mã: station_sharing_power | TC-F21-02 |  |  |
| KB-31 | RHDC60K-D1 | VinFast VF 6 Plus | SoH 70 | 80→100 | CSMS gửi profile giới hạn | CSMS dừng vì hết ngân sách/ví | có | Stop Remote · limitedBy vehicle · Offered ≤ 5 kW | reconciled · 1 session_debit · rfid_stop_jobs credit_cutoff · mã: battery_nearly_full |  |  |  |
| KB-32 | AC 22 kW (ac22:22) | BYD Atto 3 | mới 25 °C | 50→80 | mất mạng qua lúc kết thúc | đầy → Stop | có | Stop Other · limitedBy vehicle · 18,144 kWh · phát lại: MeterValues thiếu ⌊n×0,25⌋, Stop gửi lúc offline | orphaned → reconciled/review · replay · 1 session_debit |  |  |  |
| KB-33 | RHDC120K-YJ-EU (súng 200 A) | VinFast VF 3 | nóng 47 °C | 50→80 | mất mạng 60 s rồi nối lại | tài xế dừng trên trụ | có | Stop Local · limitedBy vehicle · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit |  |  |  |
| KB-34 | RHDC120K-D1 (súng 250 A) | Geely EX2 | SoH 70 | 20→100 | mất mạng 60 s rồi nối lại | đầy → Stop | có | Stop Other · limitedBy vehicle · 20,720 kWh · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-35 | AC 22 kW (ac22:22) | Hyundai Ioniq 5 | nóng 47 °C | 80→100 | không có | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle | reconciled · 1 session_debit |  |  |  |
| KB-36 | RHDC60K-D1 | Geely EX2 | lạnh 5 °C | 80→100 | trụ nóng (môi trường 45 °C) | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle · Temperature tăng (dự kiến max 46,4 °C, dưới 55 °C) | reconciled · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-37 | RHDC160K-D1 | VinFast VF 8 Plus | SoH 85 | 20→100 | súng 2 cắm giữa phiên | đạt mục tiêu → SuspendedEV, rút súng sau 75 phút | có | Stop EVDisconnected · limitedBy vehicle · 59,636 kWh · có SuspendedEV · Offered súng 1 giảm | reconciled · 1 session_debit · phí chiếm chỗ: runner 0 đ (released), 75 phút giờ thật 80.000 đ · mã: station_sharing_power, battery_nearly_full | TC-F21-02, TC-F20-03, TC-F20-04, TC-F20-05 |  |  |
| KB-38 | RHDC120K-D1 (súng 250 A) | VinFast VF 5 Plus | lạnh 5 °C | 10→80 | trụ nóng (môi trường 45 °C) | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle · Temperature tăng (dự kiến max 48,3 °C, dưới 55 °C) | reconciled · 1 session_debit |  |  |  |
| KB-39 | RHDC120K-D1 (súng 250 A) | VinFast VF 3 | SoH 85 | 10→80 | súng 2 cắm giữa phiên | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · mã: station_sharing_power | TC-F21-02 |  |  |
| KB-40 | RHDC60K-D1 | BYD M6 | nóng 47 °C | 20→100 | mất mạng qua lúc kết thúc | đạt mục tiêu → SuspendedEV, rút súng sau 75 phút | có | Stop EVDisconnected · limitedBy charger · 44,320 kWh · có SuspendedEV · phát lại: MeterValues thiếu ⌊n×0,25⌋, Stop gửi lúc offline | orphaned → reconciled/review · replay · 1 session_debit · phí chiếm chỗ: runner 0 đ (offline_stop) · mã: battery_nearly_full | TC-F20-03, TC-F20-04, TC-F20-05 |  |  |
| KB-41 | AC 22 kW (ac22:22) | VinFast VF 5 Plus | nóng 47 °C | 80→100 | không có | đầy → Stop |  | Stop Other · limitedBy vehicle · 7,446 kWh · 79,9 phút ±3 % | reconciled · 1 session_debit |  |  |  |
| KB-42 | RHDC60K-D1 | VinFast VF 6 Plus | mới 25 °C | 20→100 | không có | đầy → Stop |  | Stop Other · limitedBy charger · 47,680 kWh · 96,9 phút ±3 % | reconciled · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-43 | RHDC60K-D1 | BYD Atto 3 | lạnh 5 °C | 50→80 | CSMS gửi profile giới hạn | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle · Offered ≤ 21 kW | reconciled · 1 session_debit |  |  |  |
| KB-44 | RHDC60K-D1 | Hyundai Ioniq 5 | SoH 70 | 20→100 | CSMS gửi profile giới hạn | đạt mục tiêu → SuspendedEV, rút súng sau 75 phút | có | Stop EVDisconnected · limitedBy charger · 40,656 kWh · có SuspendedEV · Offered ≤ 30 kW | reconciled · 1 session_debit · phí chiếm chỗ: runner 0 đ (released), 75 phút giờ thật 80.000 đ · mã: battery_nearly_full | TC-F20-03, TC-F20-04, TC-F20-05 |  |  |
| KB-45 | AC 22 kW (ac22:22) | VinFast VF 8 Plus | nóng 47 °C | 50→80 | mất mạng qua lúc kết thúc | đầy → Stop | có | Stop Other · limitedBy vehicle · 26,310 kWh · phát lại: MeterValues thiếu ⌊n×0,25⌋, Stop gửi lúc offline | orphaned → reconciled/review · replay · 1 session_debit |  |  |  |
| KB-46 | RHDC120K-YJ-EU (súng 200 A) | BYD M6 | SoH 85 | 80→100 | mất mạng 60 s rồi nối lại | dừng từ app | có | Stop Remote · limitedBy vehicle · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit · remote_commands RemoteStop · mã: battery_nearly_full |  |  |  |
| KB-47 | RHDC120K-YJ-EU (súng 200 A) | Geely EX2 | nóng 47 °C | 20→100 | súng 2 cắm giữa phiên | tài xế dừng trên trụ |  | Stop Local · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · mã: station_sharing_power | TC-F21-02 |  |  |
| KB-48 | RHDC120K-D1 (súng 250 A) | VinFast VF 3 | nóng 47 °C | 20→100 | trụ nóng (môi trường 45 °C) | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle · Temperature tăng (dự kiến max 46,6 °C, dưới 55 °C) | reconciled · 1 session_debit |  |  |  |
| KB-49 | RHDC60K-D1 | BYD M6 | SoH 85 | 20→100 | không có | tài xế dừng trên trụ |  | Stop Local · limitedBy charger | reconciled · 1 session_debit |  |  |  |
| KB-50 | RHDC160K-D1 | VinFast VF 5 Plus | SoH 85 | 20→100 | CSMS gửi profile giới hạn | CSMS dừng vì hết ngân sách/ví | có | Stop Remote · limitedBy vehicle · Offered ≤ 19 kW | reconciled · 1 session_debit · rfid_stop_jobs credit_cutoff |  |  |  |
| KB-51 | AC 22 kW (ac22:22) | Geely EX2 | SoH 85 | 80→100 | trụ nóng (môi trường 45 °C) | CSMS dừng vì hết ngân sách/ví | có | Stop Remote · limitedBy vehicle · Temperature tăng (dự kiến max 48,9 °C, dưới 55 °C) | reconciled · 1 session_debit · rfid_stop_jobs credit_cutoff |  |  |  |
| KB-52 | RHDC160K-D1 | BYD M6 | mới 25 °C | 50→80 | súng 2 cắm giữa phiên | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · mã: station_sharing_power | TC-F21-02 |  |  |
| KB-53 | AC 22 kW (ac22:22) | Geely EX2 | lạnh 5 °C | 50→80 | trụ nóng (môi trường 45 °C) | lỗi súng giữa phiên | có | Stop Other · limitedBy vehicle · Temperature tăng (dự kiến max 51,0 °C, dưới 55 °C) | reconciled · 1 session_debit |  |  |  |
| KB-54 | RHDC120K-YJ-EU (súng 200 A) | Hyundai Ioniq 5 | lạnh 5 °C | 10→80 | súng 2 cắm giữa phiên | tài xế dừng trên trụ |  | Stop Local · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · mã: station_sharing_power | TC-F21-02 |  |  |
| KB-55 | RHDC60K-D1 | BYD Atto 3 | lạnh 5 °C | 80→100 | CSMS gửi profile giới hạn | rút súng giữa phiên | có | Stop EVDisconnected · limitedBy vehicle · Offered ≤ 12 kW | reconciled · 1 session_debit · mã: battery_nearly_full |  |  |  |
| KB-56 | RHDC60K-D1 | VinFast VF 8 Plus | nóng 47 °C | 20→100 | mất mạng 60 s rồi nối lại | dừng từ app | có | Stop Remote · limitedBy charger · phát lại: MeterValues thiếu ⌊n×0,25⌋ | orphaned → active → reconciled/review · replay · 1 session_debit · remote_commands RemoteStop |  |  |  |
| KB-57 | RHDC120K-YJ-EU (súng 200 A) | VinFast VF 6 Plus | SoH 70 | 80→100 | súng 2 cắm giữa phiên | dừng từ app |  | Stop Remote · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · remote_commands RemoteStop · mã: station_sharing_power, battery_nearly_full | TC-F21-02 |  |  |
| KB-58 | RHDC120K-D1 (súng 250 A) | VinFast VF 3 | SoH 85 | 10→80 | súng 2 cắm giữa phiên | CSMS dừng vì hết ngân sách/ví | có | Stop Remote · limitedBy vehicle · Offered súng 1 giảm | reconciled · 1 session_debit · rfid_stop_jobs credit_cutoff · mã: station_sharing_power | TC-F21-02 |  |  |

## Chi tiết từng ca

### KB-01

AC 22 kW (ac22:22) · VinFast VF 5 Plus · SoH 70 · SoC 10→80 · mất mạng 60 s rồi nối lại · đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 165,9 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 6,6 kW (trụ cho phép 22,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf5","soc":10,"sohPct":70,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. 54.5 phút từ đầu phiên: `drop` `{"seconds":60}`
4. sau khi vào SuspendedEV, 75 phút, trụ online: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Phí chiếm chỗ, chạy bằng runner ở ×20: 0 đ, lý do released (75 phút mô phỏng chỉ là 3,8 phút giờ thật; CSMS đếm theo giờ nhận bản tin, không theo giờ mô phỏng) — apps/csms/src/sessions/idle-window.ts
- Phí chiếm chỗ, để súng cắm 75 phút giờ thật sau SuspendedEV rồi mới rút: 60.000 đ (tính 65 phút, đếm từ SuspendedEV + 10 phút vì SoC cuối < 99 hoặc trụ không gửi SoC), dòng sổ cái idle_fee riêng — apps/csms/src/sessions/idle-window.ts

### KB-02

RHDC120K-D1 (súng 250 A) · VinFast VF 6 Plus · SoH 85 · SoC 50→80 · mất mạng 60 s rồi nối lại · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 12,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 63,9 kW (trụ cho phép 100,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf6","soc":50,"sohPct":85,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 60 %: `drop` `{"seconds":60}`
4. SoC ≥ 70 %, trụ online: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-03

RHDC60K-D1 · VinFast VF 8 Plus · lạnh 5 °C · SoC 80→100 · mất mạng 60 s rồi nối lại · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 35,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 31,0 kW (trụ cho phép 60,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf8","soc":80,"sohPct":100,"batteryTempC":5,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 87 %: `drop` `{"seconds":60}`
4. SoC ≥ 93 %, trụ online: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
5. dọn: `clearfault`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do fault — apps/csms/src/sessions/idle-window.ts
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-04

RHDC120K-YJ-EU (súng 200 A) · Hyundai Ioniq 5 · mới 25 °C · SoC 20→100 · mất mạng 60 s rồi nối lại · CSMS dừng vì hết ngân sách/ví · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 19,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 120,0 kW (trụ cho phép 120,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ioniq5","soc":20,"sohPct":100,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 47 %: `drop` `{"seconds":60}`
4. SoC ≥ 73 %, trụ online: `csms.budgetStop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — apps/csms/src/sessions/rfid-credit-protection.ts:135, apps/csms/src/sessions/rfid-credit-protection.ts:182-184 (hoặc insufficient_credit lúc bắt đầu — apps/csms/src/sessions/sessions.service.ts:339-342); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote

### KB-05

RHDC120K-D1 (súng 250 A) · VinFast VF 3 · mới 25 °C · SoC 80→100 · mất mạng qua lúc kết thúc · đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 44,1 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 11,0 kW (trụ cho phép 92,7 kW).

Mất mạng: 180 s thật ≈ 60,0–70,0 phút mô phỏng ở ×20, kéo qua lúc kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf3","soc":80,"sohPct":100,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. sau khi vào SuspendedEV, 20 phút: `drop` `{"seconds":180}`
4. sau khi vào SuspendedEV, 75 phút, trụ offline: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active/paused → orphaned (#13/#14, apps/csms/src/sessions/sessions.service.ts:751); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — apps/csms/src/sessions/session-state-machine.ts:88-93
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Phí chiếm chỗ, chạy bằng runner ở ×20: 0 đ, lý do offline_stop (StopTransaction gửi bù sau khi nối lại) — apps/csms/src/sessions/idle-window.ts
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-06

RHDC60K-D1 · VinFast VF 5 Plus · nóng 47 °C · SoC 20→100 · mất mạng qua lúc kết thúc · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 44,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 34,0 kW (trụ cho phép 60,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, kéo qua lúc kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf5","soc":20,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 73 %: `drop` `{"seconds":60}`
4. trụ offline: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active/paused → orphaned (#13/#14, apps/csms/src/sessions/sessions.service.ts:751); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — apps/csms/src/sessions/session-state-machine.ts:88-93
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-07

RHDC160K-D1 · Hyundai Ioniq 5 · SoH 70 · SoC 50→80 · mất mạng qua lúc kết thúc · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 6,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 108,6 kW (trụ cho phép 160,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, kéo qua lúc kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ioniq5","soc":50,"sohPct":70,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 70 %: `drop` `{"seconds":60}`
4. trụ offline: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
5. dọn: `clearfault`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active/paused → orphaned (#13/#14, apps/csms/src/sessions/sessions.service.ts:751); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — apps/csms/src/sessions/session-state-machine.ts:88-93
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do offline_stop — apps/csms/src/sessions/idle-window.ts

### KB-08

RHDC120K-YJ-EU (súng 200 A) · BYD Atto 3 · lạnh 5 °C · SoC 50→80 · không có · đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 32,9 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 41,2 kW (trụ cho phép 80,6 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"atto3","soc":50,"sohPct":100,"batteryTempC":5,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. sau khi vào SuspendedEV, 75 phút: `unplug` `{"connector":1}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active (qua paused #5 khi SuspendedEV) → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Phí chiếm chỗ, chạy bằng runner ở ×20: 0 đ, lý do released (75 phút mô phỏng chỉ là 3,8 phút giờ thật; CSMS đếm theo giờ nhận bản tin, không theo giờ mô phỏng) — apps/csms/src/sessions/idle-window.ts
- Phí chiếm chỗ, để súng cắm 75 phút giờ thật sau SuspendedEV rồi mới rút: 60.000 đ (tính 65 phút, đếm từ SuspendedEV + 10 phút vì SoC cuối < 99 hoặc trụ không gửi SoC), dòng sổ cái idle_fee riêng — apps/csms/src/sessions/idle-window.ts

### KB-09

RHDC160K-D1 · Geely EX2 · mới 25 °C · SoC 10→80 · không có · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 17,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 49,0 kW (trụ cho phép 91,4 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ex2","soc":10,"sohPct":100,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 57 %: `unplug` `{"connector":1}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-10

AC 22 kW (ac22:22) · BYD M6 · SoH 85 · SoC 20→100 · không có · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 214,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 7,0 kW (trụ cho phép 22,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"m6","soc":20,"sohPct":85,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. 214 phút từ đầu phiên: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
4. dọn: `clearfault`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do fault — apps/csms/src/sessions/idle-window.ts

### KB-11

RHDC120K-D1 (súng 250 A) · VinFast VF 8 Plus · nóng 47 °C · SoC 10→80 · không có · CSMS dừng vì hết ngân sách/ví · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 38,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 50,3 kW (trụ cho phép 95,9 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf8","soc":10,"sohPct":100,"batteryTempC":47,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 57 %: `csms.budgetStop` `{"connector":1}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — apps/csms/src/sessions/rfid-credit-protection.ts:135, apps/csms/src/sessions/rfid-credit-protection.ts:182-184 (hoặc insufficient_credit lúc bắt đầu — apps/csms/src/sessions/sessions.service.ts:339-342); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote

### KB-12

RHDC120K-D1 (súng 250 A) · Hyundai Ioniq 5 · lạnh 5 °C · SoC 20→100 · trụ nóng (môi trường 45 °C) · dừng từ app. Thẻ `DEMO-CARD-0001`. Dự kiến 22,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 112,9 kW (trụ cho phép 120,0 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"ioniq5","soc":20,"sohPct":100,"batteryTempC":5,"targetSoc":100,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. SoC ≥ 73 %: `csms.remoteStop` `{"connector":1}`
5. dọn: `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — apps/csms/src/sessions/driver-charging.service.ts:790; trụ trả Stop reason Remote
- power_limit_reason dự kiến: station_limiting_power (apps/csms/src/console/telemetry.ts:95)

### KB-13

RHDC60K-D1 · VinFast VF 8 Plus · mới 25 °C · SoC 50→80 · trụ nóng (môi trường 45 °C) · tài xế dừng trên trụ. Thẻ `DEMO-CARD-0001`. Dự kiến 17,7 phút mô phỏng tới bước kết thúc, công suất đầu phiên 60,0 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"vf8","soc":50,"sohPct":100,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. SoC ≥ 70 %: `stop` `{"connector":1}`
5. dọn: `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: station_limiting_power (apps/csms/src/console/telemetry.ts:95)

### KB-14

RHDC120K-YJ-EU (súng 200 A) · BYD M6 · SoH 70 · SoC 80→100 · trụ nóng (môi trường 45 °C) · đầy → Stop. Thẻ `DEMO-CARD-0001`. Dự kiến 129,7 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 10,1 kW (trụ cho phép 82,9 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"m6","soc":80,"sohPct":70,"batteryTempC":25,"targetSoc":100,"onFull":"stop"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. dọn: `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-15

RHDC160K-D1 · VinFast VF 5 Plus · SoH 85 · SoC 80→100 · CSMS gửi profile giới hạn · tài xế dừng trên trụ. Thẻ `DEMO-CARD-0001`. Dự kiến 41,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 13,2 kW (trụ cho phép 90,7 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf5","soc":80,"sohPct":85,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 81 %: `csms.setChargingProfile` `{"connector":1,"limitW":7000}`
4. SoC ≥ 93 %: `stop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-16

AC 22 kW (ac22:22) · Geely EX2 · nóng 47 °C · SoC 50→80 · CSMS gửi profile giới hạn · dừng từ app. Thẻ `DEMO-CARD-0001`. Dự kiến 143,8 phút mô phỏng tới bước kết thúc, công suất đầu phiên 6,6 kW (trụ cho phép 22,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ex2","soc":50,"sohPct":100,"batteryTempC":47,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. 3.5 phút từ đầu phiên: `csms.setChargingProfile` `{"connector":1,"limitW":3000}`
4. 143.8 phút từ đầu phiên: `csms.remoteStop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — apps/csms/src/sessions/driver-charging.service.ts:790; trụ trả Stop reason Remote

### KB-17

RHDC60K-D1 · Hyundai Ioniq 5 · SoH 85 · SoC 10→80 · súng 2 cắm giữa phiên · đầy → Stop. Thẻ `DEMO-CARD-0001`. Dự kiến 43,2 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 60,0 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ioniq5","soc":10,"sohPct":85,"batteryTempC":25,"targetSoc":80,"onFull":"stop"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 33 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 33 %: `swipe` `{"connector":2,"card":"valid2"}`
5. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

### KB-18

AC 22 kW (ac22:22) · VinFast VF 6 Plus · lạnh 5 °C · SoC 10→80 · mất mạng qua lúc kết thúc · tài xế dừng trên trụ · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 152,8 phút mô phỏng tới bước kết thúc, công suất đầu phiên 11,0 kW (trụ cho phép 22,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, kéo qua lúc kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf6","soc":10,"sohPct":100,"batteryTempC":5,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. 152.8 phút từ đầu phiên: `drop` `{"seconds":60}`
4. trụ offline: `stop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active/paused → orphaned (#13/#14, apps/csms/src/sessions/sessions.service.ts:751); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — apps/csms/src/sessions/session-state-machine.ts:88-93
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-19

RHDC120K-D1 (súng 250 A) · BYD Atto 3 · SoH 70 · SoC 20→100 · súng 2 cắm giữa phiên · tài xế dừng trên trụ. Thẻ `DEMO-CARD-0001`. Dự kiến 33,2 phút mô phỏng tới bước kết thúc, công suất đầu phiên 51,9 kW (trụ cho phép 97,1 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"atto3","soc":20,"sohPct":70,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 47 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 47 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 73 %: `stop` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

### KB-20

RHDC160K-D1 · VinFast VF 3 · lạnh 5 °C · SoC 20→100 · CSMS gửi profile giới hạn · đầy → Stop. Thẻ `DEMO-CARD-0001`. Dự kiến 195,0 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 12,6 kW (trụ cho phép 86,3 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf3","soc":20,"sohPct":100,"batteryTempC":5,"targetSoc":100,"onFull":"stop"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 21 %: `csms.setChargingProfile` `{"connector":1,"limitW":6000}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-21

RHDC120K-YJ-EU (súng 200 A) · VinFast VF 6 Plus · nóng 47 °C · SoC 80→100 · súng 2 cắm giữa phiên · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 29,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 23,8 kW (trụ cho phép 82,9 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf6","soc":80,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 87 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 87 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 93 %: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
6. dọn: `stop`, `unplug`, `clearfault`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do fault — apps/csms/src/sessions/idle-window.ts
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102), battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-22

RHDC60K-D1 · VinFast VF 3 · SoH 70 · SoC 80→100 · không có · dừng từ app. Thẻ `DEMO-CARD-0001`. Dự kiến 67,2 phút mô phỏng tới bước kết thúc, công suất đầu phiên 3,1 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf3","soc":80,"sohPct":70,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 93 %: `csms.remoteStop` `{"connector":1}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — apps/csms/src/sessions/driver-charging.service.ts:790; trụ trả Stop reason Remote
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-23

RHDC160K-D1 · BYD M6 · lạnh 5 °C · SoC 50→80 · súng 2 cắm giữa phiên · CSMS dừng vì hết ngân sách/ví · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 24,7 phút mô phỏng tới bước kết thúc, công suất đầu phiên 31,5 kW (trụ cho phép 100,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"m6","soc":50,"sohPct":100,"batteryTempC":5,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 60 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 60 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 70 %: `csms.budgetStop` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — apps/csms/src/sessions/rfid-credit-protection.ts:135, apps/csms/src/sessions/rfid-credit-protection.ts:182-184 (hoặc insufficient_credit lúc bắt đầu — apps/csms/src/sessions/sessions.service.ts:339-342); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

### KB-24

AC 22 kW (ac22:22) · BYD Atto 3 · SoH 85 · SoC 80→100 · trụ nóng (môi trường 45 °C) · CSMS dừng vì hết ngân sách/ví · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 58,5 phút mô phỏng tới bước kết thúc, công suất đầu phiên 7,0 kW (trụ cho phép 22,0 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"atto3","soc":80,"sohPct":85,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. 58.5 phút từ đầu phiên: `csms.budgetStop` `{"connector":1}`
5. dọn: `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — apps/csms/src/sessions/rfid-credit-protection.ts:135, apps/csms/src/sessions/rfid-credit-protection.ts:182-184 (hoặc insufficient_credit lúc bắt đầu — apps/csms/src/sessions/sessions.service.ts:339-342); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote

### KB-25

RHDC160K-D1 · BYD Atto 3 · nóng 47 °C · SoC 10→80 · mất mạng 60 s rồi nối lại · dừng từ app · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 30,2 phút mô phỏng tới bước kết thúc, công suất đầu phiên 58,5 kW (trụ cho phép 95,9 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"atto3","soc":10,"sohPct":100,"batteryTempC":47,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 33 %: `drop` `{"seconds":60}`
4. SoC ≥ 57 %, trụ online: `csms.remoteStop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — apps/csms/src/sessions/driver-charging.service.ts:790; trụ trả Stop reason Remote

### KB-26

RHDC120K-D1 (súng 250 A) · BYD M6 · mới 25 °C · SoC 10→80 · CSMS gửi profile giới hạn · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 35,8 phút mô phỏng tới bước kết thúc, công suất đầu phiên 86,0 kW (trụ cho phép 95,2 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"m6","soc":10,"sohPct":100,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 11 %: `csms.setChargingProfile` `{"connector":1,"limitW":43000}`
4. SoC ≥ 57 %: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
5. dọn: `clearfault`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do fault — apps/csms/src/sessions/idle-window.ts

### KB-27

RHDC160K-D1 · VinFast VF 6 Plus · nóng 47 °C · SoC 20→100 · trụ nóng (môi trường 45 °C) · đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 130,1 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 68,0 kW (trụ cho phép 96,4 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"vf6","soc":20,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. sau khi vào SuspendedEV, 75 phút: `unplug` `{"connector":1}`
5. dọn: `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active (qua paused #5 khi SuspendedEV) → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Phí chiếm chỗ, chạy bằng runner ở ×20: 0 đ, lý do released (75 phút mô phỏng chỉ là 3,8 phút giờ thật; CSMS đếm theo giờ nhận bản tin, không theo giờ mô phỏng) — apps/csms/src/sessions/idle-window.ts
- Phí chiếm chỗ, để súng cắm 75 phút giờ thật sau SuspendedEV rồi mới rút: 80.000 đ (tính 75 phút, đếm từ lúc nhận SuspendedEV vì SoC cuối ≥ 99), dòng sổ cái idle_fee riêng — apps/csms/src/sessions/idle-window.ts
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-28

RHDC120K-YJ-EU (súng 200 A) · VinFast VF 8 Plus · SoH 70 · SoC 80→100 · CSMS gửi profile giới hạn · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 72,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 14,0 kW (trụ cho phép 83,5 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf8","soc":80,"sohPct":70,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 81 %: `csms.setChargingProfile` `{"connector":1,"limitW":7000}`
4. SoC ≥ 93 %: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-29

RHDC120K-YJ-EU (súng 200 A) · Geely EX2 · SoH 85 · SoC 10→80 · mất mạng qua lúc kết thúc · đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 32,9 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 39,5 kW (trụ cho phép 73,1 kW).

Mất mạng: 180 s thật ≈ 60,0–70,0 phút mô phỏng ở ×20, kéo qua lúc kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ex2","soc":10,"sohPct":85,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. sau khi vào SuspendedEV, 20 phút: `drop` `{"seconds":180}`
4. sau khi vào SuspendedEV, 75 phút, trụ offline: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active/paused → orphaned (#13/#14, apps/csms/src/sessions/sessions.service.ts:751); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — apps/csms/src/sessions/session-state-machine.ts:88-93
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Phí chiếm chỗ, chạy bằng runner ở ×20: 0 đ, lý do offline_stop (StopTransaction gửi bù sau khi nối lại) — apps/csms/src/sessions/idle-window.ts

### KB-30

RHDC120K-YJ-EU (súng 200 A) · VinFast VF 5 Plus · mới 25 °C · SoC 50→80 · súng 2 cắm giữa phiên · dừng từ app. Thẻ `DEMO-CARD-0001`. Dự kiến 12,8 phút mô phỏng tới bước kết thúc, công suất đầu phiên 39,0 kW (trụ cho phép 70,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf5","soc":50,"sohPct":100,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 60 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 60 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 70 %: `csms.remoteStop` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — apps/csms/src/sessions/driver-charging.service.ts:790; trụ trả Stop reason Remote
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

### KB-31

RHDC60K-D1 · VinFast VF 6 Plus · SoH 70 · SoC 80→100 · CSMS gửi profile giới hạn · CSMS dừng vì hết ngân sách/ví · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 129,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 9,3 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf6","soc":80,"sohPct":70,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 81 %: `csms.setChargingProfile` `{"connector":1,"limitW":5000}`
4. SoC ≥ 93 %: `csms.budgetStop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — apps/csms/src/sessions/rfid-credit-protection.ts:135, apps/csms/src/sessions/rfid-credit-protection.ts:182-184 (hoặc insufficient_credit lúc bắt đầu — apps/csms/src/sessions/sessions.service.ts:339-342); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-32

AC 22 kW (ac22:22) · BYD Atto 3 · mới 25 °C · SoC 50→80 · mất mạng qua lúc kết thúc · đầy → Stop · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 155,5 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 7,0 kW (trụ cho phép 22,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, kéo qua lúc kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"atto3","soc":50,"sohPct":100,"batteryTempC":25,"targetSoc":80,"onFull":"stop"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. 147.5 phút từ đầu phiên: `drop` `{"seconds":60}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active/paused → orphaned (#13/#14, apps/csms/src/sessions/sessions.service.ts:751); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — apps/csms/src/sessions/session-state-machine.ts:88-93
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-33

RHDC120K-YJ-EU (súng 200 A) · VinFast VF 3 · nóng 47 °C · SoC 50→80 · mất mạng 60 s rồi nối lại · tài xế dừng trên trụ · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 20,7 phút mô phỏng tới bước kết thúc, công suất đầu phiên 12,2 kW (trụ cho phép 71,6 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf3","soc":50,"sohPct":100,"batteryTempC":47,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 60 %: `drop` `{"seconds":60}`
4. SoC ≥ 70 %, trụ online: `stop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-34

RHDC120K-D1 (súng 250 A) · Geely EX2 · SoH 70 · SoC 20→100 · mất mạng 60 s rồi nối lại · đầy → Stop · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 187,3 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 40,5 kW (trụ cho phép 92,5 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ex2","soc":20,"sohPct":70,"batteryTempC":25,"targetSoc":100,"onFull":"stop"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. 2 phút từ đầu phiên: `drop` `{"seconds":60}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-35

AC 22 kW (ac22:22) · Hyundai Ioniq 5 · nóng 47 °C · SoC 80→100 · không có · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 54,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 10,5 kW (trụ cho phép 22,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ioniq5","soc":80,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. 54 phút từ đầu phiên: `unplug` `{"connector":1}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-36

RHDC60K-D1 · Geely EX2 · lạnh 5 °C · SoC 80→100 · trụ nóng (môi trường 45 °C) · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 32,8 phút mô phỏng tới bước kết thúc, công suất đầu phiên 18,9 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"ex2","soc":80,"sohPct":100,"batteryTempC":5,"targetSoc":100,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. SoC ≥ 93 %: `unplug` `{"connector":1}`
5. dọn: `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-37

RHDC160K-D1 · VinFast VF 8 Plus · SoH 85 · SoC 20→100 · súng 2 cắm giữa phiên · đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 121,9 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 76,0 kW (trụ cho phép 97,1 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf8","soc":20,"sohPct":85,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 47 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 47 %: `swipe` `{"connector":2,"card":"valid2"}`
5. sau khi vào SuspendedEV, 75 phút: `unplug` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active (qua paused #5 khi SuspendedEV) → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Phí chiếm chỗ, chạy bằng runner ở ×20: 0 đ, lý do released (75 phút mô phỏng chỉ là 3,8 phút giờ thật; CSMS đếm theo giờ nhận bản tin, không theo giờ mô phỏng) — apps/csms/src/sessions/idle-window.ts
- Phí chiếm chỗ, để súng cắm 75 phút giờ thật sau SuspendedEV rồi mới rút: 80.000 đ (tính 75 phút, đếm từ lúc nhận SuspendedEV vì SoC cuối ≥ 99), dòng sổ cái idle_fee riêng — apps/csms/src/sessions/idle-window.ts
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102), battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-38

RHDC120K-D1 (súng 250 A) · VinFast VF 5 Plus · lạnh 5 °C · SoC 10→80 · trụ nóng (môi trường 45 °C) · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 45,2 phút mô phỏng tới bước kết thúc, công suất đầu phiên 24,2 kW (trụ cho phép 83,3 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"vf5","soc":10,"sohPct":100,"batteryTempC":5,"targetSoc":80,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. SoC ≥ 57 %: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
5. dọn: `clearfault`, `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do fault — apps/csms/src/sessions/idle-window.ts

### KB-39

RHDC120K-D1 (súng 250 A) · VinFast VF 3 · SoH 85 · SoC 10→80 · súng 2 cắm giữa phiên · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 28,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 17,4 kW (trụ cho phép 85,2 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf3","soc":10,"sohPct":85,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 33 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 33 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 57 %: `unplug` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

### KB-40

RHDC60K-D1 · BYD M6 · nóng 47 °C · SoC 20→100 · mất mạng qua lúc kết thúc · đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 114,0 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 60,0 kW (trụ cho phép 60,0 kW).

Mất mạng: 180 s thật ≈ 60,0–70,0 phút mô phỏng ở ×20, kéo qua lúc kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"m6","soc":20,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. sau khi vào SuspendedEV, 20 phút: `drop` `{"seconds":180}`
4. sau khi vào SuspendedEV, 75 phút, trụ offline: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active/paused → orphaned (#13/#14, apps/csms/src/sessions/sessions.service.ts:751); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — apps/csms/src/sessions/session-state-machine.ts:88-93
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Phí chiếm chỗ, chạy bằng runner ở ×20: 0 đ, lý do offline_stop (StopTransaction gửi bù sau khi nối lại) — apps/csms/src/sessions/idle-window.ts
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-41

AC 22 kW (ac22:22) · VinFast VF 5 Plus · nóng 47 °C · SoC 80→100 · không có · đầy → Stop. Thẻ `DEMO-CARD-0001`. Dự kiến 79,9 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 6,6 kW (trụ cho phép 22,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf5","soc":80,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"stop"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-42

RHDC60K-D1 · VinFast VF 6 Plus · mới 25 °C · SoC 20→100 · không có · đầy → Stop. Thẻ `DEMO-CARD-0001`. Dự kiến 96,6 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 60,0 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf6","soc":20,"sohPct":100,"batteryTempC":25,"targetSoc":100,"onFull":"stop"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-43

RHDC60K-D1 · BYD Atto 3 · lạnh 5 °C · SoC 50→80 · CSMS gửi profile giới hạn · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 33,7 phút mô phỏng tới bước kết thúc, công suất đầu phiên 41,2 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"atto3","soc":50,"sohPct":100,"batteryTempC":5,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 51 %: `csms.setChargingProfile` `{"connector":1,"limitW":21000}`
4. SoC ≥ 70 %: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
5. dọn: `clearfault`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do fault — apps/csms/src/sessions/idle-window.ts

### KB-44

RHDC60K-D1 · Hyundai Ioniq 5 · SoH 70 · SoC 20→100 · CSMS gửi profile giới hạn · đạt mục tiêu → SuspendedEV, rút súng sau 75 phút · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 128,8 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 60,0 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ioniq5","soc":20,"sohPct":70,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 21 %: `csms.setChargingProfile` `{"connector":1,"limitW":30000}`
4. sau khi vào SuspendedEV, 75 phút: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active (qua paused #5 khi SuspendedEV) → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Phí chiếm chỗ, chạy bằng runner ở ×20: 0 đ, lý do released (75 phút mô phỏng chỉ là 3,8 phút giờ thật; CSMS đếm theo giờ nhận bản tin, không theo giờ mô phỏng) — apps/csms/src/sessions/idle-window.ts
- Phí chiếm chỗ, để súng cắm 75 phút giờ thật sau SuspendedEV rồi mới rút: 80.000 đ (tính 75 phút, đếm từ lúc nhận SuspendedEV vì SoC cuối ≥ 99), dòng sổ cái idle_fee riêng — apps/csms/src/sessions/idle-window.ts
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-45

AC 22 kW (ac22:22) · VinFast VF 8 Plus · nóng 47 °C · SoC 50→80 · mất mạng qua lúc kết thúc · đầy → Stop · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 143,5 phút mô phỏng tới SoC mục tiêu, công suất đầu phiên 11,0 kW (trụ cho phép 22,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, kéo qua lúc kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf8","soc":50,"sohPct":100,"batteryTempC":47,"targetSoc":80,"onFull":"stop"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. 135.5 phút từ đầu phiên: `drop` `{"seconds":60}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active/paused → orphaned (#13/#14, apps/csms/src/sessions/sessions.service.ts:751); StopTransaction tới sau khi nối lại là bản phát lại → reconciled (#16) hoặc review (#16a) — apps/csms/src/sessions/session-state-machine.ts:88-93
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-46

RHDC120K-YJ-EU (súng 200 A) · BYD M6 · SoH 85 · SoC 80→100 · mất mạng 60 s rồi nối lại · dừng từ app · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 36,5 phút mô phỏng tới bước kết thúc, công suất đầu phiên 20,8 kW (trụ cho phép 82,9 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"m6","soc":80,"sohPct":85,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 87 %: `drop` `{"seconds":60}`
4. SoC ≥ 93 %, trụ online: `csms.remoteStop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — apps/csms/src/sessions/driver-charging.service.ts:790; trụ trả Stop reason Remote
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-47

RHDC120K-YJ-EU (súng 200 A) · Geely EX2 · nóng 47 °C · SoC 20→100 · súng 2 cắm giữa phiên · tài xế dừng trên trụ. Thẻ `DEMO-CARD-0001`. Dự kiến 29,8 phút mô phỏng tới bước kết thúc, công suất đầu phiên 44,2 kW (trụ cho phép 74,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ex2","soc":20,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 47 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 47 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 73 %: `stop` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

### KB-48

RHDC120K-D1 (súng 250 A) · VinFast VF 3 · nóng 47 °C · SoC 20→100 · trụ nóng (môi trường 45 °C) · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 48,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 16,3 kW (trụ cho phép 86,3 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"vf3","soc":20,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. SoC ≥ 73 %: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
5. dọn: `clearfault`, `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do fault — apps/csms/src/sessions/idle-window.ts

### KB-49

RHDC60K-D1 · BYD M6 · SoH 85 · SoC 20→100 · không có · tài xế dừng trên trụ. Thẻ `DEMO-CARD-0001`. Dự kiến 33,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 60,0 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"m6","soc":20,"sohPct":85,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 73 %: `stop` `{"connector":1}`
4. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216

### KB-50

RHDC160K-D1 · VinFast VF 5 Plus · SoH 85 · SoC 20→100 · CSMS gửi profile giới hạn · CSMS dừng vì hết ngân sách/ví · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 52,5 phút mô phỏng tới bước kết thúc, công suất đầu phiên 39,0 kW (trụ cho phép 84,4 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf5","soc":20,"sohPct":85,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 21 %: `csms.setChargingProfile` `{"connector":1,"limitW":19000}`
4. SoC ≥ 73 %: `csms.budgetStop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — apps/csms/src/sessions/rfid-credit-protection.ts:135, apps/csms/src/sessions/rfid-credit-protection.ts:182-184 (hoặc insufficient_credit lúc bắt đầu — apps/csms/src/sessions/sessions.service.ts:339-342); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote

### KB-51

AC 22 kW (ac22:22) · Geely EX2 · SoH 85 · SoC 80→100 · trụ nóng (môi trường 45 °C) · CSMS dừng vì hết ngân sách/ví · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 50,5 phút mô phỏng tới bước kết thúc, công suất đầu phiên 6,6 kW (trụ cho phép 22,0 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"ex2","soc":80,"sohPct":85,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. 50.5 phút từ đầu phiên: `csms.budgetStop` `{"connector":1}`
5. dọn: `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — apps/csms/src/sessions/rfid-credit-protection.ts:135, apps/csms/src/sessions/rfid-credit-protection.ts:182-184 (hoặc insufficient_credit lúc bắt đầu — apps/csms/src/sessions/sessions.service.ts:339-342); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote

### KB-52

RHDC160K-D1 · BYD M6 · mới 25 °C · SoC 50→80 · súng 2 cắm giữa phiên · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 13,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 60,0 kW (trụ cho phép 100,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"m6","soc":50,"sohPct":100,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 60 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 60 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 70 %: `unplug` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

### KB-53

AC 22 kW (ac22:22) · Geely EX2 · lạnh 5 °C · SoC 50→80 · trụ nóng (môi trường 45 °C) · lỗi súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 67,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 6,6 kW (trụ cho phép 22,0 kW).

Bước:

1. đầu ca: `ambient` `{"value":45}`
2. đầu ca: `plug` `{"connector":1,"vehicle":"ex2","soc":50,"sohPct":100,"batteryTempC":5,"targetSoc":80,"onFull":"suspend"}`
3. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
4. 67.3 phút từ đầu phiên: `fault` `{"connector":1,"errorCode":"GroundFailure"}`
5. dọn: `clearfault`, `unplug`, `ambient`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Lỗi súng: StopTransaction reason Other rồi StatusNotification Faulted; phí chiếm chỗ 0 đ, lý do fault — apps/csms/src/sessions/idle-window.ts

### KB-54

RHDC120K-YJ-EU (súng 200 A) · Hyundai Ioniq 5 · lạnh 5 °C · SoC 10→80 · súng 2 cắm giữa phiên · tài xế dừng trên trụ. Thẻ `DEMO-CARD-0001`. Dự kiến 18,8 phút mô phỏng tới bước kết thúc, công suất đầu phiên 110,3 kW (trụ cho phép 120,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"ioniq5","soc":10,"sohPct":100,"batteryTempC":5,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 33 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 33 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 57 %: `stop` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

### KB-55

RHDC60K-D1 · BYD Atto 3 · lạnh 5 °C · SoC 80→100 · CSMS gửi profile giới hạn · rút súng giữa phiên · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 38,0 phút mô phỏng tới bước kết thúc, công suất đầu phiên 24,7 kW (trụ cho phép 60,0 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"atto3","soc":80,"sohPct":100,"batteryTempC":5,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 81 %: `csms.setChargingProfile` `{"connector":1,"limitW":12000}`
4. SoC ≥ 93 %: `unplug` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- power_limit_reason dự kiến: battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-56

RHDC60K-D1 · VinFast VF 8 Plus · nóng 47 °C · SoC 20→100 · mất mạng 60 s rồi nối lại · dừng từ app · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 47,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 60,0 kW (trụ cho phép 60,0 kW).

Mất mạng: 60 s thật ≈ 20,0–30,0 phút mô phỏng ở ×20, nối lại trước khi kết thúc.

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf8","soc":20,"sohPct":100,"batteryTempC":47,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 47 %: `drop` `{"seconds":60}`
4. SoC ≥ 73 %, trụ online: `csms.remoteStop` `{"connector":1}`
5. dọn: `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → orphaned khi socket đóng (#13, apps/csms/src/sessions/sessions.service.ts:751) → active khi có bản tin live (#18) → closed → reconciled/review — apps/csms/src/sessions/session-state-machine.ts:88-95
- reconciliation_records: replay cho bản tin phát lại (timestamp trước lúc nối) — apps/csms/src/reconciliation/reconciliation.service.ts:326
- MeterValues phát lại thiếu floor(n × 0.25) mẫu: có tạo meter_gap hay không — cần kiểm ở T263
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — apps/csms/src/sessions/driver-charging.service.ts:790; trụ trả Stop reason Remote

### KB-57

RHDC120K-YJ-EU (súng 200 A) · VinFast VF 6 Plus · SoH 70 · SoC 80→100 · súng 2 cắm giữa phiên · dừng từ app. Thẻ `DEMO-CARD-0001`. Dự kiến 127,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 9,3 kW (trụ cho phép 82,9 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf6","soc":80,"sohPct":70,"batteryTempC":25,"targetSoc":100,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 87 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 87 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 93 %: `csms.remoteStop` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Dừng từ app: CSMS ghi remote_commands RemoteStopTransaction — apps/csms/src/sessions/driver-charging.service.ts:790; trụ trả Stop reason Remote
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102), battery_nearly_full (apps/csms/src/console/telemetry.ts:92; SoC ≥ 80 và công suất nhận < 70 % công suất cấp)

### KB-58

RHDC120K-D1 (súng 250 A) · VinFast VF 3 · SoH 85 · SoC 10→80 · súng 2 cắm giữa phiên · CSMS dừng vì hết ngân sách/ví · **[tiền]**. Thẻ `DEMO-CARD-0001`. Dự kiến 28,3 phút mô phỏng tới bước kết thúc, công suất đầu phiên 17,4 kW (trụ cho phép 85,2 kW).

Bước:

1. đầu ca: `plug` `{"connector":1,"vehicle":"vf3","soc":10,"sohPct":85,"batteryTempC":25,"targetSoc":80,"onFull":"suspend"}`
2. đầu ca: `swipe` `{"connector":1,"card":"valid"}`
3. SoC ≥ 33 %: `plug` `{"connector":2,"vehicle":"ioniq5","soc":30,"targetSoc":80,"onFull":"stop"}`
4. SoC ≥ 33 %: `swipe` `{"connector":2,"card":"valid2"}`
5. SoC ≥ 57 %: `csms.budgetStop` `{"connector":1}`
6. dọn: `stop`, `unplug`, `unplug`

Kỳ vọng phía CSMS/tiền:

- Phiên: active → closed (#10/#11) → reconciled (#12) nếu chuỗi đo khớp, review (#12a) nếu mâu thuẫn — apps/csms/src/sessions/session-state-machine.ts:75-96
- Quyết toán: chỉ phiên reconciled; kWh tính tiền = meter_stop − meter_start — apps/csms/src/sessions/charge-settlement.service.ts:245-254; đúng một session_debit — apps/csms/src/billing/credit-ledger.service.ts:213-216
- Hết ngân sách/ví (ADR-0020): rfid_stop_jobs reason credit_cutoff — apps/csms/src/sessions/rfid-credit-protection.ts:135, apps/csms/src/sessions/rfid-credit-protection.ts:182-184 (hoặc insufficient_credit lúc bắt đầu — apps/csms/src/sessions/sessions.service.ts:339-342); CSMS gửi RemoteStopTransaction, trụ trả Stop reason Remote
- power_limit_reason dự kiến: station_sharing_power (apps/csms/src/console/telemetry.ts:102)

