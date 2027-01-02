import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../js/time.js';
import { parseQuick, parseSchedule, findTimeRange } from '../js/parse.js';
import { emptyState, normalize, merge, createStore, upsert, remove, live } from '../js/store.js';
import { dayInfo, packFor, packTripDay, taskGroups, calendarEvents, remindersBetween, briefMarkdown, historyGroups, weekTasks, searchTasks, activeCourseFilter } from '../js/engine.js';
import { todayView, weekView, tasksView, packView, packEditResults, packProgress } from '../js/views.js';
import { bumpDue } from '../js/sheets.js';
import { resolveTheme, normalizeUrl } from '../js/ui.js';
import { buildICS } from '../js/ics.js';

const courses = [
  { id: 'c1', u: 1, code: 'CCS0003', nick: 'CProg (LEC)', name: 'Computer Programming 1 (LEC)', link: '' },
  { id: 'c2', u: 1, code: 'CCS0003L', nick: 'CProg (LAB)', name: 'Computer Programming 1 (LAB)', link: '' },
  { id: 'c3', u: 1, code: 'GED0004', nick: 'PE/Pathfit', name: 'Physical Education I', link: 'https://example.com/pe' },
  { id: 'c4', u: 1, code: 'GED0011', nick: 'STS', name: 'Science, Technology, Society', link: '' },
];
// Sunday Dec 13 2026, 10:26 PM
const NOW = new Date(2026, 11, 13, 22, 26);

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

