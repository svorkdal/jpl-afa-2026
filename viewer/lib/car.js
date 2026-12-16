// Procedural, true-scale simplified BMW E39 sedan (car #69).
// Model frame: +X forward, +Y up, +Z to the car's right; origin = car centre (assumed GPS antenna position) on the road.
// Length 4.775, width 1.800, height 1.435, wheelbase 2.830, track 1.51 F / 1.53 R, tyre 265/35R18 (0.643 m).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const E39 ={ L: 4.775, W: 1.800, H: 1.435, WB: 2.830, TF: 1.51, TR: 1.53, TYRE_D: 0.643 };
const R_TYRE = E39.TYRE_D / 2;
const U_FRONT_AXLE = 0.86;                     // front overhang (m from the front bumper)
const U_REAR_AXLE = U_FRONT_AXLE + E39.WB;
const xOf = u => E39.L / 2 - u;                // u = distance from the front bumper

function interp(tab, u) {                      // piecewise-linear table [[u, v], ...] with smoothstep blending
  if (u <= tab[0][0]) return tab[0][1];
  for (let i = 0; i < tab.length - 1; i++) {
    const [u0, v0] = tab[i], [u1, v1] = tab[i + 1];
    if (u <= u1) { let f = (u - u0) / (u1 - u0); f = f * f * (3 - 2 * f) * 0.5 + f * 0.5; return v0 + (v1 - v0) * f; }
  }
  return tab[tab.length - 1][1];
}
// side profile: body top (bonnet / beltline / boot), plan half-width, lower edge
const TOP = [[0, 0.70], [0.025, 0.735], [0.07, 0.758], [0.16, 0.772], [0.5, 0.805], [1.0, 0.86], [1.55, 0.93],
  [1.75, 0.955], [2.6, 0.965], [3.6, 0.985], [4.05, 1.01], [4.4, 1.022], [4.62, 1.015], [4.71, 0.99], [4.775, 0.96]];
const HW = [[0, 0.80], [0.04, 0.845], [0.12, 0.875], [0.35, 0.895], [0.8, 0.9], [4.2, 0.9], [4.62, 0.893],
  [4.72, 0.872], [4.775, 0.84]];
const SILL = [[0, 0.21], [0.3, 0.19], [1.4, 0.19], [3.1, 0.19], [4.3, 0.22], [4.775, 0.30]];
const FLOOR = 0.15, TUB_HW = 0.585;
function sideBottom(u) {
  let b = interp(SILL, u);
  for (const ua of [U_FRONT_AXLE, U_REAR_AXLE]) {
    const R = 0.372, d = u - ua;
    if (Math.abs(d) < R) b = Math.max(b, R_TYRE + Math.sqrt(R * R - d * d));
  }
  return b;
}
// greenhouse
const U_WS0 = 1.60, U_ROOF0 = 2.43, U_ROOF1 = 3.43, U_RW1 = 4.04;
const ROOF_Y = 1.405, CROWN_ROOF = 0.03;       // centre of the roof = 1.435 m (true height)
function glassTop(u) {
  const b = interp(TOP, u) - 0.005;
  if (u <= U_WS0) return b;
  if (u < U_ROOF0) { const f = (u - U_WS0) / (U_ROOF0 - U_WS0); return b + (ROOF_Y - b) * (Math.sin(f * Math.PI / 2) * 0.25 + f * 0.75); }
  if (u <= U_ROOF1) return ROOF_Y;
  if (u < U_RW1) { const f = (u - U_ROOF1) / (U_RW1 - U_ROOF1); return ROOF_Y + (b - ROOF_Y) * (f * 0.8 + (1 - Math.cos(f * Math.PI / 2)) * 0.2); }
  return b;
}

// ---------------------------------------------------------------------------------------------- loft helpers
function loftGeometry(stations, ringFn, closedRing = false) {
  // stations: array of u; ringFn(u) -> array of [z, y] (same count for every u); returns indexed geometry + meta
  const rings = stations.map(u => ringFn(u));
  const m = rings[0].length;
  const pos = new Float32Array(stations.length * m * 3);
  let k = 0;
  stations.forEach((u, i) => { for (const [z, y] of rings[i]) { pos[k++] = xOf(u); pos[k++] = y; pos[k++] = z; } });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return { g, m, rings };
}
function quadIndex(i, j, m, closed) {
  const j1 = closed ? (j + 1) % m : j + 1;
  const a = i * m + j, b = i * m + j1, c = (i + 1) * m + j, d = (i + 1) * m + j1;
  return [a, b, c, b, d, c];
}

