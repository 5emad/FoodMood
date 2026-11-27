// Anonymous, optional weekly / monthly surveys and food ratings.
const crypto = require('crypto');
const mongoose = require('mongoose');
const Survey = require('../models/Survey');
const SurveyResponse = require('../models/SurveyResponse');
const SurveyReceipt = require('../models/SurveyReceipt');
const Order = require('../models/Order');
const { buildOrderOwnerFilter, isLdapAuth } = require('../helpers/AuthUserHelper');
const { getCurrentPersianParts, getPersianWeekNumber, startOfDay } = require('../helpers/DateHelper');
const { resolveUserDepartmentIds } = require('./AnnouncementService');

const SCORE_LABELS = { 1: 'ضعیف', 2: 'متوسط', 3: 'خوب', 4: 'عالی' };
const DELIVERED = ['confirmed', 'ready', 'completed'];

class SurveyError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

function secret() {
  return process.env.SURVEY_SECRET || process.env.SESSION_SECRET || process.env.JWT_SECRET || 'foodmood-survey';
}

function voterKey(user = {}) {
  if (user.authSource === 'guest' || user.guestId) return `g:${user.guestId}`;
  if (isLdapAuth(user)) return `l:${String(user.username || '').toLowerCase()}`;
  return `u:${user.id || user._id}`;
}

function voterHash(user, surveyId, cycleKey) {
  return crypto.createHmac('sha256', secret()).update(`${surveyId}|${cycleKey}|${voterKey(user)}`).digest('hex');
}

function cycleKeyFor(period, date = new Date()) {
  if (period === 'once') return 'once';
  const p = getCurrentPersianParts(date);
  if (period === 'monthly') return `${p.year}-M${String(p.month).padStart(2, '0')}`;
  return `${p.year}-W${String(getPersianWeekNumber(date)).padStart(2, '0')}`;
}

function cycleLabel(period, key) {
  if (key === 'once') return 'یک‌باره';
  const [y, part] = key.split('-');
  const n = Number(part.slice(1));
  const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
  return period === 'monthly' || part.startsWith('M') ? `${MONTHS[n - 1] || n} ${y}` : `هفته ${n} سال ${y}`;
}

function activeFilter(now = new Date()) {
  return {
    isActive: true,
    $and: [
      { $or: [{ startsAt: null }, { startsAt: { $lte: now } }] },
      { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] },
    ],
  };
}

// aggregate() does not cast like find(): turn string ids into ObjectIds.
function castOwner(filter) {
  if (Array.isArray(filter)) return filter.map(castOwner);
  if (!filter || typeof filter !== 'object' || filter instanceof mongoose.Types.ObjectId) return filter;
  const out = {};
  for (const [k, v] of Object.entries(filter)) {
    if ((k === 'userId' || k === 'guestId') && typeof v === 'string' && mongoose.isValidObjectId(v)) out[k] = new mongoose.Types.ObjectId(v);
    else out[k] = castOwner(v);
  }
  return out;
}

/** Distinct foods the user received recently (newest first). */
async function recentFoodsForUser(user, limit = 6) {
  const owner = castOwner(await buildOrderOwnerFilter(user));
  const since = new Date(Date.now() - 45 * 864e5);
  const rows = await Order.aggregate([
    { $match: { ...owner, status: { $in: DELIVERED }, orderDate: { $gte: new Date(since.getTime() - 30 * 864e5) } } },
    // Only meals whose serving day has passed (the user actually ate them).
    { $lookup: { from: 'dailymenus', localField: 'dailyMenuId', foreignField: '_id', as: 'dm', pipeline: [{ $project: { date: 1 } }] } },
    { $addFields: { served: { $ifNull: [{ $first: '$dm.date' }, '$orderDate'] } } },
    { $match: { served: { $gte: since, $lte: new Date() } } },
    { $sort: { served: -1 } },
    { $lookup: { from: 'menuitems', localField: 'menuItemId', foreignField: '_id', as: 'mi', pipeline: [{ $project: { foodId: 1 } }] } },
    { $addFields: { fid: { $ifNull: ['$foodId', { $first: '$mi.foodId' }] } } },
    { $match: { fid: { $ne: null } } },
    { $group: { _id: '$fid', last: { $first: '$served' } } },
    { $sort: { last: -1 } },
    { $limit: limit },
    { $lookup: { from: 'foods', localField: '_id', foreignField: '_id', as: 'food' } },
    { $unwind: '$food' },
    { $project: { _id: 0, foodId: '$_id', name: '$food.name', image: '$food.image' } },
  ]);
  return rows;
}

