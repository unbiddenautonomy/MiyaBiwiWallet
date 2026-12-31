# MiyaBiwi Wallet

A mobile-first PWA for a couple to track daily expenses together. Speak or type things like
*"Swiggy dinner 480"*, *"Paid 1200 for petrol"* or *"yesterday Uber 230"*, and the app pulls out the
amount, cleans up the description and picks a category for you.

Runs entirely on Cloudflare's free tier: one **Cloudflare Worker** serves both the app (static assets)
and the JSON API, with **Cloudflare D1** (SQLite) for storage. **Cloudflare Access** keeps it private to
your two email addresses, so there's no login code to maintain.

## Features

- **One composer at the bottom of the screen.** Type or speak a note like *"Swiggy dinner 480"*. A preview
  pill above the field shows what will be saved: amount, category, date, who spent it and the
  description. Tap any chip to change it; the person chip flips between Husband and Wife, so either of
  you can log for the other. Each phone remembers whose it is (tap your name at the top to change it).
  When a note holds more than one number (*"Dolo 650 30"*), the
  app asks which amount you meant instead of guessing.
- **Voice input** with the browser's Web Speech API. The mic keeps listening through pauses: say
  **"full stop"**, **"comma"** or **"hyphen"** for punctuation, and **"done"** or **"end note"** to
  finish (or tap the mic, or stay silent for about 4 seconds). Optional **Auto-add after voice** (in the
  menu under your name) saves the expense by itself when the amount is clear.
  - **iPhone:** the mic button works in **Safari**. Apple does not allow speech recognition inside a
    Home Screen app, so there the button switches to a keyboard button: tap the field and use the
    **mic key on the keyboard**.
- **Works offline.** An expense added without a connection is kept on the phone, shown as "Waiting to
  sync", and sent when you are back online. A retry can never create a second copy.
- **Safe on two phones.** Editing an expense that the other phone changed in the meantime shows
  "Changed on the other phone. Check and save again." instead of overwriting it. Deletes can be undone.
- **Smart parsing**: amounts like `480`, `₹1,200`, `rs.350`, `2.5k`, `1.5 lakh`, `four eighty`,
  `one fifty`; ignores quantities, times and phone numbers (`2 kg onions 80` → ₹80); understands
  *today / yesterday / day before yesterday*. Dates always show as dd/mm/yyyy, in Indian time.
- **Auto-categorization** into 9 categories using a weighted map of about 1,500 keywords, including 400+
  Indian and global merchants and brands (Swiggy, Zomato, Blinkit, Zepto, DMart, Uber, Ola, Amazon, Apollo,
  Netflix, Jio, BESCOM...), Indian dishes, street food and mithai, snack brands and Hindi/Gujarati names
  for produce and staples. Auto-picked categories are marked **Suggested** with an amber dot: tap the
  category to confirm or change it in one tap, or tap **to review** to go through them all.
- **Spending** for a Day, Week (Mon–Sun) or Month: the total with a comparison to the same stretch of the
  period before, the daily rate and where the month is heading, the split between Husband and Wife, a
  chart by category and a chart by day against the previous period. **Everyday only** leaves rent and
  bills out of the numbers.
- **Interactive charts.** Hover, or drag a finger across a chart, and the figures above it follow: the
  category or day, its total and each person's share. Tap a bar to filter the list (it stays where it is,
  with **See list** and **Clear** under the chart), tap **Husband** or **Wife** in the legend to see one
  person only, and hide or show the previous period's line.
- **Analytics** (the second tab at the top). Enter each of your monthly take-home pay once, and one-off
  earnings such as a bonus when they come in. For any month the tab shows:
  - what you saved and your savings rate, or for the month in progress what you are on track to save,
    with a projected month-end spend that blends this month's pace with your usual one;
  - **safe to spend each day**: what everyday spending can run at for the rest of the month after the
    bills still to come and your savings goal;
  - a monthly **savings goal** and how far ahead or behind you are;
  - plain-language notes on what stands out (categories running above or below usual for this point in
    the month, weekends against weekdays, the biggest expense);
  - the last 6 months of income against spending (tap a month to open it);
  - categories against your usual by this point in the month (tap one to open its expenses);
  - who earns and who spends, and your average everyday spending on each day of the week.

  A changed salary counts from the month you change it in, so earlier months keep the old amount. **Stop
  after** ends a salary after a month; **Delete** removes it from every month.
- **CSV export** of the current view or any date range, ready for a spreadsheet.
- **Bundles tab** for cash taken out in bundles ("bands") of ₹50,000, kept apart from spending. Type or
  say it in the same box: *"took out 2 bundles yesterday"*, *"1 lakh on 5 Dec"*, *"dedh lakh from locker"*,
  *"three bands on the 2nd"*. The app reads a count of bundles or a total amount (digits, lakh/thousand,
  spoken words, or Hindi fractions like dedh and dhai) and a date (today, yesterday, a weekday,
  *5 Dec*, *05/12*, *the 2nd*). On the Spending tab a note that says bundles or bands goes to the Bundles
  tab (tap the 💵 Bundles chip to keep it as an expense); on the Bundles tab every note is a bundle note.
  The tab shows this month, last month, this year and all time, and the records by month; tap one to
  change or delete it. Bundle saves need a connection: when offline the note stays in the box.
