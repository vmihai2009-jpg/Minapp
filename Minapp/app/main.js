const { app, BrowserWindow, Menu, Tray, nativeImage, ipcMain, dialog, screen, clipboard, session, desktopCapturer, shell, globalShortcut, Notification, systemPreferences } = require('electron');
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const os = require('os');

// Mac: updates are kept in ~/Library/Application Support/Minapp/app, outside the signed player engine. macOS ties the
// permissions it gave Minapp (control Spotify, listen for the visualizer) to the engine's signature; writing an update
// into the engine and signing it again made macOS ask for them after every update. The copy inside the engine only
// starts the updated copy when there is one. ".base" names the engine copy the update was made on top of, so a freshly
// installed engine is never overruled by an older update; ".starting" is cleared once the window is up, so an update
// that cannot start is skipped the next time.
const extDir = path.join(os.homedir(), 'Library', 'Application Support', 'Minapp', 'app');
if (process.platform === 'darwin' && __dirname.includes('.app/Contents/Resources') && !global.__minappBase) {
  let go = false;
  try {
    const ver = (d) => JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).version;
    global.__minappBase = ver(__dirname);
    const mark = path.join(extDir, '.starting');
    if (fs.existsSync(path.join(extDir, 'main.js')) && fs.readFileSync(path.join(extDir, '.base'), 'utf8').trim() === global.__minappBase && ver(extDir) !== global.__minappBase) {
      if (fs.existsSync(mark)) fs.renameSync(extDir, extDir + '.broken-' + Date.now()); // it did not get as far as showing the window last time
      else { fs.writeFileSync(mark, ''); if (typeof app.setVersion === 'function') app.setVersion(ver(extDir)); global.__minappExt = mark; go = true; }
    }
  } catch { go = false; }
  if (go) { require(path.join(extDir, 'main.js')); return; }
}
const widgetBridge = require('./widget-bridge');
const appVersion = () => require('./package.json').version; // the running code's own version (on a Mac that can be the updated copy outside the engine)

// Every web request gets a time limit: a connection that hangs (sleeping laptop, captive Wi-Fi) must not leave the
// queue, cover or update checks waiting forever.
const netFetch = globalThis.fetch;
const fetch = (url, opts = {}) => netFetch(url, { signal: AbortSignal.timeout(15000), ...opts });

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
// Portable: keep settings next to the app (a "data" folder) instead of in %APPDATA% / Library.
// Inside a macOS .app bundle the app folder is not a place to keep data (it is replaced on updates), so there it
// uses ~/Library/Application Support/Minapp, which the uninstaller knows about.
const inMacBundle = isMac && (__dirname.includes('.app/Contents/Resources') || !!global.__minappExt);
try {
  const dataDir = inMacBundle ? path.join(app.getPath('appData'), 'Minapp') : path.join(path.dirname(__dirname), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.accessSync(dataDir, fs.constants.W_OK);
  app.setPath('userData', dataDir);
} catch (e) { /* fall back to the default location */ }
if (isWin) app.setAppUserModelId('Minapp.Player'); // groups the taskbar button / toasts under one identity

// The player's silent placeholder audio must not register as a media session or grab the media keys.
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,MediaSessionService');

app.setName('Minapp');

// Only one player at a time: a second launch would fight over the helper, the ports and the EQ file.
if (!app.requestSingleInstanceLock()) {
  if (global.__minappExt) { try { fs.rmSync(global.__minappExt, { force: true }); } catch {} } // leaving on purpose: the "still starting" mark must not make the next start think this update is broken
  app.quit(); process.exit(0);
}

let tray = null;
let win, ytWin = null, ytmWin = null, localWin = null, zoom = 1, lastSize = { w: 275, h: 116 };
let source = 'spotify';
let ytState = { status: 'closed' }, ytmState = { status: 'closed' };
let ytServer = null, ytPort = 0;
let localState = { status: 'closed' }, localList = [], localName = '', localMeta = { path: '' };
const isPlayerSrc = () => source === 'youtube' || source === 'ytmusic' || source === 'local'; // sources played in their own window
const playerWin = () => (source === 'local' ? localWin : source === 'ytmusic' ? ytmWin : ytWin);

// Pages are loaded from the folder this file is in. On a Mac with an update installed, this file runs from
// ~/Library/Application Support/Minapp/app while Electron's own app path still points at the engine's older copy, and a bare
// loadFile('index.html') loaded the OLD page and scripts (only main.js was new). Updates don't carry node_modules, so that
// folder gets a link to the engine's node_modules; if the link can't be made, the engine's own pages are used as before.
function pageDir() {
  if (pageDir.d) return pageDir.d;
  let d = __dirname;
  try {
    const base = app.getAppPath();
    if (path.resolve(base) !== path.resolve(__dirname) && !fs.existsSync(path.join(__dirname, 'node_modules', 'webamp'))) {
      const nm = path.join(base, 'node_modules');
      if (fs.existsSync(path.join(nm, 'webamp'))) {
        try { fs.rmSync(path.join(__dirname, 'node_modules'), { recursive: true, force: true }); } catch {}
        fs.symlinkSync(nm, path.join(__dirname, 'node_modules'), 'dir');
      }
      if (!fs.existsSync(path.join(__dirname, 'node_modules', 'webamp'))) d = base;
    }
  } catch (e) { d = app.getAppPath(); try { log('page folder fallback: ' + e.message); } catch {} }
  pageDir.d = d;
  return d;
}
const pagePath = (f) => path.join(pageDir(), f);
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
// Settings are read from disk once and kept in memory (menus and polls ask for them constantly); writes go to a
// temporary file first and are then renamed into place, so a crash or power loss mid-write cannot corrupt them.
let cfgCache = null;
const readCfg = () => {
  if (!cfgCache) {
    try { cfgCache = JSON.parse(fs.readFileSync(cfgPath(), 'utf8')) || {}; }
    catch { cfgCache = {}; try { if (fs.existsSync(cfgPath())) fs.copyFileSync(cfgPath(), cfgPath() + '.broken'); } catch {} }
  }
  return cfgCache;
};
// was there a settings file when Minapp started? (asked later by What's new, after this run may already have saved some)
const hadCfg = Object.keys(readCfg()).some((k) => k !== 'lastVersion');
const writeCfg = (p) => {
  cfgCache = { ...readCfg(), ...p };
  try {
    const tmp = cfgPath() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cfgCache));
    fs.renameSync(tmp, cfgPath());
  } catch (e) { log('could not save settings: ' + e.message); }
};

// ---------- logging ----------
const bridgeLogPath = () => path.join(app.getPath('userData'), 'bridge.log');
function log(msg) {
  try {
    const p = bridgeLogPath();
    try { if (fs.statSync(p).size > 400 * 1024) fs.renameSync(p, p + '.old'); } catch {}
    fs.appendFileSync(p, `${new Date().toISOString()} [app] ${msg}\n`);
  } catch {}
}
process.on('uncaughtException', (e) => log('uncaught: ' + ((e && e.stack) || e)));
process.on('unhandledRejection', (e) => log('unhandled rejection: ' + ((e && e.stack) || e)));

// ---------- Spotify bridge (AppleScript) ----------
const osa = (script) => new Promise((res) =>
  execFile('osascript', ['-e', script], { timeout: 3000 }, (err, out) => res(err ? null : out.trim())));

const STATE_SCRIPT = `
if application "Spotify" is running then
  tell application "Spotify"
    set s to player state as string
    if s is "stopped" then return "stopped"
    set t to current track
    set art to ""
    try
      set art to artwork url of t
    end try
    set alb to ""
    try
      set alb to album of t
    end try
    return s & "|||" & (name of t) & "|||" & (artist of t) & "|||" & (duration of t) & "|||" & player position & "|||" & sound volume & "|||" & (id of t) & "|||" & shuffling & "|||" & repeating & "|||" & art & "|||" & alb
  end tell
else
  return "closed"
end if`;

async function macState() { // null = no answer (which is not the same as Spotify being closed)
  const out = await osa(STATE_SCRIPT);
  if (out === null) return null;
  if (!out || out === 'closed' || out === 'stopped') return { status: out || 'closed' };
  const [status, title, artist, dur, pos, vol, id, shuf, rep, art, album] = out.split('|||');
  const num = (x) => parseFloat(String(x).replace(',', '.')) || 0;
  const st = { status, title, artist, id, duration: num(dur) / 1000, position: num(pos), volume: num(vol) };
  if (album && album.trim()) st.album = album.trim();
  if (SPOT_IMG.test((art || '').trim())) st.art = art.trim(); // the Spotify app tells us the cover itself, no login needed
  if (shuf === 'true' || shuf === 'false') st.shuffle = shuf === 'true';
  if (rep === 'true' || rep === 'false') st.repeat = rep === 'true';
  return st;
}

const CMDS = { play: 'play', pause: 'pause', playpause: 'playpause', next: 'next track', previous: 'previous track' };
async function macCmd(cmd, arg) {
  let action;
  if (cmd === 'volume') action = `set sound volume to ${Math.max(0, Math.min(100, Math.round(Number(arg) || 0)))}`;
  else if (cmd === 'seek') action = `set player position to ${Number(arg) || 0}`;
  else if (cmd === 'shuffle') action = `set shuffling to ${arg ? 'true' : 'false'}`;
  else if (cmd === 'repeat') action = `set repeating to ${arg ? 'true' : 'false'}`;
  else if (cmd === 'back') { // "previous" only restarts a song that has played a few seconds: rewind first so it really goes back
    await osa('if application "Spotify" is running then tell application "Spotify" to set player position to 0');
    action = 'previous track';
  }
  else action = CMDS[cmd];
  if (!action) return;
  await osa(`if application "Spotify" is running then tell application "Spotify" to ${action}`);
}


// ---------- Spotify bridge (Windows: PowerShell helper) ----------
let psProc = null, psReady = null, psInfo = null, psSeq = 0, psBuf = '';
let psFails = 0, psFailUntil = 0, psTimeouts = 0, psLongCalls = 0;
const psPending = new Map();
function psStart() {
  log('starting helper');
  psInfo = null;
  let resolveReady;
  const startedAt = Date.now();
  psReady = new Promise((r) => { resolveReady = r; });
  const proc = spawn('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'smtc.ps1')],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, MINAPP_STOP: psStopFile } });
  psProc = proc;
  psBuf = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (d) => {
    psBuf += d;
    let i;
    while ((i = psBuf.indexOf('\n')) >= 0) {
      const line = psBuf.slice(0, i).trim();
      psBuf = psBuf.slice(i + 1);
      const sp = line.indexOf(' ');
      if (sp < 0) continue;
      const id = line.slice(0, sp), rest = line.slice(sp + 1);
      if (id === 'ready') {
        try { psInfo = JSON.parse(rest); } catch { psInfo = {}; }
        psFails = 0;
        log('helper ready: ' + rest);
        resolveReady(true);
      } else {
        const w = psPending.get(id);
        if (w) { psPending.delete(id); w(rest); }
      }
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (d) => log('helper stderr: ' + String(d).trim().slice(0, 500)));
  const gone = (why) => {
    log('helper ' + why);
    if (psProc === proc) {
      psProc = null;
      // died right after starting (blocked PowerShell, policy...): back off instead of respawning every poll
      if (Date.now() - startedAt < 10000) { psFails++; psFailUntil = Date.now() + Math.min(60000, 2000 * 2 ** psFails); }
    }
    resolveReady(false);
    for (const [id, w] of psPending) { psPending.delete(id); w(''); }
  };
  proc.on('error', (e) => gone('failed to start: ' + e.message));
  proc.on('exit', (code) => gone('exited with code ' + code));
}
async function psCall(line, timeoutMs = 8000) {
  if (updating) return ''; // the update replaces the helper's files: keep it stopped until Minapp restarts
  if (!psProc) {
    if (Date.now() < psFailUntil) return '';
    psStart();
  }
  const ok = await Promise.race([psReady, new Promise((r) => setTimeout(() => r(false), 40000))]);
  if (!ok || !psProc) return '';
  const id = String(++psSeq);
  const proc = psProc;
  const long = timeoutMs > 8000;
  if (long) psLongCalls++;
  return new Promise((res) => {
    const t = setTimeout(() => {
      psPending.delete(id); res('');
      if (long) psLongCalls--;
      // a helper that stops answering is restarted rather than left hanging forever (but a helper busy with a
      // long job, such as a jump over many songs, is not unresponsive: the polls queued behind it just wait)
      if (!psLongCalls && ++psTimeouts >= 3) { psTimeouts = 0; log('helper unresponsive, restarting'); try { proc.kill(); } catch {} }
    }, timeoutMs);
    psPending.set(id, (r) => { clearTimeout(t); psTimeouts = 0; if (long) psLongCalls--; res(r); });
    try { proc.stdin.write(`${id} ${line}\n`); } catch { clearTimeout(t); psPending.delete(id); res(''); }
  });
}
// While it jumps over songs the helper keeps Spotify silent and gives the volume back at the end. Stopping it halfway left
// Spotify muted: ask it to end the jump first (it looks for this file between songs), and wait for its answer
const psStopFile = path.join(os.tmpdir(), 'minapp-stop-' + process.pid);
let psSkip = null, quitReady = false;
async function endJump() {
  if (!psSkip) return;
  try { fs.writeFileSync(psStopFile, ''); } catch {}
  await Promise.race([psSkip, new Promise((r) => setTimeout(r, 12000))]);
  try { fs.rmSync(psStopFile, { force: true }); } catch {}
}
app.on('before-quit', (e) => {
  if (psSkip && !quitReady) {
    e.preventDefault();
    try { if (win && !win.isDestroyed()) win.hide(); } catch {}
    endJump().then(() => { quitReady = true; app.quit(); });
    return;
  }
  try { psProc && psProc.kill(); } catch {}
});

async function winState() {
  const raw = await psCall('state');
  try { return JSON.parse(raw); } catch { return null; } // no answer
}
async function winCmd(cmd, arg) {
  // Spotify's own volume, through the Windows per-app volume (Core Audio). Quietly ignored if unavailable.
  if (cmd === 'volume') return void (await psCall('vol ' + Math.max(0, Math.min(100, Math.round(Number(arg) || 0)))));
  if (cmd === 'seek') return void (await psCall('seek ' + (Number(arg) || 0)));
  if (cmd === 'shuffle' || cmd === 'repeat') return void (await psCall(`${cmd} ${arg ? 1 : 0}`));
  if (['play', 'pause', 'playpause', 'next', 'previous'].includes(cmd)) await psCall('cmd ' + cmd);
}

async function checkSpotify() {
  if (!isWin) return dialog.showMessageBox(win, { message: 'Only needed on Windows.' });
  const raw = await psCall('state');
  let how = 'helper did not start';
  if (psInfo) how = psInfo.smtc ? 'Windows media controls' : 'Spotify window title + media keys (media controls unavailable)';
  let seen = 'nothing', vol = 'unknown';
  try {
    const s = JSON.parse(raw);
    seen = s.status + (s.title ? ` — ${s.artist ? s.artist + ' - ' : ''}${s.title}` : '');
    if (typeof s.volume === 'number' && s.volume >= 0) vol = Math.round(s.volume) + '%';
  } catch {}
  const apo = apoDir();
  dialog.showMessageBox(win, {
    type: 'info', message: 'Spotify connection check',
    detail: `Connected through: ${how}\nSpotify currently reports: ${seen}\nSpotify volume control: ${vol === 'unknown' ? 'not available (start a song first)' : 'works (' + vol + ')'}\n` +
      `Spotify queue: ${readCfg().spotRefresh ? (spotifyQueue.err ? 'connected, but ' + spotifyQueue.err : spotifyQueue.items.length + ' upcoming songs read') : 'not connected (menu > Connect Spotify queue)'}\n`+
      `Equalizer APO (system EQ): ${apo ? 'found at ' + apo : 'not installed'}\n\n` +
      `If this says "closed", open the Spotify desktop app and start a song, then check again.\nA log is kept at:\n${bridgeLogPath()}`,
  });
}


// SKIN_FAKE=1 pretends Spotify is playing, so the UI can be tried and tested without it
const fake = { i: 0, t0: Date.now(), names: ['Intro', 'Skyline', 'Night Drive', 'Echoes', 'Parallel', 'Afterglow', 'Static', 'Harbor'] };
async function fakeState() {
  const dur = 200, pos = ((Date.now() - fake.t0) / 1000) % dur;
  const at = (k) => fake.names[((fake.i + k) % fake.names.length + fake.names.length) % fake.names.length];
  if (!fake.seeded) { fake.seeded = 1; history = [-2, -1].map((k) => ({ id: 'fh' + k, title: at(k), artist: 'Test Artist', duration: dur })); }
  spotifyQueue = { err: '', items: [1, 2, 3, 4, 5, 6, 7].map((k) => ({ id: 'f' + (fake.i + k), title: at(k), artist: 'Test Artist', duration: dur })) };
  return { status: 'playing', title: at(0), artist: 'Test Artist', id: 'f' + fake.i, duration: dur, position: pos, volume: 60, shuffle: false, repeat: false };
}
async function fakeCmd(cmd) { if (cmd === 'next') fake.i++; if (cmd === 'previous') fake.i--; log('fake cmd ' + cmd); }
const spotifyState = process.env.SKIN_FAKE ? fakeState : isWin ? winState : macState;
const spotifyCmd = process.env.SKIN_FAKE ? fakeCmd : isWin ? winCmd : macCmd;

// one entry point for every control: skin buttons, taskbar buttons, hotkeys
let jumping = false, queueHoldUntil = 0;
// right after a skip Spotify's Web API still reports the old queue for a few seconds: keep our own view, then re-read it
function holdQueue() { queueHoldUntil = Date.now() + 3500; setTimeout(refreshSpotifyQueue, 3600); }
async function doCmd(cmd, arg) {
  if (source === 'youtube' && cmd === 'download') return downloadCurrentYouTube();
  if (source === 'youtube') { if (ytWin) ytWin.webContents.send('yt:cmd', cmd, arg); return; }
  if (source === 'ytmusic') { if (ytmWin && cmd !== 'download') ytmWin.webContents.send('ytm:cmd', cmd, arg); return; }
  if (source === 'local' && scNow && cmd === 'download') return downloadSoundCloud();
  if (source === 'local') { if (localWin) localWin.webContents.send('local:cmd', cmd, arg); return; }
  if (cmd === 'jump') { // click on an upcoming title: Spotify's desktop app has no "play this one", so skip ahead to it
    const n = Math.max(-30, Math.min(40, Math.round(Number(arg) || 0))); // negative = back through the history
    if (!n || jumping) return;
    jumping = true;
    try {
      log(`jump ${n}: ` + (n > 0 ? spotifyQueue.items.slice(0, n) : history.slice(n)).map((x) => x.title).join(' > '));
      let done = Math.abs(n);
      if (isWin && !process.env.SKIN_FAKE) {
        // the helper skips one song at a time and waits for each to register; it reports how many really happened
        psSkip = psCall('skip ' + n, 45000);
        const raw = await psSkip.finally(() => { psSkip = null; });
        try { done = Number(JSON.parse(raw).skipped); } catch { done = 0; }
        if (!Number.isFinite(done)) done = 0;
        if (done < Math.abs(n)) log(`jump: only ${done} of ${Math.abs(n)} skips registered`);
      } else {
        for (let i = 0; i < Math.abs(n); i++) { await spotifyCmd(n > 0 ? 'next' : isMac ? 'back' : 'previous'); if (i < Math.abs(n) - 1) await new Promise((r) => setTimeout(r, 280)); }
      }
      // the list itself is updated when the new song shows up in the state (see trackHistory)
    } finally { jumping = false; holdQueue(); }
    return;
  }
  if (cmd === 'shuffle' || cmd === 'repeat') return setSpotMode(cmd, !!arg);
  const r = await spotifyCmd(cmd, arg);
  if (cmd === 'previous') holdQueue();
  return r;
}
// Shuffle / repeat on Spotify. The desktop app is asked first (AppleScript on the Mac, the media controls on Windows),
// but on Windows Spotify often ignores that and keeps reporting "off". So when Spotify is connected, its Web API is
// told too, and the button then keeps what the Web API confirmed until the app itself reports a change.
const spotMode = {}; // shuffle / repeat -> { want, was } while our value overrides the app's report
async function setSpotMode(cmd, on) {
  try { await spotifyCmd(cmd, on); } catch (e) { log(cmd + ' via the app failed: ' + e.message); }
  if (process.env.SKIN_FAKE) { spotMode[cmd] = { want: on, was: false }; return; }
  try {
    if (!readCfg().spotRefresh) return;
    const tok = await spotAccessToken();
    if (!tok) return;
    const q = cmd === 'shuffle' ? `shuffle?state=${on}` : `repeat?state=${on ? 'context' : 'off'}`;
    const r = await fetch('https://api.spotify.com/v1/me/player/' + q, { method: 'PUT', headers: { Authorization: 'Bearer ' + tok } });
    if (r.ok) spotMode[cmd] = { want: on, was: null };
    else log(`${cmd} via Spotify's Web API: HTTP ${r.status}`);
  } catch (e) { log(cmd + ' via the Web API failed: ' + e.message); }
}
// where the song sits on its album (track 3 of 10): the cassette and the record turn over halfway through.
// Windows' media controls report it; otherwise Spotify's Web API is asked once per song, when Spotify is connected.
const posCache = new Map();
function albumPos(st) {
  if (st.trackNo > 0 && st.trackCount > 0) return;
  const tid = trackIdOf(st.id) || (spotCur && st.title && spotCur.title === norm(st.title) ? spotCur.id : null);
  if (!tid || !readCfg().spotRefresh) return;
  const p = posCache.get(tid);
  if (p) { if (p.no) { st.trackNo = p.no; st.trackCount = p.of; } return; }
  posCache.set(tid, {});
  if (posCache.size > 500) posCache.delete(posCache.keys().next().value);
  spotAccessToken().then((tok) => tok && spotApi('/tracks/' + tid, tok)).then((t) => {
    if (t && t.album) posCache.set(tid, { no: t.track_number || 0, of: t.album.total_tracks || 0 });
  }).catch(() => {});
}
function applySpotMode(st) {
  for (const k of ['shuffle', 'repeat']) {
    const m = spotMode[k]; if (!m) continue;
    if (m.was === null) m.was = st[k]; // what the app said right after our change
    if (st[k] === m.want || (typeof st[k] === 'boolean' && st[k] !== m.was)) delete spotMode[k]; // the app caught up, or was changed there
    else st[k] = m.want;
  }
}


// ---------- Pin (always on top) ----------
let pinned = false;
// Widget mode ('small' = clock + visualizer, 'large' = clock + queue) always floats above other apps.
let widget = 'off';
function applyOnTop() {
  if (!win || win.isDestroyed()) return;
  if (pinned || (widget !== 'off' && readCfg().widgetTop !== false)) win.setAlwaysOnTop(true, 'screen-saver'); else win.setAlwaysOnTop(false);
}
function setWidget(mode, tell) {
  widget = mode === 'small' || mode === 'large' ? mode : 'off';
  writeCfg({ widget });
  applyOnTop();
  if (tell && win) win.webContents.send('widget:mode', widget);
  buildMenu();
}
ipcMain.handle('widget:get', () => widget);
ipcMain.on('widget:set', (_e, m) => setWidget(m, false));
function setPinned(v) {
  pinned = !!v;
  if (win) {
    applyOnTop();
    win.webContents.send('pin:state', pinned);
  }
  writeCfg({ onTop: pinned });
  buildMenu();
}
ipcMain.handle('pin:toggle', () => { setPinned(!pinned); return pinned; });
ipcMain.handle('pin:get', () => pinned);


// ---------- Equalizer + visualizer ----------
// Spotify (Windows): Equalizer APO, a free system-wide equalizer. The skin's sliders write its config file live,
//   so there is no re-routing, no extra delay and no risk of feedback.
// Spotify fallback (experimental): capture all system sound, mute the output, play it back through the EQ.
// YouTube: the player window's own sound is captured and run through Webamp's EQ.
// Visualizer: a capture that only listens (never mutes) feeds Webamp's analyser, so the bars and Milkdrop move.
const EQ_HZ = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000];
const dbOf = (v) => (Number(v) / 100) * 24 - 12;
let eqOn = false, eqPref = 'apo', eqState = null;
let vizOn = true, capMode = null, vizFailed = false, vizFailedAt = 0;

function apoDir() {
  if (!isWin) return null;
  const roots = [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], 'C:\\Program Files'].filter(Boolean);
  for (const r of roots) {
    const d = path.join(r, 'EqualizerAPO', 'config');
    if (fs.existsSync(path.join(d, 'config.txt'))) return d;
  }
  return null;
}
const APO_FILE = 'minapp_eq.txt';
const APO_LEGACY = 'spotifyskin_eq.txt'; // from the first versions: its include line is removed when found
const apoActive = () => eqOn && !isPlayerSrc() && eqPref === 'apo';

function apoEnsureInclude() {
  const d = apoDir();
  if (!d) return { ok: false, err: 'Equalizer APO was not found.' };
  try {
    const cfg = path.join(d, 'config.txt');
    const txt = fs.readFileSync(cfg, 'utf8');
    const legacy = new RegExp('^[ \\t]*Include:[ \\t]*' + APO_LEGACY.replace('.', '\\.') + '[ \\t]*\\r?\\n?', 'mi');
    if (legacy.test(txt)) { try { fs.copyFileSync(cfg, cfg + '.minapp.bak'); fs.writeFileSync(cfg, txt.replace(legacy, '')); } catch {} }
    if (!new RegExp('^\\s*Include:\\s*' + APO_FILE.replace('.', '\\.'), 'mi').test(txt)) {
      try { fs.copyFileSync(cfg, cfg + '.minapp.bak'); } catch {}
      fs.appendFileSync(cfg, `\r\nInclude: ${APO_FILE}\r\n`);
    }
    if (!fs.existsSync(path.join(d, APO_FILE))) fs.writeFileSync(path.join(d, APO_FILE), '');
    return { ok: true };
  } catch (e) { return { ok: false, err: (e && e.message) || String(e) }; }
}
let apoLast = null;
function apoText() {
  if (!apoActive() || !eqState || eqState.on === false) return '# Minapp: equalizer off\r\nPreamp: 0 dB\r\n';
  const s = eqState.sliders || {};
  const bands = EQ_HZ.map((hz) => dbOf(s[hz] == null ? 50 : s[hz]));
  const pre = dbOf(s.preamp == null ? 50 : s.preamp);
  // headroom: never let the boost push the signal past full scale
  const lift = Math.max(0, ...bands.map((b) => b + pre));
  const lines = ['# Written by Minapp. Edit the sliders in the skin, not this file.', `Preamp: ${(pre - lift).toFixed(1)} dB`];
  bands.forEach((g, i) => {
    const type = i === 0 ? 'LSC' : i === EQ_HZ.length - 1 ? 'HSC' : 'PK';
    lines.push(`Filter: ON ${type} Fc ${EQ_HZ[i]} Hz Gain ${g.toFixed(1)} dB Q ${i === 0 || i === EQ_HZ.length - 1 ? '0.7' : '1.4'}`);
  });
  return lines.join('\r\n') + '\r\n';
}
let apoErrShown = false;
function writeApo(force) {
  const d = apoDir();
  if (!d) return;
  const text = apoText();
  if (!force && text === apoLast) return;
  try { fs.writeFileSync(path.join(d, APO_FILE), text); apoLast = text; }
  catch (e) {
    log('could not write Equalizer APO file: ' + e.message);
    if (!apoErrShown && eqOn) {
      apoErrShown = true;
      dialog.showMessageBox(win, { type: 'warning', message: 'Could not update Equalizer APO', detail: `${e.message}\n\nGive your user write access to:\n${d}\nor run Minapp once as administrator.` });
    }
  }
}
// leave the system sound as we found it
app.on('before-quit', () => { eqOn = false; writeApo(true); });

let apoTimer = null, eqSeen = false;
ipcMain.on('eq:state', (_e, s) => {
  const wasOn = eqState ? eqState.on !== false : true;
  eqState = s;
  clearTimeout(apoTimer);
  apoTimer = setTimeout(() => { if (apoActive()) writeApo(); }, 60); // slider drags send many updates
  // pressing ON in the skin's EQ window turns the real equalizer on too, when that needs no setup questions
  if (eqSeen && !wasOn && s.on !== false && !eqOn && (isPlayerSrc() || (isWin && eqPref === 'apo' && apoDir() && apoEnsureInclude().ok))) { eqOn = true; applyAudio(); }
  eqSeen = true;
});
ipcMain.handle('cap:prepare', (_e, m) => true);
ipcMain.on('eq:message', (_e, text) => {
  eqOn = false; writeCfg({ eq: false }); buildMenu();
  dialog.showMessageBox(win, { type: 'warning', message: 'Equalizer sound switched off', detail: String(text) });
});

function installCaptureHandler() {
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const m = capMode;
    try {
      if (m && m.src === 'youtube' && playerWin()) {
        const frame = playerWin().webContents.mainFrame;
        callback({ video: frame, audio: frame, enableLocalEcho: m.kind === 'viz' });
      } else if (m && m.src === 'system' && (isWin || isMac)) { // macOS 13+ also offers system audio; it asks for Screen Recording / audio permission once
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        if (!sources.length) throw new Error('no screen source (permission not granted)');
        callback({ video: sources[0], audio: m.kind === 'eq' ? 'loopbackWithMute' : 'loopback' });
      } else {
        try { callback({}); } catch {}
      }
    } catch (e) {
      log('capture handler failed: ' + ((e && e.message) || String(e)) + (isMac ? ' (on a Mac, allow Minapp under System Settings > Privacy & Security > Screen & System Audio Recording; the visualizer uses a generic beat until then)' : ''));
      try { callback({}); } catch { /* Electron throws when no stream is given; the capture request is rejected either way */ }
    }
  });
}


