// The account API: an admin (session or bootstrap bearer) lists, adds, updates and removes
// dashboard accounts. A member gets 403 on all of it. A password reset or a delete kills that
// account's open sessions at once and leaves everyone else signed in, and no sequence of calls
// can leave the instance without an admin.
import test from 'node:test';
import assert from 'node:assert/strict';

import { assertKeepsAnAdmin, assertNotSelf } from '../lib/users.js';
import { authRecord } from './helpers/accounts.js';
import { startServer } from './helpers/server.js';

const ADMIN = { username: 'users-admin', password: 'users-admin-password', role: 'admin' };
const ADMIN2 = { username: 'users-admin2', password: 'users-admin2-password', role: 'admin' };
const ALICE = { username: 'alice', password: 'alice-password', role: 'member' };
const CAROL = { username: 'carol', password: 'carol-password', role: 'member' };

function rawLogin(srv, who) {
  return fetch(`${srv.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: who.username, password: who.password }),
  });
}

async function login(srv, who) {
  const res = await rawLogin(srv, who);
  assert.equal(res.status, 200, `login as ${who.username}`);
  const { csrf } = await res.json();
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return { csrf, cookie };
}

function asSession(srv, { cookie, csrf }, method, route, body) {
  return fetch(`${srv.base}${route}`, {
    method,
    redirect: 'manual',
    headers: {
      Cookie: cookie,
      'X-Artifacts-Csrf': csrf,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function boot(t, accounts) {
  const srv = await startServer({}, { auth: await authRecord(accounts) });
  t.after(() => srv.stop());
  return srv;
}

test('assertKeepsAnAdmin and assertNotSelf', () => {
  const users = [
    { username: 'a', role: 'admin' },
    { username: 'b', role: 'member' },
  ];
  assert.throws(() => assertKeepsAnAdmin(users, { remove: 'a' }), { status: 409, message: 'at least one admin is required' });
  assert.throws(() => assertKeepsAnAdmin(users, { demote: 'a' }), { status: 409, message: 'at least one admin is required' });
  assert.doesNotThrow(() => assertKeepsAnAdmin(users, { remove: 'b' }));
  assert.doesNotThrow(() => assertKeepsAnAdmin([...users, { username: 'c', role: 'admin' }], { remove: 'a' }));
  // A role this server does not know is not an admin.
  assert.throws(() => assertKeepsAnAdmin([{ username: 'x', role: 'Admin' }, { username: 'a', role: 'admin' }], { remove: 'a' }), { status: 409 });

  assert.throws(() => assertNotSelf({ username: 'a', session: true }, 'a'), { status: 409, message: 'you cannot delete your own account' });
  assert.doesNotThrow(() => assertNotSelf({ username: 'a', session: true }, 'b'));
  // The bootstrap bearer has no username, so it is never "self".
  assert.doesNotThrow(() => assertNotSelf({ admin: true, keyId: null }, 'a'));
});

test('password length is capped at 1024 characters', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE]);
  const long = await srv.api('POST', '/api/users', { username: 'toolong', password: 'x'.repeat(1025), role: 'member' });
  assert.equal(long.status, 400);
  assert.equal((await long.json()).error, 'password must be at most 1024 characters');
  const patch = await srv.api('PATCH', `/api/users/${ALICE.username}`, { password: 'x'.repeat(1025) });
  assert.equal(patch.status, 400);
  const ok = await srv.api('POST', '/api/users', { username: 'justfits', password: 'x'.repeat(1024), role: 'member' });
  assert.equal(ok.status, 201);
  const ok2 = await srv.api('PATCH', `/api/users/${ALICE.username}`, { password: 'y'.repeat(1024) });
  assert.equal(ok2.status, 200);
});

test('login refuses an account whose role is not known', async (t) => {
  const odd = { username: 'oddrole', password: 'oddrole-password', role: 'superuser' };
  const srv = await boot(t, [ADMIN, odd]);
  const res = await rawLogin(srv, odd);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error, 'invalid credentials');
  assert.equal(res.headers.get('set-cookie'), null);
});

test('admin creates a member who can then log in', async (t) => {
  const srv = await boot(t, [ADMIN]);
  const admin = await login(srv, ADMIN);
  const res = await asSession(srv, admin, 'POST', '/api/users', { username: 'bob', password: 'bob-password', role: 'member' });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.username, 'bob');
  assert.equal(body.role, 'member');
  assert.equal(typeof body.createdAt, 'string');
  assert.deepEqual(Object.keys(body).sort(), ['createdAt', 'role', 'username']);

  const loginRes = await rawLogin(srv, { username: 'bob', password: 'bob-password' });
  assert.equal(loginRes.status, 200);
  assert.equal((await loginRes.json()).role, 'member');

  // The bootstrap bearer can create accounts too.
  const viaKey = await srv.api('POST', '/api/users', { username: 'dave', password: 'dave-password', role: 'admin' });
  assert.equal(viaKey.status, 201);

  const lines = srv.output().split('\n').filter((l) => l.includes('"user-create"')).map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].username, 'bob');
  assert.equal(lines[0].by, ADMIN.username);
  assert.ok('ip' in lines[0]);
  assert.equal(lines[1].username, 'dave');
  assert.equal(lines[1].by, 'bootstrap-key');
});

test('create validates the username and the password', async (t) => {
  const srv = await boot(t, [ADMIN]);
  const bad = await srv.api('POST', '/api/users', { username: 'a b', password: 'long-enough', role: 'member' });
  assert.equal(bad.status, 400);
  const short = await srv.api('POST', '/api/users', { username: 'okname', password: 'short', role: 'member' });
  assert.equal(short.status, 400);
  assert.equal((await short.json()).error, 'password must be at least 8 characters');
});

test('duplicate username differing only by case is 409', async (t) => {
  const srv = await boot(t, [ADMIN]);
  assert.equal((await srv.api('POST', '/api/users', { username: 'Bob', password: 'bob-password', role: 'member' })).status, 201);
  const dup = await srv.api('POST', '/api/users', { username: 'bob', password: 'bob-password', role: 'member' });
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).error, 'username already taken');
  // Exact duplicate too, and against a seeded account.
  assert.equal((await srv.api('POST', '/api/users', { username: 'USERS-ADMIN', password: 'xxxxxxxx', role: 'member' })).status, 409);
});

test('listing never exposes hashes', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE]);
  const admin = await login(srv, ADMIN);
  for (const res of [await asSession(srv, admin, 'GET', '/api/users'), await srv.api('GET', '/api/users')]) {
    assert.equal(res.status, 200);
    const rows = await res.json();
    assert.deepEqual(rows.map((r) => [r.username, r.role]), [[ADMIN.username, 'admin'], [ALICE.username, 'member']]);
    for (const row of rows) {
      assert.deepEqual(Object.keys(row).sort(), ['createdAt', 'role', 'username']);
      assert.ok(!('salt' in row) && !('passwordHash' in row) && !('sessionEpoch' in row));
    }
  }
});

test('password reset kills that member\'s sessions only', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE, CAROL]);
  const admin = await login(srv, ADMIN);
  const alice = await login(srv, ALICE);
  const carol = await login(srv, CAROL);
  assert.equal((await asSession(srv, alice, 'GET', '/api/artifacts')).status, 200);

  const res = await asSession(srv, admin, 'PATCH', `/api/users/${ALICE.username}`, { password: 'alice-new-password' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { username: ALICE.username, role: 'member', createdAt: (await (await srv.api('GET', '/api/users')).json())[1].createdAt });

  assert.equal((await asSession(srv, alice, 'GET', '/api/artifacts')).status, 401);
  assert.equal((await asSession(srv, carol, 'GET', '/api/artifacts')).status, 200);
  assert.equal((await asSession(srv, admin, 'GET', '/api/users')).status, 200);

  assert.equal((await rawLogin(srv, ALICE)).status, 401);
  assert.equal((await rawLogin(srv, { ...ALICE, password: 'alice-new-password' })).status, 200);

  const line = srv.output().split('\n').find((l) => l.includes('"user-update"'));
  assert.ok(line);
  assert.equal(JSON.parse(line).by, ADMIN.username);
});

test('role change applies on the next request without signing anyone out', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE]);
  const admin = await login(srv, ADMIN);
  const alice = await login(srv, ALICE);
  assert.equal((await asSession(srv, alice, 'GET', '/api/users')).status, 403);
  const up = await asSession(srv, admin, 'PATCH', `/api/users/${ALICE.username}`, { role: 'admin' });
  assert.equal(up.status, 200);
  assert.equal((await up.json()).role, 'admin');
  assert.equal((await asSession(srv, alice, 'GET', '/api/users')).status, 200);
  // Now there are two admins, so demoting the first one is allowed.
  assert.equal((await asSession(srv, alice, 'PATCH', `/api/users/${ADMIN.username}`, { role: 'member' })).status, 200);
  assert.equal((await asSession(srv, admin, 'GET', '/api/users')).status, 403);
});

test('patch needs something to change and an existing, exactly named account', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE]);
  const empty = await srv.api('PATCH', `/api/users/${ALICE.username}`, {});
  assert.equal(empty.status, 400);
  const short = await srv.api('PATCH', `/api/users/${ALICE.username}`, { password: 'short' });
  assert.equal(short.status, 400);
  const missing = await srv.api('PATCH', '/api/users/nobody', { role: 'member' });
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'no such account');
  // Case-sensitive, like login.
  assert.equal((await srv.api('PATCH', '/api/users/ALICE', { role: 'admin' })).status, 404);
  assert.equal((await srv.api('DELETE', '/api/users/ALICE')).status, 404);
  assert.equal((await srv.api('DELETE', '/api/users/nobody')).status, 404);
});

test('deleted member\'s open session gets 401 at once', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE, CAROL]);
  const admin = await login(srv, ADMIN);
  const alice = await login(srv, ALICE);
  const carol = await login(srv, CAROL);
  const del = await asSession(srv, admin, 'DELETE', `/api/users/${ALICE.username}`);
  assert.equal(del.status, 204);
  assert.equal((await asSession(srv, alice, 'GET', '/api/artifacts')).status, 401);
  assert.equal((await asSession(srv, carol, 'GET', '/api/artifacts')).status, 200);
  assert.equal((await rawLogin(srv, ALICE)).status, 401);

  // The stale cookie says nothing about who it belonged to.
  const session = await (await fetch(`${srv.base}/api/auth/session`, { headers: { Cookie: alice.cookie } })).json();
  assert.equal(session.authenticated, false);
  assert.ok(!('username' in session) && !('role' in session));

  const rows = await (await srv.api('GET', '/api/users')).json();
  assert.deepEqual(rows.map((r) => r.username), [ADMIN.username, CAROL.username]);

  const line = srv.output().split('\n').find((l) => l.includes('"user-delete"'));
  assert.ok(line);
  assert.equal(JSON.parse(line).username, ALICE.username);
  assert.equal(JSON.parse(line).by, ADMIN.username);
});

// The cookie names its account only by username and epoch. A re-created account that restarted
// at epoch 0 would accept every cookie the deleted one had been issued, under the new role.
test('a re-created username does not revive the deleted account\'s sessions', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE, CAROL]);
  const admin = await login(srv, ADMIN);
  const alice = await login(srv, ALICE);
  const carol = await login(srv, CAROL);
  // Re-created as an admin (the escalation) and as a member again (same role).
  for (const [name, who, role] of [[ALICE.username, alice, 'admin'], [CAROL.username, carol, 'member']]) {
    assert.equal((await asSession(srv, admin, 'DELETE', `/api/users/${name}`)).status, 204);
    const again = await asSession(srv, admin, 'POST', '/api/users', { username: name, password: 'recreated-password', role });
    assert.equal(again.status, 201);
    assert.equal((await asSession(srv, who, 'GET', '/api/users')).status, 401, `${name}: /api/users`);
    assert.equal((await asSession(srv, who, 'GET', '/api/artifacts')).status, 401, `${name}: /api/artifacts`);
    const session = await (await fetch(`${srv.base}/api/auth/session`, { headers: { Cookie: who.cookie } })).json();
    assert.equal(session.authenticated, false, `${name}: /api/auth/session`);
    // The new account signs in normally.
    const fresh = await login(srv, { username: name, password: 'recreated-password' });
    assert.equal((await asSession(srv, fresh, 'GET', '/api/artifacts')).status, 200);
  }
});

test('new accounts start at a random positive session epoch', async (t) => {
  const srv = await boot(t, [ADMIN]);
  assert.equal((await srv.api('POST', '/api/users', { username: 'bob', password: 'bob-password', role: 'member' })).status, 201);
  assert.equal((await srv.api('POST', '/api/users', { username: 'eve', password: 'eve-password', role: 'member' })).status, 201);
  const { readFile } = await import('node:fs/promises');
  const path = await import('node:path');
  const stored = JSON.parse(await readFile(path.join(srv.dataDir, 'artifacts', 'auth.json'), 'utf8'));
  const epochs = stored.users.filter((u) => u.username !== ADMIN.username).map((u) => u.sessionEpoch);
  for (const ep of epochs) assert.ok(Number.isInteger(ep) && ep > 0, `epoch ${ep}`);
  // The seeded (migrated-shape) account keeps its 0.
  assert.equal(stored.users.find((u) => u.username === ADMIN.username).sessionEpoch, 0);
});

test('cannot delete or demote the last admin', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE]);
  const del = await srv.api('DELETE', `/api/users/${ADMIN.username}`);
  assert.equal(del.status, 409);
  assert.equal((await del.json()).error, 'at least one admin is required');
  const demote = await srv.api('PATCH', `/api/users/${ADMIN.username}`, { role: 'member' });
  assert.equal(demote.status, 409);
  assert.equal((await demote.json()).error, 'at least one admin is required');
  // Re-asserting the admin role is not a demotion.
  assert.equal((await srv.api('PATCH', `/api/users/${ADMIN.username}`, { role: 'admin' })).status, 200);
  const rows = await (await srv.api('GET', '/api/users')).json();
  assert.equal(rows.find((r) => r.username === ADMIN.username).role, 'admin');

  // With a second admin, the bootstrap bearer (which has no account) may delete either one.
  assert.equal((await srv.api('POST', '/api/users', { ...ADMIN2 })).status, 201);
  assert.equal((await srv.api('DELETE', `/api/users/${ADMIN.username}`)).status, 204);
  assert.equal((await srv.api('DELETE', `/api/users/${ADMIN2.username}`)).status, 409);
  const line = srv.output().split('\n').find((l) => l.includes('"user-delete"'));
  assert.equal(JSON.parse(line).by, 'bootstrap-key');
});

test('admin cannot delete itself', async (t) => {
  const srv = await boot(t, [ADMIN, ADMIN2]);
  const admin = await login(srv, ADMIN);
  const res = await asSession(srv, admin, 'DELETE', `/api/users/${ADMIN.username}`);
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, 'you cannot delete your own account');
  assert.equal((await asSession(srv, admin, 'GET', '/api/users')).status, 200);
  // Deleting the other admin is fine.
  assert.equal((await asSession(srv, admin, 'DELETE', `/api/users/${ADMIN2.username}`)).status, 204);
});

test('member gets 403 on every /api/users route', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE, CAROL]);
  const alice = await login(srv, ALICE);
  const calls = [
    ['GET', '/api/users'],
    ['POST', '/api/users', { username: 'mallory', password: 'mallory-password', role: 'admin' }],
    ['PATCH', `/api/users/${ALICE.username}`, { role: 'admin' }],
    ['PATCH', `/api/users/${CAROL.username}`, { password: 'carol-stolen-pw' }],
    ['DELETE', `/api/users/${CAROL.username}`],
    ['DELETE', `/api/users/${ADMIN.username}`],
  ];
  for (const [method, route, body] of calls) {
    assert.equal((await asSession(srv, alice, method, route, body)).status, 403, `${method} ${route}`);
  }
  const rows = await (await srv.api('GET', '/api/users')).json();
  assert.deepEqual(rows.map((r) => [r.username, r.role]), [[ADMIN.username, 'admin'], [ALICE.username, 'member'], [CAROL.username, 'member']]);
  assert.equal((await rawLogin(srv, CAROL)).status, 200);
  // Anonymous callers get 401.
  assert.equal((await fetch(`${srv.base}/api/users`)).status, 401);
});

test('invalid role is 400', async (t) => {
  const srv = await boot(t, [ADMIN, ALICE]);
  for (const role of ['owner', 'Admin', undefined, null, ['admin']]) {
    const res = await srv.api('POST', '/api/users', { username: 'bob', password: 'bob-password', role });
    assert.equal(res.status, 400, `create with role ${JSON.stringify(role)}`);
    assert.equal((await res.json()).error, 'role must be admin or member');
  }
  const patch = await srv.api('PATCH', `/api/users/${ALICE.username}`, { role: 'owner' });
  assert.equal(patch.status, 400);
  assert.equal((await patch.json()).error, 'role must be admin or member');
  const rows = await (await srv.api('GET', '/api/users')).json();
  assert.deepEqual(rows.map((r) => r.username), [ADMIN.username, ALICE.username]);
});
