(function () {
  'use strict';
  var bootEl = document.getElementById('admin-bootstrap');
  var boot = bootEl ? JSON.parse(bootEl.textContent || '{}') : {};
  var Caps = window.PortalCapabilities;
  var adminCapabilities = Caps
    ? Caps.normalizeAdminCapabilities(boot.capabilities, {
      isSuperadmin: !!boot.isSuperadmin,
      role: boot.currentUserRole || '',
      reportsAccess: boot.reportsAccess,
    })
    : (boot.capabilities || { isSuperadmin: !!boot.isSuperadmin, tabs: {}, features: {}, reportsAccess: boot.reportsAccess });
  var isSuperadmin = !!adminCapabilities.isSuperadmin;
  var currentUserId = boot.currentUserId || '';
  var appSettings = boot.appSettings || {};
  var reportsAccess = adminCapabilities.reportsAccess || boot.reportsAccess || { allowed: true, pendingCount: 0, message: null };


let foods = [];
let weeks = [];
let currentWeeklyData = null;
let currentMonthlyData = null;
let orderPagination = { page: 1, limit: 20, total: 0, totalPages: 1 };
let currentSubTab = 'weekly';
let currentWeeklyReportTab = 'personnel';
const VALID_ADMIN_TABS = Caps
  ? Caps.allowedAdminTabs(adminCapabilities)
  : (adminCapabilities?.tabs
    ? Object.entries(adminCapabilities.tabs).filter(([, allowed]) => allowed).map(([name]) => name)
    : ['reports', 'weeks', 'orders', 'foods', 'users', 'departments', 'finance', 'guests', 'announcements']);
if (Caps) Caps.applyAdminSidebarTabs(adminCapabilities);

function applyWorkspaceSettings() {
  const sidebarOrgEl = document.getElementById('sidebarOrgName');
  if (sidebarOrgEl) sidebarOrgEl.textContent = appSettings.organizationName || 'سامانه تغذیه';
}

function weekDateLabel(w) {
  return `${w.jalaliStart} تا ${w.jalaliEnd}`;
}

function weekSelectLabel(w) {
  const prefix = w.isActive ? 'فعال - ' : '';
  return `${prefix}${weekDateLabel(w)}`;
}
function compactMoney(v) {
  return Number(v || 0).toLocaleString('fa-IR');
}
function money(v) {
  var suffix = '\u00A0ت';
  try {
    var raw = getComputedStyle(document.documentElement).getPropertyValue('--toman-suffix').trim().replace(/^["']|["']$/g, '');
    if (raw) suffix = raw;
  } catch (e) { /* ignore */ }
  return compactMoney(v) + suffix;
}
function jdate(v) { return new Date(v).toLocaleDateString('fa-IR-u-ca-persian'); }
function badge(text, cls = 'gray') { return `<span class="badge badge-${cls}">${text}</span>`; }
function tableActionsHtml(buttonsHtml) {
  return `<td class="table-actions-cell"><div class="table-actions">${buttonsHtml}</div></td>`;
}
function saveDoneMessage(isEdit, entity) {
  return isEdit ? `${entity} با موفقیت ویرایش شد.` : `${entity} با موفقیت ثبت شد.`;
}
function renderEmptyState({ icon = 'fa-inbox', title, desc = '' }) {
  return `<div class="empty-state">
    <div class="empty-state-icon"><i class="fas ${esc(icon)}"></i></div>
    <div class="empty-state-title">${esc(title)}</div>
    ${desc ? `<div class="empty-state-desc">${esc(desc)}</div>` : ''}
  </div>`;
}

function reportAccessQuery() {
  if (currentSubTab === 'monthly') {
    const [from, to] = (document.getElementById('monthSelect')?.value || '').split('|');
    return from && to ? `jalaliFrom=${encodeURIComponent(from)}&jalaliTo=${encodeURIComponent(to)}` : 'type=month';
  }
  const weekId = document.getElementById('reportWeekSelect')?.value;
  return weekId ? `weekId=${encodeURIComponent(weekId)}` : 'type=week';
}

async function refreshReportsAccess(query = reportAccessQuery()) {
  const data = await api(`/api/admin/reports/access?${query}`);
  if (data.success && data.data) {
    reportsAccess = data.data;
  }
  applyReportsAccessUi();
  return reportsAccess;
}

function applyReportsAccessUi() {
  const allowed = Boolean(reportsAccess.allowed);
  const banner = document.getElementById('reportsGateBanner');
  const content = document.getElementById('reportsContent');
  const badge = document.getElementById('reportsPendingBadge');
  const gateText = document.getElementById('reportsGateText');

  if (banner) banner.hidden = allowed;
  if (content) content.style.display = '';
  if (gateText && reportsAccess.message) gateText.textContent = reportsAccess.message;
  if (badge) {
    if (!allowed && reportsAccess.pendingCount > 0) {
      badge.style.display = '';
      badge.textContent = reportsAccess.pendingCount.toLocaleString('fa-IR');
    } else {
      badge.style.display = 'none';
    }
  }
}

function updateAdminTabUrl(tabName) {
  if (!VALID_ADMIN_TABS.includes(tabName)) return;
  if (typeof window.__adminNavigate === 'function') {
    window.__adminNavigate(tabName);
    return;
  }
  const path = tabName === 'reports' ? '/admin/reports' : `/admin/${tabName}`;
  window.history.replaceState({ adminTab: tabName }, '', path);
}

function tabFromLocation() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts[0] === 'admin' && VALID_ADMIN_TABS.includes(parts[1])) return parts[1];
  const legacyTab = new URLSearchParams(window.location.search).get('tab');
  if (VALID_ADMIN_TABS.includes(legacyTab)) return legacyTab;
  return null;
}

function activateSidebarTab(tabName) {
  const pane = document.getElementById(`tab-${tabName}`);
  if (!pane) return;
  const link = document.querySelector(`.sidebar-link[data-tab="${tabName}"]`);
  document.querySelectorAll('.sidebar-link').forEach(l => l.classList.remove('active'));
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.remove('active'));
  if (link) link.classList.add('active');
  pane.classList.add('active');
  updateAdminTabUrl(tabName);
}

function goToOrdersForConfirm() {
  activateSidebarTab('orders');
  loadOrders();
  notify(reportsAccess.message || 'ابتدا همه سفارش‌ها را تایید کنید.', 'warning', 'گزارش‌ها');
}

async function openAdminTab(tabName) {
  if (!VALID_ADMIN_TABS.includes(tabName)) {
    tabName = VALID_ADMIN_TABS[0] || 'orders';
  }
  if (tabName === 'reports') {
    await loadWeeks();
    await refreshReportsAccess();
  }
  activateSidebarTab(tabName);
  document.body.classList.toggle('admin-guests-tab', tabName === 'guests');
  if (!document.getElementById(`tab-${tabName}`)) return;
  if (tabName === 'reports') loadWeeklyReport();
  if (tabName === 'weeks') loadWeeksManager();
  if (tabName === 'users') loadUsers();
  if (tabName === 'departments') loadDepts();
  if (tabName === 'announcements') loadAnnouncementsAdmin();
  if (tabName === 'guests') loadGuestsAdmin();
  if (tabName === 'finance') {
    await loadFinanceSettings();
    await initFinanceStatementsPanel();
  }
  if (tabName === 'orders') loadOrders();
  if (tabName === 'foods') loadFoods();
}

/* ===== SIDEBAR ===== */
document.querySelectorAll('.sidebar-link[data-tab]').forEach(link => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    openAdminTab(link.dataset.tab);
  });
});

/* ===== WEEKS selector ===== */
async function loadWeeks() {
  const data = await api('/api/admin/weeks?noSync=true');
  weeks = data.success ? data.data : [];
  const reportWeeks = weeks.filter(w => !w.isActive && w.status !== 'active');
  const options = reportWeeks.length
    ? reportWeeks.map(w => `<option value="${w._id}">${esc(weekSelectLabel(w))}</option>`).join('')
    : '<option value="">هفتهٔ غیرفعالی وجود ندارد</option>';
  ['reportWeekSelect'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      const previousValue = el.value;
      el.innerHTML = options;
      const previousStillExists = reportWeeks.some(w => String(w._id) === String(previousValue));
      el.value = previousStillExists ? previousValue : (reportWeeks[0]?._id || '');
    }
  });
}

/* ===== REPORTS ===== */
function switchSubTab(tab) {
  currentSubTab = tab;
  document.querySelectorAll('.sub-tab-btn').forEach(b => b.classList.toggle('active', b.dataset.sub === tab));
  document.querySelectorAll('.sub-pane').forEach(p => p.classList.remove('active'));
  const pane = document.getElementById(`sub-${tab}`);
  if (pane) pane.classList.add('active');
  updateReportControls();
  if (tab === 'weekly') {
    if (currentWeeklyReportTab === 'supplier') loadSupplierReport();
    else loadWeeklyReport();
  }
  if (tab === 'monthly') loadMonthlyBySelect();
}

function switchWeeklyReportTab(tab) {
  currentWeeklyReportTab = tab === 'supplier' ? 'supplier' : 'personnel';
  document.querySelectorAll('.weekly-report-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.weeklyReport === currentWeeklyReportTab);
  });
  const personnelPane = document.getElementById('weeklyPersonnelPane');
  const supplierPane = document.getElementById('weeklySupplierPane');
  if (personnelPane) personnelPane.hidden = currentWeeklyReportTab !== 'personnel';
  if (supplierPane) supplierPane.hidden = currentWeeklyReportTab !== 'supplier';
  updateReportControls();
  if (currentWeeklyReportTab === 'supplier') loadSupplierReport();
  else loadWeeklyReport();
}

function updateReportControls() {
  const weekSelect = document.getElementById('reportWeekSelect');
  const pdfBtn = document.getElementById('pdfBtn');
  if (weekSelect) weekSelect.style.display = currentSubTab === 'weekly' ? '' : 'none';
  if (pdfBtn) {
    if (currentSubTab === 'weekly' && currentWeeklyReportTab === 'supplier') {
      pdfBtn.innerHTML = '<i class="fas fa-file-pdf"></i> PDF تامین‌کننده';
      pdfBtn.title = 'دانلود گزارش آماده‌سازی غذا (بدون امضا)';
    } else {
      pdfBtn.innerHTML = '<i class="fas fa-file-pdf"></i> دانلود PDF';
      pdfBtn.title = '';
    }
  }
}

function onReportWeekChange() {
  if (currentSubTab !== 'weekly') return;
  if (currentWeeklyReportTab === 'supplier') loadSupplierReport();
  else loadWeeklyReport();
}

async function loadSupplierReport() {
  await refreshReportsAccess();
  if (!reportsAccess.allowed) {
    const wrap = document.getElementById('supplierReportWrap');
    if (wrap) wrap.innerHTML = '';
    return;
  }
  const wrap = document.getElementById('supplierReportWrap');
  if (!wrap) return;
  const weekId = document.getElementById('reportWeekSelect')?.value;
  const query = weekId ? `weekId=${encodeURIComponent(weekId)}` : 'type=week';
  wrap.innerHTML = '<div style="padding:28px;text-align:center"><div class="spinner"></div></div>';
  const data = await api(`/api/admin/reports/supplier?${query}`);
  if (!data.success) {
    wrap.innerHTML = `<div class="empty-state"><p>${esc(data.message || 'خطا در دریافت گزارش تامین‌کننده')}</p><p style="font-size:.8rem;color:var(--text-muted);margin-top:8px">اگر تازه به‌روزرسانی کرده‌اید، سرور را یک‌بار restart کنید.</p></div>`;
    return;
  }
  renderSupplierReport(data.data);
}

