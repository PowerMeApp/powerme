/**
 * The actions on one staff account, shared by "Tài khoản nhân sự" (the row's "…" menu) and the
 * account's page (header buttons, the rarer ones in a "…" menu), so both always offer the same set:
 * Sửa, Đổi vai trò (master Admin, not oneself), Gán trạm (active Operator account), Bỏ gán trạm
 * (Operator account with stations), Gửi link đặt lại mật khẩu (T272: active, not oneself, an Admin
 * by the master only), Khoá / Mở khoá (not oneself, not closed). The CSMS checks again (ADR-0035).
 */
import {
  IconLock,
  IconLockOpen,
  IconMailForward,
  IconMapPin,
  IconMapPinOff,
  IconPencil,
  IconUserCog,
  type Icon,
} from '@tabler/icons-react';
import type { UserAccount } from '@powerme/shared';
import { useSoleOperator } from '../operators/useSoleOperator';
import { AssignStationsDialog } from '../sites/AssignStationsDialog';
import {
  EditUserDialog,
  LockDialog,
  ResetLinkDialog,
  RoleDialog,
  UnassignSiteDialog,
} from './UserDialogs';

export type StaffAction = 'edit' | 'role' | 'assign' | 'unassign' | 'reset_link' | 'lock';

export interface StaffActionItem {
  kind: StaffAction;
  label: string;
  icon: Icon;
  /** Shown as its own button on the account page (the rest go in its "…" menu). */
  main: boolean;
  danger?: boolean;
}

/** The actions the signed-in Admin may take on `u`, in menu order. */
export function staffActions(u: UserAccount, self: boolean, master: boolean): StaffActionItem[] {
  const staff = u.role === 'operator_staff';
  const active = u.account_status === 'active';
  const items: (StaffActionItem | false)[] = [
    { kind: 'edit', label: 'Sửa', icon: IconPencil, main: true },
    master && !self && { kind: 'role', label: 'Đổi vai trò', icon: IconUserCog, main: false },
    staff && active && { kind: 'assign', label: 'Gán trạm', icon: IconMapPin, main: true },
    staff &&
      (u.sites ?? []).length > 0 && {
        kind: 'unassign',
        label: 'Bỏ gán trạm',
        icon: IconMapPinOff,
        main: false,
      },
    !self &&
      active &&
      (u.role !== 'admin' || master) && {
        kind: 'reset_link',
        label: 'Gửi link đặt lại mật khẩu',
        icon: IconMailForward,
        main: false,
      },
    !self &&
      u.account_status !== 'closed' && {
        kind: 'lock',
        label: active ? 'Khoá' : 'Mở khoá',
        icon: active ? IconLock : IconLockOpen,
        main: true,
        danger: active,
      },
  ];
  return items.filter((i): i is StaffActionItem => !!i);
}

/** The dialog of one action. `onDone` gets the text to show once it succeeds. */
export function StaffActionDialog({
  action,
  user,
  onDone,
  onCancel,
  onStale,
}: {
  action: StaffAction;
  user: UserAccount;
  onDone: (text: string) => void;
  onCancel: () => void;
  onStale: () => void;
}) {
  const { operator } = useSoleOperator();
  const operators = operator ? [operator] : [];
  switch (action) {
    case 'edit':
      return <EditUserDialog user={user} onDone={onDone} onCancel={onCancel} />;
    case 'role':
      return <RoleDialog user={user} operators={operators} onDone={onDone} onCancel={onCancel} />;
    case 'assign':
      return <AssignStationsDialog userId={user.id} onDone={onDone} onClose={onCancel} />;
    case 'unassign':
      return <UnassignSiteDialog user={user} onDone={onDone} onCancel={onCancel} />;
    case 'reset_link':
      return <ResetLinkDialog user={user} onDone={onDone} onCancel={onCancel} />;
    case 'lock':
      return <LockDialog user={user} onDone={onDone} onCancel={onCancel} onStale={onStale} />;
  }
}
