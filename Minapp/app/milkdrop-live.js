// Milkdrop for live use (gigs): a settings panel, the look-after of the presets, and an output window for a second screen.
//
// What it adds on top of Webamp's own Milkdrop window:
//  - the visuals follow whatever sound the computer is playing (Rekordbox, a DJ controller, any app), also when Minapp
//    itself is idle; the audio part (listening to the whole computer or to one input) is done by the capture in
//    renderer.js / main.js, this file only chooses what to listen to and shows what is heard
//  - choose how long a look stays, how it blends into the next, random or in order, change on a strong beat,
//    favourites and "never again", how sensitive it is, frame rate and quality
//  - an output window that can go full screen on a projector or second monitor (it is a pop-up of the player window, so
//    it reads the very same audio analyser and the same list of looks; nothing is captured twice)
// Ideas borrowed (and renamed in plain words): projectM's preset duration, soft/hard cut and beat sensitivity, Butterchurn's
// blend time and render size, and the VJ-tool habits of an audio-input choice, a gain knob, blackout and a hold button.
import { setText, textBg } from './download-bar.js';
import { SCENES, layerSurface } from './rave-3d.js';
import { CATIVA_MASK } from './cativa-art.js';
import { mihaiSurface } from './mihai.js';

export const MILK_DEFAULTS = { input: 'auto', device: '', deviceName: '', sens: 1, cycleSec: 30, order: 'random', blendSec: 2.7, hardCut: false,
  pool: 'all', category: 'xp', dvd: false, dvdStyle: 'pixel', dvdSize: 'medium', mihai: false, fps: 60, quality: 1, names: true, display: 'auto', full: true, live: true, loved: [], banned: [] };

const CYCLES = [0, 8, 15, 20, 30, 45, 60, 90, 120, 300];
const BLENDS = [0, 1, 2.7, 4, 6, 10];
const SENS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const QUAL = [0.5, 0.75, 1];
const W = 275, PAD = 7, ROW = 9, VAL = 132; // panel width, left padding, row height, left edge of the value column

