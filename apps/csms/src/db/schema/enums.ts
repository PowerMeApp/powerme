/**
 * Enum Postgres (`CREATE TYPE ... AS ENUM`) dùng chung cho toàn schema.
 *
 * Giá trị PHẢI khớp chính xác với state machine T12/T13 và migration
 * `drizzle/0000_init.sql` … `drizzle/0003_billing-wf02.sql`. Thêm giá trị mới = thêm
 * migration `ALTER TYPE ... ADD VALUE` (giá trị mới không dùng được trong cùng transaction).
 */
import { pgEnum } from 'drizzle-orm/pg-core';

// ---- users ----
export const userRoleEnum = pgEnum('user_role', ['driver', 'operator_staff', 'admin']);
export const userAccountStatusEnum = pgEnum('user_account_status', [
  'active',
  'suspended',
  'closed',
]);
export const staffRoleEnum = pgEnum('staff_role', ['manager', 'technician']);
/** 0044 (T228): sự kiện của state machine tài khoản (`users/account-state-machine.ts`). */
export const userStatusEventEnum = pgEnum('user_status_event', [
  'lock',
  'unlock',
  'self_close',
  'admin_close',
]);

// ---- stations ----
export const operatorStatusEnum = pgEnum('operator_status', ['active', 'suspended', 'closed']);
/**
 * Vòng đời HÀNH CHÍNH của trụ (STM-3 v0.3, ADR-0016 D-C). Kết nối online/offline KHÔNG nằm ở đây:
 * xem `charge_points.is_online`. Giá trị `offline` là LEGACY (trước T61 registry ghi nó khi socket
 * đóng): migration 0002 chuyển hàng cũ sang `in_service` + `is_online=false`, code không còn ghi
 * giá trị này. Không xoá được khỏi enum Postgres một cách an toàn nên để nguyên.
 */
export const chargePointLifecycleEnum = pgEnum('charge_point_lifecycle', [
  'registered',
  'awaiting_connection',
  'in_service',
  'offline', // legacy — không còn được ghi (T61)
  'disabled',
  'decommissioned',
]);
/** Đủ 9 giá trị ChargePointStatus của OCPP 1.6, giữ nguyên chữ hoa/thường (T13). */
export const connectorStatusEnum = pgEnum('connector_status', [
  'Available',
  'Preparing',
  'Charging',
  'SuspendedEVSE',
  'SuspendedEV',
  'Finishing',
  'Reserved',
  'Unavailable',
  'Faulted',
]);
export const connectorTypeEnum = pgEnum('connector_type', ['ccs2', 'chademo', 'gbt', 'type2']);

// ---- sessions ----
export const sessionStatusEnum = pgEnum('session_status', [
  'pending',
  'active',
  'paused',
  'stopping',
  'closed',
  'review',
  'reconciled',
  'orphaned',
  'failed',
]);
export const sessionOriginEnum = pgEnum('session_origin', [
  'app_qr',
  'rfid',
  'hmi_password',
  'free_vend',
]);
// `free` bỏ ở migration 0009 (01/11/2026): free vend → unattributed, phân biệt qua origin.
// `station_wallet` bỏ ở migration 0016 (T109/T110): không còn thẻ ví, phiên cũ → unattributed.
export const paymentModeEnum = pgEnum('payment_mode', ['csms_billed', 'unattributed']);
export const billingModeEnum = pgEnum('billing_mode', [
  'full',
  'timed',
  'energy_kwh',
  'amount_vnd',
]);
export const pauseCauseEnum = pgEnum('pause_cause', ['ev', 'evse']);
// `wallet` (thẻ trả trước, trụ tự trừ) bỏ ở migration 0016 (T109/T110); thẻ cũ → online.
export const rfidCardKindEnum = pgEnum('rfid_card_kind', ['online', 'free_vend']);
export const rfidCardStatusEnum = pgEnum('rfid_card_status', ['unlinked', 'active', 'blocked']);

// ---- tariffs ----
export const tariffBandEnum = pgEnum('tariff_band', ['off_peak', 'normal', 'peak']);
export const discountTypeEnum = pgEnum('discount_type', ['percent', 'fixed_vnd']);

// ---- reconciliation ----
export const reconciliationRecordTypeEnum = pgEnum('reconciliation_record_type', [
  'replay',
  'duplicate',
  'meter_gap',
  'orphan_stop',
  'unknown_id_tag',
  'conflict',
  'late_sample',
  'tariff_clock_fallback',
  'tariff_clock_offset',
  'tariff_boundary_interpolated',
]);

// ---- billing ----
export const creditAccountStatusEnum = pgEnum('credit_account_status', [
  'active',
  'in_shortfall',
  'closed',
]);
export const creditTransactionTypeEnum = pgEnum('credit_transaction_type', [
  'top_up',
  'session_debit',
  'refund',
  'adjustment',
  // Migration 0010 (ERD alignment, BR-P27): phí no-show của đặt chỗ là một dòng sổ cái.
  'reservation_fee',
  // Migration 0061 (T253 phần C, BR-P67): phí chiếm chỗ sau khi sạc xong, một dòng mỗi phiên.
  'idle_fee',
  // Migration 0063 (T259, BR-P72): phí gói thành viên, nối qua subscription_periods.
  'subscription_fee',
]);
/**
 * Migration 0036 (T162): lý do của dòng credit `adjustment` (bắt buộc ⇔ adjustment).
 * 0038 (T151) thêm `session_correction`: Admin trả lại tiền của một phiên.
 */
