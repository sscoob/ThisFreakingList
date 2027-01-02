// Derived data: what happens on a day, task buckets, calendar events, reminders, AI brief.
// Pure functions of (state, now).

import { live } from './store.js';
import { ymd, addDays, weekday, at, minutes, fromMinutes, fmtTime, fmtDate, diffDays, weekNumber, DAYS_FULL, hm } from './time.js';

export const courseMap = (s) => new Map(live(s.courses).map((c) => [c.id, c]));

export function courseLabel(course) {
  if (!course) return '';
  return course.nick || course.code || course.name || 'Course';
}

export function inTerm(s, day) {
  const { termStart, termEnd } = s.settings;
  if (termStart && day < termStart) return false;
  if (termEnd && day > termEnd) return false;
  return true;
}

export function overrideFor(s, day) {
  return live(s.overrides).find((o) => o.id === day) || null;
}

/** Classes happening on a day, after term range and day overrides. */
export function classesOn(s, day) {
  const ov = overrideFor(s, day);
  if (ov?.mode === 'off' || !inTerm(s, day)) return [];
  const courses = courseMap(s);
  const wd = weekday(day);
  return live(s.classes)
    .filter((c) => c.day === wd)
    .map((c) => {
      const course = courses.get(c.courseId) || null;
      let mode = c.mode;
      if (ov?.mode === 'online') mode = 'online';
      if (ov?.mode === 'f2f' && c.mode !== 'async') mode = 'f2f';
      return { ...c, date: day, course, label: courseLabel(course) || 'Class', mode, startAt: at(day, c.start), endAt: at(day, c.end) };
    })
    .sort((a, b) => a.start.localeCompare(b.start));
}

export function dayInfo(s, day) {
  const classes = classesOn(s, day);
  const ov = overrideFor(s, day);
  const mode = !classes.length ? 'off' : classes.some((c) => c.mode === 'f2f') ? 'f2f' : 'online';
  return { day, classes, mode, override: ov };
}

export const MODE_LABEL = { off: 'No classes', f2f: 'Face-to-face', online: 'Online', async: 'Async' };

/** Next face-to-face day from `from` (inclusive), within `max` days. */
export function nextF2F(s, from, max = 21) {
  for (let i = 0; i <= max; i++) {
    const d = addDays(from, i);
    if (dayInfo(s, d).mode === 'f2f') return d;
  }
  return null;
}

/** Packing list for a trip day. */
export function packFor(s, day) {
  const f2fCourses = new Set(classesOn(s, day).filter((c) => c.mode === 'f2f').map((c) => c.courseId));
  const courses = courseMap(s);
  const checks = new Map(live(s.checks).filter((c) => c.id.startsWith(day + '|')).map((c) => [c.id.slice(11), c.on]));
  const items = live(s.pack)
    // a link to a deleted course counts as "every F2F day"
    .filter((p) => !p.courseId || !courses.has(p.courseId) || f2fCourses.has(p.courseId))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map((p) => ({ ...p, checked: !!checks.get(p.id) }));
  const needed = items.filter((p) => p.needed);
  return { day, needed, optional: items.filter((p) => !p.needed), done: needed.filter((p) => p.checked).length, total: needed.length };
}

/** Which trip the Pack tab should show: today until the last F2F class ends, then the next one. */
export function packTripDay(s, now = new Date()) {
  const today = ymd(now);
  if (classesOn(s, today).some((c) => c.mode === 'f2f' && now < c.endAt)) return today;
  return nextF2F(s, addDays(today, 1));
}

// ---------------- tasks ----------------

export function dueAt(task) {
  if (!task.due) return null;
  return at(task.due, task.time || '23:59');
}

/** Week number for display: only inside the term. */
export function termWeek(s, day) {
  const wk = weekNumber(day, s.settings.termStart);
  return wk && wk > 0 && inTerm(s, day) ? wk : null;
}

export function taskStatus(task, now = new Date()) {
  if (task.done) return 'done';
  const d = dueAt(task);
  if (!d) return 'nodate';
  // all-day tasks are overdue only once their day is over
  if (task.time ? d < now : task.due < ymd(now)) return 'overdue';
  const days = diffDays(ymd(now), task.due);
  if (days === 0) return 'today';
  if (days <= 3) return 'soon';
  return 'later';
}

