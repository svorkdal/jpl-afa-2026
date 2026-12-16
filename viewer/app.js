// 3D race viewer: our car from GPS, far cars presumed from transponder timing, nearby cars from our video.
// Coordinates: local metres (x east, y north, z up) -> three.js (X = x, Y = z, Z = -y).  Time: seconds from the day's t0.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { World } from './lib/scene.js';
import { loadCarAsset, buildCarFromAsset, buildCar } from './lib/car.js';
import { Notes } from './notes.js';

const $ = id => document.getElementById(id);
const CLS = { A: '#338ced', B: '#e76624', C: '#00a888' };
const DRV = ['#338ced', '#e76624', '#00a888', '#f2a600', '#e24d8b'];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, f) => a + (b - a) * f;
const bis = (arr, v, lo = 0, hi = arr.length) => { while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m + 1; else hi = m; } return lo; };   // first index with arr[i] > v
function interp(x, xs, ys) { if (x <= xs[0]) return ys[0]; const n = xs.length; if (x >= xs[n - 1]) return ys[n - 1]; const i = bis(xs, x) - 1; const f = (x - xs[i]) / (xs[i + 1] - xs[i] || 1); return lerp(ys[i], ys[i + 1], f); }
const hms = s => { s = Math.max(0, s); const m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0'); };

let META, D, day, world, camera, controls, our, field, inst, unk, fixedGrp, stGrp, trail;
let t = 0, playing = false, speed = 1, mode = 'follow', lastNow = 0, lastCar = null, labelsOn = true, fieldKey = null;
const S = { pos: new THREE.Vector3(), yaw: 0 };
const disp = new Map();         // car -> displayed {x,y,z,h, src, tSeen}
const dbg = { un: [], inh: 12 };
const udisp = new Map();        // video track without a number -> displayed {s, v, lat, vl, a (0..1 fade), live}
const loadMsg = m => { $('lmsg').textContent = m; };
// The team site (tools/site/build_site.py) serves the same page from static hosting: no server, no Garmin files, no AC track
// model.  Its page sets window.VIEWER_CFG = { data, ghost, scene, ground, youtube }.
const CFG = window.VIEWER_CFG || {}, DATA = CFG.data || '/data/', GH = CFG.ghost || '/ghost';

// ------------------------------------------------------------------------------------------------ data
async function loadDay(name) {
  const d = META.days[name];
  if (!d.ego) {
    loadMsg(`Loading ${name} telemetry…`);
    const [e, tr, bx] = await Promise.all([`ego_${name}.bin`, `tracks_${name}.bin`, `boxes_${name}.bin`].map(f => fetch(DATA + f).then(r => r.arrayBuffer())));
    const ego = new Float32Array(e); d.ego = {};
    d.chans.forEach((c, i) => { d.ego[c] = ego.subarray(i * d.n, (i + 1) * d.n); });
    const T = new Float32Array(tr), N = d.n_samples;
    d.tt = T.subarray(0, N); d.tx = T.subarray(N, 2 * N); d.ty = T.subarray(2 * N, 3 * N); d.bx = new Uint16Array(bx);
    d.bk = new Map();
    d.tracks.forEach((k, i) => { for (let b = Math.floor(k.t0 / 20); b <= Math.floor(k.t1 / 20); b++) { if (!d.bk.has(b)) d.bk.set(b, []); d.bk.get(b).push(i); } });
    d.dur = d.n / META.hz;
    const br = Array.from(d.ego.brake.filter((_, i) => i % 50 === 0)).sort((a, b) => a - b);
    d.b0 = br[Math.floor(br.length * 0.5)]; d.b1 = br[Math.floor(br.length * 0.995)] || d.b0 + 1;
    d.shownBy = {};
    for (const s of d.shown) (d.shownBy[s.st] = d.shownBy[s.st] || []).push(s);
    d.lapT0 = d.laps.map(l => l.t0);
    d.evT = d.events.map(e => e.t);
    d.drivers = [...new Set(d.laps.map(l => l.driver))];
    for (const c of d.field) { c.meta = META.cars[c.car] || { name: '', cls: '' }; }
  }
  return d;
}
function ego(c, tt) { const x = clamp(tt * META.hz, 0, D.n - 1.001), i = Math.floor(x), f = x - i, a = D.ego[c]; return lerp(a[i], a[i + 1], f); }
const C = () => META.centre;
function centre(s) {
  const c = C(), n = c.x.length, L = META.L; s = ((s % L) + L) % L; const x = s / c.ds, i = Math.floor(x) % n, j = (i + 1) % n, f = x - Math.floor(x);
  let dh = c.h[j] - c.h[i]; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
  return { x: lerp(c.x[i], c.x[j], f), y: lerp(c.y[i], c.y[j], f), z: lerp(c.z[i], c.z[j], f), h: c.h[i] + dh * f, slope: (c.z[j] - c.z[i]) / c.ds };
}
const wrap = d => { const L = META.L; return ((d + L / 2) % L + L) % L - L / 2; };
function proj(x, y, sg) {      // world point -> (s, lat) on the centre line, searching +-48 m around a guess; lat + = left of travel
  const c = C(), n = c.x.length, i0 = Math.round(sg / c.ds); let best = 1e18, bs = sg, bl = 0;
  for (let k = -12; k <= 12; k++) {
    const i = ((i0 + k) % n + n) % n, j = (i + 1) % n, ax = c.x[i], ay = c.y[i], bx = c.x[j] - ax, by = c.y[j] - ay;
    const f = clamp(((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by || 1), 0, 1), px = ax + f * bx, py = ay + f * by, d2 = (x - px) ** 2 + (y - py) ** 2;
    if (d2 < best) { best = d2; bs = (i + f) * c.ds; bl = ((x - ax) * by - (y - ay) * bx) < 0 ? Math.sqrt(d2) : -Math.sqrt(d2); }
  }
  // The nearest point of a 4 m polyline jumps at every vertex for a point beside the line (by lat x the bend at that vertex),
  // which showed as a shake of every car about eight times a second.  Refine on the smooth version of the line: find s where
  // the point lies square to the interpolated heading.
  const L = META.L; let s = bs, q = null;
  for (let it = 0; it < 4; it++) { q = centre(s); s += (x - q.x) * Math.cos(q.h) + (y - q.y) * Math.sin(q.h); }
  q = centre(s); if (Math.abs(wrap(s - bs)) > 6) return { s: bs, lat: bl };
  return { s: ((s % L) + L) % L, lat: Math.cos(q.h) * (y - q.y) - Math.sin(q.h) * (x - q.x) };
}
function fieldPos(c, tt) {
  const tk = c.t; const k = bis(tk, tt) - 1; if (k < 0 || k >= tk.length - 1) return null;
  const T = tk[k + 1] - tk[k], dt = tt - tk[k], g = c.g[k + 1], pf = META.pit_f; let ft, hold = false;
  if (c.long[k + 1]) { if (dt < pf * g) ft = dt / g; else if (dt > T - (1 - pf) * g) ft = 1 - (T - dt) / g; else { ft = pf; hold = true; } } else ft = dt / Math.max(T, 1e-3);
  const fs = interp(clamp(ft, 0, 1), META.f_typ, META.f_grid);
  return { s: fs * META.L + D.s_line, hold, prog: c.lap0 + k + fs };
}
// A video track is a row of ranges and bearings read off boxes, five a second, and the range of a far car can be metres out.
// Once per track: put every sample on the track (metres ahead of us along the lap, metres left of the centre line), drop
// single wild samples (median of 5) and fit a smooth curve through the rest (local straight-line fit, half a second wide
// for near cars, wider for far ones).  Along the lap and across it both change slowly for a real car, which is what makes this the right place to smooth.
function med5(a) { const n = a.length; if (n < 5) return a; const o = new Float32Array(n), w = [0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) { for (let j = 0; j < 5; j++) w[j] = a[clamp(i + j - 2, 0, n - 1)]; const s = w.slice().sort((x, y) => x - y); o[i] = s[2]; } return o; }
function loclin(tt, y, hs, k) { const n = y.length, o = new Float32Array(n);
  for (let j = 0; j < n; j++) { let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; const h = hs[j] * k;
    for (let i = j; i >= 0 && tt[j] - tt[i] <= 3 * h; i--) { const x = tt[i] - tt[j], w = Math.exp(-0.5 * x * x / (h * h)); sw += w; sx += w * x; sy += w * y[i]; sxx += w * x * x; sxy += w * x * y[i]; }
    for (let i = j + 1; i < n && tt[i] - tt[j] <= 3 * h; i++) { const x = tt[i] - tt[j], w = Math.exp(-0.5 * x * x / (h * h)); sw += w; sx += w * x; sy += w * y[i]; sxx += w * x * x; sxy += w * x * y[i]; }
    const den = sw * sxx - sx * sx; o[j] = den > 1e-6 * sw * sw ? (sxx * sy - sx * sxy) / den : sy / sw; } return o; }
function trackFit(k) {
  if (k.ds) return; const n = k.n, ds = new Float32Array(n), la = new Float32Array(n), tt = D.tt.subarray(k.i, k.i + n);
  for (let j = 0; j < n; j++) { const x = ego('x', tt[j]), y = ego('y', tt[j]), yaw = ego('yaw', tt[j]), s = ego('s', tt[j]), xc = D.tx[k.i + j] + 2.2, yc = D.ty[k.i + j];
    const c = Math.cos(yaw), sn = Math.sin(yaw), p = proj(x + c * xc - sn * yc, y + sn * xc + c * yc, s + xc), m = proj(x, y, s); ds[j] = wrap(p.s - m.s); la[j] = p.lat; }
  // the farther the car, the worse its range: the fit is 0.5 s wide up to 20 m and widens to 1.3 s at 55 m (1.4 x that across the lap)
  const hs = new Float32Array(n); for (let j = 0; j < n; j++) hs[j] = 0.5 + 0.8 * clamp((D.tx[k.i + j] - 20) / 35, 0, 1);
  k.ds = loclin(tt, med5(ds), hs, 1); k.la = loclin(tt, med5(la), hs, 1.4);
}
function trackAt(k, tt) {     // sample a video track at time tt -> {x, y, box}
  const a = k.i, b = k.i + k.n; let lo = a, hi = b;
  while (lo < hi) { const m = (lo + hi) >> 1; if (D.tt[m] <= tt) lo = m + 1; else hi = m; }
  const i = clamp(lo - 1, a, b - 2), f = clamp((tt - D.tt[i]) / ((D.tt[i + 1] - D.tt[i]) || 1), 0, 1);
  const B = D.bx; const q = j => lerp(B[4 * i + j], B[4 * (i + 1) + j], f);
  const j = i - a, r = { x: lerp(D.tx[i], D.tx[i + 1], f), y: lerp(D.ty[i], D.ty[i + 1], f), box: [q(0), q(1), q(2), q(3)], gap: D.tt[i + 1] - D.tt[i] };
  if (k.ds) {      // between the fitted samples: a cubic through them with matching slopes, so the speed has no steps either
    const h = (D.tt[i + 1] - D.tt[i]) || 1, f2 = f * f, f3 = f2 * f, h00 = 2 * f3 - 3 * f2 + 1, h10 = f3 - 2 * f2 + f, h01 = -2 * f3 + 3 * f2, h11 = f3 - f2;
    const sl = (A, jj) => { const a0 = Math.max(0, jj - 1), b0 = Math.min(k.n - 1, jj + 1); return (A[b0] - A[a0]) / ((D.tt[k.i + b0] - D.tt[k.i + a0]) || 1); };
    const cub = A => h00 * A[j] + h10 * h * sl(A, j) + h01 * A[j + 1] + h11 * h * sl(A, j + 1);
    r.ds = cub(k.ds); r.lat = cub(k.la); r.vs = lerp(sl(k.ds, j), sl(k.ds, j + 1), f); }
  return r;
}
function activeTracks(tt) { const l = D.bk.get(Math.floor(tt / 20)) || []; return l.filter(i => D.tracks[i].t0 <= tt && D.tracks[i].t1 >= tt).map(i => D.tracks[i]); }
const lapAt = tt => D.laps[clamp(bis(D.lapT0, tt) - 1, 0, D.laps.length - 1)];

// ------------------------------------------------------------------------------------------------ scene
function paint(g, r, gg, b) { g = g.index ? g.toNonIndexed() : g; const n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) { c[3 * i] = r; c[3 * i + 1] = gg; c[3 * i + 2] = b; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; }
function carGeom() {      // saloon silhouette extruded across the car, dark glass band and wheels (vertex colours x instance colour)
  const sh = new THREE.Shape(); const P = [[-2.12, 0.28], [-2.18, 0.72], [-1.95, 0.94], [-1.25, 0.98], [-0.78, 1.36], [0.3, 1.38], [0.98, 0.99], [1.95, 0.86], [2.16, 0.62], [2.16, 0.28]];
  sh.moveTo(P[0][0], P[0][1]); for (let i = 1; i < P.length; i++) sh.lineTo(P[i][0], P[i][1]); sh.closePath();
  const body = new THREE.ExtrudeGeometry(sh, { depth: 1.6, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.07, bevelSegments: 2, curveSegments: 4 }); body.translate(0, 0, -0.8);
  const parts = [paint(body, 1, 1, 1)];
  const glass = new THREE.BoxGeometry(1.45, 0.27, 1.77); glass.translate(-0.2, 1.17, 0); parts.push(paint(glass, 0.08, 0.1, 0.13));
  for (const x of [-1.32, 1.34]) for (const z of [-0.8, 0.8]) { const w = new THREE.CylinderGeometry(0.33, 0.33, 0.26, 14); w.rotateX(Math.PI / 2); w.translate(x, 0.33, z); parts.push(paint(w, 0.06, 0.06, 0.07)); }
  return mergeGeometries(parts);
}
function truckGeom() {
  const b = new THREE.BoxGeometry(5.6, 0.9, 2.0); b.translate(0, 0.85, 0);
  const c = new THREE.BoxGeometry(1.9, 0.8, 1.9); c.translate(0.9, 1.7, 0);
  return mergeGeometries([b, c]);
}
const LAMP = { yellow: 0xffc400, board: 0xffe08a, white: 0xffffff, green: 0x3ddc6a, surface: 0xff5a3c, other: 0xff8a3c };
function glow(color, px) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, color); gr.addColorStop(0.35, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), sizeAttenuation: false, depthTest: false, transparent: true, blending: THREE.AdditiveBlending }));
  sp.scale.setScalar(px / 900); sp.renderOrder = 50; return sp;
}
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YZX'), V = new THREE.Vector3(), SC = new THREE.Vector3(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
function setInst(mesh, i, p, scale = 1) { E.set(0, p.h, Math.atan(p.slope || 0)); Q.setFromEuler(E); V.set(p.x, p.z + 0.02, -p.y); SC.setScalar(scale); M4.compose(V, Q, SC); mesh.setMatrixAt(i, M4); }

