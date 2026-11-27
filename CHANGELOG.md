# Changelog

All notable changes to FoodMood are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.11.0] - 2026-11-27

### Added
- Light, dark and automatic (follows the OS) colour modes with a switch on the login page, user portal and admin sidebar; applied before first paint.
- Progressive Web App: web manifest, service worker (static assets only — never API, payment or authenticated pages), offline page, maskable icons.
- Android app suggestion on the login page (PWA install / WebAPK, iOS instructions, optional direct APK link via `ANDROID_APK_URL`), Bubblewrap TWA config in `android/` and `/.well-known/assetlinks.json` from `ANDROID_TWA_PACKAGE` / `ANDROID_TWA_SHA256`.
- Anonymous, optional weekly / monthly / one-off surveys shown after login: 4-level food ratings for meals the user actually received plus custom questions (rating, choice, short text). Users can answer, postpone for the session, or skip the cycle.
- Admin «نظرسنجی» tab: create surveys, target departments or guests, and view aggregated results per cycle (food averages, distributions, participation, shuffled comments).
- Admin home dashboard: KPIs, smooth multi-series trend chart with hover tooltip, 7-day kitchen forecast, order status ring, top foods, department consumption, staff satisfaction, finance summary; auto-refresh every 2 minutes, 60 s server cache.
- Per-admin section permissions (superadmin → «دسترسی مدیران»), enforced server-side on admin, order and food APIs; no list keeps full access.
- Announcement priority (normal / important / urgent), topbar bell with unread badge, slide-in notification for new items and a redesigned announcement drawer.
- `npm test` runs the full no-database test set, including new survey anonymity and section-guard tests.

### Changed
- Enterprise visual style: flat brand surfaces, no decorative gradients, blobs or noise texture; calmer shadows.
- Admin panel code is lazy-loaded; the login/portal bundle shrank from ~793 kB to ~425 kB.
- Admins land on `/admin/dashboard` after login; legacy `/admin/dashboard?tab=` links still work.
- Docker: production-only dependencies, non-root runtime via `setpriv` + `tini`, dropped capabilities, `no-new-privileges`, memory/CPU/PID limits, log rotation, configurable MongoDB cache and pool size, gzip/keepalive/HTTP2/HSTS in Nginx.

### Security
- Survey answers store no user, department, IP or precise time and use random ids; duplicate voting is prevented with a separate HMAC receipt that cannot be joined to the answers.
- Upgrade `multer` 1.4.5-lts → 2.5.0 to fix denial-of-service issues in multipart handling (CVE-2025-47935, CVE-2025-47944; CVSS 7.5 High). Upload limits and error codes are unchanged.
- `npm audit`: 0 known vulnerabilities (backend and frontend) at release time.


## [1.10.16] - 2026-11-16

### Fixed
- Check Nginx redirects and static assets while the application is stopped during update step 11; verify dynamic theme CSS only after the application restarts.
- Report a single HTTP status code when a dynamic asset returns an error, instead of concatenating `000` to it.

## [1.10.15] - 2026-11-16

### Fixed
- Require successful HTTPS, asset, and login checks before an update is marked complete; restore the previous Nginx site on rollback.
- Probe the configured domain instead of the server IP after canonical redirects are enabled.
- Restrict the destructive backup round-trip script to an explicitly authorized local `*_test` database.
- Add an isolated HTTP smoke test for login CSP and admin API protection while MongoDB is unavailable.

## [1.10.14] - 2026-11-16

### Security
- Redirect HTTP and mismatched HTTPS hosts to a fixed canonical origin instead of trusting the request Host header.
- Select a domain only when the installed certificate covers it; keep IP fallback when no valid domain certificate is present.
- Rebuild Nginx configuration after certificate uploads and stop executing app-writable scripts as root during TLS repair.
- Verify canonical redirect targets, hide the Nginx version, and preserve security headers on static assets.

## [1.10.13] - 2026-11-16

### Security
- Bind the Node API to loopback by default and reject public bind addresses in production.
- Escape the legacy login/admin base URL HTML attribute and restrict inline JavaScript on SPA pages with a stronger CSP.
- Add systemd kernel/device/capability restrictions and audit listening ports plus UFW state during install verification.

