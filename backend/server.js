// EMAD PEYRAVI: backend startup, middleware order, and HTTP routes.
require('dotenv').config();
// هفته شمسی و محاسبات تاریخ به وقت ایران وابسته است
if (!process.env.TZ) process.env.TZ = 'Asia/Tehran';

const cluster = require('cluster');
const os        = require('os');
const express    = require('express');
const session    = require('express-session');
const helmet     = require('helmet');
const cors       = require('cors');
const mongoSanitize = require('./src/middleware/mongoSanitize');
const originGuard = require('./src/middleware/originGuard');
const { ensureCsrfToken, csrfMiddleware } = require('./src/middleware/csrfMiddleware');
const path       = require('path');
const ejs        = require('ejs');

const connectDB      = require('./src/config/database');
const errorHandler   = require('./src/middleware/errorHandler');
const noCache        = require('./src/middleware/noCache');
const { loginLimiter, apiLimiter } = require('./src/middleware/rateLimiter');
const { isTrustedProxySocket } = require('./src/helpers/ClientIpHelper');

const authRoutes      = require('./src/routes/authRoutes');
const foodRoutes      = require('./src/routes/foodRoutes');
const orderRoutes     = require('./src/routes/orderRoutes');
const adminRoutes     = require('./src/routes/adminRoutes');
const menuRoutes      = require('./src/routes/menuRoutes');
const viewRoutes      = require('./src/routes/viewRoutes');
const userRoutes           = require('./src/routes/userRoutes');
const userApiRoutes        = require('./src/routes/userApiRoutes');
const announcementRoutes   = require('./src/routes/announcementRoutes');
const adminViewRoutes = require('./src/routes/adminViewRoutes');
const ThemeController = require('./src/controllers/ThemeController');
const MongoSessionStore = require('./src/config/MongoSessionStore');
const { getMaxMs, getIdleMs } = require('./src/helpers/SessionSecurityHelper');
const { getVersionViewModel, versionMiddleware } = require('./src/helpers/AppVersionHelper');
const { ensureLogDir, writeSystemLog, recordLifecycleEvent, readLifecycleStats } = require('./src/services/SystemLogService');
const {
  msgServerStart,
  msgServerStop,
  msgDbConnectFailed,
  msgDbReconnectAttempt,
  msgDbReconnectFailed,
  msgPortConflict,
  msgBootstrapError,
  msgOrderJobError,
  msgDbTestOutage,
  msgDbTestRecoveryFailed,
  msgDbShutdownClose,
  msgDbShutdownCloseFailed,
  msgUnhandledRejection,
  msgUncaughtException,
  msgHttpError,
} = require('./src/helpers/SystemLogCatalog');
const { markUnhealthy } = require('./src/helpers/HealthState');
const { appUrlMiddleware, canonicalHostMiddleware } = require('./src/middleware/appUrlMiddleware');
const healthGateMiddleware = require('./src/middleware/healthGateMiddleware');
const ensureDbMiddleware = require('./src/middleware/ensureDbMiddleware');

const app  = express();
const PORT = process.env.PORT || 3000;
// Nginx is the public entry point; never expose the Node API directly.
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';
if (process.env.NODE_ENV === 'production' && !['127.0.0.1', '::1', 'localhost'].includes(BIND_HOST)
    && !(process.env.MONGODB_DOCKER_INTERNAL === 'true' && BIND_HOST === '0.0.0.0')) {
  throw new Error('Production BIND_HOST must be loopback');
}
const SESSION_SECRET = process.env.SESSION_SECRET;
const trustTls = process.env.TRUST_TLS === 'true'
  || /^https:\/\//i.test(process.env.APP_URL || '');
const isProduction = process.env.NODE_ENV === 'production';
const sessionCookieName = isProduction && trustTls ? '__Host-sid' : 'sid';

if (isProduction) {
  if (!SESSION_SECRET) throw new Error('SESSION_SECRET is required in production');
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET is required in production');
  if (!process.env.BACKUP_SECRET) throw new Error('BACKUP_SECRET is required in production');
  if (!process.env.PASSWORD_PEPPER) {
    console.warn('WARNING: PASSWORD_PEPPER is not set; password hashes rely on bcrypt only.');
  }
}

app.disable('x-powered-by');

