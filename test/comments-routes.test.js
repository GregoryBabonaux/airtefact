// Pinned comments end to end: the REST routes the dashboard uses, the review bridge injected into
// artifact pages, and the MCP tools an agent uses to read and close the loop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { startServer } from './helpers/server.js';

const ANCHOR = { pagePath: 'index.html', selector: '#t', x: 0.5, y: 0.5, excerpt: '<h1 id="t">Titre</h1>' };
const PAGE = '<!doctype html><html><head><title>p</title></head><body><h1 id="t">Titre</h1></body></html>';

async function publish(srv, slug, extra = {}) {
  const res = await srv.api('POST', '/api/artifacts', { slug, content: PAGE, visibility: 'public', ...extra });
  assert.equal(res.status, 201);
}

async function mcp(srv, name, args) {
  const res = await srv.api('POST', '/mcp', {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
  }, { Accept: 'application/json, text/event-stream' });
  const raw = await res.text();
  const json = raw.trimStart().startsWith('{')
    ? JSON.parse(raw)
    : JSON.parse(raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join(''));
  const result = json.result;
  return { isError: !!result.isError, text: result.content[0].text };
}

test('create, list, reply, resolve and delete a thread over REST', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  await publish(srv, 'cm-rest');

  const made = await srv.api('POST', '/api/artifacts/cm-rest/comments', { anchor: ANCHOR, body: 'Trop gros' });
  assert.equal(made.status, 201);
  const thread = await made.json();
  assert.equal(thread.id, 1);
  assert.equal(thread.comments[0].author.kind, 'agent');

  const reply = await srv.api('POST', '/api/artifacts/cm-rest/comments/1/replies', { body: 'Je regarde' });
  assert.equal(reply.status, 201);
  assert.equal((await reply.json()).comments.length, 2);

  const resolved = await srv.api('PATCH', '/api/artifacts/cm-rest/comments/1', { status: 'resolved', note: 'Fait' });
  assert.equal(resolved.status, 200);
  assert.equal((await resolved.json()).status, 'resolved');

  const open = await (await srv.api('GET', '/api/artifacts/cm-rest/comments?status=open')).json();
  assert.equal(open.threads.length, 0);
  const all = await (await srv.api('GET', '/api/artifacts/cm-rest/comments')).json();
  assert.equal(all.threads.length, 1);
  assert.equal(all.threads[0].comments.length, 3);

  assert.equal((await srv.api('DELETE', '/api/artifacts/cm-rest/comments/1')).status, 204);
  assert.equal((await (await srv.api('GET', '/api/artifacts/cm-rest/comments')).json()).threads.length, 0);
});

test('comments on a missing artifact are 404, bad input 400, no key 401', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  await publish(srv, 'cm-bad');
  assert.equal((await srv.api('GET', '/api/artifacts/nope-nope/comments')).status, 404);
  assert.equal((await srv.api('POST', '/api/artifacts/cm-bad/comments', { anchor: ANCHOR, body: '' })).status, 400);
  assert.equal((await srv.api('PATCH', '/api/artifacts/cm-bad/comments/7', { status: 'resolved' })).status, 404);
  assert.equal((await fetch(`${srv.base}/api/artifacts/cm-bad/comments`)).status, 401);
});

test('the artifact list carries the open comment count', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  await publish(srv, 'cm-count');
  await srv.api('POST', '/api/artifacts/cm-count/comments', { anchor: ANCHOR, body: 'a' });
  await srv.api('POST', '/api/artifacts/cm-count/comments', { anchor: ANCHOR, body: 'b' });
  await srv.api('PATCH', '/api/artifacts/cm-count/comments/2', { status: 'resolved' });
  const list = await (await srv.api('GET', '/api/artifacts')).json();
  const item = (list.artifacts || list).find((a) => a.slug === 'cm-count');
  assert.equal(item.openComments, 1);
});

test('a duplicate starts with no comments', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  await publish(srv, 'cm-orig');
  await srv.api('POST', '/api/artifacts/cm-orig/comments', { anchor: ANCHOR, body: 'a' });
  assert.equal((await srv.api('POST', '/api/artifacts/cm-orig/duplicate', { slug: 'cm-copy' })).status, 201);
  const copy = await (await srv.api('GET', '/api/artifacts/cm-copy/comments')).json();
  assert.equal(copy.threads.length, 0);
});

