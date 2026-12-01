# Stage 5: plans and billing, support access, branding

Branch `claude/stage-5` → `main`.

## What a person can now do

- **GuestsHouse (the platform screen)**, rebuilt:
  - figures at the top: companies, paying, in free trial, income a month, invoices to be paid;
  - **Companies**: a table with plan, where each stands, rooms, stays in the last 30 days,
    what it owes and when it was last active. Open one to see its use, set its plan,
    billing (monthly or yearly), trial end and paid-until day, suspend it, add or remove
    modules, issue invoices, record payments, cancel unpaid invoices, and open it read-only
    when the owner allows;
  - **Invoices**: every invoice, "to be paid" first, with what is past due;
  - **Plans**: prices a month and a year, setup fee, room and property limits, modules;
    stop selling a plan without touching companies on it;
  - **Announcements**: a message at the top of every company's app until a date or until ended;
  - **Activity**: everything the platform's admins (and its timers) did;
  - **Settings**: how to pay (shown on invoices and to owners), invoice footer, support email.
- **Billing, by itself**:
  - next period's invoice is issued and emailed to the owner a week before the paid period or
    trial ends, priced from the plan;
  - recording a payment emails the owner; paying a subscription invoice in full moves
    "paid until" forward;
  - after the trial or the paid period ends there are 14 days of "payment due" warnings,
    then the company becomes **read-only** until it pays: everyone can still log in and see
    everything, nothing can be changed, and the owner can still open Plan and billing;
  - a plan's room and property limits are checked when rooms or properties are added.
- **The owner**:
  - Settings, **Plan and billing**: the plan, where they stand, paid until, rooms used of the
    limit, invoices, how to pay, and the plans to compare;
  - Settings, How we work, **Your brand**: their logo and colour. The colour is on every
    button and highlight in the app, on printed bills and on emails to guests and staff; a
    colour too pale for white text is darkened so it stays readable;
  - Settings, How we work, **GuestsHouse support**: let support look, read-only, for 1, 4, 24
    or 72 hours, end it at any time, and see when support last looked.
- **Everyone**: a line at the top of the app for a payment due, a read-only company, or an
  announcement (which they can hide).

## Risky parts, in plain words

Support access is a new way into a company, so it is narrow: it works only after the owner
turns it on, for the hours they chose, can only look (every change is refused before it
reaches the business code), never shows guests' ID numbers, and every look is written in the
company's own activity with the admin's name. A company that has not paid becomes read-only,
which stops the front desk from working, so it only happens after 14 days of warnings and
the payment page always stays open. Invoices and payments are GuestsHouse's own money, kept
apart from each company's books; payments can never be changed, and a paid invoice can never
be cancelled.

## Files

New:

- `packages/contracts/src/billing.ts`: plans, invoices, payments, where a company stands (one shared rule), support access and announcement shapes.
- `server/migrations/0022_platform_billing.sql`: plan, invoice, payment, settings, platform log, announcement and support tables; plan and paid-until columns on companies.
- `server/migrations/0023_platform_billing_rules.sql`: row-level security for them, append-only payments and log, checks, and the three starting plans (prices marked TODO).
- `server/migrations/0024_company_logo.sql`: the company logo column.
- `server/src/data/schema/platform.ts`: the platform's own tables.
- `server/src/services/billingService.ts`: plans, subscriptions, invoices, payments, plan limits, invoices issued on time.
- `server/src/services/supportService.ts`: support access, announcements and the platform activity list.
- `server/src/services/platformLog.ts`: writes one line of the platform activity log.
- `server/test/db/billing.test.ts`: where a company stands, invoices, payments, plan limits, read-only after grace, invoices issued once.
- `server/test/db/support.test.ts`: support only with the owner's leave, read-only, no ID numbers, ended by the owner; announcements.
- `server/test/db/branding.test.ts`: who may change the logo, private to the company, colour on emails.
- `client/src/components/Table.module.css`: StockPro's data table, shared.
- `client/src/components/TopNotices.tsx`: the support, payment and announcement lines at the top of the app.
- `client/src/screens/platform/CompanyPanel.tsx`: one company: use, subscription, invoices, modules, support.
- `client/src/screens/platform/PlatformTabs.tsx`: the invoices, plans, announcements, activity and settings tabs.
- `client/src/screens/platform/Platform.module.css`: the platform screen's styles.
- `client/src/screens/settings/BillingTab.tsx`: the owner's Plan and billing.
- `client/src/screens/settings/BrandSupport.tsx`: Your brand and GuestsHouse support sections.
- `docs/pr-stage-5.md`: this description.

