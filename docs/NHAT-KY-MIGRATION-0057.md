# Nhật ký migration 0057 — phí chiếm chỗ trừ vào ví (T253 phần C)

File: `apps/csms/drizzle/0057_idle-fee.sql` · Schema TS: `apps/csms/src/db/schema/enums.ts`,
`billing.ts`, `tariffs.ts` · Ghi sổ: `apps/csms/src/billing/credit-ledger.service.ts` · Tính phí:
`apps/csms/src/sessions/idle-window.ts`, `idle-fee.service.ts` · Test:
`test/migration-0057.integration.test.ts`, `test/t253c-idle-fee.integration.test.ts` · Quyết định:
[ADR-0029](adr/0029-bang-gia-co-phien-ban-va-phi-chiem-cho.md) (phần C).

## Vì sao

BR-P67 (chốt 16–18/12): sau khi trụ ngừng cấp điện mà xe còn cắm súng thì thu phí chiếm chỗ theo
biểu phí của phiên bản giá lưu ở `session_tariff_snapshots` (0056). Tiền điện vẫn trừ lúc dừng sạc
bằng `session_debit`; phí chiếm chỗ chỉ biết khi súng được rút, nên là **một dòng sổ cái riêng**
ghi sau. Không tích điểm, không xuất hoá đơn; ví thiếu thì cho số dư âm.

## Thay đổi

1. Enum `credit_transaction_type` thêm `idle_fee` (cuối danh sách). Transaction riêng, COMMIT trước
   (mẫu 0027): PostgreSQL không cho dùng giá trị enum vừa thêm trong cùng transaction.
2. `credit_transactions`:
   - unique index một phần `credit_transactions_one_idle_fee_per_session (session_id) WHERE
     transaction_type = 'idle_fee'` — tối đa một dòng mỗi phiên;
   - CHECK `credit_transactions_idle_fee_check`: `idle_fee` phải có `session_id`.
   - Dấu tiền (âm) kiểm ở `CreditLedgerService.post` như các loại khác (DB không có CHECK dấu).
3. `session_tariff_snapshots`:
   - `delivery_ended_at timestamptz` — lúc ngừng cấp điện (bắt đầu đếm), giờ CSMS nhận;
   - `idle_ended_at timestamptz` — lúc dừng đếm;
   - `idle_end_reason text` — CHECK `not_charged · offline_stop · fault · released · disconnected ·
     next_session · cap · timeout · account_closed · before_rollout`;
   - `idle_debit_id bigint` — FK NO ACTION → `credit_transactions`, UNIQUE (cũng là index cho FK, A5);
   - CHECK `session_tariff_snapshots_idle_result_check`: `idle_minutes`, `idle_fee_vnd`,
     `idle_end_reason`, `delivery_ended_at`, `idle_ended_at` cùng NULL (chưa chốt) hoặc cùng có giá trị;
   - CHECK `session_tariff_snapshots_idle_debit_check`: `idle_fee_vnd > 0` ⇔ có `idle_debit_id`;
   - index một phần `session_tariff_snapshots_idle_pending_idx (session_id) WHERE idle_fee_vnd IS NULL`
     cho vòng quét.

## Backfill

Snapshot của phiên đã có `received_stopped_at` lúc áp migration → `idle_minutes = 0`,
`idle_fee_vnd = 0`, `idle_end_reason = 'before_rollout'`, hai mốc giờ = `received_stopped_at`.
Thiếu bước này thì vòng quét đầu tiên sẽ thu ngược phí của các phiên đã dừng trước khi triển khai.
Phiên đang chạy giữ NULL và được tính bình thường. Phiên không có snapshot (trước 0056) không bị đụng.

## Cách kiểm

```bash
cd apps/csms
DATABASE_URL=postgresql://powerme:powerme@127.0.0.1:54330/powerme_test \
  node scripts/run-jest.cjs --runInBand test/migration-0057.integration.test.ts
```

Test áp tới 0056, dựng một phiên đã dừng và một phiên đang chạy có snapshot, áp 0057: phiên đã dừng
thành `before_rollout`, vòng quét không trừ đồng nào; phiên đang chạy còn NULL. Kiểm từng CHECK, unique
một `idle_fee` mỗi phiên, áp trên DB trống, schema TS khớp (`getTableConfig`).

## Lùi

Không có migration lùi. Giá trị enum không gỡ được bằng `ALTER TYPE`; muốn lùi phải khôi phục DB từ bản
sao lưu của `deploy.sh`.
