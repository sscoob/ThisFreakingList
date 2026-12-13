// App state: one JSON object, saved to localStorage, merged across devices.
// Every record has `id` and `u` (last-updated ms). Deletes keep a tombstone
// ({id, u, deleted: true}) so a sync never brings a deleted item back.

import { isYmd, isHm, addDays, ymd } from './time.js';

export const KEY = 'tfl.v1';
export const COLLECTIONS = ['courses', 'classes', 'tasks', 'pack', 'overrides', 'checks'];
export const TYPES = ['Task', 'Formative', 'Summative', 'Technical', 'Forum', 'Finals/Exam', 'Project'];
export const MODES = ['f2f', 'online', 'async'];
const TOMBSTONE_DAYS = 60;
const CHECK_DAYS = 21;

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function defaultSettings() {
  return {
    u: 0,
    termName: '',
    termStart: '',
    termEnd: '',
    classAlert: 15, // minutes before class, null = off
    taskDayBefore: true,
    taskHoursBefore: 2, // null = off
    packTime: '21:00', // evening-before reminder, '' = off
    commute: 90, // minutes before first F2F class, 0 = off
  };
}

export function emptyState() {
  const s = { v: 1, settings: defaultSettings() };
  for (const c of COLLECTIONS) s[c] = [];
  return s;
}

/** Generic starter packing list (personal list lives in the private vault seed). */
export function starterPack(now = Date.now()) {
  const names = [
    ['Laptop + charger', true], ['Phone charger / powerbank', true], ['Earphones', true],
    ['Wallet + coins', true], ['School ID + train card', true], ['Umbrella', true],
    ['Tumbler', true], ['Towel', true], ['Change of clothes', true], ['Mouse', false],
  ];
  return names.map(([name, needed], i) => ({ id: uid(), u: now, name, needed, courseId: null, order: i }));
}

const str = (v, max = 500) => (typeof v === 'string' ? v.slice(0, max) : v == null ? '' : String(v).slice(0, max));
const numOr = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

function cleanItem(coll, raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null;
  const base = { id: raw.id.slice(0, 64), u: numOr(raw.u, 0) };
  if (raw.deleted) return { ...base, deleted: true };
  switch (coll) {
    case 'courses':
      return { ...base, code: str(raw.code, 20).toUpperCase(), nick: str(raw.nick, 40), name: str(raw.name, 120), link: str(raw.link, 2000) };
    case 'classes': {
      const day = Number.isInteger(raw.day) && raw.day >= 0 && raw.day <= 6 ? raw.day : null;
      if (day === null || !isHm(raw.start) || !isHm(raw.end)) return null;
      return { ...base, courseId: str(raw.courseId, 64), day, start: raw.start, end: raw.end, room: str(raw.room, 40), mode: MODES.includes(raw.mode) ? raw.mode : 'f2f' };
    }
    case 'tasks':
      return {
        ...base,
        title: str(raw.title, 200) || 'Untitled',
        courseId: raw.courseId ? str(raw.courseId, 64) : null,
        type: TYPES.includes(raw.type) ? raw.type : 'Task',
        due: isYmd(raw.due) ? raw.due : null,
        time: isHm(raw.time) ? raw.time : null,
        endTime: isHm(raw.endTime) ? raw.endTime : null,
        room: str(raw.room, 40),
        link: str(raw.link, 2000),
        notes: str(raw.notes, 2000),
        done: !!raw.done,
        doneAt: raw.done ? numOr(raw.doneAt, base.u) : null,
        created: numOr(raw.created, base.u),
      };
    case 'pack':
      return { ...base, name: str(raw.name, 80) || 'Item', needed: raw.needed !== false, courseId: raw.courseId ? str(raw.courseId, 64) : null, order: numOr(raw.order, 0) };
    case 'overrides':
      if (!isYmd(raw.id) || !['off', 'online', 'f2f'].includes(raw.mode)) return null;
      return { ...base, mode: raw.mode, note: str(raw.note, 120) };
    case 'checks': // id = 'YYYY-MM-DD|packItemId'
      if (!isYmd(raw.id.slice(0, 10))) return null;
      return { ...base, on: !!raw.on };
    default:
      return null;
  }
}

