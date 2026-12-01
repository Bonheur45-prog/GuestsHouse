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

## How it is laid out

Two independent apps, each installed, built and hosted on its own:

- `server/`: the API (Node.js 22, Express, PostgreSQL 16).
- `client/`: the app people use (React, a PWA).

The values both must agree on (statuses, permissions, request and response shapes) live in
`server/src/contracts/`. `client/src/contracts/` is an exact copy: after changing the
server's, run `node scripts/sync-contracts.mjs` from the repository root. CI fails if the
copies differ.

## Run it on your computer

Step by step for Windows, from installing PostgreSQL to the first login:
[`docs/run-on-your-pc.md`](docs/run-on-your-pc.md). In short:

```bash
cd server && npm ci && cp .env.example .env   # fill in DATABASE_URL and JWT_SECRET
npm run db:migrate && npm run seed:demo && npm run dev
cd client && npm ci && npm run dev            # in a second terminal; open http://localhost:5173
```

Demo login: `demo@guestshouse.test` / `demo-password-1`.

## Checks

```bash
cd server && npm run check && npm run test:db   # TEST_DATABASE_URL in server/.env
cd client && npm run check
node scripts/check-contracts.mjs                # from the repository root
```

`TEST_DATABASE_URL` must be a PostgreSQL where the user may create databases (a local one,
or a separate Neon branch). The tests make their own throwaway database and never touch
`DATABASE_URL`. CI runs all of this, and the browser tests, on every pull request.

## Deploying

Each app is deployed from its own folder (on Render, Railway or Vercel: set the root
directory to `server` or `client`).

- **Server** (root `server`): build `npm ci && npm run build`, then
  `npm run db:migrate:built` and start `npm start`, behind HTTPS. Set the variables from
  `server/.env.example`, with `COOKIE_SECURE=true` and `CLIENT_ORIGINS` set to the app's
  real address.
- **Client** (root `client`): build `npm ci && npm run build` with
  `VITE_API_URL=https://api.your-domain`, then serve `dist` as static files, sending
  unknown paths to `index.html`.
