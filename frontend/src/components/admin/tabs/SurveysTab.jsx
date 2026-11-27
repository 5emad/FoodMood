import { useEffect, useState } from 'react';
import { api } from '../../../api/client';
import { useToast } from '../../ToastProvider';
import { confirmAction } from '../../../hooks/useConfirm';
import SectionHeader from '../shared/SectionHeader';
import AdminSpinner from '../shared/AdminSpinner';
import { BarList, Donut } from '../../charts/SmoothChart';
import { faDigits, jdate } from '../../../utils/format';

const PERIOD = { weekly: 'هفتگی', monthly: 'ماهانه', once: 'یک‌باره' };
const KIND = { food: 'امتیاز غذا', general: 'پرسش‌های عمومی' };
const QTYPE = { rating4: 'چهارگزینه‌ای (ضعیف تا عالی)', choice: 'چندگزینه‌ای', text: 'پاسخ کوتاه' };
const SAT = [
  { label: 'ضعیف', color: '#E0554F' },
  { label: 'متوسط', color: '#D9922E' },
  { label: 'خوب', color: '#3B6FD8' },
  { label: 'عالی', color: '#12A36E' },
];
const EMPTY = { id: '', title: '', description: '', kind: 'general', period: 'weekly', isActive: true, includeGuests: false, maxFoods: 6, audience: 'all', departmentIds: [], questions: [{ text: '', type: 'rating4', options: [], required: false }] };

function ScoreBar({ dist = [0, 0, 0, 0] }) {
  const total = dist.reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="svr-stack" aria-hidden="true">
      {dist.map((v, i) => (v ? <span key={SAT[i].label} style={{ width: `${(v / total) * 100}%`, background: SAT[i].color }} title={`${SAT[i].label}: ${v}`} /> : null))}
    </div>
  );
}