function radii(u) {
  const avail = interp(TOP, u) - sideBottom(u);
  let rSh = 0.10, rLo = 0.07;
  if (rSh + rLo > 0.92 * avail) { const s = 0.92 * avail / (rSh + rLo); rSh *= s; rLo *= s; }
  return [rSh, rLo];
}
function shellRing(u) {
  const top = interp(TOP, u), hw = interp(HW, u), sb = sideBottom(u);
  const [rSh, rLo] = radii(u);
  const crown = 0.022;
  const right = [];
  // lower rounding: centre (hw - rLo, sb + rLo), from -90 deg to 0
  for (let a = 0; a <= 4; a++) { const t = -Math.PI / 2 + a / 4 * Math.PI / 2; right.push([hw - rLo + rLo * Math.cos(t), sb + rLo + rLo * Math.sin(t)]); }
  // side: slight tumblehome (2 cm narrower at the shoulder)
  const y0 = sb + rLo, y1 = top - rSh;
  for (let a = 1; a <= 5; a++) { const f = a / 6; right.push([hw - 0.02 * f, y0 + (y1 - y0) * f]); }
  // shoulder: centre (hw - 0.02 - rSh, top - rSh), 0 -> 90 deg
  for (let a = 0; a <= 6; a++) { const t = a / 6 * Math.PI / 2; right.push([hw - 0.02 - rSh + rSh * Math.cos(t), top - rSh + rSh * Math.sin(t)]); }
  // top to the centreline with a crown
  const z0 = hw - 0.02 - rSh;
  for (let a = 1; a <= 7; a++) { const z = z0 * (1 - a / 7); right.push([z, top + crown * (1 - (z / z0) ** 2)]); }
  const left = right.slice(0, -1).reverse().map(([z, y]) => [-z, y]);
  return right.concat(left);   // right-lower ... centre ... left-lower
}
function underRing(u) {
  const hw = interp(HW, u), sb = sideBottom(u);
  const rLo = radii(u)[1];
  const zc = hw - rLo;
  return [[zc, sb], [TUB_HW, sb], [TUB_HW, FLOOR], [0, FLOOR], [-TUB_HW, FLOOR], [-TUB_HW, sb], [-zc, sb]];
}
function cabinRing(u) {
  const gb = interp(TOP, u) - 0.012, gt = Math.max(glassTop(u), gb + 0.0005);
  const h = gt - gb;
  const bw = 0.80, tw = 0.625;
  const rc = Math.min(0.10, 0.45 * h + 0.0005);
  const right = [];
  // side line: from (bw, gb) to (tw + rc, gt - rc) (tumblehome)
  for (let a = 0; a <= 4; a++) { const f = a / 4; right.push([bw + (tw + rc * 0.3 - bw) * f, gb + (gt - rc - gb) * f]); }
  for (let a = 1; a <= 5; a++) { const t = a / 5 * Math.PI / 2; right.push([tw + rc * 0.3 * Math.cos(t), gt - rc + rc * Math.sin(t)]); }
  const crown = CROWN_ROOF * Math.min(1, h / 0.3);
  for (let a = 1; a <= 7; a++) { const z = tw * (1 - a / 7); right.push([z, gt + crown * (1 - (z / tw) ** 2)]); }
  const left = right.slice(0, -1).reverse().map(([z, y]) => [-z, y]);
  return right.concat(left);
}
const CAB_SIDE = 5, CAB_CORNER = 5;            // ring segment classes for material assignment

function stationsBetween(u0, u1, step, extra = []) {
  const s = new Set();
  const n = Math.ceil((u1 - u0) / step);
  for (let i = 0; i <= n; i++) s.add(+(u0 + (u1 - u0) * i / n).toFixed(5));
  for (const e of extra) if (e > u0 && e < u1) s.add(+e.toFixed(5));
  return [...s].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------------------------- textures
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function numberTexture(num = '69', ring = '#111') {
  return canvasTex(512, 512, (g, w) => {
    g.clearRect(0, 0, w, w);
    g.fillStyle = '#f4f4f2'; g.beginPath(); g.arc(w / 2, w / 2, w * 0.47, 0, Math.PI * 2); g.fill();
    g.lineWidth = w * 0.03; g.strokeStyle = ring; g.stroke();
    g.fillStyle = '#0d0d0d'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = 'bold ' + Math.round(w * 0.52) + 'px "Helvetica Neue", Helvetica, Arial, sans-serif';
    g.fillText(num, w / 2, w * 0.53);
  });
}
let RIM_TEX = null;
function rimTexture() {
  if (RIM_TEX) return RIM_TEX;
  RIM_TEX = canvasTex(256, 256, (g, w) => {
    const c = w / 2;
    g.fillStyle = '#1b1d20'; g.fillRect(0, 0, w, w);
    // brake disc behind the spokes
    g.fillStyle = '#4a4d52'; g.beginPath(); g.arc(c, c, w * 0.40, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2b2e33'; g.beginPath(); g.arc(c, c, w * 0.20, 0, Math.PI * 2); g.fill();
    // 5 double spokes
    g.fillStyle = '#c9ccd1';
    for (let k = 0; k < 5; k++) {
      const a = k * Math.PI * 2 / 5 - Math.PI / 2;
      for (const da of [-0.11, 0.11]) {
        g.save(); g.translate(c, c); g.rotate(a + da);
        g.beginPath(); g.moveTo(w * 0.07, -w * 0.035); g.lineTo(w * 0.47, -w * 0.022); g.lineTo(w * 0.47, w * 0.022); g.lineTo(w * 0.07, w * 0.035); g.closePath(); g.fill();
        g.restore();
      }
    }
    g.strokeStyle = '#d8dade'; g.lineWidth = w * 0.05; g.beginPath(); g.arc(c, c, w * 0.465, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#9da1a7'; g.beginPath(); g.arc(c, c, w * 0.09, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#20232a'; g.beginPath(); g.arc(c, c, w * 0.05, 0, Math.PI * 2); g.fill();
  });
  return RIM_TEX;
}
let SHADOW_TEX = null;
function contactShadowTexture() {
  if (SHADOW_TEX) return SHADOW_TEX;
  SHADOW_TEX = canvasTex(256, 128, (g, w, h) => {
    const img = g.createImageData(w, h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = (i + 0.5) / w * 2 - 1, y = (j + 0.5) / h * 2 - 1;
      const d = Math.pow(Math.pow(Math.abs(x), 4) + Math.pow(Math.abs(y), 4), 0.25);
      const a = Math.max(0, Math.min(1, (1.0 - d) / 0.35));
      const k = (j * w + i) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 0; img.data[k + 3] = Math.round(255 * a * a);
    }
    g.putImageData(img, 0, 0);
  }, false);
  return SHADOW_TEX;
}
let GLOW_TEX = null;
export function glowTexture() {
  if (GLOW_TEX) return GLOW_TEX;
  GLOW_TEX = canvasTex(128, 128, (g, w) => {
    const r = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, w, w);
  });
  return GLOW_TEX;
}

function roundedRectShape(w, h, r) {
  const s = new THREE.Shape(); const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h); s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y); return s;
}
function plateMesh(w, h, r, mat) { return new THREE.Mesh(new THREE.ShapeGeometry(roundedRectShape(w, h, r), 6), mat); }