// ---------- Milkdrop settings, the output window and the audio input ----------
// The settings live in config.json under "milk". The renderer owns the panel and the visuals; this side stores the
// settings, lists the screens, and creates the visuals output window (a pop-up of the player window, so the visuals can
// read the same audio analyser; see milkdrop-live.js).
let visualsWin = null, pendingOut = { display: 'auto', full: true };
ipcMain.handle('milk:get', () => milkCfg());
ipcMain.handle('milk:set', (_e, patch) => {
  const before = milkCfg();
  const clean = {};
  for (const k of Object.keys(MILK_DEF)) if (patch && patch[k] !== undefined) clean[k] = patch[k];
  const next = { ...before, ...clean };
  writeCfg({ milk: next });
  if (['category', 'dvd', 'dvdStyle', 'dvdSize', 'mihai'].some((k) => before[k] !== next[k])) { try { buildMenu(); } catch {} }
  if (before.input !== next.input || before.device !== next.device) { capRetries = 0; vizFailed = false; if (next.input === 'system') capExplicit = true; applyAudio(); }
  return next;
});
function screensList() {
  const prim = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({ id: d.id, n: i + 1, w: d.size.width, h: d.size.height, primary: d.id === prim }));
}
ipcMain.handle('milk:displays', () => screensList());
// VJ loops for the RAVE look set: video clips in <Minapp data>/vj-loops (Beeple's free Creative Commons loops, or any clips)
const loopsDir = () => path.join(app.getPath('userData'), 'vj-loops');
ipcMain.handle('milk:loops', () => {
  try {
    fs.mkdirSync(loopsDir(), { recursive: true });
    const { pathToFileURL } = require('url');
    const found = [];
    const walk = (dir, depth) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory() && depth < 2) walk(f, depth + 1); else if (/\.(mp4|mov|m4v|webm)$/i.test(e.name) && !e.name.startsWith('.')) found.push({ name: e.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').toUpperCase(), url: pathToFileURL(f).href }); } };
    walk(loopsDir(), 0);
    return found.sort((a, b) => a.name.localeCompare(b.name));
  } catch (e) { log('loops list failed: ' + e.message); return []; }
});
// the three chickens, cut out of Mihai's "Dream" clips, that come with Minapp, for Milkdrop > Mihai (app/mihai)
ipcMain.handle('milk:mihai', () => {
  try {
    const { pathToFileURL } = require('url');
    const dir = path.join(__dirname, 'mihai');
    const url = (n) => pathToFileURL(path.join(dir, n)).href; // each chicken is two drawings, -a and -b
    return fs.readdirSync(dir).filter((n) => /-a\.webp$/i.test(n) && !n.startsWith('.')).sort().map((n) => ({ a: url(n), b: url(n.replace(/-a\.webp$/i, '-b.webp')) }));
  } catch (e) { log('mihai clips list failed: ' + e.message); return []; }
});
ipcMain.on('milk:loops-open', () => { try { fs.mkdirSync(loopsDir(), { recursive: true }); shell.openPath(loopsDir()); } catch {} });
function pickDisplay(want) {
  const all = screen.getAllDisplays();
  const hit = all.find((d) => d.id === want);
  if (hit) return hit;
  // auto: a screen other than the one the player is on (a projector or second monitor), else the player's own
  const here = win && !win.isDestroyed() ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay();
  return all.find((d) => d.id !== here.id) || here;
}
ipcMain.handle('milk:out-prepare', (_e, p) => { pendingOut = { display: p && p.display, full: !(p && p.full === false) }; return true; });
function visualsFull(on) {
  if (!visualsWin || visualsWin.isDestroyed()) return;
  try { if (isMac) visualsWin.setSimpleFullScreen(on); else visualsWin.setFullScreen(on); } catch (e) { log('visuals fullscreen failed: ' + e.message); }
}
ipcMain.on('milk:out-full', () => {
  if (!visualsWin || visualsWin.isDestroyed()) return;
  const on = isMac ? visualsWin.isSimpleFullScreen() : visualsWin.isFullScreen();
  visualsFull(!on);
});
ipcMain.on('milk:out-close', () => { if (visualsWin && !visualsWin.isDestroyed()) visualsWin.close(); });
// Windows and Chromium slow a window down while it is hidden or covered; the visuals at a gig must never be
ipcMain.on('milk:throttle', (_e, on) => { try { if (win && !win.isDestroyed()) win.webContents.setBackgroundThrottling(!on); } catch {} });
ipcMain.handle('milk:mic', async () => {
  if (!isMac) return true;
  try { return await systemPreferences.askForMediaAccess('microphone'); } catch { return false; }
});
function milkWindowOpenOptions() {
  const d = pickDisplay(pendingOut.display), b = d.bounds;
  const base = { title: 'Minapp visuals', backgroundColor: '#000000', transparent: false, hasShadow: false, autoHideMenuBar: true, show: true,
    icon: path.join(__dirname, isWin ? 'icon.ico' : 'icon.png'), webPreferences: { backgroundThrottling: false, contextIsolation: true } };
  if (pendingOut.full) return { ...base, x: b.x, y: b.y, width: b.width, height: b.height, frame: false, resizable: false };
  return { ...base, x: b.x + Math.round((b.width - 960) / 2), y: b.y + Math.round((b.height - 540) / 2), width: 960, height: 540, frame: true, resizable: true };
}
function milkSend(cmd) { if (win && !win.isDestroyed()) win.webContents.send('milk:cmd', cmd); }

async function runCapture(mode) {
  if (!win || win.isDestroyed()) return null;
  capMode = mode;
  // executeJavaScript(..., true) counts as a user gesture, which getDisplayMedia needs
  return win.webContents.executeJavaScript(`window.__audioApply ? window.__audioApply(${JSON.stringify(mode)}) : 'not ready'`, true);
}

// Milkdrop settings (menu > Milkdrop settings): what the visuals listen to. 'auto' follows the music source as before;
// 'system' always listens to everything the computer plays (Rekordbox or any other app); 'device' listens to one audio
// input (a mixer, a controller's input, a virtual cable such as BlackHole or VB-Cable).
const MILK_DEF = { input: 'auto', device: '', deviceName: '', sens: 1, cycleSec: 30, order: 'random', blendSec: 2.7, hardCut: false, pool: 'all', category: 'xp', dvd: false, dvdStyle: 'pixel', dvdSize: 'medium', mihai: false, fps: 60, quality: 1, names: true, display: 'auto', full: true, live: true, loved: [], banned: [] };
const milkCfg = () => ({ ...MILK_DEF, ...(readCfg().milk || {}) });
// Mac: listening to the system sound needs "Screen & System Audio Recording". Asking macOS for it pops up a system dialog
// every time Minapp tries without the permission, so Minapp only tries when it is already granted, or once when the person
// has just asked for it (turned the visualizer on or picked "system sound" in Milkdrop settings). Otherwise the visualizer
// uses its generic beat, and the menu says how to allow it.
let capExplicit = false;
function macCaptureStatus() { try { return systemPreferences.getMediaAccessStatus('screen'); } catch { return 'unknown'; } }
function macCaptureAllowed() {
  if (macCaptureStatus() === 'granted') return true;
  if (capExplicit && !readCfg().macCapAsked) { capExplicit = false; writeCfg({ macCapAsked: true }); return true; }
  capExplicit = false;
  return false;
}
function desiredMode() {
  const mc = milkCfg();
  const dev = mc.input === 'device' && mc.device ? mc.device : '';
  const src = dev ? 'device' : mc.input === 'system' ? 'system' : isPlayerSrc() ? 'youtube' : 'system';
  const playerSrc = isPlayerSrc() ? 'youtube' : 'system';
  if (vizFailed && dev && Date.now() - vizFailedAt > 20000) vizFailed = false; // a unplugged input is tried again every 20 s
  let mode = null;
  if (eqOn && (playerSrc === 'youtube' || eqPref === 'capture')) mode = { kind: 'eq', src: playerSrc };
  else if (vizOn && !vizFailed) mode = dev ? { kind: 'viz', src, device: dev } : { kind: 'viz', src };
  if (mode && mode.src === 'youtube' && !playerWin()) mode = null;
  if (mode && mode.src === 'system' && isMac && !macCaptureAllowed()) mode = null; // never ask macOS for permission at start-up
  if (mode && mode.src === 'system' && !isWin && !(isMac && mode.kind === 'viz')) mode = null; // on a Mac only the listen-only visualizer capture, never the mute-and-replay equalizer
  return mode;
}

// The listening capture can stop by itself (audio device switched, sleep/wake, a failed start).
// Every few seconds: if it should be running and is not, or it has been hearing only silence while music plays, restart it.
let capRetries = 0, capBusy = false;
async function capWatchdog() {
  if (!win || win.isDestroyed() || capBusy) return;
  const want = desiredMode();
  if (!want) { capRetries = 0; return; }
  let cur = null;
  try { cur = await win.webContents.executeJavaScript('window.__audioState ? window.__audioState() : null'); } catch { return; }
  if (cur === want.kind) { capRetries = 0; return; }
  if (capRetries >= 6 && !want.device) return; // give up for now (an audio input keeps being tried) (retried again after a source change or restart)
  capRetries++;
  log(`audio capture is ${cur || 'off'}, expected ${want.kind}: restarting (attempt ${capRetries})`);
  capBusy = true; vizFailed = false;
  try { await applyAudio(); } finally { capBusy = false; }
}
ipcMain.on('cap:lost', (_e, why) => { log('audio capture lost: ' + why); capRetries = Math.max(0, capRetries - 1); setTimeout(capWatchdog, 500); });

async function applyAudio() {
  if (!win || win.isDestroyed()) return;
  writeApo();
  let mode = desiredMode();
  try { await runCapture(mode); }
  catch (e) {
    const why = String((e && e.message) || e);
    log('audio capture failed (' + (mode && mode.kind) + '): ' + (e && e.message ? why : JSON.stringify(e) || why));
    if (mode && mode.kind === 'eq') {
      eqOn = false;
      dialog.showMessageBox(win, { type: 'warning', message: 'Could not start the equalizer sound', detail: why });
    } else { vizFailed = true; vizFailedAt = Date.now(); } // the visualizer is a nicety: stay quiet, retry only after a restart (an audio input: every 20 s)
    capMode = null;
  }
  writeCfg({ eq: eqOn, eqPref });
  buildMenu();
}

async function toggleEq() {
  if (eqOn) { eqOn = false; return applyAudio(); }
  if (isPlayerSrc()) { eqOn = true; return applyAudio(); }
  if (!isWin) {
    dialog.showMessageBox(win, { message: 'Equalizer sound for Spotify is only built for Windows.', detail: 'It works for the YouTube source on any system.' });
    return buildMenu();
  }
  if (apoDir()) {
    const r = apoEnsureInclude();
    if (!r.ok) {
      dialog.showMessageBox(win, { type: 'warning', message: 'Could not hook into Equalizer APO', detail: `${r.err}\n\nAdd this line to the end of Equalizer APO's config.txt yourself (or run Minapp as administrator once):\nInclude: ${APO_FILE}` });
      return buildMenu();
    }
    eqPref = 'apo'; eqOn = true;
    const first = !readCfg().apoTold;
    await applyAudio();
    if (first) {
      writeCfg({ apoTold: true });
      dialog.showMessageBox(win, { type: 'info', message: 'Equalizer is live',
        detail: 'The skin\'s EQ sliders now shape everything you hear in Spotify through Equalizer APO.\n\nIf you hear no change, open "Configurator" from the Equalizer APO start-menu folder and make sure your speakers/headphones are ticked under Playback devices, then restart Spotify once.' });
    }
    return;
  }
  const r = await dialog.showMessageBox(win, {
    type: 'info', buttons: ['Get Equalizer APO (recommended)', 'Try experimental capture', 'Cancel'], defaultId: 0, cancelId: 2,
    message: 'Windows needs a helper to equalize Spotify',
    detail: 'Windows does not let one app change another app\'s sound. The reliable fix is Equalizer APO, a free, tiny system equalizer that this skin then controls with its sliders:\n\n' +
      '1. Install it (opens the download page), tick your speakers/headphones in its Configurator, and restart Spotify.\n2. Choose Equalizer Sound again.\n\n' +
      'Or try the experimental capture mode: it records everything the PC plays, silences the normal output and replays it through the EQ. It can go silent or squeal on some setups.',
  });
  if (r.response === 0) { shell.openExternal('https://sourceforge.net/projects/equalizerapo/'); return buildMenu(); }
  if (r.response === 1) { eqPref = 'capture'; eqOn = true; return applyAudio(); }
  buildMenu();
}


// ---------- Now playing: title, tray tooltip, taskbar buttons, toasts ----------
function glyph(kind) {
  const N = 16, buf = Buffer.alloc(N * N * 4);
  const tri = (x, y, x0, x1) => x >= x0 && x <= x1 && Math.abs(y + 0.5 - 8) <= 6 * (x1 + 1 - x) / (x1 + 1 - x0);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let on = false;
    if (kind === 'play') on = tri(x, y, 4, 13);
    else if (kind === 'pause') on = y >= 2 && y <= 13 && ((x >= 3 && x <= 6) || (x >= 9 && x <= 12));
    else if (kind === 'next') on = tri(x, y, 2, 10) || (y >= 2 && y <= 13 && x >= 11 && x <= 13);
    else if (kind === 'prev') on = tri(N - 1 - x, y, 2, 10) || (y >= 2 && y <= 13 && x >= 2 && x <= 4);
    if (on) { const o = (y * N + x) * 4; buf[o] = buf[o + 1] = buf[o + 2] = buf[o + 3] = 255; }
  }
  return nativeImage.createFromBitmap(buf, { width: N, height: N });
}
let thumbIcons = null, thumbPlaying = null;
function updateThumbar(playing) {
  if (!isWin || !win || win.isDestroyed()) return;
  if (playing === thumbPlaying) return;
  thumbPlaying = playing;
  try {
    thumbIcons = thumbIcons || { prev: glyph('prev'), play: glyph('play'), pause: glyph('pause'), next: glyph('next') };
    win.setThumbarButtons([
      { tooltip: 'Previous', icon: thumbIcons.prev, click: () => doCmd('previous') },
      { tooltip: playing ? 'Pause' : 'Play', icon: playing ? thumbIcons.pause : thumbIcons.play, click: () => doCmd('playpause') },
      { tooltip: 'Next', icon: thumbIcons.next, click: () => doCmd('next') },
    ]);
  } catch (e) { log('taskbar buttons failed: ' + e.message); }
}
let lastNowId = null, lastTitle = '';
function onNowPlaying(st) {
  const playing = st.status === 'playing';
  const label = st.title ? `${st.artist ? st.artist + ' - ' : ''}${st.title}` : '';
  try {
    const title = label || 'Minapp';
    if (title !== lastTitle) {
      lastTitle = title;
      if (win && !win.isDestroyed()) win.setTitle(title);
      if (tray) tray.setToolTip((label ? label + '\n' : '') + 'Minapp');
    }
  } catch {}
  updateThumbar(playing);
  widgetBridge.publish(st);
  const id = st.id || null;
  if (id && id !== lastNowId && st.title) {
    lastNowId = id;
    if (readCfg().toasts && Notification.isSupported() && !(win && win.isVisible() && win.isFocused())) {
      try { new Notification({ title: st.title, body: st.artist || '', silent: true }).show(); } catch {}
    }
  }
}


// ---------- Queue (read-only view in the playlist window) ----------
// YouTube: the player knows the playlist order; titles come from YouTube's public oEmbed endpoint.
const ytTitles = new Map();
let ytFetching = false;
async function fetchYtTitles(ids) {
  if (ytFetching) return;
  ytFetching = true;
  try {
    const todo = ids.filter((id) => !ytTitles.has(id));
    for (let i = 0; i < todo.length; i += 6) { // a few at a time: much quicker than one by one
      await Promise.all(todo.slice(i, i + 6).map(async (id) => {
        try {
          const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id));
          if (r.ok) { const j = await r.json(); ytTitles.set(id, { title: j.title || id, artist: j.author_name || '' }); }
          else ytTitles.set(id, { title: '(unavailable)', artist: '' });
        } catch {}
      }));
    }
  } finally { ytFetching = false; }
}
function ytHistory() {
  const ids = ytState.playlist || [], idx = typeof ytState.index === 'number' ? ytState.index : -1;
  if (!ids.length || idx <= 0) return [];
  const past = ids.slice(Math.max(0, idx - 30), idx);
  const missing = past.filter((id) => !ytTitles.has(id));
  if (missing.length) fetchYtTitles(missing);
  return past.map((id) => { const t = ytTitles.get(id); return { id: 'h' + id, title: t ? t.title : 'Loading…', artist: t ? t.artist : '', duration: 0 }; });
}
function ytQueue() {
  const ids = ytState.playlist || [], idx = typeof ytState.index === 'number' ? ytState.index : -1;
  if (!ids.length || idx < 0) return [];
  const upcoming = ids.slice(idx + 1, idx + 31);
  const missing = upcoming.filter((id) => !ytTitles.has(id));
  if (missing.length) fetchYtTitles(missing);
  return upcoming.map((id) => {
    const t = ytTitles.get(id);
    return { id, title: t ? t.title : 'Loading…', artist: t ? t.artist : '', duration: 0 };
  });
}

// Spotify: the desktop app exposes no queue, so this uses Spotify's Web API (one-time login, PKCE, no secret).
const SPOT_PORT = 8898;
const SPOT_REDIRECT = `http://127.0.0.1:${SPOT_PORT}/callback`;
const SPOT_SCOPE = 'user-read-playback-state user-read-currently-playing user-modify-playback-state playlist-read-private playlist-read-collaborative playlist-modify-private playlist-modify-public user-library-read user-library-modify';
let spotAccess = null, spotExpires = 0, spotBackoffUntil = 0, spotQueueBusy = false, spotLastId = null;
let spotifyQueue = { items: [], err: '' };
let spotCur = null; // { title, id } of the song the Web API reports (Windows media controls give no Spotify id)
let spotArt = null; // album picture of the song Spotify reports as playing
const SPOT_IMG = /^https:\/\/([\w-]+\.)*(scdn\.co|spotifycdn\.com)\//;
const artCache = new Map();
const thumbTries = new Map();
const thumbCache = new Map(); // 'thumb:artist|title' -> data URL from Windows' media controls
// Windows: Spotify hands its cover to the Windows media controls; the helper reads it once per song
function winThumb(st) {
  const k = 'thumb:' + (st.artist || '') + '|' + st.title;
  if (thumbCache.has(k)) return thumbCache.get(k) ? k : '';
  thumbCache.set(k, '');
  psCall('thumb', 8000).then((raw) => {
    let j = {}; try { j = JSON.parse(raw); } catch {}
    if (j.data && /^image\/[\w.+-]+$/.test(j.type || 'image/jpeg')) thumbCache.set(k, 'data:' + (j.type || 'image/jpeg') + ';base64,' + j.data);
    else { // Spotify may add the picture a moment later: ask again a few times
      log('cover from media controls: ' + (j.err || 'none'));
      const n = (thumbTries.get(k) || 0) + 1; thumbTries.set(k, n);
      if (n < 4) setTimeout(() => thumbCache.delete(k), 4000);
    }
  });
  if (thumbCache.size > 30) { const old = thumbCache.keys().next().value; thumbCache.delete(old); thumbTries.delete(old); }
  return '';
}
const oembedCache = new Map(); // spotify track id -> cover url ('' = none found) // url -> data URL
let lastSongTitle = '';
let history = [], prevSong = null; // songs already played, oldest first, so the playlist can scroll back
const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function spotToken(form) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(j.error_description || j.error || ('HTTP ' + r.status)); if (j.error === 'invalid_grant') e.auth = true; throw e; }
  spotAccess = j.access_token;
  spotExpires = Date.now() + (Number(j.expires_in) - 60) * 1000;
  if (j.refresh_token) writeCfg({ spotRefresh: j.refresh_token });
  if (j.scope) writeCfg({ spotScope: j.scope }); // remembers what the login allows (playlists need more than the queue did)
}
let spotRenew = null;
async function spotAccessToken() {
  if (spotAccess && Date.now() < spotExpires) return spotAccess;
  const cfg = readCfg();
  if (!cfg.spotRefresh || !cfg.spotClientId) return null;
  // one renewal at a time, shared by everyone who asks: Spotify may replace the refresh token, and a second request with the old one is refused
  if (!spotRenew) spotRenew = spotToken({ grant_type: 'refresh_token', refresh_token: cfg.spotRefresh, client_id: cfg.spotClientId }).finally(() => { spotRenew = null; });
  await spotRenew;
  return spotAccess;
}
async function refreshSpotifyQueue() {
  if (spotQueueBusy || Date.now() < spotBackoffUntil || Date.now() < queueHoldUntil || !readCfg().spotRefresh) return;
  spotQueueBusy = true;
  try {
    const tok = await spotAccessToken();
    if (!tok) return;
    const r = await fetch('https://api.spotify.com/v1/me/player/queue', { headers: { Authorization: 'Bearer ' + tok } });
    if (r.status === 401) { spotAccess = null; return; }
    if (r.status === 429) { spotBackoffUntil = Date.now() + (Number(r.headers.get('retry-after')) || 10) * 1000; return; }
    if (r.status === 204) { spotifyQueue = { items: [], err: '' }; return; }
    if (!r.ok) { spotifyQueue = { items: spotifyQueue.items, err: 'HTTP ' + r.status }; log('queue request failed: HTTP ' + r.status); return; }
    const j = await r.json();
    // Spotify's API can lag behind the app: if it still thinks another song is playing, its queue is stale, so retry shortly
    const cp = j.currently_playing && j.currently_playing.name;
    const imgs = (j.currently_playing && j.currently_playing.album && j.currently_playing.album.images) || [];
    const pick = imgs.filter((i) => i.width >= 64).pop() || imgs[imgs.length - 1]; // smallest picture that is still 64 px or more
    spotArt = cp && pick ? { title: norm(cp), url: pick.url } : null;
    spotCur = cp && j.currently_playing.id ? { title: norm(cp), id: j.currently_playing.id, album: (j.currently_playing.album && j.currently_playing.album.name) || '' } : spotCur;
    if (cp && lastSongTitle && norm(cp) !== norm(lastSongTitle)) { spotBackoffUntil = Date.now() + 1500; setTimeout(refreshSpotifyQueue, 1600); return; }
    const items = (j.queue || []).slice(0, 30).map((t) => ({
      id: t.id || t.uri, title: t.name || '',
      artist: t.artists ? t.artists.map((a) => a.name).join(', ') : ((t.show && t.show.name) || ''),
      duration: (t.duration_ms || 0) / 1000,
    }));
    spotifyQueue = { items, err: '' };
    log('queue: ' + items.slice(0, 4).map((x) => x.title).join(' | ') + (items.length > 4 ? ` (+${items.length - 4})` : ''));
  } catch (e) {
    spotifyQueue = { items: spotifyQueue.items, err: String((e && e.message) || e) };
    log('queue error: ' + spotifyQueue.err);
  } finally { spotQueueBusy = false; }
}

async function connectSpotifyQueue() {
  let clientId = readCfg().spotClientId;
  if (!clientId) {
    const r = await dialog.showMessageBox(win, {
      type: 'info', buttons: ['Open Spotify dashboard', 'I have my Client ID', 'Cancel'], defaultId: 0, cancelId: 2,
      message: 'One-time setup for the Spotify queue',
      detail: '1. On the dashboard, log in and choose Create app (any name).\n' +
              `2. Redirect URI: ${SPOT_REDIRECT}\n` +
              '3. Tick "Web API", save, then copy the Client ID.\n\n' +
              'Spotify requires the app owner to have Premium for new apps. Then choose "I have my Client ID".',
    });
    if (r.response === 2) return;
    if (r.response === 0) { shell.openExternal('https://developer.spotify.com/dashboard'); return; }
    const id = await askText({ title: 'Spotify Client ID', label: 'Paste the Client ID of your Spotify app:', placeholder: '32 letters and numbers', button: 'Connect' });
    if (!id) return;
    if (!/^[0-9a-f]{20,40}$/i.test(id.trim())) {
      dialog.showMessageBox(win, { type: 'warning', message: "That doesn't look like a Client ID", detail: 'It is a 32-character code shown on your app page in the Spotify dashboard.' });
      return;
    }
    clientId = id.trim();
    writeCfg({ spotClientId: clientId });
  }
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(12));
  const code = await new Promise((resolve) => {
    let timer = null;
    const srv = http.createServer((req, resp) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/callback') { resp.writeHead(404); resp.end(); return; }
      const good = u.searchParams.get('state') === state && u.searchParams.get('code');
      resp.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      resp.end(good ? 'Connected. You can close this tab and go back to the player.' : 'Something went wrong. Close this tab and try again.');
      clearTimeout(timer); srv.close(); resolve(good ? u.searchParams.get('code') : null);
    });
    srv.on('error', (e) => {
      clearTimeout(timer);
      dialog.showMessageBox(win, { type: 'warning', message: 'Could not start the login', detail: `Port ${SPOT_PORT} is unavailable (${e.code || e.message}). Close whatever uses it and try again.` });
      resolve(null);
    });
    srv.listen(SPOT_PORT, '127.0.0.1', () => {
      timer = setTimeout(() => { srv.close(); resolve(null); }, 180000);
      shell.openExternal('https://accounts.spotify.com/authorize?' + new URLSearchParams({
        response_type: 'code', client_id: clientId, redirect_uri: SPOT_REDIRECT,
        scope: SPOT_SCOPE,
        code_challenge_method: 'S256', code_challenge: challenge, state,
      }).toString());
    });
  });
  if (!code) return;
  try {
    await spotToken({ grant_type: 'authorization_code', code, redirect_uri: SPOT_REDIRECT, client_id: clientId, code_verifier: verifier });
  } catch (e) {
    dialog.showMessageBox(win, { type: 'warning', message: 'Spotify login failed', detail: String((e && e.message) || e) });
    return;
  }
  await refreshSpotifyQueue();
  buildMenu();
  dialog.showMessageBox(win, {
    message: 'Spotify connected',
    detail: spotifyQueue.err ? `Connected, but Spotify answered: ${spotifyQueue.err}` : 'Open the playlist (PL) window to see what is coming up, and press its LIST button to pick one of your Spotify playlists.',
  });
}
function disconnectSpotifyQueue() {
  writeCfg({ spotRefresh: null, spotClientId: null, spotScope: null });
  spotLists = null;
  spotAccess = null; spotifyQueue = { items: [], err: '' };
  buildMenu();
}

