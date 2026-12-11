# PesaFlex

Budgeting for Kenyan university students, in three parts that share one backend and one database:

1. **Student app** – the SFSP survival plan: record the money you received, protect your essentials, and PesaFlex tells you what is safe to spend each day and how long the money will last.
2. **Admin portal** at `/admin` – private, role-based, for running the platform.
3. **Phone apps** – the student app installs on **Android** (Chrome → Install app) and **iPhone** (Safari → Share → Add to Home Screen). The project is also ready to wrap for the Play Store and App Store with Capacitor.

React + Vite + TypeScript + Tailwind on the front, Node.js + Express + PostgreSQL behind it. One set of Zod schemas in `shared/` validates on both sides.

## Run it

```bash
npm install
cp server/.env.example server/.env   # set DATABASE_URL, and SUPERADMIN_EMAIL for the first admin
npm run seed                         # tables, default categories and the first super administrator
npm run seed:demo                    # optional: demo students, transactions and tickets (refused in production)
npm run dev:server                   # API on http://localhost:4000
npm run dev:client                   # app on http://localhost:5173, admin at http://localhost:5173/admin
npm test                             # 130 tests against a real Postgres (TEST_DATABASE_URL; wipes that database)
```

**First administrator.** `npm run seed` creates one super administrator from `SUPERADMIN_EMAIL`. If `SUPERADMIN_PASSWORD` is empty, it prints a one-time link (valid 72 hours) where that person sets their own password. That is the recommended route. No password is hard-coded anywhere.

**Demo logins** (only after `seed:demo`; password `Passw0rd!demo`):

| Account | Signs in at | Role |
|---|---|---|
| `super@pesaflex.test` | `/admin` | Super administrator |
| `admin@pesaflex.test` | `/admin` | Administrator |
| `support@pesaflex.test` | `/admin` | Support administrator |
| `wanjiku@pesaflex.test` | `/login` | Student |

## Student app

Bottom tabs on phones (Home · Plan · Add · Goals · Support), a side rail on laptops, light and dark mode (Profile → Appearance, or follow the phone).