## [1.10.12] - 2026-11-16

### Fixed
- Stop the application before taking a database backup and restart it if backup creation fails.
- Refuse updates without a verified backup or readable pre-update counts; fail the update when post-update counts fall or cannot be read.
- Skip automatic database recovery and Docker migration during normal updates so older data cannot overwrite the current database.
- Preserve all existing backups when disk space is low and after a successful update.

## [1.10.11] - 2026-11-16

### Security
- Require TLS for every non-loopback MongoDB connection, including multi-host seed lists, and use direct connections for plaintext loopback access.
- Move the SSL sudo helper and sourced deployment libraries to a root-owned directory; remove the legacy app-writable sudo rule before an update can fail.
- Refuse unauthenticated MongoDB recovery unless it is explicitly bound to loopback, restore its prior configuration on restart failure, and keep data directories private.
- Check authentication, network listeners, transport encryption, storage encryption, and privileged helper permissions during post-install verification.
- Avoid printing MongoDB credentials from the admin repair script.

## [1.10.10] - 2026-11-16

### Documentation
- Add EMAD PEYRAVI comments to the main backend, frontend, database, reporting, guest access, installation, and update entry points.

## [1.10.9] - 2026-11-16

### Fixed
- Keep the guest access dialog open while refreshing the guest list, so newly created login links and QR codes remain visible and copyable.
- Prevent duplicate captcha requests during React effect replay, avoiding mismatched guest login challenges.
- Show a clear error if QR generation fails and keep QR downloads available until the browser starts them.

## [1.10.8] - 2026-11-16

### Fixed
- Serve logo images before security middleware so the logo and favicon load on login and admin pages.
- Show inactive weeks in report selection and deny active-week report requests, including direct API and PDF requests.
- Exclude active-week dates and orders from monthly reports and their available-month list.

## [1.10.7] - 2026-11-15

### Fixed
- Bound the MongoDB apt metadata refresh in update step 3 to 120 seconds and show repository progress instead of waiting silently.
- Continue the application update with a clear warning if apt metadata cannot be refreshed; stop safely if a MongoDB package upgrade itself fails or times out.
- Add a regression test for metadata timeout, successful patch upgrade, and package-upgrade failure.

## [1.10.6] - 2026-11-15

### Security
- Replace inline user-table event handlers with data attributes and delegated click handlers so LDAP identifiers cannot enter executable JavaScript.
- Trust forwarded request headers only from configured proxy addresses, protecting direct-port installations from spoofed proxy headers.
- Add regression tests for malicious LDAP identifiers and proxy trust behavior.

## [1.10.5] - 2026-11-15

### Security
- Reject MongoDB operator, dotted, and prototype keys in request bodies and query parameters instead of silently removing them.
- Require a string for guest password updates, preventing object input from being coerced into a password.
- Render dynamic error and finance popup text as text in legacy and React interfaces, and escape report error messages before inserting HTML.
- Add regression tests for NoSQL injection payloads and embedded bootstrap JSON.

## [1.10.4] - 2026-11-15

### Fixed
- Show a copyable, same-origin guest login link immediately after creation and generate its QR code in the browser.
- Reuse a single magic-link login request during React StrictMode effect replay.
- Accept Persian and Arabic digits in guest login CAPTCHA and retain the password when only the CAPTCHA is wrong.
- Fall back to standard selection copying when the Clipboard API is unavailable or denied.

## [1.10.3] - 2026-11-15

### Security
- Build absolute guest, payment callback, and login links only from the configured public URL or explicitly allowed origins, preventing Host header poisoning.
- Refuse to create absolute links in production when no public URL is configured.

## [1.10.2] - 2026-11-15

### Fixed
- Require pending-order approval only for reports that include active weeks. Inactive week reports remain accessible even while other weeks have pending orders.
- Keep week and month selectors available while a selected report is gated, including in the legacy admin view.
- Apply the same scoped access rule to report APIs and PDF downloads.

## [1.10.1] - 2026-11-15

### Changed
- Replaced the previous bowl icon across the app and favicon with the supplied serving-cloche mark, recolored for the navy interface.
- Update script now checks the configured MongoDB repository for server security patches after its data backup and applies available patch updates.