function renderSupplierReport(report) {
  const wrap = document.getElementById('supplierReportWrap');
  if (!wrap) return;
  const days = report.byDayPrep || [];
  const totals = report.prepTotals || { totalMeals: 0, userMeals: 0, guestMeals: 0 };
  const hasMeals = days.some((day) => (day.foods || []).length > 0);

  if (!hasMeals) {
    wrap.innerHTML = renderEmptyState({
      icon: 'fa-kitchen-set',
      title: 'سفارش تاییدشده‌ای برای این هفته نیست',
      desc: 'پس از تایید سفارش‌های پرسنل و مهمان، تعداد پرس‌ها اینجا نمایش داده می‌شود.',
    });
    return;
  }

  const summary = `
    <div class="supplier-summary-grid no-print">
      <div class="supplier-summary-card"><span class="supplier-summary-val">${Number(totals.totalMeals || 0).toLocaleString('fa-IR')}</span><span class="supplier-summary-label">جمع کل پرس</span></div>
      <div class="supplier-summary-card"><span class="supplier-summary-val">${Number(totals.userMeals || 0).toLocaleString('fa-IR')}</span><span class="supplier-summary-label">پرسنل</span></div>
      <div class="supplier-summary-card"><span class="supplier-summary-val">${Number(totals.guestMeals || 0).toLocaleString('fa-IR')}</span><span class="supplier-summary-label">مهمان</span></div>
    </div>`;

  const dayBlocks = days.map((day) => {
    const foods = day.foods || [];
    if (!foods.length) {
      return `<div class="supplier-day-card is-empty">
        <div class="supplier-day-head"><span>${esc(day.jalaliDate)}</span><span class="supplier-day-total">۰ پرس</span></div>
        <div class="supplier-day-empty">بدون سفارش</div>
      </div>`;
    }
    const rows = foods.map((food, index) => `
      <tr>
        <td>${(index + 1).toLocaleString('fa-IR')}</td>
        <td class="col-name" style="text-align:right;font-weight:700">${esc(food.foodName)}</td>
        <td class="col-total"><strong>${Number(food.count || 0).toLocaleString('fa-IR')}</strong></td>
      </tr>`).join('');
    return `<div class="supplier-day-card">
      <div class="supplier-day-head">
        <span><i class="fas fa-calendar-day"></i> ${esc(day.jalaliDate)}</span>
        <span class="supplier-day-total">${Number(day.totalMeals || 0).toLocaleString('fa-IR')} پرس</span>
      </div>
      <div class="table-wrap" style="border:none;border-radius:0">
        <table class="report-table">
          <thead><tr><th>#</th><th style="text-align:right">نام غذا</th><th>تعداد پرس</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="supplier-day-split">پرسنل: ${Number(day.userMeals || 0).toLocaleString('fa-IR')} — مهمان: ${Number(day.guestMeals || 0).toLocaleString('fa-IR')}</div>
    </div>`;
  }).join('');

  wrap.innerHTML = `${summary}<div class="supplier-days-grid">${dayBlocks}</div>`;
}

async function loadWeeklyReport() {
  await refreshReportsAccess();
  if (!reportsAccess.allowed) {
    document.getElementById('weeklyReportWrap').innerHTML = '';
    document.getElementById('dailyStatsGrid').innerHTML = '';
    return;
  }
  const weekId = document.getElementById('reportWeekSelect')?.value;
  const query = weekId ? `weekId=${encodeURIComponent(weekId)}` : 'type=week';
  document.getElementById('weeklyReportWrap').innerHTML = '<div style="padding:28px;text-align:center"><div class="spinner"></div></div>';
  document.getElementById('dailyStatsGrid').innerHTML = '';
  const data = await api(`/api/admin/reports?${query}`);
  if (!data.success) { document.getElementById('weeklyReportWrap').innerHTML = '<div class="empty-state"><p>خطا در دریافت گزارش</p></div>'; return; }
  currentWeeklyData = data.data;
  document.getElementById('printTitleWeekly').textContent = `گزارش هفتگی — ${data.data.range.jalaliStart} تا ${data.data.range.jalaliEnd}`;
  renderWeeklyTable(data.data);
  renderDailyStats(data.data);
}

function groupReportUsersByDepartment(users) {
  const map = new Map();
  users.forEach((u) => {
    const dept = u.department || 'بدون واحد';
    if (!map.has(dept)) map.set(dept, []);
    map.get(dept).push(u);
  });
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'fa'));
}

function renderWeeklyTable(r) {
  const wrap = document.getElementById('weeklyReportWrap');
  const byUser = (r.byUser || []).filter((u) => Number(u.total || 0) > 0);
  const reportDays = r.days || byUser[0]?.days || [];
  const dayHeaders = reportDays.map(d => `<th>${d.jalaliDate}</th>`).join('');
  const colSpan = reportDays.length + 4;
  const foodLabel = (food) => (food && typeof food === 'object' ? (food.name || '-') : food);
  const rows = groupReportUsersByDepartment(byUser).flatMap(([dept, users]) => {
    const sorted = users.slice().sort((a, b) => String(a.fullName || '').localeCompare(String(b.fullName || ''), 'fa'));
    const header = `<tr class="dept-group-row"><td colspan="${colSpan}" style="background:var(--primary-bg);font-weight:800;text-align:right;padding:10px 12px">${esc(dept)} <span style="font-weight:600;color:var(--text-muted);font-size:.82rem">(${sorted.length.toLocaleString('fa-IR')} نفر)</span></td></tr>`;
    const userRows = sorted.map(u => `
    <tr>
      <td style="text-align:right;font-weight:700">${esc(u.fullName)}</td>
      <td>${esc(u.department)}</td>
      ${reportDays.map(reportDay => {
        const day = (u.days || []).find(d => d.jalaliDate === reportDay.jalaliDate);
        if (!day?.foods?.length) return '<td class="report-day-cell">-</td>';
        return `<td class="report-day-cell">${day.foods.map((food) => `<div class="report-food-item">${esc(foodLabel(food))}</div>`).join('')}</td>`;
      }).join('')}
      <td class="col-total"><strong>${Number(u.total || 0).toLocaleString('fa-IR')}</strong></td>
      <td class="col-price" title="${money(u.totalPrice || 0)}">${compactMoney(u.totalPrice || 0)}</td>
    </tr>`).join('');
    return header + userRows;
  }).join('');
  const missingTable = renderMissingUsersTable(r);
  const guestTable = renderGuestWeeklyTable(r);
  if (!rows && !missingTable && !guestTable) {
    wrap.innerHTML = '<div class="empty-state"><p>برای این هفته سفارشی ثبت نشده است.</p></div>';
    return;
  }
  const mainTable = rows ? `<div class="table-wrap report-table-scroll">
    <table class="report-table report-table-wide">
      <thead><tr><th class="col-name" style="text-align:right">نام فرد</th><th>واحد</th>${dayHeaders}<th class="col-total">جمع وعده</th><th class="col-price">هزینه (ت)</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>` : '<div class="empty-state"><p>برای این بازه سفارشی ثبت نشده است.</p></div>';
  wrap.innerHTML = mainTable + missingTable + guestTable;
}