// ---------- Spotify playlist picker (LIST button of the playlist window) ----------
// Spotify's Web API lists playlists but not the folders you may have made in the desktop app, so the picker groups
// them as "Liked Songs", "My playlists" and "Saved from others".
let spotLists = null; // { at, data }
// a Spotify pass lasts an hour, and a long copy takes longer: every call uses the current one, renewed when it ran out
const spotFresh = async (tok) => (await spotAccessToken().catch((e) => { if (e.auth) throw e; return null; })) || tok;
async function spotApi(path, tok) {
  const get = (t) => fetch('https://api.spotify.com/v1' + path, { headers: { Authorization: 'Bearer ' + t } });
  tok = await spotFresh(tok);
  let r = await get(tok);
  if (r.status === 401) { if (spotAccess === tok) spotAccess = null; const t = await spotFresh(''); if (t && t !== tok) r = await get(t); }
  const fail = (m, more) => Object.assign(new Error(m), { status: r.status, ...more });
  if (r.status === 429) throw fail('Spotify is busy, try again in a moment', { retryAfter: Number(r.headers.get('retry-after')) || 2 });
  if (r.status === 401 || r.status === 403) throw fail('HTTP ' + r.status, { auth: true });
  if (!r.ok) throw fail('Spotify answered HTTP ' + r.status);
  return r.json();
}
// the same, but patient: waits as long as Spotify asks (up to 30 s) and tries again after a network error. Gives up by throwing
async function spotRead(path, tok) {
  for (let k = 0; ; k++) {
    try { return await spotApi(path, tok); }
    catch (e) {
      const passing = !e.status || e.status === 429 || e.status >= 500, ms = e.retryAfter ? e.retryAfter * 1000 : 800 * (k + 1);
      if (!passing || k >= 3 || ms > 30000) throw e;
      await new Promise((r) => setTimeout(r, ms));
    }
  }
}
// every song of a playlist (or 'liked'), all pages. An error on any page is thrown: a list is never silently cut short
async function spotPages(id, tok) {
  const out = [];
  let p = id === 'liked' ? '/me/tracks?limit=50' : `/playlists/${id}/items?limit=50`;
  for (let k = 0; p; k++) {
    let j;
    try { j = await spotRead(p, tok); }
    catch (e) { if (k || id === 'liked' || !e.status || e.status === 429 || e.status >= 500) throw e; j = await spotRead(`/playlists/${id}/tracks?limit=50`, tok); } // the older address
    for (const x of j.items || []) { const t = x && (x.item || x.track); if (t) out.push(t); }
    const next = j.next ? j.next.replace('https://api.spotify.com/v1', '') : null;
    p = next === p ? null : next;
  }
  return out;
}
async function getSpotifyPlaylists(force) {
  const cfg = readCfg();
  if (!cfg.spotRefresh || !cfg.spotClientId) return { status: 'login' };
  if (!String(cfg.spotScope || '').includes('playlist-read-private')) return { status: 'rescope' }; // connected before playlists existed
  if (!force && spotLists && Date.now() - spotLists.at < 60000) return spotLists.data;
  try {
    const tok = await spotAccessToken();
    if (!tok) return { status: 'login' };
    const me = await spotApi('/me', tok);
    const items = [];
    let path = '/me/playlists?limit=50';
    for (let page = 0; path && page < 20; page++) { // up to 1000 playlists
      const j = await spotApi(path, tok);
      for (const p of j.items || []) {
        if (!p || !p.id) continue;
        const n = p.items && p.items.total != null ? p.items.total : (p.tracks && p.tracks.total);
        items.push({ id: p.id, name: p.name || '(no name)', tracks: typeof n === 'number' ? n : null, mine: !!(p.owner && p.owner.id === me.id) });
      }
      path = j.next ? j.next.replace('https://api.spotify.com/v1', '') : null;
    }
    // playlists Spotify made (Daily Mix, Discover Weekly...) are left out of this list by Spotify for apps like this one:
    // the ones pasted as a link are added (see spotify:addlink)
    for (const l of readCfg().spotLinks || []) if (!items.some((p) => p.id === l.id)) items.push({ id: l.id, name: l.name, tracks: null, mine: false, link: true });
    const data = { status: 'ok', userId: me.id, items };
    spotLists = { at: Date.now(), data };
    log('playlists: ' + items.length);
    return data;
  } catch (e) {
    log('playlists error: ' + ((e && e.message) || e));
    if (e && e.auth) { spotAccess = null; return { status: 'rescope' }; }
    return { status: 'error', message: String((e && e.message) || e) };
  }
}
// uri: a playlist, album, artist or single song. ctx (songs only): the album or playlist it is played from, so the
// music carries on with the next song afterwards (and because Spotify is more willing to start a song that way)
let spotCtxNow = '';
async function playSpotifyContext(uri, ctx) {
  if (!/^spotify:((playlist|album|track|artist):[A-Za-z0-9]+|user:[^:\s]+:collection)$/.test(uri)) return { ok: false, message: 'Unknown playlist' };
  const isTrack = uri.includes(':track:');
  if (!isTrack || !/^spotify:((playlist|album|artist):[A-Za-z0-9]+|user:[^:\s"]+:collection)$/.test(String(ctx || ''))) ctx = ''; // collection: Liked songs
  const bodies = isTrack ? [...(ctx ? [{ context_uri: ctx, offset: { uri } }] : []), { uris: [uri] }] : [{ context_uri: uri }];
  const ctxNow = isTrack ? ctx : uri; spotCtxNow = /^spotify:(playlist|user:)/.test(ctxNow) ? ctxNow : ''; // remembered for "Export current playlist"
  if (source !== 'spotify') await setSource('spotify');
  // Spotify's Web API starts the music without touching the Spotify window, so it goes first wherever Spotify is connected
  const viaApi = async () => {
    try {
      const tok = await spotAccessToken();
      if (!tok) return false;
      const put = (body, dev) => fetch('https://api.spotify.com/v1/me/player/play' + (dev ? '?device_id=' + encodeURIComponent(dev) : ''), {
        method: 'PUT', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      let dev = '';
      for (const body of bodies) {
        let r = await put(body, dev);
        if (r.status === 404 && !dev) { // Spotify has no "active" device: name this computer's Spotify app as the one to play on
          const d = await spotApi('/me/player/devices', tok).catch(() => null);
          const found = d && ((d.devices || []).find((x) => x.type === 'Computer') || (d.devices || [])[0]);
          if (found) { dev = found.id; r = await put(body, dev); }
        }
        if (r.status === 204 || r.status === 200) { holdQueue(); return true; }
        log('play ' + uri + ': HTTP ' + r.status);
      }
    } catch (e) { log('play playlist error: ' + ((e && e.message) || e)); }
    return false;
  };
  const mac = isMac && !process.env.SKIN_FAKE;
  if (mac) {
    // "launch" starts Spotify without bringing it to the front ("activate" did, and covered the player)
    await osa('if application "Spotify" is not running then tell application "Spotify" to launch');
    for (let i = 0; i < 20 && (await osa('if application "Spotify" is running then return "yes"')) !== 'yes'; i++) await new Promise((r) => setTimeout(r, 500));
  }
  if (await viaApi()) return { ok: true };
  if (mac) {
    // not connected (or Spotify said no): the desktop app plays it straight from its address. This way can make the
    // Spotify window come forward, so Minapp is put back on top afterwards
    if ((await osa(`tell application "Spotify" to play track "${uri}"` + (ctx ? ` in context "${ctx}"` : ''))) !== null) { holdQueue(); keepFront(); return { ok: true }; }
    execFile('open', ['-g', uri], () => {}); // last resort, opened behind the other windows
  } else shell.openExternal(uri); // last resort: Spotify opens the playlist, one press of its play button starts it
  keepFront();
  return { ok: true, opened: true };
}
// Spotify tends to jump in front when it is told to play something: put Minapp back on top once it has
function keepFront() {
  for (const ms of [400, 1200, 2500]) setTimeout(() => { try { if (win && !win.isDestroyed() && win.isVisible()) { if (isMac) app.focus({ steal: true }); win.moveTop(); } } catch {} }, ms);
}
ipcMain.handle('spotlists:get', (_e, force) => getSpotifyPlaylists(!!force));
// ---------- copy a playlist between Spotify and YouTube ----------
let copying = false, copyStop = false;
async function spotSend(method, p, tok, body) {
  tok = await spotFresh(tok);
  const r = await fetch('https://api.spotify.com/v1' + p, { method, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 401 || r.status === 403) { const e = new Error('Spotify did not allow it (HTTP ' + r.status + ')'); e.auth = true; throw e; }
  if (!r.ok) throw new Error('Spotify answered HTTP ' + r.status);
  return r.status === 204 ? {} : r.json().catch(() => ({}));
}
async function copyBar(on) {
  copying = on; downloading = on; copyStop = false; buildMenu();
  if (win && !win.isDestroyed()) { win.webContents.send('download:state', on); if (!on) win.webContents.send('download:progress', null); }
}
const copyNote = (i, n, title) => { if (win && !win.isDestroyed()) win.webContents.send('download:progress', { phase: 'downloading', i, n, title, pct: 100 }); };
async function spotPlaylistTracks(id, tok) { // [{ title, artist }] of a playlist, or of Liked songs
  return (await spotPages(id, tok)).filter((t) => t.name).map((t) => ({ title: t.name, artist: (t.artists || []).map((a) => a.name).join(', '), id: t.id || '', uri: t.uri || '', ms: t.duration_ms || 0, isrc: (t.external_ids && t.external_ids.isrc) || '' }));
}
// Find the best YouTube video for a song: several search lines, every result scored on artist, title and length.
// Resolves { id, level: 'sure'|'maybe'|'none', got (what was picked), why } ; throws only if every search failed
async function findOnYouTube(t) {
  let best = null, failedAll = true, lastErr = null;
  for (const q of matcher.queries(t).slice(0, 3)) {
    let cands = [];
    for (let attempt = 0; attempt < 2 && !cands.length; attempt++) {
      try {
        cands = await ytQuickSearch(q);
        if (!cands.length) cands = await Promise.race([library.ytEntries('ytsearch8:' + q).catch(() => []), new Promise((r) => setTimeout(() => r([]), 20000))]);
        failedAll = false;
      } catch (e) { lastErr = e; }
      if (!cands.length) await new Promise((r) => setTimeout(r, 600));
    }
    const r = matcher.pick({ artist: t.artist, title: t.title, ms: t.ms }, cands.map((c) => ({ artist: c.channel, title: c.title, ms: c.ms || 0, id: c.id })));
    if (r.best && (!best || r.score > best.score)) best = r;
    if (r.level === 'sure') break;
  }
  if (!best && failedAll && lastErr) throw lastErr;
  if (!best || best.level === 'none') return { id: '', level: 'none' };
  return { id: best.best.id, level: best.level, got: (best.best.artist ? best.best.artist + ' - ' : '') + best.best.title, why: best.why.join(', ') };
}
async function copyToYouTube(id, name, from) {
  const tok = from !== 'soundcloud' && readCfg().spotRefresh ? await spotAccessToken() : null;
  if (from !== 'soundcloud' && !tok) return dialog.showMessageBox(win, { message: 'Connect Spotify first', detail: 'Open the SPOTIFY folder in the playlist panel and click Connect.' });
  await copyBar(true);
  const failed = [], uncertain = [];
  try {
    copyNote(0, 0, 'Reading ' + name + '...');
    const tracks = from === 'soundcloud' ? (await scTracksCached(id)).map((t) => ({ title: t.title, artist: t.artist, ms: t.ms || 0 })) : await spotPlaylistTracks(id, tok);
    if (tracks.length > 190 && ytApi.canWrite()) { // each song saved on the account costs 50 of the 10,000 "units" Google gives per day
      const r = await dialog.showMessageBox(win, { message: `"${name}" has ${tracks.length} songs`, detail: 'Google lets Minapp save about 190 songs a day to a YouTube account, so the playlist on your account will stop there. The copy inside Minapp gets every song that is found, and plays the same.', buttons: ['Copy', 'Cancel'], defaultId: 0, cancelId: 1 });
      if (r.response !== 0) return;
    }
    const ids = [];
    for (let i = 0; i < tracks.length && !copyStop; i++) {
      const t = tracks[i], nm = (t.artist ? t.artist + ' - ' : '') + t.title;
      copyNote(i + 1, tracks.length, 'Finding on YouTube: ' + t.title);
      let f = { id: '' }, why = 'No close match on YouTube (only other songs came up)';
      try { f = await findOnYouTube(t); } catch (e) { why = 'YouTube search failed: ' + e.message; }
      if (f.id && !ids.includes(f.id)) { ids.push(f.id); if (f.level === 'maybe') uncertain.push({ name: nm, reason: 'used "' + f.got + '"' + (f.why ? ' (' + f.why + ')' : '') }); }
      else if (!f.id) failed.push({ name: nm, reason: why });
    }
    if (!ids.length) { await reportDialog({ message: copyStop ? 'Stopped.' : 'Nothing found on YouTube', failed, uncertain, logName: 'copy-to-youtube-' + name, what: 'found' }); return; }
    const lists = (readCfg().ytLists || []).filter((x) => x.name !== name);
    writeCfg({ ytLists: [{ name, ids }, ...lists].slice(0, 30) });
    let extra = 'It is under YOUTUBE in the playlist panel.';
    if (ytApi.canWrite() && !copyStop) {
      copyNote(0, ids.length, 'Saving to your YouTube account...');
      const r = await ytApi.makePlaylist(name, ids, (i, n) => copyNote(i, n, 'Saving to your YouTube account')).catch((e) => ({ added: 0, lost: ids.length, quota: /quota/i.test(e.message), stopped: e.message }));
      extra = r.quota ? `YouTube's daily limit was reached after ${r.added} songs; the playlist on your account has those, the one in Minapp has all of them.` : r.lost ? `The private playlist on your YouTube account got ${r.added} of ${ids.length} songs${r.stopped ? ' (YouTube stopped answering: ' + r.stopped + ')' : ''}; the one in Minapp has all of them.` : 'It is also on your YouTube account, as a private playlist.';
      if (r.quota) failed.push(...ids.slice(r.added).map((v) => ({ name: 'YouTube video ' + v, reason: 'Not saved to your YouTube account: daily limit reached (it is in the Minapp copy)' })));
    } else if (ytApi.signedIn()) extra += ' To also save copies on your YouTube account, sign out and in again once (YouTube account menu) so Minapp may create playlists there.';
    const r = await reportDialog({ message: `Made "${name}" on YouTube with ${ids.length} of ${tracks.length} songs`, detail: extra, failed, uncertain, logName: 'copy-to-youtube-' + name, what: 'found', buttons: ['Play it', 'OK'] });
    if (r === 'Play it') { writeCfg({ yt: { ids, list: null, v: null, name } }); await setSource('youtube'); }
  } catch (e) {
    dialog.showMessageBox(win, { type: 'error', message: 'Could not copy the playlist', detail: String((e && e.message) || e) });
  } finally { await copyBar(false); }
}
// The closest Spotify track for a song or a video { title, artist or channel, ms }: { best (what matcher.find gives, or null), searched (false = Spotify never answered) }
// Throws { auth } when the sign-in is refused and { limit } when Spotify wants a longer pause than is worth waiting for
async function searchSpotify(v, tok) {
  let searched = false;
  const best = await matcher.find(v, async (q) => {
    let j;
    try { j = await spotRead('/search?type=track&limit=10&q=' + encodeURIComponent(q), tok); }
    catch (e) {
      if (e.auth) throw e;
      if (e.status === 429) throw Object.assign(new Error('Spotify allows no more searches for now'), { limit: true, retryAfter: e.retryAfter || 0 });
      log('spotify search: ' + e.message);
      return [];
    }
    searched = true;
    return ((j.tracks && j.tracks.items) || []).filter(Boolean).map((x) => ({ artist: (x.artists || []).map((a) => a.name).join(', '), title: x.name, ms: x.duration_ms || 0, uri: x.uri }));
  });
  return { best: best.best ? best : null, searched };
}
// the songs of a YouTube-side list: [{ id, title, channel }]
async function ytVids(kind, id) {
  const cfg = readCfg();
  let vids;
  if (kind === 'youtube') { const ids = await ytApi.videoIds(id); vids = await ytApi.titles(ids); }
  else if (kind === 'ytlink') { const t = cfg.yt || {}; vids = await library.ytEntries(t.list ? 'https://www.youtube.com/playlist?list=' + t.list : 'https://www.youtube.com/watch?v=' + t.v); }
  else if (kind === 'ytsaved') { const l = (cfg.ytLists || []).find((x) => x.name === id); vids = l && ytApi.signedIn() ? await ytApi.titles(l.ids) : []; }
  return vids || [];
}
async function copyToSpotify(kind, id, name) {
  const cfg = readCfg();
  if (!cfg.spotRefresh || !String(cfg.spotScope || '').includes('playlist-modify')) {
    const r = await dialog.showMessageBox(win, { message: 'Spotify needs to be connected again', detail: 'Once, so Minapp may create playlists on your account. A browser page asks you to approve it.', buttons: ['Connect Spotify', 'Cancel'], defaultId: 0, cancelId: 1 });
    if (r.response === 0) await connectSpotifyQueue();
    return;
  }
  await copyBar(true);
  const failed = [], uncertain = [];
  try {
    copyNote(0, 0, 'Reading ' + name + '...');
    const vids = kind === 'soundcloud' ? (await scTracksCached(id)).map((t) => ({ title: t.title, channel: t.artist, ms: t.ms || 0 })) : await ytVids(kind, id);
    const tok = await spotAccessToken();
    const uris = [];
    let twice = 0, limit = ''; // the same song under two videos; Spotify's limit
    for (let i = 0; i < vids.length && !copyStop; i++) {
      const c = matcher.wanted(vids[i]), nm = (c.artist ? c.artist + ' - ' : '') + c.title;
      if (/^\[?(private|deleted) video\]?$/i.test(String(vids[i].title).trim())) { failed.push({ name: 'Video ' + (i + 1), reason: 'Private or deleted on YouTube' }); continue; }
      copyNote(i + 1, vids.length, 'Finding on Spotify: ' + c.title);
      let got;
      try { got = await searchSpotify(vids[i], tok); }
      catch (e) {
        if (!e.limit) throw e;
        const h = e.retryAfter / 3600;
        limit = `Spotify allows no more searches for now${e.retryAfter ? ` (try again in about ${h >= 1 ? Math.ceil(h) + ' hour' + (h > 1 ? 's' : '') : Math.max(1, Math.ceil(e.retryAfter / 60)) + ' min'})` : ''}, so ${vids.length - i} songs were not looked up. `;
        for (const v of vids.slice(i)) { const w = matcher.wanted(v); failed.push({ name: (w.artist ? w.artist + ' - ' : '') + w.title, reason: 'Not looked up: Spotify\'s search limit was reached' }); }
        break;
      }
      const { best, searched } = got;
      if (best && best.level !== 'none') {
        if (uris.includes(best.best.uri)) twice++; else uris.push(best.best.uri);
        if (best.level === 'maybe') uncertain.push({ name: nm, reason: 'used "' + best.best.artist + ' - ' + best.best.title + '"' + (best.why.length ? ' (' + best.why.join(', ') + ')' : '') });
      } else failed.push({ name: nm, reason: searched ? 'No close match on Spotify' + (best ? ' (closest: "' + best.best.artist + ' - ' + best.best.title + '")' : '') : 'Spotify search failed' });
    }
    log(`copy to spotify: ${vids.length} songs, ${uris.length} found, ${uncertain.length} less sure, ${failed.length} not found`);
    if (!uris.length) { await reportDialog({ message: copyStop ? 'Stopped.' : 'Nothing found on Spotify', detail: limit, failed, uncertain, logName: 'copy-to-spotify-' + name, what: 'found' }); return; }
    let pl;
    try { pl = await spotSend('POST', '/me/playlists', tok, { name, public: false, description: 'Made by Minapp' }); }
    catch { const me = await spotApi('/me', tok); pl = await spotSend('POST', `/users/${encodeURIComponent(me.id)}/playlists`, tok, { name, public: false, description: 'Made by Minapp' }); }
    for (let i = 0; i < uris.length; i += 100) {
      const chunk = uris.slice(i, i + 100);
      try { await spotSend('POST', `/playlists/${pl.id}/items`, tok, { uris: chunk }); } catch { await spotSend('POST', `/playlists/${pl.id}/tracks`, tok, { uris: chunk }); }
    }
    spotLists = null;
    const r = await reportDialog({ message: `Made "${name}" on Spotify with ${uris.length} of ${vids.length} songs`, detail: limit + 'It is a private playlist on your account, and under SPOTIFY in the playlist panel.' + (twice ? ` ${twice} video${twice === 1 ? ' is a song' : 's are songs'} already in it, so ${twice === 1 ? 'it was' : 'they were'} added once.` : ''), failed, uncertain, logName: 'copy-to-spotify-' + name, what: 'found', buttons: ['Play it', 'OK'] });
    if (r === 'Play it') await playSpotifyContext('spotify:playlist:' + pl.id);
  } catch (e) {
    if (e && e.auth) writeCfg({ spotScope: null });
    dialog.showMessageBox(win, { type: 'error', message: 'Could not copy the playlist', detail: String((e && e.message) || e) });
  } finally { await copyBar(false); }
}

// ---------- Experimental (personal use): sort a Spotify playlist by tempo, key or energy ----------
// Spotify's own "audio features" are closed to newer apps, so when it refuses, the open ReccoBeats service (looked up by Spotify id) is asked.
const EXP_CODE = '1234';
async function audioFeatures(ids, tok) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 40) {
    const part = ids.slice(i, i + 40);
    let got = null;
    try { const j = await spotApi('/audio-features?ids=' + part.join(','), tok); got = (j.audio_features || []).filter(Boolean).map((f) => ({ id: f.id, tempo: f.tempo, key: f.key, mode: f.mode, energy: f.energy, dance: f.danceability })); }
    catch { /* refused: use the other service */ }
    if (!got || !got.length) {
      try {
        const r = await fetch('https://api.reccobeats.com/v1/audio-features?ids=' + part.join(','), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
        if (r.ok) { const j = await r.json(); got = (j.content || []).map((f) => ({ id: (String(f.href || '').match(/track\/(\w{22})/) || [])[1], tempo: f.tempo, key: f.key, mode: f.mode, energy: f.energy, dance: f.danceability })).filter((f) => f.id); }
      } catch (e) { log('audio features: ' + e.message); }
    }
    (got || []).forEach((f) => out.set(f.id, f));
  }
  return out;
}
// Camelot wheel number (1-12) for a key: what DJs sort by so that neighbouring songs mix well
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1], CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
const camelot = (f) => (f.key >= 0 ? (f.mode ? CAMELOT_MAJOR : CAMELOT_MINOR)[f.key] : 99);
async function spotSortedCopy(id, name) {
  const cfg = readCfg();
  if (!cfg.spotRefresh || !String(cfg.spotScope || '').includes('playlist-modify')) { await dialog.showMessageBox(win, { message: 'Spotify needs to be connected (with playlist permission)', detail: 'Copy any playlist to Spotify once, or use Spotify > Connect, and approve in the browser.' }); return; }
  const modes = [['bpm', 'Tempo (BPM), slow to fast'], ['bpmdesc', 'Tempo (BPM), fast to slow'], ['key', 'Key (DJ wheel), then tempo'], ['energy', 'Energy, calm to intense'], ['dance', 'Danceability']];
  const r = await dialog.showMessageBox(win, { type: 'question', message: `Sort "${name}" by:`, detail: 'This makes a new private playlist on your Spotify with the same songs in the new order. The original is not changed.', buttons: [...modes.map((m) => m[1]), 'Cancel'], cancelId: modes.length });
  const mode = (modes[r.response] || [])[0];
  if (!mode) return;
  await copyBar(true);
  const failed = [];
  try {
    copyNote(0, 0, 'Reading ' + name + '...');
    const tok = await spotAccessToken();
    const tracks = (await spotPlaylistTracks(id, tok)).filter((t) => t.id && t.uri);
    copyNote(0, tracks.length, 'Looking up tempo and key...');
    const feats = await audioFeatures(tracks.map((t) => t.id), tok);
    if (!feats.size) { dialog.showMessageBox(win, { type: 'warning', message: 'No tempo information available', detail: 'Neither Spotify nor the backup service would give tempo and key for these songs right now. Nothing was made.' }); return; }
    const have = tracks.filter((t) => feats.has(t.id)), lack = tracks.filter((t) => !feats.has(t.id));
    lack.forEach((t) => failed.push({ name: (t.artist ? t.artist + ' - ' : '') + t.title, reason: 'No tempo information (put at the end)' }));
    const f = (t) => feats.get(t.id);
    const by = { bpm: (a, b) => f(a).tempo - f(b).tempo, bpmdesc: (a, b) => f(b).tempo - f(a).tempo, key: (a, b) => camelot(f(a)) - camelot(f(b)) || (f(a).mode - f(b).mode) * -1 || f(a).tempo - f(b).tempo, energy: (a, b) => f(a).energy - f(b).energy, dance: (a, b) => f(b).dance - f(a).dance }[mode];
    const sorted = have.slice().sort(by).concat(lack);
    const label = { bpm: 'by BPM', bpmdesc: 'by BPM (fast first)', key: 'by key', energy: 'by energy', dance: 'by danceability' }[mode];
    const nm = `${name} (sorted ${label})`.slice(0, 100);
    let pl;
    try { pl = await spotSend('POST', '/me/playlists', tok, { name: nm, public: false, description: 'Sorted by Minapp' }); }
    catch { const me = await spotApi('/me', tok); pl = await spotSend('POST', `/users/${encodeURIComponent(me.id)}/playlists`, tok, { name: nm, public: false, description: 'Sorted by Minapp' }); }
    const uris = sorted.map((t) => t.uri);
    for (let i = 0; i < uris.length; i += 100) {
      const chunk = uris.slice(i, i + 100);
      try { await spotSend('POST', `/playlists/${pl.id}/items`, tok, { uris: chunk }); } catch { await spotSend('POST', `/playlists/${pl.id}/tracks`, tok, { uris: chunk }); }
    }
    spotLists = null;
    const sample = have.slice().sort(by).slice(0, 3).map((t) => `${t.title} (${Math.round(f(t).tempo)} BPM)`).join(', ');
    const b = await reportDialog({ message: `Made "${nm}" with ${uris.length} songs`, detail: 'It is under SPOTIFY in the playlist panel. First songs: ' + sample, failed, logName: 'sorted-' + name, what: 'found', buttons: ['Play it', 'OK'] });
    if (b === 'Play it') await playSpotifyContext('spotify:playlist:' + pl.id);
  } catch (e) {
    dialog.showMessageBox(win, { type: 'error', message: 'Could not sort the playlist', detail: String((e && e.message) || e) });
  } finally { await copyBar(false); }
}
// Experimental: download a Spotify playlist. Spotify's own audio is protected, so (like unstream) each song is matched to its YouTube upload and
// that is downloaded. Every file's real source quality is measured and written in the report, to check the "320" claim: the MP3 is 320 kbps,
// but it is made from YouTube's own stream (usually about 130-160 kbps), so it holds no more detail than that stream.
async function spotDownload(id, name) {
  if (downloading || copying) return;
  const cfg = readCfg();
  if (!cfg.spotRefresh) { dialog.showMessageBox(win, { message: 'Connect Spotify first', detail: 'Open the SPOTIFY folder in the playlist panel and click Connect.' }); return; }
  const mp3 = cfgOn('dlMp3', true);
  const go = await dialog.showMessageBox(win, { type: 'question', buttons: ['Download', 'Cancel'], defaultId: 1, cancelId: 1,
    message: `Download "${name}" to this computer?`,
    detail: 'Experimental, for your personal use only. Spotify does not allow downloads, and most music is copyrighted: only keep what you have the right to keep.\n\nSpotify itself is not copied. Each song is matched to its YouTube version (by artist, title and length) and that is saved' + (mp3 ? ' as MP3 320' : '') + '. You get a report afterwards with the real quality of each file and any song that was matched less surely.',
    });
  if (go.response !== 0) return;
  writeCfg({ dlOk: true });
  await copyBar(true);
  const failed = [], uncertain = [];
  let res = null, folder = '';
  const note = (m, info) => { try { win.setTitle(m.slice(0, 120)); } catch {} if (info && win && !win.isDestroyed()) win.webContents.send('download:progress', { ...info, paused: library.isPaused() }); };
  try {
    const tok = await spotAccessToken();
    copyNote(0, 0, 'Reading ' + name + '...');
    const tracks = await spotPlaylistTracks(id, tok);
    const ids = [], names = [];
    for (let i = 0; i < tracks.length && !copyStop; i++) {
      const t = tracks[i], nm = (t.artist ? t.artist + ' - ' : '') + t.title;
      copyNote(i + 1, tracks.length, 'Matching: ' + t.title);
      let f = { id: '' }, why = 'No close match on YouTube (only other songs came up)';
      try { f = await findOnYouTube(t); } catch (e) { why = 'YouTube search failed: ' + e.message; }
      if (f.id && !ids.includes(f.id)) { ids.push(f.id); names.push(nm); if (f.level === 'maybe') uncertain.push({ name: nm, reason: 'used "' + f.got + '"' + (f.why ? ' (' + f.why + ')' : '') }); }
      else if (!f.id) failed.push({ name: nm, reason: why });
    }
    if (copyStop || !ids.length) { await reportDialog({ message: copyStop ? 'Stopped.' : 'Nothing was matched', failed, uncertain, logName: 'spotify-download-' + name, what: 'found' }); return; }
    copyBar(false); downloading = true; buildMenu(); win.webContents.send('download:state', true);
    const url = { ids, name };
    res = await library.download(url, true, note, false, mp3, cfg.dlSpeed);
    if (!res.ok && !res.rateLimited) res = await library.download(url, true, note, true, mp3, cfg.dlSpeed);
    (res.failed || []).forEach((f) => failed.push(f));
    folder = res.files.length ? path.basename(path.dirname(res.files[0])) : '';
    const q = res.quality || [];
    const low = q.filter((x) => x.abr > 0 && x.abr < 192).length;
    const lines = q.map((x) => ({ name: (x.abr > 0 && x.abr < 192 ? 'LOW QUALITY (under 192 kbps) - ' : '') + (x.title || '?'), reason: `source: ${x.ext || '?'} ${x.abr ? Math.round(x.abr) + ' kbps' : '(rate unknown)'}${x.asr ? ', ' + x.asr + ' Hz' : ''}${mp3 ? ' -> saved as MP3 320 (re-encoded)' : ' (kept as is)'}` }));
    const rates = q.map((x) => x.abr).filter((x) => x > 0), avg = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : 0;
    const fact = avg ? (low ? `${low} of ${q.length} files are under 192 kbps (marked LOW QUALITY in the full list). ` : '') + `Quality check: the YouTube audio these files came from averaged ${avg} kbps (best ${Math.round(Math.max(...rates))}).${mp3 ? ' They are saved as MP3 320 so every DJ app plays them, but a 320 file made from a ~' + avg + ' kbps source sounds like the source: the label is 320, the detail is not.' : ''} Spotify itself streams about 160 kbps (free) to 320 kbps (Premium, Very high).` : 'Quality check: the source quality was not reported for these files.';
    const n = res.files.length;
    const r = await reportDialog({ message: n ? `Saved ${n} of ${tracks.length} songs to your local library` : 'Nothing was saved', detail: fact, failed, uncertain, saved: lines, logName: 'spotify-download-' + name, what: 'found', buttons: n ? ['Play them', 'OK'] : ['OK'], type: n ? 'info' : 'warning' });
    if (r === 'Play them' && folder) await playLocal(folder);
  } catch (e) {
    dialog.showMessageBox(win, { type: 'error', message: 'Could not download the playlist', detail: String((e && e.message) || e) });
  } finally { downloading = false; copying = false; copyStop = false; try { win.webContents.send('download:state', false); win.webContents.send('download:progress', null); } catch {} buildMenu(); }
}
async function experimentalMenu() {
  if (!readCfg().expOn) {
    const code = await askText({ title: 'Experimental features', label: 'Personal-use extras. Enter the code:', placeholder: 'code', button: 'Unlock' });
    if (code == null) return;
    if (String(code).trim() !== EXP_CODE) { dialog.showMessageBox(win, { message: 'Wrong code' }); return; }
    writeCfg({ expOn: true }); buildMenu();
    dialog.showMessageBox(win, { message: 'Experimental features unlocked', detail: 'Right-click a Spotify playlist in the playlist panel > Copy to… > "A sorted copy on Spotify (experimental)". Sorts by tempo, key (DJ wheel), energy or danceability. Or "Download to this computer (experimental)" (saves the songs, with a real-quality report).' });
  }
}

// ---------- SoundCloud ----------
// SoundCloud is asked from inside a hidden real soundcloud.com page (with the sign-in token set as its cookie): its bot filter
// blocked plain background requests, and the page itself is what it expects to hear from
let scPageWin = null, scPageToken = '';
async function scPageRun(code) {
  const tok = readCfg().scToken || '';
  if (scPageWin && !scPageWin.isDestroyed() && scPageToken !== tok) { scPageWin.destroy(); scPageWin = null; }
  if (!scPageWin || scPageWin.isDestroyed()) {
    scPageWin = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { partition: 'persist:minapp-soundcloud', contextIsolation: true, backgroundThrottling: false } });
    scPageWin.webContents.setUserAgent(require('./soundcloud').UA);
    scPageToken = tok;
    const ses = scPageWin.webContents.session;
    if (tok) await ses.cookies.set({ url: 'https://soundcloud.com', name: 'oauth_token', value: tok, domain: '.soundcloud.com', path: '/', secure: true }).catch((e) => log('soundcloud cookie: ' + e.message));
    await Promise.race([scPageWin.loadURL('https://soundcloud.com/').catch(() => {}), new Promise((r) => setTimeout(r, 20000))]);
  }
  return scPageWin.webContents.executeJavaScript(code, true);
}
// SoundCloud's "prove you are human" check: shown in a small window; the person solves it, then the request is repeated
async function scChallenge(url) {
  await scPageRun('1');
  const w = scPageWin; if (!w || w.isDestroyed()) return;
  const ses = w.webContents.session, cookie = async () => (await ses.cookies.get({ name: 'datadome' })).map((c) => c.value).join('|');
  const before = await cookie();
  w.setTitle('SoundCloud security check: solve it and this window closes'); w.setSize(520, 680); w.center(); w.setAlwaysOnTop(true); w.show();
  await w.webContents.executeJavaScript(`(() => { document.body.innerHTML = ''; const f = document.createElement('iframe'); f.src = ${JSON.stringify(url)}; f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;background:#fff;z-index:99999'; document.body.appendChild(f); })()`, true).catch(() => {});
  await new Promise((res) => { let n = 0; const t = setInterval(async () => { n++; let moved = false; try { moved = !w.isDestroyed() && (await cookie()) !== before; } catch {} if (w.isDestroyed() || !w.isVisible() || n > 240 || moved) { clearInterval(t); setTimeout(res, moved ? 1500 : 0); } }, 1000); });
  if (!w.isDestroyed()) { w.setAlwaysOnTop(false); w.hide(); await Promise.race([w.loadURL('https://soundcloud.com/').catch(() => {}), new Promise((r) => setTimeout(r, 15000))]); }
}
const sc = require('./soundcloud').create({ log, getToken: () => readCfg().scToken || '', page: { run: scPageRun, challenge: scChallenge } });
let scListsCache = null, scListsAt = 0, scNow = null; // scNow: the SoundCloud list playing (it plays through the local player)
const SC_UA = require('./soundcloud').UA;
// Sign in on soundcloud.com in a window of its own: Minapp only keeps the sign-in token that page sets, never the password
async function scSignIn() {
  const w = new BrowserWindow({ width: 500, height: 740, title: 'Sign in to SoundCloud', autoHideMenuBar: true, parent: win, webPreferences: { partition: 'persist:minapp-soundcloud', contextIsolation: true } });
  w.webContents.setUserAgent(SC_UA);
  w.loadURL('https://soundcloud.com/signin').catch(() => {});
  const ok = await new Promise((resolve) => {
    let done = false;
    const end = (v) => { if (done) return; done = true; clearInterval(t); resolve(v); };
    w.on('closed', () => end(false));
    const t = setInterval(async () => {
      try {
        const c = (await w.webContents.session.cookies.get({ name: 'oauth_token' })).find((x) => /soundcloud\.com$/.test(x.domain) && x.value);
        if (c) { writeCfg({ scToken: decodeURIComponent(c.value) }); end(true); }
      } catch {}
    }, 1500);
  });
  try { if (!w.isDestroyed()) w.close(); } catch {}
  sc.forget(); scListsCache = null;
  if (ok) { try { const u = await sc.whoAmI(); log('soundcloud: signed in as ' + (u && u.username)); } catch (e) { log('soundcloud sign-in check: ' + e.message); } buildMenu(); }
  return ok;
}
// Backup when SoundCloud's page blocks the sign-in window: paste the sign-in token from a browser that is already signed in
async function scSignInToken() {
  const t = await askText({ title: 'SoundCloud sign-in token', label: 'In your normal browser, signed in on soundcloud.com: press F12 > Application > Cookies > soundcloud.com, copy the value of "oauth_token", and paste it here:', placeholder: '2-123456-...', button: 'Sign in' });
  const v = String(t || '').trim().replace(/^OAuth\s+/i, '');
  if (!v) return false;
  if (!/^[\w.~%-]{10,4000}$/.test(v)) { dialog.showMessageBox(win, { type: 'error', message: 'That does not look like a SoundCloud token', detail: 'Paste only the value of "oauth_token" (letters, numbers, dots and dashes, no spaces or quotes).' }); return false; }
  writeCfg({ scToken: v }); sc.forget(); scListsCache = null;
  try { const u = await sc.whoAmI(); log('soundcloud: signed in as ' + (u && u.username)); buildMenu(); return true; }
  catch (e) { writeCfg({ scToken: null }); sc.forget(); dialog.showMessageBox(win, { type: 'error', message: 'SoundCloud did not accept that token', detail: e.message }); return false; }
}
function scSignOut() {
  writeCfg({ scToken: null }); sc.forget(); scListsCache = null;
  try { require('electron').session.fromPartition('persist:minapp-soundcloud').clearStorageData(); } catch {}
  buildMenu();
}
async function scAddLink() {
  const link = await askText({ title: 'Add a SoundCloud playlist', label: 'Paste a SoundCloud playlist, album or profile link:', placeholder: 'https://soundcloud.com/...', button: 'Add' });
  if (!/^https?:\/\/(on\.|m\.)?soundcloud\.com\//i.test(String(link || '').trim())) return false;
  try {
    const url = String(link).trim();
    const d = await sc.describeLink(url);
    writeCfg({ scLinks: [...(readCfg().scLinks || []).filter((x) => x.url !== url), { url, name: d.name }] });
    scListsCache = null; return true;
  } catch (e) { dialog.showMessageBox(win, { type: 'error', message: 'Could not read that SoundCloud link', detail: e.message }); return false; }
}
// the SoundCloud folder of the playlist panel; read at most every 5 minutes (or when asked), and never longer than 8 s
async function scListsData(force) {
  const links = [...(readCfg().scLinks || []).map((l) => ({ id: l.url, name: l.name })), ...(readCfg().scSaved || []).map((l) => ({ id: 'saved:' + l.name, name: l.name }))];
  if (!readCfg().scToken) return { signedIn: false, items: [], links };
  if (!force && scListsCache && Date.now() - scListsAt < 300000) return { ...scListsCache, links };
  try {
    const r = await Promise.race([sc.playlists(), new Promise((_r, rej) => setTimeout(() => rej(new Error('SoundCloud did not answer in time')), 8000))]);
    scListsCache = r; scListsAt = Date.now();
    return { ...r, links };
  } catch (e) {
    log('soundcloud lists: ' + e.message);
    if (e.auth) { writeCfg({ scToken: null }); sc.forget(); return { signedIn: false, items: [], links, expired: true }; } // only a real 401: a 403 (bot filter) keeps the sign-in
    return { ...(scListsCache || { signedIn: true, items: [] }), links, error: e.message };
  }
}
// A short summary in a dialog plus the full list of what could not be found or saved in a text file (opened with a button)
async function reportDialog({ message, detail = '', failed = [], uncertain = [], saved = [], logName = 'log', what = 'saved', buttons = ['OK'], type }) {
  let file = '';
  if (failed.length || saved.length || uncertain.length) {
    try {
      const dir = path.join(app.getPath('userData'), 'logs'); fs.mkdirSync(dir, { recursive: true });
      file = path.join(dir, `${library.safeName(logName).slice(0, 50)} ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.txt`);
      const body = [message, detail && detail.trim(), '',
        failed.length ? `COULD NOT BE ${what === 'found' ? 'FOUND' : 'SAVED'} (${failed.length}):` : '', ...failed.map((f) => `- ${f.name}: ${f.reason}`),
        uncertain.length ? `\nPLEASE CHECK, A CLOSE BUT NOT CERTAIN MATCH WAS USED (${uncertain.length}):` : '', ...uncertain.map((f) => `- ${f.name}: ${f.reason}`),
        saved.length ? `\nSAVED (${saved.length}):` : '', ...saved.map((f) => `- ${f.name}: ${f.reason}`)].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
      fs.writeFileSync(file, body + '\n');
    } catch (e) { log('log file: ' + e.message); file = ''; }
  }
  const lines = failed.slice(0, 8).map((f) => `• ${f.name}: ${f.reason}`);
  const more = failed.length > 8 ? `\n…and ${failed.length - 8} more in the full list.` : '';
  const unc = uncertain.length ? `${uncertain.length} song${uncertain.length === 1 ? ' was' : 's were'} matched less surely (worth a look in the full list):\n` + uncertain.slice(0, 4).map((f) => `• ${f.name}: ${f.reason}`).join('\n') + (uncertain.length > 4 ? `\n…and ${uncertain.length - 4} more.` : '') : '';
  const text = [detail, unc, failed.length ? `${failed.length} song${failed.length === 1 ? '' : 's'} could not be ${what === 'found' ? 'found' : 'saved'}:\n${lines.join('\n')}${more}` : (what === 'found' ? 'Every song was found.' : '')].filter(Boolean).join('\n\n');
  const btns = file && (failed.length || uncertain.length) ? [...buttons.slice(0, -1), 'Show full list', buttons[buttons.length - 1]] : buttons;
  const r = await dialog.showMessageBox(win, { type: type || (failed.length ? 'warning' : 'info'), message, detail: text, buttons: btns, defaultId: btns.length - 1, cancelId: btns.length - 1 });
  const label = btns[r.response];
  if (label === 'Show full list') { shell.openPath(file); return buttons[buttons.length - 1]; }
  return label;
}
// find a SoundCloud track whose title matches (a close match only: a wrong track in a DJ playlist is worse than a gap)
const scNorm = (t) => String(t || '').toLowerCase().replace(/[\[(][^\])]*[\])]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
async function copyToSoundCloud(kind, id, name) {
  if (!readCfg().scToken) {
    const r = await dialog.showMessageBox(win, { message: 'Sign in to SoundCloud first', detail: 'A SoundCloud page opens: sign in there once.', buttons: ['Sign in', 'Cancel'], defaultId: 0, cancelId: 1 });
    if (r.response === 0 && (await scSignIn())) return copyToSoundCloud(kind, id, name);
    return;
  }
  let tracks;
  await copyBar(true);
  const failed = [], uncertain = [];
  try {
    copyNote(0, 0, 'Reading ' + name + '...');
    if (kind === 'spotify') {
      const tok = readCfg().spotRefresh ? await spotAccessToken() : null;
      if (!tok) return dialog.showMessageBox(win, { message: 'Connect Spotify first', detail: 'Open the SPOTIFY folder in the playlist panel and click Connect.' });
      tracks = await spotPlaylistTracks(/^spotify:user:/.test(id) ? 'liked' : String(id).split(':').pop(), tok);
    } else tracks = (await ytVids(kind, id)).map((v) => { return matcher.wanted(v); });
    const ids = [];
    for (let i = 0; i < tracks.length && !copyStop; i++) {
      const t = tracks[i], nm = (t.artist ? t.artist + ' - ' : '') + t.title;
      copyNote(i + 1, tracks.length, 'Finding on SoundCloud: ' + t.title);
      try {
        const asC = (x) => ({ artist: x.artist, title: x.title, ms: x.ms, id: x.id });
        let res = await sc.search(`${t.artist} ${t.title}`.trim(), 10), r = matcher.pick(t, res.map(asC));
        if (r.level === 'none') { res = res.concat(await sc.search(matcher.queries(t).pop(), 10)); r = matcher.pick(t, res.map(asC)); }
        if (r.level !== 'none' && !ids.includes(r.best.id)) { ids.push(r.best.id); if (r.level === 'maybe') uncertain.push({ name: nm, reason: 'used "' + r.best.artist + ' - ' + r.best.title + '"' + (r.why.length ? ' (' + r.why.join(', ') + ')' : '') }); }
        else if (r.level === 'none') failed.push({ name: nm, reason: res.length ? 'SoundCloud has no close match (only different songs came up)' : 'No match found on SoundCloud' });
      } catch (e) { if (e.auth) throw e; failed.push({ name: nm, reason: 'SoundCloud search failed: ' + e.message }); }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ids.length) { await reportDialog({ message: copyStop ? 'Stopped.' : 'Nothing found on SoundCloud', failed, uncertain, logName: 'copy-to-soundcloud-' + name, what: 'found' }); return; }
    copyNote(0, ids.length, 'Saving to your SoundCloud account...');
    let r = null, why = '';
    try { r = await sc.makePlaylist(name, ids); } catch (e) { if (e && e.auth) throw e; why = e.message; log('soundcloud playlist create: ' + why); }
    scListsCache = null;
    if (r) await reportDialog({ message: `Made "${name}" on SoundCloud with ${r.added} of ${tracks.length} songs`, detail: 'It is a private playlist on your account, and under SOUNDCLOUD in the playlist panel.', failed, uncertain, logName: 'copy-to-soundcloud-' + name, what: 'found' });
    else {
      // SoundCloud would not let Minapp create the playlist on the account (its security check): keep it in Minapp instead
      writeCfg({ scSaved: [{ name, ids }, ...(readCfg().scSaved || []).filter((x) => x.name !== name)].slice(0, 50) });
      await reportDialog({ message: `Saved "${name}" in Minapp with ${ids.length} of ${tracks.length} songs`, detail: 'SoundCloud would not let Minapp create it on your account (its security check), so it is kept in Minapp instead: under SOUNDCLOUD in the playlist panel. It plays there and can be downloaded at the best quality.\n\nSoundCloud said: ' + why.slice(0, 140), failed, uncertain, logName: 'copy-to-soundcloud-' + name, what: 'found' });
    }
  } catch (e) {
    if (e && e.auth) { writeCfg({ scToken: null }); sc.forget(); }
    dialog.showMessageBox(win, { type: 'error', message: 'Could not copy the playlist', detail: e && e.auth ? 'Your SoundCloud sign-in has expired. Sign in again (SoundCloud menu), then retry.' : e && e.blocked ? String(e.message) + '\n\nYour sign-in was kept. SoundCloud menu > Test connection shows which step fails.' : String((e && e.message) || e) });
  } finally { await copyBar(false); }
}
// play a SoundCloud list (or the given tracks) through the local player; each song's stream address is looked up when it starts
const scCache = { id: '', tracks: [] };
async function scTracksCached(id) {
  if (scCache.id === id && scCache.tracks.length) return scCache.tracks;
  const saved = /^saved:/.test(id) ? (readCfg().scSaved || []).find((x) => x.name === id.slice(6)) : null;
  const tracks = saved ? await sc.tracksByIds(saved.ids) : await sc.tracksOf(id); Object.assign(scCache, { id, tracks }); return tracks; }
async function playSoundCloud(id, name, start = 0, given) {
  let tracks;
  try { tracks = given || await scTracksCached(id); } catch (e) { dialog.showMessageBox(win, { type: 'error', message: 'Could not open that SoundCloud list', detail: e.message }); return; }
  if (!tracks.length) { dialog.showMessageBox(win, { message: `"${name}" has no songs` }); return; }
  await startLocal(tracks.map((t) => ({ path: 'sc:' + t.id, scId: t.id, title: t.title, artist: t.artist, art: t.art, url: t.url, ms: t.ms })), name, start, { id, name, tracks });
}

// the playlist panel under the album picture: everything that can be played, by source
ipcMain.handle('sc:stream', (_e, id, fresh) => sc.stream(id, fresh));
// the chopped-up stream: the player asks for the list of pieces, then for each piece (only SoundCloud's own media addresses)
const scMediaOk = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)sndcdn\.com$/.test(x.hostname); } catch { return false; } };
ipcMain.handle('sc:hls', async (_e, url) => {
  if (!scMediaOk(url)) throw new Error('Not a SoundCloud address');
  const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('SoundCloud stream list answered HTTP ' + r.status);
  return require('./soundcloud').parsePlaylist(await r.text(), url);
});
ipcMain.handle('sc:seg', async (_e, url) => {
  if (!scMediaOk(url)) throw new Error('Not a SoundCloud address');
  for (let k = 0; ; k++) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return Buffer.from(await r.arrayBuffer()); }
    catch (e) { if (k >= 2) throw new Error('Could not load a piece of the stream: ' + e.message); await new Promise((r) => setTimeout(r, 800)); }
  }
});
// why a SoundCloud song would not play: shown once per minute, never a stream of pop-ups
let scFailAt = 0;
ipcMain.on('sc:fail', (_e, msg) => {
  log('soundcloud play: ' + msg);
  if (Date.now() - scFailAt < 60000) return;
  scFailAt = Date.now();
  dialog.showMessageBox(win, { type: 'warning', message: 'A SoundCloud song could not be played', detail: String(msg).slice(0, 400) + '\n\nMinapp skips to the next song. SoundCloud menu > Test connection checks the stream.' });
});
ipcMain.handle('lists:all', (_e, force, wantYtm) => listsAll(force, wantYtm));
async function listsAll(force, wantYtm) {
  if (force && ytApi.signedIn() && ytApi.error()) ytApi.refreshPlaylists(); // it failed last time: try again (in the background)
  let spotify;
  try { spotify = readCfg().spotRefresh ? await getSpotifyPlaylists(!!force) : { status: 'login' }; } catch (e) { spotify = { status: 'error', message: e.message }; }
  const yt = readCfg().yt;
  const youtube = {
    signedIn: ytApi.signedIn(), loading: ytApi.loading(), error: ytApi.expired() ? 'auth' : ytApi.error() ? readError(new Error(ytApi.error())) : '',
    items: ytApi.signedIn() ? ytApi.playlists().map((p) => ({ id: p.id, name: p.title, n: p.count })) : [],
    link: yt && !yt.ids && (yt.list || yt.v) ? (yt.name || (yt.list ? 'Pasted playlist' : 'Pasted video')) : '',
    // copied from Spotify; a copy that is also on the YouTube account is listed once, as the account's playlist
    saved: (readCfg().ytLists || []).filter((x) => !(ytApi.signedIn() && ytApi.playlists().some((p) => p.title === x.name))).map((x) => ({ name: x.name, n: x.ids.length })),
  };
  // YouTube Music keeps its playlists on the same Google account as YouTube: the same lists, played in YouTube Music,
  // plus Liked music (the songs liked in either app)
  // ...read in the background: its hidden window can take long (or never answer), and that must not hold up the
  // Spotify, YouTube and local lists. Until it answers the folder says Loading and the panel asks again shortly.
  // ...and only while its folder is open: its page is heavy, so it is not kept running for nothing
  let ytmusic = wantYtm ? ytmSoon(!!force) : (ytmLib ? ytmLib.data : { signedIn: true, items: [], idle: true });
  let soundcloud = await scListsData(!!force);
  const hid = new Set(readCfg().hiddenLists || []), vis = (kind, arr, idOf) => (arr || []).filter((p) => !hid.has(kind + '|' + idOf(p)));
  if (hid.size) {
    if (spotify && spotify.items) spotify = { ...spotify, items: vis('spotify', spotify.items, (p) => 'spotify:playlist:' + p.id) };
    youtube.items = vis('youtube', youtube.items, (p) => p.id);
    if (ytmusic && ytmusic.items) ytmusic = { ...ytmusic, items: vis('ytmusic', ytmusic.items, (p) => p.id) }; // copies: the cached lists stay whole
    if (soundcloud && soundcloud.items) soundcloud = { ...soundcloud, items: vis('soundcloud', soundcloud.items, (p) => p.id) };
  }
  return { spotify, youtube, ytmusic, soundcloud, local: library.playlists().filter((p) => p.count > 0).map((p) => ({ name: p.name, n: p.count })) };
}
// a quick YouTube search: read the results page YouTube serves to browsers and take the videos out of its data
async function ytQuickSearch(q) {
  try {
    const r = await fetch('https://www.youtube.com/results?hl=en&sp=EgIQAQ%253D%253D&search_query=' + encodeURIComponent(q), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36', 'Accept-Language': 'en', Cookie: 'SOCS=CAI; CONSENT=YES+1' },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) { log('yt quick search: HTTP ' + r.status); return []; }
    const html = await r.text();
    const at = html.indexOf('ytInitialData');
    const from = at < 0 ? -1 : html.indexOf('{', at);
    if (from < 0) { log('yt quick search: no data in the page'); return []; }
    // the data is one JSON object: walk to its closing brace (strings may hold braces)
    let depth = 0, inStr = false, end = -1;
    for (let i = from; i < html.length; i++) {
      const c = html[i];
      if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; }
      else if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { end = i; break; }
    }
    if (end < 0) return [];
    const out = [];
    for (const v of findAll(JSON.parse(html.slice(from, end + 1)), 'videoRenderer')) {
      if (!v || !/^[\w-]{11}$/.test(v.videoId || '') || out.some((x) => x.id === v.videoId)) continue;
      out.push({ id: v.videoId, title: runsText(v.title) || '', channel: runsText(v.ownerText || v.longBylineText) || '', ms: matcher.lengthToMs(v.lengthText && (v.lengthText.simpleText || runsText(v.lengthText))) });
      if (out.length >= 15) break;
    }
    log('yt quick search: ' + out.length);
    return out;
  } catch (e) { log('yt quick search: ' + e.message); return []; }
}
// search one library: [{ t (the line shown), kind, ... }] for the panel, played with lists:found
ipcMain.handle('lists:search', async (_e, key, q, only) => {
  q = String(q || '').trim().slice(0, 80);
  if (!q) return [];
  if (key === 'spotify') {
    let tok = null;
    try { tok = readCfg().spotRefresh ? await spotAccessToken() : null; } catch (e) { log('search: ' + e.message); return { error: readError(e) }; }
    if (!tok) return { error: 'auth' };
    const types = { track: 'track', album: 'album', artist: 'artist' }[only] || 'track,album,artist,playlist';
    const j = await spotApi(`/search?type=${types}&limit=${types.includes(',') ? 5 : 10}&q=` + encodeURIComponent(q), tok).catch((e) => { log('search: ' + e.message); return { error: readError(e) }; });
    if (j.error) return j;
    const by = (x) => (x.artists && x.artists[0] ? ' - ' + x.artists[0].name : '');
    const items = (k) => ((j[k] && j[k].items) || []).filter(Boolean);
    return [
      ...items('tracks').map((x) => ({ t: x.name + by(x), kind: 'spotify', uri: x.uri, ctx: (x.album && x.album.uri) || '' })),
      ...items('albums').map((x) => ({ t: (only ? '' : 'ALBUM ') + x.name + by(x), kind: 'spotify', uri: x.uri })),
      ...items('artists').map((x) => ({ t: (only ? '' : 'ARTIST ') + x.name, kind: 'spotify', uri: x.uri })),
      ...items('playlists').map((x) => ({ t: 'LIST ' + x.name, kind: 'spotify', uri: x.uri })),
    ];
  }
  if (key === 'youtube' || key === 'ytmusic') {
    let list = await ytQuickSearch(q); // YouTube's own results page: about a second
    if (!list.length) list = await Promise.race([library.ytEntries('ytsearch12:' + q).catch(() => []), new Promise((r) => setTimeout(() => r([]), 20000))]); // the downloader's search: slower (given 20 s), but a second way in
    if (!list.length) return { error: 'net' };
    return list.map((v) => ({ t: v.title + (v.channel ? ' - ' + v.channel : ''), kind: key, id: v.id, all: list.map((x) => x.id) }));
  }
  if (key === 'soundcloud') {
    try { const list = await sc.search(q, 15); return list.length ? list.map((t, i) => ({ t: t.title + (t.artist ? ' - ' + t.artist : ''), kind: 'soundcloud', tracks: list, i })) : []; }
    catch (e) { log('search: ' + e.message); return { error: readError(e) }; }
  }
  const n = (x) => x.toLowerCase();
  const out = [];
  for (const p of library.playlists()) library.tracks(p.name).forEach((t, i) => { if (out.length < 40 && n(t.title + ' ' + t.artist).includes(n(q))) out.push({ t: t.title, kind: 'local', list: p.name, i }); });
  return out;
});
// the songs of one playlist, for searching inside it: [{ t, ...how to play it }]
// a playlist's songs from Spotify's public embed page (works for playlists Spotify made, which its Web API refuses)
async function spotEmbedSongs(pid) {
  try {
    const r = await fetch('https://open.spotify.com/embed/playlist/' + encodeURIComponent(pid), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) });
    const html = await r.text();
    const m = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    const j = m ? JSON.parse(m[1]) : null;
    const ent = j && j.props && j.props.pageProps && j.props.pageProps.state && j.props.pageProps.state.data && j.props.pageProps.state.data.entity;
    return { name: (ent && (ent.name || ent.title)) || '', songs: ((ent && ent.trackList) || []).filter((t) => t && t.uri).map((t) => ({ title: t.title || '', artist: t.subtitle || '', uri: t.uri })) };
  } catch (e) { log('embed songs: ' + e.message); return { name: '', songs: [] }; }
}
// paste a Spotify playlist link (for the playlists Spotify made, which it does not list for apps)
ipcMain.handle('spotify:addlink', async () => {
  const link = await askText({ title: 'Add a Spotify playlist', label: 'Paste the playlist link (Share > Copy link to playlist in Spotify):', placeholder: 'https://open.spotify.com/playlist/...', button: 'Add' });
  const m = /playlist[/:]([A-Za-z0-9]{22})/.exec(String(link || ''));
  if (!m) return false;
  const e = await spotEmbedSongs(m[1]);
  const list = (readCfg().spotLinks || []).filter((x) => x.id !== m[1]);
  list.push({ id: m[1], name: e.name || 'Spotify playlist' });
  writeCfg({ spotLinks: list });
  spotLists = null;
  return true;
});
// why a list could not be read, for the panel: 'auth' (sign in again), 'limit' (YouTube's daily allowance) or 'net' (try again)
const readError = (e) => (e && e.auth ? 'auth' : /quota/i.test((e && e.message) || '') ? 'limit' : 'net');
ipcMain.handle('lists:songs', async (_e, kind, id) => {
  try { const songs = await listSongs(kind, id); return { songs, partial: songs.partial || 0 }; }
  catch (e) { log('list songs (' + kind + '): ' + ((e && e.message) || e)); return { songs: [], error: readError(e) }; }
});
async function listSongs(kind, id) {
  const by = (t) => (t.artist ? t.title + ' - ' + t.artist : t.title);
  if (kind === 'spotify') {
    const tok = readCfg().spotRefresh ? await spotAccessToken() : null;
    if (!tok) throw Object.assign(new Error('Connect Spotify first'), { auth: true });
    const liked = /^spotify:user:/.test(id), pid = liked ? 'liked' : String(id).split(':').pop();
    let out = [], why = null;
    try {
      out = (await spotPages(pid, tok)).filter((t) => t.uri).map((t) => { const a0 = t.artists && t.artists[0] ? t.artists[0].name : ''; return { t: by({ title: t.name, artist: a0 }), title: t.name, artist: a0, artists: (t.artists || []).map((a) => a.name).join(';'), album: (t.album && t.album.name) || '', released: (t.album && t.album.release_date) || '', ms: t.duration_ms || 0, kind: 'spotify', uri: t.uri, ctx: id }; });
    } catch (e) { if (liked || ![403, 404].includes(e.status)) throw e; why = e; } // refused: a playlist Spotify does not open to apps
    if (why) {
      out = (await spotEmbedSongs(pid)).songs.map((t) => ({ t: by(t), title: t.title, artist: t.artist, kind: 'spotify', uri: t.uri, ctx: id }));
      if (!out.length) throw new Error('Spotify does not share the songs of this playlist');
      const known = spotLists && (spotLists.data.items || []).find((x) => x.id === pid), total = known && known.tracks;
      if (total ? out.length < total : out.length >= 100) out.partial = total || true; // the public page stops at 100 songs
    }
    return out;
  }
  if (kind === 'local') return library.tracks(String(id || '')).map((t, i) => { const m = /^(.+?) - (.+)$/.exec(t.title || ''); return { t: t.title, artist: m ? m[1] : '', title: m ? m[2] : t.title, album: String(id || ''), kind: 'local', list: id, i }; });
  if (kind === 'soundcloud') {
    try { return (await scTracksCached(String(id || ''))).map((t, i) => ({ t: by(t), title: t.title, artist: t.artist, kind: 'soundcloud', list: id, i })); } catch (e) { log('soundcloud songs: ' + e.message); throw e; }
  }
  let vids = [];
  try {
    if (kind === 'ytmusic') return await ytmSongs(String(id || ''));
    if (kind === 'youtube') vids = await ytApi.titles(await ytApi.videoIds(id));
    else if (kind === 'ytlink') { const t = readCfg().yt || {}; vids = await library.ytEntries(t.list ? 'https://www.youtube.com/playlist?list=' + t.list : 'https://www.youtube.com/watch?v=' + t.v); }
    else if (kind === 'ytsaved') { const l = (readCfg().ytLists || []).find((x) => x.name === id); if (l && !ytApi.signedIn()) throw Object.assign(new Error('Sign in to YouTube to see the song names'), { auth: true }); if (l) vids = await ytApi.titles(l.ids); }
  } catch (e) { log('playlist songs: ' + e.message); throw e; }
  const all = vids.map((v) => v.id);
  return vids.map((v) => ({ t: v.title, title: v.title, video: { channel: v.channel || '', ms: v.ms || 0 }, link: v.id && /^[\w-]{11}$/.test(v.id) ? 'https://www.youtube.com/watch?v=' + v.id : '', kind: kind === 'ytmusic' ? 'ytmusic' : 'youtube', id: v.id, all, list: kind === 'ytmusic' ? id : '' }));
}
// right-click bar in the playlist window: download / CSV for Crate Digger / port to another service
const csvFileName = (name) => String(name).replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + '.csv';
function csvCell(v) { v = String(v == null ? '' : v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
async function exportCsv(kind, id, name, toInbox, many) { // the file made, null when there was nothing, false when the user said no
  const rows = await listSongs(kind, id); // throws when any part of the list could not be read, so a CSV is never cut short by an error
  if (rows.partial) {
    if (many) throw new Error(`Only the first ${rows.length} songs can be read`);
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: [`Export the first ${rows.length}`, 'Cancel'], defaultId: 1, cancelId: 1, message: `"${name}" can only be read in part`, detail: `Minapp can read the first ${rows.length} songs${rows.partial > 1 ? ' of ' + rows.partial : ''}; there may be more. For a complete export of a Spotify playlist, copy its songs into a playlist of your own in Spotify and export that one.` });
    if (r.response !== 0) return false;
  }
  if (!rows.length && toInbox) return null;
  if (!rows.length) { dialog.showMessageBox(win, { message: 'Nothing to export', detail: `Minapp could not read the songs of "${name}" (sign in first?).` }); return null; }
  return writeCsv(rows, name, toInbox);
}
const csvWords = (f) => (f ? 'CSV SAVED' : f === false ? 'CANCELLED' : 'NOTHING TO EXPORT');
function writeCsv(rows, name, toInbox) {
  // the layout CrateDigger imports (an Exportify-style Spotify export): "Track Name" and "Artist Name(s)" are required, several artists are separated by ";"
  // CrateDigger skips a row without an artist. YouTube has no artist field: it is read from the video's title, or else its channel
  const split = (r) => { if (r.artist && r.title) return [r.title, r.artists || r.artist]; const s = matcher.fromVideo(r.title || r.t, r.video && r.video.channel); return [s.title, s.artist || 'Unknown artist']; };
  rows = rows.filter((r) => String(r.title || r.t || '').trim() && !/^\[?(private|deleted) video\]?$/i.test(String(r.title || r.t).trim())); // videos that are gone have no name to look for
  const head = ['Track URI', 'Track Name', 'Album Name', 'Artist Name(s)', 'Release Date', 'Duration (ms)'];
  const lines = [head.join(',')].concat(rows.map((r) => { const [t, a] = split(r); return [/^spotify:track:/.test(r.uri || '') ? r.uri : '', t, r.album || '', a, r.released || '', r.ms || (r.video && r.video.ms) || ''].map(csvCell).join(','); }));
  const dir = toInbox ? crateInbox() : path.join(app.getPath('documents'), 'Minapp', 'Crate Digger'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, csvFileName(name));
  const tmp = file + '.part'; fs.writeFileSync(tmp, '\ufeff' + lines.join('\r\n') + '\r\n'); fs.renameSync(tmp, file); // BOM so accents open right in Excel / Numbers; renamed when complete so CrateDigger never reads half a file
  log('csv written: ' + file + ' (' + rows.length + ' songs)');
  if (!toInbox) shell.showItemInFolder(file);
  return file;
}
// ---------- CrateDigger (the DJ crate app, Mac): playlists are handed over as CSV files dropped in its inbox folder ----------
const crateHome = () => path.join(app.getPath('home'), 'Library', 'Application Support', 'CrateDigger');
const crateInbox = () => path.join(crateHome(), 'inbox');
const crateApp = () => ['/Applications/CrateDigger.app', path.join(app.getPath('home'), 'Applications', 'CrateDigger.app')].find((f) => fs.existsSync(f)) || '';
const crateInstalled = () => isMac && (!!crateApp() || fs.existsSync(crateHome()));
const CRATE_PAGE = 'https://github.com/vmihai2009-jpg/CrateDigger';
function openCrate() { const a = crateApp(); if (a) execFile('open', [a], () => {}); }
async function sendToCrate(lists) { // lists: [{ kind, id, name }]
  let sent = 0, songs = 0, no = false; const failed = [];
  for (const l of lists) {
    try { const f = await exportCsv(l.kind, l.id, l.name, true, lists.length > 1); if (f === false) no = true; if (f) { sent++; songs += Math.max(0, fs.readFileSync(f, 'utf8').split('\n').length - 2); } } catch (e) { log('send to cratedigger: ' + l.name + ': ' + e.message); failed.push({ name: l.name, reason: String(e.message || e) }); }
  }
  return { sent, songs, failed, no };
}
// what Minapp is playing right now, as a playlist it can export: { kind, id, name } or null (with a reason for the message)
async function currentListSpec() {
  const name = (n, d) => String(n || d).slice(0, 100);
  if (source === 'spotify') {
    if (!spotCtxNow) return { why: 'Minapp does not know which Spotify playlist is playing. Open it in the playlist window, right-click it and pick Export to CrateDigger.' };
    let nm = /:collection$/.test(spotCtxNow) ? 'Spotify Liked songs' : 'Spotify playlist';
    try { const d = await listsAll(false, false); const p = ((d.spotify && d.spotify.items) || []).find((x) => 'spotify:playlist:' + x.id === spotCtxNow); if (p) nm = p.name; } catch {}
    return { kind: 'spotify', id: spotCtxNow, name: nm };
  }
  if (source === 'local') {
    if (scNow) return { why: 'A SoundCloud list is playing: right-click it in the playlist window and pick Export to CrateDigger.' };
    return localName ? { kind: 'local', id: localName, name: localName } : { why: 'No playlist is playing.' };
  }
  if (source === 'ytmusic') {
    let list = '';
    try { list = new URL(ytmWin.webContents.getURL()).searchParams.get('list') || ''; } catch {}
    return list ? { kind: 'ytmusic', id: list, name: name(ytmState.playlist, 'YouTube Music playlist') } : { why: 'YouTube Music is not playing a playlist (only a single song).' };
  }
  if (source === 'youtube') {
    const t = readCfg().yt;
    if (!t) return { why: 'No YouTube playlist is open.' };
    const acct = ytApi.signedIn() && ytApi.playlists().find((p) => p.title === t.name);
    if (acct) return { kind: 'youtube', id: acct.id, name: acct.title };
    if (t.ids) return { kind: 'ytsaved', id: t.name || 'YouTube list', name: name(t.name, 'YouTube list'), ids: t.ids };
    if (t.list) return { kind: 'ytlink', id: t.list, name: name(t.name, 'YouTube playlist') };
    return { why: 'Only a single video is open, not a playlist.' };
  }
  return { why: 'No playlist is playing.' };
}
// one playlist to CrateDigger; the words for the panel. A list that could not be read is an error (shown by the caller), not "nothing"
async function sendOneToCrate(spec) {
  const r = await sendToCrate([spec]);
  if (r.failed.length) throw new Error(r.failed[0].reason);
  if (!r.sent) return r.no ? 'CANCELLED' : 'NOTHING TO SEND';
  openCrate(); return 'SENT TO CRATEDIGGER';
}
async function exportCurrentToCrate() {
  const spec = await currentListSpec();
  if (!spec.kind) { dialog.showMessageBox(win, { message: 'Nothing to export', detail: spec.why }); return 'NOTHING TO EXPORT'; }
  if (spec.ids) { // an unsaved list of videos (search results, a copy): read it straight from what is playing
    if (!ytApi.signedIn()) { dialog.showMessageBox(win, { message: 'Sign in to YouTube first', detail: 'Minapp needs your YouTube sign-in to read the song names of this list (menu > Accounts).' }); return 'SIGN IN TO YOUTUBE FIRST'; }
    const rows = (await ytApi.titles(spec.ids)).map((v) => ({ t: v.title, title: v.title, video: { channel: v.channel || '', ms: v.ms || 0 } }));
    if (!rows.length) return 'NOTHING TO EXPORT';
    const f = writeCsv(rows, spec.name, crateInstalled());
    if (crateInstalled()) { openCrate(); return 'SENT TO CRATEDIGGER'; }
    return f ? 'CSV SAVED' : 'DID NOT WORK';
  }
  if (crateInstalled()) return sendOneToCrate(spec);
  return csvWords(await exportCsv(spec.kind, spec.id, spec.name));
}
// what Windows starts at login: the player engine with Minapp's folder (in quotes: the path can hold spaces). Asking whether it is on needs the same words as switching it on
const startItem = () => ({ path: process.execPath, args: [`"${app.getAppPath()}"`] });
// ---------- taking back what was sent to CrateDigger ----------
// Minapp only hands CrateDigger CSV files in its inbox folder. A file still sitting there has not been imported yet and can be removed.
// Once CrateDigger has imported it (it opens and reads the inbox), the songs live inside CrateDigger and only CrateDigger can remove them.
const crateWaiting = () => { try { return fs.readdirSync(crateInbox()).filter((f) => /\.csv$/i.test(f)); } catch { return []; } };
async function takeBackFromCrate(names) { // names: playlist names, or null for every file waiting
  if (!isMac) { dialog.showMessageBox(win, { message: 'CrateDigger runs on the Mac only' }); return 'MAC ONLY'; }
  const waiting = crateWaiting();
  const files = names ? names.map(csvFileName).filter((f) => waiting.includes(f)) : waiting;
  if (!files.length) {
    dialog.showMessageBox(win, { type: 'info', message: names ? 'That playlist is no longer waiting in CrateDigger\'s inbox' : 'Nothing is waiting in CrateDigger\'s inbox', detail: 'CrateDigger already imported it (or it was never sent from here). Minapp cannot reach inside CrateDigger: to remove those songs, delete the playlist in CrateDigger itself.' });
    return 'ALREADY IMPORTED';
  }
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Remove from the inbox', 'Cancel'], defaultId: 1, cancelId: 1, message: `Take ${files.length} playlist${files.length === 1 ? '' : 's'} back from CrateDigger?`, detail: files.slice(0, 12).map((f) => '• ' + f.replace(/\.csv$/i, '')).join('\n') + (files.length > 12 ? `\n…and ${files.length - 12} more` : '') + '\n\nThese have not been imported yet, so they will simply never arrive. Your playlists in Spotify, YouTube and Minapp are not touched.\n\nIf CrateDigger has already imported other lists, Minapp cannot undo that: remove those inside CrateDigger.' });
  if (r.response !== 0) return null;
  let n = 0;
  for (const f of files) { try { fs.unlinkSync(path.join(crateInbox(), f)); n++; } catch (e) { log('take back: ' + f + ': ' + e.message); } }
  log('taken back from CrateDigger inbox: ' + n);
  return `TOOK BACK ${n}`;
}
// ---------- delete a playlist (from the right-click bar) ----------
// What it does depends on where the list lives. Accounts (Spotify, YouTube, SoundCloud) are never touched: the list is only hidden in Minapp.
async function deleteList(kind, id, name) {
  const cfg = readCfg();
  if (kind === 'local') {
    const dir = path.join(library.dir, library.safeName(id)), n = library.tracks(id).length;
    if (!fs.existsSync(dir)) return 'NOT FOUND';
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Move to ' + (isMac ? 'Trash' : 'Recycle Bin'), 'Cancel'], defaultId: 1, cancelId: 1, message: `Delete "${name}"?`, detail: `This playlist is a folder of ${n} song file${n === 1 ? '' : 's'} on this computer. They will be moved to the ${isMac ? 'Trash' : 'Recycle Bin'}, so you can still get them back from there.\n\nNothing is deleted from Spotify or YouTube.` });
    if (r.response !== 0) return null;
    if (localName === id && source === 'local') { try { await setSource('local'); } catch {} }
    await shell.trashItem(dir);
    return 'DELETED';
  }
  if (kind === 'ytsaved' || kind === 'ytlink') {
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Remove from Minapp', 'Cancel'], defaultId: 1, cancelId: 1, message: `Remove "${name}" from Minapp?`, detail: 'This list was saved inside Minapp (a copy or a pasted link). It is removed from Minapp only. Nothing is deleted from YouTube or Spotify, and no files are touched.' });
    if (r.response !== 0) return null;
    if (kind === 'ytsaved') writeCfg({ ytLists: (cfg.ytLists || []).filter((x) => x.name !== id) });
    else writeCfg({ yt: null });
    return 'REMOVED';
  }
  const where = { spotify: 'Spotify', youtube: 'YouTube', ytmusic: 'YouTube Music', soundcloud: 'SoundCloud' }[kind] || 'its service';
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Hide in Minapp', 'Cancel'], defaultId: 1, cancelId: 1, message: `Hide "${name}" in Minapp?`, detail: `This playlist lives on your ${where} account. Minapp does not delete it there: it only stops showing it in Minapp. You can bring hidden playlists back from MENU > Export > Show hidden playlists again.\n\nTo really delete it, do that in ${where}.` });
  if (r.response !== 0) return null;
  writeCfg({ hiddenLists: [...new Set([...(cfg.hiddenLists || []), kind + '|' + id])] });
  return 'HIDDEN';
}
async function sendEverythingToCrate() {
  if (!isMac) { dialog.showMessageBox(win, { message: 'CrateDigger runs on the Mac only' }); return; }
  if (!crateInstalled()) { const r = await dialog.showMessageBox(win, { type: 'info', buttons: ['Get CrateDigger', 'Cancel'], defaultId: 0, cancelId: 1, message: 'CrateDigger is not installed on this Mac', detail: 'Get it first, then come back to Send.' }); if (r.response === 0) shell.openExternal(CRATE_PAGE); return; }
  const d = await listsAll(false, false), all = [];
  const sp = d.spotify;
  if (sp && sp.status === 'ok') { all.push({ kind: 'spotify', id: `spotify:user:${sp.userId}:collection`, name: 'Spotify Liked songs' }); for (const p of sp.items || []) all.push({ kind: 'spotify', id: 'spotify:playlist:' + p.id, name: p.name }); }
  for (const p of d.youtube.items || []) all.push({ kind: 'youtube', id: p.id, name: p.name });
  for (const p of d.youtube.saved || []) all.push({ kind: 'ytsaved', id: p.name, name: p.name });
  for (const p of (d.soundcloud && d.soundcloud.items) || []) if (p.id) all.push({ kind: 'soundcloud', id: p.id, name: p.name || p.title || 'SoundCloud' });
  for (const p of d.local || []) all.push({ kind: 'local', id: p.name, name: p.name });
  if (!all.length) { dialog.showMessageBox(win, { message: 'No playlists to send yet', detail: 'Connect Spotify or sign in to YouTube first, or add local playlists.' }); return; }
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Send', 'Cancel'], defaultId: 0, cancelId: 1, message: `Send ${all.length} playlists to CrateDigger?`, detail: 'Every playlist from Spotify, YouTube, SoundCloud and your local library is handed to CrateDigger (songs already there are not duplicated). It can take a minute for long lists.' });
  if (r.response !== 0) return;
  win.setTitle('Sending playlists to CrateDigger…');
  const res = await sendToCrate(all);
  try { win.setTitle('Minapp'); } catch {}
  openCrate();
  dialog.showMessageBox(win, { message: `Sent ${res.sent} of ${all.length} playlists to CrateDigger`, detail: `About ${res.songs} songs. CrateDigger picks them up when it opens (it was just opened for you).` + (res.failed.length ? `\n\nNot sent, because they could not be read completely (try these again later):\n` + res.failed.slice(0, 10).map((f) => '• ' + f.name).join('\n') + (res.failed.length > 10 ? `\n…and ${res.failed.length - 10} more` : '') : '') });
}
// ---------- right-click a song: Export > Spotify / YouTube > playlist, Download > YouTube / CrateDigger ----------
// the song comes from the panel as { title, artist, t (the line shown), kind, uri, id, album, ms, list, i }
function songParts(s) {
  let title = String(s.title || ''), artist = String(s.artist || '');
  if (!title) { const t = String(s.t || '').replace(/^\d+\.\s+/, ''); const m = /^(.*) - ([^-]+)$/.exec(t); title = m ? m[1] : t; if (!artist && m) artist = m[2]; }
  const v = s.video || {};
  return { title: title.trim(), artist: artist.trim(), channel: String(v.channel || ''), ms: Number(s.ms || v.ms) || 0 };
}
const songYtId = (s) => (/^[\w-]{11}$/.test(String(s.id || '')) && (s.kind === 'youtube' || s.kind === 'ytmusic' || !trackIdOf(s.id)) ? String(s.id) : '');
async function findOnSpotify(w, tok) { // { uri, level } of the closest Spotify track, or uri ''
  const { best } = await searchSpotify(w, tok);
  return best && best.level !== 'none' ? { uri: best.best.uri, level: best.level } : { uri: '', level: 'none' };
}
ipcMain.handle('song:action', async (_e, action, song, target) => {
  song = song && typeof song === 'object' ? song : {}; target = String(target || '');
  const w = songParts(song);
  if (!w.title) return 'NO SONG';
  try {
    if (action === 'export-spotify') {
      const cfg = readCfg();
      if (!cfg.spotRefresh || !String(cfg.spotScope || '').includes('playlist-modify')) return 'CONNECT SPOTIFY (MENU > ACCOUNTS)';
      const tok = await spotAccessToken();
      let tid = song.kind === 'spotify' ? trackIdOf(song.uri) : trackIdOf(song.id), loose = false;
      if (!tid) { const f = await findOnSpotify(w, tok); if (!f.uri) return 'NOT FOUND ON SPOTIFY'; tid = trackIdOf(f.uri); loose = f.level === 'maybe'; }
      if (/:collection$/.test(target)) { await spotLibrary('PUT', tid); return 'ADDED TO LIKED SONGS' + (loose ? ' (CHECK MATCH)' : ''); }
      const pid = target.split(':').pop(), uris = ['spotify:track:' + tid];
      try { await spotSend('POST', `/playlists/${pid}/items`, tok, { uris }); } catch { await spotSend('POST', `/playlists/${pid}/tracks`, tok, { uris }); }
      spotLists = null;
      return 'ADDED TO SPOTIFY' + (loose ? ' (CHECK MATCH)' : '');
    }
    if (action === 'export-youtube') {
      if (!ytApi.canWrite()) return 'SIGN IN TO YOUTUBE (MENU > ACCOUNTS)';
      let vid = songYtId(song), loose = false;
      if (!vid) { const f = await findOnYouTube(w); if (!f.id) return 'NOT FOUND ON YOUTUBE'; vid = f.id; loose = f.level === 'maybe'; }
      if (target === 'LM') { await ytApi.addToLikes(vid); return 'SAVED TO MINAPP LIKES'; }
      await ytApi.addTo(target, vid); ytmLib = null;
      return 'ADDED TO YOUTUBE' + (loose ? ' (CHECK MATCH)' : '');
    }
    if (action === 'download-youtube') {
      if (downloading || copying) return 'A DOWNLOAD IS RUNNING';
      let vid = songYtId(song);
      if (!vid) { const f = await findOnYouTube(w); if (!f.id) return 'NOT FOUND ON YOUTUBE'; vid = f.id; }
      downloadCurrentYouTube({ v: vid, name: w.title }); // asks first, reports when done
      return 'DOWNLOADING...';
    }
    if (action === 'download-crate') {
      if (!crateInstalled()) { const r = await dialog.showMessageBox(win, { type: 'info', buttons: ['Get CrateDigger', 'Cancel'], defaultId: 0, cancelId: 1, message: 'CrateDigger is not installed on this Mac' }); if (r.response === 0) shell.openExternal(CRATE_PAGE); return null; }
      writeCsv([{ title: w.title, artist: w.artist, artists: song.artists || w.artist, album: song.album || '', uri: song.kind === 'spotify' ? song.uri : '', released: song.released || '', ms: song.ms || 0, video: song.video }], 'Minapp songs', true);
      openCrate();
      return 'SENT TO CRATEDIGGER';
    }
  } catch (e) { log('song action ' + action + ': ' + ((e && e.message) || e)); return e && e.auth ? 'CONNECT AGAIN (MENU > ACCOUNTS)' : e && e.limit ? 'SPOTIFY IS BUSY, TRY LATER' : 'DID NOT WORK'; }
  return null;
});
ipcMain.handle('lists:action', async (_e, action, kind, id, name) => {
  kind = String(kind); id = String(id || ''); const nm = String(name || 'Playlist').slice(0, 100);
  try {
    if (action === 'delete') return await deleteList(kind, id, nm);
    if (action === 'crate-remove') return await takeBackFromCrate([nm]);
    if (action === 'crate-current') return await exportCurrentToCrate();
    if (action === 'port-crate' && crateInstalled()) return await sendOneToCrate({ kind, id, name: nm });
    if (action === 'csv' || action === 'port-crate') return csvWords(await exportCsv(kind, id, nm));
    if ((copying || downloading) && (action.startsWith('port-') || (action === 'download' && kind !== 'local'))) return 'A DOWNLOAD IS RUNNING';
    if (action === 'port-sorted' && !readCfg().expOn) { experimentalMenu(); return null; }
    if (action.startsWith('port-')) { await listsPlay('copy-' + kind, id, nm, action.slice(5)); return null; }
    if (action === 'download') {
      if (kind === 'soundcloud') return void (await listsPlay('copy-soundcloud', id, nm, 'download'));
      if (kind === 'spotify') { if (!readCfg().expOn) { experimentalMenu(); return null; } return void (await listsPlay('copy-spotify', id, nm, 'spotdl')); }
      if (kind === 'local') return 'ALREADY ON THIS COMPUTER';
      let target = null;
      if (kind === 'youtube') target = { ids: await ytApi.videoIds(id), name: nm };
      else if (kind === 'ytsaved') { const l = (readCfg().ytLists || []).find((x) => x.name === id); if (l) target = { ids: l.ids, name: l.name }; }
      else if (kind === 'ytmusic') target = { list: id === 'LM' ? 'LL' : id, name: nm };
      else if (kind === 'ytlink') target = readCfg().yt;
      if (!target) return 'NOTHING TO DOWNLOAD';
      return void (await downloadCurrentYouTube(target));
    }
  } catch (e) { log('list action failed: ' + e.message); dialog.showMessageBox(win, { type: 'error', message: 'That did not work', detail: String(e.message || e) }); }
  return null;
});
ipcMain.handle('lists:found', async (_e, r) => {
  if (!r || typeof r !== 'object') return;
  if (r.kind === 'spotify') return playSpotifyContext(String(r.uri || ''), String(r.ctx || ''));
  if (r.kind === 'youtube' && Array.isArray(r.all)) { // the chosen video first, then the other results
    const ids = r.all.filter((x) => /^[\w-]{11}$/.test(x)), k = ids.indexOf(r.id);
    writeCfg({ yt: { ids: k > 0 ? [...ids.slice(k), ...ids.slice(0, k)] : ids, list: null, v: null, name: 'Search results' } });
    return setSource('youtube');
  }
  if (r.kind === 'local') return playLocal(String(r.list || ''), Number(r.i) || 0);
  if (r.kind === 'soundcloud') return Array.isArray(r.tracks) ? playSoundCloud('search', 'SoundCloud search', Math.max(0, Number(r.i) || 0), r.tracks) : playSoundCloud(String(r.list || ''), 'SoundCloud', Number(r.i) || 0);
  if (r.kind === 'ytmusic' && /^[\w-]{11}$/.test(String(r.id))) return playYtMusic('watch?v=' + r.id + (r.list ? '&list=' + encodeURIComponent(r.list) : ''));
});
// ---------- YouTube Music's own library, read through its window (signed in there) with the page's own API ----------
let ytmLib = null;
// The hidden YouTube Music page is a whole web app running out of sight (it made Minapp slow): once nothing has
// asked it anything for a minute it is closed again, unless it is on screen or is what's playing.
let ytmIdle = null;
function ytmRest() {
  clearTimeout(ytmIdle);
  ytmIdle = setTimeout(() => { try { if (ytmWin && !ytmWin.isDestroyed() && !ytmWin.isVisible() && source !== 'ytmusic') ytmWin.destroy(); } catch {} }, 60000);
}
async function ytmBrowse(body) {
  await openYouTubeMusic(true);
  ytmRest();
  for (let i = 0; i < 40 && ytmWin && ytmWin.webContents.isLoading(); i++) await new Promise((r) => setTimeout(r, 250));
  for (let i = 0; i < 6; i++) {
    if (!ytmWin) return { err: 'closed' };
    const res = await ytmRun(body);
    if (res.err !== 'loading') return res;
    await new Promise((r) => setTimeout(r, 1500)); // the page is still starting
  }
  return { err: 'loading' };
}
function ytmRun(body) {
  return ytmWin.webContents.executeJavaScript(`(async (body) => {
    const stop = new AbortController(); setTimeout(() => stop.abort(), 12000);
    const cfg = window.ytcfg; if (!cfg || !cfg.get) return { err: 'loading' };
    const sap = (document.cookie.match(/(?:^|; )(?:__Secure-3PAPISID|SAPISID)=([^;]+)/) || [])[1];
    if (!sap) return { err: 'signin' };
    const ts = Math.floor(Date.now() / 1000), origin = 'https://music.youtube.com';
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(ts + ' ' + sap + ' ' + origin));
    const hash = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const r = await fetch('/youtubei/v1/browse?prettyPrint=false', { method: 'POST', credentials: 'include', signal: stop.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'SAPISIDHASH ' + ts + '_' + hash, 'X-Origin': origin, 'X-Goog-AuthUser': '0' },
      body: JSON.stringify({ context: cfg.get('INNERTUBE_CONTEXT'), ...body }) });
    if (!r.ok) return { err: 'HTTP ' + r.status };
    return { json: await r.json() };
  })(${JSON.stringify(body)})`, true).catch((e) => ({ err: e.message }));
}
// every object in a JSON tree that has the given key
function findAll(o, key, out = []) {
  if (!o || typeof o !== 'object') return out;
  if (Array.isArray(o)) { for (const x of o) findAll(x, key, out); return out; }
  for (const k of Object.keys(o)) { if (k === key) out.push(o[k]); else findAll(o[k], key, out); }
  return out;
}
const runsText = (t) => (t && (t.simpleText || (t.runs || []).map((r) => r.text).join(''))) || '';
let ytmBusy = null;
function ytmSoon(force) {
  if (!force && ytmLib && Date.now() - ytmLib.at < 5 * 60000) return ytmLib.data;
  if (!ytmBusy) {
    const give = new Promise((r) => setTimeout(() => r(null), 25000)); // give up after 25 s
    ytmBusy = Promise.race([ytmPlaylists(true).catch((e) => ({ signedIn: false, items: [], error: e.message })), give])
      .then((d) => { if (!d) { ytmLib = { at: Date.now(), data: { signedIn: true, items: [], error: 'timeout' } }; log('yt music playlists: timed out'); } })
      .finally(() => { ytmBusy = null; });
  }
  return ytmLib ? { ...ytmLib.data, loading: true } : { signedIn: true, items: [], loading: true };
}
async function ytmPlaylists(force) {
  if (!force && ytmLib && Date.now() - ytmLib.at < 5 * 60000) return ytmLib.data;
  const res = await ytmBrowse({ browseId: 'FEmusic_liked_playlists' });
  let data;
  if (res.err) data = { signedIn: res.err !== 'signin', items: [], error: res.err };
  else {
    const items = [];
    for (const it of findAll(res.json, 'musicTwoRowItemRenderer')) {
      const bid = it.navigationEndpoint && it.navigationEndpoint.browseEndpoint && it.navigationEndpoint.browseEndpoint.browseId;
      if (bid && bid.startsWith('VL') && !items.some((x) => x.id === bid.slice(2))) items.push({ id: bid.slice(2), name: runsText(it.title) || 'Playlist' });
    }
    data = { signedIn: true, items };
  }
  log('yt music playlists: ' + (data.error || data.items.length));
  ytmLib = { at: Date.now(), data };
  return data;
}
async function ytmSongs(id) {
  const out = [];
  let res = await ytmBrowse({ browseId: 'VL' + id });
  for (let page = 0; page < 15 && res && res.json; page++) { // about 100 songs per page
    for (const it of findAll(res.json, 'musicResponsiveListItemRenderer')) {
      const cols = (it.flexColumns || []).map((c) => runsText(c.musicResponsiveListItemFlexColumnRenderer && c.musicResponsiveListItemFlexColumnRenderer.text));
      const vid = (it.playlistItemData && it.playlistItemData.videoId) || (findAll(it, 'videoId')[0]);
      if (vid && cols[0]) out.push({ t: cols[0] + (cols[1] ? ' - ' + cols[1] : ''), title: cols[0], artist: cols[1] || '', kind: 'ytmusic', id: vid, list: id });
    }
    const token = findAll(res.json, 'continuationCommand').map((c) => c.token).find(Boolean) || findAll(res.json, 'nextContinuationData').map((c) => c.continuation).find(Boolean);
    if (!token) break;
    if (page === 14) { out.partial = true; break; }
    res = await ytmBrowse({ continuation: token });
  }
  if (!res || !res.json) throw Object.assign(new Error('YouTube Music: ' + ((res && res.err) || 'no answer')), { auth: !!res && res.err === 'signin' });
  return out;
}

