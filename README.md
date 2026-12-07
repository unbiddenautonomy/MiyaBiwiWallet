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
  for produce and staples. Auto-picked categories show a ✨ badge: tap it to confirm or change the
  category in one tap, or tap **✨ to review** to go through them all.
- **Reports** for a Day, Week (Mon–Sun) or Month: the total with a comparison to the same stretch of the
  period before, the daily rate and where the month is heading, the split between Husband and Wife, a
  chart by category and a chart by day against the previous period. Tap a bar or a person to filter the
  list. **Everyday only** leaves rent and bills out of the numbers.
- **CSV export** of the current view or any date range, ready for a spreadsheet.
- **A theme for each of you**, picked by whose phone it is: Straw Hat on Husband's phone (Luffy red bar,
  straw yellow for what is selected, navy panels) and Hunger Games on Wife's phone (coal and ash with
  fire orange). Both are plain flat colours with square-cut panels, Cinzel serif headings and casino chips
  for the mic and Add buttons. In the data, Husband is Straw Hat red with a straw ring and Wife is fire
  orange with a coal ring, in the charts, the split bar and the person discs.
- **Installable PWA** with an offline app shell. Tailwind, Chart.js and the heading font are served from the
  app itself, not a CDN.

## Project structure

```
.
├── wrangler.toml            # Worker config: static assets, D1 binding, vars
├── schema.sql               # Migration 1: the base table
├── migrations/
│   └── 0002_sync_fields.sql # Migration 2: client_id, version, deleted_at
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
│   │   ├── csv.js           # CSV export
│   │   ├── voice-commands.js# Spoken punctuation and "done" / "end note"
│   │   └── voice-machine.js # Dictation as a testable state machine
│   ├── vendor/              # Tailwind browser build, Chart.js and the Cinzel font, pinned (npm run vendor)
│   ├── manifest.json
│   ├── sw.js                # Service worker (offline shell)
│   ├── _headers             # Security and caching headers
│   └── icons/
├── scripts/
│   ├── vendor.mjs           # Copies the pinned Tailwind and Chart.js builds into public/vendor
│   └── browser-check.mjs    # Playwright checks: sync, resilience, voice and layout
├── test/                    # Node tests (npm test)
└── .github/workflows/ci.yml # Manual-only test workflow (ubuntu-latest)
```

## API

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/api/report?start=…&end=…` | optional `cmp_start`, `cmp_end`, `cmp_cut` | Rows of the period, its summary and the summary of the comparison period, in one snapshot |
| GET | `/api/expenses?start=YYYY-MM-DD&end=YYYY-MM-DD` | | Ordered by `expense_date DESC, id DESC`, at most 400 days |
| POST | `/api/expenses` | `{ client_id, user_name, text?, amount_paise?, description?, category?, expense_date?, today?, confirm_large? }` | Parses `text`; explicit fields win. 201 when created; 200 with `duplicate: true` when that `client_id` was already saved. No `category` → auto-categorized (✨) |
| PATCH | `/api/expenses/:id` | any of `{ category, amount_paise, description, expense_date, user_name }`, plus `expected_version`, `confirm_category`, `confirm_large` | 409 `version_conflict` with the current row when the other phone changed it first. Only a chosen or confirmed category clears ✨ |
| DELETE | `/api/expenses/:id` | | Soft delete |
| POST | `/api/expenses/:id/restore` | | Undo a delete |
| POST | `/api/parse` | `{ text, today? }` | Preview only, nothing saved |
| GET | `/api/categories` | | Category and user lists |
| GET | `/api/health` | | Row count, IST date and schema version |

`user_name` is `Husband` or `Wife`. Amounts are integer paise (`48000` is ₹480); the older `amount` field in
rupees is still accepted. Amounts above ₹1,00,000 need `confirm_large: true`, and the ceiling is
₹1,00,00,000.

Errors come back as `{ error, code, field? }`. The codes are `invalid_json`, `unsupported_media_type`,
`body_too_large`, `invalid_user`, `invalid_client_id`, `invalid_amount`, `amount_too_large`,
`amount_needs_confirmation`, `amount_missing`, `invalid_category`, `invalid_date`, `invalid_text`,
`invalid_description`, `invalid_range`, `invalid_id`, `invalid_version`, `nothing_to_update`,
`version_conflict`, `not_found` and `method_not_allowed`.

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

Browser checks (sync, offline, voice and layout) run with Playwright against a fresh local database. They
are not part of `npm test` and need Playwright installed on the machine:

```sh
npx wrangler dev --port 8787 --persist-to "$(mktemp -d)"   # in one terminal
node scripts/browser-check.mjs                             # in another
```

To update Tailwind, Chart.js or the Cinzel font, change the exact version in `package.json`, run
`npm install` and `npm run vendor`, and update the file names in `public/index.html` and `public/sw.js`.

The app calls the API on the same origin (`/api/...`), so CORS isn't needed. To call the API from
another origin during development, set `ALLOWED_ORIGINS` in `wrangler.toml` (comma-separated).

GitHub Actions only runs tests when started by hand (Actions → Tests → Run workflow).
