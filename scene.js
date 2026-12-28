import { NB, ND, VERT, SCENE, TAA, BLUR, POST } from './shaders.js';

const canvas = document.getElementById('scene');
const root = document.documentElement;
const q = new URLSearchParams(location.hostname === 'localhost' ? location.search : '') /* test hooks, local only */;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const FULL = 1.52, EMPTY = 0.36;
/* one measured pour, in seconds: the stream lands, thins, breaks; the drink is left to settle; the light goes down on it */
const LAND = 1.5, THIN = 11.4, BREAK = 14.4, DRIPS = [15.0, 15.9, 17.3], DIM = 27.0, DARK = 29.0, CYCLE = 29.4, FALL = 0.72;
const TAU = Math.PI * 2;

/* no usable graphics hardware: play the same pour from film, over a photograph of the finished drink */
function fallback() {
  if (root.classList.contains('still')) return;
  root.classList.add('still');
  if (reduced.matches || matchMedia('(max-aspect-ratio: 9/10)').matches) return;
  const v = Object.assign(document.createElement('video'), { src: './assets/pour.mp4', muted: true, loop: true, playsInline: true, autoplay: true });
  v.className = 'film'; v.setAttribute('aria-hidden', 'true');
  v.addEventListener('playing', () => v.classList.add('on'), { once: true });
  canvas.after(v); v.play().catch(() => {});
}

const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
/* graphics drawn by the processor would freeze the page, so those browsers go straight to the film */
const software = () => {
  const e = gl.getExtension('WEBGL_debug_renderer_info');
  return !q.has('gl') && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
};
if (gl && gl.getExtension('EXT_color_buffer_float') && !software()) start(); else fallback();