### Security
- Updated Mongoose and affected backend and frontend dependencies; both npm audit reports now show zero known vulnerabilities.

## [1.10.0] - 2026-10-15

### Added
- Online payments (opt-in, admin «پرداخت‌ها» tab): card-to-card with receipt upload and admin approval, Bale, and Zarinpal/Zibal gateways, for the cart, weekly or monthly statements. Paid orders are confirmed automatically and can't be cancelled.
- Guest portal at `/guest`: login with guest code, password and captcha, or a single-use direct link valid for 30 or 60 minutes.
- Discount codes (Finance tab): percent or fixed amount, for everyone, a department or one person, with expiry and usage limits.
- Responsive layout for phones and tablets across the user portal and admin panel.
- Admins and superadmins can book meals by hand for a user's week from the Users tab (calendar button): pick the week, fill the days the user left empty, or cancel a booking. Admin-placed orders are confirmed immediately, follow the same capacity and one-meal-per-category-per-day rules, and show a «ثبت مدیر» badge in the user's portal. Not available while cart payment (pay right after booking) is on.
- The guest weekly-booking drawer now shares this component and handles several meal categories per day.
- Safe server updates: `update.sh` now builds the new version in a temp dir first, takes a full backup before changing anything (MongoDB dump, payment receipts, uploads, certificates, `.env`, code snapshot in `/var/backups/foodmood/`), rolls back to the previous code automatically if the new version fails, and compares record counts before and after. New commands: `--list-backups`, `--rollback`, `--restore-db [DIR] --yes`.

### Fixed
- Updates no longer delete card-payment receipt images (`backend/storage/` was not protected from `rsync --delete`).
- Automatic data recovery no longer restores an old backup over the live database when it merely failed to count users (a mongosh/auth hiccup was treated as an empty database). It now takes a safety dump before any restore.

## [1.9.45] - 2026-09-05

### Added
- Separate order registration and delivery dates in the admin orders table, using the daily menu for delivery dates.

## [1.9.44] - 2026-09-05

### Fixed
- Read report month counts from current order statuses without the 90-second process cache.
- Reload reports on tab selection and window return, discard outdated responses, and refresh report access after admin cancellation.
- Defensively exclude non-confirmed orders before report totals and add regression coverage for admin cancellation in active and inactive weeks.

## [1.9.43] - 2026-09-05

### Fixed
- Stop automatically converting pending orders to confirmed after the cancel window; reports now only include orders explicitly confirmed by admins going forward.
- Show pending admin orders as waiting for confirmation instead of cancelable.

## [1.9.42] - 2026-09-05

### Fixed
- Refresh cached CSRF tokens after login and retry CSRF-expired SPA requests once automatically, so users no longer need to refresh the page after signing in.

## [1.9.41] - 2026-09-05

### Fixed
- Reports, finance statements, and user statements now include only confirmed orders; cancelled and other non-confirmed statuses are excluded.

## [1.9.16] - 2026-07-26

### Fixed
- Console CSP errors: firewtwall was overwriting Helmet CSP with `default-src 'self'` only — blocked React inline styles and `data:` SVG images; WAF security-headers now deferred to Helmet
- Helmet CSP: explicit `style-src` / `style-src-attr` / `img-src data: blob:` for SPA
- Security: WAF no longer trusts arbitrary `sid` cookies (path-only app-surface trust)
- Security: superadmin health-gate requires valid JWT, not forged role cookie alone; timing-safe role HMAC verify
- Security: password field hidden by default on login
- WAF panel toggle: DB setting wins over env (toggle in Super→Security works again)
- Admin bootstrap: do not retry FORBIDDEN_ROLE as session race
- Root redirect: navigate once via useEffect (avoid render-time replace loops)
- WAF stays off the hot path for `/api` and `/admin` so it does not slow the panel

## [1.9.15] - 2026-07-26

### Fixed
- WAF no longer blocks admin panel navigation: trust entire app surface (`/api`, `/admin`, `/user`, static, session cookies) before firewtwall runs
- Soften entropy/heuristic/mutation/rhythm; tarpit off by default; higher rate ceilings
- Default WAF off (`WAF_ENABLED=false` on update + `appsettings.wafEnabled` default false) until superadmin enables it intentionally

