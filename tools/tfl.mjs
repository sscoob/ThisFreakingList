#!/usr/bin/env node
// Agent / terminal CLI for ThisFreakingList. Talks to the same secret sync gist the app uses.
// Token: $GITHUB_TOKEN, else `gh auth token` (needs the gist scope; gh's default login has it).
//
//   node tools/tfl.mjs brief                      today's brief (markdown)
//   node tools/tfl.mjs list [--all]               active tasks (+ done with --all), with ids
//   node tools/tfl.mjs add "cprog quiz fri 11:59pm"   quick-add, same parser as the app
//   node tools/tfl.mjs done "<id or words from title>"
//   node tools/tfl.mjs undone "<id or words>"
//   node tools/tfl.mjs day 2026-12-20 off|online|f2f|normal ["note"]
//   node tools/tfl.mjs classes                    weekly schedule
//   node tools/tfl.mjs pack [add "<name>"]        show or add to the packing list
//   node tools/tfl.mjs json                       raw state (for scripts)

import { execFileSync } from 'node:child_process';
import { findGist, pullGist, pushGist } from '../js/sync.js';
import { normalize, createStore, upsert, patch, remove, uid, live, KEY } from '../js/store.js';
import { parseQuick } from '../js/parse.js';
import { briefMarkdown, courseMap, courseLabel, taskStatus } from '../js/engine.js';
import { calendarText } from '../js/syncctl.js';
import { isYmd, fmtTime, fmtDate, DAYS } from '../js/time.js';

const [cmd = 'brief', ...rest] = process.argv.slice(2);
const arg = rest.filter((a) => !a.startsWith('--')).join(' ').trim();

function token() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    fail('No token. Set GITHUB_TOKEN or log in with `gh auth login`.');
  }
}

function fail(msg) {
  console.error(`tfl: ${msg}`);
  process.exit(1);
}

async function load(tk) {
  const gistId = await findGist({ token: tk });
  if (!gistId) fail('No sync gist found. Turn on Sync in the app (More → Sync) first.');
  const { content } = await pullGist({ token: tk, gistId, filename: 'state.json' });
  if (!content) fail('Sync gist has no state.json yet. Open the app and tap Sync now.');
  try {
    return { gistId, state: normalize(JSON.parse(content)) };
  } catch {
    fail('Synced state.json is damaged.');
  }
}

async function save(tk, gistId, state) {
  const now = new Date();
  await pushGist({ token: tk, gistId, files: { 'state.json': JSON.stringify(state), 'calendar.ics': calendarText(state, now), 'brief.md': briefMarkdown(state, now) } });
}

function memStore(state) {
  const mem = new Map([[KEY, JSON.stringify(state)]]);
  return createStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) });
}

