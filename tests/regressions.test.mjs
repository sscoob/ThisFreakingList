// Regression tests for the bugs found in the independent QA review (Gemini 4 Neon, 2026-12-13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuick, parseSchedule, findTimeRange } from '../js/parse.js';
import { emptyState, normalize, merge, createStore, upsert, patch, remove, live, KEY } from '../js/store.js';
import { packFor, taskStatus, remindersBetween, briefMarkdown } from '../js/engine.js';
import { buildICS } from '../js/ics.js';

const NOW = new Date(2026, 11, 13, 22, 0); // Sun Dec 13 2026, 10 PM
const courses = [
  { id: 'c1', u: 1, code: 'CCS0003', nick: 'CProg (LEC)', name: '', link: '' },
  { id: 'c2', u: 1, code: 'CCS0003L', nick: 'CProg (LAB)', name: '', link: '' },
  { id: 'c9', u: 1, code: 'IT0002', nick: 'IT', name: '', link: '' },
];
const q = (s) => parseQuick(s, { courses, now: NOW });
const mem = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('#1 partial edit of a record deleted elsewhere is ignored, never resurrects a broken record', () => {
  const st = createStore(mem());
  st.update((d) => upsert(d, 'tasks', { id: 't1', title: 'A', created: 1 }));
  st.update((d) => upsert(d, 'pack', { id: 'p1', name: 'Laptop', needed: true, order: 0 }));
  st.replace(merge(st.state, normalize({ tasks: [{ id: 't1', u: Date.now() + 1000, deleted: true }], pack: [{ id: 'p1', u: Date.now() + 1000, deleted: true }] })));
  assert.equal(st.update((d) => patch(d, 'tasks', 't1', { done: true })), false);
  assert.equal(st.update((d) => patch(d, 'pack', 'p1', { needed: false })), false);
  assert.equal(live(st.state.tasks).length, 0);
  // even a careless partial upsert is normalized into a valid record
  st.update((d) => upsert(d, 'pack', { id: 'p1', needed: false }));
  const p = live(st.state.pack)[0];
  assert.equal(typeof p.name, 'string');
  assert.equal(typeof p.order, 'number');
  assert.equal('deleted' in p, false);
});

test('#2 gist deleted: the second device joins the replacement gist instead of making its own', async () => {
  const gists = new Map([['g1', { 'state.json': JSON.stringify(emptyState()) }]]);
  let next = 2;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const m = init.method || 'GET';
    const ok = (d, s = 200) => ({ ok: true, status: s, headers: new Headers(), json: async () => d, text: async () => JSON.stringify(d) });
    const view = (id) => ({ id, owner: { login: 'me' }, updated_at: String(id), files: Object.fromEntries(Object.entries(gists.get(id)).map(([k, v]) => [k, { content: v }])) });
    if (u.pathname === '/gists' && m === 'GET') return ok([...gists.keys()].map((id) => ({ id, description: 'ThisFreakingList sync - do not edit by hand', updated_at: `2026-12-1${id.slice(1)}T00:00:00Z` })));
    if (u.pathname === '/gists' && m === 'POST') {
      const id = `g${next++}`;
      gists.set(id, Object.fromEntries(Object.entries(JSON.parse(init.body).files).map(([k, v]) => [k, v.content])));
      return ok(view(id), 201);
    }
    const id = u.pathname.split('/')[2];
    if (!gists.has(id)) return { ok: false, status: 404, headers: new Headers(), json: async () => ({}) };
    if (m === 'PATCH') for (const [k, v] of Object.entries(JSON.parse(init.body).files)) gists.get(id)[k] = v.content;
    return ok(view(id));
  };
  Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });
  const { createSync } = await import('../js/syncctl.js');
  const device = (taskId) => {
    const ls = mem({ 'tfl.token': 'ghp_x', 'tfl.sync': JSON.stringify({ gistId: 'g1', owner: 'me' }) });
    globalThis.localStorage = ls;
    const store = createStore(ls);
    store.update((d) => upsert(d, 'tasks', { id: taskId, title: taskId, created: 1 }));
    return { ls, store, sync: createSync(store) };
  };
  const A = device('fromA');
  const B = device('fromB');
  gists.delete('g1');
  globalThis.localStorage = A.ls;
  await A.sync.now();
  globalThis.localStorage = B.ls;
  await B.sync.now();
  assert.equal(gists.size, 1, 'only one replacement gist');
  globalThis.localStorage = A.ls;
  await A.sync.now();
  const ids = (s) => live(s.tasks).map((t) => t.id).sort();
  assert.deepEqual(ids(A.store.state), ['fromA', 'fromB']);
  assert.deepEqual(ids(B.store.state), ['fromA', 'fromB']);
  delete globalThis.localStorage;
});

