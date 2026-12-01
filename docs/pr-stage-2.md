# Stage 2: a space for every role

Branch `claude/stage-2` → `main`.

## What a person can now do

- **Today** is the first screen for everyone (`/`). Each block shows only to the people
  whose role covers it:
  - money totals for today and the month;
  - alerts with a link to fix each one: cash short or over, cancellations, rooms out of
    order, guests leaving while they still owe, yesterday not closed, companies paying late,
    a cash shift not open;
  - each person's own work: their cash shift, kitchen tickets, open orders, rooms to clean;
  - income for the last 30 days, with the amount for each day when you point at it;
  - occupancy, arrivals and departures for each property.
- The front desk moves to `/frontdesk`.
- **Inbox (the bell):** notices go to the people who look after each thing (never to the
  person who did it), plus staff messages: one group conversation per property and
  one-to-one conversations.
- **Quick switch with a PIN:** a manager sets up a shared device, such as a front desk
  tablet, from My account. Staff set a 4 to 6 digit PIN. On that device they pick their name
  and type their PIN instead of their email and password. Devices can be stopped in
  Settings → How we work.
- **Browser tests** run in CI on every pull request at 390px and 1440px: owner,
  receptionist, housekeeper, kitchen, and a staff message.

Laundry and maintenance get their "My day" with their modules in Stage 3. That is why one
Stage 2 line in `docs/PLAN.md` stays unticked.

## Risky parts, in plain words

Four new tables hold company data (notices, messages, read marks, shared devices). The
database locks each one to its company, and a test proves another company sees none of
them. Messages can never be changed or deleted, and a direct message can only reach someone
in the same company. A PIN works only on a device a manager set up: the device keeps a
secret in a cookie that pages cannot read. Five wrong PINs lock that person for 15 minutes,
and a device of one company cannot log anyone into another company. Switching person is
refused while the previous person still has work waiting to be sent, so their work is never
sent under someone else's name.

The full entry is at the top of `docs/review-notes.md`.

## Checks

- `npm run check` passes in `packages/contracts`, `server` and `client`.
- `npm run test:db -w server`: 8 files, 41 tests pass.
- `npm run e2e -w client`: 10 browser tests pass, on a fresh database prepared the way CI
  prepares it.

## Before merging

Run `npm run db:migrate` in `server/` against your Neon database. There are four new
migrations, 0004 to 0007.

## Files

### Shared contracts
- Edited `packages/contracts/src/views.ts`: Today, alerts, notices, messages, conversations; `hasPin` on the session.
- Edited `packages/contracts/src/schemas.ts`: mark as read, message, PIN rules, PIN login, device name.
- Edited `packages/contracts/src/api.ts`: errors for a wrong PIN, a locked PIN and an unknown device.

### Server
- New `server/src/services/todayService.ts`: builds Today from the reader's permissions.
- New `server/src/services/notifyService.ts`: finds who should be told and fills their inbox; reads and marks the inbox.
- New `server/src/services/messageService.ts`: group and direct conversations, unread counts, sending.
- New `server/src/services/deviceService.ts`: lists and stops shared devices, with audit entries.
- New `server/src/auth/quickSwitch.ts`: device setup, who can switch in, PIN login with lock, setting a PIN.
- Edited `server/src/services/moneyService.ts`, `folioService.ts`, `housekeepingService.ts`, `stayService.ts`: send notices on cash differences, cancellations, rooms out of order, guests leaving owing.
- Edited `server/src/auth/authService.ts`: `hasPin` in the session; session start shared with PIN login.
- New `server/src/routes/stage2.ts`, `server/src/routes/talk.ts`; edited `server/src/routes/index.ts`, `server/src/routes/auth.ts`: `/api/today`, `/api/inbox`, `/api/messages`, `/api/devices`, `/api/auth/device`, `/api/auth/pin`, `/api/me/pin`.
- New `server/src/data/schema/talk.ts`; edited `server/src/data/schema/core.ts`, `server/src/data/schema/index.ts`: notices, messages, read marks, shared devices, PIN columns.
- New `server/migrations/0004_stage2.sql` to `0007_quick_switch_tenancy.sql` and their snapshots; edited `server/migrations/meta/_journal.json`.
- New `server/test/db/stage2.test.ts`; edited `server/test/db/tenancy.test.ts`, `server/test/db/helpers.ts`: tests for Today, inbox, messages, PIN, and the tenancy of the new tables.

### Client
- New `client/src/screens/today/TodayScreen.tsx`, `Today.module.css`: the Today screen.
- New `client/src/components/InboxPanel.tsx`, `InboxPanel.module.css`: notices and messages.
- Edited `client/src/components/AppShell.tsx`, `AppShell.module.css`: Today in the menu, the bell with its count.
- Edited `client/src/App.tsx`, `client/src/screens/frontdesk/FrontDeskScreen.tsx`: Today at `/`, front desk at `/frontdesk`, a link can open a stay.
- New `client/src/screens/login/QuickSwitch.tsx`, `QuickSwitch.module.css`; edited `LoginScreen.tsx`, `client/src/lib/session.tsx`: "Who is working?" and the PIN pad.
- Edited `client/src/components/MyAccountPanel.tsx`: set a PIN; managers set up this device.
- New `client/src/screens/settings/DevicesSection.tsx`; edited `CompanyTab.tsx`: shared devices and stopping them.
- Edited `client/src/lib/api.ts`: `put`.
- New `client/e2e/helpers.ts`, `client/e2e/roles.spec.ts`, `client/playwright.config.ts`, `client/tsconfig.e2e.json`; edited `client/package.json`, `client/.gitignore`, `package-lock.json`: browser tests.

### CI and docs
- Edited `.github/workflows/ci.yml`: a browser test job with its own database and an app login with no special rights.
- Edited `docs/PLAN.md`, `docs/review-notes.md`; new `docs/pr-stage-2.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01NGezEKevwzdMaY4wnq5msN