// ---------------------------------------------------------------------------------------------- the car
// opts.plain (traffic ghosts, viewer ?traffic=1): no #69 number decals, no plate text, no brake-glow sprites.
export function buildCar(colorHex, opts = {}) {
  const plain = !!opts.plain;
  const color = new THREE.Color(colorHex);
  const root = new THREE.Group(); root.name = 'car';
  root.rotation.order = 'YZX';
  const body = new THREE.Group(); body.name = 'body';
  const PIV = 0.45;                               // body roll/pitch pivot height
  body.position.y = PIV;
  const bodyInner = new THREE.Group(); bodyInner.position.y = -PIV; body.add(bodyInner);
  root.add(body);

  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.1, roughness: 0.34, clearcoat: 1.0,
    clearcoatRoughness: 0.06, envMapIntensity: 1.0 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x07090c, metalness: 0.0, roughness: 0.06, clearcoat: 1.0,
    clearcoatRoughness: 0.03, envMapIntensity: 1.3, side: THREE.DoubleSide });
  const trim = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, metalness: 0.2, roughness: 0.55 });
  const under = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd0d4d8, metalness: 0.9, roughness: 0.25 });

  // ---- body shell (smooth painted loft) + underside / wheel wells
  const extra = [];
  for (const ua of [U_FRONT_AXLE, U_REAR_AXLE]) for (let d = -0.372; d <= 0.3721; d += 0.0186) extra.push(ua + d);
  const st = stationsBetween(0, E39.L, 0.04, extra);
  const shell = loftGeometry(st, shellRing);
  const sm = shell.m; const idx = [];
  for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < sm - 1; j++) idx.push(...quadIndex(i, j, sm, false));
  shell.g.setIndex(idx);
  shell.g.computeVertexNormals();
  const shellMesh = new THREE.Mesh(shell.g, paint); shellMesh.castShadow = true; shellMesh.receiveShadow = true;
  bodyInner.add(shellMesh);

  const ud = loftGeometry(st, underRing);
  const uidx = [];
  for (let i = 0; i < st.length - 1; i++) for (let j = 0; j < ud.m - 1; j++) uidx.push(...quadIndex(i, j, ud.m, false));
  ud.g.setIndex(uidx); ud.g.computeVertexNormals();
  const underMesh = new THREE.Mesh(ud.g, under); underMesh.castShadow = true; bodyInner.add(underMesh);

  // caps (flat front fascia / rear panel): shell ring + underside ring closed into one polygon
  for (const [i, sgn] of [[0, 1], [st.length - 1, -1]]) {
    const u = st[i];
    const ring = shell.rings[i].concat(underRing(u).slice(1, -1).reverse());
    const shp = new THREE.Shape(ring.map(([z, y]) => new THREE.Vector2(z, y)));
    const sp = new THREE.ShapeGeometry(shp, 1);
    const q = sp.attributes.position;
    const pos2 = new Float32Array(q.count * 3);
    for (let k = 0; k < q.count; k++) { pos2[3 * k] = xOf(u); pos2[3 * k + 1] = q.getY(k); pos2[3 * k + 2] = q.getX(k); }
    sp.setAttribute('position', new THREE.BufferAttribute(pos2, 3));
    sp.computeVertexNormals();
    if (sp.attributes.normal.getX(0) * sgn < 0) {       // make the cap face outwards
      const ix = sp.index.array;
      for (let k = 0; k < ix.length; k += 3) { const t = ix[k + 1]; ix[k + 1] = ix[k + 2]; ix[k + 2] = t; }
      sp.computeVertexNormals();
    }
    const cap = new THREE.Mesh(sp, paint); cap.castShadow = true; bodyInner.add(cap);
  }

  // ---- greenhouse: glass + roof/pillars (painted) + B-pillar trim
  const cst = stationsBetween(U_WS0 - 0.02, U_RW1 + 0.02, 0.03, [1.68, 2.93, 3.02, 3.58, U_ROOF0, U_ROOF1]);
  const cab = loftGeometry(cst, cabinRing);
  const cm = cab.m; const half = (cm - 1) / 2;
  const gIdx = [], pIdx = [], tIdx = [];
  for (let i = 0; i < cst.length - 1; i++) {
    const um = (cst[i] + cst[i + 1]) / 2;
    for (let j = 0; j < cm - 1; j++) {
      const jj = j < half ? j : cm - 2 - j;          // distance (in segments) from the lower edge, mirrored
      let cls = jj < 4 ? 'side' : (jj < 4 + CAB_CORNER ? 'corner' : 'top');
      let target;
      if (cls === 'top') target = (um < U_ROOF0 || um > U_ROOF1) ? gIdx : pIdx;
      else if (cls === 'corner') target = (um < U_ROOF0 - 0.02 && jj < 6) ? gIdx : pIdx;
      else {
        if (um < 1.68) target = pIdx;
        else if (um < 2.93) target = gIdx;
        else if (um < 3.02) target = tIdx;
        else if (um < 3.58) target = gIdx;
        else target = pIdx;
      }
      target.push(...quadIndex(i, j, cm, false));
    }
  }
  cab.g.computeVertexNormals();
  for (const [ix, mat] of [[gIdx, glass], [pIdx, paint], [tIdx, trim]]) {
    const g = cab.g.clone(); g.setIndex(ix); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mat); mesh.castShadow = true; mesh.receiveShadow = mat !== glass; bodyInner.add(mesh);
  }

  // ---- details: grille, headlights, intake, tail lights, plate, mirrors, third brake light
  const fx = E39.L / 2 + 0.004, rx = -E39.L / 2 - 0.004;
  const addPlate = (w, h, r, mat, x, y, z, faceFront = true) => {
    const m = plateMesh(w, h, r, mat); m.position.set(x, y, z); m.rotation.y = faceFront ? Math.PI / 2 : -Math.PI / 2; bodyInner.add(m); return m;
  };
  const headMat = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, metalness: 0.3, roughness: 0.15, emissive: 0x8899aa, emissiveIntensity: 0.25 });
  for (const s of [-1, 1]) {
    addPlate(0.36, 0.115, 0.03, trim, fx, 0.632, s * 0.53);
    const hl1 = addPlate(0.145, 0.095, 0.045, headMat, fx + 0.002, 0.632, s * 0.44);
    const hl2 = addPlate(0.145, 0.095, 0.045, headMat, fx + 0.002, 0.632, s * 0.615);
    addPlate(0.165, 0.125, 0.05, chrome, fx, 0.63, s * 0.105);
    addPlate(0.14, 0.10, 0.04, trim, fx + 0.002, 0.63, s * 0.105);
    addPlate(0.10, 0.06, 0.03, headMat, fx, 0.335, s * 0.63);   // fog lights
  }
  addPlate(0.78, 0.13, 0.05, trim, fx, 0.34, 0);
  addPlate(0.52, 0.11, 0.01, new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.6 }), fx, 0.47, 0);
  const tailOff = new THREE.MeshStandardMaterial({ color: 0x7a0a0a, metalness: 0.2, roughness: 0.25, emissive: 0xff1010, emissiveIntensity: 0.15 });
  const tailLights = [];
  for (const s of [-1, 1]) {
    tailLights.push(addPlate(0.40, 0.15, 0.03, tailOff, rx, 0.865, s * 0.585, false));
    addPlate(0.13, 0.15, 0.02, new THREE.MeshStandardMaterial({ color: 0xbfc3c8, roughness: 0.3, metalness: 0.4 }), rx - 0.001, 0.865, s * 0.31, false);
  }
  if (!plain) {
  const plateR = new THREE.MeshStandardMaterial({ map: canvasTex(256, 64, (g, w, h) => { g.fillStyle = '#f2f2ee'; g.fillRect(0, 0, w, h); g.strokeStyle = '#222'; g.lineWidth = 4; g.strokeRect(3, 3, w - 6, h - 6); g.fillStyle = '#111'; g.font = 'bold 44px "Helvetica Neue", Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('JPL 69', w / 2, h / 2 + 2); }), roughness: 0.6 });
  addPlate(0.52, 0.12, 0.01, plateR, rx, 0.60, 0, false);
  }
  addPlate(1.30, 0.10, 0.03, trim, rx, 0.40, 0, false);
  // third brake light at the base of the rear window
  const third = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.035, 0.30), tailOff);
  third.position.set(xOf(U_RW1 - 0.08), glassTop(U_RW1 - 0.08) + 0.01, 0); bodyInner.add(third); tailLights.push(third);
  // mirrors
  for (const s of [-1, 1]) {
    const mg = new THREE.BoxGeometry(0.12, 0.10, 0.17, 1, 1, 1);
    const mm = new THREE.Mesh(mg, paint); mm.position.set(xOf(1.78), interp(TOP, 1.78) + 0.09, s * 0.95); mm.castShadow = true; bodyInner.add(mm);
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.12), trim); stalk.position.set(xOf(1.74), interp(TOP, 1.74) + 0.04, s * 0.86); bodyInner.add(stalk);
  }
  // body-side rub strips (doors, between the wheel arches) and bumper strips
  const rub = new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.6, metalness: 0.1 });
  for (const s of [-1, 1]) {
    const len = (U_REAR_AXLE - 0.42) - (U_FRONT_AXLE + 0.42);
    const st = new THREE.Mesh(new THREE.BoxGeometry(len, 0.045, 0.012), rub);
    st.position.set(xOf((U_REAR_AXLE + U_FRONT_AXLE) / 2), 0.47, s * (0.9 - 0.02 * ((0.47 - 0.26) / 0.61)));
    st.rotation.x = -s * Math.atan2(0.02, 0.61); bodyInner.add(st);
  }
  // door handles + door shut lines (thin dark strips on the sides)
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 });
  for (const s of [-1, 1]) {
    for (const u of [1.62, 2.97, 3.98]) {
      const y0 = sideBottom(u) + 0.04, y1 = interp(TOP, u) - 0.03;
      const ln = new THREE.Mesh(new THREE.PlaneGeometry(0.008, y1 - y0), lineMat);
      ln.position.set(xOf(u), (y0 + y1) / 2, s * (interp(HW, u) - 0.01 + 0.004)); ln.rotation.set(-s * Math.atan2(0.02, y1 - y0), s > 0 ? 0 : Math.PI, 0); bodyInner.add(ln);
    }
    for (const u of [2.55, 3.55]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.025, 0.02), chrome);
      h.position.set(xOf(u), 0.84, s * (0.9 - 0.016)); bodyInner.add(h);
    }
  }

  // ---- number 69: both doors + roof
  if (!plain) {
  const numMat = new THREE.MeshStandardMaterial({ map: numberTexture('69'), transparent: true, roughness: 0.5,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  for (const s of [-1, 1]) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(0.50, 0.50), numMat);
    const u = 2.95, y = 0.57;
    // side surface z at this height (tumblehome is ~linear from the lower rounding to the shoulder)
    d.position.set(xOf(u), y, s * (0.9 - 0.02 * ((y - 0.26) / (0.87 - 0.26)) + 0.005));
    d.rotation.set(-s * Math.atan2(0.02, 0.61), s > 0 ? 0 : Math.PI, 0); bodyInner.add(d);
  }
  const roofN = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.72), numMat);
  roofN.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);     // lies flat, digits' up = car forward
  roofN.position.set(xOf((U_ROOF0 + U_ROOF1) / 2), ROOF_Y + CROWN_ROOF + 0.004, 0); bodyInner.add(roofN);
  }

  // ---- wheels
  const tyreProfile = [[0.226, -0.118], [0.262, -0.128], [0.292, -0.1325], [0.312, -0.124], [0.3205, -0.10], [0.3215, -0.06],
    [0.3215, 0.06], [0.3205, 0.10], [0.312, 0.124], [0.292, 0.1325], [0.262, 0.128], [0.226, 0.118]].map(([r, y]) => new THREE.Vector2(r, y));
  const tyreG = new THREE.LatheGeometry(tyreProfile, 40); tyreG.rotateX(Math.PI / 2);
  const rubber = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.88, metalness: 0 });
  const rimMat = new THREE.MeshStandardMaterial({ map: rimTexture(), metalness: 0.55, roughness: 0.38 });
  const rimG = new THREE.CircleGeometry(0.229, 40);
  const innerG = new THREE.CircleGeometry(0.229, 24);
  const caliperMat = new THREE.MeshStandardMaterial({ color: 0x9a1b1b, roughness: 0.5, metalness: 0.2 });
  const wheels = [];
  for (const [u, tr, front] of [[U_FRONT_AXLE, E39.TF, true], [U_REAR_AXLE, E39.TR, false]]) {
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group(); pivot.position.set(xOf(u), R_TYRE, s * tr / 2);
      const steer = new THREE.Group(); pivot.add(steer);
      const spin = new THREE.Group(); steer.add(spin);
      const tyre = new THREE.Mesh(tyreG, rubber); tyre.castShadow = true; spin.add(tyre);
      const rim = new THREE.Mesh(rimG, rimMat); rim.position.z = s * 0.108; if (s < 0) rim.rotation.y = Math.PI; spin.add(rim);
      const inner = new THREE.Mesh(innerG, under); inner.position.z = -s * 0.05; spin.add(inner);
      const cal = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.16, 0.05), caliperMat); cal.position.set(-0.13, 0.08, s * 0.07); steer.add(cal);
      root.add(pivot);
      wheels.push({ pivot, steer, spin, front, side: s });
    }
  }

  // ---- contact shadow (soft dark footprint on the road)
  const cs = new THREE.Mesh(new THREE.PlaneGeometry(E39.L + 0.7, E39.W + 0.6),
    new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, opacity: 0.62, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  cs.rotation.x = -Math.PI / 2; cs.position.y = 0.02; cs.renderOrder = 3; root.add(cs);

  // ---- brake glow sprites
  const glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: 0xff2a1a, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending });
  const glows = [];
  if (!plain) for (const [x, y, z, s] of [[rx - 0.05, 0.865, -0.585, 0.95], [rx - 0.05, 0.865, 0.585, 0.95], [xOf(U_RW1 - 0.08) - 0.05, glassTop(U_RW1 - 0.08) + 0.01, 0, 0.6]]) {
    const sp = new THREE.Sprite(glowMat); sp.position.set(x, y, z); sp.scale.set(s, s * 0.7, 1); bodyInner.add(sp); glows.push(sp);
  }

  const car = { root, body, wheels, tailLights, tailOff, glowMat, paint, colorHex, contactShadow: cs, glass, trim };
  car.setPose = (p) => setPose(car, p);
  if (opts.template) return car;                 // cloneCar() source: no ghost pre-pass meshes, never drawn itself
  prepareGhost(car, cs);
  car.setGhost = (alpha, rank = 0) => setGhost(car, alpha, rank);
  return car;
}

