import { useEffect, useState } from 'react';
import { api } from '../api/client';
import ModalPortal from './ModalPortal';
import { faDigits } from '../utils/format';

const LATER_KEY = 'fm-survey-later';
export const SCORES = [
  { value: 1, label: 'ضعیف', icon: 'fa-face-frown' },
  { value: 2, label: 'متوسط', icon: 'fa-face-meh' },
  { value: 3, label: 'خوب', icon: 'fa-face-smile' },
  { value: 4, label: 'عالی', icon: 'fa-face-grin-stars' },
];

function ScorePicker({ value, onChange, label }) {
  return (
    <div className="sv-scores" role="radiogroup" aria-label={label}>
      {SCORES.map((s) => (
        <button
          key={s.value}
          type="button"
          role="radio"
          aria-checked={value === s.value}
          className={`sv-score sv-score--${s.value}${value === s.value ? ' is-active' : ''}`}
          onClick={() => onChange(value === s.value ? null : s.value)}
        >
          <i className={`far ${s.icon}`} aria-hidden="true" />
          <span>{s.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Optional, anonymous survey sheet shown shortly after login.
 * «بعداً» hides it for this session; «شرکت نمی‌کنم» skips the current cycle.
 */
export default function SurveyPrompt({ disabled = false }) {
  const [queue, setQueue] = useState([]);
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState({});
  const [foods, setFoods] = useState({});
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (disabled) return undefined;
    let later = false;
    try { later = sessionStorage.getItem(LATER_KEY) === '1'; } catch { /* ignore */ }
    if (later) return undefined;
    let alive = true;
    const t = setTimeout(() => {
      api('/api/user/surveys/pending').then((res) => {
        if (!alive || !res?.success || !res.data?.length) return;
        setQueue(res.data);
        setOpen(true);
      }).catch(() => {});
    }, 1500);
    return () => { alive = false; clearTimeout(t); };
  }, [disabled]);

  useEffect(() => {
    document.body.classList.toggle('sv-open', open && queue.length > 0);
    return () => document.body.classList.remove('sv-open');
  }, [open, queue.length]);

  const survey = queue[0];
  if (!open || !survey) return null;

  function reset() {
    setAnswers({}); setFoods({}); setComment(''); setError(''); setDone(false);
  }

  function next() {
    const rest = queue.slice(1);
    setQueue(rest);
    reset();
    if (!rest.length) setOpen(false);
  }

  function later() {
    try { sessionStorage.setItem(LATER_KEY, '1'); } catch { /* ignore */ }
    setOpen(false);
  }

  async function skip() {
    setBusy(true);
    await api(`/api/user/surveys/${survey._id}/skip`, { method: 'POST', body: '{}' }).catch(() => {});
    setBusy(false);
    next();
  }

  async function submit() {
    setBusy(true);
    setError('');
    const payload = {
      answers: Object.entries(answers).filter(([, v]) => v !== null && v !== '').map(([questionId, value]) => ({ questionId, value })),
      foodRatings: Object.entries(foods).filter(([, v]) => v).map(([foodId, score]) => ({ foodId, score })),
      comment: comment.trim(),
    };
    const res = await api(`/api/user/surveys/${survey._id}/submit`, { method: 'POST', body: JSON.stringify(payload) }).catch(() => null);
    setBusy(false);
    if (res?.success) {
      setDone(true);
      setTimeout(next, 1600);
    } else {
      setError(res?.message || 'ثبت نظر ناموفق بود');
    }
  }

  const answeredCount = Object.values(answers).filter((v) => v !== null && v !== '').length + Object.values(foods).filter(Boolean).length;
  const totalItems = (survey.questions?.length || 0) + (survey.foods?.length || 0);

  return (
    <ModalPortal>
      <div className="sv-root" role="dialog" aria-modal="true" aria-labelledby="sv-title">
        <div className="sv-overlay" onClick={later} />
        <div className="sv-sheet">
          {done ? (
            <div className="sv-done">
              <div className="sv-done-ico"><i className="fas fa-check" /></div>
              <strong>سپاس از همراهی شما</strong>
              <span>نظرتان بدون نام ثبت شد.</span>
            </div>
          ) : (
            <>
              <header className="sv-head">
                <div className="sv-badge"><i className="fas fa-user-secret" /> ناشناس · اختیاری</div>
                <button type="button" className="sv-x" onClick={later} aria-label="بستن"><i className="fas fa-xmark" /></button>
              </header>
              <h2 id="sv-title" className="sv-title">{survey.title}</h2>
              <p className="sv-desc">{survey.description || 'نظر شما به بهبود کیفیت غذا کمک می‌کند.'}</p>
              <div className="sv-cycle"><i className="far fa-calendar" /> {survey.cycleLabel}{queue.length > 1 ? ` · ${faDigits(queue.length)} نظرسنجی` : ''}</div>

              <div className="sv-body">
                {(survey.foods || []).map((f) => (
                  <div key={f.foodId} className="sv-item">
                    <div className="sv-item-label">
                      {f.image ? <img src={f.image} alt="" className="sv-food-img" loading="lazy" /> : <span className="sv-food-img sv-food-img--ph"><i className="fas fa-bowl-food" /></span>}
                      <span>{f.name}</span>
                    </div>
                    <ScorePicker value={foods[f.foodId] || null} label={f.name} onChange={(v) => setFoods((p) => ({ ...p, [f.foodId]: v }))} />
                  </div>
                ))}
                {(survey.questions || []).map((q) => (
                  <div key={q._id} className="sv-item">
                    <div className="sv-item-label"><span>{q.text}{q.required ? ' *' : ''}</span></div>
                    {q.type === 'rating4' && (
                      <ScorePicker value={answers[q._id] ?? null} label={q.text} onChange={(v) => setAnswers((p) => ({ ...p, [q._id]: v }))} />
                    )}
                    {q.type === 'choice' && (
                      <div className="sv-choices">
                        {q.options.map((o) => (
                          <button key={o} type="button" className={`sv-chip${answers[q._id] === o ? ' is-active' : ''}`} onClick={() => setAnswers((p) => ({ ...p, [q._id]: p[q._id] === o ? null : o }))}>{o}</button>
                        ))}
                      </div>
                    )}
                    {q.type === 'text' && (
                      <textarea className="form-control sv-text" rows={2} maxLength={500} value={answers[q._id] || ''} onChange={(e) => setAnswers((p) => ({ ...p, [q._id]: e.target.value }))} placeholder="پاسخ کوتاه (اختیاری)" />
                    )}
                  </div>
                ))}
                <details className="sv-comment">
                  <summary><i className="far fa-comment" /> پیشنهاد یا توضیح بیشتر (اختیاری)</summary>
                  <textarea className="form-control sv-text" rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="بدون ذکر نام بنویسید" />
                </details>
              </div>

              {error && <div className="sv-error" role="alert">{error}</div>}
              <footer className="sv-foot">
                <button type="button" className="sv-btn sv-btn--primary" onClick={submit} disabled={busy || (!answeredCount && !comment.trim())}>
                  {busy ? <i className="fas fa-circle-notch fa-spin" /> : <i className="fas fa-paper-plane" />} ثبت نظر
                  {totalItems > 0 && <span className="sv-progress">{faDigits(answeredCount)}/{faDigits(totalItems)}</span>}
                </button>
                <button type="button" className="sv-btn" onClick={later} disabled={busy}>بعداً</button>
                <button type="button" className="sv-btn sv-btn--ghost" onClick={skip} disabled={busy}>این دوره شرکت نمی‌کنم</button>
              </footer>
            </>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}
