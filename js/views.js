// Screens. Each returns an HTML string; app.js wires the data-act attributes.

import { esc, icon, safeUrl } from './ui.js';
import { live } from './store.js';
import { ymd, addDays, weekday, weekStart, fmtTime, fmtDate, relDay, fmtDuration, fmtRange, DAYS, DAYS_FULL, diffDays, minutes, fromMinutes } from './time.js';
import { dayInfo, courseMap, courseLabel, taskGroups, historyGroups, weekTasks, searchTasks, activeCourseFilter, packFor, packTripDay, taskStatus, termWeek, MODE_LABEL } from './engine.js';

const MODE_SHORT = { f2f: 'F2F', online: 'Online', async: 'Async', off: 'Off' };

function dueLabel(t, now) {
  if (!t.due) return '';
  const today = ymd(now);
  const time = t.time ? ` ${fmtTime(t.time)}${t.endTime ? '–' + fmtTime(t.endTime) : ''}` : '';
  const st = taskStatus(t, now);
  if (st === 'overdue') {
    const n = diffDays(t.due, today);
    return `Overdue · ${n === 0 ? 'today' + time : n === 1 ? 'yesterday' : fmtDate(t.due)}`;
  }
  return relDay(t.due, today) + time;
}

export function taskRow(t, s, now, courses = courseMap(s)) {
  const c = courses.get(t.courseId);
  const st = taskStatus(t, now);
  const meta = [c ? esc(courseLabel(c)) : '', t.type !== 'Task' ? esc(t.type) : '', t.room ? 'Room ' + esc(t.room) : '']
    .filter(Boolean)
    .join(' · ');
  const due = t.done ? `Done ${relDay(ymd(new Date(t.doneAt || t.u)), ymd(now)).toLowerCase()}` : dueLabel(t, now);
  const link = safeUrl(t.link);
  const note = !t.done && t.notes ? t.notes.split(/\r?\n/)[0].trim() : '';
  return `<div class="row task ${st}" data-id="${esc(t.id)}">
    <button type="button" class="check ${t.done ? 'on' : ''}" data-act="toggle-task" data-id="${esc(t.id)}" aria-label="${t.done ? 'Mark not done' : 'Mark done'}: ${esc(t.title)}">${icon('check', 18)}</button>
    <button type="button" class="row-main" data-act="edit-task" data-id="${esc(t.id)}">
      <span class="row-title">${esc(t.title)}</span>
      <span class="row-meta">${due ? `<span class="due">${esc(due)}</span>` : ''}${due && meta ? ' · ' : ''}${meta}</span>
      ${note ? `<span class="row-note">${esc(note)}</span>` : ''}
    </button>
    ${link ? `<a class="icon-btn" href="${esc(link)}" target="_blank" rel="noopener noreferrer" aria-label="Open link">${icon('link', 18)}</a>` : ''}
  </div>`;
}

function classRow(c, now, { act = 'edit-class' } = {}) {
  const past = now >= c.endAt;
  const live_ = now >= c.startAt && !past;
  const where = c.mode === 'f2f' ? (c.room ? esc(c.room) : 'Campus') : MODE_SHORT[c.mode];
  const link = safeUrl(c.course?.link);
  return `<div class="row cls ${past ? 'past' : ''} ${live_ ? 'live' : ''}">
    <button type="button" class="row-main" data-act="${act}" data-id="${esc(c.id)}">
      <span class="time">${fmtTime(c.start)}<small>${fmtTime(c.end)}</small></span>
      <span class="row-text"><span class="row-title">${esc(c.label)}${live_ ? ' <span class="live-tag">Live</span>' : ''}</span><span class="row-meta">${c.course?.code ? esc(c.course.code) + ' · ' : ''}<span class="mode ${c.mode}">${where}</span></span></span>
    </button>
    ${link ? `<a class="icon-btn" href="${esc(link)}" target="_blank" rel="noopener noreferrer" aria-label="Open class link">${icon('link', 18)}</a>` : ''}
  </div>`;
}

function section(title, inner, extra = '', cls = '') {
  return `<section class="sec${cls ? ' ' + cls : ''}"><div class="sec-h"><h2>${title}</h2>${extra}</div>${inner}</section>`;
}

// ---------------- Today ----------------

