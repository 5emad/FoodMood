// Admin home dashboard: KPIs, daily series, kitchen forecast, top foods, departments, satisfaction.
// Aggregations start from DailyMenu (indexed by date) and join orders by dailyMenuId,
// so the cost scales with the selected range, not the whole order history.
const DailyMenu = require('../models/DailyMenu');
const Order = require('../models/Order');
const Payment = require('../models/Payment');
const Survey = require('../models/Survey');
const { startOfDay, addDays, formatJalaliDate } = require('../helpers/DateHelper');
const SurveyService = require('../services/SurveyService');

const ACTIVE = ['pending', 'confirmed', 'ready', 'completed'];
const CACHE_MS = 60 * 1000;
const cache = new Map();

const tehranKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date(d));
const weekdayFa = (d) => new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', weekday: 'short' }).format(new Date(d));

async function menusBetween(from, to) {
  return DailyMenu.find({ date: { $gte: from, $lte: to } }).select('_id date').lean();
}

async function ordersByMenu(menuIds, extraMatch = {}) {
  if (!menuIds.length) return [];
  return Order.aggregate([
    { $match: { dailyMenuId: { $in: menuIds }, ...extraMatch } },
    { $group: {
      _id: { m: '$dailyMenuId', s: '$status' },
      n: { $sum: { $ifNull: ['$quantity', 1] } },
      revenue: { $sum: { $ifNull: ['$totalPrice', 0] } },
    } },
  ]);
}

