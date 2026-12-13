# ThisFreakingList

A tiny, free, offline-first PWA for students: class schedule, deadlines, a packing list for face-to-face days, and reminders that actually ring.

- **Today** — what's now/next, tomorrow's face-to-face trip (leave-by time + packing progress), everything due this week.
- **Quick add** — type `cprog quiz 3 fri 11:59pm`, `final exam comp lab dec 19 7-9am F409`, or `no classes tomorrow`.
- **Week** — weekly classes, per-date changes (holiday, suspended, all online). Paste a whole schedule at once.
- **Pack** — checklist for the next face-to-face day; items can be limited to days with a certain course; resets each trip.
- **Done history** — finished tasks grouped by week, one tap to restore.
- **Reminders** — in-app notifications while open, plus a calendar feed (.ics with alarms) your phone's Calendar rings even when the app is closed.
- **Sync** — optional, through a secret GitHub Gist (your token, your account). Last-write-wins per item with tombstones; a fresh device never overwrites real data.
- **Agent CLI** — `node tools/tfl.mjs brief|list|add|done|day` for AI agents and terminals, same parser and sync.

No accounts, no server, no build step, no dependencies. Data stays in your browser (and your gist if you turn sync on).

## Run locally

```
node tools/serve.mjs          # http://127.0.0.1:5178/
node --test tests/            # unit tests
node tools/e2e.mjs            # two-device UI test in headless Edge/Chrome
```

## Release

1. Bump `VERSION` in `js/app.js` **and** `sw.js` (a test enforces they match and that every file is cached).
2. `node --test tests/` and `node tools/e2e.mjs` must pass.
3. Push to `main` — GitHub Pages serves the repo root.