## [1.9.14] - 2026-07-26

### Fixed
- Reports tab load: months list no longer scans/populates entire Orders collection; cached 90s
- Report queries use lean + status filter + dailyMenuId indexes; skip blocking finalize; omit raw orders from JSON
- Supplier report uses slim `prep` mode (no users/LDAP scaffolding)
- Frontend loads months only when opening monthly tab so weekly reports appear immediately

### Added
- Order indexes: `orderDate`, `menuItemId`, `status+orderDate`, `dailyMenuId+status`

## [1.9.13] - 2026-07-26

### Fixed
- Admin settings/data APIs under `/api/admin/*` were still scanned by WAF → «درخواست مجاز نیست» and saves did nothing; entire `/api/` is now trusted (app auth/CSRF/rate-limit remain)
- Clearer FORBIDDEN_ROLE message includes current role vs required role

### Added
- `deploy/emergency-unlock.sh` — turn WAF off, reset superadmin, print DB counts

## [1.9.12] - 2026-07-26

### Fixed
- «درخواست مجاز نیست» on login/admin: WAF now trusts `/api/auth/*` and `/api/app/*`; softer rate/burst defaults
- Root URL (`/`) always redirects to `/login` (SPA static no longer captures index)
- Logout works via server GET `/logout` (clears session cookies) instead of fragile SPA POST

## [1.9.11] - 2026-07-26

### Added
- App version persisted in MongoDB (`appsettings.appVersion`) on every boot and shown on login/admin from DB
- `deploy/import-json.sh` to restore mongoexport JSON folders; `restore-data.sh --from-json`
- Update summary prints DB version and user/order counts for empty-DB diagnosis

### Fixed
- Version badge now shows full semver (e.g. ۱.۹.۱۱) instead of only major «۱»
- SPA still injects version into HTML when DB is empty/unavailable

## [1.9.10] - 2026-07-25

### Fixed
- Admin panel no longer force-logouts on bootstrap race after login; shows clear error and retry path instead

## [1.9.9] - 2026-07-25

### Fixed
- Logout always succeeds (CSRF exempt, never throws); admin panel waits for bootstrap before mounting tabs to stop spam «دسترسی غیرمجاز»

## [1.9.8] - 2026-07-25

### Fixed
- “دسترسی غیرمجاز” after promote: authorize with DB role, case-insensitive roles, auto-issue missing superadmin 2FA token, redirect non-admin away from `/admin`

## [1.9.7] - 2026-07-25

### Added
- One-shot update auto-recovery: copy `food_reservation`→`food_ordering`, restore newest backup if empty, create/promote superadmin automatically and print credentials

## [1.9.6] - 2026-07-25

### Fixed
- Docker-exit dump/restore used wrong DB name `food_reservation` instead of `food_ordering` (data appeared “lost”)
- `reset-credentials` now promotes existing `admin` → `superadmin` (no more stuck plain admin)

### Added
- `deploy/restore-data.sh` to scan backups and restore into `food_ordering`

## [1.9.5] - 2026-07-25

### Fixed
- Blank white login page: serve Vite `/assets` before WAF (JS/CSS were blocked so the username form never mounted)

## [1.9.4] - 2026-07-25

### Fixed
- Diagnose superadmin query: require `./backend/src/models/User` (was broken MODULE_NOT_FOUND)
- Site HTTPS probe no longer reports `000000` when curl `-f` fails

## [1.9.3] - 2026-07-25

### Fixed
- Login / DB access after Docker exit: normalize `MONGODB_URI` host to `127.0.0.1`, recreate missing superadmin on reset, bypass WAF for SPA shells (`/login`, `/admin/*`), surface real API error messages on login

## [1.9.2] - 2026-07-25

### Changed
- `update.sh` console UI: English-only, numbered steps, banner / success card

## [1.9.1] - 2026-07-25

### Fixed
- WAF blocking all page loads after Docker→bare-metal: ensure loopback is always in `TRUSTED_PROXIES` / `WAF_TRUSTED_PROXIES` so nginx client IPs are not collapsed to `127.0.0.1`