async function buildScene() {
  const cv = $('gl');
  world = new World(cv, { width: innerWidth, height: innerHeight, pixelRatio: Math.min(2, devicePixelRatio || 1) });
  camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.5, 14000);
  await world.loadTrack(GH, f => loadMsg(`Loading track ${Math.round(f * 100)} %`), CFG.scene || 'scene_clean');
  try { world.setGround(CFG.ground || 'ac'); } catch (e) { /* older scene */ }
  loadMsg('Loading cars…');
  try { const asset = await loadCarAsset(GH + '/car/E39_race_car_simple.glb'); our = buildCarFromAsset(0x23272e, asset); } catch (e) { console.warn('asset car', e); our = buildCar(0x23272e); }
  world.addCar(our);
  our.halo = glow('rgba(255,210,63,0.9)', 26); world.scene.add(our.halo);
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.3, vertexColors: true });
  inst = new THREE.InstancedMesh(carGeom(), mat, 220); inst.castShadow = true; inst.frustumCulled = false; inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage); world.scene.add(inst);
  unk = new THREE.InstancedMesh(carGeom(), new THREE.MeshStandardMaterial({ color: 0x8b939c, roughness: 0.6, vertexColors: true }), 16); unk.castShadow = true; unk.frustumCulled = false; world.scene.add(unk);
  fixedGrp = new THREE.Group(); stGrp = new THREE.Group(); world.scene.add(fixedGrp); world.scene.add(stGrp);
  for (const s of META.stations) {
    const g = new THREE.Group(); g.position.set(s.x, s.z, -s.y);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, Math.max(2.5, s.h + 1), 6), new THREE.MeshStandardMaterial({ color: 0x9aa3ae })); post.position.y = Math.max(2.5, s.h + 1) / 2; g.add(post);
    const lamp = glow('rgba(255,255,255,0.95)', 30); lamp.position.y = Math.max(2.5, s.h + 1) + 0.4; lamp.visible = false; g.add(lamp);
    g.userData = { s, lamp }; stGrp.add(g);
  }
  const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(160 * 3), 3));
  trail = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.85 })); trail.frustumCulled = false; world.scene.add(trail);
  controls = new OrbitControls(camera, document.body.querySelector('#labels').parentElement === document.body ? $('gl') : $('gl'));
  controls.enableDamping = true; controls.dampingFactor = 0.12; controls.minDistance = 4; controls.maxDistance = 5000; controls.maxPolarAngle = Math.PI * 0.495; controls.zoomSpeed = 1.1;
  addEventListener('resize', resize);
}
function buildDayObjects() {
  disp.clear(); udisp.clear();
  field = D.field;
  const col = new THREE.Color();
  field.forEach((c, i) => { inst.setColorAt(i, col.set(CLS[c.meta.cls] || '#9aa3ae')); inst.setMatrixAt(i, ZERO); c.idx = i; });
  inst.count = field.length; inst.instanceColor.needsUpdate = true;
  D.byCar = new Map(field.map(c => [c.car, c]));
  while (fixedGrp.children.length) fixedGrp.remove(fixedGrp.children[0]);
  const gCar = carGeom(), gTr = truckGeom();
  const mCar = new THREE.MeshStandardMaterial({ color: 0x5b1f1f, roughness: 0.7, vertexColors: true }), mTr = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.5, emissive: 0x332200 });
  for (const o of D.fixed) {
    const p = centre(o.s); const m = new THREE.Mesh(o.kind === 'service' ? gTr : gCar, o.kind === 'service' ? mTr : mCar);
    m.position.set(o.x, (o.z ?? p.z) + 0.02, -o.y); m.rotation.y = p.h + (o.kind === 'service' ? 0 : 0.9); m.castShadow = true;
    const g = glow(o.kind === 'service' ? 'rgba(255,170,0,0.9)' : 'rgba(255,60,60,0.9)', 22); g.position.y = 2.6; m.add(g);
    m.userData = o; m.visible = false; fixedGrp.add(m);
  }
  drawTimeline();
}

