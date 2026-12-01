// Generates static SEO pages from the live data:
//   /<area-slug>/index.html   one page per sector / locality (e.g. /sector-56/)
//   /rent-in-gurgaon/index.html   hub page linking every area
//   /sitemap.xml, /robots.txt
// Pages with too little data are still generated (so links work) but marked
// noindex and left out of the sitemap, so Google never sees thin pages.
//
// Run:  node scripts/build-pages.mjs        (reads Supabase URL + anon key from js/config.js)
// A GitHub Action runs this every few hours and commits the result.

import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://gurgaon-rent.com';
const RADIUS_KM = 2;          // rents counted "near" an area
const MIN_INDEX = 3;          // need at least this many rents for Google to index a page
const NEARBY_AREAS = 6;

// ---------- load config + static data written for the browser ----------
function loadWindowScript(file) {
  const window = {};
  new Function('window', readFileSync(join(ROOT, file), 'utf8'))(window);
  return window;
}
const CFG = loadWindowScript('js/config.js').GR_CONFIG;
const PLACES = loadWindowScript('js/places.js').GR_PLACES;
const METRO = loadWindowScript('js/metro.js').GR_METRO;

async function fetchView(view) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${CFG.SUPABASE_URL}/rest/v1/${view}?select=*&order=created_at.desc`, {
      headers: { apikey: CFG.SUPABASE_ANON_KEY, Authorization: `Bearer ${CFG.SUPABASE_ANON_KEY}`, Range: `${from}-${from + 999}` },
    });
    if (!r.ok) throw new Error(`${view}: HTTP ${r.status}`);
    const page = await r.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows;
}

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
const short = (n) => (n >= 100000 ? '₹' + (n / 100000).toFixed(n % 100000 === 0 ? 0 : 1) + 'L' : '₹' + Math.round(n / 1000) + 'K');
const round500 = (n) => Math.round(n / 500) * 500;
const slugify = (s) => s.toLowerCase().replace(/[–—]/g, '-').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const bhkKey = (b) => Math.min(Number(b), 5);
const BHK = { 0: '1RK', 1: '1 BHK', 2: '2 BHK', 3: '3 BHK', 4: '4 BHK', 5: '5+ BHK' };
const TYPE = { society: 'society flats', builder_floor: 'builder floors', independent: 'independent houses', pg: 'PGs' };
const LT = { whole: 'Whole flat', room: 'Room in a shared flat', pg: 'PG bed' };
const FURN = { furnished: 'furnished', semi: 'semi-furnished', unfurnished: 'unfurnished' };
function median(a) { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function quantile(a, q) { const s = [...a].sort((x, y) => x - y), p = (s.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return s[lo] + (s[hi] - s[lo]) * (p - lo); }
function km(a, b) {
  const R = 6371, r = (d) => (d * Math.PI) / 180;
  const dl = r(b.lat - a.lat), dg = r(b.lng - a.lng);
  return 2 * R * Math.asin(Math.sqrt(Math.sin(dl / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dg / 2) ** 2));
}
const fmtKm = (d) => (d < 1 ? `${Math.max(100, Math.round(d * 10) * 100)} m` : `${d.toFixed(1)} km`);
const monthYear = (iso) => new Date(iso).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
const isoToday = new Date().toISOString().slice(0, 10);

// ---------- page shell ----------
function page({ title, description, canonical, noindex, jsonld, body }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}" />
<link rel="canonical" href="${canonical}" />
${noindex ? '<meta name="robots" content="noindex, follow" />\n' : ''}<link rel="icon" type="image/png" sizes="32x32" href="/favicon.png" />
<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
<meta name="theme-color" content="#0f7b6c" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Gurgaon Rent" />
<meta property="og:url" content="${canonical}" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${SITE}/og-image.jpg" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="stylesheet" href="/css/pages.css" />
${(jsonld || []).map((j) => `<script type="application/ld+json">${JSON.stringify(j).replace(/</g, '\\u003c')}</script>`).join('\n')}
<script>
  (function () { var t = '${esc(CFG.CF_ANALYTICS_TOKEN || '')}'; if (!t) return;
    var s = document.createElement('script'); s.defer = true; s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    s.setAttribute('data-cf-beacon', JSON.stringify({ token: t })); document.head.appendChild(s); })();
</script>
</head>
<body>
<header class="top"><a class="brand" href="/"><span class="mark">₹</span>Gurgaon Rent</a><a class="top-cta" href="/">Open the live map →</a></header>
<main>
${body}
</main>
<footer class="foot">
  <p><a href="/">Live rent map</a> · <a href="/rent-in-gurgaon/">Rents by area</a> · <a href="/societies/">By society</a> · <a href="/gurgaon-rent-index/">Gurgaon Rent Index</a></p>
  <p>By size: <a href="/1rk-for-rent-gurgaon/">1RK</a> · <a href="/1-bhk-for-rent-gurgaon/">1 BHK</a> · <a href="/2-bhk-for-rent-gurgaon/">2 BHK</a> · <a href="/3-bhk-for-rent-gurgaon/">3 BHK</a> · <a href="/4-bhk-for-rent-gurgaon/">4 BHK</a></p>
  <p>Gurgaon Rent is a free, anonymous, crowdsourced rent map. Rents are self-reported by tenants and not verified — always visit before paying anything. Map data © OpenStreetMap contributors.</p>
</footer>
</body>
</html>
`;
}

// ---------- build ----------
const [rents, listings, seekers] = await Promise.all([fetchView('public_pins'), fetchView('public_listings'), fetchView('public_seekers')]);
const usableRents = rents.filter((p) => !p.is_outlier);

