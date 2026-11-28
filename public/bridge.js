// Review bridge. Injected into an artifact's HTML pages only while a reviewer has it open in the
// dashboard's review view (see serveArtifactObject in server.js). It draws the comment pins on
// the page and, in comment mode, reports the element the reviewer clicks. It talks to nobody but
// its parent window, and only when that parent is the dashboard origin named on the script tag.
(() => {
  'use strict';
  if (window.parent === window || window.__airtefactBridge) return;
  window.__airtefactBridge = true;

  const script = document.currentScript;
  const DASHBOARD = script && script.getAttribute('data-dashboard-origin');
  if (!DASHBOARD) return;

  const send = (type, data) => window.parent.postMessage({ source: 'airtefact', type, ...data }, DASHBOARD);

  // index.html for /a/<slug> and /a/<slug>/, the file path inside a zip site otherwise.
  function currentPagePath() {
    const rest = location.pathname.split('/').slice(3).map(decodeURIComponent).join('/');
    return rest === '' || rest.endsWith('/') ? rest + 'index.html' : rest;
  }
  const PAGE = currentPagePath();

  // A selector that finds this element again: its id when the id is unique, else a path of
  // :nth-of-type steps from the nearest ancestor with a unique id, or from <html>.
  function cssEscape(v) {
    return window.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c);
  }
  function uniqueId(el) {
    if (!el.id) return null;
    const sel = '#' + cssEscape(el.id);
    try {
      return document.querySelectorAll(sel).length === 1 ? sel : null;
    } catch {
      return null;
    }
  }
  function buildSelector(el) {
    const own = uniqueId(el);
    if (own) return own;
    const steps = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement) {
      const id = uniqueId(node);
      if (id) {
        steps.unshift(id);
        return steps.join(' > ');
      }
      const tag = node.tagName.toLowerCase();
      let n = 1;
      for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
        if (sib.tagName === node.tagName) n++;
      }
      steps.unshift(`${tag}:nth-of-type(${n})`);
      node = node.parentElement;
    }
    steps.unshift('html');
    return steps.join(' > ');
  }
  function find(selector) {
    try {
      return document.querySelector(selector);
    } catch {
      return null;
    }
  }

  // Everything the bridge draws lives in a closed shadow root on <html>, so the page's styles
  // cannot reach it and its styles cannot reach the page.
  const host = document.createElement('airtefact-review');
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .pin { position: fixed; width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 50% 50% 50% 4px;
      background: #e8590c; color: #fff; font: 600 12px/26px system-ui, sans-serif; text-align: center;
      box-shadow: 0 1px 4px rgba(0,0,0,.35), 0 0 0 2px #fff; cursor: pointer; pointer-events: auto;
      transition: transform .15s; }
    .pin.resolved { background: #868e96; }
    .pin.draft { background: #1971c2; }
    .pin.focus { transform: scale(1.35); }
    .hover { position: fixed; border: 2px solid #1971c2; background: rgba(25,113,194,.08); border-radius: 3px;
      pointer-events: none; display: none; }
  </style><div class="hover"></div><div class="pins"></div>`;
  const hoverBox = root.querySelector('.hover');
  const pinLayer = root.querySelector('.pins');
  (document.body || document.documentElement).ownerDocument.documentElement.appendChild(host);

  let threads = [];
  let commenting = false;
  let focused = null;

  function place() {
    const unanchored = [];
    pinLayer.textContent = '';
    for (const t of threads) {
      if (t.anchor.pagePath !== PAGE) continue;
      const el = find(t.anchor.selector);
      const rect = el && el.getClientRects().length ? el.getBoundingClientRect() : null;
      if (!rect) {
        unanchored.push(t.id);
        continue;
      }
      const pin = document.createElement('div');
      pin.className = 'pin' + (t.status === 'resolved' ? ' resolved' : '') + (t.id === 'draft' ? ' draft' : '') +
        (t.id === focused ? ' focus' : '');
      pin.textContent = t.id === 'draft' ? '+' : String(t.id);
      pin.style.left = `${rect.left + t.anchor.x * rect.width}px`;
      pin.style.top = `${rect.top + t.anchor.y * rect.height}px`;
      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        if (t.id !== 'draft') send('pin-clicked', { id: t.id });
      });
      pinLayer.appendChild(pin);
    }
    send('unanchored', { ids: unanchored });
  }

  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      place();
    });
  }
  addEventListener('scroll', schedule, { capture: true, passive: true });
  addEventListener('resize', schedule);
  new MutationObserver((records) => {
    // Our own redraws touch only the shadow root, which the observer does not see.
    if (records.length) schedule();
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });

  // Comment mode: highlight what is under the pointer, and turn the next click into an anchor
  // instead of letting it reach the page (a link would navigate, a button would act).
  function targetAt(e) {
    const el = e.target;
    return el && el.nodeType === 1 && el !== host ? el : null;
  }
  addEventListener('mousemove', (e) => {
    if (!commenting) return;
    const el = targetAt(e);
    if (!el) return;
    const r = el.getBoundingClientRect();
    Object.assign(hoverBox.style, {
      display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    });
  }, true);
  const swallow = (e) => {
    if (!commenting) return;
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };
  for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'submit']) {
    addEventListener(type, swallow, true);
  }
  addEventListener('click', (e) => {
    if (!commenting) return;
    swallow(e);
    const el = targetAt(e);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const clamp = (v) => Math.min(1, Math.max(0, v));
    send('picked', {
      anchor: {
        pagePath: PAGE,
        selector: buildSelector(el),
        x: r.width ? clamp((e.clientX - r.left) / r.width) : 0.5,
        y: r.height ? clamp((e.clientY - r.top) / r.height) : 0.5,
        excerpt: el.outerHTML.slice(0, 300),
      },
    });
  }, true);

  function setCommenting(on) {
    commenting = !!on;
    document.documentElement.style.cursor = commenting ? 'crosshair' : '';
    if (!commenting) hoverBox.style.display = 'none';
  }

  addEventListener('message', (e) => {
    if (e.source !== window.parent || e.origin !== DASHBOARD) return;
    const msg = e.data;
    if (!msg || msg.source !== 'airtefact') return;
    if (msg.type === 'mode') setCommenting(msg.commenting);
    else if (msg.type === 'threads') {
      threads = Array.isArray(msg.threads) ? msg.threads : [];
      place();
    } else if (msg.type === 'focus') {
      focused = msg.id;
      const t = threads.find((x) => x.id === msg.id);
      const el = t && t.anchor.pagePath === PAGE && find(t.anchor.selector);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      place();
    }
  });

  send('ready', { pagePath: PAGE });
})();
