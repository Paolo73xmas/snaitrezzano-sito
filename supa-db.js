// Versione sito web (www.snaitrezzano.it): accesso con email e password tramite Supabase Auth
// e documenti nella tabella public.contab_docs (protetta da RLS: solo le email in contab_utenti).
// Offre a app.js la stessa interfaccia del database dell'artifact (collection/doc/onSnapshot/set/add/delete).
(function () {
  const URL = 'https://idklfzwgzvjmuqnqnqxh.supabase.co';
  const KEY = 'sb_publishable_GmbOdJrNocQrjHD97mqhfQ_Ce0WnK4a'; // chiave pubblica: i dati sono protetti dalle regole RLS
  const sb = window.supabase.createClient(URL, KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  const COLS = ['g12', 'g28', 'vlt', 'slot', 'invest', 'costi', 'vincite'];
  const cache = {}; COLS.forEach(c => cache[c] = {});
  const subs = {};
  let ruolo = null, ready, readyResolve;
  ready = new Promise(r => readyResolve = r);

  /* ---------- schermata di accesso ---------- */
  const css = document.createElement('style');
  css.textContent = `
  #login{position:fixed;inset:0;z-index:50;background:var(--bg);display:grid;place-items:center;padding:16px}
  #login[hidden],#login [hidden]{display:none!important}
  #login form{width:min(380px,100%);display:grid;gap:12px}
  #login h1{margin-bottom:0}#login p{margin:0;color:var(--mute)}
  #login label{display:grid;gap:4px;font-size:14px;color:var(--mute)}
  #login input{min-height:44px}
  #login .row{display:flex;gap:16px;flex-wrap:wrap}
  #login .lnk{background:none;border:0;color:var(--teal);font:inherit;font-size:14px;padding:8px 0;cursor:pointer;text-decoration:underline}
  #login .lnk:hover{text-decoration-thickness:2px}
  #login .msg{min-height:1.5em;font-size:14px}#login .msg.err{color:var(--red)}
  #userbar{display:flex;gap:12px;align-items:center;font-size:14px;color:var(--mute)}
  #userbar button{background:none;border:1px solid var(--rule);border-radius:4px;color:var(--ink);font:inherit;font-size:14px;padding:8px 12px;cursor:pointer;min-height:36px}
  #userbar button:hover{background:var(--panel)}#userbar button:active{background:var(--rule)}`;
  document.head.appendChild(css);
  const box = document.createElement('div');
  box.id = 'login'; box.hidden = true;
  box.innerHTML = `<form novalidate>
    <h1>NUT-NUT Contabilità SNAI</h1>
    <p id="lg-sub">Accedi con la tua email e password.</p>
    <label id="lg-mail-l">Email<input id="lg-mail" type="email" autocomplete="username" required></label>
    <label id="lg-pw-l">Password<input id="lg-pw" type="password" autocomplete="current-password" required></label>
    <button class="btn" id="lg-go" type="submit">Accedi</button>
    <div class="row"><button class="lnk" type="button" id="lg-new">Primo accesso: crea la password</button>
    <button class="lnk" type="button" id="lg-forgot">Password dimenticata</button></div>
    <div class="msg" id="lg-msg" role="status"></div></form>`;
  document.body.appendChild(box);
  const q = id => document.getElementById(id);
  let mode = 'in'; // in | new | reset
  const msg = (t, err) => { q('lg-msg').textContent = t; q('lg-msg').className = 'msg' + (err ? ' err' : ''); };
  function setMode(m) {
    mode = m;
    q('lg-sub').textContent = { in: 'Accedi con la tua email e password.', new: 'Primo accesso: scegli una password (almeno 8 caratteri). Riceverai una email di conferma.', reset: 'Scegli la nuova password.' }[m];
    q('lg-go').textContent = { in: 'Accedi', new: 'Crea account', reset: 'Salva la nuova password' }[m];
    q('lg-mail-l').hidden = m === 'reset';
    q('lg-pw').autocomplete = m === 'in' ? 'current-password' : 'new-password';
    q('lg-new').textContent = m === 'in' ? 'Primo accesso: crea la password' : 'Torna all\'accesso';
    q('lg-forgot').hidden = m !== 'in';
    msg('');
  }
  q('lg-new').onclick = () => setMode(mode === 'in' ? 'new' : 'in');
  q('lg-forgot').onclick = async () => {
    const email = q('lg-mail').value.trim().toLowerCase();
    if (!email) return msg('Scrivi prima la tua email.', true);
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    msg(error ? 'Invio non riuscito: ' + error.message : 'Se l\'email è registrata, riceverai un link per cambiare la password.', !!error);
  };
  box.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const email = q('lg-mail').value.trim().toLowerCase(), password = q('lg-pw').value;
    if (password.length < 8) return msg('La password deve avere almeno 8 caratteri.', true);
    q('lg-go').disabled = true;
    try {
      if (mode === 'in') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (!error) { msg('Accesso in corso…'); await afterLogin(); }
        else msg(error.message === 'Invalid login credentials' ? 'Email o password non corretti.' : error.message === 'Email not confirmed' ? 'Devi prima confermare l\'email: controlla la posta.' : error.message, true);
      } else if (mode === 'new') {
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) msg(error.message.includes('already') ? 'Questa email ha già un account: usa "Password dimenticata".' : error.message, true);
        else if (!data.session) msg('Controlla la posta e clicca il link di conferma, poi accedi.');
      } else {
        const { error } = await sb.auth.updateUser({ password });
        if (error) msg(error.message, true); else { setMode('in'); history.replaceState(null, '', location.pathname); await afterLogin(); }
      }
    } finally { q('lg-go').disabled = false; }
  };

  /* ---------- dati ---------- */
  const snap = c => ({ metadata: { fromCache: false }, docs: Object.keys(cache[c]).map(id => ({ id, data: () => JSON.parse(JSON.stringify(cache[c][id])) })) });
  const notify = c => (subs[c] || []).forEach(cb => cb(snap(c)));
  let channel = null;
  async function loadAll() {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('contab_docs').select('collezione,id,data').range(from, from + 999);
      if (error) throw error;
      rows.push(...data); if (data.length < 1000) break;
    }
    COLS.forEach(c => cache[c] = {});
    for (const r of rows) if (cache[r.collezione]) cache[r.collezione][r.id] = r.data;
    COLS.forEach(notify);
    if (!channel) channel = sb.channel('contab').on('postgres_changes', { event: '*', schema: 'public', table: 'contab_docs' }, p => {
      const r = p.eventType === 'DELETE' ? p.old : p.new;
      if (!r || !cache[r.collezione]) { loadAll().catch(() => {}); return; }
      if (p.eventType === 'DELETE') delete cache[r.collezione][r.id]; else cache[r.collezione][r.id] = r.data;
      notify(r.collezione);
    }).subscribe();
  }
  const fail = error => { const e = new Error(error.message); e.code = error.code === '42501' ? 'permission_denied' : (error.code || 'error'); return e; };
  async function write(c, id, val) {
    await ready;
    if (val === undefined) {
      const { error } = await sb.from('contab_docs').delete().eq('collezione', c).eq('id', id);
      if (error) throw fail(error);
      delete cache[c][id];
    } else {
      const v = JSON.parse(JSON.stringify(val));
      const { error } = await sb.from('contab_docs').upsert({ collezione: c, id, data: v });
      if (error) throw fail(error);
      cache[c][id] = v;
    }
    notify(c);
  }
  const docRef = (c, id) => ({ set: v => write(c, id, v), delete: () => write(c, id, undefined) });
  const db = {
    collection: c => ({
      doc: id => docRef(c, id),
      add: v => write(c, Date.now().toString(36) + Math.random().toString(36).slice(2, 7), v),
      onSnapshot(cb) { (subs[c] = subs[c] || []).push(cb); ready.then(() => cb(snap(c))); return () => { subs[c] = subs[c].filter(f => f !== cb); }; }
    }),
    doc: p => { const i = p.indexOf('/'); return docRef(p.slice(0, i), p.slice(i + 1)); }
  };

  /* ---------- sessione ---------- */
  function userBar(email) {
    let bar = q('userbar');
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'userbar';
      bar.innerHTML = '<span id="ub-mail"></span><button type="button" id="ub-out">Esci</button>';
      (document.querySelector('header .top') || document.querySelector('header .wrap') || document.body).appendChild(bar);
      q('ub-out').onclick = async () => { await sb.auth.signOut(); location.reload(); };
    }
    q('ub-mail').textContent = email + (ruolo === 'lettura' ? ' (sola lettura)' : '');
  }
  async function afterLogin() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { box.hidden = false; return; }
    if (ruolo) { box.hidden = true; return; } // già entrato
    const { data, error } = await sb.from('contab_utenti').select('ruolo').maybeSingle();
    if (error || !data) {
      box.hidden = false; msg(`L'account ${session.user.email} non è autorizzato a vedere la contabilità. Chiedi al titolare di abilitarlo.`, true);
      await sb.auth.signOut(); return;
    }
    ruolo = data.ruolo; box.hidden = true; userBar(session.user.email);
    try { await loadAll(); } catch (e) { const s = document.getElementById('status'); if (s) s.textContent = 'Errore nel caricamento dei dati: ' + e.message; }
    readyResolve();
  }
  // niente chiamate a Supabase dentro questo callback (blocca il lock di autenticazione): si rimanda con setTimeout
  sb.auth.onAuthStateChange((ev) => {
    if (ev === 'PASSWORD_RECOVERY') setTimeout(() => { box.hidden = false; setMode('reset'); }, 0);
  });
  afterLogin();

  window.claude = {
    use: async name => {
      if (name === 'db') { await ready; return db; }
      if (name === 'user') { await ready; return { can: async p => p !== 'data.write' || ruolo === 'completo' }; }
      return null; // la lettura degli screenshot con l'AI esiste solo dentro Claude
    }
  };
  // archivio privato delle foto dei biglietti e dei video (bucket contab-vincite, regole RLS come contab_docs)
  const BUCKET = 'contab-vincite';
  window.nutStorage = {
    async upload(path, blob) {
      await ready;
      const { error } = await sb.storage.from(BUCKET).upload(path, blob, { upsert: true, contentType: blob.type || undefined, cacheControl: '60' });
      if (error) throw fail(error);
    },
    async urls(paths, seconds = 3600) {
      await ready;
      if (!paths.length) return {};
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrls(paths, seconds);
      if (error) throw fail(error);
      const out = {}; for (const r of data) if (r.signedUrl) out[r.path] = r.signedUrl;
      return out;
    },
    async link(path, filename) {
      await ready;
      const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600, filename ? { download: filename } : undefined);
      if (error) throw fail(error);
      return data.signedUrl;
    },
    async download(path) {
      await ready;
      const { data, error } = await sb.storage.from(BUCKET).download(path);
      if (error) throw fail(error);
      return data;
    },
    async remove(paths) {
      await ready;
      const { error } = await sb.storage.from(BUCKET).remove(paths);
      if (error) throw fail(error);
    }
  };
})();
