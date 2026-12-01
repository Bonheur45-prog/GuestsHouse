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

## When something goes wrong

- **"password authentication failed"**: the password in `.env` is not the one chosen in
  step 3. Run step 3 again: it sets the password anew.
- **"connect ECONNREFUSED 127.0.0.1:5432"**: PostgreSQL is not running. Open Services
  (Win+R, `services.msc`) and start "postgresql-x64-16".
- **"The server's settings are not valid"**: a line in `server\.env` is missing or too
  short; the message names it.
- **The app shows "Can't reach the server"**: window 1 is not running, or stopped with an
  error.