// ------------------------------------------------------------------------------------------------ per frame
function egoState(tt) {
  const x = ego('x', tt), y = ego('y', tt), z = ego('z', tt), yaw = ego('yaw', tt), s = ego('s', tt);
  return { x, y, z, yaw, s, mph: ego('mph', tt), tps: ego('tps', tt), brake: clamp((ego('brake', tt) - D.b0) / (D.b1 - D.b0), 0, 1), rpm: ego('rpm', tt),
           gear: Math.round(D.ego.gear[clamp(Math.round(tt * META.hz), 0, D.n - 1)]), steer: ego('steer', tt), ax: ego('ax', tt), ay: ego('ay', tt) };
}
let near = [], arList = [], visLabels = [];
// A measured car (video track, fitted curve) is drawn on its curve.  If it was drawn somewhere else a moment ago (it was placed
// from timing, or another track just ended there) the difference is kept as an offset that dies away: 0.35 s time constant,
// never faster than 10 m/s along the lap and 3 m/s across it.  No lag once the offset is gone.
function onCurve(d, p, dt) {
  if (!d.m) { d.os = wrap(d.s + d.v * dt - p.s); d.ol = d.lat + d.vl * dt - p.lat; d.m = true; }
  else { const k = 1 - Math.exp(-dt / 0.35); d.os -= Math.sign(d.os) * Math.min(Math.abs(d.os) * k, 10 * dt); d.ol -= Math.sign(d.ol) * Math.min(Math.abs(d.ol) * k, 3 * dt); }
  let s1 = p.s + d.os, l1 = clamp(p.lat + d.ol, -14, 14);
  if (dt > 0) {     // what no car does (the position of a far car can still wander): more than 16 m/s faster or slower than us, or
    // sideways faster than 3 m/s (within 20 m, where the camera places a car well; 1.5 m/s from 40 m on, where it does not)
    const vlm = 3 - 1.5 * clamp((Math.abs(p.gap || 0) - 20) / 20, 0, 1);
    const v = clamp(wrap(s1 - d.s) / dt, Math.max(0, p.vme - 16), p.vme + 16), vl = clamp((l1 - d.lat) / dt, -vlm, vlm);
    s1 = d.s + v * dt; l1 = d.lat + vl * dt; d.os = wrap(s1 - p.s); d.ol = l1 - p.lat; d.v = v; d.vl = vl; }
  d.s = s1; d.lat = l1;
}
function update(dt) {
  const e = egoState(t); S.e = e;
  const cs = centre(e.s);
  our.setPose({ x: e.x, y: e.y, road_y: e.z + 0.02, heading_rad: e.yaw, pitch_deg: Math.atan(cs.slope) * 57.3, roll_deg: 0, dist: t * 20, road_wheel_deg: e.steer / 14,
                brake_on: e.brake > 0.12 ? 1 : 0, brake_norm: e.brake, ax_long_g: e.ax, ay_lat_g: e.ay });
  S.pos.set(e.x, e.z + 0.8, -e.y); S.yaw = e.yaw;
  our.halo.position.copy(S.pos).y += 2.2;
  // video tracks -> named cars and unnamed cars, each placed from its fitted curve (ds ahead of us along the lap, lat across it)
  const me = proj(e.x, e.y, e.s);
  const seen = new Map(); const un = []; arList = [];
  for (const k of activeTracks(t)) {
    if (k.n < 2) continue; trackFit(k); const q = trackAt(k, t); if (q.gap > 1.2) continue;
    q.vx = clamp(q.vs, -15, 15);
    const w = { p: { s: me.s + q.ds, lat: q.lat, vme: 0, gap: q.ds }, src: k.src, rel: q };
    if (k.car && D.byCar.has(k.car) && !seen.has(k.car)) seen.set(k.car, w); else if (!k.car) { w.g = k.g; w.k = k; un.push(w); }
    arList.push({ k, q });
  }
  // the field: each drawn car has a state on the track (s, speed, lat, lateral speed) that chases its target with limited
  // acceleration, so nothing jumps or slides sideways.  Cars placed from timing alone are drawn only within 100 m of us
  // (whole field in the overview, or with F) and are kept out of the space our car and the video cars occupy.
  const cam = camera.position; near = []; visLabels = [];
  const snap = dt <= 0 || dt > 0.3;
  // our own speed along the centre line (not the speedometer: on the inside of a corner the centre line passes faster than we drive),
  // so that a video car's target speed agrees with how its target position moves
  const vraw = (!snap && dbg.meS !== undefined) ? wrap(me.s - dbg.meS) / dt : Math.max(3, e.mph * 0.447); dbg.meS = me.s;
  dbg.vme = (snap || dbg.vme === undefined || Math.abs(vraw - dbg.vme) > 20) ? vraw : dbg.vme + (vraw - dbg.vme) * Math.min(1, dt / 0.15);
  const vme = clamp(dbg.vme, 0, 80);
  const whole = fieldKey ?? (mode === 'overview'); const shown = [];
  for (const c of field) {
    const v = seen.get(c.car), fp = fieldPos(c, t);
    c.prog = fp ? fp.prog : (c.t.length && t > c.t[c.t.length - 1] ? c.lap0 + c.t.length - 1 : -1);
    c.hold = !fp || fp.hold;
    let gap = null, tgt = null;
    if (v) { gap = v.rel.ds; tgt = { s: v.p.s, lat: v.p.lat, vme, gap, vt: clamp(vme + v.rel.vx, 0, 75), src: v.src, w: 2.4 }; }
    else if (fp && !fp.hold) { gap = wrap(fp.s - e.s); const f2 = fieldPos(c, t + 0.5); tgt = { s: fp.s, lat: ((c.idx % 3) - 1) * 1.7, vt: f2 && !f2.hold ? clamp(wrap(f2.s - fp.s) / 0.5, 0, 70) : vme, src: 0, w: 0.9 }; }
    if (gap !== null && Math.abs(gap) < 400) near.push({ c, gap, src: v ? v.src : 0 });
    if (!tgt || (!v && !whole && Math.abs(gap) > 100)) { inst.setMatrixAt(c.idx, ZERO); disp.delete(c.car); continue; }
    shown.push({ c, tgt, gap });
  }
  // a car seen in the video without a sure number is very likely one of the cars placed from timing nearby: draw it once (the video one)
  // (the same timing car is kept as the match while the track lasts, so two candidates at about the same distance do not take turns)
  const dup = new Set();
  for (const w of un) { const p = w.p; let bi = null, bd = 18; for (const a of shown) { if (a.tgt.src || dup.has(a.c.car)) continue; const d = Math.abs(wrap(a.tgt.s - p.s)) - (a.c.car === w.g ? 25 : 0) - (a.c.car === w.k.dupCar ? 8 : 0); if (d < bd) { bd = d; bi = a; } } w.k.dupCar = bi ? bi.c.car : null; w.dup = bi; if (bi) dup.add(bi.c.car); }
  // video cars without a number: drawn on their fitted curve; each fades in, and coasts and fades out when its track ends.
  // A new track that starts where another just ended, or where the matching timing car was drawn, carries on from there.
  if (snap) udisp.clear();
  for (const d of udisp.values()) d.live = false;
  for (const w of un) { const d = udisp.get(w.k); if (d) d.live = true; }
  dbg.un = un;
  for (const w of un) {
    const vt = clamp(vme + w.rel.vx, 0, 75), p = w.p; p.vme = vme; let d = udisp.get(w.k);
    if (!d) {
      for (const [k2, o] of udisp) if (!o.live && !o.taken && Math.abs(wrap(p.s - o.s)) < 7 && Math.abs(p.lat - o.lat) < 2.2) { d = o; d.m = false; udisp.delete(k2); break; }
      const from = !d && w.dup ? disp.get(w.dup.c.car) : null;
      if (!d && from && Math.abs(wrap(p.s - from.s)) < dbg.inh && Math.abs(p.lat - from.lat) < 3.5) d = { s: from.s, v: from.v, lat: from.lat, vl: from.vl, a: 1 };   // only when the timing car was drawn at this very place: the video position is the measured one
      if (!d) d = { s: p.s, v: vt, lat: p.lat, vl: 0, a: snap ? 1 : 0, m: true, os: 0, ol: 0 };
      udisp.set(w.k, d);
    }
    if (!snap) onCurve(d, p, dt);
    d.live = true; d.car = w.dup ? w.dup.c.car : null; d.a = Math.min(1, d.a + dt / 0.25);
  }
  for (const [k2, d] of udisp) if (!d.live) { d.a -= dt / 0.6; d.s += d.v * dt; d.lat += d.vl * dt; d.vl *= Math.exp(-dt / 0.3); if (d.a <= 0 || d.taken) udisp.delete(k2); }
  const solid = [{ s: me.s, lat: me.lat }].concat(shown.filter(a => a.tgt.src).map(a => a.tgt));
  for (const a of shown) { if (a.tgt.src) continue; for (const o of solid) if (Math.abs(wrap(a.tgt.s - o.s)) < 7 && Math.abs(a.tgt.lat - o.lat) < 2.6) a.tgt.lat = o.lat + (o.lat > 0 ? -3.1 : 3.1); }
  for (const a of shown) {
    const { c, tgt } = a; let d = disp.get(c.car);
    if (dup.has(c.car)) { inst.setMatrixAt(c.idx, ZERO); disp.delete(c.car); continue; }
    if (!d && !snap) for (const o of udisp.values()) if (!o.live && !o.taken && o.car === c.car && Math.abs(wrap(tgt.s - o.s)) < 25) { d = { s: o.s, v: o.v, lat: o.lat, vl: o.vl }; o.taken = true; break; }   // the video car it stood in for just ended: carry on from there
    if (!d || snap || Math.abs(wrap(tgt.s - d.s)) > 60) d = { s: tgt.s, v: tgt.vt, lat: tgt.lat, vl: 0, m: !!tgt.src, os: 0, ol: 0 };
    else if (tgt.src) onCurve(d, tgt, dt);
    else { d.m = false;
      const w = tgt.w, acc = clamp(w * w * wrap(tgt.s - d.s) + 2 * w * (tgt.vt - d.v), -11, 5.5);     // brakes about 1.1 g, drive about 0.55 g
      d.v = clamp(d.v + acc * dt, 0, 75); d.s += d.v * dt;
      const al = clamp(6.25 * (tgt.lat - d.lat) - 5 * d.vl, -5, 5); d.vl = clamp(d.vl + al * dt, -4, 4); d.lat = clamp(d.lat + d.vl * dt, -9, 9);
    }
    d.src = tgt.src; disp.set(c.car, d);
    const q = centre(d.s), P = { x: q.x - Math.sin(q.h) * d.lat, y: q.y + Math.cos(q.h) * d.lat, z: q.z, h: q.h + Math.atan2(d.vl, Math.max(d.v, 6)), slope: q.slope };
    const dc = Math.hypot(P.x - cam.x, P.z - cam.y, -P.y - cam.z), fade = (!tgt.src && !whole) ? clamp((100 - Math.abs(a.gap)) / 12, 0, 1) : 1;
    if (fade <= 0) { inst.setMatrixAt(c.idx, ZERO); continue; }
    setInst(inst, c.idx, P, clamp(dc / 220, 1, 14) * (0.4 + 0.6 * fade));
    if (fade > 0.5) visLabels.push({ c, d: P, dc, src: tgt.src });
  }
  inst.instanceMatrix.needsUpdate = true;
  { let i = 0; for (const d of udisp.values()) { if (i >= 16) break; if (d.taken || d.a <= 0) continue; const q = centre(d.s);
      setInst(unk, i++, { x: q.x - Math.sin(q.h) * d.lat, y: q.y + Math.cos(q.h) * d.lat, z: q.z, h: q.h + Math.atan2(d.vl, Math.max(d.v, 6)), slope: q.slope }, 0.35 + 0.65 * d.a); }
    for (; i < 16; i++) unk.setMatrixAt(i, ZERO); }
  unk.instanceMatrix.needsUpdate = true;
  for (const m of fixedGrp.children) m.visible = t >= m.userData.t0 && t <= m.userData.t1;
  // station lamps: the last thing seen there in the past 170 s (about a lap). Colour = what was showing; a reading by eye is full
  // brightness, one from the classifier alone is dim; "nothing showing" puts the lamp out.
  for (const g of stGrp.children) { const L = D.shownBy[g.userData.s.id], lamp = g.userData.lamp; let last = null;
    if (L) { let i = bis(L.T || (L.T = L.map(s => s.t)), t) - 1; if (i >= 0 && t - L[i].t <= 170) last = L[i]; }
    lamp.visible = !!last && last.what !== 'off';
    if (lamp.visible) { lamp.material.color.setHex(LAMP[last.what] || LAMP.yellow); lamp.material.opacity = last.sure ? 1 : 0.4; } }
  // trail (last 12 s)
  const pa = trail.geometry.attributes.position;
  for (let i = 0; i < 160; i++) { const tt = Math.max(0, t - 12 * (1 - i / 159)); pa.setXYZ(i, ego('x', tt), ego('z', tt) + 0.12, -ego('y', tt)); }
  pa.needsUpdate = true;
  const sdist = cam.distanceTo(S.pos); our.root.scale.setScalar(clamp(sdist / 220, 1, 14));
  our.halo.visible = sdist > 120;
}
function updateCamera(dt) {
  if (mode === 'cockpit') {
    const h = 150; camera.up.set(Math.cos(S.yaw), 0, -Math.sin(S.yaw)); camera.position.set(S.pos.x, S.pos.y + h, S.pos.z); camera.lookAt(S.pos.x, S.pos.y, S.pos.z); camera.fov = 38; camera.updateProjectionMatrix();
    world.scene.fog.near = 2000; world.scene.fog.far = 9000; return;
  }
  camera.up.set(0, 1, 0);
  if (lastCar && (mode === 'follow' || mode === 'chase')) {
    const dx = S.pos.x - lastCar.x, dy = S.pos.y - lastCar.y, dz = S.pos.z - lastCar.z;
    if (Math.hypot(dx, dz) < 400) { camera.position.x += dx; camera.position.y += dy; camera.position.z += dz; } else placeCamera();
    controls.target.copy(S.pos);
    if (mode === 'chase' && lastCar) { const da = S.yaw - lastCar.yaw; if (Math.abs(da) < 1) { V.copy(camera.position).sub(S.pos).applyAxisAngle(THREE.Object3D.DEFAULT_UP, da); camera.position.copy(S.pos).add(V); } }
  }
  lastCar = { x: S.pos.x, y: S.pos.y, z: S.pos.z, yaw: S.yaw };
  controls.update();
  const dist = camera.position.distanceTo(controls.target);
  world.scene.fog.near = Math.max(700, dist * 1.6); world.scene.fog.far = Math.max(7000, dist * 6);
  camera.near = clamp(dist * 0.02, 0.3, 30); camera.fov = 50; camera.updateProjectionMatrix();
  if ((mode === 'follow' || mode === 'chase') && dist < 5.2) setMode('cockpit');
}
function placeCamera() {
  if (mode === 'overview') { controls.target.set(-250, 20, -150); camera.position.set(-250, 1500, 900); }
  else { const back = mode === 'chase' ? 13 : 60, up = mode === 'chase' ? 4.5 : 38; controls.target.copy(S.pos); camera.position.set(S.pos.x - Math.cos(S.yaw) * back, S.pos.y + up, S.pos.z + Math.sin(S.yaw) * back); }
  lastCar = null; controls.update();
}
function setMode(m) {
  const was = mode; mode = m;
  document.body.classList.toggle('cock', m === 'cockpit');
  for (const b of document.querySelectorAll('#modes button[data-m]')) b.classList.toggle('on', b.dataset.m === m);
  $('gl').classList.toggle('inset', m === 'cockpit'); $('vid').style.display = m === 'cockpit' ? 'block' : 'none'; $('ar').style.display = m === 'cockpit' ? 'block' : 'none';
  $('labels').style.display = m === 'cockpit' ? 'none' : 'block';
  controls.enabled = m !== 'cockpit';
  if (m !== 'cockpit') { $('vid').pause(); $('novid').style.display = 'none'; if ($('yt')) { $('yt').style.display = 'none'; if (ytP && ytReady) ytP.pauseVideo(); } if (was === 'cockpit' || m === 'overview' || was === 'overview') placeCamera(); }
  resize();
}
// Small screens: body.sm when either side is short (a phone either way up), body.nar when it is narrow (a phone upright).
// The CSS in index.html does the layout; --barh is where the panels above the bottom bar start.
let SM = false;
function layout() {
  SM = innerWidth <= 820 || innerHeight <= 520; const b = document.body.classList;
  b.toggle('sm', SM); b.toggle('nar', innerWidth <= 560); b.toggle('yt', !!CFG.youtube);
  for (const id of ['tower', 'tele']) { const s = localStorage.getItem('v3d.' + id); $(id).classList.toggle('min', s === null ? SM && id === 'tower' : s === '1'); }
  document.documentElement.style.setProperty('--barh', (SM ? $('bar').offsetHeight + 12 : 104) + 'px');
}
function fold(id, on) { $(id).classList.toggle('min', on); try { localStorage.setItem('v3d.' + id, on ? '1' : '0'); } catch (e) { /* private mode */ } }
function resize() {
  layout();
  const ins = mode === 'cockpit', r = ins ? $('gl').getBoundingClientRect() : null;        // the inset's size is the CSS's
  const w = ins ? Math.max(60, Math.round(r.width)) : innerWidth, h = ins ? Math.max(40, Math.round(r.height)) : innerHeight;
  world.setSize(w, h, Math.min(2, devicePixelRatio || 1)); camera.aspect = w / h; camera.updateProjectionMatrix(); drawTimeline();
}

