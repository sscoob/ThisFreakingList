// Edit forms (bottom sheets).

import { esc, icon, openSheet, confirmSheet, toast, normalizeUrl } from './ui.js';
import { live, upsert, patch, remove, uid, TYPES, normalize } from './store.js';
import { DAYS_FULL, fmtDate, fmtTime, isYmd, isHm, weekday, ymd, addDays } from './time.js';
import { courseLabel, overrideFor } from './engine.js';
import { parseSchedule } from './parse.js';

const field = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`;
const options = (list, value) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join('');
const courseOptions = (s, value, none = 'No course') => options([['', none], ...live(s.courses).map((c) => [c.id, courseLabel(c)])], value);

// ---------------- task ----------------

export function bumpDue(due, action, today = ymd()) {
  if (action === 'clear') return '';
  if (action === 'today') return today;
  if (action === 'tomorrow') return addDays(today, 1);
  return addDays(isYmd(due) ? due : today, action === 'week' ? 7 : 1);
}

export function taskSheet(store, id = null, preset = {}) {
  const s = store.state;
  const t = id ? live(s.tasks).find((x) => x.id === id) : { title: '', type: 'Task', due: null, time: null, endTime: null, room: '', link: '', notes: '', courseId: null, ...preset };
  if (!t) return;
  const actions = [];
  if (id) {
    actions.push({
      label: 'Delete',
      kind: 'ghost danger',
      onClick: () => {
        store.update((d) => remove(d, 'tasks', id), { undo: 'Delete task' });
        toast('Task deleted', { action: 'Undo', onAction: () => store.undo() });
      },
    });
    actions.push({
      label: t.done ? 'Reopen' : 'Done',
      kind: 'ghost',
      onClick: () => {
        if (!store.update((d) => patch(d, 'tasks', id, { done: !t.done, doneAt: t.done ? null : Date.now() }), { undo: 'Toggle task' })) toast('This task was deleted on another device');
      },
    });
  }
  actions.push({
    label: id ? 'Save' : 'Add task',
    kind: 'primary',
    onClick: (data) => {
      const title = data.title.trim();
      if (!title) {
        toast('Give it a title');
        return false;
      }
      if (data.endTime && !data.time) {
        toast('Set a start time first');
        return false;
      }
      if (data.time && !isYmd(data.due)) {
        toast('Pick a due date for this time');
        return false;
      }
      if (data.endTime && data.endTime <= data.time) {
        toast('End time must be after start time');
        return false;
      }
      const rec = {
        id: id || uid(),
        title,
        courseId: data.courseId || null,
        type: TYPES.includes(data.type) ? data.type : 'Task',
        due: isYmd(data.due) ? data.due : null,
        time: isYmd(data.due) && isHm(data.time) ? data.time : null,
        endTime: isYmd(data.due) && isHm(data.time) && isHm(data.endTime) && data.endTime > data.time ? data.endTime : null,
        room: data.room.trim().toUpperCase(),
        link: normalizeUrl(data.link),
        notes: data.notes.trim(),
      };
      if (!id) Object.assign(rec, { done: false, doneAt: null, created: Date.now() });
      if (id && !live(store.state.tasks).some((x) => x.id === id)) {
        toast('This task was deleted on another device');
        return;
      }
      store.update((d) => id ? patch(d, 'tasks', id, rec) : upsert(d, 'tasks', rec), { undo: id ? 'Edit task' : 'Add task' });
    },
  });
  openSheet({
    title: id ? 'Edit task' : 'New task',
    body: `
      ${field('Title', `<input class="inp" name="title" value="${esc(t.title)}" maxlength="200" required autofocus autocomplete="off">`)}
      <div class="grid2">
        ${field('Course', `<select class="inp" name="courseId">${courseOptions(s, t.courseId)}</select>`)}
        ${field('Type', `<select class="inp" name="type">${options(TYPES.map((x) => [x, x]), t.type)}</select>`)}
      </div>
      ${field('Due date', `<input class="inp" type="date" name="due" value="${esc(t.due || '')}">`)}
      <div class="bumps" role="group" aria-label="Change due date">
        ${[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['day', '+1 day'], ['week', '+1 week'], ['clear', 'No date']]
          .map(([action, label]) => `<button type="button" class="chip${action === 'clear' ? ' ghost-chip' : ''}" data-bump="${action}">${label}</button>`).join('')}
      </div>
      <div class="grid2">
        ${field('Time', `<input class="inp" type="time" name="time" value="${esc(t.time || '')}">`)}
        ${field('Ends', `<input class="inp" type="time" name="endTime" value="${esc(t.endTime || '')}">`)}
      </div>
      <div class="grid2">
        ${field('Room', `<input class="inp" name="room" value="${esc(t.room)}" maxlength="40" placeholder="F409" autocomplete="off">`)}
        ${field('Link', `<input class="inp" type="url" name="link" value="${esc(t.link)}" placeholder="https://…" autocomplete="off">`)}
      </div>
      ${field('Notes', `<textarea class="inp" name="notes" rows="3" maxlength="2000">${esc(t.notes)}</textarea>`)}`,
    actions,
    onOpen(form) {
      const due = form.elements.due;
      const time = form.elements.time;
      const endTime = form.elements.endTime;
      const clearBtn = form.querySelector('[data-bump="clear"]');
      const syncClear = () => { if (clearBtn) clearBtn.hidden = !due.value && !time.value && !endTime.value; };
      syncClear();
      for (const inp of [due, time, endTime]) {
        inp.addEventListener('input', syncClear);
        inp.addEventListener('change', syncClear);
      }
      form.querySelector('.bumps').addEventListener('click', (e) => {
        const action = e.target.dataset.bump;
        if (!action) return;
        due.value = bumpDue(due.value, action);
        if (action === 'clear') {
          time.value = '';
          endTime.value = '';
        }
        syncClear();
      });
    },
  });
}

// ---------------- class ----------------

export function classSheet(store, id = null) {
  const s = store.state;
  const k = id ? live(s.classes).find((x) => x.id === id) : { courseId: live(s.courses)[0]?.id || '', day: 1, start: '10:00', end: '12:40', room: '', mode: 'f2f' };
  if (!k) return;
  const hasCourses = live(s.courses).length > 0;
  const actions = [];
  if (id) {
    actions.push({
      label: 'Delete',
      kind: 'ghost danger',
      onClick: () => {
        store.update((d) => remove(d, 'classes', id), { undo: 'Delete class' });
        toast('Class removed', { action: 'Undo', onAction: () => store.undo() });
      },
    });
  }
  actions.push({
    label: id ? 'Save' : 'Add class',
    kind: 'primary',
    onClick: (data) => {
      if (!isHm(data.start) || !isHm(data.end) || data.end <= data.start) {
        toast('End time must be after start time');
        return false;
      }
      let courseId = data.courseId;
      let newCourse = null;
      if (!courseId) {
        toast('Pick a course');
        return false;
      }
      if (courseId === '__new') {
        const nick = (data.newNick || '').trim();
        const code = (data.newCode || '').trim().toUpperCase();
        if (!nick && !code) {
          toast('Name the course');
          return false;
        }
        newCourse = { id: uid(), code, nick: nick || code, name: '', link: normalizeUrl(data.newLink) };
        courseId = newCourse.id;
      }
      if (id && !live(store.state.classes).some((x) => x.id === id)) {
        toast('This class was deleted on another device');
        return;
      }
      const rec = { id: id || uid(), courseId, day: Number(data.day), start: data.start, end: data.end, room: data.room.trim().toUpperCase(), mode: data.mode };
      store.update(
        (d) => {
          if (newCourse) upsert(d, 'courses', newCourse);
          if (id) patch(d, 'classes', id, rec);
          else upsert(d, 'classes', rec);
        },
        { undo: id ? 'Edit class' : 'Add class' }
      );
    },
  });
  openSheet({
    title: id ? 'Edit class' : 'New class',
    body: `
      ${field('Course', `<select class="inp" name="courseId" data-new-course>${hasCourses ? courseOptions(s, k.courseId, 'Pick a course') : ''}<option value="__new" ${!hasCourses ? 'selected' : ''}>+ New course…</option></select>`)}
      <div class="new-course" ${hasCourses ? 'hidden' : ''}>
        <div class="grid2">
          ${field('Nickname', `<input class="inp" name="newNick" placeholder="CProg (LAB)" maxlength="40" autocomplete="off">`)}
          ${field('Code', `<input class="inp" name="newCode" placeholder="CCS0003L" maxlength="20" autocomplete="off">`)}
        </div>
        ${field('Class link (Teams / Zoom / Canvas)', `<input class="inp" type="url" name="newLink" placeholder="https://…" autocomplete="off">`)}
      </div>
      <div class="grid3">
        ${field('Day', `<select class="inp" name="day">${options(DAYS_FULL.map((d, i) => [i, d]), k.day)}</select>`)}
        ${field('Start', `<input class="inp" type="time" name="start" value="${esc(k.start)}" required>`)}
        ${field('End', `<input class="inp" type="time" name="end" value="${esc(k.end)}" required>`)}
      </div>
      <div class="grid2">
        ${field('Mode', `<select class="inp" name="mode">${options([['f2f', 'Face-to-face'], ['online', 'Online (live)'], ['async', 'Async']], k.mode)}</select>`)}
        ${field('Room', `<input class="inp" name="room" value="${esc(k.room)}" maxlength="40" placeholder="F1203" autocomplete="off">`)}
      </div>`,
    actions,
    onOpen(form) {
      const sel = form.querySelector('[data-new-course]');
      const box = form.querySelector('.new-course');
      sel.addEventListener('change', () => (box.hidden = sel.value !== '__new'));
    },
  });
}

// ---------------- courses ----------------

export function coursesSheet(store) {
  const s = store.state;
  const list = live(s.courses).sort((a, b) => courseLabel(a).localeCompare(courseLabel(b)));
  openSheet({
    title: 'Courses',
    body: list.length
      ? `<div class="list">${list
          .map((c) => `<button type="button" class="row-main course-row" data-course="${esc(c.id)}"><span class="row-title">${esc(courseLabel(c))}</span><span class="row-meta">${esc([c.code, c.name].filter(Boolean).join(' · ') || 'No code')}${c.link ? ' · has link' : ''}</span></button>`)
          .join('')}</div>`
      : '<p class="empty">No courses yet. They are created when you add or paste classes.</p>',
    actions: [{ label: 'New course', kind: 'ghost', onClick: () => { courseSheet(store, null); } }, { label: 'Done', kind: 'primary' }],
    onOpen(form, close) {
      form.addEventListener('click', (e) => {
        const b = e.target.closest('[data-course]');
        if (b) {
          close();
          courseSheet(store, b.dataset.course);
        }
      });
    },
  });
}

export function courseSheet(store, id) {
  const s = store.state;
  const c = id ? live(s.courses).find((x) => x.id === id) : { code: '', nick: '', name: '', link: '' };
  if (!c) return;
  const actions = [];
  if (id) {
    actions.push({
      label: 'Delete',
      kind: 'ghost danger',
      onClick: async () => {
        const cur = store.state;
        const n = live(cur.classes).filter((k) => k.courseId === id).length;
        const ok = await confirmSheet('Delete course?', `This also removes its ${n} weekly class slot${n === 1 ? '' : 's'}. Tasks stay, without a course.`, 'Delete');
        if (!ok) return false;
        store.update(
          (d) => {
            remove(d, 'courses', id);
            for (const k of live(d.classes)) if (k.courseId === id) remove(d, 'classes', k.id);
            // packing items limited to this course go back to "every F2F day"
            for (const p of live(d.pack)) if (p.courseId === id) patch(d, 'pack', p.id, { courseId: null });
          },
          { undo: 'Delete course' }
        );
        toast('Course deleted', { action: 'Undo', onAction: () => store.undo() });
      },
    });
  }
  actions.push({
    label: 'Save',
    kind: 'primary',
    onClick: (data) => {
      const nick = data.nick.trim();
      const code = data.code.trim().toUpperCase();
      if (!nick && !code) {
        toast('Add a nickname or code');
        return false;
      }
      if (id && !live(store.state.courses).some((x) => x.id === id)) {
        toast('This course was deleted on another device');
        return;
      }
      const rec = { id: id || uid(), nick: nick || code, code, name: data.name.trim(), link: normalizeUrl(data.link) };
      store.update((d) => (id ? patch(d, 'courses', id, rec) : upsert(d, 'courses', rec)), { undo: 'Edit course' });
    },
  });
  openSheet({
    title: id ? 'Edit course' : 'New course',
    body: `
      <div class="grid2">
        ${field('Nickname', `<input class="inp" name="nick" value="${esc(c.nick)}" maxlength="40" placeholder="CProg (LEC)" autofocus autocomplete="off">`)}
        ${field('Code', `<input class="inp" name="code" value="${esc(c.code)}" maxlength="20" placeholder="CCS0003" autocomplete="off">`)}
      </div>
      ${field('Full name', `<input class="inp" name="name" value="${esc(c.name)}" maxlength="120" autocomplete="off">`)}
      ${field('Class link (Teams / Zoom / Canvas)', `<input class="inp" type="url" name="link" value="${esc(c.link)}" placeholder="https://…" autocomplete="off">`)}
      <p class="muted small">Quick-add recognizes the nickname and code, e.g. “${esc((c.nick || 'cprog').replace(/\(.*?\)/g, '').trim().toLowerCase() || 'cprog')} quiz fri”.</p>`,
    actions,
  });
}

// ---------------- term ----------------

export function termSheet(store) {
  const st = store.state.settings;
  openSheet({
    title: 'Term dates',
    body: `
      ${field('Term name', `<input class="inp" name="termName" value="${esc(st.termName)}" maxlength="60" placeholder="2T SY26-27" autocomplete="off">`)}
      <div class="grid2">
        ${field('First day', `<input class="inp" type="date" name="termStart" value="${esc(st.termStart)}">`)}
        ${field('Last day', `<input class="inp" type="date" name="termEnd" value="${esc(st.termEnd)}">`)}
      </div>
      <p class="muted small">Week 1 is the Sun–Sat week with the first day. No classes are shown or reminded outside these dates.</p>`,
    actions: [
      {
        label: 'Save',
        kind: 'primary',
        onClick: (data) => {
          const start = isYmd(data.termStart) ? data.termStart : '';
          const end = isYmd(data.termEnd) ? data.termEnd : '';
          if (start && end && end < start) {
            toast('Last day is before the first day');
            return false;
          }
          store.update((d) => Object.assign(d.settings, { termName: data.termName.trim(), termStart: start, termEnd: end }), { undo: 'Edit term' });
        },
      },
    ],
  });
}

// ---------------- day override ----------------

export function daySheet(store, day) {
  const ov = overrideFor(store.state, day);
  const set = (mode, note = '') =>
    store.update((d) => {
      if (!mode) remove(d, 'overrides', day);
      else upsert(d, 'overrides', { id: day, mode, note });
    }, { undo: 'Change day' });
  openSheet({
    title: `${DAYS_FULL[weekday(day)]}, ${fmtDate(day, { weekday: false })}`,
    body: `
      <div class="radio-list">
        ${[['', 'Normal schedule'], ['off', 'No classes (holiday / suspended)'], ['online', 'All classes online'], ['f2f', 'All live classes face-to-face']]
          .map(([v, l]) => `<label class="radio"><input type="radio" name="mode" value="${v}" ${(ov?.mode || '') === v ? 'checked' : ''}><span>${l}</span></label>`)
          .join('')}
      </div>
      ${field('Note (optional)', `<input class="inp" name="note" value="${esc(ov?.note || '')}" maxlength="120" placeholder="Typhoon, holiday…" autocomplete="off">`)}
      <p class="muted small">Tip: type “no classes tomorrow” in the add bar to do this faster.</p>`,
    actions: [
      { label: '+ Task', kind: 'ghost', onClick: () => { setTimeout(() => taskSheet(store, null, { due: day }), 0); } },
      { label: 'Save', kind: 'primary', onClick: (data) => set(data.mode || null, data.note.trim()) },
    ],
  });
}

// ---------------- paste schedule ----------------

export function pasteSheet(store) {
  let parsed = null;
  openSheet({
    title: 'Paste your schedule',
    body: `
      <p class="muted small">Paste lines from your registration form, portal, or old notes. One class per line, with a day and a time range. Lines with just a day name set the day for the lines under them.</p>
      <textarea class="inp mono" name="text" rows="8" placeholder="CCS0007 Data Structures  MTH 10:00AM-12:40PM F1203&#10;NSTP1  Sat 1:00-2:50PM Online&#10;&#10;Tuesday&#10;GED0011 STS 1:00 PM – 2:50 PM async" autofocus></textarea>
      <div class="paste-preview"></div>`,
    actions: [
      {
        label: 'Import',
        kind: 'primary',
        onClick: (data, form) => {
          parsed = parseSchedule(data.text, { courses: live(store.state.courses) });
          if (!parsed.rows.length) {
            toast('Nothing to import yet — check the preview');
            return false;
          }
          const n = importRows(store, parsed.rows);
          toast(`Imported ${n.classes} class${n.classes === 1 ? '' : 'es'}${n.courses ? `, ${n.courses} new course${n.courses === 1 ? '' : 's'}` : ''}${n.skipped ? ` (${n.skipped} already there)` : ''}`, {
            action: 'Undo',
            onAction: () => store.undo(),
          });
        },
      },
    ],
    onOpen(form) {
      const ta = form.querySelector('textarea');
      const out = form.querySelector('.paste-preview');
      const render = () => {
        parsed = parseSchedule(ta.value, { courses: live(store.state.courses) });
        if (!ta.value.trim()) {
          out.innerHTML = '';
          return;
        }
        out.innerHTML = `
          ${parsed.rows.length ? `<p class="small"><b>${parsed.rows.length}</b> class slot${parsed.rows.length === 1 ? '' : 's'} found:</p><div class="list compact">${parsed.rows
            .map((r) => `<div class="row"><span class="row-main static"><span class="row-title">${esc(r.name || r.code)}${r.code && r.name !== r.code ? ` <small>${esc(r.code)}</small>` : ''}</span><span class="row-meta">${DAYS_FULL[r.day]} · ${fmtTime(r.start)}–${fmtTime(r.end)} · ${r.mode === 'f2f' ? esc(r.room || 'F2F') : r.mode}${r.courseId ? '' : ' · <b>new course</b>'}</span></span></div>`)
            .join('')}</div>` : ''}
          ${parsed.errors.length ? `<p class="small warn">Skipped ${parsed.errors.length} line${parsed.errors.length === 1 ? '' : 's'}:</p><ul class="small warn">${parsed.errors.map((e) => `<li>Line ${e.line}: ${esc(e.reason)} — <i>${esc(e.text.slice(0, 60))}</i></li>`).join('')}</ul>` : ''}`;
      };
      let timer;
      ta.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(render, 150);
      });
    },
  });
}

export function importRows(store, rows) {
  const counts = { classes: 0, courses: 0, skipped: 0 };
  store.update(
    (d) => {
      const byKey = new Map();
      for (const c of live(d.courses)) {
        if (c.code) byKey.set('code:' + c.code, c.id);
        byKey.set('name:' + courseLabel(c).toLowerCase(), c.id);
      }
      for (const r of rows) {
        let courseId = r.courseId || (r.code && byKey.get('code:' + r.code)) || byKey.get('name:' + (r.name || '').toLowerCase());
        if (!courseId) {
          courseId = uid();
          upsert(d, 'courses', { id: courseId, code: r.code, nick: r.name || r.code, name: '', link: r.link || '' });
          if (r.code) byKey.set('code:' + r.code, courseId);
          byKey.set('name:' + (r.name || r.code).toLowerCase(), courseId);
          counts.courses++;
        } else if (r.link) {
          const c = d.courses.find((x) => x.id === courseId);
          if (c && !c.link) c.link = r.link;
        }
        const dup = live(d.classes).some((k) => k.courseId === courseId && k.day === r.day && k.start === r.start);
        if (dup) {
          counts.skipped++;
          continue;
        }
        upsert(d, 'classes', { id: uid(), courseId, day: r.day, start: r.start, end: r.end, room: r.room, mode: r.mode });
        counts.classes++;
      }
    },
    { undo: 'Import schedule' }
  );
  return counts;
}

// ---------------- import file ----------------

export function importSheet(store, text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    toast('That file is not valid JSON');
    return;
  }
  const incoming = normalize(raw);
  const n = (k) => live(incoming[k]).length;
  openSheet({
    title: 'Import',
    body: `<p>Found <b>${n('courses')}</b> courses, <b>${n('classes')}</b> class slots, <b>${n('tasks')}</b> tasks, <b>${n('pack')}</b> packing items.</p>
      <p class="muted small"><b>Add</b> keeps what you have and adds these. <b>Replace</b> wipes this device first.</p>`,
    actions: [
      {
        label: 'Replace',
        kind: 'ghost danger',
        onClick: async () => {
          const ok = await confirmSheet('Replace everything?', 'All data on this device is replaced by the file. Export a backup first if unsure.', 'Replace');
          if (!ok) return false;
          store.update((d) => {
            for (const k of Object.keys(incoming)) d[k] = structuredClone(incoming[k]);
          }, { undo: 'Import' });
          toast('Imported', { action: 'Undo', onAction: () => store.undo() });
        },
      },
      {
        label: 'Add',
        kind: 'primary',
        onClick: () => {
          store.update((d) => {
            for (const k of ['courses', 'classes', 'tasks', 'pack', 'overrides']) {
              for (const it of live(incoming[k])) if (!d[k].some((x) => x.id === it.id && !x.deleted)) upsert(d, k, it);
            }
            const st = incoming.settings;
            if (st.termStart && !d.settings.termStart) Object.assign(d.settings, { termName: st.termName, termStart: st.termStart, termEnd: st.termEnd });
          }, { undo: 'Import' });
          toast('Added', { action: 'Undo', onAction: () => store.undo() });
        },
      },
    ],
  });
}

// ---------------- pack item ----------------

export function packItemSheet(store, id) {
  const s = store.state;
  const sorted = () => live(store.state.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const items = sorted();
  const item = items.find((x) => x.id === id);
  if (!item) return;
  const courses = live(s.courses).sort((a, b) => courseLabel(a).localeCompare(courseLabel(b)));
  const activeCourse = item.courseId && courses.some((c) => c.id === item.courseId) ? item.courseId : '';
  const idx = items.findIndex((x) => x.id === id);

  openSheet({
    title: 'Edit packing item',
    body: `
      ${field('Item name', `<input class="inp" name="name" value="${esc(item.name)}" maxlength="80" required autofocus autocomplete="off">`)}
      <input type="hidden" name="needed" value="${item.needed ? '1' : '0'}">
      <div class="field">
        <span>Priority</span>
        <div class="seg pack-seg" role="group" aria-label="Priority">
          <button type="button" data-pick-needed="1" aria-pressed="${item.needed}">Always</button>
          <button type="button" data-pick-needed="0" aria-pressed="${!item.needed}">Optional</button>
        </div>
      </div>
      <input type="hidden" name="courseId" value="${esc(activeCourse)}">
      <div class="field">
        <span>When to pack</span>
        ${courses.length
          ? `<div class="chips" role="group" aria-label="When to pack">
              <button type="button" class="chip ${!activeCourse ? 'on' : ''}" aria-pressed="${!activeCourse}" data-pick-course="">Every F2F day</button>
              ${courses.map((c) => `<button type="button" class="chip ${activeCourse === c.id ? 'on' : ''}" aria-pressed="${activeCourse === c.id}" data-pick-course="${esc(c.id)}">Only ${esc(courseLabel(c))}</button>`).join('')}
            </div>`
          : '<p class="muted small">Every face-to-face day. Add courses in Week to link items to a specific class.</p>'}
      </div>
      ${items.length > 1
        ? `<div class="field">
            <span>Order · <b id="pack-pos">${idx + 1}</b> of ${items.length}</span>
            <div class="bumps pack-order-btns" role="group" aria-label="Change item order">
              <button type="button" class="chip" data-pack-pos="top" ${idx === 0 ? 'disabled' : ''}>Top</button>
              <button type="button" class="chip" data-pack-pos="up" ${idx === 0 ? 'disabled' : ''}>${icon('up', 16)} Up</button>
              <button type="button" class="chip" data-pack-pos="down" ${idx === items.length - 1 ? 'disabled' : ''}>${icon('down', 16)} Down</button>
              <button type="button" class="chip" data-pack-pos="bottom" ${idx === items.length - 1 ? 'disabled' : ''}>Bottom</button>
            </div>
          </div>`
        : ''}`,
    actions: [
      {
        label: 'Delete',
        kind: 'ghost danger',
        onClick: () => {
          const cur = live(store.state.pack).find((x) => x.id === id);
          store.update((d) => remove(d, 'pack', id), { undo: 'Delete item' });
          toast(`Removed ${cur?.name || 'item'}`, { action: 'Undo', onAction: () => store.undo() });
        },
      },
      {
        label: 'Save',
        kind: 'primary',
        onClick: (data) => {
          const name = (data.name || '').trim();
          if (!name) {
            toast('Give the item a name');
            return false;
          }
          if (!live(store.state.pack).some((x) => x.id === id)) {
            toast('This item was deleted on another device');
            return;
          }
          store.update(
            (d) => patch(d, 'pack', id, { name, needed: data.needed === '1', courseId: data.courseId || null }),
            { undo: 'Edit item' }
          );
        },
      },
    ],
    onOpen(form) {
      const neededInp = form.elements.needed;
      const courseInp = form.elements.courseId;
      form.addEventListener('click', (e) => {
        const nb = e.target.closest('[data-pick-needed]');
        if (nb) {
          neededInp.value = nb.dataset.pickNeeded;
          for (const b of form.querySelectorAll('[data-pick-needed]')) {
            b.setAttribute('aria-pressed', String(b === nb));
          }
          return;
        }
        const cb = e.target.closest('[data-pick-course]');
        if (cb) {
          courseInp.value = cb.dataset.pickCourse;
          for (const b of form.querySelectorAll('[data-pick-course]')) {
            const on = b === cb;
            b.classList.toggle('on', on);
            b.setAttribute('aria-pressed', String(on));
          }
          return;
        }
        const pb = e.target.closest('[data-pack-pos]');
        if (pb) {
          const list = sorted();
          const curIdx = list.findIndex((x) => x.id === id);
          if (curIdx < 0) return;
          const act = pb.dataset.packPos;
          let targetIdx = curIdx;
          if (act === 'top') targetIdx = 0;
          else if (act === 'up') targetIdx = Math.max(0, curIdx - 1);
          else if (act === 'down') targetIdx = Math.min(list.length - 1, curIdx + 1);
          else if (act === 'bottom') targetIdx = list.length - 1;
          if (targetIdx === curIdx) return;
          const [moved] = list.splice(curIdx, 1);
          list.splice(targetIdx, 0, moved);
          store.update((d) => list.forEach((it, k) => { if (it.order !== k) patch(d, 'pack', it.id, { order: k }); }), { undo: 'Reorder pack' });
          const posEl = form.querySelector('#pack-pos');
          if (posEl) posEl.textContent = String(targetIdx + 1);
          const atTop = targetIdx === 0;
          const atBottom = targetIdx === list.length - 1;
          for (const b of form.querySelectorAll('[data-pack-pos="top"], [data-pack-pos="up"]')) b.disabled = atTop;
          for (const b of form.querySelectorAll('[data-pack-pos="down"], [data-pack-pos="bottom"]')) b.disabled = atBottom;
        }
      });
    },
  });
}
