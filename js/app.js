// ThisFreakingList — app controller.

import { createStore, upsert, patch, remove, uid, live, starterPack } from './store.js';
import { parseQuick } from './parse.js';
import { todayView, tasksView, taskResults, weekView, packView, packProgress, moreView } from './views.js';
import { taskSheet, classSheet, coursesSheet, termSheet, daySheet, pasteSheet, importSheet } from './sheets.js';
import { esc, icon, toast, confirmSheet, saveFile, copyText, isTouch, resolveTheme } from './ui.js';
import { courseMap, courseLabel, briefMarkdown, packFor, packTripDay, taskStatus, searchTasks } from './engine.js';
import { fmtDate, fmtTime, relDay, ymd, diffDays, hm } from './time.js';
import { startReminders, notifyState, notifySupported, requestNotify } from './notify.js';
import { createSync, calendarText } from './syncctl.js';

export const VERSION = '1.6.0';
const UI_KEY = 'tfl.ui';
const TABS = ['today', 'tasks', 'week', 'pack', 'more'];

const store = createStore();
const ui = { tab: 'today', taskSeg: 'active', courseFilter: null, weekOffset: 0, packEdit: false, openOptional: false, showInstall: false };
try {
  Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY) || '{}'));
} catch {
  /* ignore */
}
ui.weekOffset = 0;
ui.packEdit = false;
ui.query = '';
if (!['dark', 'light'].includes(ui.theme)) ui.theme = 'system';
const systemLight = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const theme = resolveTheme(ui.theme, systemLight.matches);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#ffffff' : '#000000';
}
applyTheme();
systemLight.addEventListener('change', applyTheme);
const tabParam = new URLSearchParams(location.search).get('tab');
if (TABS.includes(tabParam)) ui.tab = tabParam;
if (!TABS.includes(ui.tab)) ui.tab = 'today';

let installEvent = null;
let syncStatus = { connected: false };
const sync = createSync(store, (st) => {
  syncStatus = st;
  if (ui.tab === 'more' || ui.tab === 'today') render();
});
syncStatus = sync.status();

const $view = document.getElementById('view');
const $quick = document.getElementById('quick');
const $q = document.getElementById('q');
const $qclear = document.getElementById('q-clear');
const $qprev = document.getElementById('qprev');

function saveUi() {
  try {
    const { tab, taskSeg, courseFilter, openOptional, dismissedInstall, theme } = ui;
    localStorage.setItem(UI_KEY, JSON.stringify({ tab, taskSeg, courseFilter, openOptional, dismissedInstall, theme }));
  } catch {
    /* ignore */
  }
}

function agoText(ms) {
  if (!ms) return '';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

// ---------------- render ----------------

let lastRender = { target: null, html: '' };
let weekObserver = null;

function syncWeekScrollSpy() {
  weekObserver?.disconnect();
  weekObserver = null;
  if (ui.tab !== 'week' || !('IntersectionObserver' in window)) return;
  const days = [...$view.querySelectorAll('.day[data-day]')];
  const pills = new Map([...$view.querySelectorAll('.week-strip .day-pill')].map((p) => [p.dataset.day, p]));
  if (!days.length || !pills.size) return;
  const visible = new Set();
  const mark = () => {
    for (const p of pills.values()) p.classList.remove('is-picked');
    if (window.scrollY <= 60) return;
    const first = days.find((d) => visible.has(d));
    if (first) pills.get(first.dataset.day)?.classList.add('is-picked');
  };
  weekObserver = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target);
        else visible.delete(e.target);
      }
      mark();
    },
    { rootMargin: '-90px 0px -65% 0px', threshold: 0 }
  );
  for (const d of days) weekObserver.observe(d);
}