// Shared-geometry copy of a template car (buildCar(color, { plain: true, template: true })): the traffic ghosts of
// ?traffic_scope=lap (up to ~100 cars) share one template per tint - geometry and textures are shared, materials are
// cloned per car (each car has its own see-through alpha, glass shade and contact-shadow opacity).
export function cloneCar(tpl) {
  const root = tpl.root.clone(true);
  const a = [], b = [];
  tpl.root.traverse(o => a.push(o)); root.traverse(o => b.push(o));
  const node = new Map(a.map((o, i) => [o, b[i]]));
  const mats = new Map();
  root.traverse(o => {
    if (!o.material) return;
    if (!mats.has(o.material)) mats.set(o.material, o.material.clone());
    o.material = mats.get(o.material);
  });
  const M = m => mats.get(m) || m.clone();
  const car = { root, body: node.get(tpl.body),
    wheels: tpl.wheels.map(w => ({ pivot: node.get(w.pivot), steer: node.get(w.steer), spin: node.get(w.spin), front: w.front, side: w.side })),
    tailLights: tpl.tailLights.map(o => node.get(o)), tailOff: M(tpl.tailOff), glowMat: M(tpl.glowMat), paint: M(tpl.paint),
    colorHex: tpl.colorHex, contactShadow: node.get(tpl.contactShadow), glass: M(tpl.glass), trim: M(tpl.trim) };
  car.setPose = (p) => setPose(car, p);
  prepareGhost(car, car.contactShadow);
  car.setGhost = (alpha, rank = 0) => setGhost(car, alpha, rank);
  return car;
}