// ------------------------------------------------------------------------------------------------ cockpit video
let vidId = -1, vidWant = 0, lastSeek = 0;
// Static site: the race video on YouTube (one position per lap from the video pipeline) stands in for the Garmin files.
let ytP = null, ytId = '', ytReady = false, ytSeek = 0;
// The YouTube player reports its time only about 4 times a second (the same number comes back in between), so reading
// it straight leaves the 3D view up to a quarter of a second behind the picture, in steps.  ytClock runs its own clock
// at the playback rate and steers it gently onto each new report.  ytLag = seconds added to every report: the report
// is a little old when it arrives; the - and = keys trim it (kept in localStorage, or ?vlag= in the address).
let ytE = null, ytLag = +(new URLSearchParams(location.search).get('vlag') ?? localStorage.getItem('v3d.vlag') ?? 0.04);
if (!isFinite(ytLag)) ytLag = 0.04;
export function ytClock(E, now, cur, rate, lag) {
  if (!E) return { v: cur + lag * rate, at: now, last: cur };
  const dt = Math.min(0.5, Math.max(0, (now - E.at) / 1000)); E.at = now; E.v += dt * rate;
  if (cur !== E.last) { E.last = cur; const err = cur + lag * rate - E.v; E.v += Math.abs(err) > 0.35 ? err : err * 0.2; }
  return E;
}
function syncYT(now) {
  const L = D.laps.find(l => t >= l.t0 && t < l.t1 && l.yt);
  $('vid').style.display = 'none'; $('ar').style.display = 'none';
  if (!L || !window.YT || !YT.Player) { $('novid').style.display = 'flex'; $('novid').textContent = L ? 'Loading the race video…' : 'No race video for this lap'; $('yt').style.display = 'none'; if (ytP && ytReady) ytP.pauseVideo(); return false; }
  $('novid').style.display = 'none'; $('yt').style.display = 'block';
  const pos = L.yt[1] + (t - L.t0);
  if (!ytP) { ytId = L.yt[0]; ytP = new YT.Player('ytp', { videoId: ytId, width: '100%', height: '100%', playerVars: { start: Math.floor(pos), autoplay: 1, mute: 1, playsinline: 1, rel: 0, modestbranding: 1 }, events: { onReady: () => { ytReady = true; } } }); return false; }
  if (!ytReady) return false;
  if (ytId !== L.yt[0]) { ytId = L.yt[0]; ytP.loadVideoById({ videoId: ytId, startSeconds: pos }); ytSeek = now; return false; }
  const cur = ytP.getCurrentTime(), st = ytP.getPlayerState(), live = playing && speed <= 2;
  if (live) {
    if (ytP.getPlaybackRate() !== speed) ytP.setPlaybackRate(speed);
    if (st !== 1 && st !== 3) ytP.playVideo();
    if (Math.abs(cur - pos) > 1.5 && now - ytSeek > 1500) { ytP.seekTo(pos, true); ytSeek = now; ytE = null; return false; }
    if (st === 1 && now - ytSeek > 1500) { ytE = ytClock(ytE, now, cur, speed, ytLag); t = L.t0 + (ytE.v - L.yt[1]); return true; }   // the video is the clock
    ytE = null;
    return false;
  }
  ytE = null;
  if (st === 1) ytP.pauseVideo();
  if (Math.abs(cur - pos) > 0.5 && now - ytSeek > (playing ? 1200 : 400)) { ytP.seekTo(pos, true); ytSeek = now; }
  return false;
}
function syncVideo(now) {
  if (CFG.youtube) return syncYT(now);
  const vid = $('vid'); const v = D.videos.find(v => t >= v.u0 && t <= v.u1);
  if (!v) { $('novid').style.display = 'flex'; vid.pause(); return false; }
  $('novid').style.display = 'none';
  const tf = (t - v.u0) * v.k;
  if (vidId !== v.id) { vidId = v.id; vid.src = '/video/' + v.id; vid.load(); vidWant = tf; vid.addEventListener('loadedmetadata', () => { vid.currentTime = vidWant; }, { once: true }); return false; }
  if (vid.readyState < 1) { vidWant = tf; return false; }
  const live = playing && speed <= 4;
  if (live) {
    vid.playbackRate = speed; if (vid.paused && !vid.seeking) vid.play().catch(() => {});
    const drift = vid.currentTime - tf;
    if (Math.abs(drift) > 1.0 && !vid.seeking) { vid.currentTime = tf; return false; }
    if (!vid.paused && !vid.seeking && vid.readyState >= 3) { t = v.u0 + vid.currentTime / v.k; return true; }      // the video is the clock
    return false;
  }
  if (!vid.paused) vid.pause();
  if (!vid.seeking && Math.abs(vid.currentTime - tf) > 0.04 && now - lastSeek > (playing ? 180 : 0)) { vid.currentTime = tf; lastSeek = now; }
  return false;
}
function drawAR() {
  const host = $('ar'); const W = innerWidth, H = innerHeight, sc = Math.min(W / 1920, H / 1080), ox = (W - 1920 * sc) / 2, oy = (H - 1080 * sc) / 2;
  const items = arList.filter(a => a.q.gap <= 1.2 && (a.q.box[3] - a.q.box[1]) > (a.k.car ? 26 : 60)).sort((x, y) => x.q.x - y.q.x).slice(0, 8);
  while (host.children.length < items.length) { const d = document.createElement('div'); d.className = 'box'; d.innerHTML = '<i></i><i></i><i></i><i></i><b></b>'; host.appendChild(d); }
  for (let i = 0; i < host.children.length; i++) {
    const d = host.children[i]; const a = items[i]; if (!a) { d.style.display = 'none'; continue; }
    const [x0, y0, x1, y1] = a.q.box; const m = META.cars[a.k.car] || { name: '', cls: '' };
    d.style.display = 'block'; d.className = 'box' + (a.k.src === 2 ? '' : ' q');
    d.style.left = (ox + x0 * sc) + 'px'; d.style.top = (oy + y0 * sc) + 'px'; d.style.width = ((x1 - x0) * sc) + 'px'; d.style.height = ((y1 - y0) * sc) + 'px';
    d.lastChild.innerHTML = a.k.car ? `<em style="background:${CLS[m.cls] || '#9aa3ae'}"></em>#${a.k.car}${a.k.src >= 2 ? '' : '?'}${a.k.src === 3 ? ' ✓' : ''} <u>${(m.name || '').slice(0, 22)} · ${a.q.x.toFixed(0)} m</u>` : `<u style="margin:0">${a.q.x.toFixed(0)} m</u>`;
  }
}