export function todayView(s, ui, now, sync = {}) {
  const today = ymd(now);
  const info = dayInfo(s, today);
  const wk = termWeek(s, today);
  const courses = courseMap(s);
  const out = [];

  const eyebrow = [wk && wk > 0 ? `Week ${wk}` : '', MODE_LABEL[info.mode]].filter(Boolean).join(' · ');
  const status = sync.offline ? 'Offline' : sync.error ? 'Sync error' : sync.busy ? 'Syncing' : sync.lastAt ? 'Synced' : 'Connected';
  out.push(`<header class="hero">
    <div class="row-between hero-meta">
      <p class="eyebrow">${esc(eyebrow)}${info.override ? ' <span class="tag">changed</span>' : ''}</p>
      ${sync.connected ? `<button type="button" class="sync-link ${sync.offline || sync.error ? 'warn' : sync.busy ? 'busy' : ''}" data-act="show-sync" aria-label="${status}. Open sync settings"><span class="sync-pill">${icon('sync', 14)}${status}</span></button>` : ''}
    </div>
    <h1>${DAYS_FULL[weekday(today)]}, ${fmtDate(today, { weekday: false })}</h1></header>`);

  const empty = !live(s.classes).length && !live(s.tasks).length;
  if (empty) {
    out.push(`<div class="card welcome">
      <div class="welcome-mark" aria-hidden="true"><svg width="44" height="44" viewBox="0 0 512 512"><rect width="512" height="512" rx="124" fill="var(--card-2)"/><path d="M133 266L215 348L379 169" fill="none" stroke="var(--accent)" stroke-width="64" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
      <h2>Let's set you up</h2>
      <p class="muted">Add your classes once. Reminders, packing and your daily brief build themselves.</p>
      <div class="btn-col">
        <button type="button" class="btn primary" data-act="paste-schedule">Paste my schedule</button>
        <button type="button" class="btn" data-act="new-class">Add a class by hand</button>
        <button type="button" class="btn ghost" data-act="go" data-tab="more">Restore a backup or sync</button>
      </div></div>`);
  }
  if (ui.showInstall) {
    out.push(`<div class="card hint"><p><b>Install this app.</b> Tap <b>Share</b> then <b>Add to Home Screen</b>. It keeps your data safe and enables reminders.</p><button type="button" class="icon-btn" data-act="dismiss-install" aria-label="Dismiss">${icon('x', 18)}</button></div>`);
  }

  // now / next
  const current = info.classes.find((c) => now >= c.startAt && now < c.endAt);
  const next = info.classes.find((c) => c.startAt > now);
  if (current) {
    const percent = Math.floor(100 * (now - current.startAt) / (current.endAt - current.startAt));
    const place = current.mode === 'f2f' ? esc(current.room || 'Campus') : MODE_SHORT[current.mode];
    out.push(`<div class="card now">
      <div class="now-head">
        <p class="eyebrow accent"><span class="live-dot" aria-hidden="true"></span>Now · ${fmtDuration(current.endAt - now)} left</p>
        <span class="now-pct" aria-hidden="true">${percent}%</span>
      </div>
      <h2>${esc(current.label)}</h2>
      <p class="now-sub">${current.course?.code ? `<span>${esc(current.course.code)}</span>` : ''}<span class="place-pill">${place}</span></p>
      <div class="progress-block">
        <span class="bar class-progress" role="progressbar" aria-label="Class progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><i style="width:${percent}%"></i></span>
        <div class="progress-times"><span>${fmtTime(current.start)}</span><span>${fmtTime(current.end)}</span></div>
      </div>
      ${safeUrl(current.course?.link) ? `<a class="btn primary" href="${esc(safeUrl(current.course.link))}" target="_blank" rel="noopener noreferrer">Join / open</a>` : ''}
      ${next ? `<p class="next">Next: <b>${esc(next.label)}</b> at ${fmtTime(next.start)}${next.mode === 'f2f' && next.room ? ` · ${esc(next.room)}` : ''}</p>` : ''}</div>`);
  } else if (next) {
    const place = next.mode === 'f2f' ? esc(next.room || 'Campus') : MODE_SHORT[next.mode];
    out.push(`<div class="card now">
      <div class="now-head">
        <p class="eyebrow accent">Next · in ${fmtDuration(next.startAt - now)}</p>
        <span class="place-pill">${place}</span>
      </div>
      <h2>${esc(next.label)}</h2>
      <p class="muted">${fmtTime(next.start)}–${fmtTime(next.end)}${next.course?.code ? ` · ${esc(next.course.code)}` : ''}</p>
      ${safeUrl(next.course?.link) && next.mode !== 'f2f' ? `<a class="btn" href="${esc(safeUrl(next.course.link))}" target="_blank" rel="noopener noreferrer">Open link</a>` : ''}</div>`);
  }

  // today's classes
  if (info.classes.length) {
    const allFinished = !current && !next;
    out.push(section(`Classes${allFinished ? ' · <span class="done-note">Done for today</span>' : ''}`, `<div class="list">${info.classes.map((c) => classRow(c, now)).join('')}</div>`, `<button type="button" class="link-btn" data-act="day-menu" data-day="${today}">Change day</button>`));
  } else if (!empty) {
    out.push(section('Classes', `<p class="empty">${info.override?.mode === 'off' ? `No classes — marked off${info.override.note ? ': ' + esc(info.override.note) : ''}.` : 'No classes today.'}</p>`, `<button type="button" class="link-btn" data-act="day-menu" data-day="${today}">Change day</button>`));
  }

  // trip card: next F2F within 2 days, shown once today's classes are over (or none)
  const trip = packTripDay(s, now);
  if (trip && diffDays(today, trip) <= 2 && (trip !== today || !next || info.mode === 'f2f')) {
    const p = packFor(s, trip);
    const tInfo = dayInfo(s, trip);
    const first = tInfo.classes.find((c) => c.mode === 'f2f');
    const leave = first && s.settings.commute > 0 && minutes(first.start) - s.settings.commute >= 0 ? fromMinutes(minutes(first.start) - s.settings.commute) : null;
    const allDone = p.total > 0 && p.done === p.total;
    const leftNames = p.needed.filter((x) => !x.checked).map((x) => x.name);
    const leftPreview = leftNames.length > 2 ? `${leftNames.slice(0, 2).join(', ')} +${leftNames.length - 2} more` : leftNames.join(', ');
    out.push(`<button type="button" class="card trip ${allDone ? 'done' : ''}" data-act="go" data-tab="pack">
      <span class="trip-top"><span class="eyebrow">${esc(relDay(trip, today))} · Face-to-face</span>${icon('right', 16)}</span>
      <span class="trip-line">${first ? `First class ${fmtTime(first.start)}` : ''}${leave ? ` · leave by <b>${fmtTime(leave)}</b>` : ''}</span>
      <span class="trip-pack">${p.total ? (allDone ? `${icon('check', 18)} All packed` : `Pack ${p.done}/${p.total}`) : 'Set up your packing list'}<span class="bar"><i style="width:${p.total ? Math.round((p.done / p.total) * 100) : 0}%"></i></span></span>
      ${!allDone && leftPreview ? `<span class="trip-left">Left: ${esc(leftPreview)}</span>` : ''}
    </button>`);
  }

  // tasks
  const g = taskGroups(s, now);
  const soon = [...g.overdue, ...g.today, ...g.tomorrow, ...g.week];
  const laterCount = g.later.length + g.nodate.length;
  if (soon.length || !empty) {
    const soonActions = [
      g.overdue.length ? `<button type="button" class="link-btn accent" data-act="reschedule-overdue">Move to today</button>` : '',
      laterCount ? `<button type="button" class="link-btn" data-act="go" data-tab="tasks">+${laterCount} later</button>` : '',
    ].filter(Boolean).join('');
    out.push(
      section(
        `Due this week${g.overdue.length ? ` <span class="tag accent">${g.overdue.length} overdue</span>` : ''}`,
        soon.length ? `<div class="list">${soon.map((t) => taskRow(t, s, now, courses)).join('')}</div>` : '<p class="empty">All clear this week.</p>',
        soonActions ? `<span class="sec-actions">${soonActions}</span>` : ''
      )
    );
  }
  return out.join('');
}

