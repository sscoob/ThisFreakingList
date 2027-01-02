// Small DOM helpers: escaping, icons, bottom sheets, toasts.

export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Normalize a user-entered URL, adding https:// for bare hostnames while keeping unsafe schemes blocked. */
export function normalizeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#].*)?$/i.test(s)) return safeUrl('https://' + s);
  return safeUrl(s);
}

/** Only http(s) links are ever rendered as hrefs. */
export function safeUrl(u) {
  try {
    const url = new URL(String(u || '').trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch {
    return '';
  }
}

const P = {
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  link: '<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 011-1h10"/>',
  home: '<path d="M4 11l8-7 8 7v9a1 1 0 01-1 1h-4v-6h-6v6H5a1 1 0 01-1-1z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  bell: '<path d="M6 16V11a6 6 0 0112 0v5l2 2H4z"/><path d="M10 21h4"/>',
  sync: '<path d="M20 11a8 8 0 00-14.5-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0014.5 4.5L20 16"/><path d="M20 20v-4h-4"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  download: '<path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14"/>',
  upload: '<path d="M12 15V4m0 0l-4 4m4-4l4 4M5 19h14"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 016.5 3H20v17H6.5A2.5 2.5 0 014 17.5z"/><path d="M4 17.5A2.5 2.5 0 016.5 15H20"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A7.5 7.5 0 019.5 4a8 8 0 1010.5 10.5z"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  external: '<path d="M14 5h5v5M10 14L19 5"/><path d="M19 13v5a1 1 0 01-1 1H6a1 1 0 01-1-1V6a1 1 0 011-1h5"/>',
  grip: '<circle cx="9" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.2" fill="currentColor" stroke="none"/>',
};

export function icon(name, size = 22) {
  return `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}

export const isTouch = () => matchMedia('(pointer: coarse)').matches;

export function resolveTheme(preference, systemLight) {
  if (preference === 'dark' || preference === 'light') return preference;
  return systemLight ? 'light' : 'dark';
}

// ---------------- sheets ----------------

function updateSheetFocus(root) {
  const locked = !!root.lastElementChild;
  document.body.classList.toggle('locked', locked);
  for (const el of document.querySelectorAll('#view, #quick, .tabbar')) el.inert = locked;
  for (const sheet of root.children) sheet.inert = sheet !== root.lastElementChild;
}

/**
 * Bottom sheet with a form.
 * actions: [{ label, kind: 'primary'|'danger'|'ghost', onClick(data, form) -> false keeps it open }]
 */
export function openSheet({ title, body, actions = [], onOpen }) {
  const root = document.getElementById('sheets');
  document.getElementById('toast')?.classList.remove('show'); // an old toast must not cover the form
  const wrap = document.createElement('div');
  wrap.className = 'backdrop';
  wrap.innerHTML = `
    <form class="sheet" role="dialog" tabindex="-1" aria-modal="true" aria-label="${esc(title)}" novalidate>
      <div class="sheet-grip" aria-hidden="true"></div>
      <div class="sheet-h"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div class="sheet-b">${body}</div>
      <div class="sheet-f">${actions
        .map((a, i) => `<button type="${a.kind === 'primary' ? 'submit' : 'button'}" class="btn ${a.kind || ''}" data-i="${i}">${esc(a.label)}</button>`)
        .join('')}</div>
    </form>`;
  const form = wrap.querySelector('form');
  const prevFocus = document.activeElement;
  const first = form.querySelector('[autofocus]');
  if (isTouch()) first?.removeAttribute('autofocus');
  root.appendChild(wrap);
  updateSheetFocus(root);

  function close() {
    if (!wrap.isConnected) return;
    wrap.remove();
    updateSheetFocus(root);
    document.removeEventListener('keydown', onKey);
    if (!root.lastElementChild && !isTouch()) prevFocus?.focus({ preventScroll: true });
  }
  let running = false; // a double click must not run an action twice
  async function run(i) {
    const a = actions[i];
    if (!a || running) return;
    running = true;
    const data = Object.fromEntries(new FormData(form));
    try {
      const keep = await a.onClick?.(data, form);
      if (keep !== false) close();
    } catch (e) {
      console.error(e);
      toast(e.message || 'Something went wrong');
    } finally {
      running = false;
    }
  }
  function onKey(e) {
    if (e.key === 'Escape' && root.lastElementChild === wrap) close();
  }
  document.addEventListener('keydown', onKey);
  let downOnBackdrop = false;
  wrap.addEventListener('pointerdown', (e) => {
    downOnBackdrop = e.target === wrap;
  });
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap && downOnBackdrop) close();
    downOnBackdrop = false;
  });
  // Swipe down on the mobile sheet header (or body when scrolled to top) to dismiss with one thumb.
  const bodyEl = form.querySelector('.sheet-b');
  let dragX = null;
  let dragY = null;
  let dragDelta = 0;
  form.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || window.innerWidth >= 640) return;
    const onHeader = !!e.target.closest('.sheet-grip, .sheet-h');
    if (onHeader || (bodyEl.contains(e.target) && bodyEl.scrollTop <= 0 && !e.target.closest('textarea, select'))) {
      dragX = e.touches[0].clientX;
      dragY = e.touches[0].clientY;
      dragDelta = 0;
    }
  }, { passive: true });
  form.addEventListener('touchmove', (e) => {
    if (dragY === null) return;
    const dx = e.touches[0].clientX - dragX;
    const dy = e.touches[0].clientY - dragY;
    if (dragDelta === 0 && Math.abs(dx) > Math.abs(dy)) {
      dragX = dragY = null;
      return;
    }
    if (dy <= 0) {
      if (dragDelta > 0) {
        dragDelta = 0;
        form.style.transform = '';
        wrap.style.background = '';
      }
      return;
    }
    if (bodyEl.scrollTop > 0) {
      dragX = dragY = null;
      return;
    }
    dragDelta = dy;
    form.classList.add('dragging');
    form.style.transform = `translateY(${dy}px)`;
    const fade = Math.max(0.12, 0.56 * (1 - dy / 340));
    wrap.style.background = `rgb(0 0 0 / ${fade.toFixed(2)})`;
  }, { passive: true });
  const endDrag = () => {
    if (dragY === null) return;
    dragX = dragY = null;
    form.classList.remove('dragging');
    if (dragDelta > 90) {
      close();
    } else {
      form.style.transform = '';
      wrap.style.background = '';
    }
    dragDelta = 0;
  };
  form.addEventListener('touchend', endDrag, { passive: true });
  form.addEventListener('touchcancel', endDrag, { passive: true });
  wrap.querySelector('[data-close]').addEventListener('click', close);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const i = actions.findIndex((a) => a.kind === 'primary');
    if (i >= 0) run(i);
  });
  form.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-i]');
    if (b && b.type !== 'submit') run(Number(b.dataset.i));
  });
  onOpen?.(form, close);
  (first && !isTouch() ? first : form).focus({ preventScroll: true });
  return { form, close };
}

export function confirmSheet(title, message, label = 'Confirm', kind = 'danger') {
  return new Promise((resolve) => {
    let done = false;
    const { form } = openSheet({
      title,
      body: `<p class="muted">${esc(message)}</p>`,
      actions: [
        { label: 'Cancel', kind: 'ghost', onClick: () => { done = true; resolve(false); } },
        { label, kind, onClick: () => { done = true; resolve(true); } },
      ],
    });
    // closing with X / backdrop / Escape counts as cancel
    new MutationObserver((_, obs) => {
      if (!form.isConnected) {
        obs.disconnect();
        if (!done) resolve(false);
      }
    }).observe(document.getElementById('sheets'), { childList: true });
  });
}

// ---------------- toast ----------------

let toastTimer;

export function toast(message, { action, onAction, ms = 5000 } = {}) {
  const el = document.getElementById('toast');
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button" class="toast-act">${esc(action)}</button>` : ''}`;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
  const btn = el.querySelector('.toast-act');
  if (btn) {
    btn.onclick = () => {
      el.classList.remove('show');
      onAction?.();
    };
  }
}

/** Save a file: share sheet on phones (works in installed iOS apps), download elsewhere. */
export async function saveFile(name, text, type) {
  const file = new File([text], name, { type });
  if (isTouch() && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
