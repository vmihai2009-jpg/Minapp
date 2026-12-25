// MIHAI (Milkdrop menu > Mihai): Mihai's animated chickens stand on top of whatever Milkdrop is showing: one at a time, and
// after the third all three next to each other. The turn moves on with every new look. They stand still, as in his clips: only
// the drawn contours jitter. Each clip is two drawings taking turns three times a second, so that is what is kept: two pictures.
// Nothing here moves, stretches or recolours the drawing.
// They react to the music around the drawing: lines that follow the contour light up outwards like an equaliser, a contour
// flies off on every beat, and the jitter speeds up a little when it gets loud. With all three on, the first follows the
// bass, the second the voices and synths, the third the hi-hats.
// When the DVD logo hits a corner, the picture behind them takes another colour, washing in from that corner.
// For speed everything is painted once and then only faded and moved, which the graphics chip does by itself: nothing is
// redrawn from frame to frame.
// One of these per window (player and output window). clips: [{ a, b }] picture addresses.
// draw(ts, rect or null, corner, audio) every frame; next() for the next turn.
export function mihaiSurface(doc, log, clips) {
  const WASH = 900, FLY = 850, FLIES = 3, RINGS = 6, SH = 420, GAP = 7, PAD = RINGS * GAP + 12; // ring sizes for a chicken SH pixels high
  const canvas = (w, h) => { const c = doc.createElement('canvas'); c.width = w; c.height = h; return c; };
  const css = (e, k, v) => { const o = e.__css || (e.__css = {}); if (o[k] !== v) { o[k] = v; e.style[k] = v; } }; // only real changes reach the page
  const mk = (e, more) => { e.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:99;' + more; doc.body.appendChild(e); return e; };
  const shows = (e, on) => css(e, 'display', on ? 'block' : 'none');
  const place = (e, l, t, w, h) => { css(e, 'left', l + 'px'); css(e, 'top', t + 'px'); css(e, 'width', w + 'px'); css(e, 'height', h + 'px'); };
  // two colour filters over the picture: the colour in use, and the new one while it washes in
  const base = mk(doc.createElement('div'), 'display:none'), wave = mk(doc.createElement('div'), 'display:none'), ring = mk(doc.createElement('div'), 'display:none;overflow:hidden');
  const glow = doc.createElement('div'); glow.style.cssText = 'position:absolute;left:0;top:0;width:512px;height:512px;border-radius:50%;box-sizing:border-box;border:10px solid rgba(255,255,255,.9);filter:blur(3px);transform-origin:0 0;will-change:transform,opacity'; ring.appendChild(glow);
  // the first colour also stains greys and whites (sepia), or black-and-white looks would show no change
  const paint = (e, hue, stain) => css(e, 'backdropFilter', `${stain ? 'sepia(.45) saturate(2.4) ' : ''}hue-rotate(${hue.toFixed(0)}deg)`);
  // one stage per window keeps the lines inside the picture; lines behind, drawings in front
  const stage = mk(doc.createElement('div'), 'display:none;overflow:hidden');
  const put = (e, more) => { e.style.cssText = 'position:absolute;left:0;top:0;opacity:0;will-change:transform,opacity;transform-origin:0 0;' + more; stage.appendChild(e); return e; };
  const birds = clips.map((c) => ({ clip: c, rings: [], flies: [], pics: [], ready: false, bad: false, on: false, lev: 0, next: 0, hue: null }));
  for (const b of birds) {
    b.pics = [b.clip.a, b.clip.b].map((u) => { const im = doc.createElement('img'); im.src = u; return im; });
    Promise.all(b.pics.map((im) => im.decode())).then(() => { b.ready = true; }).catch((e) => { b.bad = true; if (log) log('mihai picture failed: ' + b.clip.a + ' ' + e.message); });
  }
  function build(b) { // the outline, and lines round it at growing distances (white masks; made once)
    const im = b.pics[0], sw = Math.round(SH * im.naturalWidth / im.naturalHeight), W = sw + 2 * PAD, H = SH + 2 * PAD, grow = (c, r) => {
      const o = canvas(W, H), g = o.getContext('2d'); g.drawImage(c, 0, 0);
      for (let i = 0; i < 20; i++) g.drawImage(c, Math.cos(i / 20 * Math.PI * 2) * r, Math.sin(i / 20 * Math.PI * 2) * r);
      return o;
    };
    let body = canvas(W, H); const g = body.getContext('2d'); g.drawImage(im, PAD, PAD, sw, SH); g.globalCompositeOperation = 'source-in'; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < RINGS; i++) {
      const inner = grow(body, GAP - 3), outer = grow(inner, 3), l = outer.getContext('2d'); body = grow(inner, 3);
      l.globalCompositeOperation = 'destination-out'; l.drawImage(inner, 0, 0); b.rings.push(outer);
    }
    b.W = W; b.H = H; b.sw = sw;
    for (let i = 0; i < FLIES; i++) b.flies.push({ el: canvas(W, H), at: -1e9 });
  }
  function colour(b, k, hue) { // paints the lines; only when the colour changes (a corner hit)
    if (b.hue === hue) return; b.hue = hue;
    const dye = (c, col) => { const g = c.getContext('2d'); g.globalCompositeOperation = 'source-in'; g.fillStyle = col; g.fillRect(0, 0, b.W, b.H); };
    b.rings.forEach((c, i) => dye(c, `hsl(${(hue + k * 60 + i * 14) % 360} 100% ${68 - i * 2}%)`));
    b.flies.forEach((f, i) => { const g = f.el.getContext('2d'); g.globalCompositeOperation = 'copy'; g.drawImage(b.rings[RINGS - 1], 0, 0); dye(f.el, `hsl(${(hue + k * 60 + i * 25) % 360} 100% 65%)`); });
  }
  // the stage is filled in a fixed order: every line behind every drawing
  birds.forEach((b, k) => { b.prep = () => { if (b.rings.length || !b.ready) return; build(b); colour(b, k, 48); for (const c of [...b.flies.map((f) => f.el), ...b.rings]) { put(c, ''); stage.insertBefore(c, stage.firstChild); } b.pics.forEach((im) => put(im, '')); }; });
  const turns = clips.map((_, i) => [i]); if (clips.length > 1) turns.push(clips.map((_, i) => i));
  let at = -1, move = true, shown = [];
  let hue = 0, step = 0, seen = null, hitAt = null, cx = 0, cy = 0;
  let lastK = 0, lastTs = 0, flip = 0, flipAt = 0;
  return {
    next() { move = true; },
    now: () => shown.slice(),
    draw(ts, r, corner, a) {
      if (!r || r.w < 40 || r.h < 30) { for (const e of [base, wave, ring, stage]) shows(e, false); hitAt = null; return; }
      // one chicken's lines are made per frame at most, so the start does not hitch
      const todo = birds.find((b) => b.ready && !b.rings.length); if (todo) todo.prep();
      if (move) { const n = (at + 1) % turns.length; if (turns[n].every((i) => birds[i].rings.length || birds[i].bad)) { at = n; move = false; shown = turns[n].filter((i) => !birds[i].bad); birds.forEach((b) => { b.lev = 0; b.flies.forEach((f) => { f.at = -1e9; }); }); } }
      // ----- the colour -----
      const n = corner ? corner.n : 0;
      if (seen === null) seen = n;
      if (n !== seen) {
        seen = n; if (hitAt !== null) hue = (hue + step) % 360;
        step = 80 + Math.random() * 200; hitAt = ts; cx = corner.x; cy = 1 - corner.y;
      }
      const p = hitAt === null ? 1 : Math.min(1, (ts - hitAt) / WASH);
      if (hitAt !== null && p >= 1) { hue = (hue + step) % 360; hitAt = null; }
      shows(base, !!hue); if (hue) { place(base, r.l, r.t, r.w, r.h); paint(base, hue, true); }
      shows(wave, hitAt !== null); shows(ring, hitAt !== null);
      if (hitAt !== null) {
        const R = Math.hypot(r.w, r.h) * p * 1.05, x = cx * r.w, y = cy * r.h;
        place(wave, r.l, r.t, r.w, r.h); place(ring, r.l, r.t, r.w, r.h); paint(wave, step, !hue);
        css(wave, 'clipPath', `circle(${R.toFixed(0)}px at ${x}px ${y}px)`);
        css(glow, 'transform', `translate(${(x - R).toFixed(1)}px,${(y - R).toFixed(1)}px) scale(${(2 * R / 512).toFixed(4)})`); css(glow, 'opacity', (1 - p).toFixed(2));
      }
      // ----- the chickens: a straight change from one turn to the next, each in its place -----
      shows(stage, shown.length > 0); if (!shown.length) return;
      place(stage, r.l, r.t, r.w, r.h);
      const dt = lastTs ? Math.min(0.1, (ts - lastTs) / 1000) : 0; lastTs = ts;
      const beat = !!a && a.K > 0.95 && lastK < 0.9; lastK = a ? a.K : 0;
      if (ts - flipAt > 333 / (1 + (a ? a.L : 0) * 1.2)) { flip = 1 - flip; flipAt = ts; } // the two drawings take turns
      const n3 = turns[turns.length - 1].length, full = r.h * 0.93, cw = Math.min(full * 0.56, r.w / n3), h = shown.length > 1 ? Math.min(full, cw / 0.56) : full;
      const s = h / SH, feet = r.h * 0.98, wob = Math.floor(ts / 160); // the lines jitter by hand too, about as fast as the drawing
      birds.forEach((b, i) => {
        const k = shown.indexOf(i);
        if (!b.rings.length) return;
        if (k < 0) { for (const e of [...b.pics, ...b.rings, ...b.flies.map((f) => f.el)]) css(e, 'opacity', '0'); return; }
        const x = r.w / 2 + (k - (shown.length - 1) / 2) * cw;
        b.pics.forEach((im, q) => { css(im, 'width', (b.sw * s).toFixed(2) + 'px'); css(im, 'height', h.toFixed(2) + 'px'); css(im, 'transform', `translate(${(x - b.sw * s / 2).toFixed(2)}px,${(feet - h).toFixed(2)}px)`); css(im, 'opacity', q === flip ? '1' : '0'); });
        colour(b, i, Math.round(48 + hue) % 360);
        const now = !a ? 0 : shown.length > 1 ? [a.B, a.M, a.H][k % 3] || 0 : Math.max(a.B, (a.M || 0) * 0.8);
        b.lev = Math.max(now, b.lev - dt * 2.2); // quick up, slower down
        const box = (z, dx, dy) => `translate(${(x - b.W * z / 2 + dx).toFixed(1)}px,${(feet + dy - (b.H / 2 + SH / 2) * z).toFixed(1)}px) scale(${z.toFixed(4)})`;
        if (beat && b.lev > 0.3) b.flies.reduce((o, f) => (f.at < o.at ? f : o)).at = ts;
        for (const f of b.flies) {
          const q = (ts - f.at) / FLY; if (q >= 1) { css(f.el, 'opacity', '0'); continue; }
          const e = 1 - (1 - q) * (1 - q); css(f.el, 'transform', box(s * (1 + e * 0.55), 0, h * 0.22 * e)); css(f.el, 'opacity', ((1 - q) * 0.9).toFixed(2));
        }
        b.rings.forEach((c, j) => {
          const on = Math.max(0, Math.min(1, b.lev * RINGS * 1.05 - j)) * (1 - j * 0.08), w = (m) => Math.sin((wob + j * 7 + k * 3) * m) * 1.3 * s;
          css(c, 'opacity', on.toFixed(2)); if (on > 0.01) css(c, 'transform', box(s, w(12.9), w(78.2)));
        });
      });
    },
    remove() { for (const e of [base, wave, ring, stage]) e.remove(); },
  };
}
