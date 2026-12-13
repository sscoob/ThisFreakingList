// Sync orchestration: pull -> merge -> push to a secret gist, plus the live calendar file.
// Never pushes before a successful pull, so an empty device can't overwrite real data.

import { verifyToken, findGist, pushGist, pullGist, rawUrl } from './sync.js';
import { normalize, merge, prune } from './store.js';
import { buildICS } from './ics.js';
import { calendarEvents, briefMarkdown } from './engine.js';

const META_KEY = 'tfl.sync';
const TOKEN_KEY = 'tfl.token';

function readMeta() {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
function writeMeta(m) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(m));
  } catch {
    /* ignore */
  }
}

export function calendarText(state, now = new Date()) {
  return buildICS({ calName: 'ThisFreakingList', events: calendarEvents(state, now), now });
}

export function createSync(store, onStatus = () => {}) {
  let meta = readMeta();
  let busy = false;
  let again = false;
  let error = '';
  let timer = null;

  const token = () => {
    try {
      return localStorage.getItem(TOKEN_KEY) || '';
    } catch {
      return '';
    }
  };
  const status = () => ({ connected: !!token(), busy, error, owner: meta.owner || '', lastAt: meta.lastAt || 0, gistId: meta.gistId || '' });
  const emit = () => onStatus(status());

  async function run() {
    const tk = token();
    if (!tk) return;
    if (busy) {
      again = true;
      return;
    }
    if (!navigator.onLine) {
      error = 'Offline — will sync when back online';
      emit();
      return;
    }
    busy = true;
    error = '';
    emit();
    try {
      if (!meta.gistId) {
        const id = await findGist({ token: tk });
        if (id) meta.gistId = id;
      }
      let remoteText = null;
      if (meta.gistId) {
        try {
          const r = await pullGist({ token: tk, gistId: meta.gistId, filename: 'state.json' });
          remoteText = r.content;
          meta.owner = r.owner || meta.owner;
        } catch (e) {
          if (e.status !== 404) throw e;
          // our gist was deleted: join a newer one another device made, or start fresh with local data
          meta.gistId = (await findGist({ token: tk })) || '';
          if (meta.gistId) {
            const r = await pullGist({ token: tk, gistId: meta.gistId, filename: 'state.json' });
            remoteText = r.content;
            meta.owner = r.owner || meta.owner;
          }
        }
      }
      let local = store.state;
      if (remoteText) {
        let remote;
        try {
          remote = normalize(JSON.parse(remoteText));
        } catch {
          throw new Error('Synced file is damaged — fix or delete the gist on GitHub');
        }
        const merged = prune(merge(local, remote));
        if (JSON.stringify(merged) !== JSON.stringify(local)) {
          store.replace(merged);
          local = store.state;
        }
      }
      const stateText = JSON.stringify(local);
      const now = new Date();
      const ics = calendarText(local, now);
      const day = now.toDateString();
      // push when data changed, or once a day so the calendar window keeps rolling forward
      if (stateText !== remoteText || meta.icsDay !== day || !meta.gistId) {
        const res = await pushGist({ token: tk, gistId: meta.gistId || undefined, files: { 'state.json': stateText, 'calendar.ics': ics, 'brief.md': briefMarkdown(local, now) } });
        meta.gistId = res.gistId;
        meta.owner = res.owner || meta.owner;
        meta.icsDay = day;
      }
      meta.lastAt = Date.now();
      writeMeta(meta);
    } catch (e) {
      error = e.message || 'Sync failed';
      console.warn('sync failed:', error);
    } finally {
      busy = false;
      emit();
      if (again) {
        again = false;
        setTimeout(run, 500);
      }
    }
  }

  return {
    status,
    calendarUrl: () => (meta.owner && meta.gistId ? rawUrl(meta.owner, meta.gistId, 'calendar.ics') : ''),
    async connect(tk) {
      tk = String(tk || '').trim();
      if (!/^(gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})$/.test(tk)) throw new Error('That does not look like a GitHub token');
      const { login } = await verifyToken({ token: tk });
      localStorage.setItem(TOKEN_KEY, tk);
      meta = { owner: login };
      writeMeta(meta);
      await run();
      if (error) {
        const msg = error;
        // a token that can't reach gists is useless: don't keep it around retrying
        if (/token|permission/i.test(msg)) this.disconnect();
        throw new Error(msg);
      }
      return login;
    },
    disconnect() {
      localStorage.removeItem(TOKEN_KEY);
      meta = {};
      writeMeta(meta);
      error = '';
      emit();
    },
    now: run,
    /** Debounced sync after local edits. */
    soon(ms = 4000) {
      if (!token()) return;
      clearTimeout(timer);
      timer = setTimeout(run, ms);
    },
  };
}