// ---------------------------------------------------------------------------------------------- asset car (v6)
// ?car=e39_simple (record3d.py --car e39_simple; the v6 default): our two cars drawn with the team's simplified E39
// race-car model, car/E39_race_car_simple.glb (made in the aero work), instead of the procedural body.
// Asset frame (glTF): metres, +Y up, front = +Z, left = +X, origin on the ground mid-wheelbase; nodes Body, Mirrors,
// Wing, Mascot, Roof_mast, Wheel_FL/FR/RL/RR (hub centres); root extras: wheel_radius_m, wheelbase_m, tracks.
// Into the car frame above (+X forward, +Y up, +Z right, origin = body centre): turn +90 deg about Y, then move the
// mid-wheelbase to where the procedural car has it (+0.1125 m), so the footprint (and E39.L / E39.W used by traffic.js)
// stays the same.  One colour (the lap's) for the bodywork; black mast, rubber tyres with the procedural rim disc (so the
// wheels visibly turn); the procedural tail lights / brake glow placed on the asset's rear face; no decals.
export const CAR_ASSET = { name: 'e39_simple', path: '/car/E39_race_car_simple.glb' };   // path below BASE
const ASSET_MID_WB_X = xOf(U_FRONT_AXLE + E39.WB / 2);      // procedural mid-wheelbase, = +0.1125 m
const ASSET_PARTS = { Body: 'paint', Mirrors: 'paint', Wing: 'paint', Mascot: 'paint', Roof_mast: 'trim' };
const ASSET_WHEELS = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'];

