// Review view: the artifact in a frame, with pinned comment threads beside it.
//
// The dashboard calls window.AirtefactReview.open(...) from a row's menu. The artifact is loaded
// from its own origin with ?review=1, which makes the server add public/bridge.js to its pages;
// the bridge draws the pins and reports clicks over postMessage. Every comment read and write
// goes through this page's own authenticated API, never through the artifact.
(() => {
  'use strict';

  const POLL_MS = 15000;
  const REVIEWABLE = new Set(['html', 'jsx', 'tsx', 'md', 'zip']);

  const css = `
  .rv { position: fixed; inset: 0; z-index: 1000; display: grid; grid-template-columns: 1fr 360px;
    grid-template-rows: 48px 1fr; background: var(--espresso); color: var(--sand); font-family: var(--f-sans); }
  .rv-bar { grid-column: 1 / -1; display: flex; align-items: center; gap: 10px; padding: 0 12px;
    border-bottom: 1px solid var(--rim); background: var(--cocoa); }
  .rv-bar h2 { font: 600 14px var(--f-sans); color: var(--cream); margin: 0; flex: 1; min-width: 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rv-btn { font: 500 13px var(--f-sans); padding: 6px 12px; border-radius: var(--r-md); border: 1px solid var(--rim-strong);
    background: var(--field); color: var(--sand); cursor: pointer; }
  .rv-btn:hover { border-color: var(--taupe); color: var(--cream); }
  .rv-btn.on { background: var(--molten); border-color: var(--molten); color: #fff; }
  .rv-btn.small { padding: 3px 8px; font-size: 12px; }
  .rv-btn.ghost { background: transparent; border-color: transparent; color: var(--taupe); }
  .rv-check { font-size: 13px; color: var(--taupe); display: flex; align-items: center; gap: 6px; }
  .rv-stage { position: relative; background: #fff; }
  .rv-stage iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; }
  .rv-msg { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center;
    background: var(--espresso); color: var(--taupe); font-size: 14px; line-height: 1.5; }
  .rv-panel { border-left: 1px solid var(--rim); overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  .rv-hint { font-size: 13px; color: var(--taupe); line-height: 1.5; }
  .rv-card { border: 1px solid var(--rim); border-radius: var(--r-lg); background: var(--cocoa); padding: 10px; }
  .rv-card.focus { border-color: var(--molten); box-shadow: 0 0 0 1px var(--molten); }
  .rv-card.resolved { opacity: .65; }
  .rv-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; font-size: 12px; color: var(--taupe); }
  .rv-num { background: var(--molten); color: #fff; border-radius: 999px; min-width: 22px; height: 22px; display: inline-grid;
    place-items: center; font-weight: 600; font-size: 12px; cursor: pointer; }
  .rv-card.resolved .rv-num { background: var(--taupe-dim); }
  .rv-tag { border: 1px solid var(--rim-strong); border-radius: var(--r-sm); padding: 0 5px; font-size: 11px; }
  .rv-tag.agent { color: var(--steel); border-color: var(--steel); }
  .rv-c { margin: 8px 0; }
  .rv-c-meta { font-size: 12px; color: var(--taupe); display: flex; gap: 6px; align-items: center; }
  .rv-c-body { font-size: 14px; color: var(--cream); white-space: pre-wrap; word-break: break-word; margin-top: 2px; }
  .rv-panel textarea { width: 100%; min-height: 60px; resize: vertical; font: 14px var(--f-sans); }
  .rv-row { display: flex; gap: 6px; justify-content: flex-end; margin-top: 6px; flex-wrap: wrap; }
  .rv-err { color: var(--brick); font-size: 13px; }
  `;

  let styled = false;
  function addStyle() {
    if (styled) return;
    styled = true;
    const s = document.createElement('style');
    s.textContent = css;
    document.head.appendChild(s);
  }

  function el(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') n.className = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids) if (kid !== null && kid !== undefined && kid !== false) n.append(kid);
    return n;
  }

  const when = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  };

  function open({ slug, title, url, headers }, { onClose } = {}) {
    addStyle();
    const api = (path, init = {}) => fetch('/api/artifacts/' + encodeURIComponent(slug) + '/comments' + path, {
      cache: 'no-store', ...init, headers: { ...headers, ...(init.headers || {}) },
    }).then(async (res) => {
      if (res.status === 204) return null;
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
      return body;
    });

    const frameUrl = new URL(url, location.href);
    frameUrl.searchParams.set('review', '1');
    frameUrl.searchParams.set('raw', '1');
    const artifactOrigin = frameUrl.origin;

    let threads = [];
    let showResolved = false;
    let commenting = false;
    let draft = null; // { anchor }
    let focused = null;
    let pagePath = null;
    let unanchored = new Set();
    let bridgeReady = false;
    let error = '';

    const commentBtn = el('button', { class: 'rv-btn', type: 'button', onclick: () => setCommenting(!commenting) }, 'Comment');
    const resolvedBox = el('input', { type: 'checkbox', onchange: () => { showResolved = resolvedBox.checked; syncBridge(); render(); } });
    const panel = el('div', { class: 'rv-panel' });
    const stage = el('div', { class: 'rv-stage' });
    const root = el('div', { class: 'rv', role: 'dialog', 'aria-label': 'Review ' + title },
      el('div', { class: 'rv-bar' },
        el('button', { class: 'rv-btn ghost', type: 'button', title: 'Close', onclick: close }, '✕'),
        el('h2', {}, title),
        commentBtn,
        el('label', { class: 'rv-check' }, resolvedBox, 'Show resolved'),
        el('a', { class: 'rv-btn', href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Open ↗')),
      stage,
      panel);

    let frame = null;
    if (artifactOrigin === location.origin) {
      // Same origin as the dashboard: a script in the artifact could reach into this page and
      // act as the signed-in admin. Refuse rather than frame it.
      stage.append(el('div', { class: 'rv-msg' },
        'Review needs artifacts on their own host. Set BASE_URL to the artifact host and DASHBOARD_URL to this ' +
        'dashboard (see docs/deploy.md).'));
    } else {
      frame = el('iframe', {
        src: frameUrl.href,
        title: title,
        sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads',
        allow: 'fullscreen; clipboard-write',
      });
      stage.append(frame);
    }
    document.body.append(root);
    document.documentElement.style.overflow = 'hidden';

    // Nothing goes to the frame before its bridge says it is there: until then the frame may
    // still hold about:blank, or a page that is not the artifact at all.
    const toBridge = (type, data = {}) => {
      if (bridgeReady && frame && frame.contentWindow) {
        frame.contentWindow.postMessage({ source: 'airtefact', type, ...data }, artifactOrigin);
      }
    };
    const visible = () => threads.filter((t) => showResolved || t.status === 'open');
    const syncBridge = () => {
      const list = visible().map((t) => ({ id: t.id, status: t.status, anchor: t.anchor }));
      if (draft) list.push({ id: 'draft', status: 'open', anchor: draft.anchor });
      toBridge('threads', { threads: list });
    };

    function setCommenting(on) {
      commenting = on;
      commentBtn.classList.toggle('on', on);
      commentBtn.textContent = on ? 'Click an element…' : 'Comment';
      toBridge('mode', { commenting: on });
    }

    function onMessage(e) {
      if (!frame || e.source !== frame.contentWindow || e.origin !== artifactOrigin) return;
      const msg = e.data;
      if (!msg || msg.source !== 'airtefact') return;
      if (msg.type === 'ready') {
        bridgeReady = true;
        pagePath = msg.pagePath;
        toBridge('mode', { commenting });
        syncBridge();
        render();
      } else if (msg.type === 'picked') {
        draft = { anchor: msg.anchor };
        setCommenting(false);
        syncBridge();
        render();
        panel.querySelector('textarea')?.focus();
      } else if (msg.type === 'pin-clicked') {
        focus(msg.id);
      } else if (msg.type === 'unanchored') {
        unanchored = new Set(msg.ids);
        render();
      }
    }
    window.addEventListener('message', onMessage);

    function focus(id) {
      focused = id;
      toBridge('focus', { id });
      render();
      panel.querySelector(`[data-thread="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    async function act(fn) {
      try {
        error = '';
        await fn();
        await load();
      } catch (err) {
        error = err.message || String(err);
        render();
      }
    }

    function threadCard(t) {
      const reply = el('textarea', { placeholder: 'Reply…', rows: '2', 'data-key': 'reply-' + t.id });
      const where = t.anchor.pagePath !== pagePath && pagePath
        ? el('span', { class: 'rv-tag' }, 'on ' + t.anchor.pagePath)
        : unanchored.has(t.id) ? el('span', { class: 'rv-tag', title: 'The element this pin was on is not on the page any more' }, 'not found') : null;
      return el('div', { class: 'rv-card' + (t.status === 'resolved' ? ' resolved' : '') + (focused === t.id ? ' focus' : ''), 'data-thread': String(t.id) },
        el('div', { class: 'rv-head' },
          el('span', { class: 'rv-num', title: 'Show on the page', onclick: () => focus(t.id) }, String(t.id)),
          el('span', {}, t.status === 'resolved' ? 'Resolved' : 'Open'),
          where),
        ...t.comments.map((c) => el('div', { class: 'rv-c' },
          el('div', { class: 'rv-c-meta' },
            el('span', {}, c.author.name),
            c.author.kind === 'agent' ? el('span', { class: 'rv-tag agent' }, 'agent') : null,
            el('span', {}, when(c.createdAt))),
          el('div', { class: 'rv-c-body' }, c.body))),
        reply,
        el('div', { class: 'rv-row' },
          el('button', { class: 'rv-btn small ghost', type: 'button', onclick: () => {
            if (confirm('Delete this thread?')) act(() => api('/' + t.id, { method: 'DELETE' }));
          } }, 'Delete'),
          el('button', { class: 'rv-btn small', type: 'button', onclick: () =>
            act(() => api('/' + t.id, { method: 'PATCH', body: JSON.stringify({ status: t.status === 'open' ? 'resolved' : 'open' }) })) },
          t.status === 'open' ? 'Resolve' : 'Reopen'),
          el('button', { class: 'rv-btn small', type: 'button', onclick: () => {
            if (!reply.value.trim()) return;
            act(async () => {
              await api('/' + t.id + '/replies', { method: 'POST', body: JSON.stringify({ body: reply.value }) });
              reply.value = '';
            });
          } }, 'Reply')));
    }

    function draftCard() {
      const text = el('textarea', { placeholder: 'What should change here?', rows: '3', 'data-key': 'draft' });
      const save = () => {
        if (!text.value.trim()) return;
        const anchor = draft.anchor;
        act(async () => {
          const made = await api('', { method: 'POST', body: JSON.stringify({ anchor, body: text.value }) });
          text.value = '';
          draft = null;
          focused = made.id;
        });
      };
      text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save(); });
      return el('div', { class: 'rv-card focus' },
        el('div', { class: 'rv-head' }, el('span', { class: 'rv-num' }, '+'), el('span', {}, 'New comment')),
        text,
        el('div', { class: 'rv-row' },
          el('button', { class: 'rv-btn small ghost', type: 'button', onclick: () => { draft = null; syncBridge(); render(); } }, 'Cancel'),
          el('button', { class: 'rv-btn small on', type: 'button', onclick: save }, 'Save')));
    }

    function render() {
      // Keep whatever the reviewer was typing across a redraw, each text with its own field.
      const typing = new Map([...panel.querySelectorAll('textarea')].map((t) => [t.dataset.key, t.value]));
      panel.textContent = '';
      if (error) panel.append(el('div', { class: 'rv-err' }, error));
      if (draft) panel.append(draftCard());
      const list = visible();
      if (!list.length && !draft) {
        panel.append(el('p', { class: 'rv-hint' }, frame && !bridgeReady
          ? 'Loading the artifact…'
          : 'No comments yet. Press Comment, then click the part of the page you want to talk about. Agents read these with the list_comments tool.'));
      }
      for (const t of list) panel.append(threadCard(t));
      panel.querySelectorAll('textarea').forEach((t) => { if (typing.get(t.dataset.key)) t.value = typing.get(t.dataset.key); });
    }

    async function load() {
      try {
        threads = (await api('?status=all')).threads;
        error = '';
      } catch (err) {
        error = err.message || String(err);
      }
      syncBridge();
      render();
    }

    const timer = setInterval(() => { if (!document.hidden && !draft) load(); }, POLL_MS);
    function onKey(e) {
      if (e.key !== 'Escape') return;
      if (commenting) setCommenting(false);
      else if (draft) { draft = null; syncBridge(); render(); }
      else close();
    }
    document.addEventListener('keydown', onKey);

    function close() {
      clearInterval(timer);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('keydown', onKey);
      document.documentElement.style.overflow = '';
      root.remove();
      if (onClose) onClose();
    }

    render();
    load();
  }

  window.AirtefactReview = { open, reviewable: (type) => REVIEWABLE.has(type) };
})();
