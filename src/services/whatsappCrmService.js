// WhatsApp customer messages ("CRM"): abandoned-cart reminder + follow-up, order confirmed, order shipped.
// A sweep runs every 2 minutes. Each message is claimed in the database before it is sent, so a message
// is never sent twice (even with several API processes). Only carts and orders newer than the moment the
// admin switched the messages on are considered, so switching on never messages old customers.
const Cart = require('../models/Cart');
const Order = require('../models/Order');
const User = require('../models/User');
const WhatsAppSetting = require('../models/WhatsAppSetting');
const WhatsAppMessage = require('../models/WhatsAppMessage');
const wa = require('./whatsappService');

const SWEEP_MS = 2 * 60 * 1000;
const BATCH = 25;
const CART_MAX_AGE_MS = 3 * 24 * 3600 * 1000; // older abandoned carts are not chased
const REMIND_AGAIN_AFTER_MS = 3 * 24 * 3600 * 1000; // a new reminder only after fresh cart activity and 3 days
const SITE = (process.env.FRONTEND_URL || 'https://www.kuberstones.com').replace(/\/$/, '');

const DEFAULTS = {
  enabled: false,
  lang: 'en',
  cartReminder: true,
  cartReminderMinutes: 60,
  cartReminderTemplate: 'cart_reminder',
  cartFollowUp: true,
  cartFollowUpHours: 24,
  cartFollowUpTemplate: 'cart_reminder_2',
  orderConfirmed: true,
  orderConfirmedTemplate: 'order_confirmed',
  orderShipped: true,
  orderShippedTemplate: 'order_shipped',
};

async function crmSettings() {
  const doc = await WhatsAppSetting.findOne({ key: 'main' }).lean();
  return { ...DEFAULTS, ...(doc?.crm || {}) };
}

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
const money = (n) => Math.round(Number(n) || 0).toLocaleString('en-IN');

function cartSummary(items) {
  const names = (items || []).map((i) => i?.snapshot?.name || (i?.kind === 'custom_bracelet' ? 'your custom bracelet' : 'a piece')).filter(Boolean);
  if (!names.length) return 'your pieces';
  return names.length === 1 ? names[0] : `${names[0]} and ${names.length - 1} more`;
}

async function log(entry) {
  try {
    await WhatsAppMessage.create(entry);
  } catch (err) {
    console.warn('[wa-crm] log:', err.message);
  }
}

async function deliver({ kind, template, phone, body, refType, refId, ref, lang }) {
  const to = wa.maskPhone(phone);
  try {
    const { messageId } = await wa.sendTemplate(phone, template, { lang, body });
    await log({ kind, template, to, refType, refId, ref, status: 'sent', messageId });
    return { ok: true, messageId };
  } catch (err) {
    const error = err.detail || err.message;
    console.warn(`[wa-crm] ${kind} to ${to} failed: ${error}`);
    await log({ kind, template, to, refType, refId, ref, status: 'failed', error });
    return { ok: false, error };
  }
}

function orderPhone(order, user) {
  return wa.normalizePhone(user?.whatsappPhone || order.phone || order.shippingAddress?.phone || '');
}

/* ---------------- orders ---------------- */

async function sendOrderConfirmations(cfg, since) {
  const orders = await Order.find({
    createdAt: { $gte: since },
    status: { $nin: ['pending_payment', 'cancelled'] },
    'wa.confirmedAt': { $exists: false },
    $or: [{ 'payment.method': 'cod' }, { 'payment.status': 'paid' }],
  })
    .sort({ createdAt: 1 })
    .limit(BATCH)
    .lean();
  for (const order of orders) {
    const claimed = await Order.updateOne({ _id: order._id, 'wa.confirmedAt': { $exists: false } }, { $set: { 'wa.confirmedAt': new Date() } }, { timestamps: false });
    if (!claimed.modifiedCount) continue;
    const user = order.userId ? await User.findById(order.userId).select('name whatsappPhone').lean() : null;
    const phone = orderPhone(order, user);
    if (!phone) {
      await log({ kind: 'order_confirmed', template: cfg.orderConfirmedTemplate, refType: 'order', refId: order._id, ref: order.orderNumber, status: 'skipped', error: 'No mobile number on the order.' });
      continue;
    }
    const res = await deliver({
      kind: 'order_confirmed',
      template: cfg.orderConfirmedTemplate,
      lang: cfg.lang,
      phone,
      refType: 'order',
      refId: order._id,
      ref: order.orderNumber,
      body: [firstName(user?.name || order.contactName || order.shippingAddress?.name), order.orderNumber, money(order.total)],
    });
    if (!res.ok) await Order.updateOne({ _id: order._id }, { $set: { 'wa.lastError': res.error } }, { timestamps: false });
  }
}

