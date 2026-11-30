# Review notes

Every change to tenancy, permissions or money, explained. Newest first.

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
