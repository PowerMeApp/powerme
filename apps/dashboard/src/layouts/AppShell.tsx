/**
 * Frame after sign-in (Mantine AppShell): left navigation (brand, this area's screens, Đăng xuất)
 * and a top bar with the signed-in user (SRS: log out from every signed-in screen). Under 62em (md) the
 * navigation folds behind a menu button. The navigation lists only screens that exist; pending
 * work shows as a red count on its item (Operator: open faults, sessions to handle; the Admin's
 * pending work is on its home page). Related screens sit in dropdown groups (NavGroup) so each
 * side has only a handful of top-level entries.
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
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink as RouterNavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { CountBadge } from '../components/CountBadge';
import { Icon } from '../components/Icon';
import { api, errorMessage, useOperatorMeQuery, useOperatorSummaryQuery } from '../core/api/api';
import { homePath, loggedOut, loginPath } from '../core/auth/authSlice';
import { useAppDispatch, useAppSelector } from '../core/store/store';
import { SiteSwitcher, useSwitchSite } from '../features/sites/SiteSwitcher';
import { ROLE } from '../features/users/format';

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
 * A dropdown of related screens in the navigation (T173 "Trạm & trụ"). It opens by itself when the
 * app moves to one of its screens (link, back button), but can still be folded while on that screen.
 * On one of its screens the group is highlighted too (fully while folded, lighter while open, where
 * the screen's own link carries the full highlight). The chevron always shows; a badge sits next to
 * the label while folded, so it never replaces the chevron.
 */
