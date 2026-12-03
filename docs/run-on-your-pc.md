# Run and test GuestsHouse on your PC (Windows)

About 30 minutes the first time. Every command is typed in **PowerShell**. Where a step
says "in `server`", first go there with `cd server` from the repository folder.

## 1. Install the tools (once)

1. **Node.js 22**: download the "LTS 22" Windows installer from nodejs.org and run it.
   Check: `node -v` shows `v22.…`.
2. **Git**: from git-scm.com, if it is not installed yet.
3. **PostgreSQL 16**: from postgresql.org, download the Windows installer (EDB) and run it.
   - Keep the port **5432**.
   - It asks for a password for the user **postgres**: choose one and keep it somewhere
     safe. You need it once, in step 3.
   - Untick Stack Builder at the end; it is not needed.

## 2. Get the code

```powershell
git clone https://github.com/Bonheur45-prog/GuestsHouse.git
cd GuestsHouse
```

(If you already have it: `git checkout main` then `git pull`.)

## 3. Create the database

```powershell
.\scripts\setup-local-db.ps1
```

It asks for the **postgres** password from step 1, then a new password for the app's own
login, **guestshouse**. It creates that login (not a superuser, so the walls between
companies apply to it) and a database also called **guestshouse**.

If PowerShell refuses to run scripts, allow it for this window only and try again:
`Set-ExecutionPolicy -Scope Process Bypass`.

## 4. Set up the server

```powershell
cd server
npm ci
copy .env.example .env
notepad .env
```

In `.env`, fill in (replace `YOUR-PASSWORD` with the guestshouse password from step 3):

```
DATABASE_URL=postgresql://guestshouse:YOUR-PASSWORD@localhost:5432/guestshouse
TEST_DATABASE_URL=postgresql://guestshouse:YOUR-PASSWORD@localhost:5432/postgres
JWT_SECRET=<a long random text, see below>
```

For `JWT_SECRET`, this prints a good one to copy:

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }))
```

Leave the R2 and Brevo lines empty for now. Pictures are then kept in `server\storage-data`,
and emails are written in the email log instead of being sent (the screens say so).

Then bring the database up to date, load the demo company and create your own platform login:

```powershell
npm run db:migrate
npm run seed:demo
$env:PLATFORM_ADMIN_PASSWORD = 'choose-a-long-password'
npm run admin:create -- --name "Bright Link" --email you@example.com
Remove-Item Env:PLATFORM_ADMIN_PASSWORD
```

## 5. Set up the client

In a **second** PowerShell window, from the repository folder:

```powershell
cd client
npm ci
```

The client needs no `.env` on your PC: it finds the server at `http://localhost:4000`.

## 6. Run it

- Window 1, in `server`: `npm run dev`. Wait for "API listening on port 4000".
- Window 2, in `client`: `npm run dev`. Then open <http://localhost:5173>.

Logins:

| Who | Email | Password |
| --- | --- | --- |
| Owner of the demo company | demo@guestshouse.test | demo-password-1 |
| Receptionist | reception@guestshouse.test | demo-password-1 |
| Housekeeper | housekeeping@guestshouse.test | demo-password-1 |
| Cook | kitchen@guestshouse.test | demo-password-1 |
| You, the platform | the email from step 4 | your platform password |

To try the phone size, press F12 in Chrome and choose a phone in the device bar. To try
offline, stop the server (Ctrl+C in window 1) while the app is open.

To start again from a clean demo: drop and recreate the database by running step 3 again
after `psql -U postgres -c "DROP DATABASE guestshouse"`, then step 4's migrate and seed.

## 7. Run the checks (as CI does)

In `server`:

```powershell
npm run check     # format, lint, types, unit tests, build
npm run test:db   # 66 database tests on a throwaway database it makes and removes itself
```

In `client`:

```powershell
npm run check
```

From the repository folder, that the client's contracts are the server's:

```powershell
node scripts/check-contracts.mjs
```

The browser tests (optional on your PC; CI always runs them) need Chrome's test browser
once, then use the demo database. Stop both `npm run dev` windows first:

```powershell
cd client
npx playwright install chromium
$env:E2E_DATABASE_URL = 'postgresql://guestshouse:YOUR-PASSWORD@localhost:5432/guestshouse'
npm run e2e
```

They change the demo data (they place orders, send messages), so run `seed:demo` on a
fresh database afterwards if you want the original demo back.

## Using Neon instead of PostgreSQL on your PC

You can skip installing PostgreSQL (steps 1.3 and 3) and use your Neon database. One thing is
different: the role Neon gives you (`neondb_owner`) **skips row-level security**, the wall
between companies. So it only builds the tables, and the app uses a second login made with
SQL, which cannot skip it. The server refuses to start with a login that could.

