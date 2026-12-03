const mongoose = require('mongoose');

// Log of customer WhatsApp messages (cart reminders, order updates) for Admin -> Settings -> WhatsApp.
// Phone numbers are stored masked. Kept 90 days.
const whatsAppMessageSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['cart_reminder', 'cart_follow_up', 'order_confirmed', 'order_shipped', 'test'], required: true },
    template: String,
    to: String, // masked
    refType: { type: String, enum: ['cart', 'order', 'none'], default: 'none' },
    refId: mongoose.Schema.Types.ObjectId,
    ref: String, // order number / customer name, for the admin list
    status: { type: String, enum: ['sent', 'failed', 'skipped'], required: true },
    messageId: String,
    error: String,
  },
  { timestamps: true }
);
whatsAppMessageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
whatsAppMessageSchema.index({ kind: 1, createdAt: -1 });

module.exports = mongoose.model('WhatsAppMessage', whatsAppMessageSchema);
