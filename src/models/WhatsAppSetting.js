const mongoose = require('mongoose');

// WhatsApp login switch (Admin -> Settings -> WhatsApp login). One document, key 'main'.
const whatsAppSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'main' },
    enabled: { type: Boolean, default: true },
    // Customer messages (WhatsApp CRM). Off until the Meta templates are approved.
    crm: {
      enabled: { type: Boolean, default: false },
      enabledAt: Date, // only carts/orders after this moment are messaged
      lang: { type: String, default: 'en' },
      cartReminder: { type: Boolean, default: true },
      cartReminderMinutes: { type: Number, default: 60, min: 15, max: 1440 },
      cartReminderTemplate: { type: String, default: 'cart_reminder' },
      cartFollowUp: { type: Boolean, default: true },
      cartFollowUpHours: { type: Number, default: 24, min: 2, max: 168 },
      cartFollowUpTemplate: { type: String, default: 'cart_reminder_2' },
      orderConfirmed: { type: Boolean, default: true },
      orderConfirmedTemplate: { type: String, default: 'order_confirmed' },
      orderShipped: { type: Boolean, default: true },
      orderShippedTemplate: { type: String, default: 'order_shipped' },
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);

module.exports = mongoose.model('WhatsAppSetting', whatsAppSettingSchema);
