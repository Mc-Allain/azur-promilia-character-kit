#!/usr/bin/env node
// Resets a user's password straight in the database, for when nobody can log in to do it from
// Users → Reset password (e.g. the Master Admin forgot theirs). It needs DATABASE_URL, so only
// someone with database access can use it.
//
//   npm run reset-password                 list the accounts (to find the username)
//   npm run reset-password -- <username>   set a new password (typed twice, hidden)
//
// It uses DATABASE_URL from .env. To reset the live (Neon) database, run it with that DATABASE_URL.
// Saving logs the account out everywhere. Without a terminal (scripts, tests) the new password is
// read from the RESET_PASSWORD environment variable instead.
const db = require('../lib/db');
const { hashPassword } = require('../lib/auth');

const MIN_LENGTH = 8; // same rule as the app (lib/api.js)

// prompt without echoing what is typed
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const done = (err) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      stdout.write('\n');
      if (err) reject(err); else resolve(value);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done();
        if (ch === '\u0003') return done(new Error('Cancelled')); // Ctrl+C
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1); // Backspace
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function newPassword() {
  if (!process.stdin.isTTY) {
    const pw = process.env.RESET_PASSWORD;
    if (!pw) throw new Error('No terminal to type in: set RESET_PASSWORD instead');
    return pw;
  }
  const pw = await askHidden('New password: ');
  if (pw.length < MIN_LENGTH) return pw; // checked by the caller
  const again = await askHidden('Type it again: ');
  if (again !== pw) throw new Error('The two passwords do not match. Nothing was changed.');
  return pw;
}

async function main() {
  const username = process.argv[2];
  const users = await db.listUsers();

  if (!username) {
    if (!users.length) { console.log('There are no accounts yet. Start the app with ADMIN_USERNAME / ADMIN_PASSWORD set to create the Master Admin.'); return; }
    console.log('Accounts:');
    for (const u of users) {
      const tags = [u.is_master ? 'Master Admin' : u.role, u.active ? null : 'disabled'].filter(Boolean).join(', ');
      console.log(`  ${u.username}  (${tags})`);
    }
    console.log('\nReset one with:  npm run reset-password -- <username>');
    return;
  }

  const user = await db.getUserForLogin(username); // case-insensitive, like logging in
  if (!user) throw new Error(`No account named "${username}". Run "npm run reset-password" to list them.`);
  console.log(`Resetting the password of "${user.username}" (${user.is_master ? 'Master Admin' : user.role}).`);
  if (!user.active) console.log('Note: this account is disabled. Enable it from Users after logging in as an admin.');

  const pw = await newPassword();
  if (pw.length < MIN_LENGTH) throw new Error(`Password must be at least ${MIN_LENGTH} characters. Nothing was changed.`);
  await db.updateUser(user.id, { passwordHash: hashPassword(pw) });
  console.log(`Done. "${user.username}" can log in with the new password; any old sessions are logged out.`);
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => db.close().catch(() => {}));