async function sendShippedNotices(cfg, since) {
  const orders = await Order.find({
    createdAt: { $gte: since },
    status: { $in: ['shipped', 'delivered'] },
    'shipment.waybill': { $type: 'string', $ne: '' },
    'wa.shippedAt': { $exists: false },
  })
    .sort({ createdAt: 1 })
    .limit(BATCH)
    .lean();
  for (const order of orders) {
    const claimed = await Order.updateOne({ _id: order._id, 'wa.shippedAt': { $exists: false } }, { $set: { 'wa.shippedAt': new Date() } }, { timestamps: false });
    if (!claimed.modifiedCount) continue;
    const user = order.userId ? await User.findById(order.userId).select('name whatsappPhone').lean() : null;
    const phone = orderPhone(order, user);
    if (!phone) {
      await log({ kind: 'order_shipped', template: cfg.orderShippedTemplate, refType: 'order', refId: order._id, ref: order.orderNumber, status: 'skipped', error: 'No mobile number on the order.' });
      continue;
    }
    const tracking = order.shipment?.trackingUrl || `https://my.ithinklogistics.com/tracking/${order.shipment.waybill}`;
    const res = await deliver({
      kind: 'order_shipped',
      template: cfg.orderShippedTemplate,
      lang: cfg.lang,
      phone,
      refType: 'order',
      refId: order._id,
      ref: order.orderNumber,
      body: [firstName(user?.name || order.contactName || order.shippingAddress?.name), order.orderNumber, order.shipment?.carrier || 'our courier', tracking],
    });
    if (!res.ok) await Order.updateOne({ _id: order._id }, { $set: { 'wa.lastError': res.error } }, { timestamps: false });
  }
}

/* ---------------- carts ---------------- */

async function cartRecipient(cart) {
  if (!cart.userId) return null;
  const user = await User.findById(cart.userId).select('name whatsappPhone role').lean();
  if (!user || ['admin', 'manager', 'staff'].includes(user.role)) return null;
  const phone = wa.normalizePhone(user.whatsappPhone || '');
  return phone ? { user, phone } : null;
}

async function sendCartReminders(cfg, since) {
  const now = Date.now();
  const before = new Date(now - cfg.cartReminderMinutes * 60 * 1000);
  const notOlder = new Date(Math.max(since.getTime(), now - CART_MAX_AGE_MS));
  const carts = await Cart.find({ userId: { $ne: null }, 'items.0': { $exists: true }, updatedAt: { $lte: before, $gte: notOlder } })
    .sort({ updatedAt: 1 })
    .limit(BATCH * 2)
    .lean();
  let sent = 0;
  for (const cart of carts) {
    if (sent >= BATCH) break;
    const prev = cart.wa || {};
    // Already reminded about this cart state, or reminded recently.
    if (prev.reminderAt && (new Date(prev.reminderFor) >= new Date(cart.updatedAt) || now - new Date(prev.reminderAt) < REMIND_AGAIN_AFTER_MS)) continue;
    const who = await cartRecipient(cart);
    if (!who) continue;
    const claim = await Cart.updateOne(
      { _id: cart._id, updatedAt: cart.updatedAt, 'wa.reminderAt': prev.reminderAt ?? { $exists: false } },
      { $set: { 'wa.reminderAt': new Date(), 'wa.reminderFor': cart.updatedAt }, $unset: { 'wa.followUpAt': '' } },
      { timestamps: false }
    );
    if (!claim.modifiedCount) continue;
    sent += 1;
    const res = await deliver({
      kind: 'cart_reminder',
      template: cfg.cartReminderTemplate,
      lang: cfg.lang,
      phone: who.phone,
      refType: 'cart',
      refId: cart._id,
      ref: who.user.name,
      body: [firstName(who.user.name), cartSummary(cart.items)],
    });
    if (!res.ok) await Cart.updateOne({ _id: cart._id }, { $set: { 'wa.lastError': res.error } }, { timestamps: false });
  }
}

