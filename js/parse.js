// Natural-language parsing: quick-add tasks and pasted class schedules. Pure functions.

import { ymd, addDays, weekday, isYmd, pad, diffDays } from './time.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
// English + Tagalog weekdays ('linggo' is skipped: it also means 'week')
const DAY_RE = '(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|lunes|martes|miyerkol?es|miyerkules|huwebes|biyernes|sabado)';
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const TL_DAYS = { lun: 1, mar: 2, miy: 3, huw: 4, biy: 5, sab: 6 };
// optional lead word before a date/time; \b so 'reflection' or 'noon' never lose their ending
const LEAD = '(?:(?:\\b(?:due|by|on|at|until|til)|@)\\s+)?';
const LEAD_START = /^(?:due|by|on|at|until|til|@)\s/i;

const TYPE_RULES = [
  ['Summative', /\b(long quiz|summative|lq\d*|s\d+\s*-?\s*summative)\b/i],
  ['Finals/Exam', /\b(finals?(?!\s+output\b)|midterms?|prelims?|exams?|departmental)\b/i],
  ['Technical', /\b(technical|machine problem|mp\d*|lab (?:activity|exercise|report|work)|m\d+-technical)\b/i],
  ['Forum', /\b(forum|discussion|discuss)\b/i],
  ['Project', /\b(project|presentation|video|final output|portfolio)\b/i],
  ['Formative', /\b(quiz(?:zes)?|short quiz|sq\d*|formative|seatwork|sw\d*|reflection|activity|assignment|essay|worksheet|f\d+)\b/i],
];

function dayIndex(word) {
  const w = word.toLowerCase();
  const en = DAY_KEYS.indexOf(w.slice(0, 3));
  if (en >= 0 && !/^(mar|sab)/.test(w)) return en;
  return TL_DAYS[w.slice(0, 3)] ?? -1;
}
const monthIndex = (word) => MONTHS.indexOf(word.toLowerCase().slice(0, 3));

/** h, m, meridiem -> 'HH:MM' or null */
function toHm(h, m, mer) {
  h = Number(h);
  m = m == null ? 0 : Number(m);
  if (!Number.isInteger(h) || m > 59) return null;
  if (mer) {
    if (h < 1 || h > 12) return null;
    mer = mer.toLowerCase();
    if (mer.startsWith('p') && h !== 12) h += 12;
    if (mer.startsWith('a') && h === 12) h = 0;
  } else if (h > 23) return null;
  return `${pad(h)}:${pad(m)}`;
}

const flip = (mer) => (mer.toLowerCase().startsWith('p') ? 'am' : 'pm');
const RANGE_RE = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/i;

/** Parse '10:00AM-12:40PM', '1-2:50pm', '1pm-3', '17:00-18:50'. Same-day only. Returns {start,end,index,length} or null. */
export function findTimeRange(text) {
  const re = new RegExp(RANGE_RE.source, 'gi');
  let m;
  while ((m = re.exec(text))) {
    const [all, h1, m1, mer1, h2, m2, mer2] = m;
    // need a colon or a meridiem somewhere, else it's probably "quiz 1-2" or a date
    if (!m1 && !m2 && !mer1 && !mer2) continue;
    // avoid matching inside dates like 12/20-12/22 or codes like F409-2
    const before = text[m.index - 1];
    if (before && /[\w/]/.test(before)) continue;
    let start;
    let end;
    if (mer1 && mer2) {
      start = toHm(h1, m1, mer1);
      end = toHm(h2, m2, mer2);
    } else if (mer2) {
      // '11-1pm' -> 11am-1pm ; '1-2:50pm' -> 1pm-2:50pm
      end = toHm(h2, m2, mer2);
      start = toHm(h1, m1, mer2);
      if (start && end && start >= end) start = toHm(h1, m1, flip(mer2));
    } else if (mer1) {
      // '1pm-3' -> 1pm-3pm ; '11am-1' -> 11am-1pm
      start = toHm(h1, m1, mer1);
      end = toHm(h2, m2, mer1);
      if (start && end && end <= start) end = toHm(h2, m2, flip(mer1));
    } else {
      start = toHm(h1, m1, null);
      end = toHm(h2, m2, null);
    }
    if (!start || !end || end <= start) continue; // overnight ranges are not supported
    return { start, end, index: m.index, length: all.length };
  }
  return null;
}