const areas = PLACES.map((pl) => {
  const near = (arr) => arr.filter((x) => km(pl, x) <= RADIUS_KM);
  const r = near(usableRents);
  return { ...pl, slug: slugify(pl.name), rents: r, listings: near(listings), seekers: near(seekers) };
});
// de-duplicate slugs (should not happen, but be safe)
const seen = new Set();
for (const a of areas) { while (seen.has(a.slug)) a.slug += '-2'; seen.add(a.slug); }

const indexable = (a) => a.rents.length >= MIN_INDEX;
const label = (a) => (a.kind === 'Road' || a.kind === 'Metro' ? a.name : `${a.name}, Gurgaon`);

function nearestStation(a) {
  let best = null, bd = Infinity;
  for (const s of METRO.stations) { const d = km(a, s); if (d < bd) { bd = d; best = s; } }
  return best && bd <= 2.5 ? { ...best, d: bd } : null;
}

function areaPage(a) {
  const name = a.name;
  const where = label(a);
  const url = `${SITE}/${a.slug}/`;
  const mapAt = `/?at=${a.lat.toFixed(4)},${a.lng.toFixed(4)}`;
  const groups = {};
  a.rents.forEach((p) => (groups[bhkKey(p.bhk)] ||= []).push(p.rent));
  const sizes = Object.keys(groups).map(Number).sort((x, y) => x - y);
  const med = (k) => (groups[k] ? median(groups[k]) : null);

  // headline for title: most-reported size
  const topSize = sizes.slice().sort((x, y) => groups[y].length - groups[x].length)[0];
  const title = a.rents.length
    ? `Rent in ${where} — ${BHK[topSize]} median ${short(med(topSize))} | Gurgaon Rent`
    : `Rent in ${where} — real rents from tenants | Gurgaon Rent`;
  const description = a.rents.length
    ? `What tenants actually pay near ${name}: ${sizes.map((k) => `${BHK[k]} ${short(med(k))}`).join(', ')} (median of ${a.rents.length} self-reported rents within ${RADIUS_KM} km). Flats & PGs from owners, no brokerage.`
    : `Real rents near ${name}, Gurgaon — reported anonymously by tenants. Be the first to add yours, or find flats and flatmates directly from owners, no brokerage.`;

  const rows = sizes.map((k) => {
    const g = groups[k];
    const lo = g.length >= 4 ? quantile(g, 0.25) : Math.min(...g), hi = g.length >= 4 ? quantile(g, 0.75) : Math.max(...g);
    const range = short(lo) === short(hi) ? short(lo) : `${short(lo)} – ${short(hi)}`;
    return `<tr><td>${BHK[k]}</td><td class="num"><strong>${inr(med(k))}</strong></td><td class="num">${range}</td><td class="num">${g.length}</td></tr>`;
  }).join('');

  // facts
  const facts = [];
  const dep = a.rents.filter((p) => p.deposit_months != null).map((p) => p.deposit_months);
  if (dep.length >= 2) facts.push(`The usual security deposit is <strong>${median(dep)} month${median(dep) === 1 ? '' : 's'}</strong> of rent (${dep.length} reports).`);
  const mi = a.rents.filter((p) => p.maintenance_included != null);
  if (mi.length >= 2) facts.push(`Maintenance is included in the rent for <strong>${Math.round((mi.filter((p) => p.maintenance_included).length / mi.length) * 100)}%</strong> of tenants who said.`);
  // Comparisons only within the same flat size — mixing sizes gives misleading results.
  const sameSize = (key, A, B) => {
    let best = null;
    for (const k of sizes) {
      const x = a.rents.filter((p) => bhkKey(p.bhk) === k && p[key] === A).map((p) => p.rent);
      const y = a.rents.filter((p) => bhkKey(p.bhk) === k && p[key] === B).map((p) => p.rent);
      if (x.length >= 2 && y.length >= 2 && (!best || x.length + y.length > best.n)) best = { k, x: median(x), y: median(y), n: x.length + y.length };
    }
    return best;
  };
  const fu = sameSize('furnishing', 'furnished', 'unfurnished');
  if (fu) facts.push(`A furnished ${BHK[fu.k]} goes for a median ${inr(fu.x)} vs ${inr(fu.y)} unfurnished (${fu.n} reports).`);
  const sb = sameSize('property_type', 'society', 'builder_floor');
  if (sb) facts.push(`A ${BHK[sb.k]} in a society goes for a median ${inr(sb.x)} vs ${inr(sb.y)} in a builder floor (${sb.n} reports).`);
  const st = nearestStation(a);
  if (st) facts.push(`Nearest metro: <strong>${esc(st.name)}</strong> (${st.line === 'rapid' ? 'Rapid Metro' : 'Yellow Line'}), about ${fmtKm(st.d)} away.`);

  const latest = a.rents.slice(0, 10).map((p) => `<tr><td>${monthYear(p.created_at)}</td><td>${BHK[bhkKey(p.bhk)]}</td><td class="num">${inr(round500(p.rent))}</td><td>${esc(FURN[p.furnishing] || '')}${p.property_type === 'builder_floor' ? ' · builder floor' : p.property_type === 'independent' ? ' · house' : p.property_type === 'pg' ? ' · PG' : ''}</td></tr>`).join('');

  const listingCards = a.listings.slice(0, 8).map((l) => {
    const size = l.listing_type === 'pg' ? 'PG bed' : `${BHK[bhkKey(l.bhk)]} · ${LT[l.listing_type]}`;
    return `<li><a href="/?l=${encodeURIComponent(l.id)}"><strong>${inr(l.rent)}</strong><span>${esc(size)}${l.furnishing ? ' · ' + esc(FURN[l.furnishing]) : ''}</span><em>View on map →</em></a></li>`;
  }).join('');

  const seekerBudgets = a.seekers.map((s) => s.budget);
  const nearby = areas.filter((b) => b.slug !== a.slug && indexable(b)).map((b) => ({ b, d: km(a, b) })).sort((x, y) => x.d - y.d).slice(0, NEARBY_AREAS);

  // FAQ (also emitted as FAQPage structured data)
  const faq = [];
  for (const k of [1, 2, 3]) if (groups[k]) faq.push([`What is the average ${BHK[k]} rent in ${name}?`, `Based on ${groups[k].length} rent${groups[k].length > 1 ? 's' : ''} reported by tenants within ${RADIUS_KM} km of ${name}, the median ${BHK[k]} rent is ${inr(med(k))} per month.`]);
  if (dep.length >= 2) faq.push([`How much security deposit do owners ask in ${name}?`, `Tenants near ${name} report a median deposit of ${median(dep)} month${median(dep) === 1 ? '' : 's'} of rent.`]);
  faq.push([`Are there flats for rent in ${name} without brokerage?`, a.listings.length
    ? `Yes — ${a.listings.length} place${a.listings.length > 1 ? 's are' : ' is'} currently listed directly by owners within ${RADIUS_KM} km of ${name} on Gurgaon Rent, with no brokerage.`
    : `Owners can list flats, rooms and PGs on Gurgaon Rent for free, with no brokerage. You can also post what you are looking for so owners near ${name} can contact you.`]);
  faq.push([`Where does this rent data come from?`, `Every number is self-reported anonymously by tenants on the Gurgaon Rent map. It is not verified, so treat it as a reference point and always visit before paying anything.`]);

  const jsonld = [
    { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Gurgaon Rent', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Rents by area', item: `${SITE}/rent-in-gurgaon/` },
      { '@type': 'ListItem', position: 3, name: `Rent in ${name}`, item: url } ] },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(([q, ans]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: ans } })) },
  ];

  const body = `
<nav class="crumbs"><a href="/">Gurgaon Rent</a> › <a href="/rent-in-gurgaon/">Rents by area</a> › ${esc(name)}</nav>
<h1>Flats for rent in ${esc(where)}</h1>
<p class="lead">${a.rents.length
    ? `Real rents from <strong>${a.rents.length} tenant${a.rents.length > 1 ? 's' : ''}</strong> within ${RADIUS_KM} km of ${esc(name)} — what people actually pay, not broker asking prices. Updated ${today}.`
    : `No rents reported near ${esc(name)} yet. Do you rent here? Add yours anonymously in 20 seconds — it helps the next tenant negotiate.`}</p>
<div class="ctas">
  <a class="btn primary" href="${mapAt}&amp;add=rent">＋ Add your rent (anonymous)</a>
  <a class="btn" href="${mapAt}&amp;mode=listings">See flats on the map</a>
</div>

${rows ? `<section><h2>${esc(name)} rent by flat size</h2>
<table><thead><tr><th>Size</th><th class="num">Median rent</th><th class="num">Typical range</th><th class="num">Rents</th></tr></thead><tbody>${rows}</tbody></table>
<p class="note">Medians of self-reported rents within ${RADIUS_KM} km. Unusual values are excluded. With few reports, treat these as a rough guide.</p></section>` : ''}

${facts.length ? `<section><h2>${esc(name)} in numbers</h2><ul class="facts">${facts.map((f) => `<li>${f}</li>`).join('')}</ul></section>` : ''}

<section><h2>Flats, rooms &amp; PGs from owners near ${esc(name)}</h2>
${listingCards ? `<ul class="cards">${listingCards}</ul>` : `<p>Nothing listed nearby right now. <a href="${mapAt}&amp;add=listing">Own a place here? List it free →</a></p>`}
${a.seekers.length ? `<p><strong>${a.seekers.length}</strong> ${a.seekers.length > 1 ? 'people are' : 'person is'} looking for a place near ${esc(name)}${seekerBudgets.length ? ` (median budget ${inr(median(seekerBudgets))})` : ''}. <a href="${mapAt}&amp;mode=seekers">See who's looking →</a></p>` : ''}
</section>

