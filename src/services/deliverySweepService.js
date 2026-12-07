// Background courier check: every 2 hours, refresh iThink tracking for shipped orders, so an order
// turns "delivered" on its own once the courier delivers it (this also unlocks the customer's
// crystal certificates, which stay locked until delivery). Admin "Track" and the iThink webhook keep
// working as before; this only covers shipments nobody refreshed.
const Order = require('../models/Order');
const ithink = require('./ithinkService');

const EVERY_MS = 2 * 60 * 60 * 1000; // run every 2 hours
const STALE_MS = 2 * 60 * 60 * 1000; // skip orders tracked in the last 2 hours
const MAX_PER_RUN = 40; // keep each run light on the courier API

let running = false;

async function sweepShippedOrders() {
  if (running) return { skipped: true };
  running = true;
  const result = { checked: 0, delivered: 0, errors: 0 };
  try {
    const before = new Date(Date.now() - STALE_MS);
    const orders = await Order.find({
      status: 'shipped',
      'shipment.waybill': { $nin: [null, ''] },
      $or: [{ 'shipment.lastTrackedAt': { $exists: false } }, { 'shipment.lastTrackedAt': null }, { 'shipment.lastTrackedAt': { $lt: before } }],
    })
      .sort({ 'shipment.lastTrackedAt': 1 })
      .limit(MAX_PER_RUN);
    for (const order of orders) {
      result.checked += 1;
      try {
        const tracking = await ithink.track(order.shipment.waybill);
        await ithink.applyTrackingToOrder(order, tracking, 'forward');
        await order.save();
        if (order.status === 'delivered') result.delivered += 1;
      } catch (err) {
        result.errors += 1;
        // No tracking yet / courier down: try again next run without hammering it now.
        order.shipment.lastTrackedAt = new Date();
        await order.save().catch(() => {});
      }
    }
  } finally {
    running = false;
  }
  return result;
}

function startDeliverySweep() {
  const run = () =>
    sweepShippedOrders()
      .then((r) => r.delivered && console.log(`Courier sweep: ${r.delivered} order(s) delivered (${r.checked} checked).`))
      .catch((err) => console.warn('Courier sweep:', err.message));
  setInterval(run, EVERY_MS).unref();
  // First run a few minutes after start, so deploys do not all hit the courier at once.
  setTimeout(run, 5 * 60 * 1000).unref();
}

module.exports = { startDeliverySweep, sweepShippedOrders };
