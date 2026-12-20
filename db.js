// Capa de datos: Supabase (auth + tablas + funciones). app.js solo usa window.DB.
window.DB = (() => {
  const C = window.DOSBE_CONFIG;
  const sb = window.supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true } });
  const TABLE = { commissionPayments: 'commission_payments' };
  const tbl = c => TABLE[c] || c;
  const clean = m => String(m || 'Error').replace(/^[A-ZÑ]+: /, '');
  const toEmail = u => (u.includes('@') ? u : u + '@' + C.emailDomain).trim().toLowerCase();
  return {
    async session() { return (await sb.auth.getSession()).data.session; },
    onAuth(cb) { sb.auth.onAuthStateChange((ev, s) => cb(ev, s)); },
    async signIn(user, pass) {
      const { data, error } = await sb.auth.signInWithPassword({ email: toEmail(user), password: pass });
      if (error) throw new Error(/invalid/i.test(error.message) ? 'Usuario o contraseña incorrectos' : /banned/i.test(error.message) ? 'Usuario desactivado' : error.message);
      return data.session;
    },
    async signOut() { await sb.auth.signOut(); },
    async changeMyPassword(pw) { const { error } = await sb.auth.updateUser({ password: pw }); if (error) throw new Error(error.message); },
    async profile(uid) { const { data, error } = await sb.from('profiles').select('*').eq('id', uid).maybeSingle(); if (error) throw error; return data; },
    async loadAll(col) {
      const out = []; for (let from = 0; ; from += 1000) {
        const { data, error } = await sb.from(tbl(col)).select('id,data').range(from, from + 999);
        if (error) throw new Error(clean(error.message)); out.push(...data); if (data.length < 1000) break;
      } return out;
    },
    async upsert(col, rows) { for (let i = 0; i < rows.length; i += 200) { const { error } = await sb.from(tbl(col)).upsert(rows.slice(i, i + 200)); if (error) throw new Error(clean(error.message)); } },
    async update(col, id, data) {
      const { data: r, error } = await sb.from(tbl(col)).update({ data }).eq('id', id).select('id');
      if (error) throw new Error(clean(error.message)); if (!r.length) throw new Error('No tenés permiso para cambiar esto, o ya no existe');
    },
    async rpc(name, args) { const { data, error } = await sb.rpc(name, args); if (error) throw new Error(clean(error.message)); return data; },
    async adminUsers(body) {
      const { data, error } = await sb.functions.invoke('admin-users', { body });
      if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch (_) {} throw new Error(m); }
      return data;
    },
    async select(table, cols, opt = {}) {
      let q = sb.from(table).select(cols || '*');
      for (const [k, v] of Object.entries(opt.eq || {})) q = q.eq(k, v);
      if (opt.in) q = q.in(opt.in[0], opt.in[1]);
      if (opt.gte) q = q.gte(opt.gte[0], opt.gte[1]);
      if (opt.order) q = q.order(opt.order[0], { ascending: !!opt.order[1] });
      if (opt.limit) q = q.limit(opt.limit);
      const { data, error } = await q; if (error) throw new Error(clean(error.message)); return data;
    },
    async updateRow(table, id, patch) { const { error } = await sb.from(table).update(patch).eq('id', id); if (error) throw new Error(clean(error.message)); },
    subscribe(cols, cb) {
      const ch = sb.channel('dosbe-cambios');
      cols.forEach(c => ch.on('postgres_changes', { event: '*', schema: 'public', table: tbl(c) }, p => cb(c, p.eventType, p.new, p.old)));
      ch.subscribe(); return ch;
    }
  };
})();