export async function loadCarAsset(url) {
  const g = await new GLTFLoader().loadAsync(url);
  g.scene.updateMatrixWorld(true);
  const parts = {};
  g.scene.traverse(o => { if (o.isMesh) parts[o.name] = o; });
  const missing = ['Body', ...ASSET_WHEELS].filter(n => !parts[n]);
  if (missing.length) throw new Error('car asset ' + url + ': missing ' + missing.join(', '));
  let extras = {};
  g.scene.traverse(o => { if (o.userData && o.userData.wheel_radius_m) extras = o.userData; });
  const toCar = new THREE.Matrix4().makeTranslation(ASSET_MID_WB_X, 0, 0).multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2));
  const geo = {}, hubs = {};
  for (const [n, o] of Object.entries(parts)) {
    if (ASSET_WHEELS.includes(n)) {           // wheel: geometry about its hub (rotation only), hub position separately
      const hub = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(toCar);
      const rot = new THREE.Matrix4().extractRotation(new THREE.Matrix4().multiplyMatrices(toCar, o.matrixWorld));
      geo[n] = o.geometry.clone().applyMatrix4(rot); hubs[n] = hub;
    } else geo[n] = o.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toCar, o.matrixWorld));
    geo[n].computeBoundingBox(); geo[n].computeBoundingSphere();
  }
  const rTyre = +extras.wheel_radius_m || Math.max(...ASSET_WHEELS.map(n => geo[n].boundingBox.max.y));
  return { url, geo, hubs, rTyre, extras, partNames: Object.keys(parts) };
}

