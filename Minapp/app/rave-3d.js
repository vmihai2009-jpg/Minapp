import { WALL } from './mihai-wall.js';
// Live 3D scenes for the RAVE look set: real-time ray-marched fly-throughs (an alien terrain with planets, a neon
// corridor, a circuit-board city) drawn with WebGL, plus the VJ video loops from the loops folder. Written for Minapp
// (no outside code). Each scene reads B (bass 0..1), L (level) and K (a kick that flashes to 1 and fades).
const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0,1);}';
const HEAD='precision highp float;uniform vec2 R;uniform float T,B,L,K;\n';
export const SCENES = [
['ALIEN TERRAIN',`
float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
float ter(vec2 p){float a=0.,s=1.,f=.35;for(int i=0;i<6;i++){float n=n2(p*f);a+=s*(1.-abs(n*2.-1.));s*=.45;f*=2.1;}return a*a*.9;}
void main(){vec2 u=(gl_FragCoord.xy-.5*R)/R.y;float t=T*(1.4+B*1.5);
vec3 ro=vec3(sin(T*.13)*2.,3.2,t*3.);vec3 rd=normalize(vec3(u.x,u.y-.18,1.2));
float d=.1;float hit=0.;for(int i=0;i<110;i++){vec3 p=ro+rd*d;float h=p.y-ter(p.xz);if(h<.004*d){hit=1.;break;}d+=h*.45;if(d>60.)break;}
vec3 sky=mix(vec3(.95,.45,.2),vec3(.25,.05,.4),clamp(u.y*2.+.3,0.,1.));
vec2 pc=u-vec2(.32,.22);float pl=smoothstep(.13,.125,length(pc));sky=mix(sky,vec3(.12,.06,.18)+vec3(.9,.6,.3)*smoothstep(.13,.0,length(pc-vec2(-.05,.05)))*.5,pl);
float pl2=smoothstep(.06,.055,length(u-vec2(-.45,.3)));sky=mix(sky,vec3(.3,.9,.4)*.8,pl2);
vec3 col=sky;if(hit>0.){vec3 p=ro+rd*d;vec2 e=vec2(.02,0);vec3 n=normalize(vec3(ter(p.xz-e.xy)-ter(p.xz+e.xy),2.*e.x,ter(p.xz-e.yx)-ter(p.xz+e.yx)));
float dif=clamp(dot(n,normalize(vec3(.4,.5,.6))),0.,1.);vec3 rock=mix(vec3(.04,.03,.1),vec3(.35,.3,.75),dif)+vec3(.9,.4,.2)*pow(1.-clamp(n.y,0.,1.),3.)*.4;
float grid=smoothstep(.94,1.,abs(fract(p.z*.5)-.5)*2.)+smoothstep(.94,1.,abs(fract(p.x*.5)-.5)*2.);rock+=vec3(1.,.2,.8)*grid*(.15+K*1.2);
col=mix(rock,sky,1.-exp(-d*.045));}
col*=1.+K*.35;gl_FragColor=vec4(pow(col,vec3(.9)),1);}`],
['NEON CORRIDOR',`
mat2 r2(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float box(vec3 p,vec3 b){vec3 q=abs(p)-b;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.);}
float map(vec3 p){vec3 q=p;q.z=mod(q.z,2.)-1.;float w=-box(p*vec3(1,1,0),vec3(1.6,1.1,1e3));float rib=box(q,vec3(1.7,1.2,.08))-.0;rib=max(rib,-box(q,vec3(1.45,.95,.2)));return min(w,rib);}
void main(){vec2 u=(gl_FragCoord.xy-.5*R)/R.y;float t=T*(2.+B*3.);vec3 ro=vec3(sin(T*.4)*.3,cos(T*.3)*.2,t);vec3 rd=normalize(vec3(u,1.));rd.xy*=r2(sin(T*.2)*.15);
float d=0.;vec3 glow=vec3(0);for(int i=0;i<90;i++){vec3 p=ro+rd*d;float m=map(p);
float z=p.z;float strip=abs(abs(p.x)-1.55)+abs(p.y+.95);vec3 c=mix(vec3(1.,.1,.7),vec3(.1,1.,.6),.5+.5*sin(floor(z*.5)+T));
glow+=c*.0025/(.002+strip*strip)*(.4+K);glow+=vec3(.2,.6,1.)*.0015/(.003+pow(abs(mod(z,2.)-1.),2.)+abs(p.y-1.05))*(L*3.);
if(m<.002)break;d+=m*.7;if(d>40.)break;}
vec3 p=ro+rd*d;vec2 e=vec2(.003,0);vec3 n=normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));
vec3 col=vec3(.04,.05,.07)*(.5+.5*n.y)+glow*.6;col=mix(col,vec3(0),1.-exp(-d*.06));col+=K*.08;gl_FragColor=vec4(col,1);}`],
['CIRCUIT CITY',`
float h2(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*13758.5453);}
float map(vec3 p){vec2 id=floor(p.xz);float h=h2(id)*1.4*step(.35,h2(id+3.1));vec3 q=p;q.xz=fract(q.xz)-.5;vec3 b=abs(q-vec3(0,h*.5,0))-vec3(.36,h*.5,.36);return min(p.y,length(max(b,0.))+min(max(b.x,max(b.y,b.z)),0.));}
void main(){vec2 u=(gl_FragCoord.xy-.5*R)/R.y;float t=T*(.8+B);vec3 ro=vec3(t*.7,2.2+sin(T*.2)*.4,t);vec3 ta=ro+vec3(.6,-1.1,1.);vec3 f=normalize(ta-ro),r=normalize(cross(vec3(0,1,0),f)),up=cross(f,r);vec3 rd=normalize(f+u.x*r+u.y*up);
float d=0.;for(int i=0;i<100;i++){float m=map(ro+rd*d);if(m<.002)break;d+=m*.8;if(d>30.)break;}
vec3 p=ro+rd*d;vec2 g=fract(p.xz)-.5;vec2 id=floor(p.xz);
float lines=smoothstep(.02,0.,abs(abs(g.x)-.45))+smoothstep(.02,0.,abs(abs(g.y)-.45));
float pulse=smoothstep(.15,0.,abs(fract(p.x*.25+p.z*.25-T*.8)-.5));
vec3 c1=mix(vec3(1.,.15,.6),vec3(.2,1.,.7),h2(id));
vec3 col=vec3(.03)+c1*lines*(.35+pulse*2.+K*1.5);
if(p.y>.01){vec3 q=abs(fract(p)-.5);float edge=smoothstep(.02,0.,.36-max(q.x,q.z))*step(.01,p.y);float win=step(.47,fract(p.y*8.))*step(.3,h2(floor(p.xz*7.)+floor(p.y*8.)));col=vec3(.02,.02,.03)+c1*(edge*(.5+K*1.5)+win*.35*(.5+pulse));}
col=mix(col,vec3(.05,0.,.08),1.-exp(-d*.08));gl_FragColor=vec4(col,1);}`],
];

