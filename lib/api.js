// JSON API shared by the local server (server.js) and the Vercel function (api/index.js).
//
// Public:       GET  /api/db (archived teams left out), GET /api/teams/:id (works for archived = unlisted),
//               GET /api/me, POST /api/login, POST /api/logout
// Logged in:    PUT/DELETE /api/characters/:id  (admins only)
//               PUT/DELETE /api/teams/:id       (admins: any team; contributors: only teams they created)
//                 edits: admin -> applied immediately; contributor -> stored as a submission for approval
//                 delete: admin -> any time; contributor -> only after archiving, no approval
//               POST /api/teams/:id/archive|restore  (admins: any team; contributors: own, incl. not-yet-approved)
//               GET /api/submissions, DELETE /api/submissions/:id (withdraw own)
// Admin only:   POST /api/submissions/:id/approve|reject,
//               GET/POST /api/users, PATCH/DELETE /api/users/:id
const db = require('./db');
const auth = require('./auth');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, msg) => { throw new HttpError(status, msg); };

function json(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
}

const MAX_BODY = 10 * 1024 * 1024;
async function readBody(req) {
  // Vercel pre-parses JSON bodies into req.body
  if (req.body !== undefined) {
    if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {};
    if (Buffer.isBuffer(req.body)) return req.body.length ? JSON.parse(req.body.toString('utf8')) : {};
    return req.body ?? {};
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) fail(413, 'Request too large');
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try { return text ? JSON.parse(text) : {}; } catch { fail(400, 'Invalid JSON'); }
}

async function currentUser(req) {
  const s = auth.readSession(auth.tokenFrom(req));
  if (!s) return null;
  const u = await db.getUserById(s.uid);
  if (!u || !u.active || Number(u.token_version) !== s.tv) return null;
  return { id: Number(u.id), username: u.username, role: u.role, master: !!u.is_master };
}
const publicUser = (u) => (u ? { id: u.id, username: u.username, role: u.role, master: !!u.master } : null);
const requireUser = (u) => u || fail(401, 'Please log in');
const requireAdmin = (u) => (requireUser(u).role === 'admin' ? u : fail(403, 'Admin only'));

const USERNAME_RE = /^[A-Za-z0-9_.-]{3,32}$/;
function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) fail(400, 'Password must be at least 8 characters');
  if (pw.length > 200) fail(400, 'Password too long');
}

// Contributors see their own pending changes applied on top of the live data.
function overlay(doc, subs, user) {
  for (const s of subs) {
    const list = s.kind === 'team' ? doc.teams : doc.characters;
    if (s.action === 'delete' || !s.data) continue;
    const i = list.findIndex((x) => x.id === s.entity_id);
    const data = cleanEntity(s.data);
    if (s.kind === 'team') {
      const live = i >= 0 ? list[i] : null;
      // keep the real owner and archive state of an existing team; a new team belongs to its submitter
      data.createdBy = live ? live.createdBy : user.id;
      data.ownerName = live ? live.ownerName : user.username;
      data.ownerRole = live ? live.ownerRole : user.role;
      data.archived = live ? live.archived : !!s.archived_at;
      data.archivedAt = live ? live.archivedAt : s.archived_at || null;
      data.archivedByName = live ? live.archivedByName : s.archived_by_name || null;
      data.pendingCreate = !live;
    }
    if (i >= 0) list[i] = data; else list.push(data);
  }
  return doc;
}

const canManageTeam = (user, team) => !!user && (user.role === 'admin' || team.createdBy === user.id);

// Archived teams are UNLISTED: left out of the list unless you can manage them,
// but still readable by anyone who has the link (GET /api/teams/:id).
function hideArchived(doc, user) {
  doc.teams = doc.teams.filter((t) => !t.archived || canManageTeam(user, t));
  // Archived CHARACTERS are visible only to admins. Everyone else gets just a stub
  // ({ id, archived: true }) so teams and links can show "Unknown (Archived)" — no name, no kit.
  if (user?.role !== 'admin') {
    doc.characters = doc.characters.map((c) => (c.archived ? { id: c.id, archived: true } : c));
  }
}
// Visitors see only the contributor's name on a team: no account ids, no admin usernames
// (keeps admin login names private), and not who archived it.
function stripForVisitor(t) {
  if (t.ownerRole === 'admin') delete t.ownerName;
  delete t.createdBy;
  delete t.ownerRole;
  delete t.archivedByName;
  return t;
}