export function buildCarFromAsset(colorHex, asset) {
  const color = new THREE.Color(colorHex);
  const root = new THREE.Group(); root.name = 'car';
  root.rotation.order = 'YZX';
  const body = new THREE.Group(); body.name = 'body';
  const PIV = 0.45;
  body.position.y = PIV;
  const bodyInner = new THREE.Group(); bodyInner.position.y = -PIV; body.add(bodyInner);
  root.add(body);
  const mats = {
    paint: new THREE.MeshPhysicalMaterial({ color, metalness: 0.1, roughness: 0.34, clearcoat: 1.0, clearcoatRoughness: 0.06,
      envMapIntensity: 1.0, side: THREE.DoubleSide }),      // the asset's own material is double-sided
    trim: new THREE.MeshStandardMaterial({ color: 0x0c0d0f, metalness: 0.2, roughness: 0.55, side: THREE.DoubleSide }),
  };
  for (const [n, g] of Object.entries(asset.geo)) {
    if (ASSET_WHEELS.includes(n)) continue;
    const m = new THREE.Mesh(g, mats[ASSET_PARTS[n] || 'paint']); m.name = n; m.castShadow = true; m.receiveShadow = true;
    bodyInner.add(m);
  }
  // tail lights + brake glow on the asset's rear face (ray from behind at the procedural lamp height / spread)
  const tailOff = new THREE.MeshStandardMaterial({ color: 0x7a0a0a, metalness: 0.2, roughness: 0.25, emissive: 0xff1010, emissiveIntensity: 0.15 });
  const glowMat = new THREE.SpriteMaterial({ map: glowTexture(), color: 0xff2a1a, transparent: true, opacity: 0,
    depthWrite: false, blending: THREE.AdditiveBlending });
  const tailLights = [], glows = [];
  const probe = new THREE.Mesh(asset.geo.Body, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster();
  const rearX = asset.geo.Body.boundingBox.min.x;
  for (const s of [-1, 1]) {
    ray.set(new THREE.Vector3(rearX - 2, 0.85, s * 0.585), new THREE.Vector3(1, 0, 0));
    const hit = ray.intersectObject(probe, false)[0];
    const p = hit ? hit.point : new THREE.Vector3(rearX, 0.85, s * 0.585);
    const nrm = hit && hit.face ? hit.face.normal.clone() : new THREE.Vector3(-1, 0, 0);
    if (nrm.x > 0) nrm.negate();                               // face away from the car (rear)
    const lamp = plateMesh(0.36, 0.13, 0.03, tailOff);
    lamp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), nrm);
    lamp.position.copy(p).addScaledVector(nrm, 0.006); bodyInner.add(lamp); tailLights.push(lamp);
    const sp = new THREE.Sprite(glowMat); sp.position.copy(p).addScaledVector(nrm, 0.05); sp.scale.set(0.95, 0.95 * 0.7, 1);
    bodyInner.add(sp); glows.push(sp);
  }
  // wheels: asset tyre + the procedural rim disc (spokes show the wheel turning), same pivot / steer / spin groups
  const rubber = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.88, metalness: 0, side: THREE.DoubleSide });
  const rimMat = new THREE.MeshStandardMaterial({ map: rimTexture(), metalness: 0.55, roughness: 0.38 });
  const under = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  const rimR = 0.94 * Math.min(...ASSET_WHEELS.map(n => {      // just inside the tyre's inner lip
    const pa = asset.geo[n].attributes.position; let r = Infinity;
    for (let i = 0; i < pa.count; i++) r = Math.min(r, Math.hypot(pa.getX(i), pa.getY(i)));
    return r; }));
  const rimG = new THREE.CircleGeometry(rimR, 40), innerG = new THREE.CircleGeometry(rimR, 24);
  const wheels = [];
  for (const n of ASSET_WHEELS) {
    const hub = asset.hubs[n], s = Math.sign(hub.z) || 1, front = hub.x > 0;
    const halfW = Math.max(Math.abs(asset.geo[n].boundingBox.min.z), Math.abs(asset.geo[n].boundingBox.max.z));
    const pivot = new THREE.Group(); pivot.position.copy(hub); pivot.name = n;
    const steer = new THREE.Group(); pivot.add(steer);
    const spin = new THREE.Group(); steer.add(spin);
    const tyre = new THREE.Mesh(asset.geo[n], rubber); tyre.castShadow = true; spin.add(tyre);
    const rim = new THREE.Mesh(rimG, rimMat); rim.position.z = s * (halfW - 0.03); if (s < 0) rim.rotation.y = Math.PI; spin.add(rim);
    const inner = new THREE.Mesh(innerG, under); inner.position.z = -s * (halfW - 0.03); spin.add(inner);
    root.add(pivot);
    wheels.push({ pivot, steer, spin, front, side: s });
  }
  const cs = new THREE.Mesh(new THREE.PlaneGeometry(E39.L + 0.7, E39.W + 0.6),
    new THREE.MeshBasicMaterial({ map: contactShadowTexture(), transparent: true, opacity: 0.62, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
  cs.rotation.x = -Math.PI / 2; cs.position.y = 0.02; cs.renderOrder = 3; root.add(cs);
  const car = { root, body, wheels, tailLights, tailOff, glowMat, paint: mats.paint, colorHex, contactShadow: cs,
    glass: null, trim: mats.trim, rTyre: asset.rTyre, model: CAR_ASSET.name };
  car.setPose = (p) => setPose(car, p);
  prepareGhost(car, cs);
  car.setGhost = (alpha, rank = 0) => setGhost(car, alpha, rank);
  return car;
}

// ---------------------------------------------------------------------------------------------- see-through ghost
// When the two ghosts overlap, both cars are drawn see-through so neither hides the other.  Each car is drawn as a
// whole: a depth-only pre-pass of its own surfaces, then its colour blended over at `alpha` with depth test equal-or-
// nearer, so only its front-most surface shows (no wheels / underbody / interior through the paint).  The car farther
// from the camera is drawn first (rank 0); its pre-pass is pushed back a hair (polygon offset) so where the two bodies
// coincide the nearer car wins cleanly instead of z-fighting.  alpha >= 0.999 restores the normal opaque materials.
function prepareGhost(car, contactShadow) {
  const meshes = [];
  car.root.traverse(o => { if (o.isMesh && o !== contactShadow) meshes.push(o); });
  const pre = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, transparent: true, side: THREE.DoubleSide });
  const mats = new Map();
  const items = [];
  for (const m of meshes) {
    const mat = m.material;
    if (!mats.has(mat)) mats.set(mat, { transparent: mat.transparent, opacity: mat.opacity, depthWrite: mat.depthWrite });
    let p = null;
    if (!mat.transparent) { p = new THREE.Mesh(m.geometry, pre); p.visible = false; p.castShadow = false; p.receiveShadow = false; m.add(p); }
    items.push({ mesh: m, pre: p, decal: mat.transparent, baseOrder: m.renderOrder });
  }
  const sprites = []; car.root.traverse(o => { if (o.isSprite) sprites.push({ o, baseOrder: o.renderOrder }); });
  car.ghost = { pre, mats, items, sprites, alpha: 1, rank: -1 };
}