${latest ? `<section><h2>Latest rents reported near ${esc(name)}</h2>
<table><thead><tr><th>Reported</th><th>Size</th><th class="num">Rent</th><th>Type</th></tr></thead><tbody>${latest}</tbody></table>
<p class="note">Newest first. Rents rounded to the nearest ₹500; no names or exact locations are shown.</p></section>` : ''}

<section class="faq"><h2>FAQ</h2>${faq.map(([q, ans]) => `<details><summary>${esc(q)}</summary><p>${esc(ans)}</p></details>`).join('')}</section>

${nearby.length ? `<section><h2>Rents in nearby areas</h2><ul class="chips">${nearby.map(({ b, d }) => `<li><a href="/${b.slug}/">${esc(b.name)} <span>${fmtKm(d)}</span></a></li>`).join('')}</ul></section>` : ''}
`;
  return page({ title, description, canonical: url, noindex: !indexable(a), jsonld, body });
}

function hubPage() {
  const withData = areas.filter(indexable).sort((x, y) => y.rents.length - x.rents.length);
  const fewData = areas.filter((a) => !indexable(a) && a.rents.length > 0).sort((x, y) => y.rents.length - x.rents.length);
  const all = {};
  usableRents.forEach((p) => (all[bhkKey(p.bhk)] ||= []).push(p.rent));
  const cityRows = Object.keys(all).map(Number).sort((x, y) => x - y)
    .map((k) => `<tr><td>${BHK[k]}</td><td class="num"><strong>${inr(median(all[k]))}</strong></td><td class="num">${all[k].length}</td></tr>`).join('');
  const row = (a) => {
    const g = {}; a.rents.forEach((p) => (g[bhkKey(p.bhk)] ||= []).push(p.rent));
    const cell = (k) => (g[k] ? short(median(g[k])) : '—');
    return `<tr><td><a href="/${a.slug}/">${esc(a.name)}</a></td><td class="num">${cell(1)}</td><td class="num">${cell(2)}</td><td class="num">${cell(3)}</td><td class="num">${a.rents.length}</td></tr>`;
  };
  const body = `