// ── Trust proxy (needed for accurate IP rate limiting) ───────────────────────
// Accept forwarded headers only from configured proxies, including local nginx.
app.set('trust proxy', isTrustedProxySocket);

const publicDir = path.join(__dirname, 'public');
const staticCache = isProduction ? '7d' : 0;
const staticHeaders = (res, filePath) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (isProduction && filePath && /\.(js|css|woff2?)$/i.test(filePath)) {
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  }
};

// Static assets first — never blocked by session/health middleware / WAF
app.use('/vendor', express.static(path.join(publicDir, 'vendor'), {
  maxAge: staticCache,
  setHeaders: staticHeaders,
}));
app.use('/css', express.static(path.join(publicDir, 'css'), {
  maxAge: staticCache,
  setHeaders: staticHeaders,
}));
app.use('/js', express.static(path.join(publicDir, 'js'), {
  maxAge: staticCache,
  setHeaders: staticHeaders,
}));
app.use('/img', express.static(path.join(publicDir, 'img'), {
  maxAge: staticCache,
  setHeaders: staticHeaders,
}));
// Vite SPA bundles (must be before WAF — otherwise login is a blank white page)
app.use('/assets', express.static(path.join(publicDir, 'spa', 'assets'), {
  maxAge: staticCache,
  setHeaders: staticHeaders,
}));
app.get('/favicon.ico', (_req, res) => res.redirect(302, '/img/logo.png'));
// PWA: manifest, service worker (root scope) and Android TWA asset links
const PwaController = require('./src/controllers/PwaController');
app.get('/manifest.webmanifest', PwaController.manifest);
app.get('/sw.js', PwaController.serviceWorker);
app.get('/.well-known/assetlinks.json', PwaController.assetLinks);

// Liveness probe — always 200 once the process accepts HTTP (DB readiness is separate).
app.get('/healthz', (_req, res) => {
  res.status(200).type('text/plain').send('ok');
});

// ── Security headers via Helmet ──────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc:     ["'self'"],
      scriptSrc:      ["'self'", "'unsafe-inline'"],
      scriptSrcAttr:  ["'unsafe-inline'"],
      styleSrc:       ["'self'", "'unsafe-inline'"],
      // React style={{...}} → style-src-attr
      styleSrcAttr:   ["'unsafe-inline'"],
      imgSrc:         ["'self'", 'data:', 'blob:'],
      fontSrc:        ["'self'", 'data:'],
      connectSrc:     ["'self'"],
      objectSrc:      ["'none'"],
      baseUri:        ["'self'"],
      formAction:     ["'self'"],
      frameAncestors: ["'none'"],
      workerSrc:      ["'self'", 'blob:'],
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: trustTls ? { policy: 'same-origin' } : false,
  crossOriginResourcePolicy: trustTls ? { policy: 'same-origin' } : false,
  frameguard:   { action: 'deny' },
  hsts:         trustTls ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
  noSniff:      true,
  xssFilter:    true,
  referrerPolicy: { policy: 'same-origin' },
}));

if (isProduction) {
  try {
    const compression = require('compression');
    app.use(compression({ threshold: 1024, level: 6 }));
  } catch {
    console.warn('compression package not installed; responses are uncompressed');
  }
}

// Plain-HTTP installs: clear any browser HSTS cache and drop HTTPS-only headers.
if (!trustTls) {
  app.use((_req, res, next) => {
    res.setHeader('Strict-Transport-Security', 'max-age=0');
    res.removeHeader('Cross-Origin-Opener-Policy');
    res.removeHeader('Cross-Origin-Resource-Policy');
    res.removeHeader('Origin-Agent-Cluster');
    next();
  });
}

// ── CORS: allow configured origins and current request hosts ─────────────────
const { isOriginAllowed } = require('./src/helpers/OriginPolicyHelper');

app.use(cors({
  origin: (origin, cb) => {
    if (!origin) return cb(null, true);
    if (isOriginAllowed(origin)) return cb(null, true);
    // Deny without throwing: no CORS headers are set, browser blocks the read.
    cb(null, false);
  },
  credentials: true,
}));

