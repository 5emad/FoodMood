const crypto = require('crypto');
const User = require('../models/User');
const LdapProfile = require('../models/LdapProfile');
const {
  parseLdapUserId,
  findProfile,
  updateProfileAdmin,
  deleteProfile,
  isValidPersianFullName,
} = require('../helpers/LdapProfileHelper');
const Week = require('../models/Week');
const Food = require('../models/Food');
const Order = require('../models/Order');
const Department = require('../models/Department');
const DailyMenu = require('../models/DailyMenu');
const MenuItem = require('../models/MenuItem');
const SecurityLog = require('../models/SecurityLog');
const { hashPassword, escapeRegex, hashSensitiveToken, validatePasswordPolicy } = require('../helpers/SecurityHelper');
const { testConnection: testLdapConn, validateConfig: validateLdapConfig, ldapConfig } = require('../helpers/LdapHelper');
const { mergeLdapSettings, ldapFieldsFromBody, parseBoolean } = require('../helpers/LdapSettingsHelper');
const { startOfDay, formatJalaliDate, parseJalaliDate, endOfJalaliDay, getJalaliWeekTitle } = require('../helpers/DateHelper');
const { finalizeExpiredOrders } = require('../helpers/OrderStatusHelper');
const { htmlToPdfBuffer } = require('../helpers/PdfHelper');
const { paginationFromQuery, paginationMeta } = require('../helpers/PaginationHelper');
const { defaultSettings, publicSettings, adminWorkspaceSettings, getOrCreateSettings, updateAppSettings, getSettingsLean } = require('../services/SettingsService');
const { writeSecurityLog } = require('../services/SecurityLogService');
const { ensureDailyMenus, ensureCurrentWeek, ensureFutureWeeks, dedupeWeeks } = require('../services/WeekService');
const { resolveReportRange, buildReport, getAvailableReportMonths } = require('../services/ReportService');
const { billableStatuses, isPaymentEnabled } = require('../helpers/PaymentConfigHelper');
const { nextReportNumber, nextSupplierReportNumber } = require('../helpers/ReportNumberHelper');
const { getReportsAccessForUser, assertReportsAccess } = require('../helpers/ReportsAccessHelper');
const { createBackupBuffer, readBackupBuffer, restoreBackup } = require('../services/BackupService');
const { renderPersonnel2ReportHtml, renderReportHtml } = require('../views/ReportPdfView');
const { renderSupplierReportHtml } = require('../views/SupplierReportPdfView');
const { clampPercent } = require('../services/UserStatementService');
const { buildAdminFinanceReport, buildAdminFinancePdfPayload } = require('../services/AdminFinanceService');
const { renderFinanceStatementHtml } = require('../views/FinanceStatementPdfView');
const { refreshOriginPublicUrlCache } = require('../helpers/OriginPolicyHelper');
const { normalizePublicUrl, refreshPublicUrlCache, requestOrigin } = require('../helpers/AppUrlHelper');
const { getSslStatus, installCustomCertificate } = require('../helpers/SslCertHelper');
const { isWafRuntimeEnabled, setWafRuntimeEnabled } = require('../services/WafStateService');
const { revokeUserSessions } = require('../services/SessionTokenService');

const LOCAL_USERNAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._@-]{1,63}$/;

/** فقط سوپر ادمین حساب سایر مدیران را مدیریت می‌کند؛ ادمین فقط کاربران عادی و حساب خودش را. */
function canManageTarget(actor, targetRole, isSelf) {
  if (actor?.role === 'superadmin') return true;
  if (isSelf) return true;
  return !isAdminRole(targetRole);
}

async function usernameCollidesWithDirectory(username) {
  const exactCi = new RegExp(`^${escapeRegex(String(username))}$`, 'i');
  return Boolean(await LdapProfile.exists({ ldapUsername: exactCi }));
}

function firstString(value) {
  if (Array.isArray(value)) return value.find((item) => typeof item === 'string') || '';
  return typeof value === 'string' ? value : '';
}

function optionalString(value) {
  const normalized = firstString(value).trim();
  return normalized || undefined;
}

function nullableString(value) {
  const normalized = firstString(value).trim();
  return normalized || null;
}

function passwordPolicyError(role) {
  return role === 'superadmin'
    ? 'رمز سوپر ادمین باید حداقل ۱۲ کاراکتر و شامل حرف، عدد و نماد باشد'
    : 'رمز عبور باید حداقل ۸ کاراکتر و شامل حرف و عدد باشد';
}

function meetsPasswordPolicy(password, role) {
  const isSuper = role === 'superadmin';
  return validatePasswordPolicy(password, { minLength: isSuper ? 12 : 8, requireSymbol: isSuper });
}

/** قبول ISO یا رشته شمسی YYYY/MM/DD */
function resolveWeekBoundary(value, { endOfDay = false } = {}) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    return endOfDay
      ? (() => { const d = new Date(value); d.setHours(23, 59, 59, 999); return d; })()
      : startOfDay(value);
  }
  const asJalali = endOfDay ? endOfJalaliDay(value) : parseJalaliDate(value);
  if (asJalali) return asJalali;
  const asDate = new Date(value);
  if (Number.isNaN(asDate.getTime())) return null;
  return endOfDay
    ? (() => { const d = new Date(asDate); d.setHours(23, 59, 59, 999); return d; })()
    : startOfDay(asDate);
}

const ROLE_RANK = { user: 0, admin: 1, superadmin: 2 };

function isAdminRole(role) {
  return role === 'admin' || role === 'superadmin';
}

async function countActiveAdmins(excludeLocalId = null, excludeLdapUsername = null) {
  const localFilter = { role: { $in: ['admin', 'superadmin'] }, status: 'active' };
  if (excludeLocalId) localFilter._id = { $ne: excludeLocalId };
  const ldapFilter = { role: 'admin', status: 'active' };
  if (excludeLdapUsername) ldapFilter.ldapUsername = { $ne: excludeLdapUsername };

  const [localCount, ldapCount] = await Promise.all([
    User.countDocuments(localFilter),
    LdapProfile.countDocuments(ldapFilter),
  ]);
  return localCount + ldapCount;
}

function generateOneTimeSuperToken() {
  return [
    crypto.randomBytes(18).toString('base64url'),
    crypto.randomBytes(18).toString('base64url'),
    crypto.randomBytes(18).toString('base64url'),
  ].join('.');
}

