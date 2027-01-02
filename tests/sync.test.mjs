import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GIST_DESCRIPTION,
  verifyToken,
  findGist,
  pushGist,
  pullGist,
  rawUrl,
} from '../js/sync.js';

const SECRET_TOKEN = 'ghp_' + 'x'.repeat(36);

function mockResponse({ status = 200, jsonData = null, textData = '', headers = {} } = {}) {
  const h = new Headers(headers);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: h,
    async json() {
      return jsonData;
    },
    async text() {
      return textData;
    },
  };
}

test('GIST_DESCRIPTION and rawUrl match expected format', () => {
  assert.equal(GIST_DESCRIPTION, 'ThisFreakingList sync - do not edit by hand');
  assert.equal(
    rawUrl('scoob', 'abc123', 'calendar.ics'),
    'https://gist.githubusercontent.com/scoob/abc123/raw/calendar.ics',
  );
});

test('verifyToken sends expected GitHub headers and returns login', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return mockResponse({ jsonData: { login: 'scoob' } });
  };

  const result = await verifyToken({ token: SECRET_TOKEN, fetchImpl });
  assert.deepEqual(result, { login: 'scoob' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.github.com/user');
  assert.equal(calls[0].init.headers.Accept, 'application/vnd.github+json');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${SECRET_TOKEN}`);
  assert.equal(calls[0].init.headers['X-GitHub-Api-Version'], '2022-11-28');
});

test('pushGist creates new private gist (POST) and skips empty-string files', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return mockResponse({
      status: 201,
      jsonData: {
        id: 'new-gist-1',
        owner: { login: 'scoob' },
        updated_at: '2026-12-13T10:00:00Z',
      },
    });
  };

  const res = await pushGist({
    token: SECRET_TOKEN,
    gistId: null,
    files: {
      'state.json': '{"ok":true}',
      'calendar.ics': '',
      'brief.md': '# Brief',
    },
    fetchImpl,
  });

  assert.deepEqual(res, {
    gistId: 'new-gist-1',
    owner: 'scoob',
    updatedAt: '2026-12-13T10:00:00Z',
  });
  assert.equal(calls[0].url, 'https://api.github.com/gists');
  assert.equal(calls[0].init.method, 'POST');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(sent.description, GIST_DESCRIPTION);
  assert.equal(sent.public, false);
  assert.deepEqual(sent.files, {
    'state.json': { content: '{"ok":true}' },
    'brief.md': { content: '# Brief' },
  });
});

test('pushGist updates existing gist (PATCH) and skips empty-string files', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return mockResponse({
      jsonData: {
        id: 'existing-42',
        owner: { login: 'scoob' },
        updated_at: '2026-12-13T12:00:00Z',
      },
    });
  };

  const res = await pushGist({
    token: SECRET_TOKEN,
    gistId: 'existing-42',
    files: {
      'state.json': '{"v":2}',
      'empty.txt': '',
    },
    fetchImpl,
  });

  assert.deepEqual(res, {
    gistId: 'existing-42',
    owner: 'scoob',
    updatedAt: '2026-12-13T12:00:00Z',
  });
  assert.equal(calls[0].url, 'https://api.github.com/gists/existing-42');
  assert.equal(calls[0].init.method, 'PATCH');
  const sent = JSON.parse(calls[0].init.body);
  assert.equal('description' in sent, false);
  assert.equal('public' in sent, false);
  assert.deepEqual(sent.files, {
    'state.json': { content: '{"v":2}' },
  });
});

test('pullGist returns content, handles missing file, and fetches raw_url when truncated', async () => {
  // 1) Normal file
  const normal = await pullGist({
    token: SECRET_TOKEN,
    gistId: 'g1',
    filename: 'state.json',
    fetchImpl: async () =>
      mockResponse({
        jsonData: {
          owner: { login: 'scoob' },
          updated_at: '2026-12-13T11:00:00Z',
          files: {
            'state.json': { content: '{"a":1}', truncated: false },
          },
        },
      }),
  });
  assert.deepEqual(normal, {
    content: '{"a":1}',
    owner: 'scoob',
    updatedAt: '2026-12-13T11:00:00Z',
  });

  // 2) Missing file
  const missing = await pullGist({
    token: SECRET_TOKEN,
    gistId: 'g1',
    filename: 'absent.json',
    fetchImpl: async () =>
      mockResponse({
        jsonData: {
          owner: { login: 'scoob' },
          updated_at: '2026-12-13T11:00:00Z',
          files: {},
        },
      }),
  });
  assert.deepEqual(missing, {
    content: null,
    owner: 'scoob',
    updatedAt: '2026-12-13T11:00:00Z',
  });

  // 3) Truncated file -> fetches raw_url
  const rawCalls = [];
  const truncated = await pullGist({
    token: SECRET_TOKEN,
    gistId: 'g1',
    filename: 'state.json',
    fetchImpl: async (url) => {
      rawCalls.push(url);
      if (url.startsWith('https://api.github.com/gists/')) {
        return mockResponse({
          jsonData: {
            owner: { login: 'scoob' },
            updated_at: '2026-12-13T11:30:00Z',
            files: {
              'state.json': {
                content: 'partial...',
                truncated: true,
                raw_url: 'https://gist.githubusercontent.com/scoob/g1/raw/rev1/state.json',
              },
            },
          },
        });
      }
      return mockResponse({ textData: 'FULL_TRUNCATED_CONTENT_HERE' });
    },
  });

  assert.equal(rawCalls.length, 2);
  assert.equal(rawCalls[1], 'https://gist.githubusercontent.com/scoob/g1/raw/rev1/state.json');
  assert.deepEqual(truncated, {
    content: 'FULL_TRUNCATED_CONTENT_HERE',
    owner: 'scoob',
    updatedAt: '2026-12-13T11:30:00Z',
  });
});

test('findGist paginates up to 5 pages and picks the most recently updated match', async () => {
  const filler = (prefix) =>
    Array.from({ length: 99 }, (_, i) => ({
      id: `${prefix}-${i}`,
      description: 'other gist',
      updated_at: '2026-12-01T00:00:00Z',
    }));

  const pages = {
    1: [
      ...filler('p1'),
      { id: 'match-old', description: GIST_DESCRIPTION, updated_at: '2026-12-10T00:00:00Z' },
    ],
    2: [
      ...filler('p2'),
      { id: 'match-newest', description: GIST_DESCRIPTION, updated_at: '2026-12-13T20:00:00Z' },
    ],
    3: [
      ...filler('p3'),
      { id: 'match-mid', description: GIST_DESCRIPTION, updated_at: '2026-12-12T00:00:00Z' },
    ],
    4: Array.from({ length: 100 }, (_, i) => ({
      id: `p4-${i}`,
      description: 'unrelated',
      updated_at: '2026-12-01T00:00:00Z',
    })),
    5: Array.from({ length: 100 }, (_, i) => ({
      id: `p5-${i}`,
      description: 'unrelated',
      updated_at: '2026-12-01T00:00:00Z',
    })),
    6: [
      { id: 'match-page6-ignored', description: GIST_DESCRIPTION, updated_at: '2027-01-01T00:00:00Z' },
    ],
  };

  const requestedUrls = [];
  const id = await findGist({
    token: SECRET_TOKEN,
    fetchImpl: async (url) => {
      requestedUrls.push(url);
      const u = new URL(url);
      const page = Number(u.searchParams.get('page') || '1');
      assert.equal(u.searchParams.get('per_page'), '100');
      return mockResponse({ jsonData: pages[page] || [] });
    },
  });

  assert.equal(requestedUrls.length, 5, 'Must stop at 5 pages max');
  assert.equal(id, 'match-newest');

  // Returns null when no gist matches
  const none = await findGist({
    token: SECRET_TOKEN,
    fetchImpl: async () =>
      mockResponse({
        jsonData: [{ id: 'x', description: 'something else', updated_at: '2026-12-13T00:00:00Z' }],
      }),
  });
  assert.equal(none, null);
});

test('maps every error status and network failure without ever leaking the token', async () => {
  const cases = [
    {
      name: 'network TypeError',
      fetchImpl: async () => {
        throw new TypeError(`Failed to fetch with ${SECRET_TOKEN}`);
      },
      expectedStatus: 0,
      expectedMessage: 'Offline or GitHub unreachable',
    },
    {
      name: '401 invalid token',
      fetchImpl: async () => mockResponse({ status: 401 }),
      expectedStatus: 401,
      expectedMessage: 'GitHub token is invalid or expired',
    },
    {
      name: '403 rate limited',
      fetchImpl: async () =>
        mockResponse({ status: 403, headers: { 'x-ratelimit-remaining': '0' } }),
      expectedStatus: 403,
      expectedMessage: 'GitHub rate limit hit, try again later',
    },
    {
      name: '429 rate limited',
      fetchImpl: async () =>
        mockResponse({ status: 429, headers: { 'x-ratelimit-remaining': '0' } }),
      expectedStatus: 429,
      expectedMessage: 'GitHub rate limit hit, try again later',
    },
    {
      name: '403 missing scope',
      fetchImpl: async () =>
        mockResponse({ status: 403, headers: { 'x-ratelimit-remaining': '4999' } }),
      expectedStatus: 403,
      expectedMessage: 'Token lacks the gist permission',
    },
    {
      name: '429 without zero remaining',
      fetchImpl: async () => mockResponse({ status: 429 }),
      expectedStatus: 429,
      expectedMessage: 'Token lacks the gist permission',
    },
    {
      name: '404 not found',
      fetchImpl: async () => mockResponse({ status: 404 }),
      expectedStatus: 404,
      expectedMessage: 'Sync gist not found (deleted?)',
    },
    {
      name: '422 unprocessable',
      fetchImpl: async () => mockResponse({ status: 422 }),
      expectedStatus: 422,
      expectedMessage: 'GitHub rejected the data',
    },
    {
      name: '502 other status',
      fetchImpl: async () => mockResponse({ status: 502 }),
      expectedStatus: 502,
      expectedMessage: 'GitHub error 502',
    },
  ];

  for (const tc of cases) {
    await assert.rejects(
      () => verifyToken({ token: SECRET_TOKEN, fetchImpl: tc.fetchImpl }),
      (err) => {
        assert.ok(err instanceof Error, `${tc.name}: must throw Error`);
        assert.equal(err.status, tc.expectedStatus, `${tc.name}: status mismatch`);
        assert.equal(err.message, tc.expectedMessage, `${tc.name}: message mismatch`);
        assert.equal(
          err.message.includes(SECRET_TOKEN),
          false,
          `${tc.name}: token leaked in message`,
        );
        return true;
      },
    );
  }
});

test('passes AbortSignal to fetchImpl so hung requests can time out cleanly', async () => {
  let seenSignal = null;
  await verifyToken({
    token: SECRET_TOKEN,
    fetchImpl: async (_url, init) => {
      seenSignal = init.signal;
      return mockResponse({ jsonData: { login: 'scoob' } });
    },
  });
  assert.ok(seenSignal instanceof AbortSignal);
  assert.equal(seenSignal.aborted, false);
});
