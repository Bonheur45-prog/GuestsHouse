# GuestsHouse — product plan

The goal: an international, premium guesthouse and small-hotel platform that every client
wants to use, and the base for a Booking.com-style marketplace later. Built in stages; each
stage is finished, tested for every role, and checked at 390px and 1440px before the next.

Founder's decisions (30 November 2026): Cloudflare R2 for files, Brevo for email, laundry
and other departments as full modules, billing built into the product, an owner overview
modelled on CrewTrack's home dashboard. Everything else: decide and record it here.

Tick an item only when it is built, tested and pushed.

## Stage 1 — Operations core, made premium

- [x] 1.1 Menu layout choice per person (side menu or bottom bar on phones), saved with the account
- [x] 1.2 File storage: one storage module, Cloudflare R2 in production, local folder in development and tests; pictures checked by their first bytes, shrunk on the device, private, served only through checked routes
- [x] 1.3 Photos: room types and rooms, guests (portrait and ID document), staff, menu items
- [x] 1.4 Rich cards: guest ID card (photo, name, ID, nationality, stays, spend, balance), horizontal stay cards and room cards with photos
- [x] 1.5 Reservation calendar (tape chart): rooms by dates, stays as bars, drag to move or change dates, tap an empty night to book, 7/14/30-day views
- [x] 1.6 Rate plans and seasons: per room type, prices by date range and by weekday, minimum stay, prices fixed per night on each stay
- [x] 1.7 Group bookings: several rooms under one booking, one payer, check in/out the group, one group bill
- [x] 1.8 Company accounts (direct billing): corporate clients, stays charged to their account, account statement, payments against the account
- [x] 1.9 Tests: server tests for every rule above; browser tests for the receptionist and owner flows; tenancy fixtures for new tables
  - Done: server tests for every rule (`test/db/stage1.test.ts`), tenancy fixtures for the six new tables, every screen walked through in a browser at 390px and 1440px (calendar booking, group booking, payment and check-in, company-account check-out, statement and payment, rate plans, seasons, menu layout).
  - Done in Stage 2: `client/e2e` (Playwright) runs in CI on every pull request, at 390px and 1440px, for the owner, receptionist, housekeeper and kitchen, plus staff messages.

## Stage 2 — A space for every role

- [x] Owner overview across properties: money today, week, month; occupancy; arrivals; alerts (cash differences, unpaid guests, voids, out-of-order rooms); trends
- [x] Manager, receptionist, accountant, housekeeper, laundry, waiter, kitchen, maintenance home screens ("My day")
  - Done: one Today screen for everyone, built from each person's permissions (shift, kitchen, orders, rooms to clean, arrivals, departures, money). Stage 3 added rooms given to me, repairs given to me, urgent repairs and low stock.
- [x] Notifications inbox (in app), events for arrivals, cash differences, voids, low stock, maintenance
  - Done: cash differences, cancellations, rooms out of order, guests leaving owing. Arrivals are on Today. Low stock and maintenance notices come with those modules in Stage 3.
- [x] Staff messaging (property group and direct)
- [x] Each person's own profile: photo, password, menu layout, PIN for shared devices

## Stage 3 — Departments

- [x] Laundry module: guest laundry tickets (items, received, washing, ready, returned), price list, charge to room; hotel linen tracking
- [x] Housekeeping: assignments per housekeeper, checklists per room type, inspection, linen change
- [x] Maintenance: requests with photos, priority, assignee, rooms out of order until fixed
- [x] Stock for kitchen and bar: items, suppliers, receiving, usage, counts, low-stock alerts, cost of sales
- [x] Lost and found

## Stage 4 — Finance and reports

- [x] Profit and loss, balance sheet, cash flow
- [x] Guest ledger and receivables ageing (who owes, for how long), company account statements
- [x] VAT report
- [x] Sales by room type, by source, by menu item; occupancy, ADR, RevPAR by period and property
- [x] Night audit report, shift history, voids and discounts report
- [x] Every report to PDF and Excel
- [x] Brevo email: receipts, booking confirmations, invitations, password reset, scheduled daily/weekly owner reports (tested with a fake mail server in CI)
  - Done: with no `BREVO_API_KEY` nothing is sent and every screen says so; each attempt is in the email log.
- [x] Stock in StockPro's style: stock levels, restock and adjust, purchase orders (order, receive, supplier invoice, paid and owed), suppliers, barcode scan

## Stage 5 — Platform admin and billing

- [x] Plans and prices, subscriptions, invoices per company, trial end and grace period
- [x] Usage per company, read-only support access, platform audit log, announcements
- [x] Company branding (logo, colour) on the app, bills and emails
- [ ] Payment collection through Flutterwave or Paystack (adapter; manual payment recording until then)
  - Done: manual payment recording on every invoice. TODO: the online provider, once an account is open.

## Stage 6 — Ready for the booking platform

- [ ] Guest online check-in link (details and ID before arrival)
- [ ] Booking engine page per property, availability and price API
- [ ] One guest profile across channels, with duplicate matching and merge
- [ ] Channel sync groundwork (rates and availability out, reservations in)
