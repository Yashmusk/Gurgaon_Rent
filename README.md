# Gurgaon Rent

An anonymous, crowdsourced map of what tenants **actually pay** in rent across Gurgaon (Gurugram) — by sector, society and BHK. No brokers, no login, no ads.

Runs entirely on free tiers: a static site (no build step) + Supabase (free Postgres) + OpenStreetMap map tiles.

## What it does (MVP)

- **Map of rents** — every pin shows rent and size, coloured by type: society flat, builder floor, independent house, PG. Nearby pins group into clusters.
- **Add my rent** — tap your building, fill a 20-second form (BHK, rent, type, furnishing, society; optional deposit, maintenance, power backup, parking, who lives there, a one-liner). No name, phone or email.
- **Rents in this view** — live median and typical range per BHK for whatever is on screen. Zoom into a sector to get that sector's numbers.
- **Comparison** — each pin says how it compares to the median of the same BHK within 2 km.
- **Sanity checks** — rents more than 2× or under ½ the local median ask for confirmation, are shown faded and kept out of averages.
- **Search** — all 115 sectors, DLF phases and main localities built in, plus every society people have pinned; anything else falls back to OpenStreetMap search.
- **Filters** — BHK, type, furnishing, rent range.
- **Trust** — "Looks fake?" reports (3 hide a pin). You can delete your own pin from the same browser.
- **Privacy** — the public map only ever sees coordinates rounded to ~100 m. The browser can't read the raw table at all.

## Run it on your computer

Any static file server works. From this folder:

```bash
npx serve .
# or
python -m http.server 8000
```

Open the address it prints. With no Supabase keys it runs in **demo mode**: pins are saved only in your browser (localStorage), which is handy for trying things out.

## Go live for ₹0

### 1. Database — Supabase (free)
1. Create an account at <https://supabase.com> → **New project** (pick the Mumbai region).
2. Open **SQL Editor → New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql), press **Run**.
3. Go to **Project Settings → API** and copy the **Project URL** and the **anon public** key.
4. Paste them into [`js/config.js`](js/config.js). The anon key is meant to be public — the database only lets it read the rounded view and call the add/delete/report functions.

### 2. Hosting — Cloudflare Pages (free)
1. <https://dash.cloudflare.com> → **Workers & Pages → Create → Pages → Connect to Git** → pick this repo.
2. Framework preset: **None**. Build command: *(empty)*. Output directory: `/`.
3. Deploy. You get a free `https://<name>.pages.dev` address; every push to `main` redeploys.

(Netlify, Vercel or GitHub Pages work the same way.)

### 3. Keep the free database awake
Supabase pauses free projects after 7 days without activity. The included GitHub Action ([`.github/workflows/keepalive.yml`](.github/workflows/keepalive.yml)) pings it daily. Add two secrets in **GitHub → Settings → Secrets and variables → Actions**: `SUPABASE_URL` and `SUPABASE_ANON_KEY`.

## Project layout

```
index.html            page structure
css/style.css         styles (mobile-first)
js/config.js          your Supabase URL + anon key
js/places.js          Gurgaon sectors & localities with coordinates (from OpenStreetMap)
js/store.js           data layer: Supabase REST via fetch, or localStorage in demo mode
js/app.js             map, pins, stats, search, filters, add/report/delete
supabase/schema.sql   table, privacy view, and add/delete/report functions
```

## Free-tier limits to know

| Service | Limit | Notes |
|---|---|---|
| Supabase | 500 MB database, pauses after 7 idle days | Hundreds of thousands of pins fit. Keep-alive action handles pausing. |
| OpenStreetMap tiles | Free, no key, fair use for small sites | Switch to MapTiler's free tier or self-hosted tiles if traffic gets large. |
| Nominatim search | ~1 request/second, fair use | Only used when a search isn't in the built-in list. |
| Cloudflare Pages | Unlimited static bandwidth | — |

## Known gaps / next steps

- Reports aren't tied to a person, so one person could hide a pin with 3 reports. Next: add Cloudflare Turnstile and per-IP limits in the database.
- Owner listings, seeker pins and email matching (Resend/Brevo free tier + a daily GitHub Action).
- Area pages for Google (`/sector-56`, `/dlf-phase-3`, per-society pages) generated from the data.
- Metro (Yellow Line + Rapid Metro) and office-commute layers.
- "Watch this area" email alerts.

## Credits

Map data © OpenStreetMap contributors. Built with Leaflet and Leaflet.markercluster.
