// EMAD PEYRAVI: client page routing and portal entry points.
import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import CompleteProfilePage from './pages/CompleteProfilePage';
import UserDashboardPage from './pages/UserDashboardPage';
import FoodsPage from './pages/FoodsPage';
import GuestPortalPage from './pages/GuestPortalPage';
// Admin panel is code-split: staff on the login page / user portal never download it.
const AdminLayout = lazy(() => import('./layouts/AdminLayout'));
const AdminDashboardPage = lazy(() => import('./pages/admin/AdminDashboardPage'));
const SuperSettingsPanel = lazy(() => import('./components/admin/super/SuperSettingsPanel'));
const SuperSecurityPanel = lazy(() => import('./components/admin/super/SuperSecurityPanel'));
const AdminAccessPanel = lazy(() => import('./components/admin/super/AdminAccessPanel'));

const Loading = () => <div className="app-route-loading" role="status"><div className="spinner" /></div>;
import UnavailablePage from './pages/UnavailablePage';
import NotFoundPage from './pages/NotFoundPage';
import SessionIdleGuard from './components/SessionIdleGuard';

function RootRedirect() {
  useEffect(() => {
    window.location.replace('/login');
  }, []);
  return (
    <div style={{ padding: '2rem', textAlign: 'center', direction: 'rtl', fontFamily: 'Tahoma,sans-serif' }}>
      در حال انتقال به ورود…
    </div>
  );
}

function LogoutRedirect() {
  useEffect(() => {
    window.location.replace('/logout');
  }, []);
  return (
    <div style={{ padding: '2rem', textAlign: 'center', direction: 'rtl', fontFamily: 'Tahoma,sans-serif' }}>
      در حال خروج…
    </div>
  );
}

export default function App() {
  return (
    <>
      <SessionIdleGuard />
      <Suspense fallback={<Loading />}>
      <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/complete-profile" element={<CompleteProfilePage />} />
      <Route path="/user" element={<Navigate to="/user/dashboard" replace />} />
      <Route path="/user/dashboard" element={<UserDashboardPage />} />
      <Route path="/foods" element={<FoodsPage />} />
      <Route path="/guest" element={<GuestPortalPage />} />
      <Route path="/guest/:token" element={<GuestPortalPage />} />
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<Navigate to="/admin/dashboard" replace />} />
        <Route path="super/settings" element={<SuperSettingsPanel />} />
        <Route path="super/security" element={<SuperSecurityPanel />} />
        <Route path="super/access" element={<AdminAccessPanel />} />
        <Route path="super/backup" element={<Navigate to="/admin/backup" replace />} />
        <Route path=":tab" element={<AdminDashboardPage />} />
      </Route>
      {/* Always hit Express GET /logout so session/cookies are cleared */}
      <Route
        path="/logout"
        element={(
          <LogoutRedirect />
        )}
      />
      <Route path="/service-unavailable" element={<UnavailablePage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
      </Suspense>
    </>
  );
}