// ── Body parsing ─────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
// وب‌هوک بله سرور-به-سرور است (بدون Origin/CSRF)؛ با رمز تصادفی داخل مسیر محافظت می‌شود
app.post('/api/payments/bale/webhook/:secret', require('./src/middleware/rateLimiter').webhookLimiter, ensureDbMiddleware, require('./src/controllers/PaymentController').baleWebhook);
app.use(originGuard);

app.get('/css/theme-vars.css', ThemeController.variables);

// ── MongoDB operator injection prevention ────────────────────────────────────
app.use(mongoSanitize);

// ── WAF (firewtwall) — کانفیگ استاندارد، بعد از parse برای body/query ─────────
const { createAppWaf } = require('./src/middleware/wafMiddleware');
app.use(...createAppWaf());

// ── Static files ─────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  },
}));

// ── Session ───────────────────────────────────────────────────────────────────
const sessionMaxAgeMs = getMaxMs();
const sessionIdleMs = getIdleMs();
// Dev fallback: random per boot instead of a hardcoded guessable secret
app.use(session({
  secret:            SESSION_SECRET || require('crypto').randomBytes(32).toString('hex'),
  resave:            false,
  saveUninitialized: false,
  rolling:           true,
  store:             new MongoSessionStore({ ttlMs: sessionMaxAgeMs }),
  name:              sessionCookieName,
  cookie: {
    secure:   isProduction && trustTls,
    httpOnly: true,
    sameSite: 'strict',
    // Rolling idle window: inactivity drops the session cookie; absolute max still enforced server-side
    maxAge:   sessionIdleMs,
  },
}));

app.use(appUrlMiddleware);
app.use(canonicalHostMiddleware);

// ── View engine ───────────────────────────────────────────────────────────────
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.engine('ejs', (filePath, options, callback) => {
  const { safeJsonForHtml } = require('./src/helpers/ClientErrorHelper');
  ejs.renderFile(filePath, { ...getVersionViewModel(), safeJsonForHtml, ...(options || {}) }, callback);
});
app.use(versionMiddleware);
app.use(healthGateMiddleware);

// ── API routes ────────────────────────────────────────────────────────────────
app.use('/api/auth/login',  loginLimiter);
app.use('/api/auth/resolve-username', loginLimiter);
app.use('/api',             apiLimiter);
app.get('/api/system/health', (req, res) => {
  const { getHealthStatus } = require('./src/helpers/HealthState');
  const health = getHealthStatus();
  // Public health must not leak internals (DB host/port, driver errors).
  // Full detail is available to superadmins via /api/admin/system/logs.
  const publicHealth = { healthy: health.healthy, since: health.since || null };
  const data = process.env.ALLOW_SYSTEM_TEST === 'true' && !isProduction
    ? { ...publicHealth, lifecycle: readLifecycleStats() }
    : publicHealth;
  res.status(health.healthy ? 200 : 503).json({
    success: health.healthy,
    data,
  });
});

if (process.env.ALLOW_SYSTEM_TEST === 'true' && !isProduction) {
  const authMiddleware = require('./src/middleware/authMiddleware');
  const roleMiddleware = require('./src/middleware/roleMiddleware');
  app.post('/api/system/test-disconnect-db', authMiddleware, roleMiddleware(['superadmin']), async (req, res) => {
    const mongoose = require('mongoose');
    const seconds = Math.min(Math.max(Number(req.body?.seconds) || 30, 5), 120);
    try {
      if (mongoose.connection.readyState !== 0) {
        await mongoose.connection.close();
      }
      recordLifecycleEvent('db_disconnect', msgDbTestOutage(seconds), {
        level: 'warn',
        category: 'database',
        code: 'DB_TEST_OUTAGE',
        detail: 'ALLOW_SYSTEM_TEST',
      });
      setTimeout(async () => {
        try {
          await connectDB();
          await runPostConnectTasks();
        } catch (err) {
          writeSystemLog('warn', 'database', msgDbTestRecoveryFailed(err.message), {
            event: 'db_test_recovery_failed',
            code: 'DB_TEST_RECOVERY_FAIL',
            detail: err.message,
          });
          scheduleDbReconnect();
        }
      }, seconds * 1000);
      res.json({
        success: true,
        message: `دیتابیس برای ${seconds} ثانیه قطع شد. صفحه «در دسترس نیست» را در مرورگر بررسی کنید.`,
        seconds,
      });
    } catch (err) {
      writeSystemLog('error', 'database', 'خطا در تست قطعی دیتابیس', {
        event: 'db_test_outage_failed',
        code: 'DB_TEST_FAIL',
        detail: err.message,
        stack: err.stack || '',
      });
      res.status(500).json({ success: false, message: 'اجرای تست قطعی ناموفق بود' });
    }
  });
}

