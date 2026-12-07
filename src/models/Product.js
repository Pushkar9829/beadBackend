const mongoose = require('mongoose');
const seoFields = require('./seoFields');

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true },
    family: { type: String, enum: ['crystals', 'rudraksha', 'gemstones', 'others'], required: true },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category' },
    collectionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Collection' }],
    sku: { type: String, trim: true, unique: true, sparse: true },
    images: [String],
    description: String,
    shortDescription: String,
    // "Key benefits" bullets on the product page.
    benefits: {
      type: [{ type: String, trim: true, maxlength: 300 }],
      validate: { validator: (v) => v.length <= 8, message: 'Up to 8 benefits.' },
    },
    // "Key features" bullets on the product page (size, material, fit...), shown above the benefits.
    keyFeatures: {
      type: [{ type: String, trim: true, maxlength: 300 }],
      validate: { validator: (v) => v.length <= 10, message: 'Up to 10 key features.' },
    },
    price: { type: Number, required: true, min: 0 },
    compareAtPrice: Number,
    stock: { type: Number, default: 0 },
    lowStockLimit: { type: Number, default: 5 },
    featured: { type: Boolean, default: false },
    featuredSort: { type: Number, default: 0 },
    rating: { type: Number, min: 0, max: 5, default: 5 },
    reviewCount: { type: Number, min: 0 },
    isActive: { type: Boolean, default: true },
    colorHex: { type: String, default: '#6B3FA0' },
    attributes: { type: Map, of: String },
    seo: seoFields,
  },
  { timestamps: true }
);

productSchema.index({ family: 1, categoryId: 1, isActive: 1 });
productSchema.index({ featured: 1 });

module.exports = mongoose.model('Product', productSchema);
