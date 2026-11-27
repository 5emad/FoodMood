import { useEffect, useState } from 'react';
import { api } from '../../../api/client';
import { useToast } from '../../ToastProvider';
import SectionHeader from '../shared/SectionHeader';
import AdminSpinner from '../shared/AdminSpinner';

/** Superadmin: restrict each admin to selected panel sections (least privilege). */
export default function AdminAccessPanel() {
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState('');

  async function load() {
    const res = await api('/api/admin/access');
    if (res.success) {
      setData(res.data);
      setDrafts(Object.fromEntries(res.data.admins.map((a) => [a.id, a.permissions ? new Set(a.permissions) : null])));
    } else {
      setData({ error: res.message || 'دسترسی ندارید' });
    }
  }
  useEffect(() => { load(); }, []);

  if (!data) return <AdminSpinner />;
  if (data.error) return <div className="card"><div className="card-body">{data.error}</div></div>;

  function toggle(id, key) {
    setDrafts((d) => {
      const cur = d[id] ? new Set(d[id]) : new Set(data.sections.map((s) => s.key));
      if (cur.has(key)) cur.delete(key); else cur.add(key);
      return { ...d, [id]: cur };
    });
  }

  async function save(admin, full = false) {
    setSaving(admin.id);
    const set = drafts[admin.id];
    const isFull = full || !set || set.size === data.sections.length;
    const res = await api(`/api/admin/access/${encodeURIComponent(admin.id)}`, {
      method: 'PUT',
      body: JSON.stringify(isFull ? { full: true } : { permissions: [...set] }),
    });
    setSaving('');
    if (res.success) { toast(res.message || 'ذخیره شد'); load(); } else toast(res.message || 'خطا', 'error');
  }

  return (
    <section className="tab-pane active">
      <SectionHeader title="دسترسی مدیران" sub="اصل حداقل دسترسی: هر مدیر فقط بخش‌های لازم را ببیند. سوپر ادمین همیشه دسترسی کامل دارد." />
      {!data.admins.length ? (
        <div className="card"><div className="card-body text-muted">هیچ حساب «مدیر» ثبت نشده است.</div></div>
      ) : (
        <div className="acc-grid">
          {data.admins.map((a) => {
            const set = drafts[a.id];
            const full = !set || set.size === data.sections.length;
            return (
              <article key={a.id} className="card acc-card">
                <header className="acc-head">
                  <div className="acc-avatar">{(a.fullName || a.username).trim().charAt(0)}</div>
                  <div className="acc-who">
                    <strong>{a.fullName || a.username}</strong>
                    <span dir="ltr">@{a.username} · {a.source === 'ldap' ? 'AD' : 'محلی'}</span>
                  </div>
                  <span className={`badge badge-${full ? 'success' : 'warning'}`}>{full ? 'دسترسی کامل' : `${set.size} بخش`}</span>
                </header>
                <div className="acc-chips">
                  {data.sections.map((s) => {
                    const on = !set || set.has(s.key);
                    return (
                      <button key={s.key} type="button" className={`acc-chip${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggle(a.id, s.key)}>
                        <i className={`fas ${on ? 'fa-check' : 'fa-minus'}`} /> {s.label}
                      </button>
                    );
                  })}
                </div>
                <footer className="acc-foot">
                  <button type="button" className="btn btn-primary btn-sm" disabled={saving === a.id || (set && !set.size)} onClick={() => save(a)}>
                    <i className="fas fa-save" /> ذخیره
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={saving === a.id} onClick={() => save(a, true)}>دسترسی کامل</button>
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
