// PWA endpoints: web app manifest, service worker and Android TWA asset links.
const path = require('path');
const { getSettingsLean } = require('../services/SettingsService');

const SW_FILE = path.join(__dirname, '../../public/sw.js');
const PKG_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const FP_RE = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

async function manifest(_req, res) {
  let name = 'سامانه تغذیه';
  try {
    const s = await getSettingsLean();
    if (s?.organizationName) name = String(s.organizationName).slice(0, 60);
  } catch { /* DB down: defaults */ }
  res.type('application/manifest+json');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(JSON.stringify({
    id: '/login',
    name,
    short_name: name.length > 12 ? 'سامانه تغذیه' : name,
    description: 'سامانه رزرو غذای سازمانی',
    lang: 'fa',
    dir: 'rtl',
    start_url: '/login?source=pwa',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone', 'minimal-ui'],
    orientation: 'portrait',
    background_color: '#0F2350',
    theme_color: '#1B3F8D',
    categories: ['food', 'business', 'productivity'],
    icons: [
      { src: '/img/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/img/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/img/pwa/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'رزرو غذا', url: '/user/dashboard', icons: [{ src: '/img/pwa/icon-192.png', sizes: '192x192' }] },
    ],
  }));
}

function serviceWorker(_req, res) {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  res.sendFile(SW_FILE);
}

/** Digital Asset Links for a Trusted Web Activity (Android app built with Bubblewrap). */
function assetLinks(_req, res) {
  const pkg = String(process.env.ANDROID_TWA_PACKAGE || '').trim();
  const fps = String(process.env.ANDROID_TWA_SHA256 || '')
    .split(',').map((v) => v.trim().toUpperCase()).filter((v) => FP_RE.test(v));
  res.type('application/json');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  if (!PKG_RE.test(pkg) || !fps.length) return res.send('[]');
  return res.send(JSON.stringify([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: pkg, sha256_cert_fingerprints: fps },
  }]));
}

module.exports = { manifest, serviceWorker, assetLinks };