test('#3 lead words no longer eat word endings', () => {
  assert.equal(q('reflection bukas ng 5pm').title, 'Reflection ng');
  assert.equal(q('reflection bukas ng 5pm').type, 'Formative');
  const noon = q('quiz noon fri');
  assert.equal(noon.title, 'Quiz');
  assert.equal(noon.time, '12:00');
  assert.equal(q('presentation fri 2pm').title, 'Presentation');
  assert.equal(q('presentation fri 2pm').type, 'Project');
  assert.equal(q('discussion dec 18').type, 'Forum');
  assert.equal(q('python fri').title, 'Python');
  assert.equal(q('lesson tomorrow').title, 'Lesson');
});

test('#4 undo still works after a sync merged remote changes', () => {
  const st = createStore(mem());
  st.update((d) => upsert(d, 'tasks', { id: 'a', title: 'A', created: 1 }));
  st.update((d) => remove(d, 'tasks', 'a'), { undo: 'Delete' });
  st.replace(merge(st.state, normalize({ tasks: [{ id: 'remote', u: Date.now(), title: 'R' }] })));
  assert.equal(st.undo(), 'Delete');
  assert.deepEqual(live(st.state.tasks).map((t) => t.id).sort(), ['a', 'remote']);
});

test('#5 reminder key includes the time, so a rescheduled task reminds again', () => {
  const s = normalize({ settings: { u: 1, taskHoursBefore: 2 }, tasks: [{ id: 't', u: 1, title: 'X', due: '2026-12-14', time: '15:00' }] });
  const a = remindersBetween(s, new Date(2026, 11, 14, 12, 0), new Date(2026, 11, 14, 14, 0), NOW).find((r) => r.at === new Date(2026, 11, 14, 13, 0).getTime());
  s.tasks[0].due = '2026-12-15';
  const b = remindersBetween(s, new Date(2026, 11, 15, 12, 0), new Date(2026, 11, 15, 14, 0), NOW).find((r) => r.at === new Date(2026, 11, 15, 13, 0).getTime());
  assert.ok(a && b);
  assert.notEqual(a.key, b.key);
});

test('#6 time ranges never invert; a range without a date gets a date', () => {
  assert.deepEqual([q('exam 1pm-3 fri').time, q('exam 1pm-3 fri').endTime], ['13:00', '15:00']);
  assert.deepEqual([q('exam 11am-1 fri').time, q('exam 11am-1 fri').endTime], ['11:00', '13:00']);
  assert.equal(findTimeRange('10pm-1am'), null);
  const r = q('exam 7-9am');
  assert.equal(r.due, '2026-12-14');
  assert.equal(r.time, '07:00');
  const { rows } = parseSchedule('CCS0007 Data Structures Mon 1pm-3 F1203');
  assert.deepEqual([rows[0].start, rows[0].end], ['13:00', '15:00']);
  // invalid stored class (end before start) is dropped, invalid event end is repaired
  assert.equal(normalize({ classes: [{ id: 'k', day: 1, start: '13:00', end: '03:00' }] }).classes.length, 0);
  const ics = buildICS({ events: [{ uid: 'x', title: 'x', start: new Date(2026, 11, 14, 13), end: new Date(2026, 11, 14, 3) }], now: NOW });
  assert.match(ics, /DTSTART:20261214T050000Z\r\nDTEND:20261214T053000Z/);
});

test('#7 pack items linked to a deleted course show on every F2F day', () => {
  const s = normalize({
    settings: { u: 1 },
    classes: [{ id: 'k', u: 1, courseId: 'c1', day: 1, start: '10:00', end: '11:00', mode: 'f2f' }],
    courses: [{ id: 'c1', u: 1, code: 'A' }],
    pack: [{ id: 'p', u: 1, name: 'PE shirt', needed: true, courseId: 'gone', order: 0 }],
  });
  assert.equal(packFor(s, '2026-12-14').total, 1);
});