// the ADD button: the playing song goes into the playlist picked in the library
ipcMain.handle('lists:addcurrent', async (_e, kind, id) => {
  try {
    if (kind === 'spotify') {
      const st = (await spotifyState()) || {};
      const tid = trackIdOf(st.id) || await apiTrackId(st.title);
      if (!tid || source !== 'spotify') return 'PLAY A SPOTIFY SONG FIRST';
      const tok = await spotAccessToken();
      if (/:collection$/.test(id)) { await spotLibrary('PUT', tid); return 'ADDED TO LIKED SONGS'; }
      const pid = String(id).split(':').pop(), uris = ['spotify:track:' + tid];
      try { await spotSend('POST', `/playlists/${pid}/items`, tok, { uris }); } catch { await spotSend('POST', `/playlists/${pid}/tracks`, tok, { uris }); }
      return 'ADDED';
    }
    if (kind === 'youtube' || kind === 'ytmusic') {
      const vid = source === 'youtube' ? ytState.id : source === 'ytmusic' ? ytmState.id : '';
      if (!/^[\w-]{11}$/.test(String(vid || ''))) return 'PLAY A YOUTUBE SONG FIRST';
      if (!ytApi.canWrite()) return 'SIGN IN TO YOUTUBE FIRST';
      if (id === 'LM') { await ytApi.addToLikes(vid); return 'SAVED TO MINAPP LIKES'; }
      await ytApi.addTo(id, vid); ytmLib = null;
      return 'ADDED';
    }
    if (kind === 'local') {
      const p = localMeta.path;
      if (!p || !fs.existsSync(p) || source !== 'local') return 'PLAY A LOCAL SONG FIRST';
      const d = path.join(library.dir, library.safeName(id));
      fs.mkdirSync(d, { recursive: true });
      const to = path.join(d, path.basename(p));
      if (path.dirname(p) === d) return 'ALREADY IN IT';
      if (!fs.existsSync(to)) fs.copyFileSync(p, to);
      return 'ADDED';
    }
    return 'PICK A PLAYLIST';
  } catch (e) { log('add failed: ' + ((e && e.message) || e)); return 'COULD NOT ADD'; }
});