<nav class="crumbs"><a href="/">Gurgaon Rent</a> › Rents by area</nav>
<h1>Rent in Gurgaon by sector &amp; area</h1>
<p class="lead">What tenants actually pay across Gurugram — <strong>${usableRents.length}</strong> self-reported rents, updated ${today}. Pick an area to see median rent by flat size, deposits, and flats listed directly by owners.</p>
<div class="ctas"><a class="btn primary" href="/?add=rent">＋ Add your rent (anonymous)</a><a class="btn" href="/">Open the live map</a></div>
${cityRows ? `<section><h2>Gurgaon-wide median rent</h2><table><thead><tr><th>Size</th><th class="num">Median rent</th><th class="num">Rents</th></tr></thead><tbody>${cityRows}</tbody></table>
<p class="note">By size: <a href="/1rk-for-rent-gurgaon/">1RK</a> · <a href="/1-bhk-for-rent-gurgaon/">1 BHK</a> · <a href="/2-bhk-for-rent-gurgaon/">2 BHK</a> · <a href="/3-bhk-for-rent-gurgaon/">3 BHK</a> · <a href="/4-bhk-for-rent-gurgaon/">4 BHK</a> — and the monthly <a href="/gurgaon-rent-index/">Gurgaon Rent Index</a>.</p></section>` : ''}
${societies.length ? `<section><h2>Rent by society</h2><ul class="chips">${societies.slice().sort((a, b) => b.rents.length - a.rents.length).slice(0, 12).map((so) => `<li><a href="/society/${so.slug}/">${esc(so.name)} <span>${so.rents.length}</span></a></li>`).join('')}</ul><p class="note"><a href="/societies/">All societies →</a></p></section>` : ''}
<section><h2>Areas with enough data</h2>
${withData.length ? `<table><thead><tr><th>Area</th><th class="num">1 BHK</th><th class="num">2 BHK</th><th class="num">3 BHK</th><th class="num">Rents</th></tr></thead><tbody>${withData.map(row).join('')}</tbody></table>`
    : '<p>Not enough rents yet in any single area. Every pin helps — add yours!</p>'}
