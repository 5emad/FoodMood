import { useEffect, useState } from 'react';
import { api } from '../../../api/client';
import SmoothChart, { BarList, Donut } from '../../charts/SmoothChart';
import AdminSpinner from '../shared/AdminSpinner';
import { faDigits, money } from '../../../utils/format';

const RANGES = [7, 14, 30, 90];
const COLORS = {
  reserved: '#3B6FD8',
  delivered: '#12A36E',
  cancelled: '#E0554F',
  revenue: '#D9922E',
};
const STATUS = [
  { key: 'pending', label: 'در انتظار', color: '#D9922E' },
  { key: 'confirmed', label: 'تایید شده', color: '#3B6FD8' },
  { key: 'ready', label: 'آماده', color: '#7C5CD6' },
  { key: 'completed', label: 'تحویل شده', color: '#12A36E' },
  { key: 'cancelled', label: 'لغو شده', color: '#E0554F' },
];
const SAT = [
  { label: 'ضعیف', color: '#E0554F' },
  { label: 'متوسط', color: '#D9922E' },
  { label: 'خوب', color: '#3B6FD8' },
  { label: 'عالی', color: '#12A36E' },
];

function Kpi({ icon, label, value, hint, tone = 'blue', onClick }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} className={`kpi kpi--${tone}${onClick ? ' kpi--link' : ''}`} onClick={onClick}>
      <span className="kpi-ico"><i className={`fas ${icon}`} /></span>
      <span className="kpi-copy">
        <span className="kpi-label">{label}</span>
        <span className="kpi-value">{value}</span>
        {hint && <span className="kpi-hint">{hint}</span>}
      </span>
    </Tag>
  );
}

function Panel({ title, icon, extra, children, className = '' }) {
  return (
    <section className={`dash-panel ${className}`}>
      <header className="dash-panel-head">
        <h3><i className={`fas ${icon}`} /> {title}</h3>
        {extra}
      </header>
      <div className="dash-panel-body">{children}</div>
    </section>
  );
}