function cut(text, index, length) {
  return (text.slice(0, index) + ' ' + text.slice(index + length)).replace(/\s+/g, ' ');
}

function nextWeekday(today, target, includeToday = true) {
  let n = (target - weekday(today) + 7) % 7;
  if (n === 0 && !includeToday) n = 7;
  return addDays(today, n);
}

function inferYear(month, day, today) {
  const y = Number(today.slice(0, 4));
  for (const yr of [y, y + 1]) {
    const s = `${yr}-${pad(month + 1)}-${pad(day)}`;
    if (!isYmd(s)) continue;
    if (diffDays(today, s) >= -60 || yr === y + 1) return s;
  }
  return null;
}

// "chapter 1/2", "3/5 modules" are fractions, not dates
const FRACTION_BEFORE = /\b(chap(?:ter)?|ch|page|pg|p|module|mod|lesson|part|item|no|number|question|q|set|unit|slides?)\.?\s*$/i;
const FRACTION_AFTER = /^\s*(modules?|items?|pages?|chapters?|questions?|done|complete|finished|slides?|lessons?|parts?|points?|pts|of)\b/i;

/** Lowercase 'may' is usually Taglish ('may quiz' = 'there is a quiz'): only a month with a lead word, a year or a capital M. */
function mayIsMonth(m, word) {
  if (!/^may$/i.test(word.replace('.', ''))) return true;
  return word[0] === 'M' || LEAD_START.test(m[0]) || /20\d\d/.test(m[0]);
}

