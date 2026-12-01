# Stage 1: the operations core, made premium

Branch `claude/stage-1` → `main`. Everything in Stage 1 of `docs/PLAN.md` (items 1.1 to 1.8),
with server tests for every rule, and every screen walked through in a browser at 390px and
1440px.

## What a person can now do

- **Front desk views** in one screen: Rooms (the key-tag board), Calendar, Guests, Groups,
  Company accounts.
- **Calendar:** rooms down the side, 7, 14 or 30 days across. Drag a stay to another room or
  other days, drag its right edge to change the leaving day, tap an empty night to book it.
  Every change is confirmed and checked by the server.
- **Rate plans and seasons** (Settings, Properties and rooms): plans such as Long stay that
  take off or add a percentage or an amount, with a shortest stay and breakfast; seasons that
  set a room type's price on certain nights, with their own Friday and Saturday price. A new
  stay shows the price night by night.
- **Group bookings:** several rooms under one name and organiser, one bill or each room pays,
  one payment for the whole group, check the group in and out together. Each room can be given
  its real guest and ID before check-in.
- **Company accounts:** companies that send guests and pay later. A stay can be billed to a
  company; at check-out the bill is sent to the company's account. Each account has a
  statement, a credit limit, payment terms, and its payments.
- **Guest ID cards:** every guest as a card with portrait, ID, nationality, stays, nights,
  spend and what they owe; VIP and blocked guests.
- **Pictures:** room types, rooms, guests (portrait and ID document), staff and dishes. Shrunk
  on the phone, checked by their first bytes, private, stored in Cloudflare R2 (or a local
  folder in development).
- **My account:** own picture, own password, and the phone menu as a bottom bar or a side
  menu.
- **BrightLink look:** navy and white, a white menu, a lighter login page with the BrightLink
  logo.

## Risky parts, in plain words

Six new tables hold company data (rate plans, seasons, nightly prices, groups, company
accounts and their payments); each one is locked to its company by the database itself, and
a test tries to read and write each one as another company. Prices are worked out only on
the server, and each night's price is saved on the stay when it is booked, so changing a
season later never changes what a booked guest pays. Sending a bill to a company records it
in the books as money the company owes (the guest's bill is settled, the company account goes
up), and a company's payment brings it down; nothing is ever deleted, a payment is cancelled
with a reason. Going over a company's credit limit, booking shorter than the minimum stay, or
typing a different price all need a manager's permission and are recorded with their name.

The full entry is at the top of `docs/review-notes.md`.

## Checks

- `npm run check` passes in `packages/contracts`, `server` and `client`.
- `npm run test:db -w server`: 7 files, 36 tests pass on PostgreSQL 16.
- Browser walk-through at 390px and 1440px: no sideways scrolling, no errors in the console.
- Still to do (Stage 2): an automated browser suite in CI.

## Before merging

