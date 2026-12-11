// Vincite Videolottery: motore del video nel browser.
// Porta in JavaScript renderer.py, bonus.py, charms.py e gloss.py della versione 2 (Trezzano sul Naviglio):
// stessi tempi, coordinate e colori; rulli, portafortuna, scintille e fondo sono esportati dal pacchetto originale.
// Il video è un MP4 H.264 verticale 640 x 1920 a 30 fps, codificato con WebCodecs e impacchettato con mp4-muxer.
window.VltVideo = (() => {
  'use strict';
  const W = 640, H = 1920, FPS = 30;
  const DURATIONS = [15, 20, 25], INTRO = 1.55, OUTRO = 1.57, MIN_TICKET_TIME = 1.45;
  const TAU = Math.PI * 2;
  const ASSETS = 'vincite/';
  const GOLD = [246, 209, 137], IVORY = [255, 242, 205];
  const AMOUNT_GOLD = [[0, [255, 254, 214]], [.25, [255, 239, 148]], [.47, [240, 172, 39]], [.50, [255, 249, 171]], [.73, [255, 196, 63]], [.91, [231, 130, 17]], [1, [255, 184, 39]]];
  const SILVER = [[0, [255, 255, 255]], [.27, [236, 244, 255]], [.46, [193, 211, 243]], [.50, [246, 250, 255]], [.72, [188, 204, 238]], [.94, [151, 166, 212]], [1, [202, 216, 247]]];
  const GOLDW = [[0, [255, 246, 196]], [.27, [255, 220, 117]], [.48, [240, 162, 47]], [.515, [255, 220, 123]], [.73, [255, 170, 54]], [.94, [225, 106, 38]], [1, [255, 159, 67]]];
  const F_SEMI = 'VltSemibold', F_BOLD = 'VltBold', F_XBOLD = 'VltExtraBold';

  const maxTickets = d => Math.floor((d - INTRO - OUTRO) / MIN_TICKET_TIME);
  const ticketTime = (d, n) => (d - INTRO - OUTRO) / n;
  const mod1 = v => ((v % 1) + 1) % 1;
  const col = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a == null ? (c[3] == null ? 1 : c[3] / 255) : a / 255})`;
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const c2d = c => c.getContext('2d', { willReadFrequently: false });

  /* ---------- risorse ---------- */
  let A = null;
  async function img(url) { const i = new Image(); i.src = url; await i.decode(); return i; }
  async function loadAssets() {
    if (A) return A;
    const faces = [[F_SEMI, 'OpenSans-Semibold.ttf'], [F_BOLD, 'OpenSans-Bold.ttf'], [F_XBOLD, 'OpenSans-ExtraBold.ttf']];
    await Promise.all(faces.map(async ([name, file]) => { const f = new FontFace(name, `url(${ASSETS}${file})`); await f.load(); document.fonts.add(f); }));
    const [fondo, r0, r1, r2, r3, ch3, ch4, bits] = await Promise.all([
      img(ASSETS + 'fondo-oro.png'), img(ASSETS + 'rullo-0.png'), img(ASSETS + 'rullo-1.png'), img(ASSETS + 'rullo-2.png'), img(ASSETS + 'rullo-3.png'),
      img(ASSETS + 'charm-3.png'), img(ASSETS + 'charm-4.png'), fetch(ASSETS + 'scintille.json').then(r => r.json())]);
    const m = c2d(mk(10, 10)); m.font = `100px ${F_BOLD}`;
    const asc = m.measureText('H').fontBoundingBoxAscent / 100 || 1.069;
    A = { fondo, reels: [r0, r1, r2, r3], charms: { 3: ch3, 4: ch4 }, bits, asc, bands: {} };
    // maschera verticale dei rulli (bonus.MASK)
    const mask = mk(1, H), mc = c2d(mask), md = mc.createImageData(1, H);
    for (let i = 0; i < H; i++) {
      let f = Math.min(1, Math.max(0, (i - 443) / 133), Math.max(0, (1565 - i) / 120));
      f = f * f * (3 - 2 * f);
      md.data[i * 4 + 3] = Math.round(255 * (.19 + .81 * f));
    }
    mc.putImageData(md, 0, 0); A.mask = mask;
    return A;
  }
  // banda di riflesso (gloss.sheen_band) nel colore indicato, con alfa = intensità
  function band(rgb) {
    const key = rgb.join(',');
    if (A.bands[key]) return A.bands[key];
    const c = mk(2048, 256), x = c2d(c), d = x.createImageData(2048, 1);
    for (let i = 0; i < 2048; i++) {
      const dist = (i - 1024) / 29;
      d.data[i * 4] = rgb[0]; d.data[i * 4 + 1] = rgb[1]; d.data[i * 4 + 2] = rgb[2];
      d.data[i * 4 + 3] = Math.round(255 * (.32 * Math.exp(-dist * dist) + .18 * Math.exp(-((dist * 2.9) ** 2))));
    }
    const row = mk(2048, 1); c2d(row).putImageData(d, 0, 0);
    x.imageSmoothingEnabled = false; x.drawImage(row, 0, 0, 2048, 256);
    return (A.bands[key] = c);
  }
  // disegna la banda di riflesso solo dove l'immagine è già opaca: shear e posizione come Image.Transform.AFFINE
  function sheen(ctx, rgb, shear, offset, h) {
    ctx.save(); ctx.globalCompositeOperation = 'source-atop';
    ctx.setTransform(1, 0, -shear, 1, -offset, 0);
    ctx.drawImage(band(rgb), 0, 0, 2048, Math.max(256, h));
    ctx.restore();
  }

  /* ---------- testo ---------- */
  function spaced(ctx, y, value, size, gap, color, x = 320) {
    ctx.font = `${size}px ${F_BOLD}`; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = col(color);
    const widths = [...value].map(ch => ctx.measureText(ch).width);
    let pos = x - (widths.reduce((a, b) => a + b, 0) + gap * (value.length - 1)) / 2;
    [...value].forEach((ch, i) => { ctx.fillText(ch, pos, y + A.asc * size); pos += widths[i] + gap; });
  }
  function centered(ctx, y, value, face, size, color, x = 320) {
    ctx.font = `${size}px ${face}`; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = col(color);
    const m = ctx.measureText(value);
    ctx.fillText(value, x - (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2, y + m.actualBoundingBoxAscent);
  }

  /* ---------- scritte lucide (gloss.GlossWord) ---------- */
  function maxFilter(src, w, h, r) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = 0; for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.max(m, src[y * w + k]);
      tmp[y * w + x] = m;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = 0; for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.max(m, tmp[k * w + x]);
      out[y * w + x] = m;
    }
    return out;
  }
  function gaussian(src, w, h, sigma) {
    // tre passate di media mobile: approssimano la sfocatura gaussiana di Pillow
    const n = 3, wIdeal = Math.sqrt(12 * sigma * sigma / n + 1); let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
    const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
    const sizes = [0, 1, 2].map(i => i < m ? wl : wl + 2);
    let a = Float32Array.from(src), b = new Float32Array(w * h);
    for (const s of sizes) {
      const r = (s - 1) / 2;
      for (let y = 0; y < h; y++) { let acc = 0; for (let k = -r; k <= r; k++) acc += a[y * w + Math.min(w - 1, Math.max(0, k))] * (k < 0 || k >= w ? 0 : 1);
        for (let x = 0; x < w; x++) { b[y * w + x] = acc / s; const o = x - r, i2 = x + r + 1; if (o >= 0) acc -= a[y * w + o]; if (i2 < w) acc += a[y * w + i2]; } }
      for (let x = 0; x < w; x++) { let acc = 0; for (let k = -r; k <= r; k++) acc += (k < 0 || k >= h) ? 0 : b[k * w + x];
        for (let y = 0; y < h; y++) { a[y * w + x] = acc / s; const o = y - r, i2 = y + r + 1; if (o >= 0) acc -= b[o * w + x]; if (i2 < h) acc += b[i2 * w + x]; } }
    }
    return a;
  }
  class GlossWord {
    constructor(value, width, height, palette, lining, shade, reflection) {
      // glifo stretto della scritta, allargato al riquadro e inclinato come in Pillow
      const probe = c2d(mk(4, 4)); probe.font = `330px ${F_XBOLD}`;
      const m = probe.measureText(value);
      const gw = Math.ceil(m.actualBoundingBoxLeft + m.actualBoundingBoxRight), gh = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
      const glyph = mk(gw, gh), g = c2d(glyph);
      g.font = `330px ${F_XBOLD}`; g.fillStyle = '#fff'; g.textBaseline = 'alphabetic'; g.fillText(value, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent);
      const S = 3, w3 = width * S, h3 = height * S, lean = Math.round(h3 * .21);
      const big = mk(w3, h3), b = c2d(big);
      b.imageSmoothingQuality = 'high'; b.setTransform(1, 0, -.21, 1, lean, 0); b.drawImage(glyph, 0, 0, w3 - lean, h3);
      const small = mk(width, height), s = c2d(small);
      s.imageSmoothingQuality = 'high'; s.drawImage(big, 0, 0, width, height);
      const MW = width + 42, MH = height + 40, N = MW * MH;
      const sd = s.getImageData(0, 0, width, height).data, mask = new Float32Array(N);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) mask[(y + 12) * MW + x + 21] = sd[(y * width + x) * 4 + 3];
      const outer = maxFilter(mask, MW, MH, 3), bevel = maxFilter(mask, MW, MH, 1);
      // base: ombra, estrusione, bordo scuro e filo di luce
      const F = new Float32Array(N * 4);
      const paste = (c, ox, oy, mk2) => {
        for (let y = 0; y < MH; y++) { const ty = y + oy; if (ty < 0 || ty >= MH) continue;
          for (let x = 0; x < MW; x++) { const a = mk2[y * MW + x] / 255; if (!a) continue; const i = (ty * MW + x) * 4;
            for (let k = 0; k < 4; k++) F[i + k] = Math.round(F[i + k] * (1 - a) + c[k] * a); } }
      };
      let shadow = new Float32Array(N);
      for (let y = 0; y + 9 < MH; y++) for (let x = 0; x < MW; x++) shadow[(y + 9) * MW + x] = outer[y * MW + x];
      shadow = gaussian(shadow, MW, MH, 5).map(v => Math.round(.94 * v));
      paste([12, 4, 24, 255], 0, 0, shadow);
      for (let o = 10; o > 0; o--) paste(shade, 0, o, outer);
      paste([50, 17, 53, 255], 0, 0, outer);
      paste(lining, 0, 0, bevel);
      // colore: gradiente verticale, labbro chiaro in alto e filo scuro in basso
      const rows = [];
      for (let y = 0; y < MH; y++) {
        const p = Math.min(1, Math.max(0, (y - 12) / Math.max(1, height - 1)));
        for (let k = 0; k < palette.length - 1; k++) {
          const [p0, c0] = palette[k], [p1, c1] = palette[k + 1];
          if (p <= p1) { const w = (p - p0) / (p1 - p0); rows.push(c0.map((v, j) => Math.round(v + (c1[j] - v) * w))); break; }
        }
      }
      const fc = mk(MW, MH), fx = c2d(fc), fd = fx.createImageData(MW, MH);
      const gc = mk(MW, MH), gx = c2d(gc), gd = gx.createImageData(MW, MH);
      for (let y = 0; y < MH; y++) for (let x = 0; x < MW; x++) {
        const i = y * MW + x, mv = mask[i];
        const top = y > 0 ? mask[i - MW] : 0, low = y < MH - 1 ? mask[i + MW] : 0;
        const lip = Math.round(Math.max(0, mv - top) * .74) / 255, bot = Math.round(Math.max(0, mv - low) * .31) / 255;
        for (let k = 0; k < 3; k++) { const t = rows[y][k]; const c1 = 255 * lip + t * (1 - lip); gd.data[i * 4 + k] = Math.round(c1 * (1 - bot)); }
        gd.data[i * 4 + 3] = mv;
        for (let k = 0; k < 4; k++) fd.data[i * 4 + k] = F[i * 4 + k];
      }
      fx.putImageData(fd, 0, 0); gx.putImageData(gd, 0, 0);
      Object.assign(this, { width: MW, height: MH, foundation: fc, glyph: gc, reflection: reflection, scratch: mk(MW, MH) });
    }
    draw(ctx, top, stage, center = 320, zoom = 1) {
      const s = c2d(this.scratch);
      s.clearRect(0, 0, this.width, this.height); s.drawImage(this.glyph, 0, 0);
      const sheenX = -135 + stage * (this.width + 295);
      sheen(s, this.reflection, .63, 1024 - sheenX, this.height);
      let y = top - 12, w = this.width, h = this.height;
      if (zoom !== 1) { w = Math.round(w * zoom); h = Math.round(h * zoom); y += Math.round((this.height - h) / 2); }
      const x = Math.round(center - w / 2);
      ctx.drawImage(this.foundation, x, y, w, h); ctx.drawImage(this.scratch, x, y, w, h);
    }
  }
  const silverWord = (t, w, h) => new GlossWord(t, w, h, SILVER, [206, 218, 250, 255], [75, 72, 131, 255], [255, 255, 255]);
  const goldWord = (t, w, h) => new GlossWord(t, w, h, GOLDW, [255, 199, 97, 255], [115, 43, 38, 255], [255, 252, 205]);
  const amountWord = (t, w, h) => new GlossWord(t, w, h, AMOUNT_GOLD, [255, 211, 91, 255], [111, 48, 8, 255], [255, 255, 234]);

  /* ---------- forme ---------- */
  const rrect = (ctx, x0, y0, x1, y1, r, fill, stroke, lw = 1) => {
    ctx.beginPath(); ctx.roundRect(x0, y0, x1 - x0 + 1, y1 - y0 + 1, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.beginPath(); ctx.roundRect(x0 + lw / 2, y0 + lw / 2, x1 - x0 + 1 - lw, y1 - y0 + 1 - lw, Math.max(0, r - lw / 2)); ctx.lineWidth = lw; ctx.strokeStyle = stroke; ctx.stroke(); }
  };
  const poly = (ctx, pts, fill) => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };
  const line = (ctx, x0, y0, x1, y1, color, w = 1) => {
    if (y0 === y1) { ctx.fillStyle = color; ctx.fillRect(Math.min(x0, x1), y0 - Math.floor((w - 1) / 2), Math.abs(x1 - x0) + 1, w); return; }
    if (x0 === x1) { ctx.fillStyle = color; ctx.fillRect(x0 - Math.floor((w - 1) / 2), Math.min(y0, y1), w, Math.abs(y1 - y0) + 1); return; }
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke();
  };
  const sparkle = (ctx, x, y, r, color) => poly(ctx, [[x - r, y], [x - r * .17, y - r * .17], [x, y - r * 1.35], [x + r * .17, y - r * .17], [x + r, y], [x + r * .17, y + r * .17], [x, y + r * 1.35], [x - r * .17, y + r * .17]], color);
  const diamond = (ctx, x, y, r, color, tall = 1) => poly(ctx, [[x - r, y], [x, y - r * tall], [x + r, y], [x, y + r * tall]], color);

  /* ---------- sfondo animato (bonus.screen, finish; charms.drift) ---------- */
  function background() {
    const c = mk(W, H), x = c2d(c);
    x.drawImage(A.fondo, 0, 0, W, H);
    spaced(x, 113, 'TREZZANO SUL NAVIGLIO', 18, 3.8, [88, 45, 7]);
    return c;
  }
  const reelLayer = () => A.reelLayer || (A.reelLayer = mk(W, H));
  function screen(ctx, base, t) {
    ctx.drawImage(base, 0, 0);
    const L = reelLayer(), l = c2d(L);
    l.globalCompositeOperation = 'source-over'; l.fillStyle = 'rgb(198,135,24)'; l.fillRect(0, 0, W, H);
    for (let i = 0; i < 4; i++) {
      const turn = t * (4 + i % 2) - .075 * Math.sin(TAU * (5 * t - i * .12));
      const cycle = Math.round(mod1(turn) * 965), x = i * 162 - 1;
      for (let k = 0; k < 3; k++) l.drawImage(A.reels[i], x, k * 965 - cycle);
      if (i) {
        l.fillStyle = 'rgb(175,117,21)'; l.fillRect(x - 8, 0, 6, H);
        line(l, x - 8, 0, x - 8, H, 'rgb(255,218,122)', 1);
        line(l, x - 3, 0, x - 3, H, 'rgb(234,167,51)', 2);
      }
    }
    l.globalCompositeOperation = 'destination-in'; l.drawImage(A.mask, 0, 0, W, H); l.globalCompositeOperation = 'source-over';
    ctx.drawImage(L, 0, 0);
    for (const side of [-1, 1]) for (let j = 0; j < 3; j++) line(ctx, 320 + side * (299 + j * 7), 0, 320 + side * (299 + j * 7), H, col([201, 128, 73], 116 - j * 34), j === 0 ? 2 : 1);
    for (const [side, c, light] of [[-1, [28, 83, 234], [106, 170, 255]], [1, [217, 19, 49], [255, 117, 127]]]) {
      const x = 320 + side * 306;
      for (const y of [675, 1203, 1568]) {
        const len = 45 + Math.round(11 * Math.sin(TAU * t * 4 + side + y * .06));
        rrect(ctx, x - 5, y - 7, x + 5, y + len + 7, 5, col(c, 56));
        rrect(ctx, x - 2, y, x + 2, y + len, 2, col(c, 237));
        line(ctx, x, y + 3, x, y + len - 3, col(light, 196), 1);
      }
    }
    const ly = 1240 + Math.trunc(21 * Math.sin(TAU * t * 5));
    for (const [w, a] of [[20, 18], [9, 37], [3, 184]]) line(ctx, 0, ly, W, ly, col([255, 215, 132], a), w);
    for (let y = 1610; y < 1688; y++) line(ctx, 104, y, 536, y, col([61, 30, 3], Math.round(176 * Math.sin(Math.PI * (y - 1610) / 78))), 1);
    for (const x of [118, 522]) sparkle(ctx, x, 1647, 9, col([255, 213, 122], 230));
    line(ctx, 145, 1609, 495, 1609, col([255, 194, 106], 108)); line(ctx, 145, 1687, 495, 1687, col([255, 194, 106], 108));
  }
  function finish(ctx, t) {
    [[26, 589], [617, 748], [37, 1261], [601, 1396], [112, 1533], [523, 1525], [36, 238], [603, 287]].forEach(([x, y], i) => {
      const p = Math.max(0, Math.cos(TAU * (3 * t + i * .137))) ** 7;
      if (p > .025) { const r = 4 + 15 * p; sparkle(ctx, x, y, r, col([255, 246, 188], Math.round(227 * p))); sparkle(ctx, x, y, r * .37, col([255, 255, 235], Math.round(255 * p))); }
    });
    const th = TAU * t;
    A.bits.forEach(([x0, y0, r, p, c], i) => {
      const x = x0 + 10 * Math.sin(p + th), y = y0 + 26 * Math.sin(p + th * 2);
      if (160 < x && x < 480 && 210 < y && y < 558) return;
      const light = .55 + .45 * Math.sin(p + th * 3);
      if (i % 3 === 0) sparkle(ctx, x, y, r * (.5 + .5 * light), col(c, Math.round(235 * light)));
      else { const dx = r * Math.cos(p + th), dy = r * Math.sin(p + th); line(ctx, x - dx, y - dy, x + dx, y + dy, col(c, Math.round(160 * light)), 2); }
    });
  }
  const REFL = { 3: [253, 255, 255], 4: [246, 255, 225] };
  function drift(ctx, phase) {
    const turn = TAU * phase;
    for (const [key, x, y, off] of [[3, 112, 572, .4], [4, 529, 572, 2.4]]) {
      const dir = x < 320 ? 1 : -1, swing = Math.sin(turn * 2 + off), src = A.charms[key], size = src.width;
      const sc = A['charm' + key] || (A['charm' + key] = mk(src.width, src.height)), s = c2d(sc);
      s.clearRect(0, 0, sc.width, sc.height); s.drawImage(src, 0, 0);
      const center = mod1(phase * 4 + .19 * key) * (size * 1.95) - size * .48;
      sheen(s, REFL[key], .55, 1024 - center - .275 * size, size);
      ctx.save(); ctx.translate(x + dir * 9 * Math.cos(turn + off), y + 9 * swing); ctx.rotate(-dir * (14 + 11 * swing) * Math.PI / 180);
      ctx.drawImage(sc, -sc.width / 2, -sc.height / 2); ctx.restore();
    }
  }
  let WORDS = null;
  const words = () => WORDS || (WORDS = { first: silverWord('QUESTA', 355, 67), second: goldWord('SETTIMANA', 521, 83), tickets: silverWord('BIGLIETTI', 340, 58), winning: goldWord('VINCENTI', 310, 62), bonus: goldWord('BONUS', 242, 53) });
  function footer(ctx) {
    rrect(ctx, 109, 1709, 531, 1766, 22, col([57, 27, 3], 200));
    rrect(ctx, 123, 1718, 184, 1757, 19, null, col([224, 173, 81], 255), 1);
    centered(ctx, 1727, '18+', F_BOLD, 20, GOLD, 154);
    centered(ctx, 1727, 'Gioca responsabilmente', F_SEMI, 20, IVORY, 355);
  }

  /* ---------- biglietti ---------- */
  function contain(iw, ih, w, h) {
    const ri = iw / ih, rd = w / h;
    return ri > rd ? [w, Math.max(1, Math.round(ih / iw * w))] : ri < rd ? [Math.max(1, Math.round(iw / ih * h)), h] : [w, h];
  }
  function mount(scan, width, height, angle) {
    const [iw, ih] = contain(scan.width, scan.height, width, height), margin = 12, cw = iw + 2 * margin, chh = ih + 2 * margin;
    const card = mk(cw, chh), c = c2d(card);
    rrect(c, 0, 0, cw - 1, chh - 1, 15, 'rgb(16,25,25)', 'rgb(228,185,109)', 2);
    rrect(c, 5, 5, cw - 6, chh - 6, 11, null, 'rgb(100,82,54)', 1);
    c.imageSmoothingQuality = 'high'; c.drawImage(scan, margin, margin, iw, ih);
    const rad = angle * Math.PI / 180, rw = Math.ceil(Math.abs(cw * Math.cos(rad)) + Math.abs(chh * Math.sin(rad))), rh = Math.ceil(Math.abs(cw * Math.sin(rad)) + Math.abs(chh * Math.cos(rad)));
    const sprite = mk(rw + 76, rh + 76), s = c2d(sprite);
    s.shadowColor = 'rgba(0,0,0,.83)'; s.shadowBlur = 32; s.shadowOffsetY = 14;
    s.translate(38 + rw / 2, 38 + rh / 2); s.rotate(-rad); s.imageSmoothingQuality = 'high'; s.drawImage(card, -cw / 2, -chh / 2);
    return sprite;
  }
  const place = (ctx, sprite, x, y) => ctx.drawImage(sprite, Math.round(x - sprite.width / 2), Math.round(y - sprite.height / 2));
  function pulse(age, pts) {
    for (let k = 0; k < pts.length - 1; k++) {
      const [s0, lo] = pts[k], [e1, hi] = pts[k + 1];
      if (age <= e1) { let p = Math.max(0, (age - s0) / (e1 - s0)); p = p * p * (3 - 2 * p); return lo + (hi - lo) * p; }
    }
    return pts[pts.length - 1][1];
  }
  // foto del biglietto: orientamento EXIF, massimo 1800 px, trasparenze su bianco, rotazione scelta (senso orario)
  async function prepareScan(blob, angle) {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    const q = angle % 180 !== 0, c = mk(q ? h : w, q ? w : h), x = c2d(c);
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2); x.rotate(angle * Math.PI / 180); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, -w / 2, -h / 2, w, h);
    bmp.close();
    return c;
  }

  /* ---------- montaggio (renderer.Renderer) ---------- */
  class Renderer {
    constructor(scans, amounts, duration) {
      const n = scans.length;
      Object.assign(this, { count: n, duration, totalFrames: duration * FPS, slot: ticketTime(duration, n) });
      this.transition = Math.min(.54, this.slot * .31);
      this.sceneStarts = Array.from({ length: n + 1 }, (_, i) => INTRO + i * this.slot);
      this.base = background();
      this.art = scans.map(s => mount(s, 502, 382, 0));
      const m = Math.min(4, n);
      this.fanPositions = { 1: [[320, 1016]], 2: [[294, 925], [349, 1080]], 3: [[290, 869], [350, 1001], [298, 1138]], 4: [[303, 866], [350, 961], [285, 1059], [350, 1150]] }[m];
      this.fan = scans.slice(0, m).map((s, i) => mount(s, m === 1 ? 435 : 388, 249, [11, -8, 8, -9][i]));
      this.large = amounts.map(v => amountWord(v, v.length < 10 ? 512 : 550, v.length < 13 ? 122 : 105));
      const columns = n === 1 ? 1 : n <= 8 ? 2 : 3, rows = Math.ceil(n / columns);
      const bw = columns < 3 ? 260 : 170, rowH = n <= 4 ? 78 : columns === 2 ? 60 : 52;
      const top = n <= 4 ? 1317 : Math.min(1317, 1568 - rows * rowH);
      this.boxes = amounts.map((v, i) => {
        const row = Math.floor(i / columns), c = i % columns, inRow = Math.min(columns, n - row * columns);
        const x = 320 + (c - (inRow - 1) / 2) * (bw + 6), y = top + row * rowH;
        let h = n <= 4 ? 43 : columns === 2 ? 38 : 34; if (v.length > 12) h -= 4;
        return { word: amountWord(v, bw - (columns < 3 ? 26 : 17), h), x, y, bw, rowH, h };
      });
      this.layers = this.sceneText();
      this.bg = mk(W, H); this.a = mk(W, H); this.b = mk(W, H); this.out = mk(W, H);
    }
    sceneText() {
      const intro = mk(W, H), d = c2d(intro);
      spaced(d, 345, 'VIDEOLOTTERY', 20, 6, [88, 45, 7]);
      for (const b of this.boxes) rrect(d, b.x - b.bw / 2, b.y, b.x + b.bw / 2, b.y + b.rowH - 4, 11, col([59, 27, 5], 233), col([255, 200, 94], 205), 1);
      const scenes = [intro];
      for (let i = 0; i < this.count; i++) {
        const l = mk(W, H), x = c2d(l);
        rrect(x, 18, 663, 621, 887, 27, col([57, 27, 3], 208), col([255, 211, 111], 202), 1);
        spaced(x, 685, 'VINCITA VIDEOLOTTERY', 22, 4, GOLD);
        line(x, 234, 902, 308, 902, col([250, 215, 146], 224)); line(x, 332, 902, 406, 902, col([250, 215, 146], 224));
        diamond(x, 320, 902, 5, col(IVORY), 1.35);
        const pitch = Math.min(80, 400 / this.count);
        for (let j = 0; j < this.count; j++) {
          const cx = 320 + (j - (this.count - 1) / 2) * pitch, w = pitch * .72;
          rrect(x, cx - w / 2, 1490, cx + w / 2, 1490 + (j === i ? 4 : 2), 2, j === i ? col(GOLD) : col([107, 75, 31], 255));
        }
        scenes.push(l);
      }
      return scenes;
    }
    drawAmount(ctx, index, t) {
      const reveal = this.sceneStarts[index] + this.transition * .5;
      const age = Math.max(0, t - reveal) * Math.max(1, 2.4 / this.slot);
      const zoom = pulse(age, [[0, .64], [.26, 1.055], [.45, .965], [.63, 1.0], [1.24, 1.0], [1.54, .84], [1.77, 1.055], [1.98, .97], [2.15, 1.0]]);
      const sa = age < 1.35 ? age : age - 1.54;
      if (.10 < sa && sa < .61) {
        const p = (sa - .10) / .51, strength = Math.sin(Math.PI * p) ** 1.25;
        for (const sign of [-1, 1]) {
          for (let i = 0; i < 7; i++) {
            const x = 320 + sign * (200 + p * 96 - i * 7), y = 807 + (i - 3) * (16 + p * 10);
            line(ctx, x, y, x + sign * (4 + 17 * strength), y + (i - 3) * 2, col([255, 239, 177], Math.round((130 + i * 12) * strength)), 2);
          }
          sparkle(ctx, 320 + sign * (251 + 36 * p), 807, 4 + 12 * strength, col([255, 251, 214], Math.round(250 * strength)));
        }
      }
      this.large[index].draw(ctx, 734, mod1(t / 3 + .27), 320, zoom);
    }
    compose(canvas, scene, shift, t) {
      const ctx = c2d(canvas), theta = TAU * t / this.duration, p = theta * 2 + scene * .55;
      ctx.drawImage(this.bg, 0, 0);
      if (scene === 0) {
        this.fanPositions.forEach(([cx, cy], j) => place(ctx, this.fan[j], cx + 6 * Math.sin(p + j * .8), cy + 12 * Math.sin(p + j * .53) + shift));
      } else {
        const sprite = this.art[scene - 1], y = 926 + 8 * Math.sin(p) + shift, cy = y + (sprite.height - 76) / 2;
        place(ctx, sprite, 320, cy);
        const cw = sprite.width - 76, gx = 320 - cw / 2 + cw * ((t - this.sceneStarts[scene - 1]) / this.slot);
        if (Math.abs(gx - 320) < cw / 2 - 9) {
          const r = 17, gy = Math.round(y) + 1;
          for (let dx = -r; dx <= r; dx++) {
            const k = (1 - Math.abs(dx) / r) ** 1.8;
            ctx.fillStyle = `rgb(${[228, 185, 109].map((c, i) => Math.round(c + ([255, 246, 209][i] - c) * k)).join(',')})`;
            ctx.fillRect(Math.round(gx) + dx, gy, 1, 1);
          }
          diamond(ctx, Math.round(gx), gy, 3, 'rgb(255,239,197)', 1.5);
        }
      }
      return canvas;
    }
    frame(idx) {
      const t = idx * this.duration / (this.totalFrames - 1), ph = t / this.duration, w = words();
      const bg = c2d(this.bg);
      screen(bg, this.base, ph); finish(bg, ph); drift(bg, ph);
      w.first.draw(bg, 151, mod1(ph * 3 + .07)); w.second.draw(bg, 228, mod1(ph * 3));
      w.bonus.draw(bg, 1619, mod1(ph * 3 + .44));
      footer(bg);
      let scene = 0, start = null;
      this.sceneStarts.forEach((b, i) => { if (t >= b) { scene = (i + 1) % (this.count + 1); start = b; } });
      let mix = 1;
      if (start !== null && t < start + this.transition) { mix = (t - start) / this.transition; mix = mix * mix * (3 - 2 * mix); }
      const prior = ((scene - 1) % (this.count + 1) + this.count + 1) % (this.count + 1);
      const out = c2d(this.out);
      this.compose(this.a, scene, (1 - mix) * 35, t);
      if (mix < 1) {
        this.compose(this.b, prior, -mix * 35, t);
        out.globalAlpha = 1; out.drawImage(this.b, 0, 0); out.globalAlpha = mix; out.drawImage(this.a, 0, 0); out.globalAlpha = 1;
      } else out.drawImage(this.a, 0, 0);
      const label = mix >= .5 ? scene : prior;
      out.drawImage(this.layers[label], 0, 0);
      if (label === 0) {
        w.tickets.draw(out, 386, mod1(ph * 5 + .05)); w.winning.draw(out, 451, mod1(ph * 5));
        this.boxes.forEach((b, i) => b.word.draw(out, Math.round(b.y + (b.rowH - b.h - 9) / 2), mod1(t / 5 + i * .12), b.x));
      } else this.drawAmount(out, label - 1, t);
      return this.out;
    }
  }

  /* ---------- codifica MP4 ---------- */
  async function pickCodec() {
    if (!window.VideoEncoder || !window.Mp4Muxer) return null;
    for (const codec of ['avc1.640029', 'avc1.4d0029', 'avc1.42e029', 'avc1.640032']) {
      const cfg = { codec, width: W, height: H, bitrate: 7_000_000, framerate: FPS, avc: { format: 'avc' } };
      try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch (e) { /* prova il successivo */ }
    }
    return null;
  }
  const supported = async () => !!(await pickCodec());
  // tickets: [{ blob, amount: '€ 1.200,30', angle }]
  async function render(tickets, duration, onProgress = () => {}, signal) {
    if (!DURATIONS.includes(duration) || tickets.length < 1 || tickets.length > maxTickets(duration)) throw new Error('Controlla la durata e il numero di biglietti.');
    const cfg = await pickCodec();
    if (!cfg) throw new Error('Questo browser non sa creare video MP4: usa Chrome o Edge aggiornati.');
    await loadAssets();
    onProgress(0, 'Preparazione delle foto…');
    const scans = [];
    for (const t of tickets) scans.push(await prepareScan(t.blob, t.angle || 0));
    const r = new Renderer(scans, tickets.map(t => t.amount), duration);
    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({ target, video: { codec: 'avc', width: W, height: H, frameRate: FPS }, fastStart: 'in-memory' });
    let failure = null;
    const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { failure = e; } });
    enc.configure(cfg);
    const opening = mk(W, H); c2d(opening).drawImage(r.frame(0), 0, 0);
    const us = 1e6 / FPS;
    for (let i = 0; i < r.totalFrames; i++) {
      if (signal && signal.aborted) { enc.close(); throw new Error('Generazione annullata.'); }
      if (failure) throw failure;
      const still = (i === 0 || i === r.totalFrames - 1) ? opening : r.frame(i);
      const vf = new VideoFrame(still, { timestamp: Math.round(i * us), duration: Math.round(us) });
      enc.encode(vf, { keyFrame: i % 60 === 0 }); vf.close();
      while (enc.encodeQueueSize > 4) await new Promise(res => setTimeout(res, 2));
      if (i % 6 === 0) { onProgress(Math.min(98, Math.round(100 * i / r.totalFrames)), 'Creazione del video…'); await new Promise(res => setTimeout(res, 0)); }
    }
    await enc.flush(); enc.close();
    if (failure) throw failure;
    muxer.finalize();
    onProgress(100, 'Video pronto.');
    return new Blob([target.buffer], { type: 'video/mp4' });
  }
  // un solo fotogramma, per le prove
  async function still(tickets, duration, idx) {
    await loadAssets();
    const scans = []; for (const t of tickets) scans.push(await prepareScan(t.blob, t.angle || 0));
    return new Renderer(scans, tickets.map(t => t.amount), duration).frame(idx);
  }
  return { W, H, FPS, DURATIONS, maxTickets, ticketTime, render, still, supported };
})();
