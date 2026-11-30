import { canSomewhere, type Permission } from '@gh/contracts';
import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { Spinner } from './components/ui';
import { useSession } from './lib/session';
import { ChangePasswordScreen } from './screens/login/ChangePasswordScreen';
import { LoginScreen } from './screens/login/LoginScreen';

const FrontDesk = lazy(() => import('./screens/frontdesk/FrontDeskScreen'));
const Restaurant = lazy(() => import('./screens/restaurant/RestaurantScreen'));
const Housekeeping = lazy(() => import('./screens/housekeeping/HousekeepingScreen'));
const Money = lazy(() => import('./screens/money/MoneyScreen'));
const Settings = lazy(() => import('./screens/settings/SettingsScreen'));
const Platform = lazy(() => import('./screens/platform/PlatformScreen'));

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
  if (!any.some((p) => canSomewhere(access, p))) return <Navigate to="/home" replace />;
  return <>{children}</>;
}

/** Sends each person to the first screen they may use. */
function Home() {
  const session = useSession();
  if (session.state.status !== 'in') return null;
  const a = session.state.view.access;
  const first: [Permission[], string][] = [
    [['frontdesk:view'], '/'],
    [['restaurant:order', 'restaurant:kitchen'], '/restaurant'],
    [['housekeeping:view'], '/housekeeping'],
    [['money:shift', 'money:reports', 'money:expenses'], '/money'],
    [['admin:settings', 'admin:people', 'restaurant:menu'], '/settings'],
  ];
  const to = first.find(([ps]) => ps.some((p) => canSomewhere(a, p)))?.[1];
  return to && to !== '/' ? <Navigate to={to} replace /> : <NoAccess />;
}

function NoAccess() {
  return (
    <div style={{ padding: 'var(--space-8)', maxWidth: 520 }}>
      <h1 style={{ fontSize: 'var(--text-2xl)' }}>Nothing to show yet</h1>
      <p style={{ marginTop: 'var(--space-3)', color: 'var(--text-muted)' }}>
        Your account has no role with a screen. Ask your manager to give you one.
      </p>
    </div>
  );
}

export function App() {
  const session = useSession();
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
  const access = session.state.view.access;
  return (
    <AppShell>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={canSomewhere(access, 'frontdesk:view') ? <FrontDesk /> : <Home />} />
          <Route path="/home" element={<Home />} />
          <Route
            path="/restaurant"
            element={
              <Gate any={['restaurant:order', 'restaurant:kitchen', 'restaurant:menu']}>
                <Restaurant />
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
            path="/settings"
            element={
              <Gate
                any={[
                  'admin:settings',
                  'admin:properties',
                  'admin:people',
                  'admin:roles',
                  'admin:audit',
                  'restaurant:menu',
                ]}
              >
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
