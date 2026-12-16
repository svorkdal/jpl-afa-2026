// Scene: renderer, sky, sun + shadows that follow the cars, fog, AC track GLBs + NAIP ground, driven-line ribbons,
// finish-line markers (light curtain, ruler with the gap and its uncertainty range).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// late-afternoon sun from the south-west (azimuth from grid north, elevation); real sun at 16:06 on 6 Dec was
// ~232 deg / ~10 deg - raised a little so the shadows stay readable.
export const SUN = { az: 236, el: 21 };
export const COLORS = { horizon: 0xd3dfea, zenith: 0x3d78c8, fog: 0xc9d6e2, sunTint: 0xffe3c0 };

export function sunDir() {
  const a = SUN.az * Math.PI / 180, e = SUN.el * Math.PI / 180;
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize();
}

function skyMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(COLORS.zenith) }, uHorizon: { value: new THREE.Color(COLORS.horizon) },
      uGround: { value: new THREE.Color(0xa9b4ba) }, uSun: { value: sunDir() }, uSunCol: { value: new THREE.Color(0xfff0d8) },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0);
      gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }`,
    fragmentShader: `uniform vec3 uZenith, uHorizon, uGround, uSun, uSunCol; varying vec3 vDir;
      void main(){ vec3 d = normalize(vDir); float h = d.y;
        vec3 c = mix(uHorizon, uZenith, pow(clamp(h,0.0,1.0), 0.55));
        c = mix(c, uGround, smoothstep(0.0, -0.08, h));
        float s = max(dot(d, normalize(uSun)), 0.0);
        c += uSunCol * (pow(s, 900.0) * 3.0 + pow(s, 12.0) * 0.22 + pow(s, 3.0) * 0.06) * smoothstep(-0.05, 0.05, h);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// tree cards: keep the vertex normal (world up) on back faces too, instead of DoubleSide's flip
function upNormalPatch(sh) {
  sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
}

export class World {
  constructor(canvas, { width, height, pixelRatio = 1, record = false }) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: record, powerPreference: 'high-performance' });
    r.setPixelRatio(pixelRatio);
    r.setSize(width, height, false);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.toneMappingExposure = 0.92;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    this.renderer = r;
    const s = new THREE.Scene();
    this.scene = s;
    s.fog = new THREE.Fog(COLORS.fog, 700, 7000);
    s.background = new THREE.Color(COLORS.horizon);
    const sky = new THREE.Mesh(new THREE.SphereGeometry(8000, 48, 24), skyMaterial());
    sky.renderOrder = -10; sky.frustumCulled = false; s.add(sky); this.sky = sky;
    // lights
    const hemi = new THREE.HemisphereLight(0xcfe2ff, 0x5f5a44, 1.05); s.add(hemi); this.hemi = hemi;
    const sun = new THREE.DirectionalLight(COLORS.sunTint, 3.1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 3;
    const sc = sun.shadow.camera; sc.near = 1; sc.far = 900; sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45;
    s.add(sun); s.add(sun.target); this.sun = sun;
    // environment for car paint / glass reflections (sky gradient only)
    const pm = new THREE.PMREMGenerator(r);
    const envScene = new THREE.Scene();
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMaterial()); envScene.add(envSky);
    const groundDisc = new THREE.Mesh(new THREE.CircleGeometry(95, 32), new THREE.MeshBasicMaterial({ color: 0x6b6f62 }));
    groundDisc.rotation.x = -Math.PI / 2; groundDisc.position.y = -2; envScene.add(groundDisc);
    this.envMap = pm.fromScene(envScene, 0.02).texture;
    this.layers = {};
    this.cars = [];
  }

  setSize(w, h, pr = 1) { this.renderer.setPixelRatio(pr); this.renderer.setSize(w, h, false); }

  // dir: 'scene' (private) or 'scene_clean' (sponsor artwork removed, tools/clean_scene.py; viewer ?clean=1)
  async loadTrack(base, onProgress = () => {}, dir = 'scene') {
    const man = await (await fetch(base + '/track/' + dir + '/manifest.json', { cache: 'no-store' })).json();
    const loader = new GLTFLoader();
    const cast = new Set(['walls', 'buildings', 'trees', 'other']);
    let done = 0; const log = []; const upDone = new Set();
    await Promise.all(man.files.map(async f => {
      const cat = f.replace('.glb', '').replace('track_', '');
      try {
        const g = await loader.loadAsync(base + '/track/' + dir + '/' + f);
        g.scene.traverse(o => {
          if (!o.isMesh) return;
          const m = o.material; const ex = m.userData || {};
          if (ex.polygon_offset) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
          if (m.transparent) { m.depthWrite = false; o.renderOrder = 2; }
          if (m.map) m.map.anisotropy = 8;
          o.castShadow = cast.has(cat);
          o.receiveShadow = cat !== 'ground_naip';
          if (cat === 'trees') {
            m.side = THREE.DoubleSide;
            // Tree cards are lit like AC's ksTree: one up normal for the whole card.  track_trees.glb stores (0, -1, 0)
            // on every vertex (one buffer shared by all tree materials), and DoubleSide flips the normal of back faces
            // only, so whichever way the stored normal points, every card seen from its other side came out unlit
            // black (overhead shot at ~45 s).  Normals -> up, and both faces keep it (upNormalPatch).
            const nrm = o.geometry.attributes.normal;
            if (nrm && !upDone.has(nrm.array)) { upDone.add(nrm.array); for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, 0, 1, 0); nrm.needsUpdate = true; }
            m.userData.upNormal = true; m.onBeforeCompile = upNormalPatch; m.customProgramCacheKey = () => 'treeup';
          }
          if (cat === 'ground_naip') { o.renderOrder = -1; }
        });
        g.scene.name = cat;
        this.scene.add(g.scene);
        this.layers[cat] = g.scene;
        log.push(f + ' ok');
      } catch (e) { log.push(f + ' FAILED ' + e); }
      onProgress(++done / man.files.length, f);
    }));
    this.manifest = man;
    try { this.buildSkirt(); } catch (e) { log.push('skirt FAILED ' + e); }
    try { log.push(this.buildOverheadFade()); } catch (e) { log.push('overhead fade FAILED ' + e); }
    return log;
  }

  // Overhead occluders (the GoPro gantry before T2, bridges, banners and tree canopies over the track): the AC meshes
  // are merged per material over the whole circuit, so they cannot be picked out per mesh.  Instead a road-height grid
  // (1 m cells, rasterised from the AC road mesh, eroded by one cell so edge fences do not count) is sampled in the
  // fragment shader of the walls / other / buildings / trees materials: a fragment more than OV_CLEAR m above the road
  // directly below it is "overhead", and overhead fragments are dissolved (ordered dither) when they are closer to the
  // camera than the cars, so the drone never flies through a truss or a banner.  setOverheadFade() drives it per frame.
  buildOverheadFade() {
    const road = this.layers.road; if (!road) return 'overhead fade: no road layer';
    road.updateMatrixWorld(true);
    const meshes = []; road.traverse(o => { if (o.isMesh) meshes.push(o); });
    const v = new THREE.Vector3();
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const m of meshes) {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); }
    }
    const C = 1.0; x0 -= 2; z0 -= 2;
    const nx = Math.ceil((x1 + 2 - x0) / C), nz = Math.ceil((z1 + 2 - z0) / C);
    const NONE = -1e4, h = new Float32Array(nx * nz).fill(NONE);
    const A = new THREE.Vector3(), B = new THREE.Vector3(), Cc = new THREE.Vector3();
    let ntri = 0;
    for (const m of meshes) {
      const p = m.geometry.attributes.position, ix = m.geometry.index;
      const nt = ix ? ix.count / 3 : p.count / 3;
      for (let t = 0; t < nt; t++) {
        const ia = ix ? ix.getX(3 * t) : 3 * t, ib = ix ? ix.getX(3 * t + 1) : 3 * t + 1, ic = ix ? ix.getX(3 * t + 2) : 3 * t + 2;
        A.fromBufferAttribute(p, ia).applyMatrix4(m.matrixWorld); B.fromBufferAttribute(p, ib).applyMatrix4(m.matrixWorld); Cc.fromBufferAttribute(p, ic).applyMatrix4(m.matrixWorld);
        const den = (B.z - Cc.z) * (A.x - Cc.x) + (Cc.x - B.x) * (A.z - Cc.z);
        if (Math.abs(den) < 1e-9) continue;
        ntri++;
        const i0 = Math.max(0, Math.floor((Math.min(A.x, B.x, Cc.x) - x0) / C)), i1 = Math.min(nx - 1, Math.floor((Math.max(A.x, B.x, Cc.x) - x0) / C));
        const j0 = Math.max(0, Math.floor((Math.min(A.z, B.z, Cc.z) - z0) / C)), j1 = Math.min(nz - 1, Math.floor((Math.max(A.z, B.z, Cc.z) - z0) / C));
        for (let j = j0; j <= j1; j++) {
          const pz = z0 + (j + 0.5) * C;
          for (let i = i0; i <= i1; i++) {
            const px = x0 + (i + 0.5) * C;
            const l1 = ((B.z - Cc.z) * (px - Cc.x) + (Cc.x - B.x) * (pz - Cc.z)) / den;
            const l2 = ((Cc.z - A.z) * (px - Cc.x) + (A.x - Cc.x) * (pz - Cc.z)) / den;
            const l3 = 1 - l1 - l2;
            if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
            const y = l1 * A.y + l2 * B.y + l3 * Cc.y;
            const k = j * nx + i; if (y > h[k]) h[k] = y;
          }
        }
      }
    }
    // erode one cell: a cell counts only if its 4 neighbours are road too (edge walls / fences stay untouched)
    const e = new Float32Array(nx * nz).fill(NONE);
    let nroad = 0;
    for (let j = 1; j < nz - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      if (h[k] > NONE && h[k - 1] > NONE && h[k + 1] > NONE && h[k - nx] > NONE && h[k + nx] > NONE) { e[k] = h[k]; nroad++; }
    }
    // Overhead structures reach past the road: the T1-T2 footbridge runs ~35 m on over the run-off on both sides, and
    // its banners there stayed solid while the part over the road dissolved, so the drone flew into a plain black
    // banner (clean scene, video ~17.3 s).  Second channel = the structure's own footprint: the patched geometry is
    // rasterised into 1 m height bins per cell; from each road cell with overhead geometry (clear space between the
    // road and its lowest part) a flood follows cells holding geometry at that level with >= 1 m clear below it (the
    // rest of the deck, truss and banners), up to 60 m out; cells holding it at that level but no gap (pillars,
    // abutments) get the level too, up to 3 cells deep, so no deck piece is left floating over a pillar.  Fragments at
    // or above that level there dissolve like the overhead ones (pillars, tyre walls, fences below it stay).
    // But a pillar reaches up to the deck, so its top (above that level) dissolved with it and the pillar beside the
    // drone looked cut off, with a stair-step notch from the 1 m cells (video ~17.1-17.5 s).  So the footprint channel
    // only dissolves pieces that hang clear of the ground: per vertex, aOvMin = the lowest point of the piece it
    // belongs to (overheadBase); a piece reaching more than 1.5 m below the level (pillar, stairs, post) stays solid.
    const g = new Float32Array(nx * nz).fill(NONE);
    let nExt = 0, nPieces = 0;
    try { nExt = this.overheadExtent(e, g, nx, nz, x0, z0, C, NONE, 2.5); } catch (err) { console.warn('overhead extent', err); }
    try { nPieces = this.overheadBase(); } catch (err) { console.warn('overhead base', err); nExt = 0; }
    const rg = new Float32Array(nx * nz * 2);
    for (let k = 0; k < nx * nz; k++) { rg[2 * k] = e[k]; rg[2 * k + 1] = g[k]; }
    const tex = new THREE.DataTexture(rg, nx, nz, THREE.RGFormat, THREE.FloatType);
    tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.flipY = false; tex.needsUpdate = true;
    const U = this.ovUniforms = {
      uOvTex: { value: tex }, uOvBox: { value: new THREE.Vector4(x0, z0, 1 / (nx * C), 1 / (nz * C)) },
      uOvOn: { value: 0 }, uOvRange: { value: new THREE.Vector2(10, 20) }, uOvClear: { value: 2.5 }, uOvExt: { value: nExt ? 1 : 0 },
    };
    // How a fragment fades: the ordered dither (discard) read as a coarse screen door over the whole footbridge for
    // ~0.3 s.  Opaque materials now fade with alpha-to-coverage (the 4 MSAA samples resolve to real translucency; at
    // alpha 1 all samples are covered, so nothing changes when nothing fades), alpha snapped to quarters so the GPU
    // covers whole samples instead of dithering a fine pattern of its own; transparent ones scale their blend alpha;
    // alpha-tested and opaque-PNG materials keep the dither (A2C would soften their cut-out edges / shadows in every
    // shot).  Plain rounding to quarters drew each step as a crisp iso-distance contour (a sharp curved window in a
    // black banner at ~17.07 s, a hard vertical edge at ~17.10 s), so the rounding threshold is jittered by half a step
    // with the 4x4 ordered pattern: within the middle half of each step pixels mix the two neighbouring quarters (a
    // 25 % texture, not the old on/off screen door), so a step is a soft band instead of an edge; the rest of each step
    // stays flat (a full-step jitter textured every faded piece, even barely faded ones, e.g. the marshal post ~9.5 s).
    const patched = new Set();
    for (const cat of ['walls', 'other', 'buildings', 'trees']) {
      const L = this.layers[cat]; if (!L) continue;
      L.traverse(o => {
        if (!o.isMesh) return;
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          if (patched.has(m)) continue; patched.add(m);
          const mode = m.transparent ? 'blend' : (m.alphaTest > 0 || (m.map && /\.png$/i.test(m.map.name || ''))) ? 'dither' : 'a2c';
          if (mode === 'a2c') m.alphaToCoverage = true;
          const up = !!m.userData.upNormal;                 // trees: this replaces loadTrack's patch, so keep it
          m.onBeforeCompile = sh => {
            if (up) upNormalPatch(sh);
            Object.assign(sh.uniforms, U);
            sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOvW; attribute float aOvMin; varying float vOvMin;')
              .replace('#include <project_vertex>', '#include <project_vertex>\nvOvW = (modelMatrix * vec4(transformed, 1.0)).xyz; vOvMin = aOvMin;');
            sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vOvW; varying float vOvMin; uniform sampler2D uOvTex; uniform vec4 uOvBox; uniform float uOvOn, uOvClear, uOvExt; uniform vec2 uOvRange;
float ovOut = 1.0;
float ovBayer(vec2 p) { const float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
  ivec2 q = ivec2(mod(floor(p), 4.0)); return (m[q.x + 4 * q.y] + 0.5) / 16.0; }`)
              .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (uOvOn > 0.5) {
  vec2 ovUV = (vOvW.xz - uOvBox.xy) * uOvBox.zw;
  if (ovUV.x > 0.0 && ovUV.y > 0.0 && ovUV.x < 1.0 && ovUV.y < 1.0) {
    vec2 ovH = texture(uOvTex, ovUV).rg;
    if ((ovH.r > -9000.0 && vOvW.y > ovH.r + uOvClear) || (uOvExt > 0.5 && ovH.g > -9000.0 && vOvW.y > ovH.g && vOvMin > ovH.g - 1.5)) {
      float ovA = smoothstep(uOvRange.x, uOvRange.y, distance(vOvW, cameraPosition));
      ${mode === 'dither' ? 'if (ovA < ovBayer(gl_FragCoord.xy)) discard;'
        : mode === 'a2c' ? 'ovOut = min(1.0, floor(ovA * 4.0 + 0.25 + 0.5 * ovBayer(gl_FragCoord.xy)) / 4.0); if (ovOut <= 0.0) discard;'
        : 'if (ovA <= 0.0) discard; ovOut = ovA;'}
    }
  }
}`)
              .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n' +
                (mode === 'a2c' ? 'gl_FragColor.a = ovOut;' : mode === 'blend' ? 'gl_FragColor.a *= ovOut;' : ''));
          };
          m.customProgramCacheKey = () => 'ovfade2' + mode + (up ? 'treeup' : '');
          m.needsUpdate = true;
        }
      });
    }
    this.ovInfo = { nx, nz, cell: C, roadCells: nroad, triangles: ntri, materials: patched.size, extentCells: nExt, pieces: nPieces };
    return `overhead fade: ${nx}x${nz} grid, ${nroad} road cells, ${ntri} road triangles, ${nExt} structure cells off the road, ${nPieces} pieces, ${patched.size} materials patched`;
  }

  // Sets attribute aOvMin on every patched mesh: per vertex, the lowest world height of the piece it belongs to.  A
  // piece = triangles joined through shared vertices or, within one material, identical positions (the AC export
  // splits vertices at hard edges, so a pillar's faces would otherwise be separate pieces and its top would float).
  // The layers' meshes share one position buffer per file, so the union-find runs per buffer.  Returns the piece count.
  overheadBase() {
    const bufs = new Map(), meshes = [];
    const find = (P, i) => { while (P[i] !== i) { P[i] = P[P[i]]; i = P[i]; } return i; };
    const join = (P, a, b) => { a = find(P, a); b = find(P, b); if (a !== b) P[a] = b; };
    for (const cat of ['walls', 'other', 'buildings', 'trees']) {
      const L = this.layers[cat]; if (!L) continue;
      L.updateMatrixWorld(true);
      L.traverse(o => { if (o.isMesh) meshes.push(o); });
    }
    for (const o of meshes) {
      const p = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : p.count;
      let S = bufs.get(p.array);
      if (!S) { const P = new Int32Array(p.count); for (let i = 0; i < p.count; i++) P[i] = i; S = { P, p }; bufs.set(p.array, S); }
      const weld = new Map();
      for (let t = 0; t < n; t++) {
        const i = ix ? ix.getX(t) : t;
        if (t % 3) join(S.P, i, ix ? ix.getX(t - 1) : t - 1);
        const key = Math.round(p.getX(i) * 1000) + ',' + Math.round(p.getY(i) * 1000) + ',' + Math.round(p.getZ(i) * 1000);
        const w = weld.get(key); if (w === undefined) weld.set(key, i); else join(S.P, i, w);
      }
    }
    for (const S of bufs.values()) S.min = new Float32Array(S.p.count).fill(1e4);
    for (const o of meshes) {
      const p = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : p.count, S = bufs.get(p.array);
      const me = o.matrixWorld.elements;
      for (let t = 0; t < n; t++) {
        const i = ix ? ix.getX(t) : t, r = find(S.P, i);
        const y = me[1] * p.getX(i) + me[5] * p.getY(i) + me[9] * p.getZ(i) + me[13];
        if (y < S.min[r]) S.min[r] = y;
      }
    }
    let pieces = 0;
    for (const S of bufs.values()) {
      const a = new Float32Array(S.p.count);
      for (let i = 0; i < S.p.count; i++) { const r = find(S.P, i); a[i] = S.min[r]; if (r === i && S.min[r] < 1e4) pieces++; }
      S.attr = new THREE.BufferAttribute(a, 1);
    }
    for (const o of meshes) o.geometry.setAttribute('aOvMin', bufs.get(o.geometry.attributes.position.array).attr);
    return pieces;
  }

  // fills g (per grid cell: height from which patched geometry counts as part of an overhead structure, off the road);
  // e = eroded road heights (NONE = no road).  Returns the number of cells set.
  overheadExtent(e, g, nx, nz, x0, z0, C, NONE, clear) {
    const YB = -4, NB = 64;                                  // 1 m bins from y = -4 m (two 32-bit words per cell)
    const occ = new Uint32Array(nx * nz * 2);
    const A = new THREE.Vector3(), B = new THREE.Vector3(), Cc = new THREE.Vector3();
    const mark = (x, y, z) => {
      const i = Math.floor((x - x0) / C), j = Math.floor((z - z0) / C); if (i < 0 || j < 0 || i >= nx || j >= nz) return;
      const b = Math.min(NB - 1, Math.max(0, Math.floor(y - YB))); occ[2 * (j * nx + i) + (b >> 5)] |= 1 << (b & 31);
    };
    for (const cat of ['walls', 'other', 'buildings', 'trees']) {
      const L = this.layers[cat]; if (!L) continue;
      L.updateMatrixWorld(true);
      L.traverse(o => {
        if (!o.isMesh) return;
        const p = o.geometry.attributes.position, ix = o.geometry.index;
        const nt = ix ? ix.count / 3 : p.count / 3;
        for (let t = 0; t < nt; t++) {
          const ia = ix ? ix.getX(3 * t) : 3 * t, ib = ix ? ix.getX(3 * t + 1) : 3 * t + 1, ic = ix ? ix.getX(3 * t + 2) : 3 * t + 2;
          A.fromBufferAttribute(p, ia).applyMatrix4(o.matrixWorld); B.fromBufferAttribute(p, ib).applyMatrix4(o.matrixWorld); Cc.fromBufferAttribute(p, ic).applyMatrix4(o.matrixWorld);
          // samples <= 0.5 m apart in 3D, so vertical faces fill every height bin they span
          const n = Math.min(160, Math.max(1, Math.ceil(Math.max(A.distanceTo(B), B.distanceTo(Cc), Cc.distanceTo(A)) / 0.5)));
          for (let a = 0; a <= n; a++) for (let b = 0; b <= n - a; b++) {
            const u = a / n, w = b / n, r = 1 - u - w;
            mark(A.x * u + B.x * w + Cc.x * r, A.y * u + B.y * w + Cc.y * r, A.z * u + B.z * w + Cc.z * r);
          }
        }
      });
    }
    const has = (k, b0, b1) => {                              // any geometry in bins b0..b1 of cell k
      for (let b = Math.max(0, b0); b <= Math.min(NB - 1, b1); b++) if (occ[2 * k + (b >> 5)] & (1 << (b & 31))) return true;
      return false;
    };
    // seeds: road cells whose patched geometry starts more than `clear` above the road, with nothing below it;
    // dist = steps from the road, ring = consecutive cells without a gap below (a pillar under the deck: crossed when
    // it is at most RING cells wide, so the deck beyond it is reached too)
    const lvl = new Int16Array(nx * nz).fill(-1), dist = new Int16Array(nx * nz), ring = new Int8Array(nx * nz);
    let q = [];
    for (let k = 0; k < nx * nz; k++) {
      if (e[k] <= NONE) continue;
      const bRoad = Math.floor(e[k] + 0.5 - YB), bClr = Math.ceil(e[k] + clear - YB);
      let b0 = -1; for (let b = Math.max(0, bRoad); b < NB; b++) if (occ[2 * k + (b >> 5)] & (1 << (b & 31))) { b0 = b; break; }
      if (b0 >= bClr) { lvl[k] = b0; q.push(k); }
    }
    let nset = 0;
    const MAXD = 60, RING = 3, BAND = 12;
    while (q.length) {
      const nq = [];
      for (const k of q) {
        const b0 = lvl[k], i = k % nx, j = (k / nx) | 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= nx || jj >= nz) continue;
          const c = jj * nx + ii;
          if (lvl[c] >= 0 || e[c] > NONE) continue;           // done, or a road cell (the road channel covers it)
          if (!has(c, b0, b0 + BAND)) continue;                // nothing at the structure's level
          const r = has(c, b0 - 1, b0 - 1) ? ring[k] + 1 : 0;
          if (r > RING || dist[k] + 1 > MAXD) continue;
          lvl[c] = b0; dist[c] = dist[k] + 1; ring[c] = r;
          g[c] = YB + b0 - 1; nset++; nq.push(c);              // 1 m below the level bin: the deck is not flat
        }
      }
      q = nq;
    }
    return nset;
  }

  // on: dissolve overhead structures closer to the camera than about dCars - 4 m (fully gone) .. dCars + 6 m (solid)
  setOverheadFade(on, dCars = 18) {
    const U = this.ovUniforms; if (!U) return;
    U.uOvOn.value = on ? 1 : 0;
    const f = Math.min(dCars, 28);
    U.uOvRange.value.set(Math.max(0.5, f - 4), f + 6);
  }

  // Terrain skirt around the NAIP ground (no real data out there): the photo ground's outline is irregular, so the
  // skirt starts at the outermost photo vertex in each of 720 angle bins around the centre and runs radially outward
  // (rays never cross), sloping down and fading to the average ground colour over a few km.  A large flat disk a few
  // metres lower fills the notches of the outline, so the aerial shots never see sky through the ground.
  // Skirt and disk are a background layer: drawn first and without depth writes, so the real ground (AC terrain, which
  // reaches past the photo in places and dips below the skirt's slope in the valleys, and the photo) always covers them.
  buildSkirt() {
    const naip = this.layers.ground_naip; if (!naip) return;
    naip.updateMatrixWorld(true);
    const mN = []; naip.traverse(o => { if (o.isMesh) mN.push(o); });
    const sk = this.skirtFrom(mN, 'skirt');
    this.layers.skirt = sk.mesh;
    const disk = new THREE.Mesh(new THREE.CircleGeometry(9000, 96), new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(sk.avg[0], sk.avg[1], sk.avg[2], THREE.SRGBColorSpace), depthWrite: false }));
    disk.rotation.x = -Math.PI / 2; disk.position.set(sk.cx, Math.min(sk.yMin, 0) - 6, sk.cz);
    disk.name = 'skirt_disk'; disk.renderOrder = -3;
    this.scene.add(disk); this.layers.skirtDisk = disk;
    // AC ground mode: the AC terrain reaches past the photo, and its outer edge is a dull olive-brown, not the photo's
    // pale edge colour, so there the skirt and disk use that colour (sRGB 68/54/37, measured on the rendered AC terrain
    // near its edge in the aerial shot; not tone mapped, so it comes out as measured) and the boundary does not read as a
    // grey void
    const acCol = new THREE.Color().setRGB(68 / 255, 54 / 255, 37 / 255, THREE.SRGBColorSpace);
    const acMat = () => new THREE.MeshBasicMaterial({ color: acCol, side: THREE.DoubleSide, depthWrite: false, toneMapped: false });
    this.skirtLook = { naip: { mat: sk.mesh.material, disk: disk.material }, ac: { mat: acMat(), disk: acMat() } };
    this.setGround(this.groundMode || 'ac');
  }
  skirtFrom(meshes, name) {
    const v = new THREE.Vector3();
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, yMin = 1e9;
    for (const m of meshes) {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); }
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const NB = 720, best = new Array(NB).fill(null);
    meshes.forEach((m, mi) => {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld);
        const dx = v.x - cx, dz = v.z - cz, r = Math.hypot(dx, dz);
        const b = Math.min(NB - 1, Math.floor((Math.atan2(dz, dx) + Math.PI) / (2 * Math.PI) * NB));
        if (!best[b] || r > best[b].r) best[b] = { r, x: v.x, y: v.y, z: v.z, mi, i };
      }
    });
    // colours of the winners from each mesh's photo texture
    const cv = document.createElement('canvas'); const cg = cv.getContext('2d', { willReadFrequently: true });
    const sumC = [0, 0, 0]; let nC = 0;
    const fr = u => u - Math.floor(u);
    meshes.forEach((m, mi) => {
      const mine = best.filter(q => q && q.mi === mi); if (!mine.length) return;
      const uv = m.geometry.attributes.uv; const img = m.material.map && m.material.map.image;
      if (!img || !uv || !img.width) return;
      const iw = img.width, ih = img.height; cv.width = iw; cv.height = ih; cg.drawImage(img, 0, 0);
      for (const q of mine) {
        const pu = Math.round(fr(uv.getX(q.i)) * (iw - 1)), pv = Math.round(fr(uv.getY(q.i)) * (ih - 1));
        const x = Math.max(0, Math.min(iw - 13, pu - 6)), y = Math.max(0, Math.min(ih - 13, pv - 6));
        const d = cg.getImageData(x, y, 13, 13).data; let r = 0, gg = 0, bb = 0;
        for (let k = 0; k < d.length; k += 4) { r += d[k]; gg += d[k + 1]; bb += d[k + 2]; }
        const n = d.length / 4; q.col = [r / n / 255, gg / n / 255, bb / n / 255];
        const luma = 0.3 * q.col[0] + 0.59 * q.col[1] + 0.11 * q.col[2];
        if (luma > 0.62 || luma < 0.05) { q.col = null; continue; }   // no-data / paved / blown-out edge pixels
        sumC[0] += q.col[0]; sumC[1] += q.col[1]; sumC[2] += q.col[2]; nC++;
      }
    });
    const avg = nC ? sumC.map(c => c / nC * 0.8) : [0.36, 0.33, 0.27];
    // fill empty bins (and missing colours) from their neighbours
    const filled = best.map((q, b) => q ? b : -1).filter(b => b >= 0);
    if (filled.length < 8) throw new Error(name + ': too few outline bins');
    const ring = [];
    for (let b = 0; b < NB; b++) {
      if (best[b]) { ring.push(Object.assign({}, best[b], { col: best[b].col || null })); continue; }
      let pb = b, nb = b; while (!best[pb]) pb = (pb - 1 + NB) % NB; while (!best[nb]) nb = (nb + 1) % NB;
      const span = ((nb - pb + NB) % NB) || NB, f = ((b - pb + NB) % NB) / span;
      const A = best[pb], B = best[nb];
      ring.push({ x: A.x + (B.x - A.x) * f, y: A.y + (B.y - A.y) * f, z: A.z + (B.z - A.z) * f, col: null });
    }
    for (let i = 0; i < NB; i++) { if (!ring[i].col) ring[i].col = avg; yMin = Math.min(yMin, ring[i].y); }
    // smoothed colours / heights for the outer rings (no radial streaks)
    const smoothRing = (get, w) => ring.map((_, i) => { let s = 0; for (let k = -w; k <= w; k++) s += get(ring[(i + k + NB) % NB]); return s / (2 * w + 1); });
    const sm = [0, 1, 2].map(c => smoothRing(q => q.col[c], 24));
    const ys = smoothRing(q => q.y, 10);
    const D = [0, 150, 600, 2000, 6000], HF = [1, 0.85, 0.55, 0.2, 0.0], CF = [0.15, 0.6, 0.95, 1, 1];
    const n = NB, R = D.length;
    const pos = new Float32Array(n * R * 3), colA = new Float32Array(n * R * 3);
    const c3 = new THREE.Color();
    ring.forEach((q, i) => {
      let dx = q.x - cx, dz = q.z - cz; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
      for (let k = 0; k < R; k++) {
        const j = (k * n + i) * 3;
        pos[j] = q.x + dx * D[k]; pos[j + 1] = k === 0 ? q.y - 0.05 : ys[i] * HF[k] - 0.3; pos[j + 2] = q.z + dz * D[k];
        const f = CF[k]; const src = [sm[0][i], sm[1][i], sm[2][i]];
        c3.setRGB(src[0] * (1 - f) + avg[0] * f, src[1] * (1 - f) + avg[1] * f, src[2] * (1 - f) + avg[2] * f, THREE.SRGBColorSpace);
        colA[j] = c3.r; colA[j + 1] = c3.g; colA[j + 2] = c3.b;
      }
    });
    const idx = [];
    for (let k = 0; k < R - 1; k++) for (let i = 0; i < n; i++) {
      const i1 = (i + 1) % n; const a = k * n + i, b = k * n + i1, c = (k + 1) * n + i, d = (k + 1) * n + i1;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(colA, 3));
    geo.setIndex(idx); geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthWrite: false }));
    mesh.name = name; mesh.renderOrder = -2;
    this.scene.add(mesh);
    return { mesh, avg, yMin, cx, cz };
  }

  // ground: 'naip' (photo; AC grass hidden) or 'ac' (AC grass, photo underneath only where AC has no ground)
  setGround(mode) {
    this.groundMode = mode;
    if (this.layers.grass) this.layers.grass.visible = mode !== 'naip';
    if (this.layers.ground_naip) this.layers.ground_naip.visible = true;
    const look = this.skirtLook && this.skirtLook[mode === 'naip' ? 'naip' : 'ac'];
    if (look && this.layers.skirt) { this.layers.skirt.material = look.mat; this.layers.skirtDisk.material = look.disk; }
  }

  followShadow(focus, halfSize = 45) {
    const d = sunDir();
    const s = this.sun;
    s.target.position.copy(focus);
    s.position.copy(focus).addScaledVector(d, 400);
    const c = s.shadow.camera;
    // snap to shadow-map texels so the shadows do not shimmer while the camera follows
    const hs = Math.max(25, Math.min(110, halfSize));
    const texel = (2 * hs) / s.shadow.mapSize.x;
    if (c.right !== hs) { c.left = -hs; c.right = hs; c.top = hs; c.bottom = -hs; c.updateProjectionMatrix(); }
    s.updateMatrixWorld();
    const m = new THREE.Matrix4().lookAt(s.position, s.target.position, new THREE.Vector3(0, 1, 0));
    const inv = m.clone().invert();
    const p = s.target.position.clone().applyMatrix4(inv);
    p.x = Math.round(p.x / texel) * texel; p.y = Math.round(p.y / texel) * texel;
    const q = p.applyMatrix4(m);
    const delta = q.sub(s.target.position);
    s.target.position.add(delta); s.position.add(delta);
  }

  addCar(car) {
    car.root.traverse(o => { if (o.isMesh && o.material && 'envMap' in o.material) { o.material.envMap = this.envMap; } });
    this.scene.add(car.root);
    this.cars.push(car);
  }

  render(camera) { this.renderer.render(this.scene, camera); }

  // road height under a local (x, y) point: raycast down onto road / kerbs / ground
  heightAt(x, y, cats = ['road', 'kerbs', 'grass', 'ground_naip']) {
    if (!this._ray) this._ray = new THREE.Raycaster();
    const r = this._ray; r.set(new THREE.Vector3(x, 400, -y), new THREE.Vector3(0, -1, 0)); r.far = 800;
    const objs = cats.map(c => this.layers[c]).filter(Boolean);
    const hit = r.intersectObjects(objs, true);
    return hit.length ? hit[0].point.y : null;
  }
}