// YouTube Music: switch to it and open a playlist or song in its window (it starts playing there)
async function playYtMusic(what) {
  await setSource('ytmusic');
  if (ytmWin) ytmWin.loadURL('https://music.youtube.com/' + what);
}
async function listsPlay(kind, id, name, preTo) {
  if (kind.startsWith('copy-')) {
    if (copying || downloading) return;
    const what = kind.slice(5), nm = String(name || 'Playlist').slice(0, 100);
    // where to: every service except the one the list comes from
    const group = what === 'spotify' ? 'spotify' : what === 'soundcloud' ? 'soundcloud' : 'youtube';
    const labels = { spotify: 'Spotify', youtube: 'YouTube (and YT Music)', soundcloud: 'SoundCloud', download: 'Download to this computer (best quality)', sorted: 'A sorted copy on Spotify (experimental)', spotdl: 'Download to this computer (experimental)', crate: 'Export to CrateDigger' };
    const targets = Object.keys(labels).filter((x) => ((x === 'sorted' || x === 'spotdl') ? group === 'spotify' && readCfg().expOn : x === 'crate' ? true : x !== group && (x !== 'download' || group === 'soundcloud')));
    // a drop-down menu at the pointer (not a dialog): every option for this list, experimental ones when unlocked
    const to = preTo && targets.includes(preTo) ? preTo : preTo ? null : await new Promise((resolve) => {
      let picked = false;
      const pick = (v) => () => { picked = true; resolve(v); };
      const items = [{ label: `"${nm.slice(0, 40)}"`, enabled: false }, { type: 'separator' },
        ...targets.map((x) => ({ label: (['spotify', 'youtube', 'soundcloud'].includes(x) ? 'Copy to ' : '') + labels[x], click: pick(x) }))];
      if (group === 'spotify' && !readCfg().expOn) items.push({ type: 'separator' }, { label: 'Unlock experimental options…', click: () => { picked = true; resolve(null); experimentalMenu(); } });
      items.push({ type: 'separator' }, { label: 'Cancel', click: pick(null) });
      stopDrags(); menuAt = Date.now();
      Menu.buildFromTemplate(items).popup({ window: win, callback: () => { stopDrags(); menuAt = Date.now(); try { win.webContents.send('win:release'); } catch {} if (!picked) resolve(null); } });
    });
    if (!to) { if (preTo) dialog.showMessageBox(win, { message: 'That list is already on ' + ({ spotify: 'Spotify', youtube: 'YouTube', soundcloud: 'SoundCloud' }[preTo] || 'that service') }); return; }
    if (to === 'crate') { const k = what === 'ytmusic' ? 'ytmusic' : what; if (crateInstalled()) await sendOneToCrate({ kind: k, id, name: nm }); else await exportCsv(k, id, nm); return; }
    if (to === 'spotdl') return spotDownload(/^spotify:user:/.test(id) ? 'liked' : String(id).split(':').pop(), nm);
    if (to === 'sorted') return spotSortedCopy(/^spotify:user:/.test(id) ? 'liked' : String(id).split(':').pop(), nm);
    if (to === 'download') {
      let tr;
      try { tr = await scTracksCached(id); } catch (e) { return dialog.showMessageBox(win, { type: 'error', message: 'Could not read that SoundCloud list', detail: e.message }); }
      return downloadSoundCloud({ name: nm, tracks: tr });
    }
    const from = what === 'ytmusic' ? 'youtube' : what, fid = what === 'ytmusic' && id === 'LM' ? 'LL' : id;
    if (to === 'spotify') return copyToSpotify(from, fid, nm);
    if (to === 'youtube') return copyToYouTube(group === 'spotify' ? (/^spotify:user:/.test(id) ? 'liked' : String(id).split(':').pop()) : id, nm, group);
    return copyToSoundCloud(from, fid, nm);
  }
  if (kind === 'soundcloud') return playSoundCloud(String(id || ''), String(name || 'SoundCloud'));
  if (kind === 'scsignin') return scSignIn();
  if (kind === 'scsignintoken') return scSignInToken();
  if (kind === 'scaddlink') return scAddLink();
  if (kind === 'ytsaved') { const l = (readCfg().ytLists || []).find((x) => x.name === id); if (l) { writeCfg({ yt: { ids: l.ids, list: null, v: null, name: l.name } }); await setSource('youtube'); } return; }
  if (kind === 'spotify') return playSpotifyContext(String(id || ''));
  if (kind === 'youtube') { const p = ytApi.playlists().find((x) => x.id === id); if (p) await playMyPlaylist(p); return; }
  if (kind === 'ytmusic') return playYtMusic('watch?list=' + encodeURIComponent(String(id || '')));
  if (kind === 'ytlink') return setSource('youtube');
  if (kind === 'local') return playLocal(String(id || ''));
  if (kind === 'ytsignin') return ytApi.signIn();
  if (kind === 'ytmsignin') { await openYouTubeMusic(false); ytmLib = null; return; } // sign in inside YouTube Music's own window
  if (kind === 'spotconnect') return connectSpotifyQueue().then(() => { spotLists = null; });
}
ipcMain.handle('lists:play', (_e, kind, id, name) => listsPlay(String(kind), id, name));
ipcMain.handle('spotlists:play', (_e, uri) => playSpotifyContext(String(uri || '')));
ipcMain.on('spotlists:connect', () => { connectSpotifyQueue().then(() => { spotLists = null; }); });

// Cover of a track through Spotify's public oEmbed address (no login). The first call starts the lookup and returns nothing;
// the next state poll finds it in the cache.
function spotCover(id) {
  const m = /^(?:spotify:track:)?([A-Za-z0-9]{22})$/.exec(String(id));
  if (!m) return '';
  const k = m[1];
  if (oembedCache.has(k)) return oembedCache.get(k);
  oembedCache.set(k, ''); // marks "looking"
  fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent('spotify:track:' + k))
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
    .then((j) => { const u = String(j.thumbnail_url || ''); if (SPOT_IMG.test(u)) oembedCache.set(k, u); else log('cover: unexpected address ' + u.slice(0, 80)); })
    .catch((e) => { setTimeout(() => oembedCache.delete(k), 30000); log('cover lookup failed: ' + ((e && e.message) || e)); }); // offline: ask again in 30 s, not on every poll
  if (oembedCache.size > 200) oembedCache.delete(oembedCache.keys().next().value);
  return '';
}

