# GuestsHouse

Guesthouse management for small guesthouses: front desk, guest bills, cash and mobile
money, restaurant and kitchen, housekeeping, and reports for an owner who is often away.
Multi-company (SaaS): each business has its own data, settings, staff and modules.

The rules for changing the code are in [`CLAUDE.md`](CLAUDE.md).

## What is in it

- **Front desk:** every room on one board, shown as key tags. Walk-in check-in, reservations,
  check-in, moving rooms, extending stays, extras on the bill, payments, check-out, printed bills.
- **Money:** cash shifts with a float, counting and handover; expenses; closing the
  business day; daily and period reports (occupancy, average price, room income per
  available room); a full double-entry trial balance.
- **Restaurant:** menu, orders (dine in, to the room, takeaway), kitchen tickets, paying or
  putting an order on the room bill, room service fee.
- **Housekeeping:** rooms to clean, being cleaned, ready, out of order.
- **Settings:** each company's own rules (check-in and check-out times, late fee, breakfast,
  meals in rooms, payment methods, cash shifts, offline time, receipts, VAT), properties with
  buildings, wings, room types and rooms, people and roles, modules, and an activity log.
- **Works through a lost connection:** check-ins, check-outs, bills, payments, orders and
  room cleaning are saved on the device and sent when the connection returns.

## Run it on your computer

You need Node.js 22 and a PostgreSQL 16 database (Neon works, or a local one).

1. Install everything, from the repository root:

   ```bash
   npm ci
   ```

2. Set up the server's settings. Copy the example and fill in the values:

   ```bash
   cp server/.env.example server/.env
   ```

   - `DATABASE_URL`: your Neon connection string (or local PostgreSQL). Use a login that is
     **not** a superuser; Neon's default owner login is fine.
   - `JWT_SECRET`: at least 32 random characters, for example from `openssl rand -base64 48`.
   - `CLIENT_ORIGINS=http://localhost:5173` and `COOKIE_SECURE=false` for local work.

3. Create the tables, then (optional) a demo guesthouse to try it with:

   ```bash
   npm run db:migrate -w server
   npm run seed:demo -w server
   ```

   The demo logs in as `demo@guestshouse.test` / `demo-password-1` (owner) and
   `reception@guestshouse.test` / `demo-password-1` (receptionist).

4. Point the app at the API:

   ```bash
   echo "VITE_API_URL=http://localhost:4000" > client/.env.local
   ```

5. Start both, in two terminals:

   ```bash
   npm run dev -w server
   npm run dev -w client
   ```

   Open http://localhost:5173.

6. To create the platform Super Admin (you, to manage companies and plans):

   ```bash
   cd server
   PLATFORM_ADMIN_PASSWORD='a long password' npm run admin:create -- --name "Your Name" --email you@example.com
   ```

## Checks

```bash
npm run check                      # contracts, server and client: lint, types, tests, build
TEST_DATABASE_URL=postgresql://user:pass@host:5432/postgres npm run test:db -w server
```

`TEST_DATABASE_URL` must be a PostgreSQL where the user may create databases (a local one,
or a separate Neon branch). The tests make their own throwaway database and never touch
`DATABASE_URL`. CI runs all of this on every pull request.

## Deploying

- **Server:** `npm ci && npm run build -w server`, then `npm run db:migrate:built -w server`
  and `npm start -w server` (behind Caddy or Nginx with HTTPS). Set `COOKIE_SECURE=true` and
  `CLIENT_ORIGINS` to the app's real address.
- **Client:** `VITE_API_URL=https://api.your-domain npm run build -w client`, then serve
  `client/dist` as static files, sending unknown paths to `index.html`.