app.get('/api/auth/csrf', (req, res) => {
  if (!req.session) {
    return res.status(500).json({ success: false, message: 'نشست امنیتی برقرار نشد' });
  }
  const csrfToken = ensureCsrfToken(req);
  req.session.save((err) => {
    if (err) {
      return res.status(500).json({ success: false, message: 'نشست امنیتی برقرار نشد' });
    }
    res.json({ success: true, csrfToken });
  });
});

const appConfigRoutes = require('./src/routes/appConfigRoutes');
app.use('/api/app', appConfigRoutes);

app.use('/api', csrfMiddleware);

app.use('/api/auth/login', ensureDbMiddleware);
app.use('/api/auth/resolve-username', ensureDbMiddleware);
app.use('/api/admin', ensureDbMiddleware);
// ثبت صریح — تا قبل از روتر auth هم در دسترس باشد (مرحله ۱ ورود)
app.post('/api/auth/resolve-username', require('./src/controllers/AuthController').resolveUsername);
app.use('/api/auth',   authRoutes);
app.use('/api/foods',  foodRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/admin',  adminRoutes);
app.use('/api/menu',          menuRoutes);
app.use('/api/user',          ensureDbMiddleware, userApiRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/guest',         ensureDbMiddleware, require('./src/routes/guestRoutes'));

const spaMiddleware = require('./src/middleware/spaMiddleware');
// Root URL must always land on login (spa/index.html must not capture "/")
app.get('/', (_req, res) => res.redirect(302, '/login'));
// Server-side logout clears cookies even if SPA/API/WAF misbehave
app.get('/logout', require('./src/controllers/ViewController').logout);
// بازگشت از درگاه بانکی
const PaymentPages = require('./src/controllers/PaymentController');
app.use('/payment', require('./src/middleware/rateLimiter').paymentPageLimiter);
app.get('/payment/callback/:provider', ensureDbMiddleware, PaymentPages.gatewayCallback);
// پیش‌فاکتور/شبیه‌ساز بله و صفحه نتیجه — دسترسی با توکن تصادفی هر پرداخت، بدون نشست
app.get('/payment/checkout', noCache, ensureDbMiddleware, PaymentPages.checkoutPage);
app.post('/payment/checkout/simulate', ensureDbMiddleware, PaymentPages.simulate);
app.get('/payment/result', noCache, ensureDbMiddleware, PaymentPages.resultPage);
app.get('/payment/status', noCache, ensureDbMiddleware, PaymentPages.statusJson);

app.use(spaMiddleware);
app.use(express.static(path.join(publicDir, 'spa'), {
  index: false,
  maxAge: isProduction ? '7d' : 0,
  setHeaders: staticHeaders,
}));

// ── Legacy EJS view routes (fallback when SPA build is missing) ───────────────
app.use('/',       noCache, viewRoutes);
app.use('/user',   noCache, userRoutes);
app.use('/admin',  noCache, ensureDbMiddleware, adminViewRoutes);

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  if (req.originalUrl.startsWith('/api/')) {
    writeSystemLog('warn', 'api', msgHttpError(req.method, req.originalUrl, 404, 'مسیر درخواستی یافت نشد'), {
      event: 'http_error',
      code: 'NOT_FOUND',
      url: req.originalUrl,
      method: req.method,
    });
    return res.status(404).json({ message: 'مسیر یافت نشد' });
  }
  if (req.accepts(['html', 'json']) === 'html') {
    return res.status(404).render('errors/status', { statusCode: 404, user: req.user || null });
  }
  res.status(404).json({ message: 'مسیر یافت نشد' });
});

app.use(errorHandler);

// ── Bootstrap ─────────────────────────────────────────────────────────────────
ensureLogDir();

let reconnectTimer = null;
let postConnectDone = false;

/** Only one process runs cron/migrations when CLUSTER_WORKERS > 1 */
function isBackgroundJobWorker() {
  if (!cluster.isWorker) return true;
  return Number(cluster.worker?.id) === 1;
}