function updateTabBadges(s, now = new Date()) {
  const hasOverdue = live(s.tasks).some((t) => !t.done && taskStatus(t, now) === 'overdue');
  const today = ymd(now);
  const trip = packTripDay(s, now);
  let hasUnpacked = false;
  if (trip && diffDays(today, trip) <= 1) {
    const p = packFor(s, trip);
    hasUnpacked = p.total > 0 && p.done < p.total;
  }
  document.querySelector('.tabbar [data-tab="tasks"]')?.classList.toggle('has-dot', hasOverdue);
  document.querySelector('.tabbar [data-tab="pack"]')?.classList.toggle('has-dot', hasUnpacked);
}

function render() {
  const s = store.state;
  const now = new Date();
  const scroll = window.scrollY;
  const sameTab = $view.dataset.tab === ui.tab;
  let target = $view;
  let html;
  switch (ui.tab) {
    case 'tasks':
      // Leave the search input mounted, including during a sync or a clock tick.
      if (!s.tasks.some((t) => !t.deleted)) ui.query = '';
      else if (sameTab && $view.querySelector('#task-search')) target = $view.querySelector('#task-results');
      html = target === $view ? tasksView(s, ui, now) : taskResults(s, ui, now);
      break;
    case 'week':
      html = weekView(s, ui, now);
      break;
    case 'pack':
      html = packView(s, ui, now);
      break;
    case 'more':
      html = moreView(s, ui, {
        version: VERSION,
        theme: ui.theme,
        notifyState: notifyState(),
        notifySupported: notifySupported(),
        calendarUrl: sync.calendarUrl(),
        canInstall: !!installEvent,
        sync: { ...syncStatus, last: agoText(syncStatus.lastAt) },
      });
      break;
    default:
      html = todayView(s, ui, now, { ...syncStatus, offline: !navigator.onLine });
  }
  if (sameTab && lastRender.target === target && lastRender.html === html) {
    updateTabBadges(s, now);
    return;
  }
  lastRender = { target, html };
  // background re-renders (sync, timer) must not eat what you're typing or move focus
  const keyOf = (el) => {
    const form = el.closest('form[data-form]');
    if (form) return `form:${form.dataset.form}:${el.name}`;
    if (el.dataset.change || el.dataset.act) return JSON.stringify(el.dataset);
    return null;
  };
  const typed = new Map();
  const focused = document.activeElement;
  const active = sameTab && target.contains(focused) ? keyOf(focused) : null;
  if (sameTab) {
    for (const el of target.querySelectorAll('form[data-form] input')) if (el.value) typed.set(keyOf(el), el.value);
    if (active && focused.matches('[data-change="pack-name"]')) typed.set(active, focused.value);
  }
  let selection = null;
  if (active) {
    try {
      if (focused.selectionStart != null) selection = [focused.selectionStart, focused.selectionEnd];
    } catch {
      /* date/time/checkbox inputs don't expose selectionStart */
    }
  }
  target.innerHTML = html;
  $view.dataset.tab = ui.tab;
  if (!sameTab && target === $view) {
    $view.classList.remove('tab-enter');
    void $view.offsetWidth;
    $view.classList.add('tab-enter');
  }
  syncWeekScrollSpy();
  if (typed.size || active) {
    for (const el of target.querySelectorAll('input, select, button')) {
      const k = keyOf(el);
      if (k && typed.has(k)) el.value = typed.get(k);
      if (k && k === active) {
        el.focus({ preventScroll: true });
        if (selection) {
          try {
            el.setSelectionRange(...selection);
          } catch {
            /* ignore unsupported input types */
          }
        }
      }
    }
  }
  if (sameTab) window.scrollTo(0, scroll);
  for (const b of document.querySelectorAll('.tabbar [data-tab]')) {
    b.classList.toggle('on', b.dataset.tab === ui.tab);
    b.setAttribute('aria-current', b.dataset.tab === ui.tab ? 'page' : 'false');
  }
  updateTabBadges(s, now);
  document.body.dataset.tab = ui.tab;
  $quick.hidden = !(ui.tab === 'today' || ui.tab === 'tasks');
  document.title = ui.tab === 'today' ? 'ThisFreakingList' : `${ui.tab[0].toUpperCase() + ui.tab.slice(1)} · ThisFreakingList`;
}

