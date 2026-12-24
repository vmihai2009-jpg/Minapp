// MIHAI (Milkdrop menu > Mihai): Mihai's animated chickens stand on top of whatever Milkdrop is showing: one at a time, and
// after the third all three next to each other. The turn moves on with every new look. When the DVD logo hits a corner, the
// picture behind them takes another colour, washing in from that corner. One of these per window (player and output window).
// draw(ts, rect or null, audio, corner) every frame; next() for the next turn.
export function mihaiSurface(doc, log, urls) {
  const mk = (tag, css) => { const e = doc.createElement(tag); e.style.cssText = 'position:fixed;pointer-events:none;z-index:99;display:none;' + css; doc.body.appendChild(e); return e; };
  // two colour filters over the picture: the colour in use, and the new one while it washes in
  const base = mk('div', ''), wave = mk('div', ''), ring = mk('div', 'overflow:hidden');
  const glow = doc.createElement('div'); glow.style.cssText = 'position:absolute;border-radius:50%;box-sizing:border-box;border:solid rgba(255,255,255,.9);filter:blur(6px)'; ring.appendChild(glow);
  const birds = urls.map((url) => {
    const v = mk('video', 'object-fit:contain;object-position:50% 100%;background:transparent;transform-origin:50% 100%');
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.addEventListener('error', () => { if (v.getAttribute('src') && log) log('mihai clip cannot play: ' + v.src); });
    return { v, url, on: false, t0: null, from: 0, slot: 0, walk: false, walkAt: 0, many: 0 }; // slot: -1 left, 0 middle, 1 right
  });
  const place = (e, r) => { e.style.left = r.l + 'px'; e.style.top = r.t + 'px'; e.style.width = r.w + 'px'; e.style.height = r.h + 'px'; };
  // the first colour also stains greys and whites (sepia), or black-and-white looks would show no change
  const paint = (e, hue, stain) => { e.style.backdropFilter = `${stain ? 'sepia(.45) saturate(2.4) ' : ''}hue-rotate(${hue.toFixed(0)}deg)`; };
  const free = (v) => { try { v.pause(); } catch {} v.removeAttribute('src'); try { v.load(); } catch {} v.style.display = 'none'; };
  const turns = urls.map((_, i) => [i]); if (urls.length > 1) turns.push(urls.map((_, i) => i));
  let at = -1, move = true;
  let hue = 0, step = 0, seen = null, hitAt = null, cx = 0, cy = 0;
  const JUMP = 550, WASH = 900;
  function turn(ts) { // who is on: newcomers jump in, the ones that stay walk to their new place, the others drop out
    move = false; at = (at + 1) % turns.length; const t = turns[at];
    birds.forEach((b, i) => {
      const on = t.includes(i), slot = t.length > 1 ? t.indexOf(i) - (t.length - 1) / 2 : 0;
      if (on) { b.from = b.on ? b.slot : slot; b.slot = slot; b.walk = b.on; b.walkAt = ts; }
      if (on && !b.on) { b.on = true; b.t0 = null; if (b.v.getAttribute('src') !== b.url) b.v.src = b.url; b.v.play().catch((e) => e.name !== 'AbortError' && log && log('mihai clip failed: ' + e.message)); }
      else if (!on && b.on) { b.on = false; b.t0 = ts; }
    });
  }
  return {
    next() { move = true; },
    now: () => (turns[at] || []).slice(),
    draw(ts, r, a, corner) {
      if (!r || r.w < 40 || r.h < 30) { for (const e of [base, wave, ring, ...birds.map((b) => b.v)]) e.style.display = 'none'; hitAt = null; return; }
      if (move) turn(ts);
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
      // ----- the chickens: they jump in from below, and stretch a little on every kick, one after the other -----
      const h = r.h * 0.93, w = h * 0.56, cw = Math.min(w, r.w / turns[turns.length - 1].length), small = cw / w;
      const ease = (q) => q * q * (3 - 2 * q);
      for (const [i, b] of birds.entries()) {
        const v = b.v;
        if (b.on && b.t0 === null && v.readyState >= 2) b.t0 = ts + (turns[at].length > 1 ? i * 130 : 0); // drawn once it has a picture
        if (b.t0 === null) { v.style.display = 'none'; continue; }
        const q = Math.max(0, Math.min(1, (ts - b.t0) / JUMP)), e = q - 1;
        if (!b.on && q >= 1) { free(v); b.t0 = null; continue; }
        const dy = b.on ? Math.max(-r.h * 0.03, -(2.2 * e * e * e + 1.2 * e * e) * r.h) : q * q * r.h; // goes a little too far, then settles
        const g = ease(Math.min(1, (ts - b.walkAt) / 700)), sl = b.from + (b.slot - b.from) * g;
        const many = b.on ? (turns[at].length > 1 ? (b.walk ? g : 1) : b.walk ? 1 - g : 0) : b.many; b.many = many;
        const sc = 1 + (small - 1) * many, K = a.K * (i === 1 ? 0.6 : 1);
        v.style.display = 'block'; place(v, { l: r.l + r.w / 2 - w / 2 + sl * cw, t: r.t + r.h * 0.05, w, h });
        v.style.clipPath = `inset(-20% -20% ${Math.max(0, (dy - r.h * 0.02) / sc).toFixed(0)}px -20%)`; // never drawn below the picture
        v.style.transform = `translateY(${dy.toFixed(1)}px) scale(${(sc * (1 - K * 0.012)).toFixed(4)},${(sc * (1 + K * 0.035)).toFixed(4)})`;
        v.style.filter = p < 1 ? `brightness(${(1 + (1 - p) * 0.4).toFixed(2)})` : '';
      }
    },
    remove() { for (const b of birds) { free(b.v); b.v.remove(); } for (const e of [base, wave, ring]) e.remove(); },
  };
}
