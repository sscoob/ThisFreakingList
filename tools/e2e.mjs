// End-to-end test in headless Edge/Chrome via CDP (no installs).
// Two isolated "devices" (phone + laptop) share a fake GitHub Gist backend, driven through the real UI.
// Usage: node tools/e2e.mjs [outDir]   (starts its own server; screenshots go to outDir)
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addDays, weekStart } from '../js/time.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const OUT = resolve(process.argv[2] || join(ROOT, 'tools', 'shots'));
mkdirSync(OUT, { recursive: true });
const PORT = 5190 + Math.floor(Math.random() * 50);
const DBG = 9400 + Math.floor(Math.random() * 50);
// TFL_BASE=https://…/ThisFreakingList/ runs the same test against the live site
const BASE = process.env.TFL_BASE || `http://127.0.0.1:${PORT}/`;
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const failures = [];
const check = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures.push(msg);
};

// ---------- fake GitHub ----------
const TOKEN = 'ghp_' + 'a'.repeat(36);
const gist = { id: null, files: {}, updated: null };
let apiCalls = 0;
function github(method, url, body, headers) {
  apiCalls++;
  const auth = headers.Authorization || headers.authorization;
  if (auth !== `Bearer ${TOKEN}`) return [401, { message: 'Bad credentials' }];
  const u = new URL(url);
  if (method === 'GET' && u.pathname === '/user') return [200, { login: 'tester' }];
  if (method === 'GET' && u.pathname === '/gists') return [200, gist.id ? [{ id: gist.id, description: 'ThisFreakingList sync - do not edit by hand', updated_at: gist.updated }] : []];
  const view = () => ({ id: gist.id, owner: { login: 'tester' }, updated_at: gist.updated, files: Object.fromEntries(Object.entries(gist.files).map(([k, v]) => [k, { filename: k, content: v, truncated: false, raw_url: '' }])) });
  if (method === 'POST' && u.pathname === '/gists') {
    gist.id = 'g123';
    for (const [k, v] of Object.entries(body.files)) gist.files[k] = v.content;
    gist.updated = new Date().toISOString();
    return [201, view()];
  }
  if (u.pathname === `/gists/${gist.id}`) {
    if (method === 'GET') return [200, view()];
    if (method === 'PATCH') {
      for (const [k, v] of Object.entries(body.files)) gist.files[k] = v.content;
      gist.updated = new Date().toISOString();
      return [200, view()];
    }
  }
  return [404, { message: 'Not Found' }];
}

// ---------- server + browser ----------
const server = spawn(process.execPath, [join(ROOT, 'tools', 'serve.mjs'), String(PORT)], { stdio: 'pipe' });
const profile = mkdtempSync(join(tmpdir(), 'tfl-e2e-'));
const exe = BROWSERS.find((b) => existsSync(b));
if (!exe) throw new Error('No Chromium browser found');
const browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });

async function cleanup() {
  try { browser.kill(); } catch {}
  try { server.kill(); } catch {}
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}

