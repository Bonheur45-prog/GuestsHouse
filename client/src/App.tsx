import { canSomewhere, type Permission } from './contracts';
import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { Spinner } from './components/ui';
import { useSession } from './lib/session';
import { ChangePasswordScreen } from './screens/login/ChangePasswordScreen';
import { ChoosePasswordScreen, linkFromAddress } from './screens/login/LinkScreens';
import { LoginScreen } from './screens/login/LoginScreen';

const Today = lazy(() => import('./screens/today/TodayScreen'));
const FrontDesk = lazy(() => import('./screens/frontdesk/FrontDeskScreen'));
const Restaurant = lazy(() => import('./screens/restaurant/RestaurantScreen'));
const Reports = lazy(() => import('./screens/reports/ReportsScreen'));
const Stock = lazy(() => import('./screens/stock/StockScreen'));
const Laundry = lazy(() => import('./screens/laundry/LaundryScreen'));
const Maintenance = lazy(() => import('./screens/maintenance/MaintenanceScreen'));
const Housekeeping = lazy(() => import('./screens/housekeeping/HousekeepingScreen'));
const Money = lazy(() => import('./screens/money/MoneyScreen'));
const Settings = lazy(() => import('./screens/settings/SettingsScreen'));
const Platform = lazy(() => import('./screens/platform/PlatformScreen'));
const Reservations = lazy(() => import('./screens/records/ReservationsScreen'));
const StayPage = lazy(() => import('./screens/records/StayScreen'));
const GuestPage = lazy(() => import('./screens/records/GuestScreen'));
const RoomPage = lazy(() => import('./screens/records/RoomScreen'));
const Calendar = lazy(() => import('./screens/calendar/CalendarScreen'));
const Register = lazy(() => import('./screens/records/RegisterScreen'));
const Till = lazy(() => import('./screens/fullscreen/TillScreen'));
const KitchenDisplay = lazy(() => import('./screens/fullscreen/KitchenScreen'));
const MyRooms = lazy(() => import('./screens/fullscreen/MyRoomsScreen'));
const Staff = lazy(() => import('./screens/settings/StaffScreen'));
const RoomsPrices = lazy(() => import('./screens/rooms/RoomsPricesScreen'));

function Loading() {
  return (
    <div style={{ padding: 'var(--space-8)' }}>
      <Spinner />
    </div>
  );
}

function Gate({ any, children }: { any: Permission[]; children: ReactNode }) {
  const session = useSession();
  if (session.state.status !== 'in') return null;
  const access = session.state.view.access;
  if (!any.some((p) => canSomewhere(access, p))) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function App() {
  const session = useSession();
  const location = useLocation();
  const link = linkFromAddress();
  if (link) return <ChoosePasswordScreen kind={link.kind} token={link.token} />;
  if (session.state.status === 'starting') {
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
        <Spinner label="Opening" />
      </div>
    );
  }
  if (session.state.status === 'out') return <LoginScreen reason={session.state.reason} />;
  if (session.state.view.user.mustChangePassword && !session.state.offline)
    return <ChangePasswordScreen name={session.state.view.user.name} />;
  if (session.state.view.user.isPlatformAdmin && !session.state.view.company) {
    return (
      <Suspense fallback={<Loading />}>
        <Platform />
      </Suspense>
    );
  }
  // A device given to one job (the till, the kitchen, a housekeeper's phone) runs full screen.
  if (location.pathname.startsWith('/screen/'))
    return (
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route
            path="/screen/till"
            element={
              <Gate any={['restaurant:order']}>
                <Till />
              </Gate>
            }
          />
          <Route
            path="/screen/kitchen"
            element={
              <Gate any={['restaurant:kitchen']}>
                <KitchenDisplay />
              </Gate>
            }
          />
          <Route
            path="/screen/my-rooms"
            element={
              <Gate any={['housekeeping:view']}>
                <MyRooms />
              </Gate>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    );
  return (
    <AppShell>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Today />} />
          <Route
            path="/frontdesk"
            element={
              <Gate any={['frontdesk:view']}>
                <FrontDesk />
              </Gate>
            }
          />
          {(
            [
              ['/reservations', <Reservations />],
              ['/calendar', <Calendar />],
              ['/register', <Register />],
              ['/stays/:id', <StayPage />],
              ['/guests/:id', <GuestPage />],
              ['/rooms/:id', <RoomPage />],
            ] as const
          ).map(([path, page]) => (
            <Route key={path} path={path} element={<Gate any={['frontdesk:view']}>{page}</Gate>} />
          ))}
          <Route
            path="/staff"
            element={
              <Gate any={['admin:people', 'admin:roles']}>
                <Staff />
              </Gate>
            }
          />
          <Route
            path="/rooms"
            element={
              <Gate any={['admin:properties']}>
                <RoomsPrices />
              </Gate>
            }
          />
          <Route
            path="/restaurant"
            element={
              <Gate any={['restaurant:order', 'restaurant:kitchen', 'restaurant:menu']}>
                <Restaurant />
              </Gate>
            }
          />
          <Route
            path="/stock"
            element={
              <Gate any={['stock:view']}>
                <Stock />
              </Gate>
            }
          />
          <Route
            path="/laundry"
            element={
              <Gate any={['laundry:take', 'laundry:work', 'laundry:prices', 'laundry:linen']}>
                <Laundry />
              </Gate>
            }
          />
          <Route
            path="/maintenance"
            element={
              <Gate any={['maintenance:report', 'maintenance:work', 'maintenance:manage']}>
                <Maintenance />
              </Gate>
            }
          />
          <Route
            path="/housekeeping"
            element={
              <Gate any={['housekeeping:view']}>
                <Housekeeping />
              </Gate>
            }
          />
          <Route
            path="/money"
            element={
              <Gate any={['money:take_payment', 'money:shift', 'money:shifts_all', 'money:expenses', 'money:reports']}>
                <Money />
              </Gate>
            }
          />
          <Route
            path="/reports"
            element={
              <Gate any={['money:reports', 'money:shifts_all', 'tax:reports']}>
                <Reports />
              </Gate>
            }
          />
          <Route
            path="/settings"
            element={
              <Gate any={['admin:settings', 'admin:audit', 'admin:billing']}>
                <Settings />
              </Gate>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}