// the next (or previous) entry of a list; a value that is not in the list counts as its nearest entry
function stepOf(list, cur, dir) {
  let best = 0;
  list.forEach((v, i) => { if (typeof v === 'number' ? Math.abs(v - cur) < Math.abs(list[best] - cur) : v === cur) best = i; });
  return list[(best + (dir < 0 ? -1 : 1) + list.length) % list.length];
}
const plain = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[“”«»]/g, '"').replace(/[‘’´`]/g, "'").replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim().toUpperCase();
const clip = (t, n) => (t.length > n ? t.slice(0, n - 1) + '.' : t);

export async function initMilkLive(webamp, api, media) {
  let S = { ...MILK_DEFAULTS };
  try { S = { ...MILK_DEFAULTS, ...((await api.milkGet()) || {}) }; } catch (e) { api.log('milk settings read failed: ' + e.message); }
  const store = webamp.store;
  const mk = () => store.getState().milkdrop;
  let saveT = null;
  const save = (patch) => {
    Object.assign(S, patch);
    clearTimeout(saveT);
    saveT = setTimeout(() => { api.milkSet(S).catch(() => {}); }, 250);
  };
  const applyPerf = () => { window.__milkFps = S.fps; if (window.__setVizSens) window.__setVizSens(S.sens); else window.__vizSens = S.sens; };
  applyPerf();

  // ----- the in-app Milkdrop window: Webamp's own 15 s cycling is switched off, this file cycles instead -----
  try { if (mk().cycling) store.dispatch({ type: 'TOGGLE_PRESET_CYCLING' }); } catch {}
  let blendNow = S.blendSec, inApp = null, selfSelect = false;
  const wrapButterchurn = () => {
    const bc = mk().butterchurn;
    if (!bc || bc.__minappWrapped) return !!bc;
    try {
      const orig = bc.createVisualizer.bind(bc);
      bc.createVisualizer = (...a) => {
        const v = orig(...a);
        inApp = v;
        const lp = v.loadPreset.bind(v);
        v.loadPreset = (p, t) => lp(p, t > 0 ? blendNow : 0); // Webamp asks for 2.7 s; the setting decides
        return v;
      };
      bc.__minappWrapped = true;
    } catch (e) { api.log('milkdrop blend hook unavailable: ' + e.message); }
    return true;
  };
  const wrapT = setInterval(() => { if (wrapButterchurn()) clearInterval(wrapT); }, 300);

  // ----- the looks (presets) -----
  const presets = () => mk().presets || [];
  // RAVE also holds looks that are not Milkdrop presets: live 3D scenes and VJ video loops (a folder of clips). They are
  // numbered from X0 up so they can share the same history, favourites and cycling as the presets.
  const X0 = 100000;
  let loops = [], mihai = [];
  const extras = () => SCENES.map((sc, i) => ({ kind: 'scene', i, name: '3D: ' + sc[0] })).concat(loops.map((l) => ({ kind: 'video', url: l.url, name: 'LOOP: ' + l.name })));
  const extraOf = (i) => (i >= X0 ? extras()[i - X0] : null);
  async function readLoops() { try { loops = (await api.milkLoops()) || []; } catch { loops = []; } try { mihai = (await api.milkMihai()) || []; } catch { mihai = []; } }
  const loopsReady = readLoops();
  const nameOf = (i) => (i >= X0 ? (extraOf(i) || {}).name || '' : presets()[i] ? presets()[i].name : '');
  async function jsonOf(i) {
    const p = presets()[i];
    if (!p) return null;
    if (p.type === 'RESOLVED') return p.preset;
    const json = await p.getPreset();
    store.dispatch({ type: 'RESOLVE_PRESET_AT_INDEX', index: i, json });
    return json;
  }
  // two sets of looks: WINDOWS XP (the ones Webamp brings) and RAVE (35 tunnels, lasers, strobes and neon looks from the
  // butterchurn-presets collection, MIT licence, see rave-presets.js), both live in the same list; these hold who is in which
  let xpIdx = null, raveIdx = new Set();
  async function addRave() {
    const n = presets().length;
    xpIdx = new Set(presets().map((p, i) => i));
    let rave = {};
    try { rave = (await import('./rave-presets.js')).default; } catch (e) { api.log('rave looks failed to load: ' + e.message); }
    const have = new Map(presets().map((p, i) => [p.name, i]));
    const add = [];
    for (const name of Object.keys(rave)) {
      if (have.has(name)) raveIdx.add(have.get(name));
      else { raveIdx.add(n + add.length); add.push({ type: 'RESOLVED', name, preset: rave[name] }); }
    }
    if (add.length) store.dispatch({ type: 'GOT_BUTTERCHURN_PRESETS', presets: add });
  }
  const inCat = (i) => (S.category === 'raveplus' ? (loops.length ? i >= X0 && (extraOf(i) || {}).kind === 'video' : i >= X0) : i >= X0 ? S.category !== 'xp' : S.category === 'xpplus' ? true : S.category === 'rave' && raveIdx.size ? raveIdx.has(i) : xpIdx ? xpIdx.has(i) : true);
  const loved = () => new Set(S.loved), banned = () => new Set(S.banned);
  function pool() {
    const all = presets().map((p, i) => i).concat(extras().map((x, k) => X0 + k)).filter(inCat), b = banned(), l = loved();
    let ok = all.filter((i) => !b.has(nameOf(i)));
    const fast = ok.filter((i) => !slow.has(i)); if (fast.length >= 5) ok = fast; // looks too heavy for this computer
    if (S.pool === 'loved') { const only = ok.filter((i) => l.has(nameOf(i))); if (only.length) ok = only; }
    return ok.length ? ok : all;
  }
  let cur = null, hist = [], lastChange = Date.now(), held = false, goT = 0, loading = 0, why = 'first look', stallLogged = -1;
  // a short diary in bridge.log (look changes and anything that holds the clock up), to find out what happens on a real gig
  const mlog = (m) => { try { api.log('milkdrop ' + m); } catch {} };
  const ageNow = () => ((Date.now() - lastChange) / 1000).toFixed(1);
  const slow = new Set(), lookMs = new Map(); // looks that made the picture stutter this session, and each look's frame time
  async function go(i, cut, back) {
    if (i != null && i >= X0) {
      const x = extraOf(i); if (!x) return;
      ++goT;
      if (!back && cur != null && cur !== i) { hist.push(cur); if (hist.length > 60) hist.shift(); }
      mlog('look ' + x.name + ' (' + why + ', after ' + ageNow() + ' s)'); why = 'menu, key or set change';
      cur = i; lastChange = Date.now(); mihaiNext();
      layerShow(x);
      if (out && out.viz && S.names) { try { out.viz.launchSongTitleAnim(x.name); } catch {} }
      paint();
      return;
    }
    if (i == null || !presets()[i]) return;
    layerShow(null);
    const ticket = ++goT, t0 = Date.now(), why0 = why, age0 = ageNow(); why = 'menu, key or set change';
    loading = Date.now();
    let json; try { json = await jsonOf(i); } catch (e) { api.log('milkdrop look failed to load: ' + nameOf(i) + ': ' + e.message); }
    if (ticket !== goT) { mlog('look ' + nameOf(i) + ' replaced while loading'); return; }
    loading = 0;
    // a look that cannot load is left out for this session, and another one comes in a second (never stuck on the old one)
    if (!json) { mlog('look could not load: ' + nameOf(i)); slow.add(i); lastChange = Date.now() - Math.max(0, (S.cycleSec || 30) - 1) * 1000; return; }
    if (!back && cur != null && cur !== i) { hist.push(cur); if (hist.length > 60) hist.shift(); }
    mlog('look ' + nameOf(i) + ' (' + why0 + ', after ' + age0 + ' s, loaded in ' + (Date.now() - t0) + ' ms)');
    cur = i; lastChange = Date.now(); mihaiNext();
    blendNow = cut ? 0 : S.blendSec;
    selfSelect = true;
    try { store.dispatch({ type: 'SELECT_PRESET_AT_INDEX', index: i, transitionType: cut ? 0 : 1 }); } finally { selfSelect = false; }
    if (out && out.viz) {
      try { out.viz.loadPreset(json, blendNow); if (S.names) out.viz.launchSongTitleAnim(nameOf(i)); } catch (e) { api.log('output window look failed: ' + e.message); }
    }
    paint();
  }
  function next(cut) {
    const p = pool();
    if (!p.length) return;
    let i;
    if (S.order === 'order') { const at = p.indexOf(cur); i = p[(at + 1) % p.length]; }
    else { const recent = new Set(hist.slice(-Math.min(8, p.length - 1)).concat([cur])); const fresh = p.filter((x) => !recent.has(x)), notCur = p.filter((x) => x !== cur); const from = fresh.length ? fresh : notCur.length ? notCur : p; i = from[Math.floor(Math.random() * from.length)]; }
    return go(i, cut);
  }
  function prev() { const i = hist.pop(); if (i != null) return go(i, false, true); }
  // a look picked in Webamp's own window (its preset list): the output window follows it
  let lastIdx = null;
  store.subscribe(() => {
    // Webamp's own 15 s cycling (its right-click menu or the R key can switch it back on) would wander through every set
    // and fight the NEW LOOK EVERY clock, so it stays off
    try { if (mk().cycling) { store.dispatch({ type: 'TOGGLE_PRESET_CYCLING' }); return; } } catch {}
    let idx; try { idx = mk().currentPresetIndex; } catch { return; }
    if (idx === lastIdx) return;
    lastIdx = idx;
    if (!selfSelect && idx != null && idx !== cur) { if (cur != null) hist.push(cur); cur = idx; layerShow(null); lastChange = Date.now(); blendNow = S.blendSec; jsonOf(idx).then((j) => { if (out && out.viz && j) { try { out.viz.loadPreset(j, S.blendSec); } catch {} } }).catch(() => {}); paint(); }
  });
  const firstLook = setInterval(async () => { // the first look once the list has loaded
    if (!presets().length) return;
    clearInterval(firstLook);
    await addRave();
    await loopsReady; // RAVE+ starts on a clip, not on a 3D scene picked before the clip list arrived
    const c = mk().currentPresetIndex;
    if (c != null && inCat(c)) { cur = c; lastIdx = c; } else next(true);
  }, 400);
  function setCategory(c) {
    if (!['xp', 'rave', 'xpplus', 'raveplus'].includes(c)) return;
    save({ category: c });
    api.milkSet(S).catch(() => {});
    flash({ rave: 'RAVE LOOKS', xpplus: 'XP+ LOOKS', raveplus: 'RAVE+ (YOUR VJ CLIPS)' }[c] || 'WINDOWS XP LOOKS');
    next(false); // always show a look from the new set straight away, so the switch can be seen
    if (c !== 'xp') readLoops().then(() => { if (cur == null || !inCat(cur)) next(false); });
    paint();
  }
  function setDvd(on) { save({ dvd: !!on }); api.milkSet(S).catch(() => {}); flash(on ? 'DVD LOGO ON' : 'DVD LOGO OFF'); paint(); }

  // ----- the 3D scene / video loop layer, over Milkdrop in the player window and in the output window -----
  let layerIn = null, layerItem = null, aud = { B: 0, L: 0, K: 0 }, audAt = 0, audBass = 0.2, audPk = 0.3, audLk = 0.1, audMk = 0.2, audHk = 0.1, abuf = null, tbuf2 = null;
  // a clip the engine cannot play (an old codec such as Motion JPEG) is left out until the next start and the next look comes
  function loopFailed(x) { if (layerItem !== x) return; loops = loops.filter((l) => l.url !== x.url); why = 'clip failed, skipped'; next(true); }
  function layerShow(x) {
    layerItem = x;
    if (layerIn) layerIn.show(x);
    if (out && out.layer) out.layer.show(x);
  }
  function audioNow(ts) { // bass, level and a fading kick, read at most once a frame
    if (ts === audAt) return aud;
    audAt = ts;
    const a = media._analyser; if (!a) return aud;
    if (!abuf || abuf.length !== a.frequencyBinCount) abuf = new Uint8Array(a.frequencyBinCount);
    if (!tbuf2 || tbuf2.length !== a.fftSize) tbuf2 = new Uint8Array(a.fftSize);
    a.getByteFrequencyData(abuf); a.getByteTimeDomainData(tbuf2);
    // the input is levelled before it gets here (renderer.js), so the numbers keep their ups and downs at any SENSITIVITY;
    // B and L are read against their own recent peak, and a kick is a jump over the recent bass
    let b = 0; for (let i = 1; i <= 6; i++) b += abuf[i]; b /= 6 * 255;
    let sm = 0; for (let i = 0; i < tbuf2.length; i += 4) { const x = (tbuf2[i] - 128) / 128; sm += x * x; }
    const l = Math.sqrt(sm / (tbuf2.length / 4));
    audPk = Math.max(b, audPk * 0.997, 0.08); audLk = Math.max(l, audLk * 0.997, 0.02);
    let K = aud.K * 0.9; if (b > 0.25 && b > audBass * 1.18 && b > audPk * 0.7) K = 1;
    audBass += (b - audBass) * 0.05;
    // M (voices, synths: about 300 Hz to 2.5 kHz) and H (hi-hats: 6 to 14 kHz), each against its own recent peak
    const hz = a.context.sampleRate / 2 / abuf.length, avg = (f, t) => { let s = 0, n = 0; for (let i = Math.floor(f / hz); i < Math.min(abuf.length, t / hz); i++) { s += abuf[i]; n++; } return n ? s / n / 255 : 0; };
    const m = avg(300, 2500), h = avg(6000, 14000); audMk = Math.max(m, audMk * 0.997, 0.08); audHk = Math.max(h, audHk * 0.997, 0.05);
    aud = { B: Math.min(1, b / audPk), L: Math.min(1, l / audLk), K, M: Math.pow(m / audMk, 2), H: Math.pow(h / audHk, 2) };
    return aud;
  }
  // where Webamp draws Milkdrop in the player window. Its Milkdrop window has no id of its own: it is the big canvas inside Webamp
  // that is not part of the player. Looked up twice a second, measured once a frame
  let milkEl = null, milkElAt = 0, milkR = null, milkRAt = -1;
  const milkRect = (ts) => {
    if (ts === milkRAt) return milkR; milkRAt = ts;
    if (!milkEl || !milkEl.isConnected || ts - milkElAt > 500) { milkElAt = ts; milkEl = [...document.querySelectorAll('#webamp canvas')].find((c) => c.width > 100 && !c.closest('#main-window')) || null; }
    const b = milkEl && milkEl.getBoundingClientRect();
    return (milkR = b && b.width ? { l: b.left, t: b.top, w: b.width, h: b.height } : null);
  };
  let inLast = 0;
  function layerInTick(ts) {
    requestAnimationFrame(layerInTick);
    if (inLast && milkOpen() && !(out && out.viz)) noteFrame(ts - inLast);
    inLast = ts;
    if (!milkOpen()) { if (layerIn) layerIn.draw(ts, null, aud, 1); return; }
    if (!layerIn && !layerItem) return;
    if (!layerIn) { layerIn = layerSurface(document, window, api.log, loopFailed, () => S.blendSec || 1.5); layerIn.show(layerItem); }
    layerIn.draw(ts, milkRect(ts), audioNow(ts), 0.75);
  }
  requestAnimationFrame(layerInTick);

  // ----- the bouncing DVD logo: drawn over the visuals, in the Milkdrop window and in the output window -----
  // It moves in a straight line at a steady speed, bounces off the edges and takes a new colour at every bounce; when it
  // hits a corner exactly, it flashes.
  // the logo itself, drawn once per colour/size/style into a small picture (cached) and stamped every frame
  // logo width = a share of the Milkdrop picture, but never under a floor: Webamp's own Milkdrop window is only ~275 px wide,
  // and with the old 48 px floor every size came out the same 48 px there (and every style looked alike at that size)
  const DVD_SIZES = { tiny: 0.07, small: 0.1, medium: 0.15, large: 0.22, huge: 0.32 };
  const DVD_MIN = { tiny: 34, small: 48, medium: 70, large: 100, huge: 140 };
  const DVD_SIZE_KEYS = ['tiny', 'small', 'medium', 'large', 'huge'];
  const dvdWidth = (w) => Math.min(w * 0.6, Math.max(DVD_MIN[S.dvdSize] || 70, w * (DVD_SIZES[S.dvdSize] || 0.15)));
  const DVD_STYLES = ['pixel', 'classic', 'neon', 'chrome', 'vhs', 'cativa'];
  const DVD_NAMES = { pixel: 'PIXEL', classic: 'CLASSIC', neon: 'NEON', chrome: 'CHROME', vhs: 'VHS TAPE', cativa: 'CATIVA CD' };
  const sprites = new Map();
  function logoShape(c, w, h, fill, stroke, lineW) { // "DVD" over a flat disc with "VIDEO" cut out of it
    c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.font = `italic 900 ${h * 0.74}px "Arial Black", Impact, Arial, sans-serif`;
    if (fill) { c.fillStyle = fill; c.fillText('DVD', w / 2, h * 0.66); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lineW; c.strokeText('DVD', w / 2, h * 0.66); }
    c.beginPath(); c.ellipse(w / 2, h * 0.82, w * 0.48, h * 0.16, 0, 0, Math.PI * 2);
    if (fill) c.fill(); if (stroke) c.stroke();
    c.font = `italic 900 ${h * 0.2}px "Arial Black", Impact, Arial, sans-serif`;
    if (fill) { c.save(); c.globalCompositeOperation = 'destination-out'; c.fillStyle = '#000'; c.fillText('VIDEO', w / 2, h * 0.87); c.restore(); }
    else if (stroke) { c.fillStyle = stroke; c.fillText('VIDEO', w / 2, h * 0.87); }
  }
  function dvdSprite(style, hue, lw, lh, k) {
    const key = style + '|' + hue + '|' + Math.round(lw) + '|' + k;
    let cv = sprites.get(key);
    if (cv) return cv;
    if (sprites.size > 60) sprites.clear();
    cv = document.createElement('canvas');
    const col = `hsl(${hue} 100% 58%)`;
    if (style === 'pixel') { // drawn tiny, snapped to hard pixels with a dark outline, then blown up without smoothing
      const pw = Math.max(26, Math.min(44, Math.round(lw / 2.6))), ph = Math.round(pw * 0.52); // about 3 screen pixels per logo pixel, so it really looks pixelated
      cv.width = pw; cv.height = ph;
      const c = cv.getContext('2d');
      logoShape(c, pw, ph, '#fff');
      const im = c.getImageData(0, 0, pw, ph), d = im.data, on = new Uint8Array(pw * ph);
      for (let i = 0; i < pw * ph; i++) on[i] = d[i * 4 + 3] > 110 ? 1 : 0;
      const [cr, cg, cb] = hsl2rgb(hue, 1, 0.58);
      for (let yy = 0; yy < ph; yy++) for (let xx = 0; xx < pw; xx++) {
        const i = yy * pw + xx, o = i * 4;
        if (on[i]) { const shade = yy < ph * 0.3 ? 1.15 : 1; d[o] = Math.min(255, cr * shade); d[o + 1] = Math.min(255, cg * shade); d[o + 2] = Math.min(255, cb * shade); d[o + 3] = 255; }
        else {
          const near = (xx > 0 && on[i - 1]) || (xx < pw - 1 && on[i + 1]) || (yy > 0 && on[i - pw]) || (yy < ph - 1 && on[i + pw]);
          if (near) { d[o] = d[o + 1] = d[o + 2] = 0; d[o + 3] = 230; } else d[o + 3] = 0;
        }
      }
      c.putImageData(im, 0, 0);
    } else {
      const W = Math.ceil(lw * k), H = Math.ceil(lh * k);
      cv.width = W; cv.height = H;
      const c = cv.getContext('2d');
      if (style === 'neon') {
        c.shadowColor = col; c.shadowBlur = W * 0.06;
        logoShape(c, W, H, null, col, Math.max(2, W * 0.022));
        c.shadowBlur = W * 0.02; logoShape(c, W, H, null, `hsl(${hue} 100% 88%)`, Math.max(1, W * 0.006));
      } else if (style === 'chrome') {
        const gr = c.createLinearGradient(0, 0, 0, H);
        gr.addColorStop(0, `hsl(${hue} 30% 96%)`); gr.addColorStop(0.45, `hsl(${hue} 60% 55%)`); gr.addColorStop(0.5, `hsl(${hue} 70% 22%)`); gr.addColorStop(0.75, `hsl(${hue} 60% 62%)`); gr.addColorStop(1, `hsl(${hue} 40% 90%)`);
        logoShape(c, W, H, gr);
        c.globalCompositeOperation = 'source-atop'; c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 1; logoShape(c, W, H, null, 'rgba(0,0,0,.55)', Math.max(1, W * 0.008));
      } else if (style === 'vhs') { // red and cyan ghosts pulled apart, plus scanlines
        const off = Math.max(2, W * 0.025);
        c.globalCompositeOperation = 'lighter';
        c.save(); c.translate(-off, 0); logoShape(c, W, H, 'rgba(255,0,60,.85)'); c.restore();
        c.save(); c.translate(off, 0); logoShape(c, W, H, 'rgba(0,220,255,.85)'); c.restore();
        logoShape(c, W, H, `hsla(${hue} 100% 60% / .65)`);
        c.globalCompositeOperation = 'destination-out'; c.fillStyle = 'rgba(0,0,0,.45)';
        for (let yy = 0; yy < H; yy += Math.max(2, Math.round(k * 2))) c.fillRect(0, yy, W, Math.max(1, Math.round(k)));
      } else logoShape(c, W, H, col);
    }
    sprites.set(key, cv);
    return cv;
  }
  // ----- CATIVA CD: the same pixel CD as the album panel's (silver rim, clear centre ring, hole, glints), printed with the
  // CÂTIVA MIHAI lettering round the ring. It turns at one constant speed, a full turn in 4 seconds, in steps so small
  // (1.5 degrees, one per frame) that it looks smooth -----
  const cativaArt = new Image(); cativaArt.src = CATIVA_MASK;
  // The lettering of each step is drawn once and kept; the colour goes under it and the rim, hub and light over it, so a new
  // colour costs nothing and no frame works pixel by pixel.
  const CD = 97, CD_STEPS = 240, cdText = [];
  let cdLid = null;
  const cdCanvas = () => { const c = document.createElement('canvas'); c.width = c.height = CD; return c; };
  function cativaLid() { // everything that does not turn: rim, clear ring, glints, the light, and what is cut away (the hole, outside)
    const cv = cdCanvas(), cut = cdCanvas(), g = cv.getContext('2d'), h = cut.getContext('2d'), R = (CD - 1) / 2;
    const im = g.createImageData(CD, CD), p = im.data, cm = h.createImageData(CD, CD), q = cm.data;
    for (let j = 0; j < CD; j++) for (let i = 0; i < CD; i++) {
      const x = i - R, y = j - R, r = Math.hypot(x, y), o = (j * CD + i) * 4;
      if (r > R + 0.3 || r < 4.6) continue; // outside, and the hole
      q[o + 3] = 255;
      let c = null;
      if (r > R - 1.2) c = [110, 114, 128];                   // outer edge
      else if (r > R - 2.6) c = [214, 218, 228];              // silver rim
      else if (r < 6) c = [110, 114, 128];
      else if (r < 13) c = [190, 196, 210];                   // clear plastic ring
      else if (r < 14.3) c = [140, 144, 158];
      // the light falls from one side and stays there while the disc turns under it
      const a = Math.atan2(y, x) * 2 + 1.7, sh = Math.pow(Math.max(0, Math.cos(a)), 10) * (c ? 0.5 : 0.22);
      for (let k = 0; k < 3; k++) p[o + k] = c ? c[k] + (255 - c[k]) * sh : 255;
      p[o + 3] = c ? 255 : 255 * sh;
    }
    g.putImageData(im, 0, 0); h.putImageData(cm, 0, 0);
    [[-8, -7, '#ffd6f2'], [-9, -5, '#c9e8ff'], [-7, -9, '#fff4c4'], [7, 8, '#d6ffe0'], [8, 7, '#ffd6f2']].forEach(([x, y, c]) => { g.fillStyle = c; g.fillRect(R + x, R + y, 1, 1); });
    return { cv, cut };
  }
  const cativaStep = (ts) => Math.floor((ts || 0) / 4000 * CD_STEPS) % CD_STEPS;
  function cativaPaint(g, hue, step) { // the disc at its own size (CD x CD pixels)
    if (!cdLid) cdLid = cativaLid();
    let t = cdText[step];
    if (!t && cativaArt.complete && cativaArt.naturalWidth) {
      t = cdText[step] = cdCanvas(); const c = t.getContext('2d');
      c.translate(CD / 2, CD / 2); c.rotate(step / CD_STEPS * Math.PI * 2); c.imageSmoothingQuality = 'high'; c.drawImage(cativaArt, -CD / 2, -CD / 2, CD, CD);
    }
    g.globalCompositeOperation = 'copy'; g.drawImage(cdLid.cut, 0, 0);
    g.globalCompositeOperation = 'source-in'; g.fillStyle = `hsl(${hue} 82% 40%)`; g.fillRect(0, 0, CD, CD);
    g.globalCompositeOperation = 'source-atop'; if (t) g.drawImage(t, 0, 0); g.drawImage(cdLid.cv, 0, 0);
  }
  // shown at a whole number of screen pixels per CD pixel where there is room, so the pixels stay even
  const cativaSize = (d, k) => (d * k < CD * 1.5 ? d : Math.round(d * k / CD) * CD / k);
  function hsl2rgb(h, s1, l) { const a = s1 * Math.min(l, 1 - l), f = (n) => { const kk = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(kk - 3, 9 - kk, 1))); }; return [f(0), f(8), f(4)]; }
  function dvdSurface(doc, win) {
    // the logo is a small picture that is moved about; it is only repainted when its colour, size or glow changes (the CD: every
    // step it turns, at its own 97 pixels). The box round it clips the glow at the edges of the picture
    const box = doc.createElement('div'); box.style.cssText = 'position:fixed;pointer-events:none;z-index:100;display:none;overflow:hidden';
    const it = 'position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform;';
    const cv = doc.createElement('canvas'), halo = doc.createElement('div'), cd = doc.createElement('canvas'); cv.style.cssText = it; cd.width = cd.height = CD;
    cd.style.cssText = it; halo.style.cssText = it + 'will-change:transform,opacity;border-radius:50%';
    box.append(halo, cv, cd); doc.body.appendChild(box);
    const g = cv.getContext('2d'), cg = cd.getContext('2d'), had = new Map();
    const css = (e, k, v) => { const o = had.get(e) || had.set(e, {}).get(e); if (o[k] !== v) { o[k] = v; e.style[k] = v; } }; // only real changes reach the page
    let painted = '';
    let x = 30, y = 20, dx = 1, dy = 1, hue = S.dvdStyle === 'cativa' ? 350 : Math.random() * 360, last = 0, flashUntil = 0, vxm = 1, plan = '', due = 0;
    const corner = { n: 0, x: 0, y: 0 }; // corner hits (and which corner), read by the MIHAI chicken in the same window
    return {
      cv: box, corner,
      draw(ts, r) {
        if (!r || r.w < 40 || r.h < 30) { css(box, 'display', 'none'); last = 0; return; }
        const k = Math.min(win.devicePixelRatio || 1, 2);
        css(box, 'display', 'block'); css(box, 'left', r.l + 'px'); css(box, 'top', r.t + 'px'); css(box, 'width', r.w + 'px'); css(box, 'height', r.h + 'px');
        const disc = S.dvdStyle === 'cativa', lw = disc ? cativaSize(Math.min(dvdWidth(r.w), r.h * 0.5), k) : dvdWidth(r.w), lh = disc ? lw : lw * 0.52, sp = r.w * 0.13;
        const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0; last = ts;
        x += dx * sp * vxm * dt; y += dy * sp * 0.78 * dt;
        let hx = false, hy = false;
        if (x <= 0) { x = 0; dx = 1; hx = true; } else if (x + lw >= r.w) { x = r.w - lw; dx = -1; hx = true; }
        if (y <= 0) { y = 0; dy = 1; hy = true; } else if (y + lh >= r.h) { y = r.h - lh; dy = -1; hy = true; }
        if (hx || hy) { hue = (hue + 50 + Math.random() * 200) % 360; }
        // a corner: both walls in the same frame; for the CD and with a MIHAI chicken also one wall within 2% of the corner
        const aim = S.mihai || disc, near = aim && ts > flashUntil && ((hx && (y < r.h * 0.02 || y + lh > r.h * 0.98)) || (hy && (x < r.w * 0.02 || x + lw > r.w * 0.98)));
        if ((hx && hy) || near) { flashUntil = ts + 900; corner.n++; corner.x = x + lw / 2 > r.w / 2 ? 1 : 0; corner.y = y + lh / 2 > r.h / 2 ? 0 : 1; }
        // CD, or the MIHAI chickens: it wanders freely, a slightly different angle after every bounce, so it never repeats a path and
        // keeps clear of the corners. Every one to two and a half minutes it takes a way that ends in a corner, a few bounces later
        const size = r.w + 'x' + r.h + 'x' + lw, hit = flashUntil === ts + 900;
        if (!aim) { vxm = 1; plan = ''; }
        else {
          if (!due) due = ts + 25000 + Math.random() * 20000;
          if (hit) due = ts + 60000 + Math.random() * 90000;
          if (hit || (plan && plan !== size)) plan = '';
          if ((hx || hy) && !plan) {
            const maxX = r.w - lw, maxY = r.h - lh, vy = sp * 0.78, ways = [];
            const tx0 = dx > 0 ? maxX - x : x, ty0 = dy > 0 ? maxY - y : y;
            if (ts > due) for (let m = 0; m <= 3; m++) for (let n = 0; n <= 3; n++) { const v = (tx0 + n * maxX) / ((ty0 + m * maxY) / vy) / sp; if (m + n >= 2 && v > 0.8 && v < 1.25) ways.push(v); }
            if (ways.length) { plan = size; vxm = ways[Math.floor(Math.random() * ways.length)]; }
            else for (let i = 0; i < 12; i++) {
              vxm = 0.8 + Math.random() * 0.45;
              const tx = tx0 / (sp * vxm), ty = ty0 / vy, left = tx < ty ? (ty0 - tx * vy) / maxY : (tx0 - ty * sp * vxm) / maxX; // how far from the corner it meets the next wall
              if (left > 0.08 && left < 0.92) break;
            }
          }
        }
        const lit = ts < flashUntil ? (flashUntil - ts) / 900 : 0;
        css(cv, 'display', disc ? 'none' : 'block'); css(cd, 'display', disc ? 'block' : 'none'); css(halo, 'display', disc ? 'block' : 'none');
        if (disc) {
          const px = Math.round(x * k) / k, py = Math.round(y * k) / k, key = Math.round(hue) + '|' + cativaStep(ts) + '|' + cativaArt.complete;
          if (key !== painted) { painted = key; cativaPaint(cg, Math.round(hue), cativaStep(ts)); }
          css(cd, 'imageRendering', lw * k < CD * 1.5 ? 'auto' : 'pixelated'); css(cd, 'transform', `translate(${px}px,${py}px) scale(${lw / CD})`);
          css(halo, 'width', lw + 'px'); css(halo, 'height', lw + 'px'); css(halo, 'transform', `translate(${px}px,${py}px)`);
          css(halo, 'boxShadow', lit ? `0 0 ${Math.round(lw * 0.3)}px ${Math.round(lw * 0.06)}px #fff` : `0 0 ${Math.round(lw * 0.05)}px rgba(0,0,0,.55)`); css(halo, 'opacity', lit ? lit.toFixed(2) : '1');
        } else {
          const m = Math.ceil(lw * 0.4), glow = Math.ceil(lit * 12), key = [S.dvdStyle, Math.round(hue), lw, k, glow].join('|');
          if (key !== painted) {
            painted = key; cv.width = Math.ceil((lw + 2 * m) * k); cv.height = Math.ceil((lh + 2 * m) * k); css(cv, 'width', cv.width / k + 'px'); css(cv, 'height', cv.height / k + 'px');
            g.setTransform(k, 0, 0, k, 0, 0);
            if (glow) { g.shadowColor = '#fff'; g.shadowBlur = lw * 0.35 * glow / 12; } else { g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = S.dvdStyle === 'pixel' ? 0 : lw * 0.05; }
            g.imageSmoothingEnabled = S.dvdStyle !== 'pixel';
            g.drawImage(dvdSprite(S.dvdStyle, Math.round(hue), lw, lh, k), m, m, lw, lh);
          }
          css(cv, 'transform', `translate(${Math.round(x) - m}px,${Math.round(y) - m}px)`);
        }
      },
      hide() { css(box, 'display', 'none'); last = 0; },
      remove() { box.remove(); },
    };
  }
  // ----- MIHAI: a chicken on top of the visuals, under the logo -----
  let mihaiIn = null;
  function setMihai(on) {
    save(on ? { mihai: true, dvd: true, dvdStyle: 'cativa' } : { mihai: false }); // the corner colours need the logo; his CD comes with it
    api.milkSet(S).catch(() => {}); flash(on ? 'MIHAI ON' : 'MIHAI OFF'); paint();
  }
  function mihaiNext() { if (mihaiIn) mihaiIn.next(); if (out && out.mihai) out.mihai.next(); }
  let dvdIn = null;
  function dvdInTick(ts) {
    requestAnimationFrame(dvdInTick);
    const mOn = S.mihai && mihai.length && milkOpen();
    if (!mOn && mihaiIn) { mihaiIn.remove(); mihaiIn = null; }
    if (mOn && !mihaiIn) mihaiIn = mihaiSurface(document, api.log, mihai);
    if (mOn && !S.dvd) mihaiIn.draw(ts, milkRect(ts), null, audioNow(ts));
    if (!S.dvd || !milkOpen()) { if (dvdIn) dvdIn.hide(); return; }
    if (!dvdIn) dvdIn = dvdSurface(document, window);
    const r = milkRect(ts);
    dvdIn.draw(ts, r);
    if (mihaiIn) mihaiIn.draw(ts, r, dvdIn.corner, audioNow(ts));
  }
  requestAnimationFrame(dvdInTick);

  // ----- what is heard: level, beat, sound present -----
  let kickAn = null, kickHist = [], kickPrev = 0;
  let tbuf = null, fbuf = null, level = 0, bassAvg = 0.2, lastBeat = 0, lastSound = 0, soundNow = false;
  function listen() {
    const a = media._analyser;
    if (!a) return;
    if (!tbuf || tbuf.length !== a.fftSize) tbuf = new Uint8Array(a.fftSize);
    if (!fbuf || fbuf.length !== a.frequencyBinCount) fbuf = new Uint8Array(a.frequencyBinCount);
    a.getByteTimeDomainData(tbuf); a.getByteFrequencyData(fbuf);
    let sum = 0; for (let i = 0; i < tbuf.length; i += 2) { const x = (tbuf[i] - 128) / 128; sum += x * x; }
    level = Math.sqrt(sum / (tbuf.length / 2));
    const now = performance.now();
    if (level > 0.004) { lastSound = now; }
    soundNow = now - lastSound < 1500;
    let bass = 0; for (let i = 1; i <= 6; i++) bass += fbuf[i]; bass /= 6 * 255;
    bassAvg += (bass - bassAvg) * 0.04;
    // the beat: a jump in the low end against the last 1.5 s. Read from a quick analyser of its own (the shared one is
    // smoothed and its bass sits at the top of its scale with loud music, so kicks over a running bass line were missed)
    if (!kickAn || kickAn.src !== a) { try { const k = a.context.createAnalyser(); k.fftSize = 1024; k.smoothingTimeConstant = 0.2; a.connect(k); kickAn = { node: k, src: a, buf: new Float32Array(k.frequencyBinCount) }; } catch { kickAn = null; return false; } }
    kickAn.node.getFloatFrequencyData(kickAn.buf);
    let e = 0; for (let i = 1; i <= 4; i++) e += Math.pow(10, kickAn.buf[i] / 10); e /= 4;
    const m = kickHist.length ? kickHist.reduce((x, y) => x + y, 0) / kickHist.length : e;
    kickHist.push(e); if (kickHist.length > 25) kickHist.shift();
    const beat = e > 1e-7 && e > m * 2.5 && e > kickPrev && now - lastBeat > 280;
    kickPrev = e;
    if (beat) { lastBeat = now; aud.K = 1; }
    return beat;
  }

  // ----- stutter watch: a look that drops the picture to a crawl on this computer is skipped and left out for the session -----
  let fw = { look: null, at: 0, n: 0, sum: 0, done: false };
  function noteFrame(dt) {
    if (cur == null || cur >= X0 || held && fw.done) return;
    const now = performance.now();
    if (fw.look !== cur) { fw = { look: cur, at: now, n: 0, sum: 0, done: false }; return; }
    if (fw.done || dt > 400 || now - fw.at < 1200) return; // skip the blend and any hidden-window pause
    fw.n++; fw.sum += dt;
    if (now - fw.at < 4200 || fw.n < 8) return;
    fw.done = true;
    const avg = fw.sum / fw.n; lookMs.set(cur, avg);
    const others = [...lookMs.entries()].filter(([k]) => k !== cur).map(([, v]) => v).sort((a, b) => a - b);
    if (others.length < 3) return; // judge only against looks already seen on this computer
    const typical = others[others.length >> 1];
    if (avg > 45 && avg > typical * 2) { api.log('milkdrop look too heavy here (' + Math.round(avg) + ' ms a frame): ' + nameOf(cur)); slow.add(cur); why = 'too heavy, skipped'; next(true); }
  }

  // the clock of the looks: change after the set time; with "cut on beat", on the first strong beat after it
  let lastTick = 0;
  function clockTick(beat, src) {
    const now = Date.now();
    if (src !== 'out' && lastTick && now - lastTick > 1500) mlog('clock was asleep for ' + ((now - lastTick) / 1000).toFixed(1) + ' s');
    if (src !== 'out') lastTick = now;
    const age = (now - lastChange) / 1000;
    if (S.cycleSec && age > S.cycleSec + 4 && stallLogged !== cur) { stallLogged = cur; mlog('look overstays: ' + nameOf(cur) + ' ' + age.toFixed(1) + ' s; held=' + held + ' loading=' + (loading ? now - loading : 0) + ' out=' + !!(out && out.viz) + ' in=' + milkOpen() + ' beatcut=' + S.hardCut + ' every=' + S.cycleSec + ' looks=' + presets().length + ' pool=' + pool().length); }
    if (held || !S.cycleSec || !presets().length) return;
    const wantOut = out && out.viz, wantIn = milkOpen();
    if (!wantOut && !wantIn) return;
    if (loading && now - loading < 5000) return; // the next look is still loading: don't start another over it
    // with CHANGE ON A BEAT: on the first beat after the set time, and never more than 1.5 s late if no beat comes
    if (S.hardCut) { if ((beat && age >= S.cycleSec) || age >= S.cycleSec + 1.5) { why = beat ? 'beat' : 'clock, no beat'; next(true); } }
    else if (age >= S.cycleSec) { why = 'clock'; next(false); }
  }

  // Webamp only draws Milkdrop while its player "plays". When another app (Rekordbox) makes the sound and Minapp itself is
  // idle, the window is kept running for as long as sound is heard (renderer.js asks holding() before it pauses).
  let hold = false;
  const milkOpen = () => { try { const m = store.getState().windows.genWindows.milkdrop; return !!(m && m.open); } catch { return false; } };
  function keepAlive() {
    const status = webamp.getMediaStatus();
    if (S.live && milkOpen() && soundNow && status !== 'PLAYING') { hold = true; store.dispatch({ type: 'IS_PLAYING' }); }
    else if (hold && (!S.live || !milkOpen() || performance.now() - lastSound > 6000)) { hold = false; if (webamp.getMediaStatus() === 'PLAYING') webamp.pause(); }
  }
  window.__milk = { holding: () => hold };

  // ----- the output window -----
  let out = null, black = false;
  const outOpen = () => !!(out && out.win && !out.win.closed);
  function buildViz() {
    const w = out.win, d = w.document, bc = mk().butterchurn;
    if (!bc) throw new Error('Milkdrop is still loading');
    if (out.viz) { try { out.viz.disconnectAudio(media._analyser); } catch {} }
    if (out.canvas) out.canvas.remove();
    const cv = d.createElement('canvas');
    cv.style.cssText = `position:fixed;left:0;top:0;width:100vw;height:100vh;display:block;transition:opacity .7s;opacity:${black ? 0 : 1}`;
    d.body.appendChild(cv);
    const [pw, ph] = outSize();
    cv.width = pw; cv.height = ph;
    const viz = bc.createVisualizer(media._context, cv, { width: pw, height: ph, meshWidth: 48, meshHeight: 36, pixelRatio: 1, textureRatio: 1, onlyUseWASM: true });
    out.size = pw + 'x' + ph;
    viz.connectAudio(media._analyser);
    out.canvas = cv; out.viz = viz;
    if (cur != null) jsonOf(cur).then((j) => { if (j && out && out.viz === viz) viz.loadPreset(j, 0); }).catch(() => {});
  }
  // the drawing size in real screen pixels (times SHARPNESS); the canvas is stretched over the whole window
  const outSize = () => { const w = out.win, r = (w.devicePixelRatio || 1) * S.quality; return [Math.max(64, Math.round((w.innerWidth || 960) * r)), Math.max(36, Math.round((w.innerHeight || 540) * r))]; };
  function fitOut() {
    if (!out || !out.viz) return;
    const [pw, ph] = outSize(), k = pw + 'x' + ph;
    if (k !== out.size) { out.size = k; try { out.canvas.width = pw; out.canvas.height = ph; out.viz.setRendererSize(pw, ph); } catch {} }
  }
  async function openOut() {
    if (outOpen()) { try { out.win.focus(); } catch {} return; }
    await api.milkOutPrepare({ display: S.display, full: S.full });
    const w = window.open('about:blank', 'minapp-visuals');
    if (!w) { flash('COULD NOT OPEN THE WINDOW'); return; }
    out = { win: w, viz: null, canvas: null, last: 0, raf: 0, frames: 0, size: '' };
    const d = w.document;
    d.title = 'Minapp visuals';
    d.body.style.cssText = 'margin:0;background:#000;overflow:hidden;cursor:none';
    api.milkThrottle(true);
    try { buildViz(); } catch (e) { flash('MILKDROP IS NOT READY YET'); try { w.close(); } catch {} out = null; api.milkThrottle(false); return; }
    let hide = 0;
    const showCursor = () => { d.body.style.cursor = 'default'; clearTimeout(hide); hide = w.setTimeout(() => { d.body.style.cursor = 'none'; }, 2000); };
    w.addEventListener('mousemove', showCursor);
    w.addEventListener('dblclick', () => api.milkOutFull());
    w.addEventListener('resize', fitOut);
    w.addEventListener('keydown', (e) => {
      const k = e.key;
      if (k === ' ' || k === 'ArrowRight') next(false);
      else if (k === 'Backspace' || k === 'ArrowLeft') prev();
      else if (k === 'Escape') api.milkOutClose();
      else if (/^[fF]$/.test(k)) api.milkOutFull();
      else if (/^[bB]$/.test(k)) toggleBlack();
      else if (/^[hH]$/.test(k)) toggleHold();
      else if (/^[lL]$/.test(k)) love();
      else if (/^[xX]$/.test(k)) skipForever();
      else if (/^[nN]$/.test(k)) { save({ names: !S.names }); if (S.names && out.viz) try { out.viz.launchSongTitleAnim(nameOf(cur)); } catch {} }
      e.preventDefault();
    });
    const closed = () => { if (!out) return; try { out.viz && out.viz.disconnectAudio(media._analyser); } catch {} out = null; api.milkThrottle(false); paint(); };
    w.addEventListener('pagehide', closed);
    const loop = (ts) => {
      if (!out || out.win !== w || w.closed) { closed(); return; }
      out.raf = w.requestAnimationFrame(loop);
      const gap = 1000 / S.fps - 3.5; // also at 60: a 120 Hz screen (MacBook Pro) would otherwise ask for twice the work, and drop frames
      if (gap && ts - out.last < gap) return;
      if (out.last) noteFrame(ts - out.last);
      if (!out.tickAt || ts - out.tickAt > 250) { out.tickAt = ts; if (Date.now() - lastTick > 400) clockTick(false, 'out'); }
      out.last = ts;
      if (++out.frames % 30 === 0) fitOut(); // the window settles to its screen (and full screen) after it opens
      if (layerItem || out.layer) { if (!out.layer) { out.layer = layerSurface(d, w, api.log, loopFailed, () => S.blendSec || 1.5); out.layer.show(layerItem); } out.layer.draw(ts, black ? null : { l: 0, t: 0, w: w.innerWidth, h: w.innerHeight }, audioNow(ts), 0.6 * S.quality); }
      if (S.dvd) { if (!out.dvd) out.dvd = dvdSurface(d, w); out.dvd.draw(ts, black ? null : { l: 0, t: 0, w: w.innerWidth, h: w.innerHeight }); }
      else if (out.dvd) { out.dvd.remove(); out.dvd = null; }
      if (S.mihai && mihai.length) { if (!out.mihai) out.mihai = mihaiSurface(d, api.log, mihai); out.mihai.draw(ts, black ? null : { l: 0, t: 0, w: w.innerWidth, h: w.innerHeight }, out.dvd && out.dvd.corner, audioNow(ts)); }
      else if (out.mihai) { out.mihai.remove(); out.mihai = null; }
      if (black && performance.now() - blackAt > 800) return; // faded out: nothing to draw
      try { out.viz.render(); } catch (e) { api.log('output render failed: ' + e.message); }
    };
    out.raf = w.requestAnimationFrame(loop);
    if (S.names && cur != null) setTimeout(() => { try { out.viz.launchSongTitleAnim(nameOf(cur)); } catch {} }, 600);
    paint();
  }
  const closeOut = () => { if (outOpen()) api.milkOutClose(); };
  let blackAt = 0;
  function toggleBlack() { black = !black; blackAt = performance.now(); if (out && out.canvas) out.canvas.style.opacity = black ? '0' : '1'; paint(); }
  function toggleHold() { held = !held; lastChange = Date.now(); paint(); }
  function love() {
    const n = nameOf(cur); if (!n) return;
    const l = new Set(S.loved); if (l.has(n)) l.delete(n); else l.add(n);
    save({ loved: [...l] }); flash(l.has(n) ? 'LOVED' : 'NOT A FAVOURITE ANY MORE');
  }
  function skipForever() {
    const n = nameOf(cur); if (!n) return;
    save({ banned: [...new Set(S.banned.concat([n]))], loved: S.loved.filter((x) => x !== n) });
    flash('NEVER SHOWN AGAIN'); next(false);
  }

  // timers
  let tickErr = '';
  const tickTry = (f) => { try { return f(); } catch (e) { if (tickErr !== e.message) { tickErr = e.message; mlog('timer error: ' + e.message); } } };
  setInterval(() => { const beat = tickTry(listen); tickTry(keepAlive); tickTry(() => clockTick(beat)); }, 60);

  // ----- audio inputs -----
  let devices = [];
  async function readDevices(ask) {
    try {
      let list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
      if (ask && list.some((d) => !d.label)) { // names only show once the computer has allowed listening
        try { if (api.milkMic) await api.milkMic(); const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach((t) => t.stop()); } catch {}
        list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
      }
      devices = list.map((d) => ({ id: d.deviceId, name: d.label || 'INPUT ' + d.deviceId.slice(0, 6) }));
    } catch { devices = []; }
  }
  try { navigator.mediaDevices.addEventListener('devicechange', () => readDevices(false)); } catch {}

  // ----- the settings panel -----
  let panel = null, els = [], extra = {}, flashText = '', flashUntil = 0, screens = [], timer = null;
  const flash = (t) => { flashText = t; flashUntil = Date.now() + 2500; paint(); };
  const onOff = (b) => (b ? 'ON' : 'OFF');
  const rowsDef = () => [
    { k: 'input', label: 'LISTEN TO', tip: 'AUTO: the music Minapp plays. WHOLE COMPUTER: everything the computer plays (Rekordbox or any other app). AN INPUT: one audio input (mixer, controller, virtual cable).',
      get: () => ({ auto: 'AUTO', system: 'WHOLE COMPUTER', device: 'ONE AUDIO INPUT' }[S.input]), step: (d) => { const v = stepOf(['auto', 'system', 'device'], S.input, d); save({ input: v }); api.milkSet(S).catch(() => {}); if (v === 'device') readDevices(true).then(() => { if (!S.device && devices[0]) setDevice(devices[0]); paint(); }); } },
    { k: 'device', label: ' INPUT', show: () => S.input === 'device', tip: 'The audio input to listen to. For a Windows DJ setup with a sound card driver (ASIO), pick the controller or mixer input, or a virtual cable.',
      get: () => S.deviceName || (devices.length ? 'NONE CHOSEN' : 'NO INPUTS FOUND'), step: (d) => { if (!devices.length) { readDevices(true).then(paint); return; } const at = devices.findIndex((x) => x.id === S.device); setDevice(devices[(at + (d < 0 ? -1 : 1) + devices.length) % devices.length]); } },
    { k: 'sens', label: 'SENSITIVITY', tip: 'Lifts a quiet signal or calms a hot one before Milkdrop hears it.', get: () => S.sens + 'X', step: (d) => { save({ sens: stepOf(SENS, S.sens, d) }); applyPerf(); } },
    { k: 'cycle', label: 'NEW LOOK EVERY', tip: 'How long a look stays on screen. HOLD keeps the same look until you change it.', get: () => (S.cycleSec ? S.cycleSec + ' SECONDS' : 'HOLD'), step: (d) => { save({ cycleSec: stepOf(CYCLES, S.cycleSec, d) }); lastChange = Date.now(); } },
    { k: 'order', label: 'ORDER', tip: 'Random, or one after the other in the list.', get: () => (S.order === 'order' ? 'IN ORDER' : 'RANDOM'), step: () => save({ order: S.order === 'order' ? 'random' : 'order' }) },
    { k: 'blend', label: 'BLEND', tip: 'How long one look melts into the next. 0 is a hard cut.', get: () => (S.blendSec ? S.blendSec + ' SECONDS' : 'HARD CUT'), step: (d) => save({ blendSec: stepOf(BLENDS, S.blendSec, d) }) },
    { k: 'cut', label: 'CHANGE ON A BEAT', tip: 'ON: after the set time, the look changes on the next strong beat with a hard cut (like a DJ drop), at most 1.5 s late. OFF: by the clock, with a blend.', get: () => onOff(S.hardCut), step: () => save({ hardCut: !S.hardCut }) },
    { k: 'category', label: 'LOOK SET', tip: 'WINDOWS XP: the classic Milkdrop looks. RAVE: tunnels, lasers, strobes and neon for a club night. XP+: both together. RAVE+: your VJ video clips, with beat effects and cross-fades.', get: () => ({ rave: 'RAVE', xpplus: 'XP+', raveplus: 'RAVE+ (VJ CLIPS)' }[S.category] || 'WINDOWS XP'), step: (d) => setCategory(stepOf(['xp', 'xpplus', 'rave', 'raveplus'], S.category, d)) },
    { k: 'loops', label: 'VJ LOOPS', show: () => S.category !== 'xp', tip: 'Video clips (mp4, mov, webm) in the loops folder join the RAVE looks. Click to open the folder, drop clips in, then click again to reload.', get: () => (loops.length ? loops.length + ' CLIPS (OPEN FOLDER)' : 'NONE (OPEN FOLDER)'), step: () => { api.milkLoopsOpen(); readLoops().then(paint); } },
    { k: 'mihai', label: 'MIHAI', tip: 'The chickens on top of whatever LOOK SET is on: one at a time, then all three together. They change with every new look, and the lines around them follow the music. When the logo hits a corner, the picture behind changes colour.', get: () => onOff(S.mihai), step: () => setMihai(!S.mihai) },
    { k: 'dvd', label: 'DVD LOGO', tip: 'A DVD logo bouncing around on top of the visuals (new colour at every bounce), also on the output screen.', get: () => onOff(S.dvd), step: () => setDvd(!S.dvd) },
    { k: 'dvdStyle', label: ' LOGO LOOK', tip: 'How the DVD logo looks: PIXEL, CLASSIC, NEON (glowing outline), CHROME (metal), VHS TAPE (colour ghosts and scanlines) or CATIVA CD (a spinning CD with CÂTIVA MIHAI on it).', get: () => DVD_NAMES[S.dvdStyle] || 'PIXEL', step: (d) => { save({ dvdStyle: stepOf(DVD_STYLES, S.dvdStyle, d), dvd: true }); api.milkSet(S).catch(() => {}); flash('DVD LOGO: ' + DVD_NAMES[S.dvdStyle]); } },
    { k: 'dvdSize', label: ' LOGO SCALE', tip: 'How big the DVD logo is: TINY, SMALL, MEDIUM, LARGE or HUGE.', get: () => String(S.dvdSize || 'medium').toUpperCase(), step: (d) => { save({ dvdSize: stepOf(DVD_SIZE_KEYS, S.dvdSize, d), dvd: true }); api.milkSet(S).catch(() => {}); flash('DVD LOGO ' + S.dvdSize.toUpperCase()); } },
    { k: 'pool', label: 'USE', tip: 'All looks, or only the ones you marked LOVE.', get: () => (S.pool === 'loved' ? 'ONLY MY FAVOURITES (' + S.loved.length + ')' : 'ALL LOOKS' + (S.banned.length ? ' (' + S.banned.length + ' HIDDEN)' : '')), step: () => save({ pool: S.pool === 'loved' ? 'all' : 'loved' }) },
    { k: 'fps', label: 'FRAME RATE', tip: '60 is smoothest. 30 is easier on a weak laptop.', get: () => S.fps + ' PER SECOND', step: () => { save({ fps: S.fps === 60 ? 30 : 60 }); applyPerf(); } },
    { k: 'quality', label: 'SHARPNESS', tip: 'Lower is lighter on the computer (useful on a 4K projector).', get: () => Math.round(S.quality * 100) + '%', step: (d) => { save({ quality: stepOf(QUAL, S.quality, d) }); if (outOpen()) { try { buildViz(); } catch {} } } },
    { k: 'names', label: 'LOOK NAME ON SCREEN', tip: 'Shows the name of each look for a moment when it changes.', get: () => onOff(S.names), step: () => save({ names: !S.names }) },
    { k: 'screen', label: 'OUTPUT SCREEN', tip: 'Which screen the output window opens on. AUTO is a second screen if there is one.', get: () => (S.display === 'auto' ? 'AUTO' : 'SCREEN ' + ((screens.find((s) => s.id === S.display) || {}).n || '?')), step: (d) => { const ids = ['auto'].concat(screens.map((s) => s.id)); save({ display: stepOf(ids, S.display, d) }); } },
    { k: 'full', label: 'OUTPUT SHOWS AS', tip: 'Full screen, or a normal window you can move around.', get: () => (S.full ? 'FULL SCREEN' : 'WINDOW'), step: () => save({ full: !S.full }) },
    { k: 'live', label: 'KEEP GOING IDLE', tip: 'Keeps Milkdrop moving while any app makes sound, even if Minapp plays nothing.', get: () => onOff(S.live), step: () => save({ live: !S.live }) },
  ];
  function setDevice(d) { if (!d) return; save({ device: d.id, deviceName: plain(d.name) }); api.milkSet(S).catch(() => {}); }

  const stateLine = () => {
    const info = window.__audioInfo ? window.__audioInfo() : {};
    const bars = 'I'.repeat(Math.min(14, Math.round(Math.sqrt(level) * 26)));
    const from = info.src === 'device' ? 'AN INPUT' : info.src === 'youtube' ? 'MINAPP ONLY' : 'WHOLE COMPUTER';
    if (!info.kind && !info.fake && soundNow) return 'HEARING ' + bars;
    if (!info.kind && !info.fake) return S.input === 'device' && !S.device ? 'CHOOSE AN INPUT BELOW' : 'NOT LISTENING YET';
    if (info.fake && !soundNow) return 'NO SOUND: MAKING UP A BEAT';
    if (!soundNow) return 'LISTENING TO ' + from + ': SILENT';
    return (info.fake ? 'FAKE BEAT ' : 'HEARING ') + bars;
  };
  const buttons = () => [
    [['out', outOpen() ? 'CLOSE OUTPUT' : 'OPEN OUTPUT', () => (outOpen() ? closeOut() : openOut()), 'Open or close the full screen output window (Ctrl or Cmd + Shift + V)'],
     ['next', 'NEXT', () => next(false), 'Next look (Ctrl+Alt+Shift+Right works from any app)'],
     ['prev', 'BACK', () => prev(), 'Previous look (Ctrl+Alt+Shift+Left)']],
    [['love', loved().has(nameOf(cur)) ? 'LOVED' : 'LOVE', love, 'Mark this look as a favourite'],
     ['skip', 'NEVER', skipForever, 'Never show this look again'],
     ['hold', held ? 'HOLDING' : 'HOLD', toggleHold, 'Keep this look on screen'],
     ['black', black ? 'BLACKED' : 'BLACKOUT', toggleBlack, 'Fade the output to black and back (Ctrl+Alt+Shift+B)']],
  ];

  function build() {
    if (panel) panel.remove();
    const st = (() => { try { return store.getState().display.skinPlaylistStyle || {}; } catch { return {}; } })();
    const bg = textBg(st.normalbg || '#000'), hi = st.current || '#fff';
    panel = document.createElement('div');
    panel.id = 'milk-panel';
    panel.style.cssText = `position:fixed;width:${W}px;box-sizing:border-box;z-index:56;background:${bg};` +
      'border:1px solid;border-color:rgba(255,255,255,.35) rgba(0,0,0,.6) rgba(0,0,0,.6) rgba(255,255,255,.35);' +
      `box-shadow:inset 0 0 0 1px ${bg},inset 0 0 0 2px rgba(0,0,0,.45);user-select:none;`;
    panel.addEventListener('mousedown', (e) => e.stopPropagation());
    panel.addEventListener('contextmenu', (e) => e.preventDefault());
    els = [];
    const mkEl = (cls, css) => { const d = document.createElement('div'); d.style.cssText = `position:absolute;white-space:nowrap;height:6px;${css}`; d.className = cls; panel.appendChild(d); return d; };
    extra = {
      title: mkEl('t', `left:${PAD}px;top:7px;filter:brightness(1.35)`),
      close: mkEl('x', `right:${PAD}px;top:7px;cursor:pointer`),
      rule: (() => { const r = document.createElement('div'); r.style.cssText = `position:absolute;left:${PAD}px;right:${PAD}px;top:17px;height:1px;background:${hi};opacity:.45`; panel.appendChild(r); return r; })(),
      state: mkEl('s', `left:${PAD}px;top:23px`),
      now: mkEl('n', `left:${PAD}px;top:32px;opacity:.8`),
    };
    extra.close.title = 'Close'; extra.close.addEventListener('click', closePanel);
    setText(extra.title, 'MILKDROP SETTINGS'); setText(extra.close, 'X');
    panel.__rows = [];
    (document.getElementById('webamp') || document.body).appendChild(panel);
    if (!timer) timer = setInterval(() => { if (panel) { place(); paint(); } }, 200);
    layout(); place();
  }
  const rowElems = [];
  let logoPrev = null;
  function layout() {
    rowElems.forEach((r) => { r.l.remove(); r.v.remove(); }); rowElems.length = 0;
    if (logoPrev) { logoPrev.remove(); logoPrev = null; }
    panel.querySelectorAll('[data-btn]').forEach((b) => b.remove());
    let top = 45;
    for (const def of rowsDef()) {
      if (def.show && !def.show()) continue;
      const l = document.createElement('div'), v = document.createElement('div');
      l.style.cssText = v.style.cssText = `position:absolute;white-space:nowrap;height:6px;cursor:pointer;top:${top}px;`;
      l.style.left = PAD + 'px'; v.style.left = VAL + 'px';
      const hit = document.createElement('div'); // a wide invisible strip so the whole row is one click target
      hit.style.cssText = `position:absolute;left:2px;right:2px;top:${top - 1}px;height:${ROW}px;cursor:pointer`;
      hit.title = def.tip;
      hit.addEventListener('mouseenter', () => { l.style.filter = v.style.filter = 'brightness(1.5)'; });
      hit.addEventListener('mouseleave', () => { l.style.filter = v.style.filter = ''; });
      hit.addEventListener('click', () => { def.step(1); refresh(); });
      hit.addEventListener('contextmenu', (e) => { e.preventDefault(); def.step(-1); refresh(); });
      hit.addEventListener('wheel', (e) => { e.preventDefault(); def.step(e.deltaY > 0 ? 1 : -1); refresh(); }, { passive: false });
      panel.appendChild(l); panel.appendChild(v); panel.appendChild(hit);
      setText(l, def.label);
      rowElems.push({ def, l, v, hit });
      if (def.k === 'dvdStyle') { // a live picture of the chosen logo look, right of the LOOK and SCALE rows
        logoPrev = document.createElement('canvas'); logoPrev.width = 96; logoPrev.height = 40;
        logoPrev.style.cssText = `position:absolute;left:${W - 56}px;top:${top - 1}px;width:48px;height:20px;pointer-events:none`;
        panel.appendChild(logoPrev);
      }
      top += ROW;
    }
    top += 4;
    const btnRows = buttons();
    btnRows.forEach((row, ri) => {
      let x = PAD;
      row.forEach(([id, label, fn, tip]) => {
        const b = document.createElement('div');
        b.dataset.btn = id; b.title = tip;
        b.style.cssText = `position:absolute;top:${top}px;left:${x}px;height:6px;white-space:nowrap;cursor:pointer;`;
        const t = '[' + label + ']';
        setText(b, t);
        b.addEventListener('mouseenter', () => { b.style.filter = 'brightness(1.5)'; });
        b.addEventListener('mouseleave', () => { b.style.filter = ''; });
        b.addEventListener('click', () => { fn(); refresh(); });
        panel.appendChild(b);
        x += t.length * 5 + 8;
      });
      top += ROW + 2;
    });
    panel.style.height = top + 6 + 'px';
    panel.__sig = rowsDef().filter((d) => !d.show || d.show()).map((d) => d.k).join();
  }
  const refresh = () => { if (!panel) return; const sig = rowsDef().filter((d) => !d.show || d.show()).map((d) => d.k).join(); if (sig !== panel.__sig) layout(); paint(); };
  function paint() {
    if (!panel) return;
    for (const r of rowElems) setText(r.v, clip(r.def.get(), 28));
    if (logoPrev) {
      const g = logoPrev.getContext('2d'), hue = Math.round(Date.now() / 40) % 360, lw = 44 * Math.max(0.6, Math.min(1, dvdWidth(275) / 100));
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, 96, 40); g.setTransform(2, 0, 0, 2, 0, 0);
      g.imageSmoothingEnabled = S.dvdStyle !== 'pixel';
      if (S.dvdStyle === 'cativa') { const dd = 19; const cd = cdCanvas(); cativaPaint(cd.getContext('2d'), 350, cativaStep(Date.now())); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(cd, (48 - dd) / 2, 0.5, dd, dd); } else g.drawImage(dvdSprite(S.dvdStyle, hue, lw, lw * 0.52, 2), (48 - lw) / 2, (20 - lw * 0.52) / 2, lw, lw * 0.52);
    }
    setText(extra.state, flashText && Date.now() < flashUntil ? flashText : stateLine());
    setText(extra.now, clip('NOW: ' + (plain(nameOf(cur)) || '...'), 52));
    panel.querySelectorAll('[data-btn]').forEach((b) => {
      const row = buttons().flat().find((x) => x[0] === b.dataset.btn);
      if (row) setText(b, '[' + row[1] + ']');
    });
  }
  function place() {
    if (!panel) return;
    let left = 0, bottom = 0;
    for (const sel of ['#main-window', '#equalizer-window', '#playlist-window', '#dl-panel']) {
      const el = document.querySelector(sel); if (!el || (el.style && el.style.display === 'none')) continue;
      const r = el.getBoundingClientRect();
      if (r.width && r.height) { bottom = Math.max(bottom, r.bottom); if (sel === '#main-window') left = r.left; }
    }
    panel.style.left = Math.round(left) + 'px'; panel.style.top = Math.round(bottom) + 'px';
  }
  function closePanel() { if (panel) { panel.remove(); panel = null; } clearInterval(timer); timer = null; }
  async function openPanel() {
    if (panel) return closePanel();
    try { S = { ...S, ...((await api.milkGet()) || {}), loved: S.loved, banned: S.banned }; } catch {}
    try { screens = await api.milkDisplays(); } catch { screens = []; }
    readDevices(S.input === 'device').then(() => { if (panel) refresh(); });
    build(); paint();
  }

  api.onMilkCmd((c) => {
    if (c === 'panel') openPanel();
    else if (c === 'out') (outOpen() ? closeOut() : openOut());
    else if (c === 'next') next(false);
    else if (c === 'prev') prev();
    else if (c === 'cat:xp') setCategory('xp');
    else if (c === 'cat:rave') setCategory('rave');
    else if (c === 'cat:xpplus') setCategory('xpplus');
    else if (c === 'cat:raveplus') setCategory('raveplus');
    else if (c === 'dvd') setDvd(!S.dvd);
    else if (c === 'mihai') setMihai(!S.mihai);
    else if (c === 'mihai:next') mihaiNext();
    else if (typeof c === 'string' && c.startsWith('dvdStyle:') && DVD_STYLES.includes(c.slice(9))) { save({ dvdStyle: c.slice(9), dvd: true }); api.milkSet(S).catch(() => {}); flash('DVD LOGO: ' + DVD_NAMES[S.dvdStyle]); paint(); }
    else if (typeof c === 'string' && c.startsWith('dvdSize:') && DVD_SIZES[c.slice(8)]) { save({ dvdSize: c.slice(8), dvd: true }); api.milkSet(S).catch(() => {}); flash('DVD LOGO ' + S.dvdSize.toUpperCase()); paint(); }
    else if (c === 'black') toggleBlack();
  });
  window.__milkLive = { open: openPanel, openOut, next, prev, media, state: () => ({ wrapped: !!(mk().butterchurn && mk().butterchurn.__minappWrapped), inApp: !!inApp, cur, name: nameOf(cur), level, soundNow, hold, held, black, out: outOpen(), S }) };
}
