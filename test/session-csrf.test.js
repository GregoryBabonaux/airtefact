// The admin session cookie is not enough on its own. Every cookie-authenticated API call must
// carry the session's CSRF token, which a page on the dashboard's origin (an artifact, on a
// single-host install) cannot read: it is only written into `/` on a top-level navigation and
// returned by sign-in. Without this, uploaded HTML served from the same origin could call
// POST /api/keys with the operator's cookie and mint itself a full key.
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

import { signSession, SESSION_COOKIE } from '../lib/auth.js';
import { authRecord } from './helpers/accounts.js';
import { startServer } from './helpers/server.js';

const ADMIN = { username: 'csrf-admin', password: 'csrf-admin-password' };
const MEMBER = { username: 'csrf-member', password: 'csrf-member-password' };

async function login(srv, who = ADMIN) {
  const res = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: who.username, password: who.password }),
  });
  assert.equal(res.status, 200);
  const { csrf } = await res.json();
  const cookie = res.headers.get('set-cookie').split(';')[0];
  assert.ok(csrf && typeof csrf === 'string', 'login should return a csrf token');
  return { csrf, cookie };
}

// A GET through node:http, because fetch() writes its own Sec-Fetch-Mode over the one a test
// wants to send.
function rawGet(url, headers) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });
}