// Who may change what:
//  - Characters: admins only (Master Admin + admins).
//  - Teams & Rotations: admins can manage every team; contributors only teams they created.
//    Contributor edits wait for approval; archive / restore / delete (after archiving) do not.
async function checkEntityAccess(user, kind, id, info) {
  if (user.role === 'admin') return;
  if (kind === 'character') fail(403, 'Only admins can manage characters');
  if (info && info.createdBy !== user.id) fail(403, 'You can only manage teams you created');
  // a team that isn't live yet belongs to whoever proposed it first
  if (!info && (await db.hasOtherPending(kind, id, user.id))) fail(403, 'You can only manage teams you created');
}
// Fields the server controls; never trust them from the client.
function cleanEntity(body) {
  const { createdBy, createdByName, ownerName, ownerRole, updatedAt, archived, archivedAt, archivedByName, pendingCreate, ...rest } = body || {};
  return rest;
}

async function saveEntity(user, kind, id, body) {
  if (!body || body.id !== id) fail(400, 'Body id does not match URL');
  const info = await db.entityInfo(kind, id);
  await checkEntityAccess(user, kind, id, info);
  const data = cleanEntity(body);
  if (user.role === 'admin') {
    const updatedAt = kind === 'team' ? await db.saveTeam(data, user.id, user.username) : await db.saveCharacter(data);
    return { ok: true, mode: 'saved', updatedAt };
  }
  const sub = await db.upsertSubmission({
    userId: user.id, kind, entityId: id, entityName: String(data.name || ''),
    action: info ? 'update' : 'create', data, baseUpdatedAt: info?.updatedAt,
  });
  return { ok: true, mode: 'submitted', submissionId: sub.id };
}

// Delete (permanent, no approval):
//  - admins: any character or team, directly
//  - contributors: only their own team, and only after archiving it
async function deleteEntity(user, kind, id) {
  const info = await db.entityInfo(kind, id);
  await checkEntityAccess(user, kind, id, info);
  if (user.role === 'admin') {
    if (!info) fail(404, `${kind === 'team' ? 'Team' : 'Character'} not found`);
    if (kind === 'team') await db.deleteTeam(id); else await db.deleteCharacter(id);
    await db.withdrawPendingFor(kind, id);
    return { ok: true, mode: 'deleted' };
  }
  if (info) {
    if (!info.archived) fail(409, 'Archive the team before deleting it');
    await db.deleteTeam(id);
    await db.withdrawPendingFor(kind, id);
    return { ok: true, mode: 'deleted' };
  }
  // a new team that isn't approved yet: deleting it cancels the submission
  const sub = await db.getOwnPending(user.id, kind, id);
  if (!sub || sub.action !== 'create') fail(404, 'Team not found');
  if (!sub.archived_at) fail(409, 'Archive the team before deleting it');
  await db.withdrawSubmission(sub.id);
  return { ok: true, mode: 'deleted' };
}

// Archive / restore a team (immediate, no approval). Works for a contributor's not-yet-approved team too:
// the archive is remembered on their submission and applied when it is approved.
async function setTeamArchived(user, id, archived) {
  const info = await db.entityInfo('team', id);
  if (info) {
    if (user.role !== 'admin' && info.createdBy !== user.id) fail(403, 'You can only manage teams you created');
    if (archived && !info.archived) await db.archiveTeam(id, user.id, user.username);
    if (!archived && info.archived) await db.restoreTeam(id);
    return { ok: true, archived };
  }
  const sub = await db.getOwnPending(user.id, 'team', id);
  if (!sub || sub.action !== 'create') fail(404, 'Team not found');
  await db.setSubmissionArchived(sub.id, archived, user.id, user.username);
  return { ok: true, archived, pending: true };
}