test('review mode injects the bridge into html pages only', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  await publish(srv, 'cm-review', { frame: false });

  const plain = await (await fetch(`${srv.base}/a/cm-review`)).text();
  assert.doesNotMatch(plain, /_airtefact\/bridge\.js/);

  const enter = await fetch(`${srv.base}/a/cm-review?review=1`, { redirect: 'manual' });
  assert.equal(enter.status, 302);
  assert.equal(enter.headers.get('location'), '/a/cm-review');
  const cookie = enter.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^ar_cm-review=/);
  assert.match(enter.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(enter.headers.get('set-cookie'), /Path=\/a\/cm-review/);

  const reviewed = await (await fetch(`${srv.base}/a/cm-review`, { headers: { cookie } })).text();
  assert.ok(reviewed.startsWith('<!doctype html>'));
  assert.match(reviewed, new RegExp(`<script src="/_airtefact/bridge.js" data-dashboard-origin="${srv.base}" defer></script></head>`));

  const bridge = await fetch(`${srv.base}/_airtefact/bridge.js`);
  assert.equal(bridge.status, 200);
  assert.match(bridge.headers.get('content-type'), /javascript/);
});

test('review mode reaches every html page of a zip site, not its scripts', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const site = new AdmZip();
  site.addFile('index.html', Buffer.from('<html><head></head><body>i</body></html>'));
  site.addFile('autre.html', Buffer.from('<html><head></head><body>a</body></html>'));
  site.addFile('app.js', Buffer.from('console.log("</head>")'));
  assert.equal((await srv.api('POST', '/api/artifacts/zip?slug=cm-site&visibility=public', site.toBuffer(), { 'Content-Type': 'application/zip' })).status, 201);

  const enter = await fetch(`${srv.base}/a/cm-site/?review=1&raw=1`, { redirect: 'manual' });
  assert.equal(enter.status, 302);
  assert.equal(enter.headers.get('location'), '/a/cm-site/?raw=1');
  const cookie = enter.headers.get('set-cookie').split(';')[0];
  const get = async (p) => (await fetch(`${srv.base}/a/cm-site/${p}`, { headers: { cookie } })).text();
  assert.match(await get('?raw=1'), /bridge\.js/);
  assert.match(await get('autre.html'), /bridge\.js/);
  assert.equal(await get('app.js'), 'console.log("</head>")');
});

test('the dashboard may frame the artifact origin and nothing else', async (t) => {
  const srv = await startServer({ DASHBOARD_URL: 'https://app.example.com', BASE_URL: 'https://art.example.com' });
  t.after(() => srv.stop());
  const res = await fetch(`${srv.base}/`);
  assert.match(res.headers.get('content-security-policy'), /frame-src https:\/\/art\.example\.com;/);
});

test('an agent reads, answers and resolves comments over MCP', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  await publish(srv, 'cm-mcp', { title: 'Maquette' });
  await srv.api('POST', '/api/artifacts/cm-mcp/comments', { anchor: ANCHOR, body: 'Trop gros' });

  const across = await mcp(srv, 'list_comments', {});
  assert.equal(across.isError, false);
  const all = JSON.parse(across.text);
  assert.equal(all.length, 1);
  assert.equal(all[0].slug, 'cm-mcp');
  assert.equal(all[0].threads[0].anchor.excerpt, '<h1 id="t">Titre</h1>');

  const reply = await mcp(srv, 'reply_comment', { slug: 'cm-mcp', comment_id: 1, body: 'Réduit à 24px' });
  assert.equal(reply.isError, false);
  const done = await mcp(srv, 'resolve_comment', { slug: 'cm-mcp', comment_id: 1, note: 'Corrigé' });
  assert.equal(done.isError, false);

  const open = JSON.parse((await mcp(srv, 'list_comments', { slug: 'cm-mcp' })).text);
  assert.equal(open.length, 0);
  const history = JSON.parse((await mcp(srv, 'list_comments', { slug: 'cm-mcp', status: 'all' })).text);
  assert.equal(history[0].status, 'resolved');
  assert.deepEqual(history[0].comments.map((c) => c.author.kind), ['agent', 'agent', 'agent']);

  const missing = await mcp(srv, 'reply_comment', { slug: 'cm-mcp', comment_id: 9, body: 'x' });
  assert.equal(missing.isError, true);
});
