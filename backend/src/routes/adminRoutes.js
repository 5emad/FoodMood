// EMAD PEYRAVI: protected administration API routes.
const express = require('express');
const multer = require('multer');
const path = require('path');
const AdminController = require('../controllers/AdminController');
const AnnouncementController = require('../controllers/AnnouncementController');
const GuestController = require('../controllers/GuestController');
const MenuController = require('../controllers/MenuController');
const PaymentController = require('../controllers/PaymentController');
const DiscountCodeController = require('../controllers/DiscountCodeController');
const UserReservationController = require('../controllers/UserReservationController');
const authMiddleware = require('../middleware/authMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const SurveyController = require('../controllers/SurveyController');
const InsightsController = require('../controllers/InsightsController');
const AdminAccessController = require('../controllers/AdminAccessController');
const { adminSectionGuard } = require('../helpers/AdminAccessHelper');
const { backupRestoreLimiter, bulkActionLimiter } = require('../middleware/rateLimiter');
const { createWafParamsRestoreMiddleware } = require('../middleware/firewtwallPatches');

const router = express.Router();
const restoreIds = createWafParamsRestoreMiddleware();
router.param('id', (req, res, next) => restoreIds(req, res, next));
const backupUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const name = String(file.originalname || '').toLowerCase();
    const ext = path.extname(name);
    if (ext === '.fzbackup' || name.endsWith('.fzbackup')) return cb(null, true);
    // بعضی مرورگرها originalname خالی می‌فرستند؛ نوع octet-stream را می‌پذیریم و در سرویس اعتبارسنجی می‌کنیم
    if (!name && /octet-stream|application\/zip|application\/x-msdownload/i.test(String(file.mimetype || ''))) {
      return cb(null, true);
    }
    cb(new Error('فقط فایل پشتیبان سامانه با پسوند .fzbackup قابل قبول است.'));
  },
});

const sslUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

router.use(authMiddleware, roleMiddleware(['admin', 'superadmin']), adminSectionGuard);

router.get('/insights', InsightsController.overview);
router.get('/access', roleMiddleware(['superadmin']), AdminAccessController.list);
router.put('/access/:id', roleMiddleware(['superadmin']), AdminAccessController.update);
router.get('/surveys', SurveyController.adminList);
router.post('/surveys', SurveyController.adminCreate);
router.put('/surveys/:id', SurveyController.adminUpdate);
router.delete('/surveys/:id', SurveyController.adminDelete);
router.get('/surveys/:id/results', SurveyController.adminResults);

router.get('/dashboard', AdminController.dashboard);
router.get('/finance-settings', AdminController.getFinanceSettings);
router.put('/finance-settings', AdminController.updateFinanceSettings);
router.get('/finance-statements', AdminController.getFinanceStatements);
router.get('/finance-statements/months', AdminController.getFinanceMonths);
router.get('/finance-statements/pdf', AdminController.getFinanceStatementPdf);
router.post('/finance-statements/discount', roleMiddleware(['admin', 'superadmin']), AdminController.setFinanceStatementDiscount);
router.get('/discount-codes', DiscountCodeController.list);
router.get('/discount-codes/generate', DiscountCodeController.generate);
router.get('/discount-codes/people', DiscountCodeController.people);
router.post('/discount-codes', DiscountCodeController.create);
router.patch('/discount-codes/:id', DiscountCodeController.setActive);
router.delete('/discount-codes/:id', DiscountCodeController.remove);
router.get('/payments', PaymentController.adminList);
router.get('/payments/:id/receipt', PaymentController.adminReceipt);
router.post('/payments/:id/approve', PaymentController.adminApprove);
router.post('/payments/:id/reject', PaymentController.adminReject);
router.post('/payments/bulk-delete', bulkActionLimiter, PaymentController.adminBulkDelete);
router.delete('/payments/:id', PaymentController.adminDelete);
router.get('/payment-settings', PaymentController.getSettings);
router.put('/payment-settings', PaymentController.updateSettings);
router.post('/payment-settings/bale-webhook', roleMiddleware(['superadmin']), PaymentController.registerBaleWebhook);
router.post('/payment-settings/preview', PaymentController.previewAppearance);
router.get('/workspace-settings', AdminController.getWorkspaceSettings);
router.get('/reports/access', AdminController.getReportsAccess);
router.get('/reports/months', AdminController.getReportMonths);
router.get('/reports/supplier', AdminController.getSupplierReport);
router.get('/reports/supplier/pdf', AdminController.getSupplierReportPdf);
router.get('/reports', AdminController.getReports);
router.get('/reports/pdf', AdminController.getReportPdf);
router.get('/settings', roleMiddleware(['superadmin']), AdminController.getSettings);
router.put('/settings', roleMiddleware(['superadmin']), AdminController.updateSettings);
router.post('/settings', roleMiddleware(['superadmin']), AdminController.updateSettings);
router.post('/settings/test-ldap', roleMiddleware(['superadmin']), AdminController.testLdapConnection);
router.get('/settings/ssl-status', roleMiddleware(['superadmin']), AdminController.getSslStatus);
router.post('/settings/ssl-certificate', roleMiddleware(['superadmin']), (req, res, next) => {
  sslUpload.fields([
    { name: 'certificate', maxCount: 1 },
    { name: 'privateKey', maxCount: 1 },
  ])(req, res, (err) => {
    if (err) {
      const message = err.code === 'LIMIT_FILE_SIZE'
        ? 'حجم فایل گواهی بیش از حد مجاز است'
        : 'خطا در آپلود فایل گواهی';
      return res.status(400).json({ success: false, message });
    }
    next();
  });
}, AdminController.uploadSslCertificate);
router.get('/system/logs', roleMiddleware(['superadmin']), AdminController.getSystemLogs);
router.get('/security/summary', roleMiddleware(['superadmin']), AdminController.getSecuritySummary);
router.post('/security/users/:id/unlock', roleMiddleware(['superadmin']), AdminController.unlockUser);
router.post('/security/super-token/reset', roleMiddleware(['superadmin']), AdminController.resetOwnSuperToken);
router.post('/security/logs/purge', roleMiddleware(['superadmin']), AdminController.purgeLogs);
router.post('/security/waf/toggle', roleMiddleware(['superadmin']), AdminController.toggleWaf);