// ---------- Spotify: heart button = add to / remove from Liked Songs ----------
const likedCache = new Map(); // track id -> true/false (absent = not asked yet)
const trackIdOf = (id) => { const m = /([A-Za-z0-9]{22})$/.exec(String(id || '')); return m ? m[1] : null; };
async function spotLibrary(method, tid) { // Spotify's newer /me/library address first, the older /me/tracks one as fallback
  const tok = await spotAccessToken();
  if (!tok) { const e = new Error('login'); e.login = true; throw e; }
  const H = { Authorization: 'Bearer ' + tok };
  const tries = method === 'GET'
    ? [`/me/library/contains?uris=${encodeURIComponent('spotify:track:' + tid)}`, `/me/tracks/contains?ids=${tid}`]
    : [`/me/library?uris=${encodeURIComponent('spotify:track:' + tid)}`, `/me/tracks?ids=${tid}`];
  let last = 0;
  for (const t of tries) {
    const r = await fetch('https://api.spotify.com/v1' + t, { method, headers: H });
    last = r.status;
    if (r.ok) return method === 'GET' ? !!(await r.json())[0] : true;
    if (r.status === 401 || r.status === 403) { const e = new Error('scope'); e.scope = true; throw e; }
    if (r.status === 429) throw new Error('Spotify is busy, try again in a moment');
  }
  throw new Error('Spotify answered HTTP ' + last);
}
function checkLiked(id) {
  const tid = trackIdOf(id);
  if (!tid || likedCache.has(tid) || !readCfg().spotRefresh || !String(readCfg().spotScope || '').includes('user-library-read')) return;
  likedCache.set(tid, false); // marks "asking"
  spotLibrary('GET', tid).then((v) => likedCache.set(tid, v)).catch((e) => { setTimeout(() => { if (likedCache.get(tid) === false) likedCache.delete(tid); }, 30000); log('liked check failed: ' + e.message); }); // ask again in 30 s, not on every poll
  if (likedCache.size > 100) likedCache.delete(likedCache.keys().next().value);
}
// the playing song's Spotify id from the Web API (needed on Windows, whose media controls only give title and artist)
async function apiTrackId(title) {
  if (spotCur && title && spotCur.title === norm(title)) return spotCur.id;
  try {
    const tok = await spotAccessToken();
    if (!tok) return null;
    const r = await fetch('https://api.spotify.com/v1/me/player/currently-playing', { headers: { Authorization: 'Bearer ' + tok } });
    if (r.status !== 200) { log('currently-playing: HTTP ' + r.status); return null; }
    const j = await r.json();
    if (!j.item || !j.item.id) return null;
    spotCur = { title: norm(j.item.name), id: j.item.id, album: (j.item.album && j.item.album.name) || '' };
    return j.item.id;
  } catch (e) { log('currently-playing error: ' + e.message); return null; }
}
let likeBusy = false;
async function toggleLike() {
  if (likeBusy) return;
  likeBusy = true;
  try {
    const st = (await spotifyState()) || {};
    const cfg = readCfg();
    if (!cfg.spotRefresh || !String(cfg.spotScope || '').includes('user-library-modify')) {
      const r = await dialog.showMessageBox(win, { type: 'info', buttons: ['Connect Spotify', 'Cancel'], defaultId: 0, cancelId: 1, message: 'The heart needs Spotify connected' + (cfg.spotRefresh ? ' once more' : ''),
        detail: cfg.spotClientId ? 'It lets Minapp add songs to your Liked Songs. Your Spotify app Client ID is kept, so this is one click and a browser approval.'
          : 'It lets Minapp add songs to your Liked Songs. The first time, Minapp shows how to make a free Spotify app Client ID (a few minutes, once).' });
      if (r.response === 0) { await connectSpotifyQueue(); }
      return;
    }
    let tid = trackIdOf(st.id) || await apiTrackId(st.title);
    if (!tid) { dialog.showMessageBox(win, { message: 'Nothing to like', detail: st.title ? 'Spotify did not say which song is playing. Try again in a few seconds.' : 'Start a Spotify song first.' }); return; }
    let was = likedCache.get(tid);
    if (was === undefined) was = await spotLibrary('GET', tid);
    await spotLibrary(was ? 'DELETE' : 'PUT', tid);
    likedCache.set(tid, !was);
    log((was ? 'unliked ' : 'liked ') + tid);
  } catch (e) {
    if (e.scope || e.login) { writeCfg({ spotScope: null }); dialog.showMessageBox(win, { message: 'Spotify needs to be connected again', detail: 'Use the heart once more and choose Connect Spotify.' }); }
    else dialog.showMessageBox(win, { type: 'warning', message: 'Could not update Liked Songs', detail: String((e && e.message) || e) });
  } finally { likeBusy = false; }
}
ipcMain.handle('spotify:like', () => toggleLike());
// the LIKE button of the queue: Spotify likes the song, YouTube saves it to "Minapp likes", a local song is copied to "Liked"
ipcMain.handle('queue:like', async () => {
  try {
    if (source === 'spotify') { await toggleLike(); return 'LIKED SONGS UPDATED'; }
    if (source === 'local') {
      const p = localMeta.path;
      if (!p || !fs.existsSync(p)) return 'NOTHING TO SAVE';
      const d = path.join(app.getPath('userData'), 'library', 'Liked');
      fs.mkdirSync(d, { recursive: true });
      const to = path.join(d, path.basename(p));
      if (path.dirname(p) === d) return 'ALREADY IN LIKED';
      if (!fs.existsSync(to)) fs.copyFileSync(p, to);
      return 'SAVED TO LIKED';
    }
    if (source === 'youtube') {
      if (!ytState.id) return 'NOTHING TO SAVE';
      if (!ytApi.canWrite()) return 'SIGN IN TO YOUTUBE FIRST';
      await ytApi.addToLikes(ytState.id);
      return 'SAVED TO MINAPP LIKES';
    }
    return 'NOT FOR THIS SOURCE';
  } catch (e) { log('like failed: ' + ((e && e.message) || e)); return 'COULD NOT SAVE'; }
});

// Remember what played. When the song changes it also works out whether we moved forward through the queue
// (the skipped songs go to the history) or back through the history (they return to the front of the queue).
function trackHistory(st) {
  const prev = prevSong;
  prevSong = { id: st.id, title: st.title, artist: st.artist, duration: st.duration };
  if (!prev) return;
  const items = spotifyQueue.items;
  const k = items.findIndex((x) => norm(x.title) === norm(st.title));
  if (k >= 0) {
    history.push(prev, ...items.slice(0, k));
    spotifyQueue.items = items.slice(k + 1);
  } else {
    const h = history.map((x) => norm(x.title)).lastIndexOf(norm(st.title));
    if (h >= 0) {
      spotifyQueue.items = [...history.slice(h + 1), prev, ...items];
      history = history.slice(0, h);
    } else history.push(prev);
  }
  history = history.slice(-30);
}

// ---------- YouTube source ----------
// A small embedded YouTube player (the official IFrame player) does the playing.
// It stays a visible window because YouTube's rules don't allow a hidden player.
function startYtServer() {
  return new Promise((resolve) => {
    if (ytServer) return resolve();
    ytServer = http.createServer((req, resp) => {
      if (req.url.split('?')[0] === '/yt.html') {
        resp.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        resp.end(fs.readFileSync(path.join(__dirname, 'yt.html')));
      } else { resp.writeHead(404); resp.end(); }
    });
    ytServer.listen(0, '127.0.0.1', () => { ytPort = ytServer.address().port; resolve(); });
  });
}

function parseYouTube(text) {
  let u;
  try { u = new URL(String(text).trim()); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  if (host !== 'youtube.com' && host !== 'youtu.be') return null;
  const list = u.searchParams.get('list');
  let v = u.searchParams.get('v');
  if (host === 'youtu.be') v = u.pathname.slice(1) || v;
  if (!list && !v) return null;
  return { list: list || null, v: list ? null : v };
}

async function openYouTube(target) {
  await startYtServer();
  const qs = new URLSearchParams();
  if (target.list) qs.set('list', target.list);
  if (target.v) qs.set('v', target.v);
  qs.set('n', String(Date.now())); // always a fresh page, also when only the part after # differs
  // a long list goes after the #: that part stays in the window, while a long address would be refused by the little server
  const url = `http://localhost:${ytPort}/yt.html?${qs}` + (target.ids ? '#ids=' + target.ids.join(',') : '');
  ytState = { status: 'closed' };
  if (!ytWin) {
    ytWin = new BrowserWindow({
      width: 340, height: 230, minWidth: 200, minHeight: 200, title: 'YouTube', icon: path.join(__dirname, isWin ? 'icon.ico' : 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'yt-preload.js'), contextIsolation: true, backgroundThrottling: false },
    });
    ytWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    ytWin.on('closed', () => { ytWin = null; ytState = { status: 'closed' }; if (source === 'youtube') applyAudio(); });
    ytWin.setMenuBarVisibility(false);
    // under the player; where that does not fit on the screen, beside it
    const b = win.getBounds(), d = screen.getDisplayMatching(b).workArea, yb = ytWin.getBounds(), G = 12;
    let x = b.x, y = b.y + b.height + G;
    if (y + yb.height > d.y + d.height) { y = b.y; x = b.x + b.width + G + yb.width <= d.x + d.width ? b.x + b.width + G : b.x - G - yb.width; }
    ytWin.setPosition(Math.max(d.x, Math.min(x, d.x + d.width - yb.width)), Math.max(d.y, Math.min(y, d.y + d.height - yb.height)));
  }
  ytWin.webContents.once('did-finish-load', () => { if (eqOn || vizOn) setTimeout(applyAudio, 1500); });
  ytWin.loadURL(url);
  if (readCfg().ytHidden) ytWin.hide(); else ytWin.show();
}

// Small window with a text box, prefilled from the clipboard when it holds a YouTube link.
let askWin = null; // one question at a time: asking again brings the open one to the front
function askText({ title, label, placeholder = '', value = '', button = 'OK' }) {
  if (askWin && !askWin.isDestroyed()) { askWin.show(); askWin.focus(); return Promise.resolve(null); }
  return new Promise((resolve) => {
    const pw = askWin = new BrowserWindow({
      width: 480, height: 160, resizable: false, minimizable: false, maximizable: false,
      title, alwaysOnTop: true, autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'prompt-preload.js'), contextIsolation: true },
    });
    pw.setMenuBarVisibility(false);
    pw.loadFile(pagePath('prompt.html'), { query: { t: title, l: label, p: placeholder, v: value, b: button } });
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      ipcMain.removeListener('prompt:submit', onSubmit);
      ipcMain.removeListener('prompt:cancel', onCancel);
      if (askWin === pw) askWin = null;
      if (!pw.isDestroyed()) pw.close();
      resolve(val);
    };
    const onSubmit = (e, text) => { if (e.sender === pw.webContents) finish(text); };
    const onCancel = (e) => { if (e.sender === pw.webContents) finish(null); };
    ipcMain.on('prompt:submit', onSubmit);
    ipcMain.on('prompt:cancel', onCancel);
    pw.on('closed', () => finish(null));
  });
}

// Small window with a text box, prefilled from the clipboard when it holds a YouTube link.
function askForLink() {
  const clip = clipboard.readText();
  return askText({
    title: 'YouTube link', label: 'Paste a YouTube playlist or video link:',
    placeholder: 'https://www.youtube.com/playlist?list=…', value: parseYouTube(clip) ? clip.trim() : '', button: 'Play',
  });
}

// Ask for a link and remember it. Returns true if we now have a valid one.
async function chooseYouTube() {
  const text = await askForLink();
  if (!text) return false;
  const target = parseYouTube(text);
  if (!target) {
    dialog.showMessageBox({
      type: 'warning', message: "That doesn't look like a YouTube link",
      detail: 'Paste a playlist or video link, e.g. https://www.youtube.com/playlist?list=… or https://www.youtube.com/watch?v=…',
    });
    return false;
  }
  writeCfg({ yt: target });
  return true;
}

// The video can be hidden: it keeps playing, only the window goes away.
function setYtHidden(h) {
  writeCfg({ ytHidden: !!h });
  if (ytWin && source === 'youtube') { if (h) ytWin.hide(); else ytWin.show(); }
  buildMenu();
}

// ---------- YouTube account + YouTube Music (experiment) ----------
// Sign-in goes through the user's normal browser (see ytapi.js); the playlists it lists are played by the YouTube player.
const ytApi = require('./ytapi').create({
  shell, dialog, readCfg, writeCfg, askText, log, getWin: () => win, onChange: () => buildMenu(),
});

async function playMyPlaylist(p) {
  try {
    const ids = await ytApi.videoIds(p.id);
    if (!ids.length) { dialog.showMessageBox(win, { message: `"${p.title}" has no videos`, detail: 'Nothing to play.' }); return; }
    writeCfg({ yt: { ids, list: null, v: null, name: p.title } });
    await setSource('youtube');
  } catch (e) {
    dialog.showMessageBox(win, { type: 'warning', message: 'Could not open that playlist', detail: String((e && e.message) || e) });
  }
}

function accountMenu() {
  if (!ytApi.signedIn()) return [{ label: 'Sign in with your browser…', click: () => ytApi.signIn() }];
  const pl = ytApi.playlists();
  return [
    { label: 'Signed in to YouTube', enabled: false },
    { label: ytApi.loading() ? 'Loading playlists…' : (ytApi.error() ? 'Could not load: ' + ytApi.error().slice(0, 60) : 'Your playlists'), enabled: false },
    ...pl.map((p) => ({ label: p.title + (p.count != null ? ` (${p.count})` : ''), click: () => playMyPlaylist(p) })),
    { type: 'separator' },
    { label: 'Refresh playlists', click: () => ytApi.refreshPlaylists() },
    { label: 'Sign out', click: () => ytApi.signOut() },
  ];
}

async function openYouTubeMusic(hidden) {
  if (ytmWin && !hidden && !ytmWin.isVisible()) ytmWin.show(); // it may have been opened out of sight to read the library
  if (!ytmWin) {
    ytmWin = new BrowserWindow({
      show: !hidden, width: 1000, height: 700, minWidth: 400, minHeight: 300, title: 'YouTube Music', icon: path.join(__dirname, isWin ? 'icon.ico' : 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'ytm-preload.js'), contextIsolation: true, backgroundThrottling: false },
    });
    ytmWin.setMenuBarVisibility(false);
    ytmWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\/(music|accounts)\.(youtube|google)\.com\//.test(url)) ytmWin.loadURL(url); return { action: 'deny' }; });
    ytmWin.on('closed', () => { ytmWin = null; ytmState = { status: 'closed' }; if (source === 'ytmusic') applyAudio(); });
    ytmWin.webContents.once('did-finish-load', () => { if (eqOn || vizOn) setTimeout(applyAudio, 1500); });
    ytmWin.loadURL('https://music.youtube.com/');
  }
  if (hidden) return; // reading the library in the background: stay out of sight
  ytmWin.show();
  ytmWin.focus();
}

ipcMain.on('ytm:state', (_e, s) => { ytmState = s || { status: 'closed' }; });

// ---------- Local playlists + YouTube download (personal use) ----------
const library = require('./library').create({ dir: path.join(app.getPath('userData'), 'library'), binDir: path.join(app.getPath('userData'), 'bin'), log });
const { songInfo, albumInfo } = require('./songinfo');
const matcher = require('./matcher');

async function playLocal(name, start = 0) {
  const tracks = library.tracks(name);
  if (!tracks.length) { dialog.showMessageBox(win, { message: `"${name}" has no songs yet` }); return; }
  return startLocal(tracks, name, start, null);
}
async function startLocal(tracks, name, start, scList) {
  scNow = scList || null;
  try { await runCapture(null); } catch {}
  await spotifyCmd('pause');
  if (ytWin) { ytWin.webContents.send('yt:cmd', 'pause'); ytWin.hide(); }
  if (ytmWin) { ytmWin.webContents.send('ytm:cmd', 'pause'); ytmWin.hide(); }
  localList = tracks; localName = name; if (!scList) writeCfg({ localPlaylist: name });
  source = 'local'; writeCfg({ source });
  localState = { status: 'closed' };
  if (!localWin) {
    localWin = new BrowserWindow({ show: false, width: 200, height: 100, webPreferences: { preload: path.join(__dirname, 'local-preload.js'), contextIsolation: true, backgroundThrottling: false } });
    localWin.on('closed', () => { localWin = null; localState = { status: 'closed' }; });
    await localWin.loadFile(pagePath('local.html'));
  }
  localWin.webContents.send('local:cmd', 'load', { tracks, start });
  await applyAudio();
}

async function importIntoPlaylist(folderMode) {
  const r = await dialog.showOpenDialog(win, folderMode
    ? { title: 'Import a folder of music', properties: ['openDirectory'] }
    : { title: 'Import music', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'aac', 'opus', 'ogg', 'oga', 'webm', 'wav', 'flac'] }] });
  if (r.canceled || !r.filePaths.length) return;
  let name, files;
  if (folderMode) { name = path.basename(r.filePaths[0]); files = library.audioIn(r.filePaths[0]); }
  else {
    name = await askText({ title: 'Playlist name', label: 'Add these songs to which playlist?', value: localName || 'My music', button: 'Import' });
    if (!name) return;
    files = r.filePaths;
  }
  const n = library.importFiles(name, files);
  dialog.showMessageBox(win, { message: n ? `Added ${n} song${n === 1 ? '' : 's'} to "${library.safeName(name)}"` : 'Nothing new to add', detail: n ? '' : 'The files were already there, or are not audio files.' });
  buildMenu();
}

// ---------- Updates (GitHub Releases) ----------
const updater = require('./updater');
// Where an update or an earlier version is written: on a Mac the copy outside the engine (made from the running code first)
function codeDir() {
  if (!inMacBundle) return __dirname;
  if (__dirname !== extDir) { fs.rmSync(extDir, { recursive: true, force: true }); fs.cpSync(__dirname, extDir, { recursive: true }); }
  stampExt();
  return extDir;
}
function stampExt() { if (inMacBundle) { try { fs.writeFileSync(path.join(extDir, '.base'), global.__minappBase || ''); fs.rmSync(path.join(extDir, '.starting'), { force: true }); } catch {} } }
if (updater.cleanupOld) updater.cleanupOld(__dirname); // files an earlier update could not overwrite while they were in use
let updateInfo = null, updating = false;
async function checkForUpdate(manual) {
  if (updating) return;
  let info;
  try { info = await updater.check(appVersion()); }
  catch (e) {
    log('update check failed: ' + e.message);
    if (manual) dialog.showMessageBox(win, { type: 'error', message: 'Could not check for updates', detail: 'Check your internet connection and try again.\n\n' + e.message });
    return;
  }
  writeCfg({ updCheck: Date.now() });
  updateInfo = info.newer ? info : null; buildMenu();
  if (win && !win.isDestroyed()) win.webContents.send('update:available', updateInfo ? updateInfo.latest : null);
  if (!info.newer) {
    if (manual) dialog.showMessageBox(win, { message: `Minapp is up to date (version ${appVersion()})`, detail: info.none ? 'No release has been published on GitHub yet.' : '' });
    return;
  }
  if (!manual) { // the light bulb shows it (no Windows/Mac notification)
    return;
  }
  await installUpdate();
}
// Windows: the Spotify/volume helper (PowerShell) keeps skinvol.dll open, which blocks replacing it; stop it first
// (psCall leaves it stopped while an update runs)
async function stopHelper() {
  await endJump();
  if (!psProc) return;
  const p = psProc;
  await new Promise((r) => { p.once('exit', r); try { p.kill(); } catch { r(); } setTimeout(r, 4000); });
}
const versionsDir = () => path.join(app.getPath('userData'), 'versions');
// Settings > Go back to an earlier version: the last 3 versions are kept by the updater
async function goBackTo(v) {
  if (updating) return;
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: [`Go back to ${v}`, 'Cancel'], defaultId: 1, cancelId: 1,
    message: `Go back to Minapp ${v}?`, detail: `You have ${appVersion()}, which is saved too, so you can return to it the same way. Settings, skins and the library are kept. Minapp restarts.` });
  if (r.response !== 0) return;
  updating = true;
  try {
    await stopHelper();
    await updater.restore(v, appVersion(), codeDir(), versionsDir()); stampExt();
    log('went back to ' + v);
    app.relaunch(); app.exit(0);
  } catch (e) {
    updating = false;
    dialog.showMessageBox(win, { type: 'error', message: 'Could not go back', detail: String((e && e.message) || e) });
  }
}
async function installUpdate() {
  const info = updateInfo; if (!info || updating) return;
  const notes = info.notes ? '\n\n' + info.notes : '';
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Update now', 'Later'], defaultId: 0, cancelId: 1,
    message: `Update Minapp to version ${info.latest}?`, detail: `You have ${info.current}. Your settings, skins and library are kept. Minapp restarts when it is done.${notes}` });
  if (r.response !== 0) return;
  if (!info.asset) { shell.openExternal(info.page); return; }
  updating = true;
  await stopHelper();
  const note = (m) => { log('[update] ' + m); try { win.setTitle(m); tray && tray.setToolTip(m); } catch {} lastTitle = ''; };
  try {
    const v = await updater.install(info, codeDir(), note, fetch, versionsDir()); stampExt();
    log('updated to ' + v);
    await dialog.showMessageBox(win, { message: `Updated to version ${v}`, detail: 'Minapp restarts now.' });
    app.relaunch(); app.exit(0);
  } catch (e) {
    updating = false; lastTitle = '';
    const r2 = await dialog.showMessageBox(win, { type: 'error', buttons: ['OK', 'Open download page'], defaultId: 0, message: 'The update did not work', detail: String((e && e.message) || e) + '\n\nMinapp keeps working as it is. You can also download the new version by hand.' });
    if (r2.response === 1) shell.openExternal(info.page);
  }
}

// After an update (or the first start of a newer version), show what changed since the version that ran last.
function whatsNew() {
  const cfg0 = readCfg(), cur = appVersion();
  // versions before 1.8.8 did not record which version ran last: an existing setup (it has settings) then gets the whole
  // history, so nothing is missed when coming from an old version
  const last = cfg0.lastVersion || (hadCfg ? '0.0.0' : null);
  if (last === cur) return;
  writeCfg({ lastVersion: cur });
  if (!last || !updater.newer(cur, last)) return; // first install: nothing to compare with
  let text = '';
  try { text = fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf8'); } catch { return; }
  const sections = [];
  for (const sec of text.split(/^## /m).slice(1, 16)) { // newest first; at most the latest 15 versions
    const v = sec.split(/\r?\n/)[0].trim();
    if (!updater.newer(v, last) || updater.newer(v, cur)) continue;
    const items = sec.split(/\r?\n/).slice(1).map((l) => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean);
    sections.push({ version: v, items });
  }
  if (sections.length && win && !win.isDestroyed()) win.webContents.send('whatsnew', { version: cur, sections }); // skinned pop-up under the player
}

let downloading = false;
async function downloadCurrentYouTube(target) {
  const t = target || readCfg().yt; // a list picked in the panel, or the one that is playing
  if (!t) { dialog.showMessageBox(win, { message: 'Open a YouTube link first (menu > YouTube link…)' }); return; }
  // the record button saves the whole list, or only the song that is playing (menu > Local library > Record button saves)
  const vid = /^[\w-]{11}$/.test(ytState.id || '') ? ytState.id : /^[\w-]{11}$/.test(t.v || '') ? t.v : '';
  const oneSong = !target && readCfg().dlWhat === 'song' && !!vid;
  if (!oneSong && t.ids && !t.ids.length) { dialog.showMessageBox(win, { message: 'This list has no videos to download' }); return; }
  if (downloading) return;
  if (!library.haveBin() || !readCfg().dlOk) {
    const r = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['Download', 'Cancel'], defaultId: 1, cancelId: 1,
      message: 'Download this ' + (oneSong ? 'song' : t.ids ? `playlist (${t.ids.length} songs)` : t.list ? 'playlist' : 'video') + ' as audio files?',
      detail: 'For your personal use only. YouTube\'s terms do not allow downloading, and most music is copyrighted: only keep what you have the right to keep.\n\nThe first time, Minapp fetches the free yt-dlp tool (about 20 MB) into its data folder, plus the free ffmpeg converter (about 25 MB) when "Save downloads as MP3" is on. Songs land in the local library and play from menu > Local playlists.',
    });
    if (r.response !== 0) return;
    writeCfg({ dlOk: true });
  }
  downloading = true; buildMenu();
  win.webContents.send('download:state', true);
  // a playlist opened from the account (or a saved list / search results) is a list of videos Minapp already has
  let url = oneSong ? 'https://www.youtube.com/watch?v=' + vid : t.ids ? { ids: t.ids.filter((id) => /^[\w-]{11}$/.test(id)), name: t.name || 'YouTube' } : t.list ? 'https://www.youtube.com/playlist?list=' + encodeURIComponent(t.list) : 'https://www.youtube.com/watch?v=' + encodeURIComponent(t.v);
  let lastLog = '';
  const note = (m, info) => {
    const phase = info ? info.phase : '';
    if (phase !== 'downloading' || m.split(':')[0] !== lastLog) { lastLog = m.split(':')[0]; log('[download] ' + m); } // not every percent
    // at most 4 updates a second (a fast download reports dozens), and the window title only when the song changes:
    // the flood kept the app busy enough to make the whole player jitter
    const now = Date.now(), head = m.split(':')[0];
    if (head !== lastHead) { lastHead = head; try { tray && tray.setToolTip(m.slice(0, 120)); win.setTitle(m); } catch {} lastTitle = ''; }
    if (phase === 'downloading' && info && info.pct < 100 && now - lastSent < 250) return;
    lastSent = now;
    if (info && win && !win.isDestroyed()) win.webContents.send('download:progress', { ...info, paused: library.isPaused() });
  };
  let lastSent = 0, lastHead = '';
  try {
    // a list downloaded before: only fetch what is new (or missing) in its folder
    if (!oneSong && (t.ids || t.list)) {
      note('Checking what you already have…', { phase: 'preparing', i: 0, n: 0, title: 'Checking what you already have…', pct: 0 });
      const plan = await library.prepare(url).catch((e) => { log('[download] check failed: ' + e.message); return null; });
      if (plan) {
        url = { ids: plan.ids, name: plan.name };
        const missing = plan.total - plan.have;
        if (plan.have && !missing) { dialog.showMessageBox(win, { message: `"${plan.name}" is up to date`, detail: `All ${plan.total} songs are already in your local library.` }); return; }
        if (plan.have) {
          const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Update', 'Cancel'], defaultId: 0, cancelId: 1,
            message: `Update "${plan.name}"?`, detail: `You already have ${plan.have} of its ${plan.total} songs. Minapp downloads only the ${missing} new or missing ${missing === 1 ? 'one' : 'ones'} into the same folder.` });
          if (r.response !== 0) return;
        }
      }
    }
    const mp3 = cfgOn('dlMp3', true);
    let res = await library.download(url, !oneSong && !!(t.list || t.ids), note, false, mp3, readCfg().dlSpeed);
    if (!res.ok && !res.rateLimited) { note('Updating yt-dlp…'); res = await library.download(url, !oneSong && !!(t.list || t.ids), note, true, mp3, readCfg().dlSpeed); } // YouTube changes often: a newer yt-dlp usually fixes it
    const n = res.files.length, plural = (k) => `${k} song${k === 1 ? '' : 's'}`;
    const folder = n ? path.dirname(res.files[0]) : null;
    const have = folder ? library.tracks(path.basename(folder)).length : 0;
    if (res.cancelled) {
      buildMenu();
      if (n) dialog.showMessageBox(win, { message: `Stopped. ${plural(n)} saved this time.`, detail: 'Choose Download again later and it continues where it stopped.' });
    } else if (res.ok || res.rateLimited) {
      buildMenu();
      const limited = res.rateLimited;
      const of = res.total ? ` of ${res.total}` : '';
      const head = limited ? `Saved ${have}${of} songs so far` : `Saved ${plural(n)} to your local library`;
      const detail = limited
        ? 'YouTube asked Minapp to slow down, and it still said so after waiting. Nothing is lost: choose Download again in about an hour and it picks up where it stopped.'
        : '';
      if (n) {
        const r = await reportDialog({ message: head, detail, failed: res.failed || [], logName: 'download-' + path.basename(folder), what: 'saved', buttons: ['Play them', 'OK'] });
        if (r === 'Play them') await playLocal(path.basename(folder));
      } else if ((res.failed || []).length && !limited) {
        await reportDialog({ message: 'Nothing was saved', detail: '', failed: res.failed, logName: 'download-failed', what: 'saved', type: 'warning' });
      } else {
        dialog.showMessageBox(win, { type: 'warning', message: 'YouTube is asking Minapp to slow down', detail });
      }
    } else {
      dialog.showMessageBox(win, { type: 'error', message: 'Download failed', detail: res.error || 'yt-dlp did not save anything.' });
    }
  } catch (e) {
    dialog.showMessageBox(win, { type: 'error', message: 'Download failed', detail: String((e && e.message) || e) });
  } finally {
    downloading = false; lastTitle = ''; buildMenu();
    if (win && !win.isDestroyed()) { win.webContents.send('download:state', false); win.webContents.send('download:progress', null); }
  }
}

