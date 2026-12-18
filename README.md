# CafeFlow — Café Management System

A local, responsive café management application built with HTML, CSS and JavaScript,
a Node.js HTTP backend, and SQLite. It uses Node's built-in modules and does not
require npm dependency downloads. The application's data stays on your computer.

## Quick start — Windows

Install Node.js 24 LTS or a newer compatible Node.js release with the built-in
`node:sqlite` module. Node 22.13+ also supports the module, but this project was
tested on Node 24.24.0.

Extract the project folder, open PowerShell inside it, and run:

```powershell
node --version
node server.mjs
```

Open **http://127.0.0.1:8787** in your browser. On your first launch, create an
administrator account in the setup screen. There are no default passwords.

Press **Ctrl+C** in the terminal to stop the server. No PowerShell script
activation, policy bypass, administrator privileges, API key, or `npm install`
is required. On Windows you may instead double-click `start.cmd`.

If port 8787 is already in use, choose another local port:

```powershell
$env:PORT = "8790"
node server.mjs
```

## Available modules

- **Dashboard:** collected sales, active orders, estimated operating result,
  stock alerts, seven-day sales chart and recent orders.
- **Point of sale:** search and filter menu, build cart, set quantity,
  dine-in/takeaway, optional registered customer, discount and tax fields,
  recorded payment method, receipt and automatic kitchen queue.
- **Orders:** search, status filtering, receipts and permitted status changes.
- **Kitchen:** pending → preparing → ready. Admin or cashier completes a ready order.
  Kitchen staff cannot see financial or customer account information.
- **Tables:** available, reserved and occupied status. Dine-in orders require an
  available table; completion or pending cancellation releases occupancy.
- **Menu:** add/edit products, categories, prices, images and recipe quantities;
  archive products by making them unavailable.
- **Inventory:** ingredient quantities, reorder threshold, unit cost, manual
  adjustments with reasons, and recipe-based deductions from each order.
- **Customers:** optional contact records and loyalty points. Walk-in customers
  need not be registered.
- **Expenses:** record operating costs outside ingredient cost.
- **Reports:** today, last seven days, current month or all-time; estimated operating
  result, payment breakdown and CSV order export.
- **Staff:** admin, cashier and kitchen accounts, hashed passwords, deactivation
  and password reset.

## A suggested walkthrough

1. Create your administrator account.
2. Review the starter menu, ingredient stock, costs and table list. These are
   fictional demonstration values, including PKR prices and opening inventory.
   Edit them to match actual operations before real-world use.
3. Add a customer if desired, or simply leave the customer field empty for walk-ins.
4. In Point of Sale, add products, choose service type, choose a table for dine-in,
   and enter any discount or tax applicable to your operation.
5. Record actual payment with the selected payment method; click
   **Record payment & create order**. This records payment; it does not charge a card.
6. Open Kitchen, start preparing, mark ready, and complete the order.
7. Review inventory, tables and dashboard changes. Try creating cashier or kitchen
   accounts and signing in to see role-specific controls.
8. Add expenses and export a sales CSV from Reports.

## Important business behavior

Prices and money totals are stored as integer paisa. Taxes and discounts are
calculated and validated by the server, not trusted from the browser.
The starter recipes deduct ingredient quantities transactionally. An order
is rejected if a configured ingredient has insufficient stock. Products without
recipes do not deduct stock.

Only pending orders can be cancelled. Cancellation restores the configured
ingredient quantities and reverses points. Actual payments and any refunds
must be handled separately; there is no real payment gateway integration.
Keep the POS status aligned with what happened at the café.

Loyalty points accrue at one point per Rs 100 collected; redemption is not
implemented. Table reservations are simple reserved/released flags, not
scheduled booking slots.

The operating estimate is gross non-cancelled collections less recorded tax,
ingredient costs at sale and recorded operating expenses. It is not audited
profit, a fiscal invoice, or a tax-compliant accounting system. Missing
recipes will understate costs; do not double-count ingredient purchase costs
as separate operating expenses.

## Data, privacy and backup

The server binds only to the local loopback interface. On first run SQLite creates:
`data/cafeflow.sqlite` (and SQLite WAL/SHM files when needed).
The login session uses an expiring HTTP-only cookie, and user passwords are
salted and hashed with scrypt. Server restarts invalidate sessions. Staff
deactivation and password changes also invalidate affected sessions.

This is a local prototype, not a hardened production deployment. It does not
provide TLS, remote-access configuration, encrypted database storage, full audit
logging, fiscal compliance, integrations with hardware payment terminals, or
external backup. Avoid exposing it to the internet. Keep the data directory
private and back it up with the server stopped. The included `.gitignore`
excludes local database files and environment secrets.

## Project structure

```text
CafeFlow_AI/
  server.mjs         HTTP routes, session authentication and authorization
  db.mjs             SQLite schema, seeded starter catalog and business rules
  public/
    index.html       Application shell
    styles.css       Responsive layout and styling
    app.js           Browser UI, forms and reports
  tests/
    api.test.mjs     API, transactions, roles and persistence
    views.test.mjs   JS markup and role navigation smoke tests
  start.cmd          Windows launcher
  package.json       Node commands (no dependencies)
  README.md          Operation guide
  TEST_RESULTS.txt   Actual verification results
```

## Automated tests

```powershell
node --test tests/*.test.mjs
```

The tests use temporary or in-memory databases rather than personal data. The
view tests execute client rendering with a lightweight DOM stub; they do not
replace visual checks in a real browser.

## Future development

The repository name CafeFlow-AI leaves room for the second phase: sales
forecasting, demand prediction, more complete accounting, scheduled
reservations, loyalty redemption, and richer role/audit controls. Machine
learning forecasting is not yet implemented. Current charts use actual
recorded order totals, not AI-generated predictions.
