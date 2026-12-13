// ThisFreakingList — app controller.

import { createStore, upsert, patch, remove, uid, live, starterPack } from './store.js';
import { parseQuick } from './parse.js';
import { todayView, tasksView, weekView, packView, moreView } from './views.js';
import { taskSheet, classSheet, coursesSheet, termSheet, daySheet, pasteSheet, importSheet } from './sheets.js';
import { esc, icon, toast, confirmSheet, saveFile, copyText, isTouch } from './ui.js';
import { courseMap, courseLabel, briefMarkdown } from './engine.js';
import { fmtDate, fmtTime, relDay, ymd } from './time.js';
import { startReminders, notifyState, notifySupported, requestNotify } from './notify.js';
import { createSync, calendarText } from './syncctl.js';

export const VERSION = '1.0.0';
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
const tabParam = new URLSearchParams(location.search).get('tab');
if (TABS.includes(tabParam)) ui.tab = tabParam;
if (!TABS.includes(ui.tab)) ui.tab = 'today';

let installEvent = null;
let syncStatus = { connected: false };
const sync = createSync(store, (st) => {
  syncStatus = st;
  if (ui.tab === 'more') render();
});
syncStatus = sync.status();

const $view = document.getElementById('view');
const $quick = document.getElementById('quick');
const $q = document.getElementById('q');
const $qprev = document.getElementById('qprev');

function saveUi() {
  try {
    const { tab, taskSeg, courseFilter, openOptional, dismissedInstall } = ui;
    localStorage.setItem(UI_KEY, JSON.stringify({ tab, taskSeg, courseFilter, openOptional, dismissedInstall }));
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

function render() {
  const s = store.state;
  const now = new Date();
  const scroll = window.scrollY;
  const sameTab = $view.dataset.tab === ui.tab;
  let html;
  switch (ui.tab) {
    case 'tasks':
      html = tasksView(s, ui, now);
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
        notifyState: notifyState(),
        notifySupported: notifySupported(),
        calendarUrl: sync.calendarUrl(),
        canInstall: !!installEvent,
        sync: { ...syncStatus, last: agoText(syncStatus.lastAt) },
      });
      break;
    default:
      html = todayView(s, ui, now);
  }
  // background re-renders (sync, timer) must not eat what you're typing or move focus
  const keyOf = (el) => (el.closest('form[data-form]') ? `form:${el.closest('form[data-form]').dataset.form}:${el.name}` : el.dataset?.id ? `id:${el.dataset.change || ''}:${el.dataset.id}` : null);
  const typed = new Map();
  for (const el of $view.querySelectorAll('form[data-form] input')) if (el.value) typed.set(keyOf(el), el.value);
  const active = document.activeElement && $view.contains(document.activeElement) ? keyOf(document.activeElement) : null;
  $view.innerHTML = html;
  $view.dataset.tab = ui.tab;
  if (typed.size || active) {
    for (const el of $view.querySelectorAll('input, select')) {
      const k = keyOf(el);
      if (k && typed.has(k)) el.value = typed.get(k);
      if (k && k === active) el.focus();
    }
  }
  if (sameTab) window.scrollTo(0, scroll);
  for (const b of document.querySelectorAll('.tabbar [data-tab]')) b.classList.toggle('on', b.dataset.tab === ui.tab);
  document.body.dataset.tab = ui.tab;
  $quick.hidden = !(ui.tab === 'today' || ui.tab === 'tasks');
  document.title = ui.tab === 'today' ? 'ThisFreakingList' : `${ui.tab[0].toUpperCase() + ui.tab.slice(1)} · ThisFreakingList`;
}

function go(tab) {
  if (!TABS.includes(tab)) return;
  const changed = ui.tab !== tab;
  ui.tab = tab;
  saveUi();
  render();
  if (changed) window.scrollTo(0, 0);
}

store.subscribe((_, meta) => {
  if (!meta?.quiet) render();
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
  'new-task': () => taskSheet(store),
  'edit-class': (el) => classSheet(store, el.dataset.id),
  'new-class': () => classSheet(store),
  'paste-schedule': () => pasteSheet(store),
  courses: () => coursesSheet(store),
  term: () => termSheet(store),
  'day-menu': (el) => daySheet(store, el.dataset.day),
  seg: (el) => {
    ui.taskSeg = el.dataset.seg;
    saveUi();
    render();
  },
  filter: (el) => {
    ui.courseFilter = el.dataset.id || null;
    saveUi();
    render();
  },
  week: (el) => {
    const d = Number(el.dataset.d);
    ui.weekOffset = d === 0 ? 0 : ui.weekOffset + d;
    render();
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
    store.update((d) => {
      for (const c of live(d.checks)) if (c.id.startsWith(day + '|') && c.on) patch(d, 'checks', c.id, { on: false });
    }, { undo: 'Uncheck all' });
    toast('All unchecked', { action: 'Undo', onAction: () => store.undo() });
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
$view.addEventListener('change', async (e) => {
  const el = e.target;
  const kind = el.dataset.change;
  if (!kind) return;
  const id = el.dataset.id;
  if (kind === 'check') {
    store.update((d) => upsert(d, 'checks', { id: `${el.dataset.day}|${id}`, on: el.checked }));
    if (el.checked) buzz(10);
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
    store.update((d) => upsert(d, 'pack', { id: uid(), name, needed: true, courseId: null, order: max + 1 }));
    $view.querySelector('form[data-form="pack-add"] input')?.focus();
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

$q.addEventListener('input', quickPreview);
$q.addEventListener('focus', () => document.body.classList.add('typing'));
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

// keep countdowns fresh; re-render on the minute
setInterval(() => {
  if (document.visibilityState === 'visible' && !document.getElementById('sheets').childElementCount && ui.tab !== 'more' && !(ui.tab === 'pack' && ui.packEdit)) render();
}, 30000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    render();
    sync.now();
  }
});
window.addEventListener('online', () => sync.now());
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

render();
startReminders(() => store.state);
sync.now();