test('#8 realistic student input', () => {
  // day changes vs tasks
  assert.equal(q('holiday gift shopping dec 20').kind, 'task');
  assert.equal(q('holiday party fri 7pm').kind, 'task');
  assert.equal(q('nc quiz fri').kind, 'task');
  assert.equal(q('holiday dec 25').kind, 'override');
  const b = q('bukas walang pasok');
  assert.deepEqual([b.kind, b.mode, b.due], ['override', 'off', '2026-12-14']);
  const w = q('walang pasok sa fri');
  assert.deepEqual([w.kind, w.title], ['override', '']);
  assert.equal(q('walang pasok sa lunes').due, '2026-12-14');
  const t = q('no classes thu typhoon');
  assert.deepEqual([t.kind, t.mode, t.title], ['override', 'off', 'Typhoon']);
  // lab type survives course matching
  assert.equal(q('cprog lab activity 2 dec 18 11:59pm').type, 'Technical');
  assert.equal(q('cprog lab report fri').type, 'Technical');
  assert.equal(q('cprog lab report fri').courseId, 'c2');
  // rooms
  assert.equal(q('final exam dec 19 7-9am f1203').room, 'F1203');
  assert.equal(q('final exam dec 19 7-9am F409A').room, 'F409A');
  assert.equal(q('final exam dec 19 7-9am EB302').room, 'EB302');
  assert.equal(q('final exam dec 19 7-9am EB302').title, 'Final exam');
  // Taglish 'may', fractions, compound dates, brackets, short nicknames
  const may = q('may 2 quizzes bukas');
  assert.deepEqual([may.due, may.title], ['2026-12-14', 'May 2 quizzes']);
  assert.equal(q('due may 5 essay').due, '2027-05-05');
  assert.equal(q('Project May 5').due, '2027-05-05');
  assert.equal(q('finish 3/5 modules').due, null);
  assert.equal(q('read chap 1/2').due, null);
  assert.equal(q('forum post 12/20 11:59').due, '2026-12-20');
  const nw = q('essay next week fri');
  assert.deepEqual([nw.due, nw.title], ['2026-12-25', 'Essay']);
  const fd = q('essay fri dec 18');
  assert.deepEqual([fd.due, fd.title], ['2026-12-18', 'Essay']);
  assert.equal(q('cprog quiz (fri)').title, 'Quiz');
  const it = q('submit it tomorrow');
  assert.deepEqual([it.courseId, it.title], [null, 'Submit it']);
  assert.equal(q('IT quiz fri').courseId, 'c9');
  // schedule paste day codes and 2-letter rooms
  for (const [line, days] of [['CCS0007 DS MTh 10:00AM-12:40PM F1203', [1, 4]], ['CCS0007 DS TTh 10:00AM-12:40PM F1203', [2, 4]], ['CCS0007 DS M/Th 10:00AM-12:40PM F1203', [1, 4]]]) {
    assert.deepEqual(parseSchedule(line).rows.map((r) => r.day), days, line);
  }
  const ft = parseSchedule('Mon 10:00AM-12:40PM Calculus FT301').rows[0];
  assert.deepEqual([ft.code, ft.room, ft.mode, ft.name], ['', 'FT301', 'f2f', 'Calculus']);
});

test('#14 all-day not overdue before midnight; merge ties are order independent; no negative weeks', () => {
  assert.equal(taskStatus({ due: '2026-12-13', time: null, done: false }, new Date(2026, 11, 13, 23, 59, 30)), 'today');
  assert.equal(taskStatus({ due: '2026-12-12', time: null, done: false }, new Date(2026, 11, 13, 0, 0, 1)), 'overdue');
  const a = normalize({ tasks: [{ id: 'x', u: 100, title: 'From A' }] });
  const b = normalize({ tasks: [{ id: 'x', u: 100, title: 'From B' }] });
  assert.equal(merge(a, b).tasks[0].title, merge(b, a).tasks[0].title);
  const s = normalize({ settings: { u: 1, termStart: '2027-01-05' } });
  assert.doesNotMatch(briefMarkdown(s, NOW), /Week -/);
});

test('store KEY constant is stable', () => assert.equal(KEY, 'tfl.v1'));

test('#15 local edits and undos always advance timestamps past skewed remote records', () => {
  const st = createStore(mem());
  const future = Date.now() + 60_000;
  const remote = normalize({
    settings: { u: future, termName: 'Remote' },
    tasks: [{ id: 't1', u: future, title: 'From ahead device', created: 1 }],
  });
  st.replace(remote);
  st.update((d) => {
    patch(d, 'tasks', 't1', { title: 'Edited locally' });
    d.settings.termName = 'Local';
  }, { undo: 'Edit' });
  const merged = merge(st.state, remote);
  assert.equal(merged.tasks.find((t) => t.id === 't1').title, 'Edited locally');
  assert.equal(merged.settings.termName, 'Local');
  assert.ok(st.state.tasks.find((t) => t.id === 't1').u > future);
  assert.ok(st.state.settings.u > future);
  // Undo also beats the edited timestamp so other devices accept the revert
  const beforeUndoU = st.state.tasks.find((t) => t.id === 't1').u;
  st.undo();
  assert.ok(st.state.tasks.find((t) => t.id === 't1').u > beforeUndoU);
});

test('#16 disconnecting during an in-flight sync does not re-save stale sync metadata', async () => {
  let releaseFetch;
  globalThis.fetch = async () => new Promise((res) => {
    releaseFetch = () => res({ ok: true, status: 200, headers: new Headers(), json: async () => [] });
  });
  Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });
  const { createSync } = await import('../js/syncctl.js');
  const ls = mem({ 'tfl.token': 'ghp_x', 'tfl.sync': JSON.stringify({ gistId: '', owner: 'me' }) });
  globalThis.localStorage = ls;
  const store = createStore(ls);
  const sync = createSync(store);
  const p = sync.now();
  await new Promise((r) => setTimeout(r, 10));
  sync.disconnect();
  releaseFetch();
  await p;
  assert.equal(ls.getItem('tfl.token'), null);
  assert.deepEqual(JSON.parse(ls.getItem('tfl.sync')), {});
  assert.equal(sync.status().connected, false);
  delete globalThis.localStorage;
});
