export const ADMIN_TAB_NAMES = [
  'dashboard',
  'reports',
  'weeks',
  'orders',
  'foods',
  'users',
  'departments',
  'finance',
  'payments',
  'guests',
  'announcements',
  'surveys',
  'backup',
];

export function isAdminTab(name) {
  return ADMIN_TAB_NAMES.includes(name);
}

export function adminTabPath(tab) {
  const name = isAdminTab(tab) ? tab : 'dashboard';
  return `/admin/${name}`;
}

export function tabFromPathname(pathname) {
  const parts = String(pathname || '').split('/').filter(Boolean);
  if (parts[0] === 'admin' && isAdminTab(parts[1])) return parts[1];
  return 'dashboard';
}
