// Release guards: the offline cache must list every app file, and versions must match,
// or installed phones keep running stale code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(root + p, 'utf8');

test('service worker caches every script, stylesheet and icon', () => {
  const sw = read('sw.js');
  for (const dir of ['js', 'css', 'icons']) {
    for (const f of readdirSync(root + dir)) assert.ok(sw.includes(`'${dir}/${f}'`), `sw.js SHELL is missing ${dir}/${f}`);
  }
});

test('sw.js VERSION matches app VERSION', () => {
  const app = /export const VERSION = '([^']+)'/.exec(read('js/app.js'))[1];
  const sw = /const VERSION = 'tfl-([^']+)'/.exec(read('sw.js'))[1];
  assert.equal(sw, app);
  assert.equal(app, '1.1.0');
});

test('no personal data in the public app files', () => {
  const files = ['index.html', 'sw.js', 'manifest.webmanifest', 'README.md', 'tools/e2e.mjs',
    ...['js', 'css', 'tests'].flatMap((dir) => readdirSync(root + dir).map((f) => `${dir}/${f}`))];
  // private words (school, names) live in the gitignored .private-terms file, one per line
  let terms = [];
  try {
    terms = read('.private-terms').split(/\r?\n/).map((t) => t.trim()).filter(Boolean);
  } catch {
    /* file is optional */
  }
  const generic = /teams\.microsoft\.com\/dl|ghp_[A-Za-z0-9]{30}|github_pat_[A-Za-z0-9_]{20}/i;
  for (const f of files) {
    let text = '';
    try {
      text = read(f);
    } catch {
      continue;
    }
    assert.ok(!generic.test(text), `${f} contains a token or meeting link`);
    for (const t of terms) {
      const re = new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      assert.ok(!re.test(text), `${f} contains a private term`);
    }
  }
});
