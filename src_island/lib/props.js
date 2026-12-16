// Props: the small living objects of the harbour — glacial boulders (5
// variants), quad bike, cargo moped, boat on trailer or cradle, plastic
// crates, a small modern excavator, flagpole with a waving Swedish flag,
// gulls with flapping wings, and a fence.
// createProp({type, seed, ...opts}) -> { parts:{key:BufferGeometry}, type, size:{w,l,h} }
//   type: 'boulder'|'quad'|'moped'|'trailboat'|'upturnedboat'|'crates'|'crane'|'flagpole'|'gull'|'fence'
//   opts.variant (boulder 0..4), opts.color (hex override), opts.cradle (boat on
//   stands, no wheels), opts.fly (gull), opts.height (flagpole m), opts.length
//   (fence m), opts.style ('rail'|'wire' fence).
// Models are built at the local origin: y=0 ground, forward +Z; the fence
// grows from the origin along +Z, the flag hangs from the pole toward +X.
// The flag and the gull animate in the vertex shader (same shared TIME clock
// as the trees): give their meshes the materials from propMaterials() and,
// for correct animated shadows, the customDepthMaterials from
// propDepthMaterials() — patched exactly like trees.js does for leaves.
// Colour lives in vertex colours, so mergeProps(list) + propMaterials()
// renders a whole yard with ten materials total.
// Units: metres, +Y up, origin at ground level, forward = +Z.
import * as THREE from 'three';
import {
  rng, C, clamp, vnoise3, paint, M, worldUV, Bag, mergeBags,
  lam, canvasTexture, grainTexture, TIME,
} from './util.js';

// ------------------------------------------------------------- textures ----
// Granite: pale speckle field; the pink-grey tint and moss come from vertex colour.
const rockTex = canvasTexture(128, 128, (ctx, w, h) => {
  const R = rng(61);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 1500; i++) {
    const dark = R() < 0.6;
    ctx.fillStyle = dark
      ? `rgba(105,95,92,${(0.05 + R() * 0.12).toFixed(3)})`
      : `rgba(255,255,255,${(0.15 + R() * 0.35).toFixed(3)})`;
    ctx.fillRect(R() * w, R() * h, 1 + R() * 2, 1 + R() * 1.5);
  }
  ctx.strokeStyle = 'rgba(80,72,70,0.10)'; ctx.lineWidth = 1.2;
  for (let i = 0; i < 6; i++) {
    ctx.beginPath(); ctx.moveTo(R() * w, R() * h);
    ctx.lineTo(R() * w, R() * h); ctx.stroke();
  }
});

// Plastic crate: vertical ribs plus top and bottom rims.
const crateTex = canvasTexture(128, 96, (ctx, w, h) => {
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(60,62,66,0.22)';
  for (let x = 8; x < w; x += 12) ctx.fillRect(x, 10, 2, h - 20);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  for (let x = 10; x < w; x += 12) ctx.fillRect(x, 10, 1.5, h - 20);
  ctx.fillStyle = 'rgba(60,62,66,0.16)';
  ctx.fillRect(0, 0, w, 9); ctx.fillRect(0, h - 9, w, 9);
});

// Swedish flag: 16:10, 2-unit yellow Nordic cross on blue (official 006AA7 / FECC02).
const flagTex = canvasTexture(160, 100, (ctx, w, h) => {
  ctx.fillStyle = '#005a94'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f5c400';
  ctx.fillRect(w * 5 / 16, 0, w * 2 / 16, h);
  ctx.fillRect(0, h * 4 / 10, w, h * 2 / 10);
}, { wrap: THREE.ClampToEdgeWrapping });

// Metres per texture repeat, per material key.
const UVS = { rock: 0.5, paint: 0.5, crate: 0.4, metal: 1.0, dark: 0.8, wood: 0.36, rubber: 0.25, glass: 1.4 };

