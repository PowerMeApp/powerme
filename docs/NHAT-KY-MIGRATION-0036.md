# Nhật ký migration 0036 — lý do của dòng credit `adjustment` (T162)

Ngày 29/11/2026. File `0036_credit-adjustment-reason.sql`, sau 0035 (#290). Không PR nào đang mở giữ số
này lúc soạn.

Thêm:

- Enum `credit_adjustment_reason` = `manual` · `closure_non_refundable` · `closure_waiver`.
- Cột `credit_transactions.adjustment_reason credit_adjustment_reason` (nullable).
- CHECK `credit_transactions_adjustment_reason_check`:
  `(transaction_type = 'adjustment') = (adjustment_reason IS NOT NULL)` — dòng `adjustment` bắt buộc có
  lý do, dòng loại khác không được có.

Drizzle: `src/db/schema/enums.ts` (`creditAdjustmentReasonEnum`), `src/db/schema/billing.ts`
(`adjustmentReason` + check). Thiết kế vật lý: `docs/THIET-KE-CSDL-VAT-LY.md` (mục `credit_transactions`,
bảng CHECK).

## Vì sao

Đóng tài khoản (WF-02 D6, bổ sung 29/11 của Khang + Ân) ghi hai loại dòng `adjustment` âm khác nghĩa:

- `closure_non_refundable`: phần số dư vượt tổng tiền thật đã trả của các top-up chưa hoàn (vd. phần giảm
  giá bằng điểm), không hoàn được (D6 d);
- `closure_waiver`: tài xế chọn từ bỏ số dư thay vì hoàn (D-AG).

Gọi lại lệnh đóng phải trả đúng kết quả cũ, dựng từ sổ (D6 b). Bản D6 cũ nhận ra dòng ghi lúc đóng bằng
`created_at = closed_at`; cách đó không phân biệt được hai nghĩa trên và có thể lẫn dòng ghi tay. Lọc theo
lý do thì không phụ thuộc thời điểm. Kết quả cũ **chỉ** đếm hai lý do `closure_*`, không bao giờ đếm `manual`.

`manual` dành cho dòng ghi tay (sửa số dư trên staging), dữ liệu test, và mọi dòng `adjustment` có trước
0036. Không code nghiệp vụ nào ghi `manual`.

## Dữ liệu cũ

Tới 0035 không code nào ghi `adjustment` (chỉ khai trong `CLOSED_ALLOWED` của `CreditLedgerService`;
seed `demo/seed.sql`, `demo/seed-app.sql` chỉ ghi `top_up`). Dòng có sẵn chỉ có thể do ghi tay hoặc test,
nên migration gán `manual` và in số dòng bằng `RAISE NOTICE`, không dừng như tiền kiểm của 0015. Đây là
lần UPDATE duy nhất trên sổ cái: chỉ điền cột metadata mới, không đổi `amount_vnd` / `balance_after_vnd`
(bảng không có trigger append-only).

## Code đi kèm

`CreditLedgerService.post` nhận `ref.adjustmentReason`. `adjustment` thiếu lý do, hoặc loại khác có lý do,
hoặc lý do lạ → `LedgerPostRejected('missing_reference')` trước khi chạm DB. Test cũ dùng `adjustment` để
nạp tiền giả được thêm `manual` (commit riêng, không đổi assertion).

## Kiểm

`test/migration-0036.integration.test.ts`: một file 0036 sau 0035, schema TS khớp; áp tới 0035, chèn dòng
`adjustment` cũ, áp 0036 → `manual`; CHECK từ chối `adjustment` thiếu lý do và `top_up` có lý do.
`test/billing-ledger.integration.test.ts`: `post` với / thiếu lý do. `erd-alignment*.integration.test.ts`,
`migrate-script.integration.test.ts` vẫn đạt.

## Rollback

Lùi code về bản trước thì `post` không ghi cột → mọi `adjustment` mới vi phạm CHECK. Nếu phải lùi code mà
giữ DB: `ALTER TABLE credit_transactions DROP CONSTRAINT credit_transactions_adjustment_reason_check;`
(cột và enum để lại vô hại). Lùi hẳn: bỏ thêm cột rồi `DROP TYPE credit_adjustment_reason`.