// The MIHAI wall: Mihai's own corrugated wall (a grey picture), coloured live. Its ribs light up like an equaliser, the three
// stretches behind the chickens have related colours, and a corner hit (HIT seconds ago at C) washes a new colour (HB) over the old (HA).
const WALL_FS = `uniform sampler2D W;uniform float S[16];uniform float HA,HB,HIT;uniform vec2 C;
vec3 hsv(float h,float s,float v){return v*mix(vec3(1.),clamp(abs(fract(h+vec3(0.,2./3.,1./3.))*6.-3.)-1.,0.,1.),s);}
float lev(float x){float f=clamp(x,0.,1.)*15.;float r=0.;for(int i=0;i<16;i++)r+=S[i]*max(0.,1.-abs(f-float(i)));return r;}
void main(){vec2 u=gl_FragCoord.xy/R;float as=R.x/R.y;
float tx=u.x*as/.675*.62;tx=abs(mod(tx+1.,2.)-1.);
float w=texture2D(W,vec2(tx,u.y*.96+.02+.01*sin(T*.5+u.x*4.))).r;w=clamp((w-.56)*2.1+.5,.05,1.);
float d=length((u-C)*vec2(as,1.)),fr=HIT*2.2-d;float on=smoothstep(0.,.12,fr);
float zone=(smoothstep(.28,.38,u.x)+smoothstep(.62,.72,u.x))*.07;
float h=mix(HA,HB,on)+zone+.02*sin(T*.3);if(abs(HA-HB)>.001&&on>0.&&on<1.)h=on<.5?HA+zone:HB+zone;
float n=36.*as/1.78;float id=(floor(u.x*n)+.5)/n;float l=lev(abs(id-.5)*2.);
float bar=smoothstep(.02,-.02,u.y-l*.9);float top=smoothstep(.03,0.,abs(u.y-l*.9))*step(.04,l);
vec3 c=hsv(h,.72,w*(.42+.2*B));
c+=hsv(h+.07,.62,w*w)*bar*(.55+.35*B);c+=hsv(h+.14,.35,1.)*top*.28*w;
c*=1.+K*.35;c+=vec3(1.)*exp(-abs(fr)*9.)*exp(-HIT*1.2)*.8;c+=hsv(HB,.4,1.)*.35*exp(-HIT*4.);
c*=1.-.35*pow(length(u-.5)*1.25,2.);gl_FragColor=vec4(c,1.);}`;

