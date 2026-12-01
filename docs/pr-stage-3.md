# Stage 3: departments

Branch `claude/stage-3` → `main`.

## What a person can now do

- **Maintenance** (new screen):
  - anyone with the right reports a problem in a room or another place ("Generator"),
    with how urgent it is and a photo;
  - a manager gives the job to a repair person, can take the room out of order until it
    is fixed, and follows each job's history;
  - the repair person starts the job, marks it as waiting for parts, or fixed. The room
    then comes back as "to clean", and the person who reported it is told it is fixed.
  - Urgent jobs reach every repair person at once.
- **Laundry** (new screen):
  - a price list; same-day laundry costs a percentage more, set in Settings;
  - taking a guest's laundry with + and − buttons per item. It is charged to the room bill
    at once, priced by the server;
  - a board with Received, Washing and Ready columns; reception is told when laundry is ready;
  - cancelling laundry also cancels its charge on the bill, with a reason;
  - hotel linen: on the shelf, at the laundry, how many the guesthouse should own, counts,
    and pieces thrown away.
- **Stock** for the kitchen and bar (new screen):
  - items and suppliers;
  - deliveries, which the supplier is owed until paid;
  - stock used, or spoilt and thrown away;
  - counts, where any difference is recorded as missing or found;
  - a notice when an item runs low;
  - totals for stock value, cost of what was used this month, losses this month, and what
    suppliers are owed.
  - Paying a supplier in cash comes out of the cashier's shift.
- **Housekeeping** (rebuilt):
  - a supervisor gives rooms to housekeepers for the day; housekeepers see "Only rooms
    given to me", and Today shows their count;
  - a checklist per room type; marking a room clean means ticking it all or saying why not,
    and noting whether the linen was changed;
  - an inspector passes the room, or sends it back with a reason the housekeeper receives;
  - lost and found: what was found, where, with a photo. It suggests the last guest of the
    room and records who it went back to, or that it was thrown away.
- **Today** now also shows repairs and rooms given to me, plus alerts for urgent repairs
  and low stock.
- **Phone menu:** with more than five screens, the bottom bar shows four and a "More" button.

New roles: Housekeeping supervisor, Laundry, Maintenance, Storekeeper. The owner can switch
the three new modules on or off in Settings → Modules.

## Risky parts, in plain words

Fourteen new tables hold company data. The database locks each one to its company, and a
test proves another company sees none of them. A migration gives companies that exist
already the new modules and roles, and adds the new permissions to their starting roles;
roles a company made itself are left alone. Stock is now in the books: deliveries,
supplier payments, stock used and stock lost each post a balanced entry, and a test checks
that the books' stock value always equals what is on the shelf. Laundry charges and their
cancellations go through the same path as every other charge. Marking a room inspected now
needs the new inspection permission; before, anyone who could clean could do it.

The full entry is at the top of `docs/review-notes.md`.

## Checks

- `npm run check` passes in `packages/contracts`, `server` and `client`.
- `npm run test:db -w server`: 9 files, 49 tests pass.
- `npm run e2e -w client`: 10 browser tests pass, on a phone and a computer.
- I also walked each new screen in a browser at 390px and 1440px.

## Before merging

Run `npm run db:migrate` in `server/` against your Neon database. There are nine new
migrations, 0008 to 0016; 0008 upgrades the companies that exist already.

## Files

### Shared contracts
- Edited `packages/contracts/src/modules.ts`: maintenance, laundry and stock modules.
- Edited `packages/contracts/src/permissions.ts`: their permissions, three new housekeeping permissions, and labels.
- Edited `packages/contracts/src/roles.ts`: four new starting roles; new permissions for existing ones.
- Edited `packages/contracts/src/domain.ts`: stock accounts (1300, 2100, 5100, 5120), statuses and labels for repairs, laundry, linen and stock.
- Edited `packages/contracts/src/settings.ts`: the same-day laundry surcharge.
- Edited `packages/contracts/src/schemas.ts`: request shapes for repairs, laundry, linen, stock, housekeeping and lost and found.
- Edited `packages/contracts/src/views.ts`: their views; Today's new counts and alerts; new notice kinds.
- Edited `packages/contracts/src/api.ts`: formatting only.

### Server
- New `server/src/data/schema/departments.ts`; edited `server/src/data/schema/places.ts`, `server/src/data/schema/index.ts`: the new tables and the room type checklist.
- New `server/migrations/0008_stage3_modules_roles.sql`: upgrades existing companies.
- New `server/migrations/0009` to `0016` and their snapshots; edited `server/migrations/meta/_journal.json`: tables, row-level security, checks and append-only rules.
- New `server/src/services/maintenanceService.ts`: repair jobs.
- New `server/src/services/laundryService.ts`: laundry and linen.
- New `server/src/services/stockService.ts`: stock, suppliers and their entries in the books.
- Edited `server/src/services/housekeepingService.ts`: assignments, checklists, cleanings, inspection, lost and found.
- Edited `server/src/services/moneyService.ts`: supplier payments in cash count in the shift.
- Edited `server/src/services/notifyService.ts`: notices to named people.
- Edited `server/src/services/todayService.ts`: my repairs, my rooms, urgent repairs, low stock.
- Edited `server/src/services/fileService.ts`, `server/src/storage/storage.ts`: photos on repair jobs and lost items.
- Edited `server/src/routes/stage2.ts`, `server/src/routes/index.ts`: `/api/maintenance`, `/api/laundry`, `/api/stock`, `/api/lost-found`, and new housekeeping routes.
- New `server/test/db/stage3.test.ts`; edited `server/test/db/tenancy.test.ts`, `server/test/db/permissions.test.ts`.

### Client
- New `client/src/screens/maintenance/MaintenanceScreen.tsx`, `Maintenance.module.css`.
- New `client/src/screens/laundry/LaundryScreen.tsx`, `Laundry.module.css`.
- New `client/src/screens/stock/StockScreen.tsx`, `Stock.module.css`.
- Edited `client/src/screens/housekeeping/HousekeepingScreen.tsx`; new `Housekeeping.module.css`: rebuilt housekeeping.
- Edited `client/src/screens/today/TodayScreen.tsx`: my repairs and my rooms.
- Edited `client/src/App.tsx`, `client/src/components/AppShell.tsx`, `AppShell.module.css`: routes, menu entries, the "More" button.
- Edited `client/src/lib/pictures.ts`: the new photo kinds.
- Edited `client/e2e/helpers.ts`: browser tests reach screens through "More".

### Docs
- Edited `docs/PLAN.md`, `docs/review-notes.md`; new `docs/pr-stage-3.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01NGezEKevwzdMaY4wnq5msN
