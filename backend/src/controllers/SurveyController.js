// Surveys: user side (pending / submit / skip) and admin side (CRUD + anonymous results).
const SurveyService = require('../services/SurveyService');

function fail(res, err) {
  const status = err instanceof SurveyService.SurveyError ? err.status : 500;
  if (status === 500) console.error('[survey]', err);
  return res.status(status).json({ success: false, message: status === 500 ? 'خطا در پردازش نظرسنجی' : err.message });
}

const wrap = (fn) => async (req, res) => {
  try { return await fn(req, res); } catch (err) { return fail(res, err); }
};

module.exports = {
  pending: wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: await SurveyService.pendingForUser(req.user) });
  }),
  submit: wrap(async (req, res) => {
    await SurveyService.submit(req.user, req.params.id, req.body || {});
    res.json({ success: true, message: 'سپاس! نظر شما به‌صورت ناشناس ثبت شد.' });
  }),
  skip: wrap(async (req, res) => {
    await SurveyService.skip(req.user, req.params.id);
    res.json({ success: true });
  }),

  adminList: wrap(async (_req, res) => res.json({ success: true, data: await SurveyService.listForAdmin() })),
  adminCreate: wrap(async (req, res) => res.status(201).json({ success: true, data: await SurveyService.create(req.body, req.user) })),
  adminUpdate: wrap(async (req, res) => res.json({ success: true, data: await SurveyService.update(req.params.id, req.body) })),
  adminDelete: wrap(async (req, res) => { await SurveyService.remove(req.params.id); res.json({ success: true }); }),
  adminResults: wrap(async (req, res) => {
    const cycle = typeof req.query.cycle === 'string' && /^[0-9]{4}-[WM][0-9]{2}$|^once$/.test(req.query.cycle) ? req.query.cycle : null;
    res.json({ success: true, data: await SurveyService.results(req.params.id, cycle) });
  }),
};