function go(tab) {
  if (!TABS.includes(tab)) return;
  const changed = ui.tab !== tab;
  if (!changed) {
    if (tab === 'week' && ui.weekOffset !== 0) {
      ui.weekOffset = 0;
      render();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  document.getElementById('toast').classList.remove('show');
  ui.tab = tab;
  saveUi();
  render();
  window.scrollTo(0, 0);
}

store.subscribe((_, meta) => {
  if (meta?.quiet) lastRender = { target: null, html: '' };
  else render();
  if (meta?.local) sync.soon();
});

// ---------------- actions ----------------

/** Tiny haptic tick (Android); browsers block it without a real tap, so check first. */
function buzz(ms) {
  if (navigator.vibrate && navigator.userActivation?.isActive) navigator.vibrate(ms);
}

function toggleTask(id) {
  const t = live(store.state.tasks).find((x) => x.id === id);
  if (!t) return;
  const done = !t.done;
  store.update((d) => patch(d, 'tasks', id, { done, doneAt: done ? Date.now() : null }), { undo: done ? 'Complete' : 'Reopen' });
  if (done) buzz(15);
  toast(done ? `Done: ${t.title}` : `Back to active: ${t.title}`, { action: 'Undo', onAction: () => store.undo() });
}

const actions = {
  go: (el) => go(el.dataset.tab),
  'toggle-task': (el) => toggleTask(el.dataset.id),
  'edit-task': (el) => taskSheet(store, el.dataset.id),
  'new-task': () => taskSheet(store, null, ui.tab === 'tasks' && ui.courseFilter ? { courseId: ui.courseFilter } : {}),
  'reschedule-overdue': () => {
    const now = new Date();
    const today = ymd(now);
    const nowHm = hm(now);
    const s = store.state;
    const courses = courseMap(s);
    const visible = searchTasks(live(s.tasks), courses, ui.tab === 'tasks' ? ui.query : '');
    const overdue = visible.filter((t) => !t.done && (!ui.courseFilter || ui.tab !== 'tasks' || t.courseId === ui.courseFilter) && taskStatus(t, now) === 'overdue');
    if (!overdue.length) return;
    store.update((d) => {
      for (const t of overdue) {
        const dropTime = !!t.time && t.time <= nowHm;
        patch(d, 'tasks', t.id, dropTime ? { due: today, time: null, endTime: null } : { due: today });
      }
    }, { undo: 'Move overdue' });
    toast(`Moved ${overdue.length} overdue task${overdue.length === 1 ? '' : 's'} to today`, { action: 'Undo', onAction: () => store.undo() });
  },
  'edit-class': (el) => classSheet(store, el.dataset.id),
  'new-class': () => classSheet(store),
  'paste-schedule': () => pasteSheet(store),
  courses: () => coursesSheet(store),
  term: () => termSheet(store),
  'day-menu': (el) => daySheet(store, el.dataset.day),
  seg: (el) => {
    if (ui.taskSeg !== el.dataset.seg) ui.courseFilter = null;
    ui.taskSeg = el.dataset.seg;
    saveUi();
    render();
  },
  theme: (el) => {
    ui.theme = el.dataset.theme;
    saveUi();
    applyTheme();
    for (const b of $view.querySelectorAll('[data-act="theme"]')) b.setAttribute('aria-pressed', String(b === el));
  },
  'show-sync': () => {
    go('more');
    const status = $view.querySelector('.sync-status');
    status?.focus({ preventScroll: true });
    status?.scrollIntoView({ block: 'center' });
  },
  filter: (el) => {
    ui.courseFilter = el.dataset.id || null;
    saveUi();
    render();
  },
  'clear-search': () => {
    ui.query = '';
    const box = $view.querySelector('#task-search');
    const clear = $view.querySelector('#task-search-clear');
    const results = $view.querySelector('#task-results');
    if (box) box.value = '';
    if (clear) clear.hidden = true;
    if (results) {
      const html = taskResults(store.state, ui, new Date());
      results.innerHTML = html;
      lastRender = { target: results, html };
    }
    box?.focus({ preventScroll: true });
  },
  week: (el) => {
    const d = Number(el.dataset.d);
    ui.weekOffset = d === 0 ? 0 : ui.weekOffset + d;
    render();
  },
  'jump-day': (el) => {
    for (const pill of $view.querySelectorAll('.week-strip .day-pill.is-picked')) pill.classList.remove('is-picked');
    el.classList.add('is-picked');
    const target = $view.querySelector(`.day[data-day="${el.dataset.day}"]`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  'pack-edit': () => {
    ui.packEdit = !ui.packEdit;
    render();
  },
  'pack-starter': () => {
    store.update((d) => {
      for (const p of starterPack()) upsert(d, 'pack', p);
    }, { undo: 'Starter list' });
    ui.packEdit = true;
    render();
    toast('Starter list added — edit it to match your stuff', { action: 'Undo', onAction: () => store.undo() });
  },
  'pack-del': (el) => {
    const p = live(store.state.pack).find((x) => x.id === el.dataset.id);
    store.update((d) => remove(d, 'pack', el.dataset.id), { undo: 'Delete item' });
    toast(`Removed ${p?.name || 'item'}`, { action: 'Undo', onAction: () => store.undo() });
  },
  'pack-move': (el) => {
    const items = live(store.state.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const i = items.findIndex((x) => x.id === el.dataset.id);
    const j = i + Number(el.dataset.d);
    if (i < 0 || j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j], items[i]];
    store.update((d) => items.forEach((it, k) => { if (it.order !== k) patch(d, 'pack', it.id, { order: k }); }));
  },
  'pack-reset': async (el) => {
    const day = el.dataset.day;
    const changed = store.update((d) => {
      for (const c of live(d.checks)) if (c.id.startsWith(day + '|') && c.on) patch(d, 'checks', c.id, { on: false });
    }, { undo: 'Uncheck all' });
    if (changed) toast('All unchecked', { action: 'Undo', onAction: () => store.undo() });
  },
  'dismiss-install': () => {
    ui.dismissedInstall = true;
    ui.showInstall = false;
    saveUi();
    render();
  },
  install: async () => {
    if (!installEvent) return;
    installEvent.prompt();
    await installEvent.userChoice.catch(() => null);
    installEvent = null;
    render();
  },
  'notify-enable': async () => {
    const r = await requestNotify();
    if (r === 'granted') {
      const reg = await navigator.serviceWorker?.getRegistration();
      reg?.showNotification('Notifications are on', { body: 'You will get reminders while the app is open.', icon: 'icons/icon-192.png' });
    } else toast(r === 'unsupported' ? 'Not supported here — on iPhone, install the app first' : 'Notifications were not allowed');
    render();
  },
  copy: async (el) => {
    toast((await copyText(el.dataset.text)) ? 'Copied' : 'Could not copy');
  },
  brief: async () => {
    toast((await copyText(briefMarkdown(store.state))) ? "Today's brief copied — paste it to any AI" : 'Could not copy');
  },
  ics: async () => {
    await saveFile('thisfreakinglist.ics', calendarText(store.state), 'text/calendar');
  },
  export: async () => {
    const name = `thisfreakinglist-backup-${ymd()}.json`;
    await saveFile(name, JSON.stringify(store.state, null, 1), 'application/json');
  },
  'sync-now': () => sync.now(),
  'sync-off': async () => {
    if (await confirmSheet('Disconnect sync?', 'Your data stays on this device and in the gist. You can reconnect any time with a token.', 'Disconnect', 'primary')) {
      sync.disconnect();
      render();
    }
  },
  wipe: async () => {
    if (!(await confirmSheet('Erase everything?', 'Deletes all classes, tasks and lists on this device. If sync is on, deletions sync to your other devices too. Export a backup first if unsure.', 'Erase'))) return;
    store.update((d) => {
      for (const k of ['courses', 'classes', 'tasks', 'pack', 'overrides', 'checks']) for (const it of live(d[k])) remove(d, k, it.id);
    }, { undo: 'Erase' });
    toast('Erased', { action: 'Undo', onAction: () => store.undo() });
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.closest('#sheets')) return;
  const fn = actions[el.dataset.act];
  if (fn) {
    e.preventDefault();
    Promise.resolve(fn(el)).catch((err) => {
      console.error(err);
      toast(err.message || 'Something went wrong');
    });
  }
});

document.querySelector('.tabbar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) go(b.dataset.tab);
});

document.addEventListener('toggle', (e) => {
  if (e.target.matches?.('details[data-toggle="optional"]')) {
    ui.openOptional = e.target.open;
    saveUi();
  }
}, true);

// inputs inside views
$view.addEventListener('focusin', (e) => {
  if (e.target.closest('[data-form="pack-add"]')) document.getElementById('toast').classList.remove('show');
});

$view.addEventListener('input', (e) => {
  if (e.target.id !== 'task-search') return;
  ui.query = e.target.value;
  const clear = $view.querySelector('#task-search-clear');
  if (clear) clear.hidden = !ui.query;
  const results = $view.querySelector('#task-results');
  if (results) {
    const html = taskResults(store.state, ui, new Date());
    results.innerHTML = html;
    lastRender = { target: results, html };
  }
});

$view.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && e.target.id === 'task-search' && ui.query) {
    e.preventDefault();
    actions['clear-search']();
  }
});

