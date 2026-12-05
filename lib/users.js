// Rules for the account API (GET/POST/PATCH/DELETE /api/users in server.js). Pure functions over
// the `users` list. The routes call the assert* ones inside update()'s mutate, against the stored
// record, so two tabs racing in one process cannot each remove one of the last two admins on
// the strength of a stale cache. That is serialized within one process only: across replicas
// update() is load-then-put with no compare-and-set, so two replicas can still race, and the
// bootstrap bearer can recreate an admin if both were removed.

import { ApiError } from './errors.js';
import { ROLES } from './auth.js';

export function validateRole(role) {
  if (!ROLES.includes(role)) throw new ApiError(400, 'role must be admin or member');
}

// The fields the API hands out. Never the salt, the hash or the session epoch.
export function publicUser(user) {
  return {
    username: user.username,
    role: user.role,
    createdAt: typeof user.createdAt === 'string' ? user.createdAt : null,
  };
}

// Throws unless at least one admin would remain after removing `remove` and demoting `demote`.
// Only the exact role 'admin' counts: a hand-edited role gets no session (see sessionPrincipal),
// so it cannot stand in for the last admin either.
export function assertKeepsAnAdmin(users, { remove, demote } = {}) {
  const remaining = users.filter(
    (u) => u?.role === 'admin' && u.username !== remove && u.username !== demote,
  );
  if (remaining.length === 0) throw new ApiError(409, 'at least one admin is required');
}

// A session cannot delete its own account. Only a session principal has a username; the
// bootstrap bearer has none and belongs to no account, so it is never refused here (it is still
// held to assertKeepsAnAdmin).
export function assertNotSelf(principal, username) {
  if (typeof principal?.username === 'string' && principal.username === username) {
    throw new ApiError(409, 'you cannot delete your own account');
  }
}
