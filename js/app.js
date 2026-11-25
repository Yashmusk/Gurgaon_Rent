(function () {
  'use strict';

  const Store = window.GR_STORE;
  const PLACES = window.GR_PLACES || [];

  // ---------- Constants ----------
  const CENTER = [28.4595, 77.0266];
  const BOUNDS = L.latLngBounds([28.30, 76.80], [28.60, 77.20]); // matches DB check
  const NEARBY_KM = 2;
  const BHK_LABEL = { 0: '1RK', 1: '1 BHK', 2: '2 BHK', 3: '3 BHK', 4: '4 BHK', 5: '5+ BHK' };
  const TYPE_LABEL = { society: 'Society flat', builder_floor: 'Builder floor', independent: 'Independent house', pg: 'PG / co-living' };
  const FURN_LABEL = { furnished: 'Furnished', semi: 'Semi-furnished', unfurnished: 'Unfurnished' };
  const BACKUP_LABEL = { full: 'Full power backup', partial: 'Partial backup', none: 'No power backup' };
  const TYPE_COLOR = { society: '#2563eb', builder_floor: '#c2410c', independent: '#15803d', pg: '#9333ea' };

  // ---------- State ----------
  let pins = [];
  const filters = { bhk: new Set(), property_type: new Set(), furnishing: new Set(), min: null, max: null };
  let placing = false;
  let draftLatLng = null;
  let draftMarker = null;

  // ---------- Helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
  const short = (n) => (n >= 100000 ? '₹' + (n / 100000).toFixed(n % 100000 === 0 ? 0 : 1) + 'L' : '₹' + Math.round(n / 1000) + 'k');
  const bhkKey = (b) => Math.min(Number(b), 5);

  function median(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function quantile(arr, q) {
    const s = [...arr].sort((a, b) => a - b);
    const pos = (s.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
  }
  function km(a, b) {
    const R = 6371, toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function nearbyComparable(latlng, bhk, excludeId) {
    return pins
      .filter((p) => p.id !== excludeId && !p.is_outlier && bhkKey(p.bhk) === bhkKey(bhk) && km(latlng, p) <= NEARBY_KM)
      .map((p) => p.rent);
  }
  function timeAgo(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 3200);
  }

  function open(id) { $(id).hidden = false; if (id === 'filterPanel') $('filterBtn').setAttribute('aria-expanded', 'true'); }
  function close(id) {
    $(id).hidden = true;
    if (id === 'filterPanel') $('filterBtn').setAttribute('aria-expanded', 'false');
    if (id === 'formModal') clearDraft();
  }
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-close]');
    if (c) close(c.dataset.close);
  });
  document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) close(m.id); }));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const id of ['formModal', 'aboutModal', 'filterPanel']) if (!$(id).hidden) { close(id); return; }
    if (placing) stopPlacing();
  });

  // ---------- Map ----------
  const map = L.map('map', {
    center: CENTER, zoom: 12, minZoom: 11, maxZoom: 18, zoomControl: false,
    maxBounds: BOUNDS.pad(0.15), maxBoundsViscosity: 0.8,
  });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  // Standard OpenStreetMap tiles: free, no API key. Fine for a small community site
  // (https://operations.osmfoundation.org/policies/tiles/). If traffic grows a lot,
  // switch to MapTiler's free tier or self-hosted tiles.
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  const cluster = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 48,
    spiderfyOnMaxZoom: true,
    iconCreateFunction(c) {
      const n = c.getChildCount();
      const size = n < 10 ? 40 : n < 100 ? 48 : 56;
      return L.divIcon({
        html: `<div class="rent-cluster" style="width:${size}px;height:${size}px"><div><b>${n}</b><br><small>rents</small></div></div>`,
        className: 'rent-cluster-icon', iconSize: [size, size],
      });
    },
  });
  map.addLayer(cluster);

  function pinIcon(p) {
    const cls = ['rent-pin', Store.isMine(p.id) ? 'mine' : '', p.is_outlier ? 'flag' : ''].join(' ');
    const color = TYPE_COLOR[p.property_type] || TYPE_COLOR.society;
    return L.divIcon({
      className: 'rent-icon',
      html: `<span class="${cls}" style="--c:${color}">${short(p.rent)} · ${esc(BHK_LABEL[bhkKey(p.bhk)].replace(' BHK', 'B'))}</span>`,
      iconSize: [0, 0],
    });
  }

  function popupHtml(p) {
    const tags = [
      FURN_LABEL[p.furnishing],
      p.maintenance_included === true ? 'Maintenance incl.' : p.maintenance_included === false ? 'Maintenance extra' : null,
      p.deposit_months != null ? (p.deposit_months === 0 ? 'No deposit' : `${p.deposit_months >= 10 ? '10+' : p.deposit_months} mo deposit`) : null,
      p.power_backup ? BACKUP_LABEL[p.power_backup] : null,
      p.parking != null ? (p.parking === 0 ? 'No parking' : `${p.parking >= 4 ? '4+' : p.parking} car parking`) : null,
      p.tenant_type === 'family' ? 'Family' : p.tenant_type === 'bachelor' ? 'Bachelors' : null,
    ].filter(Boolean);

    const comps = nearbyComparable(p, p.bhk, p.id);
    let compare = '';
    if (comps.length >= 3) {
      const med = median(comps);
      const diff = Math.round(((p.rent - med) / med) * 100);
      const word = Math.abs(diff) < 5 ? 'about the same as' : diff > 0 ? `${diff}% above` : `${Math.abs(diff)}% below`;
      compare = `<div class="pop-compare">${word} the median ${esc(BHK_LABEL[bhkKey(p.bhk)])} within ${NEARBY_KM} km (${inr(med)}, ${comps.length} rents)</div>`;
    }
    const warn = p.is_outlier ? '<div class="pop-warn">Unusual rent for the area — not counted in averages.</div>' : '';
    const mine = Store.isMine(p.id);

    return `
      <div class="pop-rent">${inr(p.rent)} <small>/ month</small></div>
      <div class="pop-meta">${esc(BHK_LABEL[bhkKey(p.bhk)])} · ${esc(TYPE_LABEL[p.property_type] || '')}${p.society ? ' · <strong>' + esc(p.society) + '</strong>' : ''}</div>
      <div class="pop-tags">${tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
      ${p.note ? `<div class="pop-note">“${esc(p.note)}”</div>` : ''}
      ${compare}${warn}
      <div class="pop-actions">
        <span class="muted">Reported ${esc(timeAgo(p.created_at))}${mine ? ' · <strong>your pin</strong>' : ''}</span>
        ${mine
          ? `<button type="button" class="danger" data-act="delete" data-id="${esc(p.id)}">Delete</button>`
          : Store.hasReported(p.id)
            ? '<span class="muted">Reported</span>'
            : `<button type="button" data-act="report" data-id="${esc(p.id)}">Looks fake?</button>`}
      </div>`;
  }

  map.on('popupopen', (e) => {
    const el = e.popup.getElement();
    el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.dataset.id;
      try {
        if (b.dataset.act === 'delete') {
          if (!confirm('Delete your rent pin? This cannot be undone.')) return;
          await Store.remove(id);
          pins = pins.filter((p) => p.id !== id);
          map.closePopup(); render(); toast('Your pin was deleted.');
        } else {
          await Store.report(id);
          map.closePopup(); toast('Thanks — reported. 3 reports hide a pin.');
        }
      } catch (err) { toast(err.message); }
    }));
  });

  // ---------- Filtering + rendering ----------
  function passes(p) {
    if (filters.bhk.size && !filters.bhk.has(String(bhkKey(p.bhk)))) return false;
    if (filters.property_type.size && !filters.property_type.has(p.property_type)) return false;
    if (filters.furnishing.size && !filters.furnishing.has(p.furnishing)) return false;
    if (filters.min != null && p.rent < filters.min) return false;
    if (filters.max != null && p.rent > filters.max) return false;
    return true;
  }

  function render() {
    cluster.clearLayers();
    const markers = pins.filter(passes).map((p) => {
      const m = L.marker([p.lat, p.lng], { icon: pinIcon(p), title: `${inr(p.rent)} ${BHK_LABEL[bhkKey(p.bhk)]}` });
      m.bindPopup(() => popupHtml(p), { maxWidth: 300 });
      m.pinId = p.id;
      return m;
    });
    cluster.addLayers(markers);
    renderStats();
    renderFilterBadge();
    renderSocietyList();
  }

  function renderStats() {
    const b = map.getBounds();
    const inView = pins.filter((p) => passes(p) && b.contains([p.lat, p.lng]));
    const usable = inView.filter((p) => !p.is_outlier);
    $('statsCount').textContent = `${inView.length} ${inView.length === 1 ? 'pin' : 'pins'}`;

    if (!usable.length) {
      $('statsBody').innerHTML = pins.length
        ? '<p class="empty">No rents in this view yet. Zoom out, change filters, or be the first — tap <strong>＋ Add my rent</strong>.</p>'
        : '<p class="empty">The map is empty so far. Every pin helps the next tenant — tap <strong>＋ Add my rent</strong> to add yours.</p>';
      return;
    }
    const groups = {};
    usable.forEach((p) => (groups[bhkKey(p.bhk)] ||= []).push(p.rent));
    const rows = Object.keys(groups).sort((a, b) => a - b).map((k) => {
      const r = groups[k];
      const range = r.length >= 4 ? `<div class="range">${short(quantile(r, 0.25))}–${short(quantile(r, 0.75))} typical</div>` : '';
      return `<tr><td>${esc(BHK_LABEL[k])}</td><td class="num"><strong>${inr(median(r))}</strong>${range}</td><td class="num muted">${r.length}</td></tr>`;
    }).join('');
    $('statsBody').innerHTML = `<table><thead><tr><th>Size</th><th class="num">Median rent</th><th class="num">Pins</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  map.on('moveend', renderStats);

  if (window.matchMedia('(max-width: 720px)').matches) {
    $('stats').classList.add('collapsed');
    $('statsToggle').setAttribute('aria-expanded', 'false');
  }
  $('statsToggle').addEventListener('click', () => {
    const s = $('stats');
    s.classList.toggle('collapsed');
    $('statsToggle').setAttribute('aria-expanded', String(!s.classList.contains('collapsed')));
  });

  function renderFilterBadge() {
    const n = filters.bhk.size + filters.property_type.size + filters.furnishing.size + (filters.min != null) + (filters.max != null);
    $('filterCount').hidden = n === 0;
    $('filterCount').textContent = n;
  }

  function renderSocietyList() {
    const names = [...new Set(pins.map((p) => p.society).filter(Boolean))].sort();
    $('societyList').innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join('');
  }

  // ---------- Filters ----------
  $('filterBtn').addEventListener('click', () => ($('filterPanel').hidden ? open('filterPanel') : close('filterPanel')));
  document.querySelectorAll('[data-filter]').forEach((group) => {
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('button'); if (!btn) return;
      const set = filters[group.dataset.filter];
      const v = btn.dataset.v;
      if (set.has(v)) { set.delete(v); btn.setAttribute('aria-pressed', 'false'); }
      else { set.add(v); btn.setAttribute('aria-pressed', 'true'); }
      render();
    });
    group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
  });
  const numOrNull = (v) => (v === '' || isNaN(+v) ? null : +v);
  $('fMin').addEventListener('input', (e) => { filters.min = numOrNull(e.target.value); render(); });
  $('fMax').addEventListener('input', (e) => { filters.max = numOrNull(e.target.value); render(); });
  $('clearFilters').addEventListener('click', () => {
    filters.bhk.clear(); filters.property_type.clear(); filters.furnishing.clear(); filters.min = filters.max = null;
    $('fMin').value = $('fMax').value = '';
    document.querySelectorAll('[data-filter] button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    render();
  });

  // ---------- Search ----------
  const input = $('searchInput');
  const list = $('searchList');
  let results = [];
  let active = -1;

  function societyPlaces() {
    const by = {};
    pins.forEach((p) => {
      if (!p.society) return;
      const k = p.society.toLowerCase();
      (by[k] ||= { name: p.society, lat: 0, lng: 0, n: 0, kind: 'Society' });
      by[k].lat += p.lat; by[k].lng += p.lng; by[k].n += 1;
    });
    return Object.values(by).map((s) => ({ ...s, lat: s.lat / s.n, lng: s.lng / s.n, sub: `${s.n} rent${s.n > 1 ? 's' : ''}` }));
  }

  function normalize(s) { return s.toLowerCase().replace(/\bsec(tor)?\.?\s*/g, 'sector ').replace(/\s+/g, ' ').trim(); }

  function search(q) {
    const nq = normalize(q);
    if (!nq) return [];
    const all = [...PLACES.map((p) => ({ ...p, sub: p.kind || 'Area' })), ...societyPlaces()];
    const scored = all.map((p) => {
      const n = normalize(p.name);
      let score = -1;
      if (n === nq) score = 0;
      else if (n.startsWith(nq)) score = 1;
      else if (n.includes(nq)) score = 2;
      else if (p.aka && p.aka.some((a) => normalize(a).includes(nq))) score = 3;
      return { p, score };
    }).filter((x) => x.score >= 0);
    // "sector 5" should rank Sector 5 above Sector 50..59
    scored.sort((a, b) => a.score - b.score || a.p.name.length - b.p.name.length || a.p.name.localeCompare(b.p.name, 'en', { numeric: true }));
    return scored.slice(0, 8).map((x) => x.p);
  }

  function showList() {
    if (!results.length) { list.hidden = true; return; }
    list.innerHTML = results.map((r, i) =>
      `<li role="option" data-i="${i}" aria-selected="${i === active}">${esc(r.name)}<span class="sub">${esc(r.sub || '')}</span></li>`).join('');
    list.hidden = false;
  }
  function go(place) {
    map.flyTo([place.lat, place.lng], place.kind === 'Society' ? 17 : 15, { duration: 0.8 });
    input.value = place.name; list.hidden = true; input.blur();
  }
  input.addEventListener('input', () => { results = search(input.value); active = -1; showList(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(active + 1, results.length - 1); showList(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(active - 1, 0); showList(); e.preventDefault(); }
  });
  input.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150));
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) go(results[+li.dataset.i]); });

  $('searchForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (results.length) { go(results[Math.max(active, 0)]); return; }
    const q = input.value.trim();
    if (!q) return;
    // Fallback: OpenStreetMap's free geocoder (fair use: one request per search).
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&bounded=1&viewbox=76.80,28.60,77.20,28.30&q=${encodeURIComponent(q + ', Gurugram')}`;
      const r = await fetch(url, { headers: { Accept: 'application/json' } });
      const j = await r.json();
      if (j[0]) go({ name: q, lat: +j[0].lat, lng: +j[0].lon });
      else toast(`Couldn't find "${q}" in Gurgaon.`);
    } catch { toast('Search is unavailable right now.'); }
  });

  // ---------- Add a rent ----------
  function startPlacing() {
    placing = true;
    document.body.classList.add('placing');
    $('placingHint').hidden = false;
    $('addBtn').hidden = true;
    if (map.getZoom() < 14) toast('Zoom in close to your building, then tap it.');
  }
  function stopPlacing() {
    placing = false;
    document.body.classList.remove('placing');
    $('placingHint').hidden = true;
    $('addBtn').hidden = false;
  }
  function clearDraft() {
    if (draftMarker) { map.removeLayer(draftMarker); draftMarker = null; }
    draftLatLng = null;
  }
  $('addBtn').addEventListener('click', startPlacing);
  $('cancelPlacing').addEventListener('click', stopPlacing);

  map.on('click', (e) => {
    if (!placing) return;
    if (!BOUNDS.contains(e.latlng)) { toast('That spot is outside Gurgaon — this map only covers Gurugram for now.'); return; }
    stopPlacing();
    draftLatLng = e.latlng;
    draftMarker = L.marker(e.latlng, { icon: L.divIcon({ className: 'rent-icon', html: '<div class="new-pin-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(map);
    resetForm();
    open('formModal');
    setTimeout(() => $('iRent').focus(), 50);
  });

  // chip inputs inside the form (single-select, click again to unselect)
  const formVals = {};
  document.querySelectorAll('[data-input]').forEach((group) => {
    group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('button'); if (!btn) return;
      const key = group.dataset.input;
      const already = btn.getAttribute('aria-pressed') === 'true';
      group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      if (already) delete formVals[key];
      else { formVals[key] = btn.dataset.v; btn.setAttribute('aria-pressed', 'true'); }
      if (key === 'property_type') $('societyField').hidden = formVals.property_type === 'independent';
      if (key === 'bhk') updateRentHint();
    });
  });

  function resetForm() {
    $('pinForm').reset();
    Object.keys(formVals).forEach((k) => delete formVals[k]);
    document.querySelectorAll('[data-input] button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    $('societyField').hidden = false;
    $('formError').hidden = true;
    $('rentHint').textContent = ''; $('rentHint').className = 'hint';
    document.querySelector('details.more').open = false;
  }

  function updateRentHint() {
    const hint = $('rentHint');
    hint.className = 'hint'; hint.textContent = '';
    if (!draftLatLng || formVals.bhk == null) return;
    const comps = nearbyComparable(draftLatLng, +formVals.bhk);
    if (comps.length >= 3) {
      hint.textContent = `Nearby ${BHK_LABEL[bhkKey(formVals.bhk)]}s (within ${NEARBY_KM} km) go for a median of ${inr(median(comps))}.`;
    }
    const rent = +$('iRent').value;
    if (rent && comps.length >= 5) {
      const med = median(comps);
      if (rent > med * 2 || rent < med * 0.5) {
        hint.className = 'hint warn';
        hint.textContent = `That's ${rent > med ? 'more than double' : 'less than half'} the nearby median (${inr(med)}). Typo?`;
      }
    }
  }
  $('iRent').addEventListener('input', updateRentHint);

  $('pinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('formError');
    const rent = Math.round(+$('iRent').value);
    const problems = [];
    if (formVals.bhk == null) problems.push('bedrooms');
    if (!rent || rent < 1000 || rent > 1000000) problems.push('a monthly rent between ₹1,000 and ₹10,00,000');
    if (!formVals.property_type) problems.push('property type');
    if (!formVals.furnishing) problems.push('furnishing');
    if (problems.length) { err.textContent = 'Please add ' + problems.join(', ') + '.'; err.hidden = false; return; }
    if (!draftLatLng) { err.textContent = 'Pick a spot on the map first.'; err.hidden = false; return; }

    // Outlier check against nearby rents of the same size.
    let isOutlier = false;
    const comps = nearbyComparable(draftLatLng, +formVals.bhk);
    if (comps.length >= 5) {
      const med = median(comps);
      if (rent > med * 2 || rent < med * 0.5) {
        const ok = confirm(`${inr(rent)} is ${rent > med ? 'more than double' : 'less than half'} the median nearby (${inr(med)}).\n\nIf it's correct, press OK — it will be shown but kept out of averages.`);
        if (!ok) return;
        isOutlier = true;
      }
    }

    const pin = {
      lat: draftLatLng.lat, lng: draftLatLng.lng,
      bhk: +formVals.bhk, rent,
      property_type: formVals.property_type, furnishing: formVals.furnishing,
      society: formVals.property_type === 'independent' ? null : ($('iSociety').value.trim() || null),
      maintenance_included: formVals.maintenance_included == null ? null : formVals.maintenance_included === 'true',
      deposit_months: $('iDeposit').value === '' ? null : +$('iDeposit').value,
      power_backup: formVals.power_backup || null,
      parking: formVals.parking == null ? null : +formVals.parking,
      tenant_type: formVals.tenant_type || null,
      note: $('iNote').value.trim() || null,
      is_outlier: isOutlier,
    };

    const btn = $('submitBtn');
    btn.disabled = true; btn.textContent = 'Pinning…';
    try {
      const saved = await Store.add(pin);
      pins.unshift(saved);
      close('formModal');
      render();
      toast('Pinned! Thank you — this helps the next tenant negotiate.');
    } catch (ex) {
      err.textContent = ex.message || 'Something went wrong. Please try again.'; err.hidden = false;
    } finally {
      btn.disabled = false; btn.textContent = 'Pin my rent';
    }
  });

  // ---------- About ----------
  $('aboutBtn').addEventListener('click', () => open('aboutModal'));
  if (!localStorage.getItem('gr_seen_about')) {
    open('aboutModal');
    localStorage.setItem('gr_seen_about', '1');
  }

  // ---------- Boot ----------
  $('demoBanner').hidden = Store.live;
  (async function load() {
    try {
      pins = await Store.list();
    } catch (ex) {
      toast(ex.message);
    }
    render();
    window.GR_DEBUG = { map, get pins() { return pins; } };
  })();
})();