// ------------------------------------------------------------------------------------------------ HUD
const P3 = new THREE.Vector3();
function drawLabels() {
  const host = $('labels'); if (mode === 'cockpit' || !labelsOn) return;
  const W = innerWidth, H = innerHeight;
  const list = visLabels.sort((a, b) => a.dc - b.dc).slice(0, 36);
  list.push({ us: true, d: { x: S.e.x, y: S.e.y, z: S.e.z }, dc: 0 });
  while (host.children.length < list.length) { const d = document.createElement('div'); d.className = 'lab'; host.appendChild(d); }
  for (let i = 0; i < host.children.length; i++) {
    const el = host.children[i], a = list[i]; if (!a) { el.style.display = 'none'; continue; }
    const scl = a.us ? clamp(camera.position.distanceTo(S.pos) / 220, 1, 14) : clamp(a.dc / 220, 1, 14);
    P3.set(a.d.x, a.d.z + 1.9 * scl, -a.d.y).project(camera);
    if (P3.z > 1 || Math.abs(P3.x) > 1.05 || Math.abs(P3.y) > 1.05) { el.style.display = 'none'; continue; }
    el.style.display = 'block'; el.style.left = ((P3.x + 1) / 2 * W) + 'px'; el.style.top = ((1 - P3.y) / 2 * H - 4) + 'px';
    if (a.us) { el.className = 'lab us'; el.textContent = '#69 ' + (lapAt(t).driver || '').split(' ')[0]; }
    else { el.className = 'lab' + (a.src ? '' : ' p'); el.innerHTML = `<em style="background:${CLS[a.c.meta.cls] || '#9aa3ae'}"></em>#${a.c.car}`; }
  }
}
let hudT = -1e9, lastEv = -1, lastCau = '';
function drawHUD(force) {
  const e = S.e; $('spd').firstChild.nodeValue = Math.round(e.mph); $('gear').firstChild.nodeValue = e.gear > 0 ? e.gear : 'N';
  $('rpm').firstElementChild.style.width = clamp(e.rpm / 6800 * 100, 0, 100) + '%'; $('tps').style.height = clamp(e.tps, 0, 100) + '%'; $('brk').style.height = (e.brake * 100) + '%';
  const g = $('gg').firstElementChild; g.style.left = (25 + clamp(e.ay, -1.3, 1.3) * 20) + 'px'; g.style.top = (25 - clamp(e.ax, -1.3, 1.3) * 20) + 'px';
  const lp = lapAt(t); $('lapt').textContent = hms(t - lp.t0);
  if (!force && Math.abs(performance.now() - hudT) < 300) return; hudT = performance.now();
  $('clock').textContent = new Date((D.t0 + t) * 1000).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles' });
  $('day').textContent = day; $('lapn').textContent = lp.rm ?? lp.lap; $('drv').textContent = lp.driver + (lp.pit ? ' · pit lap' : '');
  const cau = D.cautions.filter(c => t >= c.t0 - 5 && t <= c.t1 + 20); const fl = $('flag');
  const full = cau.find(c => c.kind.startsWith('full')), red = cau.find(c => c.kind === 'red flag'), loc = cau.find(c => !c.kind.startsWith('full') && c.kind !== 'red flag');
  if (red) { fl.className = 'r'; fl.textContent = SM ? 'RED' : 'RED FLAG'; } else if (full) { fl.className = 'f'; fl.textContent = SM ? 'FCY' : 'FULL COURSE YELLOW'; }
  else if (loc) { const w = loc.board === 'white likely'; fl.className = w ? 'w' : 'y'; fl.textContent = w ? (SM ? 'WHITE?' : 'BOARD (WHITE LIKELY)') : (SM ? 'YELLOW' : 'LOCAL YELLOW'); } else { fl.className = ''; fl.textContent = 'GREEN'; }
  const ck = cau.map(c => c.key).join(); if (ck !== lastCau && cau.length) { const c = cau[cau.length - 1]; toast(`${c.kind}`, `seen: ${c.seen}`, 'c'); } lastCau = ck;
  // order
  const us = { car: '69', meta: META.our, prog: (lp.rm ?? lp.lap) - 1 + clamp((t - lp.t0) / (lp.t1 - lp.t0), 0, 1), us: true };
  const all = field.filter(c => c.prog >= 0).concat([us]).sort((a, b) => b.prog - a.prog);
  const iu = all.indexOf(us); const rows = []; const lead = all[0].prog;
  const want = new Set([0, 1, 2, 3, 4, iu - 2, iu - 1, iu, iu + 1, iu + 2].filter(i => i >= 0 && i < all.length));
  let prev = -1;
  for (const i of [...want].sort((a, b) => a - b)) {
    if (prev >= 0 && i > prev + 1) rows.push('<div class=sep></div>'); prev = i; const c = all[i]; const dl = lead - c.prog;
    rows.push(`<div class="tr${c.us ? ' us' : ''}"><span>${i + 1}</span><i style="background:${CLS[c.meta.cls] || '#9aa3ae'}"></i><span>${c.car}</span><span>${c.meta.name || ''}${c.hold && !c.us ? ' (pit)' : ''}</span><span>${i === 0 ? Math.floor(c.prog) + ' L' : dl >= 1 ? '+' + Math.floor(dl) + ' L' : '+' + (dl * 142).toFixed(0) + ' s'}</span></div>`);
  }
  $('trows').innerHTML = rows.join('');
  const v = Math.max(8, e.mph * 0.447); const ah = near.filter(n => n.gap > 2).sort((a, b) => a.gap - b.gap).slice(0, 2).reverse(), bh = near.filter(n => n.gap < -2).sort((a, b) => b.gap - a.gap).slice(0, 2);
  const n1 = ah[ah.length - 1] || bh[0];
  $('tsum').innerHTML = `▸ <b>P${iu + 1}</b> <span>of ${all.length}</span>` + (n1 ? ` · ${n1.gap > 0 ? '▲' : '▼'} #${n1.c.car} <span>${Math.abs(n1.gap).toFixed(0)} m${n1.src ? '' : ' ~'}</span>` : '');
  $('near').innerHTML = ah.concat(bh).map(n => `<div>${n.gap > 0 ? '▲' : '▼'} #${n.c.car} ${(n.c.meta.name || '').slice(0, 16)}<span>${Math.abs(n.gap).toFixed(0)} m · ${(Math.abs(n.gap) / v).toFixed(1)} s${n.src ? '' : ' ~'}</span></div>`).join('') || '<div><span>no car within 400 m</span></div>';
  // pass events
  const i = bis(D.evT, t) - 1; if (i !== lastEv) { if (i >= 0 && i === lastEv + 1 && t - D.evT[i] < 3) { const ev = D.events[i]; const m = META.cars[ev.car] || {}; toast(`${ev.dir > 0 ? 'Went by' : 'Passed by'} #${ev.car} ${m.name || ''}`, `${ev.turn}${ev.loss != null ? ' · ' + (ev.loss >= 0 ? '+' : '') + ev.loss + ' s' : ''}`, ev.dir > 0 ? '' : 'r'); } lastEv = i; }
  Notes.tick(t);
  drawCursor();
}
function toast(a, b, cls) { const f = $('feed'); const d = document.createElement('div'); d.className = 'ev ' + (cls || ''); d.innerHTML = `${a}<small>${b}</small>`; f.prepend(d); while (f.children.length > 4) f.lastChild.remove(); setTimeout(() => { d.style.opacity = 0; setTimeout(() => d.remove(), 700); }, 7000); }