// ---------------- Tasks ----------------

export function tasksView(s, ui, now) {
  return `<header class="hero row-between"><h1>Tasks</h1><button type="button" class="btn small" data-act="new-task">${icon('plus', 18)} New</button></header>
    ${live(s.tasks).length ? `<div class="search-wrap"><span class="search-ico" aria-hidden="true">${icon('search', 18)}</span><input id="task-search" type="search" class="inp" value="${esc(ui.query)}" placeholder="Search tasks, courses, rooms or notes" aria-label="Search tasks" autocomplete="off" autocapitalize="none" spellcheck="false"><button type="button" id="task-search-clear" class="icon-btn search-clear" data-act="clear-search" aria-label="Clear search" ${ui.query ? '' : 'hidden'}>${icon('x', 18)}</button></div>` : ''}
    <div id="task-results">${taskResults(s, ui, now)}</div>`;
}

export function taskResults(s, ui, now) {
  const courses = courseMap(s);
  const all = live(s.tasks);
  const filtered = { ...s, tasks: searchTasks(all, courses, ui.query) };
  const activeN = filtered.tasks.filter((t) => !t.done).length;
  const doneN = filtered.tasks.length - activeN;
  const done = ui.taskSeg === 'done';
  const counts = new Map();
  for (const t of all) if (t.done === done) counts.set(t.courseId, (counts.get(t.courseId) || 0) + 1);
  const chips = [...courses.values()].filter((c) => counts.has(c.id));
  const filter = activeCourseFilter(s, ui.taskSeg, ui.courseFilter);
  const qTrim = (ui.query || '').trim();
  const noMatches = qTrim
    ? `<div class="empty-search" role="status"><p class="empty">No matching tasks.</p>${!done ? `<button type="button" class="btn small" data-act="add-from-search">${icon('plus', 16)} Add “${esc(qTrim.slice(0, 40))}”</button>` : ''}</div>`
    : '';
  const out = [];
  out.push(`<div class="seg" role="group" aria-label="Task status">
    <button type="button" aria-pressed="${!done}" class="${!done ? 'on' : ''}" data-act="seg" data-seg="active">Active <small>${activeN}</small></button>
    <button type="button" aria-pressed="${done}" class="${done ? 'on' : ''}" data-act="seg" data-seg="done">Done <small>${doneN}</small></button></div>`);
  if (chips.length && counts.size > 1) {
    out.push(`<div class="chips scroll"><button type="button" class="chip ${!filter ? 'on' : ''}" aria-pressed="${!filter}" data-act="filter" data-id="">All</button>${chips
      .map((c) => `<button type="button" class="chip ${filter === c.id ? 'on' : ''}" aria-pressed="${filter === c.id}" data-act="filter" data-id="${esc(c.id)}">${esc(courseLabel(c))} <small class="chip-n">${counts.get(c.id)}</small></button>`)
      .join('')}</div>`);
  }
  if (ui.taskSeg === 'done') {
    const groups = historyGroups(filtered, filter);
    if (!groups.length) out.push(noMatches || '<p class="empty">Finished tasks land here, grouped by week.</p>');
    for (const g of groups) {
      out.push(section(`${g.week && g.week > 0 ? `Week ${g.week} · ` : ''}${fmtRange(g.start, g.end)}`, `<div class="list">${g.tasks.map((t) => taskRow(t, s, now, courses)).join('')}</div>`, `<span class="count">${g.tasks.length}</span>`));
    }
    return out.join('');
  }
  const g = taskGroups(filtered, now, filter);
  const titles = { overdue: 'Overdue', today: 'Today', tomorrow: 'Tomorrow', week: 'Next 7 days', later: 'Later', nodate: 'No date' };
  let any = false;
  for (const k of Object.keys(titles)) {
    if (!g[k].length) continue;
    any = true;
    const extra = k === 'overdue'
      ? `<span class="sec-actions"><button type="button" class="link-btn accent" data-act="reschedule-overdue">Move to today</button><span class="count">${g[k].length}</span></span>`
      : `<span class="count">${g[k].length}</span>`;
    out.push(section(titles[k], `<div class="list">${g[k].map((t) => taskRow(t, s, now, courses)).join('')}</div>`, extra, k === 'overdue' ? 'urgent' : ''));
  }
  if (!any) out.push(noMatches || '<p class="empty">Nothing to do. Type below to add a task — like <i>sts forum fri 11:59pm</i>.</p>');
  return out.join('');
}

