# Review notes

Every change to tenancy, permissions or money, explained. Newest first.

## The owner's morning report, made for an owner who is away

**Permissions.** The report is built as the person who gets it (their own access), so it
shows only properties whose money they may see, as before. It now adds this morning's house
(arrivals, departures, what guests in the house owe) and the same "needs you" list as their
Today screen (cash differences, urgent repairs, rooms out of order, low stock). New route
`POST /api/reports/owner-report/sample` (`money:reports`) emails the caller the report now,
logged as a sample so it never stops the scheduled one; a receptionist is refused
(`test/db/email.test.ts`). No money changes.

## Staff page, a lighter Settings, and the setup list on Today

**Permissions.** No server change. "People and roles" moved from Settings to its own Staff
page behind `admin:people` or `admin:roles`, and the menu is edited only under Restaurant
(`restaurant:menu`), where it already was. Settings now opens for `admin:settings`,
`admin:audit` or `admin:billing`; someone who held only people, roles or menu rights reaches
their work on those pages instead. The setup list on Today shows only to `admin:settings`
holders and ticks a step only from what the server has saved.

## Full-screen department views; login limit per address raised to 60

**Permissions.** The full-screen till, kitchen display and housekeeper phone view are the same
screens as before in another frame, behind the same permissions (`restaurant:order`,
`restaurant:kitchen`, `housekeeping:view`); no new route on the server. **Login limit.** The
per-address limit on login and sign-up goes from 20 to 60 tries in 15 minutes: a guesthouse's
staff share one internet address and log in at each change of shift. Guessing one account's
password is still stopped after 10 tries by the per-email limit, which is unchanged. The
browser tests now start their server as a test server (`NODE_ENV=test`, as the database tests
do), which has no login limits and keeps emails in memory.

## MTN MoMo: ask a guest's phone to pay

