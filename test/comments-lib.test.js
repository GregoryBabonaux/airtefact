import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyStore, parseStore, serializeStore, parseAnchor, addThread, addReply, setStatus,
  deleteThread, filterThreads, openCount, authorFor, injectBridge,
} from '../lib/comments.js';

const NOW = '2026-11-28T10:00:00.000Z';
const ANCHOR = { pagePath: 'index.html', selector: '#t', x: 0.5, y: 0.25, excerpt: '<h1 id="t">Titre</h1>' };
const ME = { kind: 'user', name: 'reviewer' };
const BOT = { kind: 'agent', name: 'ci-bot' };

test('threads get sequential ids and start open', () => {
  const s = emptyStore();
  const a = addThread(s, { anchor: ANCHOR, body: ' Trop gros ', author: ME, now: NOW });
  const b = addThread(s, { anchor: ANCHOR, body: 'Couleur', author: ME, now: NOW });
  assert.equal(a.id, 1);
  assert.equal(b.id, 2);
  assert.equal(a.status, 'open');
  assert.equal(a.comments[0].body, 'Trop gros');
  assert.equal(openCount(s), 2);
});

test('ids are not reused after a delete', () => {
  const s = emptyStore();
  addThread(s, { anchor: ANCHOR, body: 'a', author: ME, now: NOW });
  deleteThread(s, 1);
  assert.equal(addThread(s, { anchor: ANCHOR, body: 'b', author: ME, now: NOW }).id, 2);
});

test('resolving with a note appends it, reopening clears resolvedAt', () => {
  const s = emptyStore();
  addThread(s, { anchor: ANCHOR, body: 'a', author: ME, now: NOW });
  const t = setStatus(s, 1, { status: 'resolved', note: 'Corrigé en v2', author: BOT, now: NOW });
  assert.equal(t.status, 'resolved');
  assert.equal(t.resolvedAt, NOW);
  assert.deepEqual(t.comments.at(-1), { author: BOT, body: 'Corrigé en v2', createdAt: NOW });
  assert.equal(setStatus(s, '1', { status: 'open', author: ME, now: NOW }).resolvedAt, null);
});

test('filter by status', () => {
  const s = emptyStore();
  addThread(s, { anchor: ANCHOR, body: 'a', author: ME, now: NOW });
  addThread(s, { anchor: ANCHOR, body: 'b', author: ME, now: NOW });
  setStatus(s, 2, { status: 'resolved', author: ME, now: NOW });
  assert.deepEqual(filterThreads(s, 'open').map((t) => t.id), [1]);
  assert.deepEqual(filterThreads(s, 'resolved').map((t) => t.id), [2]);
  assert.equal(filterThreads(s, 'all').length, 2);
  assert.throws(() => filterThreads(s, 'nope'), { status: 400 });
});

test('bad input is a 400, unknown thread a 404', () => {
  const s = emptyStore();
  assert.throws(() => addThread(s, { anchor: ANCHOR, body: '   ', author: ME, now: NOW }), { status: 400 });
  assert.throws(() => addThread(s, { anchor: { ...ANCHOR, x: 2 }, body: 'a', author: ME, now: NOW }), { status: 400 });
  assert.throws(() => addThread(s, { anchor: { ...ANCHOR, selector: '' }, body: 'a', author: ME, now: NOW }), { status: 400 });
  assert.throws(() => addReply(s, 9, { body: 'a', author: ME, now: NOW }), { status: 404 });
  assert.equal(s.threads.length, 0);
});

test('the excerpt is cut to 300 characters', () => {
  assert.equal(parseAnchor({ ...ANCHOR, excerpt: 'x'.repeat(400) }).excerpt.length, 300);
});

test('a damaged sidecar reads as empty and a good one round-trips', () => {
  assert.deepEqual(parseStore(Buffer.from('{oops')), emptyStore());
  assert.deepEqual(parseStore(null), emptyStore());
  const s = emptyStore();
  addThread(s, { anchor: ANCHOR, body: 'a', author: ME, now: NOW });
  assert.deepEqual(parseStore(Buffer.from(serializeStore(s))), s);
});

test('a session is the reviewer, a key is an agent named after it', () => {
  assert.deepEqual(authorFor({ session: true }), ME);
  assert.deepEqual(authorFor({ key: { name: 'ci-bot' } }), BOT);
  assert.deepEqual(authorFor({ admin: true, keyId: null }), { kind: 'agent', name: 'agent' });
});

test('the bridge goes at the end of head and never before a doctype', () => {
  const out = injectBridge('<!doctype html><html><head><title>x</title></head><body></body></html>', 'https://app.example');
  assert.ok(out.startsWith('<!doctype html>'));
  assert.match(out, /<script src="\/_airtefact\/bridge\.js" data-dashboard-origin="https:\/\/app\.example" defer><\/script><\/head>/);
});

test('no head: start of body; a fragment: appended', () => {
  assert.match(injectBridge('<body class="a"><p>x</p></body>', 'o'), /^<body class="a"><script/);
  assert.ok(injectBridge('<h1>Salut</h1>', 'o').startsWith('<h1>Salut</h1><script'));
});

test('the origin attribute is escaped', () => {
  assert.doesNotMatch(injectBridge('<p></p>', 'x"><img'), /x"><img/);
});
