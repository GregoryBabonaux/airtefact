import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createArtifactDb, LIMITS } from '../lib/artifact-db.js';

function open(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'artdb-'));
  const db = createArtifactDb(path.join(dir, 'data.sqlite'));
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  return db;
}

test('insert, get, list and collections', (t) => {
  const db = open(t);
  const a = db.insert('s1', 'tasks', { label: 'Acheter du pain', done: false });
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  assert.deepEqual(db.get('s1', 'tasks', a.id).data, { label: 'Acheter du pain', done: false });
  db.insert('s1', 'tasks', { label: 'Appeler Paul', done: true }, 'call');
  db.insert('s1', 'votes', { choice: 'A' });
  assert.equal(db.list('s1', 'tasks').length, 2);
  assert.deepEqual(db.collections('s1'), [{ name: 'tasks', count: 2 }, { name: 'votes', count: 1 }]);
});

test('artifacts never see each other', (t) => {
  const db = open(t);
  db.insert('s1', 'tasks', { x: 1 }, 'same');
  db.insert('s2', 'tasks', { x: 2 }, 'same');
  assert.equal(db.get('s1', 'tasks', 'same').data.x, 1);
  assert.equal(db.list('s2', 'tasks').length, 1);
  db.clear('s1');
  assert.equal(db.list('s1', 'tasks').length, 0);
  assert.equal(db.list('s2', 'tasks').length, 1);
});

test('filter on fields, booleans included, and sort', (t) => {
  const db = open(t);
  db.insert('s', 'tasks', { label: 'b', done: false, rank: 2 }, 'b');
  db.insert('s', 'tasks', { label: 'a', done: true, rank: 1 }, 'a');
  db.insert('s', 'tasks', { label: 'c', done: false, rank: 3 }, 'c');
  assert.deepEqual(db.list('s', 'tasks', { where: { done: false } }).map((d) => d.id).sort(), ['b', 'c']);
  assert.deepEqual(db.list('s', 'tasks', { sort: 'rank' }).map((d) => d.id), ['a', 'b', 'c']);
  assert.deepEqual(db.list('s', 'tasks', { sort: '-rank', limit: 2 }).map((d) => d.id), ['c', 'b']);
  assert.deepEqual(db.list('s', 'tasks', { sort: 'rank', limit: 1, offset: 1 }).map((d) => d.id), ['b']);
});

test('field names cannot carry SQL', (t) => {
  const db = open(t);
  assert.throws(() => db.list('s', 'tasks', { where: { "done') OR 1=1 --": true } }), { status: 400 });
  assert.throws(() => db.list('s', 'tasks', { sort: 'x; DROP TABLE docs' }), { status: 400 });
});

test('put replaces or creates, patch merges and removes null fields', (t) => {
  const db = open(t);
  db.put('s', 'cfg', 'theme', { mode: 'dark', size: 2 });
  db.put('s', 'cfg', 'theme', { mode: 'light' });
  assert.deepEqual(db.get('s', 'cfg', 'theme').data, { mode: 'light' });
  const p = db.patch('s', 'cfg', 'theme', { size: 3, mode: null });
  assert.deepEqual(p.data, { size: 3 });
  assert.throws(() => db.patch('s', 'cfg', 'missing', { a: 1 }), { status: 404 });
});

test('remove, rename and bad input', (t) => {
  const db = open(t);
  db.insert('old', 'tasks', { a: 1 }, 'x');
  db.rename('old', 'new');
  assert.equal(db.get('new', 'tasks', 'x').data.a, 1);
  db.remove('new', 'tasks', 'x');
  assert.throws(() => db.get('new', 'tasks', 'x'), { status: 404 });
  assert.throws(() => db.insert('s', 'bad name', { a: 1 }), { status: 400 });
  assert.throws(() => db.insert('s', 'tasks', [1, 2]), { status: 400 });
  db.insert('s', 'tasks', { a: 1 }, 'dup');
  assert.throws(() => db.insert('s', 'tasks', { a: 1 }, 'dup'), { status: 409 });
});

test('a document over the size limit is refused', (t) => {
  const db = open(t);
  assert.throws(() => db.insert('s', 'big', { blob: 'x'.repeat(LIMITS.docBytes) }), { status: 413 });
  assert.equal(db.list('s', 'big').length, 0);
});
