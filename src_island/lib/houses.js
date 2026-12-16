// Houses: extruded from real footprints.
// createHouse({footprint, eaveHeight, ridgeHeight, wall, roof, solar, seed,
//              kind, veranda, scale, heightScale, window, decompose, maxParts,
//              chimney, ground})
//   -> { parts: {key: BufferGeometry}, kind, area, scale, floorY, wall, roof }
// `footprint` is the TRUE outline in world metres. The house is drawn at true
// size and then scaled about its own centre by `scale` (footprint) and
// `heightScale` (heights), so every size below is a BEFORE-SCALING size and the
// centre stays exactly where the data put it.
// Pitched roof along the long axis with an eaves overhang, white corner boards,
// framed 1.1 x 1.4 m windows with warm panes, door, chimney, veranda sometimes,
// solar panels when asked. Any outline is decomposed into at most three clean
// boxes that share one eave line and one ridge line, each box ending at the
// joint so no roof melts into another (GREY.md B); clean convex outlines keep a
// hipped roof; under 20 m2 the building is a shed: low, one door, at most one
// window, no chimney (GREY.md A). With `ground` the house gets the plain
// foundation flush with its walls — never stepped: the pads in terrain.js
// levelled the ground (GREY.md A). Everything is merged per
// mergeHouses(list) + houseMaterials().
// Units: metres, +Y up, world XZ = the footprint given.
import * as THREE from 'three';
import {
  rng, C, clamp, vnoise3, paint, M, worldUV, Bag, mergeBags,
  lam, canvasTexture, grainTexture, weatherCol,
} from './util.js';

const FH = 0.4;                     // foundation band height (m, before scaling)
const SHED_MAX = 20;                // m2: below this a shed / boathouse (GREY.md A)
const LARGE_MIN = 150;              // m2: above this a large building
const WIN = [1.1, 1.4];             // window pane before scaling (GREY.md A)
const ROOF_OV_A = 0.22, ROOF_OV_S = 0.32;   // eaves overhang past gable / eave (m)

// ------------------------------------------------------------- textures ----
// Falu panel boards: vertical lines only, so vertical tiling seams hide.
const plankTex = canvasTexture(128, 128, (ctx, w, h) => {
  const R = rng(4);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(120,105,90,0.05)' : 'rgba(255,255,255,0)';
    ctx.fillRect(i * 32, 0, 32, h);
  }
  ctx.fillStyle = 'rgba(50,35,28,0.40)';
  for (let i = 0; i <= 4; i++) ctx.fillRect(i * 32 - 1, 0, 2, h);
  for (let s = 0; s < 70; s++) {
    const x = R() * w, a = R() * 0.07;
    ctx.strokeStyle = `rgba(90,70,55,${a.toFixed(3)})`;
    ctx.lineWidth = 0.6 + R() * 1.8;
    ctx.beginPath(); ctx.moveTo(x, 0);
    for (let y = 0; y <= h; y += 16) ctx.lineTo(x + (R() - 0.5) * 2.5, y);
    ctx.stroke();
  }
});

// Roof slates: staggered courses.
const roofTex = canvasTexture(128, 128, (ctx, w, h) => {
  const R = rng(12);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
  for (let r = 0; r < 4; r++) {
    ctx.fillStyle = 'rgba(30,28,30,0.34)';
    ctx.fillRect(0, r * 32, w, 2.5);
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.fillRect(0, r * 32 + 3, w, 1.5);
    for (let c = 0; c < 4; c++) {
      const x = c * 32 + (r % 2 ? 16 : 0);
      ctx.fillStyle = 'rgba(30,28,30,0.18)';
      ctx.fillRect(x, r * 32, 1.5, 32);
    }
  }
  for (let s = 0; s < 50; s++) {
    ctx.fillStyle = `rgba(40,38,40,${(R() * 0.10).toFixed(3)})`;
    ctx.fillRect(R() * w, R() * h, 1 + R() * 3, 1 + R() * 2);
  }
});

// Nearly-white pane: tint and warmth come from vertex colour.
const glassTex = canvasTexture(64, 64, (ctx, w, h) => {
  const gr = ctx.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.55, '#eeece8'); gr.addColorStop(1, '#f6f4f0');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(w * 0.15, h); ctx.lineTo(w * 0.75, 0); ctx.stroke();
  ctx.strokeStyle = 'rgba(200,200,205,0.35)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(w * 0.4, h); ctx.lineTo(w, h * 0.2); ctx.stroke();
});

// Solar panel: white grid painted deep blue per house.
const solarTex = canvasTexture(64, 64, (ctx, w, h) => {
  ctx.fillStyle = '#dfe3e8'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = 3;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath(); ctx.moveTo(i * 16, 0); ctx.lineTo(i * 16, h); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i * 16); ctx.lineTo(w, i * 16); ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(255,255,255,1)'; ctx.lineWidth = 5;
  ctx.strokeRect(0, 0, w, h);
});

// Texture tile size per material key (metres per texture repeat).
const UVS = { wall: 0.64, trim: 0.5, roof: 1.0, dark: 0.8, wood: 0.36, glass: 1.4, metal: 1.0, solar: 0.64 };

// ----------------------------------------------------------- materials ----
// One material per key for the WHOLE library: colour lives in vertex colours,
// so mergeHouses output renders with eight materials total.
export function houseMaterials() {
  return {
    wall: lam({ map: plankTex }),
    trim: lam({ map: grainTexture(50, 3, 0.05) }),
    roof: lam({ map: roofTex, side: THREE.DoubleSide }),
    glass: lam({ map: glassTex, emissive: 0x1a1005 }),
    dark: lam({ map: grainTexture(70, 9, 0.14) }),
    wood: lam({ map: plankTex }),
    metal: lam({}),
    solar: lam({ map: solarTex }),
  };
}

// ------------------------------------------------------------- helpers ----
function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
function cyl(r, h, seg = 8) { return new THREE.CylinderGeometry(r, r, h, seg); }

// parent (part/edge frame) composed with a local placement
function mm(parent, local) { return new THREE.Matrix4().multiplyMatrices(parent, local); }
function pt3(m, x, y, z) { return new THREE.Vector3(x, y, z).applyMatrix4(m).toArray(); }

// add + world-scaled uv + vertex paint
function put(bag, key, geo, m4, col) {
  const g = bag.add(key, geo, m4);
  worldUV(g, UVS[key] || 1);
  if (col !== undefined) paint(g, col);
  return g;
}

// Flat polygon (3..n pts, [x,y,z]), wound so its normal agrees with hint.
const _hv = new THREE.Vector3();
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
  return put(bag, key, g, m4, col);
}

