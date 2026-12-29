# ADR-0029 — Bảng giá có phiên bản, khung giờ theo thứ và phí chiếm chỗ theo phiên bản

| | |
|---|---|
| Trạng thái | Chấp nhận |
| Ngày | 22/12/2026 |
| Người quyết định | WP5 |
| Liên quan | T253 (A: #431, B: migration 0056, C: tính phí chiếm chỗ, D: sự kiện cho T254), T257, T259, ADR-0013, ADR-0026 |

## Bối cảnh

R3 và tracker thêm ba quy tắc giá mà CSMS chưa có:

- **BR-P65**: bản giá đã công bố thì không sửa được; đổi giá là tạo phiên bản mới có ngày hiệu lực.
  Mỗi phiên sạc lưu phiên bản giá đã áp.
- **BR-P66**: khung giờ theo thứ trong tuần (khung EVN: Chủ nhật không có cao điểm); Admin đặt thêm
  khung riêng được.
- **BR-P67**: phút miễn phí, bậc phí và trần phí chiếm chỗ đặt theo từng phiên bản giá.

Hiện trạng trước 0056: `tariff_periods` là dòng giá theo giờ trong ngày, giống nhau mọi thứ;
`tariff_plans` (0052, T210c) đã là lịch sử biểu giá chỉ thêm, mỗi lần tạo giá là một dòng; cả 10 chỗ
tính tiền và hiện giá đi qua một hàm `tariffScope(site, day)` (`sessions/tariff-scope.ts`). Ràng buộc
cứng: tiền của mọi phiên hiện có và phiên mới theo giá hiện có phải giữ nguyên từng đồng.

## Quyết định

1. **Nâng cấp `tariff_plans` thành `tariff_versions`**, không tạo bảng lịch sử thứ hai. Thêm số phiên
   bản theo phạm vi, trạng thái `draft` → `published` → `retired`, biểu phí chiếm chỗ
   (`idle_grace_min`, `idle_cap_vnd`, `idle_on_ac`, bảng `idle_fee_steps`). Trigger chặn sửa bản
   đã công bố và bậc phí của nó; chỉ được đánh dấu bị thay. Đường dẫn API `/tariff-plans` giữ nguyên.
2. **Giá chỉ có hai phạm vi: giá riêng của trạm và giá chung.**
3. **Chọn giá một chỗ**: `tariffScope` thêm điều kiện thứ, không chỗ gọi nào phải đổi:
   - phạm vi giữ như cũ: giá trạm (nếu trạm có dòng giá còn hiệu lực ngày đó) → giá chung. Bước lùi
     chỉ xét hiệu lực, không xét thứ: mỗi phiên bản phải phủ đủ 7 thứ, nên trạm có giá riêng thì dùng
     giá riêng cả tuần;
   - thứ: chỉ dòng có thứ (ISO) của ngày đang xét. Dòng giá cũ nhận đủ 7 thứ.
4. **Ngày lễ, Tết tính như ngày thường** theo thứ của ngày đó. Không có lịch ngày lễ.
5. **Tiền điện vẫn tính theo từng khung giờ** như hiện nay (`splitByWindows`, đồng hồ trụ, ADR-0013).
   **Phí chiếm chỗ theo phiên bản giá lúc bắt đầu sạc**: `onStartTransaction` ghi
   `session_tariff_snapshots` trong cùng transaction, chọn bằng `tariffScope` theo ngày VN lúc CSMS
   nhận (bản tin phát lại: giờ trụ). Đổi giá giữa phiên không đổi biểu phí của phiên đó.
6. **Phiên không có snapshot thì không thu phí chiếm chỗ**: phiên trước 0056, trạm chưa có giá, dòng
   giá chưa có phiên bản. Trụ không bao giờ bị từ chối vì thiếu snapshot.
7. **Phí chiếm chỗ là một dòng sổ cái riêng** (T253 phần C), không cộng vào `session_debit` tiền điện.
   `idle_cap_vnd = 0` nghĩa là không thu, không có cột bật/tắt riêng.
8. Biểu phí chiếm chỗ do Admin đặt. Operator đọc được giá của trạm mình và giá chung; gửi `idle_fee`
   lên → 403.

### Giá nháp (T257 phần C, 28/12/2026)

9. **Nháp lưu ở cùng bảng `tariff_versions`** (`status = 'draft'`) và **không có dòng
   `tariff_periods`**: mọi chỗ tính tiền và hiện giá chỉ đọc `tariff_periods` hoặc đã lọc nháp, nên nháp
   không ảnh hưởng tính tiền (BR-P69). Chỉ Admin tạo, sửa, xoá, công bố. Không cần migration: 0056 đã
   có `status`, `published_at`, `published_by` và trigger `tariff_version_immutable` (trigger cho sửa
   khi còn nháp).
10. **Số phiên bản cấp lúc công bố.** `version_no` là NOT NULL và UNIQUE theo phạm vi, nên nháp giữ
    một số âm tạm (−1, −2…, dưới khoá `operators FOR UPDATE`); API trả `null`. Mọi chỗ cấp số công bố
    (`createSchedule`, `adoptIn`, khối adopt của `demo/seed.sql`) chỉ tính số dương:
    `max(version_no) FILTER (WHERE version_no > 0) + 1`. Số đã công bố vì vậy liền nhau theo thứ tự
    công bố; xoá nháp hay tạo giá trực tiếp lúc có nháp không làm nhảy số. `COMMENT ON COLUMN
    version_no` trong DB chưa nhắc số âm (sửa cần migration); comment ở schema Drizzle đã ghi.
11. **Công bố đi cùng đường với tạo giá trực tiếp**: `placeVersion` (`tariff-plans.ts`) làm từ kiểm
    ngày tới ghi `tariff_periods`; tạo trực tiếp thì `INSERT` dòng mới, công bố thì `UPDATE` nháp đã
    khoá. Thứ tự khoá ở mọi route ghi: `operators` rồi dòng nháp, nên không deadlock với tạo trực
    tiếp. **Phí chiếm chỗ chép lúc công bố** từ phiên bản đang áp cho phạm vi, không lưu trong nháp.

## Hệ quả

**Được:**

- Một nguồn chọn giá cho quyết toán, giữ tiền, xem trước và tìm trạm; Driver API không đổi hợp đồng.
- Lịch sử biểu giá cũ giữ nguyên mã (`id`) và trở thành phiên bản 1, 2, … của phạm vi mình.
- Phiên nào cũng truy được phiên bản giá đã áp (BR-P65), phần C tính phí chiếm chỗ không phải đoán.
- Đổi giá điện bằng màn hình hiện tại không làm mất biểu phí đã đặt: bỏ trống `idle_fee` thì chép từ
  phiên bản đang áp cho phạm vi đó vào ngày bắt đầu (đọc trước khi bản cùng ngày bị thay).

**Mất:**

- Truy vấn chọn giá thêm một điều kiện theo thứ; số truy vấn con giữ nguyên (một, tìm giá riêng của
  trạm còn hiệu lực).
- Bản sắp áp không sửa được, phải tạo phiên bản mới (nháp rồi công bố: T257 phần C, mục 9–11).
- Sau deploy có migration 0056, `deploy.sh` không tự lùi ảnh; muốn lùi phải khôi phục DB từ bản sao
  lưu.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Bảng lịch sử phiên bản mới, giữ `tariff_plans` | Hai bảng cùng nói "một lần tạo giá", phải đồng bộ id và trạng thái; `tariff_plans` đã là lịch sử chỉ thêm |
| Phí chiếm chỗ theo phiên bản đang áp lúc trả súng | Đổi giá giữa phiên làm tài xế không biết trước biểu phí; khó đối soát |
| Tính tiền điện theo phiên bản lúc bắt đầu | Đổi cách tính tiền của phiên hiện có; khung theo giờ đã chuẩn (ADR-0013) |
| Bước lùi phạm vi xét cả thứ | Trạm có giá riêng mà thiếu một thứ sẽ "rơi" về giá chung ngày đó; mỗi phiên bản đã bắt buộc phủ đủ 7 thứ |
| Lịch ngày lễ riêng | Chưa có yêu cầu; ngày lễ tính theo thứ của nó |
