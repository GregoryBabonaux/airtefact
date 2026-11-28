// Pinned review comments on an artifact.
//
// A reviewer clicks an element of the rendered page and leaves a note there; an agent reads the
// open notes over MCP, fixes the artifact, replies and resolves. The whole set for one artifact
// lives in one sidecar object, `<slug>/comments.json`, so it moves with a rename and goes away
// with a delete like every other object in the namespace. Everything here is pure: the server
// reads the sidecar, calls these, and writes it back inside the slug's write chain.

import { ApiError } from './errors.js';

export const COMMENTS_KEY = 'comments.json';

const MAX_BODY = 5000;
const MAX_SELECTOR = 1000;
const MAX_EXCERPT = 300;
const MAX_PAGE_PATH = 512;
const MAX_THREADS = 500;
const MAX_COMMENTS_PER_THREAD = 200;
export const STATUSES = ['open', 'resolved'];

export function emptyStore() {
  return { nextNumber: 1, threads: [] };
}

// A stored sidecar parsed back, tolerating a missing or hand-damaged file: an artifact with no
// comments yet has no sidecar at all.
export function parseStore(buf) {
  if (!buf) return emptyStore();
  try {
    const data = JSON.parse(buf.toString('utf8'));
    if (!data || !Array.isArray(data.threads) || !Number.isInteger(data.nextNumber)) return emptyStore();
    return data;
  } catch {
    return emptyStore();
  }
}

export function serializeStore(store) {
  return JSON.stringify(store, null, 2);
}

export function parseBody(body) {
  if (typeof body !== 'string') throw new ApiError(400, 'body must be a string');
  const text = body.trim();
  if (!text) throw new ApiError(400, 'body must not be empty');
  if (text.length > MAX_BODY) throw new ApiError(400, `body must be at most ${MAX_BODY} characters`);
  return text;
}

const fraction = (v, name) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
    throw new ApiError(400, `anchor.${name} must be a number between 0 and 1`);
  }
  return Math.round(v * 10000) / 10000;
};

// Where a pin sits: the page of the artifact (a zip site has several), the element found by a
// CSS selector, the point inside that element as fractions of its box, and a short excerpt of
// the element's HTML so an agent can tell what the note is about without rendering anything.
export function parseAnchor(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError(400, 'anchor must be an object');
  }
  const { pagePath = 'index.html', selector, x, y, excerpt = '' } = input;
  if (typeof pagePath !== 'string' || !pagePath || pagePath.length > MAX_PAGE_PATH) {
    throw new ApiError(400, 'anchor.pagePath must be a non-empty string');
  }
  if (typeof selector !== 'string' || !selector.trim() || selector.length > MAX_SELECTOR) {
    throw new ApiError(400, `anchor.selector must be 1 to ${MAX_SELECTOR} characters`);
  }
  if (typeof excerpt !== 'string') throw new ApiError(400, 'anchor.excerpt must be a string');
  return {
    pagePath,
    selector: selector.trim(),
    x: fraction(x, 'x'),
    y: fraction(y, 'y'),
    excerpt: excerpt.slice(0, MAX_EXCERPT),
  };
}

export function parseStatus(status) {
  if (!STATUSES.includes(status)) throw new ApiError(400, 'status must be open or resolved');
  return status;
}

// Who wrote a comment. A dashboard session is the reviewer; anything holding a key is an agent,
// named after its key so a reader can tell two agents apart.
export function authorFor(principal) {
  if (principal?.session) return { kind: 'user', name: 'reviewer' };
  if (principal?.key?.name) return { kind: 'agent', name: principal.key.name };
  return { kind: 'agent', name: 'agent' };
}

function findThread(store, id) {
  const number = Number(id);
  const thread = Number.isInteger(number) ? store.threads.find((t) => t.id === number) : undefined;
  if (!thread) throw new ApiError(404, `comment ${id} not found`);
  return thread;
}

const comment = (author, body, now) => ({ author, body, createdAt: now });

export function addThread(store, { anchor, body, author, now }) {
  if (store.threads.length >= MAX_THREADS) throw new ApiError(400, `an artifact holds at most ${MAX_THREADS} comment threads`);
  const thread = {
    id: store.nextNumber,
    anchor: parseAnchor(anchor),
    status: 'open',
    createdAt: now,
    resolvedAt: null,
    comments: [comment(author, parseBody(body), now)],
  };
  store.nextNumber += 1;
  store.threads.push(thread);
  return thread;
}

export function addReply(store, id, { body, author, now }) {
  const thread = findThread(store, id);
  if (thread.comments.length >= MAX_COMMENTS_PER_THREAD) {
    throw new ApiError(400, `a thread holds at most ${MAX_COMMENTS_PER_THREAD} comments`);
  }
  thread.comments.push(comment(author, parseBody(body), now));
  return thread;
}

// Resolving can carry a closing note, appended as an ordinary comment first so the thread reads
// in order. Reopening clears the resolution date.
export function setStatus(store, id, { status, note, author, now }) {
  const thread = findThread(store, id);
  const next = parseStatus(status);
  if (note !== undefined && note !== null && note !== '') addReply(store, id, { body: note, author, now });
  thread.status = next;
  thread.resolvedAt = next === 'resolved' ? now : null;
  return thread;
}

export function deleteThread(store, id) {
  const thread = findThread(store, id);
  store.threads = store.threads.filter((t) => t !== thread);
}

export function filterThreads(store, status = 'all') {
  if (status === 'all' || status === undefined) return store.threads;
  return store.threads.filter((t) => t.status === parseStatus(status));
}

export function openCount(store) {
  return store.threads.filter((t) => t.status === 'open').length;
}

// The review bridge, added to an HTML page only while a reviewer is looking at it from the
// dashboard. Placed at the end of <head> when there is one, else at the start of <body>, else at
// the end of the document; never ahead of a doctype, which would drop the page into quirks mode.
export function injectBridge(html, dashboardOrigin) {
  const attr = String(dashboardOrigin).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const tag = `<script src="/_airtefact/bridge.js" data-dashboard-origin="${attr}" defer></script>`;
  const headClose = html.search(/<\/head\s*>/i);
  if (headClose !== -1) return html.slice(0, headClose) + tag + html.slice(headClose);
  const bodyOpen = html.match(/<body\b[^>]*>/i);
  if (bodyOpen) {
    const at = bodyOpen.index + bodyOpen[0].length;
    return html.slice(0, at) + tag + html.slice(at);
  }
  return html + tag;
}