async function runPostConnectTasks() {
  if (postConnectDone) return;
  postConnectDone = true;
  const { ensureCurrentWeek }                       = require('./src/controllers/AdminController');
  const { finalizeExpiredOrders, ensureOrderNumbers } = require('./src/helpers/OrderStatusHelper');
  const AppSetting = require('./src/models/AppSetting');
  const { normalizePublicUrl, refreshPublicUrlCache } = require('./src/helpers/AppUrlHelper');
  const { refreshOriginPublicUrlCache } = require('./src/helpers/OriginPolicyHelper');

  if (process.env.APP_URL) {
    const settings = await AppSetting.findOne({ key: 'default' }).lean();
    const stored = normalizePublicUrl(settings?.publicUrl || '');
    const envUrl = normalizePublicUrl(process.env.APP_URL);

    if (!stored && envUrl) {
      await AppSetting.updateOne({ key: 'default' }, { $set: { publicUrl: envUrl } }, { upsert: true });
      refreshPublicUrlCache(envUrl);
      await refreshOriginPublicUrlCache();
    } else if (stored) {
      refreshPublicUrlCache(stored);
      await refreshOriginPublicUrlCache();
    }
  }

  // Light per-worker caches (safe under cluster)
  const { syncInstalledVersionToDb } = require('./src/helpers/AppVersionHelper');
  await syncInstalledVersionToDb().catch(() => {});
  const { syncWafStateFromDb } = require('./src/services/WafStateService');
  await syncWafStateFromDb().catch(() => {});

  // Heavy / periodic work: single worker only (avoids N× sync + N× finalize)
  if (!isBackgroundJobWorker()) return;

  await ensureCurrentWeek();
  const { dedupeWeeks } = require('./src/services/WeekService');
  await dedupeWeeks().catch(() => {});
  await require('./src/services/SurveyService').seedDefaults().catch((e) => console.warn('[survey] seed:', e.message));
  const { syncAllMenuItemReservedCounts } = require('./src/helpers/ReservationHelper');
  await syncAllMenuItemReservedCounts().catch(() => {});
  // پر کردن dailyMenuId برای سفارش‌های قدیمی — یک $in + bulkWrite (بدون N+1)
  try {
    const Order = require('./src/models/Order');
    const MenuItem = require('./src/models/MenuItem');
    const orphan = await Order.find({
      menuItemId: { $ne: null },
      $or: [{ dailyMenuId: null }, { dailyMenuId: { $exists: false } }],
    }).select('_id menuItemId').lean();
    if (orphan.length) {
      const menuIds = [...new Set(orphan.map((row) => String(row.menuItemId)).filter(Boolean))];
      const items = await MenuItem.find({ _id: { $in: menuIds } }).select('_id dailyMenuId').lean();
      const menuMap = new Map(items.map((item) => [String(item._id), item.dailyMenuId]));
      const ops = [];
      for (const row of orphan) {
        const dailyMenuId = menuMap.get(String(row.menuItemId));
        if (!dailyMenuId) continue;
        ops.push({
          updateOne: {
            filter: { _id: row._id },
            update: { $set: { dailyMenuId } },
          },
        });
      }
      const chunk = 500;
      for (let i = 0; i < ops.length; i += chunk) {
        await Order.bulkWrite(ops.slice(i, i + chunk), { ordered: false });
      }
    }
  } catch {
    /* ignore backfill errors */
  }
  await ensureOrderNumbers();
  await finalizeExpiredOrders();

  const { runDataMigrations } = require('./src/services/DataMigrationService');
  await runDataMigrations().catch(() => {});

  setInterval(() => {
    finalizeExpiredOrders().catch((err) => {
      writeSystemLog('error', 'orders', msgOrderJobError(err.message), {
        event: 'order_job_error',
        stack: err.stack,
        detail: err.message,
      });
    });
  }, 60 * 1000);
}