// ------------------------------------------------------------------------------------------------ timeline
let tlBase = null;
function drawTimeline() {
  if (!D) return; const cv = $('tl'); const w = cv.clientWidth, h = cv.clientHeight, pr = devicePixelRatio || 1; if (!w) return;
  cv.width = w * pr; cv.height = h * pr; const g = cv.getContext('2d'); g.scale(pr, pr); g.clearRect(0, 0, w, h);
  const X = tt => tt / D.dur * w; g.font = '10px -apple-system,sans-serif'; g.textBaseline = 'middle';
  let a = 0; for (let i = 1; i <= D.laps.length; i++) { if (i === D.laps.length || D.laps[i].stint !== D.laps[a].stint) { const x0 = X(D.laps[a].t0), x1 = X(D.laps[i - 1].t1); g.fillStyle = DRV[D.drivers.indexOf(D.laps[a].driver) % 5]; g.globalAlpha = 0.85; g.fillRect(x0, 2, Math.max(1, x1 - x0 - 1), 13); g.globalAlpha = 1; g.fillStyle = '#0b0d10'; if (x1 - x0 > 60) g.fillText(D.laps[a].driver, x0 + 5, 9); a = i; } }
  for (const c of D.cautions) { const full = c.kind.startsWith('full') || c.kind === 'red flag'; g.fillStyle = c.kind === 'red flag' ? '#c0392b' : full ? '#8b939c' : c.board === 'white likely' ? '#e9edf2' : '#f2a600'; g.fillRect(X(c.t0), full ? 19 : 26, Math.max(2, X(c.t1) - X(c.t0)), full ? 14 : 7); }
  for (const e of D.events) { g.fillStyle = e.dir > 0 ? '#338ced' : '#e76624'; g.fillRect(X(e.t), e.dir > 0 ? 37 : 43, 1.5, 5); }
  Notes.draw(g, X);
  for (const l of D.laps) if (l.pit) { g.fillStyle = '#fff'; g.fillRect(X(l.t0), 16, Math.max(1.5, X(l.t1) - X(l.t0)), 2); }
  g.fillStyle = '#9aa3ae'; const d0 = new Date(D.t0 * 1000); const step = [1800, 3600, 7200].find(s => X(s) >= 46) || 7200; let tick = Math.ceil(D.t0 / step) * step;
  for (; tick < D.t0 + D.dur; tick += step) { const x = X(tick - D.t0); g.fillRect(x, 50, 1, 4); g.fillText(new Date(tick * 1000).toLocaleTimeString('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit' }), x + 3, 58); }
  tlBase = g.getImageData(0, 0, cv.width, cv.height); drawCursor();
}
function drawCursor() { const cv = $('tl'); if (!tlBase) return; const g = cv.getContext('2d'); g.putImageData(tlBase, 0, 0); const x = t / D.dur * cv.clientWidth; g.fillStyle = '#fff'; g.fillRect(x - 0.75, 0, 1.5, 50); }
function seek(tt) { t = clamp(tt, 0, D.dur - 1); lastEv = bis(D.evT, t) - 1; Notes.seeked(t); disp.clear(); udisp.clear(); frame(performance.now(), true); }