function NavGroup({
  label,
  icon,
  match,
  badge,
  children,
}: {
  label: string;
  icon: Parameters<typeof Icon>[0]['name'];
  /** Paths of the group's screens. */
  match: RegExp;
  /** Pending work inside the group, shown on the group while it is folded. */
  badge?: ReactNode;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  const inside = match.test(pathname);
  const [opened, setOpened] = useState(inside);
  // Open on arriving at another screen of the group, not on every render, so it can be folded.
  const [shownPath, setShownPath] = useState(pathname);
  if (pathname !== shownPath) {
    setShownPath(pathname);
    if (inside && !opened) setOpened(true);
  }
  return (
    <NavLink
      className={`nav-link nav-group${inside ? ' nav-group-inside' : ''}`}
      label={
        opened || !badge ? (
          label
        ) : (
          <span className="nav-group-label">
            {label}
            {badge}
          </span>
        )
      }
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

const ADMIN_STATIONS =
  /^\/admin\/(sites|site-assignments|charge-points|charge-point-models|network|faults)(\/|$)/;
const ADMIN_CUSTOMERS = /^\/admin\/(customers|rfid-cards|vehicle-models)(\/|$)/;
const ADMIN_FINANCE = /^\/admin\/(revenue|payments|billing)(\/|$)/;
const OPERATOR_STATIONS = /^\/operator\/(stations|charge-points|faults)(\/|$)/;
/** T210c "Bảng giá & khuyến mãi": Biểu giá (and a plan's page), Khuyến mãi, Admin's Giả lập giá. */
const PRICING = /^\/(admin|operator)\/(tariffs|promotions|price-simulator)(\/|$)/;

function PricingGroup({
  base,
  simulator,
  onNavigate,
}: {
  base: string;
  simulator?: boolean;
  onNavigate: () => void;
}) {
  return (
    <NavGroup label="Bảng giá & khuyến mãi" icon="tag" match={PRICING}>
      <Item to={`${base}/tariffs`} icon="revenue" label="Biểu giá" onNavigate={onNavigate} />
      <Item to={`${base}/promotions`} icon="tag" label="Khuyến mãi" onNavigate={onNavigate} />
      {simulator && (
        <Item
          to={`${base}/price-simulator`}
          icon="revenue"
          label="Giả lập giá"
          onNavigate={onNavigate}
        />
      )}
    </NavGroup>
  );
}

export function AppShell() {
  const user = useAppSelector((s) => s.auth.user);
  const pickedSite = useAppSelector((s) => s.auth.siteId);
  const switchSite = useSwitchSite();
  const [siteLost, setSiteLost] = useState(false);
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const [opened, { toggle, close }] = useDisclosure(false);
  const admin = user?.role === 'admin';
  const isProfile = useLocation().pathname.endsWith('/profile');
  const me = useOperatorMeQuery(undefined, {
    skip: admin || !user,
    refetchOnMountOrArgChange: true,
  });
  const assigned = Boolean(me.data?.site_id);
  // T246: the picked station was unassigned meanwhile (404) → back to the CSMS default station.
  const stalePick = Boolean(
    pickedSite && me.isError && me.error && 'status' in me.error && me.error.status === 404,
  );
  useEffect(() => {
    if (!stalePick) return;
    setSiteLost(true);
    switchSite(null);
  }, [stalePick, switchSite]);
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
          {!admin && me.data?.site_id && <SiteSwitcher current={me.data.site_id} />}
          <div className="who">
            {user.full_name}
            <small>
              {admin
                ? 'Quản trị viên · toàn nền tảng'
                : `${ROLE.operator_staff} · ${user.operator_name ?? ''}`}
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
                <NavGroup
                  label="Trạm & trụ"
                  icon="station"
                  match={OPERATOR_STATIONS}
                  badge={<CountBadge count={summary?.open_faults?.total} label="sự cố đang mở" />}
                >
                  <Item to="/operator/stations" icon="site" label="Trạm sạc" onNavigate={close} />
                  <Item
                    to="/operator/charge-points"
                    icon="plug"
                    label="Trụ sạc"
                    onNavigate={close}
                  />
                  <Item
                    to="/operator/faults"
                    icon="alert"
                    label="Cảnh báo sự cố"
                    onNavigate={close}
                    badge={<CountBadge count={summary?.open_faults?.total} label="sự cố đang mở" />}
                  />
                </NavGroup>
                <Item
                  to="/operator/sessions"
                  icon="charging"
                  label="Phiên sạc"
                  onNavigate={close}
                  badge={<CountBadge count={pendingSessions} label="phiên cần xử lý" />}
                />
                <PricingGroup base="/operator" onNavigate={close} />
                <Item to="/operator/revenue" icon="revenue" label="Doanh thu" onNavigate={close} />
              </>
            )}
            {admin && (
              <>
                <NavGroup label="Trạm & trụ" icon="station" match={ADMIN_STATIONS}>
                  <Item to="/admin/sites" icon="site" label="Trạm sạc" onNavigate={close} />
                  <Item
                    to="/admin/site-assignments"
                    icon="users"
                    label="Gán trạm"
                    onNavigate={close}
                  />
                  <Item to="/admin/charge-points" icon="plug" label="Trụ sạc" onNavigate={close} />
                  <Item
                    to="/admin/charge-point-models"
                    icon="model"
                    label="Model trụ"
                    onNavigate={close}
                  />
                  <Item to="/admin/faults" icon="alert" label="Cảnh báo sự cố" onNavigate={close} />
                </NavGroup>
                <Item to="/admin/sessions" icon="charging" label="Phiên sạc" onNavigate={close} />
                <NavGroup label="Khách hàng & thẻ" icon="users" match={ADMIN_CUSTOMERS}>
                  <Item to="/admin/customers" icon="users" label="Khách hàng" onNavigate={close} />
                  <Item to="/admin/rfid-cards" icon="card" label="Thẻ RFID" onNavigate={close} />
                  <Item to="/admin/vehicle-models" icon="car" label="Mẫu xe" onNavigate={close} />
                </NavGroup>
                <PricingGroup base="/admin" simulator onNavigate={close} />
                <NavGroup label="Tài chính" icon="cash" match={ADMIN_FINANCE}>
                  <Item
                    to="/admin/revenue"
                    icon="revenue"
                    label="Doanh thu & giao dịch"
                    onNavigate={close}
                  />
                  <Item
                    to="/admin/billing"
                    icon="receipt"
                    label="Ngoại lệ thanh toán"
                    onNavigate={close}
                  />
                </NavGroup>
                <Item to="/admin/staff" icon="users" label="Tài khoản nhân sự" onNavigate={close} />
              </>
            )}
          </nav>
        </Shell.Section>
        <Shell.Section className="rail-foot">
          <Item
            to={`${homePath(user.role)}/profile`}
            icon="users"
            label="Hồ sơ của tôi"
            onNavigate={close}
          />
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
          {siteLost && !admin && (
            <Notice tone="warn" role="status" onClose={() => setSiteLost(false)}>
              Trạm bạn đang chọn không còn được giao cho tài khoản này. Đã chuyển về trạm mặc định.
            </Notice>
          )}
          {/* ADR-0035: an Operator with no station can still open their own profile. */}
          {admin || isProfile || (assigned && !me.isError && !unassigned) ? (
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