async function route(req, res, parts, user) {
  const m = req.method;
  const [a, b, c] = parts;

  if (a === 'db' && m === 'GET') {
    const doc = await db.readAll();
    if (user?.role === 'contributor') {
      const mine = await db.listSubmissions({ userId: user.id, status: 'pending' });
      overlay(doc, mine, user);
      doc.pending = mine.map((s) => ({ id: Number(s.id), kind: s.kind, entityId: s.entity_id, action: s.action }));
    }
    if (user?.role === 'admin') doc.pendingCount = await db.countPending();
    hideArchived(doc, user);
    if (!user) doc.teams.forEach(stripForVisitor);
    return json(res, 200, doc);
  }

  // One team by link — also works for archived (unlisted) teams, for everyone.
  if (a === 'teams' && b && !c && m === 'GET') {
    const doc = await db.readAll();
    if (user?.role === 'contributor') overlay(doc, await db.listSubmissions({ userId: user.id, status: 'pending' }), user);
    const team = doc.teams.find((t) => t.id === b);
    if (!team) fail(404, 'Team not found');
    return json(res, 200, { team: user ? team : stripForVisitor(team) });
  }

  // Archive / restore a character: Master Admin and admins only
  if (a === 'characters' && b && (c === 'archive' || c === 'restore') && m === 'POST') {
    requireAdmin(user);
    const info = await db.entityInfo('character', b);
    if (!info) fail(404, 'Character not found');
    if (c === 'archive' && !info.archived) await db.archiveCharacter(b, user.username);
    if (c === 'restore' && info.archived) await db.restoreCharacter(b);
    return json(res, 200, { ok: true, archived: c === 'archive' });
  }

  if (a === 'teams' && b && (c === 'archive' || c === 'restore') && m === 'POST') {
    requireUser(user);
    return json(res, 200, await setTeamArchived(user, b, c === 'archive'));
  }

  if (a === 'me' && m === 'GET') return json(res, 200, { user: publicUser(user) });

  if (a === 'login' && m === 'POST') {
    const { username, password } = await readBody(req);
    if (typeof username !== 'string' || typeof password !== 'string') fail(400, 'Username and password required');
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    const key = `${ip}|${username.toLowerCase()}`;
    if (auth.throttle(key)) fail(429, 'Too many attempts. Try again in a few minutes.');
    const u = await db.getUserForLogin(username);
    const ok = u ? auth.verifyPassword(password, u.password_hash) : auth.burnPasswordCheck(password) && false;
    if (!ok || !u.active) {
      auth.recordFailure(key);
      fail(401, 'Invalid username or password');
    }
    auth.clearFailures(key);
    await db.touchLogin(u.id);
    return json(res, 200, { user: publicUser({ id: Number(u.id), username: u.username, role: u.role, master: !!u.is_master }) },
      { 'Set-Cookie': auth.sessionCookie(req, auth.signSession(u)) });
  }

  if (a === 'logout' && m === 'POST') return json(res, 200, { ok: true }, { 'Set-Cookie': auth.clearCookie(req) });

  if ((a === 'characters' || a === 'teams') && b && !c) {
    const kind = a === 'teams' ? 'team' : 'character';
    requireUser(user);
    if (m === 'PUT') return json(res, 200, await saveEntity(user, kind, b, await readBody(req)));
    if (m === 'DELETE') return json(res, 200, await deleteEntity(user, kind, b));
  }

  if (a === 'submissions') {
    requireUser(user);
    if (!b && m === 'GET') {
      const status = new URL(req.url, 'http://x').searchParams.get('status') || undefined;
      const subs = await db.listSubmissions({ userId: user.role === 'admin' ? undefined : user.id, status });
      if (user.role === 'admin') {
        // flag submissions whose target changed after the contributor started editing
        const info = new Map();
        for (const s of subs) {
          if (s.status !== 'pending') continue;
          const k = s.kind + ':' + s.entity_id;
          if (!info.has(k)) info.set(k, await db.entityInfo(s.kind, s.entity_id));
          const cur = info.get(k);
          s.stale = !!(s.base_updated_at && cur && cur.updatedAt !== s.base_updated_at);
        }
      }
      return json(res, 200, { submissions: subs });
    }
    const id = Number(b);
    const sub = Number.isInteger(id) ? await db.getSubmission(id) : null;
    if (!sub) fail(404, 'Submission not found');
    if (!c && m === 'DELETE') {
      if (user.role !== 'admin' && Number(sub.user_id) !== user.id) fail(403, 'Not your submission');
      await db.withdrawSubmission(id);
      return json(res, 200, { ok: true });
    }
    if (m === 'POST' && (c === 'approve' || c === 'reject')) {
      requireAdmin(user);
      if (sub.status !== 'pending') fail(409, `Submission is already ${sub.status}`);
      const { note = '' } = await readBody(req);
      if (c === 'approve') {
        // re-check team ownership at approval time (the team may have been created by someone else meanwhile)
        if (sub.kind === 'team') {
          const submitter = await db.getUserById(Number(sub.user_id));
          const info = await db.entityInfo('team', sub.entity_id);
          if (submitter?.role !== 'admin' && info && info.createdBy !== Number(sub.user_id)) {
            fail(409, 'This team belongs to someone else now. Reject this submission instead.');
          }
        }
        if (sub.action === 'delete') {
          if (sub.kind === 'team') await db.deleteTeam(sub.entity_id); else await db.deleteCharacter(sub.entity_id);
        } else if (sub.kind === 'team') {
          await db.saveTeam(cleanEntity(sub.data), Number(sub.user_id), sub.username);
          // a new team its owner archived before approval goes live archived (unlisted)
          if (sub.action === 'create' && sub.archived_at) await db.archiveTeam(sub.entity_id, sub.archived_by, sub.archived_by_name);
        } else await db.saveCharacter(cleanEntity(sub.data));
      }
      await db.reviewSubmission(id, c === 'approve' ? 'approved' : 'rejected', user.id, String(note).slice(0, 2000));
      return json(res, 200, { ok: true });
    }
  }

  // Permissions:
  //  - Master admin: fixed account. Can't be deleted, disabled or demoted; only the master changes its password.
  //  - Only the master can create admins or change anyone's role.
  //  - Regular admins manage contributor accounts (and their own password) only.
  if (a === 'users') {
    requireAdmin(user);
    if (!b && m === 'GET') {
      const users = (await db.listUsers()).map((u) => ({
        id: Number(u.id), username: u.username, role: u.role, active: !!u.active, master: !!u.is_master,
        created_at: u.created_at, last_login_at: u.last_login_at,
      }));
      return json(res, 200, { users });
    }
    if (!b && m === 'POST') {
      const { username, password, role = 'contributor' } = await readBody(req);
      if (!USERNAME_RE.test(String(username || ''))) fail(400, 'Username: 3–32 letters, numbers, _ . -');
      checkPassword(password);
      if (!['admin', 'contributor'].includes(role)) fail(400, 'Invalid role');
      if (role === 'admin' && !user.master) fail(403, 'Only the Master Admin can add admins');
      if (await db.getUserForLogin(username)) fail(409, 'That username is taken');
      const id = await db.createUser({ username, passwordHash: auth.hashPassword(password), role });
      return json(res, 201, { ok: true, id });
    }
    const id = Number(b);
    const target = Number.isInteger(id) ? await db.getUserById(id) : null;
    if (!target) fail(404, 'User not found');
    const self = id === user.id;
    const targetMaster = !!target.is_master;
    // regular admins may only touch contributors (or themselves)
    if (!user.master && !self && target.role === 'admin') fail(403, 'Only the Master Admin can manage admin accounts');
    if (m === 'PATCH') {
      const { password, role, active } = await readBody(req);
      if (password != null) checkPassword(password);
      if (role != null && !['admin', 'contributor'].includes(role)) fail(400, 'Invalid role');
      if (role != null && role !== target.role && !user.master) fail(403, 'Only the Master Admin can change roles');
      if (targetMaster && ((role != null && role !== 'admin') || active === false)) fail(400, 'The Master Admin cannot be disabled or demoted');
      if (targetMaster && password != null && !self) fail(403, 'Only the Master Admin can change its own password');
      if (self && (active === false || role === 'contributor')) fail(400, 'You cannot deactivate or demote your own account');
      await db.updateUser(id, { passwordHash: password != null ? auth.hashPassword(password) : null, role, active });
      return json(res, 200, { ok: true });
    }
    if (m === 'DELETE') {
      if (targetMaster) fail(400, 'The Master Admin cannot be deleted');
      if (self) fail(400, 'You cannot delete your own account');
      await db.deleteUser(id);
      return json(res, 200, { ok: true });
    }
  }

  fail(404, 'Not found');
}

async function handle(req, res, pathname) {
  try {
    // CSRF guard: state-changing requests must come from our own fetch() calls
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-requested-with'] !== 'fetch') fail(403, 'Missing request header');
    await db.init();
    const parts = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
    const user = await currentUser(req);
    await route(req, res, parts, user);
  } catch (e) {
    if (e instanceof HttpError) return json(res, e.status, { error: e.message });
    if (e instanceof db.ValidationError) return json(res, 400, { error: e.message });
    if (e && e.code === '23505') return json(res, 409, { error: 'That already exists (duplicate id or name)' });
    console.error(e);
    json(res, 500, { error: 'Server error' });
  }
}

module.exports = { handle };