function setGhost(car, alpha, rank = 0) {
  const G = car.ghost;
  const on = alpha < 0.999;
  if (!on && G.alpha >= 0.999) return;
  const base = 100 + 10 * rank;
  for (const [mat, b] of G.mats) {
    const tr = on ? true : b.transparent;
    if (mat.transparent !== tr) { mat.transparent = tr; mat.needsUpdate = true; }
    mat.opacity = b.opacity * (on ? alpha : 1);
    mat.depthWrite = on ? false : b.depthWrite;
  }
  for (const it of G.items) {
    if (it.pre) { it.pre.visible = on; it.pre.renderOrder = base; }
    it.mesh.renderOrder = on ? base + (it.decal ? 2 : 1) : it.baseOrder;
  }
  for (const sp of G.sprites) sp.o.renderOrder = on ? base + 3 : sp.baseOrder;
  // rank 0 (drawn first, farther from the camera): pre-pass pushed back so coplanar surfaces of the nearer car win
  G.pre.polygonOffset = on && rank === 0; G.pre.polygonOffsetFactor = 1; G.pre.polygonOffsetUnits = 4;
  G.alpha = on ? alpha : 1; G.rank = rank;
}

// brake pressure below 4 % of full scale is sensor noise with the pedal released (sensor idles ~377 psi): shown as 0
export const BRAKE_DEADBAND = 0.04;
export function brakeShown(b) { b = b || 0; return b < BRAKE_DEADBAND ? 0 : b; }

// p: {x, y (local north), road_y, heading_rad, pitch_deg, roll_deg, dist, road_wheel_deg, brake_on, brake_norm,
//     ax_long_g, ay_lat_g}
const D2R = Math.PI / 180;
export function setPose(car, p) {
  const r = car.root;
  r.position.set(p.x, p.road_y, -p.y);
  r.rotation.set(-(p.roll_deg || 0) * D2R, p.heading_rad, (p.pitch_deg || 0) * D2R, 'YZX');
  // body: 1.0 deg/g pitch (nose down when braking), 1.5 deg/g roll (outwards in a turn); small on purpose
  const ax = Math.max(-1.6, Math.min(1.3, p.ax_long_g || 0)), ay = Math.max(-1.5, Math.min(1.5, p.ay_lat_g || 0));
  car.body.rotation.set(1.5 * ay * D2R, 0, 1.0 * ax * D2R);   // roll about +X: ay > 0 (left turn) -> right side down
  const spin = -(p.dist || 0) / (car.rTyre || R_TYRE);   // rTyre: asset car (buildCarFromAsset) only
  const steer = -(p.road_wheel_deg || 0) * D2R;
  for (const w of car.wheels) { w.spin.rotation.z = spin; w.steer.rotation.y = w.front ? steer : 0; }
  const on = p.brake_on > 0.5 || brakeShown(p.brake_norm) > 0.06;
  car.tailOff.emissiveIntensity = on ? 3.2 : 0.15;
  car.tailOff.color.setHex(on ? 0xff2a2a : 0x7a0a0a);
  car.glowMat.opacity = on ? 0.85 : 0;
}