// Solid roof plate: a flat convex quad (the roof's top surface) extruded
// `t` metres straight down, closed under and rimmed along its edges, so a
// roof reads as a plate with real thickness from every angle instead of a
// card you can see past. `skip` names edge index/indices that bury into a
// brother plate (shared ridge/hip): those get no rim, so the two plates
// meet flush with no coplanar fin and no z-fighting.
function slab(bag, key, top, hint, m4, col, t, skip = -1) {
  const n = top.length;
  if (n < 3) return null;
  poly(bag, key, top, hint, m4, col);
  const bot = top.map((p) => [p[0], p[1] - t, p[2]]);
  poly(bag, key, bot, [hint[0], -hint[1], hint[2]], m4, col);
  let cx = 0, cz = 0;
  for (const p of top) { cx += p[0] / n; cz += p[2] / n; }
  const buried = (i) => (Array.isArray(skip) ? skip.includes(i) : i === skip);
  for (let i = 0; i < n; i++) {
    if (buried(i)) continue;
    const a = top[i], b = top[(i + 1) % n];
    poly(bag, key, [a, b, [b[0], b[1] - t, b[2]], [a[0], a[1] - t, a[2]]],
      [(a[0] + b[0]) / 2 - cx, 0, (a[2] + b[2]) / 2 - cz], m4, col);
  }
  return null;
}

// A board from p0 to p1 (in m4-local coords), cross-section w x h.
function beam(bag, key, p0, p1, w, h, m4, col) {
  const a = _hv.set(p0[0], p0[1], p0[2]).applyMatrix4(m4);
  const A = a.clone();
  const B = new THREE.Vector3(p1[0], p1[1], p1[2]).applyMatrix4(m4);
  const d = B.clone().sub(A);
  const len = d.length();
  if (len < 1e-4) return null;
  d.multiplyScalar(1 / len);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2), q, new THREE.Vector3(1, 1, 1));
  return put(bag, key, box(w, h, len), m, col);
}

// Framed window: wall plane at local z = bW, outside toward z = +dir. The pane
// is 1.1 x 1.4 m BEFORE scaling (GREY.md A) and is pushed down until it fits
// whole under the eave; no room, no window. On this board every house renders
// in one clay material, so a window must READ as geometry shadow: four trim
// boards flush against the wall, muntins resting ON the wall face and a sill
// growing out of it — nothing floats, nothing hides inside the wall.
function addWindow(bag, mP, a, bW, dir, col, eave = 2.6, win = WIN, rowY = null) {
  const wW = win[0], wH = win[1], b = 0.06;
  const yC = rowY !== null ? rowY : Math.min(FH + 0.85 + wH / 2, eave - 0.15 - wH / 2 - b);
  if (yC - wH / 2 < FH + 0.12) return null;
  for (const s of [-1, 1]) {
    put(bag, 'trim', box(b, wH + b * 2, 0.1), mm(mP, M({ pos: [a + s * (wW / 2 + b / 2), yC, bW + dir * 0.05] })), col.trimFn);
    put(bag, 'trim', box(wW, b, 0.1), mm(mP, M({ pos: [a, yC + s * (wH / 2 + b / 2), bW + dir * 0.05] })), col.trimFn);
  }
  put(bag, 'trim', box(0.05, wH, 0.13), mm(mP, M({ pos: [a, yC, bW + dir * 0.065] })), col.trimFn);
  put(bag, 'trim', box(wW, 0.05, 0.1), mm(mP, M({ pos: [a, yC, bW + dir * 0.05] })), col.trimFn);
  put(bag, 'trim', box(wW + b * 2 + 0.16, 0.06, 0.2), mm(mP, M({ pos: [a, yC - wH / 2 - b - 0.03, bW + dir * 0.1] })), col.trimFn);
}

// Door: a real 0.96 x 2.06 m leaf BEFORE scaling, kept under the eave.
function addDoor(bag, mP, a, bW, dir, col, eave = 2.6) {
  const yH = Math.min(2.06, eave - FH - 0.14), yC = FH + yH / 2;
  if (yH < 1.2) return null;
  put(bag, 'trim', box(1.12, yH + 0.12, 0.12), mm(mP, M({ pos: [a, yC, bW + dir * 0.05] })), col.trimFn);
  put(bag, 'dark', box(0.96, yH, 0.06), mm(mP, M({ pos: [a, yC, bW + dir * 0.1] })), col.doorC);
  put(bag, 'metal', box(0.05, 0.26, 0.06), mm(mP, M({ pos: [a + 0.33, yC, bW + dir * 0.14] })), 0xb9bec4);
}

// Door steps (GREY.md A): 1-3 plain stone steps, 1.4 m wide, only under the
// door. a is the door position along the wall, s the wall's side, halfS the
// half-depth of the part, kS the footprint scale (ground.at speaks scaled
// house-axis metres). Every riser reaches its own ground; on the levelled
// pads the flight is short.
function doorSteps(bag, mP, col, ground, a, s, halfS, kS) {
  if (!ground || typeof ground.at !== 'function' || !Number.isFinite(ground.floorY)) return;
  const d = ground.at(a * kS, s * (halfS + 0.9) * kS) - ground.floorY;
  const ex = FH - d;                       // exposed foundation at the door
  if (ex < 0.12 || ex > 1.25) return;      // level ground or a wall: no steps
  const K = clamp(Math.ceil(ex / 0.24), 1, 3), rise = ex / K, tr = 0.32;
  const yB = d - 0.35;                     // buried: body space scales y by heightScale
  for (let k = 1; k <= K; k++) {           // k = 1: top step at the threshold
    const yT = FH - (k - 1) * rise, dep = (K - k + 1) * tr + 0.06;
    put(bag, 'dark', box(1.4, yT - yB, dep),
      mm(mP, M({ pos: [a, (yT + yB) / 2, s * (halfS + dep / 2 - 0.04)] })), col.foundFn);
  }
}

