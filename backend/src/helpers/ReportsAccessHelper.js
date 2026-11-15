const Order = require('../models/Order');
const Week = require('../models/Week');
const DailyMenu = require('../models/DailyMenu');
const { getSettingsLean } = require('../services/SettingsService');
const { isAutoConfirmMode } = require('./PaymentConfigHelper');

async function countPendingOrders(weeks) {
  if (!weeks.length) return 0;
  const weekIds = weeks.map((week) => week._id);
  const menuIds = (await DailyMenu.find({ weekId: { $in: weekIds } }).select('_id').lean()).map((day) => day._id);
  const legacyDates = weeks.filter((week) => week.startDate && week.endDate).map((week) => ({
    weekId: null,
    dailyMenuId: null,
    orderDate: { $gte: week.startDate, $lte: new Date(new Date(week.endDate).setHours(23, 59, 59, 999)) },
  }));
  return Order.countDocuments({
    status: 'pending',
    $or: [
      { weekId: { $in: weekIds } },
      { dailyMenuId: { $in: menuIds } },
      ...legacyDates,
    ],
  });
}

function buildAccessMessage(pendingCount) {
  if (pendingCount <= 0) return null;
  return `${pendingCount.toLocaleString('fa-IR')} سفارش در هفته فعالِ این گزارش هنوز تایید نشده است. ابتدا سفارش‌های همان هفته را در بخش سفارش‌ها تایید کنید.`;
}

async function getReportsAccessForUser(_user, { weekId, range } = {}) {
  let activeWeeks;
  if (weekId) {
    const week = await Week.findById(weekId);
    if (!week) {
      const error = new Error('هفته یافت نشد');
      error.status = 404;
      throw error;
    }
    activeWeeks = week.isActive || week.status === 'active' ? [week] : [];
  } else if (range) {
    activeWeeks = await Week.find({
      $or: [{ isActive: true }, { status: 'active' }],
      startDate: { $lte: range.end },
      endDate: { $gte: range.start },
    }).select('_id startDate endDate').lean();
  } else {
    const week = await Week.findOne({ isActive: true }).select('_id startDate endDate').lean();
    activeWeeks = week ? [week] : [];
  }
  const pendingCount = await countPendingOrders(activeWeeks);
  if (isAutoConfirmMode(await getSettingsLean())) {
    // گزارش‌ها فقط سفارش‌های پرداخت‌شده (تاییدشده خودکار) را نشان می‌دهند
    return { allowed: true, pendingCount, message: null, paymentMode: true };
  }
  return {
    allowed: pendingCount === 0,
    pendingCount,
    message: buildAccessMessage(pendingCount),
  };
}

async function assertReportsAccess(user) {
  const status = await getReportsAccessForUser(user);
  if (!status.allowed) {
    const error = new Error(status.message);
    error.status = 403;
    throw error;
  }
  return status;
}

module.exports = {
  countPendingOrders,
  getReportsAccessForUser,
  assertReportsAccess,
};
