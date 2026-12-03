// Password hashing (scrypt) and stateless signed session cookies (HMAC-SHA256).
// Stateless sessions work on serverless hosts like Vercel; each user has a token_version
// that is bumped on password reset / deactivation to invalidate their existing sessions.
const crypto = require('crypto');

const COOKIE = 'ck_session';
const MAX_AGE_S = 7 * 24 * 3600;

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(pw), salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [scheme, saltB64, keyB64] = String(stored || '').split('$');
  if (scheme !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const actual = crypto.scryptSync(String(pw), Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}
// Spend the same time when the username does not exist.
const DUMMY_HASH = hashPassword(crypto.randomBytes(8).toString('hex'));
const burnPasswordCheck = (pw) => verifyPassword(pw, DUMMY_HASH);

let devSecret = null;
function secret() {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be set (at least 32 characters)');
  }
  if (!devSecret) {
    devSecret = crypto.randomBytes(32).toString('hex');
    console.warn('SESSION_SECRET not set: using a temporary secret (logins reset when the server restarts).');
  }
  return devSecret;
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (data) => crypto.createHmac('sha256', secret()).update(data).digest();

function signSession(user) {
  const payload = b64u(JSON.stringify({ uid: Number(user.id), tv: Number(user.token_version), exp: Math.floor(Date.now() / 1000) + MAX_AGE_S }));
  return `${payload}.${b64u(hmac(payload))}`;
}
function readSession(token) {
  if (!token || typeof token !== 'string') return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = hmac(payload);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || data.exp < Date.now() / 1000) return null;
    return data;
  } catch {
    return null;
  }
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isHttps(req) {
  return !!process.env.VERCEL || req.headers['x-forwarded-proto'] === 'https';
}
function sessionCookie(req, token) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_S}${isHttps(req) ? '; Secure' : ''}`;
}
function clearCookie(req) {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps(req) ? '; Secure' : ''}`;
}
const tokenFrom = (req) => parseCookies(req.headers.cookie)[COOKIE];

// Simple in-memory login throttle (per server instance).
const attempts = new Map();
function throttle(key) {
  const t = Date.now();
  const a = (attempts.get(key) || []).filter((x) => t - x < 10 * 60 * 1000);
  attempts.set(key, a);
  return a.length >= 8;
}
function recordFailure(key) {
  attempts.set(key, [...(attempts.get(key) || []), Date.now()]);
}
function clearFailures(key) {
  attempts.delete(key);
}

module.exports = {
  hashPassword, verifyPassword, burnPasswordCheck, signSession, readSession,
  sessionCookie, clearCookie, tokenFrom, throttle, recordFailure, clearFailures,
};