1. In the Neon console, open your project, then **SQL Editor** (database `neondb`). Make a
   long random password for the app with **letters and digits only** (a `+`, `/`, `@`, `#` or
   `=` breaks the address it goes into). This PowerShell line makes one:

   ```powershell
   -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 32 | ForEach-Object { [char]$_ })
   ```

   Put it in place of `APP-PASSWORD` and run:

   ```sql
   CREATE ROLE gh_app WITH LOGIN PASSWORD 'APP-PASSWORD';
   GRANT USAGE ON SCHEMA public TO gh_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
     GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO gh_app;
   ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
     GRANT USAGE, SELECT ON SEQUENCES TO gh_app;
   ```

   A role made with SQL is not given Neon's admin rights, so row-level security applies to it.
   The two "default privileges" lines mean every table a migration adds later is open to the
   app at once.

2. In the Neon console, **Connect**: copy two addresses for `neondb`:
   - as **neondb_owner**, with **Connection pooling off** (the direct address);
   - then change the role to **gh_app**, with **Connection pooling on** (the address has
     `-pooler` in it). Neon only shows the password of roles it made, so type `gh_app`'s
     password into that address yourself.

3. In `server\.env`:

   ```
   DATABASE_URL=postgresql://gh_app:APP-PASSWORD@ep-....-pooler.....neon.tech/neondb?sslmode=require
   MIGRATION_DATABASE_URL=postgresql://neondb_owner:....@ep-.....neon.tech/neondb?sslmode=require
   ```

4. Then as in step 4: `npm run db:migrate` (it uses `MIGRATION_DATABASE_URL`),
   `npm run seed:demo`, and `npm run admin:create`. They make real rows in your Neon
   database, so use a Neon **branch** (for example `dev`) rather than the one you will give
   to real guesthouses, and start from a fresh branch when you want a clean demo.

5. If the tables existed before step 1 (you migrated earlier as `neondb_owner`), run once in
   the SQL Editor:

   ```sql
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO gh_app;
   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO gh_app;
   ```

Leave `TEST_DATABASE_URL` empty for Neon: the database tests create and remove their own
database and login, which is best done on a local PostgreSQL. CI runs them on every pull
request anyway.

## Trying MTN MoMo payments (sandbox)

The sandbox is free and uses test money. Nothing here touches real accounts.

1. **Make the server's secrets key (once).** In PowerShell, inside `server`:
   ```powershell
   [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
   ```
   Put the result in `server/.env` as `SECRETS_KEY=...`. It encrypts each company's MoMo
   keys in the database. Keep it with your other secrets: if it is lost, every company must
   enter its MoMo keys again. Restart the server.
2. **Get sandbox keys from MTN.** Sign up at momodeveloper.mtn.co.rw, subscribe to the
   **Collections** product, and copy its *primary key* (the subscription key). Then create an
   API user and an API key for the sandbox, as MTN's "sandbox provisioning" guide shows (a
   UUID you choose becomes the API user; MTN gives back the API key).
3. **Connect it in the app.** Log in as the owner: Settings, How we work, MTN MoMo payments.
   Choose *Sandbox (test)*, paste the API user, API key and subscription key, then
   *Connect MoMo* and *Test the connection*. The keys are never shown again.
4. **Take a payment.** Open a guest's bill, Take payment, MTN MoMo, type a sandbox test
   number from MTN's guide, and *Ask their phone to pay*. The screen waits for MTN's answer;
   the payment appears on the bill only when MTN says it succeeded. The sandbox collects in
   EUR, so sandbox amounts are test amounts only.

**Going live** needs MTN Rwanda to approve the business (company registration and tax papers)
and gives live keys; then choose *Live* and paste those. Each guesthouse that uses MoMo signs
its own contract with MTN and enters its own keys.

## When something goes wrong

- **"Not starting ... skips row-level security"**: `DATABASE_URL` uses `neondb_owner` (or
  `postgres`). Use the `gh_app` login from "Using Neon".
- **"password authentication failed for user 'gh_app'"**: the password in `DATABASE_URL` is
  not the one `gh_app` was given, or it has a sign that breaks the address. Set a new one of
  letters and digits in the Neon SQL Editor: `ALTER ROLE gh_app WITH PASSWORD 'NEW-PASSWORD';`
  and put the same one in `DATABASE_URL`.
- **"Usage: PLATFORM_ADMIN_PASSWORD=..."** when creating your platform login: the password
  must be at least 12 characters.
- **"permission denied for table ..."**: `gh_app` was made after the tables; run step 5 of
  "Using Neon".

- **"password authentication failed"**: the password in `.env` is not the one chosen in
  step 3. Run step 3 again: it sets the password anew.
- **"connect ECONNREFUSED 127.0.0.1:5432"**: PostgreSQL is not running. Open Services
  (Win+R, `services.msc`) and start "postgresql-x64-16".
- **"The server's settings are not valid"**: a line in `server\.env` is missing or too
  short; the message names it.
- **The app shows "Can't reach the server"**: window 1 is not running, or stopped with an
  error.