export function sortTasks(a, b) {
  const da = dueAt(a);
  const db = dueAt(b);
  if (da && db) return da - db || a.title.localeCompare(b.title);
  if (da) return -1;
  if (db) return 1;
  return (b.created || 0) - (a.created || 0);
}

/** Keep deadlines visible even on days off and outside the teaching term. */
export function weekTasks(s, start) {
  const days = new Map(Array.from({ length: 7 }, (_, i) => [addDays(start, i), []]));
  for (const t of live(s.tasks)) {
    if (!t.done) days.get(t.due)?.push(t);
  }
  for (const tasks of days.values()) tasks.sort(sortTasks);
  return days;
}

export function searchTasks(tasks, courses, query = '') {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return tasks;
  return tasks.filter((t) => {
    const c = courses.get(t.courseId);
    const text = [t.title, c?.nick, c?.name, c?.code, t.type, t.room, t.notes].join(' ').toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

/** Validated course filter for Tasks so stale filters never hide or block actions. */
export function activeCourseFilter(s, taskSeg = 'active', courseFilter = null) {
  if (!courseFilter) return null;
  const courses = courseMap(s);
  if (!courses.has(courseFilter)) return null;
  const done = taskSeg === 'done';
  const used = new Set(live(s.tasks).filter((t) => t.done === done).map((t) => t.courseId));
  return used.size > 1 && used.has(courseFilter) ? courseFilter : null;
}

/** Active task groups for display. */
export function taskGroups(s, now = new Date(), courseId = null) {
  const today = ymd(now);
  const groups = { overdue: [], today: [], tomorrow: [], week: [], later: [], nodate: [] };
  for (const t of live(s.tasks)) {
    if (t.done) continue;
    if (courseId && t.courseId !== courseId) continue;
    const st = taskStatus(t, now);
    if (st === 'overdue') groups.overdue.push(t);
    else if (st === 'nodate') groups.nodate.push(t);
    else {
      const n = diffDays(today, t.due);
      if (n === 0) groups.today.push(t);
      else if (n === 1) groups.tomorrow.push(t);
      else if (n <= 7) groups.week.push(t);
      else groups.later.push(t);
    }
  }
  for (const k in groups) groups[k].sort(sortTasks);
  return groups;
}

/** Done tasks grouped by Sun–Sat week of completion, newest first. */
export function historyGroups(s, courseId = null) {
  const out = new Map();
  const done = live(s.tasks)
    .filter((t) => t.done && (!courseId || t.courseId === courseId))
    .sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  for (const t of done) {
    const d = ymd(new Date(t.doneAt || t.u || 0));
    const start = addDays(d, -weekday(d));
    if (!out.has(start)) out.set(start, []);
    out.get(start).push(t);
  }
  return [...out.entries()].map(([start, tasks]) => ({ start, end: addDays(start, 6), week: termWeek(s, start) || termWeek(s, addDays(start, 6)), tasks }));
}

// ---------------- calendar + reminders ----------------

const compact = (d) => d.replace(/-/g, '');

/**
 * Calendar events (for the .ics feed and in-app reminders).
 * Range: classes from 7 days ago up to the term end (max 180 days ahead).
 */
export function calendarEvents(s, now = new Date(), { days = 180 } = {}) {
  const st = s.settings;
  const today = ymd(now);
  const courses = courseMap(s);
  const overrides = new Map(live(s.overrides).map((o) => [o.id, o]));
  const classesByDay = Array.from({ length: 7 }, () => []);
  for (const c of live(s.classes)) classesByDay[c.day]?.push(c);
  for (const list of classesByDay) list.sort((a, b) => a.start.localeCompare(b.start));
  const packItems = live(s.pack).filter((p) => p.needed).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

  const events = [];
  const startDay = addDays(today, -7);
  let endDay = addDays(today, days);
  if (st.termEnd && st.termEnd < endDay) endDay = st.termEnd;

  for (let d = startDay; d <= endDay; d = addDays(d, 1)) {
    const ov = overrides.get(d) || null;
    const classes =
      ov?.mode === 'off' || !inTerm(s, d)
        ? []
        : classesByDay[weekday(d)].map((c) => {
            const course = courses.get(c.courseId) || null;
            let mode = c.mode;
            if (ov?.mode === 'online') mode = 'online';
            if (ov?.mode === 'f2f' && c.mode !== 'async') mode = 'f2f';
            return { ...c, date: d, course, label: courseLabel(course) || 'Class', mode, startAt: at(d, c.start), endAt: at(d, c.end) };
          });
    const mode = !classes.length ? 'off' : classes.some((c) => c.mode === 'f2f') ? 'f2f' : 'online';
    for (const c of classes) {
      const where = c.mode === 'f2f' ? c.room || 'Campus' : c.mode === 'async' ? 'Async' : 'Online';
      events.push({
        uid: `class-${c.id}-${compact(d)}@thisfreakinglist`,
        kind: 'class',
        title: `${c.label} · ${where}`,
        start: c.startAt,
        end: c.endAt,
        location: c.mode === 'f2f' ? c.room : '',
        url: c.course?.link || '',
        description: [c.course?.code, c.course?.name].filter(Boolean).join(' · '),
        alarms: st.classAlert == null ? [] : [st.classAlert],
      });
    }
    if (mode === 'f2f') {
      const first = classes.find((c) => c.mode === 'f2f');
      if (st.packTime) {
        const f2fCourses = new Set(classes.filter((c) => c.mode === 'f2f').map((c) => c.courseId));
        const needed = packItems.filter((p) => !p.courseId || !courses.has(p.courseId) || f2fCourses.has(p.courseId));
        const prev = addDays(d, -1);
        const packStart = at(prev, st.packTime);
        events.push({
          uid: `pack-${compact(d)}@thisfreakinglist`,
          kind: 'pack',
          title: `Pack for ${DAYS_FULL[weekday(d)]} (F2F)`,
          start: packStart,
          end: new Date(packStart.getTime() + 15 * 60000),
          description: needed.map((p) => `☐ ${p.name}`).join('\n'),
          alarms: [0],
        });
      }
      if (st.commute > 0 && first) {
        const leave = fromMinutes(minutes(first.start) - st.commute);
        const crossesMidnight = minutes(first.start) - st.commute < 0;
        if (!crossesMidnight) {
          events.push({
            uid: `leave-${compact(d)}@thisfreakinglist`,
            kind: 'leave',
            title: `Leave for campus · ${first.label} at ${fmtTime(first.start)}`,
            start: at(d, leave),
            end: first.startAt,
            location: first.room,
            alarms: [0],
          });
        }
      }
    }
  }

  for (const t of live(s.tasks)) {
    if (t.done || !t.due || diffDays(today, t.due) < -30) continue;
    const course = courses.get(t.courseId);
    const label = courseLabel(course);
    const isExam = t.type === 'Finals/Exam';
    const title = `${isExam ? '' : 'Due: '}${t.title}${label ? ' — ' + label : ''}`;
    const description = [t.type !== 'Task' ? t.type : '', t.notes].filter(Boolean).join('\n');
    if (t.time) {
      const start = at(t.due, t.time);
      const end = t.endTime && t.endTime > t.time ? at(t.due, t.endTime) : new Date(start.getTime() + (isExam ? 60 : 15) * 60000);
      const alarms = [];
      if (st.taskDayBefore) alarms.push(1440);
      if (st.taskHoursBefore) alarms.push(st.taskHoursBefore * 60);
      if (isExam) alarms.push(30);
      events.push({ uid: `task-${t.id}@thisfreakinglist`, kind: 'task', title, start, end, location: t.room, url: t.link, description, alarms });
    } else {
      // all-day deadline: 8 PM the night before + 8 AM on the day
      const alarms = [-480];
      if (st.taskDayBefore) alarms.push(240);
      events.push({ uid: `task-${t.id}@thisfreakinglist`, kind: 'task', title, allDay: true, date: t.due, start: at(t.due, '00:00'), location: t.room, url: t.link, description, alarms });
    }
  }
  return events;
}

/** Concrete reminder moments between `from` and `to`. */
export function remindersBetween(s, from, to, now = new Date()) {
  const out = [];
  for (const e of calendarEvents(s, now, { days: 3 })) {
    for (const m of e.alarms || []) {
      const atMs = e.start.getTime() - m * 60000;
      if (atMs < from.getTime() || atMs > to.getTime()) continue;
      let body;
      if (e.kind === 'class') body = m > 0 ? `Starts in ${m} min · ${fmtTime(hm(e.start))}` : 'Starting now';
      else if (e.kind === 'pack') body = e.description ? e.description.split('\n').slice(0, 6).join('  ') : 'Check your packing list';
      else if (e.kind === 'leave') body = 'Time to head out';
      else body = e.allDay ? (m > 0 ? 'Due tomorrow' : 'Due today') : m >= 1440 ? 'Due tomorrow' : `Due at ${fmtTime(hm(e.start))}`;
      // the time is part of the key, so a rescheduled task/class reminds again at its new time
      out.push({ key: `${e.uid}|${m}|${atMs}`, at: atMs, title: e.title, body, kind: e.kind });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------------- briefing (for AI agents / clipboard) ----------------

function taskLine(t, courses, today) {
  const c = courses.get(t.courseId);
  const label = c ? `**${courseLabel(c)}**${c.code ? ` [${c.code}]` : ''} · ` : '';
  const when = t.due ? `${diffDays(today, t.due) === 0 ? 'today' : fmtDate(t.due)}${t.time ? ' ' + fmtTime(t.time) : ''}${t.endTime ? '–' + fmtTime(t.endTime) : ''}` : 'no date';
  const meta = [t.type !== 'Task' ? t.type : '', when, t.room ? `Room ${t.room}` : ''].filter(Boolean).join(' · ');
  return `- ${label}${t.title} _(${meta})_`;
}

export function briefMarkdown(s, now = new Date()) {
  const today = ymd(now);
  const courses = courseMap(s);
  const info = dayInfo(s, today);
  const wk = termWeek(s, today);
  const lines = [];
  lines.push(`# ${DAYS_FULL[weekday(today)]}, ${fmtDate(today, { weekday: false, year: true })}${wk ? ` · Week ${wk}` : ''} · ${MODE_LABEL[info.mode]}`);
  lines.push('');
  lines.push('## Classes');
  if (!info.classes.length) lines.push(info.override?.mode === 'off' ? '- No classes (marked off)' : '- No classes today');
  for (const c of info.classes) {
    lines.push(`- ${fmtTime(c.start)}–${fmtTime(c.end)} · ${c.label}${c.course?.code ? ` [${c.course.code}]` : ''} · ${c.mode === 'f2f' ? c.room || 'Campus' : MODE_LABEL[c.mode]}`);
  }
  const g = taskGroups(s, now);
  const section = (title, list) => {
    if (!list.length) return;
    lines.push('', `## ${title}`);
    for (const t of list) lines.push(taskLine(t, courses, today));
  };
  section('Overdue', g.overdue);
  section('Due today', g.today);
  section('Next 7 days', [...g.tomorrow, ...g.week]);
  section('No due date', g.nodate.slice(0, 5));
  if (!g.overdue.length && !g.today.length && !g.tomorrow.length && !g.week.length) lines.push('', 'All clear for the week.');
  const trip = packTripDay(s, now);
  if (trip && diffDays(today, trip) <= 7) {
    const p = packFor(s, trip);
    lines.push('', `## ${trip === today ? "Today's F2F" : `Next F2F: ${fmtDate(trip)}`}${p.total ? ` — packed ${p.done}/${p.total}` : ''}`);
    const left = p.needed.filter((x) => !x.checked).map((x) => x.name);
    if (left.length) lines.push(`Still to pack: ${left.join(', ')}`);
  }
  lines.push('', `_Generated ${now.toISOString()} by ThisFreakingList._`);
  return lines.join('\n');
}