function findTask(state, query, { done }) {
  const tasks = live(state.tasks).filter((t) => t.done === done);
  const exact = tasks.find((t) => t.id === query);
  if (exact) return exact;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  let hits = tasks.filter((t) => words.every((w) => t.title.toLowerCase().includes(w)));
  if (!hits.length) {
    const courses = courseMap(state);
    hits = tasks.filter((t) => {
      const c = courses.get(t.courseId);
      const hay = [t.title, c?.nick, c?.code, t.room].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  if (hits.length === 1) return hits[0];
  if (!hits.length) fail(`No ${done ? 'done' : 'active'} task matches "${query}".`);
  fail(`"${query}" matches ${hits.length} tasks; use the id:\n${hits.map((t) => `  ${t.id}  ${t.title}`).join('\n')}`);
}

function line(t, courses) {
  const c = courses.get(t.courseId);
  const when = t.due ? `${fmtDate(t.due)}${t.time ? ' ' + fmtTime(t.time) : ''}` : 'no date';
  const st = t.done ? 'done' : taskStatus(t);
  return `${t.id}  [${st}] ${t.title}${c ? ' — ' + courseLabel(c) : ''} · ${t.type} · ${when}`;
}

const tk = token();
const { gistId, state } = await load(tk);
const courses = courseMap(state);

switch (cmd) {
  case 'brief':
    console.log(briefMarkdown(state));
    break;
  case 'json':
    console.log(JSON.stringify(state, null, 1));
    break;
  case 'list': {
    const all = rest.includes('--all');
    const tasks = live(state.tasks).filter((t) => all || !t.done);
    console.log(tasks.length ? tasks.map((t) => line(t, courses)).join('\n') : 'No tasks.');
    break;
  }
  case 'classes': {
    const rows = live(state.classes).sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
    console.log(rows.map((k) => `${DAYS[k.day]} ${fmtTime(k.start)}–${fmtTime(k.end)}  ${courseLabel(courses.get(k.courseId)) || '?'}  ${k.mode}${k.room ? ' ' + k.room : ''}`).join('\n') || 'No classes.');
    break;
  }
  case 'add': {
    if (!arg) fail('Usage: add "<text>"');
    const p = parseQuick(arg, { courses: live(state.courses) });
    const st = memStore(state);
    if (p.kind === 'override') {
      st.update((d) => upsert(d, 'overrides', { id: p.due, mode: p.mode, note: p.title || '' }));
      await save(tk, gistId, st.state);
      console.log(`Marked ${fmtDate(p.due)}: ${p.mode}`);
      break;
    }
    if (!p.title) fail('Nothing to add.');
    const id = uid();
    st.update((d) => upsert(d, 'tasks', { id, title: p.title, courseId: p.courseId, type: p.type, due: p.due, time: p.time, endTime: p.endTime, room: p.room, link: p.link, notes: '', done: false, doneAt: null, created: Date.now() }));
    await save(tk, gistId, st.state);
    console.log(`Added: ${line(live(st.state.tasks).find((t) => t.id === id), courses)}`);
    break;
  }
  case 'done':
  case 'undone': {
    if (!arg) fail(`Usage: ${cmd} "<id or words>"`);
    const t = findTask(state, arg, { done: cmd === 'undone' });
    const st = memStore(state);
    st.update((d) => patch(d, 'tasks', t.id, { done: cmd === 'done', doneAt: cmd === 'done' ? Date.now() : null }));
    await save(tk, gistId, st.state);
    console.log(`${cmd === 'done' ? 'Done' : 'Reopened'}: ${t.title}`);
    break;
  }
  case 'day': {
    const [date, mode, ...note] = rest;
    if (!isYmd(date) || !['off', 'online', 'f2f', 'normal'].includes(mode)) fail('Usage: day YYYY-MM-DD off|online|f2f|normal ["note"]');
    const st = memStore(state);
    st.update((d) => (mode === 'normal' ? remove(d, 'overrides', date) : upsert(d, 'overrides', { id: date, mode, note: note.join(' ') })));
    await save(tk, gistId, st.state);
    console.log(`${fmtDate(date)}: ${mode}`);
    break;
  }
  case 'pack': {
    const [sub, ...more] = rest;
    if (sub === 'add') {
      const name = more.join(' ').trim();
      if (!name) fail('Usage: pack add "<item>"');
      const st = memStore(state);
      const max = Math.max(-1, ...live(state.pack).map((p) => p.order));
      st.update((d) => upsert(d, 'pack', { id: uid(), name, needed: true, courseId: null, order: max + 1 }));
      await save(tk, gistId, st.state);
      console.log(`Added pack item: ${name}`);
      break;
    }
    const items = live(state.pack).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    console.log(
      items.length
        ? items.map((p, i) => `${i + 1}. ${p.name}  [${p.needed ? 'Always' : 'Optional'}${p.courseId && courses.has(p.courseId) ? ' · ' + courseLabel(courses.get(p.courseId)) : ''}]`).join('\n')
        : 'No packing items.'
    );
    break;
  }
  default:
    fail(`Unknown command "${cmd}". Commands: brief, list, add, done, undone, day, classes, pack, json`);
}
