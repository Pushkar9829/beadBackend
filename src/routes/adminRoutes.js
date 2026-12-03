const express = require('express');
const ctrl = require('../controllers/adminController');
const commerce = require('../controllers/commerceController');
const platform = require('../controllers/platformController');
const kundli = require('../controllers/kundliController');
const { requireAuth, requireAdmin, requireRole } = require('../middleware/auth');
const { uploadSingle } = require('../middleware/upload');

const router = express.Router();

router.use(requireAuth, requireAdmin);
router.get('/dashboard', commerce.dashboard);
router.get('/analytics', platform.analytics);
router.get('/analytics/export', platform.exportAnalytics);
router.get('/customers', commerce.customers);
router.get('/customers/export', commerce.exportCustomers);
router.get('/customers/:id', platform.customerProfile);
router.put('/customers/:id/groups', platform.assignGroups);
router.get('/users', ctrl.users);
router.post('/users', requireRole('admin'), ctrl.createUser);
// Managers/staff may edit names and phones of non-admin accounts; role, permission and isActive
// changes are admin-only inside the controller.
router.put('/users/:id', ctrl.updateUser);
router.post('/users/:id/password', requireRole('admin'), ctrl.setUserPassword);
router.get('/content', ctrl.content);
router.put('/content', ctrl.saveContent);
router.get('/media', ctrl.listMedia);
router.post('/media', uploadSingle, ctrl.uploadMedia);
router.put('/media/:id', ctrl.updateMedia);
router.post('/media/:id/replace', uploadSingle, ctrl.replaceMedia);
router.delete('/media/:id', ctrl.deleteMedia);

router.get('/collections', commerce.listCollections);
router.post('/collections', commerce.saveCollection);
router.put('/collections/:id', commerce.saveCollection);
router.delete('/collections/:id', commerce.removeCollection);

router.get('/coupons', commerce.listCoupons);
router.post('/coupons', commerce.saveCoupon);
router.put('/coupons/:id', commerce.saveCoupon);
router.delete('/coupons/:id', commerce.removeCoupon);
router.get('/coupons/:id/usage', commerce.couponUsage);

router.get('/offers', commerce.listOffers);
router.post('/offers', commerce.saveOffer);
router.put('/offers/:id', commerce.saveOffer);
router.delete('/offers/:id', commerce.removeOffer);

router.get('/inventory', commerce.inventory);
router.post('/inventory/adjust', commerce.adjustStock);
router.get('/inventory/history', commerce.stockHistory);

// Free Kundli: all staff may view and fix birth data; regenerating (spends AstrologyAPI credits) and deleting are admin-only.
router.get('/kundli', kundli.adminList);
router.put('/kundli/settings', requireRole('admin'), kundli.adminSaveSettings);
// WhatsApp login: status and stats for staff; the on/off switch is admin-only.
router.get('/whatsapp', require('../controllers/whatsappAuthController').adminOverview);
router.put('/whatsapp/settings', requireRole('admin'), require('../controllers/whatsappAuthController').adminSave);
// WhatsApp customer messages (cart reminders, order updates).
router.get('/whatsapp/crm', require('../controllers/whatsappAuthController').adminCrmOverview);
router.put('/whatsapp/crm', requireRole('admin'), require('../controllers/whatsappAuthController').adminCrmSave);
router.post('/whatsapp/crm/test', requireRole('admin'), require('../controllers/whatsappAuthController').adminCrmTest);
router.post('/abandoned-carts/:id/whatsapp', require('../controllers/whatsappAuthController').adminCartReminder);
router.get('/kundli/:id', kundli.adminGet);
router.patch('/kundli/:id/details', kundli.adminUpdateDetails);
router.post('/kundli/:id/generate', requireRole('admin'), kundli.adminGenerate);
router.delete('/kundli/:id', requireRole('admin'), kundli.adminRemove);

router.get('/abandoned-carts', commerce.abandonedCarts);
router.post('/abandoned-carts/:id/remind', platform.remindAbandoned);
router.get('/settings', requireRole('admin'), commerce.getSettings);
router.put('/settings', requireRole('admin'), commerce.saveSettings);

router.get('/attributes', platform.listAttributes);
router.post('/attributes', platform.saveAttribute);
router.put('/attributes/:id', platform.saveAttribute);
router.delete('/attributes/:id', platform.removeAttribute);

router.get('/banners', platform.listBanners);
router.post('/banners', platform.saveBanner);
router.put('/banners/:id', platform.saveBanner);
router.delete('/banners/:id', platform.removeBanner);

router.get('/flash-sales', platform.listFlashSales);
router.post('/flash-sales', platform.saveFlashSale);
router.put('/flash-sales/:id', platform.saveFlashSale);
router.delete('/flash-sales/:id', platform.removeFlashSale);
router.get('/flash-sales/:id/performance', platform.flashPerformance);

router.get('/faqs', platform.listFaqsAdmin);
router.post('/faqs', platform.saveFaq);
router.put('/faqs/:id', platform.saveFaq);
router.delete('/faqs/:id', platform.removeFaq);

router.get('/blog', platform.listBlogAdmin);
router.post('/blog', platform.saveBlog);
router.put('/blog/:id', platform.saveBlog);
router.delete('/blog/:id', platform.removeBlog);

router.get('/newsletter', platform.listNewsletter);
router.get('/newsletter/export', platform.exportNewsletter);
router.delete('/newsletter/:id', platform.removeNewsletter);
router.get('/contacts', platform.listContacts);
router.put('/contacts/:id', platform.updateContact);
router.delete('/contacts/:id', platform.removeContact);

router.get('/groups', platform.listGroups);
router.post('/groups', platform.saveGroup);
router.put('/groups/:id', platform.saveGroup);
router.delete('/groups/:id', platform.removeGroup);

router.get('/pincodes', platform.listPincodes);
router.post('/pincodes', platform.savePincode);
router.put('/pincodes/:id', platform.savePincode);
router.delete('/pincodes/:id', platform.removePincode);

router.get('/notifications', platform.listNotifications);
router.post('/notifications/read-all', platform.markAllNotificationsRead);
router.post('/notifications/:id/read', platform.markNotificationRead);

router.get('/featured', platform.featuredList);
router.put('/featured/reorder', platform.featuredReorder);
router.put('/featured/:id', platform.setFeatured);

router.get('/returns', platform.listReturns);
router.put('/returns/:id', platform.updateReturn);
router.post('/returns/:id/pickup', platform.bookReturnPickup);
router.get('/ithink/warehouses', platform.ithinkWarehouses);
router.get('/webhooks', require('../controllers/webhookController').adminEvents);
router.get('/webhooks/urls', require('../controllers/webhookController').list);

module.exports = router;
