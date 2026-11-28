// Artifact viewer: the selected artifact framed in the dashboard's main area, with its pinned
// comment threads in a panel beside it.
//
// The dashboard calls window.AirtefactReview.mount(container, ...) when a row is selected. The
// artifact is loaded from its own origin; for the types that can carry comments it is loaded
// with ?review=1, which makes the server add public/bridge.js to its pages. The bridge draws the
// pins and reports clicks over postMessage. Every comment read and write goes through this page's
// own authenticated API, never through the artifact.
(() => {
  'use strict';

  const POLL_MS = 15000;
  const REVIEWABLE = new Set(['html', 'jsx', 'tsx', 'md', 'zip']);

  const css = `
  .rv { position: absolute; inset: 0; display: grid; grid-template-columns: 1fr;
    grid-template-rows: 52px 1fr; background: var(--espresso); color: var(--sand); font-family: var(--f-sans); }
  .rv.with-panel { grid-template-columns: 1fr 360px; }
  .rv-bar { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; padding: 0 12px;
    border-bottom: 1px solid var(--rim); background: var(--cocoa); min-width: 0; }
  .rv-title { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 10px; }
  .rv-title h2 { font: 600 15px var(--f-sans); color: var(--cream); margin: 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rv-title span { font: 12px var(--f-mono); color: var(--taupe-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rv-btn { font: 500 13px var(--f-sans); height: 34px; padding: 0 12px; border-radius: var(--r-md); border: 1px solid var(--rim-strong);
    background: var(--field); color: var(--sand); cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; }
  .rv-btn:hover { border-color: var(--taupe); color: var(--cream); }
  .rv-btn.on { background: var(--molten); border-color: var(--molten); color: #fff; }
  .rv-btn.small { height: 28px; padding: 0 9px; font-size: 12px; }
  .rv-btn.ghost { background: transparent; border-color: transparent; color: var(--taupe); }
  .rv-btn.ghost:hover { border-color: var(--rim); }
  .rv-btn.icon { width: 34px; padding: 0; justify-content: center; }
  .rv-count { background: var(--molten); color: #fff; border-radius: 999px; padding: 0 6px; font-size: 11px; font-weight: 700; line-height: 17px; }
  .rv-btn.on .rv-count { background: #fff; color: var(--molten); }
  .rv-stage { position: relative; background: #fff; min-width: 0; overflow: hidden; }
  .rv-stage iframe { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; }
  /* A chosen screen size: the page is laid out at that size, then scaled down to fit if needed. */
  .rv-stage.sized { background: var(--espresso); background-image: radial-gradient(var(--rim) 1px, transparent 1px); background-size: 12px 12px; }
  .rv-device { position: absolute; left: 50%; top: 50%; transform-origin: center center; background: #fff;
    border-radius: 6px; box-shadow: 0 0 0 1px var(--rim-strong), 0 24px 60px -20px #000; overflow: hidden; }
  .rv-device.mobile { border-radius: 18px; }
  .rv-stage:not(.sized) .rv-device { position: absolute; inset: 0; left: 0; top: 0; width: auto !important; height: auto !important;
    transform: none !important; border-radius: 0; box-shadow: none; }
  .rv-size { display: inline-flex; align-items: center; gap: 4px; }
  .rv-size select { height: 34px; padding: 0 8px; font: 500 13px var(--f-sans); border-radius: var(--r-md);
    border: 1px solid var(--rim-strong); background: var(--field); color: var(--sand); cursor: pointer; }
  .rv-dim { font: 12px var(--f-mono); color: var(--taupe-dim); white-space: nowrap; }
  .rv-msg { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; text-align: center;
    background: var(--espresso); color: var(--taupe); font-size: 14px; line-height: 1.6; }
  .rv-panel { border-left: 1px solid var(--rim); overflow-y: auto; padding: 12px; display: none; flex-direction: column; gap: 10px; min-width: 0; }
  .rv.with-panel .rv-panel { display: flex; }
  .rv-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .rv-panel-head h3 { margin: 0; font: 600 13px var(--f-sans); color: var(--cream); }
  .rv-check { font-size: 12px; color: var(--taupe); display: flex; align-items: center; gap: 6px; cursor: pointer; }
  .rv-hint { font-size: 13px; color: var(--taupe); line-height: 1.5; margin: 0; }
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
  @media (max-width: 900px) {
    .rv.with-panel { grid-template-columns: 1fr; grid-template-rows: 52px 1fr 45%; }
    .rv.with-panel .rv-panel { border-left: 0; border-top: 1px solid var(--rim); }
    .rv-title span, .rv-hide-narrow, .rv-dim { display: none; }
  }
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

  const SVG_NS = 'http://www.w3.org/2000/svg';
  // Tabler-style outline icons: "maximize" for the full page view, "layout sidebar" to bring the list back.
  const ICONS = {
    full: ['M4 8V6a2 2 0 0 1 2-2h2', 'M4 16v2a2 2 0 0 0 2 2h2', 'M16 4h2a2 2 0 0 1 2 2v2', 'M16 20h2a2 2 0 0 0 2-2v-2'],
    list: ['M4 4h16v16H4z', 'M9 4v16'],
  };
  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '18', height: '18', fill: 'none', stroke: 'currentColor',
      'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
    for (const d of ICONS[name]) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  }

  // Screen sizes to preview an artifact at, in CSS pixels, portrait first for phones and tablets.
  const DEVICES = {
    fit: { label: 'Fit' },
    mobile: { label: 'Mobile', w: 375, h: 812 },
    tablet: { label: 'Tablet', w: 768, h: 1024 },
    laptop: { label: 'Laptop', w: 1280, h: 800 },
    desktop: { label: 'Desktop', w: 1440, h: 900 },
  };
  const DEVICE_KEY = 'airtefact.device';
  const remembered = {
    get() {
      try {
        const v = JSON.parse(localStorage.getItem(DEVICE_KEY) || 'null');
        return v && Object.hasOwn(DEVICES, v.name) ? { name: v.name, rotated: !!v.rotated } : { name: 'fit', rotated: false };
      } catch {
        return { name: 'fit', rotated: false };
      }
    },
    set(v) { try { localStorage.setItem(DEVICE_KEY, JSON.stringify(v)); } catch { /* applied, not remembered */ } },
  };

  // Shows one artifact in `container` and returns { destroy }. `options.showComments` opens the
  // comment panel straight away; `hooks.onClose` runs when the viewer's close button is pressed,
  // `hooks.onToggleSide` when its list button is, and `hooks.onCommentsChanged` after any
  // comment change, so the dashboard can refresh its counts.
  function mount(container, { slug, title, type, url, headers, showComments = false }, hooks = {}) {
    addStyle();
    const reviewable = REVIEWABLE.has(type);
    const api = (path, init = {}) => fetch('/api/artifacts/' + encodeURIComponent(slug) + '/comments' + path, {
      cache: 'no-store', ...init, headers: { ...headers, ...(init.headers || {}) },
    }).then(async (res) => {
      if (res.status === 204) return null;
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || ('HTTP ' + res.status));
      return body;
    });

    const frameUrl = new URL(url, location.href);
    if (reviewable) frameUrl.searchParams.set('review', '1');
    frameUrl.searchParams.set('raw', '1');
    const artifactOrigin = frameUrl.origin;

    let threads = [];
    let panelOpen = reviewable && showComments;
    let showResolved = false;
    let commenting = false;
    let draft = null; // { anchor }
    let focused = null;
    let pagePath = null;
    let unanchored = new Set();
    let bridgeReady = false;
    let error = '';
    let destroyed = false;

    const commentBtn = el('button', { class: 'rv-btn', type: 'button', title: 'Click an element of the page to comment on it',
      onclick: () => setCommenting(!commenting) }, 'Comment');
    const countBadge = el('span', { class: 'rv-count' });
    const panelBtn = el('button', { class: 'rv-btn', type: 'button', onclick: () => setPanel(!panelOpen) },
      el('span', { class: 'rv-hide-narrow' }, 'Comments'), countBadge);
    const resolvedBox = el('input', { type: 'checkbox', onchange: () => { showResolved = resolvedBox.checked; syncBridge(); render(); } });
    const list = el('div', { style: 'display:flex;flex-direction:column;gap:10px' });
    const panel = el('div', { class: 'rv-panel' },
      el('div', { class: 'rv-panel-head' },
        el('h3', {}, 'Comments'),
        el('label', { class: 'rv-check' }, resolvedBox, 'Show resolved')),
      list);
    const stage = el('div', { class: 'rv-stage' });
    const device = el('div', { class: 'rv-device' });
    let size = remembered.get();
    const sizeSelect = el('select', { title: 'Screen size', 'aria-label': 'Screen size', onchange: () => {
      size = { name: sizeSelect.value, rotated: size.rotated };
      remembered.set(size);
      applySize();
    } }, ...Object.entries(DEVICES).map(([name, d]) =>
      el('option', { value: name }, d.w ? `${d.label} · ${d.w}` : d.label)));
    sizeSelect.value = size.name;
    const rotateBtn = el('button', { class: 'rv-btn icon', type: 'button', title: 'Portrait / landscape', 'aria-label': 'Portrait / landscape',
      onclick: () => { size = { ...size, rotated: !size.rotated }; remembered.set(size); applySize(); } }, '⟲');
    const dimLabel = el('span', { class: 'rv-dim' });
    const sizeControls = el('span', { class: 'rv-size' }, sizeSelect, rotateBtn, dimLabel);

    // Lay the frame out at the chosen size and scale it to the room the stage has, leaving a
    // margin around it. "Fit" fills the stage like before.
    function applySize() {
      const d = DEVICES[size.name];
      const sized = !!d.w;
      stage.classList.toggle('sized', sized);
      rotateBtn.style.display = sized ? '' : 'none';
      if (!sized) {
        dimLabel.textContent = '';
        return;
      }
      const w = size.rotated ? d.h : d.w;
      const h = size.rotated ? d.w : d.h;
      const room = stage.getBoundingClientRect();
      const scale = Math.min(1, (room.width - 32) / w, (room.height - 32) / h);
      device.classList.toggle('mobile', size.name === 'mobile' || size.name === 'tablet');
      device.style.width = w + 'px';
      device.style.height = h + 'px';
      device.style.transform = `translate(-50%, -50%) scale(${Math.max(scale, 0.05)})`;
      dimLabel.textContent = `${w} × ${h}` + (scale < 1 ? ` · ${Math.round(scale * 100)} %` : '');
    }
    const resizeWatch = new ResizeObserver(() => applySize());
    resizeWatch.observe(stage);
    // Folds the list away so the artifact takes the whole page, and brings it back.
    const sideBtn = el('button', { class: 'rv-btn', type: 'button', onclick: () => {
      if (hooks.onToggleSide) showSideState(hooks.onToggleSide());
    } });
    function showSideState(hidden) {
      // On a narrow screen this button goes back to the list, so it always shows the list icon.
      if (window.matchMedia('(max-width: 900px)').matches) {
        sideBtn.replaceChildren(icon('list'));
        sideBtn.title = 'Back to the list';
        return;
      }
      sideBtn.replaceChildren(icon(hidden ? 'list' : 'full'), el('span', { class: 'rv-hide-narrow' }, hidden ? 'Show list' : 'Full page'));
      sideBtn.title = hidden ? 'Show the artifact list' : 'Hide the list and show the artifact on the whole page';
      sideBtn.setAttribute('aria-pressed', hidden ? 'true' : 'false');
    }
    showSideState(hooks.sideHidden ? hooks.sideHidden() : false);
    const root = el('div', { class: 'rv', role: 'region', 'aria-label': title },
      el('div', { class: 'rv-bar' },
        sideBtn,
        el('div', { class: 'rv-title' }, el('h2', {}, title), title !== slug ? el('span', {}, slug) : null),
        sizeControls,
        reviewable ? commentBtn : null,
        reviewable ? panelBtn : null,
        el('a', { class: 'rv-btn', href: url, target: '_blank', rel: 'noopener noreferrer', title: 'Open in a new tab' },
          el('span', { class: 'rv-hide-narrow' }, 'Open'), '↗'),
        el('button', { class: 'rv-btn ghost icon', type: 'button', title: 'Close', 'aria-label': 'Close', onclick: () => hooks.onClose && hooks.onClose() }, '✕')),
      stage,
      panel);

    let frame = null;
    if (artifactOrigin === location.origin) {
      // Same origin as the dashboard: a script in the artifact could reach into this page and
      // act as the signed-in admin. Refuse rather than frame it.
      stage.append(el('div', { class: 'rv-msg' }, el('div', {},
        'Artifacts can only be shown here when they are served from their own host. Set BASE_URL to the artifact host ' +
        'and DASHBOARD_URL to this dashboard (see docs/deploy.md). Until then, ',
        el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, 'open it in a new tab'), '.')));
    } else if (type === 'redirect') {
      stage.append(el('div', { class: 'rv-msg' }, el('div', {},
        'A redirect has no page of its own. ', el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, 'Follow it in a new tab'), '.')));
    } else {
      frame = el('iframe', {
        src: frameUrl.href,
        title: title,
        sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads',
        allow: 'fullscreen; clipboard-write',
      });
      device.append(frame);
      stage.append(device);
    }
    if (!frame) sizeControls.style.display = 'none';
    container.append(root);
    applySize();

    // Nothing goes to the frame before its bridge says it is there: until then the frame may
    // still hold about:blank, or a page that is not the artifact at all.
    const toBridge = (type, data = {}) => {
      if (bridgeReady && frame && frame.contentWindow) {
        frame.contentWindow.postMessage({ source: 'airtefact', type, ...data }, artifactOrigin);
      }
    };
    const visible = () => threads.filter((t) => showResolved || t.status === 'open');
    const syncBridge = () => {
      const pins = visible().map((t) => ({ id: t.id, status: t.status, anchor: t.anchor }));
      if (draft) pins.push({ id: 'draft', status: 'open', anchor: draft.anchor });
      toBridge('threads', { threads: pins });
    };

    function setPanel(open) {
      panelOpen = open;
      root.classList.toggle('with-panel', open);
      panelBtn.classList.toggle('on', open);
    }
    setPanel(panelOpen);

    function setCommenting(on) {
      commenting = on;
      commentBtn.classList.toggle('on', on);
      commentBtn.textContent = on ? 'Click an element…' : 'Comment';
      if (on && !panelOpen) setPanel(true);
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
        list.querySelector('textarea')?.focus();
      } else if (msg.type === 'pin-clicked') {
        if (!panelOpen) setPanel(true);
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
      list.querySelector(`[data-thread="${id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    async function act(fn) {
      try {
        error = '';
        await fn();
        await load();
        if (hooks.onCommentsChanged) hooks.onCommentsChanged();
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
      const open = threads.filter((t) => t.status === 'open').length;
      countBadge.textContent = String(open);
      countBadge.style.display = open ? '' : 'none';
      // Keep whatever the reviewer was typing across a redraw, each text with its own field.
      const typing = new Map([...list.querySelectorAll('textarea')].map((t) => [t.dataset.key, t.value]));
      list.textContent = '';
      if (error) list.append(el('div', { class: 'rv-err' }, error));
      if (draft) list.append(draftCard());
      const shown = visible();
      if (!shown.length && !draft) {
        list.append(el('p', { class: 'rv-hint' }, frame && !bridgeReady
          ? 'Loading the artifact…'
          : 'No comments yet. Press Comment, then click the part of the page you want to talk about. Agents read these with the list_comments tool.'));
      }
      for (const t of shown) list.append(threadCard(t));
      list.querySelectorAll('textarea').forEach((t) => { if (typing.get(t.dataset.key)) t.value = typing.get(t.dataset.key); });
    }

    async function load() {
      if (!reviewable || destroyed) return;
      try {
        threads = (await api('?status=all')).threads;
        error = '';
      } catch (err) {
        error = err.message || String(err);
      }
      syncBridge();
      render();
    }

    const timer = reviewable ? setInterval(() => { if (!document.hidden && !draft) load(); }, POLL_MS) : null;
    function onKey(e) {
      if (e.key !== 'Escape') return;
      if (commenting) setCommenting(false);
      else if (draft) { draft = null; syncBridge(); render(); }
    }
    document.addEventListener('keydown', onKey);

    function destroy() {
      destroyed = true;
      if (timer) clearInterval(timer);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('keydown', onKey);
      resizeWatch.disconnect();
      root.remove();
    }

    render();
    load();
    return { destroy, slug };
  }

  window.AirtefactReview = { mount, reviewable: (type) => REVIEWABLE.has(type) };
})();
