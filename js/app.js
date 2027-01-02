// ThisFreakingList — app controller.

import { createStore, upsert, patch, remove, uid, live, starterPack } from './store.js';
import { parseQuick } from './parse.js';
import { todayView, tasksView, taskResults, weekView, packView, packEditResults, packProgress, moreView } from './views.js';
import { taskSheet, classSheet, coursesSheet, termSheet, daySheet, pasteSheet, importSheet, packItemSheet } from './sheets.js';
import { esc, icon, toast, confirmSheet, saveFile, copyText, isTouch, resolveTheme } from './ui.js';
import { courseMap, courseLabel, briefMarkdown, packFor, packTripDay, taskStatus, searchTasks, activeCourseFilter } from './engine.js';
import { fmtDate, fmtTime, relDay, ymd, diffDays, hm } from './time.js';
import { startReminders, notifyState, notifySupported, requestNotify } from './notify.js';
import { createSync, calendarText } from './syncctl.js';

export const VERSION = '1.7.0';
const UI_KEY = 'tfl.ui';
const TABS = ['today', 'tasks', 'week', 'pack', 'more'];

const store = createStore();
const ui = { tab: 'today', taskSeg: 'active', courseFilter: null, weekOffset: 0, packEdit: false, packFilter: 'all', packQuery: '', hidePacked: false, openOptional: false, showInstall: false };
try {
  Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY) || '{}'));
} catch {
  /* ignore */
}
ui.weekOffset = 0;
ui.packEdit = false;
ui.packFilter = 'all';
ui.packQuery = '';
ui.query = '';
ui.hidePacked = !!ui.hidePacked;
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
    const { tab, taskSeg, courseFilter, openOptional, hidePacked, dismissedInstall, theme } = ui;
    localStorage.setItem(UI_KEY, JSON.stringify({ tab, taskSeg, courseFilter, openOptional, hidePacked, dismissedInstall, theme }));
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
let drag = null;
let deferredRender = false;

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
  if (drag) {
    deferredRender = true;
    return;
  }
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
    case 'pack': {
      const packCount = live(s.pack).length;
      if (packCount < 6) ui.packQuery = '';
      if (ui.packEdit && sameTab && packCount >= 6 && $view.querySelector('#pack-search') && $view.querySelector('#pack-edit-results')) {
        target = $view.querySelector('#pack-edit-results');
        html = packEditResults(s, ui);
      } else {
        html = packView(s, ui, now);
      }
      break;
    }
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

