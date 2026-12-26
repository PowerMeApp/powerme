# ADR-0029 — Bảng giá có phiên bản, khung giờ theo thứ, giá khu vực và phí chiếm chỗ theo phiên bản

| | |
|---|---|
| Trạng thái | Chấp nhận |
| Ngày | 22/12/2026 |
| Người quyết định | WP5 |
| Liên quan | T253 (A: #431, B: migration 0056, C: migration 0057, tính phí chiếm chỗ, D: quy tắc 30 phút, đếm ngược và mốc thông báo cho T250 / T254), T257, T259, ADR-0013, ADR-0026, ADR-0028 |

## Bối cảnh

R3 và tracker thêm ba quy tắc giá mà CSMS chưa có:

- **BR-P65**: bản giá đã công bố thì không sửa được; đổi giá là tạo phiên bản mới có ngày hiệu lực.
  Mỗi phiên sạc lưu phiên bản giá đã áp.
- **BR-P66**: khung giờ theo thứ trong tuần (khung EVN: Chủ nhật không có cao điểm); Admin đặt thêm
  khung riêng được.
- **BR-P67**: phút miễn phí, bậc phí và trần phí chiếm chỗ đặt theo từng phiên bản giá.

Thêm phạm vi giá theo khu vực (`regions`, ADR-0028): giá riêng của trạm → giá của khu vực → giá chung.

Hiện trạng trước 0056: `tariff_periods` là dòng giá theo giờ trong ngày, giống nhau mọi thứ;
`tariff_plans` (0052, T210c) đã là lịch sử biểu giá chỉ thêm, mỗi lần tạo giá là một dòng; cả 10 chỗ
tính tiền và hiện giá đi qua một hàm `tariffScope(site, day)` (`sessions/tariff-scope.ts`). Ràng buộc
cứng: tiền của mọi phiên hiện có và phiên mới theo giá hiện có phải giữ nguyên từng đồng.

## Quyết định

1. **Nâng cấp `tariff_plans` thành `tariff_versions`**, không tạo bảng lịch sử thứ hai. Thêm số phiên
   bản theo phạm vi, trạng thái `draft` → `published` → `retired`, phạm vi khu vực, biểu phí chiếm
   chỗ (`idle_grace_min`, `idle_cap_vnd`, `idle_on_ac`, bảng `idle_fee_steps`). Trigger chặn sửa bản
   đã công bố và bậc phí của nó; chỉ được đánh dấu bị thay. Đường dẫn API `/tariff-plans` giữ nguyên.
2. **Chọn giá một chỗ**: `tariffScope` thêm hai điều kiện, không chỗ gọi nào phải đổi:
   - phạm vi: giá trạm (nếu trạm có dòng giá còn hiệu lực ngày đó) → giá khu vực của trạm (nếu khu vực
     có) → giá chung. Hai bước lùi chỉ xét hiệu lực, không xét thứ: mỗi phiên bản phải phủ đủ 7 thứ,
     nên trạm có giá riêng thì dùng giá riêng cả tuần;
   - thứ: chỉ dòng có thứ (ISO) của ngày đang xét. Dòng giá cũ nhận đủ 7 thứ.
3. **Ngày lễ, Tết tính như ngày thường** theo thứ của ngày đó. Không có lịch ngày lễ.
4. **Tiền điện vẫn tính theo từng khung giờ** như hiện nay (`splitByWindows`, đồng hồ trụ, ADR-0013).
   **Phí chiếm chỗ theo phiên bản giá lúc bắt đầu sạc**: `onStartTransaction` ghi
   `session_tariff_snapshots` trong cùng transaction, chọn bằng `tariffScope` theo ngày VN lúc CSMS
   nhận (bản tin phát lại: giờ trụ). Đổi giá giữa phiên không đổi biểu phí của phiên đó.
5. **Phiên không có snapshot thì không thu phí chiếm chỗ**: phiên trước 0056, trạm chưa có giá, dòng
   giá chưa có phiên bản. Trụ không bao giờ bị từ chối vì thiếu snapshot.
6. **Phí chiếm chỗ là một dòng sổ cái riêng** (T253 phần C), không cộng vào `session_debit` tiền điện.
   `idle_cap_vnd = 0` nghĩa là không thu, không có cột bật/tắt riêng.
7. Giá khu vực và biểu phí chiếm chỗ do Admin đặt. Operator đọc được giá của trạm mình, giá khu vực
   của trạm đó và giá chung; gửi `region_id` hoặc `idle_fee` lên → 403.

## Hệ quả

**Được:**

- Một nguồn chọn giá cho quyết toán, giữ tiền, xem trước và tìm trạm; Driver API không đổi hợp đồng.
- Lịch sử biểu giá cũ giữ nguyên mã (`id`) và trở thành phiên bản 1, 2, … của phạm vi mình.
- Phiên nào cũng truy được phiên bản giá đã áp (BR-P65), phần C tính phí chiếm chỗ không phải đoán.
- Đổi giá điện bằng màn hình hiện tại không làm mất biểu phí đã đặt: bỏ trống `idle_fee` thì chép từ
  phiên bản đang áp cho phạm vi đó vào ngày bắt đầu (đọc trước khi bản cùng ngày bị thay).

**Mất:**

- Truy vấn chọn giá thêm hai truy vấn con (khu vực của trạm, giá khu vực còn hiệu lực).
- Bản sắp áp không sửa được, phải tạo phiên bản mới (nháp/công bố là T257).
- **Giới hạn đã biết**: khu vực của trạm lấy theo hiện tại (`sites.region_id`, đổi bằng
  `PUT /api/admin/v1/sites/{id}/region` ở `admin-regions.ts`). Phiên chưa quyết toán lúc trạm đổi
  khu vực sẽ tính tiền điện theo giá khu vực mới; snapshot phí chiếm chỗ đã ghi thì không đổi. Không
  sửa trong T253.
- Sau deploy có migration 0056, `deploy.sh` không tự lùi ảnh; muốn lùi phải khôi phục DB từ bản sao
  lưu.

## Phần C — tính phí chiếm chỗ và trừ vào ví (migration 0057)

Bổ sung 22/12/2026. Phần A có hàm thuần `idle-fee.ts`, phần B lưu phiên bản giá ở
`session_tariff_snapshots`; phần C nối lại: `sessions/idle-window.ts` (hàm thuần, xác định cửa sổ chiếm
chỗ từ dữ liệu OCPP đã lưu) và `sessions/idle-fee.service.ts` (`IdleFeeService`, chốt và ghi sổ).

**Chỉ dùng giờ CSMS nhận** (`received_at` của StopTransaction, StatusNotification, MeterValues và
`charge_point_connections`), không dùng giờ trụ. Đồng hồ trụ lệch không làm đổi số phút.

**Lúc bắt đầu đếm (D)** = lúc nhận StopTransaction. Ngoại lệ: pin đã đầy (SoC cuối của phiên ≥ 99) và
súng báo `SuspendedEV` sau lần `Charging` cuối, sớm hơn lúc dừng → D lùi về lần `SuspendedEV` đầu tiên
đó. Phút tính từ D, gồm cả phút miễn phí của biểu phí.

**Không thu (0 phút, 0 đồng), xét theo thứ tự:**

| Lý do (`idle_end_reason`) | Điều kiện |
|---|---|
| `not_charged` | Biểu phí có trần 0, hoặc súng AC (`type2`) mà phiên bản giá không thu ở trụ AC |
| `offline_stop` | StopTransaction phát lại sau khi trụ nối lại (`delivered_offline`) |
| `fault` | Phiên dừng do lỗi trụ (`PowerLoss`, `HardReset`, `SoftReset`, `Reboot`, `EmergencyStop`), hoặc súng / cả trụ báo `Faulted` từ lần cấp điện cuối tới D |
| `released` | Trạng thái súng gần nhất tính tới D đã là `Available` / `Reserved` |
| `disconnected` | Kết nối (epoch) mới nhất mở trước D đã đóng tại hoặc trước D (gồm CSMS khởi động lại: `recoverAfterRestart` ghi `closed_at = last_message_at`) |

**Dừng đếm** — sự kiện sớm nhất sau D (tới `now`), trùng giờ thì theo thứ tự bảng:

| Lý do | Sự kiện |
|---|---|
| `released` | Súng báo `Available` hoặc `Reserved` |
| `fault` | Súng báo `Faulted` / `Unavailable`, hoặc cả trụ (connector 0) báo `Faulted` / `Unavailable` |
| `disconnected` | Trụ mất kết nối (đóng epoch; epoch cũ chưa ghi đóng mà đã có epoch mới → lúc nhận bản tin cuối của epoch cũ). Nối lại không đếm tiếp |
| `next_session` | Phiên khác bắt đầu trên cùng súng |
| `cap` | Đủ số phút chạm trần phí |
| `timeout` | Đủ 24 giờ (biểu phí không chạm trần) |

Chưa có sự kiện nào thì cửa sổ còn mở, vòng sau xét lại. Số phút không vượt số phút chạm trần.

**CSMS tắt đột ngột** (bổ sung sau review): epoch tại D có thể chưa ghi `closed_at` — vòng quét chạy
trước `recoverAfterRestart` (các hook khởi động của một module chạy song song), trụ nối lại trước khi
hàm này xét tới, hoặc hàm này lỗi. Khi đó lấy lúc CSMS nhận bản tin chiều vào cuối cùng của epoch
(`ocpp_message_log`, từ lúc phiên bắt đầu). Đã có epoch mới hơn → coi như mất kết nối lúc đó (không có
bản tin → D), không dùng lúc mở epoch mới. Còn là epoch mới nhất → `cap` / `timeout` chỉ chốt khi đã
nhận bản tin ở hoặc sau mốc đó (trụ còn sống có Heartbeat), chưa thì cửa sổ còn mở. Thời gian CSMS tắt
không bao giờ bị tính phí. `released` / `fault` / `next_session` không đổi. Trụ không có dòng kết nối
nào giữ cách cũ.

**Quyết định:**

1. Một dòng sổ cái **`idle_fee`** (âm) mỗi phiên, tối đa một dòng (unique index); phí 0 đồng thì không
   ghi dòng. Kết quả chốt ghi trên chính dòng snapshot (`idle_minutes`, `idle_fee_vnd`,
   `idle_end_reason`, `delivery_ended_at`, `idle_ended_at`, `idle_debit_id`); `idle_fee_vnd IS NULL`
   nghĩa là chưa chốt. Không tích điểm, không xuất hoá đơn, không đổi `session_debit` hay
   `charging_statements`.
2. **Ví thiếu vẫn trừ đủ**, số dư âm được (`in_shortfall`) với mọi loại phiên; ví âm thì RFID bị
   `Blocked`, app bị `credit_unavailable` tới khi nạp bù.
3. **Chỉ xét phiên đã quyết toán** (có `charging_statements`): phiên lạ chưa gán, phiên miễn phí, phiên
   quyết toán còn treo thì chưa thu. Quyết toán muộn vẫn tính đúng vì mốc giờ lấy từ dữ liệu đã lưu.
4. **Vòng quét** `IdleFeeService.sweep` chạy trong `ChargeRecoveryService.tick()` (mỗi 10 s, ngay sau
   `settlement.retryPending()`), không gắn vào luồng bản tin OCPP. Mỗi phiên một transaction, khoá
   **phiên → snapshot → ví** (cùng chiều quyết toán: phiên → job → ví). Lỗi một phiên không chặn phiên
   khác.
5. **Đóng tài khoản bị chặn** khi còn phiên đã quyết toán mà phí chiếm chỗ chưa chốt
   (`connector_not_released`, cả tài xế tự đóng và Admin đóng). Đóng tài khoản chỉ đọc snapshot, không
   khoá. Nếu ví vẫn đã đóng lúc chốt (không nên xảy ra) → chốt 0 đồng, lý do `account_closed`.
6. **Phiên trước khi triển khai không thu**: migration 0057 chốt mọi phiên đã dừng có snapshot là 0
   phút, lý do `before_rollout`.
7. Ngưỡng SoC 99 % và hạn 24 giờ là lựa chọn của nhóm, không có trong spec OCPP.

**Giới hạn đã biết:**

- ~~Xe đặt giới hạn sạc dưới 99 % (ví dụ 80 %) tự ngừng nhận điện mà tài xế không dừng phiên → D là lúc
  nhận StopTransaction~~ — **đã xử lý ở phần D**: `SuspendedEV` liên tục 30 phút thì D = lúc ngừng +
  30 phút (rồi mới tới phút miễn phí), kèm mốc thông báo trong `progress`.
- Trụ không báo `Available` sau khi rút súng → đếm tới trần (hoặc 24 giờ); Admin trả lại bằng điều
  chỉnh credit thủ công (T233). Sửa số tiền phiên (T151) chỉ sửa `session_debit`, không đụng phí chiếm
  chỗ.
- Phiên còn mở được xét lại mỗi vòng 10 s; hơn 500 phiên chưa chốt cùng lúc thì phiên id lớn chờ vòng
  sau (log warn khi một vòng lấy đủ 500).
- App bản cũ chưa biết loại dòng `idle_fee` sẽ lỗi khi mở sổ ví; bản mới hiện "Phí chiếm chỗ", loại
  lạ về sau hiện "Giao dịch khác".

## Phần D — xe ngừng nhận điện 30 phút, đếm ngược và mốc thông báo (không migration)

Bổ sung 26/12/2026. Phần C chỉ lùi D khi pin đầy (SoC ≥ 99); xe đặt giới hạn sạc 80 % rồi đỗ lại không
bị tính. Phần D thêm một quy tắc chọn D và đưa trạng thái chiếm chỗ lên app.

**Chọn D** (`sessions/idle-window.ts`, mọi quy tắc nằm trong `idleCountStart` để dễ đổi):

1. SoC cuối ≥ 99 và có `SuspendedEV` sau lần `Charging` cuối → lúc nhận `SuspendedEV` đó (giữ phần C).
2. **Mới:** có một đoạn `SuspendedEV` liên tục `IDLE_SUSPENDED_MIN = 30` phút → D = đầu đoạn + 30 phút,
   chỉ khi sớm hơn lúc nhận StopTransaction (phiên chưa dừng: không muộn hơn `now`). Đoạn hợp lệ:
   - nằm sau lần `Charging` cuối, và phiên có ít nhất một `Charging` (xe hẹn giờ sạc, cắm mà chưa nhận
     điện lần nào thì không áp dụng);
   - bắt đầu ở `SuspendedEV` đầu tiên của đoạn; `SuspendedEV` lặp lại không đặt lại mốc;
   - bị cắt khi súng báo trạng thái khác (`SuspendedEVSE`, `Faulted`, …) hoặc cả trụ báo
     `Faulted` / `Unavailable` trước mốc 30 phút; sau đó phải có `SuspendedEV` mới mới đếm lại;
   - trọn 30 phút trong **một kết nối (epoch)**: mất kết nối giữa chừng cũng cắt đoạn. Epoch chưa ghi
     `closed_at` mà đã có epoch mới → mất kết nối lúc bản tin cuối (như phần C); epoch mới nhất chưa
     đóng → phải có bản tin ở hoặc sau mốc 30 phút. Trụ không có dòng kết nối nào thì không áp dụng;
   - nhiều đoạn đủ điều kiện → đoạn đầu tiên. Chỉ dùng giờ CSMS nhận.
3. Còn lại: D = lúc nhận StopTransaction (phiên chưa dừng: chưa có D).

Các bước "không thu" và "dừng đếm" của phần C giữ nguyên, chỉ thay D. Ví dụ: ngừng nhận điện 9:00 ở
80 %, rút súng 11:00 → D = 9:30, 90 phút, 110.000 đ (biểu phí mặc định).

**Hệ quả:** xe sạc lại sau hơn 30 phút (đã có `Charging` mới) thì thời gian đỗ trước đó không bị tính —
thà thu thiếu còn hơn thu sai.

**`progress` của app** (`GET /sessions/{id}/progress`, Driver API 0.37.0): thêm `idle` (trạng thái
`none` / `waiting` / `grace` / `accruing` / `closed` / `final`, đếm ngược theo `server_time`) và
`notices` (mốc `target_soc_reached`, `vehicle_paused`, `charging_ended`, `idle_grace_ending`,
`idle_fee_started`, khoá `kind@at`). Hàm thuần `sessions/idle-live.ts`; dữ liệu đọc qua
`sessions/idle-evidence.ts`, **cùng đường** với vòng quét nên số trên app và số bị trừ đi cùng một hàm.
`progress` chỉ đọc, không khoá; phiên đang sạc bình thường (không có `SuspendedEV` sau `Charging` cuối)
chỉ thêm hai truy vấn. Vòng quét vẫn chỉ xét phiên đã quyết toán: không trừ tiền phiên chưa dừng.

**Vì sao tính lại thay vì lưu bảng sự kiện:** bản này chỉ có polling (SRS Notifications: không SSE,
không FCM), nên không có ai nhận sự kiện lúc nó xảy ra. Mốc tính lại từ dữ liệu OCPP đã lưu thì luôn
khớp với số tiền (cùng `idleCountStart` / `resolveIdleWindow`), tự biến mất khi xe sạc lại, không cần
migration, không cần job sinh sự kiện, và không có trạng thái thứ hai phải đồng bộ. App chống báo trùng
theo `key`. Khi có push, bảng sự kiện (hoặc outbox) có thể được sinh từ chính các mốc này.

**Giới hạn đã biết (phần D):**

- **App đang tắt hoặc chạy nền thì không nhận được mốc mới**, vì chưa có push. Phí vẫn tính theo quy
  tắc. Nhóm chưa chốt có thu theo quy tắc 30 phút khi tài xế không nhận được thông báo hay không; quy
  tắc nằm gọn trong `idleCountStart` để đổi được.
- Xe tạm ngừng vì pin nóng (hoặc lý do khác) quá 30 phút rồi rút súng thì vẫn bị tính: `SuspendedEV`
  không nói lý do.
- Mất kết nối sau D thì chốt tại đó, nối lại không đếm tiếp (giữ quy tắc phần C).
- Heartbeat mặc định 300 giây: trụ không gửi MeterValues lúc xe tạm ngừng thì mốc 30 phút có thể hiện
  trên app muộn tới khoảng 5 phút (phải nghe trụ sau mốc mới xác nhận đoạn còn liên tục); giờ D vẫn đúng.
- Phiên đã dừng trước khi deploy phần D mà phí chưa chốt (súng chưa rút / quyết toán còn treo) sẽ tính
  theo quy tắc mới. Không thêm cấu hình chặn; trước khi deploy đếm thô (có thể dư) bằng:

  ```sql
  SELECT count(*) FROM session_tariff_snapshots n JOIN sessions s ON s.id = n.session_id
  WHERE n.idle_fee_vnd IS NULL AND s.received_stopped_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM connector_status_events e
      WHERE e.charge_point_id = s.charge_point_id AND e.connector_no = s.connector_no
        AND e.status = 'SuspendedEV' AND e.received_at >= s.received_started_at
        AND e.received_at < s.received_stopped_at - interval '30 minutes');
  ```

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Bảng lịch sử phiên bản mới, giữ `tariff_plans` | Hai bảng cùng nói "một lần tạo giá", phải đồng bộ id và trạng thái; `tariff_plans` đã là lịch sử chỉ thêm |
| Phí chiếm chỗ theo phiên bản đang áp lúc trả súng | Đổi giá giữa phiên làm tài xế không biết trước biểu phí; khó đối soát |
| Cộng phí chiếm chỗ vào `session_debit` | Đổi tiền điện và điểm của phiên; T151 sửa tiền phiên sẽ lẫn hai khoản |
| Thu phí ngay trong luồng StatusNotification | Phiên quyết toán muộn hoặc bản tin tới trước quyết toán sẽ bị bỏ; vòng quét dựa dữ liệu đã lưu thì tính lại được |
| Tính tiền điện theo phiên bản lúc bắt đầu | Đổi cách tính tiền của phiên hiện có; khung theo giờ đã chuẩn (ADR-0013) |
| Bước lùi phạm vi xét cả thứ | Trạm có giá riêng mà thiếu một thứ sẽ "rơi" về giá chung ngày đó; mỗi phiên bản đã bắt buộc phủ đủ 7 thứ |
| Lịch ngày lễ riêng | Chưa có yêu cầu; ngày lễ tính theo thứ của nó |
| Phần D: bảng sự kiện chiếm chỗ (ghi lúc nhận StatusNotification) | Chưa có push nên không ai nhận lúc ghi; phải migration và job; dễ lệch với số tiền tính lại từ dữ liệu OCPP; xe sạc lại phải xoá / huỷ sự kiện |
| Phần D: đếm phí ngay từ lúc `SuspendedEV` (không chờ 30 phút) | Xe tạm ngừng ngắn (cân bằng pin, nhiệt) sẽ bị tính oan |