<p class="note">Rents within ${RADIUS_KM} km of each area's centre, so neighbouring areas overlap.</p></section>
${fewData.length ? `<section><h2>Areas with a few rents so far</h2><ul class="chips">${fewData.map((a) => `<li><a href="/${a.slug}/">${esc(a.name)} <span>${a.rents.length}</span></a></li>`).join('')}</ul></section>` : ''}
`;
  return page({
    title: 'Rent in Gurgaon by sector — real rents from tenants | Gurgaon Rent',
    description: `Median rent by sector and BHK across Gurugram, from ${usableRents.length} rents reported by tenants. Flats, rooms and PGs from owners — no brokerage.`,
    canonical: `${SITE}/rent-in-gurgaon/`, noindex: false,
    jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Gurgaon Rent', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Rents by area', item: `${SITE}/rent-in-gurgaon/` } ] }],
    body,
  });
}

// ================= More page types: by flat size, by society, monthly Rent Index =================
// Each rent is assigned to its single nearest area here (no double counting across areas).
function nearestPlaceOf(p) {
  let best = null, bd = Infinity;
  for (const a of areas) { const d = km(p, a); if (d < bd) { bd = d; best = a; } }
  return bd <= 3 ? best : null;
}
const bhkPages = [
  { k: 0, slug: '1rk-for-rent-gurgaon', name: '1RK' },
  { k: 1, slug: '1-bhk-for-rent-gurgaon', name: '1 BHK' },
  { k: 2, slug: '2-bhk-for-rent-gurgaon', name: '2 BHK' },
  { k: 3, slug: '3-bhk-for-rent-gurgaon', name: '3 BHK' },
  { k: 4, slug: '4-bhk-for-rent-gurgaon', name: '4 BHK' },
].map((b) => ({ ...b, rents: usableRents.filter((p) => bhkKey(p.bhk) === b.k) }));
const BHK_MIN_INDEX = 5;

function bhkPage(b) {
  const url = `${SITE}/${b.slug}/`;
  const r = b.rents.map((p) => p.rent);
  const byArea = {};
  b.rents.forEach((p) => { const a = nearestPlaceOf(p); if (a) (byArea[a.slug] ||= { a, r: [] }).r.push(p.rent); });
  const areaRows = Object.values(byArea).sort((x, y) => y.r.length - x.r.length || median(x.r) - median(y.r)).slice(0, 30)
    .map(({ a, r }) => `<tr><td><a href="/${a.slug}/">${esc(a.name)}</a></td><td class="num"><strong>${inr(median(r))}</strong></td><td class="num">${r.length}</td></tr>`).join('');
  const cheapest = Object.values(byArea).filter((x) => x.r.length >= 2).sort((x, y) => median(x.r) - median(y.r)).slice(0, 3);

  const facts = [];
  const cmp = (key, A, B, la, lb) => {
    const x = b.rents.filter((p) => p[key] === A).map((p) => p.rent), y = b.rents.filter((p) => p[key] === B).map((p) => p.rent);
    if (x.length >= 2 && y.length >= 2) facts.push(`${la} ${inr(median(x))} vs ${lb} ${inr(median(y))} (${x.length + y.length} reports).`);
  };
  cmp('furnishing', 'furnished', 'unfurnished', `A furnished ${b.name} goes for a median`, 'unfurnished');
  cmp('property_type', 'society', 'builder_floor', `In a gated society a ${b.name} goes for a median`, 'in a builder floor');
  const dep = b.rents.filter((p) => p.deposit_months != null).map((p) => p.deposit_months);
  if (dep.length >= 2) facts.push(`The usual security deposit is <strong>${median(dep)} month${median(dep) === 1 ? '' : 's'}</strong> of rent (${dep.length} reports).`);

  const ls = listings.filter((l) => l.listing_type === 'whole' && bhkKey(l.bhk) === b.k);
  const cards = ls.slice(0, 8).map((l) => `<li><a href="/?l=${encodeURIComponent(l.id)}"><strong>${inr(l.rent)}</strong><span>${esc(b.name)}${l.society ? ' · ' + esc(l.society) : ''}${l.furnishing ? ' · ' + esc(FURN[l.furnishing]) : ''}</span><em>View on map →</em></a></li>`).join('');
  const sk = seekers.filter((s) => s.looking_for === 'whole' && s.bhk != null && bhkKey(s.bhk) === b.k);

  const faq = [];
  if (r.length) faq.push([`What is the average ${b.name} rent in Gurgaon?`, `Based on ${r.length} rents reported by tenants, the median ${b.name} rent in Gurgaon is ${inr(median(r))} per month${r.length >= 4 ? `, with most between ${inr(quantile(r, 0.25))} and ${inr(quantile(r, 0.75))}` : ''}.`]);
  if (cheapest.length) faq.push([`Where is the cheapest ${b.name} in Gurgaon?`, `Among areas with at least 2 reported rents, the lowest ${b.name} medians are in ${cheapest.map(({ a, r }) => `${a.name} (${inr(median(r))})`).join(', ')}.`]);
  if (dep.length >= 2) faq.push([`How much deposit for a ${b.name} in Gurgaon?`, `Tenants report a median deposit of ${median(dep)} month${median(dep) === 1 ? '' : 's'} of rent for a ${b.name}.`]);
  faq.push([`Can I find a ${b.name} in Gurgaon without brokerage?`, `Yes — owners list flats directly on Gurgaon Rent for free, and you can post what you're looking for so owners can contact you. No brokerage.`]);

  const body = `
<nav class="crumbs"><a href="/">Gurgaon Rent</a> › <a href="/rent-in-gurgaon/">Rents by area</a> › ${esc(b.name)}</nav>
<h1>${esc(b.name)} flats for rent in Gurgaon</h1>
<p class="lead">${r.length ? `Tenants pay a median <strong>${inr(median(r))}/month</strong> for a ${esc(b.name)} in Gurgaon${r.length >= 4 ? `, typically ${short(quantile(r, 0.25))}–${short(quantile(r, 0.75))}` : ''} — from <strong>${r.length}</strong> self-reported rents. Updated ${today}.` : `No ${esc(b.name)} rents reported yet. Add yours anonymously in 20 seconds.`}</p>
<div class="ctas"><a class="btn primary" href="/?add=rent">＋ Add your rent (anonymous)</a><a class="btn" href="/?mode=listings">See flats on the map</a></div>
${areaRows ? `<section><h2>${esc(b.name)} rent by area</h2><table><thead><tr><th>Area</th><th class="num">Median rent</th><th class="num">Rents</th></tr></thead><tbody>${areaRows}</tbody></table>
<p class="note">Each rent is counted once, in its nearest area. With few reports, treat medians as a rough guide.</p></section>` : ''}
${facts.length ? `<section><h2>${esc(b.name)} in Gurgaon, in numbers</h2><ul class="facts">${facts.map((f) => `<li>${f}</li>`).join('')}</ul></section>` : ''}
<section><h2>${esc(b.name)} flats listed by owners</h2>${cards ? `<ul class="cards">${cards}</ul>` : `<p>None listed right now. <a href="/?add=listing">Have a ${esc(b.name)} to let? List it free →</a></p>`}
${sk.length ? `<p><strong>${sk.length}</strong> ${sk.length > 1 ? 'people are' : 'person is'} looking for a ${esc(b.name)} (median budget ${inr(median(sk.map((s) => s.budget)))}). <a href="/?mode=seekers">See who's looking →</a></p>` : ''}</section>
<section class="faq"><h2>FAQ</h2>${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</section>
`;
  return page({
    title: r.length ? `${b.name} for rent in Gurgaon — median ${short(median(r))} | Gurgaon Rent` : `${b.name} for rent in Gurgaon | Gurgaon Rent`,
    description: r.length ? `What tenants actually pay for a ${b.name} in Gurgaon: median ${inr(median(r))}/month from ${r.length} rents, by area. ${b.name} flats direct from owners, no brokerage.` : `${b.name} rents in Gurgaon from tenants, and ${b.name} flats from owners with no brokerage.`,
    canonical: url, noindex: r.length < BHK_MIN_INDEX,
    jsonld: [
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Gurgaon Rent', item: `${SITE}/` },
        { '@type': 'ListItem', position: 2, name: 'Rents by area', item: `${SITE}/rent-in-gurgaon/` },
        { '@type': 'ListItem', position: 3, name: `${b.name} rent`, item: url } ] },
      { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    ],
    body,
  });
}

// ---------- societies ----------
// Society names are typed by users. Only build a page when the SAME name was reported at least
// twice, has real words, and few digits — this skips flat numbers like "C301B" (privacy) and junk.
const SOC_MIN_PAGE = 2, SOC_MIN_INDEX = 3;
const socKey = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const looksLikeSociety = (s) => (s.match(/[a-z]/gi) || []).length >= 4 && (s.match(/\d/g) || []).length <= 2 && !/hello|test|asdf|xyz|abc/i.test(s);
const PLACE_KEYS = new Set(PLACES.map((pl) => socKey(pl.name))); // "Sushant Lok 1" is an area, not a society
const socGroups = {};
for (const p of usableRents) {
  if (!p.society || !looksLikeSociety(p.society) || PLACE_KEYS.has(socKey(p.society))) continue;
  const k = socKey(p.society);
  (socGroups[k] ||= { names: {}, rents: [] }).rents.push(p);
  socGroups[k].names[p.society.trim()] = (socGroups[k].names[p.society.trim()] || 0) + 1;
}
const societies = Object.values(socGroups).filter((g) => g.rents.length >= SOC_MIN_PAGE).map((g) => {
  const typed = Object.entries(g.names).sort((x, y) => y[1] - x[1])[0][0];
  const ACR = new Set(['dlf', 'm3m', 'bptp', 'ireo', 'huda', 'dda', 'mgf', 'ats', 'ss', 'tdi', 'vatika', 'emaar', 'unitech'].filter((w) => w.length <= 4));
  const name = typed.split(/\s+/).map((w) => (ACR.has(w.toLowerCase()) ? w.toUpperCase() : w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');
  const c = { lat: g.rents.reduce((t, p) => t + p.lat, 0) / g.rents.length, lng: g.rents.reduce((t, p) => t + p.lng, 0) / g.rents.length };
  return { name, slug: slugify(name), rents: g.rents, ...c, area: nearestPlaceOf(c) };
});
{ const seenS = new Set(); for (const s of societies) { while (seenS.has(s.slug)) s.slug += '-2'; seenS.add(s.slug); } }

function societyPage(s) {
  const url = `${SITE}/society/${s.slug}/`;
  const g = {}; s.rents.forEach((p) => (g[bhkKey(p.bhk)] ||= []).push(p.rent));
  const rows = Object.keys(g).map(Number).sort((a, b) => a - b).map((k) => `<tr><td>${BHK[k]}</td><td class="num"><strong>${inr(median(g[k]))}</strong></td><td class="num">${g[k].length}</td></tr>`).join('');
  const latest = s.rents.slice(0, 10).map((p) => `<tr><td>${monthYear(p.created_at)}</td><td>${BHK[bhkKey(p.bhk)]}</td><td class="num">${inr(round500(p.rent))}</td><td>${esc(FURN[p.furnishing] || '')}</td></tr>`).join('');
  const ls = listings.filter((l) => l.society && socKey(l.society) === socKey(s.name));
  const cards = ls.map((l) => `<li><a href="/?l=${encodeURIComponent(l.id)}"><strong>${inr(l.rent)}</strong><span>${l.listing_type === 'pg' ? 'PG bed' : esc(BHK[bhkKey(l.bhk)] + ' · ' + LT[l.listing_type])}</span><em>View on map →</em></a></li>`).join('');
  const sizes = Object.keys(g).map(Number);
  const top = sizes.sort((a, b) => g[b].length - g[a].length)[0];
  const body = `
<nav class="crumbs"><a href="/">Gurgaon Rent</a> › <a href="/societies/">Societies</a> › ${esc(s.name)}</nav>
<h1>Rent in ${esc(s.name)}${s.area ? `, ${esc(s.area.name)}` : ''}, Gurgaon</h1>
<p class="lead">What residents of ${esc(s.name)} actually pay — from <strong>${s.rents.length}</strong> rents reported anonymously by tenants. Updated ${today}.</p>
<div class="ctas"><a class="btn primary" href="/?at=${s.lat.toFixed(4)},${s.lng.toFixed(4)}&amp;add=rent">＋ Add your rent here</a><a class="btn" href="/?at=${s.lat.toFixed(4)},${s.lng.toFixed(4)}">See it on the map</a></div>
<section><h2>${esc(s.name)} rent by flat size</h2><table><thead><tr><th>Size</th><th class="num">Median rent</th><th class="num">Rents</th></tr></thead><tbody>${rows}</tbody></table>
<p class="note">Self-reported and not verified. Floor, furnishing and timing all move the price.</p></section>
${cards ? `<section><h2>Available in ${esc(s.name)}</h2><ul class="cards">${cards}</ul></section>` : ''}
<section><h2>Latest rents reported</h2><table><thead><tr><th>Reported</th><th>Size</th><th class="num">Rent</th><th>Furnishing</th></tr></thead><tbody>${latest}</tbody></table>
<p class="note">Rounded to the nearest ₹500. No names or flat numbers are shown.</p></section>
${s.area ? `<section><h2>Nearby</h2><ul class="chips"><li><a href="/${s.area.slug}/">All rents near ${esc(s.area.name)}</a></li></ul></section>` : ''}
`;
  return page({
    title: `${s.name} rent — ${BHK[top]} median ${short(median(g[top]))} | Gurgaon Rent`,
    description: `What tenants pay in ${s.name}${s.area ? `, ${s.area.name}` : ''}, Gurgaon: ${Object.keys(g).map(Number).sort((a, b) => a - b).map((k) => `${BHK[k]} ${short(median(g[k]))}`).join(', ')} (from ${s.rents.length} self-reported rents).`,
    canonical: url, noindex: s.rents.length < SOC_MIN_INDEX,
    jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Gurgaon Rent', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Societies', item: `${SITE}/societies/` },
      { '@type': 'ListItem', position: 3, name: s.name, item: url } ] }],
    body,
  });
}

function societiesIndex() {
  const list = societies.slice().sort((a, b) => b.rents.length - a.rents.length);
  const rows = list.map((s) => {
    const g = {}; s.rents.forEach((p) => (g[bhkKey(p.bhk)] ||= []).push(p.rent));
    const c = (k) => (g[k] ? short(median(g[k])) : '—');
    return `<tr><td><a href="/society/${s.slug}/">${esc(s.name)}</a>${s.area ? `<br><span class="muted-s">${esc(s.area.name)}</span>` : ''}</td><td class="num">${c(1)}</td><td class="num">${c(2)}</td><td class="num">${c(3)}</td><td class="num">${s.rents.length}</td></tr>`;
  }).join('');
  const body = `
<nav class="crumbs"><a href="/">Gurgaon Rent</a> › Societies</nav>
<h1>Rent by society in Gurgaon</h1>
<p class="lead">What residents actually pay, society by society. A society appears once at least ${SOC_MIN_PAGE} tenants have reported a rent there. Updated ${today}.</p>
<div class="ctas"><a class="btn primary" href="/?add=rent">＋ Add your society's rent</a></div>
<section>${rows ? `<table><thead><tr><th>Society</th><th class="num">1 BHK</th><th class="num">2 BHK</th><th class="num">3 BHK</th><th class="num">Rents</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<p>No society has ${SOC_MIN_PAGE}+ reports yet. When you add your rent, type your society's name — once a neighbour does too, it gets its own page.</p>`}</section>
`;
  return page({
    title: 'Rent by society in Gurgaon — real rents from residents | Gurgaon Rent',
    description: `Median rent by society in Gurgaon, reported anonymously by tenants${societies.length ? ` — ${societies.length} societies so far` : ''}.`,
    canonical: `${SITE}/societies/`, noindex: !societies.some((s) => s.rents.length >= SOC_MIN_INDEX), body,
    jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Gurgaon Rent', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Societies', item: `${SITE}/societies/` } ] }],
  });
}

// ---------- monthly Rent Index ----------
const monthKey = (iso) => new Date(new Date(iso).getTime() + 5.5 * 3600e3).toISOString().slice(0, 7); // IST month
const monthName = (k) => new Date(k + '-15T00:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
function rentIndexPage() {
  const months = [...new Set(usableRents.map((p) => monthKey(p.created_at)))].sort();
  const cur = months[months.length - 1], prev = months[months.length - 2];
  const inMonth = (m) => usableRents.filter((p) => monthKey(p.created_at) === m);
  const sizesTable = [0, 1, 2, 3, 4].map((k) => {
    const c = inMonth(cur).filter((p) => bhkKey(p.bhk) === k).map((p) => p.rent);
    const pv = prev ? inMonth(prev).filter((p) => bhkKey(p.bhk) === k).map((p) => p.rent) : [];
    const all = usableRents.filter((p) => bhkKey(p.bhk) === k).map((p) => p.rent);
    if (!all.length) return '';
    const chg = c.length >= 3 && pv.length >= 3 ? Math.round(((median(c) - median(pv)) / median(pv)) * 100) : null;
    return `<tr><td>${BHK[k]}</td><td class="num">${c.length ? inr(median(c)) : '—'}</td><td class="num">${c.length}</td><td class="num">${chg == null ? '—' : (chg > 0 ? '+' : '') + chg + '%'}</td><td class="num"><strong>${inr(median(all))}</strong></td></tr>`;
  }).join('');
  const areaNow = {};
  inMonth(cur).forEach((p) => { const a = nearestPlaceOf(p); if (a) (areaNow[a.slug] ||= { a, n: 0 }).n++; });
  const busiest = Object.values(areaNow).sort((x, y) => y.n - x.n).slice(0, 8);
  const monthRows = months.slice().reverse().map((m) => { const r = inMonth(m).map((p) => p.rent); return `<tr><td>${monthName(m)}</td><td class="num">${r.length}</td><td class="num">${inr(median(r))}</td></tr>`; }).join('');
  const body = `
<nav class="crumbs"><a href="/">Gurgaon Rent</a> › Gurgaon Rent Index</nav>
<h1>Gurgaon Rent Index — ${esc(monthName(cur || isoToday.slice(0, 7)))}</h1>
<p class="lead">How much Gurgaon tenants actually pay, month by month — built only from rents reported by tenants on the map (${usableRents.length} so far). Updated ${today}.</p>
<div class="ctas"><a class="btn primary" href="/?add=rent">＋ Add your rent (anonymous)</a><a class="btn" href="/rent-in-gurgaon/">Rents by area</a></div>
<section><h2>Median rent by flat size</h2>
<table><thead><tr><th>Size</th><th class="num">${esc(monthName(cur))}</th><th class="num">Reports</th><th class="num">vs ${prev ? esc(monthName(prev)) : 'last month'}</th><th class="num">All time</th></tr></thead><tbody>${sizesTable}</tbody></table>
<p class="note">Month-on-month change is shown only when both months have at least 3 reports for that size. These are self-reported rents, not asking prices.</p></section>
${busiest.length ? `<section><h2>Most-reported areas this month</h2><ul class="chips">${busiest.map(({ a, n }) => `<li><a href="/${a.slug}/">${esc(a.name)} <span>${n}</span></a></li>`).join('')}</ul></section>` : ''}
<section><h2>All months</h2><table><thead><tr><th>Month</th><th class="num">Rents reported</th><th class="num">Median rent (all sizes)</th></tr></thead><tbody>${monthRows}</tbody></table>
<p class="note">"All sizes" mixes 1RKs and 4 BHKs, so use the size table above for comparisons.</p></section>
`;
  return page({
    title: `Gurgaon Rent Index ${monthName(cur)} — what tenants actually pay | Gurgaon Rent`,
    description: `Monthly median rent in Gurgaon by flat size, from rents reported by tenants. ${monthName(cur)} edition.`,
    canonical: `${SITE}/gurgaon-rent-index/`, noindex: usableRents.length < 10, body,
    jsonld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Gurgaon Rent', item: `${SITE}/` },
      { '@type': 'ListItem', position: 2, name: 'Gurgaon Rent Index', item: `${SITE}/gurgaon-rent-index/` } ] }],
  });
}


function write(rel, content) {
  const f = join(ROOT, rel);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, content);
}

for (const a of areas) write(`${a.slug}/index.html`, areaPage(a));
write('rent-in-gurgaon/index.html', hubPage());
for (const b of bhkPages) write(`${b.slug}/index.html`, bhkPage(b));
rmSync(join(ROOT, 'society'), { recursive: true, force: true }); // rebuilt from scratch so removed societies disappear
for (const so of societies) write(`society/${so.slug}/index.html`, societyPage(so));
write('societies/index.html', societiesIndex());
write('gurgaon-rent-index/index.html', rentIndexPage());

const urls = [`${SITE}/`, `${SITE}/rent-in-gurgaon/`, ...areas.filter(indexable).map((a) => `${SITE}/${a.slug}/`),
  ...bhkPages.filter((b) => b.rents.length >= BHK_MIN_INDEX).map((b) => `${SITE}/${b.slug}/`),
  ...(usableRents.length >= 10 ? [`${SITE}/gurgaon-rent-index/`] : []),
  ...(societies.some((so) => so.rents.length >= SOC_MIN_INDEX) ? [`${SITE}/societies/`] : []),
  ...societies.filter((so) => so.rents.length >= SOC_MIN_INDEX).map((so) => `${SITE}/society/${so.slug}/`)];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc><lastmod>${isoToday}</lastmod></url>`).join('\n')}
