import { FirstPasswordPage, ResetPasswordPage } from '../pages/PasswordPages';
import { ProfilePage } from '../pages/ProfilePage';
import { VehicleModelDetailPage } from '../pages/admin/VehicleModelDetailPage';
import { ReservationsPage } from '../features/reservations/ReservationsPage';
import { ReservationDetailPage } from '../features/reservations/ReservationDetailPage';
/**
 * Routes = the states of Fig 10 (Operator Dashboard) and Fig 11 (Admin Console), numbered as SRS
 * Table 5. Each later slice adds its screen as a child of its area.
 */
import { Navigate, useLocation, type RouteObject } from 'react-router';
import { homePath } from '../core/auth/authSlice';
import { useAppSelector } from '../core/store/store';
import { AppShell } from '../layouts/AppShell';
import { ChargePointModelPage } from '../pages/admin/ChargePointModelPage';
import { RfidCardPage } from '../pages/admin/RfidCardPage';
import { AdminFaultsPage } from '../pages/admin/AdminFaultsPage';
import { AdminHomePage } from '../pages/admin/AdminHomePage';
import { AdminPriceSimulatorPage } from '../pages/admin/AdminPriceSimulatorPage';
import { PricingLabPage } from '../pages/admin/PricingLabPage';
import { CompetitorPricesPage } from '../pages/admin/CompetitorPricesPage';
import { AdminRevenuePage } from '../pages/admin/AdminRevenuePage';
import { AdminSiteCreatePage } from '../pages/admin/AdminSiteCreatePage';
import { AdminSitePage } from '../pages/admin/AdminSitePage';
import { AdminSitesPage } from '../pages/admin/AdminSitesPage';
import { AdminSessionsPage } from '../pages/admin/AdminSessionsPage';
import { BillingExceptionsPage } from '../pages/admin/BillingExceptionsPage';
import { PaymentRefundPage } from '../pages/admin/PaymentRefundPage';
import { PaymentTopUpPage } from '../pages/admin/PaymentTopUpPage';
import { CustomerDetailPage } from '../pages/admin/CustomerDetailPage';
import { CustomersPage } from '../pages/admin/CustomersPage';
import { ChargePointModelsPage } from '../pages/admin/ChargePointModelsPage';
import { AdminChargePointsPage } from '../pages/admin/AdminChargePointsPage';
import { RfidCardsPage } from '../pages/admin/RfidCardsPage';
import { StaffDetailPage } from '../pages/admin/StaffDetailPage';
import { StaffPage } from '../pages/admin/StaffPage';
import { VehicleModelsPage } from '../pages/admin/VehicleModelsPage';
import { LoginPage } from '../pages/LoginPage';
import { ChargePointDetailPage } from '../pages/operator/ChargePointDetailPage';
import { ChargePointListPage } from '../pages/operator/ChargePointListPage';
import { OnboardingPage } from '../pages/operator/OnboardingPage';
import { FaultAlertsPage } from '../pages/operator/FaultAlertsPage';
import { OperatorHomePage } from '../pages/operator/OperatorHomePage';
import { PromotionsPage } from '../pages/pricing/PromotionsPage';
import { TariffPlanPage } from '../pages/pricing/TariffPlanPage';
import { TariffsPage } from '../pages/pricing/TariffsPage';
import { RevenuePage } from '../pages/operator/RevenuePage';
import { AssignedStationsPage, StationPage } from '../pages/operator/StationPage';
import { RequireRole } from './RequireRole';
// T223 Phiên sạc (list + detail page, Operator and Admin)
import { FaultDetailPage } from '../features/alerts/FaultDetailPage';
import { SessionDetailPage } from '../features/sessions/SessionDetailPage';
import { SessionQueueRedirect, SessionsPage } from '../pages/operator/SessionsPage';

/**
 * T210c: "Giá & khuyến mãi" (one page with tabs) became the "Bảng giá & khuyến mãi" group with
 * two pages. Old links keep working: `?tab=promotions` → Khuyến mãi, anything else → Biểu giá.
 */