1. Run `npm run db:migrate` in `server/` against your Neon database (two new migrations).
2. For pictures in production, set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`
   and `R2_BUCKET` on the server host. Without them pictures go to a local folder, which a
   hosting platform may wipe on each deploy.

## Files

### Shared contracts
- Edited `packages/contracts/src/api.ts`: new error codes (blocked guest, credit limit, minimum stay, no account, deposit).
- Edited `packages/contracts/src/domain.ts`: company accounts ledger account, rate adjustments, who pays for a group.
- Edited `packages/contracts/src/schemas.ts`: bodies for rates, seasons, quotes, groups, company accounts, guest flags, reschedule, stay guest.
- Edited `packages/contracts/src/settings.ts`: menu layout preference and its patch schema.
- Edited `packages/contracts/src/views.ts`: views for rates, quotes, calendar, groups, accounts, statements, pictures on rooms, guests and people.

### Server
- New `server/migrations/0002_stage1.sql`: tables and columns for rates, seasons, nightly prices, groups, company accounts, pictures.
- New `server/migrations/0003_stage1_tenancy.sql`: row-level security and checks for the new tables.
- New `server/migrations/meta/0002_snapshot.json`, `server/migrations/meta/0003_snapshot.json`; edited `server/migrations/meta/_journal.json`: drizzle-kit records.
- New `server/src/data/schema/rates.ts`: rate plans, seasons, nightly prices, groups, accounts, account payments.
- Edited `server/src/data/schema/core.ts`, `places.ts`, `restaurant.ts`, `stays.ts`, `index.ts`: picture keys, preferences, guest details and flags, stay links to plan, group and account.
- New `server/src/storage/storage.ts`: the one storage module (R2 or local folder), picture checks.
- New `server/src/services/fileService.ts`: who may add or see each kind of picture.
- New `server/src/services/rateService.ts`: pricing by season, weekend and plan; quotes; rate settings.
- New `server/src/services/calendarService.ts`: the calendar for a property.
- New `server/src/services/bookingService.ts`: group bookings, group payment, group check-in and check-out.
- New `server/src/services/accountService.ts`: company accounts, statements, payments, cancellations; blank fields stored as empty.
- Edited `server/src/services/stayService.ts`: pricing per night, minimum stay, accounts, reschedule, set the guest, check-out to a company.
- Edited `server/src/services/folioService.ts`: nightly prices, payments for a group, moving a bill to a company account.
- Edited `server/src/services/guestService.ts`: guest card details, stats, VIP and block.
- Edited `server/src/services/peopleService.ts`, `propertyService.ts`, `restaurantService.ts`, `views.ts`: picture tokens; a new property gets a default rate plan.
- New `server/src/routes/stage1.ts`: calendar, quote, rates, groups, accounts, pictures, guest flags.
- Edited `server/src/routes/index.ts`, `server/src/routes/auth.ts`: new routes, reschedule and stay guest, saving preferences.
- Edited `server/src/auth/authService.ts`: preferences and picture in the session; default rate plan at sign-up.
- Edited `server/src/config/env.ts`, `server/.env.example`, `server/.gitignore`: R2, Brevo and storage settings (names only).
- Edited `server/eslint.config.js`, `server/package.json`: storage module rules, S3 client.
- New `server/test/db/stage1.test.ts`: tests for every Stage 1 rule.
- Edited `server/test/db/helpers.ts`, `setupEnv.ts`, `tenancy.test.ts`: upload helper, test storage folder, tenancy fixtures for new tables.

### Client
- Edited `client/src/styles/tokens.css`: BrightLink colours, more white, scrim token.
- Edited `client/index.html`, `client/vite.config.ts`, `client/public/icon.svg`, `client/public/icon-maskable.svg`: brand colour and icons.
- New `client/public/brand/mark.svg`, `client/public/brand/brightlink.png`: the BrightLink mark and logo.
- Edited `client/src/components/AppShell.tsx`, `AppShell.module.css`: white menu, My account, side menu on phones.
- New `client/src/components/MyAccountPanel.tsx`: picture, menu layout, password, log out.
- New `client/src/components/Picture.tsx`, `client/src/lib/pictures.ts`; edited `client/src/lib/api.ts`: private pictures, shrink before upload.
- New `client/src/components/Cards.tsx`, `Cards.module.css`: guest ID card, stay card, avatar.
- Edited `client/src/components/Panel.module.css`, `ui.module.css`: rows in panels never squash; scrim token.
- Edited `client/src/screens/frontdesk/FrontDeskScreen.tsx`, `FrontDesk.module.css`: the five views.
- New `client/src/screens/frontdesk/CalendarView.tsx`, `Calendar.module.css`: the calendar.
- New `client/src/screens/frontdesk/GuestsView.tsx`: guest cards and guest panel.
- New `client/src/screens/frontdesk/GroupsView.tsx`: groups list, new group, group panel.
- New `client/src/screens/frontdesk/AccountsView.tsx`: company accounts, statement, payments.
- Edited `client/src/screens/frontdesk/NewStayPanel.tsx`: rate plan, nightly prices, bill to a company, day from the calendar.
- Edited `client/src/screens/frontdesk/StayPanel.tsx`: guest card, name the guest, nightly prices, check-out to a company.
- Edited `client/src/screens/frontdesk/RoomPanel.tsx`: room picture.
- New `client/src/screens/settings/RatesSection.tsx`: rate plans and seasons.
- Edited `client/src/screens/settings/RoomsTab.tsx`, `PeopleTab.tsx`, `client/src/screens/restaurant/MenuEditor.tsx`: pictures of room types, rooms, staff and dishes.
- Edited `client/src/screens/login/LoginScreen.tsx`, `Login.module.css`: whiter login with the BrightLink logo.

### Docs
- New `docs/PLAN.md`: the six stages; Stage 1 ticked.
- New `docs/pr-stage-1.md`: this description.
- Edited `docs/review-notes.md`: Stage 1 entry.
- Edited `package-lock.json`: S3 client for R2.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01NGezEKevwzdMaY4wnq5msN