let ws;
let nextId = 1;
const pending = new Map();
const handlers = [];
function send(method, params = {}, sessionId) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((res, rej) => {
    pending.set(id, { res, rej, method });
    setTimeout(() => pending.has(id) && (pending.delete(id), rej(new Error('timeout ' + method))), 20000);
  });
}

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${DBG}/json/version`);
      const { webSocketDebuggerUrl } = await r.json();
      ws = new WebSocket(webSocketDebuggerUrl);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.id && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          msg.error ? p.rej(new Error(`${p.method}: ${msg.error.message}`)) : p.res(msg.result);
        } else if (msg.method) for (const h of handlers) h(msg);
      };
      return;
    } catch { await sleep(200); }
  }
  throw new Error('browser did not start');
}

// Exercise the same live class and trip on every run, in the current Manila week.
// Both isolated devices share a moving clock so sync timestamps stay ordered.
const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' }).format(new Date());
const monday = addDays(weekStart(today), 1);
const shift = Date.parse(`${monday}T11:20:00+08:00`) - Date.now();
const HELPERS = `
const RealDate = Date;
window.Date = class extends RealDate {
  static now() { return RealDate.now() + (${shift}); }
  constructor(...args) { super(...(args.length ? args : [Date.now()])); }
};
window.__t = {
  q: (s) => document.querySelector(s),
  click(s) { const el = document.querySelector(s); if (!el) throw new Error('no element ' + s); el.click(); return true; },
  fill(s, v) { const el = document.querySelector(s); if (!el) throw new Error('no element ' + s); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; },
  submit(s) { const el = document.querySelector(s); if (!el) throw new Error('no form ' + s); el.requestSubmit(); return true; },
  text(s) { return document.querySelector(s)?.innerText ?? null; },
  count(s) { return document.querySelectorAll(s).length; },
  async wait(fn, ms = 6000) { const t = Date.now(); while (Date.now() - t < ms) { try { const v = fn(); if (v) return v; } catch {} await new Promise(r => setTimeout(r, 50)); } throw new Error('wait timeout: ' + fn); },
};`;

async function device(name, { width, height, mobile }) {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const errors = [];
  handlers.push(async (msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') errors.push(msg.params.entry.text + ' ' + (msg.params.entry.url || ''));
    if (msg.method === 'Fetch.requestPaused') {
      const r = msg.params.request;
      const cors = [
        { name: 'Access-Control-Allow-Origin', value: '*' },
        { name: 'Access-Control-Allow-Headers', value: 'Authorization, Accept, Content-Type, X-GitHub-Api-Version' },
        { name: 'Access-Control-Allow-Methods', value: 'GET, POST, PATCH, OPTIONS' },
        { name: 'Content-Type', value: 'application/json' },
      ];
      if (r.method === 'OPTIONS') return send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: 204, responseHeaders: cors }, sessionId).catch(() => {});
      const body = r.postData ? JSON.parse(r.postData) : null;
      const [code, data] = github(r.method, r.url, body, r.headers);
      send('Fetch.fulfillRequest', { requestId: msg.params.requestId, responseCode: code, responseHeaders: cors, body: Buffer.from(JSON.stringify(data)).toString('base64') }, sessionId).catch(() => {});
    }
  });
  await send('Runtime.enable', {}, sessionId);
  await send('Log.enable', {}, sessionId);
  await send('Page.enable', {}, sessionId);
  await send('Fetch.enable', { patterns: [{ urlPattern: 'https://api.github.com/*' }] }, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile }, sessionId);
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, sessionId);
  await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Manila' }, sessionId);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: HELPERS }, sessionId);
  const d = {
    name,
    errors,
    async go(url = BASE) {
      await send('Page.navigate', { url }, sessionId);
      await sleep(400);
      await d.eval(`__t.wait(() => document.querySelector('#view').children.length)`);
    },
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: `(async () => (${expr}))()`, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(`${name}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}\n  in: ${expr}`);
      return r.result.value;
    },
    async setFile(selector, path) {
      const { root } = await send('DOM.getDocument', {}, sessionId);
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector }, sessionId);
      if (!nodeId) throw new Error('no file input ' + selector);
      await send('DOM.setFileInputFiles', { nodeId, files: [path] }, sessionId);
    },
    scheme: (value) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }, sessionId),
    offline: (offline) => send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, sessionId),
    async shot(file) {
      await sleep(250);
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId);
      writeFileSync(join(OUT, file), Buffer.from(data, 'base64'));
    },
    async full(file) {
      const h = await d.eval('document.documentElement.scrollHeight');
      await send('Emulation.setDeviceMetricsOverride', { width, height: Math.max(height, h), deviceScaleFactor: mobile ? 2 : 1, mobile }, sessionId);
      await d.shot(file);
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile }, sessionId);
    },
  };
  return d;
}

const SCHEDULE = `Monday (Face-to-Face)
10:00 AM – 12:40 PM · CProg (LAB) [CCS0003L] — Room F1203
5:00 PM – 6:50 PM · PE/Pathfit [GED0004] — Room F301
Tuesday
CCS0003 CProg (LEC) 10:00AM-12:40PM Online https://teams.example.com/cprog
GED0011 STS TF 1:00-2:50PM async
THU 1:00-2:50pm RPH GED0009 F611`;

try {
  await connect();
  const A = await device('phone', { width: 390, height: 844, mobile: true });
  await A.scheme('dark');
  await A.go();
  check(await A.eval(`!!__t.q('.welcome')`), 'phone: first run shows setup card');
  await A.shot('01-today-empty.png');

  // paste schedule
  await A.eval(`__t.click('[data-act="paste-schedule"]')`);
  await A.eval(`__t.fill('#sheets textarea', ${JSON.stringify(SCHEDULE)})`);
  await A.eval(`__t.wait(() => __t.text('.paste-preview')?.includes('found'))`);
  const preview = await A.eval(`__t.text('.paste-preview')`);
  // Mon x2, Tue (from header), STS on T+F (compact days), Thu = 6
  check(/6 class slots found/.test(preview), `paste preview finds 6 slots (got: ${preview.split('\n')[0]})`);
  await A.shot('02-paste-preview.png');
  await A.eval(`__t.submit('#sheets form')`);
  await A.eval(`__t.wait(() => !document.querySelector('#sheets form'))`);

  // term dates
  await A.eval(`__t.click('.tabbar [data-tab="week"]')`);
  await A.eval(`__t.click('[data-act="term"]')`);
  await A.eval(`__t.fill('#sheets [name="termName"]', 'Test term')`);
  await A.eval(`__t.fill('#sheets [name="termStart"]', '${addDays(monday, -14)}')`);
  await A.eval(`__t.fill('#sheets [name="termEnd"]', '${addDays(monday, 90)}')`);
  await A.eval(`__t.submit('#sheets form')`);
  await A.eval(`__t.wait(() => !document.querySelector('#sheets form'))`);
  const weekText = await A.eval(`__t.text('#view')`);
  check(/Week 3/.test(weekText) && /F1203/.test(weekText) && /RPH/.test(weekText), 'week view shows week number and pasted classes');
  check((await A.eval(`__t.count('.day.f2f')`)) === 2, 'week view: Mon + Thu are F2F');
  check((await A.eval(`__t.count('.week-strip .day-pill')`)) === 7, 'week view: 7-day jump strip rendered');
  await A.full('03-week.png');

  // quick add
  await A.eval(`__t.click('.tabbar [data-tab="today"]')`);
  for (const t of ['cprog quiz 3 fri 11:59pm', 'Final exam cprog lab in 10 days 7-9am F409', 'sts reflection paper tomorrow', 'buy bond paper']) {
    await A.eval(`__t.fill('#q', ${JSON.stringify(t)})`);
    await A.eval(`__t.submit('#quick')`);
  }
  await A.eval(`__t.fill('#q', 'cprog lab activity 2 next tue 9pm')`);
  const chips = await A.eval(`__t.text('#qprev')`);
  check(/CProg \(LAB\)/.test(chips) && /9:00 PM/.test(chips), `quick-add preview chips (got: ${chips.replace(/\n/g, ' | ')})`);
  check(await A.eval(`__t.q('#quick').classList.contains('has-text') && !__t.q('#q-clear').hidden`), 'quick-add highlights active submit state and shows clear button');
  await A.shot('04-quick-preview.png');
  await A.eval(`__t.click('#q-clear')`);
  check(await A.eval(`__t.q('#q').value === '' && __t.q('#q-clear').hidden && !__t.q('#quick').classList.contains('has-text')`), 'quick-add clear button resets input');
  await A.eval(`__t.fill('#q', 'cprog lab activity 2 next tue 9pm')`);
  await A.eval(`__t.submit('#quick')`);
  const today = await A.eval(`__t.text('#view')`);
  check(/Quiz 3/.test(today) && /Reflection paper/.test(today), 'today shows tasks due this week');
  check(/Today · Face-to-face/i.test(await A.eval(`__t.text('.trip')`)), 'today shows the current F2F trip');
  check(await A.eval(`__t.q('.class-progress')?.getAttribute('aria-valuenow') === '50' && /1H 20M LEFT/i.test(__t.text('.now'))`), 'Now shows a half-finished class and remaining time');
  check(await A.eval(`!__t.q('.sync-link')`), 'sync indicator hidden while disconnected');
  await A.full('05-today.png');

  // complete a task + undo + history
  await A.eval(`__t.click('[data-act="toggle-task"]')`);
  await A.eval(`__t.wait(() => __t.q('#toast.show'))`);
  check(/Done:/.test(await A.eval(`__t.text('#toast')`)), 'completing a task shows toast with undo');
  await A.eval(`__t.click('.tabbar [data-tab="tasks"]')`);
  await A.eval(`__t.click('[data-seg="done"]')`);
  check((await A.eval(`__t.count('.task.done')`)) === 1, 'done tab lists the completed task');
  await A.full('06-history.png');
  await A.eval(`__t.click('[data-seg="active"]')`);
  check((await A.eval(`__t.count('.task')`)) === 4, 'active tab has 4 tasks');
  await A.full('07-tasks.png');

  // Search while typing, including a background render with a caret mid-query.
  await A.eval(`(window.searchBox = __t.q('#task-search'), searchBox.focus(), __t.fill('#task-search', 'notfound'))`);
  check(await A.eval(`__t.count('.task') === 0 && /No matching/.test(__t.text('#task-results')) && !__t.q('#task-search-clear').hidden && !!__t.q('[data-act="add-from-search"]')`), 'search has a clear empty state with 1-tap Add action');
  await A.eval(`__t.click('[data-act="add-from-search"]')`);
  check(await A.eval(`__t.count('.task') === 5 && /Notfound/.test(__t.text('#task-results'))`), '1-tap Add from empty search creates the task');
  await A.eval(`(document.activeElement?.blur(), document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })))`);
  check(await A.eval(`__t.count('.task') === 4 && /Undid:/.test(__t.text('#toast'))`), 'Ctrl+Z undoes the last action');
  await A.eval(`(window.searchBox = __t.q('#task-search'), searchBox.focus(), __t.fill('#task-search', 'cprog exam f409'), searchBox.setSelectionRange(3, 3), document.dispatchEvent(new Event('visibilitychange')))`);
  check(await A.eval(`document.activeElement === searchBox && searchBox.selectionStart === 3 && __t.count('.task') === 1 && /Final exam/.test(__t.text('.task'))`), 'real-time search preserves input and caret through render');
  await A.eval(`__t.fill('#task-search', 'finals/')`);
  check(await A.eval(`__t.count('.task') === 1 && /Final exam/.test(__t.text('.task'))`), 'search by type');

  // edit a task via sheet
  await A.eval(`__t.click('[data-act="edit-task"]')`);
  check(await A.eval(`__t.q('#view').inert && __t.q('#sheets').contains(document.activeElement) && !!__t.q('.sheet-grip')`), 'task sheet keeps focus out of the page behind it and shows mobile grip');
  await A.eval(`__t.fill('#sheets [name="notes"]', 'Bring calculator')`);
  for (const [action, delta] of [['tomorrow', 1], ['day', 2], ['today', 0], ['week', 7]]) {
    await A.eval(`__t.click('[data-bump="${action}"]')`);
    check(await A.eval(`__t.q('#sheets [name="due"]').value === '${addDays(monday, delta)}' && __t.q('[name="time"]').value === '07:00'`), `deadline chip ${action} updates only the date`);
  }
  check(await A.eval(`__t.q('.sheet-b').scrollWidth === __t.q('.sheet-b').clientWidth && [...document.querySelectorAll('.bumps button')].every(b => b.offsetHeight >= 44 && b.offsetWidth >= 44)`), 'task sheet fits phone with 44px deadline targets');
  await A.shot('08-task-sheet.png');
  await A.eval(`__t.submit('#sheets form')`);
  check(await A.eval(`!__t.q('#view').inert`), 'closing sheet restores page controls');
  check(await A.eval(`/Bring calculator/.test(__t.text('.task .row-note'))`), 'task row shows note preview without opening sheet');
  await A.eval(`__t.fill('#task-search', 'calculator')`);
  check(await A.eval(`__t.count('.task') === 1 && /Final exam/.test(__t.text('.task'))`), 'task search matches note text');
  await A.eval(`__t.click('#task-search-clear')`);
  check(await A.eval(`__t.q('#task-search').value === '' && __t.q('#task-search-clear').hidden && __t.count('.task') === 4`), 'clear-search button resets query and hides itself');
  await A.eval(`__t.click('.tabbar [data-tab="week"]')`);
  check(await A.eval(`!__t.text('#view').includes('Final exam') && !__t.text('#view').includes('Reflection paper')`), 'week excludes completed and next-week tasks');
  await A.eval(`__t.click('[data-act="week"][data-d="1"]')`);
  const nextMonday = `.day[data-day="${addDays(monday, 7)}"]`;
  check(await A.eval(`__t.text('${nextMonday} .due-count') === '1 due' && /Final exam/.test(__t.text('${nextMonday} .cls + .task'))`), 'week shows the rescheduled task after classes with a count');
  await A.eval(`__t.click('${nextMonday} [data-act="toggle-task"]')`);
  check(await A.eval(`!__t.q('${nextMonday} .due-count') && !__t.q('${nextMonday} .task')`), 'completing from week removes row and count');
  await A.eval(`__t.click('#toast .toast-act')`);
  await A.eval(`__t.click('${nextMonday} [data-act="edit-task"]')`);
  check(await A.eval(`__t.q('[name="notes"]').value === 'Bring calculator'`), 'week opens the saved task after undo');
  await A.eval(`(__t.click('[data-bump="today"]'), __t.submit('#sheets form'), __t.click('.week-label'))`);
  check(await A.eval(`__t.text('.is-today .due-count') === '1 due' && /Final exam/.test(__t.text('.is-today .task'))`), 'editing from week moves a deadline back to today');
  await A.full('08-week-tasks.png');

  // day override via quick add
  await A.eval(`__t.click('.tabbar [data-tab="today"]')`);
  await A.eval(`__t.fill('#q', 'no classes thu typhoon')`);
  await A.eval(`__t.submit('#quick')`);
  await A.eval(`__t.click('.tabbar [data-tab="week"]')`);
  check(/typhoon/i.test(await A.eval(`__t.text('#view')`)), 'quick-add "no classes thu" marks Thursday off');
  check((await A.eval(`__t.count('.day.f2f')`)) === 1, 'Thursday no longer F2F');

  // pack (redesigned compact edit UX: top quick-add, multi-line paste, 1-tap priority pill, item sheet, drag reorder, filters, hide packed)
  await A.eval(`__t.click('.tabbar [data-tab="pack"]')`);
  await A.eval(`__t.click('[data-act="pack-starter"]')`);
  check((await A.eval(`__t.count('.edit-item')`)) === 10, 'starter packing list has 10 compact rows');
  check(await A.eval(`__t.count('#view select') === 0`), 'pack edit uses zero clunky native dropdowns');
  await A.eval(`__t.q('[data-form="pack-add"] input').focus()`);
  check(await A.eval(`!__t.q('#toast.show')`), 'starter toast clears before adding items');
  await A.eval(`__t.fill('form[data-form="pack-add"] input', 'PE uniform')`);
  await A.eval(`__t.submit('form[data-form="pack-add"]')`);
  check(await A.eval(`document.activeElement.matches('[data-form="pack-add"] input') && !document.activeElement.value`), 'pack add clears and refocuses the top field');
  check(await A.eval(`/PE uniform/.test(__t.text('.edit-item'))`), 'new item added in Edit mode appears right at the top');

  // Tap PE uniform to open packItemSheet and link it to PE/Pathfit with 1-tap chip
  await A.eval(`__t.click('.edit-item .edit-main')`);
  await A.eval(`__t.wait(() => __t.q('#sheets [data-pick-course]'))`);
  await A.eval(`(() => { const b = [...document.querySelectorAll('#sheets [data-pick-course]')].find(x => /Pathfit/.test(x.textContent)); if (!b) throw new Error('no Pathfit chip'); b.click(); return true; })()`);
  await A.shot('09b-pack-item-sheet.png');
  await A.eval(`__t.submit('#sheets form')`);
  await A.eval(`__t.wait(() => !document.querySelector('#sheets form'))`);
  check(await A.eval(`/Only with PE\\/Pathfit/.test(__t.text('.edit-item'))`), 'pack item sheet saved course link');

  // 1-tap Always/Opt toggle pill on 2nd item, then Always-first grouping + Undo
  const secondName = await A.eval(`document.querySelectorAll('.edit-item .row-title')[1].textContent`);
  await A.eval(`document.querySelectorAll('[data-act="pack-toggle-needed"]')[1].click()`);
  check(await A.eval(`document.querySelectorAll('.edit-item')[1].classList.contains('is-opt') && !!__t.q('[data-act="pack-group"]')`), '1-tap pill flips item to Optional and reveals Always first helper');
  await A.eval(`__t.click('[data-act="pack-group"]')`);
  check(await A.eval(`!__t.q('[data-act="pack-group"]')`), 'Always first moves Optional items below Always items');
  await A.eval(`__t.click('#toast .toast-act')`); // Undo group
  await A.eval(`document.querySelectorAll('[data-act="pack-toggle-needed"]')[1].click()`); // Restore to Always
  check(await A.eval(`!document.querySelectorAll('.edit-item')[1].classList.contains('is-opt') && document.querySelectorAll('.edit-item .row-title')[1].textContent === ${JSON.stringify(secondName)}`), 'Undo + 1-tap toggle restores original priority');

  // Real pointer drag-to-reorder: drag item 0 down past item 1
  const dragResult = await A.eval(`(async () => {
    const first = document.querySelectorAll('.edit-item')[0];
    const second = document.querySelectorAll('.edit-item')[1];
    const handle = first.querySelector('[data-drag-pack]');
    const r0 = handle.getBoundingClientRect();
    const r1 = second.getBoundingClientRect();
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, clientX: r0.left + r0.width / 2, clientY: r0.top + r0.height / 2 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: r0.left + r0.width / 2, clientY: r1.bottom + 8 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: r0.left + r0.width / 2, clientY: r1.bottom + 8 }));
    return [...document.querySelectorAll('.edit-item .row-title')].slice(0, 2).map(x => x.textContent);
  })()`);
  check(dragResult[1] === 'PE uniform', `pointer drag-to-reorder moved PE uniform to slot 2 (got: ${dragResult.join(' -> ')})`);

  // Multi-line paste adds multiple packing items at once (then Undo)
  await A.eval(`(() => {
    const inp = __t.q('[data-form="pack-add"] input');
    const ev = new Event('paste', { bubbles: true, cancelable: true });
    ev.clipboardData = { getData: () => '- Spare pen\\n☐ Alcohol spray' };
    inp.dispatchEvent(ev);
    return true;
  })()`);
  check((await A.eval(`__t.count('.edit-item')`)) === 13 && /Added 2 items/.test(await A.eval(`__t.text('#toast')`)), 'multi-line paste adds multiple pack items in one batch');
  await A.eval(`__t.click('#toast .toast-act')`);
  check((await A.eval(`__t.count('.edit-item')`)) === 11, 'Undo removes bulk-pasted pack items cleanly');

  // Edit filter pills + search + touch targets in Pack Edit mode
  await A.eval(`__t.click('[data-act="pack-filter"][data-filter="optional"]')`);
  check((await A.eval(`__t.count('.edit-item')`)) === 1 && /Mouse/.test(await A.eval(`__t.text('.edit-list')`)), 'pack edit Optional filter shows only optional items');
  await A.eval(`__t.click('[data-act="pack-filter"][data-filter="all"]')`);
  await A.eval(`__t.fill('#pack-search', 'umbrella')`);
  check((await A.eval(`__t.count('.edit-item')`)) === 1 && /Umbrella/.test(await A.eval(`__t.text('.edit-list')`)), 'pack edit search narrows list live');
  await A.eval(`__t.click('#pack-search-clear')`);
  check((await A.eval(`__t.count('.edit-item')`)) === 11, 'clear pack search restores all 11 items');
  const editSmall = await A.eval(`[...document.querySelectorAll('button, a, summary, .inp')]
    .filter(el => el.getClientRects().length && (el.offsetHeight < 44 || el.offsetWidth < 44))
    .map(el => el.className || el.tagName)`);
  check(!editSmall.length, `phone pack edit: 44px touch targets${editSmall.length ? ' missed ' + editSmall.join(', ') : ''}`);
  const editOv = await A.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
  check(editOv === 0, `phone pack edit: no horizontal scroll (${editOv}px)`);
  await A.full('09-pack-edit.png');

  await A.eval(`__t.click('[data-act="pack-edit"]')`);
  const packText = await A.eval(`__t.text('#view')`);
  check(/0 of 10 packed/.test(packText) && /PE uniform/.test(packText), `pack shows 10 needed incl. PE item on Monday (got: ${(packText.match(/\d+ of \d+ packed/) || ['none'])[0]})`);
  check(/First class 10:00 AM/.test(packText) && /leave by 8:30 AM/.test(packText) && /10 left/.test(packText), 'pack header shows first class, leave-by time, and remaining count');
  check(await A.eval(`__t.q('[data-act="pack-reset"]').disabled === true`), 'Uncheck all starts disabled when nothing is checked');
  await A.eval(`(() => { document.querySelectorAll('.pack-item')[0].click(); return true; })()`);
  await A.eval(`(() => { document.querySelectorAll('.pack-item')[1].click(); return true; })()`);
  check(/2 of 10 packed/.test(await A.eval(`__t.text('#view')`)) && await A.eval(`__t.q('[data-act="pack-reset"]').disabled === false`), 'checking items updates progress and enables Uncheck all');
  // Hide packed microfeature
  check(await A.eval(`!__t.q('#pack-hide-bar').hidden`), 'Hide packed toggle appears once items are checked');
  await A.eval(`__t.click('#pack-hide-btn')`);
  check(await A.eval(`__t.q('#pack-needed-list').classList.contains('hide-packed') && [...document.querySelectorAll('#pack-needed-list .pack-item')].filter(el => el.getClientRects().length).length === 8`), 'Hide packed hides checked items and leaves 8 unpacked visible');
  await A.eval(`__t.click('#pack-hide-btn')`);
  check(await A.eval(`!__t.q('#pack-needed-list').classList.contains('hide-packed')`), 'Show packed reveals all items again');
  await A.eval(`(__t.fill('[data-form="pack-add"] input', 'Notebook'), __t.submit('[data-form="pack-add"]'))`);
  check(await A.eval(`/2 of 11 packed/.test(__t.text('.pack-head')) && /Notebook/.test(__t.text('.list'))`), 'quick-add works directly on the checklist');
  await A.eval(`[...document.querySelectorAll('.pack-item input')].slice(2, 11).forEach(el => el.click())`);
  check(await A.eval(`/All packed/.test(__t.text('.pack-head.done')) && __t.text('.pack-left') === 'Ready' && __t.q('.pack-head').classList.contains('celebrate') && __t.q('.pack-head .bar i').style.width === '100%' && !__t.q('.tabbar [data-tab="pack"]').classList.contains('has-dot')`), 'all packed celebrates, shows Ready, and clears pack tab dot');
  await A.eval(`window.scrollTo(0, 0)`);
  await A.shot('10b-pack-done.png');
  await A.eval(`[...document.querySelectorAll('.pack-item input')].slice(2, 11).forEach(el => el.click())`);
  check(await A.eval(`__t.q('.tabbar [data-tab="pack"]').classList.contains('has-dot')`), 'unpacked trip shows subtle dot on Pack tab');
  await A.eval(`(document.activeElement.blur(), window.scrollTo(0, 0))`);
  await A.full('10-pack.png');

  // more + sync connect
  await A.eval(`__t.click('.tabbar [data-tab="more"]')`);
  const themeIs = (theme, color) => `document.documentElement.dataset.theme === '${theme}' && __t.q('meta[name="theme-color"]').content === '${color}' && getComputedStyle(document.body).colorScheme === '${theme}'`;
  const beforeTheme = await A.eval(`localStorage.getItem('tfl.v1')`);
  await A.eval(`__t.click('button[data-theme="light"]')`);
  check(await A.eval(themeIs('light', '#ffffff')), 'Light changes the page and theme-color immediately');
  await A.eval(`__t.click('button[data-theme="dark"]')`);
  await A.scheme('light');
  await A.go();
  check(await A.eval(themeIs('dark', '#000000')), 'Dark overrides light system after reload');
  check(beforeTheme === await A.eval(`localStorage.getItem('tfl.v1')`), 'appearance leaves synced data unchanged');
  await A.eval(`__t.click('button[data-theme="system"]')`);
  check(await A.eval(themeIs('light', '#ffffff')), 'System restores the OS preference');
  await A.scheme('dark');
  await A.eval(`__t.wait(() => ${themeIs('dark', '#000000')})`);
  check(await A.eval(`__t.q('button[data-theme="system"]').ariaPressed === 'true'`), 'System follows OS updates');
  // Pack reminder quick clear + undo on More tab
  await A.eval(`__t.click('[data-act="clear-pack-time"]')`);
  check(await A.eval(`__t.q('#set-pack-time').value === '' && !__t.q('[data-act="clear-pack-time"]')`), 'clear button turns off pack reminder on More tab');
  await A.eval(`__t.click('#toast .toast-act')`);
  check(await A.eval(`__t.q('#set-pack-time').value === '21:00'`), 'Undo restores pack reminder time');
  await A.full('11-more.png');
  await A.eval(`__t.fill('form[data-form="sync-connect"] input', ${JSON.stringify(TOKEN)})`);
  await A.eval(`__t.submit('form[data-form="sync-connect"]')`);
  await A.eval(`__t.wait(() => /Synced/.test(__t.text('#view')), 10000)`);
  check(!!gist.id && gist.files['state.json'] && /BEGIN:VEVENT/.test(gist.files['calendar.ics'] || ''), 'phone created the gist with state.json + calendar.ics');
  check(/Pack for Monday/.test(gist.files['calendar.ics'] || '') && /Leave for campus/.test(gist.files['calendar.ics'] || ''), 'calendar has pack + leave reminders');
  check(/Subscribe/.test(await A.eval(`__t.text('#view')`)), 'calendar subscribe link appears after sync');
  await A.full('12-more-synced.png');
  await A.eval(`__t.click('.tabbar [data-tab="today"]')`);
  check(await A.eval(`__t.text('.sync-link') === 'Synced'`), 'Today shows connected sync');
  check(await A.eval(`/Left:/.test(__t.text('.trip-left') || '')`), 'Today trip card previews unpacked items');
  await A.eval(`__t.click('.sync-link')`);
  check(await A.eval(`document.activeElement.matches('.sync-status') && document.activeElement.getBoundingClientRect().bottom < innerHeight`), 'sync shortcut focuses More sync settings');

  // device B: laptop
  const B = await device('laptop', { width: 1280, height: 800, mobile: false });
  await B.go(`${BASE}?tab=more`);
  await B.eval(`__t.fill('form[data-form="sync-connect"] input', ${JSON.stringify(TOKEN)})`);
  await B.eval(`__t.submit('form[data-form="sync-connect"]')`);
  await B.eval(`__t.wait(() => /Synced/.test(__t.text('#view')), 10000)`);
  await B.eval(`__t.click('.tabbar [data-tab="tasks"]')`);
  check((await B.eval(`__t.count('.task')`)) === 4, 'laptop received the 4 active tasks');
  await B.eval(`__t.click('.tabbar [data-tab="today"]')`);
  check(await B.eval(`__t.q('.tabbar').getBoundingClientRect().width <= 260 && __t.q('.tabbar').getBoundingClientRect().height >= 700`), 'laptop uses desktop sidebar navigation rail');
  await B.shot('19-laptop-today.png');
  await B.eval(`__t.fill('#q', 'laptop task sat')`);
  await B.eval(`__t.submit('#quick')`);
  await B.eval(`__t.click('.tabbar [data-tab="pack"]')`);
  check(/2 of 11 packed/.test(await B.eval(`__t.text('#view')`)), 'laptop sees packing checks from phone');
  await B.shot('20-laptop-pack.png');
  await B.eval(`__t.click('.tabbar [data-tab="more"]')`);
  await B.eval(`__t.click('[data-act="sync-now"]')`);
  await B.eval(`__t.wait(() => /Synced/.test(__t.text('.sync-status')))`);
  check(/Laptop task/.test(gist.files['state.json']), 'laptop pushed its new task');

  // Keep a stale edit open while the other device deletes the task.
  const editPaper = `[...document.querySelectorAll('.task .row-main')].find(b => /Buy bond paper/.test(b.innerText)).click()`;
  await B.eval(`(__t.click('.tabbar [data-tab="tasks"]'), ${editPaper})`);
  await A.eval(`__t.click('[data-act="sync-now"]')`);
  await A.eval(`__t.wait(() => /Synced/.test(__t.text('.sync-status')))`);
  await A.eval(`__t.click('.tabbar [data-tab="tasks"]')`);
  check(/Laptop task/.test(await A.eval(`__t.text('#view')`)), 'phone received laptop task');
  await A.eval(editPaper);
  await A.eval(`(() => { [...document.querySelectorAll('#sheets .btn')].find(b => b.textContent === 'Delete').click(); return true; })()`);
  await A.eval(`__t.click('.tabbar [data-tab="more"]')`);
  await A.eval(`__t.click('[data-act="sync-now"]')`);
  await A.eval(`__t.wait(() => /Synced/.test(__t.text('.sync-status')))`);
  await B.eval(`window.dispatchEvent(new Event('online'))`);
  await B.eval(`__t.wait(() => !/Buy bond paper/.test(localStorage.getItem('tfl.v1')))`);
  await B.eval(`__t.submit('#sheets form')`);
  check(await B.eval(`/deleted on another device/.test(__t.text('#toast')) && !/Buy bond paper/.test(localStorage.getItem('tfl.v1'))`), 'stale task sheet cannot undo a synced deletion');
  const bTasks = await B.eval(`__t.text('#view')`);
  check(!/Buy bond paper/.test(bTasks) && /Laptop task/.test(bTasks), 'delete on phone reached laptop; laptop task kept');
  await B.full('21-laptop-tasks.png');
  await B.eval(`__t.click('.tabbar [data-tab="week"]')`);
  await B.full('22-laptop-week.png');

  // import a seed file through the real file input (Add = merge)
  const seedPath = join(profile, 'seed.json');
  writeFileSync(seedPath, JSON.stringify({ v: 1, pack: Array.from({ length: 5 }, (_, i) => ({ id: `seed${i}`, u: 1, name: `Seed item ${i}`, needed: true, order: 50 + i })) }));
  await B.eval(`__t.click('.tabbar [data-tab="more"]')`);
  await B.setFile('[data-change="import"]', seedPath);
  await B.eval(`__t.wait(() => /5<\\/b> packing items/.test(document.querySelector('#sheets')?.innerHTML || ''))`);
  await B.eval(`__t.submit('#sheets form')`);
  await B.eval(`__t.click('.tabbar [data-tab="pack"]')`);
  check(/2 of 16 packed/.test(await B.eval(`__t.text('#view')`)), 'importing a seed (Add) merges 5 packing items, keeps checks');

  // offline reload works (service worker)
  await A.eval(`navigator.serviceWorker.ready.then(() => true)`);
  await A.eval(`__t.click('.tabbar [data-tab="today"]')`);
  await A.offline(true);
  await A.eval(`__t.wait(() => __t.text('.sync-link') === 'Offline')`);
  await A.go();
  check(await A.eval(`!!navigator.serviceWorker.controller && !navigator.onLine && __t.text('.sync-link') === 'Offline' && !!__t.q('.class-progress')`), 'offline reload serves the app with offline sync status');
  await A.offline(false);
  await A.eval(`__t.wait(() => __t.text('.sync-link') === 'Synced')`);

  // light mode renders too (Today + Pack edit)
  await A.eval(`__t.click('.tabbar [data-tab="today"]')`);
  await A.scheme('light');
  await A.full('13-today-light.png');
  await A.eval(`__t.click('.tabbar [data-tab="pack"]')`);
  await A.eval(`__t.click('[data-act="pack-edit"]')`);
  await A.full('14-pack-edit-light.png');
  await A.eval(`__t.click('[data-act="pack-edit"]')`);
  await A.scheme('dark');

  for (const d of [A, B]) {
    for (const tab of ['today', 'tasks', 'week', 'pack', 'more']) {
      await d.eval(`__t.click('.tabbar [data-tab="${tab}"]')`);
      const ov = await d.eval(`document.documentElement.scrollWidth - document.documentElement.clientWidth`);
      check(ov === 0, `${d.name} ${tab}: no horizontal scroll (${ov}px)`);
      if (d === A) {
        const small = await d.eval(`[...document.querySelectorAll('button, a, summary, .inp, .pack-item, label.btn')]
          .filter(el => el.getClientRects().length && (el.offsetHeight < 44 || el.offsetWidth < 44))
          .map(el => el.className || el.tagName)`);
        check(!small.length, `phone ${tab}: 44px touch targets${small.length ? ' missed ' + small.join(', ') : ''}`);
      }
    }
  }

  check(A.errors.length === 0, `phone: no console errors ${A.errors.length ? JSON.stringify(A.errors) : ''}`);
  check(B.errors.length === 0, `laptop: no console errors ${B.errors.length ? JSON.stringify(B.errors) : ''}`);
  console.log(`\nGitHub API calls: ${apiCalls}. Screenshots: ${OUT}`);
} catch (e) {
  failures.push(e.message);
  console.error('ERROR', e);
} finally {
  await cleanup();
  console.log(failures.length ? `\n${failures.length} FAILED` : '\nALL PASSED');
  process.exit(failures.length ? 1 : 0);
}