class AdminController {
  static async dashboard(req, res, next) {
    try {
      await finalizeExpiredOrders();
      const today = startOfDay(new Date());
      const tomorrow = new Date(today);
      tomorrow.setDate(today.getDate() + 1);

      const [users, foods, todayOrders, incomeResult, recentOrders] = await Promise.all([
        User.countDocuments({ role: 'user', status: 'active' }),
        Food.countDocuments({ status: 'active' }),
        Order.countDocuments({ orderDate: { $gte: today, $lt: tomorrow } }),
        Order.aggregate([
          { $match: { orderDate: { $gte: today, $lt: tomorrow }, status: { $in: ['confirmed'] } } },
          { $group: { _id: null, total: { $sum: '$totalPrice' } } },
        ]),
        Order.find()
          .sort({ orderDate: -1 })
          .limit(10)
          .populate('userId', 'username fullName')
          .populate({
            path: 'menuItemId',
            populate: [{ path: 'foodId', select: 'name price' }, { path: 'dailyMenuId', select: 'date' }],
          }),
      ]);

      res.json({
        success: true,
        data: {
          stats: {
            users,
            foods,
            todayOrders,
            todayIncome: incomeResult[0]?.total || 0,
          },
          recentOrders,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async getSettings(req, res, next) {
    try {
      const settings = await getOrCreateSettings();
      res.json({ success: true, data: publicSettings(settings) });
    } catch (error) {
      next(error);
    }
  }

  static async updateSettings(req, res, next) {
    try {
      const update = {};
      if (req.body.showPricesToUsers !== undefined) {
        update.showPricesToUsers = parseBoolean(req.body.showPricesToUsers);
        // با پرداخت فعال، نمایش قیمت اجباری است
        if (!update.showPricesToUsers && isPaymentEnabled(await getSettingsLean())) {
          return res.status(409).json({
            success: false,
            message: 'تا وقتی پرداخت فعال است، نمایش قیمت برای کاربران قابل خاموش کردن نیست',
          });
        }
      }
      if (req.body.organizationName !== undefined) {
        update.organizationName = String(req.body.organizationName || '').trim() || defaultSettings.organizationName;
      }
      if (req.body.publicUrl !== undefined) {
        const raw = String(req.body.publicUrl || '').trim();
        update.publicUrl = raw ? normalizePublicUrl(raw) : '';
      }
      if (req.body.maxActiveReservations !== undefined) {
        update.maxActiveReservations = Math.max(Number(req.body.maxActiveReservations || 0), 0);
      }
      if (req.body.defaultMenuItemCapacity !== undefined) {
        update.defaultMenuItemCapacity = Math.max(Number(req.body.defaultMenuItemCapacity || 0), 0);
      }
      if (req.body.enableCapacityLimit !== undefined) {
        update.enableCapacityLimit = parseBoolean(req.body.enableCapacityLimit);
      }
      if (req.body.allowLocalRegistration !== undefined) {
        update.allowLocalRegistration = parseBoolean(req.body.allowLocalRegistration);
      }
      /* رنگ سامانه ثابت است — تغییرات تم از کلاینت نادیده گرفته می‌شود */
      if (req.body.uiFont !== undefined) {
        const font = String(req.body.uiFont || '').trim();
        update.uiFont = font === 'yekanbakh' ? 'yekanbakh' : 'vazirmatn';
      }
      try {
        Object.assign(update, ldapFieldsFromBody(req.body));
      } catch (err) {
        if (Number(err.status) > 0 && Number(err.status) < 500) {
          return res.status(err.status).json({ success: false, message: err.message });
        }
        throw err;
      }

      if (update.ldapEnabled) {
        const savedSettings = await getSettingsLean();
        const candidate = { ...savedSettings, ...update };
        const validation = validateLdapConfig(ldapConfig(candidate));
        if (!validation.valid) {
          return res.status(400).json({ success: false, message: validation.message });
        }
      }

      const settings = await updateAppSettings(update);
      await writeSecurityLog(req, 'settings_updated', null, 'System settings updated', {
        actorId: req.user?.id,
        keys: Object.keys(update).filter((k) => !/password|pem|secret/i.test(k)),
      });

      // ظرفیت سفارشی هر آیتم حفظ می‌شود؛ فقط maxCapacity=0 از پیش‌فرض ارث می‌برد.
      // دیگر همه آیتم‌ها ریست نمی‌شوند تا ظرفیت روزانه از بین نرود.

      if (update.publicUrl !== undefined) {
        refreshPublicUrlCache(settings.publicUrl);
        await refreshOriginPublicUrlCache();
        const { syncPublicUrlToEnv } = require('../helpers/EnvFileHelper');
        const currentOrigin = requestOrigin(req);
        const extraOrigins = [currentOrigin];
        if (currentOrigin) {
          try {
            const { hostname } = new URL(currentOrigin);
            if (/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) {
              extraOrigins.push(`https://${hostname}`, `http://${hostname}`);
            }
          } catch { /* ignore */ }
        }
        syncPublicUrlToEnv(settings.publicUrl, { extraOrigins: extraOrigins.filter(Boolean) });
        process.env.FORCE_APP_URL = 'false';
      }
      res.json({ success: true, message: 'تنظیمات بروزرسانی شد', data: publicSettings(settings) });
    } catch (error) {
      if (Number(error?.code) === 40 || /would create a conflict/i.test(String(error?.message || ''))) {
        return res.status(409).json({
          success: false,
          message: 'ذخیره تنظیمات با تداخل انجام شد؛ لطفاً دوباره تلاش کنید',
        });
      }
      next(error);
    }
  }

  static async getUsers(req, res, next) {
    try {
      const { search, role, department } = req.query;
      const filter = {};

      if (search) {
        const safe = escapeRegex(String(search).slice(0, 100));
        filter.$or = [
          { username: { $regex: safe, $options: 'i' } },
          { fullName: { $regex: safe, $options: 'i' } },
          { phone:    { $regex: safe, $options: 'i' } },
        ];
      }
      if (req.user.role !== 'superadmin') {
        if (role === 'superadmin') {
          const pageInfo = paginationFromQuery(req.query, { limit: 20, maxLimit: 200 });
          return res.json({ success: true, data: [], pagination: paginationMeta({ ...pageInfo, total: 0 }) });
        }
        filter.role = role || { $ne: 'superadmin' };
      } else if (role) {
        filter.role = role;
      }
      if (department === 'none') filter.departmentId = null;
      else if (department) filter.departmentId = department;

      const pageInfo = paginationFromQuery(req.query, { limit: 20, maxLimit: 200 });
      const includeLdapUsers = !role || role === 'user' || role === 'admin';
      let ldapQuery = {};
      if (role === 'admin') ldapQuery = { role: 'admin' };
      else if (role === 'user') ldapQuery = { $or: [{ role: 'user' }, { role: { $exists: false } }] };

      const [localUsers, ldapProfiles, departmentDoc] = await Promise.all([
        User.find(filter)
          .select('-password')
          .populate('departmentId')
          .sort({ fullName: 1 })
          .lean(),
        includeLdapUsers
          ? LdapProfile.find(ldapQuery).populate('departmentId', 'name').sort({ fullName: 1 }).lean()
          : Promise.resolve([]),
        department && department !== 'none'
          ? Department.findById(department).select('name').lean()
          : Promise.resolve(null),
      ]);

      const searchValue = String(search || '').trim().toLowerCase();
      let ldapUsers = ldapProfiles.map((profile) => ({
        _id: `ldap:${profile.ldapUsername}`,
        username: profile.ldapUsername,
        fullName: profile.fullName,
        email: profile.email || null,
        phone: profile.phone || null,
        departmentId: profile.departmentId || null,
        role: profile.role === 'admin' ? 'admin' : 'user',
        status: profile.status || 'active',
        authSource: 'ldap',
        ldapUser: true,
        createdAt: profile.updatedAt,
      }));

      if (searchValue) {
        ldapUsers = ldapUsers.filter((user) => (
          String(user.username || '').toLowerCase().includes(searchValue)
          || String(user.fullName || '').toLowerCase().includes(searchValue)
          || String(user.email || '').toLowerCase().includes(searchValue)
          || String(user.phone || '').toLowerCase().includes(searchValue)
        ));
      }
      if (department === 'none') {
        ldapUsers = ldapUsers.filter((user) => !user.departmentId);
      } else if (departmentDoc?._id) {
        ldapUsers = ldapUsers.filter((user) => String(user.departmentId?._id || user.departmentId || '') === String(departmentDoc._id));
      }

      const merged = [
        ...localUsers.map((user) => ({ ...user, authSource: user.authSource || 'local' })),
        ...ldapUsers,
      ].sort((a, b) => String(a.fullName || a.username || '').localeCompare(String(b.fullName || b.username || ''), 'fa'));

      const total = merged.length;
      const data = merged.slice(pageInfo.skip, pageInfo.skip + pageInfo.limit);

      res.json({
        success: true,
        data,
        pagination: paginationMeta({ ...pageInfo, total }),
      });
    } catch (error) {
      next(error);
    }
  }

  static async getSystemLogs(req, res, next) {
    try {
      const { readLogsPaginated, readLifecycleStats } = require('../services/SystemLogService');
      const { getHealthStatus } = require('../helpers/HealthState');
      const page = Number(req.query.page) || 1;
      const perPage = Number(req.query.perPage) || undefined;
      const level = String(req.query.level || '').toLowerCase();
      const { logs, pagination } = readLogsPaginated({ page, perPage, level });
      const health = getHealthStatus();
      const { looksTechnicalErrorMessage } = require('../helpers/ClientErrorHelper');
      // Never return stack traces or disk paths to the browser.
      const safeLogs = (logs || []).map((entry) => {
        const rawDetail = entry.detail ? String(entry.detail).slice(0, 280) : '';
        return {
          ts: entry.ts,
          level: entry.level,
          category: entry.category,
          event: entry.event,
          code: entry.code,
          message: entry.message,
          count: entry.count,
          detail: looksTechnicalErrorMessage(rawDetail) ? '' : rawDetail,
        };
      });
      res.json({
        success: true,
        data: {
          health: { healthy: health.healthy, since: health.since || null },
          lifecycle: readLifecycleStats(),
          logs: safeLogs,
          pagination,
          testMode: process.env.ALLOW_SYSTEM_TEST === 'true' && process.env.NODE_ENV !== 'production',
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async getSecuritySummary(req, res, next) {
    try {
      const { decryptSecurityLogDoc, decryptField } = require('../helpers/LogCryptoHelper');
      const failedPage = Math.max(1, parseInt(req.query.failedPage, 10) || 1);
      const failedLimit = Math.min(50, Math.max(5, parseInt(req.query.failedLimit, 10) || 15));
      const logsPage = Math.max(1, parseInt(req.query.logsPage, 10) || 1);
      const logsLimit = Math.min(100, Math.max(5, parseInt(req.query.logsLimit, 10) || 15));

      const lockedUsers = await User.find({ lockUntil: { $gt: new Date() } })
        .select('username fullName email role status loginAttempts lockUntil')
        .sort({ lockUntil: -1 })
        .lean();

      const failedSince = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const failedMatch = {
        type: { $in: ['login_failed', 'super_token_failed'] },
        createdAt: { $gte: failedSince },
        username: { $nin: [null, ''] },
      };

      const failedTotalAgg = await SecurityLog.aggregate([
        { $match: failedMatch },
        { $group: { _id: '$username' } },
        { $count: 'total' },
      ]);
      const failedTotal = failedTotalAgg[0]?.total || 0;
      const failedAttemptsAgg = await SecurityLog.aggregate([
        { $match: failedMatch },
        { $group: { _id: null, total: { $sum: 1 } } },
      ]);
      const failedAttemptsTotal = failedAttemptsAgg[0]?.total || 0;
      const failedTotalPages = Math.max(1, Math.ceil(failedTotal / failedLimit));

      const failedAgg = await SecurityLog.aggregate([
        { $match: failedMatch },
        { $group: { _id: '$username', count: { $sum: 1 }, lastAt: { $max: '$createdAt' }, ip: { $last: '$ip' } } },
        { $sort: { count: -1, lastAt: -1 } },
        { $skip: (failedPage - 1) * failedLimit },
        { $limit: failedLimit },
      ]);

      const logsTotal = await SecurityLog.countDocuments({});
      const logsTotalPages = Math.max(1, Math.ceil(logsTotal / logsLimit));
      const recentLogs = await SecurityLog.find({})
        .sort({ createdAt: -1 })
        .skip((logsPage - 1) * logsLimit)
        .limit(logsLimit)
        .select('type username role ip message createdAt')
        .lean();

      const unreadSince = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const unreadCount = await SecurityLog.countDocuments({
        type: { $in: ['account_locked', 'super_token_failed', 'login_failed', 'waf_blocked'] },
        createdAt: { $gte: unreadSince },
      });

      const wafSince = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const wafBlocked24h = await SecurityLog.countDocuments({
        type: 'waf_blocked',
        createdAt: { $gte: wafSince },
      });
      const wafRecentRaw = await SecurityLog.find({ type: 'waf_blocked' })
        .sort({ createdAt: -1 })
        .limit(20)
        .select('type username role ip message metadata createdAt')
        .lean();
      const wafRecent = wafRecentRaw.map((entry) => {
        const doc = decryptSecurityLogDoc(entry);
        return {
          createdAt: doc.createdAt,
          ip: doc.ip || '-',
          message: doc.message || '',
          rule: doc.metadata?.rule || '',
          path: doc.metadata?.path || '',
          method: doc.metadata?.method || '',
          severity: doc.metadata?.severity || '',
          matched: doc.metadata?.matched || '',
          engine: doc.metadata?.engine || 'firewtwall',
        };
      });

      res.json({
        success: true,
        data: {
          lockedUsers,
          recentLogs: recentLogs.map((entry) => decryptSecurityLogDoc(entry)),
          failedSummary: failedAgg
            .filter((item) => item._id)
            .map((item) => ({ ...item, ip: decryptField(item.ip) })),
          failedAttemptsTotal,
          unreadCount,
          waf: {
            enabled: isWafRuntimeEnabled(),
            engine: 'firewtwall',
            mode: 'reject',
            profile: 'standard',
            blocked24h: wafBlocked24h,
            recent: wafRecent,
          },
          failedPagination: {
            page: failedPage,
            limit: failedLimit,
            total: failedTotal,
            totalPages: failedTotalPages,
          },
          logsPagination: {
            page: logsPage,
            limit: logsLimit,
            total: logsTotal,
            totalPages: logsTotalPages,
          },
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async toggleWaf(req, res, next) {
    try {
      if (req.user?.role !== 'superadmin') {
        return res.status(403).json({ success: false, message: 'فقط سوپر ادمین می‌تواند وضعیت WAF را تغییر دهد' });
      }
      const enabled = req.body.enabled;
      if (typeof enabled !== 'boolean') {
        return res.status(400).json({ success: false, message: 'مقدار enabled باید true یا false باشد' });
      }

      const newState = await setWafRuntimeEnabled(enabled);
      const action = newState ? 'فعال‌سازی' : 'غیرفعال‌سازی';
      await writeSecurityLog(
        req,
        'waf_toggled',
        null,
        `${action} WAF توسط سوپر ادمین`,
        { actorId: req.user.id, wafEnabled: newState },
      );

      res.json({
        success: true,
        message: `فایروال وب (WAF) ${newState ? 'فعال' : 'غیرفعال'} شد`,
        data: { wafEnabled: newState },
      });
    } catch (error) {
      next(error);
    }
  }

  static async unlockUser(req, res, next) {
    try {
      const user = await User.findById(req.params.id);
      if (!user) return res.status(404).json({ message: 'کاربر یافت نشد' });
      user.loginAttempts = 0;
      user.lockUntil = null;
      await user.save();
      await writeSecurityLog(req, 'account_unlocked', user, 'Account unlocked by superadmin', { actorId: req.user.id });
      res.json({ success: true, message: 'قفل حساب کاربر برداشته شد' });
    } catch (error) {
      next(error);
    }
  }

  static async purgeLogs(req, res, next) {
    try {
      if (req.user?.role !== 'superadmin') {
        return res.status(403).json({ success: false, message: 'فقط سوپر ادمین می‌تواند لاگ‌ها را پاک کند' });
      }
      const confirmed = req.body?.confirm === true || String(req.body?.confirm || '').toLowerCase() === 'true';
      if (!confirmed) {
        return res.status(400).json({ success: false, message: 'تایید حذف لاگ‌ها الزامی است' });
      }

      const deletedSecurity = await SecurityLog.deleteMany({});
      const { clearAllLogs } = require('../services/SystemLogService');
      clearAllLogs({ resetLifecycle: true });

      try {
        const { resetWafLogFile } = require('../services/WafLogBridge');
        const { WAF_LOG_PATH } = require('../middleware/wafMiddleware');
        resetWafLogFile(WAF_LOG_PATH);
      } catch (wafErr) {
        console.warn('WAF log clear skipped:', wafErr.message);
      }

      await writeSecurityLog(req, 'logs_purged', null, 'همه لاگ‌های امنیتی و سیستمی توسط سوپر ادمین پاک شد', {
        actorId: req.user.id,
        deletedSecurity: deletedSecurity.deletedCount || 0,
      });

      res.json({
        success: true,
        message: 'همه لاگ‌های امنیتی و سیستمی با موفقیت پاک شدند.',
        data: { deletedSecurity: deletedSecurity.deletedCount || 0 },
      });
    } catch (error) {
      next(error);
    }
  }

  static async resetOwnSuperToken(req, res, next) {
    try {
      const user = await User.findById(req.user.id).select('+superTokenHash');
      if (!user || user.role !== 'superadmin') {
        return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند توکن امنیتی خود را تغییر دهد' });
      }
      const superToken = generateOneTimeSuperToken();
      user.superTokenHash = hashSensitiveToken(superToken);
      user.superTokenCreatedAt = new Date();
      user.superTokenLastUsedAt = null;
      await user.save();
      await writeSecurityLog(req, 'super_token_success', user, 'Superadmin rotated own second-factor token', { actorId: req.user.id });
      res.json({
        success: true,
        message: 'توکن امنیتی جدید ساخته شد. فقط همین یک بار نمایش داده می‌شود.',
        superToken,
      });
    } catch (error) {
      next(error);
    }
  }

  static async createUser(req, res, next) {
    try {
      const { username, fullName, email, phone, password, role, departmentId, mustChangePassword } = req.body;
      const normalizedUsername = firstString(username).trim();
      const normalizedFullName = firstString(fullName).trim();
      const normalizedEmail = optionalString(email);
      const normalizedPhone = optionalString(phone);
      const normalizedDepartmentId = nullableString(departmentId);
      const requestedRole = firstString(role) || 'user';
      const normalizedPassword = firstString(password);

      if (!normalizedUsername || !normalizedPassword) {
        return res.status(400).json({ message: 'نام کاربری و رمز عبور الزامی هستند' });
      }
      if (!LOCAL_USERNAME_RE.test(normalizedUsername)) {
        return res.status(400).json({ message: 'نام کاربری فقط می‌تواند شامل حروف انگلیسی، عدد، نقطه، @، - و _ باشد (۲ تا ۶۴ کاراکتر)' });
      }
      if (normalizedPassword.length > 128) {
        return res.status(400).json({ message: 'رمز عبور بیش از حد طولانی است' });
      }
      if (await usernameCollidesWithDirectory(normalizedUsername)) {
        return res.status(409).json({ message: 'این نام کاربری متعلق به یک کاربر Active Directory است؛ نام دیگری انتخاب کنید' });
      }

      const allowedCreateRoles = req.user.role === 'superadmin'
        ? ['user', 'admin', 'superadmin']
        : ['user'];
      if (!allowedCreateRoles.includes(requestedRole)) {
        return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند حساب مدیر بسازد' });
      }

      if (!meetsPasswordPolicy(normalizedPassword, requestedRole)) {
        return res.status(400).json({ message: passwordPolicyError(requestedRole) });
      }

      const exists = await User.findOne({ username: new RegExp(`^${escapeRegex(normalizedUsername)}$`, 'i') });
      if (exists) {
        return res.status(400).json({ message: 'نام کاربری تکراری است' });
      }

      const superToken = requestedRole === 'superadmin' ? generateOneTimeSuperToken() : '';

      const user = await User.create({
        username: normalizedUsername,
        fullName: normalizedFullName || normalizedUsername,
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
        ...(normalizedPhone ? { phone: normalizedPhone } : {}),
        password: await hashPassword(normalizedPassword),
        role: requestedRole,
        ...(superToken ? { superTokenHash: hashSensitiveToken(superToken), superTokenCreatedAt: new Date() } : {}),
        departmentId: normalizedDepartmentId,
        mustChangePassword: mustChangePassword === true || mustChangePassword === 'true',
        status: 'active',
      });
      await writeSecurityLog(req, 'user_created', user, 'User created by admin', { actorId: req.user.id, role: requestedRole });

      res.status(201).json({
        success: true,
        message: 'کاربر ایجاد شد',
        data: { id: user._id },
        ...(superToken ? { superToken } : {}),
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateUser(req, res, next) {
    try {
      const { id } = req.params;
      const ldapUsername = parseLdapUserId(id);
      if (ldapUsername) {
        const profile = await findProfile(ldapUsername);
        if (!profile) {
          return res.status(404).json({ message: 'کاربر یافت نشد' });
        }

        const { fullName, email, phone, status, departmentId, role } = req.body;
        const hasEmail = Object.prototype.hasOwnProperty.call(req.body, 'email');
        const hasPhone = Object.prototype.hasOwnProperty.call(req.body, 'phone');
        const hasDepartmentId = Object.prototype.hasOwnProperty.call(req.body, 'departmentId');
        const update = {};
        if (fullName !== undefined) update.fullName = String(fullName || '').trim();
        if (hasEmail) update.email = email ? String(email).trim() : null;
        if (hasPhone) update.phone = phone ? String(phone).trim() : null;
        if (status !== undefined) update.status = status === 'inactive' ? 'inactive' : 'active';
        if (hasDepartmentId) update.departmentId = departmentId || null;
        if (role !== undefined) {
          if (req.user.role !== 'superadmin') {
            return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند نقش مدیر را تغییر دهد' });
          }
          if (!['user', 'admin'].includes(role)) {
            return res.status(400).json({ message: 'نقش کاربر Active Directory فقط می‌تواند کاربر عادی یا مدیر باشد' });
          }
          update.role = role;
        }
        if (update.fullName !== undefined && !isValidPersianFullName(update.fullName)) {
          return res.status(400).json({ message: 'نام کامل باید فارسی و شامل نام و نام خانوادگی باشد' });
        }

        const currentRole = profile.role === 'admin' ? 'admin' : 'user';
        const nextRole = update.role || currentRole;
        const nextStatus = update.status || profile.status || 'active';
        const isSelf = String(req.user.id) === `ldap:${ldapUsername}`;

        if (!canManageTarget(req.user, currentRole, isSelf)) {
          return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند حساب مدیران دیگر را تغییر دهد' });
        }

        if (isSelf) {
          if (nextStatus === 'inactive') {
            return res.status(400).json({ message: 'امکان غیرفعال‌سازی حساب خودتان وجود ندارد' });
          }
          if (update.role && ROLE_RANK[nextRole] < ROLE_RANK[currentRole]) {
            return res.status(400).json({ message: 'امکان تنزل نقش حساب خودتان وجود ندارد' });
          }
        }

        const removesAdminAccess = isAdminRole(currentRole) && (
          nextStatus === 'inactive' || !isAdminRole(nextRole)
        );
        if (removesAdminAccess) {
          const remainingAdmins = await countActiveAdmins(null, ldapUsername);
          if (remainingAdmins === 0) {
            return res.status(400).json({ message: 'حداقل یک مدیر فعال در سامانه باید باقی بماند' });
          }
        }

        await updateProfileAdmin(ldapUsername, update);
        if (nextStatus === 'inactive' || (update.role && update.role !== currentRole)) {
          await revokeUserSessions({
            username: ldapUsername, authSource: 'ldap', reason: 'admin_update', revokeAll: true,
          }).catch(() => {});
        }
        await writeSecurityLog(req, 'user_updated', null, 'AD profile updated by admin', {
          actorId: req.user.id, username: ldapUsername, fields: Object.keys(update),
        });
        return res.json({ success: true, message: 'کاربر Active Directory بروزرسانی شد' });
      }

      const { username, fullName, email, phone, role, status, departmentId, password, mustChangePassword } = req.body;
      const hasEmail = Object.prototype.hasOwnProperty.call(req.body, 'email');
      const hasPhone = Object.prototype.hasOwnProperty.call(req.body, 'phone');
      const hasDepartmentId = Object.prototype.hasOwnProperty.call(req.body, 'departmentId');
      const normalizedUsername = optionalString(username);
      const normalizedFullName = optionalString(fullName);
      const normalizedEmail = nullableString(email);
      const normalizedPhone = nullableString(phone);
      const normalizedRole = optionalString(role);
      const normalizedStatus = optionalString(status);
      const normalizedDepartmentId = nullableString(departmentId);
      const normalizedPassword = firstString(password);

      const user = await User.findById(id);
      if (!user) {
        return res.status(404).json({ message: 'کاربر یافت نشد' });
      }

      if ((user.role === 'superadmin' || normalizedRole === 'superadmin') && req.user.role !== 'superadmin') {
        return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند حساب سوپر ادمین را مدیریت کند' });
      }

      if (!canManageTarget(req.user, user.role, String(req.user.id) === String(id))) {
        return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند حساب مدیران دیگر را تغییر دهد' });
      }

      if (normalizedRole === 'admin' && req.user.role !== 'superadmin' && user.role !== 'admin') {
        return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند نقش مدیر اعطا کند' });
      }

      if (normalizedRole && !['user', 'admin', 'superadmin'].includes(normalizedRole)) {
        return res.status(400).json({ message: 'نقش کاربر معتبر نیست' });
      }

      if (normalizedUsername && normalizedUsername !== user.username) {
        if (!LOCAL_USERNAME_RE.test(normalizedUsername)) {
          return res.status(400).json({ message: 'نام کاربری فقط می‌تواند شامل حروف انگلیسی، عدد، نقطه، @، - و _ باشد (۲ تا ۶۴ کاراکتر)' });
        }
        const exists = await User.findOne({
          username: new RegExp(`^${escapeRegex(normalizedUsername)}$`, 'i'),
          _id: { $ne: id },
        });
        if (exists) {
          return res.status(400).json({ message: 'نام کاربری تکراری است' });
        }
        if (await usernameCollidesWithDirectory(normalizedUsername)) {
          return res.status(409).json({ message: 'این نام کاربری متعلق به یک کاربر Active Directory است' });
        }
      }
      if (normalizedStatus && !['active', 'inactive'].includes(normalizedStatus)) {
        return res.status(400).json({ message: 'وضعیت کاربر معتبر نیست' });
      }

      const isSelf = String(req.user.id) === String(id);
      const nextRole = normalizedRole || user.role;
      const nextStatus = normalizedStatus || user.status;

      if (isSelf) {
        if (normalizedStatus === 'inactive') {
          return res.status(400).json({ message: 'امکان غیرفعال‌سازی حساب خودتان وجود ندارد' });
        }
        if (normalizedRole && ROLE_RANK[normalizedRole] < ROLE_RANK[user.role]) {
          return res.status(400).json({ message: 'امکان تنزل نقش حساب خودتان وجود ندارد' });
        }
      }

      const removesAdminAccess = isAdminRole(user.role) && (
        nextStatus === 'inactive' || !isAdminRole(nextRole)
      );
      if (removesAdminAccess) {
        const remainingAdmins = await countActiveAdmins(id);
        if (remainingAdmins === 0) {
          return res.status(400).json({ message: 'حداقل یک مدیر فعال در سامانه باید باقی بماند' });
        }
      }

      const previousRole = user.role;
      const previousStatus = user.status;
      const previousUsername = user.username;

      Object.assign(user, {
        username: normalizedUsername || user.username,
        fullName: normalizedFullName || user.fullName,
        email: hasEmail ? normalizedEmail : user.email,
        phone: hasPhone ? normalizedPhone : user.phone,
        role: normalizedRole || user.role,
        status: normalizedStatus || user.status,
        departmentId: hasDepartmentId ? normalizedDepartmentId : user.departmentId,
        mustChangePassword: mustChangePassword === undefined
          ? user.mustChangePassword
          : (mustChangePassword === true || mustChangePassword === 'true'),
      });

      if (normalizedPassword) {
        const effectiveRole = normalizedRole || user.role;
        if (normalizedPassword.length > 128 || !meetsPasswordPolicy(normalizedPassword, effectiveRole)) {
          return res.status(400).json({ message: passwordPolicyError(effectiveRole) });
        }
        user.password = await hashPassword(normalizedPassword);
      }

      // تغییر رمز/نقش/وضعیت/نام کاربری توسط مدیر → همه نشست‌های فعال آن کاربر باطل شود
      const mustRevoke = Boolean(normalizedPassword)
        || user.role !== previousRole
        || user.status !== previousStatus
        || user.username !== previousUsername;
      if (mustRevoke && String(req.user.id) !== String(id)) {
        user.activeSessionId = null;
      }

      await user.save();
      if (mustRevoke && String(req.user.id) !== String(id)) {
        await revokeUserSessions({
          userId: user._id, authSource: 'local', reason: 'admin_update', revokeAll: true,
        }).catch(() => {});
      }
      await writeSecurityLog(req, 'user_updated', user, 'User updated by admin', {
        actorId: req.user.id,
        passwordReset: Boolean(normalizedPassword),
        roleChanged: user.role !== previousRole,
        statusChanged: user.status !== previousStatus,
      });
      res.json({ success: true, message: 'کاربر بروزرسانی شد' });
    } catch (error) {
      next(error);
    }
  }

  static async deleteUser(req, res, next) {
    try {
      const { id } = req.params;
      const ldapUsername = parseLdapUserId(id);
      if (ldapUsername) {
        const profile = await LdapProfile.findOne({ ldapUsername }).lean();
        if (profile?.role === 'admin' && req.user.role !== 'superadmin') {
          return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند حساب مدیران را حذف کند' });
        }
        if (profile?.role === 'admin' && profile.status === 'active') {
          const remainingAdmins = await countActiveAdmins(null, ldapUsername);
          if (remainingAdmins === 0) {
            return res.status(400).json({ message: 'حداقل یک مدیر فعال در سامانه باید باقی بماند' });
          }
        }
        await deleteProfile(ldapUsername);
        await revokeUserSessions({
          username: ldapUsername, authSource: 'ldap', reason: 'user_deleted', revokeAll: true,
        }).catch(() => {});
        await writeSecurityLog(req, 'user_deleted', null, 'AD profile deleted by admin', { actorId: req.user.id, username: ldapUsername });
        return res.json({ success: true, message: 'پروفایل کاربر Active Directory حذف شد' });
      }

      if (String(req.user.id) === String(id)) {
        return res.status(400).json({ message: 'امکان حذف حساب خودتان وجود ندارد' });
      }

      const user = await User.findById(id);
      if (!user) {
        return res.status(404).json({ message: 'کاربر یافت نشد' });
      }

      if (isAdminRole(user.role) && req.user.role !== 'superadmin') {
        return res.status(403).json({ message: 'فقط سوپر ادمین می‌تواند حساب مدیران را حذف کند' });
      }

      if (isAdminRole(user.role)) {
        const remainingAdmins = await countActiveAdmins(id);
        if (remainingAdmins === 0) {
          return res.status(400).json({ message: 'حداقل یک مدیر فعال در سامانه باید باقی بماند' });
        }
      }

      await User.findByIdAndDelete(id);
      await revokeUserSessions({
        userId: user._id, authSource: 'local', reason: 'user_deleted', revokeAll: true,
      }).catch(() => {});
      await writeSecurityLog(req, 'user_deleted', user, 'User deleted by admin', { actorId: req.user.id });
      res.json({ success: true, message: 'کاربر حذف شد' });
    } catch (error) {
      next(error);
    }
  }

  static async getDepartments(req, res, next) {
    try {
      const [departments, ldapCounts] = await Promise.all([
        Department.aggregate([
          { $lookup: { from: 'users', localField: '_id', foreignField: 'departmentId', as: 'users' } },
          { $project: { name: 1, createdAt: 1, userCount: { $size: '$users' } } },
          { $sort: { name: 1 } },
        ]),
        LdapProfile.aggregate([
          { $match: { departmentId: { $ne: null }, status: 'active' } },
          { $group: { _id: '$departmentId', count: { $sum: 1 } } },
        ]),
      ]);
      const ldapMap = new Map(ldapCounts.map((row) => [String(row._id), row.count]));
      const data = departments.map((dept) => ({
        ...dept,
        userCount: Number(dept.userCount || 0) + (ldapMap.get(String(dept._id)) || 0),
      }));
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async createDepartment(req, res, next) {
    try {
      const { name } = req.body;
      if (!name) {
        return res.status(400).json({ message: 'نام واحد الزامی است' });
      }
      const department = await Department.create({ name: name.trim() });
      res.status(201).json({ success: true, message: 'واحد ایجاد شد', data: department });
    } catch (error) {
      next(error);
    }
  }

  static async updateDepartment(req, res, next) {
    try {
      const { id } = req.params;
      const { name } = req.body;
      if (!name) return res.status(400).json({ message: 'نام واحد الزامی است' });
      const dept = await Department.findByIdAndUpdate(id, { name: name.trim() }, { new: true });
      if (!dept) return res.status(404).json({ message: 'واحد یافت نشد' });
      res.json({ success: true, message: 'واحد بروزرسانی شد', data: dept });
    } catch (error) {
      next(error);
    }
  }

  static async deleteDepartment(req, res, next) {
    try {
      const { id } = req.params;
      await User.updateMany({ departmentId: id }, { $set: { departmentId: null } });
      await Department.findByIdAndDelete(id);
      res.json({ success: true, message: 'واحد حذف شد' });
    } catch (error) {
      next(error);
    }
  }

  static async getWeeks(req, res, next) {
    try {
      if (!req.query.noSync) {
        await ensureFutureWeeks(Number(req.query.future || 5));
      } else {
        await dedupeWeeks();
      }
      const weeks = await Week.find().sort({ startDate: 1 });
      res.json({
        success: true,
        data: weeks.map((week) => ({
          ...week.toObject(),
          jalaliStart: formatJalaliDate(week.startDate),
          jalaliEnd: formatJalaliDate(week.endDate),
        })),
      });
    } catch (error) {
      next(error);
    }
  }

  static async createWeek(req, res, next) {
    try {
      const { name, week_number, weekNumber, start_date, startDate, end_date, endDate, isActive, status } = req.body;
      const normalizedStart = resolveWeekBoundary(start_date || startDate);
      const normalizedEnd = resolveWeekBoundary(end_date || endDate, { endOfDay: true });
      let normalizedWeekNumber = week_number || weekNumber;

      if (!normalizedStart || !normalizedEnd) {
        return res.status(400).json({ message: 'تاریخ شروع و تاریخ پایان الزامی هستند' });
      }

      if (normalizedEnd < normalizedStart) {
        return res.status(400).json({ message: 'تاریخ پایان باید بعد از تاریخ شروع باشد' });
      }

      const daySpan = Math.floor((startOfDay(normalizedEnd) - startOfDay(normalizedStart)) / (24 * 60 * 60 * 1000)) + 1;
      if (daySpan > 7) {
        return res.status(400).json({ message: 'بازه هفته حداکثر ۷ روز می‌تواند باشد' });
      }
      if (daySpan < 1) {
        return res.status(400).json({ message: 'بازه هفته نامعتبر است' });
      }

      if (!normalizedWeekNumber) {
        const { getPersianWeekNumber } = require('../helpers/DateHelper');
        normalizedWeekNumber = getPersianWeekNumber(normalizedStart);
      }

      // Multiple active weeks are allowed — do not clear other weeks.

      const weekLabel = name || getJalaliWeekTitle(normalizedStart, normalizedEnd);

      const week = await Week.create({
        name: weekLabel,
        weekNumber: Number(normalizedWeekNumber),
        startDate: normalizedStart,
        endDate: normalizedEnd,
        isActive: Boolean(isActive || status === 'active'),
        status: isActive || status === 'active' ? 'active' : 'inactive',
      });

      await ensureDailyMenus(week);

      res.status(201).json({
        success: true,
        message: 'هفته ایجاد شد',
        weekId: week._id,
        data: {
          ...week.toObject(),
          jalaliStart: formatJalaliDate(week.startDate),
          jalaliEnd: formatJalaliDate(week.endDate),
        },
      });
    } catch (error) {
      if (error?.code === 11000) {
        return res.status(409).json({
          success: false,
          message: 'هفته‌ای با این تاریخ شروع قبلاً ثبت شده است',
        });
      }
      next(error);
    }
  }

  static async createCurrentWeek(req, res, next) {
    try {
      const weeks = await ensureFutureWeeks(Number(req.body.count || 5));
      res.status(201).json({
        success: true,
        message: 'هفته جاری و هفته‌های آینده ساخته شدند',
        data: weeks.map((week) => ({
          id: week._id,
          name: week.name,
          jalaliStart: formatJalaliDate(week.startDate),
          jalaliEnd: formatJalaliDate(week.endDate),
          isActive: week.isActive,
        })),
      });
    } catch (error) {
      next(error);
    }
  }

  static async activateWeek(req, res, next) {
    try {
      const { id } = req.params;
      const week = await Week.findById(id);
      if (!week) {
        return res.status(404).json({ message: 'هفته یافت نشد' });
      }

      const wantDeactivate = req.body?.deactivate === true
        || req.query?.deactivate === '1'
        || req.body?.isActive === false;

      if (wantDeactivate) {
        week.isActive = false;
        week.status = 'inactive';
        await week.save();
        return res.json({ success: true, message: 'هفته غیرفعال شد', data: { isActive: false } });
      }

      // Activate without deactivating other weeks (multi-active).
      week.isActive = true;
      week.status = 'active';
      await week.save();
      await ensureDailyMenus(week);
      res.json({ success: true, message: 'هفته فعال شد', data: { isActive: true } });
    } catch (error) {
      next(error);
    }
  }

  static async updateWeek(req, res, next) {
    try {
      const { id } = req.params;
      const { name, week_number, weekNumber, start_date, startDate, end_date, endDate, isActive, status } = req.body;

      const week = await Week.findById(id);
      if (!week) {
        return res.status(404).json({ message: 'هفته یافت نشد' });
      }

      // Multiple active weeks allowed — do not deactivate others.

      week.name = name ?? week.name;
      week.weekNumber = week_number || weekNumber || week.weekNumber;
      if (start_date || startDate) {
        const resolved = resolveWeekBoundary(start_date || startDate);
        if (!resolved) return res.status(400).json({ message: 'تاریخ شروع نامعتبر است' });
        week.startDate = resolved;
      }
      if (end_date || endDate) {
        const resolved = resolveWeekBoundary(end_date || endDate, { endOfDay: true });
        if (!resolved) return res.status(400).json({ message: 'تاریخ پایان نامعتبر است' });
        week.endDate = resolved;
      }
      if (week.endDate < week.startDate) {
        return res.status(400).json({ message: 'تاریخ پایان باید بعد از تاریخ شروع باشد' });
      }
      const daySpan = Math.floor((startOfDay(week.endDate) - startOfDay(week.startDate)) / (24 * 60 * 60 * 1000)) + 1;
      if (daySpan > 7) {
        return res.status(400).json({ message: 'بازه هفته حداکثر ۷ روز می‌تواند باشد' });
      }
      if (daySpan < 1) {
        return res.status(400).json({ message: 'بازه هفته نامعتبر است' });
      }
      week.isActive = isActive ?? (status ? status === 'active' : week.isActive);
      week.status = week.isActive ? 'active' : 'inactive';
      await week.save();
      await ensureDailyMenus(week);

      res.json({ success: true, message: 'هفته بروزرسانی شد' });
    } catch (error) {
      next(error);
    }
  }

  static async deleteWeek(req, res, next) {
    try {
      const { id } = req.params;
      const dailyMenus = await DailyMenu.find({ weekId: id });
      const dailyMenuIds = dailyMenus.map((item) => item._id);
      const menuItems = await MenuItem.find({ dailyMenuId: { $in: dailyMenuIds } });
      const menuItemIds = menuItems.map((item) => item._id);

      await Order.deleteMany({ menuItemId: { $in: menuItemIds } });
      await MenuItem.deleteMany({ dailyMenuId: { $in: dailyMenuIds } });
      await DailyMenu.deleteMany({ weekId: id });
      await Week.findByIdAndDelete(id);

      res.json({ success: true, message: 'هفته و اطلاعات وابسته حذف شد' });
    } catch (error) {
      next(error);
    }
  }

  static async testLdapConnection(req, res, next) {
    try {
      const saved = await getSettingsLean();
      const settings = mergeLdapSettings(saved, req.body || {});
      const result = await testLdapConn(settings);
      const status = result.success ? 200 : 400;
      return res.status(status).json(result);
    } catch (error) {
      next(error);
    }
  }

  static async getFinanceSettings(req, res, next) {
    try {
      const settings = await getSettingsLean();
      const organizationSharePercent = clampPercent(settings.organizationSharePercent);
      res.json({
        success: true,
        data: {
          showFinancialStatementToUsers: settings.showFinancialStatementToUsers !== false,
          organizationSharePercent,
          personalSharePercent: 100 - organizationSharePercent,
        },
      });
    } catch (error) {
      next(error);
    }
  }

  static async updateFinanceSettings(req, res, next) {
    try {
      const update = {};
      if (req.body.showFinancialStatementToUsers !== undefined) {
        update.showFinancialStatementToUsers = parseBoolean(req.body.showFinancialStatementToUsers);
      }
      if (req.body.organizationSharePercent !== undefined) {
        update.organizationSharePercent = clampPercent(req.body.organizationSharePercent);
      }

      const settings = await updateAppSettings(update);

      const organizationSharePercent = clampPercent(settings.organizationSharePercent);
      res.json({
        success: true,
        message: 'تنظیمات مالی ذخیره شد',
        data: {
          showFinancialStatementToUsers: settings.showFinancialStatementToUsers !== false,
          organizationSharePercent,
          personalSharePercent: 100 - organizationSharePercent,
        },
      });
    } catch (error) {
      if (Number(error?.code) === 40 || /would create a conflict/i.test(String(error?.message || ''))) {
        return res.status(409).json({
          success: false,
          message: 'ذخیره تنظیمات با تداخل انجام شد؛ لطفاً دوباره تلاش کنید',
        });
      }
      next(error);
    }
  }

  static async getFinanceStatements(req, res, next) {
    try {
      const settings = await getSettingsLean();
      const { type: reportType, range, title } = await resolveReportRange(req.query);
      const data = await buildAdminFinanceReport(range.start, range.end, settings, req.query, {
        type: reportType,
        title,
        range: {
          start: range.start,
          end: range.end,
          jalaliStart: formatJalaliDate(range.start),
          jalaliEnd: formatJalaliDate(range.end),
        },
      });
      res.json({ success: true, data });
    } catch (error) {
      if (Number(error.status) > 0 && Number(error.status) < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      next(error);
    }
  }

  static async getFinanceMonths(req, res, next) {
    try {
      const months = await getAvailableReportMonths(billableStatuses(await getSettingsLean()));
      res.json({ success: true, data: months });
    } catch (error) {
      next(error);
    }
  }

  static async setFinanceStatementDiscount(req, res, next) {
    try {
      const { userKey, periodType, periodKey, discountPercent, note } = req.body || {};
      if (!userKey || !periodType || !periodKey) {
        return res.status(400).json({
          success: false,
          message: 'userKey، periodType و periodKey الزامی است',
        });
      }
      if (!['week', 'month'].includes(periodType)) {
        return res.status(400).json({ success: false, message: 'نوع دوره نامعتبر است' });
      }
      const percent = Number(discountPercent);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
        return res.status(400).json({ success: false, message: 'درصد تخفیف باید بین ۰ تا ۱۰۰ باشد' });
      }

      const { upsertDiscount } = require('../services/StatementDiscountService');
      const saved = await upsertDiscount({
        userKey,
        periodType,
        periodKey,
        discountPercent: percent,
        note,
        updatedBy: req.user?.username || req.session?.username || '',
      });

      res.json({
        success: true,
        message: percent > 0 ? 'تخفیف ذخیره شد' : 'تخفیف حذف شد',
        data: saved,
      });
    } catch (error) {
      next(error);
    }
  }

  static async getFinanceStatementPdf(req, res, next) {
    try {
      const settings = await getSettingsLean();
      const { type: reportType, range, title } = await resolveReportRange(req.query);
      const payload = await buildAdminFinancePdfPayload(
        range.start,
        range.end,
        settings,
        req.query,
        {
          type: reportType,
          title,
          range: {
            start: range.start,
            end: range.end,
            jalaliStart: formatJalaliDate(range.start),
            jalaliEnd: formatJalaliDate(range.end),
          },
        },
        { userKey: req.query.userKey || req.query.userId || '' },
      );

      const pdf = await htmlToPdfBuffer(renderFinanceStatementHtml(payload));
      const filenameUser = payload.singleUser && payload.selectedUser
        ? `finance-${payload.selectedUser.statementNumber}.pdf`
        : `finance-${payload.reportNumber}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filenameUser}"`);
      res.send(pdf);
    } catch (error) {
      if (Number(error.status) > 0 && Number(error.status) < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      return res.status(503).json({
        success: false,
        message: 'خطا در ساخت PDF — لطفاً دوباره تلاش کنید',
      });
    }
  }

  static async getWorkspaceSettings(req, res, next) {
    try {
      const settings = await getOrCreateSettings();
      res.json({ success: true, data: adminWorkspaceSettings(settings) });
    } catch (error) {
      next(error);
    }
  }

  static async getReportsAccess(req, res, next) {
    try {
      const query = req.query || {};
      const isRange = Boolean((query.from && query.to) || (query.jalaliFrom && query.jalaliTo) || query.type === 'month');
      const range = isRange ? (await resolveReportRange(query)).range : undefined;
      const data = await getReportsAccessForUser(req.user, { weekId: query.weekId, range });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  }

  static async getReportMonths(req, res, next) {
    try {
      const months = await getAvailableReportMonths();
      res.json({ success: true, data: months });
    } catch (error) {
      next(error);
    }
  }

  static async getReports(req, res, next) {
    try {
      const { type: reportType, range, title } = await resolveReportRange(req.query);
      await assertReportsAccess(req.user, { weekId: req.query.weekId, range: reportType === 'month' ? range : undefined });
      const report = await buildReport(range.start, range.end, { excludeActiveWeeks: reportType === 'month' });
      const { orders: _ordersOmit, ...reportSafe } = report;

      res.json({
        success: true,
        data: {
          type: reportType,
          title,
          range: {
            start: range.start,
            end: range.end,
            jalaliStart: formatJalaliDate(range.start),
            jalaliEnd: formatJalaliDate(range.end),
          },
          ...reportSafe,
        },
      });
    } catch (error) {
      if (Number(error.status) > 0 && Number(error.status) < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      next(error);
    }
  }

  static async getReportPdf(req, res, next) {
    try {
      const { type: reportType, range, title } = await resolveReportRange(req.query);
      await assertReportsAccess(req.user, { weekId: req.query.weekId, range: reportType === 'month' ? range : undefined });
      const isPersonnel2 = String(req.query.variant || '').toLowerCase() === 'personnel2';
      const [report, settings, reportNumber] = await Promise.all([
        buildReport(range.start, range.end, { excludeActiveWeeks: reportType === 'month' }),
        getSettingsLean(),
        nextReportNumber(),
      ]);
      const payload = {
        type: reportType,
        title: isPersonnel2 ? `گزارش پرسنلی ۲ — ${title}` : title,
        reportNumber,
        organizationName: settings?.organizationName || 'سامانه تغذیه سازمانی',
        range: {
          start: range.start,
          end: range.end,
          jalaliStart: formatJalaliDate(range.start),
          jalaliEnd: formatJalaliDate(range.end),
        },
        ...report,
      };

      const html = isPersonnel2 ? renderPersonnel2ReportHtml(payload) : renderReportHtml(payload);
      const pdf = await htmlToPdfBuffer(html);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="food-report${isPersonnel2 ? '-personnel2' : ''}-${reportNumber}.pdf"`,
      );
      res.send(pdf);
    } catch (error) {
      if (Number(error.status) > 0 && Number(error.status) < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      return res.status(503).json({
        success: false,
        message: 'خطا در ساخت PDF — لطفاً دوباره تلاش کنید',
      });
    }
  }

  static async getSupplierReport(req, res, next) {
    try {
      const { range, title } = await resolveReportRange({
        ...req.query,
        type: 'week',
      });
      await assertReportsAccess(req.user, {
        weekId: req.query.weekId,
        range: (req.query.from && req.query.to) || (req.query.jalaliFrom && req.query.jalaliTo) ? range : undefined,
      });
      const report = await buildReport(range.start, range.end, { mode: 'prep', excludeActiveWeeks: !req.query.weekId });

      res.json({
        success: true,
        data: {
          type: 'supplier',
          title: `گزارش آماده‌سازی غذا — ${title}`,
          range: {
            start: range.start,
            end: range.end,
            jalaliStart: formatJalaliDate(range.start),
            jalaliEnd: formatJalaliDate(range.end),
          },
          byDayPrep: report.byDayPrep,
          prepTotals: report.prepTotals,
          categories: report.categories || [],
        },
      });
    } catch (error) {
      if (Number(error.status) > 0 && Number(error.status) < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      next(error);
    }
  }

  static async getSupplierReportPdf(req, res, next) {
    try {
      const { range, title } = await resolveReportRange({
        ...req.query,
        type: 'week',
      });
      await assertReportsAccess(req.user, {
        weekId: req.query.weekId,
        range: (req.query.from && req.query.to) || (req.query.jalaliFrom && req.query.jalaliTo) ? range : undefined,
      });
      const [report, settings, reportNumber] = await Promise.all([
        buildReport(range.start, range.end, { mode: 'prep', excludeActiveWeeks: !req.query.weekId }),
        getSettingsLean(),
        nextSupplierReportNumber(),
      ]);
      const payload = {
        type: 'supplier',
        title: `گزارش آماده‌سازی غذا — ${title}`,
        reportNumber,
        organizationName: settings?.organizationName || 'سامانه تغذیه سازمانی',
        range: {
          start: range.start,
          end: range.end,
          jalaliStart: formatJalaliDate(range.start),
          jalaliEnd: formatJalaliDate(range.end),
        },
        byDayPrep: report.byDayPrep,
        prepTotals: report.prepTotals,
        categories: report.categories || [],
      };

      const pdf = await htmlToPdfBuffer(renderSupplierReportHtml(payload));
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="supplier-report-${reportNumber}.pdf"`);
      res.send(pdf);
    } catch (error) {
      if (Number(error.status) > 0 && Number(error.status) < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      return res.status(503).json({
        success: false,
        message: 'خطا در ساخت PDF — لطفاً دوباره تلاش کنید',
      });
    }
  }

  static async exportBackup(req, res, next) {
    try {
      const actor = req.user?.fullName || req.user?.username || '';
      const { buffer, counts } = await createBackupBuffer(actor);
      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tehran',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).formatToParts(now);
      const pick = (type) => parts.find((p) => p.type === type)?.value || '00';
      const stamp = `${pick('year')}${pick('month')}${pick('day')}-${pick('hour')}${pick('minute')}${pick('second')}`;
      const filename = `sazman-food-backup-${stamp}.fzbackup`;

      await writeSecurityLog(req, 'backup_export', null, 'خروجی پشتیبان سامانه', {
        actorId: req.user?.id,
        counts,
      });

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buffer);
    } catch (error) {
      if (Number(error.status) > 0 && Number(error.status) < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      if (error.message) {
        return res.status(500).json({ success: false, message: error.message });
      }
      next(error);
    }
  }

  static async restoreBackup(req, res, next) {
    try {
      // بازیابی، کل دیتابیس (از جمله حساب‌ها و لاگ امنیتی) را جایگزین می‌کند → فقط سوپر ادمین
      if (req.user?.role !== 'superadmin') {
        return res.status(403).json({ success: false, message: 'فقط سوپر ادمین می‌تواند پشتیبان را بازیابی کند' });
      }
      if (!req.file?.buffer?.length) {
        return res.status(400).json({ success: false, message: 'فایل پشتیبان ارسال نشده است.' });
      }

      const payload = readBackupBuffer(req.file.buffer);
      const result = await restoreBackup(payload);

      await writeSecurityLog(req, 'backup_restore', null, 'بازیابی داده از فایل پشتیبان', {
        actorId: req.user?.id,
        summary: result.summary,
        backupCreatedAt: result.createdAt,
        mode: result.mode,
      });

      const total = Object.values(result.summary || {}).reduce((s, n) => s + Number(n || 0), 0);
      res.json({
        success: true,
        message: `بازیابی با موفقیت انجام شد (${Number(total).toLocaleString('fa-IR')} رکورد). برای اعمال کامل، دوباره وارد شوید.`,
        data: result,
      });
    } catch (error) {
      if (Number(error.status) > 0 && Number(error.status) < 500) {
        return res.status(error.status).json({ success: false, message: error.message });
      }
      if (error.message) {
        return res.status(500).json({ success: false, message: error.message });
      }
      next(error);
    }
  }

  static async getSslStatus(req, res, next) {
    try {
      res.json({ success: true, data: await getSslStatus() });
    } catch (error) {
      next(error);
    }
  }

  static async uploadSslCertificate(req, res, next) {
    try {
      const certFile = req.files?.certificate?.[0];
      const keyFile = req.files?.privateKey?.[0];
      if (!certFile?.buffer?.length || !keyFile?.buffer?.length) {
        return res.status(400).json({ success: false, message: 'فایل گواهی (.crt/.pem) و کلید خصوصی (.key) الزامی است.' });
      }

      await installCustomCertificate(certFile.buffer, keyFile.buffer);
      try {
        await refreshOriginPublicUrlCache();
      } catch {
        /* non-fatal after SSL apply */
      }

      res.json({
        success: true,
        message: 'گواهی SSL نصب شد. Nginx و سرویس بروزرسانی شدند.',
        data: await getSslStatus(),
      });
    } catch (error) {
      if (error.expose || (Number(error.status) > 0 && Number(error.status) < 600)) {
        const status = Number(error.status) || 400;
        return res.status(status >= 500 ? 503 : status).json({
          success: false,
          message: error.message,
          detail: error.detail || undefined,
        });
      }
      next(error);
    }
  }
}

module.exports = AdminController;
module.exports.ensureCurrentWeek = ensureCurrentWeek;
module.exports.ensureFutureWeeks = ensureFutureWeeks;