// Download the SoundCloud list that is playing (or only the playing song), at the best quality SoundCloud offers
async function downloadSoundCloud(list) { // list: { name, tracks } picked in the panel; none = the one that is playing
  if (downloading || (!scNow && !list)) return;
  const cfg = readCfg();
  const cur = list ? null : localList[localState.index];
  const oneSong = !list && cfg.dlWhat === 'song' && cur && cur.scId;
  const src = list || scNow;
  let items = (oneSong ? [cur] : src.tracks.map((t) => ({ ...t, scId: t.id }))).filter((t) => t.url);
  const folderOf = oneSong ? 'Singles' : src.name;
  const head = oneSong ? 'this song' : `this playlist (${items.length} songs)`;
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Download', 'Cancel'], defaultId: 1, cancelId: 1, message: `Download ${head} from SoundCloud?`,
    detail: 'The best quality SoundCloud offers, kept exactly as it is (no re-encoding):\n• Tracks the artist allows downloads of: the original file they uploaded (WAV, FLAC, AIFF or MP3, whatever it was).\n• Everything else: SoundCloud\'s own stream, about 128 kbps MP3 (256 kbps AAC when a SoundCloud Go+ account is signed in under the SoundCloud menu). SoundCloud has nothing better for those tracks, so no tool can give more.\n\nWhen it ends you get the list of tracks that could not be saved, and which quality each song got.\n\nFor your personal use only: only keep what you have the right to keep. The first time, Minapp fetches the free yt-dlp and ffmpeg tools (about 45 MB).',
  });
  if (r.response !== 0) return;
  writeCfg({ dlOk: true });
  const have = oneSong ? null : library.scHave(folderOf);
  const skipped = have ? items.filter((t) => have.has(t.title)).length : 0;
  if (have) items = items.filter((t) => !have.has(t.title));
  if (!items.length) { dialog.showMessageBox(win, { message: `"${folderOf}" is up to date`, detail: 'Every song is already in your local library.' }); return; }
  downloading = true; buildMenu();
  win.webContents.send('download:state', true);
  let lastSent = 0, lastHead = '';
  const note = (m, info) => {
    if (!info || !info.phase || info.phase !== 'downloading') log('[download] ' + m);
    const head = m.split(':')[0];
    if (head !== lastHead) { lastHead = head; try { tray && tray.setToolTip(m.slice(0, 120)); win.setTitle(m); } catch {} }
    const now = Date.now();
    if (info && info.phase === 'downloading' && info.pct < 100 && now - lastSent < 250) return;
    lastSent = now;
    if (info && win && !win.isDestroyed()) win.webContents.send('download:progress', { ...info, paused: library.isPaused() });
  };
  try {
    const titles = {}; for (const t of items) titles[t.url] = (t.artist ? t.artist + ' - ' : '') + t.title;
    const url = { urls: items.map((t) => t.url), name: folderOf, titles };
    const extra = { sc: true, token: cfg.scToken || '' };
    let res = await library.download(url, true, note, false, false, cfg.dlSpeed, extra);
    if (!res.ok && !res.rateLimited && !(res.failed || []).length) res = await library.download(url, true, note, true, false, cfg.dlSpeed, extra); // a newer yt-dlp often fixes it
    const n = res.files.length;
    // which quality each song got: the original upload ("download" format) or SoundCloud's stream
    const saved = (res.quality || []).map((q) => ({ name: q.title, reason: q.fid === 'download' ? `original file (${String(q.ext).toUpperCase()}), as uploaded` : `SoundCloud stream, ${String(q.ext).toUpperCase()}${q.abr ? ' ~' + Math.round(q.abr) + ' kbps' : ''}` }));
    const orig = saved.filter((s) => /^original/.test(s.reason)).length;
    buildMenu();
    const detail = `${n ? `Saved ${n} song${n === 1 ? '' : 's'}: ${orig} original file${orig === 1 ? '' : 's'}, ${saved.length - orig} SoundCloud stream${saved.length - orig === 1 ? '' : 's'}.` : ''}${skipped ? ` ${skipped} were already in the folder.` : ''}${res.cancelled ? ' Stopped before the end: download again to continue.' : ''}${res.rateLimited && !res.cancelled ? ' SoundCloud asked Minapp to slow down: download again in a while and it continues.' : ''}`.trim();
    const btn = await reportDialog({ message: n ? 'SoundCloud download finished' : 'Nothing was saved', detail: detail || (res.error || ''), failed: res.failed || [], saved, logName: 'soundcloud-download-' + folderOf, what: 'saved', buttons: n ? ['Play them', 'OK'] : ['OK'], type: n ? 'info' : 'warning' });
    if (btn === 'Play them') await playLocal(path.basename(path.dirname(res.files[0])));
  } catch (e) {
    dialog.showMessageBox(win, { type: 'error', message: 'Download failed', detail: String((e && e.message) || e) });
  } finally {
    downloading = false; buildMenu();
    if (win && !win.isDestroyed()) { win.webContents.send('download:state', false); win.webContents.send('download:progress', null); }
  }
}

// Songs saved before 1.9.16 have no picture: look each one up by its title and save the cover next to it
async function fillMissingCovers() {
  if (downloading) return;
  const n = library.withoutCover().length;
  if (!n) { dialog.showMessageBox(win, { message: 'Every song in your library already has its cover.' }); return; }
  const r = await dialog.showMessageBox(win, {
    type: 'question', buttons: ['Get covers', 'Cancel'], defaultId: 0, cancelId: 1,
    message: `Look up covers for ${n} song${n === 1 ? '' : 's'}?`,
    detail: 'Minapp searches YouTube for each song by its name and saves the picture of the first match next to the song. The songs themselves are not downloaded again. It takes a few seconds per song, and you can pause or stop it from the bar under the player.',
  });
  if (r.response !== 0) return;
  downloading = true; buildMenu();
  win.webContents.send('download:state', true);
  const note = (m, info) => { try { win.setTitle(m); } catch {} lastTitle = ''; if (info && win && !win.isDestroyed()) win.webContents.send('download:progress', { ...info, paused: library.isPaused() }); };
  try {
    const res = await library.fillCovers(note);
    localMeta = { path: '' }; // the playing song may have just got its cover
    const head = `Found covers for ${res.found} of ${res.total} songs`;
    const detail = res.rateLimited ? 'YouTube asked Minapp to slow down. Choose "Get missing covers" again in about an hour and it carries on with the rest.'
      : res.cancelled ? 'Stopped. Choose "Get missing covers" again to carry on with the rest.'
        : res.missed ? `No match was found for ${res.missed}.` : '';
    dialog.showMessageBox(win, { message: head, detail });
  } catch (e) {
    dialog.showMessageBox(win, { type: 'error', message: 'Could not get the covers', detail: String((e && e.message) || e) });
  } finally {
    downloading = false; lastTitle = ''; buildMenu();
    if (win && !win.isDestroyed()) { win.webContents.send('download:state', false); win.webContents.send('download:progress', null); }
  }
}

async function setSource(s) {
  try {
    try { await runCapture(null); } catch {}
    if (s !== 'ytmusic' && ytmWin) { ytmWin.webContents.send('ytm:cmd', 'pause'); ytmWin.hide(); }
    if (s === 'ytmusic') {
      if (localWin) localWin.webContents.send('local:cmd', 'pause');
      if (ytWin) { ytWin.webContents.send('yt:cmd', 'pause'); ytWin.hide(); }
      source = 'ytmusic'; writeCfg({ source });
      await spotifyCmd('pause');
      await openYouTubeMusic();
      await applyAudio();
    } else if (s === 'local') {
      const pl = library.playlists();
      const name = pl.find((p) => p.name === readCfg().localPlaylist && p.count) ? readCfg().localPlaylist : (pl.find((p) => p.count) || {}).name;
      if (!name) { dialog.showMessageBox(win, { message: 'No local playlists yet', detail: 'Use menu > Local playlists > Import files… or Import folder…, or download a YouTube playlist with the record button.' }); await applyAudio(); return; }
      return playLocal(name);
    }
    else if (s === 'youtube') {
      if (localWin) localWin.webContents.send('local:cmd', 'pause');
      if (!readCfg().yt && !(await chooseYouTube())) { await applyAudio(); return; }
      source = 'youtube'; writeCfg({ source });
      await spotifyCmd('pause');
      await openYouTube(readCfg().yt);
    } else {
      source = 'spotify'; writeCfg({ source });
      if (localWin) localWin.webContents.send('local:cmd', 'pause');
      if (ytWin) { ytWin.webContents.send('yt:cmd', 'pause'); ytWin.hide(); }
      await applyAudio();
    }
  } catch (e) {
    dialog.showMessageBox({ type: 'error', message: 'Could not switch source', detail: String((e && e.message) || e) });
  }
  buildMenu();
}

ipcMain.on('yt:log', (_e, msg) => log('[youtube] ' + String(msg).slice(0, 300)));
ipcMain.on('yt:state', (_e, s) => { const pl = ytState.playlist; ytState = s || { status: 'closed' }; if (ytState.playlist === undefined && pl) ytState.playlist = pl; });
ipcMain.on('local:log', (_e, msg) => log('[local] ' + String(msg).slice(0, 300)));
ipcMain.on('local:state', (_e, s) => { localState = s || { status: 'closed' }; });

let spotLast = null; // the last answer Spotify gave: { at, st }
// the renderer talks to whichever source is active
ipcMain.handle('spotify:state', async () => {
  if (source === 'local') {
    const st = localWin ? { ...localState } : { status: 'closed' };
    const i = typeof st.index === 'number' ? st.index : -1;
    const row = (t, k) => ({ id: (k < i ? 'h' : '') + 'l' + k + ':' + t.path, title: t.title, artist: t.artist, duration: 0 });
    st.queue = i < 0 ? [] : localList.slice(i + 1, i + 31).map((t, k) => row(t, i + 1 + k));
    st.history = i <= 0 ? [] : localList.slice(Math.max(0, i - 30), i).map((t, k) => row(t, Math.max(0, i - 30) + k));
    st.source = 'local';
    if (i >= 0 && localList.length > 1) { st.trackNo = i + 1; st.trackCount = localList.length; }
    const cur = localList[i];
    if (cur && cur.scId) { st.sc = true; st.art = cur.art || ''; st.album = ''; }
    else if (cur && st.status !== 'stopped') { // the cover and album saved with a downloaded song
      if (localMeta.path !== cur.path) localMeta = { path: cur.path, art: library.artFor(cur.path), d: library.detailsFor(cur.path) }; // read from disk once per song, not on every poll
      const { art, d } = localMeta;
      st.art = art ? 'local:' + art : '';
      st.album = d.album || '';
      if (d.artist) st.artist = d.artist;
    }
    onNowPlaying(st);
    return st;
  }
  if (source === 'ytmusic') {
    const st = ytmWin ? { ...ytmState } : { status: 'closed' };
    st.source = 'ytmusic';
    st.queue = []; st.history = [];
    onNowPlaying(st);
    return st;
  }
  if (source === 'youtube') {
    const st = ytWin ? { ...ytState } : { status: 'closed' };
    st.source = 'youtube';
    if (st.id && /^[\w-]{11}$/.test(st.id)) st.art = `https://i.ytimg.com/vi/${st.id}/mqdefault.jpg`; // the video's thumbnail
    st.queue = ytQueue();
    st.history = ytHistory();
    delete st.playlist;
    onNowPlaying(st);
    return st;
  }
  let st = await spotifyState();
  if (!st) { // no answer in time: Spotify is slow or busy skipping, not closed. Keep showing the last known state for a while
    if (spotLast && (jumping || Date.now() - spotLast.at < 30000)) {
      const s = spotLast.st, on = s.status === 'playing';
      return { ...s, position: Math.min((s.position || 0) + (on ? (Date.now() - spotLast.at) / 1000 : 0), Math.max(0, (s.duration || 1e9) - 1)) };
    }
    st = { status: 'closed' };
  }
  if (st.id && st.id !== spotLastId) {
    if (st.title) trackHistory(st); // updates the history and our view of the queue at once; the API re-confirms it shortly
    spotLastId = st.id;
    holdQueue();
  }
  applySpotMode(st);
  albumPos(st);
  if (st.title) lastSongTitle = st.title;
  st.queue = spotifyQueue.items;
  if (!st.art && spotArt && st.title && spotArt.title === norm(st.title)) st.art = spotArt.url;
  const likeId = trackIdOf(st.id) || (spotCur && st.title && spotCur.title === norm(st.title) ? spotCur.id : null);
  if (!st.album && spotCur && spotCur.album && st.title && spotCur.title === norm(st.title)) st.album = spotCur.album;
  if (likeId) { checkLiked(likeId); const lk = likedCache.get(likeId); if (lk !== undefined) st.liked = lk; }
  if (!st.art && isWin && st.title && !process.env.SKIN_FAKE) { const k = winThumb(st); if (k) st.art = k; }
  if (!st.art && st.id) { const c = spotCover(st.id); if (c) st.art = c; } // no login needed: Spotify's public oEmbed page
  st.history = history.map((x) => ({ ...x, id: 'h' + x.id }));
  // Explain an empty list instead of showing nothing: the desktop app does not expose its queue
  if (!st.queue.length && st.title && !process.env.SKIN_FAKE) {
    const cfg = readCfg();
    st.queue = [{ id: 'hint', hint: true, title: !cfg.spotRefresh ? 'Queue off: menu > Connect Spotify queue' : (spotifyQueue.err ? 'Queue unavailable (' + spotifyQueue.err + ')' : 'Queue is empty'), artist: '', duration: 0 }];
  }
  onNowPlaying(st);
  spotLast = { at: Date.now(), st };
  return st;
});
ipcMain.handle('spotify:cmd', (_e, cmd, arg) => doCmd(cmd, arg));