function renderGuestWeeklyTable(r) {
  const byGuest = r.byGuest || [];
  const reportDays = r.days || byGuest[0]?.days || [];
  if (!byGuest.length) return '';
  const dayHeaders = reportDays.map((d) => `<th>${d.jalaliDate}</th>`).join('');
  const colSpan = reportDays.length + 5;
  const rows = byGuest.map((guest) => `
    <tr>
      <td><span class="guest-code-badge">${esc(guest.guestCode)}</span></td>
      <td style="text-align:right;font-weight:700">${esc(guest.fullName)}</td>
      <td>${esc(guest.guestTypeLabel || (guest.guestType === 'permanent' ? 'دائم' : 'موقت'))}</td>
      ${reportDays.map((reportDay) => {
        const day = (guest.days || []).find((d) => d.jalaliDate === reportDay.jalaliDate);
        if (!day?.foods?.length) return '<td class="report-day-cell">-</td>';
        return `<td class="report-day-cell">${day.foods.map((food) => `<div class="report-food-item">${esc(food)}</div>`).join('')}</td>`;
      }).join('')}
      <td class="col-total"><strong>${Number(guest.total || 0).toLocaleString('fa-IR')}</strong></td>
      <td class="col-price" title="${money(guest.totalPrice || 0)}">${compactMoney(guest.totalPrice || 0)}</td>
    </tr>`).join('');
  return `
  <div class="card mt-3">
    <div class="card-header">
      <div class="card-title"><i class="fas fa-user-tag" style="margin-left:8px;color:var(--primary)"></i> گزارش مهمان‌ها</div>
      <span class="badge badge-primary">${byGuest.length.toLocaleString('fa-IR')} مهمان</span>
    </div>
    <div class="card-body" style="padding:0">
      <div class="table-wrap report-table-scroll" style="border:none;border-radius:0;background:transparent">
        <table class="report-table report-table-wide">
          <thead><tr><th>کد مهمان</th><th class="col-name" style="text-align:right">نام مهمان</th><th>نوع</th>${dayHeaders}<th class="col-total">جمع وعده</th><th class="col-price">هزینه (ت)</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="${colSpan}" class="empty-cell">سفارش مهمان ثبت نشده</td></tr>`}</tbody>
        </table>
      </div>
    </div>
  </div>`;
}

/* Separate table for users who did not place any order in the range */
function renderMissingUsersTable(r) {
  const missing = r.missingUsers || {};
  const entries = Object.entries(missing)
    .map(([dept, names]) => [dept, names.filter((n) => String(n || '').toLowerCase() !== 'superadmin')])
    .filter(([, names]) => names.length);
  if (!entries.length) return '';
  const totalMissing = entries.reduce((sum, [, names]) => sum + names.length, 0);
  const rows = entries.sort((a, b) => a[0].localeCompare(b[0], 'fa')).flatMap(([dept, names]) => {
    const sortedNames = names.slice().sort((a, b) => String(a).localeCompare(String(b), 'fa'));
    const header = `<tr class="dept-group-row"><td colspan="2" style="background:var(--primary-bg);font-weight:800;text-align:right;padding:10px 12px">${esc(dept)} <span style="font-weight:600;color:var(--text-muted);font-size:.82rem">(${sortedNames.length.toLocaleString('fa-IR')} نفر)</span></td></tr>`;
    const nameRows = sortedNames.map((name) => `
    <tr>
      <td style="text-align:right;font-weight:700">${esc(name)}</td>
      <td>${esc(dept)}</td>
    </tr>`).join('');
    return header + nameRows;
  }).join('');
  return `
  <div class="card no-order-card mt-3">
    <div class="card-header">
      <div class="card-title"><i class="fas fa-user-slash" style="margin-left:8px;color:var(--danger)"></i> افراد بدون سفارش</div>
      <span class="badge badge-danger">${totalMissing.toLocaleString('fa-IR')} نفر</span>
    </div>
    <div class="card-body" style="padding:0">
      <div class="table-wrap" style="border:none;border-radius:0;background:transparent">
        <table class="report-table no-order-table">
          <thead><tr><th style="text-align:right">نام فرد</th><th>واحد</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
  </div>`;
}

function renderDailyStats(r) {
  const grid = document.getElementById('dailyStatsGrid');
  if (!grid) return;
  const days = r.byDayPrep || [];
  const hasMeals = days.some((day) => (day.foods || []).length > 0);
  if (!hasMeals) { grid.innerHTML = ''; return; }

  grid.innerHTML = days.map((day) => {
    const foods = day.foods || [];
    const rows = foods.map((food) =>
      `<div class="dsc-row"><span class="dsc-food-name" title="${esc(food.foodName)}">${esc(food.foodName)}</span><strong class="dsc-food-count">${Number(food.count || 0).toLocaleString('fa-IR')}</strong></div>`
    ).join('');
    const total = Number(day.totalMeals || 0);
    const splitNote = `<div class="dsc-split">پرسنل: ${Number(day.userMeals || 0).toLocaleString('fa-IR')} — مهمان: ${Number(day.guestMeals || 0).toLocaleString('fa-IR')}</div>`;
    return `<div class="dsc${foods.length ? '' : ' is-empty'}">
      <div class="dsc-head">${esc(day.jalaliDate)}</div>
      <div class="dsc-body">${rows || '<div class="dsc-empty">بدون سفارش</div>'}</div>
      <div class="dsc-total">جمع: ${total.toLocaleString('fa-IR')} پرس</div>
      ${splitNote}
    </div>`;
  }).join('');
}

async function loadMonthlyBySelect() {
  const sel = document.getElementById('monthSelect');
  if (!sel?.value) {
    await buildMonthOptions();
    if (!sel?.value) {
      showMonthlyReportPlaceholder();
      return;
    }
  }
  const val = sel.value;
  const [from, to] = val.split('|');
  if (!from || !to) {
    showMonthlyReportPlaceholder();
    return;
  }
  await refreshReportsAccess();
  if (!reportsAccess.allowed) {
    document.getElementById('monthlyReportWrap').innerHTML = '';
    return;
  }
  document.getElementById('monthlyReportWrap').innerHTML = '<div style="padding:28px;text-align:center"><div class="spinner"></div></div>';
  const data = await api(`/api/admin/reports?jalaliFrom=${encodeURIComponent(from)}&jalaliTo=${encodeURIComponent(to)}`);
  if (!data.success) {
    document.getElementById('monthlyReportWrap').innerHTML = `<div class="alert alert-danger">${esc(data.message || 'خطا در دریافت گزارش')}</div>`;
    return;
  }
  currentMonthlyData = data.data;
  renderMonthlyTable(data.data);
  document.getElementById('printTitleMonthly').textContent = `گزارش ماهیانه — ${data.data.range.jalaliStart} تا ${data.data.range.jalaliEnd}`;
}

function renderMonthlyTable(r) {
  const wrap = document.getElementById('monthlyReportWrap');
  const byUser = (r.byUser || []);
  const rows = byUser
    .map((u) => ({
      name: u.fullName || u.username || '-',
      department: u.department || 'بدون واحد',
      count: Number(u.total || 0),
      price: Number(u.totalPrice || 0),
    }))
    .filter((u) => u.count > 0 || u.price > 0)
    .sort((a, b) => b.count - a.count || b.price - a.price);
  if (!rows.length) {
    wrap.innerHTML = renderEmptyState({
      icon: 'fa-calendar-xmark',
      title: 'سفارش تاییدشده‌ای در این ماه ثبت نشده',
      desc: 'فقط سفارش‌های تایید شده در گزارش مالی نمایش داده می‌شوند.',
    });
    return;
  }
  const totalCount = rows.reduce((s, u) => s + u.count, 0);
  const totalPrice = rows.reduce((s, u) => s + u.price, 0);
  const guestRows = (r.byGuest || [])
    .map((guest) => ({
      code: guest.guestCode || '-',
      name: guest.fullName || '-',
      type: guest.guestTypeLabel || (guest.guestType === 'permanent' ? 'دائم' : 'موقت'),
      count: Number(guest.total || 0),
      price: Number(guest.totalPrice || 0),
    }))
    .filter((guest) => guest.count > 0 || guest.price > 0)
    .sort((a, b) => b.count - a.count || b.price - a.price);
  const guestTotalCount = guestRows.reduce((s, guest) => s + guest.count, 0);
  const guestTotalPrice = guestRows.reduce((s, guest) => s + guest.price, 0);
  wrap.innerHTML = `<div class="table-wrap report-table-scroll">
    <table class="report-table">
      <thead><tr><th>#</th><th class="col-name" style="text-align:right">نام فرد</th><th>واحد</th><th class="col-total">جمع وعده</th><th class="col-price">هزینه (ت)</th></tr></thead>
      <tbody>
        ${rows.map((u, i) => `<tr><td>${(i + 1).toLocaleString('fa-IR')}</td><td class="col-name" style="text-align:right;font-weight:700">${esc(u.name)}</td><td>${esc(u.department)}</td><td class="col-total">${u.count.toLocaleString('fa-IR')}</td><td class="col-price" title="${money(u.price)}">${compactMoney(u.price)}</td></tr>`).join('')}
        <tr class="report-total-row">
          <td colspan="3" style="text-align:right">جمع کل</td>
          <td class="col-total">${totalCount.toLocaleString('fa-IR')}</td>
          <td class="col-price" title="${money(totalPrice)}">${compactMoney(totalPrice)}</td>
        </tr>
      </tbody>
    </table></div>
    ${guestRows.length ? `<div class="card mt-3">
      <div class="card-header">
        <div class="card-title"><i class="fas fa-user-tag" style="margin-left:8px;color:var(--primary)"></i> گزارش ماهیانه مهمان‌ها</div>
      </div>
      <div class="card-body" style="padding:0">
        <div class="table-wrap report-table-scroll" style="border:none;border-radius:0;background:transparent">
          <table class="report-table">
            <thead><tr><th>#</th><th>کد مهمان</th><th class="col-name" style="text-align:right">نام مهمان</th><th>نوع</th><th class="col-total">جمع وعده</th><th class="col-price">هزینه (ت)</th></tr></thead>
            <tbody>
              ${guestRows.map((guest, i) => `<tr><td>${(i + 1).toLocaleString('fa-IR')}</td><td><span class="guest-code-badge">${esc(guest.code)}</span></td><td class="col-name" style="text-align:right;font-weight:700">${esc(guest.name)}</td><td>${esc(guest.type)}</td><td class="col-total">${guest.count.toLocaleString('fa-IR')}</td><td class="col-price" title="${money(guest.price)}">${compactMoney(guest.price)}</td></tr>`).join('')}
              <tr class="report-total-row">
                <td colspan="4" style="text-align:right">جمع کل مهمان</td>
                <td class="col-total">${guestTotalCount.toLocaleString('fa-IR')}</td>
                <td class="col-price" title="${money(guestTotalPrice)}">${compactMoney(guestTotalPrice)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>` : ''}`;
}

function showMonthlyReportPlaceholder() {
  const wrap = document.getElementById('monthlyReportWrap');
  if (!wrap) return;
  wrap.innerHTML = renderEmptyState({
    icon: 'fa-calendar-days',
    title: 'انتخاب ماه گزارش',
    desc: 'از فهرست بالا، ماه شمسی مورد نظر را انتخاب کنید تا گزارش ماهیانه نمایش داده شود.',
  });
}

async function buildMonthOptions() {
  const sel = document.getElementById('monthSelect');
  if (!sel) return;
  sel.innerHTML = '<option value="">در حال بارگذاری ماه‌ها...</option>';
  const data = await api('/api/admin/reports/months');
  const months = data.success ? data.data : [];
  if (!months.length) {
    sel.innerHTML = '<option value="">ماهی با سفارش تاییدشده وجود ندارد</option>';
    document.getElementById('monthlyReportWrap').innerHTML = renderEmptyState({
      icon: 'fa-chart-column',
      title: 'گزارش ماهیانه در دسترس نیست',
      desc: 'هنوز سفارشی در سامانه ثبت نشده است. پس از ثبت سفارش توسط کاربران، گزارش‌های ماهانه در این بخش نمایش داده می‌شوند.',
    });
    return;
  }
  sel.innerHTML = months
    .map(m => `<option value="${m.from}|${m.to}">${esc(m.label)} (${Number(m.count || 0).toLocaleString('fa-IR')} سفارش تاییدشده)</option>`)
    .join('');
  if (months.length) sel.selectedIndex = 0;
  if (currentSubTab === 'monthly') loadMonthlyBySelect();
}

/* ===== PDF Download ===== */
async function downloadPdf() {
  await refreshReportsAccess();
  if (!reportsAccess.allowed) {
    notify(reportsAccess.message || 'ابتدا همه سفارش‌ها را تایید کنید.', 'warning', 'PDF');
    return;
  }
  const btn = document.getElementById('pdfBtn');
  btn.disabled = true;
  btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> در حال ساخت PDF...';
  try {
    let url = '/api/admin/reports/pdf?';
    if (currentSubTab === 'monthly') {
      const val = document.getElementById('monthSelect')?.value;
      if (!val) {
        notify('ابتدا یک ماه انتخاب کنید', 'warning', 'PDF');
        return;
      }
      const [from, to] = val.split('|');
      url += `jalaliFrom=${encodeURIComponent(from)}&jalaliTo=${encodeURIComponent(to)}`;
    } else {
      const weekId = document.getElementById('reportWeekSelect')?.value;
      if (currentWeeklyReportTab === 'supplier') {
        url = '/api/admin/reports/supplier/pdf?';
        url += weekId ? `weekId=${encodeURIComponent(weekId)}` : 'type=week';
      } else {
        url = '/api/admin/reports/pdf?';
        url += weekId ? `weekId=${encodeURIComponent(weekId)}` : 'type=week';
      }
    }
    const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/pdf, application/json' } });
    if (res.status === 401) { window.location.replace('/login?expired=1'); return; }
    const contentType = res.headers.get('Content-Type') || '';
    if (!res.ok) {
      let msg = 'خطا در ساخت PDF';
      if (contentType.includes('application/json')) {
        const err = await res.json().catch(() => ({}));
        msg = err.message || err.detail || msg;
      } else {
        const text = await res.text().catch(() => '');
        if (text.includes('در دسترس نمی')) msg = 'سامانه موقتاً در دسترس نیست — چند لحظه بعد دوباره تلاش کنید';
      }
      notify(msg, 'error', 'PDF');
      return;
    }
    if (!contentType.includes('pdf') && !contentType.includes('octet-stream')) {
      notify('پاسخ سرور فایل PDF نیست — احتمالاً خطای موقت سامانه', 'error', 'PDF');
      return;
    }
    const blob = await res.blob();
    const dispo = res.headers.get('Content-Disposition') || '';
    const match = dispo.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : `report-${Date.now()}.pdf`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
    notify('PDF با موفقیت دانلود شد.', 'success');
  } catch {
    notify('خطا در ساخت PDF', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fas fa-file-pdf"></i> دانلود PDF';
  }
}

/* ===== WEEKS MANAGER ===== */
async function loadWeeksManager() {
  const data = await api('/api/admin/weeks?noSync=true');
  weeks = data.success ? data.data : [];
  await loadAllFoods();
  renderWeeksManager();
}

const persianMonthNames = ['فروردین','اردیبهشت','خرداد','تیر','مرداد','شهریور','مهر','آبان','آذر','دی','بهمن','اسفند'];
const expandedWeekNodes = new Set();

function jalaliYearMonth(dateValue) {
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian', { year: 'numeric', month: 'numeric' })
    .formatToParts(new Date(dateValue));
  const pick = (type) => Number((parts.find(p => p.type === type) || {}).value || 0);
  return { year: pick('year'), month: pick('month') };
}

function renderWeekCard(w) {
  return `
    <div class="week-card ${w.isActive ? 'is-active' : ''}" id="wcard-${w._id}">
      <div class="week-card-head">
        <div class="week-card-meta">
          <span class="week-card-name">${esc(weekDateLabel(w))}</span>
          ${w.isActive ? '<span class="badge badge-success"><i class="fas fa-circle" style="font-size:.5rem"></i> فعال</span>' : ''}
        </div>
        <div class="week-card-actions">
          <button class="btn btn-outline btn-sm" onclick="toggleWeekEditor('${w._id}')">
            <i class="fas fa-utensils"></i> مدیریت غذاها
          </button>
          ${!w.isActive ? `<button class="btn btn-success btn-sm" onclick="activateWeek('${w._id}')">
            <i class="fas fa-check-circle"></i> فعال کردن
          </button>` : ''}
          <button class="btn btn-danger btn-sm" onclick="deleteWeek('${w._id}')">
            <i class="fas fa-trash-alt"></i>
          </button>
        </div>
      </div>
      <div class="week-menu-editor" id="weditor-${w._id}">
        <div class="day-checkboxes" id="wdays-${w._id}"><div style="text-align:center;padding:20px"><div class="spinner"></div></div></div>
        <div style="text-align:left;margin-top:16px">
          <button class="btn btn-primary" onclick="saveWeekMenu('${w._id}')">
            <i class="fas fa-save"></i> ذخیره تغییرات منو
          </button>
        </div>
      </div>
    </div>`;
}

function renderWeeksManager() {
  const wrap = document.getElementById('weeksListWrap');
  if (!weeks.length) {
    wrap.innerHTML = `<div class="empty-state"><i class="fas fa-calendar-times"></i><p>هیچ هفته‌ای تعریف نشده است.</p></div>`;
    return;
  }

  // Build the year -> month -> weeks tree (grouped by the week's start date)
  const tree = new Map();
  for (const w of weeks) {
    const { year, month } = jalaliYearMonth(w.startDate);
    if (!tree.has(year)) tree.set(year, new Map());
    const months = tree.get(year);
    if (!months.has(month)) months.set(month, []);
    months.get(month).push(w);
  }

  // Default expansion: the year/month of the active week (or today's month)
  if (!expandedWeekNodes.size) {
    const anchor = weeks.find(w => w.isActive)?.startDate || new Date();
    const { year, month } = jalaliYearMonth(anchor);
    expandedWeekNodes.add(`y${year}`);
    expandedWeekNodes.add(`y${year}m${month}`);
  }

  const years = [...tree.keys()].sort((a, b) => b - a);
  wrap.innerHTML = `<div class="week-tree">${years.map(year => {
    const months = tree.get(year);
    const yearKey = `y${year}`;
    const yearOpen = expandedWeekNodes.has(yearKey);
    const yearCount = [...months.values()].reduce((sum, list) => sum + list.length, 0);
    const monthKeys = [...months.keys()].sort((a, b) => a - b);
    return `
    <div class="tree-year ${yearOpen ? 'open' : ''}" id="node-${yearKey}">
      <button type="button" class="tree-node-head tree-year-head" onclick="toggleWeekNode('${yearKey}')">
        <i class="fas fa-chevron-left tree-arrow"></i>
        <i class="fas fa-calendar"></i>
        <span>سال ${year.toLocaleString('fa-IR', { useGrouping: false })}</span>
        <span class="tree-count">${yearCount.toLocaleString('fa-IR')} هفته</span>
      </button>
      <div class="tree-children">
        ${monthKeys.map(month => {
          const monthKey = `y${year}m${month}`;
          const monthOpen = expandedWeekNodes.has(monthKey);
          const list = months.get(month).slice().sort((a, b) => new Date(a.startDate) - new Date(b.startDate));
          const hasActive = list.some(w => w.isActive);
          return `
          <div class="tree-month ${monthOpen ? 'open' : ''}" id="node-${monthKey}">
            <button type="button" class="tree-node-head tree-month-head" onclick="toggleWeekNode('${monthKey}')">
              <i class="fas fa-chevron-left tree-arrow"></i>
              <i class="far fa-calendar-alt"></i>
              <span>${persianMonthNames[month - 1] || ''}</span>
              <span class="tree-count">${list.length.toLocaleString('fa-IR')} هفته</span>
              ${hasActive ? '<span class="badge badge-success">هفته فعال</span>' : ''}
            </button>
            <div class="tree-children tree-weeks">
              ${list.map(renderWeekCard).join('')}
            </div>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  }).join('')}</div>`;
}

function toggleWeekNode(key) {
  const node = document.getElementById(`node-${key}`);
  if (!node) return;
  if (expandedWeekNodes.has(key)) {
    expandedWeekNodes.delete(key);
    node.classList.remove('open');
  } else {
    expandedWeekNodes.add(key);
    node.classList.add('open');
  }
}

function toggleWeekEditor(weekId) {
  const editor = document.getElementById(`weditor-${weekId}`);
  if (editor.style.display === 'block') {
    editor.style.display = 'none';
  } else {
    editor.style.display = 'block';
    loadWeekDays(weekId);
  }
}

async function loadWeekDays(weekId) {
  const container = document.getElementById(`wdays-${weekId}`);
  const data = await api(`/api/menu/weeks/${encodeURIComponent(weekId)}?scope=admin`);
  if (!data.success || !data.data?.days) {
    container.innerHTML = '<div class="empty-state"><p>اطلاعات روزها یافت نشد.</p></div>'; return;
  }
  container.innerHTML = data.data.days.map(day => {
    const existingMap = {};
    day.items.forEach(item => { existingMap[String(item.foodId?._id || item.foodId)] = String(item._id); });
    return `<div class="day-box">
      <div class="day-box-head">${day.dayId?.name || ''} — ${jdate(day.date)}</div>
      <div class="day-box-body" data-daily-menu-id="${day._id}">
        ${foods.map(f => {
          const fid = String(f._id);
          const mid = existingMap[fid] || '';
          return `<label class="food-check-label">
            <input type="checkbox" value="${fid}" data-mid="${mid}" ${mid ? 'checked' : ''}> ${esc(f.name)}
          </label>`;
        }).join('')}
      </div>
    </div>`;
  }).join('');
}

async function saveWeekMenu(weekId) {
  const editor = document.getElementById(`weditor-${weekId}`);
  for (const box of editor.querySelectorAll('[data-daily-menu-id]')) {
    const dailyMenuId = box.dataset.dailyMenuId;
    for (const cb of box.querySelectorAll('input[type="checkbox"]')) {
      const foodId = cb.value;
      const mid = cb.dataset.mid;
      if (cb.checked && !mid) {
        await api('/api/admin/menu-items', { method: 'POST', body: JSON.stringify({ dailyMenuId, foodId, maxCapacity: 0 }) });
      } else if (!cb.checked && mid) {
        await api(`/api/admin/menu-items/${mid}`, { method: 'DELETE' });
      }
    }
  }
  notify('منو با موفقیت ذخیره شد.');
  loadWeekDays(weekId);
}

async function activateWeek(weekId) {
  const data = await api(`/api/admin/weeks/${weekId}/activate`, { method: 'POST' });
  if (data.success) { await loadWeeksManager(); notify('هفته فعال شد.'); }
  else notify(data.message || 'خطا', 'error');
}

async function deleteWeek(weekId) {
  if (!(await confirmAction({
    title: 'حذف کامل هفته؟',
    text: 'تمام منوها و سفارش‌های وابسته به این هفته حذف می‌شوند.',
    confirmText: 'حذف هفته',
    icon: 'warning',
  }))) return;
  const data = await api(`/api/admin/weeks/${weekId}`, { method: 'DELETE' });
  if (data.success) { await loadWeeksManager(); notify(data.message || 'هفته حذف شد.'); }
  else notify(data.message || 'خطا', 'error');
}

async function createCurrentWeek() {
  const data = await api('/api/admin/weeks/current', { method: 'POST', body: JSON.stringify({ count: 5 }) });
  if (data.success) { await loadWeeksManager(); notify(data.message || 'هفته جاری ساخته شد.'); }
  else notify(data.message || 'خطا', 'error');
}

/* ===== ORDERS ===== */
async function confirmAllOrders(btn) {
  if (!(await confirmAction({
    title: 'تایید همه سفارش‌های در انتظار؟',
    text: 'تمام سفارش‌هایی که هنوز تایید نشده‌اند یکجا تایید می‌شوند. بعد از تایید، دسترسی به گزارش‌ها باز می‌شود.',
    confirmText: 'تایید همه سفارش‌ها',
    icon: 'question',
  }))) return;
  btn.disabled = true;
  btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> در حال تایید...';
  const data = await api('/api/orders/admin/confirm-week', { method: 'POST', body: JSON.stringify({ scope: 'all' }) });
  btn.disabled = false;
  btn.innerHTML = '<i class="fas fa-check-double"></i> تایید همه سفارش‌های در انتظار';
  if (data.success) {
    notify(data.message || `${data.count} سفارش تایید شد.`);
    await refreshReportsAccess();
    refreshReportViews();
    loadOrders();
    if (reportsAccess.allowed) {
      notify('اکنون می‌توانید به بخش گزارش‌ها دسترسی داشته باشید.', 'success', 'گزارش‌ها');
    }
  } else {
    notify(data.message || 'خطا در تایید', 'error');
  }
}

async function loadOrders(page = orderPagination.page || 1) {
  const orderNumber = document.getElementById('orderSearchInput')?.value.trim();
  const params = new URLSearchParams({
    page: String(page),
    limit: String(orderPagination.limit || 20),
  });
  if (orderNumber) params.set('orderNumber', orderNumber);
  const url = `/api/orders/admin/all?${params.toString()}`;
  const data = await api(url);
  const orders = data.success ? data.data : [];
  orderPagination = data.pagination || { page, limit: orderPagination.limit || 20, total: orders.length, totalPages: 1 };
  const labels = { pending: 'در انتظار تایید', confirmed: 'تایید شده', ready: 'آماده', completed: 'تحویل شده', cancelled: 'لغو شده' };
  const clsMap = { pending: 'warning', confirmed: 'primary', ready: 'success', completed: 'success', cancelled: 'danger' };
  document.getElementById('ordersWrap').innerHTML = `
    <table class="table">
      <thead><tr><th>کد</th><th>نام مشتری</th><th>غذا</th><th>مبلغ</th><th>وضعیت</th><th>تاریخ ثبت سفارش</th><th>تاریخ تحویل</th><th>عملیات</th></tr></thead>
      <tbody>${orders.map(o => `
        <tr>
          <td style="font-weight:900;direction:ltr">#${o.orderNumber || '-'}</td>
          <td style="font-weight:700">${esc(o.userId?.fullName || o.userId?.username || o.orderUserName || o.ldapUsername || '-')}</td>
          <td>${esc(o.menuItemId?.foodId?.name || o.items?.[0]?.foodId?.name || '-')}</td>
          <td>${money(o.totalPrice)}</td>
          <td><span class="badge badge-${clsMap[o.status] || 'gray'}">${labels[o.status] || o.status}</span></td>
          <td style="white-space:nowrap">${jdate(o.createdAt || o.orderDate)}</td>
          <td style="white-space:nowrap">${o.deliveryDate ? jdate(o.deliveryDate) : '-'}</td>
          <td>
            ${o.status !== 'cancelled'
              ? `<button class="btn btn-danger btn-sm" onclick="cancelAdminOrder('${o.orderNumber || o._id}')"><i class="fas fa-ban"></i> لغو</button>`
              : '<span class="badge badge-gray">لغو شده</span>'}
          </td>
        </tr>`).join('') || '<tr><td colspan="8" style="text-align:center;color:var(--text-muted)">سفارشی ثبت نشده</td></tr>'}
      </tbody>
    </table>
    ${renderOrderPagination()}`;
}

function renderOrderPagination() {
  return renderPaginationBar(orderPagination, 'goToOrdersPage');
}

function goToOrdersPage(page) {
  const totalPages = Number(orderPagination.totalPages || 1);
  const nextPage = Math.min(Math.max(Number(page) || 1, 1), totalPages);
  loadOrders(nextPage);
}

function searchOrders() {
  orderPagination.page = 1;
  loadOrders(1);
}

function clearOrderSearch() {
  const input = document.getElementById('orderSearchInput');
  if (input) input.value = '';
  orderPagination.page = 1;
  loadOrders(1);
}

function refreshReportViews() {
  if (!reportsAccess.allowed) return;
  buildMonthOptions();
  if (currentSubTab === 'weekly') {
    if (currentWeeklyReportTab === 'supplier') loadSupplierReport();
    else loadWeeklyReport();
  }
}

async function cancelAdminOrder(orderNumber) {
  if (!(await confirmAction({
    title: `لغو سفارش #${orderNumber}؟`,
    text: 'این سفارش برای کاربر لغو می‌شود و ظرفیت رزرو آزاد می‌شود.',
    confirmText: 'لغو سفارش',
    icon: 'warning',
  }))) return;

  const data = await api(`/api/orders/admin/${encodeURIComponent(orderNumber)}/cancel`, { method: 'POST' });
  if (data.success) {
    notify(data.message || 'سفارش لغو شد.');
    await refreshReportsAccess();
    refreshReportViews();
    loadOrders();
  } else {
    notify(data.message || 'خطا در لغو سفارش', 'error');
  }
}