// ---------------------------------------------------------- polygon ops ----
function signedArea(p) {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}
function cleanPoly(p) {
  let q = [];
  for (const pt of p) {
    const l = q[q.length - 1];
    if (!l || Math.hypot(pt[0] - l[0], pt[1] - l[1]) > 1e-3) q.push([pt[0], pt[1]]);
  }
  if (q.length > 1 && Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) < 1e-3) q.pop();
  let again = true;
  while (again && q.length > 3) {
    again = false;
    for (let i = 0; i < q.length; i++) {
      const a = q[(i + q.length - 1) % q.length], b = q[i], c = q[(i + 1) % q.length];
      const e1 = [b[0] - a[0], b[1] - a[1]], e2 = [c[0] - b[0], c[1] - b[1]];
      const cr = e1[0] * e2[1] - e1[1] * e2[0];
      const l1 = Math.hypot(...e1), l2 = Math.hypot(...e2);
      if (l1 > 1e-6 && l2 > 1e-6 && Math.abs(cr) / (l1 * l2) < 0.03) { q.splice(i, 1); again = true; break; }
    }
  }
  return q;
}
function isRect(p) {
  if (p.length !== 4) return false;
  const d = [];
  for (let i = 0; i < 4; i++) {
    const a = p[i], b = p[(i + 1) % 4];
    d.push([b[0] - a[0], b[1] - a[1]]);
  }
  for (let i = 0; i < 4; i++) {
    const a = d[i], b = d[(i + 1) % 4];
    const la = Math.hypot(...a), lb = Math.hypot(...b);
    if (la < 0.3 || lb < 0.3) return false;
    if (Math.abs(a[0] * b[0] + a[1] * b[1]) / (la * lb) > 0.08) return false;
  }
  const l0 = Math.hypot(...d[0]), l2 = Math.hypot(...d[2]);
  const l1 = Math.hypot(...d[1]), l3 = Math.hypot(...d[3]);
  return Math.abs(l0 - l2) / l0 < 0.06 && Math.abs(l1 - l3) / l1 < 0.06;
}
function isConvex(p) {
  let ok = true;
  for (let i = 0; i < p.length; i++) {
    const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (cr < -0.02) ok = false;
  }
  return ok;
}
function clipPoly(p, o, nrm) {
  const out = [], n = p.length;
  const sd = (v) => (v[0] - o[0]) * nrm[0] + (v[1] - o[1]) * nrm[1];
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n];
    const da = sd(a), db = sd(b);
    if (da >= -1e-9) out.push(a);
    if ((da > 1e-9 && db < -1e-9) || (da < -1e-9 && db > 1e-9)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return cleanPoly(out);
}
// Split an L/T footprint (in its own axis frame) into <=3 rectangles; null if not splittable.
function splitParts(poly, depth = 0) {
  const p = cleanPoly(poly);
  if (isRect(p)) return [p];
  if (depth >= 2 || p.length < 5) return null;
  const n = p.length, ref = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-4) ref.push(i);
  }
  if (!ref.length) return null;
  const i = ref[0], b = p[i];
  const dirs = [[b[0] - p[(i + n - 1) % n][0], b[1] - p[(i + n - 1) % n][1]],
                [p[(i + 1) % n][0] - b[0], p[(i + 1) % n][1] - b[1]]];
  for (const d of dirs) {
    const L = Math.hypot(d[0], d[1]);
    if (L < 0.1) continue;
    const nn = [-d[1] / L, d[0] / L];
    const A = clipPoly(p, b, nn), B = clipPoly(p, b, [-nn[0], -nn[1]]);
    if (A.length < 3 || B.length < 3) continue;
    const pa = splitParts(A, depth + 1), pb = splitParts(B, depth + 1);
    if (pa && pb && pa.length + pb.length <= 3) return pa.concat(pb);
  }
  return null;
}
// ------------------------------------------ clean boxes for hard outlines ----
// GREY.md B: a complicated outline has to read as one clean low building, so
// it is decomposed into at most three boxes that later share ONE eave line and
// ONE ridge line. `force` (a large or many-cornered outline) never gives up:
// such an outline is sliced instead of falling back to a melted hip roof.
function rectDecompose(p, maxN = 3, force = false) {
  const q = cleanPoly(p);
  if (isRect(q)) return [bboxOf(q)];
  const sp = splitParts(q);
  if (sp && sp.length <= maxN) return sp.map(bboxOf);
  if (!force && isConvex(q)) return null;      // a clean convex outline wants a hip
  return sliceBoxes(q, maxN);
}

// Slice the bounding box across the long axis at the outline's own corner
// positions, keep the true extent of every slice, drop crumbs and stitch the
// slices that carry the same width: a long house with a digitised jagged
// outline comes out as ONE clean gable instead of a chain of crossing roofs.
function sliceBoxes(q, maxN = 3) {
  const bb = bboxOf(q);
  const longU = bb[2] - bb[0] >= bb[3] - bb[1];
  const lo = longU ? bb[0] : bb[1], hi = longU ? bb[2] : bb[3];
  const span = Math.max(hi - lo, 0.1);
  const area = Math.abs(signedArea(q));
  const cuts = [];
  for (let w = 0; w < maxN - 1; w++) {
    const t = lo + span * (w + 1) / maxN;
    let best = null;
    for (const p of q) {
      const c = longU ? p[0] : p[1];
      if (c <= lo + span * 0.2 || c >= hi - span * 0.2) continue;
      if (cuts.some((x) => Math.abs(x - c) < span * 0.08)) continue;
      if (best === null || Math.abs(c - t) < Math.abs(best - t)) best = c;
    }
    if (best !== null) cuts.push(best);
  }
  cuts.sort((a, b) => a - b);
  const bounds = [lo, ...cuts, hi];
  const rects = [];
  for (let k = 0; k + 1 < bounds.length; k++) {
    const a = bounds[k], b = bounds[k + 1];
    if (b - a < span * 0.12) continue;
    const piece = clipPoly(
      clipPoly(q, longU ? [a, 0] : [0, a], longU ? [1, 0] : [0, 1]),
      longU ? [b, 0] : [0, b], longU ? [-1, 0] : [0, -1]);
    if (piece.length < 3 || Math.abs(signedArea(piece)) < area * 0.07) continue;
    rects.push(bboxOf(piece));
  }
  if (!rects.length) return [bb];
  const tol = Math.max(0.2, Math.min(bb[2] - bb[0], bb[3] - bb[1]) * 0.12);
  const out = [];
  for (const r of rects) {
    const p = out[out.length - 1];
    const same = p && (longU
      ? Math.abs(p[2] - r[0]) < 1e-6 && Math.abs(p[1] - r[1]) < tol && Math.abs(p[3] - r[3]) < tol
      : Math.abs(p[3] - r[1]) < 1e-6 && Math.abs(p[0] - r[0]) < tol && Math.abs(p[2] - r[2]) < tol);
    if (same) { if (longU) p[2] = r[2]; else p[3] = r[3]; } else out.push(r.slice());
  }
  return out;
}

// Which faces of a box lie inside one of its brothers: [u0, u1, v0, v1]. Their
// walls, gables, boards and roof overhang are left out and the roof stops at
// the joint, so nothing floats in the wall of the neighbour.
function buriedFaces(r, all) {
  const f = [false, false, false, false];
  const e = 0.08;
  for (const o of all) {
    if (o === r) continue;
    if (r[3] > o[1] + e && r[1] < o[3] - e) {
      if (r[0] > o[0] - e && r[0] < o[2] + e) f[0] = true;
      if (r[2] > o[0] - e && r[2] < o[2] + e) f[1] = true;
    }
    if (r[2] > o[0] + e && r[0] < o[2] - e) {
      if (r[1] > o[1] - e && r[1] < o[3] + e) f[2] = true;
      if (r[3] > o[1] - e && r[3] < o[3] + e) f[3] = true;
    }
  }
  return f;
}