/** Accepts anything (local storage, gist, import file) and returns a valid state. */
export function normalize(raw) {
  const s = emptyState();
  if (!raw || typeof raw !== 'object') return s;
  const rs = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const d = defaultSettings();
  s.settings = {
    u: numOr(rs.u, 0),
    termName: str(rs.termName ?? d.termName, 60),
    termStart: isYmd(rs.termStart) ? rs.termStart : '',
    termEnd: isYmd(rs.termEnd) ? rs.termEnd : '',
    classAlert: rs.classAlert === null ? null : numOr(rs.classAlert, d.classAlert),
    taskDayBefore: rs.taskDayBefore === undefined ? d.taskDayBefore : !!rs.taskDayBefore,
    taskHoursBefore: rs.taskHoursBefore === null ? null : numOr(rs.taskHoursBefore, d.taskHoursBefore),
    packTime: rs.packTime === '' ? '' : isHm(rs.packTime) ? rs.packTime : d.packTime,
    commute: Math.max(0, numOr(rs.commute, d.commute)),
  };
  for (const c of COLLECTIONS) {
    const seen = new Map();
    for (const item of Array.isArray(raw[c]) ? raw[c] : []) {
      const it = cleanItem(c, item);
      if (!it) continue;
      const prev = seen.get(it.id);
      if (!prev || it.u >= prev.u) seen.set(it.id, it);
    }
    s[c] = [...seen.values()];
  }
  return s;
}

/** Last-write-wins merge per record. Pure: returns a new state. */
export function merge(a, b) {
  const out = emptyState();
  out.settings = (b.settings.u > a.settings.u ? b : a).settings;
  for (const c of COLLECTIONS) {
    const map = new Map();
    for (const it of a[c]) map.set(it.id, it);
    for (const it of b[c]) {
      const prev = map.get(it.id);
      if (!prev || it.u > prev.u) map.set(it.id, it);
    }
    out[c] = [...map.values()];
  }
  return out;
}

/** Drop old tombstones and old packing checks. */
export function prune(s, now = Date.now()) {
  const cutoff = now - TOMBSTONE_DAYS * 86400000;
  const oldestCheck = addDays(ymd(new Date(now)), -CHECK_DAYS);
  for (const c of COLLECTIONS) {
    s[c] = s[c].filter((it) => {
      if (it.deleted && it.u < cutoff) return false;
      if (c === 'checks' && it.id.slice(0, 10) < oldestCheck) return false;
      if (c === 'overrides' && it.id < oldestCheck && it.deleted) return false;
      return true;
    });
  }
  return s;
}

export const live = (arr) => arr.filter((x) => !x.deleted);

/** Stamp every record that differs between `from` and `to` with time `now`. */
function restamp(from, to, now) {
  const out = structuredClone(to);
  if (JSON.stringify(from.settings) !== JSON.stringify(out.settings)) out.settings.u = now;
  for (const c of COLLECTIONS) {
    const before = new Map(from[c].map((x) => [x.id, JSON.stringify(x)]));
    const ids = new Set(out[c].map((x) => x.id));
    for (const it of out[c]) if (before.get(it.id) !== JSON.stringify(it)) it.u = now;
    // records that existed before but are missing now become tombstones
    for (const old of from[c]) if (!ids.has(old.id)) out[c].push({ id: old.id, u: now, deleted: true });
  }
  return out;
}

export function createStore(storage = globalThis.localStorage) {
  let state = load(storage);
  const listeners = new Set();
  let undoStack = [];

  function emit(meta) {
    for (const fn of listeners) fn(state, meta);
  }

  function persist() {
    try {
      storage?.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      console.error('save failed', e);
    }
  }

  return {
    get state() {
      return state;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Mutate a draft; changed records get fresh timestamps. */
    update(mutator, { undo = null } = {}) {
      const before = state;
      const draft = structuredClone(state);
      mutator(draft);
      const next = restamp(before, draft, Date.now());
      if (JSON.stringify(next) === JSON.stringify(before)) return false;
      if (undo) {
        undoStack.push({ label: undo, snapshot: before });
        if (undoStack.length > 20) undoStack.shift();
      }
      state = next;
      persist();
      emit({ local: true });
      return true;
    },
    canUndo: () => undoStack.length > 0,
    undo() {
      const entry = undoStack.pop();
      if (!entry) return null;
      // restore old content with NEW timestamps so other devices accept it
      const next = restamp(state, normalize(entry.snapshot), Date.now());
      state = next;
      persist();
      emit({ local: true });
      return entry.label;
    },
    /** Replace whole state (sync result / import). No timestamps changed. */
    replace(next, { local = false, save = true } = {}) {
      state = prune(normalize(next));
      undoStack = [];
      if (save) persist();
      emit({ local });
    },
  };
}

export function load(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(KEY);
    if (raw) return prune(normalize(JSON.parse(raw)));
  } catch (e) {
    console.error('load failed', e);
  }
  return emptyState();
}

// ---- record helpers used by views (call inside store.update) ----

export function upsert(s, coll, item) {
  const i = s[coll].findIndex((x) => x.id === item.id);
  if (i >= 0) s[coll][i] = s[coll][i].deleted ? { u: 0, ...item, deleted: undefined } : { ...s[coll][i], ...item };
  else s[coll].push({ u: 0, ...item });
}

export function remove(s, coll, id) {
  const i = s[coll].findIndex((x) => x.id === id);
  if (i >= 0) s[coll][i] = { id, u: 0, deleted: true };
}
