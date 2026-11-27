// Fine-grained admin access: a superadmin can limit an admin to selected panel sections.
// No stored list (undefined / empty) keeps the previous behaviour: full admin access.
const User = require('../models/User');
const LdapProfile = require('../models/LdapProfile');

const ADMIN_SECTIONS = [
  'dashboard', 'reports', 'weeks', 'orders', 'foods', 'users', 'departments',
  'finance', 'payments', 'guests', 'announcements', 'surveys', 'backup',
];

const SECTION_LABELS = {
  dashboard: 'داشبورد', reports: 'گزارش‌ها', weeks: 'هفته‌ها و منو', orders: 'سفارش‌ها', foods: 'غذاها',
  users: 'کاربران', departments: 'واحدها', finance: 'مالی', payments: 'پرداخت‌ها', guests: 'مهمان‌ها',
  announcements: 'اطلاعیه‌ها', surveys: 'نظرسنجی', backup: 'پشتیبان',
};

// /api/admin/<prefix> → section. Paths not listed (settings, security…) have their own role checks.
const PATH_SECTIONS = [
  [/^\/(dashboard|insights)(\/|$)/, 'dashboard'],
  [/^\/(finance-|discount-codes)/, 'finance'],
  [/^\/(payments|payment-settings)(\/|$)/, 'payments'],
  [/^\/reports(\/|$)/, 'reports'],
  [/^\/(users|user-reservations)(\/|$)/, 'users'],
  [/^\/guests(\/|$)/, 'guests'],
  [/^\/announcements(\/|$)/, 'announcements'],
  [/^\/surveys(\/|$)/, 'surveys'],
  [/^\/departments(\/|$)/, 'departments'],
  [/^\/(weeks|menu-items)(\/|$)/, 'weeks'],
  [/^\/backup(\/|$)/, 'backup'],
];

function normalizePermissions(list) {
  if (!Array.isArray(list)) return null;
  const clean = [...new Set(list.map(String).filter((s) => ADMIN_SECTIONS.includes(s)))];
  return clean.length ? clean : null;
}

function isSuper(user) {
  return String(user?.role || '').toLowerCase() === 'superadmin';
}

function ldapName(user) {
  if (user?.authSource === 'ldap') return String(user.username || '').toLowerCase();
  const m = /^ldap:(.+)$/.exec(String(user?.id || ''));
  return m ? m[1].toLowerCase() : null;
}

/** null = unrestricted. Cached on the request object. */
async function getAdminPermissions(user, req) {
  if (!user || isSuper(user)) return null;
  if (req && req._adminPermissions !== undefined) return req._adminPermissions;
  let list = null;
  try {
    const ldap = ldapName(user);
    const doc = ldap
      ? await LdapProfile.findOne({ ldapUsername: ldap }).select('adminPermissions').lean()
      : await User.findById(user.id).select('adminPermissions').lean();
    list = normalizePermissions(doc?.adminPermissions);
  } catch {
    list = null;
  }
  if (req) req._adminPermissions = list;
  return list;
}

async function canAccessSection(user, section, req) {
  const perms = await getAdminPermissions(user, req);
  return !perms || perms.includes(section);
}

function denied(res) {
  return res.status(403).json({ success: false, code: 'FORBIDDEN_SECTION', message: 'دسترسی شما به این بخش محدود شده است' });
}

/** For route files outside /api/admin (orders, foods). */
function requireAdminSection(section) {
  return async (req, res, next) => ((await canAccessSection(req.user, section, req)) ? next() : denied(res));
}

/** Mounted on the /api/admin router after the role check. */
async function adminSectionGuard(req, res, next) {
  // Shared lookup lists (week picker, department picker) are readable by every admin.
  if (req.method === 'GET' && /^\/(departments|weeks)\/?$/.test(req.path)) return next();
  const hit = PATH_SECTIONS.find(([re]) => re.test(req.path));
  if (!hit) return next();
  return (await canAccessSection(req.user, hit[1], req)) ? next() : denied(res);
}

module.exports = {
  ADMIN_SECTIONS,
  SECTION_LABELS,
  normalizePermissions,
  getAdminPermissions,
  canAccessSection,
  requireAdminSection,
  adminSectionGuard,
};