$view.addEventListener('change', async (e) => {
  const el = e.target;
  const kind = el.dataset.change;
  if (!kind) return;
  const id = el.dataset.id;
  if (kind === 'check') {
    // Keep the checkbox and bar mounted so focus and check transitions survive.
    store.update((d) => upsert(d, 'checks', { id: `${el.dataset.day}|${id}`, on: el.checked }), { quiet: true });
    const head = $view.querySelector('.pack-head');
    const pack = packFor(store.state, el.dataset.day);
    const progress = packProgress(pack);
    if (head) {
      const wasDone = head.classList.contains('done');
      head.classList.toggle('done', progress.complete);
      head.querySelector('h2').innerHTML = progress.label;
      head.querySelector('.bar i').style.width = progress.width;
      const leftEl = head.querySelector('.pack-left');
      const left = Math.max(0, pack.total - pack.done);
      if (leftEl) leftEl.textContent = progress.complete ? 'Ready' : left > 0 ? `${left} left` : '';
      if (progress.complete && !wasDone) {
        head.classList.remove('celebrate');
        void head.offsetWidth;
        head.classList.add('celebrate');
        buzz([12, 45, 18]);
      } else if (el.checked) {
        buzz(10);
      }
    } else if (el.checked) {
      buzz(10);
    }
    const optDone = pack.optional.filter((x) => x.checked).length;
    const optCount = $view.querySelector('#pack-opt-count');
    if (optCount) optCount.textContent = optDone ? `${optDone}/${pack.optional.length}` : String(pack.optional.length);
    const resetBtn = $view.querySelector('[data-act="pack-reset"]');
    if (resetBtn) resetBtn.disabled = pack.done + optDone === 0;
    lastRender = { target: null, html: '' };
    updateTabBadges(store.state);
  } else if (kind === 'pack-name') {
    const name = el.value.trim();
    // quiet: the input already shows the name; re-rendering here would swallow the click that caused the blur
    if (name) store.update((d) => patch(d, 'pack', id, { name }), { quiet: true });
    else render();
  } else if (kind === 'pack-needed') {
    store.update((d) => patch(d, 'pack', id, { needed: el.value === '1' }));
  } else if (kind === 'pack-course') {
    store.update((d) => patch(d, 'pack', id, { courseId: el.value || null }));
  } else if (kind === 'setting') {
    const key = el.dataset.key;
    let v = el.value;
    if (key === 'classAlert' || key === 'taskHoursBefore') v = v === '' ? null : Number(v);
    else if (key === 'commute') v = Number(v) || 0;
    else if (key === 'taskDayBefore') v = v === '1';
    else if (key === 'packTime') v = /^\d{2}:\d{2}$/.test(v) ? v : '';
    store.update((d) => {
      d.settings[key] = v;
    });
    toast('Saved');
  } else if (kind === 'import') {
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    if (file.size > 5_000_000) return toast('File too big');
    importSheet(store, await file.text());
  }
});

