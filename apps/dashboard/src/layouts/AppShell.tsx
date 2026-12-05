/**
 * Frame after sign-in (Mantine AppShell): left navigation (brand, this area's screens, Đăng xuất)
 * and a top bar with the signed-in user (SRS: log out from every signed-in screen). Under 62em (md) the
 * navigation folds behind a menu button. The navigation lists only screens that exist; pending
 * work shows as a red count on its item (Operator: open faults, sessions to handle; the Admin's
 * pending work is on its home page).
 */
import {
  AppShell as Shell,
  Burger,
  Button,
  Loader,
  Stack,
  Group,
  NavLink,
  ScrollArea,
  Text,
  UnstyledButton,
} from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { useState, type ReactNode } from 'react';
import { NavLink as RouterNavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { CountBadge } from '../components/CountBadge';
import { Icon } from '../components/Icon';
import { api, errorMessage, useOperatorMeQuery, useOperatorSummaryQuery } from '../core/api/api';
import { loggedOut, loginPath } from '../core/auth/authSlice';
import { useAppDispatch, useAppSelector } from '../core/store/store';
import { ROLE, STAFF_ROLE } from '../features/users/format';

import { Notice } from '../ui/Notice';
import { PageHeader } from '../ui/PageHeader';

function Item({
  to,
  icon,
  label,
  end,
  badge,
  onNavigate,
}: {
  to: string;
  icon: Parameters<typeof Icon>[0]['name'];
  label: string;
  end?: boolean;
  badge?: ReactNode;
  onNavigate: () => void;
}) {
  return (
    <NavLink
      component={RouterNavLink}
      to={to}
      end={end}
      className="nav-link"
      label={label}
      leftSection={<Icon name={icon} />}
      rightSection={badge}
      onClick={onNavigate}
    />
  );
}

/**
 * A dropdown of related screens in the navigation (T173 "Trạm & trụ"). It opens by itself when one
 * of its screens is shown (link, back button) and is marked active while folded over that screen.
 */
function NavGroup({
  label,
  icon,
  match,
  children,
}: {
  label: string;
  icon: Parameters<typeof Icon>[0]['name'];
  /** Paths of the group's screens. */
  match: RegExp;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const inside = match.test(pathname);
  const [opened, setOpened] = useState(inside);
  if (inside && !opened) setOpened(true);
  return (
    <NavLink
      className="nav-link nav-group"
      label={label}
      leftSection={<Icon name={icon} />}
      opened={opened}
      onChange={setOpened}
      active={inside && !opened}
      childrenOffset={28}
    >
      {children}
    </NavLink>
  );
}

const ADMIN_STATIONS = /^\/admin\/(sites|charge-points|charge-point-models)(\/|$)/;
const OPERATOR_STATIONS = /^\/operator\/(stations|charge-points)(\/|$)/;
/** T210c "Bảng giá & khuyến mãi": Biểu giá (and a plan's page) and Khuyến mãi. */
const PRICING = /^\/(admin|operator)\/(tariffs|promotions)(\/|$)/;

function PricingGroup({ base, onNavigate }: { base: string; onNavigate: () => void }) {
  return (
    <NavGroup label="Bảng giá & khuyến mãi" icon="tag" match={PRICING}>
      <Item to={`${base}/tariffs`} icon="revenue" label="Biểu giá" onNavigate={onNavigate} />
      <Item to={`${base}/promotions`} icon="tag" label="Khuyến mãi" onNavigate={onNavigate} />
    </NavGroup>
  );
}

export function AppShell() {
  const user = useAppSelector((s) => s.auth.user);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [opened, { toggle, close }] = useDisclosure(false);
  const admin = user?.role === 'admin';
  const me = useOperatorMeQuery(undefined, {
    skip: admin || !user,
    refetchOnMountOrArgChange: true,
  });
  const assigned = Boolean(me.data?.site_id);
  // Pending work on the menu: same summary as the home page, refreshed every 10 s.
  const {
    data: summary,
    error: summaryError,
    refetch: refetchSummary,
  } = useOperatorSummaryQuery(undefined, {
    skip: !assigned || admin,
    refetchOnMountOrArgChange: true,
    pollingInterval: 10_000,
    skipPollingIfUnfocused: true,
  });
  if (!user) return null;
  const pendingSessions =
    (summary?.sessions_to_review ?? 0) + (summary?.unattributed_sessions ?? 0);
  const unassigned =
    me.data?.site_id === null ||
    (me.isError && me.error && 'code' in me.error && me.error.code === 'site_not_assigned') ||
    (summaryError && 'code' in summaryError && summaryError.code === 'site_not_assigned');
  const home = admin ? '/admin' : '/operator';
  const area = admin ? 'Quản trị nền tảng' : 'Vận hành';

  return (
    <Shell
      className="shell"
      header={{ height: 60 }}
      navbar={{ width: 256, breakpoint: 'md', collapsed: { mobile: !opened } }}
      padding={0}
    >
      <Shell.Header className="topbar">
        <Group h="100%" px="lg" gap="md" wrap="nowrap">
          <Burger
            opened={opened}
            onClick={toggle}
            hiddenFrom="md"
            size="sm"
            aria-label={opened ? 'Đóng menu' : 'Mở menu'}
          />
          <UnstyledButton
            className="brand"
            onClick={() => navigate(home)}
            aria-label={`PowerMe, ${admin ? 'Trang quản trị' : 'Trang đơn vị vận hành'}`}
          >
            <img
              className="brand-mark"
              src="/brand/powerme-master-icon.png"
              alt=""
              width={34}
              height={33}
            />
            <span>
              <span className="brand-name">
                Power<b>Me</b>
              </span>
              <span className="brand-sub">
                {admin ? 'Trang quản trị' : 'Trang đơn vị vận hành'}
              </span>
            </span>
          </UnstyledButton>
          <div className="spacer" />
          <div className="who">
            {user.full_name}
            <small>
              {admin
                ? 'Quản trị viên · toàn nền tảng'
                : `${user.staff_role ? STAFF_ROLE[user.staff_role] : ROLE.operator_staff} · ${user.operator_name ?? ''}`}
            </small>
          </div>
        </Group>
      </Shell.Header>
      <Shell.Navbar className="rail">
        <Shell.Section grow component={ScrollArea} type="never">
          <nav aria-label={area}>
            <Text className="rail-section">{area}</Text>
            <Item to={home} end icon="dashboard" label="Tổng quan" onNavigate={close} />
            <Item to={`${home}/reservations`} icon="sessions" label="Đặt chỗ" onNavigate={close} />
            {!admin && (
              <>
                <NavGroup label="Trạm & trụ" icon="station" match={OPERATOR_STATIONS}>
                  <Item to="/operator/stations" icon="site" label="Trạm sạc" onNavigate={close} />
                  <Item
                    to="/operator/charge-points"
                    icon="plug"
                    label="Trụ sạc"
                    onNavigate={close}
                  />
                </NavGroup>
                <Item
                  to="/operator/faults"
                  icon="alert"
                  label="Cảnh báo sự cố"
                  onNavigate={close}
                  badge={<CountBadge count={summary?.open_faults?.total} label="sự cố đang mở" />}
                />
                <Item
                  to="/operator/sessions"
                  icon="charging"
                  label="Phiên sạc"
                  onNavigate={close}
                  badge={<CountBadge count={pendingSessions} label="phiên cần xử lý" />}
                />
                <PricingGroup base="/operator" onNavigate={close} />
              </>
            )}
            {admin && (
              <>
                <Item to="/admin/customers" icon="users" label="Khách hàng" onNavigate={close} />
                <Item to="/admin/staff" icon="users" label="Tài khoản nhân sự" onNavigate={close} />
                <Item
                  to="/admin/network"
                  icon="network"
                  label="Giám sát mạng lưới"
                  onNavigate={close}
                />
                <NavGroup label="Trạm & trụ" icon="station" match={ADMIN_STATIONS}>
                  <Item to="/admin/sites" icon="site" label="Trạm sạc" onNavigate={close} />
                  <Item
                    to="/admin/charge-points"
                    icon="plug"
                    label="Sổ đăng ký trụ"
                    onNavigate={close}
                  />
                  <Item
                    to="/admin/charge-point-models"
                    icon="model"
                    label="Model trụ"
                    onNavigate={close}
                  />
                </NavGroup>
                <Item to="/admin/sessions" icon="charging" label="Phiên sạc" onNavigate={close} />
                <Item to="/admin/rfid-cards" icon="card" label="Thẻ RFID" onNavigate={close} />
                <Item to="/admin/vehicle-models" icon="car" label="Mẫu xe" onNavigate={close} />
                <Item
                  to="/admin/billing"
                  icon="receipt"
                  label="Ngoại lệ thanh toán"
                  onNavigate={close}
                />
                <PricingGroup base="/admin" onNavigate={close} />
                <Item
                  to="/admin/payments"
                  icon="cash"
                  label="Giao dịch thanh toán"
                  onNavigate={close}
                />
              </>
            )}
            {admin && (
              <Item
                to="/admin/price-simulator"
                icon="revenue"
                label="Giả lập giá"
                onNavigate={close}
              />
            )}
            <Item
              to={admin ? '/admin/revenue' : '/operator/revenue'}
              icon="revenue"
              label={admin ? 'Giao dịch & doanh thu' : 'Doanh thu'}
              onNavigate={close}
            />
          </nav>
        </Shell.Section>
        <Shell.Section className="rail-foot">
          <NavLink
            component="button"
            type="button"
            className="nav-link"
            label="Đăng xuất"
            leftSection={<Icon name="logout" />}
            onClick={() => {
              dispatch(loggedOut());
              navigate(loginPath(user.role), { replace: true });
            }}
          />
        </Shell.Section>
      </Shell.Navbar>
      <Shell.Main className="main">
        <div className="content">
          {admin || (assigned && !me.isError && !unassigned) ? (
            <Outlet />
          ) : me.isFetching ? (
            <Loader size="sm" aria-label="Đang kiểm tra trạm được giao" />
          ) : (
            <Stack align="start">
              <PageHeader
                title={unassigned ? 'Chưa được giao trạm sạc' : 'Chưa tải được thông tin trạm'}
              />
              <Notice tone={unassigned ? 'warn' : 'error'} role="alert">
                {unassigned
                  ? 'Liên hệ quản trị viên để được giao trạm sạc. Sau khi được giao, chọn Kiểm tra lại để tiếp tục.'
                  : me.error
                    ? errorMessage(me.error)
                    : 'Không xác định được trạm của tài khoản này.'}
              </Notice>
              <Button
                variant="default"
                onClick={async () => {
                  const result = await me.refetch();
                  if (!result.data?.site_id) return;
                  if (me.data?.site_id !== result.data.site_id) {
                    // Queries without a site parameter must reload for the new assignment.
                    dispatch(api.util.resetApiState());
                  } else {
                    void refetchSummary();
                  }
                }}
              >
                Kiểm tra lại
              </Button>
            </Stack>
          )}
        </div>
      </Shell.Main>
    </Shell>
  );
}
