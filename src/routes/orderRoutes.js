const express = require('express');
const ctrl = require('../controllers/orderController');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { rateLimit } = require('../middleware/rateLimit');
const { uploadCertificate } = require('../middleware/upload');
const { lockCertificates } = require('../middleware/lockCertificates');

// Per-user throttle on order placement and carrier lookups.
const perUser = (max) => rateLimit({ windowMs: 60 * 1000, max, key: (req) => String(req.user?._id || req.ip) });

const router = express.Router();

router.post('/', requireAuth, lockCertificates, perUser(5), ctrl.create);
router.get('/mine', requireAuth, lockCertificates, ctrl.mine);
router.get('/admin/all', requireAuth, requireAdmin, ctrl.adminList);
router.get('/admin/export', requireAuth, requireAdmin, ctrl.adminExport);
router.get('/admin/:id', requireAuth, requireAdmin, ctrl.adminGetOne);
router.put('/admin/:id', requireAuth, requireAdmin, ctrl.adminUpdate);
router.post('/admin/:id/notes', requireAuth, requireAdmin, ctrl.adminAddNote);
router.patch('/admin/:id/address', requireAuth, requireAdmin, ctrl.adminUpdateAddress);
router.post('/admin/:id/refund', requireAuth, requireAdmin, ctrl.adminRefund);
router.post('/admin/:id/ship', requireAuth, requireAdmin, ctrl.adminShip);
router.post('/admin/:id/track', requireAuth, requireAdmin, ctrl.adminTrack);
router.post('/admin/:id/cancel-shipment', requireAuth, requireAdmin, ctrl.adminCancelShipment);
router.get('/admin/:id/label', requireAuth, requireAdmin, ctrl.adminShipmentLabel);
router.post('/admin/:id/certificates', requireAuth, requireAdmin, uploadCertificate, ctrl.adminAddCertificate);
router.delete('/admin/:id/certificates/:certId', requireAuth, requireAdmin, ctrl.adminRemoveCertificate);
router.post('/:id/track', requireAuth, lockCertificates, perUser(10), ctrl.customerTrack);
router.post('/:id/cashfree/verify', requireAuth, lockCertificates, perUser(20), ctrl.verifyCashfree);
router.post('/:id/cashfree/retry', requireAuth, lockCertificates, perUser(5), ctrl.retryCashfree);
router.post('/:id/return', requireAuth, lockCertificates, perUser(5), ctrl.requestReturn);
router.get('/:id', requireAuth, lockCertificates, ctrl.getOne);

module.exports = router;