// ---------- window + skins ----------
const winSize = (px) => Math.ceil(px * zoom - 0.01); // rounded up: rounding down cut off the last column of pixels at sizes like 0.75x
// home = the place the user gave the player itself (not the window's corner: the album panel opens to its left), and how far
// the window hung over each edge of the screen when they put it there. The window is always placed from it: a panel or a
// bigger size that would go off the screen pushes the window in, and it goes back once there is room again.
let home = null, placed = null, asked = '', artOff = 0, posOld = false;
function screenAt(x, y) { return screen.getDisplayMatching({ x: Math.round(x), y: Math.round(y), width: winSize(275), height: winSize(116) }).workArea; }
function setHome(b, off) { // b = the window's bounds now, off = how much of it is left of the player
  const x = b.x + off, d = screenAt(x, b.y);
  home = { x, y: b.y, over: [d.x - b.x, d.y - b.y, b.x + b.width - d.x - d.width, b.y + b.height - d.y - d.height].map((n) => Math.max(0, n)) };
}
// moved by something other than us (Windows' own shortcuts, a screen that was unplugged): that is the new place
function noticeMove() {
  if (!placed || dragTimer || rescaleTimer || win.isMinimized()) return;
  const b = win.getBounds();
  if (Math.abs(b.x - placed.x) > 2 || Math.abs(b.y - placed.y) > 2) { setHome(b, placed.off); asked = ''; }
}
function place() {
  if (!win || win.isDestroyed() || dragTimer) return; // a drag places the window itself
  const width = winSize(lastSize.w), height = winSize(lastSize.h), off = Math.round(artOff * zoom);
  if (rescaleTimer) { win.setContentSize(width, height); return; }
  noticeMove();
  if (!home) setHome(win.getBounds(), 0);
  const d = screenAt(home.x, home.y), [l, t, r, b] = home.over;
  // the top left corner wins when the window is larger than the screen
  const x = Math.max(d.x - l, Math.min(home.x - off, d.x + d.width + r - width)), y = Math.max(d.y - t, Math.min(home.y, d.y + d.height + b - height));
  const want = [x, y, width, height].join();
  if (want === asked) return; // nothing changed: the window is left alone; re-applying it made it shiver on a busy Mac
  asked = want;
  win.setBounds({ x, y, width, height });
  const now = win.getBounds();
  placed = { x: now.x, y: now.y, off };
}
// after a drag: where the window is now is the place the user chose
function dropped() {
  const b = win.getBounds(), off = Math.round(artOff * zoom);
  setHome(b, off); placed = { x: b.x, y: b.y, off }; asked = '';
  savePos();
}
function applySize() {
  if (!win || win.isDestroyed()) return;
  win.webContents.setZoomFactor(zoom);
  place();
}
// off = width of the album tab on the player's left: the window grows leftwards so the player itself stays where it is
ipcMain.on('win:size', (_e, w, h, off = 0) => {
  if (!win || win.isDestroyed()) return;
  lastSize = { w, h };
  off = Math.max(0, Math.min(200, Math.round(Number(off) || 0)));
  // a position saved by 1.9.92 or older already includes the open panel: the panel opening at the start must not move it again
  if (posOld && off && home) { home.x += Math.round(off * zoom); posOld = false; }
  artOff = off;
  place();
});
// Click-through: the window is one see-through box around the player, playlist, panels... so the gaps between them used to
// swallow clicks meant for other apps. The page reports where its visible parts are; we watch the cursor and let clicks fall
// through to whatever is behind whenever it is over a gap. (Polling, not forwarded mouse events: it works the same on Mac and
// Windows, and an unclear state always means "clickable".)
let hitRects = null, hitFull = true, pressUntil = 0, ignoring = false;
ipcMain.on('win:hits', (_e, rects, full) => {
  hitRects = Array.isArray(rects) ? rects.slice(0, 64).filter((r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite)) : null;
  hitFull = !!full;
});
ipcMain.on('win:press', (_e, on) => { pressUntil = on ? Date.now() + 20000 : 0; });
function setIgnore(on) {
  if (on === ignoring || !win || win.isDestroyed()) return;
  ignoring = on;
  if (process.env.MINAPP_DEBUG) log('click-through ' + (on ? 'on' : 'off'));
  try { win.setIgnoreMouseEvents(on); } catch (e) { ignoring = false; log('click-through failed: ' + e.message); }
}
function clickThroughTick() {
  try {
    if (process.platform === 'linux' || !win || win.isDestroyed() || !win.isVisible()) return setIgnore(false); // Linux does not report the cursor while a window ignores it
    if (!hitRects || !hitRects.length || hitFull || dragTimer || rescaleTimer || Date.now() < pressUntil) return setIgnore(false);
    const c = screen.getCursorScreenPoint(), b = win.getContentBounds(), z = zoom || 1;
    const x = (c.x - b.x) / z, y = (c.y - b.y) / z, P = 5;
    if (x < 0 || y < 0 || x > b.width / z || y > b.height / z) return setIgnore(false); // not over us at all
    setIgnore(!hitRects.some((r) => x >= r[0] - P && x <= r[2] + P && y >= r[1] - P && y <= r[3] + P));
  } catch (e) { setIgnore(false); }
}
setInterval(clickThroughTick, 40);
ipcMain.handle('art:get', async (_e, url) => {
  url = String(url || '');
  if (url.startsWith('thumb:')) return thumbCache.get(url) || null; // Windows media-controls picture
  if (url.startsWith('local:')) { // a cover saved next to a downloaded song: only from inside the library folder
    const f = path.resolve(url.slice(6)), lib = path.resolve(library.dir) + path.sep;
    if (!f.startsWith(lib) || !/\.(jpe?g|png|webp)$/i.test(f)) return null;
    if (artCache.has(url)) return artCache.get(url);
    try {
      const ext = path.extname(f).slice(1).toLowerCase(), d = 'data:image/' + (ext === 'jpg' ? 'jpeg' : ext) + ';base64,' + fs.readFileSync(f).toString('base64');
      if (artCache.size > 20) artCache.delete(artCache.keys().next().value);
      artCache.set(url, d);
      return d;
    } catch (e) { log('local cover error: ' + e.message); return null; }
  }
  if (!(SPOT_IMG.test(url) || /^https:\/\/i\.ytimg\.com\//.test(url))) return null;
  if (artCache.has(url)) return artCache.get(url);
  try {
    const r = await fetch(url);
    if (!r.ok) { log('album art: HTTP ' + r.status); return null; }
    const d = 'data:' + (r.headers.get('content-type') || 'image/jpeg') + ';base64,' + Buffer.from(await r.arrayBuffer()).toString('base64');
    if (artCache.size > 20) artCache.delete(artCache.keys().next().value);
    artCache.set(url, d);
    return d;
  } catch (e) { log('album art error: ' + ((e && e.message) || e)); return null; }
});

// Dragging uses the cursor position instead of CSS drag regions (so menus stay clickable).
// setBounds with the original size avoids the Windows high-DPI bug where setPosition makes the window grow.
// The window snaps to screen edges like classic Winamp.
let dragTimer = null, rescaleTimer = null, dragMoved = false, menuAt = 0; // menuAt: when a right-click menu last opened or closed
function snapPos(x, y, w, h) {
  if (readCfg().snap === false) return [x, y];
  const d = screen.getDisplayNearestPoint({ x: Math.round(x + w / 2), y: Math.round(y + h / 2) }).workArea, T = 14;
  if (Math.abs(x - d.x) < T) x = d.x; else if (Math.abs(x + w - (d.x + d.width)) < T) x = d.x + d.width - w;
  if (Math.abs(y - d.y) < T) y = d.y; else if (Math.abs(y + h - (d.y + d.height)) < T) y = d.y + d.height - h;
  return [x, y];
}
function savePos() { try { if (win && !win.isDestroyed()) { noticeMove(); if (home) writeCfg({ pos: { ...home, player: true } }); } } catch {} }
function stopDrags() {
  if (dragTimer) { clearInterval(dragTimer); dragTimer = null; if (dragMoved) dropped(); else place(); } // a click without moving is not a new place
  if (rescaleTimer) { clearInterval(rescaleTimer); rescaleTimer = null; if (dragMoved) dropped(); else place(); buildMenu(); }
}
ipcMain.on('win:dragstart', () => {
  if (!win || Date.now() - menuAt < 700) return;
  if (dragTimer) { clearInterval(dragTimer); dragTimer = null; } // a leftover drag is dropped, never doubled
  const c0 = screen.getCursorScreenPoint(), b0 = win.getBounds(), art0 = artOff;
  const t0 = Date.now();
  let lastC = c0, moved = t0;
  dragMoved = false;
  dragTimer = setInterval(() => {
    if (!win || win.isDestroyed()) { clearInterval(dragTimer); dragTimer = null; return; }
    if (Date.now() - t0 > 400 && !win.isFocused()) { stopDrags(); return; } // lost focus = mouse released elsewhere
    const c = screen.getCursorScreenPoint();
    // The window moves with the cursor, so the page never sees the mouse move and cannot notice a lost button-release.
    // Backstop: a cursor that stays put for 4 s ends the drag (a real drag is grabbed again with one click).
    if (c.x !== lastC.x || c.y !== lastC.y) { lastC = c; moved = Date.now(); dragMoved = true; } else if (Date.now() - moved > 4000) { stopDrags(); return; }
    // the size is the one the page last asked for, so a panel or window that opens during the drag gets its room
    const w = winSize(lastSize.w), h = winSize(lastSize.h);
    const [x, y] = snapPos(b0.x + c.x - c0.x - Math.round((artOff - art0) * zoom), b0.y + c.y - c0.y, w, h);
    win.setBounds({ x, y, width: w, height: h });
  }, 16);
});
// drag a window edge to rescale the whole app in proportion (the opposite edge stays where it is)
ipcMain.on('win:rescale-start', (_e, edge) => {
  if (!win || win.isDestroyed() || rescaleTimer || !['left', 'right', 'top', 'bottom'].includes(edge)) return;
  const c0 = screen.getCursorScreenPoint(), b0 = win.getBounds(), z0 = zoom, horiz = edge === 'left' || edge === 'right';
  let lastRC = c0, movedR = Date.now();
  dragMoved = false;
  rescaleTimer = setInterval(() => {
    if (!win || win.isDestroyed()) { clearInterval(rescaleTimer); rescaleTimer = null; return; }
    const c = screen.getCursorScreenPoint();
    if (c.x !== lastRC.x || c.y !== lastRC.y) { lastRC = c; movedR = Date.now(); } else if (Date.now() - movedR > 4000) { stopDrags(); return; } // lost button-release backstop
    const d = edge === 'right' ? c.x - c0.x : edge === 'left' ? c0.x - c.x : edge === 'bottom' ? c.y - c0.y : c0.y - c.y;
    const z = Math.max(0.5, Math.min(3, Math.round(z0 * ((horiz ? b0.width : b0.height) + d) / (horiz ? b0.width : b0.height) * 20) / 20)); // steps of 0.05
    if (z === zoom) return;
    zoom = z; dragMoved = true; writeCfg({ zoom, zoomSet: 2 });
    win.webContents.setZoomFactor(zoom);
    const w = winSize(lastSize.w), h = winSize(lastSize.h);
    // keep the corner opposite to the dragged edge in place
    const x = edge === 'left' ? b0.x + b0.width - w : b0.x, y = edge === 'top' ? b0.y + b0.height - h : b0.y;
    win.setBounds({ x, y, width: w, height: h });
  }, 30);
});
ipcMain.on('win:rescale-end', stopDrags);
ipcMain.on('win:dragend', stopDrags);
let albumUi = { look: 'case', spin: false, open: false, filter: 'dots32', big: false }; // what the album panel shows, for the menu's ticks
let infoUi = { open: false, kind: 'lyrics' };
ipcMain.on('info:state', (_e, st) => { if (st && typeof st === 'object') { infoUi = { open: !!st.open, kind: st.kind === 'artist' ? 'artist' : 'lyrics' }; buildMenu(); } });
ipcMain.handle('info:get', async (_e, kind, song) => {
  song = song && typeof song === 'object' ? song : {};
  if (kind !== 'album') return songInfo(kind === 'artist' ? 'artist' : 'lyrics', song);
  const tok = readCfg().spotRefresh ? await spotAccessToken().catch(() => null) : null;
  const spot = tok ? (p) => spotApi(p, tok).catch(() => null) : null;
  const trackId = source === 'spotify' ? trackIdOf(song.id) || (spotCur && song.title && spotCur.title === norm(song.title) ? spotCur.id : null) : null;
  return albumInfo({ artist: song.artist, title: song.title, album: song.album, trackId }, spot);
});
ipcMain.handle('info:play', (_e, uri, ctx) => playSpotifyContext(String(uri || ''), String(ctx || '')));
// a single or album named in the artist's text (the quoted titles): find it in the current source and play it at once
ipcMain.handle('info:mention', async (_e, name, artist) => {
  name = String(name || '').trim().slice(0, 120); artist = String(artist || '').trim().slice(0, 120);
  if (!name) return false;
  const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  const want = norm(name);
  if (source === 'spotify') {
    const tok = readCfg().spotRefresh ? await spotAccessToken().catch(() => null) : null;
    if (!tok) return false;
    const j = await spotApi('/search?type=album,track&limit=5&q=' + encodeURIComponent(`${name} ${artist}`), tok).catch(() => null);
    if (!j) return false;
    const album = ((j.albums && j.albums.items) || []).filter(Boolean).find((a) => norm(a.name) === want);
    if (album) { await playSpotifyContext(album.uri, ''); return true; }
    const track = ((j.tracks && j.tracks.items) || []).filter(Boolean).find((t) => norm(t.name) === want);
    if (track) { await playSpotifyContext(track.uri, (track.album && track.album.uri) || ''); return true; }
    return false;
  }
  if (source === 'youtube' || source === 'ytmusic') {
    const list = await ytQuickSearch(`${name} ${artist}`.trim());
    const hit = list.find((v) => norm(v.title).includes(want)) || list[0];
    if (!hit) return false;
    if (source === 'ytmusic') { playYtMusic('watch?v=' + hit.id); return true; }
    const ids = [hit.id, ...list.map((v) => v.id).filter((x) => x !== hit.id)];
    writeCfg({ yt: { ids, list: null, v: null, name: 'Search results' } });
    await setSource('youtube');
    return true;
  }
  return false; // local files: not searched
});
ipcMain.on('album:state', (_e, st) => { if (st && typeof st === 'object') { albumUi = { look: String(st.look || 'case'), spin: !!st.spin, open: !!st.open, filter: String(st.filter || 'dots32'), big: !!st.big }; buildMenu(); } });
ipcMain.on('milk:nogl', () => dialog.showMessageBox(win, { type: 'warning', message: 'Milkdrop cannot run on this computer right now', detail: 'It needs the graphics card (WebGL 2), which is switched off or blocked. This is usual over Remote Desktop; otherwise updating the graphics driver often helps. Everything else in Minapp works as usual.' }));
ipcMain.on('app:quit', () => app.quit());
ipcMain.handle('app:version', () => appVersion());
// the bulb in the player's corner
ipcMain.handle('update:get', () => (updateInfo ? updateInfo.latest : null));
ipcMain.on('update:install', () => { installUpdate(); });
ipcMain.on('app:log', (_e, msg) => log('[ui] ' + String(msg).slice(0, 600)));

// Skins are copied into data/skins so the library travels with the folder and survives the original being moved.
const skinsDir = () => path.join(app.getPath('userData'), 'skins');
const readSkin = (p) => { try { return fs.readFileSync(p); } catch { return null; } };
function listSkins() {
  try { return fs.readdirSync(skinsDir()).filter((f) => /\.(wsz|zip)$/i.test(f)).sort((a, b) => a.localeCompare(b)); } catch { return []; }
}
function storeSkin(name, buf) {
  try {
    fs.mkdirSync(skinsDir(), { recursive: true });
    let base = path.basename(String(name || 'skin.wsz')).replace(/[^\w.\- ()]/g, '_');
    if (!/\.(wsz|zip)$/i.test(base)) base += '.wsz';
    const p = path.join(skinsDir(), base);
    fs.writeFileSync(p, buf);
    writeCfg({ skin: p });
    buildMenu();
    return p;
  } catch (e) { log('could not store skin: ' + e.message); return null; }
}
function useSkinFile(p) {
  const buf = readSkin(p);
  if (!buf) return;
  writeCfg({ skin: p });
  win.webContents.send('skin:load', buf);
}
ipcMain.handle('skin:last', () => { const p = readCfg().skin; return p ? readSkin(p) : null; });
ipcMain.handle('skin:save', (_e, name, data) => storeSkin(name, Buffer.from(data)));
ipcMain.handle('prefs:get', () => readCfg().ui || {});
ipcMain.on('prefs:save', (_e, ui) => writeCfg({ ui }));

async function pickSkin() {
  const r = await dialog.showOpenDialog(win, { title: 'Choose a Winamp skin', filters: [{ name: 'Winamp skins', extensions: ['wsz', 'zip'] }], properties: ['openFile', 'multiSelections'] });
  if (r.canceled || !r.filePaths.length) return;
  let last = null;
  for (const f of r.filePaths) { const b = readSkin(f); if (b) last = storeSkin(path.basename(f), b); }
  if (last) useSkinFile(last);
}

// ---------- skin library ----------
// The library is simply the data/skins folder: skins you load, drag onto the player or copy there by hand all show up.
const SKIN_WEB = 'https://skins.webamp.org/';
const openSkinSite = () => shell.openExternal(SKIN_WEB);
ipcMain.on('skins:open', () => { log('logo clicked: opening ' + SKIN_WEB); openSkinSite(); });   // the corner logo
let skinWatch = null, skinWatchTimer = null;
function watchSkinLibrary() {
  try {
    fs.mkdirSync(skinsDir(), { recursive: true });
    if (skinWatch) skinWatch.close();
    skinWatch = fs.watch(skinsDir(), { persistent: false }, () => {
      clearTimeout(skinWatchTimer);
      skinWatchTimer = setTimeout(buildMenu, 300);   // wait until a copy has finished
    });
    skinWatch.on('error', () => { skinWatch = null; });
  } catch (e) { log('could not watch the skins folder: ' + e.message); }
}

function skinsMenu() {
  const cur = readCfg().skin;
  const skins = listSkins();
  return [
    { label: 'Load skin from file…', accelerator: 'CmdOrCtrl+O', click: pickSkin },
    { label: 'Get more skins (skins.webamp.org)…', click: openSkinSite },
    { label: 'Random skin', enabled: skins.length > 1, click: () => { const o = skins.filter((f) => path.join(skinsDir(), f) !== cur); useSkinFile(path.join(skinsDir(), o[Math.floor(Math.random() * o.length)])); } },
    { label: 'Minapp (default skin)', type: 'radio', checked: !cur, click: () => { writeCfg({ skin: null }); win.webContents.reload(); } },
    { type: 'separator' },
    ...(skins.length
      ? (() => {
          const items = skins.map((f) => ({ label: f.replace(/\.(wsz|zip)$/i, ''), type: 'radio', checked: path.join(skinsDir(), f) === cur, click: () => useSkinFile(path.join(skinsDir(), f)) }));
          if (items.length <= 20) return items;
          const groups = [];   // long libraries become a few short submenus, labelled by first letters
          for (let i = 0; i < items.length; i += 20) {
            const part = items.slice(i, i + 20);
            groups.push({ label: `${part[0].label.slice(0, 12)} … ${part[part.length - 1].label.slice(0, 12)}`, submenu: part });
          }
          return groups;
        })()
      : [{ label: 'Skins you load appear here', enabled: false }]),
    { type: 'separator' },
    { label: 'Open skins folder', click: () => { fs.mkdirSync(skinsDir(), { recursive: true }); shell.openPath(skinsDir()); } },
  ];
}

// ---------- hotkeys ----------
function registerHotkeys() {
  globalShortcut.unregisterAll();
  if (readCfg().hotkeys === false) return;
  const keys = {
    'Control+Alt+Right': () => doCmd('next'),
    'Control+Alt+Left': () => doCmd('previous'),
    'Control+Alt+Down': () => doCmd('playpause'),
    'Control+Alt+Up': () => toggleVisible(),
    'Control+Alt+L': () => { if (source === 'spotify') toggleLike(); }, // like / unlike the playing song
    'Control+Alt+I': () => { if (win && !win.isDestroyed()) win.webContents.send('info:options', {}); }, // lyrics / artist panel
    'Control+Alt+Shift+Right': () => milkSend('next'), // Milkdrop: next / previous look, blackout (they work while another app, such as Rekordbox, is in front)
    'Control+Alt+Shift+Left': () => milkSend('prev'),
    'Control+Alt+Shift+B': () => milkSend('black'),
    'Control+Alt+PageUp': () => { if (source === 'youtube') setYtHidden(!readCfg().ytHidden); },
  };
  for (const [k, fn] of Object.entries(keys)) {
    try { if (!globalShortcut.register(k, fn)) log('hotkey taken by another app: ' + k); } catch (e) { log('hotkey failed: ' + k); }
  }
}
function toggleVisible() {
  if (!win) return;
  if (win.isVisible() && !win.isMinimized()) win.hide(); else { win.show(); win.focus(); }
}

// ---------- sleep timer ----------
// pauses the music after a while, or when the playing song ends (the renderer tells us when the next one starts)
let sleepAt = 0, sleepSong = false, sleepTimer = null, sleepMin = 0, sleepTick = null;
const sleepSend = () => { if (win && !win.isDestroyed()) win.webContents.send('sleep:state', { at: sleepAt, song: sleepSong }); };
function sleepFire() {
  log('sleep timer: pausing');
  setSleep(0);
  doCmd('pause').catch((e) => log('sleep pause failed: ' + e.message));
}
function setSleep(min) {
  clearTimeout(sleepTimer); clearInterval(sleepTick); sleepTimer = sleepTick = null; sleepAt = 0; sleepSong = false; sleepMin = 0;
  if (min === 'song') sleepSong = true;
  else if (min > 0) { sleepMin = min; sleepAt = Date.now() + min * 60000; sleepTimer = setTimeout(sleepFire, min * 60000); let n = 0; sleepTick = setInterval(() => { if (sleepAt && Date.now() >= sleepAt) sleepFire(); else if (++n % 4 === 0) buildMenu(); }, 15000); } // checked against the clock, because a timer alone stands still while the computer sleeps; the menu shows the minutes left
  sleepSend(); buildMenu();
}
ipcMain.handle('sleep:get', () => ({ at: sleepAt, song: sleepSong }));
ipcMain.on('sleep:now', () => { if (sleepSong) sleepFire(); });
function sleepMenu() {
  const left = sleepAt ? Math.max(1, Math.round((sleepAt - Date.now()) / 60000)) : 0;
  return { label: sleepAt ? `Sleep timer (${left} min left)` : sleepSong ? 'Sleep timer (after this song)' : 'Sleep timer', submenu: [
    { label: 'Off', type: 'radio', checked: !sleepAt && !sleepSong, click: () => setSleep(0) },
    ...[15, 30, 45, 60, 90].map((m) => ({ label: `Pause in ${m} minutes`, type: 'radio', checked: !!sleepAt && sleepMin === m, click: () => setSleep(m) })),
    { label: 'Pause after this song', type: 'radio', checked: sleepSong, click: () => setSleep('song') },
  ] };
}

// ---------- menus ----------
const toggleCfg = (key, dflt) => () => { writeCfg({ [key]: !(readCfg()[key] === undefined ? dflt : readCfg()[key]) }); buildMenu(); };
const cfgOn = (key, dflt) => (readCfg()[key] === undefined ? dflt : !!readCfg()[key]);

// One list drives the skin's pop-up menu (O button / right-click), the tray icon and the Player menu.
// the Milkdrop part of the menu; right-clicking the Milkdrop window shows it on its own (own=true), with next/back and the
// full Minapp menu underneath, so the look sets and the logo options are one click away there
function milkMenuItems(own) {
  const m = milkCfg();
  return [
    ...(own ? [{ label: 'Next look', click: () => milkSend('next') }, { label: 'Previous look', click: () => milkSend('prev') }, { type: 'separator' }] : []),
    { label: 'Settings…', click: () => milkSend('panel') },
    { label: 'Looks', submenu: [
      { label: 'Windows XP', type: 'radio', checked: !['rave', 'xpplus', 'raveplus'].includes(m.category), click: () => milkSend('cat:xp') },
      { label: 'XP+ (Windows XP and Rave together)', type: 'radio', checked: m.category === 'xpplus', click: () => milkSend('cat:xpplus') },
      { label: 'Rave', type: 'radio', checked: m.category === 'rave', click: () => milkSend('cat:rave') },
      { label: 'Rave+ (your VJ clips, beat effects)', type: 'radio', checked: m.category === 'raveplus', click: () => milkSend('cat:raveplus') },
    ] },
    { label: 'Mihai', submenu: [
      { label: 'Show the chickens on top', type: 'checkbox', checked: !!m.mihai, click: () => milkSend('mihai') },
      { label: 'Next chicken', enabled: !!m.mihai, click: () => milkSend('mihai:next') },
    ] },
    { label: 'DVD logo', submenu: [
    { label: 'Show the bouncing logo', type: 'checkbox', checked: !!m.dvd, click: () => milkSend('dvd') },
    { label: 'Logo look', submenu: [['pixel', 'Pixel'], ['classic', 'Classic'], ['neon', 'Neon'], ['chrome', 'Chrome'], ['vhs', 'VHS tape'], ['cativa', 'Câtiva Mihai CD']]
      .map(([k, label]) => ({ label, type: 'radio', checked: (m.dvdStyle || 'pixel') === k, click: () => milkSend('dvdStyle:' + k) })) },
    { label: 'Logo size', submenu: [['tiny', 'Tiny'], ['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['huge', 'Huge']]
      .map(([k, label]) => ({ label, type: 'radio', checked: (m.dvdSize || 'medium') === k, click: () => milkSend('dvdSize:' + k) })) },
    ] },
    { label: 'Show on a projector', type: 'checkbox', checked: !!(visualsWin && !visualsWin.isDestroyed()), accelerator: 'CmdOrCtrl+Shift+V', click: () => milkSend('out') },
    ...(own ? [{ type: 'separator' }, { label: 'Minapp menu', submenu: menuItems() }] : []),
  ];
}
function menuItems() {
  const send = (id) => () => win.webContents.send('window:toggle', id);
  const eqLabel = eqOn
    ? (isPlayerSrc() || eqPref === 'capture' ? 'Equalizer sound (on)' : 'Equalizer sound (on, via Equalizer APO)')
    : 'Equalizer sound';
  return [
    updateInfo ? { label: `Update available: ${updateInfo.latest}…`, click: installUpdate } : { label: 'Check for updates…', click: () => checkForUpdate(true) },
    { type: 'separator' },
    { label: 'Source', submenu: [
      { label: 'Spotify', type: 'radio', checked: source === 'spotify', click: () => setSource('spotify') },
      { label: 'YouTube', type: 'radio', checked: source === 'youtube', click: () => setSource('youtube'), accelerator: 'CmdOrCtrl+Shift+S' },
      { label: 'YouTube Music (experiment)', type: 'radio', checked: source === 'ytmusic', click: () => setSource('ytmusic') },
      { label: 'Local playlists', type: 'radio', checked: source === 'local', click: () => setSource('local') },
      { type: 'separator' },
      { label: 'YouTube link…', accelerator: 'CmdOrCtrl+Shift+Y', click: async () => { if (await chooseYouTube()) await setSource('youtube'); } },
      { label: 'Show YouTube video', type: 'checkbox', checked: !cfgOn('ytHidden', false), click: () => setYtHidden(!readCfg().ytHidden) },
      { label: 'Open Spotify', click: () => shell.openExternal('spotify:') },
    ] },
    { label: 'Accounts', submenu: [
      { label: 'YouTube account', submenu: accountMenu() },
      { label: readCfg().spotRefresh ? 'Disconnect Spotify queue' : 'Connect Spotify queue…', click: () => (readCfg().spotRefresh ? disconnectSpotifyQueue() : connectSpotifyQueue()) },
      { label: 'SoundCloud', submenu: [
      readCfg().scToken ? { label: 'Sign out of SoundCloud', click: scSignOut } : { label: 'Sign in to SoundCloud…', click: scSignIn },
      ...(readCfg().scToken ? [] : [{ label: 'Sign in with a token (if the page says "blocked")…', click: scSignInToken }]),
      { label: 'Add a playlist link…', click: scAddLink },
      { label: 'Test connection…', click: async () => { const r = await sc.selfTest();
        try { // can a song's stream actually be read from this computer?
          const t = (await sc.search('daft punk', 1))[0]; const st = await sc.stream(t.id, true), u = st.url;
          const x = await fetch(u, { headers: { Range: 'bytes=0-1' }, signal: AbortSignal.timeout(15000) });
          r.push({ step: 'Play a track', ok: x.status === 200 || x.status === 206, note: `${t.title}: ${st.hls ? 'chopped-up stream' : 'whole-file stream'} answered HTTP ${x.status}` });
        } catch (e) { r.push({ step: 'Play a track', ok: false, note: e.message }); }
        dialog.showMessageBox(win, { message: 'SoundCloud connection test', detail: r.map((x) => `${x.ok ? 'OK ' : 'FAILED '} ${x.step}: ${x.note}`).join('\n\n'), type: r.every((x) => x.ok) ? 'info' : 'warning' }); } },
      { label: 'Open the SOUNDCLOUD folder in the playlist panel to play, copy or download', enabled: false },
    ] },
    ] },
    { label: 'Local library', submenu: [
      ...(library.playlists().length
        ? library.playlists().map((p) => ({ label: `${p.name} (${p.count})`, enabled: p.count > 0, type: 'radio', checked: source === 'local' && localName === p.name, click: () => playLocal(p.name) }))
        : [{ label: 'No playlists yet', enabled: false }]),
      { type: 'separator' },
      { label: 'Import files…', click: () => importIntoPlaylist(false) },
      { label: 'Import folder…', click: () => importIntoPlaylist(true) },
      ...(downloading ? [{ label: library.isPaused() ? 'Resume download' : 'Pause download', click: () => { library.pause(!library.isPaused()); buildMenu(); } },
        { label: 'Stop download', click: () => library.cancel() }]
        : source === 'youtube' ? [{ label: 'Download current YouTube link (personal use)…', click: downloadCurrentYouTube }] : []),
      ...(!downloading && source === 'local' && scNow ? [{ label: 'Download current SoundCloud list (best quality, personal use)…', click: downloadSoundCloud }] : []),
      ...(!downloading ? [{ label: 'Get missing covers…', click: fillMissingCovers }] : []),
      { label: 'Open library folder', click: () => { fs.mkdirSync(library.dir, { recursive: true }); shell.openPath(library.dir); } },
      { label: 'Download settings', submenu: [
      readCfg().expOn ? { label: 'Experimental (on, personal use)', submenu: [{ label: 'Right-click a Spotify playlist: Download, or Port playlist > Sorted copy', enabled: false }, { label: 'Lock experimental features', click: () => { writeCfg({ expOn: false }); buildMenu(); } }] } : { label: 'Experimental (personal use)…', click: experimentalMenu },
      { label: 'Open logs folder (what could not be found or saved)', click: () => { const d = path.join(app.getPath('userData'), 'logs'); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); } },
      { label: 'Save YouTube downloads as MP3 320 (works in every DJ app)', type: 'checkbox', checked: cfgOn('dlMp3', true), click: toggleCfg('dlMp3', true) },
      { label: 'Record button saves', submenu: [['list', 'The whole playlist'], ['song', 'Only the song that is playing']].map(([k, label]) => ({
        label, type: 'radio', checked: (readCfg().dlWhat || 'list') === k, click: () => { writeCfg({ dlWhat: k }); buildMenu(); },
      })) },
      { label: 'Download speed', submenu: [['slow', 'Slow (safest for very long playlists)'], ['normal', 'Normal'], ['fast', 'Fast (YouTube may ask Minapp to slow down)']].map(([k, label]) => ({
        label, type: 'radio', checked: (readCfg().dlSpeed || 'normal') === k, click: () => { writeCfg({ dlSpeed: k }); buildMenu(); },
      })) },
      ] },
    ] },
    { type: 'separator' },
    { label: 'Playlist window', click: send('playlist') },
    { label: 'Equalizer window', click: send('equalizer') },
    { label: 'Milkdrop', submenu: [
      { label: 'Milkdrop window', accelerator: 'CmdOrCtrl+Shift+K', click: () => win.webContents.send('milkdrop:toggle') },
      ...milkMenuItems(),
    ] },
    { label: 'Mini mode', accelerator: 'CmdOrCtrl+Shift+M', click: () => win.webContents.send('mini:toggle') },
    { label: 'Look', submenu: [
    { label: 'Album picture', submenu: [
      ...[['case', 'Cassette box'], ['tape', 'Cassette'], ['cd', 'CD'], ['vinyl', 'Record']].map(([k, label]) => ({ label, type: 'radio', checked: albumUi.look === k, click: () => win.webContents.send('album:options', { look: k }) })),
      { type: 'separator' },
      { label: 'Big (double size)', type: 'checkbox', checked: !!albumUi.big, click: () => win.webContents.send('album:options', { big: !albumUi.big }) },
      { label: 'Cover filter', submenu: [['dots32', 'Dots, 32 colours'], ['dots16', 'Dots, 16 colours'], ['pattern', 'Pattern'], ['gameboy', 'Game Boy green']]
        .map(([k, label]) => ({ label, type: 'radio', checked: albumUi.filter === k, click: () => win.webContents.send('album:options', { filter: k }) })) },
      { label: 'Spin the CD (slowly, while playing)', type: 'checkbox', checked: !!albumUi.spin, click: () => win.webContents.send('album:options', { look: 'cd', spin: !albumUi.spin }) },
    ] },
    { label: 'Lyrics / about the artist', type: 'checkbox', checked: infoUi.open, accelerator: 'CmdOrCtrl+Shift+L', click: () => win.webContents.send('info:options', { open: !infoUi.open }) },
    { label: 'Widget', submenu: [
      { label: 'Off (full player)', type: 'radio', checked: widget === 'off', click: () => setWidget('off', true) },
      { label: 'Small: timer + visualizer', type: 'radio', checked: widget === 'small', accelerator: 'CmdOrCtrl+Shift+W', click: () => setWidget('small', true) },
      { label: 'Large: timer + playlist', type: 'radio', checked: widget === 'large', accelerator: 'CmdOrCtrl+Alt+W', click: () => setWidget('large', true) },
      { type: 'separator' },
      { label: 'Stay on top of other windows', type: 'checkbox', checked: readCfg().widgetTop !== false, click: () => { writeCfg({ widgetTop: readCfg().widgetTop === false }); applyOnTop(); buildMenu(); } },
    ] },
    { label: 'Skins', submenu: skinsMenu() },
    { label: 'Size (or drag the left or right edge)', submenu: [0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((z) => ({ label: `${z}x`, type: 'radio', checked: z === zoom, click: () => { zoom = z; writeCfg({ zoom, zoomSet: 2 }); applySize(); } })) },
    { label: 'Pin on top', type: 'checkbox', checked: pinned, click: () => setPinned(!pinned) },
    ] },
    { label: 'Sound', submenu: [
      { label: eqLabel, type: 'checkbox', checked: eqOn, click: toggleEq },
      ...(isWin || isMac ? [{ label: 'Visualizer follows the music', type: 'checkbox', checked: vizOn, click: async () => { vizOn = !vizOn; vizFailed = false; if (vizOn) capExplicit = true; writeCfg({ viz: vizOn }); await applyAudio(); } }] : []),
      ...(isMac && macCaptureStatus() !== 'granted' ? [{ label: 'Visualizer: allow Minapp to hear the music…', click: () => { capExplicit = false; shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'); dialog.showMessageBox(win, { type: 'info', message: 'Allow Minapp under Screen & System Audio Recording', detail: 'In the System Settings window that just opened, switch Minapp on (if there are two Minapp lines, switch both on, or remove the old one with the minus button and open Minapp again). Then quit and reopen Minapp. Until then the visualizer uses a generic beat.' }); } }] : []),
      sleepMenu(),
    ] },
    { type: 'separator' },
    { label: 'Export', submenu: [
      { label: 'CrateDigger', submenu: [
        { label: 'Export the playlist that is playing now', click: () => exportCurrentToCrate().catch((e) => { log('export: ' + e.message); dialog.showMessageBox(win, { type: 'error', message: 'That did not work', detail: String(e.message || e) }); }).then((m) => { if (m && !/^(NOTHING|SIGN|CANCEL)/.test(m)) dialog.showMessageBox(win, { message: m === 'CSV SAVED' ? 'Saved as a CSV (CrateDigger is not installed here)' : 'Sent to CrateDigger', detail: 'The playlist that is playing now.' }); }) },
        { label: 'Send everything to CrateDigger…', click: sendEverythingToCrate },
        { label: 'Take back what I sent (not yet imported)…', click: () => takeBackFromCrate(null) },
        { label: 'Get CrateDigger', click: () => shell.openExternal(CRATE_PAGE) },
      ] },
      ...((readCfg().hiddenLists || []).length ? [{ label: `Show hidden playlists again (${readCfg().hiddenLists.length})`, click: () => { writeCfg({ hiddenLists: [] }); buildMenu(); } }] : []),
    ] },
    { label: 'Settings', submenu: [
      { label: 'Global hotkeys (Ctrl+Alt+←/→/↓/↑, L = like, I = lyrics)', type: 'checkbox', checked: cfgOn('hotkeys', true), click: () => { toggleCfg('hotkeys', true)(); registerHotkeys(); } },
      { label: 'Snap to screen edges', type: 'checkbox', checked: cfgOn('snap', true), click: toggleCfg('snap', true) },
      { label: 'Song-change notifications', type: 'checkbox', checked: cfgOn('toasts', false), click: toggleCfg('toasts', false) },
      ...(isWin ? [{ label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings(startItem()).openAtLogin,
        click: () => { try { const it = startItem(); app.setLoginItemSettings({ ...it, openAtLogin: !app.getLoginItemSettings(it).openAtLogin }); } catch (e) { log('login item failed: ' + e.message); } buildMenu(); } }] : []),
      { type: 'separator' },
      { label: 'Go back to an earlier version', submenu: (() => {
        const vs = updater.savedVersions(versionsDir()).filter((v) => v !== appVersion());
        return vs.length ? vs.map((v) => ({ label: `Minapp ${v}`, click: () => goBackTo(v) })) : [{ label: 'None saved yet (kept from the next update on)', enabled: false }];
      })() },
      ...(isWin ? [{ label: 'Check Spotify connection…', click: checkSpotify }] : []),
      { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
      ...(inMacBundle ? [{ label: 'Uninstall Minapp…', click: () => { const u = path.join(app.getPath('userData'), 'Uninstall Minapp.command'); if (fs.existsSync(u)) shell.openPath(u); } }] : []),
    ] },
    { type: 'separator' },
    { label: isMac ? 'Hide window' : 'Hide to tray', accelerator: 'Control+Alt+Up', registerAccelerator: false, click: () => win.hide() },
    { label: 'Quit', click: () => app.quit() },
  ];
}
// the progress bar's own pause / resume / stop buttons
ipcMain.on('download:ctl', (_e, a) => {
  if (!downloading) return;
  if (copying) { if (a === 'cancel') copyStop = true; return; }
  if (a === 'cancel') library.cancel(); else library.pause(a === 'pause');
  buildMenu();
});
// the playlist window's MENU button draws the same menu in the skin's own look: it gets the items as plain data
// (labels, ticks, sub-menus) and sends back the number of the one clicked
let menuClicks = [];
ipcMain.handle('menu:items', () => {
  menuClicks = [];
  const walk = (items) => (items || []).filter((m) => m && m.visible !== false).map((m) => {
    if (m.type === 'separator') return { sep: true };
    const o = { label: String(m.label || ''), on: !!m.checked, tick: m.type === 'checkbox' || m.type === 'radio', off: m.enabled === false };
    if (m.submenu) o.sub = walk(Array.isArray(m.submenu) ? m.submenu : []);
    else if (typeof m.click === 'function') { o.id = menuClicks.length; menuClicks.push(m.click); }
    return o;
  });
  try { return walk(menuItems()); } catch (e) { log('menu items error: ' + e.message); return []; }
});
ipcMain.on('menu:pick', (_e, id) => { const f = menuClicks[id]; if (typeof f === 'function') { try { f({}, win); } catch (e) { log('menu pick error: ' + e.message); } } });
// a right-click menu swallows the mouse release on a Mac, so any drag is stopped before it opens and a drag that is
// asked for right around it (a Ctrl+click is a left button press that also opens the menu) is ignored
ipcMain.on('menu:show', (_e, kind) => {
  stopDrags(); menuAt = Date.now();
  if (win) Menu.buildFromTemplate(kind === 'milk' ? milkMenuItems(true) : menuItems()).popup({ window: win, callback: () => { stopDrags(); menuAt = Date.now(); try { win.webContents.send('win:release'); } catch {} } });
});

function buildMenu() {
  if (!win || win.isDestroyed()) return;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Minapp', submenu: [{ role: 'about' }, { type: 'separator' }, ...(isMac ? [{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }] : []), { role: 'quit' }] },
    { label: 'Player', submenu: menuItems() },
    { label: 'Edit', submenu: [...(isMac ? [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }] : []), { role: 'copy' }, { role: 'paste' }, ...(isMac ? [{ role: 'selectAll' }] : [])] },
  ]));
  // Windows: the frameless player has no menu bar, so the same menu lives in the tray icon
  if (isWin) {
    try {
      if (!tray) {
        const ico = path.join(__dirname, 'icon.ico');
        tray = new Tray(nativeImage.createFromPath(ico).isEmpty() ? nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 }) : ico); // holds every size, so it stays sharp on scaled screens
        tray.setToolTip('Minapp');
        tray.on('click', toggleVisible);
      }
      tray.setContextMenu(Menu.buildFromTemplate(menuItems()));
    } catch (e) { log('tray failed: ' + e.message); }
  }
}

// Keep a remembered position only if it is still on a connected screen.
function restorePos(pos) {
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return;
  const ok = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return pos.x > a.x - 100 && pos.x < a.x + a.width - 60 && pos.y >= a.y - 4 && pos.y < a.y + a.height - 40;
  });
  if (!ok) return;
  win.setPosition(Math.round(pos.x), Math.round(pos.y));
  setHome({ x: Math.round(pos.x), y: Math.round(pos.y), width: winSize(275), height: winSize(116) }, 0);
  if (Array.isArray(pos.over) && pos.over.length === 4 && pos.over.every((n) => Number.isFinite(n) && n >= 0)) home.over = pos.over;
}

app.on('activate', () => { if (win && !win.isVisible()) { win.show(); win.focus(); } });
app.on('second-instance', () => { if (win) { if (!win.isVisible()) win.show(); if (win.isMinimized()) win.restore(); win.focus(); } });

// Mac: an Intel engine running under Rosetta on an Apple chip is slow. Prepare the native engine and offer to switch.
function macArm64Switch() {
  let script;
  try {
    script = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'minapp-arm64-')), 'mac-arm64-switch.sh');
    fs.copyFileSync(path.join(__dirname, 'mac-arm64-switch.sh'), script);
  } catch (e) { log('arm64 switch: could not stage the script: ' + e.message); return; }
  execFile('/bin/bash', [script, 'build', process.versions.electron], { timeout: 20 * 60 * 1000, maxBuffer: 16 * 1024 * 1024 }, async (err, stdout) => {
    if (err || !String(stdout).includes('ready')) { if (err) log('arm64 switch: build failed: ' + err.message); return; }
    log('arm64 switch: native engine ready');
    const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
      type: 'info', buttons: ['Restart now', 'Later'], defaultId: 0, cancelId: 1,
      message: 'Minapp can now run at full speed on this Mac',
      detail: "Minapp was running in Intel compatibility mode, which made it slow. The version made for your Mac's Apple chip is ready. Restart Minapp to switch.\n\nAfter the restart macOS may ask once more whether Minapp may control Spotify, and the visualizer may need allowing again under System Settings > Privacy & Security > Screen & System Audio Recording."
    });
    const run = (mode) => { try { spawn('/bin/bash', [script, 'swap', String(process.pid), mode], { detached: true, stdio: 'ignore' }).unref(); } catch (e) { log('arm64 switch: ' + e.message); } };
    if (r.response === 0) { run('open'); app.quit(); }
    else app.once('will-quit', () => run('noopen'));
  });
}

app.whenReady().then(() => {
  if (isMac) {
    log('engine: ' + process.arch + (app.runningUnderARM64Translation ? ' (translated by Rosetta: slow)' : ' (native)') + ', Electron ' + process.versions.electron);
    if (inMacBundle && app.runningUnderARM64Translation && !process.env.SKIN_FAKE) setTimeout(macArm64Switch, 20000);
    // Mac: the launcher in Applications (a small script) is not replaced by an in-app update, so an old launcher would still
    // rebuild the engine when a new zip is installed. Hand it the current script (it is only a script; the engine and its
    // macOS permissions are not touched).
    if (inMacBundle && !process.env.SKIN_FAKE) {
      try {
        const L = path.join(__dirname, 'mac-launcher.sh');
        if (fs.existsSync(L)) for (const a of ['/Applications/Minapp.app', path.join(os.homedir(), 'Applications', 'Minapp.app')]) {
          const T = path.join(a, 'Contents', 'MacOS', 'Minapp');
          if (fs.existsSync(T) && !fs.readFileSync(T).equals(fs.readFileSync(L))) { fs.writeFileSync(T, fs.readFileSync(L)); fs.chmodSync(T, 0o755); log('launcher refreshed: ' + T); }
        }
      } catch {}
    }
  }
  // start the Spotify helper right now, in parallel with the window loading, instead of on the first poll
  if (isWin && !process.env.SKIN_FAKE) { try { psStart(); } catch (e) { log('helper pre-start failed: ' + e.message); } }
  const cfg = readCfg();
  zoom = cfg.zoomSet === 2 && cfg.zoom ? cfg.zoom : 1; // older versions saved a bigger default
  // 1.9.88: dragging the playlist's bottom edge (meant to make the playlist taller) rescaled the whole app instead, so
  // anyone who tried it got a giant player: back to normal size once
  if (!cfg.zoomFix188) { zoom = 1; writeCfg({ zoom: 1, zoomSet: 2, zoomFix188: true }); }
  vizOn = cfg.viz !== false;
  eqPref = cfg.eqPref === 'capture' ? 'capture' : 'apo';
  win = new BrowserWindow({
    width: Math.round(275 * zoom), height: Math.round(116 * zoom), useContentSize: true,
    frame: false, transparent: true, hasShadow: false, resizable: false, backgroundColor: '#00000000', title: 'Minapp',
    icon: path.join(__dirname, isWin ? 'icon.ico' : 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, autoplayPolicy: 'no-user-gesture-required' },
  });
  restorePos(cfg.pos);
  if (cfg.pos && !cfg.pos.player) posOld = true;
  // dropping a file on the window must never navigate away from the player
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    if (frameName === 'minapp-visuals' && url === 'about:blank') return { action: 'allow', overrideBrowserWindowOptions: milkWindowOpenOptions() };
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('did-create-window', (w, details) => {
    if (details.frameName !== 'minapp-visuals') return;
    visualsWin = w;
    w.setMenuBarVisibility(false);
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.on('closed', () => { if (visualsWin === w) visualsWin = null; });
    if (pendingOut.full) visualsFull(true);
    log('visuals window opened (' + (pendingOut.full ? 'fullscreen' : 'window') + ')');
  });
  win.webContents.on('render-process-gone', (_e, d) => { log('renderer gone: ' + d.reason); if (d.reason !== 'clean-exit') win.webContents.reload(); });
  installCaptureHandler();
  setInterval(capWatchdog, 8000);
  if (isMac && app.dock) { try { app.dock.setIcon(nativeImage.createFromPath(path.join(__dirname, 'icon.png'))); } catch {} }
  setInterval(() => { if (source === 'spotify') refreshSpotifyQueue(); }, 15000); // plus an immediate refresh whenever the song changes or a skip happens
  pinned = !!cfg.onTop;
  widget = cfg.widget === 'small' || cfg.widget === 'large' ? cfg.widget : 'off';
  applyOnTop();
  win.setVisibleOnAllWorkspaces(true);
  win.loadFile(pagePath('index.html'));
  win.webContents.on('did-finish-load', () => {
    if (global.__minappExt) { try { fs.rmSync(global.__minappExt, { force: true }); } catch {} }
    applySize();
    setTimeout(() => { posOld = false; }, 4000); // the panel remembered as open is back by now
    setTimeout(applyAudio, 1200); // start the visualizer / restore the equalizer once the page is up
  });
  win.on('closed', () => app.quit());
  for (const ev of ['blur', 'hide', 'minimize']) win.on(ev, stopDrags);
  win.webContents.on('did-start-navigation', () => { stopDrags(); hitRects = null; setIgnore(false); }); win.webContents.on('render-process-gone', stopDrags);
  win.on('hide', savePos);
  win.on('session-end', () => { savePos(); eqOn = false; writeApo(true); }); // Windows shutting down: 'before-quit' does not come then, and the equalizer would stay on for the whole computer
  app.on('before-quit', savePos);
  // Equalizer comes back on its own only where it is safe: YouTube capture, or the Equalizer APO route.
  // The experimental mute-and-replay capture is always opt-in.
  if (cfg.eq && ((cfg.source === 'youtube' && cfg.yt) || (cfg.eqPref !== 'capture' && apoDir() && apoEnsureInclude().ok))) eqOn = true;
  buildMenu();
  if (ytApi.signedIn()) ytApi.refreshPlaylists();
  registerHotkeys();
  win.webContents.once('did-finish-load', () => setTimeout(whatsNew, 1500));
  // quiet checks for a new release: shortly after start, then every 30 minutes, and when the player is brought to the front
  // (at most every 5 minutes). The light bulb and the menu then show "Update available". Repeat checks are tiny (ETag).
  let lastQuiet = 0;
  const quietCheck = () => { if (Date.now() - lastQuiet < 3e5) return; lastQuiet = Date.now(); checkForUpdate(false); };
  setTimeout(quietCheck, 15000);
  setInterval(quietCheck, 18e5).unref();
  win.on('focus', quietCheck);
  app.on('will-quit', () => globalShortcut.unregisterAll());
  // start on YouTube again only if the last session ended there and a link is saved
  if (cfg.source === 'youtube' && cfg.yt) setSource('youtube');
  else if (cfg.source === 'ytmusic') setSource('ytmusic');
  else if (cfg.source === 'local') setSource('local');
  else if (eqOn) setTimeout(() => { writeApo(true); }, 1500);
  watchSkinLibrary();
  ipcMain.on('viz:bars', (_e, b) => widgetBridge.setBars(b));
  widgetBridge.init({
    doCmd, log,
    // a picture of the player's main window (top-left 275x116 of the page, scaled by the Size setting) for the widget
    capture: async () => {
      if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return null;
      const img = await win.webContents.capturePage({ x: 0, y: 0, width: Math.round(275 * zoom), height: Math.round(116 * zoom) }, { stayHidden: true });
      return img.isEmpty() ? null : img.toPNG();
    },
  }); // macOS desktop widget (mac/widget); a no-op elsewhere
});
app.on('window-all-closed', () => app.quit());
