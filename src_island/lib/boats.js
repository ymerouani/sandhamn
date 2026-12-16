// Boats: modern Swedish archipelago only — day cruiser 7 m, open outboard 5 m,
// RIB 6 m, sailing yacht 10 m (aluminium mast, furled sail), work barge 14 m,
// and a white 30 m double-deck commuter ferry (long window bands, open aft
// deck, bow ramp, nav lights, no name, no logo).
// Hulls are lofted from cross-section stations (pointed bow, flare, transom),
// never boxes. createBoat({type, seed}) -> { parts:{key:geom}, type, length,
// beam, draft, mastH }; merge like houses: mergeBoats(list) + boatMaterials().
// bob(t, seed) -> {y, roll, pitch} moored-motion helper (metres / radians).
// Units: metres, +Y up, origin at the waterline, forward = +Z.
import * as THREE from 'three';
import {
  rng, C, lerp, clamp, vnoise3, paint, M, worldUV, Bag, mergeBags,
  lam, canvasTexture, grainTexture, weatherCol,
} from './util.js';

// ------------------------------------------------------------- textures ----
// Gelcoat: faint vertical weather streaks, tinted per boat by vertex colour.
const gelTex = grainTexture(60, 17, 0.05);

// Cabin glass: near-white with two diagonal reflections; paint darkens it.
const boatGlassTex = canvasTexture(64, 64, (ctx, w, h) => {
  const gr = ctx.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.6, '#edeef0'); gr.addColorStop(1, '#f6f5f2');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(w * 0.1, h); ctx.lineTo(w * 0.7, 0); ctx.stroke();
  ctx.strokeStyle = 'rgba(205,205,210,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(w * 0.45, h); ctx.lineTo(w, h * 0.15); ctx.stroke();
});

