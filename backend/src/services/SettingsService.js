const AppSetting = require('../models/AppSetting');
const { isEnabledFlag } = require('../helpers/SettingFlags');

const defaultSettings = {
  key: 'default',
  showPricesToUsers: true,
  showFinancialStatementToUsers: true,
  organizationSharePercent: 50,
  organizationName: 'سامانه تغذیه',
  publicUrl: '',
  maxActiveReservations: 0,
  defaultMenuItemCapacity: 20,
  enableCapacityLimit: true,
  allowLocalRegistration: false,
  themePrimary: '#1B3F8D',
  themePrimaryLight: '#4D73B5',
  themePrimaryDark: '#122A62',
  themeGradientFrom: '#0B1A3D',
  themeGradientTo: '#1B3F8D',
  uiFont: 'vazirmatn',
  appVersion: '',
  previousAppVersion: '',
  appVersionUpdatedAt: null,
  ldapEnabled: false,
  ldapUrl: '',
  ldapSecurity: 'ldaps',
  ldapCaCertPath: '',
  ldapCaCertPem: '',
  ldapBaseDn: '',
  ldapBindDn: '',
  ldapUserFilter: '(sAMAccountName={{username}})',
};

function publicSettings(settings) {
  const raw = settings.toObject ? settings.toObject({ getters: false, virtuals: false }) : { ...settings };
  const storedEnc = raw.ldapBindPasswordEnc || '';
  const caPem = raw.ldapCaCertPem || '';
  delete raw.ldapBindPasswordEnc;
  delete raw.ldapCaCertPem;
  delete raw.portalSlider;
  const paymentEnabled = isEnabledFlag(raw.payment?.enabled, false);
  delete raw.payment;
  return {
    ...raw,
    showPricesToUsers: isEnabledFlag(raw.showPricesToUsers, true) || paymentEnabled,
    showPricesLockedByPayment: paymentEnabled,
    showFinancialStatementToUsers: isEnabledFlag(raw.showFinancialStatementToUsers, true),
    enableCapacityLimit: isEnabledFlag(raw.enableCapacityLimit, true),
    allowLocalRegistration: isEnabledFlag(raw.allowLocalRegistration, false),
    hasLdapBindPassword: Boolean(storedEnc || process.env.LDAP_BIND_PASSWORD),
    ldapBindPasswordStored: Boolean(storedEnc),
    ldapBindPasswordFromEnv: Boolean(process.env.LDAP_BIND_PASSWORD),
    hasLdapCaCert: Boolean(caPem || raw.ldapCaCertPath),
  };
}

/**
 * Minimal subset safe for unauthenticated pages (login/register/SPA bootstrap).
 * Never include LDAP, URLs, theme internals or anything operational.
 */
/** Optional TWA .apk download (env ANDROID_APK_URL): same-origin path or https URL only. */
function androidApkUrl() {
  const raw = String(process.env.ANDROID_APK_URL || '').trim();
  if (!raw) return '';
  if (/^\/(?!\/)[A-Za-z0-9._~/-]+\.apk$/.test(raw) && !raw.includes('..')) return raw;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && /\.apk$/i.test(u.pathname) ? u.href : '';
  } catch {
    return '';
  }
}

function anonymousSettings(settings) {
  const raw = settings && settings.toObject
    ? settings.toObject({ getters: false, virtuals: false })
    : { ...(settings || {}) };
  return {
    organizationName: raw.organizationName || 'سامانه تغذیه',
    uiFont: raw.uiFont === 'yekanbakh' ? 'yekanbakh' : 'vazirmatn',
    allowLocalRegistration: isEnabledFlag(raw.allowLocalRegistration, false),
    androidApkUrl: androidApkUrl(),
  };
}

/** Safe subset for regular admin dashboard — no LDAP, URLs, or secrets */
function adminWorkspaceSettings(settings) {
  const raw = settings && settings.toObject
    ? settings.toObject({ getters: false, virtuals: false })
    : { ...(settings || {}) };
  return {
    organizationName: raw.organizationName || 'سامانه تغذیه',
    defaultMenuItemCapacity: Number(raw.defaultMenuItemCapacity ?? 20),
    showPricesToUsers: isEnabledFlag(raw.showPricesToUsers, true),
    showFinancialStatementToUsers: isEnabledFlag(raw.showFinancialStatementToUsers, true),
    organizationSharePercent: Math.min(100, Math.max(0, Number(raw.organizationSharePercent) || 0)),
    uiFont: raw.uiFont === 'yekanbakh' ? 'yekanbakh' : 'vazirmatn',
  };
}

async function getOrCreateSettings() {
  let settings = await AppSetting.findOne({ key: 'default' }).select('+ldapBindPasswordEnc');
  if (settings) return settings;

  try {
    settings = await AppSetting.create({ ...defaultSettings, key: 'default' });
    return settings;
  } catch (error) {
    // Concurrent create race
    if (Number(error?.code) !== 11000) throw error;
  }

  settings = await AppSetting.findOne({ key: 'default' }).select('+ldapBindPasswordEnc');
  if (!settings) throw new Error('امکان ایجاد تنظیمات سامانه وجود ندارد');
  return settings;
}

/**
 * Apply settings fields with a plain $set only, then re-read.
 * Avoids Mongoose $set/$setOnInsert conflicts and stale findOneAndUpdate payloads.
 */
async function updateAppSettings(fields = {}) {
  await getOrCreateSettings();
  const $set = { ...fields, updatedAt: new Date() };
  const result = await AppSetting.collection.updateOne({ key: 'default' }, { $set });
  if (!result.matchedCount) {
    const err = new Error('تنظیمات سامانه یافت نشد');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  const doc = await AppSetting.findOne({ key: 'default' }).select('+ldapBindPasswordEnc').lean();
  if (!doc) {
    const err = new Error('تنظیمات سامانه یافت نشد');
    err.status = 404;
    err.expose = true;
    throw err;
  }
  return doc;
}

async function getSettingsLean() {
  const settings = await AppSetting.findOne({ key: 'default' }).select('+ldapBindPasswordEnc').lean();
  return settings || { ...defaultSettings };
}

module.exports = {
  defaultSettings,
  publicSettings,
  anonymousSettings,
  adminWorkspaceSettings,
  getOrCreateSettings,
  updateAppSettings,
  getSettingsLean,
};
