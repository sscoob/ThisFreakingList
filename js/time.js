// Date helpers. Dates are plain 'YYYY-MM-DD' strings (device local calendar day).
// Day math is done in UTC on those strings so DST never shifts a day.

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const pad = (n) => String(n).padStart(2, '0');

export function isYmd(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export function isHm(s) {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

/** Local calendar day of a Date. */
export function ymd(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function hm(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toUTC(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUTC(ms) {
  const t = new Date(ms);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function addDays(s, n) {
  return fromUTC(toUTC(s) + n * 86400000);
}

/** Whole days from a to b (b - a). */
export function diffDays(a, b) {
  return Math.round((toUTC(b) - toUTC(a)) / 86400000);
}

export function weekday(s) {
  return new Date(toUTC(s)).getUTCDay();
}

/** Local Date at a wall-clock time on a day. */
export function at(s, time = '00:00') {
  const [y, m, d] = s.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, min, 0, 0);
}

export function minutes(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(total) {
  const t = ((total % 1440) + 1440) % 1440;
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
}

/** '13:05' -> '1:05 PM' */
export function fmtTime(time) {
  if (!isHm(time)) return '';
  const [h, m] = time.split(':').map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** 'Sat, Dec 19' (adds year if not current year) */
export function fmtDate(s, { year, weekday: wd = true } = {}) {
  const [y, m, d] = s.split('-').map(Number);
  const showYear = year ?? y !== new Date().getFullYear();
  return `${wd ? DAYS[weekday(s)] + ', ' : ''}${MONTHS[m - 1]} ${d}${showYear ? ', ' + y : ''}`;
}

/** Friendly relative day label. */
export function relDay(s, today) {
  const n = diffDays(today, s);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  if (n > 1 && n < 7) return DAYS_FULL[weekday(s)];
  return fmtDate(s, { weekday: true });
}

/** Sunday that starts the Sun–Sat week containing s. */
export function weekStart(s) {
  return addDays(s, -weekday(s));
}

/** Week number where week 1 is the Sun–Sat week containing termStart. Null if no term start. */
export function weekNumber(s, termStart) {
  if (!isYmd(termStart)) return null;
  return Math.floor(diffDays(weekStart(termStart), weekStart(s)) / 7) + 1;
}

/** 'Dec 6–12' or 'Nov 29–Dec 5' */
export function fmtRange(a, b) {
  const [, am, ad] = a.split('-').map(Number);
  const [, bm, bd] = b.split('-').map(Number);
  return am === bm ? `${MONTHS[am - 1]} ${ad}–${bd}` : `${MONTHS[am - 1]} ${ad}–${MONTHS[bm - 1]} ${bd}`;
}

/** 95 min -> '1h 35m' */
export function fmtDuration(ms) {
  const total = Math.max(0, Math.round(ms / 60000));
  if (total < 60) return `${total}m`;
  const d = Math.floor(total / 1440);
  const h = Math.floor((total % 1440) / 60);
  const m = total % 60;
  if (d > 0) return h ? `${d}d ${h}h` : `${d}d`;
  return m ? `${h}h ${m}m` : `${h}h`;
}