// ---------------- Week ----------------

export function weekView(s, ui, now) {
  const today = ymd(now);
  const start = addDays(weekStart(today), (ui.weekOffset || 0) * 7);
  const courses = courseMap(s);
  const end = addDays(start, 6);
  const weekDays = [...weekTasks(s, start)].map(([d, tasks]) => ({ d, tasks, info: dayInfo(s, d) }));
  const wk = weekDays.map(({ d }) => termWeek(s, d)).find(Boolean) || null;
  const f2fCount = weekDays.filter(({ info }) => info.mode === 'f2f').length;
  const weekSub = [wk && wk > 0 ? `Week ${wk}` : '', f2fCount ? `${f2fCount} F2F` : '', ui.weekOffset ? 'back to this week' : ''].filter(Boolean).join(' · ');
  const out = [];
  out.push(`<header class="hero row-between"><h1>Week</h1><button type="button" class="btn small" data-act="new-class">${icon('plus', 18)} Class</button></header>`);
  out.push(`<div class="week-nav">
    <button type="button" class="icon-btn" data-act="week" data-d="-1" aria-label="Previous week">${icon('left')}</button>
    <button type="button" class="week-label" data-act="week" data-d="0"><b>${fmtRange(start, end)}</b><small>${esc(weekSub)}</small></button>
    <button type="button" class="icon-btn" data-act="week" data-d="1" aria-label="Next week">${icon('right')}</button></div>`);
  out.push(`<div class="week-strip" role="navigation" aria-label="Jump to day">${weekDays
    .map(({ d, tasks, info }) => {
      const wd = weekday(d);
      const dayNum = Number(d.slice(8));
      return `<button type="button" class="day-pill ${d === today ? 'is-today' : ''} ${info.mode}" data-act="jump-day" data-day="${d}" aria-label="${DAYS_FULL[wd]}, ${fmtDate(d, { weekday: false })}${tasks.length ? `, ${tasks.length} due` : ''}">
        <small>${DAYS[wd][0]}</small><b>${dayNum}</b>
        <span class="dots" aria-hidden="true">${info.classes.length ? '<span class="dot-cls"></span>' : ''}${tasks.length ? '<span class="dot-due"></span>' : ''}</span>
      </button>`;
    })
    .join('')}</div>`);
  if (!s.settings.termStart) {
    out.push(`<button type="button" class="card hint as-btn" data-act="term"><p><b>Set your term dates</b> for week numbers and so reminders stop when the term ends.</p>${icon('right', 18)}</button>`);
  }
  for (const { d, tasks, info } of weekDays) {
    const ov = info.override;
    const rows = [...info.classes.map((c) => classRow(c, now)), ...tasks.map((t) => taskRow(t, s, now, courses))];
    out.push(`<section class="day ${d === today ? 'is-today' : ''} ${info.mode}" data-day="${d}">
      <div class="day-h">
        <span class="day-name"><b>${DAYS[weekday(d)]}</b> ${fmtDate(d, { weekday: false })}${d === today ? ' <span class="tag accent">Today</span>' : ''}</span>
        ${tasks.length ? `<span class="due-count">${tasks.length} due</span>` : ''}
        ${info.mode !== 'off' || ov ? `<span class="mode-badge ${info.mode}">${info.mode === 'off' ? 'Off' : MODE_SHORT[info.mode]}${ov ? '*' : ''}</span>` : ''}
        <button type="button" class="icon-btn" data-act="day-menu" data-day="${d}" aria-label="Change ${DAYS_FULL[weekday(d)]}">${icon('more', 18)}</button>
      </div>
      ${ov?.note ? `<p class="day-note">${esc(ov.note)}</p>` : ''}
      ${rows.length ? `<div class="list">${rows.join('')}</div>` : ''}
    </section>`);
  }
  out.push(`<div class="btn-row">
    <button type="button" class="btn" data-act="paste-schedule">Paste schedule</button>
    <button type="button" class="btn" data-act="courses">Courses</button>
    <button type="button" class="btn" data-act="term">Term dates</button></div>`);
  return out.join('');
}