export const creditAdjustmentReasonEnum = pgEnum('credit_adjustment_reason', [
  'manual',
  'closure_non_refundable',
  'closure_waiver',
  'session_correction',
]);
export const topUpStatusEnum = pgEnum('top_up_status', [
  'pending',
  'credited',
  'failed',
  'expired',
  'refunded',
]);
/**
 * Ngoại lệ top-up cho Billing Exceptions (migration 0021, T32 Phần 6). `loyalty_error`: đã cộng
 * tiền nhưng sổ điểm hỏng nên không trừ điểm (Phần 6). `unresolved_04` / `unresolved_07`: querydr
 * tới hạn vẫn chưa ngã ngũ, top-up chuyển `expired` (Phần 8). `retry_exhausted` (0027, T32 Phần 8c):
 * vòng quét giữ chỗ quá `UNFINISHED_CLAIM_LIMIT` lần liên tiếp không ra kết quả, top-up chuyển `expired`.
 */
export const topUpExceptionKindEnum = pgEnum('top_up_exception_kind', [
  'unresolved_04',
  'unresolved_07',
  'loyalty_error',
  'retry_exhausted',
]);
/**
 * Loại lần trả mâu thuẫn (migration 0024, T32 Phần 8b). `extra_payment`: đã có khoản trễ, thêm
 * lần trả khác giao dịch. `amount_differs`: cùng giao dịch đã cộng / đã ghi khoản trễ, khác số tiền.
 */
export const topUpPaymentConflictReasonEnum = pgEnum('top_up_payment_conflict_reason', [
  'extra_payment',
  'amount_differs',
]);
/** Đường nhận kết quả thanh toán VNPay (migration 0024). */
export const paymentResultSourceEnum = pgEnum('payment_result_source', [
  'ipn',
  'querydr',
  'recheck',
]);
export const eInvoiceStatusEnum = pgEnum('e_invoice_status', [
  'requested',
  'issued',
  'failed',
  'needs_review',
]);
/**
 * `restore` thêm ở migration 0003 (BR-P37: trả điểm đã dùng cho top-up bị hoàn). `adjust` lo bút
 * toán bù cho phiên bị sửa/hoàn. Quyết định 26/10/2026: KHÔNG dùng tên earned/redeemed/… của ERD.
 */
export const loyaltyTransactionTypeEnum = pgEnum('loyalty_transaction_type', [
  'earn',
  'redeem',
  'expire',
  'adjust',
  'restore',
]);
/** Loại lỗi lần gọi nhà cung cấp HĐĐT gần nhất (BR-P44, migration 0003). */
export const eInvoiceErrorKindEnum = pgEnum('e_invoice_error_kind', ['transient', 'data']);
/**
 * Hoàn tiền về nguồn thanh toán (STM-10, migration 0012). `account_closure` do hệ thống tạo khi
 * đóng tài khoản (SD-2f); hai loại còn lại do Admin quyết (SD-2e).
 */
export const refundKindEnum = pgEnum('refund_kind', ['top_up', 'late_payment', 'account_closure']);
/**
 * STM-10. `done` = VNPay đã nhận yêu cầu hoàn (RC 00 + TS 00 / 05 / 06, hoặc querydr thấy lệnh hoàn);
 * không có nghĩa tiền đã về tài khoản tài xế (VNPay / ngân hàng chuyển sau, ta không có kênh báo về).
 */
export const refundStatusEnum = pgEnum('refund_status', ['requested', 'done', 'failed']);
/**
 * T233 (migration 0050): điều chỉnh credit thủ công. `pending_approval` (vượt ngưỡng, chờ Admin khác
 * duyệt) → `applied` | `rejected` (billing/credit-adjustment-state-machine.ts).
 */
export const creditAdjustmentStatusEnum = pgEnum('credit_adjustment_status', [
  'pending_approval',
  'applied',
  'rejected',
]);
/** T233: lý do nội bộ của điều chỉnh thủ công, không trả cho app (khác `credit_adjustment_reason`). */
export const manualAdjustmentReasonEnum = pgEnum('manual_adjustment_reason', [
  'compensation',
  'cs_promotion',
  'correction',
  'other',
]);
/** T233: lịch sử trạng thái `top_ups` (STM-4) / `refunds` (STM-10). */
export const paymentStatusEventKindEnum = pgEnum('payment_status_event_kind', ['top_up', 'refund']);
/** T233. `recheck`, `return` có trong enum nhưng không có đường ghi (billing/payment-status-events.ts). */
export const paymentStatusEventSourceEnum = pgEnum('payment_status_event_source', [
  'create',
  'ipn',
  'querydr',
  'expire',
  'admin',
  'recheck',
  'return',
  'system',
]);

// ---- ops ----
export const faultSourceEnum = pgEnum('fault_source', ['ocpp', 'driver_report', 'operator']);
export const faultEventStatusEnum = pgEnum('fault_event_status', [
  'raised',
  'acknowledged',
  'resetting',
  'resolved',
]);
export const maintenanceTicketStatusEnum = pgEnum('maintenance_ticket_status', [
  'open',
  'in_progress',
  'closed',
]);
export const reservationStatusEnum = pgEnum('reservation_status', [
  'active',
  'fulfilled',
  'cancelled_free',
  'cancelled_late',
  'expired_no_show',
  'voided',
]);
export const reservationHoldModeEnum = pgEnum('reservation_hold_mode', [
  'reserve_now',
  'csms_only',
]);

// ---- ocpp-gateway ----
export const ocppDirectionEnum = pgEnum('ocpp_direction', ['in', 'out']);
/** Vòng đời lệnh CSMS → trụ (bảng remote_commands, migration 0001). */
export const remoteCommandStatusEnum = pgEnum('remote_command_status', [
  'pending',
  'sent',
  'accepted',
  'rejected',
  'timeout',
  'failed',
]);
