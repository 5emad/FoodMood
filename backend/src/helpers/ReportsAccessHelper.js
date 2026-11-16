const Week = require('../models/Week');

async function getReportsAccessForUser(_user, { weekId, range } = {}) {
  if (weekId) {
    const week = await Week.findById(weekId);
    if (!week) {
      const error = new Error('هفته یافت نشد');
      error.status = 404;
      throw error;
    }
    if (week.isActive || week.status === 'active') {
      return { allowed: false, pendingCount: 0, message: 'گزارش هفتهٔ فعال تا غیرفعال شدن هفته نمایش داده نمی‌شود.' };
    }
    return { allowed: true, pendingCount: 0, message: null };
  } else if (range) {
    // Monthly reports exclude active-week dates when building the report.
    return { allowed: true, pendingCount: 0, message: null };
  } else {
    const week = await Week.findOne({ isActive: false, status: 'inactive' }).sort({ startDate: -1 }).select('_id').lean();
    return week
      ? { allowed: true, pendingCount: 0, message: null }
      : { allowed: false, pendingCount: 0, message: 'هفتهٔ غیرفعالی برای گزارش وجود ندارد.' };
  }
}

async function assertReportsAccess(user, scope) {
  const status = await getReportsAccessForUser(user, scope);
  if (!status.allowed) {
    const error = new Error(status.message);
    error.status = 403;
    throw error;
  }
  return status;
}

module.exports = {
  getReportsAccessForUser,
  assertReportsAccess,
};
