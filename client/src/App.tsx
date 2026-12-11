import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { LogoMark } from './components/Logo';
import { MaintenanceScreen } from './components/Maintenance';
import { LoginPage } from './features/auth/LoginPage';
import { RegisterPage, StudentResetPasswordPage } from './features/auth/RegisterPage';
import { HelpPage } from './features/support/HelpPage';
import { StudentShell } from './app/Shell';
import { Screen } from './app/ui';
import Home from './app/screens/Home';
import Add from './app/screens/Add';
import { useAuth } from './lib/auth';
import { usePlatformStatus } from './lib/status';

// The admin portal is a separate bundle, loaded only when someone opens /admin.
// Nothing in the student app links to it, and its code never ships with the student screens.
const AdminApp = lazy(() => import('./admin/AdminApp'));

// Screens other than Home and Add load on first use, so the app opens quickly on a phone.
const PlanScreen = lazy(() => import('./app/screens/Plan'));
const DashboardScreen = lazy(() => import('./app/screens/Dashboard'));
const PlanNew = lazy(() => import('./app/screens/PlanNew'));
const Goals = lazy(() => import('./app/screens/Goals'));
const GoalNew = lazy(() => import('./app/screens/GoalNew'));
const Support = lazy(() => import('./app/screens/Support'));
const Alerts = lazy(() => import('./app/screens/Alerts'));
const Expenses = lazy(() => import('./app/screens/Expenses'));
const Profile = lazy(() => import('./app/screens/Profile'));
const GroupNew = lazy(() => import('./app/screens/Groups').then((m) => ({ default: m.GroupNew })));
const GroupScreen = lazy(() => import('./app/screens/Groups').then((m) => ({ default: m.GroupScreen })));
const BorrowScreen = lazy(() => import('./app/screens/Groups').then((m) => ({ default: m.BorrowScreen })));
const GroupLoansScreen = lazy(() => import('./app/screens/Groups').then((m) => ({ default: m.GroupLoansScreen })));

const Help = () => <Screen title="Help" back="/profile"><HelpPage embedded /></Screen>;

function StudentOnly({ children }: { children: ReactNode }) {
  const { user, ready, offline, retry } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="grid min-h-screen place-items-center text-ink-faint">Loading…</div>;
  if (!user && offline) return (
    <div className="grid min-h-screen place-items-center px-6 text-center">
      <div className="max-w-sm">
        <LogoMark size={64} className="mx-auto mb-5" />
        <h1 className="text-2xl font-extrabold text-forest">You are offline</h1>
        <p className="mt-2 text-sm text-ink-soft">Your plan and balances load from the server when you are connected. Nothing about your money is stored on this phone.</p>
        <button className="btn-primary mt-6" onClick={retry}>Try again</button>
      </div>
    </div>
  );
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return <>{children}</>;
}

export function App() {
  const status = usePlatformStatus();
  const loc = useLocation();
  const inAdmin = loc.pathname === '/admin' || loc.pathname.startsWith('/admin/');
  if (status.maintenance.enabled && !inAdmin) return <MaintenanceScreen message={status.maintenance.message} supportEmail={status.supportEmail} />;
  return (
    <Suspense fallback={<div className="grid min-h-screen place-items-center text-sm text-ink-faint">Loading…</div>}>
      <Routes>
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/reset-password" element={<StudentResetPasswordPage />} />
        <Route element={<StudentOnly><StudentShell /></StudentOnly>}>
          <Route index element={<Home />} />
          <Route path="dashboard" element={<DashboardScreen />} />
          <Route path="plan" element={<PlanScreen />} />
          <Route path="plan/new" element={<PlanNew />} />
          <Route path="add" element={<Add />} />
          <Route path="goals" element={<Goals />} />
          <Route path="goals/new" element={<GoalNew />} />
          <Route path="groups/new" element={<GroupNew />} />
          <Route path="groups/:id" element={<GroupScreen />} />
          <Route path="groups/:id/borrow" element={<BorrowScreen />} />
          <Route path="groups/:id/loans" element={<GroupLoansScreen />} />
          <Route path="support" element={<Support />} />
          <Route path="alerts" element={<Alerts />} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="profile" element={<Profile />} />
          <Route path="help" element={<Help />} />
          <Route path="help/:id" element={<Help />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