async function buildOverview(days) {
  const today = startOfDay(new Date());
  const from = addDays(today, -(days - 1));
  const end = addDays(today, 1);
  const forecastEnd = addDays(today, 7);

  const [menus, futureMenus] = await Promise.all([menusBetween(from, end), menusBetween(end, forecastEnd)]);
  const menuDate = new Map([...menus, ...futureMenus].map((m) => [String(m._id), m.date]));
  const ids = menus.map((m) => m._id);

  // Daily series (one point per calendar day, zero-filled)
  const series = [];
  const index = new Map();
  for (let i = 0; i < days; i += 1) {
    const d = addDays(from, i);
    const key = tehranKey(d);
    const point = { key, label: formatJalaliDate(d), weekday: weekdayFa(d), reserved: 0, delivered: 0, cancelled: 0, revenue: 0 };
    index.set(key, point);
    series.push(point);
  }

  const [rows, futureRows, topFoods, departments, owners, payReview, payPaid, surveyCount, satisfaction] = await Promise.all([
    ordersByMenu(ids),
    ordersByMenu(futureMenus.map((m) => m._id), { status: { $in: ACTIVE } }),
    ids.length ? Order.aggregate([
      { $match: { dailyMenuId: { $in: ids }, status: { $in: ACTIVE } } },
      { $lookup: { from: 'menuitems', localField: 'menuItemId', foreignField: '_id', as: 'mi', pipeline: [{ $project: { foodId: 1 } }] } },
      { $addFields: { fid: { $ifNull: ['$foodId', { $first: '$mi.foodId' }] } } },
      { $group: { _id: '$fid', n: { $sum: { $ifNull: ['$quantity', 1] } } } },
      { $sort: { n: -1 } },
      { $limit: 8 },
      { $lookup: { from: 'foods', localField: '_id', foreignField: '_id', as: 'f', pipeline: [{ $project: { name: 1 } }] } },
      { $project: { _id: 0, name: { $ifNull: [{ $first: '$f.name' }, '—'] }, count: '$n' } },
    ]) : [],
    ids.length ? Order.aggregate([
      { $match: { dailyMenuId: { $in: ids }, status: { $in: ACTIVE } } },
      { $group: { _id: { $ifNull: ['$orderUserDepartment', ''] }, n: { $sum: { $ifNull: ['$quantity', 1] } } } },
      { $sort: { n: -1 } },
      { $limit: 8 },
      { $project: { _id: 0, name: { $cond: [{ $eq: ['$_id', ''] }, 'بدون واحد', '$_id'] }, count: '$n' } },
    ]) : [],
    ids.length ? Order.aggregate([
      { $match: { dailyMenuId: { $in: ids }, status: { $in: ACTIVE } } },
      { $group: { _id: { $ifNull: ['$ldapUsername', { $ifNull: [{ $toString: '$userId' }, { $toString: '$guestId' }] }] } } },
      { $count: 'n' },
    ]) : [],
    Payment.countDocuments({ status: 'review' }),
    Payment.aggregate([
      { $match: { status: 'paid', createdAt: { $gte: from } } },
      { $group: { _id: null, amount: { $sum: '$amount' }, n: { $sum: 1 } } },
    ]),
    Survey.countDocuments({ isActive: true }),
    SurveyService.satisfactionSummary(Math.max(days, 30)),
  ]);

  const statusTotals = { pending: 0, confirmed: 0, ready: 0, completed: 0, cancelled: 0 };
  let revenue = 0;
  for (const r of rows) {
    const point = index.get(tehranKey(menuDate.get(String(r._id.m))));
    statusTotals[r._id.s] = (statusTotals[r._id.s] || 0) + r.n;
    if (!point) continue;
    if (r._id.s === 'cancelled') {
      point.cancelled += r.n;
    } else {
      point.reserved += r.n;
      point.revenue += r.revenue;
      revenue += r.revenue;
      if (r._id.s === 'completed' || r._id.s === 'ready' || r._id.s === 'confirmed') point.delivered += r.n;
    }
  }

  const forecastIndex = new Map();
  const forecast = [];
  for (let i = 1; i <= 7; i += 1) {
    const d = addDays(today, i);
    const p = { key: tehranKey(d), label: formatJalaliDate(d), weekday: weekdayFa(d), count: 0, hasMenu: false };
    forecastIndex.set(p.key, p);
    forecast.push(p);
  }
  futureMenus.forEach((m) => { const p = forecastIndex.get(tehranKey(m.date)); if (p) p.hasMenu = true; });
  futureRows.forEach((r) => {
    const p = forecastIndex.get(tehranKey(menuDate.get(String(r._id.m))));
    if (p) p.count += r.n;
  });

  const todayPoint = index.get(tehranKey(today));
  const totalReserved = series.reduce((a, p) => a + p.reserved, 0);
  const totalCancelled = series.reduce((a, p) => a + p.cancelled, 0);
  const half = Math.floor(days / 2);
  const prev = series.slice(0, half).reduce((a, p) => a + p.reserved, 0);
  const curr = series.slice(days - half).reduce((a, p) => a + p.reserved, 0);

  return {
    days,
    generatedAt: new Date().toISOString(),
    kpis: {
      today: todayPoint?.reserved || 0,
      reserved: totalReserved,
      trendPercent: prev ? Math.round(((curr - prev) / prev) * 100) : null,
      cancelRate: totalReserved + totalCancelled ? Math.round((totalCancelled / (totalReserved + totalCancelled)) * 1000) / 10 : 0,
      activeEaters: owners[0]?.n || 0,
      revenue,
      paidAmount: payPaid[0]?.amount || 0,
      paymentsInReview: payReview,
      pendingOrders: statusTotals.pending,
      activeSurveys: surveyCount,
      satisfaction: satisfaction.average,
      nextWeekReservations: forecast.reduce((a, p) => a + p.count, 0),
    },
    series,
    statusTotals,
    forecast,
    topFoods,
    departments,
    satisfaction,
  };
}

async function overview(req, res) {
  try {
    const days = [7, 14, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const hit = cache.get(days);
    if (hit && Date.now() - hit.at < CACHE_MS && req.query.fresh !== '1') {
      return res.json({ success: true, data: hit.data, cached: true });
    }
    const data = await buildOverview(days);
    cache.set(days, { at: Date.now(), data });
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[insights]', err);
    return res.status(500).json({ success: false, message: 'خطا در محاسبه داشبورد' });
  }
}

module.exports = { overview, buildOverview };
