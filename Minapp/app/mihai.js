// MIHAI (Milkdrop menu > Mihai): Mihai's animated chickens stand on top of whatever Milkdrop is showing: one at a time, and
// after the third all three next to each other. The turn moves on with every new look. They stand still, as in his clips: only
// the drawn contours jitter, which is in the clips themselves. Nothing here moves, stretches or recolours the drawing.
// They react to the music around the drawing: lines that follow the contour light up outwards like an equaliser, a contour
// flies off on every beat, and the clip's own jitter speeds up a little when it gets loud. With all three on, the first
// follows the bass, the second the voices and synths, the third the hi-hats.
// When the DVD logo hits a corner, the picture behind them takes another colour, washing in from that corner.
// One of these per window (player and output window). draw(ts, rect or null, corner, audio) every frame; next() for the next turn.
export function mihaiSurface(doc, log, urls) {
  const mk = (tag, css) => { const e = doc.createElement(tag); e.style.cssText = 'position:fixed;pointer-events:none;z-index:99;display:none;' + css; doc.body.appendChild(e); return e; };
  // two colour filters over the picture: the colour in use, and the new one while it washes in
  const base = mk('div', ''), wave = mk('div', ''), ring = mk('div', 'overflow:hidden');
  const glow = doc.createElement('div'); glow.style.cssText = 'position:absolute;border-radius:50%;box-sizing:border-box;border:solid rgba(255,255,255,.9);filter:blur(6px)'; ring.appendChild(glow);
  const lines = mk('canvas', ''), lg = lines.getContext('2d'); // behind the chickens
  const birds = urls.map((url) => {
    const v = mk('video', 'object-fit:contain;object-position:50% 100%;background:transparent');
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.addEventListener('error', () => { if (v.getAttribute('src') && log) log('mihai clip cannot play: ' + v.src); });
    return { v, url, on: false, rings: null, lev: 0, flies: [] };
  });
  const place = (e, r) => { e.style.left = r.l + 'px'; e.style.top = r.t + 'px'; e.style.width = r.w + 'px'; e.style.height = r.h + 'px'; };
  // the first colour also stains greys and whites (sepia), or black-and-white looks would show no change
  const paint = (e, hue, stain) => { e.style.backdropFilter = `${stain ? 'sepia(.45) saturate(2.4) ' : ''}hue-rotate(${hue.toFixed(0)}deg)`; };
  const free = (v) => { try { v.pause(); } catch {} v.removeAttribute('src'); try { v.load(); } catch {} v.style.display = 'none'; };
  const turns = urls.map((_, i) => [i]); if (urls.length > 1) turns.push(urls.map((_, i) => i));
  let at = -1, move = true, ready = false, shown = [];
  let hue = 0, step = 0, seen = null, hitAt = null, cx = 0, cy = 0;
  const WASH = 900, FLY = 850, RINGS = 6, SH = 420, GAP = 7, PAD = RINGS * GAP + 12; // ring sizes for a chicken SH pixels high
  const canvas = (w, h) => { const c = doc.createElement('canvas'); c.width = w; c.height = h; return c; };
  function rings(v) { // the chicken's outline, and lines round it at growing distances (white; made once per clip)
    const sw = Math.round(SH * v.videoWidth / v.videoHeight), W = sw + 2 * PAD, H = SH + 2 * PAD, grow = (c, r) => {
      const o = canvas(W, H), g = o.getContext('2d'); g.drawImage(c, 0, 0);
      for (let i = 0; i < 20; i++) g.drawImage(c, Math.cos(i / 20 * Math.PI * 2) * r, Math.sin(i / 20 * Math.PI * 2) * r);
      return o;
    };
    let body = canvas(W, H); const g = body.getContext('2d'); g.drawImage(v, PAD, PAD, sw, SH); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    const out = [];
    for (let i = 0; i < RINGS; i++) {
      const inner = grow(body, GAP - 3), outer = grow(inner, 3), l = outer.getContext('2d'); body = grow(inner, 3);
      l.globalCompositeOperation = 'destination-out'; l.drawImage(inner, 0, 0); out.push(outer);
    }
    return { W, H, out };
  }
  const tint = canvas(1, 1), tg = tint.getContext('2d');
  function stamp(rg, i, col, x, y, k, a) { // ring i in a colour, centred on x with its feet on y, k = size, a = strength
    if (a <= 0.01) return;
    if (tint.width !== rg.W || tint.height !== rg.H) { tint.width = rg.W; tint.height = rg.H; }
    tg.globalCompositeOperation = 'copy'; tg.drawImage(rg.out[i], 0, 0); tg.globalCompositeOperation = 'source-in'; tg.fillStyle = col; tg.fillRect(0, 0, rg.W, rg.H);
    lg.globalAlpha = Math.min(1, a); lg.drawImage(tint, x - rg.W * k / 2, y - (rg.H / 2 + SH / 2) * k, rg.W * k, rg.H * k);
  }
  let lastK = 0, lastTs = 0, rateAt = 0;
  function music(ts, r, a, boxes, h) {
    const q = Math.min(2, 1280 / r.w), W = Math.round(r.w * q), H = Math.round(r.h * q);
    lines.style.display = 'block'; place(lines, r);
    if (lines.width !== W || lines.height !== H) { lines.width = W; lines.height = H; }
    lg.setTransform(q, 0, 0, q, 0, 0); lg.imageSmoothingQuality = 'high'; lg.clearRect(0, 0, r.w, r.h);
    const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0; lastTs = ts;
    const beat = a.K > 0.95 && lastK < 0.9; lastK = a.K;
    const rate = ts - rateAt > 400;
    if (rate) rateAt = ts;
    const base = (48 + hue) % 360, wob = Math.floor(ts / 160); // the lines jitter by hand too, about as fast as the drawing
    for (const { b, k, n, x, y } of boxes) {
      if (rate) { const want = Math.round((1 + a.L * 1.2) * 4) / 4; if (b.v.playbackRate !== want) b.v.playbackRate = want; }
      if (!b.rings) { try { b.rings = rings(b.v); } catch { continue; } }
      const now = n > 1 ? [a.B, a.M, a.H][k % 3] || 0 : Math.max(a.B, (a.M || 0) * 0.8);
      b.lev = Math.max(now, b.lev - dt * 2.2); // quick up, slower down
      if (beat && b.lev > 0.3) { b.flies.push({ at: ts, hue: (base + k * 60 + b.flies.length * 25) % 360 }); if (b.flies.length > 4) b.flies.shift(); }
      b.flies = b.flies.filter((f) => ts - f.at < FLY);
      const s = h / SH, up = x - r.l, dn = y - r.t;
      for (const f of b.flies) { const p = (ts - f.at) / FLY, e = 1 - (1 - p) * (1 - p); stamp(b.rings, RINGS - 1, `hsl(${f.hue} 100% 65%)`, up, dn + h * 0.22 * e, s * (1 + e * 0.55), (1 - p) * 0.9); }
      for (let i = 0; i < RINGS; i++) {
        const on = Math.max(0, Math.min(1, b.lev * RINGS * 1.05 - i)), j = (m) => (Math.sin((wob + i * 7 + k * 3) * m) * 1.3 * s);
        stamp(b.rings, i, `hsl(${(base + k * 60 + i * 14) % 360} 100% ${68 - i * 2}%)`, up + j(12.9), dn + j(78.2), s, on * (1 - i * 0.08));
      }
    }
    lg.globalAlpha = 1;
  }
  function turn() { // who is on; the clips of the others are let go once the new ones can be drawn
    move = false; ready = false; at = (at + 1) % turns.length;
    birds.forEach((b, i) => {
      b.on = turns[at].includes(i);
      if (b.on && b.v.getAttribute('src') !== b.url) { b.v.src = b.url; b.v.play().catch((e) => e.name !== 'AbortError' && log && log('mihai clip failed: ' + e.message)); }
    });
  }
  return {
    next() { move = true; },
    now: () => (turns[at] || []).slice(),
    draw(ts, r, corner, a) {
      if (!r || r.w < 40 || r.h < 30) { for (const e of [base, wave, ring, lines, ...birds.map((b) => b.v)]) e.style.display = 'none'; hitAt = null; return; }
      if (move) turn();
      // ----- the colour -----
      const n = corner ? corner.n : 0;
      if (seen === null) seen = n;
      if (n !== seen) {
        seen = n; if (hitAt !== null) hue = (hue + step) % 360;
        step = 80 + Math.random() * 200; hitAt = ts; cx = corner.x; cy = 1 - corner.y;
      }
      const p = hitAt === null ? 1 : Math.min(1, (ts - hitAt) / WASH);
      if (hitAt !== null && p >= 1) { hue = (hue + step) % 360; hitAt = null; }
      if (hue) { base.style.display = 'block'; place(base, r); paint(base, hue, true); } else base.style.display = 'none';
      if (hitAt !== null) {
        const R = Math.hypot(r.w, r.h) * p * 1.05, x = cx * r.w, y = cy * r.h, b = Math.max(3, r.h * 0.05 * (1 - p));
        wave.style.display = ring.style.display = 'block'; place(wave, r); place(ring, r);
        paint(wave, step, !hue); wave.style.clipPath = `circle(${R.toFixed(0)}px at ${x}px ${y}px)`;
        glow.style.left = (x - R) + 'px'; glow.style.top = (y - R) + 'px'; glow.style.width = glow.style.height = 2 * R + 'px'; glow.style.borderWidth = b + 'px'; glow.style.opacity = (1 - p).toFixed(2);
      } else wave.style.display = ring.style.display = 'none';
      // ----- the chickens: a straight change from one turn to the next, each in its place -----
      if (!ready && birds.every((b) => !b.on || b.v.readyState >= 2)) { ready = true; shown = turns[at]; birds.forEach((b) => { if (!b.on) free(b.v); b.lev = 0; b.flies = []; }); }
      const h = r.h * 0.93, w = h * 0.56, cw = Math.min(w, r.w / turns[turns.length - 1].length), sc = shown.length > 1 ? cw / w : 1, boxes = [];
      birds.forEach((b, i) => {
        const k = shown.indexOf(i);
        if (k < 0) { b.v.style.display = 'none'; return; }
        const x = r.l + r.w / 2 + (k - (shown.length - 1) / 2) * cw;
        const bottom = r.t + r.h * 0.98, bw = w * sc, bh = h * sc;
        b.v.style.display = 'block'; place(b.v, { l: x - bw / 2, t: bottom - bh, w: bw, h: bh });
        boxes.push({ b, k, n: shown.length, x, y: bottom });
      });
      if (a && boxes.length) music(ts, r, a, boxes, h * sc); else lines.style.display = 'none';
    },
    remove() { for (const b of birds) { free(b.v); b.v.remove(); } for (const e of [base, wave, ring, lines]) e.remove(); },
  };
}
