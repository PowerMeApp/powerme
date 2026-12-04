# Nhật ký migration 0051 — nhật ký xem đầy đủ thông tin cá nhân tài xế (T236)

Ngày 04/12/2026. File `0051_pii-access-log.sql`, sau 0050 (T233). 0047 (#366) do PR khác giữ chỗ, chưa
merge. `scripts/migrate.mjs` sắp theo tên file và chỉ bỏ qua file đã có trong `_migrations`, nên 0051
áp trước 0047 vẫn được, và 0047 áp sau cũng được.

## Thêm

1. Bảng `pii_access_log`: mỗi lần Admin gọi `POST /api/admin/v1/users/{id}/pii-reveal` là một dòng.
   - `id bigint GENERATED ALWAYS AS IDENTITY` (như mọi bảng mới từ 0044; tương đương `bigserial`).
   - `admin_user_id` FK `users`: Admin xem. `driver_user_id` FK `users`: tài xế bị xem.
   - `fields text[] NOT NULL`, CHECK `pii_access_log_fields_check`: khác rỗng và là tập con của
     `full_name`, `email`, `phone_number`, `plate_numbers`, `rfid_uids`. Route chặn thêm trường lặp
     (400, không ghi).
   - `reason text NOT NULL`, CHECK `pii_access_log_reason_check`: `char_length(btrim(reason))` 10–500
     (route trim trước khi ghi, đếm cùng kiểu code point).
   - `created_at timestamptz NOT NULL DEFAULT now()`.
2. Index:
   - `pii_access_log_admin_user_id_idx (admin_user_id)`: FK (A5);
   - `pii_access_log_driver_created_idx (driver_user_id, created_at DESC)`: FK (A5) và route nhật ký
     của một tài xế, mới nhất trước.
3. COMMENT cho bảng, `fields`, `reason`.

## Vì sao như vậy

- **Ghi cùng transaction với lúc đọc** (`operator-api/admin-pii.ts`): không có lần xem nào mà không để
  lại dấu vết; ghi lỗi thì không trả giá trị.
- **Chỉ thêm, không lưu giá trị**: bảng là bằng chứng ai xem trường nào, lúc nào, vì sao. Lưu giá trị
  sẽ tạo thêm một bản sao PII. Code không có UPDATE / DELETE (không `updated_at`).
- **FK tới `users`**, không tới `admins` / `drivers`: theo yêu cầu T236; route đã kiểm role trước khi
  ghi (Admin qua RolesGuard, tài xế qua `role = 'driver'`, khác → 404).
- FK NO ACTION (C3): không xoá cứng tài khoản.

## Không backfill

Bảng mới; trước T236 không có đường xem đầy đủ có ghi nhật ký.

## Code và tài liệu đi kèm

- Drizzle: `src/db/schema/users.ts` (`piiAccessLog`).
- Thiết kế vật lý: `docs/THIET-KE-CSDL-VAT-LY.md` §3.1.
- Code: `operator-api/admin-pii.ts`, `users/pii-mask.ts`.
- Hợp đồng: `docs/api/OPERATOR-ADMIN-API-HOP-DONG.md` §3.9e và mục "Che thông tin cá nhân (T236)".

## Kiểm

- `test/migration-0051.integration.test.ts`:
  - nâng cấp DB có mọi migration trước 0051, bảng rỗng;
  - CHECK `fields` (rỗng, trường lạ, đủ 5 trường) và `reason` (ngắn sau trim, 501 ký tự, biên 10 / 500);
  - FK, index của FK, FK để NO ACTION;
  - schema TS khớp.
- `test/t236-pii-masking.integration.test.ts` (T236-20…23): ghi đúng một dòng khi reveal, không ghi khi
  400 / 403 / 404, nhật ký phân trang.
