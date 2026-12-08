# Character Kit

A character database and guide: kits by category, elements and matchups, seals, statuses,
interpolated skill multipliers, skill order and team rotations with hover-linked references.
Data is stored in **PostgreSQL**.

## Who can do what

- **Visitors** can read everything, with no login link and no edit buttons. Teams show the contributor who made them. Visitors never see account ids, and teams made by admins don't show the admin's username.
- **Master Admin** is the account from `ADMIN_USERNAME`/`ADMIN_PASSWORD`. It's fixed: it can't be deleted, disabled or demoted, and only the Master Admin can change its own password. Only the Master Admin can add admins or change anyone's role.
- **Admins** log in at `/#/login` (a route that isn't linked anywhere). The Master Admin and admins have full control of Characters and of every team in Teams & Rotations, and their edits go live immediately. They also review submissions and manage **contributor** accounts (not other admins).
- **Contributors** have accounts that only admins create (there's no sign-up). They **can't edit characters**. They can create teams and manage **only the teams they created**:
  - **Edits** are saved as submissions and go live only after an admin approves them.
  - **Archive / Restore** happen immediately, even for a team that isn't approved yet.
  - **Delete** is immediate, but only after the team has been archived.

### Archived = unlisted
An archived team is hidden from the Teams list and from character pages, but **anyone with its link can still open it**.
Admins and the team's owner see archived teams under the **Archived** filter, where they can restore or delete them.
Admins can delete any team at any time, whether or not it's archived.

## Run locally

You need PostgreSQL running (e.g. PostgreSQL for Windows on port 5432).

1. Create a login and a database. In `psql` as `postgres`:
   ```sql
   CREATE ROLE azur_promilia_admin LOGIN PASSWORD 'a-long-password';
   CREATE DATABASE azur_promilia_db OWNER azur_promilia_admin;
   ```
2. Configure and start the app:
   ```powershell
   npm install
   copy .env.example .env    # then set ADMIN_*, SESSION_SECRET and DATABASE_URL
   npm start                 # http://localhost:3000   — log in at http://localhost:3000/#/login
   ```
On first start the app creates its tables, adds the sample data from `seed.js` and creates the Master Admin.

## Deploy to Vercel (with Neon Postgres)

1. **Create a Postgres database.** The easiest way is Vercel → your project → **Storage → Neon**, which also sets `DATABASE_URL` for you.
   You can also create a project at console.neon.tech and copy its **pooled** connection string (the host contains `-pooler`).
2. **Push this folder to a GitHub repository** and import it in Vercel (Framework preset: *Other*). `vercel.json` already serves `public/` and routes `/api/*` to `api/index.js`.
3. **Add environment variables** in Vercel (Project → Settings → Environment Variables):
   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | the pooled Postgres connection string (`postgresql://…?sslmode=require`) |
   | `ADMIN_USERNAME` | your admin username |
   | `ADMIN_PASSWORD` | a long password (used only to create the admin the first time) |
   | `SESSION_SECRET` | random 32+ characters: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
4. Deploy. The first request creates the tables, adds the sample data and creates your Master Admin.

**To start the hosted database from your local data instead,** copy it with the standard Postgres tools before the first deploy. Use Neon's **direct** (non-pooled) connection string:
```powershell
& "C:\Program Files\PostgreSQL\18\bin\pg_dump.exe" --no-owner --no-privileges -d "<local DATABASE_URL>" -f kit.sql
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" -d "<Neon direct connection string>" -f kit.sql
```
If the hosted Postgres is an older major version than 18 and the import complains, create the Neon project on the newest Postgres version it offers.

Changing `ADMIN_PASSWORD` later doesn't change an existing account. Use **Users → Reset password** for that.

### Forgot a password (even the Master Admin's)
Accounts have no email, so there's no reset link on the login page. Anyone with database access can reset a password from the project folder:
```powershell
npm run reset-password                  # list the accounts
npm run reset-password -- <username>    # type the new password twice (hidden)
```
It uses `DATABASE_URL` from `.env`; to reset the live site, run it with the Neon `DATABASE_URL`. The account is logged out everywhere afterwards.

## Structure

| Path | What |
|---|---|
| `server.js` | Local server (static files + API) |
| `api/index.js` | Vercel serverless entry point (same API) |
| `lib/api.js` | API routes, permissions, submissions, archive rules |
| `lib/db.js` | PostgreSQL schema and queries |
| `lib/auth.js` | scrypt password hashing and signed session cookies |
| `public/` | Front end (vanilla JS modules) |