/* the photograph holds until the pour is truly on screen, then dissolves into it; quick devices barely see it */
const reveal = () => root.classList.add('live');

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
  const cur = target(), hist = [target(), target()], b1 = [target(), target()], b2 = [target(), target()];

  let scale = +q.get('scale') || 0.5; /* traced pixels per css pixel; the upscaler resolves the rest */
  let W = 0, HH = 0, OW = 0, OH = 0, fresh = true;
  const trace = () => {
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    W = Math.max(2, Math.round(cw * scale)); HH = Math.max(2, Math.round(ch * scale)); size(cur, W, HH);
  };
  let textTop = 0;
  const resize = () => {
    textTop = document.querySelector('main').offsetTop;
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
  let T = 0, C = 0, level = EMPTY, pour = 0, stir = 0, cut = [9, 9], rip = [9, 0];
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
    d.wait = 0; d.fall = 0; d.x = hit[0] + Math.cos(a) * 0.09; d.z = hit[1] + Math.sin(a) * 0.09; d.y = level + 0.03;
    d.vx = Math.cos(a) * v; d.vz = Math.sin(a) * v; d.vy = rr(0.5, 1.28) * k; d.r = (0.006 + 0.013 * R() * R()) * (0.5 + 0.5 * k);
  };
  const reset = () => {
    C = 0; level = EMPTY; pour = stir = 0; rip = [9, 0]; fresh = true;
    bub.forEach((b) => { b.y = -9; b.up = 0; b.wait = R() * 1.5; }); drops.forEach((d) => { d.r = 0; d.fall = 0; d.wait = R() * 1.5; });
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
    drops.forEach((d) => {
      if (d.wait > 0) {
        d.wait -= dt; d.r = 0;
        if (d.wait <= 0 && stir > 0.8 && pour > 0.6) splash(d, pour);
        else if (d.wait <= 0) d.wait = 0.3;
        return;
      }
      if (d.fall) { /* one of the last drops */
        d.t += dt; d.y = fallAt(d.t);
        if (d.y < level) { rip = [0, d.fall]; d.r = 0; const k = d.fall; d.fall = 0; d.wait = 2; splash(drops[4], 0.75 * k); splash(drops[5], 0.6 * k); }
        return;
      }
      d.vy -= g * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      if (d.y < level || Math.hypot(d.x, d.z) > wallR(d.y) - 0.02) { d.r = 0; d.wait = rr(0.15, 1.4); }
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
    const ar = canvas.clientWidth / canvas.clientHeight, tall = ar < 0.9;
    const ct = q.has('at') ? 18.6 : T;
    const yaw = 0.05 * Math.sin(ct * 0.09) + mouse.x * 0.10, D = 9.2;
    const ey = 2.22 + 0.10 * Math.sin(ct * 0.07 + 1) - mouse.y * 0.35;
    const eye = [Math.sin(yaw) * D, ey, Math.cos(yaw) * D], tgt = [0, 1.02, 0];
    const F = norm(tgt.map((v, i) => v - eye[i])), Rr = norm(cross(F, [0, 1, 0])), Up = cross(Rr, F);
    let foc = 4.75, sh = [Math.min(ar * 0.40, 0.80), -0.20];
    if (tall) { /* stand the glass just above the lettering, leaving room for the pour */
      const ub = 1 - 2 * (textTop - 24) / canvas.clientHeight;
      foc = Math.min(4.3, ar * 7.2, (0.72 - ub) / 0.257); sh = [0, ub + 0.138 * foc]; }
    else if (ar < 1.35) { foc = 4.0; sh = [ar * 0.36, -0.12]; }
    return { eye, F, Rr, Up, foc, sh };
  };

  /* ---------- frame ---------- */
  const pass = (o, r, w, h) => { gl.useProgram(o.p); gl.bindFramebuffer(gl.FRAMEBUFFER, r); gl.viewport(0, 0, w, h); };
  const tex = (o, n, t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(U(o, n), i); };
  const tri = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
  const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
  let frame = 0, flip = 0, fade = 0, dim = 0;

  const draw = (alpha) => {
    const c = camera(), s = progs.scene;
    bub.forEach((b, i) => bubA.set([b.x, b.wait > 0 ? -9 : b.y, b.z, b.r], i * 4));
    drops.forEach((d, i) => dropA.set([d.x, d.y, d.z, d.r], i * 4));
    const lift = level - FULL;
    ice.forEach((k, i) => {
      /* cubes rest on one another until there is enough drink to float the top one */
      const bob = (i === 2 ? 1 : i === 1 ? 0.45 : 0.12) * Math.max(0, 1 + lift * 1.4), t = T + k.f;
      iceP.set([k.p[0] + bob * 0.010 * Math.sin(t * 0.9), k.p[1] + 0.56 + bob * (0.012 * Math.sin(t * 1.7) + 0.006 * Math.sin(t * 2.9)) + (i === 2 ? Math.max(-0.06, lift * 0.12) : 0), k.p[2] + bob * 0.008 * Math.cos(t * 0.8)], i * 3);
      iceB.set(k.b, i * 3);
      iceM.set(rot(k.e[0] + bob * 0.020 * Math.sin(t * 1.3), k.e[1] + bob * 0.028 * Math.sin(t * 0.6), k.e[2] + bob * 0.018 * Math.sin(t * 1.1)), i * 9);
    });
    pass(s, cur.f, W, HH); tex(s, 'uCau', cauT, 0);
    gl.uniform2f(U(s, 'uRes'), W, HH);
    const jx = halton(frame % 16 + 1, 2) - 0.5, jy = halton(frame % 16 + 1, 3) - 0.5;
    gl.uniform2f(U(s, 'uJit'), jx, jy);
    gl.uniform2f(U(s, 'uShift'), c.sh[0], c.sh[1]); gl.uniform1f(U(s, 'uFoc'), c.foc);
    gl.uniform3fv(U(s, 'uEye'), c.eye); gl.uniform3fv(U(s, 'uR'), c.Rr); gl.uniform3fv(U(s, 'uU'), c.Up); gl.uniform3fv(U(s, 'uF'), c.F);
    gl.uniform1f(U(s, 'uT'), T); gl.uniform1f(U(s, 'uLevel'), level); gl.uniform1f(U(s, 'uPour'), pour); gl.uniform2fv(U(s, 'uCut'), cut); gl.uniform3f(U(s, 'uRip'), rip[0], rip[1], stir); gl.uniform1f(U(s, 'uSeed'), (frame % 64) * 0.618);
    gl.uniform2fv(U(s, 'uHit'), hit);
    gl.uniform4fv(U(s, 'uBub'), bubA); gl.uniform4fv(U(s, 'uDrop'), dropA);
    gl.uniform3fv(U(s, 'uIceP'), iceP); gl.uniform3fv(U(s, 'uIceB'), iceB); gl.uniformMatrix3fv(U(s, 'uIceM'), false, iceM);
    const lb = Math.sin(T * 1.1) * 0.012;
    gl.uniform3f(U(s, 'uLimeP'), lime.p[0], Math.max(0.775, lime.p[1] + Math.min(0, level - 1.32)) + Math.sin(T * 1.4) * 0.008, lime.p[2]);
    gl.uniformMatrix3fv(U(s, 'uLimeM'), false, rot(lime.e[0] + lb, lime.e[1] + lb * 1.5, lime.e[2] + lb));
    if (window.sc) { gl.enable(gl.SCISSOR_TEST); gl.scissor(sc[0] * W, sc[1] * HH, sc[2] * W, sc[3] * HH); }
    tri(); gl.disable(gl.SCISSOR_TEST);

    const h0 = hist[flip], h1 = hist[flip ^= 1], a = progs.taa;
    pass(a, h1.f, OW, OH); gl.uniform2f(U(a, 'uJit'), jx, jy); gl.uniform2f(U(a, 'uOut'), OW, OH); tex(a, 'uC', cur.t, 0); tex(a, 'uH', h0.t, 1); gl.uniform1f(U(a, 'uA'), fresh ? 1 : alpha); tri(); fresh = false;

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
    pour = C < LAND - FALL || C > BREAK + FALL + 0.35 ? 0 : width(C);
    cut = [C < LAND + 0.4 ? fallAt(C - (LAND - FALL)) : -9, C > BREAK ? fallAt(C - BREAK) + 0.6 : 99];
    level = levelAt(C);
    const want = C > LAND && C < BREAK + 0.3 ? Math.min(1, pour * 1.25) : 0;
    stir += (want - stir) * (1 - Math.exp(-dt * (want > stir ? 5 : 1.1)));
    rip[0] += dt; if (rip[0] > 5) rip[1] = 0;
    DRIPS.forEach((t, i) => { if (was < t && C >= t) Object.assign(drops[i], { fall: 1 - i * 0.18, t: 0, wait: 0, x: hit[0] + 0.012 * i, z: hit[1], y: 3.7, r: 0.034 - i * 0.004 }); });
    dim = ease(0, 1.5, C) * (1 - ease(DIM, DARK, C));
    sim(dt);
  };
  const settle = (t) => { while (C < t) advance(1 / 60); };

  /* ---------- loop, with resolution that follows the device ---------- */
  let last = 0, raf = 0, acc = 0, n = 0, ceil = 1.0, slow = 0;
  /* a frame counts only when the graphics chip has finished it, not when it was asked for */
  let fence = null, asked = 0, late = 0;
  const landed = () => {
    if (fence && gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) {
      gl.deleteSync(fence); fence = null;
      if (performance.now() - asked < 150) { reset(); fade = 0; reveal(); return; }
      late++;
    }
    if (late > 30 || (fence && performance.now() - asked > 1500)) { cancelAnimationFrame(raf); return fallback(); }
    if (!fence) { fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); asked = performance.now(); gl.flush(); }
  };
  const loop = (now) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); const real = now - last; last = now;
    fade = Math.min(1, fade + Math.min(0.5, real / 1000 || 0.016) / 1.8);
    advance(dt * 0.82); draw(0.22);
    if (real > 0 && frame > 2) { acc += Math.min(real, 1500); n++; }
    if (!root.classList.contains('live')) landed();
    if ((n >= 24 || acc > 1600) && !q.has('scale')) {
      const ms = acc / n; acc = n = 0;
      let next = scale;
      if (ms > 260) { cancelAnimationFrame(raf); return fallback(); }
      if (ms > 21) { ceil = Math.min(ceil, scale * 0.97); next = Math.max(0.27, scale * Math.max(0.6, Math.sqrt(17 / ms))); }
      else if (scale * 1.12 <= ceil) next = scale * 1.12;
      if (Math.abs(next - scale) > 0.004) { scale = next; trace(); }
      /* a machine with no real graphics hardware gets the film instead */
      else if (ms > 110 && ++slow > 1) { cancelAnimationFrame(raf); fallback(); }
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
    if (q.has('at')) { reveal(); window.lab = { settle, step: advance, at: () => ({ C, level, pour, stir }), draw(n, a) { fade = 1; for (let i = 0; i < n; i++) draw(a ?? 1 / (i + 1)); gl.finish(); return canvas.toDataURL('image/jpeg', 0.95); } }; return; }
    play();
  };
  go();
}