// ------------------------------------------------------------------------------------------------ loop + input
function frame(now, once) {
  let dt = Math.min(0.25, (now - lastNow) / 1000) || 0; lastNow = now;
  let videoClock = false;
  if (mode === 'cockpit') videoClock = syncVideo(now);
  if (playing && !videoClock && !once) t = Math.min(D.dur - 1, t + dt * speed);
  if (once) dt = 0;
  update(dt * speed); updateCamera(dt);
  world.followShadow(S.pos, mode === 'cockpit' ? 80 : clamp(camera.position.distanceTo(S.pos) * 0.9, 30, 110));
  world.render(camera);
  if (mode === 'cockpit') drawAR(); else drawLabels();
  drawHUD(once);
  if (!once) requestAnimationFrame(frame);
}
function setPlaying(p) { playing = p; $('play').textContent = p ? '❚❚' : '▶'; if (!p) $('vid').pause(); }
async function setDay(name, tt = null) { D = await loadDay(name); day = name; $('daysel').value = name; buildDayObjects(); t = tt ?? D.laps[0].t0 + 5; vidId = -1; lastEv = bis(D.evT, t) - 1; Notes.setDay(D, t); }
function bind() {
  $('play').onclick = () => setPlaying(!playing);
  $('speed').onchange = e => { speed = +e.target.value; };
  $('daysel').onchange = async e => { await setDay(e.target.value); placeCamera(); };
  for (const b of document.querySelectorAll('#modes button[data-m]')) b.onclick = () => setMode(b.dataset.m);
  $('snd').onclick = () => {
    if (CFG.youtube) { if (!ytP || !ytReady) return; const m = !ytP.isMuted(); if (m) ytP.mute(); else ytP.unMute(); $('snd').textContent = m ? 'Sound off' : 'Sound on'; return; }
    const v = $('vid'); v.muted = !v.muted; $('snd').textContent = v.muted ? 'Sound off' : 'Sound on';
  };
  $('thead').onclick = () => fold('tower', true); $('tsum').onclick = () => fold('tower', false);
  $('tele').onclick = () => fold('tele', !$('tele').classList.contains('min'));
  for (const b of document.querySelectorAll('#touch button')) b.onclick = () => {
    const k = b.dataset.k;
    if (k === 'e') { const i = bis(D.evT, t + 4); if (i < D.evT.length) seek(D.evT[i] - 6); }
    else if (k === 'c') { const c = D.cautions.find(c => c.t0 > t + 10); if (c) seek(c.t0 - 8); }
    else seek(t + (+k));
  };
  $('nb').onclick = () => Notes.toggle();
  $('hb').onclick = () => { const h = $('help'); h.style.display = h.style.display === 'block' ? 'none' : 'block'; };
  const tl = $('tl'); let drag = false; const at = ev => seek((ev.clientX - tl.getBoundingClientRect().left) / tl.clientWidth * D.dur);
  tl.onpointerdown = ev => { drag = true; try { tl.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic */ } at(ev); };
  tl.onpointermove = ev => { if (drag) at(ev); }; tl.onpointerup = tl.onpointercancel = () => { drag = false; };
  addEventListener('wheel', ev => { if (mode === 'cockpit' && ev.deltaY > 0 && ev.target.id !== 'tl') setMode('chase'); }, { passive: true });
  addEventListener('keydown', async ev => {
    if (['SELECT', 'INPUT', 'TEXTAREA'].includes(ev.target.tagName)) return; const k = ev.key;
    if (k === ' ') { ev.preventDefault(); setPlaying(!playing); }
    else if (k === 'ArrowLeft') seek(t - (ev.shiftKey ? 30 : 5)); else if (k === 'ArrowRight') seek(t + (ev.shiftKey ? 30 : 5));
    else if ((k === '-' || k === '=') && CFG.youtube) { ytLag = Math.round((ytLag + (k === '=' ? 0.05 : -0.05)) * 100) / 100; try { localStorage.setItem('v3d.vlag', ytLag); } catch (e) {} ytE = null; $('note') && ($('note').textContent = `3D view ${ytLag >= 0 ? '+' : ''}${ytLag.toFixed(2)} s against the video`); }
    else if (k === '[') { const i = bis(D.lapT0, t - 2) - 1; seek(D.lapT0[Math.max(0, i)]); } else if (k === ']') { const i = bis(D.lapT0, t); if (i < D.lapT0.length) seek(D.lapT0[i]); }
    else if (k === ',' || k === '.') { const s = $('speed'); s.selectedIndex = clamp(s.selectedIndex + (k === '.' ? 1 : -1), 0, s.options.length - 1); speed = +s.value; }
    else if ('1234'.includes(k)) setMode(['overview', 'follow', 'chase', 'cockpit'][+k - 1]);
    else if (k === 'e' || k === 'E') { const i = bis(D.evT, t + 4); if (i < D.evT.length) seek(D.evT[i] - 6); }
    else if (k === 'c' || k === 'C') { const c = D.cautions.find(c => c.t0 > t + 10); if (c) seek(c.t0 - 8); }
    else if (k === 'd' || k === 'D') { await setDay(day === 'Sat' ? 'Sun' : 'Sat'); placeCamera(); }
    else if (k === 'f' || k === 'F') { fieldKey = !(fieldKey ?? (mode === 'overview')); disp.clear(); }
    else if (k === 'n' || k === 'N') Notes.toggle();
    else if (k === 'm' || k === 'M') $('snd').click(); else if (k === 'h' || k === 'H') $('hb').click(); else if (k === 'l' || k === 'L') { labelsOn = !labelsOn; $('labels').style.display = labelsOn ? 'block' : 'none'; }
  });
}
function parseHash() {         // #day=Sat&time=10:15:51&cam=cockpit   (local clock time)
  const q = new URLSearchParams(location.hash.slice(1)); return { day: q.get('day'), time: q.get('time'), cam: q.get('cam'), play: q.get('play'), u: q.get('u') };
}
function timeToT(d, hh) { const [h, m, s] = hh.split(':').map(Number); const base = new Date(d.t0 * 1000); const loc = new Date(base.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' })); const sod = loc.getHours() * 3600 + loc.getMinutes() * 60 + loc.getSeconds(); return (h * 3600 + m * 60 + (s || 0)) - sod + (d.t0 % 1 ? 0 : 0); }

(async function main() {
  try {
    META = await (await fetch(DATA + 'meta.json')).json();
    for (const k of Object.keys(META.days)) { const o = document.createElement('option'); o.textContent = k; $('daysel').appendChild(o); }
    await Notes.init({ slug: META.race, data: DATA, record: !window.VIEWER_CFG, now: () => t, seek, redraw: drawTimeline, toast });
    await buildScene();
    const h = parseHash(); const d0 = h.day && META.days[h.day] ? h.day : 'Sat';
    let d1 = d0; if (h.u) for (const k of Object.keys(META.days)) { const dd = META.days[k]; if (+h.u >= dd.t0 && +h.u <= dd.t0 + dd.n / META.hz) d1 = k; }
    await setDay(d1); if (h.u) t = clamp(+h.u - D.t0, 0, D.dur - 1); else if (h.time) t = clamp(timeToT(D, h.time), 0, D.dur - 1);
    bind(); update(0); mode = 'x'; setMode(h.cam || 'follow'); placeCamera();
    $('load').style.display = 'none'; addEventListener('hashchange', () => location.reload()); window.__viewer = { dbg, step(dt) { t = Math.min(D.dur - 1, t + dt); update(dt); }, drawn() { return { t, me: dbg.meS, cars: [...disp].map(([car, d]) => ({ car, s: d.s, lat: d.lat, src: d.src })), unk: [...udisp].filter(([, d]) => !d.taken).map(([k, d]) => ({ id: k.i, s: d.s, lat: d.lat, a: d.a, live: d.live })), raw: dbg.un.map(w => ({ id: w.k.i, s: w.p.s, lat: w.p.lat })) }; }, seek, setMode, setPlaying, get t() { return t; }, get D() { return D; }, get mode() { return mode; } };
    if (h.play !== '0') setPlaying(true);
    lastNow = performance.now(); requestAnimationFrame(frame);
  } catch (e) { loadMsg('Could not start: ' + e.message); console.error(e); }
})();
