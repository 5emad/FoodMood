const path = require('path');
const fs = require('fs');

const SPA_INDEX = path.join(__dirname, '../../public/spa/index.html');

const SPA_ROUTE_RE = /^\/(?:login|register|complete-profile|foods|guest(?:\/|$)|user(?:\/|$)|admin(?:\/|$))(?:.*)?$/;
// The built SPA loads scripts from same-origin files; inline JavaScript is not needed.
const SPA_CSP = "default-src 'self'; script-src 'self'; script-src-attr 'none'; style-src 'self' 'unsafe-inline'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; worker-src 'self' blob:";

function spaIndexExists() {
  try {
    return fs.existsSync(SPA_INDEX);
  } catch {
    return false;
  }
}

const { getSettingsLean, anonymousSettings, defaultSettings } = require('../services/SettingsService');
const { getUserCapabilities } = require('../helpers/PermissionHelper');
const { getVersionViewModel, setDbVersionOverride } = require('../helpers/AppVersionHelper');
const { getSessionPolicy } = require('../helpers/SessionSecurityHelper');

function safeJsonForHtml(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

function escapeHtmlText(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function injectSpaHtml(rawHtml, bootstrapData, orgName) {
  const version = bootstrapData.version || getVersionViewModel();
  const safeTitle = escapeHtmlText(orgName);
  return rawHtml
    .replace(/<title>.*?<\/title>/, `<title>${safeTitle}</title>`)
    .replace(
      '</head>',
      `<meta name="foodmood-version" content="${version.appVersion || ''}" />`
      + `<script id="app-bootstrap-data" type="application/json">${safeJsonForHtml(bootstrapData)}</script>`
      + '</head>'
    )
    .replace(
      '<div id="root"></div>',
      `<div id="root"></div><noscript><div style="text-align:center;padding:1rem;font-family:Tahoma,sans-serif;direction:rtl">نسخه ${version.appVersionFa || version.appVersion || ''}</div></noscript>`
    );
}

async function spaMiddleware(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.originalUrl.startsWith('/api/')) return next();
  if (!SPA_ROUTE_RE.test(req.path)) return next();
  if (req.accepts(['html', 'json']) !== 'html') return next();
  if (!spaIndexExists()) return next();

  try {
    const rawHtml = fs.readFileSync(SPA_INDEX, 'utf-8');
    let settings = defaultSettings;
    let caps = {};
    try {
      settings = await getSettingsLean();
      if (settings?.appVersion) setDbVersionOverride(settings.appVersion);
      caps = await getUserCapabilities();
    } catch {
      /* DB may be empty/down — still serve SPA with package version */
    }

    const orgName = settings.organizationName || 'سامانه تغذیه';
    const version = getVersionViewModel({
      appVersion: settings.appVersion,
      previousAppVersion: settings.previousAppVersion,
      appVersionUpdatedAt: settings.appVersionUpdatedAt,
    });
    // HTML is served before authentication — expose only the anonymous-safe subset
    // (no LDAP host/DN, URLs or operational flags).
    const pubSettings = anonymousSettings(settings);

    const bootstrapData = {
      settings: pubSettings,
      capabilities: caps,
      version,
      sessionPolicy: getSessionPolicy(),
    };

    res.set('Content-Type', 'text/html');
    res.set('Content-Security-Policy', SPA_CSP);
    // HTML اپ کش نشود تا بعد از هر build نسخه جدید (asset با هش جدید) فوراً بارگذاری شود
    res.set('Cache-Control', 'no-cache, must-revalidate');
    return res.send(injectSpaHtml(rawHtml, bootstrapData, orgName));
  } catch (err) {
    try {
      const rawHtml = fs.readFileSync(SPA_INDEX, 'utf-8');
      const version = getVersionViewModel();
      res.set('Content-Type', 'text/html');
      res.set('Content-Security-Policy', SPA_CSP);
      return res.send(injectSpaHtml(rawHtml, { settings: {}, capabilities: {}, version }, 'سامانه تغذیه'));
    } catch {
      return res.sendFile(SPA_INDEX);
    }
  }
}

module.exports = spaMiddleware;