// One drawing layer laid over the Milkdrop picture, in the player window or in the output window.
// show({kind:'scene', i}) | show({kind:'video', url}) | show(null) to hide; draw(ts, rect, audio) every frame.
export function layerSurface(doc, win, log, onFail, blendSec) {
  // two video players take turns so one clip can fade into the next; the 3D canvas fades in and out the same way
  const cv = doc.createElement('canvas');
  const vids = [doc.createElement('video'), doc.createElement('video')];
  cv.style.cssText = 'position:fixed;pointer-events:none;z-index:98;display:none;background:#000;opacity:0';
  for (const v of vids) {
    v.style.cssText = 'position:fixed;pointer-events:none;z-index:98;display:none;opacity:0;object-fit:cover;background:#000;transform-origin:50% 50%';
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.addEventListener('error', () => { if (!v.getAttribute('src')) return; if (log) log('loop cannot play: ' + v.src); if (onFail && item && item.kind === 'video' && item.url === v.src) onFail(item); });
  }
  doc.body.appendChild(cv); vids.forEach((v) => doc.body.appendChild(v));
  // ----- MIHAI look: the three cut-out chickens side by side (see-through clips) in front of the painted wall from the same clips -----
  const tri = { cv: doc.createElement('canvas'), vids: [0, 1, 2].map(() => doc.createElement('video')), on: false, gl: null, prog: null, tex: false };
  tri.cv.style.cssText = 'position:fixed;pointer-events:none;z-index:98;display:none;background:#000';
  doc.body.appendChild(tri.cv);
  for (const v of tri.vids) {
    v.style.cssText = 'position:fixed;pointer-events:none;z-index:98;display:none;object-fit:contain;object-position:50% 100%;background:transparent;transform-origin:50% 100%';
    v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    v.addEventListener('error', () => { if (v.getAttribute('src') && log) log('mihai clip cannot play: ' + v.src); });
    doc.body.appendChild(v);
  }
  let hueA = 0.38, hueB = 0.38, tintN = null, tintAt = -1e9, hitX = 0, hitY = 0, triT = 0, triLast = 0;
  const bars = new Float32Array(16);
  function triShow(urls) {
    tri.on = !!urls;
    tri.vids.forEach((v, i) => {
      if (urls && urls[i]) { if (v.getAttribute('src') !== urls[i]) v.src = urls[i]; v.play().catch((e) => log && log('mihai clip failed: ' + e.message)); }
      else { try { v.pause(); } catch {} v.removeAttribute('src'); try { v.load(); } catch {} v.style.display = 'none'; }
    });
    if (!urls) tri.cv.style.display = 'none';
  }
  function triGl() {
    const g = tri.gl = tri.cv.getContext('webgl', { antialias: false, alpha: false });
    if (!g) { if (log) log('mihai wall: no WebGL'); return; }
    const p = g.createProgram();
    for (const [t, src] of [[g.VERTEX_SHADER, VS], [g.FRAGMENT_SHADER, HEAD + WALL_FS]]) {
      const sh = g.createShader(t); g.shaderSource(sh, src); g.compileShader(sh);
      if (!g.getShaderParameter(sh, g.COMPILE_STATUS) && log) log('mihai wall failed: ' + g.getShaderInfoLog(sh));
      g.attachShader(p, sh);
    }
    g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) return;
    tri.prog = p; g.useProgram(p);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
    const loc = g.getAttribLocation(p, 'p'); g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
    tri.u = {}; for (const n of ['R', 'T', 'B', 'L', 'K', 'S', 'HA', 'HB', 'HIT', 'C']) tri.u[n] = g.getUniformLocation(p, n);
    const im = new Image();
    im.onload = () => {
      g.bindTexture(g.TEXTURE_2D, g.createTexture()); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
      g.texImage2D(g.TEXTURE_2D, 0, g.LUMINANCE, g.LUMINANCE, g.UNSIGNED_BYTE, im);
      for (const w of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, w, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR); tri.tex = true;
    };
    im.src = WALL;
  }
  function triDraw(ts, r, a, scale, corner) {
    const dt = triLast ? Math.min(0.1, (ts - triLast) / 1000) : 0; triLast = ts; triT += dt;
    // the logo hit a corner: a new wall colour, clearly different from the last one, washes in from that corner
    const n = corner ? corner.n : 0;
    if (tintN === null) tintN = n;
    if (n !== tintN) { tintN = n; tintAt = ts; hitX = corner.x; hitY = corner.y; hueA = hueB; hueB = (hueB + 0.25 + Math.random() * 0.5) % 1; }
    const hit = (ts - tintAt) / 1000, flash = Math.max(0, 1 - hit / 0.7);
    if (!tri.gl) triGl();
    tri.cv.style.display = 'block'; place(tri.cv, r);
    if (tri.prog && tri.tex) {
      const g = tri.gl, u = tri.u, W = Math.max(64, Math.round(r.w * scale)), H = Math.max(36, Math.round(r.h * scale));
      if (tri.cv.width !== W || tri.cv.height !== H) { tri.cv.width = W; tri.cv.height = H; }
      const S = a.S; for (let i = 0; i < 16; i++) { const v = S ? S[i] : a.B; bars[i] = Math.max(v, bars[i] - dt * 1.6); } // quick up, slow down
      g.viewport(0, 0, W, H);
      g.uniform2f(u.R, W, H); g.uniform1f(u.T, triT); g.uniform1f(u.B, a.B); g.uniform1f(u.L, a.L); g.uniform1f(u.K, a.K);
      g.uniform1fv(u.S, bars); g.uniform1f(u.HA, hueA); g.uniform1f(u.HB, hueB); g.uniform1f(u.HIT, Math.min(hit, 10)); g.uniform2f(u.C, hitX, hitY);
      g.drawArrays(g.TRIANGLES, 0, 3);
    }
    // the chickens keep their own colours; each one bobs to its own part of the sound (bass, middle, highs)
    const cw = Math.min(r.w / 3, r.h * 0.56), x0 = r.l + (r.w - cw * 3) / 2;
    const own = [a.K, (bars[6] + bars[7]) / 2, (bars[11] + bars[12]) / 2];
    tri.vids.forEach((v, i) => {
      if (!v.getAttribute('src')) return;
      v.style.display = 'block';
      place(v, { l: x0 + cw * i, t: r.t + r.h * 0.05, w: cw, h: r.h * 0.92 });
      const q = Math.min(1, own[i] * 0.7 + a.K * 0.3);
      v.style.transform = `scale(${(1 - q * 0.012).toFixed(4)},${(1 + q * 0.035).toFixed(4)})`;
      v.style.filter = flash > 0 ? `brightness(${(1 + flash * 0.5).toFixed(2)})` : '';
    });
  }
  let gl = null, buf = null, progs = {}, item = null, t0 = 0, front = 0, fadeFrom = 0, hueDrift = 0, rect = null;
  const fade = () => Math.max(0.05, typeof blendSec === 'function' ? blendSec() : 2);
  const setFade = (el, on) => { el.style.transition = `opacity ${fade()}s ease-in-out`; el.style.opacity = on ? '1' : '0'; };
  function prog(i) {
    if (progs[i] !== undefined) return progs[i];
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, HEAD + SCENES[i][1]]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && log) log('3d scene failed: ' + gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    progs[i] = gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
    return progs[i];
  }
  const place = (el, r) => { el.style.left = r.l + 'px'; el.style.top = r.t + 'px'; el.style.width = r.w + 'px'; el.style.height = r.h + 'px'; };
  // ----- clip-to-clip transitions: a different one each time -----
  const flashEl = doc.createElement('div');
  flashEl.style.cssText = 'position:fixed;pointer-events:none;z-index:98;display:none;opacity:0;background:#fff;mix-blend-mode:screen';
  doc.body.appendChild(flashEl);
  const KINDS = ['flash', 'zoom', 'whip', 'glitch', 'spin', 'strobe', 'tunnel'];
  let lastKind = '';
  function transition(nv, ov) {
    let kind; do { kind = KINDS[Math.floor(Math.random() * KINDS.length)]; } while (kind === lastKind);
    lastKind = kind;
    const d = Math.max(450, Math.min(2200, fade() * 1000)), E = 'cubic-bezier(.7,0,.3,1)';
    const an = (el, kf, ms, opt) => { try { return el.animate(kf, { duration: ms, easing: E, fill: 'none', ...(opt || {}) }); } catch { return null; } };
    nv.style.transition = 'none'; nv.style.opacity = '1';
    if (ov) { ov.style.transition = 'none'; }
    const hide = (el) => { if (el) { el.style.opacity = '0'; } };
    if (kind === 'flash') { // white burst, cut underneath
      if (rect) place(flashEl, rect); flashEl.style.display = 'block';
      an(flashEl, [{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], d * 0.8).onfinish = () => { flashEl.style.display = 'none'; };
      an(nv, [{ opacity: 0 }, { opacity: 0, offset: 0.24 }, { opacity: 1, offset: 0.26 }, { opacity: 1 }], d * 0.8, { easing: 'linear' });
      if (ov) { an(ov, [{ opacity: 1 }, { opacity: 1, offset: 0.24 }, { opacity: 0, offset: 0.26 }, { opacity: 0 }], d * 0.8, { easing: 'linear' }); hide(ov); }
    } else if (kind === 'zoom') { // zoom-blur through the old clip into the new
      an(nv, [{ opacity: 0, transform: 'scale(1.8)', filter: 'blur(18px) brightness(2)' }, { opacity: 1, transform: 'scale(1)', filter: 'blur(0) brightness(1)' }], d);
      if (ov) { an(ov, [{ opacity: 1, transform: 'scale(1)', filter: 'blur(0)' }, { opacity: 0, transform: 'scale(2.4)', filter: 'blur(20px)' }], d); hide(ov); }
    } else if (kind === 'whip') { // fast whip pan with motion blur
      const dir = Math.random() < 0.5 ? 1 : -1;
      an(nv, [{ transform: `translateX(${dir * 100}%)`, filter: 'blur(14px)' }, { transform: 'translateX(0)', filter: 'blur(0)' }], d * 0.7);
      if (ov) { an(ov, [{ opacity: 1, transform: 'translateX(0)', filter: 'blur(0)' }, { opacity: 1, transform: `translateX(${-dir * 100}%)`, filter: 'blur(14px)' }], d * 0.7); hide(ov); }
    } else if (kind === 'glitch') { // a few frames of torn, colour-shifted slices, then cut
      const steps = [];
      for (let i = 0; i <= 10; i++) { const y = Math.random() * 80, h = 5 + Math.random() * 25, x = (Math.random() - 0.5) * 30; steps.push({ opacity: i < 10 && i % 2 ? 0.2 : 1, transform: `translateX(${i < 10 ? x : 0}px)`, clipPath: i < 10 ? `inset(${y}% 0 ${Math.max(0, 100 - y - h)}% 0)` : 'inset(0 0 0 0)', filter: i < 10 ? `hue-rotate(${Math.random() * 360}deg) saturate(3) contrast(1.6)` : 'none' }); }
      an(nv, steps, d * 0.6, { easing: 'steps(1, end)' });
      if (ov) { an(ov, [{ opacity: 1, filter: 'none' }, { opacity: 1, filter: 'hue-rotate(180deg) invert(1)', offset: 0.5 }, { opacity: 0 }], d * 0.6, { easing: 'steps(4, end)' }); hide(ov); }
    } else if (kind === 'spin') { // the new clip spins in from small
      an(nv, [{ opacity: 0, transform: 'scale(.3) rotate(-90deg)' }, { opacity: 1, transform: 'scale(1) rotate(0)' }], d);
      if (ov) { an(ov, [{ opacity: 1, transform: 'scale(1) rotate(0)' }, { opacity: 0, transform: 'scale(1.5) rotate(60deg)' }], d); hide(ov); }
    } else if (kind === 'strobe') { // hard cuts back and forth, like a strobe
      const n = 8, kf = []; for (let i = 0; i <= n; i++) kf.push({ opacity: i === n ? 1 : i % 2 ? 1 : 0, filter: i % 2 ? 'brightness(1.8)' : 'brightness(1)' });
      an(nv, kf, d * 0.7, { easing: 'steps(1, end)' });
      if (ov) { const k2 = kf.map((f, i) => ({ opacity: i === n ? 0 : i % 2 ? 0 : 1 })); an(ov, k2, d * 0.7, { easing: 'steps(1, end)' }); hide(ov); }
    } else { // tunnel: the old clip shrinks into the middle and the new one bursts out of it
      an(nv, [{ opacity: 1, clipPath: 'circle(0% at 50% 50%)', transform: 'scale(1.3)' }, { opacity: 1, clipPath: 'circle(75% at 50% 50%)', transform: 'scale(1)' }], d);
      if (ov) { an(ov, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0.6, transform: 'scale(.6)' }], d); hide(ov); }
    }
    return kind;
  }
  function stopVid(v, keepFade) { if (!keepFade) setFade(v, false); else v.style.opacity = '0'; setTimeout(() => { if (v.style.opacity === '0') { try { v.pause(); } catch {} v.style.display = 'none'; v.removeAttribute('src'); try { v.load(); } catch {} } }, fade() * 1000 + 100); }
  return {
    show(it) {
      const was = item; item = it; t0 = 0;
      if (it && it.kind === 'trio') { vids.forEach((v) => { if (v.style.display !== 'none') stopVid(v); }); setFade(cv, false); triShow(it.urls); return; }
      if (tri.on) triShow(null);
      if (it && it.kind === 'video') {
        // load into the hidden player, start it, then cross-fade once it has a picture
        const nv = vids[1 - front], ov = vids[front];
        front = 1 - front;
        nv.style.display = 'block'; nv.style.opacity = '0'; nv.style.transition = 'none';
        if (rect) place(nv, rect);
        nv.src = it.url;
        const go = () => {
          nv.removeEventListener('playing', go); if (item !== it) return;
          const from = was && was.kind === 'video' ? ov : was && was.kind === 'scene' ? cv : null;
          transition(nv, from);
          if (was && was.kind === 'video') stopVid(ov, true); if (was && was.kind === 'scene') setFade(cv, false);
        };
        nv.addEventListener('playing', go);
        // a clip that never starts (stalled or unreadable) would leave the old picture up for the whole look: skip it
        setTimeout(() => { if (item === it && nv.src && (nv.paused || nv.readyState < 3) && getComputedStyle(nv).opacity === '0') { if (log) log('milkdrop clip did not start in 4 s: ' + it.url.split('/').pop()); if (onFail) onFail(it); } }, 4000);
        try { nv.currentTime = 0; } catch {}
        nv.play().catch((e) => log && log('loop failed: ' + e.message));
      } else {
        vids.forEach((v) => { if (v.style.display !== 'none') stopVid(v); });
        if (it && it.kind === 'scene') { cv.style.display = 'block'; requestAnimationFrame(() => setFade(cv, true)); }
        else setFade(cv, false);
      }
    },
    showing: () => item,
    draw(ts, r, a, scale, corner) {
      if (!r || r.w < 20 || r.h < 20) { cv.style.display = 'none'; vids.forEach((v) => { v.style.display = 'none'; }); if (tri.on) { tri.cv.style.display = 'none'; tri.vids.forEach((v) => { v.style.display = 'none'; }); } return; }
      rect = r;
      if (tri.on) { triDraw(ts, r, a, scale, corner); return; }
      if ((!item || item.kind !== 'scene') && getComputedStyle(cv).opacity === '0') cv.style.display = 'none';
      // the reactive part for clips: a punch of light and a small zoom on every kick, colour pushed with the bass,
      // a slow colour drift, and a red/cyan split on hard kicks
      hueDrift = (hueDrift + 0.04 + a.B * 0.35) % 360;
      for (const v of vids) {
        if (v.style.display === 'none') continue;
        place(v, r);
        const k = a.K;
        v.style.filter = `brightness(${(1 + k * 0.6).toFixed(2)}) contrast(${(1.05 + k * 0.25).toFixed(2)}) saturate(${(1.2 + a.B * 0.6).toFixed(2)}) hue-rotate(${(hueDrift * 0.15 + k * 18).toFixed(1)}deg)` + (k > 0.6 ? ` drop-shadow(${(k * 6).toFixed(1)}px 0 0 rgba(255,0,80,.55)) drop-shadow(${(-k * 6).toFixed(1)}px 0 0 rgba(0,230,255,.55))` : '');
        v.style.transform = `scale(${(1.02 + k * 0.05 + a.L * 0.04).toFixed(3)})`;
      }
      if (!item || item.kind !== 'scene') { if (cv.style.display !== 'none') place(cv, r); return; }
      if (!gl) {
        gl = cv.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'high-performance' });
        if (!gl) { if (log) log('3d scenes: no WebGL'); item = null; return; }
        buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      }
      const p = prog(item.i); if (!p) return;
      cv.style.display = 'block'; place(cv, r);
      const W = Math.max(64, Math.round(r.w * scale)), H = Math.max(36, Math.round(r.h * scale));
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      if (!t0) t0 = ts;
      gl.viewport(0, 0, W, H); gl.useProgram(p);
      const loc = gl.getAttribLocation(p, 'p'); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.uniform2f(gl.getUniformLocation(p, 'R'), W, H); gl.uniform1f(gl.getUniformLocation(p, 'T'), (ts - t0) / 1000 + (item.i * 37));
      gl.uniform1f(gl.getUniformLocation(p, 'B'), a.B); gl.uniform1f(gl.getUniformLocation(p, 'L'), a.L); gl.uniform1f(gl.getUniformLocation(p, 'K'), a.K);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    remove() { tri.vids.forEach((v) => { try { v.pause(); } catch {} v.remove(); }); tri.cv.remove(); vids.forEach((v) => { try { v.pause(); } catch {} v.remove(); }); cv.remove(); },
  };
}