$view.addEventListener('submit', async (e) => {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (form.dataset.form === 'pack-add') {
    const name = (data.name || '').trim();
    if (!name) return;
    const max = Math.max(-1, ...live(store.state.pack).map((p) => p.order));
    form.reset();
    store.update((d) => upsert(d, 'pack', { id: uid(), name, needed: true, courseId: null, order: max + 1 }));
    const input = $view.querySelector('form[data-form="pack-add"] input');
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: 'nearest' });
  } else if (form.dataset.form === 'sync-connect') {
    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Connecting…';
    try {
      const login = await sync.connect(data.token);
      toast(`Synced with GitHub as ${login}`);
    } catch (err) {
      toast(err.message || 'Could not connect');
    } finally {
      render();
    }
  }
});

// ---------------- quick add ----------------

function quickPreview() {
  const text = $q.value.trim();
  $quick.classList.toggle('has-text', !!text);
  if ($qclear) $qclear.hidden = !$q.value;
  if (!text) {
    $qprev.innerHTML = '';
    $qprev.hidden = true;
    return null;
  }
  const s = store.state;
  const p = parseQuick(text, { courses: live(s.courses) });
  const chips = [];
  if (p.kind === 'override') {
    const label = { off: 'No classes', online: 'All online', f2f: 'Face-to-face' }[p.mode];
    chips.push(`<span class="chip on">${esc(label)}</span><span class="chip">${esc(relDay(p.due, ymd()))} · ${esc(fmtDate(p.due))}</span>`);
  } else {
    const c = courseMap(s).get(p.courseId);
    chips.push(`<span class="chip strong">${esc(p.title || '…')}</span>`);
    if (c) chips.push(`<span class="chip">${esc(courseLabel(c))}</span>`);
    if (p.type !== 'Task') chips.push(`<span class="chip">${esc(p.type)}</span>`);
    if (p.due) chips.push(`<span class="chip">${esc(relDay(p.due, ymd()))}${p.time ? ' ' + esc(fmtTime(p.time)) : ''}${p.endTime ? '–' + esc(fmtTime(p.endTime)) : ''}</span>`);
    if (p.room) chips.push(`<span class="chip">Room ${esc(p.room)}</span>`);
    if (p.link) chips.push(`<span class="chip">${icon('link', 14)} link</span>`);
  }
  $qprev.innerHTML = chips.join('');
  $qprev.hidden = false;
  return p;
}