// ------------------------------------------------------------- plinth ----
// The plain foundation a building stands on (GREY.md A), in the SCALED local
// frame: u,v in metres after the footprint scale, y in true world metres, so
// the stone never inherits the height scale. The pads in terrain.js levelled
// the ground under the outline, so this is ONE block flush with the wall:
// 0.15-0.4 m of visible stone, at most 0.8 m at the lowest corner. The stone
// stops before the water because the pads stop 2 m short of it.
function plinth(bag, rect, cfg) {
  const g = cfg.ground;
  if (!g || !Number.isFinite(g.floorY) || !Number.isFinite(g.baseY)) return;
  const [u0, v0, u1, v1] = rect;
  const top = g.floorY, bottom = g.baseY;
  if (!(top > bottom)) return;
  put(bag, 'dark', box(u1 - u0, top - bottom, v1 - v0),
    M({ pos: [(u0 + u1) / 2, (top + bottom) / 2, (v0 + v1) / 2] }), cfg.col.foundFn);
}

// Boathouses stand on posts over the shore (GREY.md A): plain timber posts
// on the wall line, each one down to the ground under its own spot.
function posts(bag, rect, cfg) {
  const g = cfg.ground;
  if (!g || typeof g.at !== 'function' || !Number.isFinite(g.floorY)) return;
  const [u0, v0, u1, v1] = rect, top = g.floorY, h = 0.16;
  const us = [u0 + 0.2, (u0 + u1) / 2, u1 - 0.2], vs = [v0 + 0.2, v1 - 0.2];
  const pts = [];
  for (const u of us) for (const v of vs) pts.push([u, v]);
  if (v1 - v0 > 4.5) for (const u of [us[0], us[2]]) pts.push([u, 0]);
  for (const [u, v] of pts) {
    const yB = Math.min(g.at(u, v) - 0.15, top - 0.6);
    put(bag, 'wood', box(h, top - yB, h), M({ pos: [u, (top + yB) / 2, v] }), cfg.col.woodFn);
  }
}

// Offset every edge by d (>0 outward for CCW), re-intersect -> new polygon.
function offsetPoly(p, d) {
  const n = p.length, lines = [], outs = [];
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1;
    dx /= L; dy /= L;
    const o = [dy, -dx]; // outward for CCW
    outs.push(o);
    lines.push([a[0] + o[0] * d, a[1] + o[1] * d, dx, dy]);
  }
  const outp = [];
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i + n - 1) % n], l2 = lines[i];
    const det = l1[2] * l2[3] - l1[3] * l2[2];
    if (Math.abs(det) < 1e-9) {
      outp.push([p[i][0] + (outs[(i + n - 1) % n][0] + outs[i][0]) * 0.5 * d,
                 p[i][1] + (outs[(i + n - 1) % n][1] + outs[i][1]) * 0.5 * d]);
      continue;
    }
    const t = ((l2[0] - l1[0]) * l2[3] - (l2[1] - l1[1]) * l2[2]) / det;
    outp.push([l1[0] + l1[2] * t, l1[1] + l1[3] * t]);
  }
  return outp;
}
function bboxOf(p) {
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const q of p) { u0 = Math.min(u0, q[0]); v0 = Math.min(v0, q[1]); u1 = Math.max(u1, q[0]); v1 = Math.max(v1, q[1]); }
  return [u0, v0, u1, v1];
}

