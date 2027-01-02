# ADR-0038 — Ưu đãi gói và khuyến mãi áp một lần lúc quyết toán, không dưới giá vốn điện

| | |
|---|---|
| Trạng thái | Đề xuất |
| Ngày | 02/01/2027 |
| Người quyết định | WP5 |
| Liên quan | Task T259 (phần K + B), BR-P74, BR-P45, BR-P67, ADR-0013 (ví trả trước), ADR-0029 (phiên bản giá, phí chiếm chỗ), ADR-0037 (gói thành viên), migration 0064 |

## Bối cảnh

Gói thành viên đã bán được (ADR-0037) nhưng quyền lợi chưa vào tiền. Khuyến mãi mới chỉ lưu: phiên có
`promotion_id` bị treo `promotion_unsupported`. Khuyến mãi chạy thật là phần mở rộng theo góp ý của hội đồng.
Ràng buộc: phiên không có ưu đãi phải giữ nguyên từng đồng; tiền làm tròn một lần (BR-P45); sổ cái chỉ thêm.

## Quyết định

1. **Áp một lần, lúc quyết toán**, trong transaction trừ tiền. Chi phí tạm tính, tiền giữ và giới hạn tiền khi
   đang sạc vẫn theo giá chưa giảm. Phiên đã quyết toán không tính lại.
2. **Gói trước, rồi tối đa một khuyến mãi** trên phần còn lại. Mã được chọn là mã giảm nhiều tiền nhất; bằng nhau
   thì mã có id nhỏ hơn. Tài xế không nhập mã.
3. **Tính theo từng khung giá, bằng milli-VND nguyên.** Gói: % của khung. Mã %: % phần còn lại. Mã số tiền cố
   định: chia theo phần còn giảm được của từng khung, tổng đúng bằng giá trị mã. Cả phiên làm tròn một lần.
4. **Giá sàn mỗi khung = giá vốn điện** = Wh × giá EVN hạ áp của khung × (1 + VAT) ÷ 95 %, làm tròn lên. VAT theo
   lúc phiên dừng. Hạ áp là giá EVN cao nhất và 95 % là hiệu suất mặc định của Pricing Lab. Giá bán đã thấp hơn
   sàn thì không giảm và **không nâng**.
5. **Khuyến mãi được xét:** cùng công ty với trạm, `valid_from ≤ t < valid_to` với t = lúc CSMS nhận
   StartTransaction. Mức giảm đọc lúc quyết toán: sửa mã giữa phiên thì theo giá trị mới; kết thúc sớm vẫn áp cho
   phiên đã bắt đầu.
6. **Gói được xét:** gói đang dùng tại t, suy lại từ các mốc giờ của `driver_subscriptions`, không lưu vào phiên.
   Cùng một câu SQL cho tiền điện và phút miễn phí chiếm chỗ (`subscriptions/session-plan.ts`).
7. **Phiên nhân viên gán cho tài xế** (`UNATTRIBUTED_ASSIGNED`) không có ưu đãi nào, kể cả phút miễn phí: số bị
   trừ đúng bằng số nhân viên đã xác nhận.
8. **Giới hạn theo credit tính trên số sau giảm.** `credit_capped_vnd` chỉ là phần thiếu credit.
9. **Mã giảm được 0 đồng** sau khi làm tròn coi như không áp (`promotion_id` NULL). Gói giảm 0 đồng vì chạm sàn
   vẫn ghi `driver_subscription_id` để tra được lý do.

## Vì sao kết quả chọn gói không đổi sau khi cắm súng

Mọi việc xảy ra sau t đều ghi mốc muộn hơn t: mua (`started_at`), hết hạn và đổi sang năm (`ended_at`), huỷ
(`cancelled_at`, gói vẫn còn tới mốc muộn hơn giữa cuối kỳ và lúc huỷ). Gia hạn chỉ đẩy cuối kỳ, mà gói tháng
chưa huỷ không xét cuối kỳ. Quyền lợi của bản đã mở bán không sửa được (trigger 0063). Quyết toán đọc gói sau
khi đã khoá ví, và mọi lần mua, đổi, huỷ, gia hạn đều khoá ví trước.

Hai khe hẹp còn lại, chấp nhận:

- Vòng quét gia hạn lấy `now` trước khi chờ khoá ví. Phiên cắm đúng khoảng đó tới lúc commit có thể thấy số phút
  miễn phí của gói trên `progress` rồi mất đi. Số tiền chốt không đổi qua lại.
- Phiên trụ gửi bù sau khi mất mạng lấy t = lúc CSMS nhận bản tin, không phải lúc cắm thật.

## Hệ quả

**Được:** phiên không ưu đãi đi qua cùng phép tính với phần giảm bằng 0, số tiền giữ nguyên; không bao giờ bán
điện dưới giá vốn vì chồng ưu đãi; một chỗ tính tiền giảm (`sessions/discounts.ts`).

**Mất:** số giảm thật có thể nhỏ hơn % ghi trên mã, app và dashboard phải hiện số tiền máy chủ trả; tiền giữ khi
bắt đầu sạc cao hơn số sẽ trừ; quyết toán thêm ba câu đọc.

Sau khi deploy, khuyến mãi đang chạy giảm tiền thật ngay, và phiên đang treo `promotion_unsupported` được tính ở
lượt thử lại kế tiếp. Sau này có nhiều công ty vận hành thì `GET /promotions` cần thêm tên đơn vị.

## Các phương án đã cân nhắc và loại bỏ

| Phương án | Vì sao loại |
|---|---|
| Cộng dồn nhiều khuyến mãi | Khó giải thích, dễ giảm quá mức; BR-P74 chỉ cho một mã |
| Khuyến mãi trước, gói sau | Gói là quyền lợi đã trả tiền nên được tính trên giá gốc |
| Chặn giảm ở mức % cố định thay vì giá sàn | Không theo giá EVN từng khung; khung thấp điểm vẫn có thể lỗ |
| Lưu gói vào phiên lúc cắm súng | Thêm việc trong `onStartTransaction`; suy lại từ mốc giờ cho cùng kết quả |
| Áp vào chi phí tạm tính và tiền giữ | Số giảm chỉ chốt được khi biết đủ điện theo khung; sai lệch giữa lúc sạc và lúc trừ |
| Tính lại phiên đã quyết toán | Sổ cái chỉ thêm; tiền đã báo cho tài xế không đổi |
