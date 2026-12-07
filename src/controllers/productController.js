const Product = require('../models/Product');
const Category = require('../models/Category');
const Collection = require('../models/Collection');
const mongoose = require('mongoose');
const {
  asyncHandler,
  slugifyName,
  cleanBody,
  toStr,
  escapeRegex,
  UPDATE_OPTS,
  mergeNestedKeys,
  takeNullsAsUnset,
  buildUpdate,
} = require('../utils/asyncHandler');
const { parsePage, pageMeta, parseSort } = require('../utils/pagination');
const { getSalePriceMap, applySaleToProduct } = require('../services/flashSaleService');
const { productsForCollection } = require('../services/collectionService');
const { attachProductRating } = require('../lib/productRating');

const MAX_SLUGS = 24;

function asAttributes(value) {
  if (!value) return {};
  if (value instanceof Map) return Object.fromEntries(value);
  if (typeof value.toObject === 'function') return value.toObject();
  return { ...value };
}

function withPublicFields(product, saleMap) {
  const next = applySaleToProduct(product, saleMap);
  return attachProductRating({ ...next, attributes: asAttributes(next.attributes) });
}

exports.listPublic = asyncHandler(async (req, res) => {
  const filter = { isActive: true };
  const family = toStr(req.query.family, 40);
  const categorySlug = toStr(req.query.category, 120);
  const collectionSlug = toStr(req.query.collection, 120);
  if (family) filter.family = family;
  if (req.query.featured === 'true') filter.featured = true;
  // maxPrice=1500: pieces at or under a price (home "Under ₹1,500" tab).
  const maxPrice = Number(req.query.maxPrice);
  if (req.query.maxPrice !== undefined && Number.isFinite(maxPrice) && maxPrice > 0) filter.price = { $lte: maxPrice };
  // slugs=a,b,c: resolve specific active products (e.g. home hotspots / shop-the-look points).
  if (req.query.slugs !== undefined) {
    const rawSlugs = (Array.isArray(req.query.slugs) ? req.query.slugs.map((v) => toStr(v, 200)).join(',') : toStr(req.query.slugs, 24 * 200)).split(',');
    const slugs = [...new Set(rawSlugs.map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(0, MAX_SLUGS);
    filter.slug = { $in: slugs };
  }
  if (categorySlug) {
    const cat = await Category.findOne({ slug: categorySlug });
    if (cat) {
      const children = await Category.find({ parentId: cat._id }).select('_id');
      const ids = [cat._id, ...children.map((c) => c._id)];
      filter.categoryId = { $in: ids };
    }
  }
  // Always paginated: callers without ?page get the first page with a generous default limit.
  const { page, limit, skip } = parsePage(req, req.query.page ? 24 : 500, 500);
  const saleMap = await getSalePriceMap();
  if (collectionSlug) {
    const collection = await Collection.findOne({ slug: collectionSlug, isActive: true })
      .select('name slug description image sortOrder ruleType ruleConfig')
      .lean();
    if (collection) {
      const all = (await productsForCollection(collection, filter.family ? { family: filter.family } : {})).map((p) =>
        withPublicFields(p, saleMap)
      );
      const { ruleConfig, ...publicCollection } = collection;
      return res.json({
        products: all.slice(skip, skip + limit),
        collection: publicCollection,
        pagination: pageMeta(all.length, page, limit),
      });
    }
    // An unknown or hidden collection lists nothing, never the whole catalog.
    return res.json({ products: [], collection: null, pagination: pageMeta(0, page, limit) });
  }
  const sort = req.query.featured === 'true' ? { featuredSort: 1, createdAt: -1 } : { createdAt: -1 };
  const [rows, total] = await Promise.all([
    Product.find(filter).populate('categoryId', 'name slug family').sort(sort).skip(skip).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);
  res.json({
    products: rows.map((p) => withPublicFields(p, saleMap)),
    pagination: pageMeta(total, page, limit),
  });
});

exports.getBySlug = asyncHandler(async (req, res) => {
  const product = await Product.findOne({ slug: toStr(req.params.slug, 200), isActive: true })
    .populate('categoryId', 'name slug family seo')
    .populate('collectionIds', 'name slug')
    .lean();
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  const saleMap = await getSalePriceMap();
  res.json({ product: withPublicFields(product, saleMap) });
});

function makeSku(name) {
  const base = slugifyName(name || 'item').replace(/-/g, '').slice(0, 8).toUpperCase() || 'ITEM';
  return `KS-${base}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

const PRODUCT_NULLABLE = ['compareAtPrice', 'sku'];
const MAX_IDS = 100;

exports.adminList = asyncHandler(async (req, res) => {
  const sort = parseSort(req, ['createdAt', 'name', 'price', 'stock'], '-createdAt');
  const filter = {};
  // ids=<id,id,...>: resolve specific products (e.g. a picker's current selection). Invalid ids are ignored.
  if (req.query.ids !== undefined) {
    const rawIds = (Array.isArray(req.query.ids) ? req.query.ids.join(',') : toStr(req.query.ids, 100 * 30)).split(',');
    const ids = [...new Set(rawIds.map((id) => id.trim()).filter((id) => mongoose.isValidObjectId(id)))].slice(0, MAX_IDS);
    filter._id = { $in: ids };
  }
  const q = toStr(req.query.q, 100);
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    filter.$or = [{ name: rx }, { sku: rx }];
  }
  const status = toStr(req.query.status, 20);
  if (status === 'active') filter.isActive = true;
  else if (status === 'inactive') filter.isActive = false;
  const family = toStr(req.query.family, 40);
  if (family && family !== 'all') filter.family = family;
  const categoryId = toStr(req.query.categoryId, 40);
  if (categoryId && categoryId !== 'all') {
    if (!mongoose.isValidObjectId(categoryId)) return res.status(400).json({ message: 'Invalid category id.' });
    filter.categoryId = categoryId;
  }
  const stock = toStr(req.query.stock, 10);
  if (stock === 'out') filter.stock = { $lte: 0 };
  else if (stock === 'low') {
    filter.$expr = { $and: [{ $gt: ['$stock', 0] }, { $lte: ['$stock', { $ifNull: ['$lowStockLimit', 5] }] }] };
  }
  if (req.query.featured === 'true') filter.featured = true;
  else if (req.query.featured === 'false') filter.featured = { $ne: true };

  const { page, limit, skip } = parsePage(req, 25, 100);
  const sortSpec = sort.startsWith('-') ? { [sort.slice(1)]: -1, _id: -1 } : { [sort]: 1, _id: 1 };
  const [rows, total] = await Promise.all([
    Product.find(filter)
      .populate('categoryId', 'name slug')
      .populate('collectionIds', 'name slug')
      .sort(sortSpec)
      .skip(skip)
      .limit(limit)
      .lean(),
    Product.countDocuments(filter),
  ]);
  res.json({
    products: rows.map((p) => ({ ...p, attributes: asAttributes(p.attributes) })),
    pagination: pageMeta(total, page, limit),
  });
});

exports.adminGetOne = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Product not found.' });
  const product = await Product.findById(req.params.id)
    .populate('categoryId', 'name slug')
    .populate('collectionIds', 'name slug')
    .lean();
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  res.json({ product: { ...product, attributes: asAttributes(product.attributes) } });
});

const FAMILIES = ['crystals', 'rudraksha', 'gemstones', 'others'];

function flag(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const s = String(value).trim().toLowerCase();
  if (['true', 'yes', 'y', '1', 'active', 'show', 'visible', 'live'].includes(s)) return true;
  if (['false', 'no', 'n', '0', 'inactive', 'hide', 'hidden', 'draft'].includes(s)) return false;
  return fallback;
}

// Sheet column headers are matched loosely: "Product Name", "product_name" and "name" all mean the name.
const IMPORT_COLUMNS = {
  name: ['name', 'productname', 'product', 'title', 'itemname'],
  family: ['family', 'type', 'house', 'producttype'],
  price: ['price', 'sellingprice', 'saleprice', 'rate', 'priceinr'],
  compareAtPrice: ['mrp', 'compareatprice', 'compareat', 'originalprice', 'oldprice'],
  stock: ['stock', 'qty', 'quantity', 'inventory', 'stockqty'],
  sku: ['sku', 'code', 'productcode', 'itemcode'],
  slug: ['slug', 'urlslug'],
  category: ['category', 'categoryname', 'subcategory', 'categoryslug'],
  shortDescription: ['shortdescription', 'short', 'shortdesc', 'tagline', 'subtitle', 'summary', 'productshortdescription'],
  description: ['description', 'details', 'desc', 'longdescription', 'productdescription', 'fulldescription', 'productdetails', 'about'],
  keyFeatures: ['keyfeatures', 'keyfeature', 'features', 'productfeatures'],
  benefits: ['benefits', 'benefit', 'energybenefits', 'keybenefits', 'productbenefits', 'sacredenergybenefits', 'sacredenergyandbenefits', 'uses'],
  images: ['images', 'image', 'imageurl', 'imageurls', 'photo', 'photos', 'imagefile', 'imagefiles', 'picture'],
  colorHex: ['colorhex', 'color', 'colour'],
  isActive: ['isactive', 'active', 'status', 'visible', 'show'],
  featured: ['featured', 'feature'],
};
const COLUMN_OF = new Map(Object.entries(IMPORT_COLUMNS).flatMap(([field, names]) => names.map((n) => [n, field])));

function normalizeRow(raw) {
  const row = {};
  for (const [key, value] of Object.entries(raw || {})) {
    const field = COLUMN_OF.get(String(key).toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (field && (row[field] === undefined || row[field] === '')) row[field] = value;
  }
  return row;
}

const money = (value) => {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const n = Number(String(value).replace(/[,₹\s]|rs\.?|inr/gi, ''));
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Bulk listing from an Excel/CSV sheet (admin). Each row creates a product, or updates the one with the
 * same SKU (or the same URL slug when there is no SKU). Images may be web links or the file names of
 * pictures already uploaded in Admin -> Media. The family may be left empty when the category implies it.
 * Responds with a per-row report (sheet row numbers) so the admin can fix and re-upload only what failed.
 */
exports.adminImport = asyncHandler(async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500) : [];
  if (!rows.length) return res.status(400).json({ message: 'The sheet has no rows.' });
  const headerRow = Number(req.body?.headerRow) || 1;

  const categories = await Category.find().select('name slug family').lean();
  const categoryBy = new Map();
  for (const category of categories) {
    if (category.slug) categoryBy.set(String(category.slug).toLowerCase(), category);
    if (category.name) categoryBy.set(String(category.name).trim().toLowerCase(), category);
  }
  const Media = require('../models/Media');
  const mediaCache = new Map();
  async function imageUrl(token) {
    if (/^(https?:)?\/\//i.test(token) || token.startsWith('/')) return token;
    const key = token.toLowerCase();
    if (!mediaCache.has(key)) {
      const rx = new RegExp(`^${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
      const media = await Media.findOne({ $or: [{ originalName: rx }, { filename: rx }] }).sort({ createdAt: -1 }).lean();
      mediaCache.set(key, media?.url || null);
    }
    return mediaCache.get(key);
  }

  let created = 0;
  let updated = 0;
  const failed = [];
  const results = [];
  for (let i = 0; i < rows.length; i += 1) {
    const sheetRow = Number(rows[i]?.__row) || headerRow + 1 + i;
    const row = normalizeRow(rows[i]);
    if (Object.values(row).every((v) => v === undefined || String(v).trim() === '')) continue; // blank line
    const name = toStr(row.name, 200);
    const fail = (message) => failed.push({ row: sheetRow, name, message });
    if (!name) {
      fail('Name is missing.');
      continue;
    }
    const price = money(row.price);
    if (price === null || Number.isNaN(price) || price < 0) {
      fail('Price is missing or not a number.');
      continue;
    }

    const categoryKey = toStr(row.category, 160).toLowerCase();
    let category = null;
    if (categoryKey) {
      category = categoryBy.get(categoryKey) || null;
      if (!category) {
        fail(`Category "${toStr(row.category, 160)}" was not found. Use a name from the Categories sheet of the template.`);
        continue;
      }
    }
    const familyRaw = toStr(row.family, 40).toLowerCase().replace(/s$/, '');
    // "Kuberstones Mall" is the admin name of the "others" family.
    const isMall = /^kuber\s*stones?\s*mall$|^mall$/.test(familyRaw.replace(/s$/, ''));
    let family = isMall ? 'others' : FAMILIES.find((f) => f.replace(/s$/, '') === familyRaw) || '';
    if (!family && toStr(row.family, 40)) {
      fail(`Family "${toStr(row.family, 40)}" is not one of: crystals, rudraksha, gemstones, Kuberstones Mall (others).`);
      continue;
    }
    if (!family) {
      // No family in the sheet: take it from the category when that is clear. Otherwise a new product
      // gets "others" and an existing product keeps its family.
      const catFamilies = Array.isArray(category?.family) ? category.family : category?.family ? [category.family] : [];
      family = catFamilies.length === 1 ? catFamilies[0] : '';
    }

    const images = [];
    const missingImages = [];
    for (const token of String(row.images ?? '').split(/[|,\n]/).map((t) => t.trim()).filter(Boolean).slice(0, 8)) {
      const url = await imageUrl(token);
      if (url) images.push(url);
      else missingImages.push(token);
    }
    if (missingImages.length) {
      fail(`Image ${missingImages.map((m) => `"${m}"`).join(', ')} not found. Upload it in Admin → Media first, or use a full web link.`);
      continue;
    }

    const compareAt = money(row.compareAtPrice);
    const benefits = String(row.benefits ?? '').split(/[|\n;]/).map((b) => b.trim()).filter(Boolean).slice(0, 8);
    const keyFeatures = String(row.keyFeatures ?? '').split(/[|\n;]/).map((b) => b.trim()).filter(Boolean).slice(0, 10);
    const data = { name, price };
    // Blank cells leave what an existing product already has (a re-upload must not erase anything).
    if (family) data.family = family;
    const isActive = flag(row.isActive, undefined);
    const featured = flag(row.featured, undefined);
    if (isActive !== undefined) data.isActive = isActive;
    if (featured !== undefined) data.featured = featured;
    const description = toStr(row.description, 8000).trim();
    const shortDescription = toStr(row.shortDescription, 500).trim();
    if (description) data.description = description;
    if (shortDescription) data.shortDescription = shortDescription;
    if (row.stock !== undefined && String(row.stock).trim() !== '') data.stock = Math.max(0, Math.floor(Number(row.stock) || 0));
    if (compareAt && compareAt > price) data.compareAtPrice = compareAt;
    if (benefits.length) data.benefits = benefits;
    if (keyFeatures.length) data.keyFeatures = keyFeatures;
    if (images.length) data.images = images;
    if (category) data.categoryId = category._id;
    const color = toStr(row.colorHex, 20).trim();
    if (/^#?[0-9a-f]{6}$/i.test(color)) data.colorHex = color.startsWith('#') ? color : `#${color}`;

    const sku = toStr(row.sku, 80).trim();
    const slug = slugifyName(toStr(row.slug, 160) || name);
    try {
      const existing = sku ? await Product.findOne({ sku }) : await Product.findOne({ slug });
      if (existing) {
        await Product.updateOne({ _id: existing._id }, { $set: data }, { runValidators: true });
        updated += 1;
        results.push({ row: sheetRow, name, action: 'updated', id: existing._id });
      } else {
        const product = await Product.create({ stock: 0, family: 'others', isActive: true, featured: false, ...data, slug, sku: sku || makeSku(name) });
        created += 1;
        results.push({ row: sheetRow, name, action: 'created', id: product._id });
      }
    } catch (err) {
      const msg = err?.code === 11000 ? 'Another product already uses this SKU or name (URL).' : err.message || 'Could not save this row.';
      fail(msg);
    }
  }
  res.json({ created, updated, failed: failed.slice(0, 200), failedCount: failed.length, results: results.slice(0, 500) });
});

exports.adminCreate = asyncHandler(async (req, res) => {
  const data = cleanBody(req.body);
  takeNullsAsUnset(data, PRODUCT_NULLABLE); // nothing to unset on create; just drop the nulls
  if (!data.slug && data.name) data.slug = slugifyName(data.name);
  if (!data.sku) data.sku = makeSku(toStr(data.name));
  const product = await Product.create(data);
  res.status(201).json({ product });
});

exports.adminUpdate = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Product not found.' });
  const data = cleanBody(req.body);
  const $unset = takeNullsAsUnset(data, PRODUCT_NULLABLE);
  const update = buildUpdate(mergeNestedKeys(data, ['seo']), $unset);
  const product = await Product.findByIdAndUpdate(req.params.id, update, UPDATE_OPTS);
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  res.json({ product });
});

exports.adminRemove = asyncHandler(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Product not found.' });
  const product = await Product.findByIdAndDelete(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  res.json({ ok: true });
});