function publicSurvey(s) {
  return {
    _id: String(s._id),
    title: s.title,
    description: s.description,
    kind: s.kind,
    period: s.period,
    questions: (s.questions || []).map((q) => ({
      _id: String(q._id), text: q.text, type: q.type, options: q.options || [], required: !!q.required,
    })),
  };
}

/** Surveys this user has not answered or skipped in the current cycle. */
async function pendingForUser(user) {
  const isGuest = user?.authSource === 'guest';
  const surveys = await Survey.find(activeFilter()).sort({ createdAt: -1 }).limit(10).lean();
  if (!surveys.length) return [];
  let deptIds = null;
  const out = [];
  for (const s of surveys) {
    if (isGuest && !s.includeGuests) continue;
    if (s.audience === 'department') {
      if (deptIds === null) deptIds = (await resolveUserDepartmentIds(user)).map(String);
      const allowed = (s.departmentIds || []).map(String);
      if (!deptIds.some((d) => allowed.includes(d))) continue;
    }
    const cycleKey = cycleKeyFor(s.period);
    // eslint-disable-next-line no-await-in-loop
    const done = await SurveyReceipt.exists({ surveyId: s._id, cycleKey, voterHash: voterHash(user, s._id, cycleKey) });
    if (done) continue;
    const item = { ...publicSurvey(s), cycleKey, cycleLabel: cycleLabel(s.period, cycleKey) };
    if (s.kind === 'food') {
      // eslint-disable-next-line no-await-in-loop
      item.foods = await recentFoodsForUser(user, s.maxFoods || 6);
      if (!item.foods.length && !item.questions.length) continue;
    }
    out.push(item);
  }
  return out;
}

async function claimReceipt(user, survey, cycleKey, status) {
  try {
    await SurveyReceipt.create({
      surveyId: survey._id, cycleKey, voterHash: voterHash(user, survey._id, cycleKey), status, day: startOfDay(),
    });
    return true;
  } catch (err) {
    if (err?.code === 11000) return false;
    throw err;
  }
}

async function loadActive(surveyId) {
  if (!mongoose.isValidObjectId(surveyId)) throw new SurveyError('نظرسنجی یافت نشد', 404);
  const survey = await Survey.findOne({ _id: surveyId, ...activeFilter() }).lean();
  if (!survey) throw new SurveyError('این نظرسنجی فعال نیست', 404);
  return survey;
}