test('time helpers', () => {
  assert.equal(T.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(T.addDays('2028-03-01', -1), '2028-02-29');
  assert.equal(T.weekday('2026-12-13'), 0);
  assert.equal(T.diffDays('2026-12-13', '2026-12-19'), 6);
  // old vault anchor: Week 2 starts Sun 2026-09-06 -> term start in week 1
  assert.equal(T.weekNumber('2026-09-06', '2026-09-01'), 2);
  assert.equal(T.weekNumber('2026-11-28', '2026-09-01'), 13);
  assert.equal(T.fmtTime('00:05'), '12:05 AM');
  assert.equal(T.fmtTime('12:00'), '12:00 PM');
  assert.equal(T.fmtTime('23:59'), '11:59 PM');
  assert.equal(T.fmtRange('2026-11-29', '2026-12-05'), 'Nov 29–Dec 5');
  assert.equal(T.fmtDuration(95 * 60000), '1h 35m');
  assert.ok(T.isYmd('2028-02-29') && !T.isYmd('2027-02-29'));
});

test('time ranges', () => {
  assert.deepEqual([findTimeRange('10:00AM-12:40PM').start, findTimeRange('10:00AM-12:40PM').end], ['10:00', '12:40']);
  assert.deepEqual([findTimeRange('1:00 PM – 2:50 PM').start, findTimeRange('1:00 PM – 2:50 PM').end], ['13:00', '14:50']);
  assert.deepEqual([findTimeRange('7-9am').start, findTimeRange('7-9am').end], ['07:00', '09:00']);
  assert.deepEqual([findTimeRange('11-1pm').start, findTimeRange('11-1pm').end], ['11:00', '13:00']);
  assert.deepEqual([findTimeRange('17:00-18:50').start, findTimeRange('17:00-18:50').end], ['17:00', '18:50']);
  assert.equal(findTimeRange('quiz 1-2'), null);
});

test('quick add: course, type, date, time', () => {
  const a = parseQuick('cprog quiz 3 fri 11:59pm', { courses, now: NOW });
  assert.equal(a.courseId, 'c1');
  assert.equal(a.type, 'Formative');
  assert.equal(a.due, '2026-12-18');
  assert.equal(a.time, '23:59');
  assert.equal(a.title, 'Quiz 3');

  const b = parseQuick('Final exam cprog lab dec 19 7-9am F409', { courses, now: NOW });
  assert.equal(b.courseId, 'c2');
  assert.equal(b.type, 'Finals/Exam');
  assert.equal(b.due, '2026-12-19');
  assert.equal(b.time, '07:00');
  assert.equal(b.endTime, '09:00');
  assert.equal(b.room, 'F409');
  assert.equal(b.title, 'Final exam');

  const c = parseQuick('STS reflection paper due tomorrow', { courses, now: NOW });
  assert.equal(c.courseId, 'c4');
  assert.equal(c.due, '2026-12-14');
  assert.equal(c.time, null);
  assert.equal(c.title, 'Reflection paper');

  const d = parseQuick('[GED0004] forum post 12/20 11:59', { courses, now: NOW });
  assert.equal(d.courseId, 'c3');
  assert.equal(d.type, 'Forum');
  assert.equal(d.due, '2026-12-20');
  assert.equal(d.time, '23:59');

  const e = parseQuick('buy bond paper', { courses, now: NOW });
  assert.equal(e.courseId, null);
  assert.equal(e.due, null);
  assert.equal(e.title, 'Buy bond paper');

  // date in early next year when typed in December
  assert.equal(parseQuick('project jan 5', { courses, now: NOW }).due, '2027-01-05');
  // 'next fri' = Friday of next Sun–Sat week
  assert.equal(parseQuick('essay next fri', { courses, now: NOW }).due, '2026-12-25');
  // time only, already passed today -> tomorrow
  assert.equal(parseQuick('call mom 9am', { courses, now: NOW }).due, '2026-12-14');
  assert.equal(parseQuick('pe video in 3 days', { courses, now: NOW }).due, '2026-12-16');
  // link kept
  assert.equal(parseQuick('sts forum https://canvas.example/x fri', { courses, now: NOW }).link, 'https://canvas.example/x');
});

test('quick add: day overrides', () => {
  const a = parseQuick('no classes tomorrow', { courses, now: NOW });
  assert.equal(a.kind, 'override');
  assert.equal(a.mode, 'off');
  assert.equal(a.due, '2026-12-14');
  const b = parseQuick('online classes sat', { courses, now: NOW });
  assert.equal(b.kind, 'override');
  assert.equal(b.mode, 'online');
  const c = parseQuick('online quiz sts fri', { courses, now: NOW });
  assert.equal(c.kind, 'task');
});

test('schedule paste: old Schedule.md format with day headers', () => {
  const text = `### Tuesday (Asynch/Online)
- \`10:00 AM – 12:40 PM\` · [CProg (LEC)](https://teams.example/a) \`[CCS0003]\` — Online
- \`1:00 PM – 2:50 PM\` · STS \`[GED0011]\` — ASYNC
### Wednesday (Face-to-Face)
- \`5:00 PM – 6:50 PM\` · [PE/Pathfit](https://teams.example/b) \`[GED0004]\` — Room F301 / ASYNC
- \`10:00 AM – 12:40 PM\` · Comp (LAB) \`[CCS0001L]\` — Room F1203`;
  const { rows, errors } = parseSchedule(text, { courses });
  assert.equal(errors.length, 0);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.day), [2, 2, 3, 3]);
  assert.equal(rows[0].code, 'CCS0003');
  assert.equal(rows[0].courseId, 'c1');
  assert.equal(rows[0].link, 'https://teams.example/a');
  assert.equal(rows[0].mode, 'online');
  assert.equal(rows[1].mode, 'async');
  assert.equal(rows[2].room, 'F301');
  assert.equal(rows[2].mode, 'f2f');
  assert.equal(rows[3].code, 'CCS0001L');
  assert.equal(rows[3].name, 'Comp (LAB)');
  assert.equal(rows[3].courseId, null);
});

