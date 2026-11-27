import { useEffect, useState } from 'react';
import { useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import AdminTabRouter from '../../components/admin/AdminTabRouter';
import { adminTabPath, isAdminTab } from '../../lib/adminPaths';
import { allowedAdminTabs } from '../../lib/portalCapabilities';
import AdminSpinner from '../../components/admin/shared/AdminSpinner';
import EmptyState from '../../components/admin/shared/EmptyState';

export default function AdminDashboardPage() {
  const { tab: rawTab } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const ctx = useOutletContext() || {};
  const boot = ctx.boot;
  const allowed = ctx.adminCaps ? allowedAdminTabs(ctx.adminCaps) : null;
  const tab = isAdminTab(rawTab) ? rawTab : 'dashboard';
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Legacy links: /admin/dashboard?tab=orders
    const legacy = params.get('tab');
    if (rawTab === 'dashboard' && legacy && legacy !== 'dashboard' && isAdminTab(legacy)) {
      navigate(adminTabPath(legacy), { replace: true });
      return;
    }
    if (!isAdminTab(rawTab)) {
      navigate(adminTabPath(tab), { replace: true });
      return;
    }
    // Restricted admins land on the first section they may use.
    if (allowed && allowed.length && !allowed.includes(tab)) {
      navigate(adminTabPath(allowed[0]), { replace: true });
      return;
    }
    setReady(true);
  }, [rawTab, tab, navigate, params, allowed]);

  useEffect(() => {
    window.__adminNavigate = (nextTab) => {
      if (isAdminTab(nextTab)) navigate(adminTabPath(nextTab));
    };
    return () => { delete window.__adminNavigate; };
  }, [navigate]);

  if (allowed && !allowed.length) {
    return <EmptyState icon="fa-user-lock" title="هیچ بخشی از پنل برای حساب شما فعال نیست. با سوپر ادمین تماس بگیرید." />;
  }
  if (!ready) return <AdminSpinner />;

  return <AdminTabRouter tab={tab} boot={boot} onReportsAccessChange={ctx.reloadBoot} />;
}