Edited:

- `packages/contracts/src/api.ts`: three new answers: subscription ended, plan limit, support is read-only.
- `packages/contracts/src/index.ts`: exports billing.
- `packages/contracts/src/permissions.ts`: new permission `admin:billing`.
- `packages/contracts/src/settings.ts`: the brand colour setting and the palette made from it.
- `packages/contracts/src/views.ts`: company list with plan, billing, owed and use; the session knows billing, the logo and a support look.
- `server/src/access/accessService.ts`: billing status on every request; the read-only support actor.
- `server/src/auth/authService.ts`: billing, logo and support in the session.
- `server/src/auth/tokens.ts`: a token can be marked as a support look and end sooner.
- `server/src/data/db.ts`: platform reasons for billing and support.
- `server/src/data/schema/core.ts`, `index.ts`: plan, billing cycle, paid-until and logo on companies.
- `server/src/index.ts`: starts the billing timer.
- `server/src/mail/messages.ts`: invoice and payment emails; the company's colour on its emails.
- `server/src/mail/flows.ts`, `stayMail.ts`, `ownerReports.ts`: send in the company's colour.
- `server/src/middleware/requirePermission.ts`: refuses changes from a read-only company and from a support look.
- `server/src/routes/auth.ts`: a support look can reload its own session.
- `server/src/routes/index.ts`: billing, support and announcement routes.
- `server/src/routes/platform.ts`: plan, subscription, invoice, payment, support, announcement, activity and settings routes.
- `server/src/services/actor.ts`: the actor carries billing status and the support mark.
- `server/src/services/fileService.ts`, `server/src/storage/storage.ts`: the logo as a picture kind.
- `server/src/services/peopleService.ts`: invitations carry the company's colour.
- `server/src/services/platformService.ts`: company list with plan, billing, owed, stays and support; fixed a wrong column name.
- `server/src/services/propertyService.ts`: plan limits on new rooms and properties.
- `server/test/db/helpers.ts`: a platform admin for tests.
- `server/test/db/setupEnv.ts`: `DEBUG_LOG=error` shows server errors while debugging a test.
- `client/src/components/AppShell.tsx`, `AppShell.module.css`: the company's logo and colour; the notice lines.
- `client/src/lib/session.tsx`: enter and leave a support look (never kept on the device).
- `client/src/lib/pictures.ts`: the logo picture kind.
- `client/src/lib/useResource.ts`: exports its result type.
- `client/src/screens/frontdesk/Receipt.tsx`: logo and colour on printed bills.
- `client/src/screens/platform/PlatformScreen.tsx`: rebuilt with figures and tabs.
- `client/src/screens/settings/CompanyTab.tsx`, `SettingsScreen.tsx`: brand and support sections; the Plan and billing tab, which an email link can open.
- `docs/PLAN.md`: Stage 5 ticked (online payment still to do).
- `docs/review-notes.md`: the Stage 5 entry.

## Checks

`npm run check` passes for contracts, server and client. 66 database tests and 12 browser
tests pass. Screens tried at 390px and 1440px.

## After merging

1. Run the migrations on Neon (they add the three starting plans).
2. On the platform screen, Plans: set your real prices (the starting ones are placeholders).
3. Settings: write how to pay (bank account, mobile money number).
4. Existing companies stay on their free trial with no plan; pick a plan for each before the
   trial ends, or no invoice will be issued.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01NGezEKevwzdMaY4wnq5msN