/* ===== FOODS ===== */
const foodsMap = new Map();
let foodPagination = { page: 1, limit: 20, total: 0, totalPages: 1 };

// Full list for the week menu editor (no pagination).
async function loadAllFoods() {
  const data = await api('/api/foods?includeInactive=true');
  foods = data.success ? data.data : [];
}

async function loadFoods(page = foodPagination.page || 1) {
  const params = new URLSearchParams({
    includeInactive: 'true',
    page: String(page),
    limit: String(foodPagination.limit || 20),
  });
  const data = await api(`/api/foods?${params.toString()}`);
  const pageFoods = data.success ? data.data : [];
  foodPagination = data.pagination || { page, limit: foodPagination.limit || 20, total: pageFoods.length, totalPages: 1 };
  foodsMap.clear();
  pageFoods.forEach(f => foodsMap.set(String(f._id), f));
  const tbody = document.querySelector('#foodsTable tbody');
  const catLabel = { lunch: 'ناهار', breakfast: 'صبحانه', dinner: 'شام', snack: 'میان وعده' };
  if (tbody) tbody.innerHTML = pageFoods.map(f => `
    <tr>
      <td style="font-weight:700">${esc(f.name)}</td>
      <td><span class="badge badge-primary">${esc(catLabel[f.category] || f.category)}</span></td>
      <td>${money(f.price)}</td>
      ${tableActionsHtml(`
        <button class="btn btn-outline btn-sm" onclick="editFood('${f._id}')" title="ویرایش"><i class="fas fa-edit"></i></button>
        <button class="btn btn-danger btn-sm" onclick="deleteFood('${f._id}')" title="حذف"><i class="fas fa-trash"></i></button>
      `)}
    </tr>`).join('') || '<tr><td colspan="4" style="text-align:center;color:var(--text-muted)">غذایی ثبت نشده</td></tr>';
  const pagerWrap = document.getElementById('foodsPagination');
  if (pagerWrap) pagerWrap.innerHTML = renderPaginationBar(foodPagination, 'goToFoodsPage');
}

