// EMAD PEYRAVI: order and reservation API routes.
const express = require('express');
const OrderController = require('../controllers/OrderController');
const authMiddleware = require('../middleware/authMiddleware');
const ldapProfileMiddleware = require('../middleware/ldapProfileMiddleware');
const roleMiddleware = require('../middleware/roleMiddleware');
const { requireAdminSection } = require('../helpers/AdminAccessHelper');

const router = express.Router();

router.post('/', authMiddleware, ldapProfileMiddleware, OrderController.create);
router.get('/admin/all', authMiddleware, roleMiddleware(['admin', 'superadmin']), requireAdminSection('orders'), OrderController.getAll);
router.post('/admin/confirm-week', authMiddleware, roleMiddleware(['admin', 'superadmin']), requireAdminSection('orders'), OrderController.confirmWeek);
router.post('/admin/:id/cancel', authMiddleware, roleMiddleware(['admin', 'superadmin']), requireAdminSection('orders'), OrderController.adminCancel);
router.get('/', authMiddleware, ldapProfileMiddleware, OrderController.getUserOrders);
router.get('/:id', authMiddleware, ldapProfileMiddleware, OrderController.getById);
router.post('/:id/cancel', authMiddleware, ldapProfileMiddleware, OrderController.cancel);
router.put('/:id/status', authMiddleware, roleMiddleware(['admin', 'superadmin']), requireAdminSection('orders'), OrderController.updateStatus);
router.delete('/:id', authMiddleware, roleMiddleware(['admin', 'superadmin']), requireAdminSection('orders'), OrderController.delete);

module.exports = router;
