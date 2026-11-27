const express        = require('express');
const path           = require('path');
const FoodController = require('../controllers/FoodController');
const FoodCategoryController = require('../controllers/FoodCategoryController');
const authMiddleware = require('../middleware/authMiddleware');
const optionalAuthMiddleware = require('../middleware/optionalAuthMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const { requireAdminSection } = require('../helpers/AdminAccessHelper');
const {
  createImageDiskUpload,
  assertUploadedImageMagic,
} = require('../helpers/ImageUploadHelper');
const { createWafParamsRestoreMiddleware } = require('../middleware/firewtwallPatches');
const { bulkActionLimiter } = require('../middleware/rateLimiter');

const router = express.Router();
const uploadDir = path.join(__dirname, '..', '..', 'public', 'uploads', 'foods');
const upload = createImageDiskUpload({ destDir: uploadDir, maxSizeMb: 5, filenamePrefix: 'food' });
const adminOnly = [authMiddleware, roleMiddleware(['admin', 'superadmin']), requireAdminSection('foods')];
const restoreIds = createWafParamsRestoreMiddleware();

// Categories — قبل از /:id تا با مسیر غذا تداخل نکند
router.get('/categories', optionalAuthMiddleware, FoodCategoryController.list);
router.post('/categories', ...adminOnly, FoodCategoryController.create);
router.put('/categories/:id', ...adminOnly, restoreIds, FoodCategoryController.update);
router.delete('/categories/:id', ...adminOnly, restoreIds, FoodCategoryController.remove);

// Bulk admin actions — before /:id
router.post('/bulk-delete', ...adminOnly, bulkActionLimiter, FoodController.bulkDelete);
router.post('/bulk-status', ...adminOnly, bulkActionLimiter, FoodController.bulkStatus);

// Public/user read: optional session so prices can be stripped when hidden
router.get('/', optionalAuthMiddleware, FoodController.getAll);
router.get('/category/:category', optionalAuthMiddleware, FoodController.getByCategory);
router.get('/:id', optionalAuthMiddleware, restoreIds, FoodController.getById);

// Admin-only write endpoints
router.post(
  '/',
  authMiddleware,
  roleMiddleware(['admin', 'superadmin']),
  requireAdminSection('foods'),
  upload.single('image'),
  assertUploadedImageMagic,
  FoodController.create,
);
router.put(
  '/:id',
  authMiddleware,
  roleMiddleware(['admin', 'superadmin']),
  requireAdminSection('foods'),
  restoreIds,
  upload.single('image'),
  assertUploadedImageMagic,
  FoodController.update,
);
router.delete('/:id', authMiddleware, roleMiddleware(['admin', 'superadmin']), requireAdminSection('foods'), restoreIds, FoodController.delete);

module.exports = router;