**Money.** A payment by MoMo request is recorded only when MTN answers SUCCESSFUL, and only
once: the request row holds the payment's id from the start, the row is locked while the
answer is handled, and a database check refuses "recorded" on anything but a success. It goes
through the same `recordPayment` as any payment (balanced journal entry, receipt number,
method `mtn_momo`, MTN's transaction id as the reference). It is recorded even if the bill
changed meanwhile, because the money has already moved. A request for more than is owed is
refused before MTN is asked. Calls to MTN never sit inside a database transaction.
**Secrets.** Each company's MTN keys are encrypted with AES-256-GCM under the server's
`SECRETS_KEY` (environment only); they are never sent back to a device, written to a log or
to the audit log (which says only that they changed). Without `SECRETS_KEY` MoMo can not be
set up at all.
**Tenancy and permissions.** New tables `momo_accounts` and `momo_requests` get
`apply_tenancy()`. Connecting MoMo needs `admin:settings`; asking a phone to pay and reading a
request need `money:take_payment` at the stay's property. Another company finds no request
(404), a housekeeper is refused (403) (`test/db/momo.test.ts`, with MTN replaced by a stand-in).

## Cancellation and no-show charges, and the guest register

**Money.** Cancelling a reservation can now charge a fee, worked out by the server from the
owner's rules: free until a number of hours before check-in time on the arrival day, then
nothing, the first night or the whole stay; a no-show pays its own charge; a non-refundable
rate always costs the whole stay. The fee is an ordinary charge of the new kind `cancellation`
on the stay's bill, posted to room income in the same transaction as the cancellation, so the
books stay balanced and any deposit already paid covers it. Money paid beyond the fee stays on
the bill as paid ahead; giving it back is the existing "cancel this payment" (`money:refund`).
Waiving the fee needs `frontdesk:discount` and is written to the audit log with the amount and
the reason (tested: a receptionist is refused). Before confirming, the screen asks the server
what the fee would be (`GET /api/stays/:id/cancellation`, `frontdesk:reserve`).
**Privacy.** The guest register (`GET /api/reports/guest-register`, `frontdesk:view` at the
property) shows ID numbers only to people with `frontdesk:guest_id` there; others see that an
ID was given. Another company's request finds nothing (tested).

## Rooms and prices page, non-refundable rate plans

**Money.** A rate plan can now be marked non-refundable (`rate_plans.non_refundable`). It
changes no price by itself: the plan's discount works as before, and the server still works out
every price. The flag is read by the cancellation rules (next slice). Creating or changing a
plan still needs `admin:properties` at the property and is audited as before; a receptionist
is refused (`test/db/ratePlans.test.ts`). **Permissions.** "Rooms and prices" moved from a
Settings tab to its own page behind `admin:properties`; Settings no longer opens for someone
who only holds `admin:properties`, because nothing there is theirs any more.

## House rules at check-in, and the guest's signature

**Permissions.** Accepting the rules travels with the check-in itself (`POST /api/stays` with
`checkInNow`, and `POST /api/stays/:id/checkin`), so it needs `frontdesk:checkin` at the
stay's property like the check-in. A drawn signature is a new picture kind, `signature`, kept
in the company's own files and found through the stay: adding one needs `frontdesk:checkin`
at the stay's property, seeing one needs `frontdesk:view` there. A housekeeper is refused and
another company gets "not found" (`test/db/houseRules.test.ts`). The rules email goes through
the existing `POST /api/stays/:id/email` route (`frontdesk:view`), now with kind `rules`.
**Tenancy.** The new stay columns are on a table that already has row-level security; no new
table. **Rules.** When the owner turns on "must accept", the server refuses a check-in without
an acceptance (`rules_not_accepted`), and a group check-in leaves such a room out with a reason
instead of failing the group. Accepting by email needs the guest's address
(`rules_email_needs_address`). A database check keeps the method one of typed, drawn or email,
always with its time. No money changes.

## One search box for guests, stays and rooms

**Permissions.** New route `GET /api/search` starts with `anyCompanyUser()` because anyone may
open the search box; the service then fills each part only where the caller may see it:
guests with `frontdesk:view` at some property (the same rule as `GET /api/guests`), stays and
rooms with `frontdesk:view` at the property asked about. A housekeeper gets nothing back, and
a receptionist of one house gets no stays or rooms of another (`test/db/search.test.ts`).
**Tenancy.** It reads through `inCompany` like every route, so another company's search with
this company's property id finds nothing (tested). The property id is checked as a UUID.
**Also fixed:** a guest search by name (no digits) used to match every guest with a phone
number, because the phone filter became `%%`. Phone search now needs three digits and ignores
spaces in the saved number.

## The server refuses a database login that skips row-level security

**Tenancy.** On Neon, the project's own role (`neondb_owner`) belongs to `neon_superuser`,
which has BYPASSRLS: with it as `DATABASE_URL`, every company would see every other company's
rows, because the walls are row-level security. The server now checks its login when it
starts (`assertRowSecurityApplies` in `src/data/db.ts`): a superuser, or a login with
BYPASSRLS directly or through any role it belongs to, makes it refuse to start with a message
that says what to do. Migrations may run as the owner through the new, optional
`MIGRATION_DATABASE_URL`; the app itself runs as a login made with SQL (`gh_app`), which Neon
gives no admin rights. Proven by hand: a superuser and a login that gets BYPASSRLS through a
role are refused, the app login starts; all 66 database tests pass.

## Stage 5: plans and billing, support access, branding

**Tenancy.** New company tables `platform_invoices`, `platform_payments` and
`support_grants` get `apply_tenancy()` in `0023`, so a company reads only its own invoices.
`plans` and `announcements` may be read by everyone and changed only in the platform scope;
`platform_settings` and `platform_audit` are platform only. Payments and the platform log are
append-only in the database. The company logo is a picture in the company's own folder, found
through the company's own row, so another company's logo is "not found" (tested).

**Permissions.** New permission `admin:billing` (the owner holds it, like every permission).
The platform routes all start with `requirePlatformAdmin()`, which refuses any token that
carries a company. **Support access** is the one way GuestsHouse sees inside a company: the
owner opens it for 1 to 72 hours (`admin:settings`); while it is open, a platform admin gets a
token for that company marked "support", which lasts at most an hour and never past the
owner's end. The support actor holds every permission except `frontdesk:guest_id`, and every
request that is not a read is refused before any service runs (`support_read_only`),
including the admin's own account routes. Each look goes into the company's audit log with
the admin's name and into the platform log. The owner can end it at once; the token stops
working on its next request. Tests: `support.test.ts`.

**Money.** The platform's money is never in a company's books. Invoices are whole numbers,
numbered GH-year-sequence, never deleted: an open invoice with no payment can be cancelled
with a reason. Payments are recorded by hand, cannot exceed what is left, and are never
changed. Paying a subscription invoice in full moves the company's "paid until" day to the
end of that period. Next period's invoice is issued by itself a week before the paid period
(or trial) ends, once per period. Where a company stands is decided in one function
(`billingStatus` in the contracts): trial, paid, payment due for 14 days, then read-only.
**Read-only** means every request that is not a read is refused with "subscription_ended",
except the billing page; people can still log in and see everything. A plan's room and
property limits are checked when rooms or properties are added. Tests: `billing.test.ts`.

**Also fixed.** The platform's company list read a column (`audit_log.at`) that does not
exist, so it failed as soon as a company had activity; it now reads `created_at`. The test
that found it is in `billing.test.ts`.

**Known limits.** The billing and report timers run inside the API process; with two API
servers at once an automatic invoice could be issued twice (the check runs per period, but
not under a lock). TODO: move both to one scheduled job when there is more than one server.
Online payment (Flutterwave or Paystack) is not connected yet.

## Stage 4: reports, email, purchase orders

**Tenancy.** A hole found while building the reports and closed: a foreign key check does
not go through row-level security, so a write could point at another company's property or
room by its id (an owner passes every permission check on "every property"). `0017` adds
two database triggers, attached by `apply_tenancy()` to every table that has a
`property_id` or a `room_id`: the row is refused (`GH404`, answered as "not found") unless
that property or room belongs to the row's own company. `apply_tenancy()` is run again on
every company table. New company tables `email_log` (`0019`), `purchase_orders` and
`purchase_order_lines` (`0021`) get `apply_tenancy()`. `user_tokens` (invitation and reset
links) has no company: it is reached only in the platform scope (`PLATFORM_REASON.email`),
with a policy that allows nothing else. Tests: `stage4.test.ts` (another company's property
is "not found" for reports and for writes), `purchase.test.ts` (another company can not
cancel or order against someone else's supplier), and the table-by-table tenancy test.

**Permissions.** Each report states its own permission (`money:reports`, `money:shifts_all`
or `tax:reports`) and covers only the properties where the person holds it; asking for a
property outside that is "not found". Purchase orders need `stock:manage`; receiving on an
order needs `stock:receive`; paying an order needs `money:expenses` (unchanged). Sending a
guest an email needs `frontdesk:view` at that stay's property. The two new public routes
(`/api/auth/forgot`, `/api/auth/link`) sit behind the origin check and the login rate
limits; "forgot" answers the same whether or not the address exists and replies before any
work; every bad, used or expired link answers `link_invalid`.

**Money.** Reports only read the journal and the records. A purchase order moves no money:
deliveries still post Dr Stock, Cr Suppliers owed, and payments Dr Suppliers owed, Cr cash
or bank, as in Stage 3. A delivery or payment may now carry the order it belongs to, which
is checked to be for the same supplier and property; paid and owed per order are sums of
those records. Order lines are append-only in the database; cancelling an order keeps what
already arrived (in stock and owed). Noting the supplier's invoice records its number and
dates only.

**Email and secrets.** Brevo's key is read from `BREVO_API_KEY` only. With no key nothing
is sent and every screen says so (never "sent"). Links carry a random token; only its hash
is stored, it is single-use, an invitation lasts 7 days and a reset 60 minutes, a new link
ends the old ones, and setting a password ends every session's refresh token. The email log
keeps the address, subject and result, never the body or a link. An invited person is
created with a random password nobody knows until they choose their own. Owner reports run
on a timer in the API process every 15 minutes from 07:00 company time; the log (person,
kind, day) makes each go once a day. With two API servers at the same moment one report
could go twice; that is the known limit (TODO: move to a scheduled job when there is more
than one server).

**Tests.** `test/db/stage4.test.ts`, `email.test.ts`, `purchase.test.ts`; browser test
`e2e/stock.spec.ts`. All 59 database tests and 12 browser tests pass.

## Stage 3: maintenance, laundry, stock, housekeeping, lost and found

**Tenancy.** Fourteen new company tables (repair jobs and their history, laundry prices,
tickets and lines, linen items and movements, suppliers, stock items, deliveries,
movements and supplier payments, housekeeping assignments, cleanings, lost items) each get
`apply_tenancy()` in `0010`, `0012`, `0014` and `0016`. `test/db/tenancy.test.ts` seeds
rows in them for one company and proves another sees none. Movement tables (repair history,
laundry lines, linen and stock movements, deliveries) are append-only.

**Permissions.** Three new optional modules (maintenance, laundry, stock) with their own
permissions, three new housekeeping permissions, and four new starting roles (housekeeping
supervisor, laundry, maintenance, storekeeper). `0008_stage3_modules_roles.sql` upgrades
companies that exist already: their plan gains the three modules, the owner, manager,
receptionist, accountant, housekeeper and kitchen roles gain the matching new permissions,
and the four new roles are added. Roles a company made itself are not touched. It runs in
the platform scope only inside the migration's own transaction. Inspecting a room now needs
`housekeeping:inspect` (before, anyone who could clean could mark a room inspected).

**Money.** Laundry is charged to the room bill when it is taken, priced by the server from
the price list (a same-day surcharge from the settings); cancelling laundry cancels its
charge through the normal cancel path, so it needs `frontdesk:void_charge` and is audited.
Stock is now in the books: a delivery is Dr Stock (1300), Cr Suppliers owed (2100); paying
a supplier is Dr Suppliers owed, Cr cash, mobile money, card or bank, and cash comes out of
the cashier's shift like an expense (the shift's expected cash includes it). Using stock is
Dr Cost of sales (5100), Cr Stock; spoilt or missing stock is Dr Stock lost (5120), Cr Stock
(a count that finds more does the reverse). Stock is valued at weighted average cost, and
the test checks that the Stock account always equals the value of what is on the shelf.

**Proved by** `test/db/stage3.test.ts`: new companies get the modules and roles; repair
jobs (who may report, hold a room, give, move on, end; the room given back to be cleaned;
an occupied room never held); laundry (prices from the list, charge on the bill, steps in
order, cancel with the charge, linen never below zero); stock (average cost, use within
stock, low-stock notices, count losses, supplier debt and payment, books equal shelf
value); housekeeping (assignments, checklist enforced, inspection pass and send-back with
notice); lost and found (last guest suggested, given back or thrown away once).

## Stage 2: Today, inbox, staff messages, quick switching with a PIN

**Tenancy.** Four new company tables (`notifications`, `messages`, `message_reads`,
`shared_devices`) get `apply_tenancy()` in `0005_stage2_tenancy.sql` and
`0007_quick_switch_tenancy.sql`; `test/db/tenancy.test.ts` now seeds a message, a read mark
and a notice and proves another company sees none of them. Messages are append-only (a
trigger refuses changes) and go to one property's group or one person, never both (CHECK).
A direct message only reaches someone in the same company; a group only the people who see
that property.

**Permissions.** Today and the inbox are built from the reader's own permissions: money only
with `money:reports`, other people's cash only with `money:shifts_all`. Notices go to the
people who hold the matching permission on that property (cash differences to
`money:shifts_all`; cancellations and guests leaving owing to `money:reports`; rooms out of
order to `admin:properties`), never to the person who caused them, in the same transaction
as the event.

**Logging in with a PIN.** A PIN works only on a device a manager set up (`admin:settings`).
The device holds a long random token in an HTTP-only cookie limited to `/api/auth`; only its
hash is stored, and a manager can stop a device at once. The PIN is hashed with argon2id,
must be 4 to 6 digits and not a run or a repeat, is set only with the person's password,
and five wrong tries lock that person's PIN for 15 minutes (the attempts are also under the
login rate limit). A device of one company cannot switch into another company. Switching
person logs the previous person out, which is refused while their offline work is unsent,
so queued work is never sent under someone else's name.

