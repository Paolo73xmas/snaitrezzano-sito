// Scheda "Video vincite": archivio delle foto dei biglietti VLT vincenti e creazione del video verticale.
// Le foto e l'ultimo video stanno nell'archivio privato del sito (window.nutStorage, solo sul sito web);
// i dati dei biglietti (nome, importo, rotazione, scelta, ordine) nella collezione "vincite" del database.
// Il video si crea nel browser con web/vlt-video.js (caricato solo quando serve).
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const tab = document.querySelector('#tabs button[data-t="vincite"]');
  if (!tab) return;
  const LIMITS = { 15: 8, 20: 11, 25: 15 };
  const MAX_BYTES = 20 * 1024 * 1024;
  const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const VIDEO_PATH = 'video/ultimo.mp4';
  let started = false, db = null, canWrite = false, list = [], meta = null;
  let busy = false, uploading = false, pendingRender = false, videoUrl = null;
  const thumbs = {}; let thumbsAt = 0;

  /* ---------- importi (come money() in app.py) ---------- */
  function money(value) {
    const v = String(value || '').trim().replace(/^€/, '').trim();
    if (!/^(?:\d{1,7}(?:[.,]\d{1,2})?|\d{1,3}(?:\.\d{3}){1,2}(?:,\d{1,2})?)$/.test(v)) throw new Error('Scrivi l\'importo in euro, per esempio 1.200,30.');
    let integer, cents;
    if (v.includes(',')) { const i = v.lastIndexOf(','); integer = v.slice(0, i).replace(/\./g, ''); cents = v.slice(i + 1); }
    else if (v.includes('.') && v.length - v.lastIndexOf('.') - 1 <= 2) { const i = v.lastIndexOf('.'); integer = v.slice(0, i); cents = v.slice(i + 1); }
    else { integer = v.replace(/\./g, ''); cents = ''; }
    const euros = parseInt(integer, 10), c = parseInt(cents.padEnd(2, '0'), 10);
    if (euros > 9999999 || euros * 100 + c === 0) throw new Error('Scrivi un importo positivo fino a 9.999.999,99 €.');
    return String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + String(c).padStart(2, '0');
  }
  const okMoney = v => { try { money(v); return true; } catch (e) { return false; } };

  const status = (el, text, kind) => { const n = $(el); n.textContent = text; n.className = 'note' + (kind ? ' ' + kind : ''); };
  const duration = () => (meta && LIMITS[meta.durata]) ? meta.durata : 20;
  const chosen = () => list.filter(t => t.scelto);
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  /* ---------- avvio (alla prima apertura della scheda) ---------- */
  tab.addEventListener('click', start);
  if (tab.getAttribute('aria-selected') === 'true') start();
  async function start() {
    if (started) return; started = true;
    if (!window.nutStorage) {
      $('v-off').textContent = 'La sezione Video vincite funziona solo sul sito www.snaitrezzano.it, dove le foto dei biglietti restano nell’archivio protetto.';
      $('v-off').hidden = false; $('v-main').hidden = true; return;
    }
    try {
      db = await window.claude.use('db');
      const user = await window.claude.use('user');
      canWrite = user ? await user.can('data.write') : true;
    } catch (e) { status('v-status', 'Database non disponibile: ricarica la pagina.', 'neg'); return; }
    if (!canWrite) { $('v-off').textContent = 'Il tuo account è in sola lettura: puoi creare e scaricare il video, ma non aggiungere o cambiare i biglietti.'; $('v-off').hidden = false; }
    db.collection('vincite').onSnapshot(snap => {
      const docs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      meta = docs.find(d => d.id === 'video') || null;
      list = docs.filter(d => d.id !== 'video').sort((a, b) => (a.ordine - b.ordine) || String(a.creato).localeCompare(String(b.creato)));
      const radio = document.querySelector(`input[name="v-dur"][value="${duration()}"]`); if (radio) radio.checked = true;
      // non ridisegna la lista mentre si scrive un importo: lo farà all'uscita dal campo
      if ($('v-list').contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && document.activeElement.type === 'text') pendingRender = true;
      else renderRows();
      renderLast();
      styleFromMeta();
    });
    bindStyle();
  }

  /* ---------- miniature (link firmati validi un'ora) ---------- */
  async function ensureThumbs() {
    if (Date.now() - thumbsAt > 45 * 60 * 1000) { for (const k in thumbs) delete thumbs[k]; thumbsAt = Date.now(); }
    const need = list.map(t => t.path).filter(p => p && !thumbs[p]);
    if (!need.length) return;
    try { Object.assign(thumbs, await window.nutStorage.urls(need)); } catch (e) { status('v-up', 'Impossibile mostrare le foto: ' + e.message, 'neg'); }
  }

  /* ---------- lista dei biglietti ---------- */
  async function save(t, patch) {
    Object.assign(t, patch);
    const { id, ...data } = t;
    try { await db.collection('vincite').doc(id).set(data); }
    catch (e) { status('v-up', 'Modifica non salvata: ' + e.message, 'neg'); }
  }
  async function renderRows() {
    pendingRender = false;
    await ensureThumbs();
    const ol = $('v-list'), frag = document.createDocumentFragment();
    let rank = 0;
    list.forEach((t, i) => {
      const li = document.createElement('li'); li.className = 'vrow' + (t.scelto ? ' on' : '');
      const sel = document.createElement('label'); sel.className = 'sel';
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!t.scelto; cb.disabled = !canWrite || busy;
      cb.setAttribute('aria-label', 'Mostra nel video ' + t.nome);
      const rk = document.createElement('span'); rk.textContent = t.scelto ? String(++rank) : '–';
      sel.append(cb, rk);
      cb.onchange = async () => { await save(t, { scelto: cb.checked }); renderRows(); };
      const ph = document.createElement('button'); ph.type = 'button'; ph.className = 'vthumb'; ph.setAttribute('aria-label', 'Ingrandisci ' + t.nome);
      const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy'; if (thumbs[t.path]) img.src = thumbs[t.path];
      img.style.transform = `rotate(${t.angolo || 0}deg)`; img.classList.toggle('side', (t.angolo || 0) % 180 !== 0);
      ph.append(img); ph.onclick = () => openViewer(t, ph);
      const det = document.createElement('div');
      const nm = document.createElement('p'); nm.className = 'nm'; nm.textContent = t.nome; nm.title = t.nome;
      const lab = document.createElement('label'); lab.className = 'amt'; lab.textContent = 'Importo vinto €';
      const inp = document.createElement('input'); inp.type = 'text'; inp.inputMode = 'decimal'; inp.maxLength = 32; inp.placeholder = '1.200,30';
      inp.value = t.importo || ''; inp.disabled = !canWrite || busy; inp.setAttribute('aria-label', 'Importo vinto per ' + t.nome);
      inp.classList.toggle('bad', !!t.importo && !okMoney(t.importo));
      inp.oninput = () => { inp.classList.remove('bad'); updateControls(); };
      inp.onchange = async () => {
        const v = inp.value.trim();
        if (v && !okMoney(v)) { inp.classList.add('bad'); try { money(v); } catch (e) { status('v-up', e.message, 'neg'); } return; }
        await save(t, { importo: v ? money(v) : '' }); status('v-up', 'Importo salvato.');
      };
      inp.onblur = () => { if (pendingRender) setTimeout(renderRows, 0); };
      lab.append(inp); det.append(nm, lab);
      const tools = document.createElement('div'); tools.className = 'vtools';
      const mkb = (txt, label, cls, fn, off) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.title = label; b.setAttribute('aria-label', label); if (cls) b.className = cls; b.disabled = off || !canWrite || busy; b.onclick = fn; tools.append(b); return b; };
      mkb('↑', 'Sposta su', '', () => swap(i, i - 1, 'up'), i === 0);
      mkb('↓', 'Sposta giù', '', () => swap(i, i + 1, 'down'), i === list.length - 1);
      mkb('↻', 'Ruota di 90 gradi', '', async () => {
        const a = ((t.angolo || 0) + 90) % 360;
        img.style.transform = `rotate(${a}deg)`; img.classList.toggle('side', a % 180 !== 0);
        await save(t, { angolo: a });
      });
      mkb('×', 'Elimina dall\'archivio', 'rm', () => removeTicket(t), uploading);
      li.dataset.id = t.id;
      li.append(sel, ph, det, tools); frag.append(li);
    });
    ol.replaceChildren(frag);
    $('v-empty').hidden = list.length > 0;
    updateControls();
  }
  async function swap(i, j, dir) {
    const a = list[i], b = list[j]; if (!a || !b) return;
    const oa = a.ordine, ob = b.ordine === oa ? oa + 1 : b.ordine;
    list[i] = b; list[j] = a;
    await Promise.all([save(a, { ordine: ob }), save(b, { ordine: oa })]);
    await renderRows();
    const btn = document.querySelector(`#v-list li[data-id="${a.id}"] .vtools button[aria-label="${dir === 'up' ? 'Sposta su' : 'Sposta giù'}"]`);
    if (btn && !btn.disabled) btn.focus();
  }
  async function removeTicket(t) {
    if (!confirm(`Eliminare «${t.nome}» dall'archivio? La foto verrà cancellata.`)) return;
    try {
      if (t.path) await window.nutStorage.remove([t.path]);
      await db.collection('vincite').doc(t.id).delete();
      status('v-up', 'Biglietto eliminato.');
    } catch (e) { status('v-up', 'Biglietto non eliminato: ' + e.message, 'neg'); }
  }

  /* ---------- caricamento foto ---------- */
  $('v-add').addEventListener('change', async ev => {
    const files = [...ev.target.files]; ev.target.value = '';
    if (!files.length || !canWrite) return;
    uploading = true; updateControls();
    let ok = 0; const errors = [];
    let next = list.reduce((m, t) => Math.max(m, t.ordine || 0), 0) + 1;
    for (const f of files) {
      status('v-up', `Caricamento ${ok + errors.length + 1} di ${files.length}…`);
      const ext = TYPES[f.type];
      if (!ext) { errors.push(`${f.name}: non è una foto JPG, PNG o WebP`); continue; }
      if (f.size > MAX_BYTES) { errors.push(`${f.name}: supera 20 MB`); continue; }
      try {
        await createImageBitmap(f).then(b => b.close());
        const id = newId(), path = `foto/${id}.${ext}`;
        await window.nutStorage.upload(path, f);
        const nome = (f.name.replace(/\\/g, '/').split('/').pop() || 'Biglietto').slice(0, 160);
        await db.collection('vincite').doc(id).set({ nome, path, importo: '', angolo: 0, scelto: true, ordine: next++, creato: new Date().toISOString() });
        ok++;
      } catch (e) { errors.push(`${f.name}: ${e.message || 'immagine non leggibile'}`); }
    }
    uploading = false;
    status('v-up', [ok ? (ok === 1 ? 'Foto aggiunta: scrivi l\'importo vinto.' : `Foto aggiunte: ${ok}. Scrivi gli importi vinti.`) : '', errors.length ? 'Non caricate: ' + errors.join('; ') + '.' : ''].filter(Boolean).join(' '), errors.length ? 'neg' : '');
    renderRows();
  });

  /* ---------- durata e controlli ---------- */
  $('v-dur').addEventListener('change', async ev => {
    const d = Number(ev.target.value);
    meta = { ...(meta || {}), durata: d };
    updateControls();
    if (canWrite) { const { id, ...data } = { id: 'video', ...meta }; try { await db.collection('vincite').doc('video').set(data); } catch (e) { /* la durata resta valida per questa sessione */ } }
  });
  function updateControls() {
    const sel = chosen(), n = sel.length, d = duration(), lim = LIMITS[d];
    const missing = sel.filter(t => !okMoney(t.importo)).length;
    $('v-count').textContent = n === 1 ? '1 biglietto scelto' : `${n} biglietti scelti`;
    $('v-all').textContent = n ? 'Deseleziona tutti' : 'Seleziona tutti';
    $('v-all').disabled = !canWrite || busy || uploading || !list.length;
    $('v-add').disabled = !canWrite || uploading || busy;
    $('v-add-l').classList.toggle('hide', !canWrite);
    document.querySelectorAll('#v-dur input, #v-fmt input').forEach(r => { r.disabled = busy; });
    const per = (d - 3.12) / Math.max(1, n);
    const rec = [15, 20, 25].find(x => (x - 3.12) / Math.max(1, n) >= 2.4) || 25;
    let msg, kind = '';
    if (!n) msg = 'Scegli almeno un biglietto.';
    else if (n > lim) { msg = `Con ${d} s puoi mostrare fino a ${lim} biglietti. Aumenta la durata o togli qualche biglietto.`; kind = 'warn'; }
    else if (missing) { msg = missing === 1 ? 'Manca l\'importo di un biglietto scelto.' : `Mancano gli importi di ${missing} biglietti scelti.`; kind = 'warn'; }
    else msg = `Circa ${per.toLocaleString('it-IT', { maximumFractionDigits: 1 })} s per biglietto.` + (d < rec ? ` Durata consigliata: ${rec} s.` : '');
    status('v-timing', msg, kind);
    $('v-make').disabled = busy || uploading || !n || n > lim || missing > 0;
    schedulePreview(600);
  }
  $('v-all').onclick = async () => {
    const on = !list.some(t => t.scelto);
    await Promise.all(list.filter(t => !!t.scelto !== on).map(t => save(t, { scelto: on })));
    renderRows();
  };

  /* ---------- creazione del video ---------- */
  let loader = null;
  function loadEngine() {
    if (window.VltVideo && window.Mp4Muxer) return Promise.resolve();
    const add = src => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Impossibile caricare il motore del video.')); document.head.append(s); });
    const me = document.querySelector('script[src*="vincite-ui.js"]'), ver = me && me.src.includes('?v=') ? '?v=' + me.src.split('?v=')[1] : '';
    return loader || (loader = add('vincite/mp4-muxer.js' + ver).then(() => add('vlt-video.js' + ver)).catch(e => { loader = null; throw e; }));
  }
  function showVideo(url, filename) {
    if (videoUrl && videoUrl.startsWith('blob:')) URL.revokeObjectURL(videoUrl);
    videoUrl = url;
    $('v-video').src = url; $('v-dl').href = url; $('v-dl').download = filename;
    $('v-result').hidden = false;
  }
  const stamp = d => d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }) + ', ' + d.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  function renderLast() {
    const p = $('v-last'); p.replaceChildren();
    if (!meta || !meta.creato || !meta.path) return;
    p.append(`Ultimo video salvato: ${stamp(new Date(meta.creato))}, ${meta.biglietti} ${meta.biglietti === 1 ? 'biglietto' : 'biglietti'}, ${meta.durataVideo || meta.durata} s, ${meta.formatoVideo || '640 × 1920'}. `);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn alt'; b.textContent = 'Apri'; b.style.marginLeft = '8px';
    b.onclick = async () => {
      try { const name = 'video-vincite-' + meta.creato.slice(0, 10) + '.mp4'; showVideo(await window.nutStorage.link(meta.path, name), name); }
      catch (e) { status('v-status', 'Impossibile aprire il video salvato: ' + e.message, 'neg'); }
    };
    p.append(b);
  }
  $('v-make').onclick = async () => {
    const sel = chosen(), d = duration();
    if (!sel.length || sel.length > LIMITS[d]) return;
    busy = true; renderRows(); $('v-progress').hidden = false; $('v-progress').value = 0;
    try {
      status('v-status', 'Caricamento del motore video…');
      await loadEngine();
      if (!(await window.VltVideo.supported())) throw new Error('Questo browser non sa creare video MP4. Usa Chrome o Edge aggiornati, su computer.');
      status('v-status', 'Lettura delle foto…');
      const tickets = [];
      for (const t of sel) tickets.push({ blob: await getBlob(t.path), amount: '€ ' + money(t.importo), angle: t.angolo || 0 });
      const blob = await window.VltVideo.render(tickets, d, (pct, text) => { $('v-progress').value = pct; status('v-status', text); }, null, style, await stickerBlob());
      const when = new Date(), name = 'video-vincite-' + when.toISOString().slice(0, 10) + '.mp4';
      showVideo(URL.createObjectURL(blob), name);
      if (canWrite) {
        status('v-status', 'Video pronto. Salvataggio nell\'archivio…');
        try {
          await window.nutStorage.upload(VIDEO_PATH, blob);
          const m = { ...(meta || {}), durata: d, durataVideo: d, formatoVideo: (style && style.formato === 'grande') ? '640 × 1920' : '344 × 1032', path: VIDEO_PATH, creato: when.toISOString(), biglietti: sel.length };
          await db.collection('vincite').doc('video').set(m);
          status('v-status', 'Video pronto e salvato. Scaricalo e mettilo in loop sullo schermo.');
        } catch (e) { status('v-status', 'Video pronto, ma non salvato nell\'archivio: ' + e.message + '. Puoi comunque scaricarlo.', 'warn'); }
      } else status('v-status', 'Video pronto. Scaricalo e mettilo in loop sullo schermo.');
    } catch (e) { status('v-status', e.message || 'Video non creato.', 'neg'); }
    finally { busy = false; $('v-progress').hidden = true; renderRows(); }
  };

  /* ---------- pannello "Personalizza il video" con anteprima ---------- */
  const PRESETS = {
    ora: { rulli: 'normali', scintille: 'normali', portafortuna: true, effetto: 'pulsa', transizione: 'morbida', biglietto: 'normale', importo: 'normale', mascotte: 'nessuna', lati: 'sinistra', moto: 'saltella', titoli: 'misto' },
    sobrio: { rulli: 'lenti', scintille: 'poche', portafortuna: false, effetto: 'fisso', transizione: 'morbida', biglietto: 'grande', importo: 'normale', mascotte: 'nessuna' },
    acceso: { rulli: 'veloci', scintille: 'tante', portafortuna: true, effetto: 'pulsa', transizione: 'rapida', biglietto: 'normale', importo: 'grande', mascotte: 'moneta', lati: 'entrambi', moto: 'balla' }
  };
  let style = null, styleLoaded = false, stylePending = false, styleTimer = null, prevTimer = null, prevBusy = false, prevAgain = false;
  const blobs = new Map();
  const getBlob = async path => { if (!blobs.has(path)) blobs.set(path, window.nutStorage.download(path).catch(e => { blobs.delete(path); throw e; })); return blobs.get(path); };
  const stickerBlob = async () => (style && style.mascotte === 'mia' && style.immagine) ? getBlob(style.immagine).catch(() => null) : null;
  function defaults() { return JSON.parse(JSON.stringify({ formato: 'schermo', tema: 'oro', titoli: 'misto', rulli: 'normali', scintille: 'normali', portafortuna: true, biglietto: 'normale', importo: 'normale', effetto: 'pulsa', transizione: 'morbida', mascotte: 'nessuna', lati: 'sinistra', moto: 'saltella', immagine: '', testi: { riga1: 'QUESTA', riga2: 'SETTIMANA', riga3: 'BIGLIETTI', riga4: 'VINCENTI', banda: 'BONUS', citta: 'TREZZANO SUL NAVIGLIO', sopra: 'VIDEOLOTTERY', pannello: 'VINCITA VIDEOLOTTERY' } })); }
  function styleFromMeta() {
    if (styleLoaded && (stylePending || $('v-style').contains(document.activeElement))) return;
    const d = defaults(), m = (meta && meta.stile) || {};
    style = { ...d, ...m, testi: { ...d.testi, ...(m.testi || {}) } };
    styleLoaded = true; fillForm(); schedulePreview();
  }
  function fillForm() {
    document.querySelectorAll('#v-style [data-k]').forEach(el => { if (el.type === 'checkbox') el.checked = !!style[el.dataset.k]; else el.value = style[el.dataset.k]; el.disabled = !canWrite; });
    document.querySelectorAll('#v-style [data-t]').forEach(el => { el.value = style.testi[el.dataset.t]; el.disabled = !canWrite; });
    document.querySelectorAll('#v-style [data-preset]').forEach(b => { b.disabled = !canWrite; });
    document.querySelectorAll('input[name="v-fmt"]').forEach(r => { r.checked = r.value === style.formato; });
    const mine = style.mascotte === 'mia';
    $('v-stk-l').hidden = !mine || !canWrite; $('v-stk').disabled = !canWrite;
    document.querySelector('#v-style [data-k="lati"]').disabled = !canWrite || style.mascotte === 'nessuna';
    document.querySelector('#v-style [data-k="moto"]').disabled = !canWrite || style.mascotte === 'nessuna';
    if (mine && !style.immagine) status('v-prev-msg', 'Carica la tua immagine per vedere il personaggio.', 'warn');
  }
  function styleChanged() {
    fillForm(); schedulePreview();
    if (!canWrite) return;
    clearTimeout(styleTimer); stylePending = true;
    styleTimer = setTimeout(async () => {
      try { await db.collection('vincite').doc('video').set({ ...(meta || {}), durata: duration(), stile: style }); }
      catch (e) { status('v-prev-msg', 'Scelte non salvate: ' + e.message, 'neg'); }
      finally { stylePending = false; }
    }, 700);
  }
  function bindStyle() {
    $('v-fmt').addEventListener('change', ev => { style.formato = ev.target.value; styleChanged(); });
    $('v-style').addEventListener('change', ev => {
      const el = ev.target;
      if (el.dataset.k) { style[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; styleChanged(); }
      else if (el.dataset.t) { style.testi[el.dataset.t] = el.value.toUpperCase().replace(/\s+/g, ' ').trim(); el.value = style.testi[el.dataset.t]; styleChanged(); }
      else if (el.name === 'v-mom') schedulePreview(0);
    });
    $('v-style').addEventListener('input', ev => { if (ev.target.dataset.t) { style.testi[ev.target.dataset.t] = ev.target.value.toUpperCase().replace(/\s+/g, ' ').trim(); schedulePreview(); } });
    document.querySelectorAll('#v-style [data-preset]').forEach(b => b.addEventListener('click', () => { Object.assign(style, PRESETS[b.dataset.preset]); styleChanged(); status('v-prev-msg', 'Tono applicato: «' + b.textContent + '». Puoi ritoccare ogni voce.'); }));
    $('v-stk').addEventListener('change', async ev => {
      const f = ev.target.files[0]; ev.target.value = '';
      if (!f) return;
      if (!TYPES[f.type] || f.size > 5 * 1024 * 1024) { status('v-prev-msg', 'Usa un PNG, WebP o JPG fino a 5 MB.', 'neg'); return; }
      try {
        await createImageBitmap(f).then(b => b.close());
        status('v-prev-msg', 'Caricamento dell’immagine…');
        const path = `adesivi/${newId()}.${TYPES[f.type]}`, old = style.immagine;
        await window.nutStorage.upload(path, f); blobs.set(path, Promise.resolve(f));
        style.immagine = path; styleChanged();
        if (old) window.nutStorage.remove([old]).catch(() => {});
        status('v-prev-msg', 'Immagine caricata.');
      } catch (e) { status('v-prev-msg', 'Immagine non caricata: ' + (e.message || 'file non leggibile'), 'neg'); }
    });
  }
  // biglietto finto per l'anteprima quando l'archivio è vuoto
  let sampleBlob = null;
  async function sample() {
    if (sampleBlob) return sampleBlob;
    const c = document.createElement('canvas'); c.width = 800; c.height = 520; const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 800, 520); x.fillStyle = '#222'; x.font = 'bold 44px sans-serif'; x.fillText('Foto del biglietto', 60, 120);
    for (let i = 0; i < 46; i++) x.fillRect(80 + i * 14, 220, i % 3 ? 5 : 9, 160);
    sampleBlob = await new Promise(r => c.toBlob(r, 'image/png')); return sampleBlob;
  }
  function schedulePreview(delay = 350) {
    if (!style || !window.nutStorage) return;
    clearTimeout(prevTimer); prevTimer = setTimeout(drawPreview, delay);
  }
  async function drawPreview() {
    if (prevBusy) { prevAgain = true; return; }
    prevBusy = true;
    try {
      await loadEngine();
      const sel = chosen().slice(0, LIMITS[25]), d = Math.max(duration(), sel.length > LIMITS[duration()] ? 25 : 0);
      const tickets = [];
      for (const t of (sel.length ? sel : [null])) {
        tickets.push(t ? { blob: await getBlob(t.path), key: t.path, angle: t.angolo || 0, amount: '€ ' + (okMoney(t.importo) ? money(t.importo) : '1.000,00') }
                       : { blob: await sample(), key: 'esempio', angle: 0, amount: '€ 1.000,00' });
      }
      const which = (document.querySelector('input[name="v-mom"]:checked') || {}).value || 'apertura';
      const frame = await window.VltVideo.still(tickets, d, window.VltVideo.moment(d, tickets.length, which), style, await stickerBlob());
      $('v-prev').getContext('2d').drawImage(frame, 0, 0);
      if (!sel.length) status('v-prev-msg', 'Anteprima con un biglietto di esempio.');
      else if ($('v-prev-msg').textContent.startsWith('Anteprima con')) status('v-prev-msg', '');
    } catch (e) { status('v-prev-msg', 'Anteprima non disponibile: ' + (e.message || e), 'neg'); }
    finally { prevBusy = false; if (prevAgain) { prevAgain = false; schedulePreview(0); } }
  }

  /* ---------- foto grande con ingrandimento ---------- */
  const dlg = $('v-viewer'), stage = $('v-stage'), cnv = $('v-canvas');
  let scale = 1, fit = true, ready = false, version = 0;
  function zoomTo(s) {
    if (!ready || !dlg.open) return;
    scale = Math.min(4, Math.max(.05, s));
    cnv.style.width = Math.round(cnv.width * scale) + 'px'; cnv.style.height = Math.round(cnv.height * scale) + 'px';
    $('v-zoom').textContent = Math.round(scale * 100) + '%';
    $('v-in').disabled = scale >= 4; $('v-out').disabled = scale <= .05;
    stage.scrollTo((stage.scrollWidth - stage.clientWidth) / 2, (stage.scrollHeight - stage.clientHeight) / 2);
  }
  const fitAll = () => { fit = true; zoomTo(Math.min((stage.clientWidth - 24) / cnv.width, (stage.clientHeight - 24) / cnv.height)); };
  const manual = s => { fit = false; zoomTo(s); };
  async function openViewer(t, trigger) {
    const v = ++version; ready = false; cnv.hidden = true;
    $('v-vtitle').textContent = t.nome; $('v-vmsg').textContent = 'Caricamento della foto…'; $('v-vmsg').hidden = false; $('v-zoom').textContent = '';
    dlg.querySelectorAll('.vzoom button').forEach(b => { b.disabled = true; });
    dlg.showModal();
    dlg.addEventListener('close', () => trigger.focus(), { once: true });
    try {
      const bmp = await createImageBitmap(await window.nutStorage.download(t.path), { imageOrientation: 'from-image' });
      if (!dlg.open || v !== version) { bmp.close(); return; }
      const a = t.angolo || 0, q = a % 180 !== 0;
      cnv.width = q ? bmp.height : bmp.width; cnv.height = q ? bmp.width : bmp.height;
      cnv.setAttribute('aria-label', t.nome);
      const c = cnv.getContext('2d'); c.translate(cnv.width / 2, cnv.height / 2); c.rotate(a * Math.PI / 180); c.drawImage(bmp, -bmp.width / 2, -bmp.height / 2); bmp.close();
      ready = true; cnv.hidden = false; $('v-vmsg').hidden = true;
      dlg.querySelectorAll('.vzoom button').forEach(b => { b.disabled = false; });
      fitAll();
    } catch (e) { if (v === version) $('v-vmsg').textContent = 'Impossibile aprire la foto di questo biglietto.'; }
  }
  $('v-vclose').onclick = () => dlg.close();
  $('v-fit').onclick = fitAll;
  $('v-one').onclick = () => manual(1);
  $('v-in').onclick = () => manual(scale * 1.4);
  $('v-out').onclick = () => manual(scale / 1.4);
  window.addEventListener('resize', () => { if (dlg.open && ready && fit) fitAll(); });
  window.addEventListener('beforeunload', e => { if (busy || uploading) { e.preventDefault(); e.returnValue = ''; } });
})();