async function sendCartFollowUps(cfg) {
  const now = Date.now();
  const carts = await Cart.find({
    userId: { $ne: null },
    'items.0': { $exists: true },
    'wa.reminderAt': { $exists: true },
    'wa.followUpAt': { $exists: false },
    updatedAt: { $lte: new Date(now - cfg.cartFollowUpHours * 3600 * 1000), $gte: new Date(now - CART_MAX_AGE_MS) },
  })
    .limit(BATCH)
    .lean();
  for (const cart of carts) {
    // Only if nothing changed in the bag since the first reminder.
    if (!cart.wa?.reminderFor || new Date(cart.wa.reminderFor).getTime() !== new Date(cart.updatedAt).getTime()) continue;
    const who = await cartRecipient(cart);
    if (!who) continue;
    const claim = await Cart.updateOne({ _id: cart._id, updatedAt: cart.updatedAt, 'wa.followUpAt': { $exists: false } }, { $set: { 'wa.followUpAt': new Date() } }, { timestamps: false });
    if (!claim.modifiedCount) continue;
    const res = await deliver({
      kind: 'cart_follow_up',
      template: cfg.cartFollowUpTemplate,
      lang: cfg.lang,
      phone: who.phone,
      refType: 'cart',
      refId: cart._id,
      ref: who.user.name,
      body: [firstName(who.user.name), cartSummary(cart.items)],
    });
    if (!res.ok) await Cart.updateOne({ _id: cart._id }, { $set: { 'wa.lastError': res.error } }, { timestamps: false });
  }
}

/* ---------------- sweep ---------------- */

let running = false;
async function sweep() {
  if (running) return;
  running = true;
  try {
    const cfg = await crmSettings();
    if (!cfg.enabled || !cfg.enabledAt || !wa.isConfigured()) return;
    const since = new Date(cfg.enabledAt);
    if (cfg.orderConfirmed) await sendOrderConfirmations(cfg, since);
    if (cfg.orderShipped) await sendShippedNotices(cfg, since);
    if (cfg.cartReminder) await sendCartReminders(cfg, since);
    if (cfg.cartReminder && cfg.cartFollowUp) await sendCartFollowUps(cfg);
  } catch (err) {
    console.warn('[wa-crm] sweep:', err.message);
  } finally {
    running = false;
  }
}

function startWhatsAppCrm() {
  setInterval(sweep, SWEEP_MS).unref();
  setTimeout(sweep, 30 * 1000).unref();
}

/* ---------------- admin actions ---------------- */

/** Abandoned carts page: send the cart reminder now (ignores the timing rules, not the opt-outs). */
async function remindCartNow(cartId) {
  const cfg = await crmSettings();
  if (!wa.isConfigured()) throw Object.assign(new Error('WhatsApp is not configured.'), { status: 503 });
  const cart = await Cart.findById(cartId).lean();
  if (!cart || !cart.items?.length) throw Object.assign(new Error('This bag is empty.'), { status: 404 });
  const who = await cartRecipient(cart);
  if (!who) throw Object.assign(new Error('This customer has no WhatsApp number on their account.'), { status: 400 });
  await Cart.updateOne({ _id: cart._id }, { $set: { 'wa.reminderAt': new Date(), 'wa.reminderFor': cart.updatedAt, remindedAt: new Date() } }, { timestamps: false });
  const res = await deliver({ kind: 'cart_reminder', template: cfg.cartReminderTemplate, lang: cfg.lang, phone: who.phone, refType: 'cart', refId: cart._id, ref: who.user.name, body: [firstName(who.user.name), cartSummary(cart.items)] });
  if (!res.ok) throw Object.assign(new Error(`WhatsApp did not send it: ${res.error}`), { status: 502 });
  return res;
}

