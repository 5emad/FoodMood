// EMAD PEYRAVI: administrator report selection and access checks.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, apiBlob, downloadBlob } from '../../../api/client';
import { useToast } from '../../ToastProvider';
import SectionHeader from '../shared/SectionHeader';
import AdminSpinner from '../shared/AdminSpinner';
import { adminTabPath } from '../../../lib/adminPaths';
import { DailyStatsGrid, MonthlyReport, SupplierReportView, WeeklyPersonnelByFoodReport, WeeklyPersonnelReport } from '../reports/WeeklyReportViews';

function weekSelectLabel(w) {
  return `${w.jalaliStart} تا ${w.jalaliEnd}`;
}

export default function ReportsTab() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [access, setAccess] = useState({ scope: '', allowed: false, loading: true, message: '' });
  const [weeks, setWeeks] = useState([]);
  const [months, setMonths] = useState([]);
  const [monthsLoaded, setMonthsLoaded] = useState(false);
  const [subTab, setSubTab] = useState('weekly');
  const [weeklyTab, setWeeklyTab] = useState('personnel');
  const [weekId, setWeekId] = useState('');
  const [monthVal, setMonthVal] = useState('');
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [reportLoading, setReportLoading] = useState(false);
  const [printWeekly, setPrintWeekly] = useState('');
  const [printMonthly, setPrintMonthly] = useState('');
  const loadSeq = useRef(0);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const accessScope = subTab === 'monthly' ? `month:${monthVal}` : `week:${weekId}`;
  const reportAllowed = access.scope === accessScope && access.allowed;
  const accessChecking = access.scope !== accessScope || access.loading;

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'hidden') return;
      // Ignore any response started before returning to the report.
      loadSeq.current += 1;
      setMonthsLoaded(false);
      setRefreshVersion((value) => value + 1);
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      loadSeq.current += 1;
    };
  }, []);

  // Fast mount: weeks only (months lazy — was scanning all orders)
  useEffect(() => {
    (async () => {
      const w = await api('/api/admin/weeks?noSync=true');
      const weekList = (w.success ? w.data : []).filter((week) => !week.isActive && week.status !== 'active');
      setWeeks(weekList);
      setWeekId((current) => weekList.some((week) => week._id === current) ? current : (weekList[0]?._id || ''));
      setLoading(false);
    })();
  }, [refreshVersion]);

  useEffect(() => {
    if (loading || (subTab === 'monthly' && !monthVal) || (subTab === 'weekly' && !weekId)) return;
    let cancelled = false;
    loadSeq.current += 1;
    setReport(null);
    setAccess({ scope: accessScope, allowed: false, loading: true, message: '' });
    const query = subTab === 'monthly'
      ? `jalaliFrom=${encodeURIComponent(monthVal.split('|')[0])}&jalaliTo=${encodeURIComponent(monthVal.split('|')[1])}`
      : (weekId ? `weekId=${encodeURIComponent(weekId)}` : 'type=week');
    api(`/api/admin/reports/access?${query}`).then((result) => {
      if (cancelled) return;
      setAccess({
        scope: accessScope,
        allowed: Boolean(result.success && result.data?.allowed),
        loading: false,
        message: result.data?.message || result.message || 'دسترسی گزارش تایید نشد',
      });
    }).catch(() => {
      if (!cancelled) setAccess({ scope: accessScope, allowed: false, loading: false, message: 'دسترسی گزارش تایید نشد' });
    });
    return () => { cancelled = true; };
  }, [accessScope, loading, refreshVersion, subTab, monthVal, weekId]);

  // Load months only when opening monthly tab
  useEffect(() => {
    if (subTab !== 'monthly' || monthsLoaded) return;
    let cancelled = false;
    (async () => {
      const m = await api('/api/admin/reports/months');
      if (cancelled) return;
      const monthList = m.success ? m.data : [];
      setMonths(monthList);
      if (!monthList.some((month) => `${month.from}|${month.to}` === monthVal)) {
        setMonthVal(monthList.length ? `${monthList[0].from}|${monthList[0].to}` : '');
      }
      setMonthsLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [subTab, monthsLoaded, monthVal]);

  useEffect(() => {
    if (!reportAllowed || loading || (subTab === 'weekly' && !weekId)) return;
    if (subTab === 'monthly' && !monthVal) {
      setReport(null);
      setReportLoading(false);
      return;
    }
    loadReport();
    return () => { loadSeq.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subTab, weeklyTab, weekId, monthVal, reportAllowed, loading, refreshVersion]);

  async function loadReport() {
    const seq = ++loadSeq.current;
    setReportLoading(true);
    let url = '/api/admin/reports';
    if (subTab === 'monthly') {
      if (!monthVal) {
        if (seq === loadSeq.current) {
          setReport(null);
          setReportLoading(false);
        }
        return;
      }
      const [from, to] = monthVal.split('|');
      url += `?jalaliFrom=${encodeURIComponent(from)}&jalaliTo=${encodeURIComponent(to)}`;
    } else if (weeklyTab === 'supplier') {
      url = `/api/admin/reports/supplier?${weekId ? `weekId=${weekId}` : 'type=week'}`;
    } else {
      url += `?${weekId ? `weekId=${weekId}` : 'type=week'}`;
    }
    try {
      const data = await api(url);
      if (seq !== loadSeq.current) return;
      if (!data.success) {
        setReport(null);
        toast(data.message || 'خطا در دریافت گزارش', 'error');
        return;
      }
      const payload = data.data || null;
      setReport(payload);
      if (payload?.range) {
        const label = `گزارش ${subTab === 'monthly' ? 'ماهیانه' : 'هفتگی'} — ${payload.range.jalaliStart} تا ${payload.range.jalaliEnd}`;
        if (subTab === 'monthly') setPrintMonthly(label);
        else setPrintWeekly(label);
      }
    } catch (err) {
      if (seq !== loadSeq.current) return;
      setReport(null);
      toast(err.message || 'خطا در دریافت گزارش', 'error');
    } finally {
      if (seq === loadSeq.current) setReportLoading(false);
    }
  }

  async function downloadPdf() {
    let url = '/api/admin/reports/pdf?';
    if (subTab === 'monthly') {
      const [from, to] = monthVal.split('|');
      url += `jalaliFrom=${encodeURIComponent(from)}&jalaliTo=${encodeURIComponent(to)}`;
    } else if (weeklyTab === 'supplier') {
      url = `/api/admin/reports/supplier/pdf?${weekId ? `weekId=${weekId}` : 'type=week'}`;
    } else if (weeklyTab === 'personnel2') {
      url += `${weekId ? `weekId=${weekId}` : 'type=week'}&variant=personnel2`;
    } else {
      url += weekId ? `weekId=${weekId}` : 'type=week';
    }
    try {
      const res = await apiBlob(url);
      if (!res.ok) { toast('خطا در PDF', 'error'); return; }
      downloadBlob(await res.blob(), `report-${Date.now()}.pdf`);
      toast('PDF دانلود شد', 'success');
    } catch { toast('خطا در PDF', 'error'); }
  }

  if (loading) return <AdminSpinner />;

  return (
    <section id="tab-reports" className="tab-pane active">
      {!reportAllowed && !accessChecking && (subTab !== 'monthly' || monthVal) && (
        <div id="reportsGateBanner" className="reports-gate-banner">
          <div className="reports-gate-icon"><i className="fas fa-lock" /></div>
          <div>
            <div className="reports-gate-title">گزارش در دسترس نیست</div>
            <div className="reports-gate-text" id="reportsGateText">{access.message || 'گزارش هفته‌های غیرفعال نمایش داده می‌شود.'}</div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => navigate(adminTabPath('orders'))}>
            <i className="fas fa-clipboard-check" /> رفتن به سفارش‌ها
          </button>
        </div>
      )}
      {(
        <div id="reportsContent">
          <SectionHeader
            title="گزارش‌ها"
            sub="گزارش هفتگی و ماهیانه سفارشات"
            actions={(
              <div className="report-controls" id="reportActions">
                <div className="sub-tabs">
                  <button type="button" className={`sub-tab-btn${subTab === 'weekly' ? ' active' : ''}`} data-sub="weekly" onClick={() => setSubTab('weekly')}><i className="fas fa-calendar-week" /> هفتگی</button>
                  <button type="button" className={`sub-tab-btn${subTab === 'monthly' ? ' active' : ''}`} data-sub="monthly" onClick={() => setSubTab('monthly')}><i className="fas fa-calendar" /> ماهیانه</button>
                </div>
                {subTab === 'weekly' && (
                  <select
                    className="form-control"
                    id="reportWeekSelect"
                    style={{ width: 240 }}
                    value={weekId}
                    onChange={(e) => setWeekId(e.target.value)}
                  >
                    {!weeks.length && <option value="">هفتهٔ غیرفعالی وجود ندارد</option>}
                    {weeks.map((w) => <option key={w._id} value={w._id}>{weekSelectLabel(w)}</option>)}
                  </select>
                )}
                <button type="button" className="btn btn-primary btn-sm" id="pdfBtn" onClick={downloadPdf} disabled={!reportAllowed}>
                  <i className="fas fa-file-pdf" /> {
                    subTab === 'weekly' && weeklyTab === 'supplier'
                      ? 'PDF تامین‌کننده'
                      : subTab === 'weekly' && weeklyTab === 'personnel2'
                        ? 'PDF پرسنلی ۲'
                        : 'دانلود PDF'
                  }
                </button>
              </div>
            )}
          />

          <div id="sub-weekly" className={`sub-pane${subTab === 'weekly' ? ' active' : ''}`} style={{ display: subTab === 'weekly' ? 'block' : 'none' }}>
            <div className="weekly-report-tabs no-print">
              <button type="button" className={`weekly-report-tab${weeklyTab === 'personnel' ? ' active' : ''}`} onClick={() => setWeeklyTab('personnel')}><i className="fas fa-users" /> گزارش پرسنلی</button>
              <button type="button" className={`weekly-report-tab${weeklyTab === 'personnel2' ? ' active' : ''}`} onClick={() => setWeeklyTab('personnel2')}><i className="fas fa-utensils" /> گزارش پرسنلی ۲</button>
              <button type="button" className={`weekly-report-tab${weeklyTab === 'supplier' ? ' active' : ''}`} onClick={() => setWeeklyTab('supplier')}><i className="fas fa-kitchen-set" /> گزارش تامین‌کننده</button>
            </div>
            {reportLoading ? <AdminSpinner /> : (
              <>
                <div id="weeklyPersonnelPane" hidden={weeklyTab !== 'personnel'}>
                  <div className="print-title" id="printTitleWeekly">{printWeekly}</div>
                  <div id="weeklyReportWrap"><WeeklyPersonnelReport report={reportAllowed && weeklyTab === 'personnel' ? report : null} /></div>
                  <DailyStatsGrid report={reportAllowed && weeklyTab === 'personnel' ? report : null} />
                </div>
                <div id="weeklyPersonnel2Pane" hidden={weeklyTab !== 'personnel2'}>
                  <div className="print-title" id="printTitlePersonnel2">
                    {printWeekly ? printWeekly.replace('گزارش هفتگی', 'گزارش پرسنلی ۲') : 'گزارش پرسنلی ۲'}
                  </div>
                  <div className="section-header no-print" style={{ marginTop: 0 }}>
                    <div>
                      <div className="section-title">گزارش پرسنلی ۲</div>
                      <div className="section-sub">غذاهای هر روز هفتهٔ انتخاب‌شده به تفکیک روز (غذا ← واحد ← نام)</div>
                    </div>
                  </div>
                  <WeeklyPersonnelByFoodReport report={reportAllowed && weeklyTab === 'personnel2' ? report : null} />
                </div>
                <div id="weeklySupplierPane" hidden={weeklyTab !== 'supplier'}>
                  <div className="supplier-report-head no-print">
                    <div>
                      <div className="section-title" style={{ margin: 0 }}>گزارش تامین‌کننده</div>
                      <div className="section-sub">تعداد پرس هر غذا در هر روز هفته (پرسنل + مهمان)</div>
                    </div>
                  </div>
                  <SupplierReportView report={reportAllowed && weeklyTab === 'supplier' ? report : null} />
                </div>
              </>
            )}
          </div>

          <div id="sub-monthly" className={`sub-pane${subTab === 'monthly' ? ' active' : ''}`} style={{ display: subTab === 'monthly' ? 'block' : 'none' }}>
            <div className="print-title" id="printTitleMonthly">{printMonthly}</div>
            <div className="section-header no-print" style={{ marginTop: 0, paddingTop: 0 }}>
              <div>
                <div className="section-title">گزارش ماهیانه</div>
                <div className="section-sub">انتخاب ماه شمسی</div>
              </div>
              <div className="d-flex gap-2" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                <select className="form-control" id="monthSelect" style={{ width: 200 }} value={monthVal} onChange={(e) => setMonthVal(e.target.value)}>
                  <option value="">— ماه را انتخاب کنید —</option>
                  {months.map((m) => (
                    <option key={`${m.from}|${m.to}`} value={`${m.from}|${m.to}`}>
                      {m.label} ({Number(m.count || 0).toLocaleString('fa-IR')} سفارش تاییدشده)
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div id="monthlyReportWrap">
              {reportLoading ? <AdminSpinner /> : <MonthlyReport report={reportAllowed ? report : null} />}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
