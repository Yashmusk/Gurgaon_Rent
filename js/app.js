(function () {
  'use strict';

  const Store = window.GR_STORE;
  const PLACES = window.GR_PLACES || [];

  // ---------- Constants ----------
  const CENTER = [28.4595, 77.0266];
  const BOUNDS = L.latLngBounds([28.30, 76.80], [28.60, 77.20]); // matches the DB check
  const NEARBY_KM = 2;   // for rent comparisons
  const MATCH_KM = 3;    // for listing <-> seeker matches
  const KIND_OF = { rents: 'rent', listings: 'listing', seekers: 'seeker' };
  const MODE_OF = { rent: 'rents', listing: 'listings', seeker: 'seekers' };

  const BHK_LABEL = { 0: '1RK', 1: '1 BHK', 2: '2 BHK', 3: '3 BHK', 4: '4 BHK', 5: '5+ BHK' };
  const BHK_SHORT = { 0: '1RK', 1: '1B', 2: '2B', 3: '3B', 4: '4B', 5: '5B+' };
  const TYPE_LABEL = { society: 'Society flat', builder_floor: 'Builder floor', independent: 'Independent house', pg: 'PG / co-living' };
  const FURN_LABEL = { furnished: 'Furnished', semi: 'Semi-furnished', unfurnished: 'Unfurnished' };
  const BACKUP_LABEL = { full: 'Full power backup', partial: 'Partial backup', none: 'No power backup' };
  const LT_LABEL = { whole: 'Whole flat', room: 'Room in a flat', pg: 'PG bed' };
  const LT_SHORT = { whole: 'Whole flats', room: 'Rooms', pg: 'PG beds', partner: '👥 Want a flatmate' };
  const SEEK_LABEL = { whole: 'a whole flat', room: 'a room in a shared flat', pg: 'a PG' };
  const WHEN_LABEL = { asap: 'Available now', next_month: 'From next month', flexible: 'Flexible dates' };
  const MOVE_LABEL = { asap: 'Moving right away', next_month: 'Moving next month', flexible: 'Flexible move-in' };
  const TYPE_COLOR = { society: '#2563eb', builder_floor: '#c2410c', independent: '#15803d', pg: '#9333ea' };
  const LT_COLOR = { whole: '#047857', room: '#0e7490', pg: '#7e22ce' };
  const SEEKER_COLOR = '#334155';
  const PARTNER_COLOR = '#be185d';

  // ---------- State ----------
  const data = { rent: [], listing: [], seeker: [] };
  let mode = 'rents';
  const filters = { listing_type: new Set(), bhk: new Set(), property_type: new Set(), furnishing: new Set(), open_to: new Set(), partner: new Set(), min: null, max: null };
  let placingKind = null;
  let draftLatLng = null;
  let draftMarker = null;
  const markerById = new Map();

  // ---------- Helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
  const short = (n) => (n >= 100000 ? '₹' + (n / 100000).toFixed(n % 100000 === 0 ? 0 : 1) + 'L' : '₹' + Math.round(n / 1000) + 'k');
  const bhkKey = (b) => Math.min(Number(b), 5);
  const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const writeJSON = (k, v) => localStorage.setItem(k, JSON.stringify(v));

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
  const fmtKm = (d) => (d < 1 ? `${Math.max(100, Math.round(d * 10) * 100)} m` : `${d.toFixed(1)} km`);
  function nearbyRents(latlng, bhk, excludeId) {
    return data.rent
      .filter((p) => p.id !== excludeId && !p.is_outlier && bhkKey(p.bhk) === bhkKey(bhk) && km(latlng, p) <= NEARBY_KM)
      .map((p) => p.rent);
  }
  function monthYear(iso) { return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); }
  function daysLeft(iso) { return Math.max(0, Math.ceil((new Date(iso) - Date.now()) / 864e5)); }

  function normPhone(v) {
    let d = String(v || '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
    return d;
  }
  const validPhone = (d) => /^[6-9]\d{9}$/.test(d);
  const prettyPhone = (d) => `+91 ${d.slice(0, 5)} ${d.slice(5)}`;
  function me() { return readJSON('gr_me', {}); }
  function rememberMe(name, phone) { writeJSON('gr_me', { name, phone }); }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 3500);
  }

  const FORM_MODALS = { rentModal: 'rentForm', listingModal: 'listingForm', seekerModal: 'seekerForm' };
  function open(id) { $(id).hidden = false; if (id === 'filterPanel') $('filterBtn').setAttribute('aria-expanded', 'true'); }
  function close(id) {
    $(id).hidden = true;
    if (id === 'filterPanel') $('filterBtn').setAttribute('aria-expanded', 'false');
    if (FORM_MODALS[id]) clearDraft();
  }
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-close]');
    if (c) close(c.dataset.close);
  });
  document.querySelectorAll('.modal').forEach((m) => m.addEventListener('mousedown', (e) => { if (e.target === m) close(m.id); }));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const openModal = [...document.querySelectorAll('.modal')].reverse().find((m) => !m.hidden);
    if (openModal) { close(openModal.id); return; }
    if (!$('filterPanel').hidden) { close('filterPanel'); return; }
    if (placingKind) stopPlacing();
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
  const streetLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);

  const CLUSTER_WORD = { rents: 'rents', listings: 'to-let', seekers: 'looking' };
  const cluster = L.markerClusterGroup({
    showCoverageOnHover: false,
    maxClusterRadius: 48,
    spiderfyOnMaxZoom: true,
    iconCreateFunction(c) {
      const n = c.getChildCount();
      const size = n < 10 ? 42 : n < 100 ? 50 : 58;
      return L.divIcon({
        html: `<div class="rent-cluster c-${mode}" style="width:${size}px;height:${size}px"><div><b>${n}</b><br><small>${CLUSTER_WORD[mode]}</small></div></div>`,
        className: 'rent-cluster-icon', iconSize: [size, size],
      });
    },
  });
  map.addLayer(cluster);

  function pinIcon(kind, p) {
    const mine = Store.isMine(kind, p.id) ? ' mine' : '';
    let html;
    if (kind === 'rent') {
      html = `<span class="rent-pin${mine}${p.is_outlier ? ' flag' : ''}" style="--c:${TYPE_COLOR[p.property_type] || TYPE_COLOR.society}">${short(p.rent)} · ${BHK_SHORT[bhkKey(p.bhk)]}</span>`;
    } else if (kind === 'listing') {
      const what = p.listing_type === 'whole' ? BHK_SHORT[bhkKey(p.bhk)] : p.listing_type === 'room' ? 'Room' : 'PG';
      html = `<span class="rent-pin pin-listing${mine}" style="--c:${LT_COLOR[p.listing_type]}">🏠 ${short(p.rent)} · ${what}</span>`;
    } else {
      const what = p.looking_for === 'whole' ? (p.bhk == null ? 'flat' : BHK_SHORT[bhkKey(p.bhk)]) : p.looking_for === 'room' ? 'room' : 'PG';
      html = p.wants_partner
        ? `<span class="rent-pin pin-seeker pin-partner${mine}" style="--c:${PARTNER_COLOR}">👥 flatmate ≤${short(p.budget)}</span>`
        : `<span class="rent-pin pin-seeker${mine}" style="--c:${SEEKER_COLOR}">🔍 ${what} ≤${short(p.budget)}</span>`;
    }
    // Community flag: "1 report" / "2 reports" badge above the pin (3 hides it).
    if (p.reports > 0) html = html.replace(/<\/span>$/, `<b class="flag-badge">${p.reports} report${p.reports > 1 ? 's' : ''}</b></span>`);
    return L.divIcon({ className: 'rent-icon', html, iconSize: [0, 0] });
  }

  // ---------- Popups ----------
  function tagList(tags) { return `<div class="pop-tags">${tags.filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join('')}</div>`; }
  function flagNote(p) {
    if (!(p.reports > 0)) return '';
    return `<div class="pop-flag">⚑ Flagged by ${p.reports} ${p.reports > 1 ? 'people' : 'person'} as possibly fake or wrong — be careful.</div>`;
  }
  const STATIONS = (window.GR_METRO && window.GR_METRO.stations) || [];
  function metroTag(p) {
    let best = null, bd = Infinity;
    for (const s of STATIONS) { const d = km(p, s); if (d < bd) { bd = d; best = s; } }
    return best && bd <= 2 ? `🚇 ${fmtKm(bd)} to ${best.name}` : null;
  }

  function rentPopup(p) {
    const tags = [
      FURN_LABEL[p.furnishing],
      p.maintenance_included === true ? 'Maintenance incl.' : p.maintenance_included === false ? 'Maintenance extra' : null,
      p.deposit_months != null ? (p.deposit_months === 0 ? 'No deposit' : `${p.deposit_months >= 10 ? '10+' : p.deposit_months} mo deposit`) : null,
      p.power_backup ? BACKUP_LABEL[p.power_backup] : null,
      p.parking != null ? (p.parking === 0 ? 'No parking' : `${p.parking >= 4 ? '4+' : p.parking} car parking`) : null,
      p.tenant_type === 'family' ? 'Family' : p.tenant_type === 'bachelor' ? 'Bachelors' : null,
      metroTag(p),
    ];
    const comps = nearbyRents(p, p.bhk, p.id);
    let compare = '';
    if (comps.length >= 3) {
      const med = median(comps);
      const diff = Math.round(((p.rent - med) / med) * 100);
      const word = Math.abs(diff) < 5 ? 'About the same as' : diff > 0 ? `${diff}% above` : `${Math.abs(diff)}% below`;
      compare = `<div class="pop-compare">${word} the median ${esc(BHK_LABEL[bhkKey(p.bhk)])} within ${NEARBY_KM} km (${inr(med)}, ${comps.length} rents)</div>`;
    }
    const mine = Store.isMine('rent', p.id);
    return `
      <div class="pop-kind">Rent paid by a tenant</div>
      <div class="pop-rent">${inr(p.rent)} <small>/ month</small></div>
      <div class="pop-meta">${esc(BHK_LABEL[bhkKey(p.bhk)])} · ${esc(TYPE_LABEL[p.property_type] || '')}${p.society ? ' · <strong>' + esc(p.society) + '</strong>' : ''}</div>
      ${tagList(tags)}
      ${p.note ? `<div class="pop-note">“${esc(p.note)}”</div>` : ''}
      ${compare}
      ${p.is_outlier ? '<div class="pop-warn">Unusual rent for the area — not counted in averages.</div>' : ''}
      ${flagNote(p)}
      ${footer('rent', p, mine, `Reported ${monthYear(p.created_at)}`)}`;
  }

  function listingPopup(p) {
    const lt = p.listing_type;
    const tags = [
      FURN_LABEL[p.furnishing],
      WHEN_LABEL[p.available_from],
      p.deposit_months != null ? (p.deposit_months === 0 ? 'No deposit' : `${p.deposit_months >= 10 ? '10+' : p.deposit_months} mo deposit`) : null,
      lt === 'whole' && p.tenant_pref === 'family' ? 'Families only' : null,
      lt === 'whole' && p.tenant_pref === 'bachelors' ? 'Bachelors welcome' : null,
      lt === 'whole' && p.tenant_pref === 'any' ? 'Families & bachelors' : null,
      lt !== 'whole' && p.gender_pref === 'male' ? 'Men only' : null,
      lt !== 'whole' && p.gender_pref === 'female' ? 'Women only' : null,
      lt !== 'whole' && p.food_pref === 'veg' ? 'Veg only' : null,
      lt !== 'whole' && p.smoking_ok === false ? 'No smoking' : null,
      p.parking != null ? (p.parking === 0 ? 'No parking' : `${p.parking >= 4 ? '4+' : p.parking} car parking`) : null,
      p.power_backup ? BACKUP_LABEL[p.power_backup] : null,
      p.maintenance_included === true ? 'Maintenance incl.' : p.maintenance_included === false ? 'Maintenance extra' : null,
      metroTag(p),
    ];
    let compare = '';
    if (lt === 'whole') {
      const comps = nearbyRents(p, p.bhk);
      if (comps.length >= 3) {
        const med = median(comps);
        const diff = Math.round(((p.rent - med) / med) * 100);
        const word = Math.abs(diff) < 5 ? 'About the same as' : diff > 0 ? `${diff}% more than` : `${Math.abs(diff)}% less than`;
        compare = `<div class="pop-compare">${word} what tenants nearby pay for a ${esc(BHK_LABEL[bhkKey(p.bhk)])} (median ${inr(med)}, ${comps.length} rents)</div>`;
      }
    }
    const mine = Store.isMine('listing', p.id);
    const size = lt === 'pg' ? '' : `${BHK_LABEL[bhkKey(p.bhk)]} · `;
    return `
      <div class="pop-kind k-listing">${esc(LT_LABEL[lt])} · to-let</div>
      <div class="pop-rent">${inr(p.rent)} <small>/ month${lt === 'room' ? ' per room' : lt === 'pg' ? ' per bed' : ''}</small></div>
      <div class="pop-meta">${esc(size)}${esc(TYPE_LABEL[p.property_type] || '')}${p.society ? ' · <strong>' + esc(p.society) + '</strong>' : ''}</div>
      ${tagList(tags)}
      ${p.description ? `<div class="pop-note">${esc(p.description)}</div>` : ''}
      ${compare}
      ${flagNote(p)}
      ${mine ? '' : `<div class="pop-cta"><button type="button" class="btn btn-primary small" data-act="contact" data-kind="listing" data-id="${esc(p.id)}">Contact owner</button><button type="button" class="btn btn-ghost small" data-act="share" data-kind="listing" data-id="${esc(p.id)}">Share</button></div>`}
      ${footer('listing', p, mine, `Posted ${monthYear(p.created_at)}${mine ? ` · ${daysLeft(p.expires_at)} days left` : ''}`)}`;
  }

  function seekerPopup(p) {
    if (p.wants_partner) return partnerPopup(p);
    const lf = p.looking_for;
    const tags = [
      MOVE_LABEL[p.move_in],
      lf === 'whole' && p.tenant_type === 'family' ? 'Family' : null,
      lf === 'whole' && p.tenant_type === 'bachelors' ? 'Bachelor(s)' : null,
      lf !== 'whole' && p.gender === 'male' ? 'Man' : null,
      lf !== 'whole' && p.gender === 'female' ? 'Woman' : null,
      lf !== 'whole' && p.food === 'veg' ? 'Vegetarian' : null,
      lf !== 'whole' && p.smoker === false ? 'Non-smoker' : null,
      lf !== 'whole' && p.smoker === true ? 'Smoker' : null,
      p.needs_parking ? 'Needs parking' : null,
    ];
    const size = lf === 'whole' ? (p.bhk == null ? 'any size' : BHK_LABEL[bhkKey(p.bhk)] + (bhkKey(p.bhk) >= 4 ? '+' : '')) : '';
    const mine = Store.isMine('seeker', p.id);
    return `
      <div class="pop-kind k-seeker">Looking for ${esc(SEEK_LABEL[lf])}${size ? ' · ' + esc(size) : ''}</div>
      <div class="pop-rent">up to ${inr(p.budget)} <small>/ month</small></div>
      <div class="pop-meta">within ~${MATCH_KM} km of this spot</div>
      ${tagList(tags)}
      ${p.about ? `<div class="pop-note">${esc(p.about)}</div>` : ''}
      ${flagNote(p)}
      ${mine ? `<div class="pop-cta"><button type="button" class="btn btn-primary small" data-act="matches" data-kind="seeker" data-id="${esc(p.id)}">See matching flats</button></div>`
             : `<div class="pop-cta"><button type="button" class="btn btn-primary small" data-act="contact" data-kind="seeker" data-id="${esc(p.id)}">I have a place — contact</button></div>`}
      ${footer('seeker', p, mine, `Posted ${monthYear(p.created_at)}${mine ? ` · ${daysLeft(p.expires_at)} days left` : ''}`)}`;
  }

  function partnerPopup(p) {
    const tags = [
      MOVE_LABEL[p.move_in],
      p.gender === 'male' ? 'Man' : p.gender === 'female' ? 'Woman' : p.gender === 'other' ? 'Other' : null,
      p.food === 'veg' ? 'Vegetarian' : p.food === 'nonveg' ? 'Eats non-veg' : null,
      p.smoker === false ? 'Non-smoker' : p.smoker === true ? 'Smoker' : null,
      p.needs_parking ? 'Needs parking' : null,
      metroTag(p),
    ];
    const size = p.bhk == null ? '' : `for a ${BHK_LABEL[bhkKey(p.bhk)]}${bhkKey(p.bhk) >= 4 ? '+' : ''}`;
    const mine = Store.isMine('seeker', p.id);
    return `
      <div class="pop-kind k-partner">👥 Wants a flatmate to rent together</div>
      <div class="pop-rent">up to ${inr(p.budget)} <small>/ month (their share)</small></div>
      <div class="pop-meta">${size ? esc(size) + ' · ' : ''}around this spot (~${MATCH_KM} km)</div>
      ${tagList(tags)}
      ${p.about ? `<div class="pop-note">${esc(p.about)}</div>` : ''}
      ${flagNote(p)}
      ${mine ? `<div class="pop-cta"><button type="button" class="btn btn-primary small" data-act="matches" data-kind="seeker" data-id="${esc(p.id)}">Find flatmates & places</button></div>`
             : `<div class="pop-cta"><button type="button" class="btn btn-primary small" data-act="contact" data-kind="seeker" data-id="${esc(p.id)}">Team up — contact</button></div>`}
      ${footer('seeker', p, mine, `Posted ${monthYear(p.created_at)}${mine ? ` · ${daysLeft(p.expires_at)} days left` : ''}`)}`;
  }

  function footer(kind, p, mine, when) {
    let actions;
    if (mine) {
      actions = (kind === 'listing'
        ? `<button type="button" data-act="matches" data-kind="listing" data-id="${esc(p.id)}">People looking</button><button type="button" data-act="rented" data-kind="listing" data-id="${esc(p.id)}">Mark rented</button>`
        : '') + `<button type="button" class="danger" data-act="delete" data-kind="${kind}" data-id="${esc(p.id)}">Delete</button>`;
    } else if (Store.hasReported(kind, p.id)) {
      actions = '<span class="muted">Reported</span>';
    } else {
      actions = `<button type="button" data-act="report" data-kind="${kind}" data-id="${esc(p.id)}">${kind === 'rent' ? 'Looks fake?' : 'Report'}</button>`;
    }
    return `<div class="pop-actions"><span class="muted">${esc(when)}${mine ? ' · <strong>yours</strong>' : ''}</span><span class="pop-btns">${actions}</span></div>`;
  }

  const POPUP = { rent: rentPopup, listing: listingPopup, seeker: seekerPopup };

  map.on('popupopen', (e) => {
    e.popup.getElement().querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => onAction(b.dataset.act, b.dataset.kind, b.dataset.id)));
  });

  async function onAction(act, kind, id) {
    const item = data[kind].find((x) => x.id === id);
    try {
      if (act === 'contact') return openContact(kind, id);
      if (act === 'share') return share(kind, id);
      if (act === 'matches') { map.closePopup(); return showMatchesFor(kind, item); }
      if (act === 'delete') {
        if (!confirm('Delete this post? This cannot be undone.')) return;
        await Store.remove(kind, id);
        data[kind] = data[kind].filter((p) => p.id !== id);
        map.closePopup(); $('resultsModal').hidden || showMyPosts(); render(); toast('Deleted.');
      } else if (act === 'rented') {
        if (!confirm('Mark as rented? It will be removed from the map.')) return;
        await Store.markRented(id);
        data.listing = data.listing.filter((p) => p.id !== id);
        map.closePopup(); $('resultsModal').hidden || showMyPosts(); render(); toast('Congratulations! Marked as rented.');
      } else if (act === 'report') {
        await Store.report(kind, id);
        if (item) item.reports = (item.reports || 0) + 1;
        if (item && item.reports >= 3) data[kind] = data[kind].filter((p) => p.id !== id);
        map.closePopup(); render();
        toast(item && item.reports >= 3 ? 'Thanks — reported. That was the 3rd report, so it is now hidden.' : 'Thanks — reported. 3 reports hide a post.');
      } else if (act === 'view') {
        $('resultsModal').hidden = true;
        focusItem(kind, id);
      }
    } catch (err) { toast(err.message); }
  }

  // ---------- Filtering ----------
  function passes(kind, p) {
    const f = filters;
    if (kind === 'rent') {
      if (f.bhk.size && !f.bhk.has(String(bhkKey(p.bhk)))) return false;
      if (f.property_type.size && !f.property_type.has(p.property_type)) return false;
      if (f.furnishing.size && !f.furnishing.has(p.furnishing)) return false;
      if (f.min != null && p.rent < f.min) return false;
      if (f.max != null && p.rent > f.max) return false;
      return true;
    }
    if (kind === 'listing') {
      if (f.listing_type.size && !f.listing_type.has(p.listing_type)) return false;
      if (f.bhk.size && p.listing_type !== 'pg' && !f.bhk.has(String(bhkKey(p.bhk)))) return false;
      if (f.property_type.size && !f.property_type.has(p.property_type)) return false;
      if (f.furnishing.size && !f.furnishing.has(p.furnishing)) return false;
      if (f.open_to.size) {
        const whole = p.listing_type === 'whole';
        const ok = [...f.open_to].some((o) =>
          (o === 'family' && whole && p.tenant_pref !== 'bachelors') ||
          (o === 'bachelors' && (!whole || p.tenant_pref !== 'family')) ||
          (o === 'female' && (whole || p.gender_pref !== 'male')) ||
          (o === 'male' && (whole || p.gender_pref !== 'female')));
        if (!ok) return false;
      }
      if (f.min != null && p.rent < f.min) return false;
      if (f.max != null && p.rent > f.max) return false;
      return true;
    }
    if (f.partner.size && !p.wants_partner) return false;
    if (f.listing_type.size && !f.listing_type.has(p.looking_for)) return false;
    if (f.bhk.size && p.bhk != null && !f.bhk.has(String(bhkKey(p.bhk)))) return false;
    if (f.min != null && p.budget < f.min) return false;
    if (f.max != null && p.budget > f.max) return false;
    return true;
  }

  // ---------- Rendering ----------
  function render() {
    const kind = KIND_OF[mode];
    cluster.clearLayers();
    markerById.clear();
    const markers = data[kind].filter((p) => passes(kind, p)).map((p) => {
      const m = L.marker([p.lat, p.lng], { icon: pinIcon(kind, p) });
      // keep popups clear of the top bar / mode tabs and the bottom buttons
      m.bindPopup(() => POPUP[kind](p), { maxWidth: 310, minWidth: 240, autoPanPaddingTopLeft: L.point(12, 150), autoPanPaddingBottomRight: L.point(12, 90) });
      markerById.set(p.id, m);
      return m;
    });
    cluster.addLayers(markers);
    $('countListings').textContent = data.listing.length ? data.listing.length : '';
    $('countSeekers').textContent = data.seeker.length ? data.seeker.length : '';
    renderStats();
    renderLegend();
    renderFilterBadge();
    renderSocietyList();
  }

  function renderStats() {
    const kind = KIND_OF[mode];
    const b = map.getBounds();
    const inView = data[kind].filter((p) => passes(kind, p) && b.contains([p.lat, p.lng]));
    const body = $('statsBody');
    const title = { rents: 'Rents in this view', listings: 'To-let in this view', seekers: 'People looking here' }[mode];
    $('statsTitle').textContent = title;
    $('statsCount').textContent = inView.length;

    if (mode === 'rents') {
      const usable = inView.filter((p) => !p.is_outlier);
      if (!usable.length) {
        body.innerHTML = data.rent.length
          ? '<p class="empty">No rents in this view yet. Zoom out, change filters, or add yours with <strong>＋ Add</strong>.</p>'
          : '<p class="empty">The map is empty so far. Every rent helps the next tenant — tap <strong>＋ Add</strong> to share yours.</p>';
        return;
      }
      const groups = {};
      usable.forEach((p) => (groups[bhkKey(p.bhk)] ||= []).push(p.rent));
      body.innerHTML = table(['Size', 'Median rent', 'Pins'], Object.keys(groups).sort((a, b) => a - b).map((k) => {
        const r = groups[k];
        const range = r.length >= 4 ? `<div class="range">${short(quantile(r, 0.25))}–${short(quantile(r, 0.75))} typical</div>` : '';
        return [esc(BHK_LABEL[k]), `<strong>${inr(median(r))}</strong>${range}`, r.length];
      }));
      return;
    }

    const typeKey = mode === 'listings' ? 'listing_type' : 'looking_for';
    const priceKey = mode === 'listings' ? 'rent' : 'budget';
    if (!inView.length) {
      body.innerHTML = mode === 'listings'
        ? '<p class="empty">No places listed in this view yet. Own one? Tap <strong>＋ Add</strong> to list it free. Looking? Post what you need so owners can find you.</p>'
        : '<p class="empty">Nobody is looking here yet. Tap <strong>＋ Add</strong> to post what you need — owners nearby can contact you.</p>';
      return;
    }
    const groups = {};
    inView.forEach((p) => (groups[mode === 'seekers' && p.wants_partner ? 'partner' : p[typeKey]] ||= []).push(p[priceKey]));
    body.innerHTML = table(['', mode === 'listings' ? 'Median rent' : 'Median budget', 'Posts'],
      ['whole', 'room', 'pg', 'partner'].filter((t) => groups[t]).map((t) => [esc(LT_SHORT[t]), `<strong>${inr(median(groups[t]))}</strong>`, groups[t].length]));
  }
  function table(head, rows) {
    return `<table><thead><tr>${head.map((h, i) => `<th${i ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${
      rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  map.on('moveend', renderStats);

  function renderLegend() {
    const items = mode === 'rents'
      ? Object.entries({ society: 'Society', builder_floor: 'Builder floor', independent: 'House', pg: 'PG' }).map(([k, v]) => [TYPE_COLOR[k], v])
      : mode === 'listings'
        ? Object.entries({ whole: 'Whole flat', room: 'Room', pg: 'PG bed' }).map(([k, v]) => [LT_COLOR[k], v])
        : [[SEEKER_COLOR, 'Looking for a place'], [PARTNER_COLOR, 'Wants a flatmate to rent with']];
    $('legend').innerHTML = items.map(([c, v]) => `<span><i class="dot" style="background:${c}"></i>${esc(v)}</span>`).join('') +
      '<span><b class="flag-badge static">1 report</b>flagged by others</span>';
  }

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
    const visible = (key) => {
      const el = document.querySelector(`[data-filter="${key}"]`).closest('.field');
      return !el.dataset.modes || el.dataset.modes.split(' ').includes(mode);
    };
    let n = 0;
    for (const k of ['listing_type', 'bhk', 'property_type', 'furnishing', 'open_to', 'partner']) if (visible(k)) n += filters[k].size;
    n += (filters.min != null) + (filters.max != null);
    $('filterCount').hidden = n === 0;
    $('filterCount').textContent = n;
  }

  function renderSocietyList() {
    const names = [...new Set([...data.rent, ...data.listing].map((p) => p.society).filter(Boolean))].sort();
    $('societyList').innerHTML = names.map((n) => `<option value="${esc(n)}"></option>`).join('');
  }

  // ---------- Modes ----------
  function setMode(m) {
    mode = m;
    document.body.dataset.mode = m;
    document.querySelectorAll('.modes [data-mode]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mode === m)));
    document.querySelectorAll('#filterPanel [data-modes]').forEach((f) => (f.hidden = !f.dataset.modes.split(' ').includes(m)));
    $('rentFilterLabel').textContent = m === 'seekers' ? 'Budget (₹/month)' : 'Rent (₹/month)';
    map.closePopup();
    render();
  }
  document.querySelectorAll('.modes [data-mode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // ---------- Filters ----------
  $('filterBtn').addEventListener('click', () => ($('filterPanel').hidden ? open('filterPanel') : close('filterPanel')));
  document.querySelectorAll('[data-filter]').forEach((group) => {
    group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('button'); if (!btn) return;
      const set = filters[group.dataset.filter];
      const v = btn.dataset.v;
      if (set.has(v)) { set.delete(v); btn.setAttribute('aria-pressed', 'false'); }
      else { set.add(v); btn.setAttribute('aria-pressed', 'true'); }
      render();
    });
  });
  const numOrNull = (v) => (v === '' || isNaN(+v) ? null : +v);
  $('fMin').addEventListener('input', (e) => { filters.min = numOrNull(e.target.value); render(); });
  $('fMax').addEventListener('input', (e) => { filters.max = numOrNull(e.target.value); render(); });
  $('clearFilters').addEventListener('click', () => {
    for (const k of ['listing_type', 'bhk', 'property_type', 'furnishing', 'open_to', 'partner']) filters[k].clear();
    filters.min = filters.max = null;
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
    [...data.rent, ...data.listing].forEach((p) => {
      if (!p.society) return;
      const k = p.society.toLowerCase();
      (by[k] ||= { name: p.society, lat: 0, lng: 0, n: 0, kind: 'Society' });
      by[k].lat += p.lat; by[k].lng += p.lng; by[k].n += 1;
    });
    return Object.values(by).map((s) => ({ ...s, lat: s.lat / s.n, lng: s.lng / s.n, sub: `Society · ${s.n} post${s.n > 1 ? 's' : ''}` }));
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
    try { // fallback: OpenStreetMap's free geocoder (fair use: one request per search)
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&bounded=1&viewbox=76.80,28.60,77.20,28.30&q=${encodeURIComponent(q + ', Gurugram')}`;
      const j = await (await fetch(url, { headers: { Accept: 'application/json' } })).json();
      if (j[0]) go({ name: q, lat: +j[0].lat, lng: +j[0].lon });
      else toast(`Couldn't find "${q}" in Gurgaon.`);
    } catch { toast('Search is unavailable right now.'); }
  });

  // ---------- Forms (chips, conditional fields) ----------
  const vals = { rentForm: {}, listingForm: {}, seekerForm: {} };

  document.querySelectorAll('.deposit-select').forEach((s) => {
    s.innerHTML = '<option value="">—</option><option value="0">None</option>' +
      [1, 2, 3, 4, 5, 6].map((n) => `<option value="${n}">${n} month${n > 1 ? 's' : ''}</option>`).join('') +
      '<option value="10">10+ months</option>';
  });

  function matchesCond(form, cond) {
    if (cond.includes(';')) return cond.split(';').some((c) => matchesCond(form, c));
    const [key, vs] = cond.split('=');
    return vs.split(',').includes(String(vals[form.id][key]));
  }
  function applyConditions(form) {
    form.querySelectorAll('[data-show-when]').forEach((el) => (el.hidden = !matchesCond(form, el.dataset.showWhen)));
    form.querySelectorAll('[data-hide-when]').forEach((el) => (el.hidden = matchesCond(form, el.dataset.hideWhen)));
    form.querySelectorAll('[data-label-when]').forEach((el) => {
      const parts = el.dataset.labelWhen.split('|');
      const fallback = parts.pop();
      const hit = parts.find((p) => matchesCond(form, p.slice(0, p.indexOf(':'))));
      el.textContent = hit ? hit.slice(hit.indexOf(':') + 1) : fallback;
    });
  }

  document.querySelectorAll('form [data-input]').forEach((group) => {
    const form = group.closest('form');
    group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    group.addEventListener('click', (e) => {
      const btn = e.target.closest('button'); if (!btn) return;
      const key = group.dataset.input;
      const already = btn.getAttribute('aria-pressed') === 'true';
      group.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      if (already) delete vals[form.id][key];
      else { vals[form.id][key] = btn.dataset.v; btn.setAttribute('aria-pressed', 'true'); }
      applyConditions(form);
      if (form.id === 'rentForm') updateRentHint();
      if (form.id === 'seekerForm') updateBudgetHint();
    });
  });

  function resetForm(form) {
    form.reset();
    vals[form.id] = {};
    form.querySelectorAll('[data-input] button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    form.querySelectorAll('.form-error').forEach((e) => (e.hidden = true));
    form.querySelectorAll('.hint').forEach((h) => { h.textContent = ''; h.className = 'hint'; });
    form.querySelectorAll('details.more').forEach((d) => (d.open = false));
    const m = me();
    form.querySelectorAll('input[autocomplete="name"]').forEach((i) => (i.value = m.name || ''));
    form.querySelectorAll('input[autocomplete="tel"]').forEach((i) => (i.value = m.phone || ''));
    applyConditions(form);
  }
  function pick(form, key) { return vals[form][key]; }
  const bool = (v) => (v == null ? null : v === 'true');
  const int = (v) => (v == null || v === '' ? null : +v);
  function formError(form, msg) { const e = $(form).querySelector('.form-error'); e.textContent = msg; e.hidden = !msg; }

  // ---------- Placing a new post ----------
  const PLACE_TEXT = { rent: 'Tap the map where you live', listing: 'Tap the map where your place is', seeker: 'Tap the map where you want to live', partner: 'Tap the area where you want to live' };
  function startPlacing(kind) {
    placingKind = kind;
    document.body.classList.add('placing');
    $('placingText').textContent = PLACE_TEXT[kind];
    $('placingHint').hidden = false;
    $('addBtn').hidden = true;
    if (map.getZoom() < 14) toast(kind === 'seeker' ? 'Tap the area you want — we match places within 3 km.' : 'Zoom in close to the building, then tap it.');
  }
  function stopPlacing() {
    placingKind = null;
    document.body.classList.remove('placing');
    $('placingHint').hidden = true;
    $('addBtn').hidden = false;
  }
  function clearDraft() {
    if (draftMarker) { map.removeLayer(draftMarker); draftMarker = null; }
    draftLatLng = null;
  }
  $('addBtn').addEventListener('click', () => open('addMenu'));
  $('cancelPlacing').addEventListener('click', stopPlacing);
  document.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => { close('addMenu'); startPlacing(b.dataset.add); }));
  $('myPostsBtn').addEventListener('click', () => { close('addMenu'); showMyPosts(); });

  const FORM_FOR = { rent: ['rentModal', 'rentForm'], listing: ['listingModal', 'listingForm'], seeker: ['seekerModal', 'seekerForm'] };
  map.on('click', (e) => {
    if (!placingKind) return;
    if (!BOUNDS.contains(e.latlng)) { toast('That spot is outside Gurgaon — this map only covers Gurugram for now.'); return; }
    const isPartner = placingKind === 'partner';
    const kind = isPartner ? 'seeker' : placingKind;
    stopPlacing();
    draftLatLng = e.latlng;
    draftMarker = L.marker(e.latlng, { icon: L.divIcon({ className: 'rent-icon', html: '<div class="new-pin-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(map);
    const [modal, form] = FORM_FOR[kind];
    resetForm($(form));
    if (kind === 'seeker') setPartnerMode(isPartner);
    open(modal);
  });

  // ---------- Rent report ----------
  function updateRentHint() {
    const hint = $('rentHint');
    hint.className = 'hint'; hint.textContent = '';
    const bhk = pick('rentForm', 'bhk');
    if (!draftLatLng || bhk == null) return;
    const comps = nearbyRents(draftLatLng, +bhk);
    if (comps.length >= 3) hint.textContent = `Nearby ${BHK_LABEL[bhkKey(bhk)]}s (within ${NEARBY_KM} km) go for a median of ${inr(median(comps))}.`;
    const rent = +$('rRent').value;
    if (rent && comps.length >= 5) {
      const med = median(comps);
      if (rent > med * 2 || rent < med * 0.5) {
        hint.className = 'hint warn';
        hint.textContent = `That's ${rent > med ? 'more than double' : 'less than half'} the nearby median (${inr(med)}). Typo?`;
      }
    }
  }
  $('rRent').addEventListener('input', updateRentHint);

  $('rentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const F = 'rentForm';
    const rent = Math.round(+$('rRent').value);
    const problems = [];
    if (pick(F, 'bhk') == null) problems.push('bedrooms');
    if (!rent || rent < 1000 || rent > 1000000) problems.push('a monthly rent between ₹1,000 and ₹10,00,000');
    if (!pick(F, 'property_type')) problems.push('property type');
    if (!pick(F, 'furnishing')) problems.push('furnishing');
    if (problems.length) return formError(F, 'Please add ' + problems.join(', ') + '.');
    if (!draftLatLng) return formError(F, 'Pick a spot on the map first.');

    let isOutlier = false;
    const comps = nearbyRents(draftLatLng, +pick(F, 'bhk'));
    if (comps.length >= 5) {
      const med = median(comps);
      if (rent > med * 2 || rent < med * 0.5) {
        if (!confirm(`${inr(rent)} is ${rent > med ? 'more than double' : 'less than half'} the median nearby (${inr(med)}).\n\nIf it's correct, press OK — it will be shown but kept out of averages.`)) return;
        isOutlier = true;
      }
    }
    const type = pick(F, 'property_type');
    await submit(F, 'rent', {
      lat: draftLatLng.lat, lng: draftLatLng.lng, bhk: +pick(F, 'bhk'), rent,
      property_type: type, furnishing: pick(F, 'furnishing'),
      society: type === 'independent' ? null : ($('rSociety').value.trim() || null),
      maintenance_included: bool(pick(F, 'maintenance_included')),
      deposit_months: int($('rDeposit').value),
      power_backup: pick(F, 'power_backup') || null,
      parking: int(pick(F, 'parking')),
      tenant_type: pick(F, 'tenant_type') || null,
      note: $('rNote').value.trim() || null,
      is_outlier: isOutlier,
    }, 'rentModal', (saved) => showRentShare(saved));
  });

  // ---------- Listing ----------
  $('listingForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const F = 'listingForm';
    const lt = pick(F, 'listing_type');
    const rent = Math.round(+$('lRent').value);
    const name = $('lName').value.trim();
    const phone = normPhone($('lPhone').value);
    const problems = [];
    if (!lt) problems.push('what you are renting out');
    if (lt && lt !== 'pg' && !pick(F, 'property_type')) problems.push('property type');
    if (lt !== 'pg' && pick(F, 'bhk') == null) problems.push('flat size');
    if (!rent || rent < 1000 || rent > 1000000) problems.push('a rent between ₹1,000 and ₹10,00,000');
    if (!pick(F, 'furnishing')) problems.push('furnishing');
    if (!pick(F, 'available_from')) problems.push('when it is available');
    if (name.length < 2) problems.push('your name');
    if (!validPhone(phone)) problems.push('a valid 10-digit mobile number');
    if (problems.length) return formError(F, 'Please add ' + problems.join(', ') + '.');
    if (!draftLatLng) return formError(F, 'Pick a spot on the map first.');
    rememberMe(name, phone);
    const roomish = lt === 'room' || lt === 'pg';
    await submit(F, 'listing', {
      lat: draftLatLng.lat, lng: draftLatLng.lng,
      listing_type: lt, property_type: lt === 'pg' ? 'pg' : pick(F, 'property_type'),
      bhk: lt === 'pg' ? 1 : +pick(F, 'bhk'), rent, furnishing: pick(F, 'furnishing'), available_from: pick(F, 'available_from'),
      contact_name: name, contact_phone: phone,
      deposit_months: int($('lDeposit').value),
      society: $('lSociety').value.trim() || null,
      tenant_pref: lt === 'whole' ? (pick(F, 'tenant_pref') || null) : null,
      gender_pref: roomish ? (pick(F, 'gender_pref') || null) : null,
      food_pref: roomish ? (pick(F, 'food_pref') || null) : null,
      smoking_ok: roomish ? bool(pick(F, 'smoking_ok')) : null,
      parking: int(pick(F, 'parking')),
      power_backup: pick(F, 'power_backup') || null,
      maintenance_included: bool(pick(F, 'maintenance_included')),
      description: $('lDesc').value.trim() || null,
    }, 'listingModal', (saved) => {
      setMode('listings');
      showMatchesFor('listing', saved, true);
    });
  });

  // ---------- Seeker ----------
  function setPartnerMode(on) {
    const form = $('seekerForm');
    form.dataset.partner = on ? '1' : '';
    form.querySelector('.partner-intro').hidden = !on;
    $('seekerTitle').textContent = on ? 'Find a flatmate to rent with' : 'What are you looking for?';
    form.querySelector('button[type="submit"]').textContent = on ? 'Find flatmates' : 'Find matches';
    $('seekerWho').textContent = on ? 'People nearby who also want a flatmate can contact you.' : 'Owners with a matching place can contact you.';
    $('sBudget').placeholder = on ? 'e.g. 15000' : 'e.g. 30000';
    if (on) {
      vals.seekerForm.looking_for = 'room';
      vals.seekerForm.wants_partner = 'true';
      form.querySelector('[data-input="looking_for"] [data-v="room"]').setAttribute('aria-pressed', 'true');
      form.querySelector('[data-input="wants_partner"] [data-v="true"]').setAttribute('aria-pressed', 'true');
    }
    applyConditions(form);
  }

  function updateBudgetHint() {
    const hint = $('budgetHint');
    hint.textContent = '';
    const bhk = pick('seekerForm', 'bhk');
    if (!draftLatLng || pick('seekerForm', 'looking_for') !== 'whole' || bhk == null || bhk === '') return;
    const comps = nearbyRents(draftLatLng, +bhk);
    if (comps.length >= 3) hint.textContent = `Tenants nearby pay a median of ${inr(median(comps))} for a ${BHK_LABEL[bhkKey(bhk)]}.`;
  }

  $('seekerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const F = 'seekerForm';
    const lf = pick(F, 'looking_for');
    const budget = Math.round(+$('sBudget').value);
    const name = $('sName').value.trim();
    const phone = normPhone($('sPhone').value);
    const problems = [];
    const wantsPartner = (lf === 'room' || lf === 'pg') && pick(F, 'wants_partner') === 'true';
    if (!lf) problems.push('what you are looking for');
    if (wantsPartner && !pick(F, 'gender')) problems.push('your gender (to match you with a suitable flatmate)');
    if (!budget || budget < 1000 || budget > 1000000) problems.push('a budget between ₹1,000 and ₹10,00,000');
    if (!pick(F, 'move_in')) problems.push('when you want to move');
    if (name.length < 2) problems.push('your name');
    if (!validPhone(phone)) problems.push('a valid 10-digit mobile number');
    if (problems.length) return formError(F, 'Please add ' + problems.join(', ') + '.');
    if (!draftLatLng) return formError(F, 'Pick a spot on the map first.');
    rememberMe(name, phone);
    const roomish = lf === 'room' || lf === 'pg';
    const bhk = pick(F, 'bhk');
    await submit(F, 'seeker', {
      lat: draftLatLng.lat, lng: draftLatLng.lng,
      looking_for: lf, budget, move_in: pick(F, 'move_in'),
      contact_name: name, contact_phone: phone,
      bhk: (lf === 'whole' || wantsPartner) && bhk != null && bhk !== '' ? +bhk : null,
      // only sent when true, so posting still works before 003_flatmate_partners.sql is run
      ...(wantsPartner ? { wants_partner: true } : {}),
      tenant_type: lf === 'whole' ? (pick(F, 'tenant_type') || null) : null,
      gender: roomish ? (pick(F, 'gender') || null) : null,
      food: roomish ? (pick(F, 'food') || null) : null,
      smoker: roomish ? bool(pick(F, 'smoker')) : null,
      needs_parking: bool(pick(F, 'needs_parking')),
      about: $('sAbout').value.trim() || null,
    }, 'seekerModal', (saved) => {
      setMode('listings');
      showMatchesFor('seeker', saved, true);
    });
  });

  async function submit(formId, kind, item, modalId, after) {
    const btn = $(formId).querySelector('button[type="submit"]');
    const label = btn.textContent;
    formError(formId, '');
    btn.disabled = true; btn.textContent = 'Posting…';
    try {
      const saved = await Store.add(kind, item);
      data[kind].unshift(saved);
      close(modalId);
      render();
      after(saved);
    } catch (ex) {
      formError(formId, ex.message || 'Something went wrong. Please try again.');
    } finally {
      btn.disabled = false; btn.textContent = label;
    }
  }

  // ---------- Matching ----------
  function isMatch(l, s) {
    if (l.listing_type !== s.looking_for) return false;
    if (km(l, s) > MATCH_KM) return false;
    if (l.rent > s.budget * 1.1) return false;
    if (s.needs_parking && l.parking === 0) return false;
    if (l.listing_type === 'whole') {
      if (s.bhk != null && (bhkKey(s.bhk) >= 4 ? bhkKey(l.bhk) < 4 : bhkKey(l.bhk) !== bhkKey(s.bhk))) return false;
      if (l.tenant_pref === 'family' && s.tenant_type === 'bachelors') return false;
      if (l.tenant_pref === 'bachelors' && s.tenant_type === 'family') return false;
    } else {
      if ((l.gender_pref === 'male' || l.gender_pref === 'female') && s.gender && s.gender !== l.gender_pref) return false;
      if (l.food_pref === 'veg' && s.food === 'nonveg') return false;
      if (l.smoking_ok === false && s.smoker === true) return false;
    }
    return true;
  }

  function summary(kind, p) {
    if (kind === 'listing') {
      const size = p.listing_type === 'pg' ? 'PG bed' : p.listing_type === 'room' ? `Room in ${BHK_LABEL[bhkKey(p.bhk)]}` : `${BHK_LABEL[bhkKey(p.bhk)]} ${p.property_type === 'builder_floor' ? 'builder floor' : p.property_type === 'independent' ? 'house' : 'flat'}`;
      return { title: `${inr(p.rent)} · ${size}`, sub: [p.society, FURN_LABEL[p.furnishing], WHEN_LABEL[p.available_from]].filter(Boolean).join(' · ') };
    }
    if (kind === 'seeker' && p.wants_partner) {
      const size = p.bhk == null ? '' : ` for a ${BHK_LABEL[bhkKey(p.bhk)]}`;
      return { title: `👥 Wants a flatmate${size} · share up to ${inr(p.budget)}`, sub: [MOVE_LABEL[p.move_in], p.gender === 'female' ? 'Woman' : p.gender === 'male' ? 'Man' : null, p.food === 'veg' ? 'Vegetarian' : p.food === 'nonveg' ? 'Eats non-veg' : null, p.smoker === true ? 'Smoker' : p.smoker === false ? 'Non-smoker' : null].filter(Boolean).join(' · ') };
    }
    if (kind === 'seeker') {
      const size = p.looking_for === 'whole' ? (p.bhk == null ? 'flat (any size)' : `${BHK_LABEL[bhkKey(p.bhk)]}${bhkKey(p.bhk) >= 4 ? '+' : ''} flat`) : p.looking_for === 'room' ? 'room' : 'PG';
      return { title: `Wants a ${size} · up to ${inr(p.budget)}`, sub: [MOVE_LABEL[p.move_in], p.tenant_type === 'family' ? 'Family' : p.tenant_type === 'bachelors' ? 'Bachelor(s)' : null, p.gender === 'female' ? 'Woman' : p.gender === 'male' ? 'Man' : null].filter(Boolean).join(' · ') };
    }
    return { title: `${inr(p.rent)} · ${BHK_LABEL[bhkKey(p.bhk)]}`, sub: [p.society, TYPE_LABEL[p.property_type]].filter(Boolean).join(' · ') };
  }

  function resultItem(kind, p, from, { extraBtns = '', label = '', note = '', warn = '' } = {}) {
    const s = summary(kind, p);
    const info = from ? `${fmtKm(km(from, p))} away` : note;
    const contact = !Store.isMine(kind, p.id) && kind !== 'rent'
      ? `<button type="button" class="btn btn-primary small" data-ract="contact" data-kind="${kind}" data-id="${esc(p.id)}">Contact</button>` : '';
    return `<li><div class="r-main">${label ? `<span class="r-label">${esc(label)}</span>` : ''}<strong>${esc(s.title)}</strong><span class="muted small">${esc(s.sub)}</span>${info ? `<span class="dist">${esc(info)}</span>` : ''}${warn ? `<span class="r-note">${esc(warn)}</span>` : ''}</div>
      <div class="r-btns"><button type="button" class="btn btn-ghost small" data-ract="view" data-kind="${kind}" data-id="${esc(p.id)}">Map</button>${contact}${extraBtns}</div></li>`;
  }

  function showResults(title, intro, itemsHtml, actionsHtml = '') {
    $('resultsTitle').textContent = title;
    $('resultsIntro').innerHTML = intro;
    $('resultsList').innerHTML = itemsHtml || '';
    $('resultsActions').innerHTML = actionsHtml;
    open('resultsModal');
  }
  $('resultsModal').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ract]');
    if (!b) return;
    onAction(b.dataset.ract, b.dataset.kind, b.dataset.id);
  });

  // ---------- Flatmate partners: two seekers who want to rent a place together ----------
  // Hard rules: both want a partner, within 3 km, same gender (when both said),
  // budgets within 1.6x of each other. Food/smoking/size differences are shown, not hidden.
  function partnerFit(a, b) {
    if (!b.wants_partner || a.id === b.id || km(a, b) > MATCH_KM) return null;
    if (a.gender && b.gender && a.gender !== b.gender) return null;
    if (Math.max(a.budget, b.budget) / Math.min(a.budget, b.budget) > 1.6) return null;
    const notes = [];
    if (a.food && b.food && a.food !== b.food) notes.push(b.food === 'veg' ? 'they are vegetarian' : 'they eat non-veg');
    if (a.smoker != null && b.smoker != null && a.smoker !== b.smoker) notes.push(b.smoker ? 'they smoke' : "they don't smoke");
    if (a.bhk != null && b.bhk != null && bhkKey(a.bhk) !== bhkKey(b.bhk)) notes.push(`they want a ${BHK_LABEL[bhkKey(b.bhk)]}`);
    return { notes };
  }

  function showPartnerMatches(item, justPosted = false) {
    const people = data.seeker
      .map((s) => ({ s, fit: partnerFit(item, s) }))
      .filter((x) => x.fit)
      .sort((x, y) => x.fit.notes.length - y.fit.notes.length || km(item, x.s) - km(item, y.s));

    // Places to rent together: whole flats of the wanted size (2-3 BHK if unsure) that
    // fit everyone's combined share; plus rooms/PG beds within this person's own share.
    const sizes = item.bhk != null ? [bhkKey(item.bhk)] : [2, 3];
    const together = data.listing.filter((l) => l.listing_type === 'whole' && sizes.includes(bhkKey(l.bhk)) && km(item, l) <= MATCH_KM &&
      l.rent <= item.budget * Math.max(2, bhkKey(l.bhk)) * 1.1 && l.tenant_pref !== 'family')
      .sort((a, b) => km(item, a) - km(item, b));
    const solo = data.listing.filter((l) => (l.listing_type === 'room' || l.listing_type === 'pg') && km(item, l) <= MATCH_KM && l.rent <= item.budget * 1.1 &&
      !((l.gender_pref === 'male' || l.gender_pref === 'female') && item.gender && item.gender !== l.gender_pref))
      .sort((a, b) => km(item, a) - km(item, b));

    // What a shared flat would cost here, from real rent reports.
    const size = sizes[0];
    const comps = nearbyRents(item, size);
    const costNote = comps.length >= 3
      ? ` A ${BHK_LABEL[size]} nearby goes for a median of ${inr(median(comps))} — about ${inr(median(comps) / Math.max(2, size))} each if you split it ${Math.max(2, size)} ways.` : '';

    const head = (t) => `<li class="r-head">${esc(t)}</li>`;
    let html = head(people.length ? `People to team up with (${people.length})` : 'People to team up with');
    html += people.length
      ? people.map(({ s, fit }) => resultItem('seeker', s, item, { warn: fit.notes.length ? `Note: ${fit.notes.join(', ')}` : '' })).join('')
      : `<li class="r-empty">Nobody nearby yet. Your pin stays up for 30 days — anyone who wants a flatmate around here will see you and can contact you.</li>`;
    if (together.length) html += head(`Flats you could rent together (${together.length})`) + together.map((l) => resultItem('listing', l, item)).join('');
    if (solo.length) html += head(`Rooms & PGs within your share (${solo.length})`) + solo.map((l) => resultItem('listing', l, item)).join('');

    showResults(
      people.length ? `${people.length} possible flatmate${people.length > 1 ? 's' : ''}` : 'No flatmates nearby yet',
      `${justPosted ? '<strong>Posted!</strong> ' : ''}Tap <em>Contact</em> to swap numbers, meet up, then hunt for a place together.${esc(costNote)}`,
      html,
      justPosted ? '<button type="button" class="btn btn-wa" data-act-share-site>Invite friends looking too</button>' : '');
    const s = $('resultsActions').querySelector('[data-act-share-site]');
    if (s) s.addEventListener('click', () => shareText('Looking for a flatmate in Gurgaon? Find people with the same area & budget, no brokers:', siteUrl()));
  }

  function showMatchesFor(kind, item, justPosted = false) {
    if (!item) return;
    if (kind === 'seeker' && item.wants_partner) return showPartnerMatches(item, justPosted);
    const targetKind = kind === 'seeker' ? 'listing' : 'seeker';
    const found = data[targetKind]
      .filter((x) => (kind === 'seeker' ? isMatch(x, item) : isMatch(item, x)))
      .sort((a, b) => km(item, a) - km(item, b));
    const lead = justPosted ? '<strong>Posted!</strong> ' : '';
    if (kind === 'seeker') {
      showResults(found.length ? `${found.length} place${found.length > 1 ? 's match' : ' matches'}` : 'No matching places yet',
        found.length
          ? `${lead}Within ${MATCH_KM} km and your budget. Tap <em>Contact</em> to call or WhatsApp the owner.`
          : `${lead}Nothing within ${MATCH_KM} km fits right now. Your search stays on the map for 30 days so owners can contact you — check back from <em>＋ Add → My posts</em>, or try a higher budget.`,
        found.map((x) => resultItem('listing', x, item)).join(''),
        justPosted ? '<button type="button" class="btn btn-ghost" data-act-share-site>Share this site</button>' : '');
    } else {
      showResults(found.length ? `${found.length} ${found.length > 1 ? 'people are' : 'person is'} looking nearby` : 'Nobody matching is looking yet',
        found.length
          ? `${lead}They want a place like yours within ${MATCH_KM} km and can afford it. Contact them before someone else does.`
          : `${lead}Your listing is live for 45 days. People who match will find it — share it on WhatsApp groups (RWA, office, flat-hunting groups) to get calls faster.`,
        found.map((x) => resultItem('seeker', x, item)).join(''),
        `<button type="button" class="btn btn-wa" data-ract="share" data-kind="listing" data-id="${esc(item.id)}">Share on WhatsApp</button>`);
    }
    const s = $('resultsActions').querySelector('[data-act-share-site]');
    if (s) s.addEventListener('click', () => shareText('Real rents + flats & flatmates from owners in Gurgaon, no brokers:', siteUrl()));
  }

  function showMyPosts() {
    const parts = [];
    for (const kind of ['listing', 'seeker', 'rent']) {
      const ids = new Set(Store.myIds(kind));
      data[kind].filter((p) => ids.has(p.id)).forEach((p) => {
        let btns = '';
        if (kind === 'listing') btns = `<button type="button" class="btn btn-ghost small" data-ract="matches" data-kind="listing" data-id="${esc(p.id)}">People looking</button><button type="button" class="btn btn-ghost small" data-ract="rented" data-kind="listing" data-id="${esc(p.id)}">Rented</button>`;
        if (kind === 'seeker') btns = `<button type="button" class="btn btn-ghost small" data-ract="matches" data-kind="seeker" data-id="${esc(p.id)}">Matches</button>`;
        btns += `<button type="button" class="btn btn-ghost small danger" data-ract="delete" data-kind="${kind}" data-id="${esc(p.id)}">Delete</button>`;
        const label = { listing: 'Your listing', seeker: 'Your search', rent: 'Your rent report' }[kind];
        const note = p.expires_at ? `${daysLeft(p.expires_at)} days left` : '';
        parts.push(resultItem(kind, p, null, { extraBtns: btns, label, note }));
      });
    }
    showResults('My posts', parts.length
      ? 'Posts made from this browser. Only this browser can edit or delete them.'
      : "You haven't posted anything from this browser yet (or your posts have expired).", parts.join(''));
  }

  // ---------- Contact ----------
  let contactTarget = null;
  function openContact(kind, id) {
    contactTarget = { kind, id };
    const cached = readJSON('gr_revealed', {})[`${kind}:${id}`];
    const target = data[kind].find((x) => x.id === id);
    $('contactTitle').textContent = kind === 'listing' ? 'Contact the owner' : target && target.wants_partner ? 'Team up with this person' : 'Contact this person';
    const form = $('contactForm');
    form.querySelector('.form-error').hidden = true;
    const m = me();
    $('cName').value = m.name || '';
    $('cPhone').value = m.phone || '';
    if (cached) showContact(cached); else { $('contactAsk').hidden = false; $('contactResult').hidden = true; }
    open('contactModal');
  }
  function showContact(c) {
    const { kind, id } = contactTarget;
    const item = data[kind].find((x) => x.id === id);
    $('contactName').textContent = c.name;
    $('contactPhone').textContent = prettyPhone(c.phone);
    $('contactCall').href = `tel:+91${c.phone}`;
    let msg;
    if (kind === 'listing' && item) {
      const s = summary('listing', item);
      msg = `Hi ${c.name}, I saw your ${s.title.split(' · ')[1]} for ${inr(item.rent)}/month on Gurgaon Rent. Is it still available?`;
    } else if (item && item.wants_partner) {
      msg = `Hi ${c.name}, I saw on Gurgaon Rent that you're looking for a flatmate around here — I'm looking too. Want to team up and find a place together?`;
    } else {
      msg = `Hi ${c.name}, I saw on Gurgaon Rent that you're looking for a place. I may have one that suits you.`;
    }
    $('contactWa').href = `https://wa.me/91${c.phone}?text=${encodeURIComponent(msg)}`;
    $('contactAsk').hidden = true;
    $('contactResult').hidden = false;
  }
  $('contactForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('contactForm').querySelector('.form-error');
    const name = $('cName').value.trim();
    const phone = normPhone($('cPhone').value);
    if (name.length < 2 || !validPhone(phone)) { err.textContent = 'Please enter your name and a valid 10-digit mobile number.'; err.hidden = false; return; }
    rememberMe(name, phone);
    const btn = $('contactForm').querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const c = await Store.revealContact(contactTarget.kind, contactTarget.id, name, phone);
      const cache = readJSON('gr_revealed', {}); cache[`${contactTarget.kind}:${contactTarget.id}`] = c; writeJSON('gr_revealed', cache);
      showContact(c);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    finally { btn.disabled = false; }
  });

  // ---------- Share / deep links ----------
  function siteUrl() { return location.origin + location.pathname; }
  const slugify = (t) => t.toLowerCase().replace(/[–—]/g, '-').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  function nearestArea(p) {
    let best = null, bd = Infinity;
    for (const pl of PLACES) { const d = km(p, pl); if (d < bd) { bd = d; best = pl; } }
    return best && bd < 2 ? best : null;
  }
  const lakh = (n) => (n >= 1e7 ? '₹' + (n / 1e7).toFixed(2) + ' Cr' : '₹' + (n / 1e5).toFixed(1) + 'L');
  function liveStats() {
    const total = data.rent.reduce((t, p) => t + p.rent, 0);
    return { rents: data.rent.length, total, listings: data.listing.length, seekers: data.seeker.length };
  }
  function statsLine() {
    const s = liveStats();
    if (!s.rents) return '';
    return `<div class="live-stats"><span><b>${s.rents}</b> rents pinned</span><span><b>${lakh(s.total)}</b>/month mapped</span>` +
      (s.listings ? `<span><b>${s.listings}</b> to-let</span>` : '') + (s.seekers ? `<span><b>${s.seekers}</b> looking</span>` : '') + '</div>';
  }

  // After someone pins their rent: show what it unlocked + a one-tap WhatsApp share.
  function showRentShare(p) {
    const area = nearestArea(p);
    const comps = nearbyRents(p, p.bhk);
    const size = BHK_LABEL[bhkKey(p.bhk)];
    const where = area ? area.name : 'your area';
    const insight = comps.length >= 3
      ? `Near ${esc(where)}, the median ${esc(size)} now goes for <strong>${inr(median(comps))}</strong> (${comps.length} rents) — yours is ${p.rent > median(comps) * 1.05 ? 'a bit above' : p.rent < median(comps) * 0.95 ? 'a bit below' : 'right around'} it.`
      : `You're one of the first in ${esc(where)}. ${3 - comps.length > 0 ? `${3 - comps.length} more ${size} rent${3 - comps.length > 1 ? 's' : ''} nearby` : 'A few more rents nearby'} and the area median becomes reliable — ask your neighbours!`;
    const url = area ? `${location.origin}/${slugify(area.name)}/` : location.origin + '/';
    const msg = `I just added my rent to Gurgaon Rent 🏠 — a free map of what people actually pay${area ? ` in ${area.name}` : ' in Gurgaon'}. Anonymous, no brokers. Add yours in 20 sec and see your area's real rents: ${url}`;
    showResults('Pinned — thank you! 🙏',
      `Your rent is now helping the next tenant negotiate.<br><br>${insight}<br><br><strong>The map is only as good as the number of rents on it.</strong> Share it in your society or office WhatsApp group:`,
      '',
      `<a class="btn btn-wa" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Share on WhatsApp</a>` +
      `<button type="button" class="btn btn-ghost" id="copyShareMsg">Copy message</button>`);
    $('copyShareMsg').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(msg); $('copyShareMsg').textContent = 'Copied ✓'; } catch { toast('Could not copy — long-press the WhatsApp button instead.'); }
    });
  }
  function shareText(text, url) {
    if (navigator.share) { navigator.share({ text, url }).catch(() => {}); return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}`, '_blank', 'noopener');
  }
  function share(kind, id) {
    const p = data[kind].find((x) => x.id === id);
    if (!p) return;
    const s = summary(kind, p);
    const near = nearestPlace(p);
    shareText(`To-let in Gurgaon${near ? ' near ' + near : ''}: ${s.title}${p.society ? ' in ' + p.society : ''}. Direct from owner, no brokerage —`, `${siteUrl()}?l=${id}`);
  }
  function nearestPlace(p) {
    let best = null, bd = Infinity;
    for (const pl of PLACES) { const d = km(p, pl); if (d < bd) { bd = d; best = pl; } }
    return best && bd < 2 ? best.name : null;
  }
  function focusItem(kind, id) {
    if (MODE_OF[kind] !== mode) setMode(MODE_OF[kind]);
    let m = markerById.get(id);
    if (!m) { // hidden by filters: clear them and retry
      $('clearFilters').click();
      m = markerById.get(id);
    }
    if (!m) { toast('That post is no longer on the map.'); return; }
    // Jump without animation first; opening a popup mid-zoom-animation can silently fail.
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 17), { animate: false });
    setTimeout(() => cluster.zoomToShowLayer(m, () => m.openPopup()), 60);
  }

  // ---------- Side tools: Metro, Satellite, Me, Help ----------
  // Esri World Imagery: free satellite tiles, no key (attribution required).
  const satLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
  });
  function setPressed(id, on) { $(id).setAttribute('aria-pressed', String(on)); }

  $('toolSat').addEventListener('click', () => {
    const on = !map.hasLayer(satLayer);
    if (on) { map.removeLayer(streetLayer); satLayer.addTo(map).bringToBack(); }
    else { map.removeLayer(satLayer); streetLayer.addTo(map).bringToBack(); }
    document.body.classList.toggle('satellite', on);
    setPressed('toolSat', on);
  });

  const metroLayer = L.layerGroup();
  (function buildMetro() {
    const M = window.GR_METRO;
    if (!M) return;
    for (const line of M.lines) {
      for (const seg of line.segs) {
        L.polyline(seg, { color: '#fff', weight: 7, opacity: 0.9, interactive: false }).addTo(metroLayer);
        L.polyline(seg, { color: line.color, weight: 4, opacity: 0.95, interactive: false }).addTo(metroLayer);
      }
    }
    const LINE_NAME = { yellow: 'Yellow Line (Delhi Metro)', rapid: 'Rapid Metro' };
    const LINE_COLOR = { yellow: '#d4a106', rapid: '#0b7fab' };
    for (const s of M.stations) {
      L.circleMarker([s.lat, s.lng], { radius: 6, color: LINE_COLOR[s.line], weight: 3, fillColor: '#fff', fillOpacity: 1, bubblingMouseEvents: false })
        .bindTooltip(`🚇 ${esc(s.name)}`, { direction: 'top', offset: [0, -6], className: 'station-tip' })
        .bindPopup(`<div class="pop-kind">${esc(LINE_NAME[s.line])}</div><div class="pop-rent" style="font-size:16px">${esc(s.name)}</div>`)
        .addTo(metroLayer);
    }
  })();
  $('toolMetro').addEventListener('click', () => {
    const on = !map.hasLayer(metroLayer);
    if (on) { metroLayer.addTo(map); if (map.getZoom() < 13) map.flyTo([28.475, 77.09], 13, { duration: 0.6 }); }
    else map.removeLayer(metroLayer);
    setPressed('toolMetro', on);
  });

  let meMarker = null, meCircle = null;
  $('toolMe').addEventListener('click', () => {
    if (meMarker) { // toggle off
      map.removeLayer(meMarker); map.removeLayer(meCircle); meMarker = meCircle = null;
      setPressed('toolMe', false); return;
    }
    if (!navigator.geolocation) { toast("Your browser can't share location."); return; }
    toast('Finding you…');
    map.locate({ enableHighAccuracy: true, timeout: 12000 });
  });
  map.on('locationfound', (e) => {
    meCircle = L.circle(e.latlng, { radius: Math.min(e.accuracy, 1000), color: '#2563eb', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
    meMarker = L.circleMarker(e.latlng, { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false }).addTo(map);
    setPressed('toolMe', true);
    if (BOUNDS.contains(e.latlng)) { map.flyTo(e.latlng, 16, { duration: 0.8 }); $('toast').hidden = true; }
    else toast("You're outside Gurgaon — this map only covers Gurugram for now.");
  });
  map.on('locationerror', () => toast("Couldn't get your location — allow location access for this site and try again."));

  $('toolHelp').addEventListener('click', () => startTour());

  // ---------- How-to tour (first visit; exit any time) ----------
  const TOUR = [
    { title: 'Welcome to Gurgaon Rent 👋', text: () => statsLine() + 'Real rents from real tenants, flats straight from owners, and people looking for a place — no brokers, no login, free. Here is a 5-step tour; you can exit any time.' },
    { target: '.modes', title: 'Three maps in one', text: '<strong>Rents paid</strong> shows what tenants actually pay. <strong>To-let</strong> has flats, rooms and PGs listed by owners. <strong>Looking</strong> shows people searching — owners can contact them.' },
    { target: '#searchForm', title: 'Find your area', text: 'Search any sector, society or locality. The card on the map shows the median rent for whatever is on screen — zoom into your sector to see its numbers.' },
    { target: '#addBtn', title: 'Add yours in 20 seconds', text: 'Share the rent you pay (anonymous), list your flat, room or PG for free, post what you\'re looking for, or find a flatmate to rent with. You\'ll see matches right away.' },
    { target: '.tools', title: 'Handy tools', text: 'Turn on <strong>metro lines</strong>, <strong>satellite view</strong>, or jump to <strong>your location</strong>. Tap any pin for details, call or WhatsApp owners, and report anything fake — a red "1 report" badge warns others.' },
  ];
  let tourStep = -1;
  function startTour() {
    map.closePopup();
    document.querySelectorAll('.modal').forEach((m) => { if (!m.hidden) close(m.id); });
    if (!$('filterPanel').hidden) close('filterPanel');
    tourStep = 0;
    $('tour').hidden = false;
    $('tourDots').innerHTML = TOUR.map((_, i) => `<i data-i="${i}"></i>`).join('');
    showTourStep();
    $('tourNext').focus();
  }
  function endTour() {
    if (tourStep < 0) return;
    tourStep = -1;
    $('tour').hidden = true;
    localStorage.setItem('gr_seen_tour', '1');
  }
  function showTourStep() {
    const s = TOUR[tourStep];
    $('tourStepNum').textContent = `${tourStep + 1} of ${TOUR.length}`;
    $('tourTitle').textContent = s.title;
    $('tourText').innerHTML = typeof s.text === 'function' ? s.text() : s.text;
    $('tourBack').hidden = tourStep === 0;
    $('tourNext').textContent = tourStep === TOUR.length - 1 ? 'Start exploring' : 'Next';
    $('tourDots').querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i === tourStep));
    placeTour();
  }
  function placeTour() {
    if (tourStep < 0) return;
    const s = TOUR[tourStep];
    const spot = $('tourSpot'), card = $('tourCard');
    const el = s.target && document.querySelector(s.target);
    const vw = window.innerWidth, vh = window.innerHeight;
    const cw = card.offsetWidth, ch = card.offsetHeight;
    if (!el || el.hidden || !el.getClientRects().length) {
      spot.hidden = true; $('tour').classList.add('dim');
      card.style.left = `${(vw - cw) / 2}px`; card.style.top = `${Math.max(12, (vh - ch) / 2)}px`;
      return;
    }
    $('tour').classList.remove('dim');
    const r = el.getBoundingClientRect(), pad = 6;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    spot.hidden = false;
    let top = r.bottom + 14;
    if (top + ch > vh - 12) top = r.top - 14 - ch;           // no room below: go above
    if (top < 12) top = Math.max(12, (vh - ch) / 2);            // no room either: centre
    let left = r.left + r.width / 2 - cw / 2;
    if (r.width < 120 && r.left > vw / 2 && vw > 720) left = r.left - cw - 16; // narrow right-side target: sit beside it
    if (r.width < 120 && r.left > vw / 2 && vw > 720) top = Math.min(Math.max(12, r.top + r.height / 2 - ch / 2), vh - ch - 12);
    card.style.left = `${Math.min(Math.max(12, left), vw - cw - 12)}px`;
    card.style.top = `${top}px`;
  }
  $('tourNext').addEventListener('click', () => { if (tourStep >= TOUR.length - 1) endTour(); else { tourStep++; showTourStep(); } });
  $('tourBack').addEventListener('click', () => { if (tourStep > 0) { tourStep--; showTourStep(); } });
  $('tourSkip').addEventListener('click', endTour);
  $('tourClose').addEventListener('click', endTour);
  $('tour').addEventListener('mousedown', (e) => { if (e.target === $('tour')) endTour(); }); // click outside the card = exit
  document.addEventListener('keydown', (e) => {
    if (tourStep < 0) return;
    if (e.key === 'Escape') { e.stopImmediatePropagation(); endTour(); }
    else if (e.key === 'ArrowRight') $('tourNext').click();
    else if (e.key === 'ArrowLeft') $('tourBack').click();
  }, true);
  window.addEventListener('resize', placeTour);

  // ---------- Buy me a coffee (UPI) ----------
  const CFG = window.GR_CONFIG || {};
  // UPI IDs look like name@bank; anything else is ignored so the link can't be malformed.
  if (CFG.UPI_ID && /^[\w.\-]+@[\w.\-]+$/.test(CFG.UPI_ID)) {
    $('coffeeBtn').hidden = false;
    $('aboutCoffee').hidden = false;
    $('upiId').textContent = CFG.UPI_ID;
    let amount = '';
    // keep the "@" in pa= unescaped — some UPI apps don't decode %40
    const upiLink = () => `upi://pay?pa=${CFG.UPI_ID}&pn=${encodeURIComponent(CFG.UPI_NAME || 'Gurgaon Rent')}&cu=INR` +
      (amount ? `&am=${amount}` : '') + `&tn=${encodeURIComponent('Coffee for Gurgaon Rent')}`;
    const refresh = () => {
      $('upiPay').href = upiLink();
      $('upiPay').textContent = amount ? `Pay ₹${amount} with UPI app` : 'Pay with UPI app';
      const box = $('coffeeQr');
      if (window.qrcode) { // QR generated in the browser — nothing is sent anywhere
        const qr = window.qrcode(0, 'M'); qr.addData(upiLink()); qr.make();
        box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      } else box.innerHTML = '';
      box.hidden = !window.qrcode;
    };
    const openCoffee = () => {
      document.querySelectorAll('.modal').forEach((m) => { if (!m.hidden && m.id !== 'coffeeModal') close(m.id); });
      refresh(); open('coffeeModal');
    };
    window.GR_OPEN_COFFEE = openCoffee; // used by the /buy-me-coffee short link (?coffee=1)
    // While the box is open the address bar shows /buy-me-coffee/ (copy it to share); closing restores /.
    const COFFEE_PATH = '/buy-me-coffee/';
    new MutationObserver(() => {
      try {
        if (!$('coffeeModal').hidden) { if (location.pathname !== COFFEE_PATH) history.replaceState(null, '', COFFEE_PATH); }
        else if (location.pathname === COFFEE_PATH) history.replaceState(null, '', '/');
      } catch { /* history API unavailable — ignore */ }
    }).observe($('coffeeModal'), { attributes: true, attributeFilter: ['hidden'] });
    $('coffeeBtn').addEventListener('click', openCoffee);
    $('aboutCoffee').addEventListener('click', openCoffee);
    const amts = $('coffeeAmounts');
    amts.querySelector('[data-v=""]').setAttribute('aria-pressed', 'true');
    amts.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      amts.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      amount = b.dataset.v; refresh();
    });
    $('upiCopy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(CFG.UPI_ID); }
      catch { const r = document.createRange(); r.selectNodeContents($('upiId')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand('copy'); }
      $('upiCopy').textContent = 'Copied ✓';
      setTimeout(() => ($('upiCopy').textContent = 'Copy'), 2000);
    });
    // On phones the UPI app button is the main way; on laptops the QR is.
    if (!/Android|iPhone|iPad/i.test(navigator.userAgent)) $('coffeeHint').textContent = 'Scan the QR with any UPI app on your phone — GPay, PhonePe, Paytm or BHIM. Or copy the UPI ID.';
    else $('coffeeHint').textContent = 'Opens GPay, PhonePe, Paytm or BHIM. Or copy the UPI ID and pay from any app.';
  }

  // ---------- Welcome card: live numbers that count up (once per visit) ----------
  function welcomeStats() {
    const s = liveStats();
    const areas = new Set(data.rent.map((p) => nearestArea(p)).filter(Boolean).map((a) => a.name)).size;
    return { ...s, areas, partners: data.seeker.filter((x) => x.wants_partner).length };
  }
  function countUp(el, to, money) {
    const fmt = (n) => (money ? lakh(n) : Math.round(n).toLocaleString('en-IN'));
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || to === 0) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), dur = 1300;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur), eased = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(to * eased);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function showWelcome() {
    const st = welcomeStats();
    document.querySelectorAll('#welcomeModal [data-count]').forEach((el) => countUp(el, st[el.dataset.count] || 0, el.dataset.fmt === 'money'));
    const msg = `Gurgaon Rent 🏠 — see what people actually pay in your sector (${st.rents} real rents so far), find flats from owners or a flatmate. Free, no brokers: ${location.origin}/`;
    $('welcomeShare').href = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    sessionStorage.setItem('gr_welcomed', '1');
    open('welcomeModal');
    setTimeout(() => $('welcomeStart').focus(), 50);
  }
  $('welcomeStart').addEventListener('click', () => {
    close('welcomeModal');
    if (!localStorage.getItem('gr_seen_tour')) startTour();
  });
  $('welcomeAbout').addEventListener('click', (e) => { e.preventDefault(); close('welcomeModal'); $('aboutStats').innerHTML = statsLine(); open('aboutModal'); });

  // ---------- About ----------
  $('aboutBtn').addEventListener('click', () => { $('aboutStats').innerHTML = statsLine(); open('aboutModal'); });
  $('aboutTour').addEventListener('click', () => startTour());

  // ---------- Boot ----------
  $('demoBanner').hidden = Store.live;
  setMode('rents');
  (async function load() {
    const results = await Promise.allSettled([Store.list('rent'), Store.list('listing'), Store.list('seeker')]);
    ['rent', 'listing', 'seeker'].forEach((k, i) => {
      if (results[i].status === 'fulfilled') data[k] = results[i].value;
      else toast(results[i].reason.message);
    });
    const params = new URLSearchParams(location.search);
    const deepL = params.get('l'), deepS = params.get('s');
    // Links from the area pages: ?at=lat,lng  &mode=listings|seekers  &add=rent|listing|seeker|partner
    const at = (params.get('at') || '').split(',').map(Number);
    const wantMode = params.get('mode');
    const wantAdd = params.get('add');
    const wantCoffee = params.has('coffee');
    if (params.toString()) history.replaceState(null, '', location.pathname);
    if (wantCoffee && window.GR_OPEN_COFFEE) {
      render();
      window.GR_OPEN_COFFEE(); // /buy-me-coffee → straight to the tip box, skipping welcome card and tour
    } else if (deepL || deepS) {
      render();
      focusItem(deepL ? 'listing' : 'seeker', deepL || deepS);
    } else if ((at.length === 2 && at.every(Number.isFinite) && BOUNDS.contains(at)) || wantMode || wantAdd) {
      if (['listings', 'seekers', 'rents'].includes(wantMode)) setMode(wantMode); else render();
      if (at.length === 2 && at.every(Number.isFinite) && BOUNDS.contains(at)) map.setView(at, 15, { animate: false });
      if (['rent', 'listing', 'seeker', 'partner'].includes(wantAdd)) startPlacing(wantAdd);
      // came with a purpose from an area page — skip the first-visit tour, but remember it's unseen
    } else {
      render();
      if (!sessionStorage.getItem('gr_welcomed')) showWelcome();
      else if (!localStorage.getItem('gr_seen_tour')) startTour();
    }
    window.GR_DEBUG = { map, data, setMode, render, get mode() { return mode; }, get tourStep() { return tourStep; } };
  })();
})();
