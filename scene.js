import { pacer } from './pace.js';
import { NB, ND, VERT, SCENE, TAA, BLUR, POST } from './shaders.js';

const canvas = document.getElementById('scene');
const root = document.documentElement;
const q = new URLSearchParams(location.hostname === 'localhost' ? location.search : '') /* test hooks, local only */;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const FULL = 1.52, EMPTY = 0.36;
/* one measured pour, in seconds: the stream lands, thins, breaks; the drink is left to settle; the light goes down on it */
const LAND = 1.5, THIN = 11.4, BREAK = 14.4, DRIPS = [15.0, 15.9, 17.3], DIM = 27.0, DARK = 29.0, CYCLE = 29.4, FALL = 0.72;
/* before zero: the light comes up on an empty glass, then holds on it for a beat. A visit opens at the hold, matching the photograph */
const LEAD = 1.9, HOLD = 0.6;
const TAU = Math.PI * 2;

/* ---------- framing, shared by the pour, the film and the photographs so nothing jumps between them ---------- */
const poster = document.querySelector('.poster'), full = document.querySelector('.full');
const tallView = () => innerWidth / innerHeight < 0.9;
let textTop = 0;
const lens = (w, h) => {
  const ar = w / h;
  if (ar < 0.9) { /* stand the glass just above the lettering, leaving room for the pour */
    const ub = 1 - 2 * (textTop - 24) / h, foc = Math.min(4.3, ar * 7.2, (0.72 - ub) / 0.257);
    return { foc, sh: [0, ub + 0.138 * foc] };
  }
  return ar < 1.35 ? { foc: 4.0, sh: [ar * 0.36, -0.12] } : { foc: 4.75, sh: [Math.min(ar * 0.40, 0.80), -0.20] };
};
/* how the two photographs were taken: wider than any screen needs, then cropped to match */
const SHOT = { wide: { ar: 2.27, foc: 4.0, sh: [0.674, -0.12] }, tall: { ar: 0.63, foc: 2.02, sh: [0, 0.455] } };
const FILM = { w: 1120, h: 700 };
function place() {
  textTop = document.querySelector('main').offsetTop;
  let w = innerWidth, h = innerHeight, x = 0, y = 0;
  const m = tallView() ? SHOT.tall : SHOT.wide;
  if (document.querySelector('.film') && !tallView()) { const k = Math.max(w / FILM.w, h / FILM.h); x = (w - FILM.w * k) / 2; y = (h - FILM.h * k) / 2; w = FILM.w * k; h = FILM.h * k; }
  const c = lens(w, h), H = h * c.foc / m.foc;
  x += (w + h * c.sh[0] - H * (m.ar + m.sh[0])) / 2; y += (h * (1 - c.sh[1]) - H * (1 - m.sh[1])) / 2;
  for (const e of [poster, full]) { e.style.backgroundSize = `${H * m.ar}px ${H}px`; e.style.backgroundPosition = `${x}px ${y}px`; }
}
place(); addEventListener('resize', place); document.fonts?.ready.then(place);

/* no usable graphics hardware: play the same pour from film, or dissolve to the finished drink where the film does not fit */
function fallback() {
  if (root.classList.contains('still')) return;
  root.classList.add('still');
  const finished = () => root.classList.add('done');
  if (reduced.matches) return;
  if (tallView()) { setTimeout(finished, 2200); return; }
  const v = Object.assign(document.createElement('video'), { src: './assets/pour.mp4', muted: true, loop: true, playsInline: true, autoplay: true });
  v.className = 'film'; v.setAttribute('aria-hidden', 'true');
  v.addEventListener('playing', () => v.classList.add('on'), { once: true });
  canvas.after(v); place(); v.play().catch(finished);
}

/* the photograph holds until the pour is truly on screen, then dissolves into it; quick devices barely see it */
const reveal = () => root.classList.add('live');

const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
/* graphics drawn by the processor would freeze the page, so those browsers go straight to the film */
const software = () => {
  const e = gl.getExtension('WEBGL_debug_renderer_info');
  return !q.has('gl') && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
};
if (gl && gl.getExtension('EXT_color_buffer_float') && !software()) start(); else fallback();