$q.addEventListener('input', () => {
  if ($q.value) document.getElementById('toast').classList.remove('show');
  quickPreview();
});
$qclear?.addEventListener('click', () => {
  $q.value = '';
  quickPreview();
  $q.focus({ preventScroll: true });
});
$q.addEventListener('focus', () => {
  document.body.classList.add('typing');
  document.getElementById('toast').classList.remove('show');
});
// delay so tapping the + button isn't moved away by the layout change mid-tap
$q.addEventListener('blur', () => setTimeout(() => document.activeElement !== $q && document.body.classList.remove('typing'), 250));

$quick.addEventListener('submit', (e) => {
  e.preventDefault();
  const p = quickPreview();
  if (!p) return;
  if (p.kind === 'override') {
    store.update((d) => upsert(d, 'overrides', { id: p.due, mode: p.mode, note: p.title || '' }), { undo: 'Change day' });
    toast(`${fmtDate(p.due)}: ${{ off: 'no classes', online: 'all online', f2f: 'face-to-face' }[p.mode]}`, { action: 'Undo', onAction: () => store.undo() });
  } else {
    if (!p.title) return toast('Type what needs doing');
    const id = uid();
    store.update(
      (d) => upsert(d, 'tasks', { id, title: p.title, courseId: p.courseId, type: p.type, due: p.due, time: p.time, endTime: p.endTime, room: p.room, link: p.link, notes: '', done: false, doneAt: null, created: Date.now() }),
      { undo: 'Add task' }
    );
    toast(`Added: ${p.title}${p.due ? ' · ' + relDay(p.due, ymd()) : ''}`, { action: 'Edit', onAction: () => taskSheet(store, id) });
  }
  $q.value = '';
  quickPreview();
  if (isTouch()) $q.blur();
});