function PricingRedirect({ base }: { base: '/admin' | '/operator' }) {
  const { search } = useLocation();
  const promotions = new URLSearchParams(search).get('tab') === 'promotions';
  return <Navigate to={`${base}/${promotions ? 'promotions' : 'tariffs'}`} replace />;
}

/**
 * T233 "Giao dịch thanh toán" became tabs of "Doanh thu & giao dịch": old links keep their tab
 * (Nạp tiền when none) and filters.
 */
function PaymentsRedirect() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (!params.get('tab')) params.set('tab', 'top-ups');
  return <Navigate to={`/admin/revenue?${params}`} replace />;
}

function RootRedirect() {
  const user = useAppSelector((s) => s.auth.user);
  return <Navigate to={user ? homePath(user.role) : '/operator/login'} replace />;
}

export const routes: RouteObject[] = [
  { path: '/', element: <RootRedirect /> },
  { path: '/operator/login', element: <LoginPage role="operator_staff" /> }, // 16
  { path: '/admin/login', element: <LoginPage role="admin" /> }, // 26
  // T272: forced change of the Admin-set password (per area, like login) and the emailed reset link.
  // No self-service "forgot password": an Admin sends the link (Staff page).
  { path: '/operator/first-password', element: <FirstPasswordPage role="operator_staff" /> },
  { path: '/admin/first-password', element: <FirstPasswordPage role="admin" /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  {
    path: '/operator',
    element: (
      <RequireRole role="operator_staff">
        <AppShell />
      </RequireRole>
    ),
    children: [
      { index: true, element: <OperatorHomePage /> }, // 17
      { path: 'reservations', element: <ReservationsPage scope="operator" /> },
      { path: 'reservations/:number', element: <ReservationDetailPage scope="operator" /> },
      { path: 'charge-points', element: <ChargePointListPage /> }, // 18
      { path: 'charge-points/onboard', element: <OnboardingPage /> }, // 19
      { path: 'charge-points/:id', element: <ChargePointDetailPage /> }, // 20
      { path: 'faults', element: <FaultAlertsPage /> }, // 21
      { path: 'faults/:id', element: <FaultDetailPage scope="operator" /> }, // 21, chi tiết sự cố
      // T223: "Phiên sạc" — one table with the sessions to decide (was screen 23) + session page.
      { path: 'sessions', element: <SessionsPage /> },
      { path: 'sessions/:id', element: <SessionDetailPage scope="operator" /> },
      { path: 'session-queue', element: <SessionQueueRedirect /> }, // 23 → Phiên sạc, Cần xử lý
      // 24 → T210c "Bảng giá & khuyến mãi": Biểu giá (list + plan page) and Khuyến mãi.
      { path: 'tariffs', element: <TariffsPage role="operator" /> },
      { path: 'tariffs/:id', element: <TariffPlanPage role="operator" /> },
      { path: 'promotions', element: <PromotionsPage role="operator" /> },
      { path: 'pricing', element: <PricingRedirect base="/operator" /> },
      { path: 'revenue', element: <RevenuePage /> }, // 25
      // Station detail (FE-07): outside Table 5, reached from screens 18, 20 and 25.
      { path: 'stations', element: <AssignedStationsPage /> }, // T173 Trạm sạc (nhóm "Trạm & trụ")
      { path: 'stations/:id', element: <StationPage /> },
      { path: 'profile', element: <ProfilePage /> }, // ADR-0035
      { path: '*', element: <Navigate to="/operator" replace /> },
    ],
  },
  {
    path: '/admin',
    element: (
      <RequireRole role="admin">
        <AppShell />
      </RequireRole>
    ),
    children: [
      { index: true, element: <AdminHomePage /> }, // 27
      { path: 'reservations', element: <ReservationsPage scope="admin" /> },
      { path: 'reservations/:number', element: <ReservationDetailPage scope="admin" /> },
      // T228: screen 28 split into Customers (drivers) and Staff accounts; the old path redirects.
      { path: 'customers', element: <CustomersPage /> },
      { path: 'customers/:id', element: <CustomerDetailPage /> },
      { path: 'staff', element: <StaffPage /> },
      { path: 'staff/:id', element: <StaffDetailPage /> }, // T246 (để lại từ T269)
      // T246: UI-43 "Gán trạm" merged into "Trạm sạc" ("…" → Gán nhân viên) and the staff screens.
      { path: 'site-assignments', element: <Navigate to="/admin/sites" replace /> },
      { path: 'profile', element: <ProfilePage /> }, // ADR-0035
      { path: 'users', element: <Navigate to="/admin/staff" replace /> }, // 28 (old path)
      { path: 'charge-points', element: <AdminChargePointsPage /> }, // 29 + 31 (tabs)
      // T226: the charge point page in Admin mode (any site).
      { path: 'charge-points/:id', element: <ChargePointDetailPage scope="admin" /> },
      { path: 'faults', element: <AdminFaultsPage /> }, // sự cố toàn hệ thống, chỉ đọc
      { path: 'faults/:id', element: <FaultDetailPage scope="admin" /> }, // chi tiết sự cố, chỉ đọc
      { path: 'sites', element: <AdminSitesPage /> }, // QA-25 Trạm sạc (nhóm "Trạm & trụ")
      { path: 'sites/new', element: <AdminSiteCreatePage /> }, // Tạo trạm, trang riêng
      { path: 'sites/:id', element: <AdminSitePage /> }, // T173 trang một trạm
      { path: 'charge-point-models', element: <ChargePointModelsPage /> }, // T173 Model trụ
      { path: 'charge-point-models/:id', element: <ChargePointModelPage /> },
      { path: 'sessions', element: <AdminSessionsPage /> }, // T151 → T223 Phiên sạc
      { path: 'sessions/:id', element: <SessionDetailPage scope="admin" /> }, // T223, sửa số tiền phiên
      { path: 'price-simulator', element: <AdminPriceSimulatorPage /> }, // T234 Giả lập giá
      { path: 'pricing-lab', element: <PricingLabPage /> }, // T257 Pricing Lab (UI-46)
      { path: 'competitor-prices', element: <CompetitorPricesPage /> }, // T257 Giá đối thủ (UI-47)
      { path: 'rfid-cards', element: <RfidCardsPage /> }, // 30
      { path: 'rfid-cards/:id', element: <RfidCardPage /> },
      { path: 'vehicle-models/:id', element: <VehicleModelDetailPage /> },
      { path: 'vehicle-models', element: <VehicleModelsPage /> }, // QA-24
      { path: 'network', element: <Navigate to="/admin/charge-points?view=monitor" replace /> }, // 31 → tab of Trụ sạc
      { path: 'billing', element: <BillingExceptionsPage /> }, // 32 (+ 33 sheets)
      // T210 → T210c "Bảng giá & khuyến mãi": Biểu giá (list + plan page) and Khuyến mãi.
      { path: 'tariffs', element: <TariffsPage role="admin" /> },
      { path: 'tariffs/:id', element: <TariffPlanPage role="admin" /> },
      { path: 'promotions', element: <PromotionsPage role="admin" /> },
      { path: 'pricing', element: <PricingRedirect base="/admin" /> },
      { path: 'payments', element: <PaymentsRedirect /> }, // T233 → tabs of Doanh thu & giao dịch
      { path: 'payments/top-ups/:id', element: <PaymentTopUpPage /> }, // T233 chi tiết nạp tiền
      { path: 'payments/refunds/:id', element: <PaymentRefundPage /> }, // T233b chi tiết hoàn tiền
      { path: 'revenue', element: <AdminRevenuePage /> }, // 35
      { path: '*', element: <Navigate to="/admin" replace /> },
    ],
  },
  { path: '*', element: <RootRedirect /> },
];
