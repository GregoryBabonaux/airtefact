// Builds dashboard accounts for tests that seed auth.json before boot (startServer's `auth`
// option). Lives outside the test/*.test.js glob, like helpers/server.js.
import { hashPassword } from '../../lib/auth.js';

// One users[] entry, hashed the way the server hashes, at session epoch 0.
export async function account(username, password, role = 'member') {
  return {
    username,
    role,
    ...(await hashPassword(password)),
    sessionEpoch: 0,
    createdAt: new Date().toISOString(),
  };
}

// An auth.json record holding these accounts and nothing else. Secrets and keys are generated
// or added by the server as usual. `extra` overrides any field (an adminSecret a test signs with).
export async function authRecord(accounts, extra = {}) {
  const users = await Promise.all(accounts.map((a) => account(a.username, a.password, a.role)));
  return { version: 2, users, keys: [], ...extra };
}