// ---------------- keyboard ----------------

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    if (document.getElementById('sheets').childElementCount) return;
    e.preventDefault();
    const search = ui.tab === 'tasks' ? $view.querySelector('#task-search') : null;
    if (search) {
      search.focus();
      search.select();
    } else {
      if ($quick.hidden) go('today');
      $q.focus();
    }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
  if (typing || document.getElementById('sheets').childElementCount) {
    if (e.key === 'Escape' && document.activeElement === $q) {
      $q.value = '';
      quickPreview();
      $q.blur();
    }
    return;
  }
  if (e.key === '/' || e.key === 'n') {
    e.preventDefault();
    if ($quick.hidden) go('today');
    $q.focus();
  } else if (/^[1-5]$/.test(e.key)) {
    go(TABS[Number(e.key) - 1]);
  }
});

// ---------------- lifecycle ----------------

const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
ui.showInstall = isIos && !standalone && !ui.dismissedInstall;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e;
  if (ui.tab === 'more') render();
});

// Classes start and end on whole minutes. Re-align after suspended phone timers.
function scheduleMinute() {
  setTimeout(() => {
    scheduleMinute();
    if (document.visibilityState === 'visible' && ui.tab !== 'more' && !(ui.tab === 'pack' && ui.packEdit)) render();
  }, 60000 - Date.now() % 60000);
}
scheduleMinute();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    render();
    sync.now();
  }
});
window.addEventListener('online', () => {
  if (ui.tab === 'today' || ui.tab === 'more') render();
  sync.now();
});
window.addEventListener('offline', () => {
  if (ui.tab === 'today' || ui.tab === 'more') render();
  sync.now();
});
setInterval(() => {
  if (document.visibilityState === 'visible') sync.now();
}, 5 * 60000);

// storage: ask the browser not to evict our data
navigator.storage?.persist?.().catch(() => {});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('sw failed', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('App updated', { action: 'Reload', onAction: () => location.reload(), ms: 15000 });
  });
}

// other tabs/windows of the app on this device
window.addEventListener('storage', (e) => {
  if (e.key === 'tfl.v1' && e.newValue) {
    try {
      store.replace(JSON.parse(e.newValue), { save: false });
    } catch {
      /* ignore */
    }
  }
});

// Keep quick-add above the virtual keyboard on mobile Safari / Chrome.
if (window.visualViewport) {
  const syncKb = () => {
    const vv = window.visualViewport;
    const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--kb', `${inset}px`);
  };
  window.visualViewport.addEventListener('resize', syncKb);
  window.visualViewport.addEventListener('scroll', syncKb);
}

// Horizontal swipe on Week tab jumps to previous / next week.
let swipeStart = null;
$view.addEventListener('touchstart', (e) => {
  if (ui.tab !== 'week' || e.touches.length !== 1 || document.getElementById('sheets').childElementCount) return;
  if (e.target.closest('input, textarea, select, .chips')) return;
  swipeStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
$view.addEventListener('touchend', (e) => {
  if (!swipeStart || ui.tab !== 'week' || !e.changedTouches.length) return;
  const dx = e.changedTouches[0].clientX - swipeStart.x;
  const dy = e.changedTouches[0].clientY - swipeStart.y;
  swipeStart = null;
  if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.8) {
    ui.weekOffset += dx < 0 ? 1 : -1;
    render();
  }
}, { passive: true });
$view.addEventListener('touchcancel', () => { swipeStart = null; }, { passive: true });

render();
startReminders(() => store.state);
sync.now();
