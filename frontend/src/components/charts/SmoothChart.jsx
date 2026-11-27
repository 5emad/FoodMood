import { useMemo, useRef, useState } from 'react';
import { faDigits } from '../../utils/format';

/** Monotone cubic (Fritsch–Carlson) path — smooth without overshooting the data. */
export function monotonePath(pts) {
  const n = pts.length;
  if (!n) return '';
  if (n === 1) return `M${pts[0][0]},${pts[0][1]}`;
  const dx = [];
  const m = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    m.push((pts[i + 1][1] - pts[i][1]) / (dx[i] || 1));
  }
  const t = [m[0]];
  for (let i = 1; i < n - 1; i += 1) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i += 1) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i];
    const b = t[i + 1] / m[i];
    const s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx[i] / 3;
    d += ` C${pts[i][0] + h},${pts[i][1] + t[i] * h} ${pts[i + 1][0] - h},${pts[i + 1][1] - t[i + 1] * h} ${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return d;
}

function niceMax(v) {
  if (v <= 0) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * p;
}

const compact = (v) => {
  if (Math.abs(v) >= 1e9) return `${faDigits((v / 1e9).toFixed(1))} میلیارد`;
  if (Math.abs(v) >= 1e6) return `${faDigits((v / 1e6).toFixed(1))} م`;
  if (Math.abs(v) >= 1e4) return `${faDigits(Math.round(v / 1e3))} ه`;
  return faDigits(Math.round(v));
};

/**
 * Smooth multi-series line/area chart with hover crosshair + tooltip.
 * series: [{ key, label, color, area?: boolean }]; data: [{ label, [key]: number }]
 */
export default function SmoothChart({ data = [], series = [], height = 260, formatValue = compact, xLabel = (d) => d.label }) {
  const [hidden, setHidden] = useState(() => new Set());
  const [hover, setHover] = useState(null);
  const ref = useRef(null);
  const W = 720;
  const H = height;
  const pad = { t: 16, r: 14, b: 30, l: 54 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const visible = series.filter((s) => !hidden.has(s.key));

  const { max, ticks } = useMemo(() => {
    const raw = Math.max(0, ...data.flatMap((d) => visible.map((s) => Number(d[s.key]) || 0)));
    const mx = niceMax(raw * 1.1);
    return { max: mx, ticks: [0, 1, 2, 3, 4].map((i) => (mx / 4) * i) };
  }, [data, visible]);

  // RTL dashboards still read time left→right on charts (oldest on the left).
  const x = (i) => pad.l + (data.length <= 1 ? iw / 2 : (iw * i) / (data.length - 1));
  const y = (v) => pad.t + ih - (ih * (Number(v) || 0)) / (max || 1);
  const labelEvery = Math.max(1, Math.ceil(data.length / 7));

  function onMove(e) {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !data.length) return;
    const px = ((e.clientX - box.left) / box.width) * W;
    const i = Math.round(((px - pad.l) / iw) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  }

  const tipLeft = hover == null ? 0 : (x(hover) / W) * 100;

  return (
    <div className="sc-wrap">
      <div className="sc-legend" role="group" aria-label="سری‌های نمودار">
        {series.map((s) => (
          <button
            key={s.key}
            type="button"
            className={`sc-legend-item${hidden.has(s.key) ? ' is-off' : ''}`}
            onClick={() => setHidden((prev) => {
              const next = new Set(prev);
              if (next.has(s.key)) next.delete(s.key); else if (visible.length > 1) next.add(s.key);
              return next;
            })}
          >
            <span className="sc-dot" style={{ borderColor: s.color }} /> {s.label}
          </button>
        ))}
      </div>
      <div className="sc-stage" onMouseLeave={() => setHover(null)}>
        <svg
          ref={ref}
          viewBox={`0 0 ${W} ${H}`}
          className="sc-svg"
          preserveAspectRatio="none"
          onMouseMove={onMove}
          onTouchStart={(e) => onMove(e.touches[0])}
          onTouchMove={(e) => onMove(e.touches[0])}
          role="img"
        >
          {ticks.map((tv) => (
            <g key={tv}>
              <line x1={pad.l} x2={W - pad.r} y1={y(tv)} y2={y(tv)} className="sc-grid" />
              <text x={pad.l - 8} y={y(tv) + 4} className="sc-axis" textAnchor="end">{formatValue(tv)}</text>
            </g>
          ))}
          {data.map((d, i) => (i % labelEvery === 0 || i === data.length - 1 ? (
            <text key={d.key || i} x={x(i)} y={H - 8} className="sc-axis" textAnchor="middle">{xLabel(d)}</text>
          ) : null))}
          {visible.map((s) => {
            const pts = data.map((d, i) => [x(i), y(d[s.key])]);
            const line = monotonePath(pts);
            return (
              <g key={s.key}>
                {s.area !== false && pts.length > 1 && (
                  <path d={`${line} L${pts[pts.length - 1][0]},${pad.t + ih} L${pts[0][0]},${pad.t + ih} Z`} fill={s.color} className="sc-area" />
                )}
                <path d={line} stroke={s.color} className="sc-line" />
              </g>
            );
          })}
          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} className="sc-cross" />
              {visible.map((s) => (
                <circle key={s.key} cx={x(hover)} cy={y(data[hover]?.[s.key])} r="4.5" fill="var(--sc-bg)" stroke={s.color} strokeWidth="2.5" />
              ))}
            </g>
          )}
        </svg>
        {hover != null && data[hover] && (
          <div className={`sc-tip${tipLeft > 60 ? ' sc-tip--left' : ''}`} style={{ left: `${tipLeft}%` }}>
            <div className="sc-tip-title">{data[hover].weekday ? `${data[hover].weekday} ` : ''}{data[hover].label}</div>
            {visible.map((s) => (
              <div key={s.key} className="sc-tip-row">
                <span className="sc-dot" style={{ borderColor: s.color, background: s.color }} />
                <span>{s.label}</span>
                <b>{formatValue(Number(data[hover][s.key]) || 0)}</b>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Horizontal ranked bars. items: [{ name, value, hint? }] */
export function BarList({ items = [], color = 'var(--primary)', format = (v) => faDigits(v), empty = 'داده‌ای نیست' }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <div className="sc-empty">{empty}</div>;
  return (
    <ul className="bl-list">
      {items.map((it) => (
        <li key={it.name} className="bl-row">
          <div className="bl-head"><span className="bl-name">{it.name}</span><b>{format(it.value)}</b></div>
          <div className="bl-track"><span className="bl-fill" style={{ width: `${(it.value / max) * 100}%`, background: it.color || color }} /></div>
          {it.hint && <small className="bl-hint">{it.hint}</small>}
        </li>
      ))}
    </ul>
  );
}

/** Ring chart. parts: [{ label, value, color }] */
export function Donut({ parts = [], size = 150, center, sub }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  const r = 54;
  const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="dn-wrap">
      <svg viewBox="0 0 140 140" width={size} height={size} className="dn-svg" role="img">
        <circle cx="70" cy="70" r={r} className="dn-track" />
        {total > 0 && parts.map((p) => {
          const len = (p.value / total) * c;
          const el = (
            <circle key={p.label} cx="70" cy="70" r={r} fill="none" stroke={p.color} strokeWidth="16"
              strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" strokeLinecap="butt" />
          );
          acc += len;
          return el;
        })}
        <text x="70" y="68" textAnchor="middle" className="dn-center">{center ?? faDigits(total)}</text>
        {sub && <text x="70" y="88" textAnchor="middle" className="dn-sub">{sub}</text>}
      </svg>
      <ul className="dn-legend">
        {parts.map((p) => (
          <li key={p.label}><span className="sc-dot" style={{ borderColor: p.color, background: p.color }} />{p.label}<b>{faDigits(p.value)}</b></li>
        ))}
      </ul>
    </div>
  );
}
