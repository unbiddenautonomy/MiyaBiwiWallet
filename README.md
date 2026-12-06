# MiyaBiwi Wallet

A mobile-first PWA for a couple to track daily expenses together. Speak or type things like
*"Swiggy dinner 480"*, *"Paid 1200 for petrol"* or *"yesterday Uber 230"*, and the app pulls out the
amount, cleans up the description and picks a category for you.

Runs entirely on Cloudflare's free tier: one **Cloudflare Worker** serves both the app (static assets)
and the JSON API, with **Cloudflare D1** (SQLite) for storage. **Cloudflare Access** keeps it private to
your two email addresses, so there's no login code to maintain.

## Features

- **Husband / Wife switcher** in the top bar, remembered per phone. A "Spent by" toggle in the form lets
  either person log for the other without changing their phone's default.
- **Voice input** with the browser's Web Speech API (Chrome on Android, Safari on iOS), plus a text box
  and a date picker that defaults to today (dates always show as dd/mm/yyyy). The mic keeps listening
  through pauses: say **"full stop"**, **"comma"** or **"hyphen"** for punctuation, and **"done"** or
  **"end note"** to finish (or tap the mic, or stay silent). Optional "Auto-add after voice" saves the
  expense as soon as you finish.
- **Live entry fields**: Amount, Category and Date fill in from your note as you type or speak (marked
  ✨ from note). Change any of them and your value sticks; tap "↺ use note" to go back.
- **Smart parsing** in the Worker: amounts like `480`, `₹1,200`, `rs.350`, `2.5k`, `1.5 lakh`,
  `four hundred eighty`, `one fifty`; ignores quantities and times (`2 kg onions 80` → ₹80); understands
  *today / yesterday / day before yesterday*.
- **Auto-categorization** into 9 categories using a weighted map of about 1,500 keywords, including 400+
  Indian and global merchants and brands (Swiggy, Zomato, Blinkit, Zepto, Instamart, DMart, BigBasket, Uber, Ola, Rapido, Amazon,
  Flipkart, Myntra, Apollo, 1mg, Netflix, BookMyShow, Jio, Airtel, BESCOM, Urban Company...), plus Indian
  dishes, street food and mithai (pav bhaji, dhokla, kaju katli...), snack and chocolate brands (Toblerone,
  Ferrero, Parle-G, Amul...) and Hindi/Gujarati names for produce and staples (bhindi, ringan, tameta,
  kothmir, keri, toor dal...). Auto-picked
  categories show a ✨ badge; tap the badge to change it in one tap.
- **Explorer & Reports**: date picker with Day / Week (Mon–Sun) / Month tabs and prev/next arrows,
  KPI cards (total, Husband, Wife), a category doughnut chart, a daily stacked bar chart by person,
  and the itemized list grouped by day. Tap any expense to edit amount, description, date or person,
  or delete it (with confirmation).
- **Installable PWA** with offline app shell. API calls always go to the network.

## Project structure

```
.
├── wrangler.toml          # Worker config: static assets, D1 binding, vars
├── schema.sql             # D1 schema (applied automatically by the Worker on first use)
├── src/
│   ├── index.js           # Worker: REST API, CORS, schema bootstrap, static asset fallthrough
│   ├── parser.js          # NLP amount/description/date parsing + keyword categorization
│   └── keywords-india.js  # Hindi/Gujarati produce, Indian dishes, sweets and brands
├── public/                # The PWA, served as static assets
│   ├── index.html         # Single-page app (Tailwind CSS + Chart.js via CDN)
│   ├── voice-commands.js  # Spoken commands: "full stop", "done" / "end note"
│   ├── manifest.json
│   ├── sw.js              # Service worker (offline shell)
│   ├── _headers           # Security and caching headers
│   └── icons/
├── test/
│   ├── parser.test.js     # Parser and categorizer unit tests
│   ├── api.test.js        # API tests against a real local D1 via Miniflare
│   └── voice-commands.test.js
└── .github/workflows/ci.yml   # Manual-only test workflow (ubuntu-latest)
```

## API

| Method | Path | Body / query | Notes |
|---|---|---|---|
| GET | `/api/expenses?start=YYYY-MM-DD&end=YYYY-MM-DD` | | Ordered by `expense_date DESC, id DESC`, with `total` and `totals_by_user` |
| POST | `/api/expenses` | `{ text?, amount?, description?, category?, expense_date?, today?, user_name }` | Parses `text`; explicit fields win. No `category` → auto-categorized (`is_auto_categorized = 1`) |
| PATCH | `/api/expenses/:id` | any of `{ category, amount, description, expense_date, user_name }` | Sets `is_auto_categorized = 0` |
| DELETE | `/api/expenses/:id` | | |
| POST | `/api/parse` | `{ text, today? }` | Preview only, nothing saved |
| GET | `/api/categories` | | Category and user lists |
| GET | `/api/health` | | Row count and server date |

`user_name` is `Husband` or `Wife`. Amounts are stored as integer paise to avoid rounding errors.

## Deploy

### Option A: Workers Builds (Git-connected, what this repo is set up for)

The Worker `miyabiwiwallet` is connected to this GitHub repo. In **Workers & Pages → miyabiwiwallet →
Settings → Build**:

- Build command: *(leave empty)*
- Deploy command: `npx wrangler deploy`
- Root directory: `/`

Every push to `main` deploys. On the first deploy, Wrangler automatically creates the D1 database
`miyabiwiwallet-db` and binds it as `DB` (no `database_id` needed in `wrangler.toml`). The Worker creates
its tables on the first request.

### Option B: from your terminal

```sh
npm install
npx wrangler login
npx wrangler deploy            # creates the D1 database on first run and deploys app + API
```

Optional: apply the schema by hand (the Worker also does this automatically):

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

## Local development

```sh
npm install
npm run dev        # http://localhost:8787 with a local D1 database
npm test           # parser unit tests + API tests on a local D1 (Miniflare)
```

The app calls the API on the same origin (`/api/...`), so CORS isn't needed. To call the API from
another origin during development, set `ALLOWED_ORIGINS` in `wrangler.toml` (comma-separated).

GitHub Actions only runs tests when started by hand (Actions → Tests → Run workflow).
