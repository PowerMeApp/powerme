# ADR-0037 — Gói thành viên trừ thẳng vào ví, giữ giá bản đã mua

| | |
|---|---|
| Trạng thái | Đề xuất |
| Ngày | 02/01/2027 |
| Người quyết định | WP5 |
| Liên quan | Task T259 (phần A), FR-27, BR-P72, BR-P73, STM-12, ADR-0013 (ví trả trước), ADR-0029 (phiên bản giá), migration 0063 |

## Bối cảnh

Admin cần bán gói tháng / năm cho tài xế; gói giảm giá điện theo khung giờ và thêm phút miễn phí chiếm
chỗ. R3 v2 có bước chờ thanh toán (`pending_payment`) cho gói. Ràng buộc đang có: tài xế đã có ví trả trước (ADR-0013), sổ cái chỉ thêm, hoá đơn VAT chỉ gắn với top-up, một tiến trình
CSMS chạy việc nền quét DB (`BackgroundWorkRunner`), và tài khoản do Admin đóng vẫn giữ ví `active` (T228).

Phần A chỉ gồm tạo, mua, gia hạn, huỷ. Quyền lợi áp vào tiền phiên ở phần
K + B, xem [ADR-0038](0038-uu-dai-ap-luc-quyet-toan.md).

## Quyết định

1. **Trả bằng ví, trừ ngay.** Mua, đổi và gia hạn là một transaction: khoá ví, kiểm số dư **khả dụng**
   (trừ tiền giữ cho phiên và đặt chỗ) và phiên RFID chưa quyết toán, ghi một dòng `subscription_fee` âm,
   ghi gói và kỳ. Không có `pending_payment`: không có lúc nào tiền đã trừ mà gói chưa có, hay ngược lại.
2. **Không hoá đơn VAT, không điểm thưởng** cho phí gói. Tiền trong ví đã có hoá đơn lúc nạp; xuất lần nữa
   là trùng. Tài xế có biên nhận (`subscription_periods`).
3. **Gói có phiên bản, bản đã mở bán không sửa được** (trigger, SQLSTATE 23514). Muốn đổi giá thì tạo bản
   mới; mở bán bản mới thì bản cũ tự ngưng. Người đang dùng giữ giá và quyền lợi của đúng bản đã mua, kể cả
   khi gia hạn.
4. **Kỳ tính từ mốc neo, theo lịch giờ Việt Nam**: cuối kỳ n = mốc neo + n tháng, không cộng dồn từ kỳ
   trước. Neo 31/01 → 28/02 → 31/03, không trôi về 28.
5. **Gói tháng tự gia hạn, gói năm thì không.** Việc nền `subscription-renew` xử lý mỗi gói một transaction
   và đọc lại điều kiện dưới khoá. Số dư thật không đủ → hết hạn ngay. Số dư đủ mà đang bị giữ → hoãn 5 phút
   một lần, tối đa 24 giờ kể từ lần hoãn đầu; trong lúc đó gói vẫn `active`.
6. **Không thu bù.** CSMS tắt lâu thì mỗi gói chỉ thu một kỳ. Trễ tới 48 giờ: kỳ mới nối liền kỳ cũ. Trễ
   hơn: kỳ mới và mốc neo bắt đầu từ lúc chạy, tài xế không trả cho quãng không có dịch vụ.
7. **Huỷ có hiệu lực cuối kỳ, không hoàn tiền**, không có "bỏ huỷ". **Đổi tháng sang năm** trừ đủ giá năm,
   kỳ mới bắt đầu ngay, không trừ phần tháng còn dư.
8. **Đóng tài khoản thì gói kết thúc ngay, không hoàn phí**, trên cả hai đường (tài xế tự đóng, Admin đóng).
   Thiếu bước này thì vòng quét sẽ trừ tiền người đã đóng, vì ví của họ vẫn `active`. Tài khoản bị khoá lúc
   tới hạn: gói hết hạn, không trừ.
9. **Thứ tự khoá**: `credit_accounts` → `driver_subscriptions` → `subscription_plans`. Route Admin chỉ khoá
   `subscription_plans`. Mọi mốc giờ của một thao tác ghi từ cùng một `now` lấy sau khi có khoá ví; số liệu
   theo ngày đọc các mốc đó, không đọc `credit_transactions.created_at`.
10. **Gửi lại `Idempotency-Key`** trả gói hiện tại (200), không dựng lại câu trả lời cũ.

## Hệ quả

**Được:**

- Không có trạng thái tiền dở dang, không cần đối soát với cổng thanh toán cho phí gói.
- Tiền phiên, phí chiếm chỗ, điểm, top-up, hoá đơn không đổi; doanh thu gói tách khỏi doanh thu sạc.
- Hai vòng quét, hoặc huỷ và gia hạn cùng lúc, chỉ cho một kết quả trọn vẹn.

**Mất:**

- Tài xế phải nạp ví trước; ví hết tiền thì mất gói, phải mua lại theo giá đang bán.
- Gói đang hoãn có thể dùng thêm tối đa 24 giờ rồi hết hạn mà không trả phí.
- Không có hoàn tiền theo tỷ lệ khi huỷ, đổi hoặc đóng tài khoản.

## Khác với R3 v2

Bỏ kWh miễn phí, đặt chỗ không cọc, miễn phí phiên và nhiều xe; không hoá đơn VAT cho phí gói; không có
`pending_payment`; gói áp toàn mạng, không có khu vực (region).

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Trả thẳng qua VNPay cho từng kỳ | Không tự gia hạn được (không lưu thẻ); phải thêm trạng thái chờ, querydr và hoàn tiền riêng |
| Xuất hoá đơn VAT cho phí gói | Tiền ví đã có hoá đơn lúc nạp, sẽ tính thuế hai lần |
| Cộng 30 ngày, hoặc cộng một tháng từ kỳ trước | Ngày gia hạn trôi dần (31/01 → 28/02 → 28/03) |
| Thu bù mọi kỳ bị lỡ khi CSMS tắt | Thu tiền cho quãng không có dịch vụ, có thể rút cạn ví trong một lượt |
| Cho hết hạn ngay khi tiền đang bị giữ | Đang sạc hoặc đang đặt chỗ đúng lúc tới hạn thì mất gói dù ví đủ tiền |
| Gia hạn theo bản đang bán | Tài xế bị đổi giá mà không đồng ý |
| `AccountClosureService` gọi `SubscriptionService` | Tạo vòng phụ thuộc billing ↔ subscriptions; thay bằng hàm thuần nhận client của transaction |