// ---------------- Pack ----------------

export function packProgress({ done, total }) {
  const complete = total > 0 && done === total;
  return {
    complete,
    label: complete ? `${icon('check', 22)} All packed` : total ? `${done} of ${total} packed` : 'No required items',
    width: total ? `${100 * done / total}%` : '0%',
  };
}

export function packEditResults(s, ui) {
  const courses = courseMap(s);
  const items = live(s.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  if (!items.length) return '';
  const alwaysN = items.filter((p) => p.needed).length;
  const optN = items.length - alwaysN;
  const courseN = items.filter((p) => p.courseId && courses.has(p.courseId)).length;
  const filter = ['always', 'optional', 'course'].includes(ui.packFilter) && (ui.packFilter !== 'course' || courseN > 0) ? ui.packFilter : 'all';
  const query = (ui.packQuery || '').trim().toLowerCase();
  const terms = query ? query.split(/\s+/) : [];
  const visible = items.filter((p) => {
    if (filter === 'always' && !p.needed) return false;
    if (filter === 'optional' && p.needed) return false;
    if (filter === 'course' && !(p.courseId && courses.has(p.courseId))) return false;
    if (terms.length) {
      const c = p.courseId ? courses.get(p.courseId) : null;
      const hay = [p.name, c ? courseLabel(c) : '', c?.code, p.needed ? 'always' : 'optional'].join(' ').toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
  const canDrag = filter === 'all' && !terms.length && items.length > 1;
  const firstOpt = items.findIndex((p) => !p.needed);
  const lastAlways = items.reduce((m, p, i) => (p.needed ? i : m), -1);
  const canGroup = filter === 'all' && !terms.length && firstOpt >= 0 && lastAlways > firstOpt;

  const out = [];
  out.push(`<div class="chips scroll pack-filters" role="group" aria-label="Filter packing items">
    <button type="button" class="chip ${filter === 'all' ? 'on' : ''}" aria-pressed="${filter === 'all'}" data-act="pack-filter" data-filter="all">All <small class="chip-n">${items.length}</small></button>
    <button type="button" class="chip ${filter === 'always' ? 'on' : ''}" aria-pressed="${filter === 'always'}" data-act="pack-filter" data-filter="always">Always <small class="chip-n">${alwaysN}</small></button>
    <button type="button" class="chip ${filter === 'optional' ? 'on' : ''}" aria-pressed="${filter === 'optional'}" data-act="pack-filter" data-filter="optional">Optional <small class="chip-n">${optN}</small></button>
    ${courseN ? `<button type="button" class="chip ${filter === 'course' ? 'on' : ''}" aria-pressed="${filter === 'course'}" data-act="pack-filter" data-filter="course">By class <small class="chip-n">${courseN}</small></button>` : ''}
  </div>`);

  out.push(`<div class="pack-edit-bar">
    <span class="muted small">${canDrag ? 'Tap item to edit · drag grip to reorder' : `Showing ${visible.length} of ${items.length}`}</span>
    ${canGroup ? `<button type="button" class="link-btn accent" data-act="pack-group">Always first</button>` : filter !== 'all' || terms.length ? `<button type="button" class="link-btn" data-act="pack-filter-reset">Show all</button>` : ''}
  </div>`);

  if (!visible.length) {
    out.push(`<p class="empty" role="status">No matching items.</p>`);
    return out.join('');
  }

  out.push(`<div class="list edit-list">${visible
    .map((p) => {
      const c = p.courseId ? courses.get(p.courseId) : null;
      return `<div class="row edit-item ${p.needed ? '' : 'is-opt'}" data-id="${esc(p.id)}">
        ${canDrag ? `<button type="button" class="icon-btn drag-handle" data-drag-pack="${esc(p.id)}" aria-label="Drag to reorder ${esc(p.name)}">${icon('grip', 18)}</button>` : ''}
        <button type="button" class="row-main edit-main" data-act="pack-item" data-id="${esc(p.id)}">
          <span class="row-title">${esc(p.name)}</span>
          ${c ? `<span class="row-meta">Only with ${esc(courseLabel(c))}</span>` : ''}
        </button>
        <button type="button" class="pill-hit" data-act="pack-toggle-needed" data-id="${esc(p.id)}" aria-pressed="${p.needed}" aria-label="${esc(p.name)}: ${p.needed ? 'Always. Tap to make optional' : 'Optional. Tap to make always'}">
          <span class="pack-pill ${p.needed ? 'on' : ''}">${p.needed ? 'Always' : 'Opt'}</span>
        </button>
        <button type="button" class="icon-btn danger" data-act="pack-del" data-id="${esc(p.id)}" aria-label="Delete ${esc(p.name)}">${icon('trash', 18)}</button>
      </div>`;
    })
    .join('')}</div>`);
  return out.join('');
}

export function packView(s, ui, now) {
  const today = ymd(now);
  const trip = packTripDay(s, now);
  const courses = courseMap(s);
  const out = [];
  const items = live(s.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  out.push(`<header class="hero row-between"><h1>Pack</h1>${items.length ? `<button type="button" class="btn small ${ui.packEdit ? 'primary' : ''}" data-act="pack-edit">${ui.packEdit ? 'Done' : `${icon('edit', 16)} Edit`}</button>` : ''}</header>`);
  const add = `<form class="add-row" data-form="pack-add"><input class="inp" name="name" aria-label="New packing item" placeholder="${ui.packEdit ? 'Add item, or paste lines…' : 'Add item, e.g. Umbrella'}" maxlength="80" autocomplete="off" enterkeyhint="done"><button class="btn primary" type="submit" aria-label="Add item">${icon('plus', 20)}</button></form>`;

  if (ui.packEdit || !items.length) {
    if (!items.length) {
      out.push(`<div class="card welcome"><h2>Your packing list</h2><p class="muted">Things to bring on face-to-face days. Checks reset for every trip.</p>
        <div class="btn-col"><button type="button" class="btn primary" data-act="pack-starter">Use a starter list</button></div></div>${add}`);
      return out.join('');
    }
    out.push(`<div class="pack-edit-top">${add}${items.length >= 6 ? `<div class="search-wrap pack-search-wrap"><span class="search-ico" aria-hidden="true">${icon('search', 18)}</span><input id="pack-search" type="search" class="inp" value="${esc(ui.packQuery || '')}" placeholder="Filter packing items" aria-label="Filter packing items" autocomplete="off" autocapitalize="none" spellcheck="false"><button type="button" id="pack-search-clear" class="icon-btn search-clear" data-act="clear-pack-search" aria-label="Clear filter" ${ui.packQuery ? '' : 'hidden'}>${icon('x', 18)}</button></div>` : ''}</div>`);
    out.push(`<div id="pack-edit-results">${packEditResults(s, ui)}</div>`);
    return out.join('');
  }

  if (!trip) {
    out.push(`<p class="empty">No face-to-face day in the next 3 weeks. Your list is ready when one comes up.</p>`);
    out.push(`<div class="list">${items.map((p) => `<div class="row"><span class="row-main static"><span class="row-title">${esc(p.name)}</span><span class="row-meta">${p.needed ? 'Always' : 'Optional'}${p.courseId && courses.get(p.courseId) ? ' · only with ' + esc(courseLabel(courses.get(p.courseId))) : ''}</span></span></div>`).join('')}</div>`);
    out.push(add);
    return out.join('');
  }
  const p = packFor(s, trip);
  const progress = packProgress(p);
  const tInfo = dayInfo(s, trip);
  const first = tInfo.classes.find((c) => c.mode === 'f2f');
  const leave = first && s.settings.commute > 0 && minutes(first.start) - s.settings.commute >= 0 ? fromMinutes(minutes(first.start) - s.settings.commute) : null;
  const left = Math.max(0, p.total - p.done);
  const hideActive = !!ui.hidePacked && p.done > 0 && !progress.complete;
  out.push(`<div class="card pack-head ${progress.complete ? 'done' : ''}">
    <div class="pack-meta">
      <p class="eyebrow">${esc(relDay(trip, today))} · ${fmtDate(trip, { weekday: false })}</p>
      <span class="pack-left">${progress.complete ? 'Ready' : left > 0 ? `${left} left` : ''}</span>
    </div>
    <h2 role="status">${progress.label}</h2>
    ${first ? `<p class="pack-sub">First class ${fmtTime(first.start)}${leave ? ` · leave by <b>${fmtTime(leave)}</b>` : ''}</p>` : ''}
    <span class="bar big"><i style="width:${progress.width}"></i></span></div>`);
  const item = (x) => {
    const c = x.courseId ? courses.get(x.courseId) : null;
    return `<label class="row pack-item ${x.checked ? 'is-checked' : ''}">
      <input type="checkbox" data-change="check" data-day="${trip}" data-id="${esc(x.id)}" ${x.checked ? 'checked' : ''}>
      <span class="box">${icon('check', 18)}</span>
      <span class="row-main static"><span class="row-title">${esc(x.name)}</span>${c ? `<span class="row-meta">for ${esc(courseLabel(c))}</span>` : ''}</span></label>`;
  };
  if (p.needed.length) {
    out.push(`<div id="pack-hide-bar" class="pack-list-bar" ${p.done > 0 && !progress.complete ? '' : 'hidden'}>
      <span class="muted small">${left} to pack</span>
      <button type="button" id="pack-hide-btn" class="link-btn ${hideActive ? 'accent' : ''}" data-act="pack-hide-packed" aria-pressed="${hideActive}">${hideActive ? `Show packed (${p.done})` : 'Hide packed'}</button>
    </div>`);
    out.push(`<div id="pack-needed-list" class="list ${hideActive ? 'hide-packed' : ''}">${p.needed.map(item).join('')}</div>`);
  } else {
    out.push('<p class="empty">Nothing marked “Always”.</p>');
  }
  out.push(add);
  const optDone = p.optional.filter((x) => x.checked).length;
  const anyChecked = p.done + optDone > 0;
  if (p.optional.length) {
    out.push(`<details class="sec" ${ui.openOptional ? 'open' : ''} data-toggle="optional"><summary><h2>Optional</h2><span id="pack-opt-count" class="count">${optDone ? `${optDone}/${p.optional.length}` : p.optional.length}</span></summary><div class="list">${p.optional.map(item).join('')}</div></details>`);
  }
  out.push(`<div class="btn-row"><button type="button" class="btn ghost" data-act="pack-reset" data-day="${trip}" ${anyChecked ? '' : 'disabled'}>Uncheck all</button></div>`);
  return out.join('');
}

// ---------------- More ----------------

export function moreView(s, ui, ctx) {
  const st = s.settings;
  const sel = (name, value, options) => `<select class="inp" data-change="setting" data-key="${name}">${options.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const out = [];
  out.push(`<header class="hero"><h1>More</h1></header>`);
  const themeIcons = { system: 'monitor', dark: 'moon', light: 'sun' };
  out.push(section('Appearance', `<div class="seg appearance" role="group" aria-label="Appearance">
    ${['system', 'dark', 'light'].map((theme) => `<button type="button" data-act="theme" data-theme="${theme}" aria-pressed="${ctx.theme === theme}">${icon(themeIcons[theme], 16)}<span>${theme[0].toUpperCase() + theme.slice(1)}</span></button>`).join('')}
  </div>`));

  out.push(section('Reminders', `<div class="card group"><div class="form-list">
    <label class="field"><span>Before each class</span>${sel('classAlert', st.classAlert, [['', 'Off'], [5, '5 min'], [10, '10 min'], [15, '15 min'], [30, '30 min'], [60, '1 hour']])}</label>
    <label class="field"><span>Task: day before</span>${sel('taskDayBefore', st.taskDayBefore ? 1 : 0, [[1, 'On'], [0, 'Off']])}</label>
    <label class="field"><span>Task: hours before</span>${sel('taskHoursBefore', st.taskHoursBefore, [['', 'Off'], [1, '1 hour'], [2, '2 hours'], [3, '3 hours'], [6, '6 hours']])}</label>
    <div class="field"><label for="set-pack-time">Pack reminder (night before)</label><div class="time-clear-wrap"><input id="set-pack-time" class="inp" type="time" value="${esc(st.packTime)}" data-change="setting" data-key="packTime">${st.packTime ? `<button type="button" class="icon-btn time-clear" data-act="clear-pack-time" aria-label="Turn off pack reminder">${icon('x', 16)}</button>` : ''}</div></div>
    <label class="field"><span>Leave-home alert (travel time)</span>${sel('commute', st.commute, [[0, 'Off'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [90, '1.5 hours'], [120, '2 hours'], [150, '2.5 hours'], [180, '3 hours']])}</label>
  </div>
  <div class="note">
    <p><b>On this device:</b> ${ctx.notifyState}</p>
    ${ctx.notifyState !== 'on' && ctx.notifySupported ? `<button type="button" class="btn" data-act="notify-enable">${icon('bell', 18)} Turn on notifications</button>` : ''}
    <p class="muted small">App notifications only fire while the app is open. For alerts that always work — even with the app closed — add the calendar below.</p>
  </div></div>`));

  // calendar
  const sub = ctx.calendarUrl;
  out.push(section('Calendar alerts', `<div class="card group"><p class="muted small">Your classes, deadlines, pack and leave-home reminders as a calendar with alarms. Your phone's Calendar app rings them reliably.</p>
    ${sub
      ? `<div class="btn-col"><a class="btn primary" href="${esc(sub.replace(/^https:/, 'webcal:'))}">${icon('cal', 18)} Subscribe (auto-updates)</a>
         <button type="button" class="btn" data-act="copy" data-text="${esc(sub)}">${icon('copy', 18)} Copy calendar link</button></div>
         <details class="help"><summary>iPhone: make the alarms ring</summary><ol><li>Tap <b>Subscribe</b>, then <b>Subscribe</b> again in the popup.</li><li>Before tapping <b>Done</b>/<b>Add</b>, turn <b>Remove Alerts</b> OFF. (Later: Settings → Apps → Calendar → Calendar Accounts → Subscribed Calendars.)</li><li>Done. It refreshes by itself when you change things here.</li></ol></details>`
      : `<p class="small">Turn on <b>Sync</b> below to get a live calendar link that updates itself. Or grab a one-time copy:</p>`}
    <div class="btn-col"><button type="button" class="btn ${sub ? 'ghost' : ''}" data-act="ics">${icon('download', 18)} Download calendar file (.ics)</button></div></div>`));

  // sync
  const sy = ctx.sync;
  out.push(section('Sync between devices', `<div class="card group">${sy.connected
    ? `<p class="sync-status ${sy.error ? 'err' : ''}" tabindex="-1" role="status">${icon('sync', 18)} ${esc(sy.error ? sy.error : sy.busy ? 'Syncing…' : sy.last ? 'Synced ' + sy.last : 'Connected')}</p>
       <p class="muted small">Account: ${esc(sy.owner || '…')}. Your data is saved to a secret GitHub Gist and merged on every device.</p>
       <div class="btn-row"><button type="button" class="btn" data-act="sync-now">Sync now</button><button type="button" class="btn ghost" data-act="sync-off">Disconnect</button></div>`
    : `<p class="muted small">Free, private sync through your GitHub account. Do this once on each device (laptop + iPhone) with the same token.</p>
       <div class="btn-col"><a class="btn" href="https://github.com/settings/tokens/new?scopes=gist&description=ThisFreakingList" target="_blank" rel="noopener noreferrer">Create a token ${icon('external', 16)}</a></div>
       <p class="muted small sync-tip">Only tick <b>gist</b>, set expiry to <b>No expiration</b>, then paste the token below.</p>
       <form class="add-row" data-form="sync-connect"><input class="inp" name="token" type="password" aria-label="GitHub token" placeholder="ghp_… token" autocomplete="off" spellcheck="false"><button class="btn primary" type="submit">Connect</button></form>`}</div>`));

  // data
  const actionRow = (act, ico, label, extra = '') =>
    `<button type="button" class="action-row ${extra}" data-act="${act}"><span class="action-ico">${icon(ico, 18)}</span><span class="action-label">${label}</span><span class="action-chev">${icon('right', 16)}</span></button>`;
  out.push(section('Your data', `<div class="list">
    ${actionRow('brief', 'copy', "Copy today's brief (for AI)")}
    ${actionRow('export', 'download', 'Export backup (.json)')}
    <label class="action-row btn-file"><span class="action-ico">${icon('upload', 18)}</span><span class="action-label">Import backup / seed (.json)</span><span class="action-chev">${icon('right', 16)}</span><input type="file" accept=".json,application/json" data-change="import" class="sr-only"></label>
    ${actionRow('courses', 'book', 'Courses')}
    ${actionRow('term', 'cal', 'Term dates')}
    ${ctx.canInstall ? actionRow('install', 'plus', 'Install app', 'accent-row') : ''}
  </div>
  <div class="btn-col"><button type="button" class="btn ghost danger" data-act="wipe">Erase everything on this device</button></div>`));

  out.push(`<p class="muted small center">ThisFreakingList ${esc(ctx.version)} · Shortcuts: <kbd>/</kbd> add, <kbd>1</kbd>–<kbd>5</kbd> tabs, <kbd>Ctrl+Z</kbd> undo</p>`);
  return out.join('');
}
