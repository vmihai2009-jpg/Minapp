// MIHAI (Milkdrop menu > Mihai): Mihai's animated chickens stand on top of whatever Milkdrop is showing: one at a time, and
// after the third all three next to each other. The turn moves on with every new look. They stand still, as in his clips: only
// the drawn contours jitter, which is in the clips themselves, so nothing here moves, stretches or flashes them.
// When the DVD logo hits a corner, the picture behind them takes another colour, washing in from that corner.
// One of these per window (player and output window). draw(ts, rect or null, corner) every frame; next() for the next turn.
export function mihaiSurface(doc, log, urls) {
  const mk = (tag, css) => { const e = doc.createElement(tag); e.style.cssText = 'position:fixed;pointer-events:none;z-index:99;display:none;' + css; doc.body.appendChild(e); return e; };
  // two colour filters over the picture: the colour in use, and the new one while it washes in
  const base = mk('div', ''), wave = mk('div', ''), ring = mk('div', 'overflow:hidden');
  const glow = doc.createElement('div'); glow.style.cssText = 'position:absolute;border-radius:50%;box-sizing:border-box;border:solid rgba(255,255,255,.9);filter:blur(6px)'; ring.appendChild(glow);
  const birds = urls.map((url) => {
    const v = mk('video', 'object-fit:contain;object-position:50% 100%;background:transparent');
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.addEventListener('error', () => { if (v.getAttribute('src') && log) log('mihai clip cannot play: ' + v.src); });
    return { v, url, on: false };
  });
  const place = (e, r) => { e.style.left = r.l + 'px'; e.style.top = r.t + 'px'; e.style.width = r.w + 'px'; e.style.height = r.h + 'px'; };
  // the first colour also stains greys and whites (sepia), or black-and-white looks would show no change
  const paint = (e, hue, stain) => { e.style.backdropFilter = `${stain ? 'sepia(.45) saturate(2.4) ' : ''}hue-rotate(${hue.toFixed(0)}deg)`; };
  const free = (v) => { try { v.pause(); } catch {} v.removeAttribute('src'); try { v.load(); } catch {} v.style.display = 'none'; };
  const turns = urls.map((_, i) => [i]); if (urls.length > 1) turns.push(urls.map((_, i) => i));
  let at = -1, move = true, ready = false, shown = [];
  let hue = 0, step = 0, seen = null, hitAt = null, cx = 0, cy = 0;
  const WASH = 900;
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
    draw(ts, r, corner) {
      if (!r || r.w < 40 || r.h < 30) { for (const e of [base, wave, ring, ...birds.map((b) => b.v)]) e.style.display = 'none'; hitAt = null; return; }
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
      if (!ready && birds.every((b) => !b.on || b.v.readyState >= 2)) { ready = true; shown = turns[at]; birds.forEach((b) => { if (!b.on) free(b.v); }); }
      const h = r.h * 0.93, w = h * 0.56, cw = Math.min(w, r.w / turns[turns.length - 1].length), sc = shown.length > 1 ? cw / w : 1;
      birds.forEach((b, i) => {
        const k = shown.indexOf(i);
        if (k < 0) { b.v.style.display = 'none'; return; }
        const x = r.l + r.w / 2 + (k - (shown.length - 1) / 2) * cw;
        b.v.style.display = 'block'; place(b.v, { l: x - w * sc / 2, t: r.t + r.h * 0.98 - h * sc, w: w * sc, h: h * sc });
      });
    },
    remove() { for (const b of birds) { free(b.v); b.v.remove(); } for (const e of [base, wave, ring]) e.remove(); },
  };
}