function start() {
  gl.getExtension('OES_texture_float_linear');
  const par = gl.getExtension('KHR_parallel_shader_compile');

  /* ---------- programs ---------- */
  const build = (fs) => {
    const p = gl.createProgram();
    const sh = [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, fs]].map(([t, s]) => {
      const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); return x;
    });
    gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
    return { p, sh, u: {} };
  };
  const progs = { scene: build(SCENE), taa: build(TAA), blur: build(BLUR), post: build(POST) };
  const ready = () => !par || Object.values(progs).every((o) => gl.getProgramParameter(o.p, par.COMPLETION_STATUS_KHR));
  const finish = () => Object.values(progs).every((o) => {
    if (!gl.getProgramParameter(o.p, gl.LINK_STATUS)) {
      console.error(gl.getProgramInfoLog(o.p), o.sh.map((s) => gl.getShaderInfoLog(s)).join('\n')); return false;
    }
    return true;
  });
  const U = (o, n) => (n in o.u ? o.u[n] : (o.u[n] = gl.getUniformLocation(o.p, n)));

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  /* ---------- targets ---------- */
  const target = () => ({ t: gl.createTexture(), f: gl.createFramebuffer(), w: 0, h: 0 });
  const size = (r, w, h) => {
    r.w = w; r.h = h; gl.bindTexture(gl.TEXTURE_2D, r.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, r.f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, r.t, 0);
  };
  const cur = target(), near = target(), hist = [target(), target()], b1 = [target(), target()], b2 = [target(), target()];

  let scale = +q.get('scale') || 0.5; /* traced pixels per css pixel; the upscaler resolves the rest */
  let fineK = 1;
  let W = 0, HH = 0, OW = 0, OH = 0, fresh = true;
  const trace = () => {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    W = Math.max(2, Math.round(cw * scale)); HH = Math.max(2, Math.round(ch * scale)); size(cur, W, HH);
    /* the stream is thin and never still, and the rim is a hairline, so both are drawn at up to twice the detail of the rest */
    fineK = Math.max(1, Math.min(2, OW / W)); size(near, Math.ceil(W * fineK), Math.ceil(HH * fineK));
  };
  const resize = () => {
    place();
    const dpr = Math.min(devicePixelRatio || 1, 2), od = Math.min(dpr, 1.5);
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
    OW = Math.round(cw * od); OH = Math.round(ch * od);
    trace(); hist.forEach((r) => size(r, OW, OH));
    b1.forEach((r) => size(r, Math.max(2, cw >> 2), Math.max(2, ch >> 2))); b2.forEach((r) => size(r, Math.max(2, cw >> 4), Math.max(2, ch >> 4)));
    fresh = true;
  };

  /* ---------- the drink ---------- */
  let seed = 7;
  const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rr = (a, b) => a + (b - a) * R();
  const ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const width = (c) => (0.72 + 0.28 * ease(LAND - 0.7, LAND + 0.8, c)) * (1 - 0.70 * ease(THIN, BREAK, c));
  /* the level is the pour, added up: a stream half as wide fills a quarter as fast, and when it ends the drink stops rising */
  const filled = new Float32Array(1025);
  for (let i = 1; i < 1025; i++) { const c = LAND + (BREAK + FALL * 0.6 - LAND) * i / 1024, tail = 1 - ease(BREAK, BREAK + FALL, c); filled[i] = filled[i - 1] + width(c) ** 2 * tail * ease(LAND, LAND + 0.5, c); }
  const levelAt = (c) => { const x = Math.min(1, Math.max(0, (c - LAND) / (BREAK + FALL * 0.6 - LAND))) * 1024, i = Math.min(1023, Math.floor(x)); return EMPTY + (FULL - EMPTY) * (filled[i] + (filled[i + 1] - filled[i]) * (x - i)) / filled[1024]; };
  const fallAt = (t) => 3.7 - 1.3 * t - 2.6 * t * t; /* height of something let go above the frame */
  let T = -HOLD, C = -HOLD, level = EMPTY, pour = 0, stir = 0, cut = [9, 9], rip = [9, 0];
  const hit = [-0.24, 0.10];
  const wallR = (y) => 0.922 + 0.05 * (y - 1);

  const bub = Array.from({ length: NB }, (_, i) => ({ jet: i < 66, x: 0, y: -9, z: 0, vx: 0, vy: 0, vz: 0, r: 0.01, life: 0, up: 0, wait: R() * 2.2, ph: R() * TAU }));
  const nests = Array.from({ length: 11 }, () => { const a = R() * TAU, d = Math.sqrt(R()) * 0.72; return [Math.cos(a) * d, Math.sin(a) * d]; });
  const born = (b, i) => {
    b.up = 0; b.ph = R() * TAU; b.now = b.jet && stir > 0.35;
    if (b.now) {
      const a = R() * TAU, d = R() * 0.05;
      b.x = hit[0] + Math.cos(a) * d; b.z = hit[1] + Math.sin(a) * d; b.y = level - rr(0.02, 0.12);
      b.vx = Math.cos(a) * rr(0.03, 0.40); b.vz = Math.sin(a) * rr(0.03, 0.40); b.vy = -rr(0.7, 2.7);
      b.r = 0.0055 + 0.019 * Math.pow(R(), 3);
    } else {
      const n = nests[i % nests.length];
      b.x = n[0]; b.z = n[1]; b.y = 0.36; b.vx = b.vz = 0; b.vy = 0.05; b.r = rr(0.006, 0.010);
    }
    b.life = b.now ? rr(0.05, 0.7) : rr(0.2, 1.4);
  };
  const drops = Array.from({ length: ND }, () => ({ x: 0, y: -9, z: 0, vx: 0, vy: 0, vz: 0, r: 0, wait: R() * 1.5 }));

  const splash = (d, k) => {
    const a = R() * TAU, v = rr(0.12, 0.42);
    d.wait = 0; d.fall = 0; d.loose = 0; d.on = null; d.x = hit[0] + Math.cos(a) * 0.09; d.z = hit[1] + Math.sin(a) * 0.09; d.y = level + 0.03;
    d.vx = Math.cos(a) * v; d.vz = Math.sin(a) * v; d.vy = rr(0.5, 1.28) * k; d.r = (0.006 + 0.013 * R() * R()) * (0.5 + 0.5 * k);
  };
  const reset = () => {
    C = -LEAD; level = EMPTY; pour = stir = 0; rip = [9, 0]; fresh = true;
    bub.forEach((b) => { b.y = -9; b.up = 0; b.wait = R() * 1.5; }); drops.forEach((d) => { d.r = 0; d.fall = 0; d.on = null; d.wait = R() * 1.5; });
  };

  const sim = (dt) => {
    const g = 3.1;
    bub.forEach((b, i) => {
      if (b.wait > 0) { b.wait -= dt; if (b.wait <= 0) { if (level < 0.62 && !(b.jet && stir > 0.35)) b.wait = 0.3; else if (b.jet && stir <= 0.35 && i % 3) b.wait = 0.5; else born(b, i); } return; }
      if (!b.up) {
        const rise = 0.20 + 9.5 * b.r, k = Math.exp(-dt * (b.now ? 2.7 : 6));
        b.vy = rise + (b.vy - rise) * k; b.vx *= k; b.vz *= k;
        const s = 0.09 * Math.sin(T * 5.2 + b.ph) , c = 0.09 * Math.cos(T * 4.6 + b.ph * 1.7);
        b.x += (b.vx + s) * dt; b.y += b.vy * dt; b.z += (b.vz + c) * dt;
        if (!b.now) b.r += dt * 0.0022;
        const d = Math.hypot(b.x, b.z), m = wallR(b.y) - b.r - 0.01;
        if (d > m) { b.x *= m / d; b.z *= m / d; }
        if (b.y < 0.37) { b.y = 0.37; b.vy = Math.abs(b.vy) * 0.2; }
        if (b.y > level - b.r * 0.9) { b.up = 1; const a = Math.atan2(b.z - hit[1], b.x - hit[0]); const v = rr(0.10, 0.28); b.vx = Math.cos(a) * v; b.vz = Math.sin(a) * v; }
      } else {
        b.life -= dt; const k = Math.exp(-dt * 1.3); b.vx *= k; b.vz *= k; b.x += b.vx * dt; b.z += b.vz * dt;
        b.y = level - b.r * 0.75 + 0.004 * Math.sin(T * 6 + b.ph);
        const d = Math.hypot(b.x, b.z), m = wallR(b.y) - b.r - 0.004; if (d > m) { b.x *= m / d; b.z *= m / d; }
        if (b.life < 0) { b.y = -9; b.wait = b.now ? rr(0.0, 0.12) : rr(0.05, 1.1) * (2 - stir); }
      }
    });
    drops.forEach((d, i) => {
      const aimed = i >= ND - 7;
      if (d.wait > 0) {
        d.wait -= dt; d.r = 0;
        if (aimed) { if (d.wait <= 0) { d.loose = 0; if (!(stir > 0.7 && pour > 0.5 && fling(d))) d.wait = rr(0.05, 0.25); } return; }
        if (d.wait <= 0 && stir > 0.8 && pour > 0.6) splash(d, pour);
        else if (d.wait <= 0) d.wait = 0.3;
        return;
      }
      if (d.fall) { /* one of the last drops */
        d.t += dt; d.y = fallAt(d.t);
        if (d.y < level) { rip = [0, d.fall]; d.r = 0; const k = d.fall; d.fall = 0; d.wait = 2; splash(drops[4], 0.75 * k); splash(drops[5], 0.6 * k); }
        return;
      }
      if (d.on || !d.loose) { if (cling(d, dt)) return; }
      d.vy -= g * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (d.y < level || Math.hypot(d.x, d.z) > wallR(d.y) - 0.02) { d.r = 0; d.wait = aimed ? rr(0.1, 0.5) : rr(0.15, 1.4); }
    });
  };

  /* rotation from euler angles, returned as world-to-local, column major */
  const rot = (x, y, z) => {
    const [a, b, c, d, e, f] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)];
    const m = [c * e, -c * f, d, a * f + b * e * d, a * e - b * f * d, -b * c, b * f - a * e * d, b * e + a * f * d, a * c];
    return m; /* rows of the rotation read as columns = transpose */
  };
  const ice = [
    { p: [-0.36, -0.20, -0.22], b: [0.33, 0.32, 0.33], e: [0.10, 0.50, 0.06], f: 0 },
    { p: [0.33, 0.02, -0.28], b: [0.34, 0.34, 0.34], e: [-0.12, 0.90, 0.16], f: 1.9 },
    { p: [0.24, 0.73, -0.30], b: [0.33, 0.31, 0.33], e: [0.24, 0.40, -0.26], f: 3.7 },
  ];
  const lime = { p: [0.27, 0.97, 0.47], e: [0.16, -0.26, 0.35] };

  /* Ice only ever goes down. The pour melts the cubes underneath a little, their grip gives, and the top one slips, then
     slumps toward its unsupported side and stays there. Each slip falls faster and faster and stops dead: no rocking back.
     [when, how much of the whole fall is done after it, how long it takes] */
  const SLIPS = [[LAND + 0.12, 0.07, 0.11], [3.5, 0.15, 0.12], [5.0, 0.25, 0.14], [6.5, 0.94, 0.36], [8.3, 1, 0.13]];
  const fallen = (c) => { let v = 0; for (const [at, to, len] of SLIPS) { const x = Math.min(1, Math.max(0, (c - at) / len)); v += (to - v) * x * x; } return v; };
  ice.forEach((k) => { k.m = null; k.c = [0, 0, 0]; k.s = [...k.b]; k.go = 0; });
  const pose = (k, i) => {
    const melt = ease(LAND, DIM, C), f = fallen(C), shove = 1 - Math.exp(-Math.max(0, C - LAND) * 1.1), t = T + k.f;
    const thin = 1 - [0.055, 0.045, 0.030][i] * melt; k.s = k.b.map((v) => v * thin);
    if (i === 2) {
      /* it turns about the edge it rests on, so its middle swings down and over; the drink only takes its weight at the very end */
      const a = 0.15 * f, px = -0.09, py = 0.31, up = ease(1.24, FULL, level), calm = 0.22 * up;
      k.c[0] = k.p[0] + px * (Math.cos(a) - 1) - py * Math.sin(a);
      k.c[1] = k.p[1] + 0.50 + px * Math.sin(a) + py * (Math.cos(a) - 1) - 0.032 * f + 0.045 * up + calm * 0.010 * Math.sin(t * 1.2);
      k.c[2] = k.p[2] + 0.012 * f;
      k.m = rot(k.e[0] - 0.05 * f + calm * 0.010 * Math.sin(t * 0.9), k.e[1] + 0.05 * f + 0.05 * up, k.e[2] + a + calm * 0.010 * Math.sin(t * 0.8));
    } else {
      /* the stream shoves the bottom cube aside; the other sinks under the load. Neither comes back */
      const out = i ? 0 : shove, sink = i ? f : 0;
      k.c[0] = k.p[0] - 0.022 * out + 0.010 * sink; k.c[1] = k.p[1] + 0.56 - k.b[1] * (1 - thin) - 0.010 * sink; k.c[2] = k.p[2] - 0.014 * out;
      k.m = rot(k.e[0], k.e[1] + 0.05 * out - 0.03 * sink, k.e[2] + 0.018 * out - 0.022 * sink);
    }
  };
  const local = (k, v) => [0, 1, 2].map((r) => k.m[r] * v[0] + k.m[r + 3] * v[1] + k.m[r + 6] * v[2]);
  const world = (k, v) => [0, 1, 2].map((c) => k.m[c * 3] * v[0] + k.m[c * 3 + 1] * v[1] + k.m[c * 3 + 2] * v[2]);
  /* splash thrown at the side of the top cube, on a real arc */
  const fling = (d) => {
    const k = ice[2], side = R() < 0.6, q = side ? [-k.s[0], rr(-0.24, 0.20), rr(-0.10, 0.24)] : [rr(-0.27, -0.02), rr(-0.24, 0.12), k.s[2]];
    const w = world(k, q), to = [w[0] + k.c[0], w[1] + k.c[1], w[2] + k.c[2]], rise = to[1] - level;
    if (rise < 0.03 || rise > 0.78) return false;
    const a = R() * TAU, t = Math.sqrt(2 * (rise + 0.05) / 3.1) * rr(0.95, 1.25);
    d.x = hit[0] + Math.cos(a) * 0.07; d.z = hit[1] + Math.sin(a) * 0.07; d.y = level + 0.03; d.on = null; d.wait = 0; d.fall = 0;
    d.vx = (to[0] - d.x) / t; d.vz = (to[2] - d.z) / t; d.vy = (to[1] - d.y) / t + 1.55 * t; d.r = 0.009 + 0.011 * R();
    return true;
  };
  /* a drop that meets the cube sticks, then runs down it and falls off the bottom edge */
  const cling = (d, dt) => {
    const k = ice[2];
    if (!d.on) {
      const q = local(k, [d.x - k.c[0], d.y - k.c[1], d.z - k.c[2]]), e = q.map((v, j) => Math.abs(v) - k.s[j]), j = e.indexOf(Math.max(...e));
      if (e[j] > d.r * 0.4) return false;
      const sgn = Math.sign(q[j]) || 1;
      q[j] = sgn * (k.s[j] + d.r * 0.35); d.on = q; d.face = j; d.run = 0; d.hold = rr(0.1, 0.7);
    }
    if (d.hold > 0) d.hold -= dt; else d.run = Math.min(0.34, d.run + dt * 0.30);
    const down = local(k, [0, -1, 0]); down[d.face] = 0;
    d.on = d.on.map((v, j) => v + down[j] * d.run * dt); d.r -= dt * 0.0022;
    const w = world(k, d.on); d.x = w[0] + k.c[0]; d.y = w[1] + k.c[1]; d.z = w[2] + k.c[2];
    const off = d.on.some((v, j) => j !== d.face && Math.abs(v) > k.s[j] - 0.03);
    if (off) { d.on = null; d.loose = 1; d.vx = d.vz = 0; d.vy = -d.run; }
    if (d.r < 0.004 || d.y < level) { d.on = null; d.r = 0; d.wait = rr(0.1, 0.6); }
    return true;
  };
  const bubA = new Float32Array(NB * 4), dropA = new Float32Array(ND * 4), iceP = new Float32Array(9), iceB = new Float32Array(9), iceM = new Float32Array(27);

  const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };

  /* ---------- caustics: real rays from both strips, refracted through the drink onto the bar ---------- */
  const cauT = gl.createTexture();
  {
    const N = 320, S = 8, map = new Float32Array(N * N), n1 = 1.36;
    const refr = (d, n, eta) => { const c = -(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]), k = 1 - eta * eta * (1 - c * c); if (k < 0) return null; const s = eta * c - Math.sqrt(k); return [eta * d[0] + s * n[0], eta * d[1] + s * n[1], eta * d[2] + s * n[2]]; };
    const wob = (a, y, k) => 0.030 * Math.sin(5 * a + 3.1 * y + k) + 0.022 * Math.sin(11 * a - 4.3 * y + 2 * k) + 0.012 * Math.sin(23 * a + 9 * y);
    for (const [az, el, sa, se, pw, count] of [[-1.32, 0.60, 0.05, 0.13, 1, 260000], [1.48, 0.66, 0.03, 0.13, 0.5, 130000]]) {
      for (let i = 0; i < count; i++) {
        const A = az + (R() + R() - 1) * sa, E = el + (R() + R() - 1) * se;
        const d = [-Math.sin(A) * Math.cos(E), -Math.sin(E), Math.cos(A) * Math.cos(E)];
        const h = Math.hypot(d[0], d[2]), u = [d[0] / h, d[2] / h], s = rr(-0.95, 0.95), y0 = rr(0.02, FULL);
        const m = Math.sqrt(0.9216 - Math.min(0.92, s * s)), P = [-u[0] * m - u[1] * s, y0, -u[1] * m + u[0] * s];
        const a0 = Math.atan2(P[2], P[0]), w0 = wob(a0, y0, 1), n = norm([Math.cos(a0 + w0), 0.02 * Math.sin(9 * y0 + 4 * a0), Math.sin(a0 + w0)]);
        const r = refr(d, n, 1 / n1); if (!r) continue;
        const b = P[0] * r[0] + P[2] * r[2], aa = r[0] * r[0] + r[2] * r[2], t = -2 * b / aa; if (t <= 0) continue;
        const Q = [P[0] + r[0] * t, P[1] + r[1] * t, P[2] + r[2] * t]; if (Q[1] < 0) continue;
        const a1 = Math.atan2(Q[2], Q[0]), w1 = wob(a1, Q[1], 4), o = refr(r, norm([-Math.cos(a1 + w1), -0.02 * Math.sin(8 * Q[1]), -Math.sin(a1 + w1)]), n1);
        if (!o || o[1] >= 0) continue;
        const k = -Q[1] / o[1], x = ((Q[0] + o[0] * k) / S + 0.5) * N - 0.5, z = ((Q[2] + o[2] * k) / S + 0.5) * N - 0.5;
        const xi = Math.floor(x), zi = Math.floor(z); if (xi < 1 || zi < 1 || xi > N - 3 || zi > N - 3) continue;
        const fx = x - xi, fz = z - zi, c = pw * 0.055, j = zi * N + xi;
        map[j] += c * (1 - fx) * (1 - fz); map[j + 1] += c * fx * (1 - fz); map[j + N] += c * (1 - fx) * fz; map[j + N + 1] += c * fx * fz;
      }
    }
    const tmp = new Float32Array(N * N), K = [0.06, 0.24, 0.40, 0.24, 0.06];
    for (let it = 0; it < 2; it++) for (const [src, dst, st] of [[map, tmp, 1], [tmp, map, N]]) for (let i = 2 * N; i < N * N - 2 * N; i++) { let v = 0; for (let k = -2; k <= 2; k++) v += src[i + k * st] * K[k + 2]; dst[i] = v; }
    const half = new Float32Array(N * N * 4); for (let i = 0; i < N * N; i++) { half[i * 4] = Math.min(6, map[i]); half[i * 4 + 3] = 1; }
    gl.bindTexture(gl.TEXTURE_2D, cauT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, N, N, 0, gl.RGBA, gl.FLOAT, half);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  }

  /* ---------- camera ---------- */
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  if (matchMedia('(hover: hover)').matches) addEventListener('pointermove', (e) => { mouse.tx = e.clientX / innerWidth - 0.5; mouse.ty = e.clientY / innerHeight - 0.5; }, { passive: true });
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const camera = () => {
    const ct = 18.6 + (q.has('at') ? 0 : T);
    const yaw = 0.05 * Math.sin(ct * 0.09) + mouse.x * 0.10, D = 9.2;
    const ey = 2.22 + 0.10 * Math.sin(ct * 0.07 + 1) - mouse.y * 0.35;
    const eye = [Math.sin(yaw) * D, ey, Math.cos(yaw) * D], tgt = [0, 1.02, 0];
    const F = norm(tgt.map((v, i) => v - eye[i])), Rr = norm(cross(F, [0, 1, 0])), Up = cross(Rr, F);
    const { foc, sh } = lens(canvas.clientWidth, canvas.clientHeight);
    return { eye, F, Rr, Up, foc, sh };
  };

  /* ---------- frame ---------- */
  const pass = (o, r, w, h) => { gl.useProgram(o.p); gl.bindFramebuffer(gl.FRAMEBUFFER, r); gl.viewport(0, 0, w, h); };
  const tex = (o, n, t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(U(o, n), i); };
  const tri = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
  const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
  let frame = 0, flip = 0, fade = 1, dim = 1;

  const draw = (alpha) => {
    const c = camera(), s = progs.scene;
    bub.forEach((b, i) => bubA.set([b.x, b.wait > 0 ? -9 : b.y, b.z, b.r], i * 4));
    drops.forEach((d, i) => dropA.set([d.x, d.y, d.z, d.on ? -d.r : d.r], i * 4));
    let rush = 0;
    ice.forEach((k, i) => { pose(k, i); iceP.set(k.c, i * 3); iceB.set(k.s, i * 3); iceM.set(k.m, i * 9); rush = Math.max(rush, k.go); });
    pass(s, cur.f, W, HH); tex(s, 'uCau', cauT, 0);
    gl.uniform2f(U(s, 'uRes'), W, HH);
    const jx = halton(frame % 16 + 1, 2) - 0.5, jy = halton(frame % 16 + 1, 3) - 0.5;
    gl.uniform2f(U(s, 'uJit'), jx, jy);
    gl.uniform2f(U(s, 'uShift'), c.sh[0], c.sh[1]); gl.uniform1f(U(s, 'uFoc'), c.foc);
    gl.uniform3fv(U(s, 'uEye'), c.eye); gl.uniform3fv(U(s, 'uR'), c.Rr); gl.uniform3fv(U(s, 'uU'), c.Up); gl.uniform3fv(U(s, 'uF'), c.F);
    gl.uniform1f(U(s, 'uT'), T); gl.uniform1f(U(s, 'uLevel'), level); gl.uniform1f(U(s, 'uPour'), pour); gl.uniform2fv(U(s, 'uCut'), cut); gl.uniform3f(U(s, 'uRip'), rip[0], rip[1], stir); gl.uniform1f(U(s, 'uSeed'), (frame % 64) * 0.618);
    gl.uniform2fv(U(s, 'uHit'), hit); gl.uniform1f(U(s, 'uRush'), Math.min(0.5, rush * 2));
    gl.uniform4fv(U(s, 'uBub'), bubA); gl.uniform4fv(U(s, 'uDrop'), dropA);
    gl.uniform3fv(U(s, 'uIceP'), iceP); gl.uniform3fv(U(s, 'uIceB'), iceB); gl.uniformMatrix3fv(U(s, 'uIceM'), false, iceM);
    const lb = Math.sin(T * 1.1) * 0.012;
    gl.uniform3f(U(s, 'uLimeP'), lime.p[0], Math.max(0.775, lime.p[1] + Math.min(0, level - 1.32)) + Math.sin(T * 1.4) * 0.008, lime.p[2]);
    gl.uniformMatrix3fv(U(s, 'uLimeM'), false, rot(lime.e[0] + lb, lime.e[1] + lb * 1.5, lime.e[2] + lb));
    const FW = W * fineK, FH = HH * fineK, none = [0, 0, 0, 0]; let jet = none, rim = none;
    if (fineK > 1.15) {
      const at = (x, y, z) => { const d = [x - c.eye[0], y - c.eye[1], z - c.eye[2]], k = (v) => d[0] * v[0] + d[1] * v[1] + d[2] * v[2], m = c.foc / k(c.F); return [(k(c.Rr) * m + c.sh[0]) * FH / 2 + FW / 2, (k(c.Up) * m + c.sh[1]) * FH / 2 + FH / 2, m * FH / 2]; };
      const around = (pts, mx, my) => { const g = pts.map((v) => at(...v)), xs = g.map((v) => v[0]), ys = g.map((v) => v[1]), m = g[0][2];
        return [Math.max(0, Math.floor(Math.min(...xs) - mx * m)), Math.max(0, Math.floor(Math.min(...ys) - my * m)), Math.min(near.w, Math.ceil(Math.max(...xs) + mx * m)), Math.min(near.h, Math.ceil(Math.max(...ys) + my * m))].map((v, i, e) => (e[2] - e[0] > 16 && e[3] - e[1] > 8 ? v : 0)); };
      const o = 1.04;
      rim = around([[-o, 2.12, 0], [o, 2.12, 0], [0, 2.12, -o], [0, 2.12, o]], 0.06, 0.05);
      if (pour > 0) jet = around([[hit[0], level, hit[1]], [hit[0] + 0.03, 3.4, hit[1]]], 0.17, 0.07);
    }
    gl.uniform4f(U(s, 'uSkip'), ...(jet[2] ? [jet[0] / fineK + 4, jet[1] / fineK + 4, jet[2] / fineK - 4, jet[3] / fineK - 4] : none));
    if (window.sc) { gl.enable(gl.SCISSOR_TEST); gl.scissor(sc[0] * W, sc[1] * HH, sc[2] * W, sc[3] * HH); }
    tri(); gl.disable(gl.SCISSOR_TEST);
    if (rim[2] || jet[2]) {
      pass(s, near.f, near.w, near.h); gl.uniform2f(U(s, 'uRes'), FW, FH); gl.uniform4f(U(s, 'uSkip'), 0, 0, 0, 0); gl.enable(gl.SCISSOR_TEST);
      for (const e of [rim, jet]) if (e[2]) { gl.scissor(e[0], e[1], e[2] - e[0], e[3] - e[1]); tri(); }
      gl.disable(gl.SCISSOR_TEST);
    }

    const h0 = hist[flip], h1 = hist[flip ^= 1], a = progs.taa;
    pass(a, h1.f, OW, OH); gl.uniform2f(U(a, 'uJit'), jx, jy); gl.uniform2f(U(a, 'uOut'), OW, OH); tex(a, 'uC', cur.t, 0); tex(a, 'uH', h0.t, 1); tex(a, 'uN', near.t, 2); gl.uniform2f(U(a, 'uNr'), FW, FH); gl.uniform4fv(U(a, 'uNb'), jet); gl.uniform4fv(U(a, 'uNc'), rim); gl.uniform1f(U(a, 'uA'), fresh ? 1 : alpha); tri(); fresh = false;

    const b = progs.blur, blur = (src, dst, dx, dy, k) => {
      pass(b, dst.f, dst.w, dst.h); tex(b, 'uC', src.t, 0); gl.uniform2f(U(b, 'uD'), dx, dy); gl.uniform2f(U(b, 'uO'), 1 / dst.w, 1 / dst.h); gl.uniform1f(U(b, 'uK'), k); tri();
    };
    blur(h1, b1[0], 0.7 / b1[0].w, 0, 1); blur(b1[0], b1[1], 0, 0.9 / b1[0].h, 0);
    blur(b1[1], b2[0], 0.9 / b2[0].w, 0, 0); blur(b2[0], b2[1], 0, 0.9 / b2[0].h, 0);

    const p = progs.post, ar = canvas.width / canvas.height;
    pass(p, null, canvas.width, canvas.height); tex(p, 'uC', h1.t, 0); tex(p, 'uB1', b1[1].t, 1); tex(p, 'uB2', b2[1].t, 2);
    gl.uniform2f(U(p, 'uRes'), canvas.width, canvas.height); gl.uniform1f(U(p, 'uT'), T); gl.uniform1f(U(p, 'uFade'), fade * dim);
    gl.uniform2f(U(p, 'uGl'), 0.5 + c.sh[0] / ar / 2, 0.5 + c.sh[1] / 2); tri();
    frame++;
  };

  const advance = (dt) => {
    const was = C; T += dt; C += dt;
    if (C >= CYCLE) { reset(); return; }
    dim = ease(-LEAD, -HOLD, C) * (1 - ease(DIM, DARK, C));
    if (C < 1e-6) return; /* nothing moves until the pour is on its way */
    pour = C < LAND - FALL || C > BREAK + FALL + 0.35 ? 0 : width(C);
    cut = [C < LAND + 0.4 ? fallAt(C - (LAND - FALL)) : -9, C > BREAK ? fallAt(C - BREAK) + 0.6 : 99];
    level = levelAt(C);
    const want = C > LAND && C < BREAK + 0.3 ? Math.min(1, pour * 1.25) : 0;
    stir += (want - stir) * (1 - Math.exp(-dt * (want > stir ? 5 : 1.1)));
    rip[0] += dt; if (rip[0] > 5) rip[1] = 0;
    DRIPS.forEach((t, i) => { if (was < t && C >= t) Object.assign(drops[i], { fall: 1 - i * 0.18, t: 0, wait: 0, x: hit[0] + 0.012 * i, z: hit[1], y: 3.7, r: 0.034 - i * 0.004 }); });
    ice.forEach((k, i) => { const y = k.c[1], x = k.c[0]; pose(k, i); k.go = Math.hypot(k.c[1] - y, k.c[0] - x) / dt; }); sim(dt);
  };
  const settle = (t) => { while (C < t) advance(1 / 60); };

  /* ---------- loop, with resolution that follows the device ---------- */
  let last = 0, raf = 0, acc = 0, n = 0; const pace = pacer(scale);
  /* a frame counts only when the graphics chip has finished it, not when it was asked for */
  let fence = null, asked = 0, late = 0;
  const landed = () => {
    if (fence && gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) {
      gl.deleteSync(fence); fence = null;
      if (performance.now() - asked < 150) { reset(); C = T = -HOLD; reveal(); return; }
      late++;
    }
    if (late > 30 || (fence && performance.now() - asked > 1500)) { cancelAnimationFrame(raf); return fallback(); }
    if (!fence) { fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); asked = performance.now(); gl.flush(); }
  };
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); const real = now - last; last = now;
    advance(dt * 0.82); draw(0.22);
    if (real > 0 && frame > 2) { acc += Math.min(real, 1500); n++; }
    if (!root.classList.contains('live')) landed();
    if ((n >= 24 || acc > 1600) && !q.has('scale')) {
      const next = pace(acc / n); acc = n = 0;
      if (!next) { cancelAnimationFrame(raf); return fallback(); }
      if (Math.abs(next - scale) > 0.004) { scale = next; trace(); }
    }
  };
  const still = () => { settle(22); fade = 1; for (let i = 0; i < 16; i++) draw(1 / (i + 1)); reveal(); };
  const play = () => { if (root.classList.contains('still')) return; cancelAnimationFrame(raf); if (reduced.matches) still(); else { last = performance.now(); acc = n = 0; fence = null; raf = requestAnimationFrame(loop); } };

  addEventListener('resize', () => { resize(); if (reduced.matches) still(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelAnimationFrame(raf); else play(); });
  reduced.addEventListener('change', play);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); fallback(); });

  const go = () => {
    if (!ready()) return setTimeout(go, 40);
    if (!finish()) return fallback();
    resize();
    if (q.has('at')) { reveal(); window.lab = { settle, from: (c) => { C = T = c; }, step: advance, at: () => ({ C, level, pour, stir }), ice, drops, draw(n, a) { fade = 1; for (let i = 0; i < n; i++) draw(a ?? 1 / (i + 1)); gl.finish(); return canvas.toDataURL('image/jpeg', 0.95); } }; return; }
    play();
  };
  go();
}
