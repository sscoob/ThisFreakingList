// In-app reminders: while the app is open, fire due alarms as system notifications (if allowed)
// and in-app toasts. Reliable closed-app alerts come from the calendar feed.

import { remindersBetween } from './engine.js';
import { toast } from './ui.js';

const FIRED_KEY = 'tfl.fired';
const LATE_MS = 10 * 60000; // still fire if we were up to 10 min late (tab asleep)

function loadFired() {
  try {
    return JSON.parse(localStorage.getItem(FIRED_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function saveFired(map) {
  const cutoff = Date.now() - 3 * 86400000;
  for (const k of Object.keys(map)) if (map[k] < cutoff) delete map[k];
  try {
    localStorage.setItem(FIRED_KEY, JSON.stringify(map));
  } catch {
    /* storage full or blocked: worst case a reminder repeats */
  }
}

export const notifySupported = () => 'Notification' in globalThis && 'serviceWorker' in navigator;

export function notifyState() {
  if (!notifySupported()) return 'not supported in this browser (install the app first on iPhone)';
  if (Notification.permission === 'granted') return 'on';
  if (Notification.permission === 'denied') return 'blocked — allow notifications in your browser/phone settings';
  return 'off';
}

export async function requestNotify() {
  if (!notifySupported()) return 'unsupported';
  return Notification.requestPermission();
}

async function show(title, body, tag) {
  if (!notifySupported() || Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) {
      await reg.showNotification(title, { body, tag, icon: 'icons/icon-192.png', badge: 'icons/favicon-32.png' });
      return true;
    }
    new Notification(title, { body, tag });
    return true;
  } catch (e) {
    console.warn('notification failed', e);
    return false;
  }
}

export function startReminders(getState) {
  // never look back past app start (minus 2 min), so opening the app does not dump old alerts
  const startedAt = Date.now() - 2 * 60000;
  async function tick() {
    const now = new Date();
    const from = new Date(Math.max(startedAt, now.getTime() - LATE_MS));
    const due = remindersBetween(getState(), from, now, now);
    if (!due.length) return;
    const fired = loadFired();
    let changed = false;
    for (const r of due) {
      if (fired[r.key]) continue;
      fired[r.key] = r.at;
      changed = true;
      const sys = await show(r.title, r.body, r.key);
      if (document.visibilityState === 'visible' || !sys) toast(`${r.title} — ${r.body}`, { ms: 9000 });
    }
    if (changed) saveFired(fired);
  }
  tick();
  const id = setInterval(tick, 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tick();
  });
  return () => clearInterval(id);
}