let warnedStorage = false;
store.subscribe((_, meta) => {
  if (meta?.saveError && !warnedStorage) {
    warnedStorage = true;
    toast('Could not save — browser storage may be full or private', { ms: 7000 });
  }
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
  'new-task': () => {
    const cf = ui.tab === 'tasks' ? activeCourseFilter(store.state, ui.taskSeg, ui.courseFilter) : null;
    taskSheet(store, null, cf ? { courseId: cf } : {});
  },
  'add-from-search': () => {
    const text = (ui.query || '').trim();
    if (!text) return;
    const p = parseQuick(text, { courses: live(store.state.courses) });
    if (p.kind === 'override') {
      store.update((d) => upsert(d, 'overrides', { id: p.due, mode: p.mode, note: p.title || '' }), { undo: 'Change day' });
      toast(`${fmtDate(p.due)}: ${{ off: 'no classes', online: 'all online', f2f: 'face-to-face' }[p.mode]}`, { action: 'Undo', onAction: () => store.undo() });
    } else {
      const title = p.title || text;
      const cf = activeCourseFilter(store.state, ui.taskSeg, ui.courseFilter);
      const id = uid();
      store.update(
        (d) => upsert(d, 'tasks', { id, title, courseId: p.courseId || cf, type: p.type, due: p.due, time: p.time, endTime: p.endTime, room: p.room, link: p.link, notes: '', done: false, doneAt: null, created: Date.now() }),
        { undo: 'Add task' }
      );
      toast(`Added: ${title}${p.due ? ' · ' + relDay(p.due, ymd()) : ''}`, { action: 'Edit', onAction: () => taskSheet(store, id) });
    }
    ui.query = '';
    const box = $view.querySelector('#task-search');
    const clear = $view.querySelector('#task-search-clear');
    if (box) box.value = '';
    if (clear) clear.hidden = true;
    render();
  },
  'reschedule-overdue': () => {
    const now = new Date();
    const today = ymd(now);
    const nowHm = hm(now);
    const s = store.state;
    const courses = courseMap(s);
    const cf = ui.tab === 'tasks' ? activeCourseFilter(s, ui.taskSeg, ui.courseFilter) : null;
    const visible = searchTasks(live(s.tasks), courses, ui.tab === 'tasks' ? ui.query : '');
    const overdue = visible.filter((t) => !t.done && (!cf || t.courseId === cf) && taskStatus(t, now) === 'overdue');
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
    if (!ui.packEdit) {
      ui.packFilter = 'all';
      ui.packQuery = '';
    }
    render();
  },
  'pack-item': (el) => packItemSheet(store, el.dataset.id),
  'pack-toggle-needed': (el) => {
    const p = live(store.state.pack).find((x) => x.id === el.dataset.id);
    if (!p) return;
    const next = !p.needed;
    store.update((d) => patch(d, 'pack', p.id, { needed: next }), { undo: 'Change priority' });
    buzz(10);
    if (ui.packFilter !== 'all') {
      toast(`${p.name}: ${next ? 'Always' : 'Optional'}`, { action: 'Undo', onAction: () => store.undo() });
    }
  },
  'pack-filter': (el) => {
    ui.packFilter = el.dataset.filter || 'all';
    render();
  },
  'pack-filter-reset': () => {
    ui.packFilter = 'all';
    ui.packQuery = '';
    const box = $view.querySelector('#pack-search');
    const clear = $view.querySelector('#pack-search-clear');
    if (box) box.value = '';
    if (clear) clear.hidden = true;
    render();
  },
  'clear-pack-search': () => {
    ui.packQuery = '';
    const box = $view.querySelector('#pack-search');
    const clear = $view.querySelector('#pack-search-clear');
    const results = $view.querySelector('#pack-edit-results');
    if (box) box.value = '';
    if (clear) clear.hidden = true;
    if (results) {
      const html = packEditResults(store.state, ui);
      results.innerHTML = html;
      lastRender = { target: results, html };
    }
    box?.focus({ preventScroll: true });
  },
  'pack-group': () => {
    const items = live(store.state.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const grouped = [...items.filter((p) => p.needed), ...items.filter((p) => !p.needed)];
    const changed = store.update((d) => grouped.forEach((it, k) => { if (it.order !== k) patch(d, 'pack', it.id, { order: k }); }), { undo: 'Group Always first' });
    if (changed) toast('Moved Always items to top', { action: 'Undo', onAction: () => store.undo() });
  },
  'pack-hide-packed': () => {
    ui.hidePacked = !ui.hidePacked;
    saveUi();
    const list = $view.querySelector('#pack-needed-list');
    const btn = $view.querySelector('#pack-hide-btn');
    const trip = packTripDay(store.state);
    const p = trip ? packFor(store.state, trip) : null;
    if (list && btn && p) {
      const active = ui.hidePacked && p.done > 0 && p.done < p.total;
      list.classList.toggle('hide-packed', active);
      btn.classList.toggle('accent', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.textContent = active ? `Show packed (${p.done})` : 'Hide packed';
      lastRender = { target: null, html: '' };
    } else {
      render();
    }
  },
  'clear-pack-time': () => {
    store.update((d) => { d.settings.packTime = ''; }, { undo: 'Turn off pack reminder' });
    toast('Pack reminder off', { action: 'Undo', onAction: () => store.undo() });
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
  if (e.target.id === 'task-search') {
    ui.query = e.target.value;
    const clear = $view.querySelector('#task-search-clear');
    if (clear) clear.hidden = !ui.query;
    const results = $view.querySelector('#task-results');
    if (results) {
      const html = taskResults(store.state, ui, new Date());
      results.innerHTML = html;
      lastRender = { target: results, html };
    }
  } else if (e.target.id === 'pack-search') {
    ui.packQuery = e.target.value;
    const clear = $view.querySelector('#pack-search-clear');
    if (clear) clear.hidden = !ui.packQuery;
    const results = $view.querySelector('#pack-edit-results');
    if (results) {
      const html = packEditResults(store.state, ui);
      results.innerHTML = html;
      lastRender = { target: results, html };
    }
  }
});

$view.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && e.target.id === 'task-search' && ui.query) {
    e.preventDefault();
    actions['clear-search']();
  } else if (e.key === 'Escape' && e.target.id === 'pack-search' && ui.packQuery) {
    e.preventDefault();
    actions['clear-pack-search']();
  } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.target.matches('[data-drag-pack]')) {
    const id = e.target.dataset.dragPack;
    const items = live(store.state.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const i = items.findIndex((x) => x.id === id);
    const j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (i < 0 || j < 0 || j >= items.length) return;
    e.preventDefault();
    [items[i], items[j]] = [items[j], items[i]];
    store.update((d) => items.forEach((it, k) => { if (it.order !== k) patch(d, 'pack', it.id, { order: k }); }), { undo: 'Reorder pack' });
    $view.querySelector(`[data-drag-pack="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  }
});

// Multi-line paste in pack quick-add creates all items at once.
$view.addEventListener('paste', (e) => {
  const inp = e.target.closest('form[data-form="pack-add"] input[name="name"]');
  if (!inp) return;
  const raw = e.clipboardData?.getData('text') || '';
  if (!/\r?\n/.test(raw)) return;
  const names = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-*•☐☑✓✔]|\[\s*[xX]?\s*\])\s*/, '').trim().slice(0, 80))
    .filter(Boolean);
  if (names.length < 2) return;
  e.preventDefault();
  const needed = !(ui.packEdit && ui.packFilter === 'optional');
  const existing = live(store.state.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  const atTop = ui.packEdit;
  store.update(
    (d) => {
      if (atTop) {
        const added = names.map((name, idx) => ({ id: uid(), name, needed, courseId: null, order: idx }));
        for (const p of added) upsert(d, 'pack', p);
        existing.forEach((it, k) => patch(d, 'pack', it.id, { order: added.length + k }));
      } else {
        const max = Math.max(-1, ...existing.map((p) => p.order));
        names.forEach((name, idx) => upsert(d, 'pack', { id: uid(), name, needed, courseId: null, order: max + 1 + idx }));
      }
    },
    { undo: 'Add items' }
  );
  toast(`Added ${names.length} items`, { action: 'Undo', onAction: () => store.undo() });
});

$view.addEventListener('change', async (e) => {
  const el = e.target;
  const kind = el.dataset.change;
  if (!kind) return;
  const id = el.dataset.id;
  if (kind === 'check') {
    // Keep the checkbox and bar mounted so focus and check transitions survive.
    el.closest('.pack-item')?.classList.toggle('is-checked', el.checked);
    store.update((d) => upsert(d, 'checks', { id: `${el.dataset.day}|${id}`, on: el.checked }), { quiet: true });
    const head = $view.querySelector('.pack-head');
    const pack = packFor(store.state, el.dataset.day);
    const progress = packProgress(pack);
    const left = Math.max(0, pack.total - pack.done);
    if (head) {
      const wasDone = head.classList.contains('done');
      head.classList.toggle('done', progress.complete);
      head.querySelector('h2').innerHTML = progress.label;
      head.querySelector('.bar i').style.width = progress.width;
      const leftEl = head.querySelector('.pack-left');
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
    const hideBar = $view.querySelector('#pack-hide-bar');
    const hideBtn = $view.querySelector('#pack-hide-btn');
    const neededList = $view.querySelector('#pack-needed-list');
    if (hideBar && hideBtn && neededList) {
      const showBar = pack.done > 0 && !progress.complete;
      hideBar.hidden = !showBar;
      const countSpan = hideBar.querySelector('span');
      if (countSpan) countSpan.textContent = `${left} to pack`;
      const hideActive = showBar && !!ui.hidePacked;
      neededList.classList.toggle('hide-packed', hideActive);
      hideBtn.classList.toggle('accent', hideActive);
      hideBtn.setAttribute('aria-pressed', String(hideActive));
      hideBtn.textContent = hideActive ? `Show packed (${pack.done})` : 'Hide packed';
    }
    const optDone = pack.optional.filter((x) => x.checked).length;
    const optCount = $view.querySelector('#pack-opt-count');
    if (optCount) optCount.textContent = optDone ? `${optDone}/${pack.optional.length}` : String(pack.optional.length);
    const resetBtn = $view.querySelector('[data-act="pack-reset"]');
    if (resetBtn) resetBtn.disabled = pack.done + optDone === 0;
    lastRender = { target: null, html: '' };
    updateTabBadges(store.state);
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
    const needed = !(ui.packEdit && ui.packFilter === 'optional');
    const existing = live(store.state.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const atTop = ui.packEdit;
    if (atTop && ui.packQuery && !name.toLowerCase().includes(ui.packQuery.trim().toLowerCase())) {
      ui.packQuery = '';
      const box = $view.querySelector('#pack-search');
      const clear = $view.querySelector('#pack-search-clear');
      if (box) box.value = '';
      if (clear) clear.hidden = true;
    }
    form.reset();
    store.update(
      (d) => {
        if (atTop) {
          upsert(d, 'pack', { id: uid(), name, needed, courseId: null, order: 0 });
          existing.forEach((it, k) => patch(d, 'pack', it.id, { order: k + 1 }));
        } else {
          const max = Math.max(-1, ...existing.map((p) => p.order));
          upsert(d, 'pack', { id: uid(), name, needed, courseId: null, order: max + 1 });
        }
      },
      { undo: 'Add item' }
    );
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

// ---------------- pack drag-to-reorder ----------------

function stopDrag(commit) {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.raf) cancelAnimationFrame(d.raf);
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragUp);
  window.removeEventListener('pointercancel', onDragCancel);
  try {
    d.handle.releasePointerCapture?.(d.pointerId);
  } catch {
    /* already released */
  }
  d.list.classList.remove('reordering');
  d.row.classList.remove('is-dragging');
  for (const r of d.rows) {
    r.style.transform = '';
    if (r.getAttribute('style') === '') r.removeAttribute('style');
  }
  let changed = false;
  if (commit && d.currentIndex !== d.startIndex) {
    const items = live(store.state.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    const curIdx = items.findIndex((x) => x.id === d.id);
    if (curIdx >= 0) {
      const targetIdx = Math.max(0, Math.min(items.length - 1, d.currentIndex));
      const [moved] = items.splice(curIdx, 1);
      items.splice(targetIdx, 0, moved);
      changed = store.update((st) => items.forEach((it, k) => { if (it.order !== k) patch(st, 'pack', it.id, { order: k }); }), { undo: 'Reorder pack' });
      buzz(10);
    }
  }
  if (deferredRender) {
    deferredRender = false;
    if (!changed) render();
  }
}

function updateDragLayout() {
  if (!drag) return;
  const d = drag;
  const dyRaw = d.lastClientY + window.scrollY - d.startPageY;
  const dy = Math.max(d.minDy, Math.min(d.maxDy, dyRaw));
  d.row.style.transform = `translateY(${dy}px)`;
  const dragMid = d.mids[d.startIndex] + dy;
  let next = d.startIndex;
  if (dy > 0) {
    for (let k = d.startIndex + 1; k < d.rows.length; k++) {
      if (dragMid > d.mids[k]) next = k;
    }
  } else if (dy < 0) {
    for (let k = d.startIndex - 1; k >= 0; k--) {
      if (dragMid < d.mids[k]) next = k;
    }
  }
  if (next !== d.currentIndex) {
    d.currentIndex = next;
    buzz(6);
  }
  for (let k = 0; k < d.rows.length; k++) {
    if (k === d.startIndex) continue;
    let shift = 0;
    if (d.startIndex < next && k > d.startIndex && k <= next) shift = -d.dragH;
    else if (d.startIndex > next && k >= next && k < d.startIndex) shift = d.dragH;
    d.rows[k].style.transform = shift ? `translateY(${shift}px)` : '';
  }
}

function tickDragScroll() {
  if (!drag) return;
  const d = drag;
  const y = d.lastClientY;
  const topZone = 84;
  const botZone = window.innerHeight - 96;
  let delta = 0;
  if (y < topZone) delta = -Math.ceil(((topZone - y) / topZone) * 14);
  else if (y > botZone) delta = Math.ceil(((y - botZone) / 96) * 14);
  if (delta) {
    window.scrollBy(0, delta);
    updateDragLayout();
    d.raf = requestAnimationFrame(tickDragScroll);
  } else {
    d.raf = 0;
  }
}

function onDragMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  drag.lastClientY = e.clientY;
  updateDragLayout();
  if (!drag.raf && (e.clientY < 84 || e.clientY > window.innerHeight - 96)) {
    drag.raf = requestAnimationFrame(tickDragScroll);
  }
}

function onDragUp(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  drag.lastClientY = e.clientY;
  updateDragLayout();
  stopDrag(true);
}

function onDragCancel(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  stopDrag(false);
}

$view.addEventListener('pointerdown', (e) => {
  const handle = e.target.closest('[data-drag-pack]');
  if (!handle || e.button !== 0 || drag) return;
  const list = handle.closest('.edit-list');
  const row = handle.closest('.edit-item');
  if (!list || !row) return;
  const rows = [...list.querySelectorAll('.edit-item')];
  const startIndex = rows.indexOf(row);
  if (startIndex < 0 || rows.length < 2) return;
  e.preventDefault();
  const scrollY = window.scrollY;
  const rects = rows.map((r) => r.getBoundingClientRect());
  const mids = rects.map((r) => r.top + scrollY + r.height / 2);
  const firstTop = rects[0].top + scrollY;
  const lastBot = rects[rects.length - 1].bottom + scrollY;
  const rowRect = rects[startIndex];
  const dragH = rowRect.height + 1;
  drag = {
    id: handle.dataset.dragPack,
    pointerId: e.pointerId,
    handle,
    list,
    row,
    rows,
    mids,
    dragH,
    startIndex,
    currentIndex: startIndex,
    startPageY: e.clientY + scrollY,
    lastClientY: e.clientY,
    minDy: firstTop - (rowRect.top + scrollY) - 12,
    maxDy: lastBot - (rowRect.bottom + scrollY) + 12,
    raf: 0,
  };
  try {
    handle.setPointerCapture?.(e.pointerId);
  } catch {
    /* ignore */
  }
  list.classList.add('reordering');
  row.classList.add('is-dragging');
  buzz(10);
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragUp);
  window.addEventListener('pointercancel', onDragCancel);
});

// ---------------- keyboard ----------------

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable;
    if (!typing && !document.getElementById('sheets').childElementCount && store.canUndo()) {
      e.preventDefault();
      const label = store.undo();
      if (label) toast(`Undid: ${label}`);
      return;
    }
  }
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
  }, 60050 - (Date.now() % 60000));
}
scheduleMinute();

let swReg = null;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    render();
    sync.now();
    swReg?.update().catch(() => {});
  } else {
    sync.flush();
  }
});
window.addEventListener('pagehide', () => sync.flush());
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
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then((reg) => { swReg = reg; }).catch((e) => console.warn('sw failed', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('App updated', { action: 'Reload', onAction: () => location.reload(), ms: 15000 });
    hadController = true;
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
