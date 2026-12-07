// Customer order responses: crystal certificates unlock only once the order is delivered.
// Before that the customer sees each certificate's name with "unlocks after delivery", but no file
// link. Admin routes are not wrapped, so admins can upload and open certificates at any time.
const OPEN_STATUSES = ['delivered'];

function lockOrder(order) {
  if (!order || typeof order !== 'object') return order;
  const plain = typeof order.toJSON === 'function' ? order.toJSON() : { ...order };
  const certs = Array.isArray(plain.certificates) ? plain.certificates : [];
  const open = OPEN_STATUSES.includes(plain.status);
  plain.certificatesLocked = !open && certs.length > 0;
  plain.certificates = certs.map((c) => {
    const base = { _id: c._id, title: c.title, fileType: c.fileType, itemIndex: c.itemIndex, itemName: c.itemName, uploadedAt: c.uploadedAt };
    return open ? { ...base, url: c.url } : { ...base, locked: true };
  });
  return plain;
}

/** Express middleware: rewrites `order` / `orders` in this route's JSON response. */
function lockCertificates(req, res, next) {
  const send = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === 'object' && res.statusCode < 400) {
      const out = { ...body };
      if (out.order) out.order = lockOrder(out.order);
      if (Array.isArray(out.orders)) out.orders = out.orders.map(lockOrder);
      return send(out);
    }
    return send(body);
  };
  next();
}

module.exports = { lockCertificates, lockOrder };