async function submit(user, surveyId, body = {}) {
  const survey = await loadActive(surveyId);
  if (user?.authSource === 'guest' && !survey.includeGuests) throw new SurveyError('این نظرسنجی برای شما نیست', 403);
  const cycleKey = cycleKeyFor(survey.period);

  const qmap = new Map((survey.questions || []).map((q) => [String(q._id), q]));
  const answers = [];
  for (const a of Array.isArray(body.answers) ? body.answers.slice(0, 50) : []) {
    const q = qmap.get(String(a?.questionId || ''));
    if (!q) continue;
    let value = a.value;
    if (q.type === 'rating4') {
      value = Number(value);
      if (!Number.isInteger(value) || value < 1 || value > 4) continue;
    } else if (q.type === 'choice') {
      value = String(value || '');
      if (!(q.options || []).includes(value)) continue;
    } else {
      value = String(value || '').trim().slice(0, 500);
      if (!value) continue;
    }
    answers.push({ questionId: String(q._id), value });
  }
  for (const q of survey.questions || []) {
    if (q.required && !answers.some((a) => a.questionId === String(q._id))) {
      throw new SurveyError(`به پرسش «${q.text}» پاسخ دهید`);
    }
  }

  const foodRatings = [];
  if (survey.kind === 'food') {
    const allowed = new Map((await recentFoodsForUser(user, survey.maxFoods || 6)).map((f) => [String(f.foodId), f]));
    const seen = new Set();
    for (const r of Array.isArray(body.foodRatings) ? body.foodRatings.slice(0, 20) : []) {
      const id = String(r?.foodId || '');
      const score = Number(r?.score);
      if (!allowed.has(id) || seen.has(id) || !Number.isInteger(score) || score < 1 || score > 4) continue;
      seen.add(id);
      foodRatings.push({ foodId: allowed.get(id).foodId, foodName: allowed.get(id).name, score });
    }
  }
  const comment = String(body.comment || '').trim().slice(0, 500);
  if (!answers.length && !foodRatings.length && !comment) throw new SurveyError('حداقل به یک مورد پاسخ دهید');

  if (!(await claimReceipt(user, survey, cycleKey, 'answered'))) {
    throw new SurveyError('شما در این دوره قبلاً در این نظرسنجی شرکت کرده‌اید', 409);
  }
  await SurveyResponse.create({ surveyId: survey._id, cycleKey, day: startOfDay(), answers, foodRatings, comment });
  return { cycleKey };
}

async function skip(user, surveyId) {
  const survey = await loadActive(surveyId);
  await claimReceipt(user, survey, cycleKeyFor(survey.period), 'skipped');
}

// ── Admin ────────────────────────────────────────────────────────────
function sanitizeSurveyInput(body = {}) {
  const kind = body.kind === 'food' ? 'food' : 'general';
  const period = ['weekly', 'monthly', 'once'].includes(body.period) ? body.period : 'weekly';
  const questions = (Array.isArray(body.questions) ? body.questions : []).slice(0, 15).map((q) => ({
    ...(q._id && mongoose.isValidObjectId(q._id) ? { _id: q._id } : {}),
    text: String(q.text || '').trim().slice(0, 200),
    type: ['rating4', 'choice', 'text'].includes(q.type) ? q.type : 'rating4',
    options: (Array.isArray(q.options) ? q.options : []).map((o) => String(o || '').trim().slice(0, 80)).filter(Boolean).slice(0, 8),
    required: !!q.required,
  })).filter((q) => q.text && (q.type !== 'choice' || q.options.length >= 2));
  const title = String(body.title || '').trim().slice(0, 120);
  if (!title) throw new SurveyError('عنوان نظرسنجی الزامی است');
  if (kind === 'general' && !questions.length) throw new SurveyError('حداقل یک پرسش اضافه کنید');
  const date = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d : null; };
  return {
    title,
    description: String(body.description || '').trim().slice(0, 400),
    kind,
    period,
    questions,
    maxFoods: Math.min(12, Math.max(1, Number(body.maxFoods) || 6)),
    audience: body.audience === 'department' ? 'department' : 'all',
    departmentIds: (Array.isArray(body.departmentIds) ? body.departmentIds : []).filter((id) => mongoose.isValidObjectId(id)),
    includeGuests: !!body.includeGuests,
    isActive: body.isActive !== false,
    startsAt: date(body.startsAt),
    endsAt: date(body.endsAt),
  };
}

