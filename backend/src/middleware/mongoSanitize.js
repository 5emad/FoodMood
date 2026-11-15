/** Reject operator and prototype keys before application code builds MongoDB queries. */

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasUnsafeKey(value) {
  const pending = [value];
  const seen = new WeakSet();
  while (pending.length) {
    const current = pending.pop();
    if (!current || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);
    for (const key of Object.keys(current)) {
      if (key.startsWith('$') || key.includes('.') || FORBIDDEN_KEYS.has(key)) return true;
      pending.push(current[key]);
    }
  }
  return false;
}

const mongoSanitize = (req, res, next) => {
  if (hasUnsafeKey(req.body) || hasUnsafeKey(req.query) || hasUnsafeKey(req.params)) {
    return res.status(400).json({ success: false, message: 'ساختار درخواست نامعتبر است' });
  }
  next();
};

module.exports = mongoSanitize;
