// Data layer: talks to Supabase's REST API with plain fetch (no SDK needed),
// or falls back to localStorage in demo mode.
//
// Three kinds of things live on the map:
//   rent    — anonymous "what I pay" reports
//   listing — owner posts: whole flat / room / PG bed (with a hidden phone number)
//   seeker  — "I'm looking" posts (with a hidden phone number)
(function () {
  const cfg = window.GR_CONFIG || {};
  const live = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);

  const KINDS = {
    rent:    { view: 'public_pins',     add: 'add_pin',     del: 'delete_pin',     report: 'report_pin',     tokens: 'gr_my_pins',     demo: 'gr_demo_pins' },
    listing: { view: 'public_listings', add: 'add_listing', del: 'delete_listing', report: 'report_listing', tokens: 'gr_my_listings', demo: 'gr_demo_listings' },
    seeker:  { view: 'public_seekers',  add: 'add_seeker',  del: 'delete_seeker',  report: 'report_seeker',  tokens: 'gr_my_seekers',  demo: 'gr_demo_seekers' },
  };
  const PRIVATE_FIELDS = ['contact_name', 'contact_phone', 'delete_token'];
  const REPORTED_KEY = 'gr_reported';

  const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const writeJSON = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const round3 = (n) => Math.round(n * 1000) / 1000;
  const days = (n) => new Date(Date.now() + n * 864e5).toISOString();

  function headers() {
    return {
      apikey: cfg.SUPABASE_ANON_KEY,
      Authorization: `Bearer ${cfg.SUPABASE_ANON_KEY}`,
      'Content-Type': 'application/json',
    };
  }

  async function rpc(name, body) {
    const r = await fetch(`${cfg.SUPABASE_URL}/rest/v1/rpc/${name}`, {
      method: 'POST', headers: headers(), body: JSON.stringify(body),
    });
    if (!r.ok) {
      let msg = `Request failed (${r.status})`;
      try {
        const j = await r.json();
        if (j.code === '23514') msg = "That doesn't look right — check the numbers, the phone, and that the spot is inside Gurgaon.";
        else if (j.code === 'P0001' && j.message) msg = j.message; // our own friendly errors (limits etc.)
        else if (r.status >= 500) msg = 'The server had a problem. Please try again in a minute.';
      } catch {}
      throw new Error(msg);
    }
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  }

  const toParams = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [`p_${k}`, v ?? null]));
  const stripPrivate = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !PRIVATE_FIELDS.includes(k)));

  function demoVisible(kind, p) {
    if (p.reports >= 3) return false;
    if (kind === 'listing' && p.status === 'rented') return false;
    if (p.expires_at && new Date(p.expires_at) < new Date()) return false;
    return true;
  }

  const Store = {
    live,

    myTokens(kind) { return readJSON(KINDS[kind].tokens, {}); },
    isMine(kind, id) { return Boolean(this.myTokens(kind)[id]); },
    myIds(kind) { return Object.keys(this.myTokens(kind)); },
    hasReported(kind, id) { const r = readJSON(REPORTED_KEY, []); return r.includes(`${kind}:${id}`) || (kind === 'rent' && r.includes(id)); },

    async list(kind) {
      const k = KINDS[kind];
      if (!live) return readJSON(k.demo, []).filter((p) => demoVisible(kind, p)).map(stripPrivate);
      const all = [];
      const page = 1000;
      for (let from = 0; ; from += page) {
        const r = await fetch(`${cfg.SUPABASE_URL}/rest/v1/${k.view}?select=*&order=created_at.desc`,
          { headers: { ...headers(), Range: `${from}-${from + page - 1}` } });
        if (r.status === 404) return []; // view not created yet (part-2 SQL not run)
        if (!r.ok) throw new Error(`Could not load the map data (${r.status})`);
        const rows = await r.json();
        all.push(...rows);
        if (rows.length < page) break;
      }
      return all;
    },

    async add(kind, item) {
      const k = KINDS[kind];
      let id, token;
      if (!live) {
        id = crypto.randomUUID(); token = crypto.randomUUID();
        const extra = kind === 'listing' ? { status: 'active', expires_at: days(45) } : kind === 'seeker' ? { expires_at: days(30) } : {};
        const all = readJSON(k.demo, []);
        all.unshift({ ...item, ...extra, id, created_at: new Date().toISOString(), reports: 0 });
        writeJSON(k.demo, all);
      } else {
        const res = await rpc(k.add, toParams(item));
        const row = Array.isArray(res) ? res[0] : res;
        id = row.id; token = row.delete_token;
      }
      const t = this.myTokens(kind); t[id] = token; writeJSON(k.tokens, t);
      const saved = stripPrivate({ ...item, id, lat: round3(item.lat), lng: round3(item.lng), created_at: new Date().toISOString(), reports: 0 });
      if (kind === 'listing') { saved.expires_at = days(45); }
      if (kind === 'seeker') { saved.expires_at = days(30); }
      return saved;
    },

    async remove(kind, id) {
      const k = KINDS[kind];
      const tokens = this.myTokens(kind);
      const token = tokens[id];
      if (!token) throw new Error("This wasn't posted from this browser.");
      if (!live) {
        writeJSON(k.demo, readJSON(k.demo, []).filter((p) => p.id !== id));
      } else {
        const ok = await rpc(k.del, { p_id: id, p_token: token });
        if (ok === false) throw new Error('Could not delete — it may already be gone.');
      }
      delete tokens[id]; writeJSON(k.tokens, tokens);
    },

    async markRented(id) {
      const token = this.myTokens('listing')[id];
      if (!token) throw new Error("This wasn't posted from this browser.");
      if (!live) {
        const all = readJSON(KINDS.listing.demo, []);
        const p = all.find((x) => x.id === id); if (p) p.status = 'rented';
        writeJSON(KINDS.listing.demo, all);
        return;
      }
      const ok = await rpc('set_listing_status', { p_id: id, p_token: token, p_status: 'rented' });
      if (ok === false) throw new Error('Could not update — it may already be gone.');
    },

    async report(kind, id) {
      if (this.hasReported(kind, id)) return;
      if (!live) {
        const all = readJSON(KINDS[kind].demo, []);
        const p = all.find((x) => x.id === id); if (p) p.reports += 1;
        writeJSON(KINDS[kind].demo, all);
      } else {
        await rpc(KINDS[kind].report, { p_id: id });
      }
      writeJSON(REPORTED_KEY, [...readJSON(REPORTED_KEY, []), `${kind}:${id}`]);
    },

    // Returns { name, phone } for a listing or seeker. The requester's own name and
    // phone are logged server-side to stop number-scraping.
    async revealContact(kind, id, name, phone) {
      if (!live) {
        const p = readJSON(KINDS[kind].demo, []).find((x) => x.id === id);
        if (!p) throw new Error('This post is no longer available.');
        return { name: p.contact_name, phone: p.contact_phone };
      }
      const res = await rpc('reveal_contact', { p_kind: kind, p_id: id, p_name: name, p_phone: phone });
      const row = Array.isArray(res) ? res[0] : res;
      if (!row) throw new Error('This post is no longer available.');
      return row;
    },
  };

  window.GR_STORE = Store;
})();