// ---------------------------------------------------------------------------------------------------- ribbons
// Driven line on the road: a strip following each lap's samples (road height + a few cm), revealed up to the
// current clock in the fragment shader (exact tip at the car), with a minimum on-screen width so it stays visible
// from the high shots.
export class Ribbon {
  constructor(lap, colorHex, lift = 0.05, halfW = 0.2, minPx = 1.6, underlay = false) {
    const n = lap.n, ch = lap.ch;
    const pos = new Float32Array(n * 2 * 3), side = new Float32Array(n * 2 * 3), tau = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const h = ch.heading_rad[i];
      const lx = -Math.sin(h), ly = Math.cos(h);           // left normal (local x, y)
      const roll = (ch.roll_deg[i] || 0) * Math.PI / 180;    // right side up
      const y = ch.road_y[i] + lift;
      for (let k = 0; k < 2; k++) {
        const sg = k === 0 ? 1 : -1;                         // +1 = left edge
        const j = 2 * i + k;
        pos[3 * j] = ch.x[i]; pos[3 * j + 1] = y; pos[3 * j + 2] = -ch.y[i];
        side[3 * j] = sg * lx; side[3 * j + 1] = -sg * Math.tan(roll); side[3 * j + 2] = -sg * ly;
        tau[j] = lap.tauOf(lap.t[i]);
      }
    }
    const idx = [];
    for (let i = 0; i < n - 1; i++) { const a = 2 * i, b = a + 1, c = a + 2, d = a + 3; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 3));
    g.setAttribute('aTau', new THREE.BufferAttribute(tau, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const col = new THREE.Color(colorHex);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
      side: THREE.DoubleSide, toneMapped: false,
      uniforms: { uTau: { value: -1e9 }, uTau0: { value: 0 }, uHalfW: { value: halfW }, uPxWorld: { value: 0.001 },
        uOrtho: { value: 0 }, uMinPx: { value: minPx }, uColor: { value: col }, uAlpha: { value: underlay ? 0.45 : 0.95 }, uAll: { value: 0 } },
      vertexShader: `attribute vec3 aSide; attribute float aTau; uniform float uHalfW, uPxWorld, uOrtho, uMinPx;
        varying float vTau; varying float vEdge;
        void main(){
          vec4 wc = modelMatrix * vec4(position, 1.0);
          float dist = uOrtho > 0.5 ? 1.0 : length(cameraPosition - wc.xyz);
          float hw = max(uHalfW, uMinPx * uPxWorld * dist);
          vec3 p = position + aSide * hw;
          p.y += max(0.0, hw - uHalfW) * 0.15;            // lift a little when widened (far views)
          vTau = aTau; vEdge = dot(aSide.xz, aSide.xz) > 0.0 ? 1.0 : 0.0;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
        }`,
      // uAll > 0: the whole lap is also drawn (establishing aerial), at uAlpha * uAll beyond the revealed part
      fragmentShader: `uniform float uTau, uTau0, uAlpha, uAll; uniform vec3 uColor; varying float vTau;
        void main(){ float a = uAlpha; if (vTau > uTau || vTau < uTau0) { if (uAll <= 0.0) discard; a *= uAll; }
          gl_FragColor = vec4(uColor, a);
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.renderOrder = underlay ? 4 : 5;
    this.mesh.frustumCulled = false;
    this.minPx = minPx;
  }
  // all: 0..1 = how strongly the not-yet-driven rest of the lap is shown; minPx: on-screen minimum width override
  update(tau, camera, viewH, tau0 = 0, all = 0, minPx = null) {
    this.mat.uniforms.uTau.value = tau;
    this.mat.uniforms.uTau0.value = tau0;
    this.mat.uniforms.uAll.value = all;
    this.mat.uniforms.uMinPx.value = minPx === null ? this.minPx : minPx;
    if (camera.isOrthographicCamera) {
      this.mat.uniforms.uOrtho.value = 1;
      this.mat.uniforms.uPxWorld.value = (camera.top - camera.bottom) / camera.zoom / viewH;
    } else {
      this.mat.uniforms.uOrtho.value = 0;
      this.mat.uniforms.uPxWorld.value = 2 * Math.tan(camera.fov * Math.PI / 360) / viewH;
    }
  }
}

// ---------------------------------------------------------------------------------------------------- finish
// Light curtain + bright stripe at the chosen timing line; over the trailing car's bonnet a translucent band with the
// 95 % / 68 % range of where its front bumper really was (best estimate = bright bar), the leader's bumper bar at 0,
// and a ruler (0.1 m ticks) beside the trailing car.  All positions are along the gate normal, relative to the line.
export class FinishMarkers {
  constructor(world, clk, D, fin) {
    this.group = new THREE.Group(); this.group.visible = false;          // 68 / 95 % bands (freeze, also in the side view)
    this.rulerGroup = new THREE.Group(); this.rulerGroup.visible = false; // ruler, ticks, white bumper bars (top-down only)
    this.lineGroup = new THREE.Group(); this.lineGroup.visible = false;  // curtain + stripe (from the slow motion on)
    const u = clk.u;
    const phi = Math.atan2(u[1], u[0]);
    const P = fin.P;
    const to3 = (p, h) => new THREE.Vector3(p[0], h, -p[1]);
    const L = fin.leader, T = fin.trailer;
    const hRoad = fin.hRoad;
    const mat = (color, opacity, extra = {}) => new THREE.MeshBasicMaterial(Object.assign({ color, transparent: true, opacity,
      depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide }, extra));
    const laMin = fin.laEdge[0], laMax = fin.laEdge[1];
    // light curtain (vertical, across the track)
    const cw = laMax - laMin, ch = 2.2;
    const c = document.createElement('canvas'); c.width = 4; c.height = 256; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256); gr.addColorStop(0, 'rgba(255,255,255,0.0)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.13)'); gr.addColorStop(1, 'rgba(255,255,255,0.42)');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
    const ct = new THREE.CanvasTexture(c); ct.colorSpace = THREE.SRGBColorSpace;
    const curtain = new THREE.Mesh(new THREE.PlaneGeometry(cw, ch), mat(0xffffff, 1, { map: ct }));
    curtain.position.copy(to3(P(0, (laMin + laMax) / 2), hRoad + ch / 2));
    curtain.rotation.y = phi + Math.PI / 2; curtain.renderOrder = 8;
    this.lineGroup.add(curtain);
    const flat = (al0, al1, la0, la1, h, color, opacity, ord, grp = this.group) => {   // horizontal quad, along x lateral
      const m = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(0.004, al1 - al0), Math.abs(la1 - la0)), mat(color, opacity, {
        polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 }));
      m.rotation.order = 'YXZ'; m.rotation.set(-Math.PI / 2, phi, 0);
      m.position.copy(to3(P((al0 + al1) / 2, (la0 + la1) / 2), h)); m.renderOrder = ord; grp.add(m); return m;
    };
    // stripe on the road: it crosses ~13 m of cambered tarmac, so one flat quad at the cars' mean road height was
    // buried under the road over most of Alex's lane, with a slanted stub sticking out where it went under (freeze,
    // video ~149-156 s).  Now a strip with a vertex pair every <= 0.25 m across, each on the road surface under it
    // (raycast; road + kerbs, a miss keeps the previous height) + 3.5 cm, same material and polygon offset.
    {
      const NS = Math.max(2, Math.ceil((laMax - laMin) / 0.25));
      const pos = new Float32Array((NS + 1) * 6), idx = [];
      let h = hRoad;
      for (let s = 0; s <= NS; s++) {
        const la = laMin + (laMax - laMin) * s / NS;
        const c = P(0, la), hit = world.heightAt(c[0], c[1], ['road', 'kerbs']);
        if (hit !== null && Math.abs(hit - hRoad) < 1.5) h = hit;
        for (let k = 0; k < 2; k++) {
          const p = to3(P(k ? 0.07 : -0.07, la), h + 0.035);
          pos.set([p.x, p.y, p.z], (2 * s + k) * 3);
        }
        if (s < NS) { const a = 2 * s; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setIndex(idx); sg.computeBoundingSphere();
      const stripe = new THREE.Mesh(sg, mat(0xffffff, 0.95, { polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 }));
      stripe.renderOrder = 9; this.lineGroup.add(stripe);
    }
    // ranges over the trailer's bonnet (h = 1.0 m above the road), across the trailer's width
    const tc = new THREE.Color(T.color).getHex(), lc = new THREE.Color(L.color).getHex();
    const hb = hRoad + 1.0, w = 0.95;
    flat(fin.r95[0], fin.r95[1], fin.laT - w, fin.laT + w, hb, tc, 0.30, 11);
    flat(fin.r68[0], fin.r68[1], fin.laT - w, fin.laT + w, hb + 0.004, tc, 0.42, 12);
    flat(fin.best - 0.012, fin.best + 0.012, fin.laT - w, fin.laT + w, hb + 0.008, 0xffffff, 1, 13, this.rulerGroup);
    flat(-0.012, 0.012, fin.laL - w, fin.laL + w, hb + 0.008, 0xffffff, 1, 13, this.rulerGroup);
    // edges of the ranges
    for (const a of [fin.r95[0], fin.r95[1]]) flat(a - 0.006, a + 0.006, fin.laT - w, fin.laT + w, hb + 0.006, tc, 0.9, 12);
    // ruler beside the trailer (outside), 0.1 m ticks, -1.5 .. +1.0 m
    const side = fin.laT <= fin.laL ? -1 : 1;
    const laR = fin.laT + side * 1.35;
    this.ruler = { la: laR, h: hb, P, to3, side };
    const a0 = -1.5, a1 = 1.0;
    flat(a0, a1, laR - 0.012, laR + 0.012, hb, 0xffffff, 0.95, 10, this.rulerGroup);
    for (let k = Math.round(a0 * 10); k <= Math.round(a1 * 10); k++) {
      const al = k / 10, major = k % 5 === 0;
      const len = major ? 0.22 : 0.11;
      flat(al - 0.006, al + 0.006, laR, laR - side * len, hb, 0xffffff, major ? 0.95 : 0.7, 10, this.rulerGroup);
    }
    this.anchor = { band: to3(P(fin.best, fin.laT), hb), ruler: to3(P(0, laR), hb) };
    for (const G of [this.group, this.rulerGroup, this.lineGroup]) {
      // drawn after the cars (incl. see-through ghost cars, render order 100+), in their own order
      G.traverse(o => { if (o.material) { o.userData.baseOpacity = o.material.opacity; o.renderOrder += 200; } });
      world.scene.add(G);
    }
  }
  // a = bands, aLine = timing line (curtain + stripe), aRuler = ruler + ticks + bumper bars
  setOpacity(a, aLine = a, aRuler = a) {
    for (const [G, x] of [[this.group, a], [this.lineGroup, Math.max(a, aLine)], [this.rulerGroup, aRuler]]) {
      G.visible = x > 0.001;
      G.traverse(o => { if (o.material) o.material.opacity = (o.userData.baseOpacity ?? 1) * x; });
    }
  }
}
