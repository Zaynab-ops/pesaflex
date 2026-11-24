import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import type { Permission } from '@shared/permissions';
import { AdminShell } from './AdminShell';
import { AdminLogin, AdminResetPassword } from './pages/AdminLogin';
import { AdminSessionProvider, useAdmin } from './session';
import { AdminThemeProvider } from './theme';
import { ToastProvider } from './ui';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Users = lazy(() => import('./pages/Users'));
const UserProfile = lazy(() => import('./pages/UserProfile'));
const Transactions = lazy(() => import('./pages/Transactions'));
const Reports = lazy(() => import('./pages/Reports'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Support = lazy(() => import('./pages/Support'));
const Notifications = lazy(() => import('./pages/Notifications'));
const Administrators = lazy(() => import('./pages/Administrators'));
const AuditLogs = lazy(() => import('./pages/AuditLogs'));
const Settings = lazy(() => import('./pages/Settings'));

const Loading = () => <div className="grid min-h-[40vh] place-items-center text-sm text-ink-faint">Loading…</div>;

/** Signed-in staff only. A screen the person's role cannot use shows a notice instead of an empty page. */
function Guard({ children }: { children: ReactNode }) {
  const { me, ready, expired } = useAdmin();
  if (!ready) return <div className="grid min-h-screen place-items-center bg-paper text-sm text-ink-faint">Checking your session…</div>;
  if (!me) return <Navigate to={expired ? '/admin/login?expired=1' : '/admin/login'} replace />;
  return <>{children}</>;
}
function Need({ perm, children }: { perm: Permission; children: ReactNode }) {
  const { can } = useAdmin();
  if (!can(perm)) return (
    <div className="card mx-auto mt-10 max-w-md p-6 text-center">
      <h1 className="text-lg font-semibold text-heading">Not available for your role</h1>
      <p className="mt-1 text-sm text-ink-soft">Ask a super administrator if you need access to this section.</p>
    </div>
  );
  return <Suspense fallback={<Loading />}>{children}</Suspense>;
}

/** The admin portal, mounted at /admin. Nothing in the student app links here. */
export default function AdminApp() {
  return (
    <AdminThemeProvider>
      <AdminSessionProvider>
        <ToastProvider>
          <Routes>
            <Route path="login" element={<AdminLogin />} />
            <Route path="reset-password" element={<AdminResetPassword />} />
            <Route element={<Guard><AdminShell /></Guard>}>
              <Route index element={<Need perm="dashboard.view"><Dashboard /></Need>} />
              <Route path="analytics" element={<Need perm="analytics.view"><Analytics /></Need>} />
              <Route path="users" element={<Need perm="users.view"><Users /></Need>} />
              <Route path="users/:id" element={<Need perm="users.view"><UserProfile /></Need>} />
              <Route path="transactions" element={<Need perm="transactions.view"><Transactions /></Need>} />
              <Route path="reports" element={<Need perm="reports.view"><Reports /></Need>} />
              <Route path="support" element={<Need perm="support.view"><Support /></Need>} />
              <Route path="support/:id" element={<Need perm="support.view"><Support /></Need>} />
              <Route path="notifications" element={<Need perm="notifications.view"><Notifications /></Need>} />
              <Route path="administrators" element={<Need perm="staff.manage"><Administrators /></Need>} />
              <Route path="audit-logs" element={<Need perm="audit.view"><AuditLogs /></Need>} />
              <Route path="settings" element={<Need perm="settings.view"><Settings /></Need>} />
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Route>
          </Routes>
        </ToastProvider>
      </AdminSessionProvider>
    </AdminThemeProvider>
  );
}
