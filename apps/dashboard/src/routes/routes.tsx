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
import { AdminHomePage } from '../pages/admin/AdminHomePage';
import { AdminPriceSimulatorPage } from '../pages/admin/AdminPriceSimulatorPage';
import { AdminRevenuePage } from '../pages/admin/AdminRevenuePage';
import { AdminSitePage } from '../pages/admin/AdminSitePage';
import { AdminSitesPage } from '../pages/admin/AdminSitesPage';
import { AdminSessionsPage } from '../pages/admin/AdminSessionsPage';
import { BillingExceptionsPage } from '../pages/admin/BillingExceptionsPage';
import { PaymentsPage } from '../pages/admin/PaymentsPage';
import { PaymentRefundPage } from '../pages/admin/PaymentRefundPage';
import { PaymentTopUpPage } from '../pages/admin/PaymentTopUpPage';
import { CustomerDetailPage } from '../pages/admin/CustomerDetailPage';
import { CustomersPage } from '../pages/admin/CustomersPage';
import { ChargePointModelsPage } from '../pages/admin/ChargePointModelsPage';
import { DeviceRegistryPage } from '../pages/admin/DeviceRegistryPage';
import { NetworkMonitorPage } from '../pages/admin/NetworkMonitorPage';
import { RfidCardsPage } from '../pages/admin/RfidCardsPage';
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
import { AssignedStationRedirect, StationPage } from '../pages/operator/StationPage';
import { RequireRole } from './RequireRole';
// T223 Phiên sạc (list + detail page, Operator and Admin)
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

function RootRedirect() {
  const user = useAppSelector((s) => s.auth.user);
  return <Navigate to={user ? homePath(user.role) : '/operator/login'} replace />;
}

export const routes: RouteObject[] = [
  { path: '/', element: <RootRedirect /> },
  { path: '/operator/login', element: <LoginPage role="operator_staff" /> }, // 16
  { path: '/admin/login', element: <LoginPage role="admin" /> }, // 26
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
      { path: 'stations', element: <AssignedStationRedirect /> }, // T173 Trạm sạc (nhóm "Trạm & trụ")
      { path: 'stations/:id', element: <StationPage /> },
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
      { path: 'users', element: <Navigate to="/admin/staff" replace /> }, // 28 (old path)
      { path: 'charge-points', element: <DeviceRegistryPage /> }, // 29
      // T226: the charge point page in Admin mode (any site).
      { path: 'charge-points/:id', element: <ChargePointDetailPage scope="admin" /> },
      { path: 'sites', element: <AdminSitesPage /> }, // QA-25 Trạm sạc (nhóm "Trạm & trụ")
      { path: 'sites/:id', element: <AdminSitePage /> }, // T173 trang một trạm
      { path: 'charge-point-models', element: <ChargePointModelsPage /> }, // T173 Model trụ
      { path: 'sessions', element: <AdminSessionsPage /> }, // T151 → T223 Phiên sạc
      { path: 'sessions/:id', element: <SessionDetailPage scope="admin" /> }, // T223, sửa số tiền phiên
      { path: 'price-simulator', element: <AdminPriceSimulatorPage /> }, // T234 Giả lập giá
      { path: 'rfid-cards', element: <RfidCardsPage /> }, // 30
      { path: 'vehicle-models/:id', element: <VehicleModelDetailPage /> },
      { path: 'vehicle-models', element: <VehicleModelsPage /> }, // QA-24
      { path: 'network', element: <NetworkMonitorPage /> }, // 31
      { path: 'billing', element: <BillingExceptionsPage /> }, // 32 (+ 33 sheets)
      // T210 → T210c "Bảng giá & khuyến mãi": Biểu giá (list + plan page) and Khuyến mãi.
      { path: 'tariffs', element: <TariffsPage role="admin" /> },
      { path: 'tariffs/:id', element: <TariffPlanPage role="admin" /> },
      { path: 'promotions', element: <PromotionsPage role="admin" /> },
      { path: 'pricing', element: <PricingRedirect base="/admin" /> },
      { path: 'payments', element: <PaymentsPage /> }, // T233 Giao dịch thanh toán
      { path: 'payments/top-ups/:id', element: <PaymentTopUpPage /> }, // T233 chi tiết nạp tiền
      { path: 'payments/refunds/:id', element: <PaymentRefundPage /> }, // T233b chi tiết hoàn tiền
      { path: 'revenue', element: <AdminRevenuePage /> }, // 35
      { path: '*', element: <Navigate to="/admin" replace /> },
    ],
  },
  { path: '*', element: <RootRedirect /> },
];