router.get('/users', AdminController.getUsers);
router.post('/users', AdminController.createUser);
router.put('/users/:id', AdminController.updateUser);
router.delete('/users/:id', AdminController.deleteUser);
router.get('/user-reservations/status', UserReservationController.status);
router.get('/users/:id/reservations', UserReservationController.reservations);
router.post('/users/:id/reserve', UserReservationController.reserve);

router.get('/guests', GuestController.list);
router.post('/guests', GuestController.create);
router.put('/guests/:id', GuestController.update);
router.delete('/guests/:id', GuestController.remove);
router.post('/guests/:id/reserve', GuestController.reserve);
router.get('/guests/:id/reservations', GuestController.reservations);
router.get('/guests/:id/access', GuestController.access);
router.post('/guests/:id/access/link', GuestController.createLink);
router.delete('/guests/:id/access/link', GuestController.revokeLink);
router.post('/guests/:id/access/logout', GuestController.revokeSessions);
router.put('/guests/:id/password', GuestController.setPassword);

router.get('/announcements', AnnouncementController.list);
router.post('/announcements', AnnouncementController.create);
router.put('/announcements/:id', AnnouncementController.update);
router.delete('/announcements/:id', AnnouncementController.remove);

router.get('/departments', AdminController.getDepartments);
router.post('/departments', AdminController.createDepartment);
router.put('/departments/:id', AdminController.updateDepartment);
router.delete('/departments/:id', AdminController.deleteDepartment);

router.get('/weeks', AdminController.getWeeks);
router.post('/weeks', AdminController.createWeek);
router.post('/weeks/current', AdminController.createCurrentWeek);
router.put('/weeks/:id', AdminController.updateWeek);
router.post('/weeks/:id/activate', AdminController.activateWeek);
router.delete('/weeks/:id', AdminController.deleteWeek);

router.post('/menu-items', MenuController.addItem);
router.put('/menu-items/:id', MenuController.updateItem);
router.delete('/menu-items/:id', MenuController.deleteItem);

router.get('/backup/export', roleMiddleware(['admin', 'superadmin']), AdminController.exportBackup);
router.post('/backup/restore', roleMiddleware(['superadmin']), backupRestoreLimiter, (req, res, next) => {
  backupUpload.single('backupFile')(req, res, (err) => {
    if (err) {
      let message = 'خطا در آپلود فایل پشتیبان';
      if (err.code === 'LIMIT_FILE_SIZE') {
        message = 'حجم فایل پشتیبان بیش از حد مجاز است (حداکثر ۲۰۰ مگابایت)';
      } else if (/unexpected end of form/i.test(String(err.message || ''))) {
        message = 'آپلود ناقص ماند. صفحه را تازه کنید و دوباره فایل را انتخاب و ارسال کنید.';
      } else if (/fzbackup/i.test(String(err.message || ''))) {
        message = err.message;
      } else if (err.message) {
        message = err.message;
      }
      return res.status(400).json({ success: false, message });
    }
    next();
  });
}, AdminController.restoreBackup);

module.exports = router;