| Screen | Wireframe | What it does |
|---|---|---|
| Sign in, Create account | WF-01, WF-02 | Email and password; phone and university are optional at sign-up |
| New funding event | WF-03 | Amount, source (Family, HELB loan, Bursary, Scholarship, Part-time job, Other), received on, must last until; shows the planning period |
| Protect essentials | WF-04 | Rent, transport, course materials and so on, with categories and due dates; optional amounts for savings goals; live preview of flexible money and safe-to-spend per day; warns about a shortfall and links to support |
| Home | WF-05 | Safe to spend today, runway ("money lasts 34 of 60 days"), balance, this week, essentials to tick off when paid, recent entries; a support panel when money is critically low |
| Plan | WF-06 | Weekly envelopes, spending by category, runway with a projected-balance chart, plus the optional monthly category limits |
| Add | WF-07, WF-08 | Manual money out or in; paste an M-Pesa SMS and the server reads it (the same message can't be added twice); receipt tab explains that OCR is not connected yet |
| Goals | WF-09 | Savings goals with progress, deposits and deadlines |
| Find support | WF-13 | Directory of food support, financial aid, counselling and emergency contacts, with a map (OpenStreetMap), search, optional distances, call / website / directions, and money tips |
| Alerts | WF-14 | Running short, week over plan, essential due soon, support suggestions; mark read |
| Profile | – | Details, appearance, end the current plan, everything you have added (entries from the last 30 days can be removed; they stay in the history as reversed), help, sign out |

**How the plan is worked out** (`server/src/lib/survival.ts`, tested in `server/test/survival.test.ts`): flexible money = funding − essentials − emergency buffer − goal reserves, where the buffer is a set percentage (10% by default) of what is left after essentials. The daily limit is flexible money ÷ days. Each day the safe-to-spend figure is recalculated from what is actually left, and the runway uses the average of the last 7 days. The buffer and alert thresholds are in Admin → System settings → Survival plans.

### Group savings, peer loans and the other Phase Two features

| Feature | Where | Notes |
|---|---|---|
| Savings groups (chamas) | Goals tab → Join or start | 6-character join code, weekly or monthly contributions by M-Pesa STK Push, rotating payout, append-only group ledger |
| Peer loans | Group → Borrow from group / Loans and votes | Limit 2 × your contributions (max KSh 10,000), at most 50% of a group's contributions out at once, majority vote, flat fee (no interest), affordability check against your plan, payout by M-Pesa B2C, repayments added to your plan as essentials |
| M-Pesa | `DARAJA_MODE` in `server/.env` | `simulate` (default in development: no real money, callbacks arrive after a few seconds), `sandbox`, `production` or `off` |
| Receipt scanning | Add → Receipt | Mindee if `MINDEE_API_KEY` is set, otherwise Tesseract on the server; photos are shrunk on the phone and stored encrypted (`RECEIPT_KEY`) |
| Category suggestions | Add | TF-IDF + logistic regression trained in Python (`npm run ml:train -w server`), applied inside the API; corrections are stored for retraining |
| Alert channels | Sign-up and Profile | In-app always; push (VAPID keys), SMS (Africa's Talking), e-mail (SMTP); quiet hours |
| Offline | Add, Home | Entries typed offline are kept on the phone and uploaded once when you reconnect |
| Your data | Profile | Download everything as JSON; delete your account |

Demo chama: sign in as `wanjiku@pesaflex.test` (Goals tab, "Hostel B Chama"). Other members: `jane@`, `brian@`, `amina@`, `kevin.mutua@`, `faith@`, `peter@`, `mercy@pesaflex.test`, all with `Passw0rd!demo`. Brian's KSh 1,000 loan request is waiting for votes.

## Admin portal

| Section | What it does | Who |
|---|---|---|
| Dashboard | Registered, active and new students; recorded volume; successful, pending, failed and reversed records; activity today, this week and this month; charts. Date presets and a custom range. | All staff |
| Analytics | Registrations, active students, volume by category and by source, activity over time | Super, Admin |
| Users | Search by name, email, phone or user ID; filter by status and flag; profile with activity log and transactions; suspend, reactivate, flag, sign out everywhere (each confirmed, with a reason) | View: all staff. Change: Super, Admin. Full phone numbers: Super, Admin. |
| Transactions | Search by reference, M-Pesa code or student; filter by status, type, source, category and date; details; reversal; CSV export | View: all staff. Reverse and export: Super, Admin. |
| Financial reports | Daily, weekly and monthly reports, failed and pending, per-student summaries, by category; CSV for each | Super, Admin |
| Support | Tickets from students; reply, internal notes, status, category, priority, assignment | All staff. Assign to others: Super, Admin. |
| Notifications | New sign-ups, failed records, suspicious activity, system errors, admin events; per-person preferences | All staff (support never gets security alerts) |
| Administrators | Invite staff (they set their own password from an e-mailed link), change roles, deactivate. The last super administrator can never be removed, and nobody can change their own role. | Super |
| Audit logs | Who did what, when, to which record, with the result and IP; filter; verify the hash chain | Super |
| System settings | Maintenance mode, sign-ups on or off, password and lockout rules, idle timeouts, entry limits, M-Pesa import, survival-plan buffer and alert thresholds, announcement. Sensitive changes need confirmation. Categories (essential or day-to-day), money tips and the support directory are edited here too. | View: Super, Admin. Change: Super. Content: Super, Admin. |

Light and dark mode, responsive down to phone width. The admin code is a separate bundle that only loads when someone opens `/admin`.

### What PesaFlex does and does not do with money

PesaFlex is a **budgeting record-keeper**. Students log income and spending that happened elsewhere (cash, M-Pesa, bank). PesaFlex never holds or moves money. So the reports keep four figures apart:

- **Recorded volume**: the total of what students logged.
- **Money moved by PesaFlex**: always KSh 0 until a payment provider is connected.
- **Platform revenue**: not applicable, because students are not charged.
- **Students' recorded balances**: income minus spending as students logged it, self-reported.

Records cannot be edited or deleted; the database refuses it. A wrong record is corrected with a **reversal**: the staff member types the reference and gives a reason, and the action is audited. Pending and failed states exist in the data model, but nothing produces them until a provider such as **M-Pesa Daraja** is connected. That integration needs Safaricom credentials and is **not built**. The dashboard says so instead of showing invented figures.

## Security

- **Private portal.** Nothing in the student app links to `/admin`. Hiding is not the protection: every `/api/admin/*` call checks for a staff session (401 without one, 403 for a student, and the attempt is logged and raised as an alert), and every endpoint checks its own permission on the server (`shared/permissions.ts`). Optional `ADMIN_IP_ALLOWLIST` answers 404 to everyone else.
- **Separate sessions.** Students and staff have different sign-in pages and cookies. The staff cookie is scoped to `/api/admin` and expires when the browser closes. Sessions are opaque random tokens stored hashed on the server, so they can be revoked instantly. Logout, suspension, role change and password reset all end sessions.
- **Session expiry.** Staff are signed out after 15 minutes idle (adjustable from 5 to 60) and after 12 hours at most. Students: 7 days idle, 30 days at most.
- **Passwords.** Hashed with argon2id (OWASP parameters). Minimum length is set in System Settings; staff passwords need at least 12 characters. Resets use single-use links valid for 30 minutes and never reveal whether an e-mail exists.
- **Brute force.** Rate limits on every sign-in, reset, sign-up, export and admin write. 5 wrong passwords lock the account for 15 minutes, flag it and alert staff.
- **CSRF.** SameSite=Strict cookies, plus a required custom header and an origin allow-list on every change.
- **Injection and XSS.** Every query is parameterised. Every input is parsed with a strict Zod schema, so unknown fields are rejected. Content renders as text. The API sends a deny-all CSP. CSV exports neutralise spreadsheet formulas.
- **Privacy.** No endpoint ever returns a password hash. Support staff see masked phone numbers. Opening a student's profile is itself audited.
- **Tamper-resistant audit log.** Rows can't be updated, deleted or truncated (database triggers). Each row also carries a SHA-256 hash of its contents and the previous row's hash, so even a database superuser who edits history breaks the chain, and Audit logs → Verify finds the first broken row.

## iPhone

**Install from Safari (done).** Open the site in **Safari** on the iPhone, tap **Share**, then **Add to Home Screen**. PesaFlex opens full-screen with its own icon and a green launch screen, and the layout keeps clear of the notch and the home bar. The app shows these two steps to iPhone visitors once. (On iOS 16.3 and older only Safari can add apps to the Home Screen.)

Like Android, this needs **HTTPS**. `localhost` on your computer is not reachable from the phone, so to try it before you deploy, put the preview behind a free HTTPS tunnel:

```bash
npm run build -w client
npm run preview -w client                     # http://localhost:4173
npx cloudflared tunnel --url http://localhost:4173   # prints https://<random>.trycloudflare.com
```

Add the printed address to `CORS_ORIGINS` in `server/.env` (comma-separated), restart the API, then open that address in Safari on the iPhone. The tunnel address changes each time you start it. Vite already allows `*.trycloudflare.com` and `*.ngrok-free.app`.

**App Store (prepared, not built).** `@capacitor/ios` is installed and `capacitor.config.ts` has the iOS settings. Building needs a **Mac with Xcode** and an **Apple Developer account** (USD 99 a year):

```bash
cd client
PESAFLEX_APP_URL=https://app.pesaflex.co.ke npx cap add ios
npm run ios:sync && npm run ios:open    # then Product → Archive in Xcode, and upload to TestFlight
```

Apple reviews apps that mostly show a website more strictly (guideline 4.2), so the Home Screen route is the simplest way to get PesaFlex onto iPhones.

## Android

**PWA (done).** Open the site in Chrome on Android, then choose **Install app**. It opens full-screen with the PesaFlex icon and a green splash screen, plus "Log an expense" and "Help" shortcuts on long-press. Lighthouse-style installability checks pass with no errors.

- **Cached for offline:** only the app shell (code, styles, fonts, icons).
- **Never cached:** API responses, sessions, the admin bundle. No financial data is stored on the phone.
- **Offline:** students see a clear "you are offline" screen, and the admin portal shows an offline notice.
- **Updates:** a new version waits for the student to tap **Update**, so nothing reloads in the middle of an entry.

Installation needs HTTPS. Browsers only allow it on `https://` or `localhost`.

**APK/AAB (prepared, not built).** `client/capacitor.config.ts` wraps the hosted site, so a web deploy updates the app and the secure cookies keep working. On a machine with Android Studio:

```bash
cd client
PESAFLEX_APP_URL=https://app.pesaflex.co.ke npx cap add android
npm run android:sync && npm run android:open   # build a signed AAB in Android Studio
```

## Hosting on Render (one service)

The API server also delivers the built web app when `client/dist` exists, so the student app, the admin portal
and the API all run from one address (for example `https://pesaflex.onrender.com`).

| Render setting | Value |
|---|---|
| Root directory | `server` |
| Build command | `npm install --include=dev && npm run build && cd .. && npm run build -w client` |
| Start command | `node dist/server/src/db/seed.js && npm start` |
| Environment | `NODE_ENV=production`, `DATABASE_URL` (the Render database's Internal Database URL), `APP_URL` and `CORS_ORIGINS` both set to the service address, `SUPERADMIN_EMAIL`, `SUPERADMIN_NAME`, and `SUPERADMIN_PASSWORD` for the first deploy only |

The start command applies new migrations and default content before the server starts; it is safe to run on every
deploy. The log line `web app: served from this server` confirms the app was built.

To show the demonstration data on a demo server (the Hostel B chama, Wanjiku's 60-day plan and about 450
students with history), add `ALLOW_DEMO_DATA=yes` and deploy once with the start command
`node dist/server/src/db/seed.js --demo && npm start`, then put the normal start command back. While
`ALLOW_DEMO_DATA=yes` stays set, every start also fills in Wanjiku's weeks 1 to 4 on the student dashboard up to
today; delete the variable when the server stops being a demo server. Demo students keep the password `Passw0rd!demo`; the demo staff accounts are locked with a random password
on a live server, so the admin portal is reached only with your own super administrator account.

## Production checklist

- See `deploy/nginx.conf` for an HTTPS server with the security headers the web app needs.

- Serve the app and API over HTTPS on the same site (for example `app.pesaflex.co.ke` with the API behind the same host or `api.pesaflex.co.ke`), because the cookies are `SameSite=Strict` and `Secure`.
- Set `NODE_ENV=production`, `APP_URL=https://…` and `CORS_ORIGINS`, plus `SMTP_URL` so reset and invite e-mails are sent.
- Run `npm run migrate` on each deploy. Migrations live in `server/src/db/migrations/` and run in order, once each.
- Rate-limit counters are kept in memory. If you run more than one API instance, add a shared store such as Redis.

## Database migrations

| File | Purpose |
|---|---|
| `001_dashboards.sql` | Users, categories, budget allocations, transactions, savings, tips, append-only audit log |
| `002_staff_roles.sql` | Adds the `super_admin` and `support` roles (its own file because Postgres needs new enum values committed first) |
| `003_admin_portal.sql` | Server-side sessions, daily activity, password resets, transaction status/reference/source with immutability and reversal rules, support tickets and messages, staff notifications and preferences, runtime settings, audit result and hash chain |
| `004_survival_plans.sql` | Essential vs day-to-day categories, funding events, survival plans and their essentials, savings goals and deposits, student alerts, the support directory |
| `005_groups_payments.sql` | Consent and alert preferences, M-Pesa payment requests, savings groups, members, group ledger, loans, votes, instalments, encrypted receipts, category feedback, push subscriptions, alert deliveries, job runs |

## Where things are

```
shared/            schemas.ts (student), planning.ts (survival plans, goals, alerts, support), admin.ts (admin API), permissions.ts (roles), settings.ts
server/src/
  app.ts           middleware order, mount points
  middleware/      auth (sessions, requirePermission), security (CSP, CORS, CSRF, rate limits), maintenance, validate
  lib/             survival (the plan maths), sessions, accounts, passwords, audit (hash chain), notify, settings, csv, mailer, mpesa
  routes/          auth.ts, student.ts, survival.ts (plans, goals, alerts, support, profile), public.ts, admin/* (one file per portal section)
  db/              migrations/, migrate.ts, seed.ts
client/src/
  App.tsx          student routes; /admin is lazy-loaded
  app/             the student app: Shell (tabs, theme, iPhone install hint), ui, data, screens/*
  admin/           AdminApp, AdminShell, session, theme, charts, ui, pages/*
  features/        monthly plan charts and editor, sign-in and sign-up, help
  components/      Logo, PasswordInput, AppStatus (offline and update bars), Maintenance
client/vite.config.ts      PWA manifest and service-worker caching rules
client/capacitor.config.ts Android and iPhone wrapper
client/public/splash/      iPhone launch screens
```
