import { useEffect, useMemo, useState } from 'react';
import ModalPortal from './ModalPortal';
import { faDigits, jdate } from '../utils/format';

const SEEN_KEY = 'fm-ann-seen';
const PRIORITY = {
  urgent: { label: 'فوری', icon: 'fa-triangle-exclamation', rank: 0 },
  important: { label: 'مهم', icon: 'fa-star', rank: 1 },
  info: { label: 'اطلاع‌رسانی', icon: 'fa-bullhorn', rank: 2 },
};

function readSeen() {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch { return new Set(); }
}
function writeSeen(set) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-200))); } catch { /* ignore */ }
}

function relTime(value) {
  if (!value) return '';
  const diff = Date.now() - new Date(value).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return 'هم‌اکنون';
  if (min < 60) return `${faDigits(min)} دقیقه پیش`;
  const h = Math.round(min / 60);
  if (h < 24) return `${faDigits(h)} ساعت پیش`;
  const d = Math.round(h / 24);
  if (d < 7) return `${faDigits(d)} روز پیش`;
  return jdate(value);
}

const prio = (a) => PRIORITY[a.priority] || PRIORITY.info;

/** Topbar bell + unread badge, slide-in notification for new items, and the announcement drawer. */
export default function AnnouncementCenter({ items = [] }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(readSeen);
  const [toastItem, setToastItem] = useState(null);

  const sorted = useMemo(
    () => [...items].sort((a, b) => prio(a).rank - prio(b).rank || new Date(b.createdAt) - new Date(a.createdAt)),
    [items],
  );
  const unread = sorted.filter((a) => !seen.has(a._id));

  // Show the most important unseen announcement once per session as a notification.
  useEffect(() => {
    if (!unread.length) return undefined;
    let shown = '';
    try { shown = sessionStorage.getItem('fm-ann-toast') || ''; } catch { /* ignore */ }
    const first = unread[0];
    if (shown === first._id) return undefined;
    const t = setTimeout(() => {
      setToastItem(first);
      try { sessionStorage.setItem('fm-ann-toast', first._id); } catch { /* ignore */ }
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  useEffect(() => {
    if (!toastItem || toastItem.priority === 'urgent') return undefined;
    const t = setTimeout(() => setToastItem(null), 9000);
    return () => clearTimeout(t);
  }, [toastItem]);

  useEffect(() => {
    document.body.classList.toggle('ann-drawer-open', open);
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('ann-drawer-open'); };
  }, [open]);

  function markAll() {
    const next = new Set(seen);
    sorted.forEach((a) => next.add(a._id));
    setSeen(next);
    writeSeen(next);
  }

  function openDrawer() {
    setToastItem(null);
    setOpen(true);
  }

  function closeDrawer() {
    setOpen(false);
    markAll();
  }

  if (!items.length) return null;

  return (
    <>
      <button type="button" className={`ann-bell${unread.length ? ' has-unread' : ''}`} onClick={openDrawer} aria-label={`اطلاعیه‌ها${unread.length ? ` — ${unread.length} خوانده‌نشده` : ''}`}>
        <i className="fas fa-bell" aria-hidden="true" />
        {unread.length > 0 && <span className="ann-bell-count">{faDigits(unread.length)}</span>}
      </button>

      {toastItem && !open && (
        <ModalPortal>
          <div className={`ann-toast ann-toast--${toastItem.priority || 'info'}`} role="status" aria-live="polite">
            <div className="ann-toast-ico"><i className={`fas ${prio(toastItem).icon}`} /></div>
            <div className="ann-toast-body">
              <div className="ann-toast-kicker">{prio(toastItem).label} · اطلاعیه جدید{unread.length > 1 ? ` (${faDigits(unread.length)})` : ''}</div>
              <strong>{toastItem.title}</strong>
              <p>{toastItem.body.length > 110 ? `${toastItem.body.slice(0, 110)}…` : toastItem.body}</p>
              <div className="ann-toast-actions">
                <button type="button" className="ann-toast-btn" onClick={openDrawer}>مشاهده</button>
                <button type="button" className="ann-toast-btn ann-toast-btn--ghost" onClick={() => setToastItem(null)}>بعداً</button>
              </div>
            </div>
            <button type="button" className="ann-toast-x" onClick={() => setToastItem(null)} aria-label="بستن"><i className="fas fa-xmark" /></button>
            {toastItem.priority !== 'urgent' && <span className="ann-toast-timer" />}
          </div>
        </ModalPortal>
      )}

      {open && (
        <ModalPortal>
          <div className="ann2-root">
            <div className="ann2-overlay" onClick={closeDrawer} />
            <aside className="ann2-drawer" role="dialog" aria-modal="true" aria-label="اطلاعیه‌ها">
              <header className="ann2-head">
                <div>
                  <div className="ann2-title"><i className="fas fa-bell" /> اطلاعیه‌ها</div>
                  <div className="ann2-sub">{unread.length ? `${faDigits(unread.length)} مورد خوانده‌نشده` : 'همه اطلاعیه‌ها خوانده شده‌اند'}</div>
                </div>
                <div className="ann2-head-actions">
                  {unread.length > 0 && <button type="button" className="ann2-link" onClick={markAll}>خواندن همه</button>}
                  <button type="button" className="ann2-close" onClick={closeDrawer} aria-label="بستن"><i className="fas fa-xmark" /></button>
                </div>
              </header>
              <div className="ann2-list">
                {sorted.map((a) => {
                  const p = prio(a);
                  const isNew = !seen.has(a._id);
                  return (
                    <article key={a._id} className={`ann2-card ann2-card--${a.priority || 'info'}${isNew ? ' is-new' : ''}`}>
                      <div className="ann2-card-ico"><i className={`fas ${p.icon}`} /></div>
                      <div className="ann2-card-main">
                        <div className="ann2-card-meta">
                          <span className={`ann-pill ann-pill--${a.priority || 'info'}`}>{p.label}</span>
                          {isNew && <span className="ann2-new">جدید</span>}
                          <time>{relTime(a.createdAt)}</time>
                        </div>
                        <h3 className="ann2-card-title">{a.title}</h3>
                        <p className="ann2-card-body">{a.body}</p>
                        {a.jalaliExpiresAt && <div className="ann2-card-foot"><i className="far fa-clock" /> معتبر تا {a.jalaliExpiresAt}</div>}
                      </div>
                    </article>
                  );
                })}
              </div>
            </aside>
          </div>
        </ModalPortal>
      )}
    </>
  );
}
