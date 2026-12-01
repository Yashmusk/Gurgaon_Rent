// Generates static SEO pages from the live data:
//   /<area-slug>/index.html   one page per sector / locality (e.g. /sector-56/)
//   /rent-in-gurgaon/index.html   hub page linking every area
//   /sitemap.xml, /robots.txt
// Pages with too little data are still generated (so links work) but marked
// noindex and left out of the sitemap, so Google never sees thin pages.
//
// Run:  node scripts/build-pages.mjs        (reads Supabase URL + anon key from js/config.js)
// A GitHub Action runs this every few hours and commits the result.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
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
  <p><a href="/">Live rent map</a> · <a href="/rent-in-gurgaon/">Rents by area</a></p>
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
${cityRows ? `<section><h2>Gurgaon-wide median rent</h2><table><thead><tr><th>Size</th><th class="num">Median rent</th><th class="num">Rents</th></tr></thead><tbody>${cityRows}</tbody></table></section>` : ''}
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

function write(rel, content) {
  const f = join(ROOT, rel);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, content);
}

for (const a of areas) write(`${a.slug}/index.html`, areaPage(a));
write('rent-in-gurgaon/index.html', hubPage());

const urls = [`${SITE}/`, `${SITE}/rent-in-gurgaon/`, ...areas.filter(indexable).map((a) => `${SITE}/${a.slug}/`)];
write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${u}</loc><lastmod>${isoToday}</lastmod></url>`).join('\n')}
</urlset>
`);
write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

console.log(`rents=${rents.length} listings=${listings.length} seekers=${seekers.length}`);
console.log(`pages=${areas.length} indexable=${areas.filter(indexable).length} sitemap urls=${urls.length}`);
console.log('top areas:', areas.filter(indexable).sort((x, y) => y.rents.length - x.rents.length).slice(0, 8).map((a) => `${a.slug}(${a.rents.length})`).join(' '));