function scheduleDbReconnect() {
  if (reconnectTimer) return;
  const mongoose = require('mongoose');
  reconnectTimer = setInterval(async () => {
    if (mongoose.connection.readyState === 1) {
      clearInterval(reconnectTimer);
      reconnectTimer = null;
      return;
    }
    try {
      recordLifecycleEvent('db_reconnect_attempt', msgDbReconnectAttempt(), {
        level: 'warn',
        category: 'database',
        code: 'DB_RECONNECT_TRY',
      });
      await connectDB();
      await runPostConnectTasks();
    } catch (err) {
      writeSystemLog('warn', 'database', msgDbReconnectFailed(err.message), {
        event: 'db_reconnect_attempt',
        code: 'DB_RECONNECT_FAIL',
        detail: err.message,
      });
    }
  }, 15000);
}

async function bootstrap() {
  try {
    await connectDB();
    await runPostConnectTasks();
  } catch (err) {
    markUnhealthy('database', err.message);
    recordLifecycleEvent('db_disconnect', msgDbConnectFailed(err.message), {
      level: 'error',
      category: 'database',
      code: 'DB_CONNECT_FAIL',
      stack: err.stack,
      detail: err.message,
    });
    scheduleDbReconnect();
  }

  app.listen(PORT, BIND_HOST, () => {
    console.log(`سرور در حال اجرا است: http://localhost:${PORT}`);
    recordLifecycleEvent('server_start', msgServerStart(PORT), {
      level: 'info',
      category: 'server',
      code: 'SERVER_START',
      detail: `pid=${process.pid}`,
    });
  }).on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`پورت ${PORT} در حال استفاده است. ابتدا پروسه قبلی را متوقف کنید:`);
      console.error(`  Windows: netstat -ano | findstr :${PORT}  سپس  taskkill /PID <pid> /F`);
      writeSystemLog('error', 'server', msgPortConflict(PORT), { event: 'port_conflict', code: 'EADDRINUSE' });
      process.exit(1);
    }
    throw err;
  });
}

async function shutdown(signal) {
  recordLifecycleEvent('server_stop', msgServerStop(signal), {
    level: 'warn',
    category: 'server',
    code: 'SERVER_STOP',
    detail: `pid=${process.pid}`,
  });
  console.log(`${signal} received; closing MongoDB connection.`);
  try {
    await require('mongoose').connection.close();
    recordLifecycleEvent('db_disconnect', msgDbShutdownClose(), {
      level: 'info',
      category: 'database',
      code: 'DB_CLOSED_ON_SHUTDOWN',
    });
  } catch (err) {
    writeSystemLog('warn', 'database', msgDbShutdownCloseFailed(err.message), {
      event: 'db_disconnect',
      detail: err.message,
    });
  }
  process.exit(0);
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  const detail = reason?.message || String(reason);
  writeSystemLog('error', 'server', msgUnhandledRejection(detail), {
    event: 'unhandled_rejection',
    stack: reason?.stack || '',
    detail,
  });
});

process.on('uncaughtException', (err) => {
  writeSystemLog('error', 'server', msgUncaughtException(err.message), {
    event: 'uncaught_exception',
    stack: err.stack,
    detail: err.message,
  });
});

function startServer() {
  bootstrap().catch((err) => {
    writeSystemLog('error', 'server', msgBootstrapError(err.message), {
      event: 'bootstrap_error',
      stack: err.stack,
      detail: err.message,
    });
    console.error('خطا در راه‌اندازی سرور:', err);
    process.exit(1);
  });
}

// CLUSTER_WORKERS: 0 = single process | N = N workers | auto = min(cpus, CLUSTER_MAX||2)
// Default cap 2 keeps RAM safe on 8GB hosts (Node + Mongo + Chrome PDF).
const clusterWorkersRaw = String(process.env.CLUSTER_WORKERS || '0').trim().toLowerCase();
const clusterMax = Math.max(1, Number(process.env.CLUSTER_MAX || 2) || 2);
const clusterWorkers = clusterWorkersRaw === 'auto'
  ? Math.min(os.cpus().length, clusterMax)
  : Math.max(0, Number(clusterWorkersRaw) || 0);
if (clusterWorkers > 1 && cluster.isPrimary) {
  const count = Math.min(clusterWorkers, os.cpus().length);
  console.log(`Cluster master ${process.pid} — starting ${count} workers`);
  for (let i = 0; i < count; i += 1) cluster.fork();
  cluster.on('exit', (worker) => {
    console.warn(`Worker ${worker.process.pid} exited; spawning replacement`);
    cluster.fork();
  });
} else {
  startServer();
}
