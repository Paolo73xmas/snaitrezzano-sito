{
'use strict';
const P = window.SnaiParsers, C = window.Calc;
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// separatore delle migliaia anche sotto 10.000 (Intl it-IT lo omette per 4 cifre)
const grp = (x, d) => { const neg = x < 0, [i, f] = Math.abs(x).toFixed(d).split('.'); return (neg ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (f ? ',' + f : ''); };
const nf0 = { format: x => grp(Math.round(x) || 0, 0) };
const nf2 = { format: x => grp(x || 0, 2) };
const eur = x => (x == null || isNaN(x)) ? '–' : nf0.format(Math.round(x)) + ' €';
const eur2 = x => (x == null || isNaN(x)) ? '–' : nf2.format(x) + ' €';
const sgn = x => x < -0.5 ? 'neg' : (x > 0.5 ? 'pos' : '');
const dIt = s => s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';
const MB = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
const today = () => { const d = new Date(); return d.getFullYear(); };

const S = { g12: [], g28: [], vlt: [], slot: [], invest: [], costi: {}, costiVer: {}, year: today(), loaded: new Set(), seen: new Set(), ready: false, canWrite: true };
let db = null;
// messaggi generali: banner in alto, sempre visibile (non più nel piè di pagina)
const status = t => { $('status-text').textContent = t; $('status').hidden = !t; };
$('status-close').onclick = () => status('');
// importi scritti all'italiana: "4.250" = 4250, "4.250,50" = 4250.5, "0,5" = 0.5
function numIt(raw) {
  let t = String(raw ?? '').replace(/[€\s]/g, '');
  if (t === '') return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
const showIt = v => v == null || v === '' ? '' : String(v).replace('.', ',');

/* ---------- schede ---------- */
const tabs = [...document.querySelectorAll('#tabs button')];
for (const b of tabs) b.onclick = () => {
  for (const x of tabs) { x.setAttribute('aria-selected', x === b); $('t-' + x.dataset.t).classList.toggle('hide', x !== b); }
  render();
};
$('year').onchange = e => { S.year = +e.target.value; render(); };

/* ---------- database ---------- */
const COLS = ['g12', 'g28', 'vlt', 'slot', 'invest', 'costi'];
async function boot() {
  try { db = await window.claude?.use?.('db'); } catch (e) { db = null; }
  if (!db) { S.ready = true; render(); $('coverage').innerHTML = '<li>Database non disponibile: ricarica la pagina.</li>'; return; }
  try {
    const user = await window.claude.use('user');
    const w = user && user.can ? await user.can('data.write') : null;
    if (w === false) S.canWrite = false;
  } catch (e) { /* nessuna informazione: si prova a scrivere */ }
  const timer = setTimeout(() => { if (S.loaded.size < COLS.length) status('I dati non arrivano ancora dal database: potrebbero non essere aggiornati.'); }, 10000);
  for (const c of COLS) {
    db.collection(c).onSnapshot(snap => {
      if (c === 'costi') {
        S.costi = {}; S.costiVer = {};
        for (const d of snap.docs) S.costi[d.id] = d.data();
      } else S[c] = snap.docs.map(d => Object.assign({ id: d.id }, d.data()));
      S.seen.add(c); if (S.seen.size === COLS.length) S.ready = true;
      if (!snap.metadata.fromCache) S.loaded.add(c);
      if (S.loaded.size === COLS.length) { clearTimeout(timer); if ($('status-text').textContent.startsWith('I dati non arrivano')) status(''); }
      render();
    }, err => { clearTimeout(timer); status('Errore del database (' + err.code + '): ricarica la pagina più tardi.'); });
  }
}

/* ---------- grafici SVG ---------- */
function niceTicks(lo, hi, n = 5) {
  if (lo === hi) { hi = lo + 1; }
  const raw = (hi - lo) / n, p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, t = [];
  for (let v = a; v <= b + step / 2; v += step) t.push(Math.round(v));
  return t;
}
const kfmt = v => Math.abs(v) >= 1000 ? nf0.format(v / 1000) + 'k' : nf0.format(v);
// interpolazione monotona (Fritsch-Carlson): la curva non supera mai i valori reali dei mesi
function smooth(pts) {
  const n = pts.length;
  if (n < 2) return n ? `M${pts[0][0]},${pts[0][1]}` : '';
  const dx = [], sl = [], t = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; sl[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
  t[0] = sl[0]; t[n - 1] = sl[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = sl[i - 1] * sl[i] <= 0 ? 0 : (sl[i - 1] + sl[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (sl[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / sl[i], b = t[i + 1] / sl[i], h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * sl[i]; t[i + 1] = k * b * sl[i]; }
  }
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const p1 = pts[i], p2 = pts[i + 1], h3 = dx[i] / 3;
    d += ` C${(p1[0] + h3).toFixed(1)},${(p1[1] + t[i] * h3).toFixed(1)} ${(p2[0] - h3).toFixed(1)},${(p2[1] - t[i + 1] * h3).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
const charts = {};
function chart(id, cfg) {
  charts[id] = cfg;
  const el = $(id);
  if (!el._ro) { el._ro = new ResizeObserver(() => drawChart(id)); el._ro.observe(el); }
  drawChart(id);
  const lg = $(cfg.legend);
  if (lg) lg.innerHTML = [...(cfg.bars || []).map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`),
    ...cfg.lines.map(s => `<span><i class="ln" style="background:${s.color}"></i>${esc(s.name)}</span>`)].join('');
}
function drawChart(id) {
  const cfg = charts[id], el = $(id), W = el.clientWidth, H = el.clientHeight;
  if (!W || !H) return;
  const m = { l: 52, r: 12, t: 14, b: 30 }, n = cfg.cats.length;
  const vals = [];
  for (const s of cfg.lines) for (const v of s.values) if (v != null) vals.push(v);
  if (cfg.bars) for (let i = 0; i < n; i++) { let p = 0, q = 0; for (const s of cfg.bars) { const v = s.values[i] || 0; v >= 0 ? p += v : q += v; } vals.push(p, q); }
  if (cfg.zero !== false) vals.push(0);
  const ticks = niceTicks(Math.min(...vals), Math.max(...vals));
  const lo = ticks[0], hi = ticks[ticks.length - 1], ph = H - m.t - m.b, pw = W - m.l - m.r, bw = pw / n;
  const y = v => m.t + ph * (1 - (v - lo) / (hi - lo)), x = i => m.l + bw * (i + 0.5);
  let g = '';
  for (const t of ticks) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--rule)" ${t === 0 ? 'stroke-width="1.5" style="stroke:var(--mute)"' : ''}/><text x="${m.l - 6}" y="${y(t) + 4}" text-anchor="end">${esc(kfmt(t))}</text>`;
  const every = W < 520 ? 2 : 1;
  cfg.cats.forEach((c, i) => { if (i % every === 0) g += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(c)}</text>`; });
  if (cfg.bars) for (let i = 0; i < n; i++) {
    let p = 0, q = 0;
    for (const s of cfg.bars) {
      const v = s.values[i] || 0; if (!v) continue;
      const a = v >= 0 ? p : q, b = a + v; v >= 0 ? p = b : q = b;
      g += `<rect x="${x(i) - bw * 0.32}" width="${bw * 0.64}" y="${Math.min(y(a), y(b))}" height="${Math.abs(y(a) - y(b))}" fill="${s.color}"><title>${esc(cfg.cats[i] + ', ' + s.name + ': ' + eur(v))}</title></rect>`;
    }
  }
  for (const s of cfg.lines) {
    let seg = [];
    const segs = [];
    s.values.forEach((v, i) => { if (v == null) { if (seg.length) segs.push(seg); seg = []; } else seg.push([x(i), y(v)]); });
    if (seg.length) segs.push(seg);
    for (const sg of segs) g += `<path d="${smooth(sg)}" fill="none" stroke="${s.color}" stroke-width="${s.w || 2.5}" ${s.dash ? 'stroke-dasharray="6 5"' : ''}/>`;
    s.values.forEach((v, i) => { if (v != null) g += `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="${s.color}"><title>${esc(cfg.cats[i] + ', ' + s.name + ': ' + eur(v))}</title></circle>`; });
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(cfg.label || '')}">${g}</svg>`;
}

/* ---------- riepilogo ---------- */
function data() { return { g12: S.g12, g28: S.g28, vlt: S.vlt, slot: S.slot, costi: S.costi, invest: S.invest }; }
function years() {
  const ys = new Set([today()]);
  for (const r of [...S.g12, ...S.vlt, ...S.g28]) if (r.mese) ys.add(+r.mese.slice(0, 4));
  for (const k of Object.keys(S.costi)) ys.add(+k.slice(0, 4));
  return [...ys].sort();
}
// fonti attive nell'anno ma senza documenti in un mese con dati: il risultato di quel mese è incompleto
const SRC = [['sport e virtuali', 'settimane', ['aggio_sport', 'aggio_virt']], ['VLT', 'periodi_vlt', ['aggio_vlt']], ['slot', 'conteggi_slot', ['slot']]];
function missing(ms) {
  const last = ms.reduce((a, m, i) => m.settimane + m.periodi_vlt + m.conteggi_slot > 0 ? i : a, -1);
  for (const m of ms) m.miss = new Set();
  const out = [];
  for (const [nome, k, cols] of SRC) {
    if (!ms.some(m => m[k] > 0)) continue;
    const mesi = [];
    ms.forEach((m, i) => { if (i <= last && m.quota > 0 && !m[k]) { cols.forEach(c => m.miss.add(c)); mesi.push(C.MESI[i].toLowerCase()); } });
    if (mesi.length) out.push(`${nome} di ${mesi.length > 1 ? mesi.slice(0, -1).join(', ') + ' e ' + mesi[mesi.length - 1] : mesi[0]}`);
  }
  return out;
}
const lastDate = (arr, k) => arr.reduce((a, r) => (r[k] || '') > a ? r[k] : a, '');
function renderRiep(ms, tot) {
  const vis = ms.map(m => m.quota > 0);
  const on = (arr) => arr.map((v, i) => vis[i] ? v : null);
  const ris = tot.risultato, dopo = tot.dopo;
  $('k-ris').textContent = eur(ris); $('k-ris').className = 'big ' + sgn(ris);
  $('k-ris2').textContent = `dopo eccezionali e finanziamenti: ${eur(dopo)}`;
  const miss = missing(ms);
  $('k-miss').textContent = miss.length ? `Risultato provvisorio: mancano i documenti ${miss.join('; ')}. Quei ricavi sono contati come zero.` : '';
  $('k-miss').hidden = !miss.length;
  const mesi = tot.quota || 0;
  const att = mesi ? ms.filter(m => m.quota > 0).length : 0;
  const lossMonths = ms.filter(m => m.quota > 0 && m.risultato < 0).length;
  $('headline').textContent = att ? (lossMonths ? `${lossMonths} mesi su ${att} con ricavi sotto i costi di gestione` : `Tutti i ${att} mesi coprono i costi di gestione`) : 'Nessun dato per quest\'anno';
  const rows = [['Ricavi (aggi, bonus, slot)', tot.ricavi], ['Costi di gestione', -tot.gestione], ['di cui Tecnologia SNAI', -tot.tecnologia], ['Costi eccezionali', -tot.ecc], ['Finanziamenti ricevuti', tot.fin],
    ['Ricavo medio mensile', mesi ? tot.ricavi / mesi : 0], ['Costo di gestione medio mensile', mesi ? -tot.gestione / mesi : 0],
    ['Aumento di ricavi per il pareggio', null], ['Investimenti strutturali (totale)', ms[11].invest_cum]];
  const be = tot.ricavi > 0 ? tot.gestione / tot.ricavi - 1 : null;
  $('k-list').innerHTML = rows.map(([l, v]) => {
    const txt = l.startsWith('Aumento') ? (be == null ? '–' : (be > 0 ? '+' + nf0.format(be * 100) + '%' : 'già in pareggio')) : eur(v);
    return `<dt>${esc(l)}</dt><dd class="${v == null ? '' : sgn(v)}">${esc(txt)}</dd>`;
  }).join('');
  chart('ch-main', { legend: 'lg-main', label: 'Ricavi e costi di gestione per mese', cats: MB, lines: [
    { name: 'Ricavi', color: 'var(--teal)', values: on(ms.map(m => m.ricavi)), w: 3 },
    { name: 'Costi di gestione', color: 'var(--red)', values: on(ms.map(m => m.gestione)), w: 3 }] });
  chart('ch-src', { legend: 'lg-src', label: 'Ricavi per fonte', cats: MB, bars: [
    { name: 'Aggio sport', color: 'var(--s1)', values: ms.map(m => m.aggio_sport) },
    { name: 'Aggio virtuali', color: 'var(--s2)', values: ms.map(m => m.aggio_virt) },
    { name: 'Aggio VLT', color: 'var(--s3)', values: ms.map(m => m.aggio_vlt) },
    { name: 'Bonus NGR sport', color: 'var(--s4)', values: ms.map(m => m.bonus_ngr) },
    { name: 'Slot AWP', color: 'var(--s5)', values: ms.map(m => m.slot) }],
    lines: [{ name: 'Costi di gestione agenzia', color: 'var(--red)', values: on(ms.map(m => m.gestione)), w: 3 }] });
  chart('ch-cum', { legend: 'lg-cum', label: 'Risultato cumulato', cats: MB, lines: [
    { name: 'Di gestione', color: 'var(--red)', values: on(ms.map(m => m.cum_gestione)) },
    { name: 'Dopo eccezionali e finanziamenti', color: 'var(--green)', values: on(ms.map(m => m.cum_dopo)), dash: true }] });
  chart('ch-ecc', { legend: 'lg-ecc', label: 'Costi eccezionali', cats: MB, lines: [
    { name: 'Nel mese', color: 'var(--amber)', values: ms.map(m => m.ecc) },
    { name: 'Cumulati', color: 'var(--red)', values: ms.map(m => m.cum_ecc), dash: true }] });
  chart('ch-str', { legend: 'lg-str', label: 'Investimenti strutturali', cats: MB, lines: [
    { name: 'Investimenti cumulati', color: 'var(--teal)', values: ms.map(m => m.invest_cum), w: 3 }] });
}
function coverage() {
  const y = String(S.year);
  const inY = arr => arr.filter(r => (r.mese || (r.data || '').slice(0, 7)).startsWith(y));
  const g = lastDate(inY(S.g12), 'al'), v = lastDate(inY(S.vlt), 'al'), s = lastDate(inY(S.slot), 'data'), t = lastDate(inY(S.g28.filter(r => r.riepilogo)), 'al');
  const fino = d => d ? 'fino al ' + dIt(d) : 'nessun dato';
  $('coverage').innerHTML = [`Dati ${y}: sport e virtuali ${fino(g)}`, `VLT ${fino(v)}`, `bonus G28 ${fino(t)}`, `slot ${fino(s)}`].map(x => `<li>${esc(x)}</li>`).join('');
}

/* ---------- mensile ---------- */
function renderMensile(ms, tot) {
  const cols = [['Mese', m => m.nome || m.mese], ['Sett. G12', m => m.settimane, 'n'], ['Aggio sport', m => m.aggio_sport], ['Aggio virtuali', m => m.aggio_virt], ['Aggio VLT', m => m.aggio_vlt], ['Bonus NGR', m => m.bonus_ngr], ['Slot AWP', m => m.slot],
    ['Ricavi', m => m.ricavi], ['Quota', m => m.quota, 'q'], ['Costi gestione', m => m.gestione], ['Risultato gestione', m => m.risultato, 's'], ['Eccezionali', m => m.ecc], ['Finanz.', m => m.fin], ['Dopo ecc. e fin.', m => m.dopo, 's'], ['Cumulato', m => m.cum_dopo, 's'], ['Saldo G12', m => m.saldo_g12], ['Saldo VLT', m => m.saldo_vlt]];
  missing(ms);
  const KEY = { 'Aggio sport': 'aggio_sport', 'Aggio virtuali': 'aggio_virt', 'Aggio VLT': 'aggio_vlt', 'Slot AWP': 'slot' };
  const cell = (c, m) => { const v = c[1](m); if (m.miss && m.miss.has(KEY[c[0]])) return `<td class="miss" title="Nessun documento caricato per questo mese: contato come zero">manca</td>`; if (c[2] === 'n' || typeof v !== 'number') return `<td>${esc(v ?? '')}</td>`; if (c[2] === 'q') return `<td>${esc(nf2.format(v))}</td>`; return `<td class="${c[2] === 's' ? sgn(v) : ''}">${esc(eur(v))}</td>`; };
  const t2 = Object.assign({}, tot, { nome: 'Totale', cum_dopo: ms[11].cum_dopo });
  $('tab-mensile').innerHTML = `<thead><tr>${cols.map(c => `<th>${esc(c[0])}</th>`).join('')}</tr></thead><tbody>${ms.map(m => `<tr>${cols.map(c => cell(c, m)).join('')}</tr>`).join('')}<tr class="tot">${cols.map(c => cell(c, t2)).join('')}</tr></tbody>`;
}

/* ---------- costi ---------- */
const CF = [['personale', 'Personale'], ['affitto', 'Affitto'], ['condominio', 'Condominio'], ['energia', 'Energia'], ['varie', 'Varie'], ['quota', 'Quota'], ['ecc', 'Eccezionali'], ['ecc_desc', 'Descrizione eccezionali'], ['str', 'Strutturali'], ['str_desc', 'Descrizione investimento'], ['fin', 'Finanziamenti'], ['fin_desc', 'Descrizione finanziamento']];
// bozze non salvate: sopravvivono a cambio scheda, cambio anno e aggiornamenti dal database
const draft = {};
const drafts = () => Object.keys(draft).length;
window.addEventListener('beforeunload', e => { if (drafts()) { e.preventDefault(); e.returnValue = ''; } });
function costiMsg() { if (drafts()) { $('costi-status').textContent = `Modifiche non salvate in ${drafts()} ${drafts() === 1 ? 'mese' : 'mesi'}: premi Salva le modifiche.`; $('costi-status').className = 'note warn'; } }
function renderCosti(ms) {
  if (document.activeElement && $('tab-costi').contains(document.activeElement)) return;
  const y = S.year;
  let h = `<thead><tr><th>Mese</th>${CF.map(f => `<th>${esc(f[1])}</th>`).join('')}<th>Gestione del mese</th></tr></thead><tbody>`;
  ms.forEach((m, i) => {
    const k = `${y}-${String(i + 1).padStart(2, '0')}`, c = S.costi[k] || {};
    const dr = draft[k] || {};
    h += `<tr data-k="${k}"><th scope="row">${esc(C.MESI[i])}</th>${CF.map(([f, lab]) => {
      const isT = f.endsWith('_desc'), v = f in dr ? dr[f] : (isT ? (c[f] ?? '') : showIt(c[f]));
      return `<td><input data-f="${f}" id="c-${k}-${f}" aria-label="${esc(lab)}, ${esc(C.MESI[i])}" class="${isT ? 'w' : f === 'quota' ? 'q' : ''}${f in dr ? ' edited' : ''}" type="text" ${isT ? '' : 'inputmode="decimal"'} value="${esc(v)}" ${f === 'quota' ? `placeholder="${showIt(m.quota)}"` : ''}></td>`;
    }).join('')}<td class="gm">${esc(eur(m.gestione))}</td></tr>`;
  });
  $('tab-costi').innerHTML = h + '</tbody>';
  costiMsg();
  const inv = S.invest.slice().sort((a, b) => (a.anno || 0) - (b.anno || 0));
  $('tab-inv').innerHTML = `<thead><tr><th>Descrizione</th><th>Anno</th><th>Importo</th><th></th></tr></thead><tbody>${inv.map(r => `<tr><td class="t">${esc(r.desc)}</td><td>${esc(r.anno || '')}</td><td>${esc(eur(r.importo))}</td><td><button class="btn danger" data-del-inv="${esc(r.id)}">Elimina</button></td></tr>`).join('')}<tr class="tot"><td>Totale</td><td></td><td>${esc(eur(inv.reduce((s, r) => s + (+r.importo || 0), 0)))}</td><td></td></tr></tbody>`;
}
function setDraft(inp) {
  const k = inp.closest('tr').dataset.k, f = inp.dataset.f, saved = S.costi[k] || {};
  const same = f.endsWith('_desc') ? inp.value.trim() === (saved[f] ?? '') : numIt(inp.value) === (saved[f] == null || saved[f] === '' ? null : Number(saved[f]));
  if (same) { if (draft[k]) { delete draft[k][f]; if (!Object.keys(draft[k]).length) delete draft[k]; } }
  else (draft[k] = draft[k] || {})[f] = inp.value;
  inp.classList.toggle('edited', !same);
  const bad = !f.endsWith('_desc') && Number.isNaN(numIt(inp.value));
  inp.setAttribute('aria-invalid', bad); inp.classList.toggle('bad', bad);
}
// ricalcola "Gestione del mese" della riga mentre si scrive
function rowTotal(tr) {
  const o = readCostiRow(tr), k = tr.dataset.k, i = +k.slice(5) - 1;
  const ms = C.months(Object.assign(data(), { costi: Object.assign({}, S.costi, { [k]: o }) }), S.year);
  tr.querySelector('.gm').textContent = eur(ms[i].gestione);
}
$('tab-costi').addEventListener('input', e => {
  if (!e.target.dataset.f) return;
  setDraft(e.target); rowTotal(e.target.closest('tr'));
  if (drafts()) costiMsg(); else { $('costi-status').textContent = ''; $('costi-status').className = 'note'; }
});
function readCostiRow(tr) {
  const o = {};
  for (const inp of tr.querySelectorAll('input')) {
    const f = inp.dataset.f, v = inp.value.trim();
    if (f.endsWith('_desc')) { if (v) o[f] = v; } else { const n = numIt(v); if (n != null && !Number.isNaN(n)) o[f] = n; }
  }
  return o;
}
$('save-costi').onclick = async () => {
  if (!db) return;
  const bad = $('tab-costi').querySelector('input.bad');
  if (bad) { $('costi-status').textContent = `Importo non valido in ${bad.getAttribute('aria-label')}: scrivi solo cifre, per esempio 4.250 o 4250,50.`; $('costi-status').className = 'note neg'; bad.focus(); return; }
  const btn = $('save-costi'); btn.disabled = true; let n = 0;
  try {
    for (const tr of $('tab-costi').querySelectorAll('tbody tr')) {
      const k = tr.dataset.k, o = readCostiRow(tr), old = S.costi[k] || {};
      if (JSON.stringify(o) === JSON.stringify(Object.fromEntries(Object.entries(old).filter(([, v]) => v !== '' && v != null)))) continue;
      await db.collection('costi').doc(k).set(o); n++; delete draft[k];
    }
    for (const k of Object.keys(draft)) if (k.startsWith(S.year + '-')) delete draft[k];
    $('costi-status').textContent = n ? (n === 1 ? 'Salvato 1 mese.' : `Salvati ${n} mesi.`) : 'Nessuna modifica da salvare.'; $('costi-status').className = 'note';
    if (drafts()) costiMsg();
    for (const i of $('tab-costi').querySelectorAll('input.edited')) i.classList.remove('edited');
    for (const tr of $('tab-costi').querySelectorAll('tbody tr')) rowTotal(tr);
  } catch (e) { $('costi-status').textContent = 'Salvataggio non riuscito (' + (e.code || e) + '): le modifiche restano qui, riprova.'; $('costi-status').className = 'note neg'; }
  btn.disabled = false;
};
$('copy-prev').onclick = () => {
  const trs = [...$('tab-costi').querySelectorAll('tbody tr')];
  let prev = null;
  for (const tr of trs) {
    const o = readCostiRow(tr), has = ['personale', 'affitto', 'condominio', 'energia', 'varie'].some(f => o[f] != null);
    if (has) prev = o;
    else if (prev) { for (const f of ['personale', 'affitto', 'condominio', 'energia', 'varie']) { const inp = tr.querySelector(`input[data-f="${f}"]`); if (prev[f] != null) { inp.value = showIt(prev[f]); setDraft(inp); } } rowTotal(tr); }
  }
  costiMsg(); if (drafts()) $('costi-status').textContent = 'Copiati nei mesi vuoti: controlla e premi Salva le modifiche.';
};
$('inv-add').onclick = async () => {
  const desc = $('inv-desc').value.trim(), imp = numIt($('inv-imp').value), anno = Number($('inv-anno').value) || S.year, st = $('inv-status');
  if (!desc) { st.textContent = 'Scrivi la descrizione.'; st.className = 'note neg'; $('inv-desc').focus(); return; }
  if (!imp) { st.textContent = 'Importo non valido: scrivi solo cifre, per esempio 12.000 o 12000,50.'; st.className = 'note neg'; $('inv-imp').focus(); return; }
  try { await db.collection('invest').add({ desc, importo: imp, anno }); $('inv-desc').value = ''; $('inv-imp').value = ''; st.textContent = 'Investimento aggiunto.'; st.className = 'note'; }
  catch (e) { st.textContent = 'Salvataggio non riuscito (' + (e.code || e) + ').'; st.className = 'note neg'; }
};
$('tab-inv').onclick = async e => {
  const id = e.target.dataset.delInv; if (!id) return;
  const r = S.invest.find(x => x.id === id);
  if (r && confirm(`Eliminare l'investimento "${r.desc}" (${eur(r.importo)})?`)) { try { await db.collection('invest').doc(id).delete(); } catch (er) { status('Eliminazione non riuscita (' + (er.code || er) + ').'); } }
};

/* ---------- slot ---------- */
const SF = ['data', 'n_slot', 'in', 'out', 'esercente', 'refill', 'acconto', 'prelevare'];
function readSlot() { const o = {}; for (const f of SF) { const v = $('s-' + f).value.trim(); if (v !== '') o[f] = f === 'data' ? v : numIt(v); } return o; }
function renderSlot() {
  const y = String(S.year), rows = S.slot.filter(r => (r.data || '').startsWith(y)).sort((a, b) => a.data < b.data ? -1 : 1);
  const tot = k => rows.reduce((s, r) => s + (+r[k] || 0), 0);
  $('tab-slot').innerHTML = `<thead><tr><th>Data</th><th>N. slot</th><th>Totale In</th><th>Totale Out</th><th>Payout</th><th>Quota esercente</th><th>Refill</th><th>Acconto</th><th>Da prelevare</th><th>Controllo</th><th></th></tr></thead><tbody>${rows.map(r => {
    const err = P.checkSlot(r);
    return `<tr><td>${esc(dIt(r.data))}</td><td>${esc(r.n_slot ?? '')}</td><td>${esc(eur2(r.in))}</td><td>${esc(eur2(r.out))}</td><td>${r.in ? esc(nf0.format(r.out / r.in * 100)) + '%' : ''}</td><td>${esc(eur2(r.esercente))}</td><td>${esc(eur2(r.refill || 0))}</td><td>${esc(eur2(r.acconto || 0))}</td><td>${esc(eur2(r.prelevare))}</td><td>${err.length ? `<span class="tag err" title="${esc(err.join(' '))}">da verificare</span>` : '<span class="tag ok">ok</span>'}</td><td><button class="btn danger" data-del-slot="${esc(r.id)}">Elimina</button></td></tr>`;
  }).join('')}<tr class="tot"><td>Totale</td><td></td><td>${esc(eur2(tot('in')))}</td><td>${esc(eur2(tot('out')))}</td><td></td><td>${esc(eur2(tot('esercente')))}</td><td></td><td></td><td>${esc(eur2(tot('prelevare')))}</td><td></td><td></td></tr></tbody>`;
}
$('tab-slot').onclick = async e => {
  const id = e.target.dataset.delSlot; if (!id) return;
  if (confirm(`Eliminare il conteggio slot del ${dIt(id)}?`)) { try { await db.collection('slot').doc(id).delete(); } catch (er) { status('Eliminazione non riuscita (' + (er.code || er) + ').'); } }
};
$('slot-save').onclick = async () => {
  const o = readSlot(), nan = SF.filter(f => Number.isNaN(o[f]));
  if (nan.length) { $('slot-status').textContent = 'Importo non valido: scrivi solo cifre, per esempio 1.250,40.'; $('slot-status').className = 'note neg'; $('s-' + nan[0]).focus(); return; }
  const err = P.checkSlot(o);
  if (err.length) { $('slot-status').textContent = err.join('; '); $('slot-status').className = 'note neg'; return; }
  const ex = S.slot.find(r => r.id === o.data);
  if (ex && !confirm(`Esiste già un conteggio del ${dIt(o.data)}. Sostituirlo?`)) return;
  try { await db.collection('slot').doc(o.data).set(o); $('slot-status').textContent = `Conteggio del ${dIt(o.data)} salvato.`; $('slot-status').className = 'note'; for (const f of SF) $('s-' + f).value = ''; }
  catch (e) { $('slot-status').textContent = 'Salvataggio non riuscito (' + (e.code || e) + ').'; }
};
let sample = null;
async function initSample() {
  try { sample = await window.claude?.use?.('sample'); const lim = sample ? await sample.limits().catch(() => null) : null; if (!lim?.images) sample = null; } catch (e) { sample = null; }
  $('slot-ai').classList.toggle('hide', !sample);
}
$('slot-img').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f || !sample) return;
  const st = $('slot-ai-status'); st.textContent = 'Lettura dello screenshot in corso…';
  try {
    const r = await sample.json('Questa immagine è lo screenshot di un conteggio di slot machine AWP (Romagna Giochi) di una sala giochi. Leggi i valori in euro così come sono scritti. Rispondi solo con un oggetto JSON: {"data":"AAAA-MM-GG o null se non visibile","n_slot":numero di apparecchi o null,"in":Totale In,"out":Totale Out,"esercente":quota esercente,"refill":ritiro refill/hopper (0 se assente),"acconto":acconto utilizzato (0 se assente),"prelevare":totale da prelevare}. Numeri con il punto come separatore decimale, senza simbolo €.', { images: [f] });
    for (const k of SF) if (r && r[k] != null && r[k] !== 'null') $('s-' + k).value = r[k];
    const err = P.checkSlot(readSlot());
    st.textContent = err.length ? 'Letto. Controlla i campi: ' + err.join('; ') : 'Letto e in quadratura. Controlla la data e premi Salva conteggio.';
  } catch (er) {
    st.textContent = er.code === 'not_granted' ? 'Lettura automatica non autorizzata: inserisci i valori a mano.' : 'Lettura non riuscita: inserisci i valori a mano.';
    if (er.code === 'not_granted' || er.code === 'sampling_disabled') $('slot-ai').classList.add('hide');
  }
};

/* ---------- schede salvate ---------- */
function renderSchede() {
  const y = String(S.year), inY = a => a.filter(r => (r.mese || '').startsWith(y)).sort((a, b) => a.dal < b.dal ? -1 : 1);
  const del = (c, id) => `<button class="btn danger" data-del="${c}/${esc(id)}">Elimina</button>`;
  $('tab-g12').innerHTML = `<thead><tr><th>Sett.</th><th>Dal</th><th>Al</th><th>Netto sport</th><th>Netto virtuali</th><th>Aggio sport</th><th>Aggio virtuali</th><th>Tecnologia</th><th>Saldo gioco</th><th></th></tr></thead><tbody>${inY(S.g12).map(r => `<tr><td>${esc(r.settimana)}</td><td>${esc(dIt(r.dal))}</td><td>${esc(dIt(r.al))}</td><td>${esc(eur2(r.netto_sport))}</td><td>${esc(eur2(r.netto_virt))}</td><td>${esc(eur2(-r.aggio_sport))}</td><td>${esc(eur2(-r.aggio_virt))}</td><td>${esc(eur2(r.tecnologia))}</td><td>${esc(eur2(r.saldo))}</td><td>${del('g12', r.id)}</td></tr>`).join('')}</tbody>`;
  $('tab-g28').innerHTML = `<thead><tr><th>Dal</th><th>Al</th><th>Netto</th><th>Pagabile</th><th>Imposta</th><th>NGR</th><th>Bonus (differenza)</th><th>Mese bonus</th><th></th></tr></thead><tbody>${inY(S.g28).map(r => `<tr><td>${esc(dIt(r.dal))}</td><td>${esc(dIt(r.al))}</td><td>${esc(eur2(r.netto))}</td><td>${esc(eur2(r.pagabile))}</td><td>${esc(eur2(r.imposta))}</td><td>${esc(eur2(r.ngr))}</td><td>${r.riepilogo ? esc(eur2(r.differenza)) : '<span class="tag warn">periodo aperto</span>'}</td><td>${esc(r.mese)}</td><td>${del('g28', r.id)}</td></tr>`).join('')}</tbody>`;
  $('tab-vlt').innerHTML = `<thead><tr><th>Dal</th><th>Al</th><th>VLT attive</th><th>Bet</th><th>Win</th><th>PREU</th><th>Aggio esercente</th><th>Da versare a Snaitech</th><th>Dettaglio macchine</th><th></th></tr></thead><tbody>${inY(S.vlt).map(r => `<tr><td>${esc(dIt(r.dal))}</td><td>${esc(dIt(r.al))}</td><td>${esc(r.vlt_attive)}</td><td>${esc(eur2(r.bet))}</td><td>${esc(eur2(r.win))}</td><td>${esc(eur2(r.preu))}</td><td>${esc(eur2(r.aggio))}</td><td>${esc(eur2(r.saldo))}</td><td class="t"><details><summary>${esc(P.machines(r).length)} macchine</summary><table>${P.machines(r).map(m => `<tr><td>${esc(m.seriale)}</td><td>${esc(eur2(m.bet))}</td><td>${esc(eur2(m.aggio))}</td></tr>`).join('')}</table></details></td><td>${del('vlt', r.id)}</td></tr>`).join('')}</tbody>`;
}
$('t-schede').onclick = async e => {
  const p = e.target.dataset.del; if (!p) return;
  if (confirm(`Eliminare la scheda ${p}? Potrai ricaricarla dal PDF.`)) { try { await db.doc(p).delete(); } catch (er) { status('Eliminazione non riuscita (' + (er.code || er) + ').'); } }
};

/* ---------- caricamento PDF ---------- */
let pending = [];
const drop = $('drop');
drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); handleFiles([...e.dataTransfer.files]); };
$('files').onchange = e => { handleFiles([...e.target.files]); e.target.value = ''; };
if (window.pdfjsLib) window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.js';
function existing(tipo, id) { return S[tipo].find(r => r.id === id); }
async function handleFiles(files) {
  files = files.filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (!files.length) return;
  if (!window.pdfjsLib) { $('parse-status').textContent = 'Il lettore PDF non si è caricato: ricarica la pagina.'; return; }
  const out = [];
  let i = 0;
  for (const f of files) {
    $('parse-status').textContent = `Lettura ${++i} di ${files.length}: ${f.name}`;
    try {
      const lines = await P.pdfToLines(window.pdfjsLib, new Uint8Array(await f.arrayBuffer()));
      out.push(Object.assign({ file: f.name }, P.parseLines(lines)));
    } catch (e) { out.push({ file: f.name, tipo: null, rec: null, errors: ['PDF non leggibile: ' + (e.message || e)], warnings: [] }); }
  }
  // stesso documento caricato due volte nello stesso invio: tieni il primo
  const seen = new Set();
  for (const r of out) {
    if (!r.rec || !r.rec.id) { r.stato = 'err'; continue; }
    const key = r.tipo + '/' + r.rec.id;
    if (seen.has(key)) { r.stato = 'dup'; continue; }
    seen.add(key);
    if (r.errors.length) { r.stato = 'err'; continue; }
    const ex = existing(r.tipo, r.rec.id);
    if (!ex) r.stato = 'new';
    else { r.diff = P.diffRecords(Object.assign({}, ex, { id: undefined }), P.toDoc(r.rec)); r.stato = r.diff ? 'changed' : 'same'; }
  }
  pending = out;
  $('parse-status').textContent = `${out.length} file letti.`;
  renderPreview();
}
const TIPO = { g12: 'G12 settimanale', g28: 'G28 sport', vlt: 'Estratto VLT' };
function keyAmount(r) {
  if (!r.rec) return '';
  if (r.tipo === 'g12') return `Sett. ${r.rec.settimana}, saldo ${eur2(r.rec.saldo)}`;
  if (r.tipo === 'g28') return r.rec.riepilogo ? `Bonus ${eur2(r.rec.differenza)}` : `NGR ${eur2(r.rec.ngr)}`;
  if (r.tipo === 'vlt') return `Aggio ${eur2(r.rec.aggio)}, saldo ${eur2(r.rec.saldo)}`;
  return '';
}
function renderPreview() {
  const L = { new: ['ok', 'Nuova'], same: ['same', 'Già salvata, identica'], changed: ['warn', 'Già salvata, con differenze: verrà aggiornata'], err: ['err', 'Errore'], dup: ['same', 'Doppione in questo invio'] };
  $('preview').classList.toggle('hide', !pending.length);
  $('preview').querySelector('tbody').innerHTML = pending.map((r, i) => {
    const can = r.stato === 'new' || r.stato === 'changed';
    const msgs = [...r.errors.map(e => `<div class="e">${esc(e)}</div>`), ...r.warnings.map(w => `<div>${esc(w)}</div>`),
      ...(r.diff || []).map(d => `<div>${esc(d.campo)}: ${esc(typeof d.prima === 'number' ? nf2.format(d.prima) : d.prima)} → ${esc(typeof d.dopo === 'number' ? nf2.format(d.dopo) : d.dopo)}</div>`)];
    if (!r.errors.length && r.rec) msgs.unshift(`<div>${r.tipo === 'g12' ? 'Somma delle voci = saldo gioco' : r.tipo === 'vlt' ? 'Somme per macchina = totali' : 'Totali coerenti'} ✓</div>`);
    return `<tr><td><input type="checkbox" id="pv-${i}" data-i="${i}" aria-label="Salva ${esc(r.file)}" ${can ? 'checked' : 'disabled'}></td><td class="t">${esc(r.file)}</td><td>${esc(TIPO[r.tipo] || '–')}</td><td>${r.rec ? esc(dIt(r.rec.dal) + ' – ' + dIt(r.rec.al)) : ''}</td><td>${esc(keyAmount(r))}</td><td><span class="tag ${L[r.stato][0]}">${esc(L[r.stato][1])}</span></td><td class="msgs">${msgs.join('')}</td></tr>`;
  }).join('');
  $('save-up').classList.toggle('hide', !pending.some(r => r.stato === 'new' || r.stato === 'changed'));
}
$('save-up').onclick = async () => {
  const btn = $('save-up'); btn.disabled = true;
  const sel = [...$('preview').querySelectorAll('input[type=checkbox]:checked')].map(c => pending[+c.dataset.i]);
  let ok = 0; const ko = [];
  for (const r of sel) {
    try {
      const d = P.toDoc(r.rec); d.caricato_il = new Date().toISOString();
      await db.collection(r.tipo).doc(r.rec.id).set(d); ok++; r.stato = 'same';
      $('save-status').textContent = `Salvate ${ok} di ${sel.length}…`;
    } catch (e) { ko.push(`${r.file} (${e.code || e})`); if (e.code === 'invalid_argument') { S.canWrite = false; break; } }
  }
  $('save-status').textContent = ko.length ? `Salvate ${ok} di ${sel.length}. Non salvate: ${ko.join(', ')}.` : `Salvate ${ok} schede. Riepilogo e grafici sono aggiornati.`;
  $('save-status').className = ko.length ? 'note neg' : 'note';
  renderPreview(); btn.disabled = false;
};

/* ---------- render ---------- */
function render() {
  if (!S.ready) {
    $('coverage').innerHTML = '<li>Caricamento dei dati…</li>';
    $('headline').textContent = 'Caricamento dei dati…'; $('k-ris').textContent = '…'; $('k-ris').className = 'big'; $('k-ris2').textContent = '';
    document.querySelector('main').setAttribute('aria-busy', 'true');
    return;
  }
  document.querySelector('main').removeAttribute('aria-busy');
  const ys = years();
  if (!ys.includes(S.year)) S.year = ys[ys.length - 1];
  const sel = $('year');
  if (sel.options.length !== ys.length) sel.innerHTML = ys.map(y => `<option ${y === S.year ? 'selected' : ''}>${y}</option>`).join('');
  sel.value = S.year;
  const ms = C.months(data(), S.year), tot = C.totals(ms);
  coverage();
  const tab = (tabs.find(t => t.getAttribute('aria-selected') === 'true') || tabs[0]).dataset.t;
  if (tab === 'riep') renderRiep(ms, tot);
  if (tab === 'mensile') renderMensile(ms, tot);
  if (tab === 'costi') renderCosti(ms);
  if (tab === 'slot') renderSlot();
  if (tab === 'schede') renderSchede();
  for (const b of document.querySelectorAll('.btn')) if (!S.canWrite && b.id !== 'copy-prev' && !b.closest('#t-vincite')) b.disabled = true;
}
render();
boot();
initSample();
}