export default function DashboardTab() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState('orders');
  const go = (tab) => window.__adminNavigate?.(tab);

  async function load(fresh = false) {
    setLoading(true);
    const res = await api(`/api/admin/insights?days=${days}${fresh ? '&fresh=1' : ''}`);
    if (res.success) { setData(res.data); setError(''); } else setError(res.message || 'بارگذاری داشبورد ناموفق بود');
    setLoading(false);
  }

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [days]);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 120000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  if (!data && loading) return <AdminSpinner />;
  if (!data) return <div className="dash-error"><i className="fas fa-triangle-exclamation" /> {error}</div>;

  const k = data.kpis;
  const trend = k.trendPercent;
  const sat = data.satisfaction || {};

  return (
    <div className="dash">
      <div className="dash-toolbar">
        <div className="dash-live"><span className="dash-live-dot" /> به‌روزرسانی خودکار هر ۲ دقیقه</div>
        <div className="dash-range" role="group" aria-label="بازه زمانی">
          {RANGES.map((r) => (
            <button key={r} type="button" className={r === days ? 'is-active' : ''} onClick={() => setDays(r)}>{faDigits(r)} روز</button>
          ))}
          <button type="button" className="dash-refresh" onClick={() => load(true)} title="بروزرسانی" aria-label="بروزرسانی">
            <i className={`fas fa-rotate${loading ? ' fa-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="kpi-grid">
        <Kpi icon="fa-utensils" tone="blue" label="رزرو امروز" value={faDigits(k.today)} hint="وعده‌های فعال امروز" onClick={() => go('orders')} />
        <Kpi
          icon="fa-chart-line"
          tone="green"
          label={`رزرو ${faDigits(days)} روز اخیر`}
          value={faDigits(k.reserved)}
          hint={trend == null ? '—' : `${trend >= 0 ? '▲' : '▼'} ${faDigits(Math.abs(trend))}٪ نسبت به نیمه قبل`}
        />
        <Kpi icon="fa-users" tone="violet" label="کارکنان فعال" value={faDigits(k.activeEaters)} hint="حداقل یک رزرو در بازه" />
        <Kpi icon="fa-ban" tone="red" label="نرخ لغو" value={`${faDigits(k.cancelRate)}٪`} hint="از کل رزروهای بازه" />
        <Kpi icon="fa-calendar-week" tone="amber" label="رزرو ۷ روز آینده" value={faDigits(k.nextWeekReservations)} hint="پیش‌بینی آشپزخانه" />
        <Kpi
          icon="fa-face-smile"
          tone="teal"
          label="رضایت از غذا"
          value={sat.average ? `${faDigits(sat.average)} از ۴` : '—'}
          hint={sat.count ? `${faDigits(sat.count)} امتیاز ناشناس` : 'هنوز امتیازی ثبت نشده'}
          onClick={() => go('surveys')}
        />
      </div>

      {(k.pendingOrders > 0 || k.paymentsInReview > 0) && (
        <div className="dash-alerts">
          {k.pendingOrders > 0 && (
            <button type="button" className="dash-alert" onClick={() => go('orders')}>
              <i className="fas fa-hourglass-half" /> {faDigits(k.pendingOrders)} سفارش در انتظار تایید <i className="fas fa-chevron-left" />
            </button>
          )}
          {k.paymentsInReview > 0 && (
            <button type="button" className="dash-alert dash-alert--amber" onClick={() => go('payments')}>
              <i className="fas fa-receipt" /> {faDigits(k.paymentsInReview)} رسید پرداخت منتظر بررسی <i className="fas fa-chevron-left" />
            </button>
          )}
        </div>
      )}

      <Panel
        title={metric === 'orders' ? 'روند رزرو روزانه' : 'روند مبلغ رزروها'}
        icon="fa-chart-area"
        className="dash-panel--wide"
        extra={(
          <div className="dash-seg">
            <button type="button" className={metric === 'orders' ? 'is-active' : ''} onClick={() => setMetric('orders')}>تعداد</button>
            <button type="button" className={metric === 'revenue' ? 'is-active' : ''} onClick={() => setMetric('revenue')}>مبلغ</button>
          </div>
        )}
      >
        {metric === 'orders' ? (
          <SmoothChart
            data={data.series}
            xLabel={(d) => d.label.slice(5)}
            series={[
              { key: 'reserved', label: 'رزرو شده', color: COLORS.reserved },
              { key: 'delivered', label: 'تایید/تحویل', color: COLORS.delivered },
              { key: 'cancelled', label: 'لغو شده', color: COLORS.cancelled },
            ]}
          />
        ) : (
          <SmoothChart
            data={data.series}
            xLabel={(d) => d.label.slice(5)}
            series={[{ key: 'revenue', label: 'مبلغ رزروها', color: COLORS.revenue }]}
          />
        )}
      </Panel>

      <div className="dash-grid">
        <Panel title="پیش‌بینی آشپزخانه — ۷ روز آینده" icon="fa-kitchen-set">
          <div className="fc-grid">
            {data.forecast.map((d) => {
              const max = Math.max(1, ...data.forecast.map((x) => x.count));
              return (
                <div key={d.key} className={`fc-day${d.hasMenu ? '' : ' is-empty'}`} title={d.hasMenu ? '' : 'منویی تعریف نشده'}>
                  <div className="fc-bar"><span style={{ height: `${(d.count / max) * 100}%` }} /></div>
                  <b>{faDigits(d.count)}</b>
                  <small>{d.weekday}</small>
                </div>
              );
            })}
          </div>
        </Panel>

        <Panel title="وضعیت سفارش‌ها" icon="fa-circle-half-stroke">
          <Donut parts={STATUS.map((s) => ({ label: s.label, color: s.color, value: data.statusTotals[s.key] || 0 }))} sub="سفارش" />
        </Panel>

        <Panel title="پرطرفدارترین غذاها" icon="fa-ranking-star">
          <BarList items={data.topFoods.map((f) => ({ name: f.name, value: f.count }))} color={COLORS.reserved} />
        </Panel>

        <Panel title="مصرف به تفکیک واحد" icon="fa-building">
          <BarList items={data.departments.map((f) => ({ name: f.name, value: f.count }))} color="#7C5CD6" />
        </Panel>

        <Panel title="رضایت کارکنان از غذا" icon="fa-face-smile" extra={<button type="button" className="dash-link" onClick={() => go('surveys')}>جزئیات</button>}>
          {sat.count ? (
            <>
              <Donut parts={SAT.map((s, i) => ({ ...s, value: sat.distribution[i] || 0 }))} center={faDigits(sat.average)} sub="از ۴" />
              {sat.topFoods?.length > 0 && (
                <div className="dash-subtitle">بهترین امتیازها</div>
              )}
              <BarList items={(sat.topFoods || []).slice(0, 4).map((f) => ({ name: f.name, value: f.average, hint: `${faDigits(f.count)} رأی` }))} color={COLORS.delivered} format={(v) => faDigits(v)} />
            </>
          ) : (
            <div className="sc-empty">با فعال بودن نظرسنجی غذا، امتیازهای ناشناس کارکنان اینجا نمایش داده می‌شود.</div>
          )}
        </Panel>

        <Panel title="مالی" icon="fa-coins">
          <ul className="dash-facts">
            <li><span>مبلغ رزروهای بازه</span><b>{money(k.revenue)}</b></li>
            <li><span>پرداخت‌های موفق بازه</span><b>{money(k.paidAmount)}</b></li>
            <li><span>رسیدهای منتظر بررسی</span><b>{faDigits(k.paymentsInReview)}</b></li>
            <li><span>نظرسنجی‌های فعال</span><b>{faDigits(k.activeSurveys)}</b></li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
