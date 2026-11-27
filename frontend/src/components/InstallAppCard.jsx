import { useState } from 'react';
import { platformInfo, promptInstall, useInstallState } from '../lib/pwa';
import ModalPortal from './ModalPortal';

const DISMISS_KEY = 'fm-install-dismissed-until';

function readBoot() {
  try {
    return JSON.parse(document.getElementById('app-bootstrap-data')?.textContent || '{}');
  } catch {
    return {};
  }
}

/**
 * Login-page suggestion to install the Android app.
 * The Android app is the PWA itself: Chrome installs it as a WebAPK (real app icon,
 * full screen, offline shell). If the admin publishes a TWA .apk, a direct download is offered too.
 */
export default function InstallAppCard({ brand }) {
  const { canPrompt, installed } = useInstallState();
  const [help, setHelp] = useState(false);
  const [hidden, setHidden] = useState(() => {
    try { return Number(localStorage.getItem(DISMISS_KEY) || 0) > Date.now(); } catch { return false; }
  });
  const [apkUrl] = useState(() => readBoot().settings?.androidApkUrl || '');
  const { android, ios } = platformInfo();

  if (installed || hidden) return null;

  function dismiss() {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now() + 14 * 864e5)); } catch { /* ignore */ }
    setHidden(true);
  }

  async function install() {
    if (canPrompt) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') setHidden(true);
      return;
    }
    setHelp(true);
  }

  return (
    <>
      <aside className="fm-install-card" aria-label="نصب نسخه اندروید">
        <div className="fm-install-ico" aria-hidden="true"><i className="fab fa-android" /></div>
        <div className="fm-install-copy">
          <strong>نسخه اندروید {brand || 'سامانه تغذیه'}</strong>
          <span>رزرو سریع‌تر، آیکن روی صفحه اصلی و اجرای تمام‌صفحه</span>
        </div>
        <div className="fm-install-actions">
          <button type="button" className="fm-install-btn" onClick={install}>
            <i className="fas fa-download" aria-hidden="true" /> {canPrompt ? 'نصب برنامه' : 'دریافت برنامه'}
          </button>
          <button type="button" className="fm-install-x" onClick={dismiss} aria-label="بعداً" title="بعداً">
            <i className="fas fa-xmark" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {help && (
        <ModalPortal>
          <div className="fm-sheet-root" role="dialog" aria-modal="true" aria-label="راهنمای نصب">
            <div className="fm-sheet-overlay" onClick={() => setHelp(false)} />
            <div className="fm-sheet">
              <div className="fm-sheet-head">
                <strong><i className="fab fa-android" /> نصب نسخه موبایل</strong>
                <button type="button" className="fm-sheet-close" onClick={() => setHelp(false)} aria-label="بستن"><i className="fas fa-xmark" /></button>
              </div>
              {apkUrl && (
                <a className="fm-install-btn fm-install-btn--block" href={apkUrl} rel="noopener" download>
                  <i className="fas fa-file-arrow-down" /> دانلود مستقیم فایل APK
                </a>
              )}
              <ol className="fm-sheet-steps">
                {ios ? (
                  <>
                    <li>این صفحه را در <b>Safari</b> باز کنید.</li>
                    <li>دکمه <b>اشتراک‌گذاری</b> <i className="fas fa-arrow-up-from-bracket" /> را بزنید.</li>
                    <li>گزینه <b>Add to Home Screen</b> را انتخاب کنید.</li>
                  </>
                ) : (
                  <>
                    <li>این صفحه را در <b>Google Chrome</b>{android ? '' : ' یا Edge'} باز کنید.</li>
                    <li>از منوی <b>⋮</b> گزینه <b>نصب برنامه</b> یا <b>Add to Home screen</b> را بزنید.</li>
                    <li>آیکن سامانه روی صفحه اصلی گوشی اضافه می‌شود و مانند یک برنامه اجرا می‌شود.</li>
                  </>
                )}
              </ol>
              <p className="fm-sheet-note">نصب فقط روی آدرس امن (HTTPS) سامانه فعال است.</p>
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  );
}