function goToFoodsPage(page) {
  const totalPages = Number(foodPagination.totalPages || 1);
  loadFoods(Math.min(Math.max(Number(page) || 1, 1), totalPages));
}

function editFood(id) {
  const f = foodsMap.get(String(id));
  if (!f) return;
  document.getElementById('editFoodId').value = id;
  document.getElementById('ef_name').value = f.name;
  document.getElementById('ef_price').value = f.price;
  document.getElementById('ef_category').value = f.category;
  document.getElementById('foodEditWrap').style.display = 'block';
  document.getElementById('foodEditWrap').scrollIntoView({ behavior: 'smooth' });
}

async function saveFoodEdit(event) {
  event.preventDefault();
  const id = document.getElementById('editFoodId').value;
  const body = {
    name: document.getElementById('ef_name').value,
    price: Number(document.getElementById('ef_price').value),
    category: document.getElementById('ef_category').value,
  };
  const data = await api(`/api/foods/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  if (data.success) {
    document.getElementById('foodEditWrap').style.display = 'none';
    loadFoods();
    notify(data.message || saveDoneMessage(true, 'غذا'), 'success');
  }
  else notify(data.message || 'خطا در ویرایش', 'error');
}

async function deleteFood(id) {
  if (!(await confirmAction({
    title: 'حذف غذا؟',
    text: 'این غذا از فهرست غذاها حذف می‌شود.',
    confirmText: 'حذف غذا',
    icon: 'warning',
  }))) return;
  const data = await api(`/api/foods/${id}`, { method: 'DELETE' });
  if (data.success) { loadFoods(); notify(data.message || 'غذا حذف شد.'); } else notify(data.message || 'خطا در حذف', 'error');
}

document.getElementById('foodForm').addEventListener('submit', async e => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target).entries());
  body.price = Number(body.price);
  const data = await api('/api/foods', { method: 'POST', body: JSON.stringify(body) });
  if (data.success) { e.target.reset(); loadFoods(); notify(data.message || 'غذا اضافه شد.'); } else notify(data.message || 'خطا در ذخیره', 'error');
});

/* ===== USERS MANAGEMENT ===== */
let departments = [];
let editingUserId = null;
const usersMap = new Map();
let userPagination = { page: 1, limit: 20, total: 0, totalPages: 1 };

async function loadUsers(page = userPagination.page || 1) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(userPagination.limit || 20),
  });
  const [usersData, deptData] = await Promise.all([
    api(`/api/admin/users?${params.toString()}`),
    api('/api/admin/departments'),
  ]);
  departments = deptData.success ? deptData.data : [];
  const users = usersData.success ? usersData.data : [];
  userPagination = usersData.pagination || { page, limit: userPagination.limit || 20, total: users.length, totalPages: 1 };
  usersMap.clear();
  users.forEach(u => usersMap.set(String(u._id), u));
  const roleLabel = { admin: 'مدیر', superadmin: 'سوپر ادمین', user: 'کاربر' };
  const statusBadge = { active: 'badge-success', inactive: 'badge-danger' };
  document.getElementById('usersTableWrap').innerHTML = `
    <table class="table">
      <thead><tr><th>نام کامل</th><th>نام کاربری</th><th>واحد</th><th>نقش</th><th>وضعیت</th><th>عملیات</th></tr></thead>
      <tbody>${users.map(u => `
        <tr>
          <td style="font-weight:700">${esc(u.fullName || '-')}</td>
          <td style="direction:ltr;text-align:center">${esc(u.username)}</td>
          <td>${esc(u.departmentId?.name || '-')}</td>
          <td>${esc(roleLabel[u.role] || u.role)}${u.authSource === 'ldap' || u.ldapUser ? ' (AD)' : ''}</td>
          <td><span class="badge ${statusBadge[u.status] || 'badge-gray'}">${u.status === 'active' ? 'فعال' : 'غیرفعال'}</span></td>
          ${tableActionsHtml(`
            <button class="btn btn-outline btn-sm" data-user-action="edit" data-user-id="${esc(String(u._id))}" title="ویرایش"><i class="fas fa-edit"></i></button>
            ${String(u._id) === String(currentUserId)
              ? '<span class="badge badge-gray" title="حساب خودتان قابل حذف نیست">شما</span>'
              : `<button class="btn btn-danger btn-sm" data-user-action="delete" data-user-id="${esc(String(u._id))}" title="حذف"><i class="fas fa-trash"></i></button>`}
          `)}
        </tr>`).join('') || '<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">کاربری ثبت نشده</td></tr>'}
      </tbody>
    </table>
    ${renderPaginationBar(userPagination, 'goToUsersPage')}`;
}

document.getElementById('usersTableWrap')?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-user-action][data-user-id]');
  if (!button) return;
  const id = button.dataset.userId;
  if (!usersMap.has(id)) return;
  if (button.dataset.userAction === 'edit') openEditUser(id);
  else if (button.dataset.userAction === 'delete') deleteUser(id);
});

function goToUsersPage(page) {
  const totalPages = Number(userPagination.totalPages || 1);
  loadUsers(Math.min(Math.max(Number(page) || 1, 1), totalPages));
}

function populateDeptSelect(selectedId) {
  const sel = document.getElementById('uf_dept');
  sel.innerHTML = '<option value="">بدون واحد</option>' +
    departments.map(d => `<option value="${d._id}" ${String(d._id) === String(selectedId) ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
}

function resetUserFormGuards() {
  const statusEl = document.getElementById('uf_status');
  const roleEl = document.getElementById('uf_role');
  const pwdGroup = document.getElementById('uf_password')?.closest('.form-group');
  const roleGroup = document.getElementById('uf_role')?.closest('.form-group');
  const usernameInput = document.getElementById('uf_username');
  if (pwdGroup) pwdGroup.style.display = '';
  if (roleGroup) roleGroup.style.display = '';
  if (usernameInput) usernameInput.readOnly = false;
  if (statusEl) {
    statusEl.disabled = false;
    statusEl.title = '';
  }
  if (roleEl) {
    Array.from(roleEl.options).forEach((opt) => {
      opt.disabled = false;
      opt.style.display = '';
    });
    roleEl.title = '';
  }
}

function applyLdapUserFormGuards(user) {
  resetUserFormGuards();
  if (!(user?.authSource === 'ldap' || user?.ldapUser)) return;
  const pwdGroup = document.getElementById('uf_password')?.closest('.form-group');
  const usernameInput = document.getElementById('uf_username');
  const roleEl = document.getElementById('uf_role');
  if (pwdGroup) pwdGroup.style.display = 'none';
  if (usernameInput) usernameInput.readOnly = true;
  if (roleEl) {
    Array.from(roleEl.options).forEach((opt) => {
      opt.style.display = opt.value === 'superadmin' ? 'none' : '';
    });
  }
}

function applySelfUserFormGuards(userId, userRole) {
  resetUserFormGuards();
  if (String(userId) !== String(currentUserId)) return;

  const statusEl = document.getElementById('uf_status');
  const roleEl = document.getElementById('uf_role');
  if (statusEl) {
    statusEl.value = 'active';
    statusEl.disabled = true;
    statusEl.title = 'امکان غیرفعال‌سازی حساب خودتان وجود ندارد';
  }
  if (roleEl) {
    const ranks = { user: 0, admin: 1, superadmin: 2 };
    const currentRank = ranks[userRole] ?? 0;
    Array.from(roleEl.options).forEach((opt) => {
      opt.disabled = (ranks[opt.value] ?? 0) < currentRank;
    });
    roleEl.title = 'امکان تنزل نقش حساب خودتان وجود ندارد';
  }
}

function openAddUser() {
  editingUserId = null;
  document.getElementById('userFormTitle').textContent = 'افزودن کاربر';
  document.getElementById('editUserId').value = '';
  document.getElementById('userForm').reset();
  document.getElementById('uf_role').value = 'admin';
  resetUserFormGuards();
  populateDeptSelect('');
  document.getElementById('userFormWrap').style.display = 'block';
  document.getElementById('userFormWrap').scrollIntoView({ behavior: 'smooth' });
}

function openEditUser(id) {
  const u = usersMap.get(String(id));
  if (!u) return;
  editingUserId = id;
  document.getElementById('userFormTitle').textContent = 'ویرایش کاربر';
  document.getElementById('editUserId').value = id;
  document.getElementById('uf_username').value = u.username || '';
  document.getElementById('uf_fullName').value = u.fullName || '';
  document.getElementById('uf_password').value = '';
  document.getElementById('uf_email').value = u.email || '';
  document.getElementById('uf_phone').value = u.phone || '';
  document.getElementById('uf_role').value = u.role || 'user';
  document.getElementById('uf_status').value = u.status || 'active';
  populateDeptSelect(u.departmentId?._id || u.departmentId || '');
  if (u.authSource === 'ldap' || u.ldapUser) {
    applyLdapUserFormGuards(u);
    applySelfUserFormGuards(id, u.role || 'user');
  } else {
    applySelfUserFormGuards(id, u.role || 'user');
  }
  document.getElementById('userFormWrap').style.display = 'block';
  document.getElementById('userFormWrap').scrollIntoView({ behavior: 'smooth' });
}

function closeUserForm() {
  document.getElementById('userFormWrap').style.display = 'none';
  editingUserId = null;
  resetUserFormGuards();
}

async function saveUser(event) {
  event.preventDefault();
  const id = document.getElementById('editUserId').value;
  const editing = usersMap.get(String(id));
  const isLdap = editing?.authSource === 'ldap' || editing?.ldapUser;
  const body = {
    fullName: document.getElementById('uf_fullName').value.trim(),
    email: document.getElementById('uf_email').value.trim() || undefined,
    phone: document.getElementById('uf_phone').value.trim() || undefined,
    status: document.getElementById('uf_status').value,
    departmentId: document.getElementById('uf_dept').value || null,
  };
  if (!isLdap) {
    body.username = document.getElementById('uf_username').value.trim();
  }
  body.role = document.getElementById('uf_role').value;
  if (isLdap && body.role === 'superadmin') body.role = 'admin';
  if (id && String(id) === String(currentUserId)) {
    body.status = 'active';
  }
  const pwd = document.getElementById('uf_password').value;
  if (!isLdap && pwd) body.password = pwd;
  const data = id
    ? await api(`/api/admin/users/${id}`, { method: 'PUT', body: JSON.stringify(body) })
    : await api('/api/admin/users', { method: 'POST', body: JSON.stringify(body) });
  if (data.success) {
    closeUserForm();
    loadUsers();
    if (data.superToken && isSuperadmin) await showSuperToken(data.superToken);
    else notify(data.message || saveDoneMessage(!!id, 'کاربر'), 'success');
  }
  else notify(data.message || 'خطا در ذخیره', 'error');
}

async function deleteUser(id) {
  const u = usersMap.get(String(id));
  const name = u?.fullName || id;
  if (!(await confirmAction({
    title: 'حذف کاربر؟',
    text: `کاربر «${name}» حذف می‌شود.`,
    confirmText: 'حذف کاربر',
    icon: 'warning',
  }))) return;
  const data = await api(`/api/admin/users/${id}`, { method: 'DELETE' });
  if (data.success) { loadUsers(); notify(data.message || 'کاربر حذف شد.'); } else notify(data.message || 'خطا در حذف', 'error');
}

/* ===== DEPARTMENTS MANAGEMENT ===== */
const deptsMap = new Map();

async function loadDepts() {
  const data = await api('/api/admin/departments');
  const depts = data.success ? data.data : [];
  deptsMap.clear();
  depts.forEach(d => deptsMap.set(String(d._id), d));
  document.getElementById('deptsTableWrap').innerHTML = `
    <table class="table">
      <thead><tr><th>نام واحد</th><th>تعداد کاربران</th><th>عملیات</th></tr></thead>
      <tbody>${depts.map(d => `
        <tr>
          <td style="font-weight:700">${esc(d.name)}</td>
          <td>${d.userCount || 0} نفر</td>
          ${tableActionsHtml(`
            <button class="btn btn-outline btn-sm" onclick="openEditDept('${d._id}')" title="ویرایش"><i class="fas fa-edit"></i></button>
            <button class="btn btn-danger btn-sm" onclick="deleteDept('${d._id}')" title="حذف"><i class="fas fa-trash"></i></button>
          `)}
        </tr>`).join('') || '<tr><td colspan="3" style="text-align:center;color:var(--text-muted)">واحدی ثبت نشده</td></tr>'}
      </tbody>
    </table>`;
}

function openAddDept() {
  document.getElementById('deptFormTitle').textContent = 'افزودن واحد';
  document.getElementById('editDeptId').value = '';
  document.getElementById('df_name').value = '';
  document.getElementById('deptFormWrap').style.display = 'block';
  document.getElementById('df_name').focus();
}

function openEditDept(id) {
  const d = deptsMap.get(String(id));
  if (!d) return;
  document.getElementById('deptFormTitle').textContent = 'ویرایش واحد';
  document.getElementById('editDeptId').value = id;
  document.getElementById('df_name').value = d.name || '';
  document.getElementById('deptFormWrap').style.display = 'block';
  document.getElementById('df_name').focus();
}

function closeDeptForm() { document.getElementById('deptFormWrap').style.display = 'none'; }

async function saveDept(event) {
  event.preventDefault();
  const id = document.getElementById('editDeptId').value;
  const name = document.getElementById('df_name').value.trim();
  const data = id
    ? await api(`/api/admin/departments/${id}`, { method: 'PUT', body: JSON.stringify({ name }) })
    : await api('/api/admin/departments', { method: 'POST', body: JSON.stringify({ name }) });
  if (data.success) {
    closeDeptForm();
    loadDepts();
    notify(data.message || saveDoneMessage(!!id, 'واحد'), 'success');
  }
  else notify(data.message || 'خطا در ذخیره', 'error');
}

async function deleteDept(id) {
  const d = deptsMap.get(String(id));
  const name = d?.name || id;
  if (!(await confirmAction({
    title: 'حذف واحد؟',
    text: `واحد «${name}» حذف می‌شود و کاربران آن بدون واحد می‌مانند.`,
    confirmText: 'حذف واحد',
    icon: 'warning',
  }))) return;
  const data = await api(`/api/admin/departments/${id}`, { method: 'DELETE' });
  if (data.success) { loadDepts(); notify(data.message || 'واحد حذف شد.'); } else notify(data.message || 'خطا در حذف', 'error');
}

/* ===== ANNOUNCEMENTS MANAGEMENT ===== */
const announcementsMap = new Map();

function toggleAnnouncementDepts() {
  const audience = document.getElementById('ann_audience').value;
  document.getElementById('ann_depts_wrap').style.display = audience === 'department' ? 'block' : 'none';
}

async function ensureAnnouncementDeptOptions(selectedIds = []) {
  if (!departments.length) {
    const deptData = await api('/api/admin/departments');
    departments = deptData.success ? deptData.data : [];
  }
  const selected = new Set((selectedIds || []).map(String));
  document.getElementById('ann_departments').innerHTML =
    departments.map(d => `<option value="${d._id}" ${selected.has(String(d._id)) ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
}

function initAnnouncementDatepicker() {
  if (!window.jalaliDatepicker) return;
  jalaliDatepicker.startWatch({
    autoHide: true,
    time: false,
    separatorChars: { date: '/' },
  });
}

function openAddAnnouncement() {
  document.getElementById('editAnnouncementId').value = '';
  document.getElementById('announcementFormTitle').textContent = 'ثبت اطلاعیه';
  document.getElementById('ann_title').value = '';
  document.getElementById('ann_body').value = '';
  document.getElementById('ann_audience').value = 'all';
  document.getElementById('ann_active').value = '1';
  document.getElementById('ann_expires').value = '';
  toggleAnnouncementDepts();
  ensureAnnouncementDeptOptions();
  document.getElementById('announcementFormWrap').style.display = 'block';
  initAnnouncementDatepicker();
}

function closeAnnouncementForm() {
  document.getElementById('announcementFormWrap').style.display = 'none';
}

async function editAnnouncement(id) {
  const item = announcementsMap.get(String(id));
  if (!item) return;
  document.getElementById('editAnnouncementId').value = id;
  document.getElementById('announcementFormTitle').textContent = 'ویرایش اطلاعیه';
  document.getElementById('ann_title').value = item.title || '';
  document.getElementById('ann_body').value = item.body || '';
  document.getElementById('ann_audience').value = item.audience || 'all';
  document.getElementById('ann_active').value = item.isActive ? '1' : '0';
  document.getElementById('ann_expires').value = item.jalaliExpiresAt || '';
  toggleAnnouncementDepts();
  await ensureAnnouncementDeptOptions(item.departmentIds || []);
  document.getElementById('announcementFormWrap').style.display = 'block';
  initAnnouncementDatepicker();
}

async function saveAnnouncement(e) {
  e.preventDefault();
  const id = document.getElementById('editAnnouncementId').value;
  const audience = document.getElementById('ann_audience').value;
  const deptSelect = document.getElementById('ann_departments');
  const departmentIds = audience === 'department'
    ? Array.from(deptSelect.selectedOptions).map(o => o.value)
    : [];
  const expiresRaw = document.getElementById('ann_expires').value.trim();

  const payload = {
    title: document.getElementById('ann_title').value.trim(),
    body: document.getElementById('ann_body').value.trim(),
    audience,
    departmentIds,
    isActive: document.getElementById('ann_active').value === '1',
    jalaliExpiresAt: expiresRaw || null,
  };

  const data = id
    ? await api(`/api/admin/announcements/${id}`, { method: 'PUT', body: JSON.stringify(payload) })
    : await api('/api/admin/announcements', { method: 'POST', body: JSON.stringify(payload) });

  if (data.success) {
    closeAnnouncementForm();
    loadAnnouncementsAdmin();
    notify(data.message || saveDoneMessage(!!id, 'اطلاعیه'), 'success');
  } else {
    notify(data.message || 'خطا در ذخیره', 'error');
  }
}

async function deleteAnnouncement(id) {
  const item = announcementsMap.get(String(id));
  if (!(await confirmAction({
    title: 'حذف اطلاعیه؟',
    text: item ? `«${item.title}» حذف می‌شود.` : 'این اطلاعیه حذف می‌شود.',
    confirmText: 'حذف',
    icon: 'warning',
  }))) return;

  const data = await api(`/api/admin/announcements/${id}`, { method: 'DELETE' });
  if (data.success) {
    loadAnnouncementsAdmin();
    notify(data.message || 'اطلاعیه حذف شد.');
  } else {
    notify(data.message || 'خطا در حذف', 'error');
  }
}

async function loadAnnouncementsAdmin() {
  const [annData, deptData] = await Promise.all([
    api('/api/admin/announcements'),
    api('/api/admin/departments'),
  ]);
  const items = annData.success ? annData.data : [];
  departments = deptData.success ? deptData.data : [];
  announcementsMap.clear();
  items.forEach(item => announcementsMap.set(String(item._id), item));

  document.getElementById('announcementsTableWrap').innerHTML = `
    <table class="table">
      <thead>
        <tr>
          <th>عنوان</th>
          <th>مخاطب</th>
          <th>وضعیت</th>
          <th>انقضا</th>
          <th>تاریخ</th>
          <th>عملیات</th>
        </tr>
      </thead>
      <tbody>${items.map(item => `
        <tr>
          <td style="font-weight:800;max-width:260px">${esc(item.title)}</td>
          <td>${item.audience === 'all'
            ? '<span class="badge badge-primary">همه کاربران</span>'
            : `<span class="badge badge-warning">${esc((item.departments || []).map(d => d.name).join('، ') || 'واحد')}</span>`}</td>
          <td>${item.isActive
            ? '<span class="badge badge-success">فعال</span>'
            : '<span class="badge badge-gray">غیرفعال</span>'}</td>
          <td>${item.jalaliExpiresAt ? esc(item.jalaliExpiresAt) : '—'}</td>
          <td>${new Date(item.createdAt).toLocaleString('fa-IR')}</td>
          ${tableActionsHtml(`
            <button class="btn btn-outline btn-sm" onclick="editAnnouncement('${item._id}')" title="ویرایش"><i class="fas fa-pen"></i></button>
            <button class="btn btn-danger btn-sm" onclick="deleteAnnouncement('${item._id}')" title="حذف"><i class="fas fa-trash"></i></button>
          `)}
        </tr>
      `).join('') || '<tr><td colspan="6" style="text-align:center;color:var(--text-muted)">اطلاعیه‌ای ثبت نشده است</td></tr>'}</tbody>
    </table>`;
}

/* ===== GUESTS ===== */
const guestsMap = new Map();
let guestsCache = [];
let selectedGuestId = '';
let guestReserveWeekId = '';

function guestInitials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'م';
  if (parts.length === 1) return parts[0].slice(0, 1);
  return `${parts[0].slice(0, 1)}${parts[parts.length - 1].slice(0, 1)}`;
}

function updateGuestStats(items = []) {
  const set = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = Number(value || 0).toLocaleString('fa-IR');
  };
  set('guestStatTotal', items.length);
  set('guestStatPermanent', items.filter((g) => g.guestType === 'permanent').length);
  set('guestStatTemporary', items.filter((g) => g.guestType === 'temporary').length);
  set('guestStatActive', items.filter((g) => g.status === 'active').length);
}

function renderGuestsTable(items = []) {
  const wrap = document.getElementById('guestsTableWrap');
  if (!wrap) return;
  if (!items.length) {
    wrap.innerHTML = renderEmptyState({
      icon: 'fa-user-tag',
      title: 'مهمانی ثبت نشده است',
      desc: 'با دکمه «مهمان جدید» اولین مهمان را اضافه کنید.',
    });
    return;
  }
  wrap.innerHTML = `
    <table class="table guest-table">
      <thead>
        <tr>
          <th>مهمان</th>
          <th>کد</th>
          <th>نوع</th>
          <th>واحد</th>
          <th>وضعیت</th>
          <th style="text-align:center">عملیات</th>
        </tr>
      </thead>
      <tbody>${items.map((guest) => `
        <tr>
          <td>
            <div class="guest-row-name">
              <span class="guest-row-avatar">${esc(guestInitials(guest.fullName))}</span>
              <span>${esc(guest.fullName)}</span>
            </div>
          </td>
          <td><span class="guest-code-pill">${esc(guest.guestCode)}</span></td>
          <td><span class="guest-type-chip ${guest.guestType === 'permanent' ? 'permanent' : 'temporary'}">${guest.guestType === 'permanent' ? 'دائم' : 'موقت'}</span></td>
          <td>${esc(guest.department || '—')}</td>
          <td><span class="guest-status-chip ${guest.status === 'active' ? 'active' : 'inactive'}">${guest.status === 'active' ? 'فعال' : 'غیرفعال'}</span></td>
          <td>
            <div class="guest-actions">
              <button class="btn btn-primary btn-sm" onclick="openGuestReserve('${guest._id}')" title="رزرو هفتگی"><i class="fas fa-calendar-check"></i></button>
              <button class="btn btn-outline btn-sm" onclick="editGuest('${guest._id}')" title="ویرایش"><i class="fas fa-pen"></i></button>
              <button class="btn btn-danger btn-sm" onclick="deleteGuest('${guest._id}')" title="حذف"><i class="fas fa-trash"></i></button>
            </div>
          </td>
        </tr>
      `).join('')}</tbody>
    </table>`;
}

function filterGuestsTable() {
  const term = String(document.getElementById('guestSearchInput')?.value || '').trim().toLowerCase();
  const type = document.getElementById('guestTypeFilter')?.value || '';
  const status = document.getElementById('guestStatusFilter')?.value || '';
  const filtered = guestsCache.filter((guest) => {
    if (type && guest.guestType !== type) return false;
    if (status && guest.status !== status) return false;
    if (!term) return true;
    const haystack = [
      guest.fullName,
      guest.guestCode,
      guest.department,
      guest.notes,
    ].map((v) => String(v || '').toLowerCase()).join(' ');
    return haystack.includes(term);
  });
  renderGuestsTable(filtered);
}

function toggleGuestValidUntil() {
  const type = document.getElementById('guest_type')?.value || 'temporary';
  const wrap = document.getElementById('guest_valid_wrap');
  if (wrap) wrap.style.display = type === 'temporary' ? '' : 'none';
}

function openAddGuest() {
  const overlay = document.getElementById('guestFormOverlay');
  if (overlay) overlay.hidden = false;
  document.getElementById('guestFormTitle').textContent = 'ثبت مهمان';
  document.getElementById('editGuestId').value = '';
  document.getElementById('guestForm').reset();
  document.getElementById('guest_type').value = 'temporary';
  document.getElementById('guest_status').value = 'active';
  toggleGuestValidUntil();
}

function closeGuestForm() {
  const overlay = document.getElementById('guestFormOverlay');
  if (overlay) overlay.hidden = true;
}

function editGuest(id) {
  const guest = guestsMap.get(String(id));
  if (!guest) return;
  const overlay = document.getElementById('guestFormOverlay');
  if (overlay) overlay.hidden = false;
  document.getElementById('guestFormTitle').textContent = 'ویرایش مهمان';
  document.getElementById('editGuestId').value = guest._id;
  document.getElementById('guest_fullName').value = guest.fullName || '';
  document.getElementById('guest_type').value = guest.guestType || 'temporary';
  document.getElementById('guest_department').value = guest.department || '';
  document.getElementById('guest_status').value = guest.status || 'active';
  document.getElementById('guest_notes').value = guest.notes || '';
  document.getElementById('guest_validUntil').value = guest.validUntil
    ? new Date(guest.validUntil).toLocaleDateString('fa-IR-u-ca-persian')
    : '';
  toggleGuestValidUntil();
}

async function saveGuest(event) {
  event.preventDefault();
  const id = document.getElementById('editGuestId').value;
  const payload = {
    fullName: document.getElementById('guest_fullName').value.trim(),
    guestType: document.getElementById('guest_type').value,
    department: document.getElementById('guest_department').value.trim(),
    status: document.getElementById('guest_status').value,
    notes: document.getElementById('guest_notes').value.trim(),
    validUntil: document.getElementById('guest_type').value === 'temporary'
      ? document.getElementById('guest_validUntil').value.trim() || null
      : null,
  };
  const data = id
    ? await api(`/api/admin/guests/${id}`, { method: 'PUT', body: JSON.stringify(payload) })
    : await api('/api/admin/guests', { method: 'POST', body: JSON.stringify(payload) });
  if (data.success) {
    closeGuestForm();
    loadGuestsAdmin();
    notify(data.message || saveDoneMessage(!!id, 'مهمان'), 'success');
  } else {
    notify(data.message || 'خطا در ذخیره', 'error');
  }
}

async function deleteGuest(id) {
  const guest = guestsMap.get(String(id));
  if (!(await confirmAction({
    title: 'حذف مهمان؟',
    text: guest ? `«${guest.fullName}» (کد ${guest.guestCode}) حذف می‌شود.` : 'این مهمان حذف می‌شود.',
    confirmText: 'حذف',
    icon: 'warning',
  }))) return;
  const data = await api(`/api/admin/guests/${id}`, { method: 'DELETE' });
  if (data.success) {
    if (selectedGuestId === String(id)) closeGuestReservePanel();
    loadGuestsAdmin();
    notify(data.message || 'مهمان حذف شد.');
  } else {
    notify(data.message || 'خطا در حذف', 'error');
  }
}

function closeGuestReservePanel() {
  selectedGuestId = '';
  const panel = document.getElementById('guestReservePanel');
  const overlay = document.getElementById('guestReserveOverlay');
  if (panel) {
    panel.classList.remove('is-open');
    panel.setAttribute('aria-hidden', 'true');
  }
  if (overlay) overlay.hidden = true;
  document.body.classList.remove('guest-drawer-open');
}

async function openGuestReserve(id) {
  const guest = guestsMap.get(String(id));
  if (!guest) return;
  selectedGuestId = String(id);
  const panel = document.getElementById('guestReservePanel');
  const overlay = document.getElementById('guestReserveOverlay');
  document.getElementById('guestReserveName').textContent = guest.fullName || '—';
  document.getElementById('guestReserveCode').textContent = `کد: ${guest.guestCode || '—'}`;
  if (!weeks.length) await loadWeeks();
  const sel = document.getElementById('guestReserveWeekSelect');
  if (sel) {
    sel.innerHTML = weeks.map((w) => `<option value="${w._id}">${esc(weekSelectLabel(w))}</option>`).join('');
    const active = weeks.find((w) => w.isActive);
    if (active) sel.value = active._id;
  }
  if (overlay) overlay.hidden = false;
  if (panel) {
    panel.classList.add('is-open');
    panel.setAttribute('aria-hidden', 'false');
  }
  document.body.classList.add('guest-drawer-open');
  await loadGuestReserveMenu();
}

async function loadGuestReserveMenu() {
  const wrap = document.getElementById('guestReserveMenuWrap');
  if (!wrap || !selectedGuestId) return;
  const weekId = document.getElementById('guestReserveWeekSelect')?.value;
  if (!weekId) {
    wrap.innerHTML = '<div class="text-muted" style="font-size:.82rem">هفته را انتخاب کنید</div>';
    return;
  }
  guestReserveWeekId = weekId;
  wrap.innerHTML = '<div style="padding:16px;text-align:center"><div class="spinner"></div></div>';
  const [menuData, reserveData] = await Promise.all([
    api(`/api/menu/weeks/${encodeURIComponent(weekId)}?scope=admin`),
    api(`/api/admin/guests/${encodeURIComponent(selectedGuestId)}/reservations?weekId=${encodeURIComponent(weekId)}`),
  ]);
  if (!menuData.success) {
    wrap.innerHTML = '<div class="text-muted">منوی این هفته در دسترس نیست</div>';
    return;
  }
  const days = menuData.data?.days || [];
  const orders = reserveData.success ? (reserveData.data?.orders || []) : [];
  const reservedByDay = new Map();
  orders.forEach((order) => {
    const dayKey = order.menuItemId?.dailyMenuId?.date || order.orderDate;
    const jalali = dayKey ? new Date(dayKey).toLocaleDateString('fa-IR-u-ca-persian') : '';
    reservedByDay.set(jalali, order);
  });
  wrap.innerHTML = days.map((day) => {
    const jalali = day.date ? new Date(day.date).toLocaleDateString('fa-IR-u-ca-persian') : '';
    const reserved = reservedByDay.get(jalali);
    if (reserved) {
      const food = reserved.menuItemId?.foodId?.name || reserved.items?.map((i) => i.foodId?.name).filter(Boolean).join('، ') || 'رزرو شده';
      return `<div class="guest-day-card"><div class="guest-day-title">${jalali}</div><div class="guest-day-reserved"><i class="fas fa-check-circle"></i> ${esc(food)}</div></div>`;
    }
    const items = (day.items || []).filter((item) => item.isAvailable && item.foodId?.isAvailable !== false);
    if (!items.length) {
      return `<div class="guest-day-card"><div class="guest-day-title">${jalali}</div><div class="text-muted" style="font-size:.8rem">غذایی در منو نیست</div></div>`;
    }
    const buttons = items.map((item) => {
      const full = Number(item.reservedCount || 0) >= Number(item.effectiveCapacity || 0) && Number(item.effectiveCapacity || 0) > 0;
      const foodName = item.foodId?.name || 'غذا';
      const price = item.price ?? item.customPrice ?? item.foodId?.price ?? 0;
      return `<button type="button" class="guest-food-btn" ${full ? 'disabled' : ''} onclick="reserveGuestFood('${item._id}')">
        <span>${esc(foodName)}</span>
        <span>${full ? 'تکمیل' : money(price)}</span>
      </button>`;
    }).join('');
    return `<div class="guest-day-card"><div class="guest-day-title">${jalali}</div><div class="guest-food-actions">${buttons}</div></div>`;
  }).join('') || '<div class="text-muted" style="font-size:.82rem">روزی در منو نیست</div>';
}

async function reserveGuestFood(menuItemId) {
  if (!selectedGuestId || !menuItemId) return;
  const data = await api(`/api/admin/guests/${encodeURIComponent(selectedGuestId)}/reserve`, {
    method: 'POST',
    body: JSON.stringify({ menuItemId }),
  });
  if (data.success) {
    notify(data.message || 'رزرو ثبت شد', 'success');
    loadGuestReserveMenu();
  } else {
    notify(data.message || 'خطا در رزرو', 'error');
  }
}

async function loadGuestsAdmin() {
  const data = await api('/api/admin/guests');
  guestsCache = data.success ? data.data : [];
  guestsMap.clear();
  guestsCache.forEach((guest) => guestsMap.set(String(guest._id), guest));
  updateGuestStats(guestsCache);
  filterGuestsTable();
}

function updateFinancePreview() {
  const orgInput = document.getElementById('financeOrgPercent');
  const orgPreview = document.getElementById('financeOrgPreview');
  const personalPreview = document.getElementById('financePersonalPreview');
  if (!orgInput || !orgPreview || !personalPreview) return;
  const org = Math.min(100, Math.max(0, Number(orgInput.value) || 0));
  const personal = 100 - org;
  orgPreview.textContent = `${org.toLocaleString('fa-IR')}٪`;
  personalPreview.textContent = `${personal.toLocaleString('fa-IR')}٪`;
}

async function loadFinanceSettings() {
  const showEl = document.getElementById('financeShowToUsers');
  const orgEl = document.getElementById('financeOrgPercent');
  if (!showEl || !orgEl) return;

  const data = await api('/api/admin/finance-settings');
  if (!data.success || !data.data) {
    notify(data.message || 'خطا در بارگذاری تنظیمات مالی', 'error');
    return;
  }

  showEl.checked = data.data.showFinancialStatementToUsers !== false;
  orgEl.value = String(data.data.organizationSharePercent ?? appSettings.organizationSharePercent ?? 50);
  updateFinancePreview();
}

async function saveFinanceSettings() {
  const btn = document.getElementById('financeSaveBtn');
  const showEl = document.getElementById('financeShowToUsers');
  const orgEl = document.getElementById('financeOrgPercent');
  if (!showEl || !orgEl) return;

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> در حال ذخیره...';
  }

  const data = await api('/api/admin/finance-settings', {
    method: 'PUT',
    body: JSON.stringify({
      showFinancialStatementToUsers: showEl.checked,
      organizationSharePercent: Number(orgEl.value) || 0,
    }),
  });

  if (btn) {
    btn.disabled = false;
    btn.innerHTML = '<i class="fas fa-save"></i> ذخیره تنظیمات مالی';
  }

  if (data.success) {
    appSettings.showFinancialStatementToUsers = data.data.showFinancialStatementToUsers;
    appSettings.organizationSharePercent = data.data.organizationSharePercent;
    updateFinancePreview();
    notify(data.message || 'تنظیمات مالی ذخیره شد.');
    await loadFinanceStatements();
  } else {
    notify(data.message || 'خطا در ذخیره تنظیمات', 'error');
  }
}

document.getElementById('financeOrgPercent')?.addEventListener('input', updateFinancePreview);

let financeSubTab = 'weekly';
let financeWeeksCache = [];
let financeMonthsCache = [];
let financeStatementsCache = [];

function updateFinanceReportControls() {
  const weekSelect = document.getElementById('financeWeekSelect');
  const monthSelect = document.getElementById('financeMonthSelect');
  if (weekSelect) weekSelect.style.display = financeSubTab === 'weekly' ? '' : 'none';
  if (monthSelect) monthSelect.style.display = financeSubTab === 'monthly' ? '' : 'none';
}

function switchFinanceSubTab(tab) {
  financeSubTab = tab;
  document.querySelectorAll('[data-finance-sub]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.financeSub === tab);
  });
  updateFinanceReportControls();
  loadFinanceStatements();
}

async function buildFinanceWeekOptions() {
  const sel = document.getElementById('financeWeekSelect');
  if (!sel) return;
  if (!weeks.length) {
    const data = await api('/api/admin/weeks?noSync=true');
    weeks = data.success ? data.data : [];
  }
  financeWeeksCache = weeks;
  if (!financeWeeksCache.length) {
    sel.innerHTML = '<option value="">هفته‌ای یافت نشد</option>';
    return;
  }
  sel.innerHTML = financeWeeksCache.map((week) => {
    const prefix = week.isActive ? 'فعال - ' : '';
    return `<option value="${week._id}">${prefix}${weekSelectLabel(week)}</option>`;
  }).join('');
  if (!sel.value && financeWeeksCache[0]) sel.value = String(financeWeeksCache[0]._id);
}

async function buildFinanceMonthOptions() {
  const sel = document.getElementById('financeMonthSelect');
  if (!sel) return;
  sel.innerHTML = '<option value="">در حال بارگذاری ماه‌ها...</option>';
  const data = await api('/api/admin/finance-statements/months');
  financeMonthsCache = data.success ? data.data : [];
  if (!financeMonthsCache.length) {
    sel.innerHTML = '<option value="">ماهی با سفارش تاییدشده نیست</option>';
    return;
  }
  sel.innerHTML = financeMonthsCache.map((month) => (
    `<option value="${month.from}|${month.to}">${esc(month.label)}</option>`
  )).join('');
  if (!sel.value && financeMonthsCache[0]) sel.value = `${financeMonthsCache[0].from}|${financeMonthsCache[0].to}`;
}

function renderFinanceTotals(summary = {}, split = {}) {
  const bar = document.getElementById('financeTotalsBar');
  if (!bar) return;
  if (!summary.userCount && !summary.mealCount) {
    bar.innerHTML = '';
    return;
  }
  bar.innerHTML = `
    <div class="mini-card">
      <div class="stat-label">کاربران</div>
      <div class="stat-value">${Number(summary.userCount || 0).toLocaleString('fa-IR')}</div>
    </div>
    <div class="mini-card">
      <div class="stat-label">مهمان</div>
      <div class="stat-value">${Number(summary.guestCount || 0).toLocaleString('fa-IR')}</div>
    </div>
    <div class="mini-card">
      <div class="stat-label">وعده</div>
      <div class="stat-value">${Number(summary.mealCount || 0).toLocaleString('fa-IR')}</div>
    </div>
    <div class="mini-card">
      <div class="stat-label">جمع کل</div>
      <div class="stat-value">${compactMoney(summary.grossTotal)}</div>
    </div>
    <div class="mini-card">
      <div class="stat-label">سهم سازمان (${Number(split.organizationSharePercent || 0).toLocaleString('fa-IR')}٪)</div>
      <div class="stat-value">${compactMoney(summary.organizationAmount)}</div>
    </div>
    <div class="mini-card">
      <div class="stat-label">سهم شخص (${Number(split.personalSharePercent || 0).toLocaleString('fa-IR')}٪)</div>
      <div class="stat-value">${compactMoney(summary.personalAmount)}</div>
    </div>`;
  bar.classList.toggle('has-split-cards', true);
}

function renderFinanceStatementsTable(data) {
  const wrap = document.getElementById('financeStatementsWrap');
  if (!wrap) return;
  const users = data.users || [];
  financeStatementsCache = users;
  if (!users.length) {
    wrap.innerHTML = renderEmptyState({
      icon: 'fa-file-invoice-dollar',
      title: 'صورتحسابی برای این بازه ثبت نشده',
      desc: 'پس از تایید سفارش‌های کاربران و مهمان‌ها، صورتحساب‌ها در این بخش نمایش داده می‌شوند.',
    });
    return;
  }

  wrap.innerHTML = `
    <table class="table statement-table">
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
          <th>عملیات</th>
        </tr>
      </thead>
      <tbody>${users.map((user) => {
        const isGuest = user.kind === 'guest';
        const typeLabel = isGuest
          ? `مهمان ${esc(user.guestTypeLabel || '')}`.trim()
          : 'پرسنل';
        const typeClass = isGuest ? 'guest-type-chip temporary' : 'guest-status-chip active';
        const nameExtra = isGuest && user.guestCode
          ? `<div style="font-size:.75rem;color:var(--text-muted);margin-top:2px">کد: <span class="guest-code-badge">${esc(user.guestCode)}</span></div>`
          : '';
        return `
        <tr>
          <td class="statement-number-col">${esc(user.statementNumber || '—')}</td>
          <td style="font-weight:800">${esc(user.fullName || '-')}${nameExtra}</td>
          <td><span class="${typeClass}">${typeLabel}</span></td>
          <td>${esc(user.department || '-')}</td>
          <td>${Number(user.mealCount || 0).toLocaleString('fa-IR')}</td>
          <td>${money(user.grossTotal)}</td>
          <td class="statement-org-col">${money(user.organizationAmount)}</td>
          <td class="statement-personal-col">${money(user.personalAmount)}</td>
          ${tableActionsHtml(`<button type="button" class="btn btn-outline btn-sm" data-fkey="${esc(user.userKey)}" onclick="downloadFinancePdf(this.getAttribute('data-fkey'), this)" title="دانلود PDF"><i class="fas fa-file-pdf"></i></button>`)}
        </tr>`;
      }).join('')}</tbody>
    </table>`;
}

function financeStatementsQuery() {
  if (financeSubTab === 'monthly') {
    const val = document.getElementById('financeMonthSelect')?.value || '';
    const [from, to] = val.split('|');
    if (!from || !to) return '';
    return `jalaliFrom=${encodeURIComponent(from)}&jalaliTo=${encodeURIComponent(to)}`;
  }
  const weekId = document.getElementById('financeWeekSelect')?.value;
  return weekId ? `weekId=${encodeURIComponent(weekId)}` : 'type=week';
}

async function loadFinanceStatements() {
  const wrap = document.getElementById('financeStatementsWrap');
  const totals = document.getElementById('financeTotalsBar');
  if (wrap) wrap.innerHTML = '<div style="padding:32px;text-align:center"><div class="spinner"></div></div>';
  if (totals) totals.innerHTML = '';

  const query = financeStatementsQuery();
  if (!query) {
    if (wrap) wrap.innerHTML = renderEmptyState({ icon: 'fa-calendar', title: 'بازه را انتخاب کنید' });
    return;
  }

  const data = await api(`/api/admin/finance-statements?${query}`);
  if (!data.success || !data.data) {
    const message = String(data.message || '').includes('پایگاه داده')
      ? 'اتصال به پایگاه داده برقرار نیست. چند لحظه بعد دوباره تلاش کنید.'
      : (data.message || 'خطا در دریافت صورتحساب‌ها');
    if (wrap) wrap.innerHTML = `<div class="alert alert-danger">${esc(message)}</div>`;
    return;
  }
  renderFinanceTotals(data.data.summary, data.data.split);
  renderFinanceStatementsTable(data.data);
}

async function initFinanceStatementsPanel() {
  updateFinanceReportControls();
  await Promise.all([buildFinanceWeekOptions(), buildFinanceMonthOptions()]);
  await loadFinanceStatements();
}

async function downloadFinancePdf(userKey = '', triggerBtn = null) {
  const btn = triggerBtn || (!userKey ? document.getElementById('financePdfAllBtn') : null);
  const query = financeStatementsQuery();
  if (!query) {
    notify('ابتدا بازه صورتحساب را انتخاب کنید', 'warning', 'PDF');
    return;
  }
  const prevHtml = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i>';
  }
  try {
    let url = `/api/admin/finance-statements/pdf?${query}`;
    if (userKey) url += `&userKey=${encodeURIComponent(userKey)}`;
    const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/pdf, application/json' } });
    if (res.status === 401) { window.location.replace('/login?expired=1'); return; }
    const contentType = res.headers.get('Content-Type') || '';
    if (!res.ok) {
      let msg = 'خطا در ساخت PDF';
      if (contentType.includes('application/json')) {
        const err = await res.json().catch(() => ({}));
        msg = err.message || msg;
      }
      notify(msg, 'error', 'PDF');
      return;
    }
    if (!contentType.includes('application/pdf') && contentType.includes('application/json')) {
      const err = await res.json().catch(() => ({}));
      notify(err.message || 'خروجی PDF دریافت نشد', 'error', 'PDF');
      return;
    }
    const blob = await res.blob();
    if (!blob || blob.size < 100) {
      notify('فایل PDF خالی یا نامعتبر است', 'error', 'PDF');
      return;
    }
    const dispo = res.headers.get('Content-Disposition') || '';
    const match = dispo.match(/filename="([^"]+)"/);
    const filename = match ? match[1] : `finance-${Date.now()}.pdf`;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
    notify(userKey ? 'PDF صورتحساب دانلود شد' : 'PDF همه صورتحساب‌ها دانلود شد', 'success', 'PDF');
  } catch (error) {
    notify(error?.message || 'خطا در دانلود PDF', 'error', 'PDF');
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = prevHtml || '<i class="fas fa-file-pdf"></i> PDF همه';
    }
  }
}

document.getElementById('financeSubWeekly')?.addEventListener('click', () => switchFinanceSubTab('weekly'));
document.getElementById('financeSubMonthly')?.addEventListener('click', () => switchFinanceSubTab('monthly'));
document.getElementById('financeWeekSelect')?.addEventListener('change', loadFinanceStatements);
document.getElementById('financeMonthSelect')?.addEventListener('change', loadFinanceStatements);

/* ===== INIT ===== */
applyWorkspaceSettings();
if (document.getElementById('financeOrgPercent')) {
  const orgEl = document.getElementById('financeOrgPercent');
  const showEl = document.getElementById('financeShowToUsers');
  orgEl.value = String(appSettings.organizationSharePercent ?? 50);
  if (showEl) showEl.checked = appSettings.showFinancialStatementToUsers !== false;
  updateFinancePreview();
}
applyReportsAccessUi();
const pathTab = tabFromLocation();
const bootTab = boot.activePage;
let initialTab = pathTab || (VALID_ADMIN_TABS.includes(bootTab) ? bootTab : 'reports');
document.body.classList.toggle('admin-guests-tab', initialTab === 'guests');
openAdminTab(initialTab);
refreshReportsAccess();
showMonthlyReportPlaceholder();
buildMonthOptions();

Object.assign(window, {
  openAdminTab,
  goToOrdersForConfirm,
  switchSubTab,
  switchWeeklyReportTab,
  onReportWeekChange,
  downloadPdf,
  loadMonthlyBySelect,
  createCurrentWeek,
  clearOrderSearch,
  searchOrders,
  confirmAllOrders,
  openAddUser,
  closeUserForm,
  saveUser,
  openAddDept,
  closeDeptForm,
  saveDept,
  openAddAnnouncement,
  closeAnnouncementForm,
  toggleAnnouncementDepts,
  saveAnnouncement,
  saveFinanceSettings,
  downloadFinancePdf,
  saveFoodEdit,
  toggleWeekEditor,
  activateWeek,
  deleteWeek,
  saveWeekMenu,
  toggleWeekNode,
  cancelAdminOrder,
  editFood,
  deleteFood,
  openEditUser,
  deleteUser,
  openEditDept,
  deleteDept,
  editAnnouncement,
  deleteAnnouncement,
  openAddGuest,
  closeGuestForm,
  toggleGuestValidUntil,
  saveGuest,
  editGuest,
  deleteGuest,
  openGuestReserve,
  closeGuestReservePanel,
  loadGuestReserveMenu,
  reserveGuestFood,
  filterGuestsTable,
  goToOrdersPage,
  goToFoodsPage,
  goToUsersPage,
});
})();
