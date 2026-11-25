// Data layer: talks to Supabase's REST API with plain fetch (no SDK needed),
// or falls back to localStorage in demo mode.
(function () {
  const cfg = window.GR_CONFIG || {};
  const live = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY);
  const TOKENS_KEY = 'gr_my_pins';   // { [pinId]: deleteToken }
  const DEMO_KEY = 'gr_demo_pins';
  const REPORTED_KEY = 'gr_reported';

  const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const writeJSON = (k, v) => localStorage.setItem(k, JSON.stringify(v));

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
        if (j.code === '23514') msg = "That doesn't look right — check the rent and that the spot is inside Gurgaon.";
        else if (j.code === 'P0001' && j.message) msg = j.message; // our own friendly errors (e.g. rate limit)
        else if (r.status >= 500) msg = 'The server had a problem. Please try again in a minute.';
      } catch {}
      throw new Error(msg);
    }
    const text = await r.text();
    return text ? JSON.parse(text) : null;
  }

  const round3 = (n) => Math.round(n * 1000) / 1000;

  const Store = {
    live,

    myTokens() { return readJSON(TOKENS_KEY, {}); },
    isMine(id) { return Boolean(this.myTokens()[id]); },
    hasReported(id) { return readJSON(REPORTED_KEY, []).includes(id); },

    async list() {
      if (!live) return readJSON(DEMO_KEY, []).filter((p) => p.reports < 3);
      const all = [];
      const page = 1000;
      for (let from = 0; ; from += page) {
        const r = await fetch(
          `${cfg.SUPABASE_URL}/rest/v1/public_pins?select=*&order=created_at.desc`,
          { headers: { ...headers(), Range: `${from}-${from + page - 1}` } },
        );
        if (!r.ok) throw new Error(`Could not load rents (${r.status})`);
        const rows = await r.json();
        all.push(...rows);
        if (rows.length < page) break;
      }
      return all;
    },

    async add(pin) {
      let id, token, saved;
      if (!live) {
        id = crypto.randomUUID(); token = crypto.randomUUID();
        saved = { ...pin, id, lat: round3(pin.lat), lng: round3(pin.lng), created_at: new Date().toISOString(), reports: 0 };
        const all = readJSON(DEMO_KEY, []); all.unshift(saved); writeJSON(DEMO_KEY, all);
      } else {
        const res = await rpc('add_pin', {
          p_lat: pin.lat, p_lng: pin.lng, p_bhk: pin.bhk, p_rent: pin.rent,
          p_property_type: pin.property_type, p_furnishing: pin.furnishing,
          p_society: pin.society, p_maintenance_included: pin.maintenance_included,
          p_deposit_months: pin.deposit_months, p_power_backup: pin.power_backup,
          p_parking: pin.parking, p_tenant_type: pin.tenant_type, p_note: pin.note,
          p_is_outlier: pin.is_outlier,
        });
        const row = Array.isArray(res) ? res[0] : res;
        id = row.id; token = row.delete_token;
        saved = { ...pin, id, lat: round3(pin.lat), lng: round3(pin.lng), created_at: new Date().toISOString(), reports: 0 };
      }
      const t = this.myTokens(); t[id] = token; writeJSON(TOKENS_KEY, t);
      return saved;
    },

    async remove(id) {
      const tokens = this.myTokens();
      const token = tokens[id];
      if (!token) throw new Error("This pin wasn't added from this browser.");
      if (!live) {
        writeJSON(DEMO_KEY, readJSON(DEMO_KEY, []).filter((p) => p.id !== id));
      } else {
        const ok = await rpc('delete_pin', { p_id: id, p_token: token });
        if (ok === false) throw new Error('Could not delete — it may already be gone.');
      }
      delete tokens[id]; writeJSON(TOKENS_KEY, tokens);
    },

    async report(id) {
      if (this.hasReported(id)) return;
      if (!live) {
        const all = readJSON(DEMO_KEY, []);
        const p = all.find((x) => x.id === id); if (p) p.reports += 1;
        writeJSON(DEMO_KEY, all);
      } else {
        await rpc('report_pin', { p_id: id });
      }
      writeJSON(REPORTED_KEY, [...readJSON(REPORTED_KEY, []), id]);
    },
  };

  window.GR_STORE = Store;
})();
