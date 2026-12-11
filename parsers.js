/* Lettori delle schede SNAI (G12, G28, estratto VLT) e controlli di quadratura.
   File unico usato dalla pagina e dai test in node. Nessuna dipendenza. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SnaiParsers = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const NUMRE = /^-?\d{1,3}(?:\.\d{3})*,\d{2}$/;
  const isNum = s => NUMRE.test(s);
  const num = s => parseFloat(String(s).replace(/\s/g, '').replace(/\./g, '').replace(',', '.'));
  const r2 = x => Math.round(x * 100) / 100;
  const dmy = s => { const m = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(s); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

  /* Testo del PDF (pdf.js) -> righe: [{page, y, tokens:[...]}] dall'alto verso il basso */
  async function pdfToLines(pdfjsLib, data) {
    const doc = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
    const out = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      out.push(...groupLines(tc.items.map(it => ({ str: it.str, x: it.transform[4], y: it.transform[5] })), p));
    }
    await doc.destroy();
    return out;
  }
  function groupLines(items, page) {
    const rows = [];
    for (const it of items) {
      const s = it.str.trim(); if (!s) continue;
      let row = rows.find(r => Math.abs(r.y - it.y) <= 2);
      if (!row) { row = { page, y: it.y, its: [] }; rows.push(row); }
      row.its.push({ x: it.x, s });
    }
    rows.sort((a, b) => b.y - a.y);
    return rows.map(r => ({ page: r.page, y: r.y, tokens: r.its.sort((a, b) => a.x - b.x).map(i => i.s) }));
  }
  const text = l => l.tokens.join(' ');

  function detectType(lines) {
    const head = lines.slice(0, 6).map(text).join(' ');
    if (/MODELLO CSMFG12/.test(head)) return 'g12';
    if (/MODELLO CSMFG28/.test(head)) return 'g28';
    if (/ESTRATTO CONTO VLT/.test(head)) return 'vlt';
    return null;
  }
  function periodo(lines) {
    let dal = null, al = null;
    for (const l of lines) {
      if (!dal && l.tokens[0] === 'dal' && dmy(l.tokens[1])) dal = dmy(l.tokens[1]);
      if (!al && l.tokens[0] === 'al' && dmy(l.tokens[1])) al = dmy(l.tokens[1]);
    }
    return { dal, al };
  }

  /* ---------- G12: scheda settimanale ---------- */
  const G12MAP = {
    'Netto gioco fisico sportivo': 'netto_sport', 'Netto gioco Eventi Virtuali': 'netto_virt',
    'Aggio gioco Eventi Virtuali': 'aggio_virt', 'Aggio gioco fisico sport': 'aggio_sport', 'Tecnologia': 'tecnologia',
    'Pagamenti POS Betsmart': 'pos', 'Voucher Prelievi conti di gioco': 'voucher',
    'Prelievi Fastbet': 'prelievi', 'Prelievi FaiConMe': 'prelievi', 'Versamenti Fastbet': 'versamenti', 'Versamenti FaiConMe': 'versamenti',
    'Pagamenti Eventi Virtuali': 'pag_virt', 'Pagamenti fisico sportivo': 'pag_sport',
    'Emesso Antepost (dato figurativo)': 'fig_emesso_ant', 'Aggio Antepost (dato figurativo)': 'fig_aggio_ant',
    'Emesso BetByPass (dato figurativo)': 'fig_emesso_bpb', 'Aggio BetByPass (dato figurativo)': 'fig_aggio_bpb',
    'Servizio POS Betsmart (Dato Figurativo)': 'fig_pos'
  };
  const G12KEYS = ['netto_sport', 'netto_virt', 'aggio_virt', 'aggio_sport', 'tecnologia', 'pos', 'voucher', 'prelievi', 'versamenti', 'pag_virt', 'pag_sport'];
  function parseG12(lines) {
    const errors = [], warnings = [];
    const rec = { tipo: 'g12' };
    for (const k of G12KEYS) rec[k] = 0;
    for (const k of ['fig_emesso_ant', 'fig_aggio_ant', 'fig_emesso_bpb', 'fig_aggio_bpb', 'fig_pos']) rec[k] = 0;
    const all = lines.map(text).join('\n');
    const wm = /Settimana (\d+), anno (\d{4})/.exec(all);
    if (!wm) errors.push('Numero di settimana non trovato');
    else { rec.settimana = +wm[1]; rec.anno = +wm[2]; }
    Object.assign(rec, periodo(lines));
    rec.saldo = null;
    for (const l of lines) {
      const m = /^(.*?[A-Za-z%)])\s+([+-])?\s*€\s*([+-]?\s*-?[\d.]+,\d{2})$/.exec(text(l));
      if (!m) continue;
      let label = m[1].trim();
      const rs = /\(Resa Sistema:(\d+)%\)/.exec(label);
      if (rs) { rec.resa_virt = +rs[1] / 100; label = label.replace(/\s*\(Resa Sistema:\d+%\)/, '').trim(); }
      const v = r2(num(m[3].replace(/^\+/, '')) * (m[2] === '-' ? -1 : 1));
      if (label === 'Saldo gioco') { rec.saldo = v; continue; }
      const key = G12MAP[label];
      if (!key) { (/figurativ/i.test(label) ? warnings : errors).push(`Voce non riconosciuta: "${label}" (${v})`); continue; }
      rec[key] = r2(rec[key] + v);
    }
    if (rec.saldo === null) errors.push('Saldo gioco non trovato');
    if (!rec.dal || !rec.al) errors.push('Periodo dal/al non trovato');
    const calc = r2(G12KEYS.reduce((s, k) => s + rec[k], 0));
    rec.saldo_calcolato = calc;
    if (rec.saldo !== null && Math.abs(calc - rec.saldo) > 0.005) errors.push(`Quadratura: somma voci ${fmt(calc)} ≠ saldo scheda ${fmt(rec.saldo)}`);
    if (rec.anno && rec.settimana) rec.id = `${rec.anno}-${String(rec.settimana).padStart(2, '0')}`;
    rec.mese = rec.al ? rec.al.slice(0, 7) : null;
    return { tipo: 'g12', rec, errors, warnings };
  }

  /* ---------- G28: sport, periodo di 4 settimane ---------- */
  function parseG28(lines) {
    const errors = [], warnings = [];
    const rec = Object.assign({ tipo: 'g28' }, periodo(lines));
    const tot = lines.find(l => l.tokens[0] === 'TOTALE');
    if (!tot) errors.push('Riga TOTALE non trovata');
    else {
      const n = tot.tokens.slice(1).filter(isNum).map(num);
      if (n.length < 3) errors.push('Riga TOTALE incompleta');
      else { rec.netto = n[0]; rec.pagabile = n[1]; rec.imposta = n[2]; }
    }
    // riepilogo aggio: riga numerica dopo l'intestazione con DIFFERENZA
    const hi = lines.findIndex(l => l.tokens.includes('DIFFERENZA'));
    rec.riepilogo = false;
    if (hi >= 0) {
      const row = lines.slice(hi + 1, hi + 6).find(l => l.tokens.length >= 8 && isNum(l.tokens[0]));
      const pi = row ? row.tokens.findIndex((x, i) => i >= 3 && /^\d{1,3}$/.test(x)) : -1;
      if (row && pi >= 4 && row.tokens.length === pi + 4) {
        const t = row.tokens;
        rec.riep_netto = num(t[0]); rec.riep_pagabile = num(t[1]); rec.riep_imposta = num(t[2]);
        // con NGR negativo la scheda stampa una colonna in meno: NGR non confrontabile
        if (pi === 5) rec.ngr_scheda = num(t[4]);
        rec.perc = parseInt(t[pi], 10); rec.aggio_ngr = num(t[pi + 1]); rec.aggio_to = num(t[pi + 2]);
        rec.differenza = isNum(t[pi + 3]) ? num(t[pi + 3]) : parseFloat(t[pi + 3]);
        rec.riepilogo = true;
        if (Math.abs(rec.riep_netto - rec.netto) > 0.005) errors.push(`Netto riepilogo ${fmt(rec.riep_netto)} ≠ TOTALE ${fmt(rec.netto)}`);
      }
    }
    if (!rec.riepilogo) warnings.push('Riepilogo aggio non ancora presente (periodo non chiuso): bonus NGR non conteggiato');
    if (rec.netto !== undefined) {
      rec.ngr = r2(rec.netto - rec.pagabile - rec.imposta);
      if (rec.ngr_scheda !== undefined && Math.abs(rec.ngr - rec.ngr_scheda) > 0.005) errors.push(`NGR calcolato ${fmt(rec.ngr)} ≠ NGR scheda ${fmt(rec.ngr_scheda)}`);
    }
    if (!rec.dal || !rec.al) errors.push('Periodo dal/al non trovato');
    rec.id = rec.dal;
    rec.mese = rec.al ? rec.al.slice(0, 7) : null;
    return { tipo: 'g28', rec, errors, warnings };
  }

  /* ---------- VLT: estratto conto ---------- */
  function parseVLT(lines) {
    const errors = [], warnings = [];
    const rec = Object.assign({ tipo: 'vlt' }, periodo(lines));
    const di = lines.findIndex(l => text(l) === 'DETTAGLIO VLT');
    const ti = lines.findIndex((l, i) => i > di && l.tokens[0] === 'TOTALE');
    rec.macchine = [];
    if (di < 0 || ti < 0) errors.push('Tabella DETTAGLIO VLT non trovata');
    else {
      for (const l of lines.slice(di + 2, ti)) {
        const t = l.tokens;
        if (t.length === 8 && /^[A-Z0-9]+$/.test(t[0]) && t.slice(1).every(isNum)) {
          const n = t.slice(1).map(num);
          rec.macchine.push({ seriale: t[0], bet: n[0], win: n[1], preu_canone: n[2], jp_network: n[3], jp_sala: n[4], aggio: n[5], rete: n[6] });
        } else warnings.push(`Riga del dettaglio non letta: ${text(l)}`);
      }
      const tn = lines[ti].tokens.slice(1).filter(isNum).map(num);
      rec.tot_bet = tn[0]; rec.tot_aggio = tn[5];
    }
    const hi = lines.findIndex(l => l.tokens.includes('ESERCENTE'));
    const sumRow = hi >= 0 ? lines.slice(hi + 1, hi + 3).find(l => l.tokens.length === 9 && l.tokens.every(isNum)) : null;
    if (!sumRow) errors.push('Riga di riepilogo (BET, WIN, ... AGGIO ESERCENTE) non trovata');
    else {
      const n = sumRow.tokens.map(num);
      Object.assign(rec, { bet: n[0], win: n[1], ggr: n[2], preu: n[3], canone: n[4], jp_network: n[5], jp_sala: n[6], ncb: n[7], aggio: n[8] });
    }
    const lab = (re) => { const l = lines.find(l => re.test(text(l))); if (!l) return null; const m = /(-?[\d.]+,\d{2})\s*$/.exec(text(l)); return m ? num(m[1]) : null; };
    rec.ticket_scaduti = lab(/^TICKET SCADUTI NEL PERIODO/) || 0;
    rec.win_tax = lab(/^WIN TAX/) || 0;
    rec.saldo = lab(/^IMPORTO RESIDUO \(DA VERSARE/);
    rec.cassetto = lab(/^CASSETTO LORDO/);
    rec.costi_gestione_vlt = lab(/^COSTI DI GESTIONE/) || 0;
    rec.vlt_attive = rec.macchine.filter(m => m.bet > 0).length;
    if (rec.macchine.length) {
      const sb = r2(rec.macchine.reduce((s, m) => s + m.bet, 0)), sa = r2(rec.macchine.reduce((s, m) => s + m.aggio, 0));
      if (Math.abs(sb - rec.tot_bet) > 0.005) errors.push(`Somma BET macchine ${fmt(sb)} ≠ TOTALE ${fmt(rec.tot_bet)}`);
      if (Math.abs(sa - rec.tot_aggio) > 0.005) errors.push(`Somma AGGIO macchine ${fmt(sa)} ≠ TOTALE ${fmt(rec.tot_aggio)}`);
    }
    if (rec.bet !== undefined && Math.abs(rec.bet - rec.tot_bet) > 0.005) errors.push(`BET riepilogo ${fmt(rec.bet)} ≠ TOTALE dettaglio ${fmt(rec.tot_bet)}`);
    if (rec.aggio !== undefined && Math.abs(rec.aggio - rec.tot_aggio) > 0.005) errors.push(`Aggio riepilogo ${fmt(rec.aggio)} ≠ TOTALE dettaglio ${fmt(rec.tot_aggio)}`);
    if (rec.saldo === null) errors.push('Importo residuo (saldo) non trovato');
    if (!rec.dal || !rec.al) errors.push('Periodo dal/al non trovato');
    rec.id = rec.dal;
    rec.mese = rec.al ? rec.al.slice(0, 7) : null;
    return { tipo: 'vlt', rec, errors, warnings };
  }

  function parseLines(lines) {
    const t = detectType(lines);
    if (t === 'g12') return parseG12(lines);
    if (t === 'g28') return parseG28(lines);
    if (t === 'vlt') return parseVLT(lines);
    return { tipo: null, rec: null, errors: ['Documento non riconosciuto: non è una scheda G12, G28 o un estratto VLT'], warnings: [] };
  }

  /* Confronto con un record già salvato: null se identico, altrimenti elenco differenze */
  function diffRecords(a, b) {
    const out = [];
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      if (['caricato_il', 'file', 'macchine', 'updated'].includes(k)) continue;
      const x = a[k], y = b[k];
      if (typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) > 0.005 : JSON.stringify(x) !== JSON.stringify(y)) out.push({ campo: k, prima: x, dopo: y });
    }
    if (JSON.stringify(a.macchine || []) !== JSON.stringify(b.macchine || [])) out.push({ campo: 'macchine', prima: (a.macchine || []).length, dopo: (b.macchine || []).length });
    return out.length ? out : null;
  }
  function fmt(x) { return (x ?? 0).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }


  /* Record -> documento da salvare (niente nome file, macchine VLT in forma compatta) */
  const MKEYS = ['seriale', 'bet', 'win', 'preu_canone', 'jp_network', 'jp_sala', 'aggio', 'rete'];
  function toDoc(rec) {
    const d = {};
    for (const [k, v] of Object.entries(rec)) {
      if (['file', 'id', 'saldo_calcolato', 'macchine'].includes(k) || k.startsWith('riep_')) continue;
      if (v === undefined || v === null || (typeof v === 'number' && isNaN(v))) continue;
      d[k] = v;
    }
    // le macchine senza alcun movimento nel periodo non si salvano
    if (rec.macchine) d.macchine = rec.macchine.filter(m => MKEYS.slice(1).some(k => m[k])).map(m => MKEYS.map(k => m[k]));
    return d;
  }
  function machines(doc) { return (doc.macchine || []).map(a => Object.fromEntries(MKEYS.map((k, i) => [k, a[i]]))); }

  /* Slot AWP: controllo del conteggio Romagna Giochi */
  function checkSlot(s) {
    const errors = [];
    for (const k of ['in', 'out', 'esercente', 'prelevare']) if (typeof s[k] !== 'number' || isNaN(s[k])) errors.push(`Campo "${k}" mancante`);
    if (!/^\d{4}-\d\d-\d\d$/.test(s.data || '')) errors.push('Data mancante');
    if (!errors.length) {
      const c = r2(s.in - s.out + (s.refill || 0) - (s.acconto || 0));
      if (Math.abs(c - s.prelevare) > 0.005) errors.push(`Quadratura: In − Out + Refill − Acconto = ${fmt(c)} ≠ Totale da prelevare ${fmt(s.prelevare)}`);
    }
    return errors;
  }

  return { pdfToLines, groupLines, detectType, parseG12, parseG28, parseVLT, parseLines, diffRecords, checkSlot, toDoc, machines, num, r2 };
});
