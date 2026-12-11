/* Calcolo mensile: stesse regole del foglio "Mensile" dell'Excel v3. Funzioni pure. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Calc = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const r2 = x => Math.round((x || 0) * 100) / 100;
  const MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
  const GEST = ['personale', 'affitto', 'condominio', 'energia', 'varie'];
  const sum = (arr, k) => arr.reduce((s, x) => s + (Number(x[k]) || 0), 0);

  /* data = { g12:[], g28:[], vlt:[], slot:[], costi:{'2026-01':{...}}, invest:[] } */
  function months(data, year) {
    const out = [];
    let cumGest = 0, cumDopo = 0, cumEcc = 0, cumStr = 0;
    const investIniziali = sum((data.invest || []).filter(i => !i.anno || +i.anno <= +year), 'importo');
    for (let i = 1; i <= 12; i++) {
      const mese = `${year}-${String(i).padStart(2, '0')}`;
      const g = data.g12.filter(x => x.mese === mese);
      const v = data.vlt.filter(x => x.mese === mese);
      const s = data.g28.filter(x => x.mese === mese);
      const sl = data.slot.filter(x => (x.data || '').slice(0, 7) === mese);
      const c = (data.costi || {})[mese] || {};
      const hasData = g.length + v.length + sl.length > 0;
      const quota = c.quota !== undefined && c.quota !== null && c.quota !== '' ? Number(c.quota) : (hasData ? 1 : 0);
      const m = {
        mese, nome: MESI[i - 1], quota, settimane: g.length, periodi_vlt: v.length, conteggi_slot: sl.length,
        giocato_sport: sum(g, 'netto_sport'), giocato_virt: sum(g, 'netto_virt'), giocato_vlt: sum(v, 'bet'), giocato_slot: sum(sl, 'in'),
        aggio_sport: -sum(g, 'aggio_sport'), aggio_virt: -sum(g, 'aggio_virt'), aggio_vlt: sum(v, 'aggio'),
        bonus_ngr: sum(s, 'differenza'), slot: sum(sl, 'esercente'), tecnologia: sum(g, 'tecnologia'),
        saldo_g12: sum(g, 'saldo'), saldo_vlt: sum(v, 'saldo'),
        ecc: Number(c.ecc) || 0, ecc_desc: c.ecc_desc || '', fin: Number(c.fin) || 0, fin_desc: c.fin_desc || '',
        str: Number(c.str) || 0, str_desc: c.str_desc || ''
      };
      for (const k of GEST) m[k] = (Number(c[k]) || 0) * quota;
      m.ricavi = m.aggio_sport + m.aggio_virt + m.aggio_vlt + m.bonus_ngr + m.slot;
      m.gestione = GEST.reduce((t, k) => t + m[k], 0) + m.tecnologia;
      m.risultato = m.ricavi - m.gestione;
      m.dopo = m.risultato - m.ecc + m.fin;
      cumGest += m.risultato; cumDopo += m.dopo; cumEcc += m.ecc; cumStr += m.str;
      m.cum_gestione = cumGest; m.cum_dopo = cumDopo; m.cum_ecc = cumEcc; m.invest_cum = investIniziali + cumStr;
      for (const k of Object.keys(m)) if (typeof m[k] === 'number' && k !== 'quota') m[k] = r2(m[k]);
      out.push(m);
    }
    return out;
  }
  function totals(ms) {
    const t = { mese: 'TOTALE', quota: r2(ms.reduce((s, m) => s + m.quota, 0)) };
    const skip = new Set(['mese', 'nome', 'quota', 'cum_gestione', 'cum_dopo', 'cum_ecc', 'invest_cum']);
    for (const k of Object.keys(ms[0])) if (!skip.has(k) && typeof ms[0][k] === 'number') t[k] = r2(ms.reduce((s, m) => s + m[k], 0));
    const last = ms[ms.length - 1];
    t.invest_cum = last.invest_cum; t.cum_ecc = last.cum_ecc;
    return t;
  }
  return { months, totals, MESI, GEST };
});