// -------------------------------------------------------- gabled part ----
// rect: [u0,v0,u1,v1] in the house axis frame; part local: a = long, b = short.
// Every part of one house shares cfg.eaveP and cfg.ridgeP, so the roofs of a
// decomposed outline MATCH (GREY.md B). endLo/endHi and sideLo/sideHi say which
// faces bury into a brother part: there the wall, the gable, the boards and the
// roof overhang are dropped, and roofLo/roofHi cut the roof at the joint, so
// two roofs of one building can neither melt nor intersect.
function gablePart(bag, rect, cfg) {
  const { R, col } = cfg;
  const [u0, v0, u1, v1] = rect;
  const du = u1 - u0, dv = v1 - v0;
  const longU = du >= dv;
  const L = longU ? du : dv, S = longU ? dv : du;
  const mP = M({ pos: [(u0 + u1) / 2, 0, (v0 + v1) / 2], rotY: longU ? 0 : -Math.PI / 2 });
  const halfL = L / 2, halfS = S / 2;
  const eave = cfg.eaveP, ridge = cfg.ridgeP;
  const rise = Math.max(0.5, ridge - eave), slope = rise / halfS;
  const main = cfg.main;
  const endLo = !!cfg.endLo, endHi = !!cfg.endHi;
  const sideLo = !!cfg.sideLo, sideHi = !!cfg.sideHi;

  // foundation band + walls; a buried face is closed by the brother part
  put(bag, 'dark', box(L, FH, S), mm(mP, M({ pos: [0, FH / 2, 0] })), col.foundFn);
  for (const s of [-1, 1]) {
    poly(bag, 'wall', [[-halfL, FH, s * halfS], [halfL, FH, s * halfS], [halfL, eave, s * halfS], [-halfL, eave, s * halfS]], [0, 0, s], mP, col.wallFn);
  }
  for (const s of [-1, 1]) {
    if (s < 0 ? endLo : endHi) continue;
    poly(bag, 'wall', [[s * halfL, FH, -halfS], [s * halfL, FH, halfS], [s * halfL, eave, halfS], [s * halfL, eave, -halfS]], [s, 0, 0], mP, col.wallFn);
    const a = s * (halfL - 0.012);
    poly(bag, 'wall', [[a, eave + 0.02, -halfS + 0.012], [a, eave + 0.02, halfS - 0.012], [a, ridge + 0.02, 0]], [s, 0, 0], mP, col.gableFn);
  }

  // roof: two slopes with an eaves overhang, stopped at a buried end
  const ovA = ROOF_OV_A, ovS = ROOF_OV_S, lift = 0.03;
  const aLo = cfg.roofLo !== undefined ? cfg.roofLo : -halfL - ovA;
  const aHi = cfg.roofHi !== undefined ? cfg.roofHi : halfL + ovA;
  for (const s of [-1, 1]) {
    const ovs = (s < 0 ? sideLo : sideHi) ? 0 : ovS;
    const yE = eave - slope * ovs + lift;
    const be = s * (halfS + ovs);
    slab(bag, 'roof', [[aLo, yE, be], [aHi, yE, be], [aHi, ridge + lift, 0], [aLo, ridge + lift, 0]], [0, 1, 0], mP, col.roofFn, 0.12, 2);
    put(bag, 'trim', box(aHi - aLo, 0.17, 0.055), mm(mP, M({ pos: [(aLo + aHi) / 2, yE - 0.115, be + s * 0.03] })), col.trimFn);
  }
  put(bag, 'roof', box(aHi - aLo + 0.05, 0.08, 0.17), mm(mP, M({ pos: [(aLo + aHi) / 2, ridge + lift + 0.04, 0] })), col.roofFn);
  for (const e of [-1, 1]) {
    if (e < 0 ? endLo : endHi) continue;
    for (const s of [-1, 1]) {
      beam(bag, 'trim', [e * (halfL + 0.06), eave + 0.02, s * halfS],
        [e * (halfL + 0.06), ridge + lift + 0.05, 0], 0.06, 0.15, mP, col.trimFn);
    }
  }

  // corner boards, none of them on a buried face
  const hC = eave - FH + 0.06;
  for (const e of [-1, 1]) {
    if (e < 0 ? endLo : endHi) continue;
    for (const s of [-1, 1]) {
      if (s < 0 ? sideLo : sideHi) continue;
      put(bag, 'trim', box(0.1, hC, 0.1), mm(mP, M({ pos: [e * (halfL - 0.04), (FH + eave) / 2 + 0.03, s * (halfS - 0.04)] })), col.trimFn);
    }
  }

  // openings: skip faces of a wing that bury into the main part
  const boathouse = cfg.kind === 'boathouse';
  const sides = [];
  for (const s of [-1, 1]) {
    if (s < 0 ? sideLo : sideHi) continue;
    const mid = pt3(mP, 0, 1, s * halfS);
    const mr = cfg.mainRect, m = 0.35;
    const buried = main ? false
      : mid[0] > mr[0] - m && mid[0] < mr[2] + m && mid[2] > mr[1] - m && mid[2] < mr[3] + m;
    if (!buried) sides.push(s);
  }
  if (!sides.length) sides.push(-1);

  if (boathouse) {
    // big barn door on one gable end, nothing else
    const hD = Math.min(eave - FH - 0.35, 2.3);
    put(bag, 'dark', box(0.07, hD, Math.min(1.9, S - 0.5)), mm(mP, M({ pos: [-(halfL + 0.045), FH + hD / 2, 0] })), col.doorC);
    for (const yy of [FH + 0.25, FH + hD * 0.55, FH + hD - 0.15]) {
      put(bag, 'trim', box(0.05, 0.09, Math.min(2.0, S - 0.4)), mm(mP, M({ pos: [-(halfL + 0.08), yy, 0] })), col.trimFn);
    }
  } else {
    const win = cfg.win || WIN;
    const front = sides.includes(-1) ? -1 : sides[0];
    const doorA = L > 2.4 && main && cfg.opts.door !== false ? (R() - 0.5) * L * 0.3 : null;
    for (const s of sides) {
      const n = clamp(Math.round(L / (win[0] + 1.5)), 1, 4);
      for (let i = 0; i < n; i++) {
        const a = -halfL + L * (i + 0.5) / n + (R() - 0.5) * 0.22;
        if (Math.abs(a) > halfL - (win[0] / 2 + 0.4)) continue;
        if (main && s === front && doorA !== null && Math.abs(a - doorA) < win[0] / 2 + 0.75) continue;
        addWindow(bag, mP, a, s * halfS, s, col, eave, win);
      }
      if (main && s === front && doorA !== null) addDoor(bag, mP, doorA, s * halfS, s, col, eave);
    }

    // veranda on the front of the main part
    const ve = main && !sideLo && cfg.opts.veranda !== false && L > 4.4 && R() < 0.55;
    if (ve) {
      const be = -halfS - 1.75, yD = 0.34;
      put(bag, 'wood', box(L * 0.9, 0.08, 1.75), mm(mP, M({ pos: [0, yD, -halfS - 0.875] })), col.woodFn);
      // the posts stand on the plinth: nothing hangs under the porch
      for (const a of [-L * 0.42, 0, L * 0.42]) {
        put(bag, 'trim', box(0.12, yD + 2.0, 0.12), mm(mP, M({ pos: [a, (yD + 2.0) / 2, be + 0.08] })), col.trimFn);
      }
      for (let i = 0; i < 9; i++) {
        const a = -L * 0.42 + L * 0.84 * i / 8;
        put(bag, 'trim', box(0.05, 0.8, 0.05), mm(mP, M({ pos: [a, yD + 0.44, be + 0.08] })), col.trimFn);
      }
      beam(bag, 'trim', [-L * 0.45, yD + 0.9, be + 0.08], [L * 0.45, yD + 0.9, be + 0.08], 0.07, 0.09, mP, col.trimFn);
      slab(bag, 'roof', [[-L * 0.5, eave + 0.04, -halfS + 0.05], [L * 0.5, eave + 0.04, -halfS + 0.05],
                         [L * 0.55, eave - 0.55, be - 0.25], [-L * 0.55, eave - 0.55, be - 0.25]], [0, 1, -0.35], mP, col.roofFn, 0.1, -1);
      put(bag, 'trim', box(L * 1.12, 0.16, 0.05), mm(mP, M({ pos: [0, eave - 0.62, be - 0.28] })), col.trimFn);
      // the porch steps stand on their own ground, not on nothing (GREY.md C):
      // each tread is a pier down to the soil under it, buried steps are left
      // out rather than drawn through the plinth
      const gnd = cfg.ground && typeof cfg.ground.at === 'function' ? cfg.ground : null;
      const kS = cfg.scaleF > 0 ? cfg.scaleF : 1;
      for (const [vv, yT] of [[be - 0.17, 0.22], [be - 0.45, 0.1]]) {
        let yB = yT - 0.12;
        if (gnd) yB = Math.min(yB, gnd.at((doorA ?? 0) * kS, vv * kS) - gnd.floorY - 0.1);
        if (yT - yB < 0.02) continue;
        put(bag, 'wood', box(1.2, yT - yB, 0.34), mm(mP, M({ pos: [doorA ?? 0, (yT + yB) / 2, vv] })), col.woodFn);
      }
      // the porch roof is a standing-height roof: grey.js keeps the stand
      // places of the walk views out from under it (GREY.md VIEWS)
      (bag.coverage || (bag.coverage = [])).push({
        y: eave - 0.75,
        q: [[-L * 0.55, -halfS + 0.05], [L * 0.55, -halfS + 0.05], [L * 0.55, be - 0.25], [-L * 0.55, be - 0.25]]
          .map((p) => { const w = pt3(mP, p[0], 0, p[1]); return [w[0], w[2]]; }),
      });
    }

    // 1-3 plain steps, 1.4 m wide, under the door only — a veranda keeps
    // its own wooden porch steps instead (GREY.md A)
    if (main && doorA !== null && !ve) {
      doorSteps(bag, mP, col, cfg.ground, doorA, front, halfS, cfg.scaleF > 0 ? cfg.scaleF : 1);
    }

    // chimney: the cottage class always carries one, a shed never does (A)
    const wantChim = cfg.opts.chimney !== undefined ? !!cfg.opts.chimney : R() < 0.72;
    if (main && wantChim) {
      const aC = (R() < 0.5 ? -1 : 1) * (halfL * 0.55 + (R() - 0.5) * 0.4);
      const bC = (R() - 0.5) * 0.34;
      const topY = ridge + 0.75;
      put(bag, 'dark', box(0.46, topY - FH, 0.46), mm(mP, M({ pos: [aC, (FH + topY) / 2, bC] })), col.brickFn);
      put(bag, 'trim', box(0.6, 0.09, 0.6), mm(mP, M({ pos: [aC, topY + 0.045, bC] })), col.trimFn);
      put(bag, 'metal', cyl(0.06, 0.4), mm(mP, M({ pos: [aC - 0.11, topY + 0.29, bC] })), 0x9aa0a6);
    }

    // solar panels lying on one roof slope
    if (cfg.opts.solar) {
      const n = 2 + ((R() * 3) | 0);
      const ss = R() < 0.5 ? -1 : 1;
      const th = Math.atan2(rise, halfS);
      const bP = ss * halfS * 0.55;
      const yAt = ridge + lift - slope * Math.abs(bP);
      for (let i = 0; i < n; i++) {
        const a = (i - (n - 1) / 2) * 1.74;
        if (Math.abs(a) + 0.85 > halfL - 0.25) continue;
        put(bag, 'solar', box(1.5, 0.06, 0.95), mm(mP, M({ pos: [a, yAt + 0.05, bP], rot: [ss * th, 0, 0] })), col.solarC);
      }
    }
  }
}

