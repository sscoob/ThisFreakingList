const API_BASE = 'https://api.github.com';
const MAX_GIST_PAGES = 5;
const GISTS_PER_PAGE = 100;
const FETCH_TIMEOUT_MS = 20000;

export const GIST_DESCRIPTION = 'ThisFreakingList sync - do not edit by hand';

function createSyncError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function getHeader(res, name) {
  const headers = res && res.headers;
  if (!headers) return null;
  if (typeof headers.get === 'function') {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return v == null ? null : String(v);
    }
  }
  return null;
}

function hasNextPageLink(res) {
  const link = getHeader(res, 'link');
  return typeof link === 'string' && /rel="next"/i.test(link);
}

function mapStatusError(res) {
  const status = typeof res.status === 'number' ? res.status : 0;

  if (status === 401) {
    return createSyncError('GitHub token is invalid or expired', status);
  }

  if (status === 403 || status === 429) {
    const remaining = getHeader(res, 'x-ratelimit-remaining');
    if (remaining === '0') {
      return createSyncError('GitHub rate limit hit, try again later', status);
    }
    return createSyncError('Token lacks the gist permission', status);
  }

  if (status === 404) {
    return createSyncError('Sync gist not found (deleted?)', status);
  }

  if (status === 422) {
    return createSyncError('GitHub rejected the data', status);
  }

  return createSyncError(`GitHub error ${status}`, status);
}

function authHeaders(token, extra = {}) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    ...extra,
  };
}

async function safeFetch(fetchImpl, url, init, timeoutMs = FETCH_TIMEOUT_MS) {
  let res;
  const ctrl = !init?.signal && timeoutMs > 0 && typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    // no-store: GitHub sends max-age=60, and a stale pull followed by a push would drop the other device's edits
    res = await fetchImpl(url, { cache: 'no-store', ...init, ...(ctrl ? { signal: ctrl.signal } : {}) });
  } catch {
    if (ctrl?.signal.aborted) {
      throw createSyncError('Sync timed out — try again', 0);
    }
    throw createSyncError('Offline or GitHub unreachable', 0);
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!res || !res.ok) {
    throw mapStatusError(res || { status: 0 });
  }

  return res;
}

function timestampValue(iso) {
  if (typeof iso !== 'string') return 0;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export async function verifyToken({ token, fetchImpl = globalThis.fetch } = {}) {
  const res = await safeFetch(fetchImpl, `${API_BASE}/user`, {
    method: 'GET',
    headers: authHeaders(token),
  });
  const data = await res.json();
  return { login: data.login };
}

export async function findGist({ token, fetchImpl = globalThis.fetch } = {}) {
  const matches = [];

  for (let page = 1; page <= MAX_GIST_PAGES; page += 1) {
    const url = `${API_BASE}/gists?per_page=${GISTS_PER_PAGE}&page=${page}`;
    const res = await safeFetch(fetchImpl, url, {
      method: 'GET',
      headers: authHeaders(token),
    });
    const list = await res.json();

    if (!Array.isArray(list) || list.length === 0) {
      break;
    }

    for (const gist of list) {
      if (gist && gist.description === GIST_DESCRIPTION) {
        matches.push(gist);
      }
    }

    if (list.length < GISTS_PER_PAGE && !hasNextPageLink(res)) {
      break;
    }
  }

  if (matches.length === 0) {
    return null;
  }

  let newest = matches[0];
  let newestTime = timestampValue(newest.updated_at);

  for (let i = 1; i < matches.length; i += 1) {
    const candidate = matches[i];
    const candidateTime = timestampValue(candidate.updated_at);
    if (candidateTime > newestTime) {
      newest = candidate;
      newestTime = candidateTime;
    }
  }

  return newest.id;
}

export async function pushGist({ token, gistId, files, fetchImpl = globalThis.fetch } = {}) {
  const payloadFiles = {};
  for (const [name, content] of Object.entries(files || {})) {
    if (typeof content !== 'string' || content === '') continue;
    payloadFiles[name] = { content };
  }

  const isUpdate = Boolean(gistId);
  const url = isUpdate
    ? `${API_BASE}/gists/${encodeURIComponent(gistId)}`
    : `${API_BASE}/gists`;

  const body = isUpdate
    ? { files: payloadFiles }
    : { description: GIST_DESCRIPTION, public: false, files: payloadFiles };

  const res = await safeFetch(fetchImpl, url, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: authHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });

  const data = await res.json();
  return {
    gistId: data.id,
    owner: data.owner && data.owner.login ? data.owner.login : '',
    updatedAt: data.updated_at || null,
  };
}

export async function pullGist({ token, gistId, filename, fetchImpl = globalThis.fetch } = {}) {
  const url = `${API_BASE}/gists/${encodeURIComponent(gistId)}`;
  const res = await safeFetch(fetchImpl, url, {
    method: 'GET',
    headers: authHeaders(token),
  });

  const data = await res.json();
  const owner = data.owner && data.owner.login ? data.owner.login : '';
  const updatedAt = data.updated_at || null;
  const file = data.files && data.files[filename];

  if (!file) {
    return { content: null, owner, updatedAt };
  }

  if (file.truncated && file.raw_url) {
    const rawRes = await safeFetch(fetchImpl, file.raw_url, {
      method: 'GET',
    });
    const rawContent = await rawRes.text();
    return { content: rawContent, owner, updatedAt };
  }

  return {
    content: typeof file.content === 'string' ? file.content : null,
    owner,
    updatedAt,
  };
}

export function rawUrl(owner, gistId, filename) {
  return `https://gist.githubusercontent.com/${owner}/${gistId}/raw/${filename}`;
}
