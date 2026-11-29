# Gurgaon Rent

A free map of Gurgaon (Gurugram) rentals: what tenants **actually pay**, flats/rooms/PGs listed **directly by owners**, and **people looking** for a place — who can contact each other without a broker. No login, no ads, no fees.

Runs entirely on free tiers: a static site (no build step) + Supabase (free Postgres) + OpenStreetMap map tiles. Contact happens by phone/WhatsApp, so there is no email or SMS bill.

## What it does

The map has three tabs:

| Tab | What's on it | Who posts it |
|---|---|---|
| **Rents paid** | Anonymous "I pay ₹X for this" reports | Tenants (no name/phone) |
| **To-let** | Whole flats, rooms (find a flatmate) and PG beds | Owners (name + phone, hidden) |
| **Looking** | "I need a 2BHK under ₹35k near here" | Flat-hunters (name + phone, hidden) |

**＋ Add** offers all three, plus **My posts**.

### Owners and flat-hunters
- **List a place** — whole flat / room / PG bed, size, rent (per room/bed for shared), furnishing, available from, deposit, society; who can stay (family/bachelors, or men/women, veg-only, smoking) for rooms/PGs; parking, power backup, maintenance, description.
- **Post what you're looking for** — whole/room/PG, size, max budget, move-in date, family/bachelors or gender/food/smoking for shared, parking, a few lines about you. Shows what tenants nearby actually pay for that size.
- **Instant matches** — right after posting, seekers see listings that fit (within 3 km, rent ≤ budget +10%, size and house rules compatible); owners see the people already looking nearby who'd fit. Also available anytime from **My posts**.
- **Contact** — tap *Contact* on a listing or seeker, enter your own name and mobile, and you get their name and number with one-tap **Call** and **WhatsApp** (pre-filled message). Every reveal is logged privately and rate-limited (20 numbers per person per day) so brokers can't scrape numbers.
- **Listings show value** — a whole-flat listing says how its rent compares to what tenants nearby report paying.
- **Share** — every listing has a share link (`?l=<id>`) that opens the map straight on it; great for WhatsApp groups.
- **Self-service** — *Mark rented*, *Delete*, see matches. Listings expire after 45 days, searches after 30.
- **Limits** — 5 active listings and 3 active searches per phone number.

### Find a flatmate to rent with
- **＋ Add → 👥 Find a flatmate to rent with** — pin the area you want, give your share of the rent, the flat size you'd take together, and your gender / food / smoking. (Room or PG seekers can also tick *"Also find a flatmate to rent a flat together?"*.)
- **Partner matching** — people who also want a flatmate within 3 km, same gender (when both said), budgets within 1.6× of each other. Different food, smoking or flat-size choices are shown as a note, not hidden.
- **Places to rent together** — whole flats of that size within your combined budget (not families-only), plus rooms/PG beds within your own share — and what that flat size costs nearby per person, from real rent reports.
- **Team up** — the same name+number contact as listings, with a pre-filled WhatsApp: *"…you're looking for a flatmate around here — I'm looking too. Want to team up?"*
- Partner seekers show as pink 👥 pins on the **Looking** tab, with a filter to show only them.

### Map tools and onboarding
- **How-to tour** — 5 short steps on the first visit (spotlights the tabs, search, ＋ Add and tools). Skip, ×, Esc or tapping outside exits at any step; replay from the **How to** button or *? → Take the tour*.
- **Metro** — Yellow Line (Gurgaon section) and Rapid Metro with all stations, from OpenStreetMap ([`js/metro.js`](js/metro.js)). Rent and listing popups show the nearest station within 2 km (e.g. "🚇 200 m to IFFCO Chowk").
- **Satellite** — Esri World Imagery (free, no key, attribution shown).
- **Me** — jumps to your location (browser permission; nothing is stored).
- **☕ Buy me a coffee** — UPI tip box: your UPI ID with Copy, a *Pay with UPI app* button (opens GPay/PhonePe/Paytm on phones), a QR code for laptops (generated in the browser), and optional ₹50/₹100/₹250 amounts. Set `UPI_ID` in [`js/config.js`](js/config.js); leave it empty to hide the button.
- **Report flags** — pins with reports carry a red **1 report / 2 reports** badge and a warning in the popup; 3 reports hide the post.

### Rent reports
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
2. Open **SQL Editor → New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql), press **Run**. Then do the same in a new query with [`supabase/002_listings_and_seekers.sql`](supabase/002_listings_and_seekers.sql) (listings, seekers, contact), and then [`supabase/003_flatmate_partners.sql`](supabase/003_flatmate_partners.sql) (flatmate partners).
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
js/metro.js           Yellow Line + Rapid Metro track and stations (from OpenStreetMap)
js/store.js           data layer: Supabase REST via fetch, or localStorage in demo mode
js/app.js             map, pins, stats, search, filters, add/report/delete
supabase/schema.sql   rent reports: table, privacy view, add/delete/report functions
supabase/002_listings_and_seekers.sql   listings, seekers, contact reveal (rate-limited)
supabase/003_flatmate_partners.sql      wants_partner flag on seekers + updated add_seeker
```

## Free-tier limits to know

| Service | Limit | Notes |
|---|---|---|
| Supabase | 500 MB database, pauses after 7 idle days | Hundreds of thousands of pins fit. Keep-alive action handles pausing. |
| OpenStreetMap tiles | Free, no key, fair use for small sites | Switch to MapTiler's free tier or self-hosted tiles if traffic gets large. |
| Esri satellite tiles | Free basemap, attribution required | Check Esri's terms if the site becomes commercial or very large. |
| Nominatim search | ~1 request/second, fair use | Only used when a search isn't in the built-in list. |
| Cloudflare Pages | Unlimited static bandwidth | — |

## Known gaps / next steps

- Reports aren't tied to a person, so one person could hide a pin with 3 reports. Next: add Cloudflare Turnstile and per-IP limits in the database.
- Phone numbers are self-declared (no OTP — SMS costs money), so a fake number can be posted. Reports (3 hide a post) are the safety net.
- Listing photos (Supabase Storage free tier, compressed in the browser).
- Optional email alerts for new matches (Resend/Brevo free tier + a daily GitHub Action).
- Area pages for Google (`/sector-56`, `/dlf-phase-3`, per-society pages) generated from the data.
- Metro (Yellow Line + Rapid Metro) and office-commute layers.
- "Watch this area" email alerts.

## Credits

Map data © OpenStreetMap contributors. Built with Leaflet and Leaflet.markercluster.