function asSession(srv, { cookie, csrf }, method, route, body, extra = {}) {
  return fetch(`${srv.base}${route}`, {
    method,
    redirect: 'manual',
    headers: {
      Cookie: cookie,
      ...(csrf !== undefined ? { 'X-Artifacts-Csrf': csrf } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('cookie-authenticated API calls need the session CSRF token', async (t) => {
  const srv = await startServer({ ARTIFACTS_ADMIN_USERNAME: ADMIN.username, ARTIFACTS_ADMIN_PASSWORD: ADMIN.password });
  t.after(() => srv.stop());
  const s = await login(srv);
  const bare = { cookie: s.cookie };

  // Reads and writes on every gate: requireAdmin, requireAuth, requireSession.
  assert.equal((await asSession(srv, bare, 'GET', '/api/keys')).status, 401);
  assert.equal((await asSession(srv, { ...bare, csrf: 'nope' }, 'GET', '/api/keys')).status, 401);
  assert.equal((await asSession(srv, s, 'GET', '/api/keys')).status, 200);

  const mint = await asSession(srv, bare, 'POST', '/api/keys', { name: 'stolen', scopes: ['full'] });
  assert.equal(mint.status, 401, 'a key was minted with the cookie alone');
  const keys = await (await asSession(srv, s, 'GET', '/api/keys')).json();
  assert.equal(keys.length, 0);

  assert.equal((await asSession(srv, bare, 'GET', '/api/artifacts')).status, 401);
  assert.equal((await asSession(srv, s, 'GET', '/api/artifacts')).status, 200);
  assert.equal((await asSession(srv, bare, 'POST', '/api/artifacts', { content: '<p>x</p>' })).status, 401);
  assert.equal((await asSession(srv, s, 'POST', '/api/artifacts', { slug: 'csrf-one', content: '<p>x</p>' })).status, 201);
  assert.equal((await asSession(srv, bare, 'GET', '/api/artifacts/csrf-one/link')).status, 401);
  assert.equal((await asSession(srv, bare, 'PUT', '/api/config', {})).status, 401);
  assert.equal(
    (await asSession(srv, bare, 'POST', '/api/auth/password', { currentPassword: ADMIN.password, newPassword: 'another-password' })).status,
    401,
  );

  // The QR image is the one exception: an <img> cannot send a header, and it shows only the
  // canonical URL of a slug the caller already named.
  assert.equal((await asSession(srv, bare, 'GET', '/api/artifacts/csrf-one/qr')).status, 200);

  // Bearer callers are unaffected.
  assert.equal((await srv.api('GET', '/api/keys')).status, 200);

  // The body-size gate does not count the cookie alone as publish authority either: a 300 kB
  // body gets the small parser's 413, not the 10 MB parser and then a 401.
  const big = JSON.stringify({ content: 'x'.repeat(300 * 1024) });
  const res = await fetch(`${srv.base}/api/artifacts`, {
    method: 'POST',
    headers: { Cookie: s.cookie, 'Content-Type': 'application/json' },
    body: big,
  });
  assert.equal(res.status, 413);
  const ok = await fetch(`${srv.base}/api/artifacts`, {
    method: 'POST',
    headers: { Cookie: s.cookie, 'X-Artifacts-Csrf': s.csrf, 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: 'csrf-big', content: 'x'.repeat(300 * 1024) }),
  });
  assert.equal(ok.status, 201);
});

test('the dashboard page carries the token only for a top-level navigation', async (t) => {
  const srv = await startServer({ ARTIFACTS_ADMIN_USERNAME: ADMIN.username, ARTIFACTS_ADMIN_PASSWORD: ADMIN.password });
  t.after(() => srv.stop());
  const s = await login(srv);

  const page = async (headers) => {
    const res = await rawGet(`${srv.base}/`, { Cookie: s.cookie, ...headers });
    assert.equal(res.status, 200);
    assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
    const m = /<meta name="artifacts-csrf" content="([^"]+)">/.exec(res.body);
    return m ? m[1] : null;
  };

  assert.equal(await page({ 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' }), s.csrf);
  assert.equal(await page({ 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }), null, 'fetch() read the token');
  assert.equal(await page({ 'Sec-Fetch-Mode': 'same-origin', 'Sec-Fetch-Dest': 'empty' }), null);
  assert.equal(await page({ 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' }), null, 'a frame got the token');
  assert.equal(await page({ 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'empty' }), null);

  // Signed out, there is no token to hand out.
  const anon = await rawGet(`${srv.base}/`, { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' });
  assert.doesNotMatch(anon.body, /<meta name="artifacts-csrf"/);
  // A browser too old to send Sec-Fetch-* still gets a working dashboard.
  assert.equal(/artifacts-csrf" content="([^"]+)"/.exec((await rawGet(`${srv.base}/`, { Cookie: s.cookie })).body)?.[1], s.csrf);
});

test('logout without the token does not sign every device out', async (t) => {
  const srv = await startServer({ ARTIFACTS_ADMIN_USERNAME: ADMIN.username, ARTIFACTS_ADMIN_PASSWORD: ADMIN.password });
  t.after(() => srv.stop());
  const s = await login(srv);

  assert.equal((await asSession(srv, { cookie: s.cookie }, 'POST', '/api/auth/logout')).status, 200);
  assert.equal((await asSession(srv, s, 'GET', '/api/keys')).status, 200, 'a tokenless logout revoked the session');

  assert.equal((await asSession(srv, s, 'POST', '/api/auth/logout')).status, 200);
  assert.equal((await asSession(srv, s, 'GET', '/api/keys')).status, 401, 'logout with the token did not revoke the session');
});

// An admin and a member, written into auth.json before boot.
async function startWithMember() {
  return startServer({}, {
    auth: await authRecord([
      { ...ADMIN, role: 'admin' },
      { ...MEMBER, role: 'member' },
    ]),
  });
}

const storedAuth = async (srv) =>
  JSON.parse(await readFile(path.join(srv.dataDir, 'artifacts', 'auth.json'), 'utf8'));

// A deploy must not sign anybody out. Cookies issued before per-account epochs carry no `ep`,
// and the account migrated from the legacy single `admin` field starts at epoch 0.
test('legacy cookie without ep stays valid', async (t) => {
  const adminSecret = 'c'.repeat(64);
  const legacy = await authRecord([{ ...ADMIN, role: 'admin' }]);
  const { salt, passwordHash } = legacy.users[0];
  const srv = await startServer({}, {
    auth: { version: 1, admin: { username: ADMIN.username, salt, passwordHash }, adminSecret, keys: [] },
  });
  t.after(() => srv.stop());

  const token = signSession({ sub: ADMIN.username, exp: Date.now() + 60_000 }, adminSecret);
  const cookie = `${SESSION_COOKIE}=${encodeURIComponent(token)}`;
  const csrf = crypto.createHmac('sha256', adminSecret).update(`csrf.${token}`).digest('base64url');

  const session = await (await asSession(srv, { cookie }, 'GET', '/api/auth/session')).json();
  assert.equal(session.authenticated, true);
  assert.equal((await asSession(srv, { cookie, csrf }, 'GET', '/api/keys')).status, 200);
});

// Decision 1: a member works with artifacts but cannot delete them, change the config or touch
// API keys.
test('member session gets publish only', async (t) => {
  const srv = await startWithMember();
  t.after(() => srv.stop());
  const m = await login(srv, MEMBER);

  assert.equal((await asSession(srv, m, 'GET', '/api/artifacts')).status, 200);
  assert.equal((await asSession(srv, m, 'POST', '/api/artifacts', { slug: 'member-one', content: '<p>x</p>' })).status, 201);
  assert.equal((await asSession(srv, m, 'DELETE', '/api/artifacts/member-one')).status, 403);
  assert.equal((await asSession(srv, m, 'PUT', '/api/config', {})).status, 403);
  assert.equal((await asSession(srv, m, 'GET', '/api/keys')).status, 403);
  assert.equal((await asSession(srv, m, 'POST', '/api/keys', { name: 'member', scopes: ['full'] })).status, 403);

  // The admin still can.
  const a = await login(srv, ADMIN);
  assert.equal((await asSession(srv, a, 'GET', '/api/keys')).status, 200);
  assert.equal((await asSession(srv, a, 'DELETE', '/api/artifacts/member-one')).status, 200);
});

test('logout signs out only that account', async (t) => {
  const srv = await startWithMember();
  t.after(() => srv.stop());
  const a = await login(srv, ADMIN);
  const m = await login(srv, MEMBER);
  const secretBefore = (await storedAuth(srv)).adminSecret;

  assert.equal((await asSession(srv, m, 'POST', '/api/auth/logout')).status, 200);
  assert.equal((await asSession(srv, m, 'GET', '/api/artifacts')).status, 401, 'the member cookie outlived logout');
  assert.equal((await asSession(srv, a, 'GET', '/api/artifacts')).status, 200, 'logout signed the admin out too');

  // The epoch moved on the member only, and adminSecret was left alone.
  const before = await storedAuth(srv);
  assert.equal(before.users.find((u) => u.username === MEMBER.username).sessionEpoch, 1);
  assert.equal(before.users.find((u) => u.username === ADMIN.username).sessionEpoch, 0);
  assert.equal(before.adminSecret, secretBefore, 'logout rotated adminSecret');

  // Signing back in works.
  const again = await login(srv, MEMBER);
  assert.equal((await asSession(srv, again, 'GET', '/api/artifacts')).status, 200);
});

test('password change keeps other accounts signed in', async (t) => {
  const srv = await startWithMember();
  t.after(() => srv.stop());
  const a = await login(srv, ADMIN);
  const m = await login(srv, MEMBER);

  const res = await asSession(srv, m, 'POST', '/api/auth/password', {
    currentPassword: MEMBER.password,
    newPassword: 'member-new-password',
  });
  assert.equal(res.status, 200);
  const { csrf } = await res.json();
  const fresh = { cookie: res.headers.get('set-cookie').split(';')[0], csrf };

  assert.equal((await asSession(srv, m, 'GET', '/api/artifacts')).status, 401, 'the old member cookie survived');
  assert.equal((await asSession(srv, fresh, 'GET', '/api/artifacts')).status, 200, 'the caller was signed out');
  assert.equal((await asSession(srv, a, 'GET', '/api/artifacts')).status, 200, 'the admin was signed out');
});

test('a password change stores the new hash and only the new password signs in', async (t) => {
  const srv = await startServer({ ARTIFACTS_ADMIN_USERNAME: ADMIN.username, ARTIFACTS_ADMIN_PASSWORD: ADMIN.password });
  t.after(() => srv.stop());
  const s = await login(srv);
  const before = await storedAuth(srv);

  const res = await asSession(srv, s, 'POST', '/api/auth/password', {
    currentPassword: ADMIN.password,
    newPassword: 'csrf-admin-new-password',
  });
  assert.equal(res.status, 200);

  const after = await storedAuth(srv);
  const user = after.users.find((u) => u.username === ADMIN.username);
  assert.notEqual(user.passwordHash, before.users[0].passwordHash);
  assert.equal(after.admin.username, ADMIN.username);
  assert.equal(after.admin.passwordHash, user.passwordHash);
  assert.equal(after.admin.salt, user.salt);

  const attempt = (password) =>
    fetch(`${srv.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: ADMIN.username, password }),
    });
  assert.equal((await attempt(ADMIN.password)).status, 401);
  assert.equal((await attempt('csrf-admin-new-password')).status, 200);
});

test('member can log in', async (t) => {
  const srv = await startWithMember();
  t.after(() => srv.stop());
  const res = await fetch(`${srv.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(MEMBER),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.role, 'member');
  assert.equal(body.username, MEMBER.username);
  assert.ok(body.csrf);
});

test('unknown username and wrong password both 401', async (t) => {
  const srv = await startWithMember();
  t.after(() => srv.stop());
  const attempt = (username, password) => fetch(`${srv.base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const unknown = await attempt('nobody-here', 'whatever-password');
  const wrong = await attempt(MEMBER.username, 'not-the-password');
  assert.equal(unknown.status, 401);
  assert.equal(wrong.status, 401);
  assert.deepEqual(await unknown.json(), { error: 'invalid credentials' });
  assert.deepEqual(await wrong.json(), { error: 'invalid credentials' });
});

test('session reports username and role', async (t) => {
  const srv = await startWithMember();
  t.after(() => srv.stop());
  const anon = await (await fetch(`${srv.base}/api/auth/session`)).json();
  assert.equal(anon.authenticated, false);
  assert.equal('username' in anon, false);
  assert.equal('role' in anon, false);

  for (const [who, role] of [[MEMBER, 'member'], [ADMIN, 'admin']]) {
    const s = await login(srv, who);
    const body = await (await asSession(srv, s, 'GET', '/api/auth/session')).json();
    assert.equal(body.authenticated, true);
    assert.equal(body.username, who.username);
    assert.equal(body.role, role);
  }
});