function Results({ survey, onClose }) {
  const [cycle, setCycle] = useState('');
  const [data, setData] = useState(null);
  useEffect(() => {
    setData(null);
    api(`/api/admin/surveys/${survey._id}/results${cycle ? `?cycle=${encodeURIComponent(cycle)}` : ''}`).then((r) => setData(r.success ? r.data : { error: r.message }));
  }, [survey._id, cycle]);

  return (
    <div className="card svr">
      <div className="card-header">
        <div className="card-title"><i className="fas fa-chart-pie" style={{ marginLeft: 8, color: 'var(--primary)' }} />نتایج: {survey.title}</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {data?.cycles?.length > 0 && (
            <select className="form-control form-control-sm" value={cycle} onChange={(e) => setCycle(e.target.value)} style={{ width: 'auto' }}>
              <option value="">همه دوره‌ها</option>
              {data.cycles.map((c) => <option key={c.key} value={c.key}>{c.label} ({faDigits(c.count)})</option>)}
            </select>
          )}
          <button type="button" className="btn-icon" onClick={onClose} aria-label="بستن"><i className="fas fa-times" /></button>
        </div>
      </div>
      <div className="card-body">
        {!data ? <AdminSpinner /> : data.error ? <div className="text-muted">{data.error}</div> : (
          <>
            <div className="svr-privacy"><i className="fas fa-user-secret" /> پاسخ‌ها بدون نام، واحد، IP و زمان دقیق ذخیره می‌شوند و فقط به‌صورت تجمیعی نمایش داده می‌شوند.</div>
            <div className="svr-totals">
              <div><b>{faDigits(data.totals.responses)}</b><span>پاسخ ثبت‌شده</span></div>
              <div><b>{faDigits(data.totals.skipped)}</b><span>انصراف از شرکت</span></div>
              <div><b>{data.totals.responses + data.totals.skipped ? `${faDigits(Math.round((data.totals.responses / (data.totals.responses + data.totals.skipped)) * 100))}٪` : '—'}</b><span>نرخ مشارکت</span></div>
            </div>

            {data.foods.length > 0 && (
              <div className="svr-block">
                <h4>امتیاز غذاها</h4>
                <table className="table svr-table">
                  <thead><tr><th>غذا</th><th>میانگین (از ۴)</th><th>توزیع</th><th>تعداد رأی</th></tr></thead>
                  <tbody>
                    {data.foods.map((f) => (
                      <tr key={f.foodId}>
                        <td style={{ fontWeight: 700 }}>{f.name}</td>
                        <td><span className={`svr-avg svr-avg--${Math.max(1, Math.min(4, Math.round(f.average)))}`}>{faDigits(f.average)}</span></td>
                        <td style={{ minWidth: 160 }}><ScoreBar dist={f.distribution} /></td>
                        <td>{faDigits(f.count)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {data.questions.map((q) => (
              <div key={q._id} className="svr-block">
                <h4>{q.text} <small>({faDigits(q.count)} پاسخ)</small></h4>
                {q.type === 'rating4' && (
                  <div className="svr-q">
                    <Donut size={130} parts={q.distribution.map((d, i) => ({ label: d.label, value: d.count, color: SAT[i].color }))} center={q.average ? faDigits(Math.round(q.average * 100) / 100) : '—'} sub="از ۴" />
                  </div>
                )}
                {q.type === 'choice' && <BarList items={q.distribution.map((d) => ({ name: d.label, value: d.count }))} />}
                {q.type === 'text' && (
                  <ul className="svr-texts">{(q.samples || []).map((t, i) => <li key={i}>{t}</li>)}{!q.samples?.length && <li className="text-muted">پاسخی ثبت نشده</li>}</ul>
                )}
              </div>
            ))}

            {data.comments.length > 0 && (
              <div className="svr-block">
                <h4>پیشنهادها و توضیحات</h4>
                <ul className="svr-texts">{data.comments.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function SurveysTab() {
  const { toast } = useToast();
  const [items, setItems] = useState([]);
  const [depts, setDepts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null);
  const [viewing, setViewing] = useState(null);

  async function load() {
    setLoading(true);
    const [s, d] = await Promise.all([api('/api/admin/surveys'), api('/api/admin/departments')]);
    setItems(s.success ? s.data : []);
    setDepts(d.success ? d.data : []);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  function edit(s) {
    setViewing(null);
    setForm({
      id: s._id, title: s.title, description: s.description || '', kind: s.kind, period: s.period, isActive: s.isActive,
      includeGuests: !!s.includeGuests, maxFoods: s.maxFoods || 6, audience: s.audience || 'all',
      departmentIds: (s.departmentIds || []).map(String),
      questions: (s.questions || []).map((q) => ({ _id: q._id, text: q.text, type: q.type, options: q.options || [], required: !!q.required })),
    });
  }

  const setQ = (i, patch) => setForm((f) => ({ ...f, questions: f.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) }));

  async function save(e) {
    e.preventDefault();
    const payload = { ...form, questions: form.questions.filter((q) => q.text.trim()) };
    const res = form.id
      ? await api(`/api/admin/surveys/${form.id}`, { method: 'PUT', body: JSON.stringify(payload) })
      : await api('/api/admin/surveys', { method: 'POST', body: JSON.stringify(payload) });
    if (res.success) { toast('نظرسنجی ذخیره شد'); setForm(null); load(); } else toast(res.message || 'خطا در ذخیره', 'error');
  }

  async function toggle(s) {
    const res = await api(`/api/admin/surveys/${s._id}`, { method: 'PUT', body: JSON.stringify({ ...s, isActive: !s.isActive }) });
    if (res.success) load(); else toast(res.message || 'خطا', 'error');
  }

  async function remove(s) {
    if (!(await confirmAction({ title: 'حذف نظرسنجی و همه پاسخ‌های آن؟', confirmText: 'حذف', icon: 'warning' }))) return;
    const res = await api(`/api/admin/surveys/${s._id}`, { method: 'DELETE' });
    if (res.success) { toast('حذف شد'); if (viewing?._id === s._id) setViewing(null); load(); } else toast(res.message || 'خطا', 'error');
  }

  return (
    <section className="tab-pane active">
      <SectionHeader
        title="نظرسنجی‌ها"
        sub="اختیاری و ناشناس — کاربران بعد از ورود در چند ثانیه شرکت می‌کنند"
        actions={<button type="button" className="btn btn-primary btn-sm" onClick={() => { setViewing(null); setForm({ ...EMPTY, questions: [...EMPTY.questions] }); }}><i className="fas fa-plus" /> نظرسنجی جدید</button>}
      />

      {form && (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-header">
            <div className="card-title">{form.id ? 'ویرایش نظرسنجی' : 'نظرسنجی جدید'}</div>
            <button type="button" className="btn-icon" onClick={() => setForm(null)}><i className="fas fa-times" /></button>
          </div>
          <form className="card-body" onSubmit={save}>
            <div className="sv-form-grid">
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label">عنوان *</label>
                <input className="form-control" value={form.title} maxLength={120} required onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </div>
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label">توضیح کوتاه</label>
                <input className="form-control" value={form.description} maxLength={400} onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </div>
              <div className="form-group">
                <label className="form-label">نوع</label>
                <select className="form-control" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                  <option value="general">پرسش‌های عمومی</option>
                  <option value="food">امتیاز به غذاهای سفارش‌داده‌شده</option>
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">دوره تکرار</label>
                <select className="form-control" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })}>
                  <option value="weekly">هفتگی</option>
                  <option value="monthly">ماهانه</option>
                  <option value="once">یک‌باره</option>
                </select>
              </div>
              {form.kind === 'food' && (
                <div className="form-group">
                  <label className="form-label">حداکثر غذا در هر نظرسنجی</label>
                  <input type="number" min={1} max={12} className="form-control" value={form.maxFoods} onChange={(e) => setForm({ ...form, maxFoods: Number(e.target.value) })} />
                </div>
              )}
              <div className="form-group">
                <label className="form-label">مخاطب</label>
                <select className="form-control" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
                  <option value="all">همه کارکنان</option>
                  <option value="department">واحدهای مشخص</option>
                </select>
              </div>
              {form.audience === 'department' && (
                <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                  <label className="form-label">واحدها</label>
                  <select className="form-control" multiple size={4} value={form.departmentIds} onChange={(e) => setForm({ ...form, departmentIds: [...e.target.selectedOptions].map((o) => o.value) })}>
                    {depts.map((d) => <option key={d._id} value={String(d._id)}>{d.name}</option>)}
                  </select>
                </div>
              )}
              <label className="sv-check"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> فعال</label>
              <label className="sv-check"><input type="checkbox" checked={form.includeGuests} onChange={(e) => setForm({ ...form, includeGuests: e.target.checked })} /> نمایش به مهمان‌ها</label>
            </div>

            <div className="sv-q-editor">
              <div className="sv-q-editor-head">
                <strong>پرسش‌ها {form.kind === 'food' ? '(اختیاری — علاوه بر امتیاز غذاها)' : ''}</strong>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => setForm({ ...form, questions: [...form.questions, { text: '', type: 'rating4', options: [], required: false }] })}><i className="fas fa-plus" /> پرسش</button>
              </div>
              {form.questions.map((q, i) => (
                <div key={q._id || i} className="sv-q-row">
                  <input className="form-control" placeholder={`پرسش ${faDigits(i + 1)}`} value={q.text} maxLength={200} onChange={(e) => setQ(i, { text: e.target.value })} />
                  <select className="form-control" value={q.type} onChange={(e) => setQ(i, { type: e.target.value })}>
                    {Object.entries(QTYPE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                  {q.type === 'choice' && (
                    <input className="form-control" placeholder="گزینه‌ها با ، جدا شوند" value={q.options.join('، ')} onChange={(e) => setQ(i, { options: e.target.value.split(/[،,]/).map((s) => s.trim()) })} />
                  )}
                  <label className="sv-check"><input type="checkbox" checked={q.required} onChange={(e) => setQ(i, { required: e.target.checked })} /> الزامی</label>
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setForm({ ...form, questions: form.questions.filter((_, j) => j !== i) })} aria-label="حذف پرسش"><i className="fas fa-trash" /></button>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button className="btn btn-primary" type="submit"><i className="fas fa-save" /> ذخیره</button>
              <button className="btn btn-outline" type="button" onClick={() => setForm(null)}>انصراف</button>
            </div>
          </form>
        </div>
      )}

      {viewing && <Results survey={viewing} onClose={() => setViewing(null)} />}

      <div className="table-wrap">
        {loading ? <AdminSpinner /> : (
          <table className="table">
            <thead><tr><th>عنوان</th><th>نوع</th><th>دوره</th><th>پاسخ‌ها</th><th>وضعیت</th><th>ایجاد</th><th>عملیات</th></tr></thead>
            <tbody>
              {items.length ? items.map((s) => (
                <tr key={s._id}>
                  <td style={{ fontWeight: 700 }}>{s.title}</td>
                  <td><span className="badge badge-primary">{KIND[s.kind]}</span></td>
                  <td>{PERIOD[s.period]}</td>
                  <td>{faDigits(s.responseCount)}</td>
                  <td>
                    <button type="button" className={`badge badge-${s.isActive ? 'success' : 'gray'}`} style={{ border: 0, cursor: 'pointer' }} onClick={() => toggle(s)} title="تغییر وضعیت">
                      {s.isActive ? 'فعال' : 'غیرفعال'}
                    </button>
                  </td>
                  <td>{jdate(s.createdAt)}</td>
                  <td>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => { setForm(null); setViewing(s); }} title="نتایج"><i className="fas fa-chart-pie" /></button>
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => edit(s)} title="ویرایش"><i className="fas fa-edit" /></button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => remove(s)} title="حذف"><i className="fas fa-trash" /></button>
                    </div>
                  </td>
                </tr>
              )) : <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>نظرسنجی‌ای ثبت نشده</td></tr>}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