// Non-skid deck: fine speckle over a near-white field.
const nonskidTex = canvasTexture(64, 64, (ctx, w, h) => {
  const R = rng(23);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(120,120,118,${(0.05 + R() * 0.12).toFixed(3)})`;
    ctx.fillRect(R() * w, R() * h, 1 + R(), 1 + R());
  }
});

// Deck planking / teak: lines along u, so worldUV-x makes fore-aft planks.
const plankTex = canvasTexture(128, 128, (ctx, w, h) => {
  const R = rng(8);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i <= 6; i++) {
    ctx.fillStyle = 'rgba(60,44,30,0.30)';
    ctx.fillRect(i * (w / 6) - 1, 0, 2, h);
  }
  for (let s = 0; s < 60; s++) {
    const x = R() * w;
    ctx.strokeStyle = `rgba(90,70,50,${(R() * 0.08).toFixed(3)})`;
    ctx.lineWidth = 0.6 + R() * 1.6;
    ctx.beginPath(); ctx.moveTo(x, 0);
    for (let y = 0; y <= h; y += 16) ctx.lineTo(x + (R() - 0.5) * 3, y);
    ctx.stroke();
  }
});

// Sail canvas / cushions: fine weave.
const canvasTex = canvasTexture(64, 64, (ctx, w, h) => {
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(120,115,105,0.10)'; ctx.lineWidth = 1;
  for (let i = 0; i < w; i += 3) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke(); }
  for (let j = 0; j < h; j += 3) { ctx.beginPath(); ctx.moveTo(0, j); ctx.lineTo(w, j); ctx.stroke(); }
});

// Metres per texture repeat, per material key.
const UVS = { hull: 1.1, deck: 0.5, trim: 0.5, glass: 1.6, metal: 1.0, dark: 0.8, wood: 0.9, canvas: 0.5, lamp: 1.0 };

// ----------------------------------------------------------- materials ----
// One material per key for the WHOLE boat library: colour lives in vertex
// colours, so mergeBoats output renders with nine materials total.
export function boatMaterials() {
  return {
    hull: lam({ map: gelTex }),
    deck: lam({ map: nonskidTex }),
    trim: lam({ map: grainTexture(50, 3, 0.05) }),
    glass: lam({ map: boatGlassTex, emissive: 0x150d04 }),
    metal: lam({}),
    dark: lam({ map: grainTexture(70, 9, 0.12) }),
    wood: lam({ map: plankTex }),
    canvas: lam({ map: canvasTex, side: THREE.DoubleSide }),
    lamp: lam({ emissive: 0x2c2c2c }),
  };
}

// ---------------------------------------------------------------- bob ----
// Moored motion for one boat: gentle heave + roll + pitch, phases from seed.
// Apply as mesh.position.y += b.y; rotation.set(b.pitch, yaw, b.roll).
export function bob(t, seed = 0, amp = 1) {
  const ph = ((seed >>> 0) % 997) * 0.6180339;
  return {
    y: (Math.sin(t * 0.9 + ph) * 0.05 + Math.sin(t * 1.7 + ph * 1.7) * 0.022) * amp,
    roll: (Math.sin(t * 0.72 + ph * 1.31) * 0.021 + Math.sin(t * 1.55 + ph) * 0.009) * amp,
    pitch: (Math.sin(t * 0.58 + ph * 2.11) * 0.013 + Math.sin(t * 1.32 + ph * 0.8) * 0.005) * amp,
  };
}

// ------------------------------------------------------------- helpers ----
const ID = new THREE.Matrix4();
const _hv = new THREE.Vector3();
function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
function cyl(rT, rB, h, seg = 8) { return new THREE.CylinderGeometry(rT, rB, h, seg); }

function interp1(ts, vs, t) {
  const n = ts.length;
  if (t <= ts[0]) return vs[0];
  for (let i = 1; i < n; i++) {
    if (t <= ts[i]) { const f = (t - ts[i - 1]) / (ts[i] - ts[i - 1]); return vs[i - 1] + (vs[i] - vs[i - 1]) * f; }
  }
  return vs[n - 1];
}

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

// Board from p0 to p1, cross-section w x h.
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
function wire(bag, a, b, r = 0.012, col = 0xa9afb4) { return beam(bag, 'metal', a, b, r * 2, r * 2, col); }

// Chain of boards through a polyline (rails, lifelines, rub strakes).
function chain(bag, key, pts, w, h, col) {
  for (let i = 0; i < pts.length - 1; i++) beam(bag, key, pts[i], pts[i + 1], w, h, col);
}

// ------------------------------------------------------------- loft ----
// A hull/loft definition:
//   { L, t:[0..1 stations, stern..bow], w:[half-breadth], yk:[keel y],
//     yd:[deck y], prof:[[u,bFrac]...] piecewise, camber }
// u is height 0 (keel) .. 1 (sheer); b = w(t)*bFrac(u).
const zOf = (H, t) => -H.L / 2 + t * H.L;

// Side (and keel) surface, smooth-shaded. opt: u0/u1 range for stripes,
// off = outward offset (embossed stripes), bottom = keel flat panel.
function sideSheet(bag, H, key, col, opt = {}) {
  const u0 = opt.u0 ?? 0, u1 = opt.u1 ?? 1, off = opt.off ?? 0;
  const S = H.t.length;
  const pU = H.prof.map((p) => p[0]), pB = H.prof.map((p) => p[1]);
  const us = [u0];
  for (const u of pU) if (u > u0 + 1e-5 && u < u1 - 1e-5) us.push(u);
  us.push(u1);
  const fr = us.map((u) => interp1(pU, pB, u));
  const nU = us.length;
  const z = H.t.map((t) => zOf(H, t));
  const bOf = (i, j) => H.w[i] * fr[j] + off;
  const yOf = (i, j) => H.yk[i] + (H.yd[i] - H.yk[i]) * us[j];
  const pos = [], idx = [];
  const v = (x, y, zz) => { pos.push(x, y, zz); return pos.length / 3 - 1; };

  if (opt.bottom !== false) { // keel flat, normal -Y
    for (let i = 0; i < S - 1; i++) {
      const a = v(-bOf(i, 0), yOf(i, 0), z[i]), b = v(bOf(i, 0), yOf(i, 0), z[i]);
      const c = v(bOf(i + 1, 0), yOf(i + 1, 0), z[i + 1]), d = v(-bOf(i + 1, 0), yOf(i + 1, 0), z[i + 1]);
      idx.push(a, b, c, a, c, d);
    }
  }
  if (opt.sides !== false) {
    for (const side of [1, -1]) {
      const base = pos.length / 3;
      for (let i = 0; i < S; i++) for (let j = 0; j < nU; j++) v(side * bOf(i, j), yOf(i, j), z[i]);
      const at = (i, j) => base + i * nU + j;
      for (let i = 0; i < S - 1; i++) for (let j = 0; j < nU - 1; j++) {
        const p00 = at(i, j), p01 = at(i, j + 1), p10 = at(i + 1, j), p11 = at(i + 1, j + 1);
        if (side > 0) idx.push(p00, p01, p10, p10, p01, p11);
        else idx.push(p00, p10, p01, p10, p11, p01);
      }
    }
  }
  if (!pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return put(bag, key, g, ID, col);
}

// Flat mirror-symmetric cap closing a station loop (transom, stem, house ends).
function capAt(bag, H, i, key, col, hint) {
  const pts = [];
  for (const [u, bf] of H.prof) pts.push([H.w[i] * bf, H.yk[i] + (H.yd[i] - H.yk[i]) * u, zOf(H, H.t[i])]);
  for (let j = H.prof.length - 1; j >= 0; j--) {
    const [u, bf] = H.prof[j];
    pts.push([-H.w[i] * bf, H.yk[i] + (H.yd[i] - H.yk[i]) * u, zOf(H, H.t[i])]);
  }
  return poly(bag, key, pts, hint, ID, col);
}

// Cambered deck / roof plate across the full width.
function deckPlate(bag, H, key, col, camber = H.camber ?? 0) {
  const S = H.t.length;
  const pU = H.prof.map((p) => p[0]), pB = H.prof.map((p) => p[1]);
  const fTop = interp1(pU, pB, 1);
  const z = H.t.map((t) => zOf(H, t));
  const pos = [], idx = [];
  const v = (x, y, zz) => { pos.push(x, y, zz); return pos.length / 3 - 1; };
  for (let i = 0; i < S; i++) {
    const b = H.w[i] * fTop, y0 = H.yd[i];
    for (const j of [0, 1, 2]) v((j - 1) * b, y0 + (j === 1 ? camber : 0), z[i]);
  }
  const at = (i, j) => i * 3 + j;
  for (let i = 0; i < S - 1; i++) for (let j = 0; j < 2; j++) {
    idx.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return put(bag, key, g, ID, col);
}

// Full loft: sides + keel + transom + stem + deck. opt.transom=false to close
// both ends as a pointed stem.
function loftHull(bag, H, key, col, opt = {}) {
  sideSheet(bag, H, key, col, {});
  const iLast = H.t.length - 1;
  if (opt.transom !== false) capAt(bag, H, 0, key, col, [0, 0, -1]);
  capAt(bag, H, iLast, key, col, [0, 0, 1]);
  if (opt.deck !== false) deckPlate(bag, H, opt.deckKey || key, opt.deckCol || col);
}

// Boxy superstructure band standing on the hull: walls + end caps + roof.
function houseBand(bag, baseH, t0, t1, hwFn, y0Fn, y1Fn, col, opt = {}) {
  const t = [], w = [], yk = [], yd = [];
  const n = opt.segs ?? 5;
  for (let i = 0; i <= n; i++) {
    const tt = lerp(t0, t1, i / n);
    t.push(tt); w.push(hwFn(tt)); yk.push(y0Fn(tt) - 0.06); yd.push(y1Fn(tt));
  }
  const H2 = { L: baseH.L, t, w, yk, yd, prof: [[0, 1], [1, 1]], camber: opt.camber ?? 0.02 };
  sideSheet(bag, H2, opt.key || 'hull', col, { bottom: false });
  capAt(bag, H2, 0, opt.key || 'hull', col, [0, 0, -1]);
  capAt(bag, H2, t.length - 1, opt.key || 'hull', col, [0, 0, 1]);
  deckPlate(bag, H2, opt.roofKey || (opt.key || 'hull'), opt.roofCol || col, H2.camber);
  return H2;
}

// ------------------------------------------------- small furniture ----
function navLight(bag, x, y, z, hex) {
  put(bag, 'metal', cyl(0.022, 0.026, 0.09, 6), M({ pos: [x, y + 0.045, z] }), 0xb9bec4);
  put(bag, 'lamp', new THREE.SphereGeometry(0.055, 8, 6), M({ pos: [x, y + 0.13, z] }), hex);
}

function cleat(bag, x, y, z, rotY = 0) {
  put(bag, 'metal', box(0.07, 0.03, 0.22), M({ pos: [x, y + 0.02, z], rotY }), 0xc4c9cd);
  put(bag, 'metal', box(0.13, 0.03, 0.06), M({ pos: [x, y + 0.05, z], rotY }), 0xc4c9cd);
}

function fender(bag, x, yTop, z, len, r, col) {
  const dir = Math.sign(x) || 1;
  put(bag, 'metal', cyl(0.008, 0.008, 0.3, 4), M({ pos: [x, yTop - 0.12, z] }), 0x8f9398);
  put(bag, 'canvas', new THREE.CapsuleGeometry(r, len, 3, 8), M({ pos: [x, yTop - 0.28 - len / 2, z + dir * 0.02] }), col);
}

function seat(bag, x, y, z, w, d, col, back = 0) {
  put(bag, 'canvas', box(w, 0.09, d), M({ pos: [x, y + 0.16, z] }), col);
  put(bag, 'hull', box(w, 0.14, d * 0.8), M({ pos: [x, y + 0.07, z] }), 0xe8eae7);
  if (back) put(bag, 'canvas', box(w, 0.42, 0.09), M({ pos: [x, y + 0.4, z - d / 2 + 0.05], rot: [-0.14, 0, 0] }), col);
}

// Windscreen that grows OUT of the boat: its bottom line sits at the
// console's front face, buried at cap-top height so the pane never exits
// through the console top (a pane standing on the lid is a grey board on a
// tub), steeper than upright, a solid DARK sill bar on the bond line, and
// thin metal frame rails on top and sides. No wings, no floating board.
function windshield(bag, zc, y0, halfW, h, tilt, col, foot) {
  const dz = Math.tan(tilt) * h;
  const fw = Math.min(halfW, foot);
  const pane = (p) => poly(bag, 'glass', p, [0, 0.25, 1], ID, col);
  pane([[-fw, y0, zc], [fw, y0, zc], [fw, y0 + h, zc - dz], [-fw, y0 + h, zc - dz]]);
  chain(bag, 'dark', [[-fw, y0 + 0.02, zc], [fw, y0 + 0.02, zc]], 0.06, 0.1, 0x2f3337);
  chain(bag, 'metal', [[-fw, y0 + h, zc - dz], [fw, y0 + h, zc - dz]], 0.026, 0.026, 0xbcc1c6);
  for (const sx of [1, -1])
    chain(bag, 'metal', [[sx * fw, y0 + 0.04, zc], [sx * fw, y0 + h, zc - dz]], 0.026, 0.026, 0xbcc1c6);
}

// Transom-hung outboard: cowl, bracket, leg, gearcase, prop.
function outboard(bag, zTran, yDeck, R, big) {
  const s = big ? 1.18 : 1;
  const darkC = C(0x26292e), cowlC = R() < 0.45 ? C(0xe9ebee) : C(0x2c2f34);
  put(bag, 'dark', box(0.46 * s, 0.34 * s, 0.6 * s), M({ pos: [0, yDeck + 0.18, zTran - 0.34 * s], rot: [0.1, 0, 0] }), cowlC);
  put(bag, 'dark', box(0.3 * s, 0.2 * s, 0.34), M({ pos: [0, yDeck - 0.12, zTran - 0.16] }), darkC);
  put(bag, 'dark', box(0.14 * s, 0.62, 0.18), M({ pos: [0, -0.42, zTran - 0.26] }), darkC);
  put(bag, 'dark', box(0.13 * s, 0.16, 0.44), M({ pos: [0, -0.82 * s, zTran - 0.3] }), darkC);
  put(bag, 'metal', cyl(0.03, 0.1, 0.14, 8), M({ pos: [0, -0.86 * s, zTran - 0.58], rot: [Math.PI / 2, 0, 0] }), 0x9fa4a8);
  put(bag, 'trim', box(0.47 * s, 0.05, 0.61 * s), M({ pos: [0, yDeck + 0.34 * s, zTran - 0.34 * s] }), darkC);
}

// ------------------------------------------------------------- paint fns ----
// Gelcoat: clean above, grime band at the waterline, antifouling below.
function hullPaint(base, anti) {
  const grime = C(0x9aa1a6);
  return (x, y, z) => {
    // grime hugs the waterline only (0-0.45 m): the side above stays clean
    let c = weatherCol(base, base.clone().lerp(grime, 0.5), 0.0, 0.45, y);
    if (y < 0.02) c = anti.clone();
    else if (y < 0.17) c = anti.clone().lerp(c, (y - 0.02) / 0.15);
    c.multiplyScalar(1 + (vnoise3(x * 0.9 + 1.7, y * 1.3, z * 0.9 - 3.1) - 0.5) * 0.05);
    return c;
  };
}
function speckle(base, amt = 0.06) {
  return (x, y, z) => base.clone().multiplyScalar(1 + (vnoise3(x * 2.1 + 0.7, y * 2.4, z * 2.1) - 0.5) * amt * 2);
}
function darkPaint(base) {
  return (x, y, z) => {
    const c = weatherCol(base, base.clone().multiplyScalar(0.6), -0.1, 0.8, y);
    return c.multiplyScalar(1 + (vnoise3(x * 2.6, y * 3.1 + 2.2, z * 2.6) - 0.5) * 0.14);
  };
}
function glassPaint() {
  const dk = C(0x6b7683), deep = C(0x4b5563); // lighter smoky: recedes against the white hull
  return (x, y, z) => dk.clone().lerp(deep, 0.25 + vnoise3(x * 1.5, y * 1.5 + 5, z * 1.5) * 0.75);
}

// ----------------------------------------------------------- hull defs ----
const PLAN = [[0, 0.22], [0.42, 0.86], [0.46, 0.9], [0.75, 0.96], [1, 1]];      // planing vee + chine
const ROUND = [[0, 0.32], [0.5, 0.96], [0.72, 1], [1, 0.95]];                    // round bilge
const RIBP = [[0, 0.16], [0.45, 0.82], [0.5, 0.88], [1, 1]];                     // deep vee
const BARGEP = [[0, 0.9], [0.32, 0.98], [0.4, 1], [1, 1]];                       // bevelled box
const FERRYP = [[0, 0.42], [0.4, 0.92], [0.68, 1], [1, 0.97]];                   // full round

const SPECS = {
  cruiser: {
    name: 'day-cruiser-7', L: 7, camber: 0.05, mastH: 0, draft: 0.82, beam: 2.5,
    t: [0, 0.12, 0.28, 0.45, 0.62, 0.78, 0.9, 0.97, 1],
    w: [1.02, 1.18, 1.25, 1.2, 1.08, 0.86, 0.55, 0.22, 0.02],
    yk: [-0.78, -0.82, -0.82, -0.76, -0.64, -0.46, -0.24, -0.02, 0.3],
    yd: [0.92, 0.98, 1.04, 1.12, 1.2, 1.28, 1.36, 1.42, 1.48],
    prof: PLAN,
  },
  outboard: {
    name: 'open-outboard-5', L: 5, camber: 0.04, mastH: 0, draft: 0.46, beam: 2.1,
    t: [0, 0.15, 0.35, 0.58, 0.78, 0.92, 1],
    w: [0.92, 1.02, 1.05, 0.98, 0.8, 0.45, 0.02],
    yk: [-0.38, -0.44, -0.46, -0.4, -0.28, -0.12, 0.22],
    yd: [0.7, 0.76, 0.8, 0.88, 0.98, 1.1, 1.28],
    prof: PLAN,
  },
  rib: {
    name: 'rib-6', L: 6, camber: 0, mastH: 0, draft: 0.72, beam: 2.6,
    t: [0, 0.15, 0.35, 0.58, 0.8, 0.94, 1],
    w: [0.88, 0.98, 1.02, 0.94, 0.7, 0.35, 0.02],
    yk: [-0.62, -0.7, -0.72, -0.62, -0.42, -0.15, 0.18],
    yd: [0.62, 0.66, 0.7, 0.78, 0.9, 1.02, 1.2],
    prof: RIBP,
  },
  sail: {
    name: 'sailing-yacht-10', L: 10, camber: 0.06, mastH: 13.8, draft: 2.15, beam: 3.3,
    t: [0, 0.12, 0.3, 0.52, 0.72, 0.9, 1],
    w: [0.82, 1.28, 1.62, 1.58, 1.28, 0.68, 0.025],
    yk: [-1.02, -1.1, -1.12, -1.02, -0.82, -0.5, -0.02],
    yd: [0.92, 0.98, 1.08, 1.18, 1.32, 1.48, 1.7],
    prof: ROUND,
  },
  barge: {
    name: 'work-barge-14', L: 14, camber: 0, mastH: 0, draft: 0.82, beam: 4.2,
    t: [0, 0.5, 0.86, 0.96, 1],
    w: [2.1, 2.08, 1.98, 1.5, 0.5],
    yk: [-0.8, -0.82, -0.8, -0.55, -0.15],
    yd: [0.55, 0.58, 0.6, 0.72, 0.82],
    prof: BARGEP,
  },
  ferry: {
    name: 'commuter-ferry-30', L: 30, camber: 0.08, mastH: 0, draft: 1.8, beam: 7,
    t: [0, 0.15, 0.4, 0.62, 0.78, 0.9, 0.97, 1],
    w: [2.62, 3.35, 3.5, 3.3, 2.7, 1.7, 0.75, 0.05],
    yk: [-1.55, -1.72, -1.78, -1.65, -1.35, -0.8, -0.1, 0.35],
    yd: [1.7, 1.82, 1.92, 2.05, 2.25, 2.5, 2.75, 2.95],
    prof: FERRYP,
  },
};
export const BOAT_TYPES = Object.keys(SPECS);

// Shared per-boat colour set; per-boat hues live in vertex colours so every
// boat can merge into the same nine materials.
function makeCol(type, R) {
  const col = {};
  if (type === 'barge') {
    col.hull = hullPaint(C(0x2e3236), C(0x3d2b24));
    col.trimC = C(0xd8b23a);
    col.houseC = speckle(C(0xeceeeb));
    col.deck = darkPaint(C(0x54585c));
  } else if (type === 'ferry') {
    col.hull = hullPaint(C(0xf4f5f3), C(0x5f3a33));
    col.trimC = C(0x1f4e79);
    col.houseC = speckle(C(0xf4f5f3));
    col.deck = darkPaint(C(0x9aa0a2));
  } else {
    const navy = type === 'sail' && R() < 0.3;
    col.hull = hullPaint(navy ? C(0x22344c) : C(0xf2f3f1), navy ? C(0x22344c) : C(0x3c4654));
    col.trimC = C(navy ? 0xe6e8e6 : [0x1f4e79, 0x9a2f2f, 0x1f6f63, 0x2b2f36][(R() * 4) | 0]);
    col.houseC = speckle(C(0xeef0ee));
    col.deck = speckle(C(0xc7c9c6));
  }
  col.glass = glassPaint();
  col.cush = C(0xd7d9d6);
  col.teak = speckle(C(0xb0895a), 0.09);
  col.rub = darkPaint(C(0x232629));
  return col;
}

// Deck helpers on a hull definition.
const ydAt = (H, t) => interp1(H.t, H.yd, t);
const wAt = (H, t) => interp1(H.t, H.w, t);

// Gunwale polyline (both sides) sampled between t0..t1.
function sheerPts(H, t0, t1, n, up, out) {
  const a = [], b = [];
  for (let i = 0; i <= n; i++) {
    const t = lerp(t0, t1, i / n);
    a.push([wAt(H, t) + out, ydAt(H, t) + up, zOf(H, t)]);
    b.push([-(wAt(H, t) + out), ydAt(H, t) + up, zOf(H, t)]);
  }
  return { stbd: a, port: b };
}

// -------------------------------------------------------- day cruiser ----
function buildCruiser(bag, H, R, col) {
  const L = H.L;
  loftHull(bag, H, 'hull', col.hull, { deckKey: 'deck', deckCol: col.deck });
  sideSheet(bag, H, 'trim', col.trimC, { u0: 0.6, u1: 0.7, off: 0.012, bottom: false });
  // rubrail + sheer stanchion caps
  const sh = sheerPts(H, 0.02, 0.97, 12, 0.03, 0.03);
  chain(bag, 'metal', sh.stbd, 0.05, 0.055, 0xbcc1c6);
  chain(bag, 'metal', sh.port, 0.05, 0.055, 0xbcc1c6);

  // cockpit tub
  const z0 = -L / 2 + 0.3, z1 = -0.15, yC = ydAt(H, 0.28);
  put(bag, 'dark', box(1.6, 0.05, z1 - z0), M({ pos: [0, yC - 0.3, (z0 + z1) / 2] }), col.deck);
  for (const sx of [1, -1]) put(bag, 'deck', box(0.1, 0.3, z1 - z0), M({ pos: [sx * 0.85, yC - 0.15, (z0 + z1) / 2] }), col.deck);

  // seats, console, wheel, windscreen
  seat(bag, 0, yC - 0.28, z0 + 0.35, 1.7, 0.5, col.cush, 0);
  seat(bag, -0.42, yC - 0.26, -0.05, 0.56, 0.54, col.cush, 1);
  seat(bag, 0.42, yC - 0.26, -0.05, 0.56, 0.54, col.cush, 1);
  const zc = 0.62, yc = ydAt(H, 0.58);
  put(bag, 'hull', box(0.95, 0.72, 0.66), M({ pos: [0, yc + 0.36, zc] }), col.houseC);
  put(bag, 'dark', box(0.95, 0.06, 0.66), M({ pos: [0, yc + 0.73, zc] }), col.rub);
  put(bag, 'metal', new THREE.TorusGeometry(0.17, 0.02, 6, 14), M({ pos: [-0.3, yc + 0.55, zc + 0.32], rot: [-1.05, 0, 0] }), 0x2c2f33);
  windshield(bag, zc + 0.35, yc + 0.74, 0.43, 0.4, 0.5, col.glass, 0.475);

  // bow sunpad + cleats + anchor pocket hint
  const yB = ydAt(H, 0.88);
  put(bag, 'canvas', box(1.15, 0.14, 1.05), M({ pos: [0, yB + 0.05, 2.15], rot: [Math.atan2(0.16, 1), 0, 0] }), col.cush);
  cleat(bag, -0.6, yB + 0.1, 2.62, 0.5); cleat(bag, 0.6, yB + 0.1, 2.62, -0.5);
  cleat(bag, -0.8, yC + 0.05, -2.6, 0); cleat(bag, 0.8, yC + 0.05, -2.6, 0);

  // bow rail
  const rp = [[-0.55, yB + 0.02, 2.9], [-0.42, yB + 0.4, 3.12], [0, yB + 0.48, 3.2], [0.42, yB + 0.4, 3.12], [0.55, yB + 0.02, 2.9]];
  chain(bag, 'metal', rp, 0.034, 0.034, 0xc4c9cd);
  for (const p of [[-0.55, 2.9], [0.55, 2.9]]) put(bag, 'metal', cyl(0.02, 0.022, 0.3, 6), M({ pos: [p[0], yB + 0.15, p[1]] }), 0xc4c9cd);

  // sterndrive
  const zT = -L / 2;
  put(bag, 'dark', box(0.5, 0.3, 0.3), M({ pos: [0, yC - 0.2, zT + 0.14] }), col.rub);
  put(bag, 'dark', box(0.16, 0.55, 0.2), M({ pos: [0, -0.5, zT - 0.12] }), col.rub);
  put(bag, 'dark', box(0.12, 0.14, 0.5), M({ pos: [0, -0.78, zT - 0.24] }), col.rub);
  put(bag, 'metal', cyl(0.03, 0.16, 0.1, 8), M({ pos: [0, -0.78, zT - 0.52], rot: [Math.PI / 2, 0, 0] }), 0x9fa4a8);

  navLight(bag, -0.6, yB + 0.12, 2.72, 0xd23b2f);
  navLight(bag, 0.6, yB + 0.12, 2.72, 0x2fae4a);
  navLight(bag, 0, yC + 0.02, zT + 0.2, 0xf2f0e6);
  for (const z of [-1.4, 0.9]) for (const sx of [1, -1]) fender(bag, sx * (wAt(H, (z + L / 2) / L) + 0.12), ydAt(H, (z + L / 2) / L) - 0.02, z, 0.42, 0.075, C(0xe8e8e3));
}

// ------------------------------------------------------ open outboard ----
function buildOutboard(bag, H, R, col) {
  const L = H.L;
  loftHull(bag, H, 'hull', col.hull, { deckKey: 'deck', deckCol: col.deck });
  sideSheet(bag, H, 'trim', col.trimC, { u0: 0.6, u1: 0.7, off: 0.012, bottom: false });
  const sh = sheerPts(H, 0.02, 0.96, 10, 0.03, 0.02);
  chain(bag, 'dark', sh.stbd, 0.06, 0.06, col.rub);
  chain(bag, 'dark', sh.port, 0.06, 0.06, col.rub);

  // open cockpit: recessed floor, forward + aft benches
  const z0 = -L / 2 + 0.35, z1 = 1.35, yC = ydAt(H, 0.4);
  put(bag, 'dark', box(1.5, 0.05, z1 - z0), M({ pos: [0, yC - 0.22, (z0 + z1) / 2] }), col.deck);
  seat(bag, 0, yC - 0.22, 1.42, 1.55, 0.45, col.cush, 0);
  seat(bag, 0, yC - 0.22, -1.55, 1.55, 0.45, col.cush, 0);

  // small console with windscreen + tiller + fuel tank
  const zc = 0.45, yc = ydAt(H, 0.68);
  put(bag, 'hull', box(0.55, 0.62, 0.45), M({ pos: [0, yc + 0.31, zc] }), col.houseC);
  windshield(bag, zc + 0.245, yc + 0.60, 0.275, 0.3, 0.55, col.glass, 0.275);
  beam(bag, 'dark', [0, yc + 0.5, zc - 0.35], [0, yc + 0.42, -2.0], 0.05, 0.06, col.rub);
  put(bag, 'dark', box(0.55, 0.4, 0.38), M({ pos: [0.38, yC - 0.05, -1.0], rotY: 0.12 }), C(0x2f3a4d));

  // grab rails + cleats + bow light
  const yB = ydAt(H, 0.86);
  for (const sx of [1, -1]) chain(bag, 'metal', [[sx * wAt(H, 0.82), ydAt(H, 0.82) + 0.1, zOf(H, 0.82)], [sx * wAt(H, 0.92), ydAt(H, 0.92) + 0.16, zOf(H, 0.92)]], 0.03, 0.03, 0xc4c9cd);
  cleat(bag, -0.5, yB + 0.06, 1.85, 0.4); cleat(bag, 0.5, yB + 0.06, 1.85, -0.4);
  cleat(bag, -0.72, yC + 0.03, -2.2, 0); cleat(bag, 0.72, yC + 0.03, -2.2, 0);
  navLight(bag, 0, yB + 0.1, 1.98, 0xf2f0e6);
  navLight(bag, -0.52, yB + 0.08, 1.55, 0xd23b2f);
  navLight(bag, 0.52, yB + 0.08, 1.55, 0x2fae4a);
  outboard(bag, -L / 2, ydAt(H, 0), R, false);
  for (const sx of [1, -1]) fender(bag, sx * (wAt(H, 0.3) + 0.11), ydAt(H, 0.3) - 0.02, zOf(H, 0.3), 0.36, 0.07, C(0x30343a));
}

// ---------------------------------------------------------------- RIB ----
function tube(bag, key, path, r, col, { seg = 10, rr = 1, caps = false } = {}) {
  const pos = [], idx = [];
  const rings = [];
  for (let i = 0; i < path.length; i++) {
    const pv = path[Math.max(0, i - 1)], nx = path[Math.min(path.length - 1, i + 1)];
    let tx = nx[0] - pv[0], tz = nx[2] - pv[2];
    const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    const sx = tz, sz = -tx; // outward side of travel direction
    const base = pos.length / 3;
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      pos.push(path[i][0] + sx * r * rr * Math.cos(a), path[i][1] + r * rr * Math.sin(a), path[i][2] + sz * r * rr * Math.cos(a));
    }
    rings.push(base);
  }
  const at = (i, k) => rings[i] + k;
  for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < seg; k++)
    idx.push(at(i, k), at(i, k + 1), at(i + 1, k), at(i + 1, k), at(i, k + 1), at(i + 1, k + 1));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  put(bag, key, g, ID, col);
  if (caps) {
    for (const [ring, hint] of [[rings[0], [0, 0, -1]], [rings[rings.length - 1], [0, 0, -1]]]) {
      const pts = [];
      for (let k = 0; k < seg; k++) {
        const o = (ring + k) * 3;
        pts.push([pos[o], pos[o + 1], pos[o + 2]]);
      }
      poly(bag, key, pts, hint, ID, col);
    }
  }
}

function buildRib(bag, H, R, col) {
  const L = H.L;
  loftHull(bag, H, 'hull', col.hull, { deckKey: 'dark', deckCol: col.deck });
  const tubeC = (x, y, z) => weatherCol(C(0x4b5056), C(0x2c3034), -0.15, 0.95, y);

  // continuous collar: starboard -> bow arc -> port, closed at the transom
  const path = [];
  const tE = 0.86, nS = 12;
  for (let i = 0; i <= nS; i++) {
    const t = (i / nS) * tE;
    path.push([wAt(H, t) + 0.05, ydAt(H, t) - 0.02, zOf(H, t)]);
  }
  const wE = path[path.length - 1][0], zE = path[path.length - 1][2], yE = path[path.length - 1][1];
  const arc = L / 2 - zE + 0.12;
  for (let a = 1; a < 8; a++) {
    const th = (a / 8) * Math.PI;
    path.push([wE * Math.cos(th), yE, zE + arc * Math.sin(th)]);
  }
  for (let i = path.length - 9; i >= 0; i--) path.push([-path[i][0], path[i][1], path[i][2]]);
  tube(bag, 'dark', path, 0.29, tubeC, { seg: 10, caps: true });

  // chamber seams
  for (const t of [0.1, 0.42, 0.7]) {
    const segPath = [];
    for (const dt of [-0.035, 0, 0.035]) {
      const tt = clamp(t + dt, 0.01, tE);
      segPath.push([wAt(H, tt) + 0.05, ydAt(H, tt) - 0.02, zOf(H, tt)]);
    }
    tube(bag, 'dark', segPath, 0.29, C(0x33373c), { seg: 10, rr: 1.05 });
    const m = [];
    for (let i = segPath.length - 1; i >= 0; i--) m.push([-segPath[i][0], segPath[i][1], segPath[i][2]]);
    tube(bag, 'dark', m, 0.29, C(0x33373c), { seg: 10, rr: 1.05 });
  }

  // grab line along the collar tops
  for (const dir of [1, -1]) {
    const g = [];
    for (let i = 0; i <= 10; i++) {
      const t = lerp(0.03, 0.84, i / 10);
      g.push([dir * (wAt(H, t) + 0.05 + 0.3), ydAt(H, t) + 0.14, zOf(H, t)]);
    }
    chain(bag, 'trim', g, 0.035, 0.035, C(0x2a2d31));
  }

  // furniture: aft bench, console, bow cushion, transom board
  const yC = ydAt(H, 0.16);
  seat(bag, 0, yC - 0.08, -2.25, 1.5, 0.42, col.cush, 0);
  put(bag, 'wood', box(1.15, 0.5, 0.06), M({ pos: [0, yC + 0.2, -L / 2 + 0.1] }), col.teak);
  const zc = 0.7, yc = ydAt(H, 0.52);
  put(bag, 'hull', box(0.6, 0.7, 0.5), M({ pos: [0, yc + 0.35, zc] }), col.houseC);
  windshield(bag, zc + 0.27, yc + 0.68, 0.30, 0.32, 0.55, col.glass, 0.30);
  put(bag, 'canvas', box(1.15, 0.12, 0.95), M({ pos: [0, ydAt(H, 0.86) + 0.06, 1.95], rot: [0.16, 0, 0] }), col.cush);
  cleat(bag, -0.4, ydAt(H, 0.92) + 0.05, 2.2, 0.5); cleat(bag, 0.4, ydAt(H, 0.92) + 0.05, 2.2, -0.5);
  navLight(bag, 0, ydAt(H, 0.92) + 0.1, 2.32, 0xf2f0e6);
  outboard(bag, -L / 2, ydAt(H, 0), R, true);
  for (const sx of [1, -1]) fender(bag, sx * (wAt(H, 0.28) + 0.4), ydAt(H, 0.28) + 0.2, zOf(H, 0.28), 0.34, 0.065, C(0x30343a));
}

// ---------------------------------------------------- sailing yacht ----
function buildSail(bag, H, R, col) {
  const L = H.L;
  loftHull(bag, H, 'hull', col.hull, { deckKey: 'deck', deckCol: col.deck });
  sideSheet(bag, H, 'trim', col.trimC, { u0: 0.86, u1: 0.94, off: 0.012, bottom: false });

  // fin keel + bulb + rudder
  const keelSec = [[1.35, 0.05], [-1.45, 0.05], [-1.12, -1.0], [-0.55, -2.0], [0.15, -2.0], [0.88, -1.1]];
  for (const sx of [1, -1]) {
    poly(bag, 'dark', keelSec.map(([z, y]) => [sx * 0.05, y, z]), [sx, 0, 0], ID, C(0x2b2e33));
    poly(bag, 'dark', [[sx * 0.035, 0.08, -4.05], [sx * 0.035, 0.08, -4.62], [sx * 0.035, -1.32, -4.78], [sx * 0.035, -1.32, -4.3]], [sx, 0, 0], ID, C(0x2b2e33));
  }
  put(bag, 'dark', box(0.3, 0.36, 1.0), M({ pos: [0, -2.06, -0.22] }), C(0x24272b));
  put(bag, 'dark', box(0.22, 0.3, 0.6), M({ pos: [0, -1.35, -4.5] }), C(0x24272b));
  put(bag, 'metal', cyl(0.05, 0.05, 0.9, 6), M({ pos: [0, -0.36, -4.35] }), 0x9fa4a8);

  // cabin trunk + portlights + coach roof hatch
  const hw = (t) => 0.95, y0 = (t) => ydAt(H, t), y1 = (t) => ydAt(H, t) + 0.44;
  houseBand(bag, H, 0.36, 0.7, hw, y0, y1, col.houseC, { segs: 4, roofCol: col.houseC });
  for (const sx of [1, -1]) for (let i = 0; i < 3; i++) {
    const z = lerp(-1.15, 0.95, i / 2), t = (z + L / 2) / L, x = hw(t) + 0.012;
    poly(bag, 'glass', [[sx * x, ydAt(H, t) + 0.14, z - 0.3], [sx * x, ydAt(H, t) + 0.14, z + 0.3], [sx * x, ydAt(H, t) + 0.36, z + 0.3], [sx * x, ydAt(H, t) + 0.36, z - 0.3]], [sx, 0, 0], ID, col.glass);
  }
  {
    const zh = 2.05, th = (zh + L / 2) / L, yh = ydAt(H, th) + 0.07;
    poly(bag, 'glass', [[-0.42, yh, zh - 0.32], [0.42, yh, zh - 0.32], [0.42, yh, zh + 0.32], [-0.42, yh, zh + 0.32]], [0, 1, 0], ID, col.glass);
    chain(bag, 'metal', [[-0.44, yh + 0.015, zh - 0.34], [0.44, yh + 0.015, zh - 0.34], [0.44, yh + 0.015, zh + 0.34], [-0.44, yh + 0.015, zh + 0.34], [-0.44, yh + 0.015, zh - 0.34]], 0.045, 0.03, 0xbcc1c6);
  }

  // mast, boom, furled sail, spreaders, standing rigging
  const zM = zOf(H, 0.62), yM = ydAt(H, 0.62) + 0.46, mH = 13.8;
  put(bag, 'hull', box(0.3, 0.1, 0.3), M({ pos: [0, yM - 0.02, zM] }), col.houseC);
  put(bag, 'metal', cyl(0.045, 0.075, mH, 8), M({ pos: [0, yM + mH / 2, zM] }), speckle(C(0xc6cace)));
  const yBm = yM + 3.55;
  put(bag, 'metal', cyl(0.05, 0.055, 4.3, 8), M({ pos: [0, yBm, zM - 2.25], rot: [Math.PI / 2, 0, 0] }), speckle(C(0xc6cace)));
  put(bag, 'canvas', cyl(0.2, 0.16, 3.85, 8), M({ pos: [0, yBm + 0.24, zM - 2.2], rot: [Math.PI / 2, 0, 0] }),
    (x, y, z) => weatherCol(C(0xe9e4d6), C(0xcfc9b6), yBm, yBm + 0.45, y));
  for (const zc of [zM - 0.27, zM - 4.13])
    put(bag, 'canvas', cyl(0.2, 0.03, 0.36, 6), M({ pos: [0, yBm + 0.24, zc], rot: [Math.PI / 2, 0, 0] }), C(0xe0dbcc));
  for (const [h, w] of [[5.4, 1.05], [9.1, 0.8]]) {
    put(bag, 'metal', box(w, 0.035, 0.045), M({ pos: [0, yM + h, zM - 0.05], rot: [0, 0, Math.PI / 2] }), 0xb4bac0);
    for (const sx of [1, -1]) {
      wire(bag, [sx * w / 2, yM + h, zM - 0.05], [sx * wAt(H, 0.33), ydAt(H, 0.33) + 0.05, zOf(H, 0.33)]);
      wire(bag, [sx * w / 2, yM + h * 0.72, zM - 0.05], [sx * wAt(H, 0.33), ydAt(H, 0.33) + 0.05, zOf(H, 0.33)]);
    }
  }
  const yTop = yM + mH - 0.05;
  wire(bag, [0, yTop, zM + 0.02], [0, ydAt(H, 0.985) + 0.05, zOf(H, 0.985)]);            // forestay
  for (const sx of [1, -1]) wire(bag, [0, yTop, zM - 0.02], [sx * 0.7, ydAt(H, 0.03), zOf(H, 0.03)]); // backstays

  // boom-end support (lazy jacks), tiller, cockpit, benches, winches
  for (const sx of [1, -1]) {
    wire(bag, [sx * 0.4, yM + 5.4, zM], [0, yBm + 0.42, zM - 4.2]);
    put(bag, 'metal', cyl(0.085, 0.07, 0.16, 8), M({ pos: [sx * 0.62, ydAt(H, 0.55) + 0.08, zM - 0.55] }), speckle(C(0xb9bec4)));
  }
  const zC0 = -4.05, yCk = ydAt(H, 0.12);
  put(bag, 'dark', box(1.7, 0.05, 2.5), M({ pos: [0, yCk - 0.26, zC0 + 1.2] }), col.deck);
  for (const zz of [zC0 + 0.35, zC0 + 1.35]) put(bag, 'wood', box(1.7, 0.07, 0.3), M({ pos: [0, yCk - 0.06, zz] }), col.teak);
  beam(bag, 'wood', [0, yCk + 0.28, zC0 - 0.15], [0, yCk + 0.52, zC0 + 0.75], 0.055, 0.05, col.teak);
  {
    const zA = zOf(H, 0.36) - 0.01, yA = ydAt(H, 0.36);
    poly(bag, 'dark', [[-0.6, yA + 0.04, zA], [0.6, yA + 0.04, zA], [0.6, yA + 0.5, zA], [-0.6, yA + 0.5, zA]], [0, 0, -1], ID, C(0x23262a));
  }

  // stanchions + double lifelines, pulpits
  const lifeline = (up) => {
    const { stbd, port } = sheerPts(H, 0.05, 0.96, 10, up, -0.06);
    const bow = [0, ydAt(H, 0.985) + up, zOf(H, 0.985)];
    chain(bag, 'metal', [...stbd, bow, ...port.slice().reverse()], 0.014, 0.014, 0xc4c9cd);
  };
  lifeline(0.3); lifeline(0.16);
  for (const t of [0.08, 0.25, 0.42, 0.8]) for (const sx of [1, -1])
    put(bag, 'metal', cyl(0.016, 0.018, 0.32, 6), M({ pos: [sx * (wAt(H, t) - 0.06), ydAt(H, t) + 0.16, zOf(H, t)] }), 0xc4c9cd);
  put(bag, 'metal', new THREE.TorusGeometry(0.16, 0.016, 6, 14), M({ pos: [0, ydAt(H, 0.95) + 0.32, zOf(H, 0.93)], rot: [Math.PI / 2, 0, 0] }), 0xc4c9cd);

  // fenders + cleats + stern light
  for (const z of [-1.2, 0.6, 2.0]) for (const sx of [1, -1])
    fender(bag, sx * (wAt(H, (z + L / 2) / L) + 0.16), ydAt(H, (z + L / 2) / L) + 0.02, z, 0.5, 0.085, C(0xf0efe8));
  cleat(bag, -0.5, ydAt(H, 0.94) + 0.02, zOf(H, 0.9), 0.4); cleat(bag, 0.5, ydAt(H, 0.94) + 0.02, zOf(H, 0.9), -0.4);
  cleat(bag, -0.55, ydAt(H, 0.03) + 0.02, zOf(H, 0.03), 0); cleat(bag, 0.55, ydAt(H, 0.03) + 0.02, zOf(H, 0.03), 0);
  navLight(bag, 0, ydAt(H, 0) + 0.05, -L / 2 + 0.18, 0xf2f0e6);
}

// ------------------------------------------------------- work barge ----
function buildBarge(bag, H, R, col) {
  const L = H.L;
  loftHull(bag, H, 'hull', col.hull, { deckKey: 'wood', deckCol: col.teak });
  sideSheet(bag, H, 'dark', col.rub, { u0: 0.55, u1: 0.8, off: 0.04, bottom: false }); // scuff band
  sideSheet(bag, H, 'trim', col.trimC, { u0: 0.86, u1: 0.96, off: 0.015, bottom: false });

  // wheelhouse aft
  const hw = (t) => 1.3, y0 = (t) => ydAt(H, t), y1 = (t) => ydAt(H, t) + 2.1;
  houseBand(bag, H, 0.08, 0.3, hw, y0, y1, col.houseC, { segs: 3, roofKey: 'dark', roofCol: darkPaint(C(0x7a7f83)) });
  {
    const zf = zOf(H, 0.3), yb = ydAt(H, 0.3) + 1.2;
    poly(bag, 'glass', [[-1.0, yb, zf + 0.02], [1.0, yb, zf + 0.02], [1.0, yb + 0.75, zf + 0.02], [-1.0, yb + 0.75, zf + 0.02]], [0, 0, 1], ID, col.glass);
    for (const sx of [1, -1]) {
      poly(bag, 'glass', [[sx * (hw(0.2) + 0.015), ydAt(H, 0.2) + 1.25, zOf(H, 0.2) - 0.5], [sx * (hw(0.2) + 0.015), ydAt(H, 0.2) + 1.25, zOf(H, 0.2) + 0.35], [sx * (hw(0.2) + 0.015), ydAt(H, 0.2) + 1.95, zOf(H, 0.2) + 0.35], [sx * (hw(0.2) + 0.015), ydAt(H, 0.2) + 1.95, zOf(H, 0.2) - 0.5]], [sx, 0, 0], ID, col.glass);
    }
    put(bag, 'dark', box(0.85, 1.8, 0.06), M({ pos: [-hw(0.18) - 0.02, ydAt(H, 0.18) + 0.9, zOf(H, 0.18)] , rotY: Math.PI / 2 }), C(0x39434c));
    put(bag, 'metal', cyl(0.05, 0.045, 2.6, 6), M({ pos: [1.05, ydAt(H, 0.1) + 3.1, zOf(H, 0.12)] }), darkPaint(C(0x6a6f74)));
    navLight(bag, 0, ydAt(H, 0.3) + 2.15, zf, 0xf2f0e6);
  }

  // mooring bits fore + aft
  for (const t of [0.04, 0.94]) for (const sx of [-0.8, 0.8]) {
    put(bag, 'dark', box(0.34, 0.12, 0.5), M({ pos: [sx, ydAt(H, t) + 0.06, zOf(H, t)] }), darkPaint(C(0x3c4148)));
    put(bag, 'metal', cyl(0.07, 0.07, 0.34, 8), M({ pos: [sx, ydAt(H, t) + 0.26, zOf(H, t) - 0.12], rot: [0.5, 0, 0] }), 0x8f949a);
    put(bag, 'metal', cyl(0.07, 0.07, 0.34, 8), M({ pos: [sx, ydAt(H, t) + 0.26, zOf(H, t) + 0.12], rot: [-0.5, 0, 0] }), 0x8f949a);
  }

  // tire fenders + cargo: gravel dome, pipe stack, hatch covers
  for (const [t, sx] of [[0.4, 1], [0.62, 1], [0.4, -1], [0.62, -1]]) {
    const x = sx * (wAt(H, t) + 0.14);
    wire(bag, [x, ydAt(H, t) + 0.1, zOf(H, t)], [x, 0.42, zOf(H, t)], 0.014);
    put(bag, 'dark', new THREE.TorusGeometry(0.3, 0.11, 6, 12), M({ pos: [x, 0.1, zOf(H, t)], rotY: Math.PI / 2 }), darkPaint(C(0x1f2225)));
  }
  {
    const zc = zOf(H, 0.75);
    put(bag, 'dark', new THREE.SphereGeometry(1, 12, 8), M({ pos: [0, ydAt(H, 0.75) - 0.25, zc], scale: [1.5, 0.55, 2.3] }),
      (x, y, z) => { const c = C(0x8b8377); c.multiplyScalar(0.82 + vnoise3(x * 2.2, y * 3.4, z * 2.2) * 0.36); return c; });
    const zp = zOf(H, 0.45);
    for (let r = 0; r < 2; r++) for (let k = 0; k <= 2 - r; k++)
      put(bag, 'metal', cyl(0.14, 0.14, 4.6, 8), M({ pos: [-1.5 + r * 0.15 + k * 0.3, ydAt(H, 0.45) + 0.14 + r * 0.26, zp], rot: [Math.PI / 2, 0, 0] }), darkPaint(C(0x55504a)));
    put(bag, 'dark', box(1.1, 0.09, 2.2), M({ pos: [1.4, ydAt(H, 0.55) + 0.04, zOf(H, 0.55)] }), darkPaint(C(0x4d5155)));
  }
  for (const sx of [1, -1]) cleat(bag, sx * 1.6, ydAt(H, 0.9) + 0.02, zOf(H, 0.9), 0);
}

// ------------------------------------------------------- ferry 30 m ----
function buildFerry(bag, H, R, col) {
  const L = H.L;
  loftHull(bag, H, 'hull', col.hull, { deckKey: 'deck', deckCol: col.deck });
  // black rub strakes along the topsides
  for (const [u0, u1] of [[0.4, 0.5], [0.55, 0.62]])
    sideSheet(bag, H, 'dark', col.rub, { u0, u1, off: 0.05, bottom: false });
  // bulbous bow
  put(bag, 'hull', new THREE.SphereGeometry(0.72, 10, 8), M({ pos: [0, -1.32, L / 2 - 0.45], scale: [0.55, 0.6, 1.05] }), col.hull);

  // main deckhouse with the long window bands
  const hw1 = (t) => Math.max(wAt(H, t) * 0.9 - 0.1, 1.4);
  const y0 = (t) => ydAt(H, t), y1 = (t) => ydAt(H, t) + 2.15;
  houseBand(bag, H, 0.16, 0.9, hw1, y0, y1, col.houseC, { segs: 7, roofCol: darkPaint(C(0xa7acae)) });

  const paneGlass = (x, yb, z, w, h, c) => poly(bag, 'glass',
    [[x, yb, z], [x, yb, z + w], [x, yb + h, z + w], [x, yb + h, z]], [Math.sign(x), 0, 0], ID, c);
  const band = (hwFn, z0, z1, yLow, yHigh, paneW) => {
    for (let z = z0; z + paneW <= z1 + 0.01; z += paneW + 0.5) {
      const t = clamp((z + paneW / 2 + L / 2) / L, 0, 1), x = hwFn(t) + 0.015, yb = ydAt(H, t) + yLow, h = yHigh - yLow;
      const lit = R() < 0.25 ? C(0xffc877).multiplyScalar(0.75 + R() * 0.3) : col.glass;
      for (const sx of [1, -1]) {
        paneGlass(sx * x, yb, z, paneW, h, lit);
        for (const mz of [z - 0.08, z + paneW - 0.2]) put(bag, 'hull', box(0.14, h + 0.16, 0.24), M({ pos: [sx * (x + 0.04), yb + h / 2, mz + 0.1] }), col.houseC);
        put(bag, 'hull', box(0.1, 0.12, paneW + 0.4), M({ pos: [sx * (x + 0.04), yb - 0.1, z + paneW / 2] }), col.houseC);
        put(bag, 'hull', box(0.1, 0.14, paneW + 0.4), M({ pos: [sx * (x + 0.04), yb + h + 0.1, z + paneW / 2] }), col.houseC);
      }
    }
  };

  // open aft deck: vehicle door + bollards + transom rail
  {
    const za = zOf(H, 0.16);
    put(bag, 'dark', box(3.4, 1.85, 0.12), M({ pos: [0, ydAt(H, 0.16) + 0.95, za + 0.05] }), C(0x272b30));
    for (const [bz, sx] of [[-12.6, -1.6], [-12.6, 1.6], [-11.4, 0]]) {
      put(bag, 'dark', cyl(0.14, 0.16, 0.6, 8), M({ pos: [sx, ydAt(H, 0.1) + 0.3, bz] }), darkPaint(C(0x3c4148)));
      put(bag, 'dark', cyl(0.11, 0.11, 0.5, 8), M({ pos: [sx, ydAt(H, 0.1) + 0.66, bz], rot: [0, 0, 1.9] }), darkPaint(C(0x3c4148)));
    }
    const rail = [];
    for (let i = 0; i <= 6; i++) { const t = lerp(0.01, 0.15, i / 6); rail.push([wAt(H, t) - 0.15, ydAt(H, t) + 0.55, zOf(H, t)]); }
    for (const sx of [1, -1]) {
      chain(bag, 'metal', (sx > 0 ? rail : rail.map((p) => [-p[0], p[1], p[2]])), 0.05, 0.05, 0xc4c9cd);
      for (const t of [0.02, 0.07, 0.13]) put(bag, 'metal', cyl(0.025, 0.025, 0.55, 6), M({ pos: [sx * (wAt(H, t) - 0.15), ydAt(H, t) + 0.28, zOf(H, t)] }), 0xc4c9cd);
    }
    put(bag, 'lamp', box(0.16, 0.16, 0.08), M({ pos: [1.9, ydAt(H, 0.02) + 1.6, zOf(H, 0.015) - 0.05] }), 0xf2f0e6);
  }

  // bow ramp lying on the foredeck
  {
    const yb = ydAt(H, 0.965) + 0.06;
    put(bag, 'dark', box(3.0, 0.12, 3.4), M({ pos: [0, yb, zOf(H, 0.955)], rot: [0.03, 0, 0] }), darkPaint(C(0x484d52)));
    for (const sx of [1, -1]) put(bag, 'trim', box(0.14, 0.2, 3.5), M({ pos: [sx * 1.55, yb, zOf(H, 0.955)] }), col.trimC);
    for (const dz of [-1.3, -0.4, 0.5, 1.4]) put(bag, 'dark', box(0.5, 0.04, 0.16), M({ pos: [0, yb + 0.08, zOf(H, 0.955) + dz] }), darkPaint(C(0x2c3033)));
    put(bag, 'metal', cyl(0.09, 0.09, 3.0, 8), M({ pos: [0, yb + 0.08, zOf(H, 0.985) + 0.1], rot: [0, 0, Math.PI / 2] }), 0x8f949a);
  }

  // upper deck
  const hw2 = (t) => hw1(t) * 0.92;
  const y1b = (t) => ydAt(H, t) + 2.2, y2 = (t) => ydAt(H, t) + 4.45;
  houseBand(bag, H, 0.3, 0.78, hw2, y1b, y2, col.houseC, { segs: 5, roofCol: darkPaint(C(0xa7acae)) });
  band(hw2, zOf(H, 0.34), zOf(H, 0.74), 3.0, 3.75, 1.9);
  // upper aft railing + raft canisters
  {
    const rail = [];
    for (let i = 0; i <= 5; i++) { const t = lerp(0.78, 0.89, i / 5); rail.push([hw1(t) - 0.3, y1b(t) + 0.5, zOf(H, t)]); }
    for (const sx of [1, -1]) chain(bag, 'metal', (sx > 0 ? rail : rail.map((p) => [-p[0], p[1], p[2]])), 0.045, 0.045, 0xc4c9cd);
    for (const sx of [-1.2, 1.2]) put(bag, 'hull', cyl(0.3, 0.3, 1.0, 10), M({ pos: [sx, y2(0.7) + 0.32, zOf(H, 0.7)], rot: [0, 0, Math.PI / 2] }), col.houseC);
  }

  // wheelhouse forward with wraparound windows
  {
    const hw3 = (t) => hw2(t) * 0.96, y3 = (t) => y2(t), y4 = (t) => y2(t) + 1.6;
    houseBand(bag, H, 0.58, 0.84, hw3, y3, y4, col.houseC, { segs: 4, roofCol: darkPaint(C(0xa7acae)) });
    const zf = zOf(H, 0.84), yb = y2(0.84) + 0.4;
    poly(bag, 'glass', [[-hw3(0.84) * 0.96, yb, zf + 0.02], [hw3(0.84) * 0.96, yb, zf + 0.02], [hw3(0.84) * 0.96, yb + 0.95, zf + 0.02], [-hw3(0.84) * 0.96, yb + 0.95, zf + 0.02]], [0, 0, 1], ID, col.glass);
    for (let i = 0; i <= 3; i++) put(bag, 'hull', box(0.1, 1.05, 0.12), M({ pos: [lerp(-1.7, 1.7, i / 3), yb + 0.5, zf + 0.06] }), col.houseC);
    for (const sx of [1, -1])
      poly(bag, 'glass', [[sx * (hw3(0.7) + 0.015), y2(0.7) + 0.4, zOf(H, 0.6)], [sx * (hw3(0.7) + 0.015), y2(0.7) + 0.4, zOf(H, 0.8)], [sx * (hw3(0.7) + 0.015), y2(0.7) + 1.32, zOf(H, 0.8)], [sx * (hw3(0.7) + 0.015), y2(0.7) + 1.32, zOf(H, 0.6)]], [sx, 0, 0], ID, col.glass);
    // masts, radar, searchlights, masthead lights
    for (const [t, mH] of [[0.66, 2.7], [0.8, 1.8]]) {
      const yM = y4(t) + 0.05, z = zOf(H, t);
      put(bag, 'metal', cyl(0.05, 0.075, mH, 8), M({ pos: [0, yM + mH / 2, z] }), speckle(C(0xdfe1e0)));
      put(bag, 'metal', cyl(0.035, 0.035, 1.7, 6), M({ pos: [0, yM + mH * 0.78, z], rot: [0, 0, Math.PI / 2] }), speckle(C(0xdfe1e0)));
      put(bag, 'dark', box(0.5, 0.12, 0.16), M({ pos: [0, yM + mH * 0.62, z] }), darkPaint(C(0x35393d)));
      navLight(bag, 0, yM + mH, z, 0xf2f0e6);
    }
    put(bag, 'dark', box(0.6, 0.34, 0.4), M({ pos: [0, y4(0.72) + 0.2, zOf(H, 0.72)] }), darkPaint(C(0x9aa0a3)));
  }

  // fender logs + bow nav lights + ventilation boxes (no name, no logo)
  for (const sx of [1, -1]) {
    const g = [];
    for (let i = 0; i <= 8; i++) { const t = lerp(0.15, 0.85, i / 8); g.push([sx * (wAt(H, t) + 0.1), 0.42, zOf(H, t)]); }
    chain(bag, 'dark', g, 0.22, 0.22, col.rub);
    for (const t of [0.25, 0.6]) put(bag, 'dark', cyl(0.12, 0.12, 0.5, 8), M({ pos: [sx * (wAt(H, t) + 0.18), 1.0, zOf(H, t)], rot: [0, 0, Math.PI / 2] }), col.rub);
  }
  navLight(bag, -2.0, ydAt(H, 0.93) + 0.1, zOf(H, 0.9), 0xd23b2f);
  navLight(bag, 2.0, ydAt(H, 0.93) + 0.1, zOf(H, 0.9), 0x2fae4a);
  for (const sx of [-1.4, 1.4]) put(bag, 'hull', box(0.8, 0.35, 0.8), M({ pos: [sx, y2(0.4) + 0.2, zOf(H, 0.4)] }), col.houseC);
}

const BUILDERS = { cruiser: buildCruiser, outboard: buildOutboard, rib: buildRib, sail: buildSail, barge: buildBarge, ferry: buildFerry };

// ------------------------------------------------------------ createBoat ----
export function createBoat(opts = {}) {
  const type = SPECS[opts.type] ? opts.type : 'cruiser';
  const spec = SPECS[type];
  const H = { L: spec.L, t: spec.t, w: spec.w, yk: spec.yk, yd: spec.yd, prof: spec.prof, camber: spec.camber };
  const R = rng((Math.imul(opts.seed | 0, 2654435761) ^ 0x5a17) >>> 0);
  const col = makeCol(type, R);
  const bag = new Bag();
  BUILDERS[type](bag, H, R, col);
  return {
    parts: bag.merge(),
    type, name: spec.name,
    length: spec.L, beam: spec.beam, draft: spec.draft, mastH: spec.mastH,
  };
}

// Merge many boats into one geometry-per-material set: list of createBoat
// results (or bare {key: geometry} dicts).
export function mergeBoats(list) {
  return mergeBags(list.map((b) => (b && b.parts ? b.parts : b)));
}