</urlset>
`);
// ---------- "Rent by area" links under the map on the homepage (between the AREA-LINKS markers) ----------
{
  const sep = '&nbsp;<span class="sep">·</span> '; // wrap after the dot, never before it
  const linkAreas = areas.filter(indexable).slice()
    .sort((x, y) => (x.kind === 'Sector') - (y.kind === 'Sector') || x.name.localeCompare(y.name, 'en', { numeric: true }));
  const html = `<!-- AREA-LINKS:START -->
      <h2 id="belowTitle">Rent by area</h2>
      <p>Real rents tenants pay and flats direct from owners, area by area:</p>
      <p class="link-row">${linkAreas.map((a) => `<a href="/${a.slug}/">${esc(a.name)}</a>`).join(sep)}</p>
      <h3>By flat size</h3>
      <p class="link-row">${bhkPages.map((b) => `<a href="/${b.slug}/">${esc(b.name)} for rent</a>`).join(sep)}</p>
      <h3>More</h3>
      <p class="link-row"><a href="/rent-in-gurgaon/">All of Gurgaon</a>${sep}<a href="/gurgaon-rent-index/">Gurgaon Rent Index</a>${sep}<a href="/societies/">Rents by society</a></p>
      <p class="small-print">${usableRents.length} rents reported by tenants, ${listings.length} places listed by owners. Updated ${today}. Rents are self-reported and not verified.</p>
      <!-- AREA-LINKS:END -->`;
  const f = join(ROOT, 'index.html');
  const home = readFileSync(f, 'utf8');
  const next = home.replace(/<!-- AREA-LINKS:START -->[\s\S]*?<!-- AREA-LINKS:END -->/, html);
  if (next !== home) writeFileSync(f, next);
}
write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

console.log(`rents=${rents.length} listings=${listings.length} seekers=${seekers.length}`);
console.log(`pages=${areas.length} indexable=${areas.filter(indexable).length} sitemap urls=${urls.length}`);
console.log('bhk pages:', bhkPages.map((b) => `${b.slug}(${b.rents.length})`).join(' '));
console.log('societies:', societies.map((so) => `${so.slug}(${so.rents.length})`).join(' ') || 'none yet');
console.log('top areas:', areas.filter(indexable).sort((x, y) => y.rents.length - x.rents.length).slice(0, 8).map((a) => `${a.slug}(${a.rents.length})`).join(' '));