- **Card colour.** The two headline cards are pastel mint; each phone can switch them to peach or sky in
  the menu under your name.
- **Installable PWA** with an offline app shell. Tailwind, Chart.js and the two typefaces (Figtree for
  text, Bricolage Grotesque for headings and figures) are served from the app itself, not a CDN.

## Project structure

```
.
├── wrangler.toml            # Worker config: static assets, D1 binding, vars
├── schema.sql               # Migration 1: the base table
├── migrations/
│   ├── 0002_sync_fields.sql # Migration 2: client_id, version, deleted_at
│   ├── 0003_income.sql      # Migration 3: incomes and settings (savings goal)
│   ├── 0004_cash_bundles.sql# Migration 4: cash taken out in bundles
│   └── 0005_fresh_start.sql # Migration 5: hides every entry dated before 1 January 2027 (restorable)
├── src/
│   ├── index.js             # Worker: REST API, validation, error codes, static asset fallthrough
│   └── migrate.js           # Applies pending migrations once per Worker instance
├── public/                  # The PWA, served as static assets
│   ├── index.html           # Single-page app
│   ├── shared/              # Plain ES modules used by the page, the Worker and the tests
│   │   ├── constants.js     # Users, categories, limits, colours
│   │   ├── parser.js        # Amount, description, date and category parsing
│   │   ├── keywords-india.js
│   │   ├── resolve.js       # One resolver for a new expense (page preview and server)
│   │   ├── money.js         # Paise ↔ ₹ formatting and input parsing
│   │   ├── dates.js         # IST dates, periods and comparisons
│   │   ├── summary.js       # Totals by person, category and day
│   │   ├── analytics.js     # Savings, projection, safe daily spend, usual, insights
│   │   ├── bundles.js       # Bundle notes: count, amount and date parsing, resolver, totals
│   │   ├── csv.js           # CSV export
│   │   ├── voice-commands.js# Spoken punctuation and "done" / "end note"
│   │   └── voice-machine.js # Dictation as a testable state machine
│   ├── vendor/              # Tailwind, Chart.js and the fonts, pinned (npm run vendor)
│   ├── manifest.json
│   ├── sw.js                # Service worker (offline shell)
│   ├── _headers             # Security and caching headers
│   └── icons/               # App, home-screen and tab icons (the king and queen card), and the King of Spades and Queen of Hearts avatars (third-party art, private use only)
├── scripts/
│   ├── vendor.mjs           # Copies the pinned Tailwind, Chart.js and font files into public/vendor
│   └── browser-check.mjs    # Playwright checks: sync, resilience, voice, layout, charts and Analytics
├── test/                    # Node tests (npm test)
└── .github/workflows/ci.yml # Manual-only test workflow (ubuntu-latest)
```

