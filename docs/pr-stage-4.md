# Stage 4: finance, reports, email and purchase orders

Branch `claude/stage-4` → `main`.

## What a person can now do

- **Reports** (new screen, for people with money reports, shift history or VAT reports):
  - eleven reports in three groups: Money (profit and loss, balance sheet, cash flow, who
    owes, VAT), Sales (rooms by type and source, menu items, occupancy with ADR and RevPAR)
    and Control (night audit, shifts, voids and discounts);
  - a period (today, yesterday, last 7 days, this month, last month, this year, or chosen
    dates) and one property or all;
  - every report downloads as a PDF or an Excel file.
- **Email** through Brevo:
  - adding a person sends them an invitation to choose their own password (a first
    password can still be set by hand); "Email a link to choose a password" sends it again;
  - "Forgot password?" on the login screen; the link works for one hour;
  - a booking confirmation goes to the guest when a reservation is made, if they gave an
    email address (a company setting can turn it off);
  - the bill or the booking confirmation can be emailed from a stay (envelope button);
  - owners get the money and rooms report every morning around 07:00; anyone can choose
    daily, every Monday or never in My account.
  - With no Brevo key nothing is sent and the screen says so. Nothing ever says "sent"
    unless Brevo accepted it.
- **Stock in StockPro's style**:
  - Restock, Adjust and Count buttons at the top; level cards with the ruler gauge (green,
    red when low or out); every item in a table with on hand, order level, on order,
    average cost and value;
  - **purchase orders**: "Likely to run out soon" with suggested amounts and "Order these";
    a new order with agreed prices; Receive (one or more deliveries, prefilled with what is
    still to come); the supplier's invoice number and due date; paid or owed per order;
    pay against an order; cancel what has not arrived;
  - suppliers in a table with open orders, bought and owed; edit and remove;
  - barcode scanning with the phone's camera (or typing the code) to pick an item, and a
    barcode on each item;
  - activity in a table: type, item, change, value, why, who and when.

## Risky parts, in plain words

While building the reports I found that the database's own links between tables do not
respect the wall between companies, so a request could point at another company's property
or room by its id. The database now refuses any row whose property or room belongs to
another company, and the app answers "not found"; this is tested. The new email links let
someone set a password without logging in, so each link is random, kept only as a scrambled
copy, works once, expires, and ends every other session when used. Purchase orders move no
money themselves; the existing delivery and payment entries do, and are now tied to an order
that must be for the same supplier and property.

## Files

New:

- `packages/contracts/src/reports.ts`: the eleven reports, their permissions and the report document shape.
- `server/src/services/reportService.ts`: builds every report from the journal and the records.
- `server/src/reports/files.ts`: turns a report into a PDF (pdfkit) or an Excel file (exceljs).
- `server/migrations/0017_property_guard.sql`: refuses rows that point at another company's property or room.
- `server/migrations/0018_email.sql`, `0019_email_tenancy.sql`: the email log and single-use links, with row-level security.
- `server/migrations/0020_purchase_orders.sql`, `0021_purchase_orders_tenancy.sql`: purchase orders and lines, barcodes, order links on deliveries and payments.
- `server/src/mail/mailer.ts`: Brevo sender, a "not set up" sender, and an in-memory one for tests.
- `server/src/mail/messages.ts`: the wording of every email, with every value escaped.
- `server/src/mail/flows.ts`: sending and logging, invitations, forgotten password, using a link.
- `server/src/mail/stayMail.ts`: a guest's receipt or booking confirmation.
- `server/src/mail/ownerReports.ts`: the daily and weekly owner report and its timer.
- `server/src/services/purchaseService.ts`: create, list, invoice and cancel purchase orders; paid and owed per order.
- `server/test/db/stage4.test.ts`: reports, PDF and Excel, permissions, cross-company refusals.
- `server/test/db/email.test.ts`: invitation, reset, bad links, failed sending, guest emails, owner report once a day.
- `server/test/db/purchase.test.ts`: order, two deliveries, payment, invoice, cancel, strangers refused.
- `client/src/screens/reports/ReportsScreen.tsx`, `Reports.module.css`: the Reports screen.
- `client/src/screens/login/LinkScreens.tsx`: the pages emailed links open, and "Forgot password?".
- `client/src/components/BarcodeScanner.tsx`, `BarcodeScanner.module.css`: camera barcode reader with typing as a fallback.
- `client/src/screens/stock/StockGauge.tsx`: StockPro's ruler gauge.
- `client/src/screens/stock/StockForms.tsx`: Restock, Adjust, Count, item, supplier and pay panels.
- `client/src/screens/stock/Orders.tsx`: the orders tab, new order, order details, invoice and cancel.
- `client/e2e/stock.spec.ts`: browser test of ordering and receiving.
- `docs/pr-stage-4.md`: this description.

Edited:

- `packages/contracts/src/api.ts`: error codes `link_invalid` and `email_not_sent`.
- `packages/contracts/src/domain.ts`: purchase order statuses and labels.
- `packages/contracts/src/index.ts`: exports the reports.
- `packages/contracts/src/schemas.ts`: report query, email, link, purchase order, invoice, cancel, supplier edit and barcode shapes; a first password is now optional.
- `packages/contracts/src/settings.ts`: `guestEmails` setting and the `emailReports` preference.
- `packages/contracts/src/views.ts`: purchase order views; items gain barcode and on order; suppliers gain notes, open orders and bought.
- `server/package.json`: pdfkit and exceljs.
- `server/src/data/db.ts`: platform reason `email`.
- `server/src/data/schema/talk.ts`: email log and user link tables.
- `server/src/data/schema/departments.ts`: purchase orders, lines, barcodes, order links.
- `server/src/index.ts`: starts and stops the owner report timer.
- `server/src/middleware/errorHandler.ts`: the property guard's refusal answers "not found".
- `server/src/routes/auth.ts`: public `forgot` and `link` routes behind the rate limits.
- `server/src/routes/index.ts`: report documents, invitations, guest emails, automatic booking confirmation.
- `server/src/routes/stage2.ts`: purchase order and supplier edit routes.
- `server/src/services/peopleService.ts`: invited people get a password nobody knows; `invitationFor`.
- `server/src/services/stockService.ts`: deliveries and payments tied to orders, barcodes, supplier edit, orders in the stock view.
- `client/package.json`: html5-qrcode for the scanner.
- `client/.gitignore`: ignores TypeScript build caches.
- `client/src/App.tsx`: Reports route; emailed-link pages.
- `client/src/components/AppShell.tsx`: Reports in the menu.
- `client/src/components/MyAccountPanel.tsx`: choose the report by email.
- `client/src/lib/api.ts`: file downloads with the login.
- `client/src/screens/frontdesk/StayPanel.tsx`: "Email the guest".
- `client/src/screens/login/LoginScreen.tsx`: "Forgot password?".
- `client/src/screens/settings/CompanyTab.tsx`: the booking confirmation setting.
- `client/src/screens/settings/PeopleTab.tsx`: invite by email or set a first password; send the link again.
- `client/src/screens/stock/StockScreen.tsx`, `Stock.module.css`: rebuilt in StockPro's style.
- `docs/PLAN.md`: Stage 4 ticked.
- `docs/review-notes.md`: Stage 4 entry.

## Checks

`npm run check` passes for contracts, server and client. 59 database tests and 12 browser
tests pass. Screens tried at 390px and 1440px with no sideways scroll.

## Before merging

Add `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` and `APP_URL` (the client's
address, used in email links) to the server's environment. Brevo needs the sender address
verified first.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

https://claude.ai/code/session_01NGezEKevwzdMaY4wnq5msN