// ------------------------------------------------------------- shed ----
function shedPart(bag, rect, cfg) {
  const { R, col } = cfg;
  const [u0, v0, u1, v1] = rect;
  const du = u1 - u0, dv = v1 - v0;
  const longU = du >= dv;
  const L = longU ? du : dv, S = longU ? dv : du;
  const mP = M({ pos: [(u0 + u1) / 2, 0, (v0 + v1) / 2], rotY: longU ? 0 : -Math.PI / 2 });
  const halfL = L / 2, halfS = S / 2;
  // A shed is LOW: the measured eave is its LOW wall, the high wall stays
  // under 0.9 x the shorter side, and the low wall is always high enough to
  // admit the door (GREY.md A)
  const wallCap = Math.max(1.8, 0.9 * S);
  const yLo = Math.min(Math.max(cfg.eaveP, 1.5), wallCap - 0.3);
  const yHi = Math.min(Math.max(yLo + 0.45, cfg.eaveP + 0.5), wallCap);
  const slope = (yHi - yLo) / (2 * halfS);

  put(bag, 'dark', box(L, FH, S), mm(mP, M({ pos: [0, FH / 2, 0] })), col.foundFn);
  poly(bag, 'wall', [[-halfL, FH, -halfS], [halfL, FH, -halfS], [halfL, yLo, -halfS], [-halfL, yLo, -halfS]], [0, 0, -1], mP, col.wallFn);
  poly(bag, 'wall', [[-halfL, FH, halfS], [halfL, FH, halfS], [halfL, yHi, halfS], [-halfL, yHi, halfS]], [0, 0, 1], mP, col.wallFn);
  for (const s of [-1, 1]) {
    poly(bag, 'wall', [[s * halfL, FH, -halfS], [s * halfL, FH, halfS], [s * halfL, yHi, halfS], [s * halfL, yLo, -halfS]], [s, 0, 0], mP, col.wallFn);
  }
  // shed roof slab + low fascia
  const ovS = 0.28, lift = 0.03;
  const yLoE = yLo - slope * ovS + lift, yHiE = yHi + slope * ovS * 0.7 + lift;
  slab(bag, 'roof', [[-halfL - 0.2, yLoE, -(halfS + ovS)], [halfL + 0.2, yLoE, -(halfS + ovS)],
                     [halfL + 0.2, yHiE, halfS + ovS * 0.7], [-halfL - 0.2, yHiE, halfS + ovS * 0.7]], [0, 1, 0], mP, col.roofFn, 0.11, -1);
  put(bag, 'trim', box(L + 0.4, 0.16, 0.05), mm(mP, M({ pos: [0, yLoE - 0.07, -(halfS + ovS + 0.03)] })), col.trimFn);

  const hC = yHi - FH + 0.06;
  for (const s of [-1, 1]) {
    for (const t of [-1, 1]) {
      put(bag, 'trim', box(0.1, hC - (t < 0 ? yHi - yLo : 0), 0.1), mm(mP, M({ pos: [s * (halfL - 0.04), (FH + (t < 0 ? yLo : yHi)) / 2 + 0.03, t * (halfS - 0.04)] })), col.trimFn);
    }
  }

  // one barn door with cross braces on the low side, at most one window and
  // no chimney: under 20 m2 this is a shed or a boathouse (GREY.md A)
  const dA = (R() - 0.5) * L * 0.4, hD = Math.min(2.0, Math.max(0.85, yLo - FH - 0.12)), wD = Math.min(1.5, L - 1);
  put(bag, 'dark', box(wD + 0.14, hD + 0.12, 0.08), mm(mP, M({ pos: [dA, FH + hD / 2, -halfS - 0.03] })), col.trimFn);
  put(bag, 'dark', box(wD, hD, 0.06), mm(mP, M({ pos: [dA, FH + hD / 2, -halfS - 0.07] })), col.doorC);
  beam(bag, 'trim', [dA - wD / 2, FH + 0.06, -halfS - 0.1], [dA + wD / 2, FH + hD - 0.06, -halfS - 0.1], 0.05, 0.08, mP, col.trimFn);
  beam(bag, 'trim', [dA - wD / 2, FH + hD - 0.06, -halfS - 0.1], [dA + wD / 2, FH + 0.06, -halfS - 0.1], 0.05, 0.08, mP, col.trimFn);
  doorSteps(bag, mP, col, cfg.ground, dA, -1, halfS, cfg.scaleF > 0 ? cfg.scaleF : 1);
  if (L > 3.4) {
    const aW = dA + (dA < 0 ? 1 : -1) * (wD / 2 + 1.2);
    if (Math.abs(aW) < halfL - 0.95) addWindow(bag, mP, aW, -halfS, -1, col, yLo, cfg.win);
  }
}

