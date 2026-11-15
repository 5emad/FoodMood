import { useEffect, useMemo, useState } from 'react';
import Swal from 'sweetalert2';
import { api, apiBlob, downloadBlob } from '../../../api/client';
import { useToast } from '../../ToastProvider';
import SectionHeader from '../shared/SectionHeader';
import AdminSpinner from '../shared/AdminSpinner';
import EmptyState from '../shared/EmptyState';
import TableActions from '../shared/TableActions';
import { faDigits, money } from '../../../utils/format';
import { BILL_STATUS_CLASS, BILL_STATUS_LABEL } from '../../../lib/payments';
import DiscountCodesPanel from '../finance/DiscountCodesPanel';

function normalizeFaNumber(value) {
  const map = {
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  };
  return String(value ?? '').replace(/[۰-۹٠-٩]/g, (d) => map[d] || d).trim();
}

function monthPeriodKeyFromValue(monthVal = '') {
  const from = String(monthVal).split('|')[0] || '';
  const normalized = normalizeFaNumber(from);
  const match = normalized.match(/(\d{4})\D+(\d{1,2})/);
  if (!match) return '';
  return `${match[1]}-${String(Number(match[2])).padStart(2, '0')}`;
}

export default function FinanceTab() {
  const { toast } = useToast();
  const [settings, setSettings] = useState({ showFinancialStatementToUsers: true, organizationSharePercent: 50 });
  const [weeks, setWeeks] = useState([]);
  const [months, setMonths] = useState([]);
  const [subTab, setSubTab] = useState('weekly');
  const [weekId, setWeekId] = useState('');
  const [monthVal, setMonthVal] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [savingKey, setSavingKey] = useState('');
  const [payFilter, setPayFilter] = useState('');
  const [view, setView] = useState('statements');

  useEffect(() => {
    (async () => {
      const [s, w, m] = await Promise.all([
        api('/api/admin/finance-settings'),
        api('/api/admin/weeks?noSync=true'),
        api('/api/admin/finance-statements/months'),
      ]);
      if (s.success) setSettings(s.data);
      const wl = w.success ? w.data : [];
      setWeeks(wl);
      if (wl.length) setWeekId(wl.find((x) => x.isActive)?._id || wl[0]._id);
      const ml = m.success ? m.data : [];
      setMonths(ml);
      if (ml.length) setMonthVal(`${ml[0].from}|${ml[0].to}`);
      setLoading(false);
    })();
  }, []);

  useEffect(() => {
    if (loading) return;
    loadStatements();
  }, [subTab, weekId, monthVal, loading]);

  async function loadStatements() {
    let url = '/api/admin/finance-statements?';
    if (subTab === 'monthly') {
      if (!monthVal) { setData(null); return; }
      const [from, to] = monthVal.split('|');
      url += `jalaliFrom=${encodeURIComponent(from)}&jalaliTo=${encodeURIComponent(to)}`;
    } else {
      url += weekId ? `weekId=${weekId}` : 'type=week';
    }
    const res = await api(url);
    setData(res.success ? res.data : null);
  }

  async function saveSettings() {
    const res = await api('/api/admin/finance-settings', {
      method: 'PUT',
      body: JSON.stringify({
        showFinancialStatementToUsers: settings.showFinancialStatementToUsers,
        organizationSharePercent: Number(settings.organizationSharePercent),
      }),
    });
    if (res.success) toast('تنظیمات ذخیره شد', 'success');
    else toast(res.message || 'خطا', 'error');
  }

  async function downloadPdf(userKey) {
    let url = '/api/admin/finance-statements/pdf?';
    if (subTab === 'monthly') {
      const [from, to] = monthVal.split('|');
      url += `jalaliFrom=${encodeURIComponent(from)}&jalaliTo=${encodeURIComponent(to)}`;
    } else {
      url += weekId ? `weekId=${weekId}` : 'type=week';
    }
    if (userKey) url += `&userKey=${encodeURIComponent(userKey)}`;
    try {
      const res = await apiBlob(url);
      downloadBlob(await res.blob(), `finance-${Date.now()}.pdf`);
    } catch { toast('خطا در PDF', 'error'); }
  }

  async function openDiscountPopup(row) {
    const personalBefore = Number(row.personalAmountBefore ?? row.personalAmount ?? 0);
    const current = Number(row.discountPercent || 0);
    const result = await Swal.fire({
      heightAuto: false,
      buttonsStyling: true,
      reverseButtons: true,
      customClass: {
        container: 'app-swal-container',
        popup: 'swal2-rtl app-swal-popup',
        confirmButton: 'app-swal-confirm',
        cancelButton: 'app-swal-cancel',
      },
      icon: 'info',
      title: 'اعمال تخفیف',
      html: `
        <div style="text-align:right;line-height:1.9;font-size:.9rem">
          <div><strong id="discount-popup-name"></strong></div>
          <div style="color:#64748b">شماره: <span id="discount-popup-number"></span></div>
          <div style="margin-top:8px">سهم شخص فعلی: <strong>${money(row.personalAmount)}</strong></div>
          <div>سهم شخص قبل از تخفیف: <strong>${money(personalBefore)}</strong></div>
          <div style="margin-top:4px;font-size:.82rem;color:#64748b">تخفیف فقط از سهم شخص کم می‌شود. ۰٪ = حذف تخفیف</div>
        </div>
      `,
      didOpen: (popup) => {
        popup.querySelector('#discount-popup-name').textContent = String(row.fullName || '-');
        popup.querySelector('#discount-popup-number').textContent = String(row.statementNumber || '—');
      },
      input: 'number',
      inputLabel: 'درصد تخفیف',
      inputValue: current,
      inputAttributes: {
        min: 0,
        max: 100,
        step: 1,
        dir: 'ltr',
      },
      showCancelButton: true,
      confirmButtonText: 'ذخیره تخفیف',
      cancelButtonText: 'انصراف',
      inputValidator: (value) => {
        const n = Number(normalizeFaNumber(value));
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          return 'درصد باید بین ۰ تا ۱۰۰ باشد';
        }
        return null;
      },
    });

    if (!result.isConfirmed) return;
    await saveDiscount(row, Number(normalizeFaNumber(result.value)));
  }

  function resolveDiscountPeriod() {
    if (subTab === 'monthly' || data?.type === 'month') {
      const periodKey = data?.periodKey || monthPeriodKeyFromValue(monthVal);
      return { periodType: 'month', periodKey };
    }
    const periodKey = String(weekId || data?.periodKey || '').trim();
    return { periodType: 'week', periodKey };
  }

  async function saveDiscount(row, percent) {
    const { periodType, periodKey } = resolveDiscountPeriod();
    if (!periodKey) {
      toast('بازه صورتحساب مشخص نیست', 'error');
      return;
    }
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      toast('درصد تخفیف باید بین ۰ تا ۱۰۰ باشد', 'error');
      return;
    }
    setSavingKey(row.userKey);
    const res = await api('/api/admin/finance-statements/discount', {
      method: 'POST',
      body: JSON.stringify({
        userKey: String(row.userKey || ''),
        periodType,
        periodKey,
        discountPercent: percent,
      }),
    });
    setSavingKey('');
    if (!res.success) {
      toast(res.message || 'خطا در ذخیره تخفیف', 'error');
      return;
    }
    toast(res.message || 'تخفیف ذخیره شد', 'success');
    await loadStatements();
  }

  const summary = data?.summary || {};
  const split = data?.split || {};
  const users = data?.users || [];
  const paymentEnabled = !!data?.paymentEnabled;
  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byPayment = paymentEnabled && payFilter
      ? users.filter((u) => (payFilter === 'paid' ? u.paymentStatus === 'paid' : u.paymentStatus !== 'paid' && u.paymentStatus !== 'none'))
      : users;
    if (!q) return byPayment;
    return byPayment.filter((u) => {
      const hay = [
        u.fullName,
        u.username,
        u.department,
        u.statementNumber,
        u.guestCode,
        u.kind === 'guest' ? 'مهمان' : 'پرسنل',
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [users, search, payFilter, paymentEnabled]);

  if (loading) return <AdminSpinner />;

  const org = Number(settings.organizationSharePercent || 0);
  const personal = 100 - org;
  const orgSplit = Number(split.organizationSharePercent ?? org);
  const personalSplit = Number(split.personalSharePercent ?? personal);
  const hasTotals = !!(summary.userCount || summary.mealCount);

  return (
    <section id="tab-finance" className="tab-pane active">
      <SectionHeader title="مالی و حسابداری" sub="تنظیم سهم پرداخت، جستجوی صورتحساب، تخفیف و کد تخفیف" />
      <div className="sub-tabs">
        <button type="button" className={`sub-tab-btn${view === 'statements' ? ' active' : ''}`} onClick={() => setView('statements')}>
          <i className="fas fa-file-invoice-dollar" /> صورتحساب‌ها
        </button>
        <button type="button" className={`sub-tab-btn${view === 'codes' ? ' active' : ''}`} onClick={() => setView('codes')}>
          <i className="fas fa-ticket" /> کدهای تخفیف
        </button>
      </div>
      {view === 'codes' && <DiscountCodesPanel />}
      <div className="finance-layout" hidden={view !== 'statements'}>
        <aside className="finance-sidebar card">
          <div className="card-header"><div className="card-title"><i className="fas fa-sliders" /> تنظیمات سهم</div></div>
          <div className="card-body">
            <label className="finance-toggle">
              <input type="checkbox" id="financeShowToUsers" checked={settings.showFinancialStatementToUsers !== false} onChange={(e) => setSettings({ ...settings, showFinancialStatementToUsers: e.target.checked })} />
              <span className="finance-toggle-ui" />
              <span className="finance-toggle-text">نمایش صورتحساب در پرتال کاربران</span>
            </label>
            <div className="finance-percent-block">
              <label className="form-label" htmlFor="financeOrgPercent">سهم سازمان</label>
              <div className="finance-percent-row">
                <input className="form-control" id="financeOrgPercent" type="number" min={0} max={100} value={org} onChange={(e) => setSettings({ ...settings, organizationSharePercent: e.target.value })} />
                <span className="finance-percent-suffix" aria-hidden="true">٪</span>
              </div>
              <div className="finance-split-chips">
                <span className="finance-chip org">سازمان: <strong id="financeOrgPreview">{faDigits(org)}٪</strong></span>
                <span className="finance-chip personal">شخص: <strong id="financePersonalPreview">{faDigits(personal)}٪</strong></span>
              </div>
            </div>
            <button className="btn btn-primary btn-w100" type="button" id="financeSaveBtn" onClick={saveSettings}><i className="fas fa-save" /> ذخیره تنظیمات</button>
            <p className="finance-sidebar-note"><i className="fas fa-circle-info" aria-hidden="true" /><span>{data?.autoConfirm
              ? 'پرداخت سبد خرید فعال است: سفارش‌های پرداخت‌نشده هم در صورتحساب می‌آیند و پس از پرداخت خودکار تایید می‌شوند. تخفیف از سهم شخص کم می‌شود.'
              : 'فقط سفارش‌های تاییدشده در صورتحساب لحاظ می‌شوند. تخفیف از سهم شخص کم می‌شود.'}</span></p>
          </div>
        </aside>
        <div className="finance-main card">
          <div className="finance-toolbar">
            <div className="finance-toolbar-title"><i className="fas fa-file-invoice-dollar" /><span>صورتحساب کاربران</span></div>
            <div className="finance-toolbar-actions report-controls">
              <div className="sub-tabs">
                <button type="button" className={`sub-tab-btn${subTab === 'weekly' ? ' active' : ''}`} id="financeSubWeekly" onClick={() => setSubTab('weekly')}><i className="fas fa-calendar-week" /> هفتگی</button>
                <button type="button" className={`sub-tab-btn${subTab === 'monthly' ? ' active' : ''}`} id="financeSubMonthly" onClick={() => setSubTab('monthly')}><i className="fas fa-calendar" /> ماهیانه</button>
              </div>
              {subTab === 'weekly' ? (
                <select className="form-control" id="financeWeekSelect" value={weekId} onChange={(e) => setWeekId(e.target.value)}>
                  {weeks.map((w) => <option key={w._id} value={w._id}>{w.jalaliStart} تا {w.jalaliEnd}</option>)}
                </select>
              ) : (
                <select className="form-control" id="financeMonthSelect" value={monthVal} onChange={(e) => setMonthVal(e.target.value)}>
                  {months.map((m) => <option key={`${m.from}|${m.to}`} value={`${m.from}|${m.to}`}>{m.label}</option>)}
                </select>
              )}
              <input
                className="form-control"
                style={{ minWidth: 180 }}
                placeholder="جستجو نام، شماره، واحد…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {paymentEnabled && (
                <select className="form-control" value={payFilter} onChange={(e) => setPayFilter(e.target.value)} aria-label="وضعیت پرداخت">
                  <option value="">همه (پرداخت‌شده و نشده)</option>
                  <option value="paid">پرداخت‌شده</option>
                  <option value="unpaid">پرداخت‌نشده / ناقص</option>
                </select>
              )}
              <button type="button" className="btn btn-primary btn-sm" id="financePdfAllBtn" onClick={() => downloadPdf()}><i className="fas fa-file-pdf" /> PDF همه</button>
            </div>
          </div>
          <div className={`report-grid finance-summary-grid${hasTotals ? ' has-split-cards' : ''}`} id="financeTotalsBar">
            {hasTotals && (
              <>
                <div className="mini-card"><div className="stat-label">کاربران</div><div className="stat-value">{faDigits(summary.userCount || 0)}</div></div>
                <div className="mini-card"><div className="stat-label">مهمان</div><div className="stat-value">{faDigits(summary.guestCount || 0)}</div></div>
                <div className="mini-card"><div className="stat-label">وعده</div><div className="stat-value">{faDigits(summary.mealCount || 0)}</div></div>
                <div className="mini-card"><div className="stat-label">جمع کل</div><div className="stat-value">{money(summary.grossTotal || 0)}</div></div>
                <div className="mini-card"><div className="stat-label">سهم سازمان ({faDigits(orgSplit)}٪)</div><div className="stat-value">{money(summary.organizationAmount || 0)}</div></div>
                <div className="mini-card"><div className="stat-label">سهم شخص ({faDigits(personalSplit)}٪)</div><div className="stat-value">{money(summary.personalAmount || 0)}</div></div>
                <div className="mini-card"><div className="stat-label">جمع تخفیف</div><div className="stat-value">{money(summary.discountAmount || 0)}</div></div>
                {paymentEnabled && (
                  <>
                    <div className="mini-card"><div className="stat-label">پرداخت‌شده ({faDigits(summary.paidCount || 0)} نفر)</div><div className="stat-value">{money(summary.paidAmount || 0)}</div></div>
                    <div className="mini-card"><div className="stat-label">پرداخت‌نشده ({faDigits(summary.unpaidCount || 0)} نفر)</div><div className="stat-value">{money(summary.unpaidAmount || 0)}</div></div>
                    {Number(summary.reviewAmount) > 0 && (
                      <div className="mini-card"><div className="stat-label">در انتظار تایید رسید</div><div className="stat-value">{money(summary.reviewAmount)}</div></div>
                    )}
                  </>
                )}              </>
            )}
          </div>
          <div className="table-wrap finance-table-wrap" id="financeStatementsWrap">
            {!filteredUsers.length ? (
              <EmptyState icon="fa-file-invoice-dollar" title="صورتحسابی برای این بازه یافت نشد" desc="پس از تایید سفارش‌ها، یا با تغییر عبارت جستجو دوباره امتحان کنید." />
            ) : (
              <table className="table statement-table">
                <thead>
                  <tr>
                    <th>شماره صورتحساب</th>
                    <th>نام</th>
                    <th>نوع</th>
                    <th>واحد</th>
                    <th>وعده</th>
                    <th>مبلغ کل</th>
                    <th>پرداختی سازمان</th>
                    <th>پرداختی شخص</th>
                    {paymentEnabled && <th>وضعیت پرداخت</th>}
                    <th>عملیات</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUsers.map((u) => {
                    const isGuest = u.kind === 'guest';
                    const typeLabel = isGuest ? `مهمان ${u.guestTypeLabel || ''}`.trim() : 'پرسنل';
                    const typeClass = isGuest ? 'guest-type-chip temporary' : 'guest-status-chip active';
                    return (
                      <tr key={u.userKey}>
                        <td className="statement-number-col">{u.statementNumber || '—'}</td>
                        <td style={{ fontWeight: 800 }}>
                          {u.fullName || '-'}
                          {isGuest && u.guestCode && (
                            <div style={{ fontSize: '.75rem', color: 'var(--text-muted)', marginTop: 2 }}>
                              کد: <span className="guest-code-badge">{u.guestCode}</span>
                            </div>
                          )}
                          {u.hasDiscount && (
                            <div style={{ fontSize: '.75rem', color: 'var(--primary)', marginTop: 2 }}>
                              تخفیف
                              {Number(u.discountPercent) > 0 ? ` ${faDigits(u.discountPercent)}٪` : ''}
                              {' '}(−{money(u.discountAmount)})
                            </div>
                          )}
                        </td>
                        <td><span className={typeClass}>{typeLabel}</span></td>
                        <td>{u.department || '-'}</td>
                        <td>{faDigits(u.mealCount || 0)}</td>
                        <td>{money(u.grossTotal)}</td>
                        <td className="statement-org-col">{money(u.organizationAmount)}</td>
                        <td className="statement-personal-col">
                          {money(u.personalAmount)}
                          {u.hasDiscount && Number(u.personalAmountBefore) > Number(u.personalAmount) && (
                            <div style={{ fontSize: '.72rem', color: 'var(--text-muted)', textDecoration: 'line-through' }}>
                              {money(u.personalAmountBefore)}
                            </div>
                          )}
                        </td>
                        {paymentEnabled && (
                          <td>
                            <span className={`badge badge-${BILL_STATUS_CLASS[u.paymentStatus] || 'gray'}`}>{BILL_STATUS_LABEL[u.paymentStatus] || '—'}</span>
                            {Number(u.paidAmount) > 0 && u.paymentStatus !== 'paid' && (
                              <div style={{ fontSize: '.72rem', color: 'var(--text-muted)', marginTop: 2 }}>پرداخت‌شده: {money(u.paidAmount)}</div>
                            )}
                            {Number(u.unpaidAmount) > 0 && u.paymentStatus !== 'unpaid' && (
                              <div style={{ fontSize: '.72rem', color: 'var(--text-muted)' }}>مانده: {money(u.unpaidAmount)}</div>
                            )}
                          </td>
                        )}
                        <TableActions>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={savingKey === u.userKey}
                            onClick={() => openDiscountPopup(u)}
                            title="تخفیف"
                          >
                            <i className={`fas ${savingKey === u.userKey ? 'fa-circle-notch fa-spin' : 'fa-percent'}`} />
                          </button>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => downloadPdf(u.userKey)} title="دانلود PDF"><i className="fas fa-file-pdf" /></button>
                        </TableActions>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