test('schedule paste: registration-form style lines', () => {
  const { rows, errors } = parseSchedule('CCS0007 Data Structures LEC  MTH 10:00AM-12:40PM F1203\nNSTP1  Sat 1:00-2:50PM Online\ngarbage 123 line', { courses });
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.slice(0, 2).map((r) => r.day), [1, 4]);
  assert.equal(rows[0].name, 'Data Structures LEC');
  assert.equal(rows[2].code, 'NSTP1');
  assert.equal(rows[2].mode, 'online');
  assert.equal(errors.length, 1);
});

function sampleState() {
  const s = emptyState();
  s.courses = structuredClone(courses);
  s.settings.termStart = '2026-12-01';
  s.classes = [
    { id: 'k1', u: 1, courseId: 'c2', day: 1, start: '10:00', end: '12:40', room: 'F1203', mode: 'f2f' },
    { id: 'k2', u: 1, courseId: 'c3', day: 1, start: '17:00', end: '18:50', room: 'F301', mode: 'f2f' },
    { id: 'k3', u: 1, courseId: 'c4', day: 2, start: '13:00', end: '14:50', room: '', mode: 'online' },
  ];
  s.pack = [
    { id: 'p1', u: 1, name: 'Laptop', needed: true, courseId: null, order: 0 },
    { id: 'p2', u: 1, name: 'PE shirt', needed: true, courseId: 'c3', order: 1 },
    { id: 'p3', u: 1, name: 'Mouse', needed: false, courseId: null, order: 2 },
  ];
  s.tasks = [
    { id: 't1', u: 1, title: 'Quiz 3', courseId: 'c1', type: 'Formative', due: '2026-12-18', time: '23:59', done: false, created: 1 },
    { id: 't2', u: 1, title: 'Old', courseId: null, type: 'Task', due: '2026-12-10', time: null, done: false, created: 1 },
    { id: 't3', u: 1, title: 'Done thing', courseId: 'c1', type: 'Task', due: null, done: true, doneAt: new Date(2026, 11, 9).getTime(), created: 1 },
  ];
  return normalize(s);
}

test('engine: days, overrides, packing', () => {
  const s = sampleState();
  const mon = dayInfo(s, '2026-12-14');
  assert.equal(mon.mode, 'f2f');
  assert.equal(mon.classes.length, 2);
  assert.equal(dayInfo(s, '2026-12-15').mode, 'online');
  assert.equal(dayInfo(s, '2026-12-13').mode, 'off');
  // before term start: nothing
  assert.equal(dayInfo(s, '2026-11-30').mode, 'off');

  const pack = packFor(s, '2026-12-14');
  assert.equal(pack.total, 2); // laptop + PE shirt (PE is f2f Monday)
  assert.equal(pack.optional.length, 1);
  assert.equal(packTripDay(s, NOW), '2026-12-14');

  s.overrides.push({ id: '2026-12-14', u: 2, mode: 'online', note: '' });
  assert.equal(dayInfo(s, '2026-12-14').mode, 'online');
  s.overrides[0].mode = 'off';
  assert.equal(dayInfo(s, '2026-12-14').classes.length, 0);
  assert.equal(packTripDay(s, NOW), '2026-12-21');
});

test('engine: task groups and history', () => {
  const s = sampleState();
  const g = taskGroups(s, NOW);
  assert.deepEqual(g.overdue.map((t) => t.id), ['t2']);
  assert.deepEqual(g.week.map((t) => t.id), ['t1']);
  const h = historyGroups(s);
  assert.equal(h.length, 1);
  assert.equal(h[0].start, '2026-12-06');
  assert.equal(h[0].week, 2); // term starts Tue Dec 1 -> week 1 = Nov 29–Dec 5
  // STS must not be read as compact days S,T,S
  const { rows } = parseSchedule('STS Tue 1:00-2:50PM Online', { courses });
  assert.deepEqual(rows.map((r) => r.day), [2]);
});