// ------------------------------------------------------------- hip ----
function hipHouse(bag, fp, cfg) {
  const { R, col } = cfg;
  const n = fp.length;
  const eave = cfg.eaveP, ridge = cfg.ridgeP;
  const run = Math.max(0.8, cfg.halfS);
  const rise = ridge - eave, slope = rise / run, lift = 0.03;

  const found = offsetPoly(fp, 0.02);
  for (let i = 0; i < n; i++) {
    const a = fp[i], b = fp[(i + 1) % n];
    const fa = found[i], fb = found[(i + 1) % n];
    poly(bag, 'dark', [[fa[0], 0, fa[1]], [fb[0], 0, fb[1]], [fb[0], FH, fb[1]], [fa[0], FH, fa[1]]], [0, 1, 0], null, col.foundFn);
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const out = [dy, -dx];
    poly(bag, 'wall', [[a[0], FH, a[1]], [b[0], FH, b[1]], [b[0], eave, b[1]], [a[0], eave, a[1]]], [out[0], 0, out[1]], null, col.wallFn);
    put(bag, 'trim', box(0.1, eave - FH + 0.06, 0.1), M({ pos: [a[0], (FH + eave) / 2 + 0.03, a[1]] }), col.trimFn);
  }

  // straight-skeleton-ish ridge; collapse to a pyramid if it blows up
  let sk = offsetPoly(fp, -run);
  let cx = 0, cz = 0;
  for (const q of fp) { cx += q[0] / n; cz += q[1] / n; }
  const bb = bboxOf(fp), diag = Math.hypot(bb[2] - bb[0], bb[3] - bb[1]);
  if (sk.some(q => Math.hypot(q[0] - cx, q[1] - cz) > diag)) sk = fp.map(() => [cx, cz]);

  for (let i = 0; i < n; i++) {
    const a = fp[i], b = fp[(i + 1) % n];
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const out = [dy, -dx];
    const yE = eave - slope * 0.24 + lift;
    const Ae = [a[0] + out[0] * 0.24, yE, a[1] + out[1] * 0.24];
    const Be = [b[0] + out[0] * 0.24, yE, b[1] + out[1] * 0.24];
    const Vp = sk[i], Vn = sk[(i + 1) % n];
    const far = Math.hypot(Vp[0] - Vn[0], Vp[1] - Vn[1]) > 0.12;
    const yR = ridge + lift;
    if (far) {
      slab(bag, 'roof', [Ae, Be, [Vn[0], yR, Vn[1]], [Vp[0], yR, Vp[1]]], [0, 1, 0], null, col.roofFn, 0.1, [1, 2, 3]);
    } else {
      slab(bag, 'roof', [Ae, Be, [Vn[0], yR, Vn[1]]], [0, 1, 0], null, col.roofFn, 0.1, [1, 2]);
    }
  }
  put(bag, 'trim', box(0.08, 0.14, 0.08), M({ pos: [cx, ridge + lift + 0.05, cz] }), col.trimFn);

  // openings on the two longest edges
  const edges = [];
  for (let i = 0; i < n; i++) {
    const a = fp[i], b = fp[(i + 1) % n];
    edges.push({ i, len: Math.hypot(b[0] - a[0], b[1] - a[1]) });
  }
  edges.sort((p, q) => q.len - p.len);
  let doorA = null, mDoor = null;
  for (const e of edges.slice(0, 2)) {
    if (e.len < 2.6) continue;
    const a = fp[e.i], b = fp[(e.i + 1) % n];
    const dx = (b[0] - a[0]) / e.len, dy = (b[1] - a[1]) / e.len;
    const mE = M({ pos: [(a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2], rotY: Math.atan2(dy, -dx) });
    const nn = clamp(Math.round(e.len / 2.4), 1, 3);
    const dA = doorA === null && e.len > 3 ? (R() - 0.5) * e.len * 0.3 : null;
    if (dA !== null) { doorA = dA; mDoor = mE; }
    for (let k = 0; k < nn; k++) {
      const aL = -e.len / 2 + e.len * (k + 0.5) / nn + (R() - 0.5) * 0.2;
      if (Math.abs(aL) > e.len / 2 - 0.95) continue;
      if (dA !== null && Math.abs(aL - dA) < 0.95) continue;
      addWindow(bag, mE, aL, 0, 1, col, eave, cfg.win);
    }
  }
  if (doorA !== null) addDoor(bag, mDoor, doorA, 0, 1, col, eave);

  const wantChim = cfg.opts.chimney !== undefined ? !!cfg.opts.chimney : R() < 0.65;
  if (wantChim) {
    const aC = R() < 0.5 ? bb[0] + (bb[2] - bb[0]) * 0.25 : bb[0] + (bb[2] - bb[0]) * 0.75;
    const topY = ridge + 0.7;
    put(bag, 'dark', box(0.46, topY - FH, 0.46), M({ pos: [aC, (FH + topY) / 2, cz + (R() - 0.5) * 0.3] }), col.brickFn);
    put(bag, 'trim', box(0.6, 0.09, 0.6), M({ pos: [aC, topY + 0.045, cz] }), col.trimFn);
  }

  if (cfg.opts.solar) {
    const th = Math.atan(slope);
    const d = run * 0.55; // inset from the v+ eave
    const yAt = eave + slope * (run - d) + 0.05;
    for (let i = 0; i < 2; i++) {
      put(bag, 'solar', box(1.5, 0.06, 0.95), M({ pos: [cx + (i - 0.5) * 1.74, yAt, bb[3] - d], rot: [th, 0, 0] }), col.solarC);
    }
  }
}

// ------------------------------------------------------------ createHouse ----
export function createHouse(opts = {}) {
  let fp = opts.footprint;
  if (!fp || fp.length < 3) fp = [[-2.2, -1.6], [2.2, -1.6], [2.2, 1.6], [-2.2, 1.6]];

  // house axis frame: centroid + principal direction. The placement matrix at
  // the end is the exact inverse of this map, so the parts land on the outline.
  let cx = 0, cz = 0;
  for (const p of fp) { cx += p[0] / fp.length; cz += p[1] / fp.length; }
  let cxx = 0, czz = 0, cxz = 0;
  for (const p of fp) { const dx = p[0] - cx, dz = p[1] - cz; cxx += dx * dx; czz += dz * dz; cxz += dx * dz; }
  const th = 0.5 * Math.atan2(2 * cxz, cxx - czz);
  const cs = Math.cos(th), sn = Math.sin(th);
  let polyL = fp.map(([x, z]) => { const dx = x - cx, dz = z - cz; return [dx * cs + dz * sn, -dx * sn + dz * cs]; });
  if (signedArea(polyL) < 0) polyL = polyL.slice().reverse();
  polyL = cleanPoly(polyL);

  const bb = bboxOf(polyL);
  const W = bb[2] - bb[0], D = bb[3] - bb[1];
  const area = Math.abs(signedArea(polyL));
  const S = opts.scale > 0 ? opts.scale : 1;                  // footprint scale
  const SY = opts.heightScale > 0 ? opts.heightScale : S;     // height scale
  const win = Array.isArray(opts.window) && opts.window.length === 2 ? opts.window : WIN;

  const R = rng((Math.imul(opts.seed | 0, 2654435761) ^ 0x9e37) >>> 0);
  // the footprint area picks the class (GREY.md A); a large or many-cornered
  // outline is never given a hip roof, it is cut into clean boxes (GREY.md B)
  let kind = opts.kind
    || (area < SHED_MAX ? 'shed' : isRect(polyL) || !isConvex(polyL) ? 'gable' : 'hip');
  let parts = null;
  if (kind !== 'shed' && kind !== 'hip') {
    parts = rectDecompose(polyL, opts.maxParts ?? 3,
      !!opts.decompose || area > LARGE_MIN || polyL.length > 6);
    if (!parts) kind = 'hip';
    else if (kind !== 'boathouse') kind = 'gable';
  }

  // heights in TRUE metres: the height scale is applied with the placement,
  // so windows, doors and boards keep their pre-scaling size
  const eave = opts.eaveHeight ?? (area < SHED_MAX ? 2.1 : area <= LARGE_MIN ? 2.5 : 3.8);
  const shortHalf = Math.min(W, D) / 2;
  let ridge = opts.ridgeHeight ?? 0;
  // any ridge above the eave is honoured, even the low pitch of a large
  // building; only a missing or inverted one falls back to the steep default
  if (!(ridge > eave + 0.1)) ridge = eave + clamp(shortHalf * 1.1 + 0.55, 1.05, 2.3);

  // colours: per-house hues live in vertex colours so all houses share materials
  const wallC = C(opts.wall ?? [0x8a2a1d, 0x8f3423, 0xb99a44, 0xc2a44f, 0x8e918f, 0x9aa0a3][(R() * 6) | 0]);
  const roofC = C(opts.roof ?? [0x5f656e, 0x6d737b, 0x96573b, 0x747c86][(R() * 4) | 0]);
  const wallDark = wallC.clone().multiplyScalar(0.52);
  const trimW = C(0xf1ece2), trimD = C(0xcfc9bb);
  const foundC = C(0x8d8880);
  const noiseM = (x, z) => 1 + (vnoise3(x * 0.8 + 7.1, 0.5, z * 0.8 - 2.4) - 0.5) * 0.1;
  const col = {
    wallFn: (x, y, z) => { const c = weatherCol(wallC, wallDark, FH, FH + 1.5, y); c.multiplyScalar(noiseM(x, z)); return c; },
    gableFn: (x, y, z) => { const c = col.wallFn(x, y, z); c.multiplyScalar(0.94); return c; },
    trimFn: (x, y, z) => weatherCol(trimW, trimD, 0.35, 1.6, y),
    foundFn: (x, y, z) => { const c = weatherCol(foundC, foundC.clone().multiplyScalar(0.55), 0, 0.9, y); c.multiplyScalar(noiseM(x, z)); return c; },
    roofFn: (x, y, z) => { const c = roofC.clone(); c.multiplyScalar(0.92 + vnoise3(x * 0.55 + 3.3, y * 0.4, z * 0.55) * 0.20); return c; },
    woodFn: (x, y, z) => { const c = C(0x8b8578); c.multiplyScalar(noiseM(x * 2, z * 2)); return c; },
    doorC: C([0x2e3d34, 0x262019, 0x36474f][(R() * 3) | 0]),
    brickFn: (x, y, z) => { const c = C(0x9a4c35); c.multiplyScalar(0.85 + vnoise3(x * 3, y * 3, z * 3) * 0.3); return c; },
    glassCol: () => (opts.glass != null ? C(opts.glass).multiplyScalar(0.8 + R() * 0.4)
      : (R() < 0.65 ? C(0xffc877).multiplyScalar(0.8 + R() * 0.35) : C(0x39434f).multiplyScalar(0.8 + R() * 0.4))),
    solarC: C(0x1a2740),
  };

  const bag = new Bag();
  const ground = opts.ground && typeof opts.ground.at === 'function' ? opts.ground : null;
  const cfg = {
    R, col, opts, eaveP: eave, ridgeP: ridge, kind,
    halfS: shortHalf, mainRect: bb, win, ground, scaleF: S,
  };
  let boxes = [bb];
  if (parts) {
    // One eave line and one ridge line for the whole building (GREY.md B):
    // every box shares the main heights, and a box whose face buries into a
    // brother drops that wall, its gable and its roof overhang to the joint,
    // so the roofs of one house can never melt into each other.
    const list = parts.slice()
      .sort((a, b) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
    cfg.mainRect = list[0];
    boxes = list;
    const mainLongU = list[0][2] - list[0][0] >= list[0][3] - list[0][1];
    list.forEach((r, i) => {
      const longU = r[2] - r[0] >= r[3] - r[1];
      const halfL = Math.max(r[2] - r[0], r[3] - r[1]) / 2;
      const f = i === 0 ? [false, false, false, false] : buriedFaces(r, list);
      const endLo = longU ? f[0] : f[2], endHi = longU ? f[1] : f[3];
      const perp = mainLongU !== longU;
      gablePart(bag, r, Object.assign({}, cfg, {
        main: i === 0,
        endLo, endHi,
        sideLo: longU ? f[2] : f[1],
        sideHi: longU ? f[3] : f[0],
        roofLo: endLo ? -halfL + (perp ? ROOF_OV_S : 0.01) : undefined,
        roofHi: endHi ? halfL - (perp ? ROOF_OV_S : 0.01) : undefined,
      }));
    });
  } else if (kind === 'shed') {
    shedPart(bag, bb, cfg);
  } else {
    hipHouse(bag, polyL, cfg);
  }

  // The foundation the building stands on (GREY.md A), built in the SCALED
  // local frame: the footprint follows the footprint scale, the height stays
  // true. One plain block flush with the walls; boathouses stand on posts.
  const stone = new Bag();
  const postH = ground && ground.postH > 0 ? ground.postH : 0;
  if (ground) for (const r of boxes) {
    const rr = [r[0] * S, r[1] * S, r[2] * S, r[3] * S];
    if (postH > 0) posts(stone, rr, cfg); else plinth(stone, rr, cfg);
  }

  // Placement: the exact inverse of the axis-frame map above, so the parts
  // land on their own outline, scaled about the TRUE centre.
  const floorY = ground && Number.isFinite(ground.floorY) ? ground.floorY : 0;
  const out = bag.merge();
  const body = new THREE.Matrix4().makeTranslation(cx, floorY, cz)
    .multiply(new THREE.Matrix4().makeRotationY(-th))
    .scale(new THREE.Vector3(S, SY, S));
  for (const k in out) out[k].applyMatrix4(body);
  const coverage = (bag.coverage || []).map((c) => ({
    y: floorY + c.y * SY,
    q: c.q.map((p) => { const w = pt3(body, p[0], 0, p[1]); return [w[0], w[2]]; }),
  }));
  const rock = stone.merge();
  const base = new THREE.Matrix4().makeTranslation(cx, 0, cz)
    .multiply(new THREE.Matrix4().makeRotationY(-th));
  for (const k in rock) rock[k].applyMatrix4(base);
  return {
    parts: mergeBags([out, rock]), kind, area, scale: S, heightScale: SY, floorY, coverage,
    wall: wallC.getHex(), roof: roofC.getHex(),
  };
}

// Merge many houses into one geometry-per-material set: list of createHouse
// results (or bare {key: geometry} dicts).
export function mergeHouses(list) {
  return mergeBags(list.map(h => (h && h.parts ? h.parts : h)));
}

