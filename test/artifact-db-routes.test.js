// The artifact data store over HTTP, as an artifact's own page reaches it: same origin, the unlock
// cookie of a private artifact, JSON bodies. Plus the MCP tool an agent reads it with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers/server.js';

const PAGE = '<!doctype html><h1>x</h1>';

// Publish a private artifact and open its capability link, which leaves the unlock cookie.
async function privateArtifact(srv, slug) {
  const res = await srv.api('POST', '/api/artifacts', { slug, content: PAGE, visibility: 'private' });
  assert.equal(res.status, 201);
  const { url } = await res.json();
  const open = await fetch(url.replace(/^https?:\/\/[^/]+/, srv.base), { redirect: 'manual' });
  assert.equal(open.status, 302);
  return open.headers.get('set-cookie').split(';')[0];
}

function page(srv, cookie) {
  return (method, route, body, headers = {}) => fetch(`${srv.base}${route}`, {
    method,
    headers: {
      cookie,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function mcp(srv, name, args) {
  const res = await srv.api('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    { Accept: 'application/json, text/event-stream' });
  const raw = await res.text();
  const json = raw.trimStart().startsWith('{') ? JSON.parse(raw)
    : JSON.parse(raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join(''));
  return { isError: !!json.result.isError, text: json.result.content[0].text };
}

test('a private artifact page keeps documents on the server', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const call = page(srv, await privateArtifact(srv, 'db-tasks'));

  const made = await call('POST', '/a/db-tasks/_db/tasks', { data: { label: 'Pain', done: false } });
  assert.equal(made.status, 201);
  const doc = await made.json();
  assert.equal(doc.data.label, 'Pain');
  assert.equal(made.headers.get('cache-control'), 'no-store');

  assert.equal((await call('POST', '/a/db-tasks/_db/tasks', { id: 'paul', data: { label: 'Paul', done: true } })).status, 201);
  const open = await (await call('GET', '/a/db-tasks/_db/tasks?where=' + encodeURIComponent('{"done":false}'))).json();
  assert.deepEqual(open.docs.map((d) => d.data.label), ['Pain']);

  const patched = await call('PATCH', `/a/db-tasks/_db/tasks/${doc.id}`, { data: { done: true } });
  assert.equal((await patched.json()).data.done, true);
  const put = await call('PUT', '/a/db-tasks/_db/tasks/paul', { data: { label: 'Paul D.' } });
  assert.deepEqual((await put.json()).data, { label: 'Paul D.' });
  assert.equal((await call('GET', '/a/db-tasks/_db/tasks/paul')).status, 200);
  assert.equal((await call('DELETE', '/a/db-tasks/_db/tasks/paul')).status, 204);
  assert.equal((await call('GET', '/a/db-tasks/_db/tasks/paul')).status, 404);

  const cols = await (await call('GET', '/a/db-tasks/_db')).json();
  assert.deepEqual(cols.collections, [{ name: 'tasks', count: 1 }]);
});

test('without the unlock cookie a private artifact data is a 404', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  await privateArtifact(srv, 'db-locked');
  const anon = page(srv, '');
  assert.equal((await anon('GET', '/a/db-locked/_db/tasks')).status, 404);
  assert.equal((await anon('POST', '/a/db-locked/_db/tasks', { data: { a: 1 } })).status, 404);
});

test('a public artifact has no data store', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.equal((await srv.api('POST', '/api/artifacts', { slug: 'db-public', content: PAGE, visibility: 'public' })).status, 201);
  const res = await page(srv, '')('POST', '/a/db-public/_db/tasks', { data: { a: 1 } });
  assert.equal(res.status, 403);
});

test('writes need JSON and must not come from another site', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const cookie = await privateArtifact(srv, 'db-guard');
  const form = await fetch(`${srv.base}/a/db-guard/_db/tasks`, {
    method: 'POST', headers: { cookie, 'Content-Type': 'text/plain' }, body: '{"data":{"a":1}}',
  });
  assert.equal(form.status, 415);
  const foreign = await page(srv, cookie)('POST', '/a/db-guard/_db/tasks', { data: { a: 1 } }, { Origin: 'https://evil.example' });
  assert.equal(foreign.status, 403);
  const own = await page(srv, cookie)('POST', '/a/db-guard/_db/tasks', { data: { a: 1 } }, { Origin: srv.base });
  assert.equal(own.status, 201);
});

test('bad input is a 400, an oversized document a 413', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const call = page(srv, await privateArtifact(srv, 'db-bad'));
  assert.equal((await call('POST', '/a/db-bad/_db/tasks', { data: [1] })).status, 400);
  assert.equal((await call('GET', '/a/db-bad/_db/tasks?where=notjson')).status, 400);
  assert.equal((await call('POST', '/a/db-bad/_db/tasks', { data: { blob: 'x'.repeat(70 * 1024) } })).status, 413);
});

test('deleting an artifact deletes its data, renaming carries it', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const call = page(srv, await privateArtifact(srv, 'db-old'));
  await call('POST', '/a/db-old/_db/tasks', { id: 'x', data: { a: 1 } });

  assert.equal((await srv.api('PATCH', '/api/artifacts/db-old', { slug: 'db-new' })).status, 200);
  const moved = await mcp(srv, 'get_artifact_data', { slug: 'db-new', collection: 'tasks' });
  assert.equal(JSON.parse(moved.text)[0].id, 'x');

  assert.equal((await srv.api('DELETE', '/api/artifacts/db-new')).status, 200);
  assert.equal((await srv.api('POST', '/api/artifacts', { slug: 'db-new', content: PAGE, visibility: 'private' })).status, 201);
  const fresh = await mcp(srv, 'get_artifact_data', { slug: 'db-new' });
  assert.deepEqual(JSON.parse(fresh.text), []);
});

test('an agent learns about the data store from the tools alone', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const res = await srv.api('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { Accept: 'application/json, text/event-stream' });
  const raw = await res.text();
  const json = raw.trimStart().startsWith('{') ? JSON.parse(raw)
    : JSON.parse(raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join(''));
  const describe = (name) => json.result.tools.find((tool) => tool.name === name).description;
  // Each of these can be the only tool an agent reads before writing a page, so each says where
  // the store lives on its own instead of pointing at another tool.
  for (const name of ['publish_artifact', 'get_artifact_data']) {
    assert.match(describe(name), /\/_db/, `${name} names the /_db routes`);
    assert.match(describe(name), /POST/, `${name} says how to add a document`);
    assert.match(describe(name), /application\/json/, `${name} says the body is JSON`);
  }
  assert.match(describe('update_artifact'), /\/_db/, 'update_artifact mentions the data store');
});

test('an agent reads an artifact data over MCP', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const call = page(srv, await privateArtifact(srv, 'db-mcp'));
  await call('POST', '/a/db-mcp/_db/votes', { data: { choice: 'A' } });
  await call('POST', '/a/db-mcp/_db/votes', { data: { choice: 'B' } });

  const cols = JSON.parse((await mcp(srv, 'get_artifact_data', { slug: 'db-mcp' })).text);
  assert.deepEqual(cols, [{ name: 'votes', count: 2 }]);
  const docs = JSON.parse((await mcp(srv, 'get_artifact_data', { slug: 'db-mcp', collection: 'votes' })).text);
  assert.deepEqual(docs.map((d) => d.data.choice).sort(), ['A', 'B']);
  assert.equal((await mcp(srv, 'get_artifact_data', { slug: 'nope-nope' })).isError, true);
});
