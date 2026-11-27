const MS_PER_DAY = 24 * 60 * 60 * 1000;
const digitMap = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
};

function normalizeDigits(value) {
  return String(value).replace(/[۰-۹٠-٩]/g, (digit) => digitMap[digit] || digit);
}

function startOfDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function getCurrentPersianParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date);

  const pick = (type) => Number(normalizeDigits(parts.find((part) => part.type === type)?.value));
  return { year: pick('year'), month: pick('month'), day: pick('day') };
}

function jalaliToGregorian(jy, jm, jd) {
  jy = Number(normalizeDigits(jy));
  jm = Number(normalizeDigits(jm));
  jd = Number(normalizeDigits(jd));

  let gy;
  if (jy > 979) {
    gy = 1600;
    jy -= 979;
  } else {
    gy = 621;
  }

  let days = (365 * jy)
    + Math.floor(jy / 33) * 8
    + Math.floor(((jy % 33) + 3) / 4)
    + 78
    + jd
    + (jm < 7 ? (jm - 1) * 31 : ((jm - 7) * 30) + 186);

  gy += 400 * Math.floor(days / 146097);
  days %= 146097;

  if (days > 36524) {
    gy += 100 * Math.floor(--days / 36524);
    days %= 36524;
    if (days >= 365) days += 1;
  }

  gy += 4 * Math.floor(days / 1461);
  days %= 1461;

  if (days > 365) {
    gy += Math.floor((days - 1) / 365);
    days = (days - 1) % 365;
  }

  let gd = days + 1;
  const salA = [0, 31, ((gy % 4 === 0 && gy % 100 !== 0) || (gy % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let gm = 0;
  for (; gm < 13 && gd > salA[gm]; gm += 1) {
    gd -= salA[gm];
  }

  return new Date(gy, gm - 1, gd);
}

function parseJalaliDate(value) {
  if (!value) return null;
  // حذف کاراکترهای جهت‌نما و جداکننده‌های محلی که toLocaleDateString ممکن است اضافه کند
  const normalized = normalizeDigits(value)
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .trim()
    .replace(/[-.]/g, '/')
    .replace(/\s+/g, '');
  const match = normalized.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (!match) return null;
  return startOfDay(jalaliToGregorian(match[1], match[2], match[3]));
}

/** پایان همان روز شمسی (۲۳:۵۹:۵۹.۹۹۹) — برای انقضا / مهلت */
function endOfJalaliDay(value) {
  const parsed = parseJalaliDate(value);
  if (!parsed) return null;
  const end = new Date(parsed);
  end.setHours(23, 59, 59, 999);
  return end;
}

function formatJalaliDate(date) {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(date));
}

function formatJalaliMonth(date) {
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: 'long',
  }).format(new Date(date));
}

function getPersianWeekStart(date = new Date()) {
  const d = startOfDay(date);
  const daysSinceSaturday = (d.getDay() + 1) % 7;
  return addDays(d, -daysSinceSaturday);
}

function getPersianWeekRange(date = new Date()) {
  const start = getPersianWeekStart(date);
  const end = addDays(start, 6);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

/** شماره هفته از ابتدای سال شمسی (۱ فروردین) */
function getPersianWeekNumber(date = new Date()) {
  const parts = getCurrentPersianParts(date);
  const yearStart = startOfDay(jalaliToGregorian(parts.year, 1, 1));
  const current = startOfDay(date);
  const weekStart = getPersianWeekStart(current);
  return Math.max(1, Math.floor((weekStart - yearStart) / MS_PER_DAY / 7) + 1);
}

function getPersianMonthRange(date = new Date()) {
  const currentParts = getCurrentPersianParts(date);
  const year = currentParts.year;
  const month = currentParts.month;
  const lastDay = daysInJalaliMonth(year, month);
  const start = parseJalaliDate(`${year}/${month}/01`);
  const endDay = parseJalaliDate(`${year}/${month}/${lastDay}`);
  if (!start || !endDay) {
    const current = startOfDay(date);
    return { start: current, end: current };
  }
  // Keep end as start-of-last-day; callers that need inclusive EOD use endOfRange/endOfJalaliDay.
  // Avoid setHours(23:59) which can roll into the next Jalali day when server TZ ≠ Tehran.
  return { start, end: endDay };
}

/** تعداد روزهای ماه شمسی (اسفند ۲۹ یا ۳۰) */
function daysInJalaliMonth(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return 30;
  if (m <= 6) return 31;
  if (m <= 11) return 30;
  // اسفند: اگر ۳۰ معتبر باشد سال کبیسه است
  const probe = parseJalaliDate(`${y}/12/30`);
  if (!probe) return 29;
  const parts = getCurrentPersianParts(probe);
  return (parts.year === y && parts.month === 12) ? 30 : 29;
}

function getJalaliWeekTitle(start, end) {
  return `${formatJalaliDate(start)} تا ${formatJalaliDate(end)}`;
}

module.exports = {
  startOfDay,
  addDays,
  formatJalaliDate,
  formatJalaliMonth,
  parseJalaliDate,
  endOfJalaliDay,
  getPersianWeekRange,
  getPersianWeekStart,
  getPersianWeekNumber,
  getPersianMonthRange,
  daysInJalaliMonth,
  getJalaliWeekTitle,
  getCurrentPersianParts,
};
