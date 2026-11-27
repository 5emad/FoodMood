const express = require('express');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const { getAdminCapabilities, ADMIN_TABS } = require('../helpers/PermissionHelper');
const { getSettingsLean, adminWorkspaceSettings } = require('../services/SettingsService');

const superadminOnly = roleMiddleware(['superadmin']);

async function renderDashboard(req, res, next, activePage) {
  try {
    const [capabilities, settings] = await Promise.all([
      getAdminCapabilities(req.user),
      getSettingsLean(),
    ]);
    res.render('admin/dashboard', {
      user: req.user,
      isSuperadmin: capabilities.isSuperadmin,
      activePage,
      reportsAccess: capabilities.reportsAccess,
      capabilities,
      workspaceSettings: adminWorkspaceSettings(settings),
    });
  } catch (error) {
    next(error);
  }
}

router.get('/', authMiddleware, roleMiddleware(['admin', 'superadmin']), (req, res) => {
  res.redirect(302, '/admin/dashboard');
});

// Legacy /admin/dashboard?tab=x links; without ?tab it is the dashboard tab itself.
router.get('/dashboard', authMiddleware, roleMiddleware(['admin', 'superadmin']), (req, res, next) => {
  const tab = String(req.query.tab || '');
  if (tab && tab !== 'dashboard' && ADMIN_TABS.includes(tab)) return res.redirect(302, `/admin/${tab}`);
  return next();
});

ADMIN_TABS.forEach((tab) => {
  router.get(`/${tab}`, authMiddleware, roleMiddleware(['admin', 'superadmin']), (req, res, next) => {
    renderDashboard(req, res, next, tab);
  });
});

router.get('/super/settings', authMiddleware, superadminOnly, (req, res) => {
  res.render('admin/super-settings', { user: req.user, isSuperadmin: true });
});

router.get('/super/security', authMiddleware, superadminOnly, (req, res) => {
  res.render('admin/super-security', { user: req.user, isSuperadmin: true });
});

router.get('/super/backup', authMiddleware, roleMiddleware(['admin', 'superadmin']), (req, res) => {
  res.redirect(302, '/admin/backup');
});

module.exports = router;