async function listForAdmin() {
  const surveys = await Survey.find().sort({ createdAt: -1 }).lean();
  const counts = await SurveyResponse.aggregate([{ $group: { _id: '$surveyId', n: { $sum: 1 } } }]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  return surveys.map((s) => ({ ...s, responseCount: byId.get(String(s._id)) || 0, currentCycle: cycleKeyFor(s.period) }));
}

async function create(body, actor) {
  return Survey.create({ ...sanitizeSurveyInput(body), createdBy: actor?.username || null });
}

async function update(id, body) {
  if (!mongoose.isValidObjectId(id)) throw new SurveyError('نظرسنجی یافت نشد', 404);
  const doc = await Survey.findByIdAndUpdate(id, sanitizeSurveyInput(body), { new: true, runValidators: true });
  if (!doc) throw new SurveyError('نظرسنجی یافت نشد', 404);
  return doc;
}

async function remove(id) {
  if (!mongoose.isValidObjectId(id)) throw new SurveyError('نظرسنجی یافت نشد', 404);
  await Promise.all([
    Survey.deleteOne({ _id: id }),
    SurveyResponse.deleteMany({ surveyId: id }),
    SurveyReceipt.deleteMany({ surveyId: id }),
  ]);
}

/** Aggregated, anonymous results. Text answers are returned shuffled without dates. */
async function results(id, cycleKey) {
  if (!mongoose.isValidObjectId(id)) throw new SurveyError('نظرسنجی یافت نشد', 404);
  const survey = await Survey.findById(id).lean();
  if (!survey) throw new SurveyError('نظرسنجی یافت نشد', 404);
  const sid = survey._id;

  const cycles = await SurveyResponse.aggregate([
    { $match: { surveyId: sid } },
    { $group: { _id: '$cycleKey', n: { $sum: 1 } } },
    { $sort: { _id: -1 } },
    { $limit: 52 },
  ]);
  const match = { surveyId: sid, ...(cycleKey ? { cycleKey: String(cycleKey) } : {}) };
  const receiptMatch = { surveyId: sid, ...(cycleKey ? { cycleKey: String(cycleKey) } : {}) };

  const [total, receipts, answerAgg, foodAgg, texts] = await Promise.all([
    SurveyResponse.countDocuments(match),
    SurveyReceipt.aggregate([{ $match: receiptMatch }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    SurveyResponse.aggregate([
      { $match: match },
      { $unwind: '$answers' },
      { $match: { 'answers.value': { $type: ['number', 'string'] } } },
      { $group: { _id: { q: '$answers.questionId', v: '$answers.value' }, n: { $sum: 1 } } },
    ]),
    SurveyResponse.aggregate([
      { $match: match },
      { $unwind: '$foodRatings' },
      { $group: {
        _id: '$foodRatings.foodId',
        name: { $last: '$foodRatings.foodName' },
        avg: { $avg: '$foodRatings.score' },
        n: { $sum: 1 },
        s1: { $sum: { $cond: [{ $eq: ['$foodRatings.score', 1] }, 1, 0] } },
        s2: { $sum: { $cond: [{ $eq: ['$foodRatings.score', 2] }, 1, 0] } },
        s3: { $sum: { $cond: [{ $eq: ['$foodRatings.score', 3] }, 1, 0] } },
        s4: { $sum: { $cond: [{ $eq: ['$foodRatings.score', 4] }, 1, 0] } },
      } },
      { $sort: { avg: -1, n: -1 } },
      { $limit: 100 },
    ]),
    SurveyResponse.aggregate([
      { $match: { ...match, comment: { $ne: '' } } },
      { $sample: { size: 50 } },
      { $project: { _id: 0, comment: 1 } },
    ]),
  ]);

  const questions = (survey.questions || []).map((q) => {
    const rows = answerAgg.filter((r) => r._id.q === String(q._id));
    const dist = {};
    rows.forEach((r) => { dist[String(r._id.v)] = r.n; });
    const n = rows.reduce((a, r) => a + r.n, 0);
    const out = { _id: String(q._id), text: q.text, type: q.type, options: q.options, count: n };
    if (q.type === 'rating4') {
      out.distribution = [1, 2, 3, 4].map((v) => ({ value: v, label: SCORE_LABELS[v], count: dist[v] || 0 }));
      out.average = n ? rows.reduce((a, r) => a + Number(r._id.v) * r.n, 0) / n : null;
    } else if (q.type === 'choice') {
      out.distribution = (q.options || []).map((o) => ({ value: o, label: o, count: dist[o] || 0 }));
    } else {
      out.samples = rows.map((r) => String(r._id.v)).sort(() => Math.random() - 0.5).slice(0, 50);
    }
    return out;
  });

  const rc = Object.fromEntries(receipts.map((r) => [r._id, r.n]));
  return {
    survey: { _id: String(sid), title: survey.title, kind: survey.kind, period: survey.period },
    cycles: cycles.map((c) => ({ key: c._id, label: cycleLabel(survey.period, c._id), count: c.n })),
    cycleKey: cycleKey || null,
    totals: { responses: total, answered: rc.answered || 0, skipped: rc.skipped || 0 },
    questions,
    foods: foodAgg.map((f) => ({
      foodId: String(f._id), name: f.name, average: Math.round(f.avg * 100) / 100, count: f.n,
      distribution: [f.s1, f.s2, f.s3, f.s4],
    })),
    comments: texts.map((t) => t.comment),
  };
}

/** Satisfaction across all food ratings for the admin dashboard. */
async function satisfactionSummary(days = 90) {
  const since = startOfDay(new Date(Date.now() - days * 864e5));
  const [row] = await SurveyResponse.aggregate([
    { $match: { day: { $gte: since } } },
    { $unwind: '$foodRatings' },
    { $group: {
      _id: null, avg: { $avg: '$foodRatings.score' }, n: { $sum: 1 },
      s1: { $sum: { $cond: [{ $eq: ['$foodRatings.score', 1] }, 1, 0] } },
      s2: { $sum: { $cond: [{ $eq: ['$foodRatings.score', 2] }, 1, 0] } },
      s3: { $sum: { $cond: [{ $eq: ['$foodRatings.score', 3] }, 1, 0] } },
      s4: { $sum: { $cond: [{ $eq: ['$foodRatings.score', 4] }, 1, 0] } },
    } },
  ]);
  const top = await SurveyResponse.aggregate([
    { $match: { day: { $gte: since } } },
    { $unwind: '$foodRatings' },
    { $group: { _id: '$foodRatings.foodId', name: { $last: '$foodRatings.foodName' }, avg: { $avg: '$foodRatings.score' }, n: { $sum: 1 } } },
    { $match: { n: { $gte: 1 } } },
    { $sort: { avg: -1, n: -1 } },
    { $limit: 8 },
  ]);
  return {
    average: row ? Math.round(row.avg * 100) / 100 : null,
    count: row?.n || 0,
    distribution: row ? [row.s1, row.s2, row.s3, row.s4] : [0, 0, 0, 0],
    topFoods: top.map((t) => ({ name: t.name, average: Math.round(t.avg * 100) / 100, count: t.n })),
  };
}

/** First start: one monthly food survey and one weekly service survey. */
async function seedDefaults() {
  if (await Survey.estimatedDocumentCount()) return;
  await Survey.create([
    {
      title: 'نظر شما درباره غذاهای اخیر',
      description: 'به غذاهایی که اخیراً سفارش داده‌اید از «ضعیف» تا «عالی» امتیاز دهید. پاسخ‌ها کاملاً ناشناس است.',
      kind: 'food', period: 'monthly', maxFoods: 6, createdBy: 'system',
    },
    {
      title: 'نظرسنجی هفتگی سرویس غذا',
      description: 'کمتر از ۳۰ ثانیه — بدون نام.',
      kind: 'general', period: 'weekly', createdBy: 'system',
      questions: [
        { text: 'کیفیت و طعم غذا', type: 'rating4' },
        { text: 'حجم و کفایت غذا', type: 'rating4' },
        { text: 'نظم و سرعت توزیع', type: 'rating4' },
      ],
    },
  ]);
}

module.exports = {
  SurveyError,
  SCORE_LABELS,
  cycleKeyFor,
  pendingForUser,
  submit,
  skip,
  listForAdmin,
  create,
  update,
  remove,
  results,
  satisfactionSummary,
  seedDefaults,
};
