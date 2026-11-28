// GET /api/artifacts/:slug/download hands an artifact back as a .zip: what was published, with
// nothing the server adds at serve time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import { startServer } from './helpers/server.js';

const names = (zip) => zip.getEntries().map((e) => e.entryName).sort();
const text = (zip, name) => zip.getEntry(name).getData().toString('utf8');

async function download(srv, slug, headers) {
  const res = await srv.api('GET', `/api/artifacts/${slug}/download`, undefined, headers);
  const buf = Buffer.from(await res.arrayBuffer());
  return { res, buf };
}

test('an html artifact downloads as index.html', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const html = '<!doctype html><h1>Bonjour</h1>';
  assert.equal((await srv.api('POST', '/api/artifacts', { slug: 'dl-html', content: html, title: 'Été / démo!' })).status, 201);

  const { res, buf } = await download(srv, 'dl-html');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="dl-html\.zip"$/);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const zip = new AdmZip(buf);
  assert.deepEqual(names(zip), ['index.html']);
  assert.equal(text(zip, 'index.html'), html);
});

test('a jsx artifact downloads its source and the page that runs it', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const src = 'export default function App() { return <p>hi</p>; }';
  assert.equal((await srv.api('POST', '/api/artifacts', { slug: 'dl-jsx', type: 'jsx', content: src })).status, 201);

  const zip = new AdmZip((await download(srv, 'dl-jsx')).buf);
  assert.deepEqual(names(zip), ['index.html', 'source.jsx']);
  assert.equal(text(zip, 'source.jsx'), src);
});

test('a markdown artifact downloads its source', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.equal((await srv.api('POST', '/api/artifacts', { slug: 'dl-md', type: 'md', content: '# Titre' })).status, 201);

  const zip = new AdmZip((await download(srv, 'dl-md')).buf);
  assert.deepEqual(names(zip), ['index.md']);
  assert.equal(text(zip, 'index.md'), '# Titre');
});

test('a zip site downloads every file with its path', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const site = new AdmZip();
  site.addFile('index.html', Buffer.from('<h1>site</h1>'));
  site.addFile('assets/app.js', Buffer.from('console.log(1)'));
  const up = await srv.api('POST', '/api/artifacts/zip?slug=dl-site', site.toBuffer(), { 'Content-Type': 'application/zip' });
  assert.equal(up.status, 201);

  const zip = new AdmZip((await download(srv, 'dl-site')).buf);
  assert.deepEqual(names(zip), ['assets/app.js', 'index.html']);
  assert.equal(text(zip, 'assets/app.js'), 'console.log(1)');
});

test('a redirect has nothing to download', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.equal((await srv.api('POST', '/api/artifacts', { slug: 'dl-redir', type: 'redirect', content: 'https://example.com/' })).status, 201);
  const { res } = await download(srv, 'dl-redir');
  assert.equal(res.status, 400);
});

test('download needs a key and answers 404 for an unknown slug', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  assert.equal((await srv.api('POST', '/api/artifacts', { slug: 'dl-auth', content: '<p>x</p>' })).status, 201);

  const anon = await fetch(`${srv.base}/api/artifacts/dl-auth/download`);
  assert.equal(anon.status, 401);
  assert.equal((await download(srv, 'nope-nope')).res.status, 404);
});

test('a duplicate of a zip site downloads too', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const site = new AdmZip();
  site.addFile('index.html', Buffer.from('<h1>a</h1>'));
  assert.equal((await srv.api('POST', '/api/artifacts/zip?slug=dl-orig', site.toBuffer(), { 'Content-Type': 'application/zip' })).status, 201);
  const dup = await srv.api('POST', '/api/artifacts/dl-orig/duplicate', { slug: 'dl-copy' });
  assert.equal(dup.status, 201);

  const zip = new AdmZip((await download(srv, 'dl-copy')).buf);
  assert.deepEqual(names(zip), ['index.html']);
});
