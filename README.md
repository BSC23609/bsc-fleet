# Fleet Tracker — Bharat Steel (Chennai) Pvt. Ltd.

**https://fleet.bharatsteels.in** · Static page + Vercel serverless routes + Neon Postgres (same setup as the Customer CRM).
SAP Business One data comes in through a **scheduled task on the SAP server every 15 minutes** (`sap-sync/refresh_fleet.ps1`, same model as `refresh_crm.ps1`). SAP is only read, never written.

## What's in it

| Screen | What it does |
|---|---|
| **Dashboard** | Month picker; income, expenses, net profit (month + FY to date), trips, MT carried, km, diesel and km/litre; profit by vehicle; alerts (documents expired / expiring, core documents not entered, driving licences, service due); 6-month net profit by vehicle |
| **P/L statement** | Live P/L for any month range — vehicles side by side (like the monthly sheet) or month by month. Income: customer deliveries, purchase pickups, other trips. Expenses: diesel, driver salary, driver beta, toll, road tax, insurance, PUC, FC, green tax, permit, tyres, maintenance, other fixed costs, other expenses, SAP postings to classify, depreciation, loan interest. Click any figure to see where it comes from. Running figures (cost / km, income / km, income / MT, km / litre). Excel export |
| **Trips** | Date, vehicle, driver, from, to, distance, purpose, customer, invoice, tonnage, amount earned. SAP deliveries and pickups arrive automatically with the amount worked out; add distance / driver by hand |
| **Driver expenses** | Salary, beta, advances — by the month they are *for*. SAP driver-beta postings arrive automatically (month read from the narration, e.g. "FOR THE MONTH OF OCT-2026"). Months with no salary entry use the driver's monthly salary (setting) |
| **Diesel log** | Date, litres, rate, amount, odometer, bunk, bill no. → km per litre |
| **Documents** | Insurance, road tax, FC, PUC, green tax, permit, RC with validity dates. Expiry alerts. The amount is spread over the validity period in the P/L |
| **Maintenance & tyres** | Service, repairs, spares, tyre changes (position, brand), battery, body work; next due date / km |
| **Toll (FASTag)** | Upload the FASTag statement (Excel / CSV, any bank): the app finds the columns, keeps toll debits, drops recharges, matches each row to a vehicle (vehicle no., tag ID, or the vehicle you pick) and skips rows already uploaded. Monthly toll per vehicle |
| **Other expenses** | Anything else, with a P/L head. SAP postings the app could not place arrive as **Unclassified (check)** (badge on the tab) |
| **Fixed costs** | Depreciation (WDV by financial year, or SLM) and loan interest (reducing balance) worked out monthly from each vehicle's purchase and loan details; other fixed costs (permit, GPS, parking…) monthly / yearly / one-time |
| **Vehicles & drivers** | Masters: vehicle no., type, SAP expense GL account, SAP cost centre, FASTag ID, purchase & loan details; drivers with regular vehicle, salary, licence expiry, SAP name spellings |
| **Admin** | Users & roles (Admin / Staff / Viewer), settings, SAP sync status, activity log |

The six vehicles and their drivers (with the SAP expense accounts found in SAP) are created automatically on first start.

## How the amount earned per trip is worked out (SAP deliveries)

For every A/R invoice delivered by one of our vehicles (vehicle no. / transporter name / transporter BP on the invoice):
1. **Freight billed** to the customer on the invoice (freight tab) — that amount; otherwise
2. **Transporter Rate** on the invoice — PMT: rate × invoice tonnage; LPS: the rate; otherwise
3. **Route rate** from `@BSC_SALE_TRANSPORT` (From → To, SALES_30MT; nearest "BHARAT → …" route if not exact) × tonnage; otherwise 0 with "No rate".

A/R credit notes give back billed freight. GRPOs collected by our vehicle are **purchase pickups** (PURCHASE_30MT rate × MT); Admin → Settings decides whether they count as income.

## How SAP data reaches the app

```
SAP server: Task Scheduler every 15 min → C:\scripts\refresh_fleet.ps1 → reads the SAP company DB (SELECT only)
            → HTTPS POST with a secret key → fleet.bharatsteels.in/api/sap-push → Neon
```
Each run sends the last 13 months of: trips (deliveries + pickups) and every posting to each vehicle's SAP expense GL account. The app sorts each posting from its narration and vendor:
driver beta / commercial expenses → Driver expenses · tyres → Maintenance (Tyre change) · FC / PUC / insurance / road tax / NP tax → Documents (validity 1 year, PUC 6 months — check the dates) · repairs / spares / service → Maintenance · anything else → Other expenses "Unclassified (check)". Reversal entries follow the head of the entry they reverse. 31-March year-end transfers out of the vehicle accounts are ignored.
A record edited in the app is marked *edited* and never overwritten by SAP. SAP records cancelled or deleted in SAP disappear from the app on the next run.

## Deploy

1. **GitHub** – new repo `BSC23609/bsc-fleet`, upload everything in this folder (the `sap-sync` and `tools` folders can stay; Vercel ignores them).
2. **Neon** – new project `bsc-fleet`, region Singapore, copy the **pooled** connection string.
3. **Vercel** – Add New → Project → import `BSC23609/bsc-fleet`, Framework **Other**, no build command. Environment variables:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon connection string |
   | `SESSION_SECRET` | long random text (32+ characters) |
   | `ADMIN_EMAIL` / `ADMIN_PASSWORD` | first admin (used only while there are no users) |
   | `FLEET_ADMINS` | emails that become admin when they first open the app from the group portal, comma separated (e.g. `jeeva@bharatsteels.in,gourav@bharatsteels.in`) |
   | `SAP_PUSH_SECRET` | random text, 16+ characters — the same value as `fleet_push_secret` in config.ini |
   | `GROUP_SSO_SECRET` | from the group portal (Admin → Apps → Fleet Tracker → secret) |
   | `COMMON_PASSWORD` | optional, starting password for new users (default `Bsg@1234`) |

   Tables are created automatically on first load.
4. **Domain** – Vercel → Settings → Domains → `fleet.bharatsteels.in`; DNS: CNAME `fleet` → `cname.vercel-dns.com`.
5. **SAP task** – follow `sap-sync/INSTALL.md`.
6. **Group portal tile** – add Fleet Tracker to app.thebharatsteelgroup.com with app key **`fleet`** and sign-in address **`https://fleet.bharatsteels.in/api/sso`** (same token format as the CRM: HS256, `iss` = `bsg-hub`, `aud` = `fleet`). Copy its secret into `GROUP_SSO_SECRET`. People who open it from the portal get a Staff account automatically.

## First things to fill in
- **Vehicles & drivers**: check the SAP expense account on each vehicle; add FASTag IDs, purchase value / date / depreciation rate, loan details; driver licence expiries.
- **Documents**: current insurance, road tax, FC, PUC, green tax for each vehicle (with amount and validity).
- **Other expenses → Unclassified (check)**: company credit-card statements and monthly transfers posted to the vehicle accounts — choose the right head (often diesel).

## Local run / tests
```
npm install
DATABASE_URL=postgres://user:pass@localhost:5432/fleet SESSION_SECRET=dev-secret-123456 ADMIN_EMAIL=you@x ADMIN_PASSWORD=Test@1234 \
SAP_PUSH_SECRET=push-secret-1234567890 GROUP_SSO_SECRET=hub-secret-abcdefghijklmnop node tools/dev.mjs
node tools/test.mjs      # with the same variables, server running
```