## API

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/api/report?start=…&end=…` | optional `cmp_start`, `cmp_end`, `cmp_cut` | Rows of the period, its summary and the summary of the comparison period, in one snapshot |
| GET | `/api/expenses?start=YYYY-MM-DD&end=YYYY-MM-DD` | | Ordered by `expense_date DESC, id DESC`, at most 400 days |
| POST | `/api/expenses` | `{ client_id, user_name, text?, amount_paise?, description?, category?, expense_date?, today?, confirm_large? }` | Parses `text`; explicit fields win. 201 when created; 200 with `duplicate: true` when that `client_id` was already saved. No `category` → auto-categorized (shown as Suggested) |
| PATCH | `/api/expenses/:id` | any of `{ category, amount_paise, description, expense_date, user_name }`, plus `expected_version`, `confirm_category`, `confirm_large` | 409 `version_conflict` with the current row when the other phone changed it first. Only a chosen or confirmed category clears the Suggested mark |
| DELETE | `/api/expenses/:id` | | Soft delete |
| POST | `/api/expenses/:id/restore` | | Undo a delete |
| POST | `/api/parse` | `{ text, today? }` | Preview only, nothing saved |
| GET | `/api/analytics?month=YYYY-MM` | defaults to this month | Everything the Analytics tab shows for that month, and the income entries that count in it |
| GET | `/api/incomes` | | Every income entry |
| POST | `/api/incomes` | `{ client_id?, user_name, kind, amount_paise, start, description? }` | `kind` is `monthly` (`start` is `YYYY-MM`) or `one_off` (`start` is `YYYY-MM-DD`) |
| PATCH | `/api/incomes/:id` | any of `{ amount_paise, description, user_name, start, end_month }`, plus `expected_version`, `from_month` | `from_month` after the first month keeps earlier months as they were; `end_month` stops a monthly entry after that month (`null` restarts it) |
| DELETE | `/api/incomes/:id` | | Soft delete |
| GET, PUT | `/api/settings` | `{ savings_goal_paise }` | The monthly savings goal; `null` removes it |
| GET | `/api/bundles` | | Every live bundle record, newest first, with `bundles` (amount ÷ ₹50,000) |
| POST | `/api/bundles` | `{ client_id, user_name, text?, amount_paise?, bundles?, withdrawn_on?, note?, today? }` | Parses `text`; explicit fields win. Idempotent on `client_id`. The date cannot be after today |
| PATCH | `/api/bundles/:id` | any of `{ amount_paise, bundles, withdrawn_on, note, user_name }`, plus `expected_version` | 409 `version_conflict` with the current record when the other phone changed it first |
| DELETE | `/api/bundles/:id` | | Soft delete; `POST /api/bundles/:id/restore` undoes it |
| GET | `/api/categories` | | Category and user lists |
| GET | `/api/health` | | Row count, IST date and schema version |

`user_name` is `Husband` or `Wife`. Amounts are integer paise (`48000` is ₹480); the older `amount` field in
rupees is still accepted. Amounts above ₹1,00,000 need `confirm_large: true`, and the ceiling is
₹1,00,00,000.

Errors come back as `{ error, code, field? }`. The codes are `invalid_json`, `unsupported_media_type`,
`body_too_large`, `invalid_user`, `invalid_client_id`, `invalid_amount`, `amount_too_large`,
`amount_needs_confirmation`, `amount_missing`, `invalid_category`, `invalid_date`, `invalid_text`,
`invalid_description`, `invalid_range`, `invalid_id`, `invalid_version`, `invalid_kind`, `invalid_month`,
`invalid_end`, `bundle_amount_missing`, `invalid_bundles`, `invalid_note`, `nothing_to_update`, `version_conflict`, `not_found` and `method_not_allowed`.

## Deploy

### Option A: Workers Builds (Git-connected, what this repo is set up for)

The Worker `miyabiwiwallet` is connected to this GitHub repo. In **Workers & Pages → miyabiwiwallet →
Settings → Build**:

- Build command: *(leave empty)*
- Deploy command: `npx wrangler deploy`
- Root directory: `/`

Every push to `main` deploys. On the first deploy, Wrangler automatically creates the D1 database
`miyabiwiwallet-db` and binds it as `DB` (no `database_id` needed in `wrangler.toml`). The Worker creates
its tables on the first request and applies any new migration in `migrations/` by itself, so an update
needs no manual database step.

### Option B: from your terminal

```sh
npm install
npx wrangler login
npx wrangler deploy            # creates the D1 database on first run and deploys app + API
```

Optional: apply the base schema by hand (the Worker does this and every later migration automatically):

```sh
npm run db:remote              # wrangler d1 execute miyabiwiwallet-db --remote --file=./schema.sql
```

If you'd rather create the database explicitly first: `npx wrangler d1 create miyabiwiwallet-db`, then
add the printed `database_id = "..."` line under `[[d1_databases]]` in `wrangler.toml`.

Your app is then live at `https://miyabiwiwallet.<your-subdomain>.workers.dev`.

### Lock it down with Cloudflare Access (free, no code)

1. **Workers & Pages → miyabiwiwallet → Access** (or Settings → Domains & Routes → workers.dev) →
   **Protect this Worker behind Access** → choose **All traffic** → create the policy → **Apply**.
2. Go to **Zero Trust → Access controls → Applications**, open the application that was just created,
   and edit its policy: **Action: Allow**, **Include → Emails** → add both of your email addresses.
   Remove any broader rule (such as "Cloudflare account" or "Email domain").
3. In **Zero Trust → Settings → Authentication → Login methods**, make sure **One-time PIN** is enabled.
4. Open the URL in a private window: you should see the Cloudflare login page, get a PIN by email, and
   land in the app. Anyone else is blocked. Set the session duration (e.g. 1 month) so you rarely have to
   sign in again.

### Install on your phones

Open the URL, sign in once, then:

- **Android (Chrome):** menu ⋮ → **Install app** / **Add to Home screen**.
- **iPhone (Safari):** Share → **Add to Home Screen**.

On first open, pick whose phone it is. Voice input needs microphone permission the first time.

On iPhone, the mic button listens only when the app is open in Safari. In the Home Screen app, tap the
text field and use the mic key on the keyboard instead.

## Local development

```sh
npm install
npm run dev        # http://localhost:8787 with a local D1 database
npm test           # all Node tests: parser, voice, shared modules and the API on a local D1 (Miniflare)
```

Browser checks (sync, offline, voice, layout, charts and Analytics) run with Playwright against a fresh local database. They
are not part of `npm test` and need Playwright installed on the machine:

```sh
npx wrangler dev --port 8787 --persist-to "$(mktemp -d)"   # in one terminal
node scripts/browser-check.mjs                             # in another
```

To update Tailwind, Chart.js or a font (`@fontsource-variable/figtree`,
`@fontsource-variable/bricolage-grotesque`), change the exact version in `package.json`, run
`npm install` and `npm run vendor`, and update the file names in `public/index.html` and `public/sw.js`.

The app calls the API on the same origin (`/api/...`), so CORS isn't needed. To call the API from
another origin during development, set `ALLOWED_ORIGINS` in `wrangler.toml` (comma-separated).

GitHub Actions only runs tests when started by hand (Actions → Tests → Run workflow).