**Proved by** `test/db/stage2.test.ts` (what each role sees on Today, notices going to the
right people and not to the person who caused them, group and direct messages staying with
their people, sending twice keeps one message, PIN rules, device setup by managers only,
lock after five tries, another company's device refused, stopped devices refused).

## Stage 1: rates and seasons, groups, company accounts, pictures

**Tenancy.** Six new company tables (`rate_plans`, `rate_periods`, `stay_nights`, `bookings`,
`accounts`, `account_payments`) have `companyColumn()` and `apply_tenancy()` in
`0003_stage1_tenancy.sql`, so the forced row-level security covers them like every other
table. `test/db/tenancy.test.ts` seeds each one for a second company and proves it cannot be
read or written across. Pictures are stored under `companies/<company id>/...`; a picture is
read only when its stored key starts with the caller's company folder, and the access check
runs before the upload body is read.

**Prices.** The server alone prices a stay: room type price, replaced on the nights a season
covers (the shortest season wins; Friday and Saturday may have their own price), then the
rate plan adds or takes off a percentage or an amount. Each night's price is written to
`stay_nights` when the stay is made, so later changes to prices never change a booked stay.
A typed price still needs `frontdesk:discount`, sets `manual_rate` and is audited. Minimum
stays come from the plan or the arrival night's season; only someone with the discount
permission can book shorter.

**Company accounts (money).** Sending a guest's bill to a company posts a payment of method
`account` on the stay (Dr 1150 company accounts, Cr 1100 guests), so the guest's bill is
settled and the company owes it. A CHECK makes `method = 'account'` and `account_id` come
together. A company's payment posts Dr cash/mobile/bank, Cr 1150; cancelling it posts the
reverse with a reason. Over the credit limit, only someone with `frontdesk:discount` can
send the bill. The deposit rule is skipped for stays billed to a company. Group payments are
shared out over the group's stays, each part a normal payment with its own ledger entry.

**Proved by** `test/db/stage1.test.ts`: seasons and weekend prices, plan adjustments, minimum
stays, calendar moves that keep or reprice nights, group booking, group payment and group
check-in and check-out, company-account check-out, statement, credit limit, account payment
and its cancellation, blocked guests, picture upload rules, and saved menu preferences.

## Deposit rule and first passwords

**Deposit.** When a company turns on "Ask for a deposit before check-in", the server refuses
a walk-in check-in unless the payment sent with it covers the chosen percent of the first
night (`deposit_required`). The app takes the payment in the same step. Proved by
`test/db/frontdesk.test.ts` ("asks for the deposit").

**First passwords.** A person added by a manager gets `mustChangePassword`; the session tells
the app, which shows only the change-password screen until they choose their own. Changing
it clears the flag. Resetting someone's password ends all their logins. Proved by
`test/db/frontdesk.test.ts` ("makes a person with a first password change it").

## Foundation (first pull request)

**What:** the data layer, tenancy, permissions, the ledger, and the front desk, money and
restaurant rules.

**Tenancy.** Every company table has `company_id` and PostgreSQL row-level security,
forced so it also applies to the table owner. The app sets `app.company_id` at the start
of each transaction (`inCompany`) and nothing else can reach the database (ESLint). With
no company set, the tables look empty and refuse writes. Cross-company work (login,
refresh, sign-up, the Super Admin, commands) goes through `asPlatform(reason)`, each with
a named reason. Proved by `test/db/tenancy.test.ts`: every company table is checked for
forced RLS and a policy, every table is read as another company, a write for another
company is refused, and the API answers "not found" for another company's stay, board
and payment.

**Permissions.** One access check per route (proved by `test/unit/routeGuards.test.ts`);
services check the property. Roles are company-wide or per property. The Owner role always
holds every permission, can not be edited, and the last active owner can not be removed or
suspended. A suspended person is refused on their next request, not when their token ends.

**Money.** Whole numbers only. Every charge, payment, expense, restaurant sale and cash
difference posts a balanced journal entry in the same transaction; a database trigger
refuses an unbalanced one, and posted entries can not be changed. Voids post the reverse.
The server works out every price and total; a different nightly rate needs the discount
permission and is audited. Payments can not exceed what the whole stay will cost.
Proved by `test/db/frontdesk.test.ts`, `money.test.ts` and `restaurant.test.ts`, which
check the trial balance after each flow.

**Double booking.** An exclusion constraint on `stays` refuses two live stays in one room
on overlapping nights, whatever the code does.
