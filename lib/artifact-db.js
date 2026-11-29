// A small document store for artifacts, so a page can keep state on the server instead of in one
// browser: a checklist that shows the same ticks on every device, a poll, a tracker.
//
// Each artifact has its own collections of JSON documents, all in one SQLite file
// (node:sqlite, no dependency). A page never sends SQL: it lists, filters, sorts, inserts,
// replaces, merges and deletes documents through fixed operations, and every operation is scoped
// to the artifact's slug, so one artifact cannot reach another's rows through this module.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ApiError } from './errors.js';

export const LIMITS = {
  docBytes: 64 * 1024,           // one document's JSON
  artifactBytes: 5 * 1024 * 1024, // every document of one artifact together
  artifactDocs: 10000,
  listDefault: 100,
  listMax: 1000,
};

const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

function checkName(value, what) {
  if (typeof value !== 'string' || !NAME_RE.test(value)) {
    throw new ApiError(400, `${what} must be 1 to 64 characters of letters, digits, - and _`);
  }
  return value;
}

function checkData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ApiError(400, 'data must be a JSON object');
  }
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > LIMITS.docBytes) {
    throw new ApiError(413, `a document is at most ${LIMITS.docBytes / 1024} kB of JSON`);
  }
  return json;
}

// A filter value as SQLite's json_extract returns it: JSON true/false come back as 1/0.
function sqlValue(v) {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || typeof v === 'number' || typeof v === 'string') return v;
  throw new ApiError(400, 'filter values must be strings, numbers, booleans or null');
}

const toDoc = (row) => ({ id: row.id, createdAt: row.created_at, updatedAt: row.updated_at, data: JSON.parse(row.data) });

export function createArtifactDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS docs (
      slug TEXT NOT NULL,
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (slug, collection, id)
    );
  `);

  const q = {
    get: db.prepare('SELECT * FROM docs WHERE slug = ? AND collection = ? AND id = ?'),
    usage: db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM docs WHERE slug = ?'),
    insert: db.prepare('INSERT INTO docs (slug, collection, id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'),
    update: db.prepare('UPDATE docs SET data = ?, updated_at = ? WHERE slug = ? AND collection = ? AND id = ?'),
    remove: db.prepare('DELETE FROM docs WHERE slug = ? AND collection = ? AND id = ?'),
    collections: db.prepare('SELECT collection AS name, COUNT(*) AS count FROM docs WHERE slug = ? GROUP BY collection ORDER BY collection'),
    clear: db.prepare('DELETE FROM docs WHERE slug = ?'),
    rename: db.prepare('UPDATE docs SET slug = ? WHERE slug = ?'),
  };

  // Room left for this artifact once `json` replaces `previous` (0 for a new document).
  function checkRoom(slug, json, previous = null) {
    const { n, bytes } = q.usage.get(slug);
    const prevBytes = previous ? previous.data.length : 0;
    if (!previous && n >= LIMITS.artifactDocs) {
      throw new ApiError(413, `an artifact holds at most ${LIMITS.artifactDocs} documents`);
    }
    if (bytes - prevBytes + json.length > LIMITS.artifactBytes) {
      throw new ApiError(413, `an artifact holds at most ${LIMITS.artifactBytes / 1024 / 1024} MB of data`);
    }
  }

  return {
    collections(slug) {
      return q.collections.all(slug).map((r) => ({ name: r.name, count: r.count }));
    },

    // where: equality on top-level fields ({ done: false }); sort: a field, or createdAt /
    // updatedAt, with a leading "-" for descending. Field names are checked against a strict
    // pattern before they reach the SQL text; values are always bound.
    list(slug, collection, { where = {}, sort = 'createdAt', limit = LIMITS.listDefault, offset = 0 } = {}) {
      checkName(collection, 'collection');
      if (!where || typeof where !== 'object' || Array.isArray(where)) throw new ApiError(400, 'where must be an object');
      const clauses = ['slug = ?', 'collection = ?'];
      const params = [slug, collection];
      for (const [field, value] of Object.entries(where)) {
        if (!FIELD_RE.test(field)) throw new ApiError(400, `invalid field name "${field}"`);
        if (value === null) {
          clauses.push(`json_extract(data, '$.${field}') IS NULL`);
        } else {
          clauses.push(`json_extract(data, '$.${field}') = ?`);
          params.push(sqlValue(value));
        }
      }
      const desc = typeof sort === 'string' && sort.startsWith('-');
      const key = typeof sort === 'string' ? sort.replace(/^-/, '') : 'createdAt';
      let orderBy;
      if (key === 'createdAt') orderBy = 'created_at';
      else if (key === 'updatedAt') orderBy = 'updated_at';
      else if (FIELD_RE.test(key)) orderBy = `json_extract(data, '$.${key}')`;
      else throw new ApiError(400, `invalid sort field "${key}"`);
      const n = Number.isInteger(limit) ? Math.min(Math.max(limit, 1), LIMITS.listMax) : LIMITS.listDefault;
      const skip = Number.isInteger(offset) && offset > 0 ? offset : 0;
      const sql = `SELECT * FROM docs WHERE ${clauses.join(' AND ')} ORDER BY ${orderBy} ${desc ? 'DESC' : 'ASC'}, id ASC LIMIT ? OFFSET ?`;
      return db.prepare(sql).all(...params, n, skip).map(toDoc);
    },

    get(slug, collection, id) {
      const row = q.get.get(slug, checkName(collection, 'collection'), checkName(id, 'id'));
      if (!row) throw new ApiError(404, `document "${id}" not found`);
      return toDoc(row);
    },

    insert(slug, collection, data, id) {
      checkName(collection, 'collection');
      const docId = id === undefined ? crypto.randomUUID() : checkName(id, 'id');
      const json = checkData(data);
      if (q.get.get(slug, collection, docId)) throw new ApiError(409, `document "${docId}" already exists`);
      checkRoom(slug, json);
      const now = new Date().toISOString();
      q.insert.run(slug, collection, docId, json, now, now);
      return toDoc(q.get.get(slug, collection, docId));
    },

    // Replace the whole document, creating it when it does not exist yet.
    put(slug, collection, id, data) {
      checkName(collection, 'collection');
      checkName(id, 'id');
      const json = checkData(data);
      const previous = q.get.get(slug, collection, id);
      checkRoom(slug, json, previous);
      const now = new Date().toISOString();
      if (previous) q.update.run(json, now, slug, collection, id);
      else q.insert.run(slug, collection, id, json, now, now);
      return toDoc(q.get.get(slug, collection, id));
    },

    // Merge top-level fields into an existing document; a field set to null is removed.
    patch(slug, collection, id, data) {
      const previous = q.get.get(slug, checkName(collection, 'collection'), checkName(id, 'id'));
      if (!previous) throw new ApiError(404, `document "${id}" not found`);
      checkData(data);
      const merged = { ...JSON.parse(previous.data) };
      for (const [k, v] of Object.entries(data)) {
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
      const json = checkData(merged);
      checkRoom(slug, json, previous);
      q.update.run(json, new Date().toISOString(), slug, collection, id);
      return toDoc(q.get.get(slug, collection, id));
    },

    remove(slug, collection, id) {
      const { changes } = q.remove.run(slug, checkName(collection, 'collection'), checkName(id, 'id'));
      if (!changes) throw new ApiError(404, `document "${id}" not found`);
    },

    clear(slug) {
      q.clear.run(slug);
    },

    rename(oldSlug, newSlug) {
      q.rename.run(newSlug, oldSlug);
    },

    close() {
      db.close();
    },
  };
}