## [1.9.0] - 2026-07-24

### Removed
- Docker / Compose deployment path (`Dockerfile`, `docker-compose.yml`, `docker/`, `deploy/lib-docker.sh`)
- Docker-related npm scripts and docs

### Changed
- `update.sh` is bare-metal only (systemd + host MongoDB + Nginx)
- Servers still on Docker are migrated off automatically on update (mongo dump → host mongod, compose down, nginx → `:3000`)

## [1.8.0] - 2026-07-17

### Added
- Docker as default update path (`update.sh`) with data-preserving migration from bare metal
- Built-in WAF (`firewtwall`) with safe client errors and ObjectId compatibility for Mongo IDs
- Admin React panels for foods/users/orders/reports and superadmin security/settings/backup

### Fixed
- Admin edit/delete actions failing when WAF scrubbed `weekId` / ObjectIds from requests
- SweetAlert confirm dialogs not receiving clicks in admin panel
- Stable admin sidebar layout (no remount jump between tabs)

### Changed
- `update.sh` defaults to Docker (`--bare-metal` for emergency only)
- SPA admin shell uses nested routes with shared `AdminLayout`

## [1.2.2] - 2026-07-13

### Added
- Reports section locked until all pending orders are confirmed (admin + superadmin)
- `GET /api/admin/reports/access` status endpoint
- `npm run stop` / `npm run restart` scripts for clean server reload on Windows/Linux

### Fixed
- Reports gate now enforced server-side on page load (not only client API)
- Superadmin no longer bypasses pending-order gate
- Confirm button approves all pending orders (`scope: all`)

## [1.2.1] - 2026-07-13

### Fixed
- PDF weekly/monthly download: missing `nextReportNumber` import caused 503 errors
- API errors no longer masked as generic outage message (except real DB failures)
- Health gate auto-recovers when MongoDB reconnects but stale unhealthy flag remains
- User portal reservation toast notifications (native toast instead of broken SweetAlert)
- PDF client validates response content-type before download

### Changed
- Clearer PDF/Chromium error messages in admin panel

## [1.2.0] - 2026-07-13

### Added
- Encrypted announcements: admin CRUD, department/all targeting, user bottom-sheet UI
- DB outage page, structured system logs, `foodmood` systemd unit
- Hashed session tokens with rotation on login/logout
- Persian Jalali datepicker for announcement expiry (admin)
- **LDAP production guide:** [docs/LDAP-PRODUCTION.md](./docs/LDAP-PRODUCTION.md) (certificates, `.env`, troubleshooting)
- `ANNOUNCEMENT_ENCRYPTION_KEY` in installer `.env` and LDAP placeholders in install script

### Changed
- Admin theme (burgundy), public URL setting, login/session fixes, table footers
- Installer creates `/opt/food/certs/`, documents `foodmood` systemd unit consistently
- LDAP admin save validation fixed (`ldapConfig` mapping)

### Fixed
- Login password field RTL layout; `/login?expired=1` redirect loop
- Self-admin deactivation guard; monthly report empty state

### Removed
- Local-only `START-MONGODB.bat` and `seed.js` from repository

## [1.1.0] - 2026-07-12

### Added
- Automated Linux installer with FoodMood banner, UFW firewall, and base hardening
- Off-server credential acknowledgement during install (no secrets file on disk)
- Domain and SSL certificate configuration (Let's Encrypt or custom paths)
- Security fixes: superadmin 2FA lockout, password policy on admin user APIs
- Deployment tooling: `bootstrap.sh`, `make-package.sh`, `update.sh`, `release.sh`

### Changed
- Install output uses `INSTALL_INFO.txt` instead of `CREDENTIALS.txt`

## [1.0.0] - 2026-07-12

### Added
- Initial FoodMood release: food ordering system with security hardening
- MongoDB session store, LDAP auth, backup encryption, admin panel

[Unreleased]: https://github.com/5emad/FoodMood/compare/v1.2.2...main
[1.2.2]: https://github.com/5emad/FoodMood/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/5emad/FoodMood/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/5emad/FoodMood/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/5emad/FoodMood/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/5emad/FoodMood/releases/tag/v1.0.0