// ------------------------------------------------------------ shaders ----
// Flag wave: aSway = distance from the hoist (metres of possible travel),
// aPhase = per-flag phase. Travelling ripple in z, softer heave in y.
function applyWave(shader) {
  shader.uniforms.uTime = TIME;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute float aSway;
attribute float aPhase;
uniform float uTime;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      float ph = aPhase;
      #ifdef USE_INSTANCING
        ph += instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.3;
      #endif
      float wv = uTime * 6.2 - transformed.x * 4.6 + ph;
      transformed.z += sin(wv) * aSway;
      transformed.y += cos(wv * 0.77 + 1.3) * aSway * 0.3;
      transformed.x -= aSway * 0.2;`);
}

// Wing flap: aSway = span-weighted tip travel (mirrored, |x|-baked so both
// wings agree), tips lag the root; body vertices carry aSway = 0.
const GULL_TIP = 0.32; // metres of tip travel baked into aSway
function applyFlap(shader) {
  shader.uniforms.uTime = TIME;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute float aSway;
attribute float aPhase;
uniform float uTime;`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      float ph = aPhase;
      #ifdef USE_INSTANCING
        ph += instanceMatrix[3].x * 1.7 + instanceMatrix[3].z * 2.3;
      #endif
      float span = aSway * ${(1 / GULL_TIP).toFixed(4)};
      float fl = sin(uTime * 9.0 + ph + span * 1.5) * aSway;
      transformed.y += fl;
      transformed.z -= abs(fl) * 0.12;`);
}

// ----------------------------------------------------------- materials ----
// One material per key for the WHOLE prop library: colour lives in vertex
// colours, so mergeProps output renders with ten materials total.
export function propMaterials() {
  const flag = lam({ map: flagTex, side: THREE.DoubleSide });
  flag.onBeforeCompile = applyWave;
  const gull = lam({ side: THREE.DoubleSide });
  gull.onBeforeCompile = applyFlap;
  return {
    rock: lam({ map: rockTex }),
    paint: lam({ map: grainTexture(40, 31, 0.05) }),
    crate: lam({ map: crateTex }),
    metal: lam({ map: grainTexture(24, 41, 0.04) }),
    dark: lam({ map: grainTexture(70, 9, 0.14) }),
    wood: lam({ map: grainTexture(90, 5, 0.12) }),
    rubber: lam({ map: grainTexture(30, 55, 0.08) }),
    glass: lam({ emissive: 0x140d05 }),
    flag,
    gull,
  };
}

// Depth materials for animated props, same packing as trees.js. Assign to
// mesh.customDepthMaterial of meshes of key 'flag' / 'gull'.
export function propDepthMaterials() {
  const flag = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking, map: flagTex, side: THREE.DoubleSide });
  flag.onBeforeCompile = applyWave;
  const gull = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking, side: THREE.DoubleSide });
  gull.onBeforeCompile = applyFlap;
  return { flag, gull };
}

// ------------------------------------------------------------- helpers ----
const ID = new THREE.Matrix4();
const _hv = new THREE.Vector3();
function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
function cyl(rT, rB, h, seg = 8) { return new THREE.CylinderGeometry(rT, rB, h, seg); }
const HALF = Math.PI / 2;
const pick = (R, arr) => arr[(R() * arr.length) | 0];

function put(bag, key, geo, m4, col) {
  const g = bag.add(key, geo, m4);
  worldUV(g, UVS[key] || 1);
  if (col !== undefined) paint(g, col);
  return g;
}

// Flat polygon (3..n pts [x,y,z]), wound so its normal agrees with hint.
function poly(bag, key, pts, hint, m4, col) {
  const n = pts.length;
  if (n < 3) return null;
  const a = new THREE.Vector3(pts[0][0], pts[0][1], pts[0][2]);
  const b = new THREE.Vector3(pts[1][0], pts[1][1], pts[1][2]);
  const c = new THREE.Vector3(pts[2][0], pts[2][1], pts[2][2]);
  const nrm = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
  _hv.set(hint[0], hint[1], hint[2]);
  const rev = nrm.dot(_hv) < 0;
  const arr = [];
  const push = (p) => arr.push(p[0], p[1], p[2]);
  for (let i = 1; i < n - 1; i++) {
    if (rev) { push(pts[0]); push(pts[i + 1]); push(pts[i]); }
    else { push(pts[0]); push(pts[i]); push(pts[i + 1]); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
  g.computeVertexNormals();
  return put(bag, key, g, m4 || ID, col);
}

// Board / tube from p0 to p1, cross-section w x h.
function beam(bag, key, p0, p1, w, h, col) {
  const A = new THREE.Vector3(p0[0], p0[1], p0[2]);
  const B = new THREE.Vector3(p1[0], p1[1], p1[2]);
  const d = B.clone().sub(A);
  const len = d.length();
  if (len < 1e-4) return null;
  d.multiplyScalar(1 / len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2), q, new THREE.Vector3(1, 1, 1));
  return put(bag, key, box(w, h, len), m, col);
}
function tube(bag, key, a, b, r, col) { return beam(bag, key, a, b, r * 2, r * 2, col); }

// Wheel: rubber tyre (axis = X) + hub.
function wheel(bag, x, y, z, r, w, hubCol) {
  put(bag, 'rubber', cyl(r, r, w, 12), M({ pos: [x, y, z], rot: [0, 0, HALF] }), 0x24262a);
  put(bag, 'rubber', cyl(r * 0.99, r * 0.99, w + 0.02, 12), M({ pos: [x, y, z], rot: [0, 0, HALF] }), 0x1c1e21);
  put(bag, 'metal', cyl(r * 0.42, r * 0.42, w + 0.03, 8), M({ pos: [x, y, z], rot: [0, 0, HALF] }), hubCol ?? 0xb9bec2);
}

// Bake the animated-vertex attributes every patched geometry needs.
function swayPhase(g, fn, ph) {
  const pos = g.attributes.position, n = pos.count;
  const s = new Float32Array(n), p = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    s[i] = fn(pos.getX(i), pos.getY(i), pos.getZ(i));
    p[i] = ph;
  }
  g.setAttribute('aSway', new THREE.BufferAttribute(s, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(p, 1));
  return g;
}

// ------------------------------------------------------------- boulder ----
// 5 variants of smooth rounded glacial granite: squashed slabs, tall blocks,
// long erratics. Lumps from value noise, flat bottom, moss and lichen painted
// on upward faces.
const ROCK_VARIANTS = [
  { r: 0.85, sq: 0.72, st: 1.06, lump: 0.16, fq: 1.7, base: 0x9d928b }, // round
  { r: 1.10, sq: 0.40, st: 1.35, lump: 0.11, fq: 1.4, base: 0xa89a90 }, // slab
  { r: 0.72, sq: 1.18, st: 0.95, lump: 0.24, fq: 2.6, base: 0x8f847e }, // block
  { r: 0.68, sq: 0.66, st: 1.85, lump: 0.13, fq: 2.0, base: 0xb0a49b }, // erratic
  { r: 0.48, sq: 0.80, st: 1.12, lump: 0.30, fq: 3.2, base: 0x978d86 }, // lump
];

function buildBoulder(bag, R, opts) {
  const v = ROCK_VARIANTS[(opts.variant ?? (R() * 5) | 0) % 5];
  const g = new THREE.IcosahedronGeometry(v.r, 2);
  const pos = g.attributes.position;
  const s0 = R() * 37;
  const flat = -v.r * 0.12;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const L = Math.max(1e-5, Math.sqrt(x * x + y * y + z * z));
    const nn = (vnoise3(x * v.fq + s0, y * v.fq + 3, z * v.fq) - 0.5) * 2 * v.lump
      + (vnoise3(x * v.fq * 2.6 + 9, y * v.fq * 2.6, z * v.fq * 2.6 + s0) - 0.5) * v.lump * 0.5;
    const k = 1 + nn;
    let py = (y / L) * v.r * k * v.sq;
    pos.setXYZ(i,
      (x / L) * v.r * k * v.st,
      Math.max(py, flat),
      (z / L) * v.r * k);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  const rock = bag.add('rock', g, M({ rotY: R() * 6.283, rot: [0, 0, (R() - 0.5) * 0.06] }));
  worldUV(rock, UVS.rock);
  const nor = rock.attributes.normal;
  const base = C(v.base), dk = base.clone().multiplyScalar(0.5);
  const moss = C(0x59683a), lich = C(0xbdb287);
  paint(rock, (x, y, z, i) => {
    const ny = nor.getY(i);
    const sky = clamp(0.5 + ny * 0.5, 0, 1);
    const c = dk.clone().lerp(base, 0.35 + 0.65 * sky);
    const m = vnoise3(x * 1.6 + 3, y * 2.2, z * 1.6);
    if (ny > 0.45 && m > 0.62) c.lerp(moss, Math.min(1, (m - 0.62) * 2.4) * clamp((ny - 0.45) * 3, 0, 1));
    const l = vnoise3(x * 5.5 + 21, y * 5.5, z * 5.5);
    if (l > 0.7) c.lerp(lich, Math.min(0.5, (l - 0.7) * 1.7));
    return c;
  });
  return { w: v.r * v.st * 2, l: v.r * 2, h: v.r * v.sq };
}

// -------------------------------------------------------------- quad ----
function buildQuad(bag, R, opts) {
  const bC = C(opts.color ?? pick(R, [0xd0521f, 0x2b5f8e, 0x3f7d3a, 0xc8b415, 0xa83028]));
  const bD = bC.clone().multiplyScalar(0.7), bL = bC.clone().multiplyScalar(1.18);
  const frame = C(0x33363a);

  for (const sx of [-1, 1]) for (const sz of [-1, 1]) wheel(bag, sx * 0.56, 0.29, sz * 0.66, 0.29, 0.17);

  // frame rails + floor
  for (const sx of [-1, 1])
    beam(bag, 'dark', [sx * 0.25, 0.3, -0.7], [sx * 0.25, 0.44, 0.55], 0.06, 0.08, frame);
  for (const z of [-0.55, 0.35]) beam(bag, 'dark', [-0.25, 0.36, z], [0.25, 0.36, z], 0.06, 0.07, frame);
  put(bag, 'dark', box(0.46, 0.08, 0.8), M({ pos: [0, 0.5, -0.05] }), frame);

  // body panels
  put(bag, 'paint', box(0.6, 0.3, 0.36), M({ pos: [0, 0.66, 0.72], rot: [-0.22, 0, 0] }), bC);
  for (const sx of [-1, 1])
    put(bag, 'paint', box(0.09, 0.26, 0.86), M({ pos: [sx * 0.3, 0.62, -0.08], rot: [0.05, 0, 0] }), bD);
  put(bag, 'paint', box(0.72, 0.09, 0.5), M({ pos: [0, 0.76, -0.62], rot: [0.12, 0, 0] }), bL);

  // seat
  put(bag, 'dark', box(0.42, 0.11, 0.66), M({ pos: [0, 0.92, -0.22], rot: [0.06, 0, 0] }), 0x1e2023);
  put(bag, 'dark', box(0.3, 0.1, 0.16), M({ pos: [0, 0.96, -0.52], rot: [0.4, 0, 0] }), 0x1e2023);

  // handlebars + steering column
  beam(bag, 'dark', [0, 0.66, 0.52], [0, 0.94, 0.4], 0.07, 0.07, frame);
  tube(bag, 'metal', [-0.3, 0.94, 0.44], [0.3, 0.94, 0.44], 0.022, 0xb4b9be);
  for (const sx of [-1, 1])
    put(bag, 'rubber', cyl(0.026, 0.026, 0.1, 6), M({ pos: [sx * 0.28, 0.94, 0.44], rot: [0, 0, HALF] }), 0x202225);

  // front rack + headlight + bumper
  put(bag, 'metal', box(0.5, 0.03, 0.34), M({ pos: [0, 0.84, 0.8] }), 0x8d9297);
  for (const sx of [-1, 1]) for (const sz of [0.66, 0.92])
    tube(bag, 'metal', [sx * 0.2, 0.72, sz], [sx * 0.2, 0.83, sz], 0.014, 0x8d9297);
  put(bag, 'metal', cyl(0.075, 0.075, 0.06, 10), M({ pos: [0, 0.72, 0.93], rot: [HALF, 0, 0] }), 0xb4b9be);
  put(bag, 'glass', cyl(0.06, 0.06, 0.015, 10), M({ pos: [0, 0.72, 0.96], rot: [HALF, 0, 0] }), 0xe8ecdf);
  for (const sx of [-1, 1]) {
    tube(bag, 'metal', [sx * 0.26, 0.44, 0.86], [sx * 0.14, 0.54, 1.0], 0.02, 0xc2c7cb);
    beam(bag, 'metal', [-0.14, 0.54, 1.0], [0.14, 0.54, 1.0], 0.045, 0.045, 0xc2c7cb);
  }

  // rear rack + cargo
  put(bag, 'metal', box(0.6, 0.03, 0.44), M({ pos: [0, 0.85, -0.86] }), 0x8d9297);
  for (const sx of [-1, 1]) for (const sz of [-0.66, -1.04])
    tube(bag, 'metal', [sx * 0.26, 0.72, sz], [sx * 0.26, 0.84, sz], 0.014, 0x8d9297);
  if (R() < 0.65) {
    const cargo = C(pick(R, [0xa83028, 0x41603a, 0x4a4f55]));
    put(bag, 'paint', box(0.34, 0.24, 0.28), M({ pos: [0, 0.99, -0.86] }), cargo);
    put(bag, 'paint', box(0.36, 0.03, 0.3), M({ pos: [0, 1.125, -0.86] }), cargo.clone().multiplyScalar(1.2));
  }

  // exhaust
  tube(bag, 'metal', [0.3, 0.36, -0.1], [0.42, 0.44, -0.6], 0.035, 0x9aa0a5);
  return { w: 1.25, l: 2.15, h: 1.05 };
}

// ---------------------------------------------------------- cargo moped ----
function buildMoped(bag, R, opts) {
  const bC = C(opts.color ?? pick(R, [0x2f5d8a, 0x4c6b34, 0x6b2f2a, 0x3b3f45, 0x8a7d3a]));
  const frame = C(0x3a3d42);
  const zf = 0.85, zr = -0.62, wr = 0.27;

  wheel(bag, 0, wr, zf, wr, 0.08);
  wheel(bag, 0, wr, zr, wr, 0.08);

  // backbone frame + forks + stays
  tube(bag, 'metal', [0, 0.92, 0.72], [0, 0.5, 0.18], 0.03, frame);
  tube(bag, 'metal', [0, 0.5, 0.18], [0, 0.72, -0.32], 0.03, frame);
  tube(bag, 'metal', [0, 0.72, -0.32], [0, 0.28, zr], 0.025, frame);
  for (const sx of [-1, 1]) {
    tube(bag, 'metal', [sx * 0.045, 0.88, 0.74], [sx * 0.055, 0.27, zf], 0.017, 0xb4b9be);
    tube(bag, 'metal', [sx * 0.09, 0.34, 0.12], [sx * 0.07, 0.28, zr], 0.017, frame);
  }

  // cargo platform over the front wheel + rails
  put(bag, 'dark', box(0.52, 0.03, 0.64), M({ pos: [0, 0.74, 0.5] }), 0x4b4e52);
  tube(bag, 'metal', [0, 0.6, 0.76], [0, 0.73, 0.76], 0.014, 0x8d9297);
  for (const sx of [-1, 1])
    beam(bag, 'metal', [sx * 0.26, 0.75, 0.2], [sx * 0.26, 0.75, 0.8], 0.02, 0.07, 0x8d9297);
  beam(bag, 'metal', [-0.26, 0.75, 0.8], [0.26, 0.75, 0.8], 0.52, 0.07, 0x8d9297);
  if (R() < 0.6) {
    const col = C(pick(R, [0x2f5f96, 0x37763f, 0x8f959b]));
    put(bag, 'crate', box(0.44, 0.28, 0.36), M({ pos: [0, 0.895, 0.5], rotY: (R() - 0.5) * 0.3 }), col);
    put(bag, 'dark', box(0.4, 0.02, 0.32), M({ pos: [0, 1.02, 0.5] }), 0x2c2f33);
  }

  // handlebar + lamp
  beam(bag, 'metal', [-0.27, 1.02, 0.58], [0.27, 1.02, 0.58], 0.035, 0.035, 0xb4b9be);
  for (const sx of [-1, 1])
    put(bag, 'rubber', cyl(0.024, 0.024, 0.1, 6), M({ pos: [sx * 0.24, 1.02, 0.58], rot: [0, 0, HALF] }), 0x202225);
  put(bag, 'metal', cyl(0.065, 0.065, 0.05, 10), M({ pos: [0, 0.92, 0.78], rot: [HALF, 0, 0] }), 0xb4b9be);
  put(bag, 'glass', cyl(0.055, 0.055, 0.015, 10), M({ pos: [0, 0.92, 0.81], rot: [HALF, 0, 0] }), 0xe8ecdf);

  // engine, exhaust, tank, seat
  put(bag, 'dark', box(0.26, 0.3, 0.34), M({ pos: [0, 0.42, 0.06] }), 0x2e3135);
  for (let i = 0; i < 3; i++)
    put(bag, 'metal', box(0.3, 0.014, 0.2), M({ pos: [0, 0.4 + i * 0.05, 0.06] }), 0x7d8288);
  beam(bag, 'metal', [0.14, 0.4, 0.06], [0.16, 0.3, 0.5], 0.045, 0.045, 0x9aa0a5);
  put(bag, 'metal', cyl(0.05, 0.05, 0.3, 8), M({ pos: [0.13, 0.3, 0.68], rot: [HALF, 0, 0] }), 0x9aa0a5);
  put(bag, 'paint', box(0.2, 0.2, 0.44), M({ pos: [0, 0.6, -0.12], rot: [0.1, 0, 0] }), bC);
  put(bag, 'dark', box(0.3, 0.08, 0.4), M({ pos: [0, 0.9, -0.42], rot: [0.05, 0, 0] }), 0x202225);
  for (const sx of [-1, 1])
    put(bag, 'metal', cyl(0.028, 0.028, 0.1, 6), M({ pos: [sx * 0.09, 0.82, -0.42] }), 0x8d9297);

  // fenders + pedals + kickstand
  for (const [z, a] of [[zf, 0.42], [zr, 0.5]])
    put(bag, 'paint', box(0.1, 0.02, 0.4), M({ pos: [0, wr + a * 0.36 + 0.03, z - 0.1], rot: [-a, 0, 0] }), bD(bC));
  function bD(c) { return c.clone().multiplyScalar(0.8); }
  for (const sx of [-1, 1]) {
    beam(bag, 'metal', [sx * 0.06, 0.36, 0.16], [sx * 0.17, 0.32, 0.16], 0.03, 0.03, 0x8d9297);
    put(bag, 'dark', box(0.03, 0.09, 0.05), M({ pos: [sx * 0.17, 0.3, 0.16] }), 0x202225);
  }
  tube(bag, 'metal', [-0.1, 0.55, -0.2], [-0.16, 0.12, -0.16], 0.012, 0x8d9297);
  return { w: 0.75, l: 2.05, h: 1.1 };
}

// --------------------------------------------------- boat on trailer ----
// Small open fibreglass trailer boat; opts.cradle -> galvanised stands.
const ZS = [-2.2, -1.2, 0, 1.2, 2.2];
const HW = [0.55, 0.72, 0.78, 0.60, 0.05]; // half-breadth at gunwale
const WK = [0.30, 0.09, 0.075, 0.09, 0.02]; // half-width of keel line
const YK = [-0.05, -0.28, -0.32, -0.22, -0.06]; // keel
const YD = [0.55, 0.45, 0.42, 0.45, 0.62]; // gunwale

function buildBoatShell(bag, OY, R) {
  const hull = C(0xf1f2f0), hullD = C(0xd9dcd9);
  const z = ZS, hw = HW, wk = WK, yk = YK, yd = YD;
  // bottom panels
  for (let i = 0; i < z.length - 1; i++)
    poly(bag, 'paint', [
      [-wk[i], yk[i] + OY, z[i]], [wk[i], yk[i] + OY, z[i]],
      [wk[i + 1], yk[i + 1] + OY, z[i + 1]], [-wk[i + 1], yk[i + 1] + OY, z[i + 1]],
    ], [0, -1, 0], ID, hullD);
  // sides
  for (const s of [1, -1]) for (let i = 0; i < z.length - 1; i++)
    poly(bag, 'paint', [
      [s * hw[i], yd[i] + OY, z[i]], [s * wk[i], yk[i] + OY, z[i]],
      [s * wk[i + 1], yk[i + 1] + OY, z[i + 1]], [s * hw[i + 1], yd[i + 1] + OY, z[i + 1]],
    ], [s, 0.15, 0], ID, hull);
  // transom + bow cap
  poly(bag, 'paint', [
    [-wk[0], yk[0] + OY, z[0]], [wk[0], yk[0] + OY, z[0]],
    [hw[0], yd[0] + OY, z[0]], [-hw[0], yd[0] + OY, z[0]],
  ], [0, 0, -1], ID, hull);
  const n = z.length - 1;
  poly(bag, 'paint', [
    [-hw[n], yd[n] + OY, z[n]], [hw[n], yd[n] + OY, z[n]],
    [wk[n], yk[n] + OY, z[n]],
  ], [0, 0, 1], ID, hull);
  // gunwale rims
  for (const s of [1, -1]) {
    const pts = z.map((zz, i) => [s * hw[i], yd[i] + OY + 0.02, zz]);
    for (let i = 0; i < pts.length - 1; i++) beam(bag, 'paint', pts[i], pts[i + 1], 0.06, 0.05, C(0xe4e6e3));
  }
  // interior: floor, benches, console
  put(bag, 'dark', box(1.15, 0.05, 3.6), M({ pos: [0, yk[2] + OY + 0.06, 0.05] }), 0x5a5e60);
  put(bag, 'wood', box(1.25, 0.05, 0.22), M({ pos: [0, yd[2] + OY - 0.06, 0.45] }), C(0xb59a72));
  put(bag, 'wood', box(1.2, 0.05, 0.22), M({ pos: [0, yd[1] + OY - 0.04, -0.9] }), C(0xb59a72));
  put(bag, 'paint', box(0.4, 0.4, 0.34), M({ pos: [0, yd[2] + OY + 0.18, 1.05], rot: [-0.28, 0, 0] }), hull);
  // outboard on the transom
  put(bag, 'dark', box(0.16, 0.34, 0.2), M({ pos: [0, yd[0] + OY + 0.05, z[0] - 0.16], rot: [0.12, 0, 0] }), 0x2b2e32);
  put(bag, 'dark', box(0.06, 0.4, 0.07), M({ pos: [0, yd[0] + OY - 0.3, z[0] - 0.2] }), 0x2b2e32);
  put(bag, 'dark', box(0.09, 0.11, 0.22), M({ pos: [0, yd[0] + OY - 0.55, z[0] - 0.22] }), 0x24272a);
}

function buildTrailboat(bag, R, opts) {
  const OY = 0.82;
  buildBoatShell(bag, OY, R);
  const cradle = !!opts.cradle;

  if (!cradle) {
    const galv = C(0xa9afb4);
    // twin rails + bunk pads
    for (const sx of [-1, 1]) {
      beam(bag, 'metal', [sx * 0.48, 0.33, -1.6], [sx * 0.48, 0.36, 1.05], 0.07, 0.09, galv);
      beam(bag, 'rubber', [sx * 0.34, 0.48, -1.55], [sx * 0.34, 0.5, 1.0], 0.22, 0.08, 0x2c2f33);
    }
    for (const z of [-0.8, 0.4]) beam(bag, 'metal', [-0.48, 0.34, z], [0.48, 0.34, z], 0.07, 0.08, galv);
    // axle, wheels, fenders
    put(bag, 'metal', cyl(0.04, 0.04, 1.3, 8), M({ pos: [0, 0.32, -0.8], rot: [0, 0, HALF] }), galv);
    for (const sx of [-1, 1]) {
      wheel(bag, sx * 0.66, 0.27, -0.8, 0.27, 0.16);
      put(bag, 'paint', box(0.3, 0.02, 0.72), M({ pos: [sx * 0.64, 0.5, -0.8], rot: [0, 0, -sx * 0.25] }), C(0x8b9095));
      // tie-down strap over the gunwale
      beam(bag, 'dark', [sx * 0.75, 0.5, -0.2], [sx * 0.72, 1.28, -0.25], 0.025, 0.02, 0x24272a);
    }
    // towbar A + jockey + winch post
    tube(bag, 'metal', [-0.48, 0.36, 1.05], [0, 0.38, 2.45], 0.03, galv);
    tube(bag, 'metal', [0.48, 0.36, 1.05], [0, 0.38, 2.45], 0.03, galv);
    beam(bag, 'metal', [-0.2, 0.37, 1.75], [0.2, 0.37, 1.75], 0.05, 0.06, galv);
    wheel(bag, 0.09, 0.11, 2.25, 0.11, 0.06);
    tube(bag, 'metal', [0, 0.42, 1.62], [0, 0.8, 1.78], 0.035, galv);
    put(bag, 'metal', cyl(0.06, 0.06, 0.14, 8), M({ pos: [0, 0.82, 1.79], rot: [0, 0, HALF] }), 0x4b4e52);
  } else {
    const galv = C(0xb3b9be);
    for (const z of [-1.15, 0.95]) {
      for (const sx of [-1, 1]) {
        tube(bag, 'metal', [sx * 0.52, 0, z], [sx * 0.32, 0.52, z], 0.022, galv);
        tube(bag, 'metal', [sx * 0.52, 0, z + 0.3], [sx * 0.32, 0.52, z], 0.022, galv);
      }
      beam(bag, 'metal', [-0.34, 0.52, z], [0.34, 0.52, z], 0.05, 0.05, galv);
      beam(bag, 'rubber', [-0.3, 0.56, z], [0.3, 0.56, z], 0.16, 0.05, 0x2c2f33);
      beam(bag, 'metal', [-0.42, 0.26, z], [0.42, 0.26, z], 0.04, 0.04, galv);
    }
  }
  return { w: 1.7, l: cradle ? 4.5 : 5.6, h: 1.55 };
}

// ------------------------------------------------------------ crates ----
function crateAt(bag, x, y, z, ry, w, h, d, col) {
  put(bag, 'crate', box(w, h, d), M({ pos: [x, y + h / 2, z], rotY: ry }), col);
  put(bag, 'dark', box(w * 0.87, h * 0.92, d * 0.87), M({ pos: [x, y + h - h * 0.92 / 2 - 0.02, z], rotY: ry }), 0x2c2f33);
}

function buildCrates(bag, R) {
  const cols = [C(0x2f5f96), C(0x37763f), C(0x8f959b), C(0x9e3325), C(0xc8a415)];
  const n = 2 + ((R() * 3) | 0);
  let y = 0;
  for (let i = 0; i < n; i++) {
    const h = 0.3;
    crateAt(bag, (R() - 0.5) * 0.05, y, (R() - 0.5) * 0.05, (R() - 0.5) * 0.35,
      0.58, h, 0.4, pick(R, cols).clone().multiplyScalar(0.9 + R() * 0.2));
    y += h + 0.004;
  }
  // a stray crate tipped over beside the stack
  if (R() < 0.7)
    crateAt(bag, 0.62, 0.2, 0.18, 1.1, 0.58, 0.3, 0.4, pick(R, cols));
  return { w: 0.9, l: 0.75, h: y };
}

// --------------------------------------------------------- excavator ----
// Small modern tracked excavator: rubber tracks, rotator, house with cab and
// glazed panels, counterweight, three-piece boom/arm/bucket, hydraulics, blade.
function buildCrane(bag, R, opts) {
  const bC = C(opts.color ?? 0xd8ac1e);
  const bD = bC.clone().multiplyScalar(0.72);
  const dk = C(0x2c2f33);

  // undercarriage
  for (const sx of [-1, 1]) {
    put(bag, 'rubber', box(0.45, 0.34, 2.25), M({ pos: [sx * 0.62, 0.31, 0] }), dk);
    for (const sz of [-1.02, 1.02])
      put(bag, 'dark', cyl(0.21, 0.21, 0.46, 10), M({ pos: [sx * 0.62, 0.31, sz], rot: [0, 0, HALF] }), 0x3a3d41);
    put(bag, 'dark', cyl(0.13, 0.13, 0.46, 8), M({ pos: [sx * 0.62, 0.5, 0], rot: [0, 0, HALF] }), 0x3a3d41);
  }
  put(bag, 'dark', box(0.7, 0.34, 1.3), M({ pos: [0, 0.56, 0] }), dk);
  put(bag, 'metal', cyl(0.32, 0.34, 0.22, 12), M({ pos: [0, 0.79, 0] }), 0x6d7278);

  // house
  put(bag, 'paint', box(1.5, 0.62, 1.95), M({ pos: [0, 1.15, -0.2] }), bC);
  put(bag, 'paint', box(1.42, 0.56, 0.42), M({ pos: [0, 1.12, -1.32] }), bD);
  put(bag, 'dark', box(0.04, 0.4, 0.55), M({ pos: [0.76, 1.2, -0.5] }), 0x4b4e52);
  put(bag, 'dark', cyl(0.045, 0.045, 0.45, 6), M({ pos: [0.5, 1.65, -1.1] }), 0x4b4e52);
  // handrails
  for (const sx of [-0.7, 0.7]) tube(bag, 'metal', [sx, 1.46, -1.2], [sx, 1.46, 0.5], 0.015, 0xb4b9be);

  // cab on the left front
  put(bag, 'dark', box(0.72, 0.08, 0.72), M({ pos: [-0.45, 1.5, 0.45] }), dk);
  put(bag, 'glass', box(0.66, 0.56, 0.03), M({ pos: [-0.45, 1.82, 0.8] }), 0xaebfc4);
  put(bag, 'glass', box(0.03, 0.56, 0.66), M({ pos: [-0.8, 1.82, 0.45] }), 0xaebfc4);
  put(bag, 'glass', box(0.35, 0.5, 0.03), M({ pos: [-0.28, 1.8, 0.8], rotY: -0.4 }), 0xaebfc4);
  for (const [dx, dz] of [[-0.36, 0.36], [0.37, 0.36], [-0.36, -0.36]])
    tube(bag, 'paint', [-0.45 + dx, 1.55, 0.45 + dz], [-0.45 + dx, 2.12, 0.45 + dz], 0.02, bD);
  put(bag, 'paint', box(0.76, 0.06, 0.76), M({ pos: [-0.45, 2.13, 0.45] }), bC);
  put(bag, 'paint', box(0.09, 0.05, 0.09), M({ pos: [-0.45, 2.19, 0.7] }), C(0xd2691e)); // beacon
  put(bag, 'dark', box(0.34, 0.42, 0.36), M({ pos: [-0.45, 1.75, 0.3] }), 0x26292d); // seat
  // steps
  put(bag, 'metal', box(0.3, 0.03, 0.16), M({ pos: [-0.85, 0.55, 0.8] }), 0x8d9297);
  put(bag, 'metal', box(0.3, 0.03, 0.16), M({ pos: [-0.85, 0.85, 0.72] }), 0x8d9297);

  // boom -> arm -> bucket on the right side
  const bx = 0.35;
  const P0 = [bx, 1.5, 0.55], P1 = [bx, 2.12, 1.45], P2 = [bx, 2.3, 2.2];
  beam(bag, 'paint', P0, P1, 0.17, 0.4, bC);
  beam(bag, 'paint', P1, P2, 0.16, 0.36, bC);
  tube(bag, 'metal', [bx - 0.16, 1.35, 0.7], [bx, 2.05, 1.5], 0.045, 0x9aa0a5); // boom ram
  tube(bag, 'metal', [bx - 0.05, 2.0, 1.3], [bx, 2.18, 2.1], 0.04, 0x9aa0a5); // arm ram
  const P3 = [bx, 1.45, 3.0];
  beam(bag, 'paint', P2, P3, 0.15, 0.3, bD); // dipper arm
  tube(bag, 'metal', [bx - 0.06, 2.24, 2.28], [bx, 1.62, 2.92], 0.035, 0x9aa0a5); // bucket ram
  // bucket: back plate, sides, lip, teeth
  const bwd = 0.22;
  poly(bag, 'dark', [
    [bx - bwd, 1.45, 3.02], [bx + bwd, 1.45, 3.02],
    [bx + bwd, 1.12, 3.36], [bx - bwd, 1.12, 3.36],
  ], [0, -0.6, -0.8], ID, 0x3a3d41);
  for (const sx of [-1, 1])
    poly(bag, 'dark', [
      [bx + sx * bwd, 1.45, 3.0], [bx + sx * bwd, 1.48, 3.44],
      [bx + sx * bwd, 1.08, 3.4], [bx + sx * bwd, 1.1, 3.02],
    ], [sx, 0, 0], ID, 0x2e3135);
  put(bag, 'dark', box(bwd * 2, 0.05, 0.1), M({ pos: [bx, 1.1, 3.4], rot: [0.5, 0, 0] }), 0x24272a);
  for (let i = 0; i < 4; i++)
    put(bag, 'metal', box(0.05, 0.09, 0.11), M({ pos: [bx - 0.15 + i * 0.1, 1.03, 3.47], rot: [0.5, 0, 0] }), 0x8d9297);

  // dozer blade
  put(bag, 'dark', box(1.05, 0.28, 0.1), M({ pos: [0, 0.3, 1.52] }), dk);
  for (const sx of [-1, 1])
    beam(bag, 'metal', [sx * 0.5, 0.3, 1.5], [sx * 0.35, 0.5, 1.05], 0.06, 0.06, 0x8d9297);

  return { w: 1.95, l: 5.15, h: 2.5 };
}

// ------------------------------------------------------------ flagpole ----
function buildFlagpole(bag, R, opts) {
  const H = opts.height ?? 7;
  put(bag, 'dark', cyl(0.17, 0.2, 0.12, 10), M({ pos: [0, 0.06, 0] }), 0x8b8b85);
  put(bag, 'metal', cyl(0.035, 0.055, H, 10), M({ pos: [0, H / 2 + 0.1, 0] }), 0xd8dadc);
  put(bag, 'metal', new THREE.SphereGeometry(0.05, 8, 6), M({ pos: [0, H + 0.15, 0] }), 0xcfd2d4);
  // halyard + cleat
  put(bag, 'metal', cyl(0.007, 0.007, H - 1.4, 4), M({ pos: [0.07, 1.45 + (H - 1.4) / 2, 0] }), 0xcfc9bb);
  put(bag, 'metal', box(0.05, 0.04, 0.03), M({ pos: [0.07, 1.4, 0] }), 0xb4b9be);

  // flag: plane in local XY, hoist on the pole, wave baked into aSway
  const fw = 1.7, fh = fw * 10 / 16;
  const g = new THREE.PlaneGeometry(fw, fh, 14, 5);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = clamp(pos.getX(i) / (fw / 2) / 2 + 0.5, 0, 1); // 0 hoist .. 1 fly
    pos.setY(i, pos.getY(i) - u * u * 0.1); // settled droop
    pos.setZ(i, Math.sin(u * 2.4) * 0.04);
  }
  pos.needsUpdate = true;
  g.computeVertexNormals();
  const fg = bag.add('flag', g, M({ pos: [0.08 + fw / 2, H - 0.22 - fh / 2, 0] }));
  swayPhase(fg, (x) => Math.pow(clamp((x - 0.08) / fw, 0, 1), 1.5) * 0.26, R() * 6.283);
  return { w: fw + 0.3, l: 0.35, h: H + 0.25 };
}

// ------------------------------------------------------------- gull ----
function gullPart(bag, geo, m4, ph) {
  const g = bag.add('gull', geo, m4);
  swayPhase(g, () => 0, ph);
  return g;
}

function buildGull(bag, R, opts) {
  const ph = R() * 6.283;
  const fly = opts.fly ?? (R() < 0.5);
  const oy = fly ? 0 : 0.24;
  const white = C(0xf2f2ee), grey = C(0x8f9499), tip = C(0x565b60);

  // body
  const body = gullPart(bag, new THREE.CapsuleGeometry(0.085, 0.24, 4, 10), M({ pos: [0, 0.02 + oy, 0], rot: [HALF, 0, 0] }), ph);
  paint(body, (x, y, z) => (y > 0.02 + oy ? grey.clone().lerp(white, 0.35) : white.clone()));
  const head = gullPart(bag, new THREE.SphereGeometry(0.055, 10, 8), M({ pos: [0, 0.07 + oy, 0.21] }), ph);
  paint(head, white);
  paint(gullPart(bag, new THREE.ConeGeometry(0.02, 0.09, 6), M({ pos: [0, 0.06 + oy, 0.3], rot: [HALF, 0, 0] }), ph), 0xd9a520);
  // tail fan
  const tail = gullPart(bag, box(0.13, 0.012, 0.26), M({ pos: [0, 0.04 + oy, -0.29], rot: [-0.15, 0, 0] }), ph);
  paint(tail, grey);

  // wings: built toward +X, mirrored by a Y-rotation so winding stays valid
  const T = 4;
  for (const ry of [0, Math.PI]) {
    const pos = [], idx = [];
    for (let i = 0; i < T; i++) {
      const t = i / (T - 1);
      const x = 0.03 + t * 0.6;
      pos.push(x, t * t * 0.025, 0.13 - t * 0.3); // leading edge
      pos.push(x, t * t * 0.025, -0.09 - t * 0.02); // trailing edge
    }
    for (let i = 0; i < T - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const w = bag.add('gull', g, M({ pos: [0, 0.04 + oy, 0], rotY: ry }));
    swayPhase(w, (x) => Math.pow(clamp(Math.abs(x) / 0.63, 0, 1), 2) * GULL_TIP, ph);
    paint(w, (x) => {
      const s = clamp((Math.abs(x) - 0.03) / 0.6, 0, 1);
      return s > 0.72 ? tip.clone().lerp(grey, (1 - s) * 2.4 > 1 ? 1 : (1 - s) * 2.4) : white.clone().lerp(grey, 0.25);
    });
  }

  // legs when standing
  if (!fly) {
    for (const sx of [-1, 1]) {
      paint(gullPart(bag, cyl(0.009, 0.009, 0.15, 5), M({ pos: [sx * 0.03, 0.075, 0.02] }), ph), 0xcbb5a8);
      paint(gullPart(bag, box(0.03, 0.012, 0.07), M({ pos: [sx * 0.03, 0.006, 0.05] }), ph), 0xcbb5a8);
    }
  }
  return { w: 1.3, l: 0.68, h: fly ? 0.25 : 0.34 };
}

// ------------------------------------------------------------- fence ----
function buildFence(bag, R, opts) {
  const len = opts.length ?? 8;
  const wire = opts.style === 'wire';
  const step = wire ? 2.6 : 2.3;
  const n = Math.max(2, Math.round(len / step) + 1);
  const postC = C(0x6b5a48), railC = C(0x8a7a63);
  const xs = [];
  for (let i = 0; i < n; i++) {
    const z = (len / (n - 1)) * i;
    const lean = (R() - 0.5) * 0.07;
    put(bag, 'wood', cyl(0.06, 0.085, wire ? 1.2 : 1.1, 7),
      M({ pos: [0, wire ? 0.6 : 0.55, z], rot: [lean * 0.6, R(), lean] }),
      postC.clone().multiplyScalar(0.8 + R() * 0.4));
    xs.push(z);
    if (i === 0 || i === n - 1 || R() < 0.15) { // stay strut on some posts
      tube(bag, 'wood', [0, 0.05, z + 0.35], [0.08, 0.72, z + 0.05], 0.03, railC.clone().multiplyScalar(0.85));
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const z0 = xs[i] + 0.02, z1 = xs[i + 1] - 0.02;
    if (wire) {
      for (const y of [0.3, 0.55, 0.8, 1.05])
        tube(bag, 'metal', [0, y, z0], [0, y, z1], 0.008, 0xa9afb4);
    } else {
      for (const y of [0.44, 0.8])
        beam(bag, 'wood', [(R() - 0.5) * 0.02, y + (R() - 0.5) * 0.02, z0],
          [(R() - 0.5) * 0.02, y + (R() - 0.5) * 0.02, z1], 0.05, 0.14,
          railC.clone().multiplyScalar(0.78 + R() * 0.35));
      // pins through the posts
      for (const z of [xs[i], xs[i + 1]])
        put(bag, 'dark', cyl(0.02, 0.02, 0.2, 5), M({ pos: [0, 0.88, z] }), 0x4b4238);
    }
  }
  return { w: 0.4, l: len, h: wire ? 1.2 : 1.1 };
}

// ------------------------------------------------- upturned boat ----
// A small open hull pulled up on the shore and turned over: keel to the
// sky, gunwale on the ground, a faded sun-bleached shell, two flat stones
// beside it (GREY.md D — an invented but real-looking shore prop).
function buildUpturnedBoat(bag, R, opts) {
  const s = 0.8 + R() * 0.35;                       // 3.5-4.4 m hulls
  const hull = C(0xe7e3da), hullD = C(0xcfcabf);    // chalky, sun-faded
  const fl = (v) => (0.64 - v) * s;                 // flip y: gunwale down
  const z = ZS.map((v) => v * s);
  const hw = HW.map((v) => v * s), wk = WK.map((v) => v * s);
  const yk = YK.map(fl), yd = YD.map(fl);
  // the keel face, now the top: the old bottom panels turned over
  for (let i = 0; i < z.length - 1; i++)
    poly(bag, 'paint', [
      [-wk[i], yk[i], z[i]], [wk[i], yk[i], z[i]],
      [wk[i + 1], yk[i + 1], z[i + 1]], [-wk[i + 1], yk[i + 1], z[i + 1]],
    ], [0, 1, 0], ID, hullD);
  // sides
  for (const sgn of [1, -1]) for (let i = 0; i < z.length - 1; i++)
    poly(bag, 'paint', [
      [sgn * hw[i], yd[i], z[i]], [sgn * wk[i], yk[i], z[i]],
      [sgn * wk[i + 1], yk[i + 1], z[i + 1]], [sgn * hw[i + 1], yd[i + 1], z[i + 1]],
    ], [sgn, 0.25, 0], ID, hull);
  // transom + bow cap, pressed to the ground
  poly(bag, 'paint', [
    [-wk[0], yk[0], z[0]], [wk[0], yk[0], z[0]],
    [hw[0], yd[0], z[0]], [-hw[0], yd[0], z[0]],
  ], [0, 0, -1], ID, hull);
  const n = z.length - 1;
  poly(bag, 'paint', [
    [-hw[n], yd[n], z[n]], [hw[n], yd[n], z[n]],
    [wk[n], yk[n], z[n]],
  ], [0, 0, 1], ID, hull);
  // gunwale rims on the ground
  for (const sgn of [1, -1]) {
    const pts = z.map((zz, i) => [sgn * hw[i], yd[i] + 0.01, zz]);
    for (let i = 0; i < pts.length - 1; i++) beam(bag, 'paint', pts[i], pts[i + 1], 0.07 * s, 0.06 * s, C(0xd7d2c8));
  }
  // the keel itself as a dark strip riding the top
  put(bag, 'dark', box(0.09 * s, 0.05 * s, 3.3 * s), M({ pos: [0, yk[2] + 0.02, 0.05 * s] }), 0x4c4a45);
  // two flat holding stones by the sides
  for (const [sx, sz] of [[-0.95, 1.2], [0.85, -1.35]]) {
    const r = 0.13 + R() * 0.09;
    put(bag, 'rock', new THREE.SphereGeometry(r, 6, 4),
      M({ pos: [sx * s, yd[2] * 0.35, sz * s], scale: [1.4, 0.7, 1] }), 0x9c978e);
  }
  return { w: 1.7, l: 4.5, h: 1.0 };
}

// ------------------------------------------------------------ createProp ----
const BUILDERS = {
  boulder: buildBoulder, quad: buildQuad, moped: buildMoped, trailboat: buildTrailboat,
  upturnedboat: buildUpturnedBoat,
  crates: buildCrates, crane: buildCrane, flagpole: buildFlagpole, gull: buildGull, fence: buildFence,
};
export const PROP_TYPES = Object.keys(BUILDERS);

export function createProp(opts = {}) {
  const type = BUILDERS[opts.type] ? opts.type : 'boulder';
  const R = rng((Math.imul(opts.seed | 0, 2654435761) ^ 0x7d4a) >>> 0);
  const bag = new Bag();
  const size = BUILDERS[type](bag, R, opts) || { w: 1, l: 1, h: 1 };
  return { parts: bag.merge(), type, size };
}

// Merge many props into one geometry-per-material set: list of createProp
// results (or bare {key: geometry} dicts).
export function mergeProps(list) {
  return mergeBags(list.map((p) => (p && p.parts ? p.parts : p)));
}