/** Settings page: sends one message of the chosen kind with sample values to the given number. */
async function sendTest(kind, rawPhone) {
  const cfg = await crmSettings();
  const phone = wa.normalizePhone(rawPhone);
  if (!phone) throw Object.assign(new Error('Enter a valid WhatsApp number.'), { status: 400 });
  if (!wa.isConfigured()) throw Object.assign(new Error('WhatsApp is not configured.'), { status: 503 });
  const samples = {
    cart_reminder: [cfg.cartReminderTemplate, ['Pushkar', 'Lapis Statement Bracelet']],
    cart_follow_up: [cfg.cartFollowUpTemplate, ['Pushkar', 'Lapis Statement Bracelet']],
    order_confirmed: [cfg.orderConfirmedTemplate, ['Pushkar', 'KS-TEST0001', '2,810']],
    order_shipped: [cfg.orderShippedTemplate, ['Pushkar', 'KS-TEST0001', 'Delhivery', `${SITE}/account`]],
  };
  const [template, body] = samples[kind] || [];
  if (!template) throw Object.assign(new Error('Unknown message type.'), { status: 400 });
  const res = await deliver({ kind: 'test', template, lang: cfg.lang, phone, refType: 'none', ref: kind, body });
  if (!res.ok) throw Object.assign(new Error(`WhatsApp did not send it: ${res.error}`), { status: 502 });
  return res;
}

async function overview() {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const [cfg, byKind, recent] = await Promise.all([
    crmSettings(),
    WhatsAppMessage.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { kind: '$kind', status: '$status' }, n: { $sum: 1 } } }]),
    WhatsAppMessage.find({}).sort({ createdAt: -1 }).limit(25).lean(),
  ]);
  const last30Days = {};
  byKind.forEach(({ _id, n }) => {
    last30Days[_id.kind] = last30Days[_id.kind] || { sent: 0, failed: 0, skipped: 0 };
    last30Days[_id.kind][_id.status] = n;
  });
  return { settings: cfg, last30Days, recent };
}

const STR_FIELDS = ['lang', 'cartReminderTemplate', 'cartFollowUpTemplate', 'orderConfirmedTemplate', 'orderShippedTemplate'];
const BOOL_FIELDS = ['cartReminder', 'cartFollowUp', 'orderConfirmed', 'orderShipped'];

async function saveSettings(body = {}, userId) {
  const current = await crmSettings();
  const $set = {};
  if (typeof body.enabled === 'boolean') {
    $set['crm.enabled'] = body.enabled;
    // The first switch-on (or a switch-on after being off) starts the "only newer than" window.
    if (body.enabled && (!current.enabled || !current.enabledAt)) $set['crm.enabledAt'] = new Date();
  }
  BOOL_FIELDS.forEach((k) => {
    if (typeof body[k] === 'boolean') $set[`crm.${k}`] = body[k];
  });
  STR_FIELDS.forEach((k) => {
    if (body[k] === undefined) return;
    const v = String(body[k]).trim().toLowerCase();
    if (!/^[a-z0-9_]{1,60}$/.test(v)) throw Object.assign(new Error(`${k} must be a WhatsApp template name (letters, numbers, _).`), { status: 400 });
    $set[`crm.${k}`] = v;
  });
  if (body.cartReminderMinutes !== undefined) {
    const n = Number(body.cartReminderMinutes);
    if (!Number.isInteger(n) || n < 15 || n > 1440) throw Object.assign(new Error('Reminder delay must be 15–1440 minutes.'), { status: 400 });
    $set['crm.cartReminderMinutes'] = n;
  }
  if (body.cartFollowUpHours !== undefined) {
    const n = Number(body.cartFollowUpHours);
    if (!Number.isInteger(n) || n < 2 || n > 168) throw Object.assign(new Error('Follow-up delay must be 2–168 hours.'), { status: 400 });
    $set['crm.cartFollowUpHours'] = n;
  }
  if (!Object.keys($set).length) throw Object.assign(new Error('Nothing to save.'), { status: 400 });
  if (userId) $set.updatedBy = userId;
  await WhatsAppSetting.updateOne({ key: 'main' }, { $set }, { upsert: true });
  return crmSettings();
}

module.exports = { startWhatsAppCrm, sweep, remindCartNow, sendTest, overview, saveSettings, crmSettings, cartSummary };