test('week deadlines include Sunday through Saturday, sorted, even outside term and on days off', () => {
  const s = normalize({
    settings: { termStart: '2027-01-01' },
    overrides: [{ id: '2027-01-02', mode: 'off' }],
    tasks: [
      { id: 'late', due: '2026-12-27', time: '17:00' },
      { id: 'early', due: '2026-12-27', time: '09:00' },
      { id: 'off', title: 'Report', due: '2027-01-02' },
      { id: 'before', due: '2026-12-26' }, { id: 'after', due: '2027-01-03' },
      { id: 'none' }, { id: 'gone', deleted: true, due: '2027-01-02' },
      { id: 'finished', done: true, due: '2027-01-02' },
    ],
  });
  const days = weekTasks(s, '2026-12-27');
  assert.equal(days.size, 7);
  assert.deepEqual([...days.values()].flat().map((t) => t.id), ['early', 'late', 'off']);
  const html = weekView(s, { weekOffset: 2 }, NOW);
  assert.match(html, /2 due/);
  assert.match(html, /data-day="2027-01-02"[^]*1 due[^]*Report/);
  assert.doesNotMatch(weekView(s, { weekOffset: 3 }, NOW), /Report/);
});

test('task search matches words across title, room, type, nickname, full course, code and notes', () => {
  const s = sampleState();
  s.tasks[0].room = 'A301';
  s.tasks[0].notes = 'Bring scientific calculator';
  const map = new Map(courses.map((c) => [c.id, c]));
  for (const query of ['cProg', 'ccs0003', 'programming']) {
    assert.deepEqual(searchTasks(s.tasks, map, query).map((t) => t.id), ['t1', 't3'], query);
  }
  for (const query of [' QUIZ ', 'FORMATIVE', 'a301', 'calculator', '  a30  Quiz LEC ']) {
    assert.deepEqual(searchTasks(s.tasks, map, query).map((t) => t.id), ['t1'], query);
  }
  assert.equal(searchTasks(s.tasks, map, ' ').length, 3);
  assert.equal(searchTasks(s.tasks, map, 'quiz lab').length, 0);
  assert.match(tasksView(s, { taskSeg: 'done', query: 'thing' }, NOW), /Done thing/);
  assert.match(tasksView(s, { taskSeg: 'done', query: 'quiz' }, NOW), /No matching tasks/);
  assert.match(tasksView(s, { taskSeg: 'done', courseFilter: 'c1' }, NOW), /Done thing/);
  assert.doesNotMatch(tasksView(emptyState(), {}, NOW), /id="task-search"/);
  assert.doesNotMatch(tasksView(s, { query: '"><img>' }, NOW), /<img>/);
});

test('deadline shortcuts use the edited date, with today as fallback', () => {
  const today = '2026-12-31';
  assert.equal(bumpDue('2027-01-30', 'today', today), today);
  assert.equal(bumpDue('2027-01-30', 'tomorrow', today), '2027-01-01');
  assert.equal(bumpDue('2028-02-28', 'day', today), '2028-02-29');
  assert.equal(bumpDue('2028-02-28', 'week', today), '2028-03-06');
  assert.equal(bumpDue('', 'day', today), '2027-01-01');
  assert.equal(bumpDue(null, 'week', today), '2027-01-07');
  assert.equal(bumpDue('2027-01-30', 'clear', today), '');
});

test('normalizeUrl prepends https for bare domains and blocks unsafe schemes', () => {
  assert.equal(normalizeUrl('canvas.example.edu/courses/1'), 'https://canvas.example.edu/courses/1');
  assert.equal(normalizeUrl('https://teams.example.com/meet'), 'https://teams.example.com/meet');
  assert.equal(normalizeUrl('javascript:alert(1)'), '');
  assert.equal(normalizeUrl('not a url'), '');
  assert.equal(normalizeUrl(''), '');
});

