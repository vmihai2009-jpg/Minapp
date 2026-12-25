(async () => {
  const api = window.bridge;
  let kickPoll = () => {};   // set once polling starts
  window.addEventListener('error', (e) => api.log('error: ' + e.message + ' @' + (e.filename || '').split('/').pop() + ':' + e.lineno));
  window.addEventListener('unhandledrejection', (e) => api.log('promise: ' + ((e.reason && e.reason.message) || e.reason)));

  // Webamp's "butterchurn" build includes Milkdrop; fall back to the plain build if it's missing.
  let Webamp;
  try {
    Webamp = (await import('./node_modules/webamp/built/webamp.butterchurn-bundle.min.mjs')).default;
  } catch (e) {
    console.warn('Milkdrop build unavailable, using plain Webamp', e);
    await new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'node_modules/webamp/built/webamp.bundle.min.js';
      s.onload = ok; s.onerror = no; document.head.appendChild(s);
    });
    Webamp = window.Webamp;
  }

  // Webamp needs *some* audio to drive its UI. We feed it 30 min of silence and
  // overwrite the title/duration/position with Spotify's real data.
  function silentWav(seconds = 1800, rate = 4000) {
    const n = Math.ceil(seconds * rate), buf = new Uint8Array(44 + n), v = new DataView(buf.buffer);
    const w = (o, s) => [...s].forEach((c, i) => (buf[o + i] = c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    w(36, 'data'); v.setUint32(40, n, true); buf.fill(128, 44);
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }
  let silentUrl = null;

  // which windows were open and how big the playlist was, kept between starts (and when the skin is reset)
  let layout = null;
  try { layout = JSON.parse(localStorage.getItem('minapp.layout') || 'null'); } catch {}
  const wasOpen = (id) => !!(layout && layout[id]);

  // Webamp answers every resize of the page by pushing its windows back into view, and when they don't fit for a moment
  // (the page is often briefly smaller than what is in it) it resets the playlist to its smallest size. Minapp stacks and
  // measures the windows itself, so that handler never gets the event; ours listens to 'minapp:resize'.
  window.addEventListener('resize', (e) => {
    e.stopImmediatePropagation();
    try { webamp.store.dispatch({ type: 'BROWSER_WINDOW_SIZE_CHANGED', width: Math.max(document.documentElement.scrollWidth, innerWidth), height: Math.max(document.documentElement.scrollHeight, innerHeight) }); } catch {}
    window.dispatchEvent(new Event('minapp:resize'));
  }, true);

  const webamp = new Webamp({
    windowLayout: {
      main: { position: { top: 0, left: 0 }, shadeMode: false },
      equalizer: { position: { top: 116, left: 0 }, closed: !wasOpen('equalizer') },
      playlist: { position: { top: 232, left: 0 }, closed: !wasOpen('playlist') },
      milkdrop: { position: { top: 0, left: 275 }, closed: true },
    },
    enableHotkeys: false,
  });
  webamp.onClose(() => api.quit());
  await webamp.renderWhenReady(document.getElementById('app'));
  if (layout && Array.isArray(layout.size)) {
    const size = layout.size.map((x) => Math.max(0, Math.min(30, Math.round(Number(x)) || 0)));
    if (size.length === 2) webamp.store.dispatch({ type: 'WINDOW_SIZE_CHANGED', windowId: 'playlist', size });
  }

  // ----- keep the animation cheap -----
  // The visualizer bars are paced to 30 fps (the original Winamp ran at about that rate), which halves their drawing
  // work. Milkdrop keeps full speed on Windows. On a Mac, Milkdrop also gets 30 fps and a 1:1 pixel ratio: on a Retina
  // screen with the window scaled up, Butterchurn would render at DPR x zoom (up to 4x per axis) inside a transparent
  // window, which the Mac compositor handles badly (stutter, tearing, everything slows down).
  const isMacUi = /Mac/i.test(navigator.platform || '');
  let milkOpen = false;
  if (isMacUi) {
    const dprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    if (dprDesc && dprDesc.get) {
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => (milkOpen ? Math.min(dprDesc.get.call(window), 1) : dprDesc.get.call(window)) });
    }
  }
  {
    const minGap = () => { // the in-app Milkdrop's frame rate comes from Milkdrop settings (60 / 30); without a choice: full speed on Windows, 30 on a Mac. 13 ms = 60 a second, also on a 120 Hz screen
      const f = window.__milkFps;
      return milkOpen ? (f === 60 ? 13 : f === 30 ? 30 : isMacUi ? 30 : 0) : 30;
    }; // ms between admitted frames (30 = about 30 fps)
    const nativeRaf = window.requestAnimationFrame.bind(window), nativeCaf = window.cancelAnimationFrame.bind(window);
    let nextId = 1, lastAdmit = 0;
    const live = new Map(); // our id -> the native id currently standing in for it
    window.requestAnimationFrame = (cb) => {
      const id = nextId++;
      const run = (ts) => {
        const gap = minGap();
        if (gap && ts !== lastAdmit) { // callbacks sharing a frame share its timestamp, so they pass or wait together
          if (ts - lastAdmit < gap) { live.set(id, nativeRaf(run)); return; }
          lastAdmit = ts;
        }
        live.delete(id);
        cb(ts);
      };
      live.set(id, nativeRaf(run));
      return id;
    };
    window.cancelAnimationFrame = (id) => { if (live.has(id)) { nativeCaf(live.get(id)); live.delete(id); } };
    try {
      webamp.store.subscribe(() => {
        const m = webamp.store.getState().windows.genWindows.milkdrop;
        milkOpen = !!(m && m.open);
      });
    } catch (e) { console.warn('milkdrop pacing unavailable', e); }
  }

  // ----- skins -----
  const loadSkinBuf = (buf) => {
    const url = URL.createObjectURL(new Blob([buf], { type: 'application/zip' }));
    webamp.setSkinFromUrl(url);
  };
  api.onSkin(loadSkinBuf);
  const last = await api.lastSkin();
  if (last) loadSkinBuf(last);

  // ----- mini mode (Winamp "windowshade") -----
  api.onMini(() => document.querySelector('#shade')?.click());

  // ----- stack the windows with no gaps; Milkdrop sits to the right of the player -----
  const SEL = { main: '#main-window', equalizer: '#equalizer-window', playlist: '#playlist-window, #playlist-window-shade' };
  let lastSig = '';
  const artOffset = () => (window.__albumTab ? window.__albumTab.offset() : 0);
  let plWide = null; // the playlist's own width while it is stretched under the album panel
  function restack() {
    try {
      const gen = webamp.store.getState().windows.genWindows;
      if (!gen || !gen.main) return;
      const h = {};
      for (const id of Object.keys(SEL)) {
        const open = !!(gen[id] && gen[id].open);
        const el = document.querySelector(SEL[id]);
        const r = el && el.getBoundingClientRect();
        const dom = r && r.width && r.height ? Math.round(r.height) : 0;
        h[id] = open ? (dom || (id === 'main' ? (gen.main.shade ? 14 : 116) : 116)) : 0;
      }
      const milk = !!(gen.milkdrop && gen.milkdrop.open);
      const ao = artOffset();
      const pos = (k) => (gen[k] && gen[k].position) || null;
      const sig = JSON.stringify([h, milk, ao, gen.playlist && gen.playlist.size, pos('main'), pos('playlist')]);
      if (sig === lastSig) return;
      lastSig = sig;
      let y = 0;
      const positions = {};
      // with the album panel open (and the player not rolled up into a bar) the playlist runs under it as well: its
      // library column sits under the cassette. It is made exactly as wide as panel + player (Webamp widens in 25 px steps).
      // ...but only when the panel ends above the playlist: the double-size panel is taller than the player, so then
      // the playlist stays beside it (or goes under once the equalizer pushes it below the panel)
      const ah = window.__albumTab && window.__albumTab.height ? window.__albumTab.height() : 116;
      const under = ao > 0 && ao % 25 === 0 && !gen.main.shade && h.playlist > 14 && ah <= h.main + h.equalizer;
      for (const id of ['main', 'equalizer', 'playlist']) {
        if (h[id]) { positions[id] = { x: id === 'playlist' && under ? 0 : ao, y }; y += h[id]; }
      }
      try {
        const pl = gen.playlist, sz = (pl && pl.size) || [0, 0];
        if (under && sz[0] !== ao / 25) { if (plWide === null) plWide = sz[0]; webamp.store.dispatch({ type: 'WINDOW_SIZE_CHANGED', windowId: 'playlist', size: [ao / 25, sz[1]] }); }
        if (!under && plWide !== null) { webamp.store.dispatch({ type: 'WINDOW_SIZE_CHANGED', windowId: 'playlist', size: [plWide, sz[1]] }); plWide = null; }
      } catch {}
      if (milk) positions.milkdrop = { x: ao + 275, y: 0 };
      webamp.store.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', positions });
    } catch (e) { console.warn('restack failed', e); }
  }

  // Webamp shoves its windows back into view when the viewport shrinks (the small widget is smaller than the player),
  // which would slide the skin out of the crop: put everything back at the corner after every resize.
  window.addEventListener('minapp:resize', () => { if (widgetMode === 'off') return; for (const ms of [0, 60, 250]) setTimeout(() => { lastSig = ''; restack(); }, ms); });

  // Webamp clamps menus to the viewport, so open the viewport up *before* the
  // menu appears (O button / right-click), then shrink back once it closes.
  let expandUntil = 0;
  const expand = () => { expandUntil = Date.now() + 1500; };


  // ----- widget mode: compact, always-on-top versions of the player (set from the menu) -----
  //  small: only the clock and the live visualizer, cropped out of the skin's main window
  //  large: the main window with the queue below it (no equalizer / Milkdrop)
  // Both are the real player, so every button, animation and skin keeps working.
  const SMALL = { w: 108, h: 62 };
  let widgetMode = 'off';
  const windowOpen = (id) => { try { const g = webamp.store.getState().windows.genWindows[id]; return !!(g && g.open); } catch { return false; } };
  function setWidget(mode, fromUser) {
    mode = mode === 'small' || mode === 'large' ? mode : 'off';
    const back = widgetMode !== 'off' && mode === 'off';
    widgetMode = mode;
    const root = document.documentElement, app = document.getElementById('app');
    root.classList.toggle('widget-small', mode === 'small');
    root.classList.toggle('widget-large', mode === 'large');
    app.style.cssText = mode === 'small' ? `width:${SMALL.w}px;height:${SMALL.h}px;overflow:hidden;box-shadow:0 0 0 1px rgba(0,0,0,.55)` : '';
    if (mode !== 'off') {
      for (const id of ['milkdrop', 'equalizer']) if (windowOpen(id)) webamp.store.dispatch({ type: 'TOGGLE_WINDOW', windowId: id });
      const shaded = document.querySelector('#main-window.shade');
      if (shaded) document.querySelector('#shade')?.click();
    }
    // the queue is open in the large widget, closed in the small one; leaving widget mode keeps whatever is open
    if (mode === 'large' && !windowOpen('playlist')) webamp.store.dispatch({ type: 'TOGGLE_WINDOW', windowId: 'playlist' });
    if (mode === 'small' && windowOpen('playlist')) webamp.store.dispatch({ type: 'TOGGLE_WINDOW', windowId: 'playlist' });
    if (back) { // back to the full player: the windows that were open before the widget
      let was = null; try { was = JSON.parse(localStorage.getItem('minapp.layout') || 'null'); } catch {}
      if (was) for (const id of ['equalizer', 'playlist']) if (windowOpen(id) !== !!was[id]) webamp.store.dispatch({ type: 'TOGGLE_WINDOW', windowId: id });
    }
    lastSig = ''; lw = 0; lh = 0;
    if (fromUser) api.widgetSet(mode);
  }
  api.onWidget((m) => setWidget(m, false));
  api.widgetGet().then((m) => { if (m && m !== 'off') setWidget(m, false); }).catch(() => {});

  let savedLayout = '';
  function saveLayout() {
    if (widgetMode !== 'off') return; // the widgets open and close windows for themselves
    const g = webamp.store.getState().windows.genWindows, pl = g.playlist, sz = (pl && pl.size) || [0, 0];
    const now = JSON.stringify({ equalizer: windowOpen('equalizer'), playlist: windowOpen('playlist'), size: [plWide === null ? sz[0] : plWide, sz[1]] });
    if (now === savedLayout) return;
    savedLayout = now; try { localStorage.setItem('minapp.layout', now); } catch {}
  }

  // keep the Electron window sized to the Winamp windows (and any open menu)
  let lw = 0, lh = 0, lo = 0;
  setInterval(() => {
    if (document.hidden) return;
    restack();
    saveLayout();
    // only the few top-level boxes are measured (cheap); a full-tree scan every tick made the playlist feel laggy
    const els = [...document.querySelectorAll('#main-window, #equalizer-window, #playlist-window, #playlist-window-shade, #milkdrop-window, #dl-panel, #whatsnew-panel, #milk-panel, #album-tab, #info-tab, #lists-tab')];
    for (const c of document.body.children) {
      // the four invisible resize edges always span the whole window, so measuring them kept the window at its biggest size
      // ever (it could grow but never shrink back): they are left out, and so are see-through overlays nobody can click
      if (c.id !== 'app' && !['SCRIPT', 'STYLE'].includes(c.tagName) && !c.classList.contains('mn-edge') && !(!c.id && getComputedStyle(c).pointerEvents === 'none')) els.push(c);
    }
    if (document.querySelector('.context-menu, #webamp-context-menu')) expand(); // menu still open
    let right = 0, bottom = 0;
    els.forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) { right = Math.max(right, r.right); bottom = Math.max(bottom, r.bottom); }
    });
    try { // if Milkdrop is open but its element wasn't found, still leave room for it
      const m = webamp.store.getState().windows.genWindows.milkdrop;
      if (m && m.open) { right = Math.max(right, artOffset() + 275 + 275); bottom = Math.max(bottom, 232); }
    } catch {}
    const ao2 = widgetMode === 'off' ? artOffset() : 0;
    // leave room for the player beside the album panel before it is moved there, or Webamp pushes it back into view
    if (ao2) right = Math.max(right, ao2 + 275);
    let w = Math.round(right), h = Math.round(bottom);
    if (widgetMode === 'small') { w = SMALL.w; h = SMALL.h; }
    else if (Date.now() < expandUntil) { w = Math.max(w, 420); h = Math.max(h, 400); }
    if (w && h && (w !== lw || h !== lh || ao2 !== lo)) { lo = ao2; lw = w; lh = h; api.size(w, h, widgetMode === 'off' ? artOffset() : 0); }
  }, 150);

  // menu item / Cmd+Shift+K -> show or hide the Milkdrop window
  // without working graphics (WebGL 2) Milkdrop takes the whole player down with it, so that is tested first
  let glOk = null;
  const canMilk = () => {
    if (!glOk) { const c = document.createElement('canvas'), g = c.getContext('webgl2'); glOk = !!g; const x = g && g.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
    return glOk;
  };
  api.onMilkdrop(() => {
    if (!windowOpen('milkdrop') && !canMilk()) { api.milkNoGl(); return; }
    try { webamp.store.dispatch({ type: 'TOGGLE_WINDOW', windowId: 'milkdrop' }); }
    catch (e) { console.warn('milkdrop toggle failed', e); }
  });

  // drag the window by the skin's title bar (no CSS drag regions, so menus stay clickable)
  document.addEventListener('mousedown', (e) => {
    // any of the skin's title bars (player, equalizer, playlist, Milkdrop) moves the whole of Minapp. Webamp's own
    // dragging used to move just that one window inside ours, where it was snapped straight back: the "glitch"
    const grab = widgetMode === 'small' ? e.target.closest('#main-window') && !e.target.closest('#time, #visualizer') : (e.target.closest('#title-bar') || (e.target.classList && e.target.classList.contains('draggable') && e.target.closest('#webamp') ? e.target : null));
    if (e.button !== 0 || !grab || e.target.closest('#option, #minimize, #shade, #close, #playlist-close-button, #playlist-shade-button, #equalizer-close, #equalizer-shade, .gen-close, button, input, [role=button]')) return;
    e.stopPropagation();
    api.dragStart();
  }, true);
  // The drag must end no matter what: the mouse-up can be lost when Milkdrop or a skin change rebuilds the windows, so we
  // listen in the capture phase (nothing can swallow it), on every kind of release, and release when the mouse is seen
  // moving with no button held (the safety net).
  const endDrags = () => { api.dragEnd(); api.rescaleEnd(); };
  for (const ev of ['mouseup', 'pointerup', 'pointercancel', 'dragend', 'drop', 'contextmenu', 'dblclick', 'blur']) window.addEventListener(ev, endDrags, true);
  document.addEventListener('visibilitychange', endDrags);
  document.addEventListener('mouseleave', (e) => { if (!e.buttons) endDrags(); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') endDrags(); }, true);
  window.addEventListener('mousemove', (e) => { if (e.buttons === 0) endDrags(); }, true);

  // thin strips on the left and right edges: drag one to rescale the whole app in proportion. Not the top or bottom: the
  // bottom edge is the playlist's own (drag it down to make the playlist taller), and the top is the title bar
  (() => {
    const st = document.createElement('style');
    st.textContent = '.mn-edge{position:fixed;z-index:2147483000;background:transparent}.mn-edge.left,.mn-edge.right{top:6px;bottom:6px;width:4px;cursor:ew-resize}.mn-edge.top,.mn-edge.bottom{left:6px;right:6px;height:4px;cursor:ns-resize}.mn-edge.left{left:0}.mn-edge.right{right:0}.mn-edge.top{top:0}.mn-edge.bottom{bottom:0}';
    document.head.appendChild(st);
    for (const edge of ['left', 'right']) {
      const d = document.createElement('div'); d.className = 'mn-edge ' + edge;
      d.addEventListener('mousedown', (e) => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); api.rescaleStart(edge); });
      document.body.appendChild(d);
    }
  })();

  // ----- skin buttons -> Spotify -----
  const MAP = { play: 'play', pause: 'playpause', stop: 'pause', next: 'next', previous: 'previous' };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('#play, #pause, #stop, #next, #previous');
    if (b && MAP[b.id]) { api.cmd(MAP[b.id]); kickPoll(300); }
    // shuffle / repeat: Webamp flips its own switch, then the source is told the new value
    const sr = e.target.closest('#shuffle, #repeat');
    if (sr) setTimeout(() => {
      try {
        const m = webamp.store.getState().media;
        modeHoldUntil = Date.now() + 3000;
        api.cmd(sr.id, sr.id === 'shuffle' ? m.shuffle : m.repeat);
      } catch {}
    }, 0);
    // Spotify: the playlist window's ADD button works like the heart (add to Liked Songs)
    if (e.target.closest('#playlist-add-menu') && (document.documentElement.dataset.source || 'spotify') === 'spotify') {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); api.like(); setTimeout(() => kickPoll(1500), 1500); return;
    }
    // eject used to open Webamp's own file picker, which makes no sense here: open the menu instead
    if (e.target.closest('#eject')) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      // on YouTube the button is a record button: it downloads the current link (personal use)
      if (document.documentElement.classList.contains('src-youtube')) api.cmd('download');
      else if ((document.documentElement.dataset.source || 'spotify') === 'spotify') { api.like(); setTimeout(() => kickPoll(1500), 1500); } // heart: add to Liked Songs
      else api.showMenu();
    }
  }, true);
  ['mousedown', 'mouseup'].forEach((ev) => document.addEventListener(ev, (e) => {
    if (e.target.closest && e.target.closest('#playlist-add-menu') && (document.documentElement.dataset.source || 'spotify') === 'spotify') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }
  }, true));
  api.onDownload((on) => document.documentElement.classList.toggle('downloading', !!on));
  import('./whatsnew-panel.js').then((m) => m.initWhatsNew(webamp, api)).catch((e) => api.log('whats new failed: ' + e.message));
  import('./album-tab.js').then((m) => m.initAlbumTab(webamp, api, () => widgetMode)).catch((e) => api.log('album tab failed: ' + e.message));
  import('./milkdrop-live.js').then((m) => m.initMilkLive(webamp, api, media)).catch((e) => api.log('milkdrop settings failed: ' + e.message));
  import('./update-bulb.js').then((m) => m.initUpdateBulb(api)).catch((e) => api.log('update bulb failed: ' + e.message));
  import('./sleep-clock.js').then((m) => m.initSleepClock(api)).catch((e) => api.log('sleep clock failed: ' + e.message));
  import('./playlist-view.js').then((m) => m.initPlaylistView(webamp, api)).catch((e) => api.log('playlist view failed: ' + e.message));
  import('./info-tab.js').then((m) => m.initInfoTab(webamp, api, () => widgetMode)).catch((e) => api.log('info tab failed: ' + e.message));
  import('./download-bar.js').then((m) => m.initDownloadBar(webamp, api)).catch((e) => api.log('download bar failed: ' + e.message));
  setInterval(() => { const b = document.getElementById('eject'); if (b) b.title = document.documentElement.classList.contains('src-youtube') ? 'Record: download this YouTube link (personal use)' : (document.documentElement.dataset.source || 'spotify') === 'spotify' ? (document.documentElement.classList.contains('liked') ? 'Liked: click to remove from Liked Songs' : 'Like: add this song to Liked Songs') : ''; }, 1500);
  let modeHoldUntil = 0, holdUntil = 0;
  const followModes = (s) => {
    if (Date.now() < modeHoldUntil) return;
    try {
      const m = webamp.store.getState().media;
      if (typeof s.shuffle === 'boolean' && s.shuffle !== !!m.shuffle) webamp.store.dispatch({ type: 'TOGGLE_SHUFFLE' });
      if (typeof s.repeat === 'boolean' && s.repeat !== !!m.repeat) webamp.store.dispatch({ type: 'TOGGLE_REPEAT' });
    } catch {}
  };

  // ----- audio routing: equalizer + visualizer -----
  // Captured sound (YouTube window, or the whole PC for Spotify) is fed into Webamp's own audio chain, so the
  // skin's real EQ, preamp, volume and analyser (the visualizer bars and Milkdrop) all work on it.
  //  kind 'eq'  : feeds the start of the chain (the page plays the result; the original is muted by the capture)
  //  kind 'viz' : listen only, feeds just the analyser
  const media = webamp.media;
  let cap = null; // { kind, stream, src, guard }
  function stopCapture() {
    if (!cap) return;
    clearInterval(cap.guard);
    try { cap.src.disconnect(); } catch {}
    try { cap.gain && cap.gain.disconnect(); } catch {}
    try { cap.tap && media._gainNode.disconnect(cap.tap); } catch {}
    try { cap.stream.getTracks().forEach((t) => t.stop()); } catch {}
    const wasEq = cap.kind === 'eq';
    cap = null;
    // hand loudness back to the source at the level the slider shows
    if (wasEq) try { api.cmd('volume', webamp.store.getState().media.volume); } catch {}
  }
  async function startCapture(mode) {
    await api.capPrepare(mode);
    let stream;
    if (mode.src === 'device') { // an audio input chosen in Milkdrop settings (mixer, controller input, virtual cable)
      if (api.milkMic) await api.milkMic(); // a Mac asks for microphone access once
      stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: mode.device }, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } else stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    stream.getVideoTracks().forEach((t) => { t.stop(); stream.removeTrack(t); });
    if (!stream.getAudioTracks().length) { stream.getTracks().forEach((t) => t.stop()); throw new Error('No audio was captured.'); }
    const ctx = media._context;
    if (ctx.state !== 'running') await ctx.resume();
    const src = ctx.createMediaStreamSource(stream);
    let guard = null, tap = null, gain = null;
    if (mode.kind === 'eq') {
      api.cmd('volume', 100); // the slider now sets the level of the equalized sound, so the source plays at full
      src.connect(media._staticSource);
      // safety: if our own output is being re-captured we get a runaway squeal; shut down
      tap = ctx.createAnalyser(); tap.fftSize = 2048;
      media._gainNode.connect(tap);
      const buf = new Float32Array(tap.fftSize);
      let loud = 0;
      guard = setInterval(() => {
        tap.getFloatTimeDomainData(buf);
        let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        loud = Math.sqrt(sum / buf.length) > 0.6 ? loud + 1 : 0;
        if (loud >= 6) { stopCapture(); api.eqMessage('The sound was feeding back on itself (a loud squeal), so the equalizer was stopped.'); }
      }, 250);
    } else {
      // listen-only: through a gain stage, so Milkdrop settings > SENSITIVITY can lift a quiet input; the lift stops short of
      // clipping (a loud input boosted 4 times turns into a flat, clipped signal that looks the same all the time)
      gain = ctx.createGain(); gain.gain.value = 1;
      src.connect(gain); gain.connect(media._analyser);
      const pre = ctx.createAnalyser(); pre.fftSize = 2048; src.connect(pre);
      const pb = new Float32Array(pre.fftSize);
      let pk = 0.2;
      guard = setInterval(() => {
        pre.getFloatTimeDomainData(pb);
        let top = 0; for (let i = 0; i < pb.length; i++) { const x = pb[i] < 0 ? -pb[i] : pb[i]; if (x > top) top = x; }
        if (top < 0.002) return; // silence: keep the last setting
        pk = Math.max(top, pk * 0.985); // the recent loudest moment, let go over a few seconds
        const want = Math.max(0.1, Math.min(window.__vizSens || 1, 0.9 / pk));
        try { gain.gain.setTargetAtTime(want, ctx.currentTime, 0.08); } catch { gain.gain.value = want; }
      }, 100);
    }
    stream.getAudioTracks()[0].addEventListener('ended', () => { if (cap && cap.stream === stream) { stopCapture(); api.capLost('stream ended'); } });
    cap = { kind: mode.kind, stream, src, gain, tap, guard, quiet: 0, mode };
  }
  // called by the main process (with a user gesture, which screen/audio capture requires)
  window.__audioState = () => (cap ? cap.kind : null);
  window.__audioInfo = () => ({ kind: cap ? cap.kind : null, src: cap && cap.mode ? cap.mode.src : null, fake: !!(synth || (cap && cap.useSynth)) });
  window.__setVizSens = (v) => { window.__vizSens = v; }; // read by the levelling stage above
  window.__audioApply = async (mode) => {
    stopCapture();
    if (!mode) return 'off';
    await startCapture(mode);
    return mode.kind;
  };

  // Spotify on a Mac can't be listened to (Electron only offers system-audio capture on Windows), so the analyser would
  // sit silent and neither the bars under the timer nor Milkdrop would move. While a song plays with nothing captured,
  // feed the analyser a soft pulsing noise instead, so both animate. It never reaches the speakers (the analyser is a side branch).
  let synth = null;
  function setSynth(on) {
    if (!on) {
      if (!synth) return;
      clearInterval(synth.timer);
      try { synth.src.stop(); synth.src.disconnect(); synth.lp.disconnect(); synth.g.disconnect(); } catch {}
      synth = null;
      return;
    }
    if (synth) return;
    const ctx = media._context;
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    const n = ctx.sampleRate * 2, buf = ctx.createBuffer(1, n, ctx.sampleRate), ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) ch[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2000;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(lp); lp.connect(g); g.connect(media._analyser); src.start();
    let phase = 0, level = 0.5, bright = 2000;
    const timer = setInterval(() => {
      phase += 0.06 * (2 * Math.PI) * 2.1; // roughly a beat every 0.48 s
      const beat = Math.pow(Math.max(0, Math.sin(phase)), 3);
      level += (0.55 + 0.45 * Math.random() - level) * 0.3;
      bright += ((500 + Math.random() * 6000) - bright) * 0.25;
      g.gain.setTargetAtTime(0.04 + 0.5 * beat * level, ctx.currentTime, 0.03);
      lp.frequency.setTargetAtTime(bright, ctx.currentTime, 0.05);
    }, 60);
    synth = { src, lp, g, timer };
  }
  const eqRouted = () => !!cap && cap.kind === 'eq'; // Webamp's own volume already controls what is heard

  // the EQ sliders drive Equalizer APO (Spotify on Windows) through the main process, and are remembered
  const eqSnap = () => { const e = webamp.store.getState().equalizer; return { on: e.on !== false, sliders: { ...e.sliders } }; };
  let eqSig = '', saveT = null;
  const savePrefs = () => {
    try {
      const st = webamp.store.getState();
      api.prefsSave({ eq: eqSnap(), balance: st.media.balance });
    } catch {}
  };
  try {
    const prefs = (await api.prefsGet()) || {};
    if (prefs.eq && prefs.eq.sliders) {
      const d = webamp.store.dispatch;
      Object.entries(prefs.eq.sliders).forEach(([band, value]) => d({ type: 'SET_BAND_VALUE', band, value: Number(value) }));
      d({ type: prefs.eq.on === false ? 'SET_EQ_OFF' : 'SET_EQ_ON' });
    }
    if (typeof prefs.balance === 'number') webamp.store.dispatch({ type: 'SET_BALANCE', balance: prefs.balance });
  } catch (e) { console.warn('restore prefs failed', e); }
  const pushEq = () => {
    try {
      const snap = eqSnap(), sig = JSON.stringify(snap);
      if (sig === eqSig) return;
      eqSig = sig; api.eqState(snap);
      clearTimeout(saveT); saveT = setTimeout(savePrefs, 800);
    } catch {}
  };
  try { webamp.store.subscribe(pushEq); pushEq(); } catch (e) { console.warn('EQ sync unavailable', e); }

  // volume slider <-> the source's own volume (Spotify per-app volume on Windows, YouTube, Spotify on Mac)
  let syncingVol = false, volHoldUntil = 0;
  try {
    let lastVol = webamp.store.getState().media.volume, t;
    webamp.store.subscribe(() => {
      const v = webamp.store.getState().media.volume;
      if (v === lastVol) return;
      lastVol = v;
      if (syncingVol) { syncingVol = false; return; }
      volHoldUntil = Date.now() + 2500;
      clearTimeout(t);
      if (!eqRouted()) t = setTimeout(() => api.cmd('volume', v), 120);
    });
  } catch (e) { console.warn('volume sync unavailable', e); }
  const followVolume = (v) => {
    if (typeof v !== 'number' || v < 0 || eqRouted() || Date.now() < volHoldUntil) return;
    try {
      if (Math.abs(webamp.store.getState().media.volume - v) > 2) { syncingVol = true; webamp.store.dispatch({ type: 'SET_VOLUME', volume: Math.round(v) }); syncingVol = false; }
    } catch {}
  };

  // dropping a skin on the player also adds it to the skin library (so it is still there next time)
  const skinNameOk = (n) => /\.(wsz|zip)$/i.test(n || '');
  ['dragover', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => {
    if (ev === 'dragover') { e.preventDefault(); return; }
    const files = [...((e.dataTransfer && e.dataTransfer.files) || [])].filter((f) => skinNameOk(f.name));
    if (e.target.closest && e.target.closest('#playlist-window')) { e.preventDefault(); return; } // queue view stays read-only
    e.preventDefault();
    files.slice(0, 1).forEach(async (f) => {
      try { const buf = await f.arrayBuffer(); await api.saveSkin(f.name, buf); loadSkinBuf(buf); } catch (err) { console.warn('skin drop failed', err); }
    });
  }, true));

  // The built-in skin's title bars say MINAPP (minapp-skin.css); other skins keep their own artwork.
  const markDefaultSkin = () => {
    try { document.documentElement.classList.toggle('minapp-default', Object.keys(webamp.store.getState().display.skinImages || {}).length <= 3); } catch {}
  };
  try { webamp.store.subscribe(markDefaultSkin); } catch {}
  markDefaultSkin();

  // ----- corner logo: Minapp's own, with no link -----
  // The skin paints the Winamp logo into its background image. Cover that spot with a copy of the clean pixels
  // beside it (so any skin works), draw our logo on top, and make the old "About" link do nothing.
  const logoImg = new Image(); logoImg.src = 'logo-16.png';
  const LOGO = { x: 246, y: 83, w: 24, h: 26 };   // the old logo's spot plus clean space above it, for the version text below
  let logoBgUrl = '', logoCanvas = null, logoBg = null;
  function paintLogo() {
    const mw = document.querySelector('#main-window');
    if (!mw) return;
    const about = document.querySelector('#about');
    if (about) { // the link that used to open the Webamp project page
      about.removeAttribute('href'); about.removeAttribute('target'); about.title = appVersion ? 'Minapp ' + appVersion + ' - click to find more skins' : 'Find more skins'; about.style.cursor = 'pointer';
    }
    const shaded = mw.classList.contains('shade') || mw.getBoundingClientRect().height < 60;
    if (logoCanvas && logoCanvas.parentNode !== mw) logoCanvas = null;
    if (!logoCanvas) {
      logoCanvas = document.createElement('canvas');
      logoCanvas.width = LOGO.w; logoCanvas.height = LOGO.h;
      logoCanvas.style.cssText = `position:absolute;left:${LOGO.x}px;top:${LOGO.y}px;width:${LOGO.w}px;height:${LOGO.h}px;pointer-events:auto;cursor:pointer;image-rendering:pixelated;z-index:5`;
      logoCanvas.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); api.openSkins(); });
      logoCanvas.title = appVersion ? 'Minapp ' + appVersion + ' - click to find more skins' : 'Find more skins';
      mw.appendChild(logoCanvas); logoBgUrl = '';
    }
    logoCanvas.style.display = shaded ? 'none' : '';
    const m = /url\(["']?(.*?)["']?\)/.exec(getComputedStyle(mw).backgroundImage || '');
    const url = m ? m[1] : '';
    if (url && url !== logoBgUrl) {
      logoBgUrl = url;
      const bg = new Image();
      bg.onload = () => { logoBg = bg; drawLogo(); };
      bg.src = url;
    }
  }
  function drawLogo() {
    if (!logoCanvas || !logoBg || !logoImg.complete) return;
    const c = logoCanvas.getContext('2d'); c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, LOGO.w, LOGO.h);
    // repaint the old logo's spot by blending the clean row above it into the clean row below it, column by column,
    // so the skin's own shading (and the panel edge on the right) carries straight through
    const tmp = document.createElement('canvas'); tmp.width = logoBg.naturalWidth; tmp.height = logoBg.naturalHeight;
    const t = tmp.getContext('2d', { willReadFrequently: true }); t.drawImage(logoBg, 0, 0);
    const top = t.getImageData(LOGO.x, LOGO.y - 1, LOGO.w, 1).data, bot = t.getImageData(LOGO.x, LOGO.y + LOGO.h, LOGO.w, 1).data;
    const out = c.createImageData(LOGO.w, LOGO.h);
    for (let y = 0; y < LOGO.h; y++) {
      const k = (y + 0.5) / LOGO.h;
      for (let x = 0; x < LOGO.w; x++) {
        const i = (y * LOGO.w + x) * 4, j = x * 4;
        for (let ch = 0; ch < 3; ch++) out.data[i + ch] = Math.round(top[j + ch] * (1 - k) + bot[j + ch] * k);
        out.data[i + 3] = 255;
      }
    }
    c.putImageData(out, 0, 0);
    // text colour that reads on this skin: light on dark panels, dark on light ones
    let lum = 0; for (let i = 0; i < 3; i++) lum += out.data[((LOGO.h >> 1) * LOGO.w + 2) * 4 + i];
    c.drawImage(logoImg, 4, 1, 16, 16);
    drawVersion(c, lum / 3 < 110 ? '#b4bad9' : '#3c4056');
  }
  // 3x5 pixel digits for the version number under the logo (drawn pixel by pixel, so it stays crisp at any size)
  const DIGITS = { '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111', '4': '101101111001001',
    '5': '111100111001111', '6': '111100111101111', '7': '111001001001001', '8': '111101111101111', '9': '111101111001111' };
  function drawVersion(c, color) {
    const text = String(appVersion || '');
    if (!text) return;
    const glyphs = [...text].map((ch) => (ch === '.' ? { w: 1, rows: ['0', '0', '0', '0', '1'] } : DIGITS[ch] ? { w: 3, rows: [0, 1, 2, 3, 4].map((y) => DIGITS[ch].slice(y * 3, y * 3 + 3)) } : null)).filter(Boolean);
    const width = glyphs.reduce((n, g) => n + g.w + 1, -1);
    let x = Math.max(0, (LOGO.w - width) >> 1);
    const y = 19;
    c.fillStyle = color;
    for (const g of glyphs) {
      g.rows.forEach((row, ry) => { for (let rx = 0; rx < g.w; rx++) if (row[rx] === '1') c.fillRect(x + rx, y + ry, 1, 1); });
      x += g.w + 1;
    }
  }
  let appVersion = '';
  api.version().then((v) => { appVersion = v; if (logoCanvas) logoCanvas.title = 'Minapp ' + v + ' - click to find more skins'; drawLogo(); if (about0()) about0().title = 'Minapp ' + v + ' - click to find more skins'; }).catch(() => {});
  const about0 = () => document.querySelector('#about');
  logoImg.onload = drawLogo;
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('#about')) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); api.openSkins(); } }, true);
  document.addEventListener('auxclick', (e) => { if (e.target.closest && e.target.closest('#about')) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); } }, true);
  setInterval(paintLogo, 400);

  // ----- native pop-up menu instead of Webamp's own dropdown (which the small window clips) -----
  const swallow = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
  ['mousedown', 'mouseup'].forEach((ev) =>
    document.addEventListener(ev, (e) => { if (e.target.closest && e.target.closest('#option')) swallow(e); }, true));
  document.addEventListener('click', (e) => {
    if (!(e.target.closest && e.target.closest('#option'))) return;
    swallow(e); api.showMenu();
  }, true);
  document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('#info-tab .it-body, #playlist-view')) return; swallow(e); const gw = e.target.closest && e.target.closest('.gen-window'); api.showMenu(gw && [...gw.querySelectorAll('canvas')].some((c) => c.width > 100) ? 'milk' : undefined); }, true);

  // show/hide the playlist and equalizer windows (the menu uses the skin's own PL / EQ buttons)
  api.onWindowToggle((id) => {
    const btn = { playlist: '#playlist-button', equalizer: '#equalizer-button' }[id];
    const el = btn && document.querySelector(btn);
    if (el) { el.click(); return; }
    try { webamp.store.dispatch({ type: 'TOGGLE_WINDOW', windowId: id }); } catch (err) { console.warn('window toggle failed', err); }
  });

  // ----- pin: the skin's left top-right button (minimize) pins the player above all other apps -----
  const pinStyle = document.createElement('style');
  pinStyle.textContent = 'html.pinned #minimize { filter: invert(1) sepia(1) saturate(6) hue-rotate(60deg); }';
  document.head.appendChild(pinStyle);
  const showPin = (v) => document.documentElement.classList.toggle('pinned', !!v);
  api.onPin(showPin);
  api.pinGet().then(showPin);
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#minimize')) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    api.pinToggle();
  }, true);
  setInterval(() => { const b = document.querySelector('#minimize'); if (b && b.title !== 'Pin on top') b.title = 'Pin on top'; }, 1000);

  // ----- the playlist window is a read-only queue view: no playing, removing, adding or reordering -----
  const PL_BLOCKED = '#playlist-window .playlist-tracks, #playlist-window .playlist-bottom-left, #playlist-window .playlist-bottom-right';
  const PL_ALLOWED = '#playlist-scroll-up-button, #playlist-scroll-down-button, [class*="resize" i]';
  // A click on an upcoming title jumps to it (rows are numbered "12. Artist - Title"; the first row is the playing song).
  let rowDown = -1, lastQueue = [], lastHist = [];
  // the QUEUE tab of the INFO panel jumps the same way (off: songs ahead, negative: back)
  window.__queueJump = (off) => { api.cmd('jump', off); kickPoll(1200); holdUntil = Date.now() + 2500; };
  const rowIndex = (cell) => { const m = /^\s*(\d+)\./.exec((cell.textContent || '').replace(/\u00a0/g, ' ')); return m ? Number(m[1]) - 1 : -1; };
  const blockPlaylist = (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const cell = t.closest('#playlist-window .playlist-track-titles .track-cell');
    if (cell) {
      // compare row numbers, not elements: the list is rebuilt whenever the queue changes
      if (e.type === 'mousedown') rowDown = rowIndex(cell);
      if (e.type === 'click' && rowDown >= 0 && rowDown === rowIndex(cell)) {
        const i = rowDown;
        rowDown = -1;
        // rows: [history..., playing song, queue...]; clicking above the playing song goes back, below it jumps ahead
        const h = lastHist.length, off = i - h;
        const item = off > 0 ? lastQueue[off - 1] : off < 0 ? lastHist[i] : null;
        if (off !== 0 && item && !item.hint) {
          api.cmd('jump', off); kickPoll(1200);
          holdUntil = Date.now() + 2500; // ignore the old position while the skip happens
          cell.style.opacity = '0.5'; setTimeout(() => { cell.style.opacity = ''; }, 400);
        }
      }
    }
    const hit = (t.closest(PL_BLOCKED) && !t.closest(PL_ALLOWED)) || (e.type === 'drop' && t.closest('#playlist-window'));
    if (hit) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }
  };
  // Webamp scrolls the list by a share of its whole length per wheel tick, which is far too fast for a long
  // queue. Scroll a fixed number of rows instead: one row per mouse-wheel notch (small trackpad movements add up).
  let wheelAcc = 0;
  document.addEventListener('wheel', (e) => {
    const win = e.target.closest && e.target.closest('#playlist-window');
    if (!win) return;
    const box = win.querySelector('.playlist-tracks') || win;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    try {
      const st = webamp.store.getState();
      const total = st.playlist.trackOrder.length, visible = Math.max(1, box.querySelectorAll('.playlist-track-titles .track-cell').length || 4); // rows currently shown
      const overflow = Math.max(0, total - visible);
      if (!overflow) return;
      wheelAcc += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      const rows = Math.trunc(wheelAcc / 100);
      if (!rows) return;
      wheelAcc -= rows * 100;
      const pos = st.display.playlistScrollPosition;
      const offset = Math.min(overflow, Math.floor((pos / 100) * (overflow + 1)));
      const next = Math.max(0, Math.min(overflow, offset + Math.max(-3, Math.min(3, rows))));
      webamp.store.dispatch({ type: 'SET_PLAYLIST_SCROLL_POSITION', position: ((next + 0.5) / (overflow + 1)) * 100 });
    } catch {}
  }, { capture: true, passive: false });

  ['mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'touchstart', 'dragstart', 'drop']
    .forEach((ev) => document.addEventListener(ev, blockPlaylist, true));

  // position bar -> Spotify seek
  document.addEventListener('mouseup', (e) => {
    if (!e.target.closest('#position')) return;
    setTimeout(() => {
      try { holdUntil = Date.now() + 1500; api.cmd('seek', webamp.store.getState().media.timeElapsed); } catch {}
    }, 150);
  }, true);

  // ----- Spotify -> skin (poll) -----
  let rebuilds = 0, rowSecs = 0, rowGuess = false, rowAt = 0, rowLen = -1, pendingFix = null, curId = null, busy = false, lastQSig = '', lastBuild = 0;
  const queueUrl = silentWav(5); // placeholder audio for the upcoming items (never actually heard)
  let vizBuf = new Uint8Array(0), lastStatus = 'closed';
  async function tick() {
    if (busy) return; busy = true;
    try {
      const s = await api.state();
      lastStatus = s.status;
      if (s.status !== 'playing') setSynth(false);
      document.documentElement.classList.toggle('src-youtube', s.source === 'youtube' || !!s.sc);
      document.documentElement.dataset.source = s.source || 'spotify';
      document.documentElement.classList.toggle('liked', !!s.liked);
      if (window.__albumTab) window.__albumTab.setArt(s.status === 'closed' || s.status === 'stopped' ? null : s.art || '', s.title || '', s.status === 'playing', s.album || '');
      if (window.__albumTab && s.duration > 0) window.__albumTab.setProgress(s.position / s.duration);
      if (window.__albumTab && s.status !== 'closed') window.__albumTab.setPos(s.trackNo || 0, s.trackCount || 0);
      if (window.__sleep && s.status === 'playing') window.__sleep.song(s.id || `${s.artist}|${s.title}`);
      if (window.__infoTab) window.__infoTab.setSong(s.status === 'closed' || s.status === 'stopped' ? null : s);
      const status = webamp.getMediaStatus();
      if (s.status === 'closed' || s.status === 'stopped') {
        if (window.__playlistView) window.__playlistView.setQueue([], null, []);
        if (status === 'PLAYING' && !(window.__milk && window.__milk.holding())) webamp.pause();
        return;
      }
      // capturing but hearing nothing for a long while although music plays: the capture went stale, restart it
      if (cap && s.status === 'playing' && !(s.volume >= 0 && s.volume <= 5)) {
        const a = media._analyser, d = vizBuf.length === a.frequencyBinCount ? vizBuf : (vizBuf = new Uint8Array(a.frequencyBinCount));
        a.getByteFrequencyData(d);
        let peak = 0; for (let i = 0; i < d.length; i++) if (d[i] > peak) peak = d[i];
        cap.quiet = peak === 0 ? cap.quiet + 1 : 0;
        if (cap.quiet > 40) { stopCapture(); api.capLost('no sound reached the visualizer for 30 s'); }
        else if (isMacUi && cap.quiet >= 4) cap.useSynth = true; // capture is running but silent (permission refused?): fake the beat until it restarts
      }
      setSynth(isMacUi && s.status === 'playing' && (!cap || cap.useSynth));
      if (pendingFix) {
        // Webamp starts the first row; with history above, move playback and the view to the playing song
        const st = webamp.store.getState(), order = st.playlist.trackOrder;
        if (order.length === pendingFix.len) {
          const id = order[pendingFix.h];
          if (pendingFix.h > 0 && st.playlist.currentTrack !== id) webamp.store.dispatch({ type: 'PLAY_TRACK', id });
          const overflow = Math.max(0, order.length - 4);
          const pos = pendingFix.scroll != null ? pendingFix.scroll : overflow ? Math.min(100, (pendingFix.h / overflow) * 100) : 0;
          webamp.store.dispatch({ type: 'SET_PLAYLIST_SCROLL_POSITION', position: pos });
          pendingFix = null;
          rebuilds = 0;
        } else if (++pendingFix.tries > 8) { pendingFix = null; if (++rebuilds <= 2) curId = null; } // the list never settled: build it again (twice at most)
        return;
      }
      // some sources report no length (or 0): use a placeholder so the placeholder track can still be built
      const guess = !Number.isFinite(s.duration) || s.duration <= 0;
      if (guess) s.duration = s.position > 570 ? Math.ceil((s.position + 30) / 600) * 600 : 600; // still unknown in a long mix: the stand-in grows with it
      const q = Array.isArray(s.queue) ? s.queue.slice(0, 30) : [];
      lastQueue = q;
      const hist = Array.isArray(s.history) ? s.history.slice(-30) : [];
      lastHist = hist;
      if (window.__playlistView) window.__playlistView.setQueue(hist, s, q);
      const qSig = hist.map((x) => x.id + '~' + x.title).join('|') + '||' + q.map((x) => x.id + '~' + x.title).join('|');
      // the song's name counts too: some sources keep the same id (or give none) from one song to the next
      const songKey = `${s.id}|${s.artist}|${s.title}`;
      const changed = songKey !== curId;
      // the length came in late (or the song outgrew the guess): make the stand-in track again, or it would run out in the middle of the song
      const relen = !changed && rowGuess && Math.abs(s.duration - rowSecs) > 1;
      if (changed || relen || (qSig !== lastQSig && Date.now() - lastBuild > 4000)) {
        curId = songKey; lastQSig = qSig; lastBuild = Date.now(); rowAt = hist.length; rowLen = hist.length + 1 + q.length;
        if (changed || relen) {
          rowSecs = s.duration; rowGuess = guess;
          if (silentUrl) URL.revokeObjectURL(silentUrl);
          silentUrl = silentWav(Math.max(1, Math.ceil(s.duration)));
        }
        // keep the scroll position the user chose, unless the song changed (then show the playing song at the top)
        let keepScroll = null;
        try { keepScroll = webamp.store.getState().display.playlistScrollPosition; } catch {}
        webamp.setTracksToPlay([
          ...hist.map((x) => ({ url: queueUrl, duration: x.duration || 0, metaData: { artist: x.artist || '', title: x.title || '' } })),
          { url: silentUrl, duration: s.duration, metaData: { artist: s.artist, title: s.title } },
          ...q.map((x) => ({ url: queueUrl, duration: x.duration || 0, metaData: { artist: x.artist || '', title: x.title || '' } })),
        ]);
        pendingFix = { h: hist.length, len: hist.length + 1 + q.length, tries: 0, scroll: changed ? null : keepScroll };
        return; // next tick syncs position/play state once the track has loaded
      }
      // the title and clock come from the row Webamp is on: if it slipped to another row (its silent stand-in track ran
      // out a moment early, or it started on an old row), put it back on the song that is really playing
      if (Date.now() > holdUntil) {
        const ps = webamp.store.getState().playlist, want = ps.trackOrder[rowAt];
        if (ps.trackOrder.length === rowLen && want !== undefined && ps.currentTrack !== want) { webamp.store.dispatch({ type: 'PLAY_TRACK', id: want }); return; }
      }
      followVolume(s.volume);
      followModes(s);
      const playing = s.status === 'playing';
      if (playing && status !== 'PLAYING') webamp.play();
      if (!playing && status === 'PLAYING' && !(window.__milk && window.__milk.holding())) webamp.pause();
      try {
        const elapsed = webamp.store.getState().media.timeElapsed;
        if (Date.now() > holdUntil && Math.abs(elapsed - s.position) > 2) webamp.seekToTime(s.position);
      } catch {}
    } catch (e) { console.warn(e); }
    finally { busy = false; }
  }
  // Poll quickly while music plays; slowly when paused, closed or the window is hidden (saves CPU and battery).
  const nextDelay = () => (document.hidden ? 4000 : lastStatus === 'playing' ? 750 : 1500);
  let loopTimer = null, looping = false;
  const schedule = (ms) => { clearTimeout(loopTimer); loopTimer = setTimeout(loop, ms == null ? nextDelay() : ms); };
  async function loop() {
    if (looping) return;            // the running pass schedules the next one itself
    looping = true;
    try { await tick(); } finally { looping = false; schedule(); }
  }
  kickPoll = (ms) => schedule(ms == null ? 250 : ms);   // after a button press: check soon instead of waiting
  loop();

  // The desktop widget draws its own copy of the visualizer: hand it 12 bars from the analyser once a second (read only).
  if (/Mac/i.test(navigator.platform || '')) {
    const widgetBars = new Uint8Array(media._analyser.frequencyBinCount);
    setInterval(() => {
      try {
        media._analyser.getByteFrequencyData(widgetBars);
        const per = Math.max(1, Math.floor(widgetBars.length * 0.6 / 12)), out = [];
        for (let b = 0; b < 12; b++) { let m = 0; for (let i = b * per; i < (b + 1) * per; i++) m = Math.max(m, widgetBars[i]); out.push(Math.round(m / 2.55)); }
        api.vizBars(out);
      } catch {}
    }, 1000);
  }
})();
