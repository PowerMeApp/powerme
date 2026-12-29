# Nhật ký migration 0059 — thiết bị nhận push và hàng đợi thông báo (T271-A)

File: `apps/csms/drizzle/0059_push-notifications.sql` · Schema TS: `apps/csms/src/db/schema/notifications.ts` ·
Test: `test/migration-0059.integration.test.ts`, `test/t271-push-devices.integration.test.ts`,
`test/t271-notification-queue.integration.test.ts`. ADR-0033.

## Vì sao

App tài xế chỉ báo sạc xong khi đang chạy (#433). T271 cho CSMS tự gửi push (Firebase Cloud Messaging)
và email, kể cả khi app đã đóng. Cần biết gửi tới máy nào (mã Firebase của từng lần đăng nhập) và cần
một hàng đợi bền: không gửi trùng khi CSMS khởi động lại, có thử lại, lưu kết quả từng lần gửi cho
Admin tra cứu. Gửi lỗi không được ảnh hưởng dừng sạc hay trừ tiền: hàng đợi nằm ngoài mọi transaction
của phiên và quyết toán.

0056 là T253-B (đã merge); 0057 và 0058 là T270; T253-C dùng 0061. `migrate.mjs` áp mọi file chưa có trong
`_migrations` theo tên, nên 0059 vào trước vẫn chạy; file này chỉ tham chiếu `drivers`, `sessions`.

## Thay đổi

### `driver_push_devices`

| Cột | Ghi chú |
|---|---|
| `id` | identity |
| `driver_id` | FK `drivers(user_id)`, index |
| `login_session_id uuid` | claim `sid` của access token (= jti refresh token); NULL với token cũ / đăng nhập dev |
| `token_version int` | claim `ver` lúc đăng ký (đăng nhập dev: `users.token_version` lúc đó). Còn hiệu lực khi bằng `users.token_version` |
| `registration_kind` | `fid` (Firebase Installation ID) \| `token` (registration token cũ) |
| `registration_id` | mã Firebase, UNIQUE, `[A-Za-z0-9_:.-]` 10–1024 ký tự (UNIQUE btree chỉ chứa được khoảng 2704 byte mỗi khoá). NULL khi đã thu hồi |
| `platform` | `android` |
| `last_seen_at` | cập nhật mỗi lần app đăng ký lại |
| `revoked_at`, `revoked_reason` | `logout`, `logout_all`, `replaced`, `unregistered`, `app_request` |

CHECK `(revoked_at IS NULL) = (registration_id IS NOT NULL)` và `(revoked_at IS NULL) = (revoked_reason IS NULL)`:
thu hồi thì xoá mã Firebase nhưng giữ dòng để lịch sử gửi còn trỏ tới. Index partial
`(driver_id, last_seen_at) WHERE revoked_at IS NULL` cho trần 10 thiết bị và `enqueue`; index partial
`login_session_id` cho đăng xuất theo jti.

### `session_notifications`

Vừa là hàng đợi (giữ chỗ có hạn qua `billing/due-rows.ts`) vừa là nhật ký.

- `kind`: `target_soc_reached`, `charging_ended`, `idle_grace_ending`, `idle_fee_started`.
- `episode_at`: lần ngừng sạc mà thông báo thuộc về. Xe có thể ngừng 30 phút rồi sạc lại và ngừng
  thật; chặn trùng theo phiên thì lần sau khách bị tính phí mà không được nhắc. `target_soc_reached`
  dùng lúc bắt đầu phiên nên chỉ gửi một lần. `notice_at`: mốc thật của sự kiện.
- `channel` `push` | `email`; `device_id` có ⇔ `push`.
- `title`, `body`: nội dung đã gửi (1–120, 1–500 ký tự). Không chứa số dư, email, số điện thoại, tên.
- `status`: `pending`, `sent`, `failed`, `cancelled`, `expired`, `skipped`; `status_reason` mã ngắn
  `[a-z0-9_]{1,40}`. `sent_at` có ⇔ `sent`.
- `expires_at`; `attempt_count`, `next_attempt_at` (khi đang gửi là hạn lease), `unfinished_claims`;
  `provider_message_id` (≤ 300).
- `UNIQUE NULLS NOT DISTINCT (session_id, kind, episode_at, channel, device_id)`: chống trùng, email
  (`device_id` NULL) cũng chỉ một dòng.
- Partial index `(next_attempt_at) WHERE status = 'pending'`; index `session_id`, `driver_id`, `device_id`.

FK NO ACTION (C3). Không backfill.

## Cách kiểm

```bash
cd apps/csms
DATABASE_URL=postgresql://powerme:powerme@127.0.0.1:54330/powerme_test \
  node scripts/run-jest.cjs --runInBand test/migration-0059
```

Ghi chú: biểu thức chính quy của Postgres không nhận số lặp quá 255 (`{10,1024}` lỗi
`invalid repetition count`), nên CHECK mã Firebase tách thành `~ '^[A-Za-z0-9_:.-]+$'` + `char_length`.