test('Now uses half-open time ranges, elapsed progress and whole minutes remaining', () => {
  const s = sampleState();
  const card = (time) => todayView(s, {}, T.at('2026-12-14', time));
  assert.doesNotMatch(card('09:59'), /class-progress/);
  assert.match(card('10:00'), /aria-valuenow="0"/);
  assert.match(card('11:20'), /Now · 1h 20m left[^]*aria-valuenow="50"/);
  assert.match(card('11:20'), /now-pct[^>]*>50%</);
  assert.match(card('11:20'), /live-tag">Live</);
  assert.match(card('11:20'), /Next: <b>PE\/Pathfit<\/b> at 5:00 PM · F301/);
  assert.match(todayView(s, {}, new Date(2026, 11, 14, 12, 39, 59)), /1m left/);
  assert.match(card('19:00'), /Done for today/);
  assert.doesNotMatch(card('12:40'), /class-progress/);
  s.classes[1].start = '12:40';
  assert.match(card('12:40'), /Now · 6h 10m left[^]*aria-valuenow="0"/);
});

test('Today hides disconnected sync and distinguishes busy, error and offline states', () => {
  const status = (st) => todayView(emptyState(), {}, NOW, { connected: true, ...st });
  assert.doesNotMatch(status({ connected: false }), /show-sync/);
  assert.match(status({ busy: true }), /Syncing/);
  assert.match(status({ error: 'Failed' }), /Sync error/);
  assert.match(status({ offline: true, error: 'Failed' }), /Offline/);
  assert.match(status({ lastAt: 1 }), /Synced/);
});

test('pack counts only required items and waits for all overlapping classes to end', () => {
  const s = sampleState();
  s.classes[1].start = '11:00';
  s.classes[1].end = '11:30';
  assert.equal(packTripDay(s, T.at('2026-12-14', '12:00')), '2026-12-14');
  assert.equal(packProgress({ done: 0, total: 0 }).complete, false);
  assert.equal(packProgress({ done: 1, total: 2 }).width, '50%');
  assert.match(packProgress({ done: 2, total: 2 }).label, /All packed/);
  const html = packView(s, {}, NOW);
  assert.match(html, /First class 10:00 AM/);
  assert.match(html, /leave by <b>8:30 AM<\/b>/);
  assert.match(html, /2 left/);
});

test('week strip has 7 jump pills and tasks show first-line note previews', () => {
  const s = sampleState();
  s.tasks[0].notes = 'Bring formula sheet\nSecond line';
  const tHtml = tasksView(s, { taskSeg: 'active', query: '' }, NOW);
  assert.match(tHtml, /row-note">Bring formula sheet</);
  assert.doesNotMatch(tHtml, /Second line/);
  const wHtml = weekView(s, { weekOffset: 0 }, NOW);
  assert.equal((wHtml.match(/class="day-pill /g) || []).length, 7);
  assert.match(wHtml, /data-act="jump-day"/);
});

test('appearance follows the system unless explicitly overridden', () => {
  assert.equal(resolveTheme('dark', true), 'dark');
  assert.equal(resolveTheme('light', false), 'light');
  assert.equal(resolveTheme('system', true), 'light');
  assert.equal(resolveTheme('system', false), 'dark');
  assert.equal(resolveTheme('invalid', true), 'light');
  assert.equal('theme' in normalize({ settings: { theme: 'dark' } }).settings, false);
});

test('parser keeps whole words, recognizes final output and flags malformed class times', () => {
  assert.equal(parseQuick('midnightly reading', { now: NOW }).time, null);
  assert.equal(parseQuick('final output fri', { now: NOW }).type, 'Project');
  const parsed = parseSchedule('Monday (F2F)\nTuesday 15:00-14:00 Art\nMath 10-11am');
  assert.equal(parsed.errors.length, 1);
  assert.equal(parsed.rows[0].day, 1);
});

test('engine: calendar events + ics + reminders', () => {
  const s = sampleState();
  const events = calendarEvents(s, NOW, { days: 14 });
  const kinds = events.reduce((m, e) => ((m[e.kind] = (m[e.kind] || 0) + 1), m), {});
  assert.ok(kinds.class > 0 && kinds.pack > 0 && kinds.leave > 0 && kinds.task === 2);
  const pack = events.find((e) => e.uid === 'pack-20261214@thisfreakinglist');
  assert.equal(pack.start.getTime(), new Date(2026, 11, 13, 21, 0).getTime());
  assert.match(pack.description, /PE shirt/);
  const leave = events.find((e) => e.uid === 'leave-20261214@thisfreakinglist');
  assert.equal(leave.start.getTime(), new Date(2026, 11, 14, 8, 30).getTime());
  const ics = buildICS({ calName: 'Test', events, now: NOW });
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.ok(!/[^\r]\n/.test(ics));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, events.length);

  const rem = remindersBetween(s, new Date(2026, 11, 14, 0, 0), new Date(2026, 11, 14, 23, 59), NOW);
  const keys = rem.map((r) => r.key);
  assert.ok(keys.some((k) => k.startsWith('leave-20261214@thisfreakinglist|0|')));
  assert.ok(keys.some((k) => k.startsWith('class-k1-20261214@thisfreakinglist|15|')));
  assert.ok(rem.every((r, i) => i === 0 || rem[i - 1].at <= r.at));
});

test('brief markdown', () => {
  const s = sampleState();
  const md = briefMarkdown(s, NOW);
  assert.match(md, /Week 3/);
  assert.match(md, /## Overdue/);
  assert.match(md, /Next F2F/);
  const f2fMd = briefMarkdown(s, T.at('2026-12-14', '11:20'));
  assert.match(f2fMd, /## Today's F2F — packed 0\/2/);
  assert.match(f2fMd, /Still to pack: Laptop, PE shirt/);
});

test('Today trip card shows unpacked preview and Tasks overdue has Move to today', () => {
  const s = sampleState();
  const todayHtml = todayView(s, {}, NOW);
  assert.match(todayHtml, /trip-left">Left: Laptop, PE shirt</);
  assert.match(todayHtml, /data-act="reschedule-overdue">Move to today</);
  const tasksHtml = tasksView(s, { taskSeg: 'active', query: '' }, NOW);
  assert.match(tasksHtml, /data-act="reschedule-overdue">Move to today</);
  assert.match(tasksHtml, /class="chip-n"/);
  const emptySearchHtml = tasksView(s, { taskSeg: 'active', query: 'brand new lab' }, NOW);
  assert.match(emptySearchHtml, /data-act="add-from-search"/);
});

test('pack edit view renders compact rows, filters, course badge and Always-first helper', () => {
  const s = sampleState();
  // Put Optional item before an Always item to verify Always-first triggers
  s.pack = [
    { id: 'p3', u: 1, name: 'Mouse', needed: false, courseId: null, order: 0 },
    { id: 'p1', u: 1, name: 'Laptop', needed: true, courseId: null, order: 1 },
    { id: 'p2', u: 1, name: 'PE shirt', needed: true, courseId: 'c3', order: 2 },
  ];
  const html = packView(s, { packEdit: true, packFilter: 'all', packQuery: '' }, NOW);
  assert.match(html, /data-drag-pack="p3"/);
  assert.match(html, /data-act="pack-toggle-needed"/);
  assert.match(html, /data-act="pack-group">Always first</);
  assert.match(html, /Only with PE\/Pathfit/);
  assert.doesNotMatch(html, /<select /);

  const optOnly = packEditResults(s, { packFilter: 'optional', packQuery: '' });
  assert.match(optOnly, /Mouse/);
  assert.doesNotMatch(optOnly, /Laptop/);
  assert.doesNotMatch(optOnly, /data-drag-pack/);

  const courseOnly = packEditResults(s, { packFilter: 'course', packQuery: '' });
  assert.match(courseOnly, /PE shirt/);
  assert.doesNotMatch(courseOnly, /Mouse/);
});

test('parser handles day after tomorrow, PH 12nn/12mn, standalone suspended, and uppercase schedule URLs', () => {
  assert.equal(parseQuick('quiz day after tomorrow', { courses, now: NOW }).due, '2026-12-15');
  assert.equal(parseQuick('submit report fri 12nn', { courses, now: NOW }).time, '12:00');
  assert.equal(parseQuick('submit report fri 12mn', { courses, now: NOW }).time, '23:59');
  const susp = parseQuick('suspended tomorrow', { courses, now: NOW });
  assert.deepEqual([susp.kind, susp.mode, susp.due, susp.title], ['override', 'off', '2026-12-14', 'Suspended']);
  assert.equal(parseQuick('suspended ceiling project fri', { courses, now: NOW }).kind, 'task');
  const { rows } = parseSchedule('Mon 10:00AM-12:00PM CCS0003 CProg Online HTTPS://teams.example.com/room.');
  assert.equal(rows[0].link, 'HTTPS://teams.example.com/room');
});

test('activeCourseFilter ignores stale or single-course filters and weekView finds partial-week term numbers', () => {
  const s = sampleState();
  assert.equal(activeCourseFilter(s, 'active', 'c1'), 'c1');
  assert.equal(activeCourseFilter(s, 'active', 'c999'), null);
  assert.equal(activeCourseFilter(s, 'done', 'c1'), null); // only 1 done course bucket
  const shortTerm = normalize({ settings: { termStart: '2026-12-15', termEnd: '2026-12-17' } });
  assert.match(weekView(shortTerm, { weekOffset: 0 }, NOW), /Week 1/);
});

test('store: undo, tombstones, merge', () => {
  const st = createStore(memStorage());
  st.update((s) => upsert(s, 'tasks', { id: 'x', title: 'A', created: 1 }), { undo: 'Add' });
  assert.equal(live(st.state.tasks).length, 1);
  const u1 = st.state.tasks[0].u;
  assert.ok(u1 > 0);
  st.update((s) => remove(s, 'tasks', 'x'), { undo: 'Delete' });
  assert.equal(live(st.state.tasks).length, 0);
  assert.equal(st.state.tasks.length, 1); // tombstone kept
  assert.equal(st.undo(), 'Delete');
  assert.equal(live(st.state.tasks).length, 1);

  // merge: newer wins per record, deletes win when newer, settings by u
  const a = normalize({ tasks: [{ id: '1', u: 5, title: 'old' }, { id: '2', u: 5, title: 'keep' }], settings: { u: 9, termName: 'A' } });
  const b = normalize({ tasks: [{ id: '1', u: 6, title: 'new' }, { id: '2', u: 7, deleted: true }, { id: '3', u: 1, title: 'remote' }], settings: { u: 3, termName: 'B' } });
  const m = merge(a, b);
  assert.equal(m.tasks.find((t) => t.id === '1').title, 'new');
  assert.ok(m.tasks.find((t) => t.id === '2').deleted);
  assert.ok(m.tasks.find((t) => t.id === '3'));
  assert.equal(m.settings.termName, 'A');
  // merge is order independent
  assert.deepEqual(new Set(JSON.stringify(merge(b, a).tasks.sort((x, y) => x.id.localeCompare(y.id)))), new Set(JSON.stringify(m.tasks.sort((x, y) => x.id.localeCompare(y.id)))));
});

test('normalize rejects junk safely', () => {
  const s = normalize({ tasks: [null, 5, { id: 'a', title: '<img src=x onerror=alert(1)>', due: 'nope', time: '25:00', type: 'Evil' }], classes: [{ id: 'z', day: 9, start: '10:00', end: '11:00' }], overrides: [{ id: 'bad', mode: 'off' }] });
  assert.equal(s.tasks.length, 1);
  assert.equal(s.tasks[0].due, null);
  assert.equal(s.tasks[0].time, null);
  assert.equal(s.tasks[0].type, 'Task');
  assert.equal(s.classes.length, 0);
  assert.equal(s.overrides.length, 0);
});