/** Find a date expression. Returns {date, index, length, kind} or null. */
export function findDate(text, today) {
  const tries = [
    ['iso', `${LEAD}\\b(\\d{4})-(\\d{1,2})-(\\d{1,2})\\b`, (m) => `${m[1]}-${pad(m[2])}-${pad(m[3])}`],
    ['month', `${LEAD}\\b${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s*(20\\d\\d))?`, (m) => {
      if (!mayIsMonth(m, m[1])) return null;
      return m[3] ? `${m[3]}-${pad(monthIndex(m[1]) + 1)}-${pad(m[2])}` : inferYear(monthIndex(m[1]), Number(m[2]), today);
    }],
    ['month', `${LEAD}\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH_RE}(?:,?\\s*(20\\d\\d))?\\b`, (m) => {
      if (!mayIsMonth(m, m[2])) return null;
      return m[3] ? `${m[3]}-${pad(monthIndex(m[2]) + 1)}-${pad(m[1])}` : inferYear(monthIndex(m[2]), Number(m[1]), today);
    }],
    ['slash', `${LEAD}\\b(\\d{1,2})/(\\d{1,2})(?:/(\\d{2}|\\d{4}))?\\b`, (m, src) => {
      if (FRACTION_BEFORE.test(src.slice(0, m.index)) || FRACTION_AFTER.test(src.slice(m.index + m[0].length))) return null;
      if (m[3]) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad(m[1])}-${pad(m[2])}`;
      return inferYear(Number(m[1]) - 1, Number(m[2]), today);
    }],
    ['rel', `${LEAD}\\b(?:the\\s+)?day\\s+after\\s+tomorrow\\b`, () => addDays(today, 2)],
    ['rel', `${LEAD}\\b(today|tonight|ngayon)\\b`, () => today],
    ['rel', `${LEAD}\\b(tomorrow|tmrw?|tom|bukas)\\b`, () => addDays(today, 1)],
    ['rel', `${LEAD}\\bin\\s+(\\d{1,3})\\s+(days?|weeks?|wks?)\\b`, (m) => addDays(today, Number(m[1]) * (m[2].toLowerCase().startsWith('w') ? 7 : 1))],
    ['weekday', `${LEAD}\\b(next\\s+(?:week\\s+)?|this\\s+|sa\\s+)?${DAY_RE}\\b`, (m) => {
      const target = dayIndex(m[2]);
      if (target < 0) return null;
      // 'next fri' / 'next week fri' = that weekday in NEXT Sun–Sat week
      if (m[1] && /next/i.test(m[1])) return addDays(today, 7 - weekday(today) + target);
      return nextWeekday(today, target, true);
    }],
    ['rel', `${LEAD}\\bnext\\s+week\\b`, () => addDays(today, 7 - weekday(today) + 1)],
  ];
  for (const [kind, src, fn] of tries) {
    const re = new RegExp(src, 'gi');
    let m;
    while ((m = re.exec(text))) {
      const date = fn(m, text);
      if (date && isYmd(date)) return { date, index: m.index, length: m[0].length, kind };
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return null;
}

/** Find a single clock time. Returns {time, index, length} or null. */
export function findTime(text) {
  const tries = [
    [new RegExp(`${LEAD}\\b(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)(?![a-z])`, 'i'), (m) => toHm(m[1], m[2], m[3])],
    // PH shorthand ('12nn' = noon, '12mn' = midnight deadline) and '11:59' alone
    [new RegExp(`${LEAD}\\b12\\s*nn\\b`, 'i'), () => '12:00'],
    [new RegExp(`${LEAD}\\b(midnight|eod|end of day|11:59|12\\s*mn)\\b(?!:)`, 'i'), () => '23:59'],
    [new RegExp(`${LEAD}\\b([01]?\\d|2[0-3]):([0-5]\\d)\\b`, 'i'), (m) => toHm(m[1], m[2], null)],
    [new RegExp(`${LEAD}\\b(noon|midday|tanghali)\\b`, 'i'), () => '12:00'],
  ];
  for (const [re, fn] of tries) {
    const m = re.exec(text);
    if (!m) continue;
    const time = fn(m);
    if (time) return { time, index: m.index, length: m[0].length };
  }
  return null;
}

// 'room 301', 'rm F409', or a bare F409 / f1203 / EB302 / F409A (course codes like IT0002 start their digits with 0)
const ROOM_RE = /\b(?:room|rm\.?)\s*#?\s*([A-Za-z]{0,2}-?\d{2,4}[A-Za-z]?)\b|\b([A-Za-z]{1,2}[1-9]\d{2,3}[A-Za-z]?)\b/gi;
export const isRoomLike = (tok) => /^[A-Za-z]{1,2}[1-9]\d{2,3}[A-Za-z]?$/.test(tok);

export function findRoom(text, courses = []) {
  const taken = new Set(courses.flatMap((c) => courseAliases(c)));
  const re = new RegExp(ROOM_RE.source, 'gi');
  let m;
  while ((m = re.exec(text))) {
    const room = m[1] || m[2];
    if (m[2] && taken.has(room.toLowerCase())) continue;
    return { room: room.toUpperCase(), index: m.index, length: m[0].length };
  }
  return null;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isLab(course) {
  return /\blab\b/i.test(course.nick) || /\blab\b/i.test(course.name) || /\d+L$/i.test(course.code);
}

/** Aliases a user might type for a course, longest first. */
export function courseAliases(course) {
  const out = new Set();
  const add = (s) => {
    s = (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (s.length >= 2) out.add(s);
  };
  add(course.code);
  add((course.code || '').replace(/L$/i, ''));
  const base = (course.nick || '').replace(/\(.*?\)/g, '').trim();
  add(base);
  for (const part of base.split(/[/|,]/)) add(part);
  const name = (course.name || '').replace(/\(.*?\)/g, '').trim();
  if (name.split(' ').length > 1) add(name);
  return [...out].sort((a, b) => b.length - a.length);
}

// short course nicknames that are also everyday words only count when typed in CAPS ('IT', 'PE' ok; 'it' no)
const COMMON = new Set(['it', 'is', 'in', 'on', 'at', 'to', 'me', 'my', 'we', 'us', 'an', 'as', 'be', 'do', 'go', 'he', 'if', 'no', 'of', 'or', 'so', 'up', 'am', 'pm', 'ok', 'na', 'sa', 'ng', 'ko', 'mo', 'ka', 'si', 'ni']);

/** Pick the course mentioned in text. Returns {course, index, length, suffix} or null. */
export function findCourse(text, courses) {
  const lower = text.toLowerCase();
  const hits = [];
  for (const c of courses) {
    for (const alias of courseAliases(c)) {
      const re = new RegExp(`(^|[^a-z0-9])(\\[?${escapeRe(alias)}\\]?)(\\s*\\(?(lab|lec)\\)?)?(?![a-z0-9])`, 'gi');
      let m;
      let found = null;
      while ((m = re.exec(lower))) {
        const index = m.index + m[1].length;
        if (COMMON.has(alias) && text.substr(index, m[2].length) !== m[2].toUpperCase()) continue;
        found = { course: c, alias, index, length: m[2].length + (m[3] ? m[3].length : 0), suffix: m[4] || '' };
        break;
      }
      if (found) {
        hits.push(found);
        break;
      }
    }
  }
  if (!hits.length) return null;
  const wantsLab = /\b(lab|laboratory|technical)\b/i.test(text);
  hits.sort((a, b) => {
    // exact code beats nickname; longer alias beats shorter
    const aCode = a.alias === a.course.code.toLowerCase() ? 1 : 0;
    const bCode = b.alias === b.course.code.toLowerCase() ? 1 : 0;
    if (aCode !== bCode) return bCode - aCode;
    if (a.alias.length !== b.alias.length) return b.alias.length - a.alias.length;
    return (isLab(b.course) === wantsLab) - (isLab(a.course) === wantsLab);
  });
  return hits[0];
}

export function detectType(text) {
  for (const [type, re] of TYPE_RULES) if (re.test(text)) return type;
  return 'Task';
}

// day changes: strong phrases always mean "no classes"; weak words only when nothing else is in the text
const STRONG_OFF = /\b(no\s+(?:f2f\s+|face[- ]to[- ]face\s+)?class(?:es)?|walang\s+pasok|class(?:es)?\s+(?:are\s+)?suspended|suspended\s+class(?:es)?|class\s+suspension)\b/i;
const WEAK = /\b(holiday|suspended|nc|online|oc|async|f2f|face[- ]to[- ]face)\b/i;
const FILLER = /^(?:(?:class(?:es)?|day|only|lang|muna|na|sa|ang|ng|on|the|all|lahat|ay|is|are)\s*)*$/i;
const FILLER_START = /^(?:(?:sa|ang|ng|on|the|ay|is|are|class(?:es)?|day)\s+)+/i;

function parseOverride(text, today) {
  if (findTimeRange(text) || findTime(text)) return null; // a time means it's an event/task
  const date = findDate(text, today);
  if (!date) return null;
  const rest = cut(text, date.index, date.length);
  const strong = STRONG_OFF.exec(rest);
  if (strong) {
    const note = cut(rest, strong.index, strong[0].length).trim().replace(FILLER_START, '').replace(FILLER, '').trim();
    return { due: date.date, mode: 'off', note };
  }
  const weak = WEAK.exec(rest);
  if (weak && FILLER.test(cut(rest, weak.index, weak[0].length).trim())) {
    const w = weak[1].toLowerCase();
    const mode = /^(online|oc|async)/.test(w) ? 'online' : /^(f2f|face)/.test(w) ? 'f2f' : 'off';
    const note = w === 'holiday' ? 'Holiday' : w === 'suspended' ? 'Suspended' : '';
    return { due: date.date, mode, note };
  }
  return null;
}

/**
 * Quick add. Examples:
 *  'cprog quiz 3 fri 11:59pm'  'Final exam comp lab dec 19 7-9am F409'  'no classes tomorrow'
 */
export function parseQuick(input, { courses = [], now = new Date() } = {}) {
  const today = ymd(now);
  let text = ` ${String(input || '').replace(/\s+/g, ' ').trim()} `;
  const out = { kind: 'task', title: '', courseId: null, type: 'Task', due: null, time: null, endTime: null, room: '', link: '' };

  const url = /https?:\/\/\S+/i.exec(text);
  if (url) {
    out.link = url[0].replace(/[).,;!?]+$/, '');
    text = cut(text, url.index, url[0].length);
  }

  const ov = parseOverride(text, today);
  if (ov) {
    out.kind = 'override';
    out.due = ov.due;
    out.mode = ov.mode;
    out.title = ov.note ? ov.note[0].toUpperCase() + ov.note.slice(1) : '';
    return out;
  }

  const range = findTimeRange(text);
  if (range) {
    out.time = range.start;
    out.endTime = range.end;
    text = cut(text, range.index, range.length);
  }
  const date = findDate(text, today);
  if (date) {
    out.due = date.date;
    text = cut(text, date.index, date.length);
    if (date.kind !== 'weekday') {
      // 'fri dec 18': drop the weekday word when it agrees with the date
      const wd = new RegExp(`(?:\\b(?:on|this|sa)\\s+)?\\b${DAY_RE}\\b`, 'i').exec(text);
      if (wd && dayIndex(wd[1]) === weekday(out.due)) text = cut(text, wd.index, wd[0].length);
    }
  }
  if (!range) {
    const time = findTime(text);
    if (time) {
      out.time = time.time;
      text = cut(text, time.index, time.length);
    }
  }
  if (out.time && !out.due) {
    // time without a date: today, or tomorrow if that time already passed
    out.due = out.time > `${pad(now.getHours())}:${pad(now.getMinutes())}` ? today : addDays(today, 1);
  }
  const room = findRoom(text, courses);
  if (room) {
    out.room = room.room;
    text = cut(text, room.index, room.length);
  }
  const course = findCourse(text, courses);
  if (course) {
    out.courseId = course.course.id;
    text = cut(text, course.index, course.length);
  }
  // keep a consumed 'lab' for type detection: 'cprog lab report' -> Technical
  out.type = detectType(`${course?.suffix || ''} ${text}`.replace(/\s+/g, ' '));
  let title = text
    .replace(/\(\s*\)|\[\s*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—,:;·|]+|[\s\-–—,:;·|]+$/g, '')
    .replace(/\s\b(due|by|on|for|at|sa)$/i, '')
    .trim();
  title = title.replace(/^(for|due|on)\s+/i, '').trim();
  if (!title) title = out.type === 'Task' ? '' : out.type;
  out.title = title ? title[0].toUpperCase() + title.slice(1) : '';
  return out;
}

// ---------------- schedule paste ----------------

const COMPACT_DAY = { M: 1, T: 2, W: 3, TH: 4, F: 5, S: 6, SA: 6, SU: 0 };

/** 'MWF', 'TTH', 'MTh', 'M/Th' -> day numbers; null if not a day code (or if a day repeats, like 'STS'). */
export function compactDays(token) {
  if (!/^[A-Za-z]{1,4}(?:[/&-][A-Za-z]{1,3}){0,3}$/.test(token) || token[0] !== token[0].toUpperCase()) return null;
  const t = token.toUpperCase().replace(/[/&-]/g, '');
  const days = [];
  let i = 0;
  while (i < t.length) {
    const two = t.slice(i, i + 2);
    if (two === 'TH' || two === 'SU' || two === 'SA') {
      days.push(COMPACT_DAY[two]);
      i += 2;
    } else if (COMPACT_DAY[t[i]] !== undefined) {
      days.push(COMPACT_DAY[t[i]]);
      i += 1;
    } else return null;
  }
  if (!days.length || new Set(days).size !== days.length) return null;
  return days;
}

const CODE_RE = /\b([A-Za-z]{2,6}\d{1,4}[Ll]?)\b/g;

/**
 * Paste a schedule (registration form, old Schedule.md, anything line-based).
 * A line with only a day name ('### Tuesday (Online)') sets the day for the lines after it.
 */
export function parseSchedule(input, { courses = [] } = {}) {
  const rows = [];
  const errors = [];
  let ctxDays = null;
  let ctxMode = null;
  const lines = String(input || '').split(/\r?\n/);
  lines.forEach((rawLine, n) => {
    let line = rawLine.replace(/`/g, ' ').replace(/\*\*/g, ' ').trim();
    if (!line) return;
    let link = '';
    const md = /\[([^\]]+)\]\((https?:[^)\s]+)\)/.exec(line);
    if (md) {
      link = md[2];
      line = line.replace(md[0], ` ${md[1]} `);
    }
    const bare = /https?:\/\/\S+/i.exec(line);
    if (bare) {
      link = link || bare[0].replace(/[).,;!?]+$/, '');
      line = line.replace(bare[0], ' ');
    }
    let text = ` ${line.replace(/^#+\s*/, '').replace(/^[-*•]\s+/, '')} `;

    const range = findTimeRange(text);
    // day names
    const days = [];
    const dayRe = new RegExp(`\\b${DAY_RE}\\b`, 'gi');
    let dm;
    while ((dm = dayRe.exec(text))) {
      const d = dayIndex(dm[1]);
      if (d >= 0 && !days.includes(d)) days.push(d);
    }
    const modeWord = /\b(asynch?(?:ronous)?|online|oc|f2f|face[- ]to[- ]face|onsite)\b/i.exec(text);
    const modeOf = (w) => (/^asy/i.test(w) ? 'async' : /^(online|oc)$/i.test(w) ? 'online' : 'f2f');

    if (!range) {
      if (days.length && !/\d/.test(text.replace(/\bf2f\b/gi, ''))) {
        ctxDays = days;
        ctxMode = modeWord ? modeOf(modeWord[1]) : null;
      } else if (/\d/.test(text) && text.trim().length > 3) {
        errors.push({ line: n + 1, text: rawLine.trim(), reason: 'No time range found' });
      }
      return;
    }
    // compact day codes (MTH, TF, M/Th) only count right next to the time range
    const beforeTok = text.slice(0, range.index).trim().split(/\s+/).pop() || '';
    const afterTok = text.slice(range.index + range.length).trim().split(/\s+/)[0] || '';
    text = cut(text, range.index, range.length);
    text = text.replace(new RegExp(`\\b${DAY_RE}\\b`, 'gi'), ' ');
    let rowDays = days;
    if (!rowDays.length) {
      for (const tok of [beforeTok, afterTok]) {
        const cd = compactDays(tok);
        if (cd) {
          rowDays = cd;
          text = text.replace(new RegExp(`(^|\\s)${escapeRe(tok)}(?=\\s|$)`), ' ');
          break;
        }
      }
    }
    if (!rowDays.length && ctxDays) rowDays = ctxDays;
    if (!rowDays.length) {
      errors.push({ line: n + 1, text: rawLine.trim(), reason: 'No day found' });
      return;
    }
    let code = '';
    const plain = text.replace(/[[\]]/g, ' ');
    for (const cm of plain.matchAll(CODE_RE)) {
      if (/^[A-Za-z]\d+$/.test(cm[1]) || isRoomLike(cm[1])) continue; // F1203 / FT301 are rooms
      code = cm[1].toUpperCase();
      text = text.replace(new RegExp(`\\[?\\b${escapeRe(cm[1])}\\b\\]?`), ' ');
      break;
    }
    let room = '';
    const r = findRoom(text);
    if (r) {
      room = r.room;
      text = cut(text, r.index, r.length);
    }
    let mode = modeWord ? modeOf(modeWord[1]) : room ? 'f2f' : ctxMode || 'online';
    if (modeWord && /\basynch?/i.test(text) && room) mode = 'f2f'; // 'F301 / ASYNC' -> physical room wins
    text = text.replace(/\b(asynch?(?:ronous)?|online|oc|f2f|face[- ]to[- ]face|onsite|room|rm)\b/gi, ' ');
    const name = text.replace(/[—–|·•:;,]/g, ' ').replace(/\s+\/\s+|^\s*\/|\/\s*$/g, ' ').replace(/\s+/g, ' ').replace(/^[\s-]+|[\s-]+$/g, '').trim();
    const existing = code ? courses.find((c) => c.code === code) : name ? findCourse(` ${name} `, courses)?.course : null;
    if (!code && !name) {
      errors.push({ line: n + 1, text: rawLine.trim(), reason: 'No course name or code' });
      return;
    }
    for (const day of rowDays) {
      rows.push({ day, start: range.start, end: range.end, code: existing?.code || code, name: name || existing?.nick || code, room, mode, link, courseId: existing?.id || null, line: n + 1 });
    }
  });
  return { rows, errors };
}
