// Landmarks of Sandhamn: clay grey shapes, Anno 1800 silhouette quality,
// present day. createLandmark(b, {THREE, materials}) -> THREE.Group placed in
// the x,z metre coordinates of buildings.json (base y = 0), or null when
// b.name is unknown. Every building: max 25k triangles, merged into exactly
// the three materials {wall, roof, trim}; heights true (eave/ridge from the
// data, roofs may rise to at most 1.2 x the measured ridge); walls stay
// inside the ring scaled by k about its centre.
//
// Local frame per building: the group sits at the ring's centre and is turned
// so the building's long axis follows its true heading. Builders work in the
// centred axis frame: +X = long side, +Z = the front facade (the side the
// photos show or the harbour side).
//
// Units: metres, +Y up. No textures: the clay look lives in geometry shadow.
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const OV = 0.4;          // eaves overhang, everywhere (TASK: eaves 0.4 m)
const TT = 0.12;         // roof plate thickness
const TRI_MAX = 25000;   // per building

// ---------------------------------------------------------------- maths ----
function ptInPoly(x, z, p) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > z) !== (p[j][1] > z) &&
        x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}

// Convex hull of [x,z] points (Andrew monotone chain), no repeated vertex.
function hullOf(pts) {
  const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (run) => {
    const h = [];
    for (const q of run) {
      while (h.length >= 2 && cr(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    return h;
  };
  const lo = chain(s), up = chain(s.slice().reverse());
  lo.pop(); up.pop();
  return lo.concat(up);
}

// Heading of a footprint: the direction of its smallest bounding rectangle
// (calipers over the hull edges). Digitised outlines are made of wall runs, so
// this lands the axis frame on the walls. The covariance of the outline POINTS
// does not: the ring repeats its closing vertex and every vertex weighs one
// instead of its area, so near-square and jagged blocks came out turned 10-45
// degrees; their walls then fell outside their own bounding box and the shrink
// below ate the plan from every side (the paper-thin renders).
function minRectAngle(pts) {
  const h = hullOf(pts);
  let best = null;
  for (let i = 0; h.length > 2 && i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const ux = dx / len, uz = dz / len;
    let f0 = Infinity, f1 = -Infinity, g0 = Infinity, g1 = -Infinity;
    for (const p of h) {
      const f = p[0] * ux + p[1] * uz, g = p[1] * ux - p[0] * uz;
      if (f < f0) f0 = f;
      if (f > f1) f1 = f;
      if (g < g0) g0 = g;
      if (g > g1) g1 = g;
    }
    const ar = (f1 - f0) * (g1 - g0);
    if (!best || ar < best.ar) best = { ar, ux, uz };
  }
  return best ? Math.atan2(best.uz, best.ux) : 0;
}

// Does the outline boundary run through the rect (further than eps inside it)?
// A rect with every corner inside can still be bitten by a notch between two.
function edgeCuts(R, poly, eps) {
  const x0 = R.x0 + eps, x1 = R.x1 - eps, z0 = R.z0 + eps, z1 = R.z1 - eps;
  if (x1 <= x0 || z1 <= z0) return true;
  for (let i = 0; i + 1 < poly.length; i++) {
    const a = poly[i], b = poly[i + 1];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const p = [-dx, dx, -dz, dz];
    const q = [a[0] - x0, x1 - a[0], a[1] - z0, z1 - a[1]];
    let t0 = 0, t1 = 1, ok = true;
    for (let k = 0; k < 4; k++) {
      if (p[k] === 0) { if (q[k] < 0) { ok = false; break; } continue; }
      const t = q[k] / p[k];
      if (p[k] < 0) { if (t > t0) t0 = t; } else if (t < t1) t1 = t;
      if (t0 > t1) { ok = false; break; }
    }
    if (ok && t1 > t0) return true;
  }
  return false;
}

// The widest rectangle inside `req` that the outline holds: corners (tested
// `margin` in from the sides) inside the outline, and no outline edge cutting
// through it. Sides are taken from the outline's own x-breaks, which is where
// the sides of an inscribed rectangle end up on a wall-run footprint. Nudging
// the violated edge in instead (what this did before) walks a whole edge to the
// worst notch and eats the plan: the fitted block came back 1 m deep. The
// result is written back into `req` (builders keep using their own rect) and
// never smaller than it has to be: a request the outline cannot hold at all
// comes back untouched, so a porch or deck is never swallowed.
function shrinkToPoly(req, poly, margin) {
  const m = Math.min(0.2, Math.max(0.05, margin || 0.1));
  const MIN_SIDE = 2, EPS = 0.02;
  const cs = (r) => [[r.x0 + m, r.z0 + m], [r.x1 - m, r.z0 + m],
    [r.x1 - m, r.z1 - m], [r.x0 + m, r.z1 - m]];
  if (!edgeCuts(req, poly, EPS) &&
    cs(req).every(([x, z]) => ptInPoly(x, z, poly))) return req;
  const xs = [req.x0, req.x1];
  for (const [x] of poly) if (x > req.x0 && x < req.x1) xs.push(x);
  xs.sort((a, b) => a - b);
  // the z intervals inside the outline on the vertical line x
  const cache = new Map();
  const cut = (x) => {
    let v = cache.get(x);
    if (v) return v;
    const c = [];
    for (let i = 0; i + 1 < poly.length; i++) {
      const a = poly[i], b = poly[i + 1];
      if ((a[0] - x) * (b[0] - x) < 0) {
        c.push(a[1] + (x - a[0]) * (b[1] - a[1]) / (b[0] - a[0]));
      }
    }
    c.sort((p, q) => p - q);
    v = [];
    for (let i = 0; i + 1 < c.length; i += 2) v.push([c[i], c[i + 1]]);
    cache.set(x, v);
    return v;
  };
  let best = 0, fit = null, loose = 0, looseR = null;
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const xa = xs[i], xb = xs[j];
      if (xb - xa < MIN_SIDE) continue;
      for (const [a0, a1] of cut(xa + m)) {
        for (const [b0, b1] of cut(xb - m)) {
          const z0 = Math.max(a0, b0, req.z0) + m;
          const z1 = Math.min(a1, b1, req.z1) - m;
          if (z1 - z0 < MIN_SIDE) continue;
          const r = { x0: xa, x1: xb, z0, z1 };
          const ar = (xb - xa) * (z1 - z0);
          if (ar > loose) { loose = ar; looseR = r; }
          if (ar > best && !edgeCuts(r, poly, EPS)) { best = ar; fit = r; }
        }
      }
    }
  }
  const out = fit || looseR;
  if (out) {
    req.x0 = out.x0; req.x1 = out.x1; req.z0 = out.z0; req.z1 = out.z1;
  }
  return req;
}

// Does the outline really hold this rect (corners inside, no edge through
// it)? Bays, porches, verandas and decks are built only when this passes,
// so nothing is ever placed on a wall that shrinkToPoly later starved.
function rectInPoly(R, poly, eps) {
  const r = { x0: R.x0 + eps, x1: R.x1 - eps, z0: R.z0 + eps, z1: R.z1 - eps };
  if (r.x1 <= r.x0 || r.z1 <= r.z0) return false;
  if (edgeCuts(r, poly, 0.02)) return false;
  return [[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]]
    .every(([x, z]) => ptInPoly(x, z, poly));
}

function rotPts(d, ang) {
  const ca = Math.cos(-ang), sa = Math.sin(-ang);
  return d.map(([x, z]) => [x * ca - z * sa, x * sa + z * ca]);
}

// ------------------------------------------------------------------- kit ----
class Kit {
  constructor(T) {
    this.T = T;
    this.g = { wall: [], roof: [], trim: [], glass: [] };
    this.tris = 0;
    this._up = new T.Vector3(0, 1, 0);
    this._zax = new T.Vector3(0, 0, 1);
  }
  add(key, geo) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g.hasAttribute('uv')) g.deleteAttribute('uv'); // merge needs one attr set
    this.tris += g.attributes.position.count / 3;
    this.g[key].push(g);
  }
  box(key, w, h, d, x, y, z, ry = 0) {
    const T = this.T;
    const G = new T.BoxGeometry(w, h, d);
    G.applyMatrix4(new T.Matrix4().compose(
      new T.Vector3(x, y, z),
      new T.Quaternion().setFromAxisAngle(this._up, ry),
      new T.Vector3(1, 1, 1)));
    this.add(key, G);
  }
  // box placed by a parent frame matrix, at local (u along, v up, n out)
  boxM(key, w, h, d, M, u = 0, v = 0, n = 0) {
    const T = this.T;
    const G = new T.BoxGeometry(w, h, d);
    G.applyMatrix4(M.clone().multiply(new T.Matrix4().makeTranslation(u, v, n)));
    this.add(key, G);
  }
  // convex polygon (pts [x,y,z]) swept along `ext`: a closed plate or prism,
  // every face wound outward by a centroid test (solid is convex).
  solid(key, pts, ext) {
    const T = this.T;
    const bot = pts.map(p => [p[0] + ext[0], p[1] + ext[1], p[2] + ext[2]]);
    const all = pts.concat(bot);
    const cx = all.reduce((s, p) => s + p[0], 0) / all.length;
    const cy = all.reduce((s, p) => s + p[1], 0) / all.length;
    const cz = all.reduce((s, p) => s + p[2], 0) / all.length;
    const pos = [];
    const tri = (a, b, c) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const mx = (a[0] + b[0] + c[0]) / 3 - cx;
      const my = (a[1] + b[1] + c[1]) / 3 - cy;
      const mz = (a[2] + b[2] + c[2]) / 3 - cz;
      if (nx * mx + ny * my + nz * mz < 0) { const t = b; b = c; c = t; }
      pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    };
    for (let i = 1; i < pts.length - 1; i++) tri(pts[0], pts[i], pts[i + 1]);
    for (let i = 1; i < bot.length - 1; i++) tri(bot[0], bot[i], bot[i + 1]);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      tri(a, b, bot[(i + 1) % pts.length]);
      tri(a, bot[(i + 1) % pts.length], bot[i]);
    }
    const G = new T.BufferGeometry();
    G.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    G.computeVertexNormals();
    this.add(key, G);
  }
  plate(key, pts) { this.solid(key, pts, [0, -TT, 0]); }
  // board from p0 to p1 (metres, [x,y,z] arrays)
  beam(key, p0, p1, w, h) {
    const T = this.T;
    const a = new T.Vector3(...p0), b = new T.Vector3(...p1);
    const d = b.clone().sub(a);
    const len = d.length();
    if (len < 1e-4) return;
    const q = new T.Quaternion().setFromUnitVectors(this._zax, d.normalize());
    const G = new T.BoxGeometry(w, h, len);
    G.applyMatrix4(new T.Matrix4().compose(
      a.clone().add(b).multiplyScalar(0.5), q, new T.Vector3(1, 1, 1)));
    this.add(key, G);
  }
  cyl(key, r, h, seg, x, y, z) {
    const T = this.T;
    const G = new T.CylinderGeometry(r, r, h, seg);
    G.applyMatrix4(new T.Matrix4().makeTranslation(x, y, z));
    this.add(key, G);
  }
  // frame matrix of a wall face: a point on the wall, yaw so local +Z = out.
  face(x, z, yaw) {
    return new this.T.Matrix4().compose(
      new this.T.Vector3(x, 0, z),
      new this.T.Quaternion().setFromAxisAngle(this._up, yaw),
      new this.T.Vector3(1, 1, 1));
  }
}

// ------------------------------------------------------------- elements ----
// Framed window: a light frame board against the wall, a mid blue-grey
// glass pane (director 22:35 - the dark 'trim' panes read black), 8 cm
// white frame boards and light mullions resting on the pane, a sill
// growing out of the wall. `M` is a face frame; u along the wall, yc the
// pane centre height.
function win(K, M, u, yc, w = 1.1, h = 1.4, nv = 1, nh = 1, fr = 0.08) {
  K.boxM('wall', w + 3 * fr, h + 3 * fr, 0.06, M, u, yc, 0.035);
  K.boxM('glass', w, h, 0.06, M, u, yc, 0.09);
  // frame boards around the pane: 8 cm default, wider where the facade
  // wants more trim (director 23:05, the customs house)
  K.boxM('wall', w + 2 * fr, fr, 0.1, M, u, yc + h / 2 + fr / 2, 0.11);
  K.boxM('wall', w + 2 * fr, fr, 0.1, M, u, yc - h / 2 - fr / 2, 0.11);
  K.boxM('wall', fr, h + 2 * fr, 0.1, M, u - w / 2 - fr / 2, yc, 0.11);
  K.boxM('wall', fr, h + 2 * fr, 0.1, M, u + w / 2 + fr / 2, yc, 0.11);
  for (let i = 0; i < nv; i++) {
    K.boxM('wall', 0.08, h, 0.06, M, u + (i - (nv - 1) / 2) * (w / nv), yc, 0.15);
  }
  for (let j = 0; j < nh; j++) {
    K.boxM('wall', w, 0.08, 0.06, M, u, yc + (j - (nh - 1) / 2) * (h / nh), 0.15);
  }
  K.boxM('wall', w + 4.5 * fr, 0.09, 0.2, M, u, yc - h / 2 - 0.12, 0.08);
}

// Real door leaf: dark leaf + light frame + pull rail.
function door(K, M, u, y0, w = 1.0, h = 2.1) {
  K.boxM('wall', w + 0.34, h + 0.22, 0.07, M, u, y0 + h / 2, 0.045);
  K.boxM('trim', w, h, 0.07, M, u, y0 + h / 2, 0.10);
  K.boxM('wall', 0.06, 0.5, 0.06, M, u + w / 2 - 0.16, y0 + h / 2, 0.15);
}

// Windows evenly filling [uA,uB] on a face, as many as fit.
function winRow(K, M, uA, uB, yc, w = 1.1, h = 1.4, nv = 1, nh = 1, pitch = 0, fr = 0.08) {
  if (uB - uA < 0.6) return 0;
  const p = pitch || (w + 1.5);
  const n = Math.max(1, Math.round((uB - uA) / p));
  const step = (uB - uA) / n;
  for (let i = 0; i < n; i++) win(K, M, uA + step * (i + 0.5), yc, w, h, nv, nh, fr);
  return n;
}

// The owner's foundation rule (TASK line 7 - it overrides the plinth rule
// of line 6): plain, flush with the wall, 0.15-0.4 m. Enforced HERE so no
// builder brings back the dark protruding 0.5-0.85 m base bands the s3-s5
// renders show.
function plinth(K, R, h = 0.4, e = 0.03) {
  const hh = Math.min(Math.max(h, 0.15), 0.4), ee = Math.min(e, 0.04);
  // STONE-GREY ('roof'), flush with the wall: v11 drew it in the dark
  // 'trim' and every building on the page wore black socks (photos: pale
  // stone bases, kapell December photo bare grey stone)
  K.box('roof', R.x1 - R.x0 + 2 * ee, hh + 0.1, R.z1 - R.z0 + 2 * ee,
    (R.x0 + R.x1) / 2, (hh - 0.1) / 2, (R.z0 + R.z1) / 2);
}

function wallBox(K, R, y0, y1) {
  K.box('wall', R.x1 - R.x0, y1 - y0, R.z1 - R.z0,
    (R.x0 + R.x1) / 2, (y0 + y1) / 2, (R.z0 + R.z1) / 2);
}

function corners(K, R, y0, y1, s = 0.16) {
  const yc = (y0 + y1) / 2, h = y1 - y0;
  for (const [x, z] of [[R.x0, R.z0], [R.x1, R.z0], [R.x1, R.z1], [R.x0, R.z1]]) {
    K.box('wall', s, h, s, x, yc, z);
  }
}

function chimney(K, x, z, y0, y1, w = 0.55, d = 0.6) {
  K.box('wall', w, Math.max(0.3, y1 - y0), d, x, (y0 + y1) / 2, z);
  K.box('roof', w + 0.1, 0.08, d + 0.1, x, y1 - 0.04, z); // cap: stone/metal grey, no black T
}

function pole(K, x, z, y0, h, r = 0.06) {
  K.box('trim', r, h, r, x, y0 + h / 2, z);
  K.box('trim', r * 3, r * 3, r * 3, x, y0 + h, z); // finial ball
}

// --------------------------------------------------------------- roofs ----
// Ridge along X: two plates meeting on the ridge line, wall gables at both
// ends, a ridge cap board. Callers keep eave + rise <= 1.2 x measured ridge.
function gableRoof(K, R, eave, rise, o = {}) {
  const ov = o.ov ?? OV;
  const zc = (R.z0 + R.z1) / 2, dz = (R.z1 - R.z0) / 2;
  const ry = eave + rise;
  const yE = eave - ov * (rise / Math.max(0.3, dz));
  for (const s of [1, -1]) {
    const zE = zc + s * (dz + ov);
    K.plate('roof', [
      [R.x0 - ov, ry + 0.06, zc], [R.x1 + ov, ry + 0.06, zc],
      [R.x1 + ov, yE, zE], [R.x0 - ov, yE, zE],
    ]);
  }
  K.box('roof', R.x1 - R.x0 + 2 * ov, 0.1, 0.3, (R.x0 + R.x1) / 2, ry + 0.11, zc);
  if (o.gables !== false) {
    for (const x of [R.x0, R.x1]) {
      K.solid('wall', [
        [x, eave, R.z0], [x, eave, R.z1], [x, ry, zc],
      ], [x === R.x0 ? 0.14 : -0.14, 0, 0]);
    }
  }
}

// Hipped roof, low pitch; pyramid cap when the plan is square.
function hipRoof(K, R, eave, rise, o = {}) {
  const ov = o.ov ?? OV;
  const X0 = R.x0 - ov, X1 = R.x1 + ov, Z0 = R.z0 - ov, Z1 = R.z1 + ov;
  const dz = (R.z1 - R.z0) / 2, zc = (R.z0 + R.z1) / 2;
  const ry = eave + rise;
  const ey = eave - ov * (rise / Math.max(0.3, dz));
  const L = R.x1 - R.x0, D = R.z1 - R.z0;
  if (L >= D + 1) {
    const rr = (Z1 - Z0) / 2;
    K.plate('roof', [[X0, ey, Z1], [X1, ey, Z1], [X1 - rr, ry + 0.06, zc], [X0 + rr, ry + 0.06, zc]]);
    K.plate('roof', [[X1, ey, Z0], [X0, ey, Z0], [X0 + rr, ry + 0.06, zc], [X1 - rr, ry + 0.06, zc]]);
    K.plate('roof', [[X0, ey, Z1], [X0, ey, Z0], [X0 + rr, ry + 0.06, zc]]);
    K.plate('roof', [[X1, ey, Z0], [X1, ey, Z1], [X1 - rr, ry + 0.06, zc]]);
    K.box('roof', Math.max(0.4, L - D), 0.1, 0.3, (R.x0 + R.x1) / 2, ry + 0.11, zc);
  } else {
    const xc = (R.x0 + R.x1) / 2;
    const apex = [xc, ry + 0.12, zc];
    const ring = [[X0, ey, Z1], [X1, ey, Z1], [X1, ey, Z0], [X0, ey, Z0]];
    for (let i = 0; i < 4; i++) {
      K.plate('roof', [ring[i], ring[(i + 1) % 4], apex]);
    }
  }
}

// Small pyramidal cap (cupolas, towers, vents).
function pyramid(K, cx, cz, hw, yBase, rise) {
  const apex = [cx, yBase + rise, cz];
  const ring = [
    [cx - hw, yBase, cz + hw], [cx + hw, yBase, cz + hw],
    [cx + hw, yBase, cz - hw], [cx - hw, yBase, cz - hw],
  ];
  for (let i = 0; i < 4; i++) K.plate('roof', [ring[i], ring[(i + 1) % 4], apex]);
}

// ----------------------------------------------------- railings/veranda ----
// One railing panel from a to b along the deck edge: rails + X-brace.
function railPanel(K, ax, az, bx, bz, deckY, h = 0.95, bal = false) {
  const len = Math.hypot(bx - ax, bz - az);
  if (len < 0.3) return;
  const ry = Math.atan2(bx - ax, bz - az) - Math.PI / 2;
  const cx = (ax + bx) / 2, cz = (az + bz) / 2;
  K.box('wall', 0.11, h, 0.11, ax, deckY + h / 2, az);
  K.box('wall', 0.11, h, 0.11, bx, deckY + h / 2, bz);
  K.box('wall', len, 0.09, 0.12, cx, deckY + h, cz, ry);
  K.box('wall', len, 0.07, 0.1, cx, deckY + 0.32, cz, ry);
  if (bal) { // dense white balusters - Dykarbaren's balcony, July photo
    const nb = Math.max(2, Math.round(len / 0.16));
    for (let i = 0; i <= nb; i++)
      K.box('wall', 0.05, h - 0.16, 0.05, ax + (bx - ax) * i / nb,
        deckY + h / 2, az + (bz - az) * i / nb);
  } else { // wood/white braces - no photo shows a BLACK rail
    K.beam('wall', [ax + (bx - ax) * 0.06, deckY + 0.14, az + (bz - az) * 0.06],
      [bx - (bx - ax) * 0.06, deckY + h - 0.1, bz - (bz - az) * 0.06], 0.07, 0.05);
    K.beam('wall', [bx - (bx - ax) * 0.06, deckY + 0.14, bz - (bz - az) * 0.06],
      [ax + (bx - ax) * 0.06, deckY + h - 0.1, az + (bz - az) * 0.06], 0.07, 0.05);
  }
}

// Raised wooden veranda deck with posts, a head beam and X-railings, kept
// inside the outline. The wall it stands against is at z = z1 (front, +Z).
function veranda(K, { x0, x1, z0, z1, deckY = 0.5, eave, postEvery = 2.6,
  rail = true }) {
  K.box('trim', x1 - x0 + 0.3, 0.16, z1 - z0 + 0.3,
    (x0 + x1) / 2, deckY - 0.08, (z0 + z1) / 2); // deck slab
  const n = Math.max(2, Math.round((x1 - x0) / postEvery));
  for (let i = 0; i <= n; i++) {
    const x = x0 + (x1 - x0) * i / n;
    K.box('wall', 0.15, Math.max(0.2, eave - 0.2 - deckY), 0.15,
      x, (deckY + eave - 0.2) / 2, z1 - 0.15);
  }
  K.box('trim', x1 - x0 + 0.3, 0.16, 0.16, (x0 + x1) / 2, eave - 0.24, z1 - 0.15);
  if (!rail) return;
  railPanel(K, x0, z1, x1, z1, deckY);
  railPanel(K, x0, z0, x0, z1, deckY);
  railPanel(K, x1, z0, x1, z1, deckY);
}

// Steps down from a door or deck at the FRONT wall (plane z = zf).
function steps(K, u, zf, yTop, w = 1.6, n = 3) {
  const drop = yTop / n;
  for (let i = 0; i < n; i++) {
    K.box('roof', w + 0.2 * i, drop, 0.42, // pale STONE treads (self-review 6:
    // 'trim' painted every entry stair on the page black)
      u, yTop - drop * (i + 0.5), zf + 0.24 + 0.42 * i);
  }
}

// Axis frames of the four walls of a rect.
function facesOf(K, R) {
  return {
    S: (K2) => K2.face(0, R.z1, 0),             // front, +Z
    N: (K2) => K2.face(0, R.z0, Math.PI),       // back
    E: (K2) => K2.face(R.x1, 0, Math.PI / 2),
    W: (K2) => K2.face(R.x0, 0, -Math.PI / 2),
  };
}

// The same four faces, but centred on the rect: u is measured from the
// middle of each side. A sub-block (wing, pavilion, annex, the hotel's
// rear body) is not symmetric about the frame origin, and facesOf() maps
// absolute u through the face yaw, which mirrors it about 0 - openings
// land on the wrong half of an off-centre wall or outside it. Every
// decoration that belongs to a rect other than the centred main block
// must take its frames here with u relative to the side centre.
function sideFaces(K, R) {
  const xc = (R.x0 + R.x1) / 2, zc = (R.z0 + R.z1) / 2;
  return {
    S: (K2) => K2.face(xc, R.z1, 0),
    N: (K2) => K2.face(xc, R.z0, Math.PI),
    E: (K2) => K2.face(R.x1, zc, Math.PI / 2),
    W: (K2) => K2.face(R.x0, zc, -Math.PI / 2),
  };
}

// ============================================================ buildings ====
// Each builder fills the kit. R = main outline shrunk inside the k-scaled
// ring; poly = the scaled ring itself (for wings/decks); eave/ridge = true
// measured metres; ridgeMax = 1.2 x measured ridge (hard ceiling).

function bSeglarhotell(K, c) {
  const { R, poly, eave, ridgeMax } = c;
  const L = R.x1 - R.x0;
  // Main block: the rear body of the huge outline; the front strip carries
  // the row of cross gables (the digitised zigzag IS their row).
  const bayD = Math.min(4.6, (R.z1 - R.z0) * 0.28);
  const main = { x0: R.x0, x1: R.x1, z0: R.z0, z1: R.z1 - bayD };
  shrinkToPoly(main, poly, 0.15);
  const eave2 = Math.min(eave, ridgeMax - 1.6);
  wallBox(K, main, 0.4, eave2);
  plinth(K, main, 0.55);
  corners(K, main, 0.45, eave2);
  gableRoof(K, main, eave2, 2.8);
  // Five cross gables along the harbour front, the central one taller with
  // the round attic window (photo: the gable chain + clock gable + door).
  const nB = 5;
  const span = L * 0.86;
  const bx0 = (R.x0 + R.x1) / 2 - span / 2;
  const bw = span / nB * 0.74;
  for (let i = 0; i < nB; i++) {
    const cx = bx0 + span * (i + 0.5) / nB;
    const bay = { x0: cx - bw / 2, x1: cx + bw / 2, z0: main.z1 - 1.2, z1: R.z1 };
    shrinkToPoly(bay, poly, 0.1);
    // the strip outline only holds some bays; windows are measured off the
    // wall that was really built (face at the shrunk centre, u relative), so
    // a starved bay leaves no glass floating and none mirrored off-centre.
    const bwi = bay.x1 - bay.x0;
    if (bwi < 2.4 || bay.z1 - bay.z0 < 0.9) continue;
    const bc = (bay.x0 + bay.x1) / 2;
    const tall = i === 2;
    const be = eave2 + (tall ? 1.3 : 0);
    wallBox(K, bay, 0.4, be);
    corners(K, bay, 0.45, be, 0.14);
    const rise = Math.max(0.8, Math.min(2.9, ridgeMax - be));
    gableRoof(K, bay, be, rise);
    const BFM = K.face(bc, bay.z1, 0);
    const off = Math.min(bw * 0.24, bwi / 2 - 0.75);
    const us = off < 0.35 ? [0] : [-off, off];
    for (const y of [2.1, 5.3, 8.1]) {
      if (y + 0.9 > be - 0.3) continue;
      for (const u of us) win(K, BFM, u, y, 1.0, 1.35);
    }
    if (tall) {
      door(K, BFM, 0, 0.5, 1.1, 2.15);
      K.boxM('trim', 1.6, 0.18, 0.7, BFM, 0, 0.42, 0.3); // threshold step
      // round window high in the gable (octagon plate + light cross) + finial
      K.cyl('trim', 0.72, 0.08, 8, bc, be + 1.05, bay.z1 + 0.1);
      K.box('wall', 0.14, 1.3, 0.1, bc, be + 1.05, bay.z1 + 0.16);
      K.box('wall', 1.3, 0.14, 0.1, bc, be + 1.05, bay.z1 + 0.16);
      K.box('wall', 0.12, 1.0, 0.12, bc, be + rise + 0.55, bay.z0 + 0.7);
      pole(K, bc, bay.z0 + 0.7, be + rise + 1.05, 1.4, 0.05);
    }
  }
  // Windows on the visible main-band strips between the bays + back + ends.
  const MF = facesOf(K, main);
  for (let i = 0; i < nB - 1; i++) {
    const gapA = bx0 + span * (i + 0.5) / nB + bw / 2 + 0.4;
    const gapB = bx0 + span * (i + 1.5) / nB - bw / 2 - 0.4;
    if (gapB - gapA < 1.2) continue;
    for (const y of [2.1, 5.3, 8.1]) {
      if (y + 0.9 < eave2 - 0.3) win(K, MF.S(K), (gapA + gapB) / 2, y, 1.0, 1.35);
    }
  }
  for (const y of [2.1, 5.3, 8.1]) winRow(K, MF.N(K), R.x0 + 1.2, R.x1 - 1.2, y, 1.0, 1.35);
  // main block E/W rows: main is asymmetric in z (front strip taken), so
  // use faces centred on its own sides
  const mzc = (main.z0 + main.z1) / 2, mzh = (main.z1 - main.z0) / 2 - 1.2;
  const ME = K.face(main.x1, mzc, Math.PI / 2);
  const MW = K.face(main.x0, mzc, -Math.PI / 2);
  for (const y of [2.1, 5.3, 8.1]) {
    winRow(K, ME, -mzh, mzh, y, 1.0, 1.35);
    winRow(K, MW, -mzh, mzh, y, 1.0, 1.35);
  }
  // gable windows so the tall end walls do not blank out under the eaves
  win(K, ME, 0, eave2 + 0.75, 0.85, 1.1);
  win(K, MW, 0, eave2 + 0.75, 0.85, 1.1);
  // Low quay-level veranda deck between the last bay and the east end
  // (photo: deck with X-railing along the water) - only where the outline
  // really holds the deck, else it renders as a floating line.
  const vd = { x0: bx0 + span * 0.97, x1: R.x1 - 0.6, z0: main.z1 + 0.2,
    z1: R.z1 - 0.4 };
  shrinkToPoly(vd, poly, 0.05);
  if ((vd.x1 - vd.x0) * (vd.z1 - vd.z0) >= 4 && rectInPoly(vd, poly, 0.02))
    veranda(K, { x0: vd.x0, x1: vd.x1, z0: vd.z0, z1: vd.z1, deckY: 0.5,
      eave: 3.1, postEvery: 2.0 });
  // Look-out tower behind the central gable (photo: tall red truss tower):
  // chunky splayed legs rooted under the main roof, railed deck just above
  // the main roof surface, open truss cap and mast - readable at camera
  // distance, not an antenna.
  const tx = (R.x0 + R.x1) / 2, tz = (main.z0 + main.z1) / 2 - 0.5;
  const rm = 2.8;
  const ty1 = eave2 + rm + 1.0; // deck just above the main ridge (photos)
  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    K.beam('wall', [tx + dx * 1.35, eave2 + rm - 1.0, tz + dz * 1.35],
      [tx + dx * 1.1, ty1, tz + dz * 1.1], 0.3, 0.3);
  }
  K.box('trim', 3.4, 0.2, 3.4, tx, ty1 + 0.1, tz);
  for (const [ax, az, bx, bz] of [[-1.2, -1.2, 1.2, -1.2], [1.2, -1.2, 1.2, 1.2],
    [1.2, 1.2, -1.2, 1.2], [-1.2, 1.2, -1.2, -1.2]])
    railPanel(K, tx + ax, tz + az, tx + bx, tz + bz, ty1 + 0.2);
  // open truss cap: posts from the deck corners to a steep pyramid
  const capY = ty1 + 1.2;
  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]])
    K.beam('wall', [tx + dx * 1.15, ty1 + 0.2, tz + dz * 1.15],
      [tx + dx * 0.7, capY, tz + dz * 0.7], 0.16, 0.16);
  K.box('wall', 1.56, 0.12, 1.56, tx, capY + 0.06, tz);
  pyramid(K, tx, tz, 1.05, capY + 0.12, 1.05);
  pole(K, tx, tz, capY + 1.17, 1.5, 0.07);
  chimney(K, R.x1 - 3.5, (main.z0 + main.z1) / 2, eave2 - 0.5, eave2 + 5.2);
}

function bSands(K, c) {
  const { R, poly, eave, ridgeMax } = c;
  // Sands Hotell rebuilt on its OWN photos (Sands_hotel_Sandhamn__
  // Sands_Hotell_202508_01-03 + AERIAL__Sands_Hotell): the tall pale
  // facade to the terrace side (+Z) carries a central pediment with
  // four tall double bays, a big gable pane, deep rakes and the flag;
  // the hip roof starts back from the facade, whose wing tops read as
  // a FLAT roof terrace edged by a thin railing (photo 03), with two
  // low-hipped roof cabins (the aerial's two roof triangles, photo 01);
  // three window rows all round. The invented cupola + cornice from the
  // old far harbour view are gone.
  const e = eave;
  const F = facesOf(K, R);
  const uc = (R.x0 + R.x1) / 2, L = R.x1 - R.x0;
  wallBox(K, R, 0.4, e);
  plinth(K, R, 0.4);
  corners(K, R, 0.45, e);
  const zB = R.z1 - 3.0; // hip front eave line: front strip is the deck
  const rise = Math.min(2.3, ridgeMax - e - 0.2);
  hipRoof(K, { x0: R.x0, x1: R.x1, z0: R.z0, z1: zB }, e, rise);
  // wing-top terrace: photo 202508_03 shows a SOLID stone parapet with
  // square piers and a coping, not a slab edge with hairline wires (the
  // s4 band that read as a white soffit + wires across the facade)
  const deckY = e - 3.3;
  K.box('wall', L, 0.16, R.z1 - zB + 0.25, uc, deckY - 0.08,
    (zB + R.z1) / 2 + 0.025); // ends flush with the walls; s4 blade gone
  const pw = 4.2;
  for (const [a, b] of [[R.x0 + 0.2, uc - pw - 0.45], [uc + pw + 0.45, R.x1 - 0.2]]) {
    if (b - a < 1) continue;
    K.box('wall', b - a, 0.75, 0.45, (a + b) / 2, deckY + 0.38, R.z1 + 0.22);
    const np = Math.max(2, Math.round((b - a) / 2.6));
    for (let i = 0; i <= np; i++) {
      const x = a + (b - a) * i / np;
      K.box('wall', 0.42, 1.02, 0.5, x, deckY + 0.51, R.z1 + 0.22);
    }
    K.box('wall', b - a, 0.09, 0.55, (a + b) / 2, deckY + 0.8, R.z1 + 0.22);
  }
  // pediment: projecting wall strip, gable, deep rakes, crest + flag
  let pd = 0;
  for (const d of [0.45, 0.3, 0.15]) {
    const q = { x0: uc - pw, x1: uc + pw, z0: R.z1 - 1.2, z1: R.z1 + d };
    if (rectInPoly(q, poly, 0.02)) { pd = d; break; }
  }
  const zF = R.z1 + pd;
  K.box('wall', 2 * pw + 0.1, e - 0.3, 1.2 + pd, uc, (0.25 + e) / 2,
    (R.z1 - 1.2 + zF) / 2);
  K.solid('wall', [
    [uc - pw, e - 0.05, zF], [uc + pw, e - 0.05, zF], [uc, e + 2.5, zF],
  ], [0, 0, -(1.2 + pd)]);
  for (const s of [1, -1]) {
    // rake cornice AS IN PHOTO 202508_03: slim, stone-grey, lying IN the
    // rake line from the pediment base to its apex (e + 2.5); the s4 V of
    // black trim started 0.42 below the base and was 0.36 m thick
    K.plate('roof', [
      [uc + s * (pw + 0.18), e - 0.15, zF + 0.26],
      [uc, e + 2.56, zF + 0.26],
      [uc, e + 2.56, zF + 0.05],
      [uc + s * (pw + 0.18), e - 0.15, zF + 0.05],
    ]);
  }
  K.box('trim', 1.5, 0.1, 0.3, uc, e + 2.56, zF - 0.2);
  pole(K, uc, zF - 0.2, e + 2.61, 1.7, 0.06);
  K.box('wall', 0.8, 0.45, 0.04, uc + 0.42, e + 3.93, zF - 0.2); // flag
  const PF = K.face(uc, zF, 0);
  door(K, PF, 0, 0.5, 1.4, 2.4);
  steps(K, uc, zF, 0.5, 1.6, 2);
  for (const s of [-1, 1]) win(K, PF, s * 2.65, 1.9, 1.5, 1.7, 2, 1);
  for (const s of [-1, 1]) {
    win(K, PF, s * 1.05, 5.0, 1.5, 2.0, 2, 2);
    win(K, PF, s * 1.05, 7.9, 1.5, 2.0, 2, 2);
    win(K, PF, s * 3.15, 5.0, 1.5, 2.0, 2, 2);
    win(K, PF, s * 3.15, 7.9, 1.5, 2.0, 2, 2);
  }
  // panel boards under the tall pediment bays (photo 202508_03)
  for (const s of [-1, 1])
    for (const u of [s * 1.05, s * 3.15])
      for (const py of [3.65, 6.55])
        K.box('wall', 1.5, 0.7, 0.07, uc + u, py, zF + 0.05);
  win(K, PF, 0, e + 0.85, 1.7, 1.8, 2, 2);
  for (const s of [-1, 1]) win(K, PF, s * 1.9, e + 0.35, 1.0, 1.0, 2, 1);
  // three window rows, wings and back, on the ends too (photo 202508_01)
  for (const y of [1.9, 5.0, 7.9]) {
    winRow(K, F.S(K), R.x0 + 1.2, uc - pw - 0.7, y, 1.1, 1.6, 2, 1, 2.8);
    winRow(K, F.S(K), uc + pw + 0.7, R.x1 - 1.2, y, 1.1, 1.6, 2, 1, 2.8);
    winRow(K, F.N(K), R.x0 + 1.2, R.x1 - 1.2, y, 1.1, 1.6, 2, 1, 2.8);
  }
  for (const y of [1.9, 5.0, 7.9]) {
    winRow(K, F.E(K), R.z0 + 1.2, R.z1 - 1.2, y, 1.1, 1.6);
    winRow(K, F.W(K), R.z0 + 1.2, R.z1 - 1.2, y, 1.1, 1.6);
  }
  // two low-hipped roof cabins flanking the pediment on the deck
  // (AERIAL__Sands_Hotell: two roof volumes; photo 01: cabins + railing)
  for (const s of [-1, 1]) {
    const hR = { x0: uc + s * 6.6 - 1.3, x1: uc + s * 6.6 + 1.3,
      z0: R.z1 - 2.6, z1: R.z1 - 0.6 };
    K.box('wall', 2.6, 1.35, 2.0, uc + s * 6.6, deckY + 0.78,
      (hR.z0 + hR.z1) / 2);
    hipRoof(K, hR, deckY + 1.35, 0.5, { ov: 0.22 });
    win(K, K.face(uc + s * 6.6, hR.z1, 0), 0, deckY + 0.8, 1.3, 0.95, 2, 1);
  }
}

function bTullhus(K, c) {
  const { R, eave, ridgeMax } = c;
  const F = facesOf(K, R);
  wallBox(K, R, 0.3, eave);
  plinth(K, R, 0.4);
  // lighter corner pilasters, WHITE not black (director 23:05), kept
  // under the roof plates (top eave - 0.9)
  for (const [x, z] of [[R.x0, R.z0], [R.x1, R.z0], [R.x1, R.z1], [R.x0, R.z1]]) {
    K.box('wall', 0.44, eave - 0.9, 0.44, x, (eave + 0.2) / 2, z);
  }
  // steep stone hip as the Eknö harbour photo and AERIAL show (~35 deg);
  // the measured ridge gave only 2.7 m, the 1.2 x ceiling allows 4.88
  const riseT = Math.min(4.1, ridgeMax - eave - 0.3);
  hipRoof(K, R, eave, riseT);
  K.box('wall', R.x1 - R.x0 + 0.5, 0.3, R.z1 - R.z0 + 0.5,
    (R.x0 + R.x1) / 2, eave - 0.4, (R.z0 + R.z1) / 2); // cornice: light, clear of the plates
  // Symmetric customs facade: door with steps, tall windows, two chimneys.
  const uc = (R.x0 + R.x1) / 2;
  door(K, F.S(K), uc, 0.9, 1.1, 2.2);
  steps(K, uc, R.z1, 0.9, 1.7, 3);
  // three storeys of windows on every face (owner text: three-storey stone
  // house; the Eknö far view shows three even rows)
  for (const y of [1.9, 4.6, 6.95]) {
    const hh = y > 6 ? 1.3 : 1.6;
    if (y < 3) { // the door gap belongs to the ground floor only
      winRow(K, F.S(K), R.x0 + 1.6, uc - 1.4, y, 1.2, hh, 1, 1, 0, 0.16);
      winRow(K, F.S(K), uc + 1.4, R.x1 - 1.6, y, 1.2, hh, 1, 1, 0, 0.16);
    } else {
      winRow(K, F.S(K), R.x0 + 1.6, R.x1 - 1.6, y, 1.2, hh, 1, 1, 0, 0.16);
    }
    winRow(K, F.N(K), R.x0 + 1.6, R.x1 - 1.6, y, 1.2, hh, 1, 1, 0, 0.16);
    winRow(K, F.E(K), R.z0 + 1.4, R.z1 - 1.4, y, 1.2, hh, 1, 1, 3.4, 0.16);
    winRow(K, F.W(K), R.z0 + 1.4, R.z1 - 1.4, y, 1.2, hh, 1, 1, 3.4, 0.16);
  }
  // stacks by the middle of the ridge, as the aerial shows
  chimney(K, (R.x0 + R.x1) / 2 - 3.6, (R.z0 + R.z1) / 2, eave - 0.3, eave + riseT + 0.5, 0.65, 0.65);
  chimney(K, (R.x0 + R.x1) / 2 + 3.6, (R.z0 + R.z1) / 2, eave - 0.3, eave + riseT + 0.5, 0.65, 0.65);
}

function bVardshus(K, c) {
  const { R, poly, eave, ridgeMax } = c;
  // Sandhamns vaerdshus rebuilt on its own photos (vardshus__* juli +
  // December 2025 + AERIAL__Sandhamns_vaerdshus): the long two-storey
  // facade (+Z) shows a ground window row, a wide mid frieze board, a
  // LONG band of tall many-light upper windows, a low standing-seam roof
  // with two hooded stacks at the ridge and a flagpole before the ridge;
  // at the east end an end-bay wing, its ridge BELOW the main ridge, with a gambrel ("svack")
  // gable wall, gable window and an entrance with steps; the ring's S
  // band carries the low glass pub wing with a mono-pitch roof under an
  // awning; a small N annex stands on the ring's north bump. The old
  // pavilion + deck matched no photo and melted into the main gable.
  const e = Math.min(eave, ridgeMax - 2.0);
  const rise = Math.min(2.1, ridgeMax - e - 0.2);
  const F = facesOf(K, R);
  wallBox(K, R, 0.4, e);
  plinth(K, R, 0.4);
  corners(K, R, 0.45, e);
  hipRoof(K, R, e, rise); // LOW HIP per December photo + AERIAL (the gable read as a barrack)
  // east end-bay wing rect: used by the facade bands AND the wing build
  const wW = { x0: R.x1 - 4.3, x1: R.x1 - 0.02, z0: R.z1 - 6.45, z1: R.z1 + 0.12 };
  const wcx = (wW.x0 + wW.x1) / 2;
  // mid frieze board + deep eave fascia: both STOP at the wing gable face
  // (December photo: the bands run along the facade and die at the wing);
  // the fascia keeps wrapping the N end past the wing
  const xB = wW.x0 - R.x0;
  K.box('wall', xB, 0.24, R.z1 - R.z0 + 0.12,
    R.x0 + xB / 2, 3.42, (R.z0 + R.z1) / 2); // plain mid frieze band
  K.box('wall', xB + 0.45, 0.26, R.z1 - R.z0 + 0.9,
    R.x0 - 0.45 + (xB + 0.45) / 2, e - 0.42, (R.z0 + R.z1) / 2); // WHITE eave fascia
  K.box('wall', R.x1 - R.x0 + 0.9, 0.26, 0.9, (R.x0 + R.x1) / 2,
    e - 0.42, R.z0);
  const nR = Math.max(6, Math.floor((wW.x0 - 0.5 - R.x0) / 1.4));
  for (let i = 0; i <= nR; i++) // rafter ends under the S eaves (Dec photo)
    K.box('wall', 0.1, 0.16, 0.34, R.x0 + (wW.x0 - 0.5 - R.x0) * i / nR,
      e - 0.72, R.z1 + 0.22);
  const dA = R.x0 + (R.x1 - R.x0) * 0.3;
  const xW = R.x1 - 4.5; // the facade runs end at the wing
  winRow(K, F.S(K), R.x0 + 1.0, dA - 1.25, 1.7, 1.25, 1.5, 2, 1, 2.6);
  winRow(K, F.S(K), dA + 1.25, xW, 1.7, 1.25, 1.5, 2, 1, 2.6);
  door(K, F.S(K), dA, 0.5, 1.1, 2.15);
  steps(K, dA, R.z1, 0.5, 1.4, 2);
  winRow(K, F.S(K), R.x0 + 0.9, xW, 4.5, 1.7, 1.75, 2, 2, 2.1);
  for (const y of [1.7, 4.5]) {
    winRow(K, F.N(K), R.x0 + 1.1, R.x1 - 1.1, y, 1.25, 1.5, 2, 1, 2.6);
    winRow(K, F.E(K), R.z0 + 1.2, R.z1 - 1.2, y, 1.25, 1.5);
    winRow(K, F.W(K), R.z0 + 1.2, R.z1 - 1.2, y, 1.25, 1.5);
  }
  // two slim hooded STOVEPIPES at the ridge, left of centre, and a ridge
  // flagstaff WITH a flag - the s2 shot's two 0.85 m box stacks and the
  // bare finial pole read as chimneys of a barrack and an antenna; the
  // July/December photos show slim black pipes and a flying flag.
  const zcR = (R.z0 + R.z1) / 2;
  for (const px of [-2.0, -0.4]) { // squat sheet-metal stovepipes ON THE
    // FRONT SLOPE: bright metal bodies, dark bell hoods (December photo -
    // s2 had the colours INVERTED: black pipes under bright caps)
    K.box('roof', 0.42, rise + 1.18, 0.42, px, e + (rise + 0.38) / 2,
      zcR + 1.0);
    K.box('trim', 0.62, 0.15, 0.62, px, e + rise + 0.855, zcR + 1.0);
    K.box('trim', 0.3, 0.1, 0.3, px, e + rise + 0.99, zcR + 1.0);
  }
  // flagstaff rising from the FRONT SLOPE left of centre (December photo),
  // not hanging off the eaves corner
  K.box('trim', 0.08, 4.0, 0.08, -4.6, e + 3.0, zcR + 1.2);
  K.box('wall', 1.3, 0.82, 0.04, -3.95, e + 4.45, zcR + 1.22);
  // east end-bay wing. AERIAL + December photo: the wing runs along the
  // EAST side with its ridge N-S (the dark steep band in the aerial);
  // the gambrel ("svack") gable faces the harbour end. The old X-ridge
  // hump on the facade line ended its rear plates inside the main roof
  // and read as a dark crack - the plates here run along Z, start on the
  // gambrel profile and sink below the main roof plate at the back.
  // east end-bay wing, LOWERED: ridge along Z at e + 1.78, BELOW the main
  // ridge (e + rise = e + 2.1), rear plates buried in the main hip plane.
  // v12 ran the wing ridge to e + 3.1 and its plates past the main ridge:
  // two ridges crossing in mid-air and a crumpled plate cluster (s2).
  const eTW = e + 0.8, yKW = e + 0.45; // wing wall top, skirt eave line
  const gy1 = e + 1.15, gyr = e + 1.78; // knee, ridge: under the main ridge
  wallBox(K, wW, e - 0.3, eTW);
  K.solid('wall', [
    [wW.x0, eTW - 0.05, wW.z1], [wW.x1, eTW - 0.05, wW.z1],
    [wW.x1, yKW, wW.z1], [wW.x1 - 0.8, gy1, wW.z1],
    [wcx + 0.45, gyr, wW.z1], [wcx - 0.45, gyr, wW.z1],
    [wW.x0 + 0.8, gy1, wW.z1], [wW.x0, yKW, wW.z1],
  ], [0, 0, -0.16]);
  const zFW = wW.z1 + 0.42, zRW = wW.z0 - 0.35;
  for (const s of [1, -1]) { // steep skirt plates + shallow caps to the ridge
    const xe = s > 0 ? wW.x1 : wW.x0;
    K.plate('roof', [
      [xe + s * 0.42, yKW, zFW], [xe - s * 0.8, gy1, zFW],
      [xe - s * 0.8, gy1, zRW], [xe + s * 0.42, yKW, zRW],
    ]);
    K.plate('roof', [
      [xe - s * 0.8, gy1, zFW - 0.25], [wcx + s * 0.45, gyr, zFW - 0.25],
      [wcx + s * 0.45, gyr, zRW + 0.1], [xe - s * 0.8, gy1, zRW + 0.1],
    ]);
    K.plate('roof', [ // rear gambrel hip, buried in the main hip plate
      [xe + s * 0.42, yKW, zRW], [wcx + s * 0.45, gyr, zRW + 0.05],
      [wcx + s * 1.4, e - 0.4, zRW - 0.15],
    ]);
  }
  K.box('roof', 1.05, 0.1, (zFW - 0.25) - (zRW + 0.05), wcx, gyr + 0.1,
    ((zFW - 0.25) + (zRW + 0.05)) / 2); // ridge cap along Z
  // white cornice + rake boards ON the gambrel face (the photos' svack trim)
  K.box('wall', 4.6, 0.24, 0.18, wcx, eTW + 0.06, wW.z1 + 0.08);
  for (const x of [wW.x0, wW.x1]) {
    const s = x === wW.x0 ? 1 : -1;
    K.beam('wall', [x + s * 0.04, yKW, wW.z1 + 0.06],
      [x + s * 0.8, gy1, wW.z1 + 0.06], 0.06, 0.16);
    K.beam('wall', [x + s * 0.8, gy1, wW.z1 + 0.06],
      [x + s * 1.66, gyr, wW.z1 + 0.06], 0.06, 0.16);
  }
  const WF = K.face(wcx, wW.z1, 0);
  win(K, WF, -0.2, e + 1.2, 1.5, 0.9, 2, 1); // ONE wide paired gable window
  win(K, WF, 1.55, 2.55, 0.65, 0.65);
  door(K, WF, 0.6, 0.55, 1.05, 2.15);
  steps(K, wcx + 0.6, wW.z1, 0.55, 1.4, 3);
  K.beam('wall', [wcx + 1.62, 0.15, wW.z1 + 0.9],
    [wcx + 1.62, 1.15, wW.z1 + 0.12], 0.07, 0.07);
  // low glass pub wing on the ring's S band
  let pub = null;
  for (const d of [3.4, 3.0, 2.5]) {
    for (const x0o of [0.2, 1.0, 2.0]) {
      for (const x1i of [4.4, 5.4, 6.6]) {
        const q = { x0: R.x0 + x0o, x1: R.x1 - x1i, z0: R.z1 + 0.02, z1: R.z1 + d };
        if (rectInPoly(q, poly, 0.02)) { pub = q; break; }
      }
      if (pub) break;
    }
    if (pub) break;
  }
  if (pub) {
    const eB = 2.95, pcx = (pub.x0 + pub.x1) / 2;
    wallBox(K, pub, 0.4, eB);
    plinth(K, pub, 0.35);
    K.plate('roof', [
      [pub.x0 - 0.1, 3.95, R.z1 + 0.02], [pub.x1 + 0.1, 3.95, R.z1 + 0.02],
      [pub.x1 + 0.1, eB - 0.2, pub.z1 + 0.35], [pub.x0 - 0.1, eB - 0.2, pub.z1 + 0.35],
    ]);
    const BFm = sideFaces(K, pub);
    const nP = Math.max(3, Math.round((pub.x1 - pub.x0) / 2.5));
    for (let i = 0; i < nP; i++) {
      win(K, BFm.S(K), pub.x0 + (pub.x1 - pub.x0) * (i + 0.5) / nP - pcx,
        1.6, 1.85, 1.75, 3, 1);
    }
    door(K, BFm.S(K), -(pub.x1 - pub.x0) / 2 + 1.4, 0.45, 1.0, 2.05);
    steps(K, pub.x0 + 1.4, pub.z1, 0.45, 1.4, 2);
    // awning board across the pub front (white awning in the photos)
    K.plate('roof', [
      [pub.x0 + 0.3, eB - 0.3, pub.z1 + 0.05], [pub.x1 - 0.3, eB - 0.3, pub.z1 + 0.05],
      [pub.x1 - 0.3, eB - 0.6, pub.z1 + 1.55], [pub.x0 + 0.3, eB - 0.6, pub.z1 + 1.55],
    ]);
    for (const u of [pub.x0 + 0.9, pcx, pub.x1 - 0.9]) {
      K.beam('trim', [u, 2.05, pub.z1 + 0.08], [u, eB - 0.45, pub.z1 + 1.4],
        0.09, 0.07);
    }
  }
  // small N annex on the ring's north bump (the porch at the aerial's top)
  let na = null;
  for (const wv of [6.0, 5.0, 4.0]) {
    for (const d of [2.6, 2.1, 1.6]) {
      const q = { x0: -wv / 2 - 0.3, x1: wv / 2 - 0.3, z0: R.z0 - d, z1: R.z0 - 0.02 };
      if (rectInPoly(q, poly, 0.02)) { na = q; break; }
    }
    if (na) break;
  }
  if (na) {
    wallBox(K, na, 0.4, 3.3);
    plinth(K, na, 0.3);
    gableRoof(K, na, 3.3, 1.25, { ov: 0.25 });
    const NF = sideFaces(K, na);
    door(K, NF.N(K), 0, 0.45, 1.0, 2.05);
    K.box('trim', 1.4, 0.22, 0.7, -0.3, 0.34, na.z0 - 0.4); // threshold
    win(K, NF.W(K), 0, 1.9, 0.9, 1.2);
  }
}

function bPentaboden(K, c) {
  const { R, eave, ridgeMax } = c;
  const F = facesOf(K, R);
  // Photos + AERIAL: a long low shop under ONE plain GABLE metal roof, the
  // ridge along the long side (there is NO pavilion - see the note below).
  // s7 read flat because the builder capped the rise at 0.75 while
  // the data (eave 2.25, ridge 3.88) gives 1.63 - and its big windows
  // ended ABOVE the eave, cut into slits by the roof zone. Fixed here.
  const rise = Math.min(1.63, ridgeMax - eave - 0.2);
  wallBox(K, R, 0.35, eave);
  plinth(K, R, 0.4);
  corners(K, R, 0.4, eave);
  gableRoof(K, R, eave, rise);
  // eave boards on the long faces, under the plate undersides
  const du = R.x1 - 1.35; // the S eave board gaps over this door
  K.box('wall', du - 0.85 - (R.x0 - 0.3), 0.2, 0.24,
    (R.x0 - 0.3 + du - 0.85) / 2, eave - 0.3, R.z1 + 0.32); // white eave boards
  K.box('wall', R.x1 + 0.3 - (du + 0.85), 0.2, 0.24,
    (du + 0.85 + R.x1 + 0.3) / 2, eave - 0.3, R.z1 + 0.32);
  K.box('wall', R.x1 - R.x0 + 0.6, 0.2, 0.24, (R.x0 + R.x1) / 2,
    eave - 0.3, R.z0 - 0.32);
  // west-end door. The "gabled entrance pavilion" was a phantom: it stood
  // INSIDE the block (the ring and the aerial roof are ONE plain gable), so
  // nothing of it ever showed and its roof never rose above the main
  // plate - deleted; the end door it was built around stays.
  door(K, F.W(K), 0, 0.4, 1.05, 1.7);
  K.box('roof', 0.5, 0.18, 1.3, R.x0 - 0.28, 0.29, (R.z0 + R.z1) / 2);
  // long front: one row of big many-light shop windows over the WHOLE
  // front (s7 left ~3 m of blank wall at the east end), wholly under the
  // eave, and the entrance door at the east end - the shown front had
  // no door at all.
  const uA = R.x0 + 0.9, uB = R.x1 - 2.3;
  const n = Math.max(4, Math.round((uB - uA) / 2.2));
  for (let i = 0; i < n; i++) {
    win(K, F.S(K), uA + (uB - uA) * (i + 0.5) / n, 1.05, 1.35, 1.2, 3, 1);
  }
  const DMp = F.S(K);
  // measured eave 2.25: the door head must stay UNDER the roof plate.
  // v12's tall leaf + 2.2 m piers + 2.65 m lintel + dark floating hood
  // plate read as a shed dormer on the facade: a plain shop door with a
  // slim lintel board now, nothing dark above 2.2.
  door(K, DMp, du, 0.4, 1.05, 1.7);
  steps(K, du, R.z1, 0.4, 1.3, 1);
  K.boxM('wall', 1.7, 0.16, 0.1, DMp, du, 2.18, 0.06);
  winRow(K, F.N(K), R.x0 + 1.2, R.x1 - 1.2, 1.05, 1.0, 1.2, 2, 1);
  win(K, F.E(K), (R.z0 + R.z1) / 2, 1.05, 1.0, 1.2, 2, 1);
  // the deck stands OUTSIDE the front wall (photo 20260629_02 shows it
  // there; the old rect sat inside the wall box and rendered as dead
  // geometry) and stops before the door so no railing crosses it
  const dk = { x0: R.x0 + 3.8, x1: R.x1 - 2.3, z0: R.z1 - 0.02, z1: R.z1 + 2.3 };
  veranda(K, { ...dk, deckY: 0.4, eave: eave - 0.2 });
  // skirt boards under the deck edge: s7's plank slab sat on nothing and
  // read as a floating shelf; the photos plank the deck down to the gravel
  for (const zS of [dk.z1 + 0.09, dk.z0 - 0.11])
    K.box('wall', dk.x1 - dk.x0 + 0.32, 0.26, 0.12,
      (dk.x0 + dk.x1) / 2, 0.14, zS);
  for (const xS of [dk.x0 - 0.11, dk.x1 + 0.11])
    K.box('wall', 0.12, 0.26, dk.z1 - dk.z0 + 0.1, xS, 0.14,
      (dk.z0 + dk.z1) / 2);
  chimney(K, R.x0 + 2.2, (R.z0 + R.z1) / 2, eave - 0.2, eave + rise + 0.5, 0.5, 0.55);
}

function bDykarbaren(K, c) {
  const { R, poly, eave, ridgeMax } = c;
  // July photo + AERIAL__Dykarbaren: a rendered plaster house under a
  // LOW tile hip (~24 deg) with a short ridge; the old octagonal
  // lampshade of round 3 and round 10's steep hip are both gone.
  const F = facesOf(K, R);
  const rise = Math.min(2.2, ridgeMax - eave - 0.6); // ~24 deg tile, July photo
  wallBox(K, R, 0.35, eave);
  plinth(K, R, 0.35, 0.05); // owner rule: low flush base, not a tall plinth
  corners(K, R, 0.4, eave);
  hipRoof(K, R, eave, rise);
  const uc = (R.x0 + R.x1) / 2, zc = (R.z0 + R.z1) / 2;
  const dzD = (R.z1 - R.z0) / 2, ryD = eave + rise;
  // AERIAL__Dykarbaren: the ring's front band carries ONE continuous low
  // volume with its ridge along the main ridge - v11's two gabled wings
  // with a 1.9 m open passage melted into each other in s8 and contradicted
  // the aerial. The same ring gates decide whether it stands.
  let lq = null, lSide = 1;
  for (const side of [1, -1]) {
    for (const hi of [1, 0]) {
      for (const dL of [3.30, 2.95, 2.60]) {
        const zA = side > 0 ? R.z1 + 0.17 : R.z0 - 0.17 - dL;
        const west = { x0: hi ? R.x0 + 3.56 : R.x0 + 0.12, x1: uc - 0.95,
          z0: zA, z1: zA + dL };
        const east = { x0: uc + 0.95, x1: hi ? R.x1 - 0.12 : R.x0 + 8.70,
          z0: zA, z1: zA + dL };
        if (west.x1 - west.x0 > 1.2 && east.x1 - east.x0 > 1.2 &&
          rectInPoly(west, poly, 0.02) && rectInPoly(east, poly, 0.02)) {
          lq = { x0: west.x0, x1: east.x1, z0: zA, z1: zA + dL };
          lSide = side;
          break;
        }
      }
      if (lq) break;
    }
    if (lq) break;
  }
  if (lq) {
    const eL = Math.min(3.0, eave - 3.1);
    wallBox(K, lq, 0.3, eL);
    plinth(K, lq, 0.3);
    gableRoof(K, lq, eL, 0.9, { ov: 0.26 });
    const LFc = sideFaces(K, lq);
    const M = lSide > 0 ? LFc.S(K) : LFc.N(K);
    const half = (lq.x1 - lq.x0) / 2, lc = (lq.x0 + lq.x1) / 2;
    if (half > 2.6) {
      winRow(K, M, -half + 0.9, -1.9, 1.5, 1.35, 1.8, 3, 1, 1.7);
      winRow(K, M, 1.9, half - 0.9, 1.5, 1.35, 1.8, 3, 1, 1.7);
    }
    door(K, M, 0, 0.3, 1.05, 1.9);
    if (lSide > 0) steps(K, lc, lq.z1, 0.3, 1.5, 1);
    chimney(K, lc - half * 0.45, (lq.z0 + lq.z1) / 2, eL - 0.1, eL + 1.9,
      0.55, 0.6);
  }
  // July photo (readable NOW, first honest look): two tile-roofed
  // dormers stand on the front slope near the ridge ends - the only
  // openings in the roof. The hip plate is planar in z between the hip
  // corners, so y(z) below the ridge is exact at any x.
  const yHip = (z) => ryD + 0.06 - (ryD + 0.06 -
    (eave - OV * rise / Math.max(0.3, dzD))) * z / (dzD + OV);
  const zdF = 0.78; // AERIAL: the dormers sit HIGH, close under the ridge
  const yD = yHip(zdF * dzD);
  for (const s of [-1, 1]) {
    const xd = uc + s * 1.3, zd = zc + zdF * dzD;
    // The base is sunk to the hip surface AT THE DORMER'S OWN FRONT EDGE,
    // not at its centre: the slope drops ~0.5 m across the 1.24 m the
    // dormer roof covers, so a base level with the middle floated the whole
    // front edge in mid-air (the recurring defect on this page). 6 cm into
    // the plate - the plate is TT = 0.12 thick, so nothing shows below.
    const yB = yHip(zdF * dzD + 0.74) - 0.06;
    K.box('wall', 1.2, yD + 0.95 - yB, 1.1, xd, (yD + 0.95 + yB) / 2, zd);
    gableRoof(K, { x0: xd - 0.72, x1: xd + 0.72, z0: zd - 0.62,
      z1: zd + 0.62 }, yD + 0.92, 0.4, { ov: 0.12 });
    win(K, K.face(xd, zd + 0.55, 0), 0, yD + 0.42, 0.85, 0.85, 2, 1);
  }
  for (const y of [2.0, 4.9]) {
    if (y > 3) { // upper front: one full row (the balcony door is gone)
      winRow(K, F.S(K), R.x0 + 1.4, R.x1 - 1.4, y, 1.15, 1.6, 1, 1, 3.1);
    } else if (!lq || lSide < 0) { // ground row - the lobe volume's
      // own panes replace it where they stand before the entrance front
      winRow(K, F.S(K), R.x0 + 1.4, uc - 1.35, y, 1.15, 1.6);
      winRow(K, F.S(K), uc + 1.35, R.x1 - 1.4, y, 1.15, 1.6);
    }
    winRow(K, F.N(K), R.x0 + 1.4, R.x1 - 1.4, y, 1.15, 1.6);
    winRow(K, F.E(K), R.z0 + 1.4, R.z1 - 1.4, y, 1.15, 1.6);
    winRow(K, F.W(K), R.z0 + 1.4, R.z1 - 1.4, y, 1.15, 1.6);
  }
  // the entrance stands in the Lobe face now; v12's door + steps on the
  // main wall sat buried in the 17 cm slot behind the lobe - invisible
  // geometry
  // the 2nd-floor balcony DECK floated in mid-air in s8 (its support was
  // the open lobe passage) and no exterior photo shows one - cut, with the
  // door onto it; the aerial's continuous low lobe carries the entrance
  // AERIAL__Dykarbaren: ONE stack near the east end of the short ridge;
  // s8 never showed this house at all (the poly crash), so the earlier
  // two centre ridge stacks were checked against the aerial only: ONE stack.
  chimney(K, uc + 1.0, zc, eave - 0.3, eave + rise + 0.7, 0.6, 0.6);
}

function bSkola(K, c) {
  const { R, eave, ridgeMax } = c;
  // The aerial shows two volumes; this round still models ONE modest school
  // block on the fitted rect (the widest the outline holds) - deep cornice,
  // pitched gable roof, three rows of tall school windows, centre pair of
  // doors with steps, two chimneys, gable skylights. The east mass of
  // AERIAL__Sandhamns_skola.jpg is the next step; the three-bar version
  // this replaces split into boxes with a slit and left whole window rows
  // floating where a bar starved.
  const F = facesOf(K, R);
  const e = Math.min(eave, ridgeMax - 1.8);
  const rise = Math.min(3.2, ridgeMax - e);
  wallBox(K, R, 0.4, e);
  plinth(K, R, 0.4);
  corners(K, R, 0.45, e);
  gableRoof(K, R, e, rise);
  K.box('trim', R.x1 - R.x0 + 0.5, 0.3, R.z1 - R.z0 + 0.5,
    (R.x0 + R.x1) / 2, e - 0.4, (R.z0 + R.z1) / 2); // deep cornice, under the plates
  const uc = (R.x0 + R.x1) / 2;
  const h = 2.0;
  // true 2.7 m storeys (was 2.2/5.6/7.9 - the top two rows sat cramped)
  for (const y of [2.1, 4.9, 7.7]) {
    if (y + h / 2 + 0.3 > e) continue;
    winRow(K, F.S(K), R.x0 + 1.2, uc - 1.5, y, 1.4, h, 1, 2, 2.9);
    winRow(K, F.S(K), uc + 1.5, R.x1 - 1.2, y, 1.4, h, 1, 2, 2.9);
    winRow(K, F.N(K), R.x0 + 1.2, R.x1 - 1.2, y, 1.4, h, 1, 2, 2.9);
    winRow(K, F.E(K), R.z0 + 1.2, R.z1 - 1.2, y, 1.4, h, 1, 2, 3.0);
    winRow(K, F.W(K), R.z0 + 1.2, R.z1 - 1.2, y, 1.4, h, 1, 2, 3.0);
  }
  // gable skylights - u = 0 is the gable middle (block centred upstream)
  win(K, F.E(K), 0, e + rise * 0.42, 0.95, 1.35, 1, 2);
  win(K, F.W(K), 0, e + rise * 0.42, 0.95, 1.35, 1, 2);
  door(K, F.S(K), uc - 0.62, 0.55, 1.0, 2.2);
  door(K, F.S(K), uc + 0.62, 0.55, 1.0, 2.2);
  steps(K, uc, R.z1, 0.55, 2.6, 3);
  chimney(K, R.x0 + 3.0, (R.z0 + R.z1) / 2, e - 0.2, e + rise + 0.7);
  chimney(K, R.x1 - 3.0, (R.z0 + R.z1) / 2, e - 0.2, e + rise + 0.7);
}

function bKapell(K, c) {
  const { R, poly, eave, ridgeMax } = c;
  // White wooden chapel: steep nave, gabled side porch, low vestry, ridge
  // cross, tall stone steps at the gable-end door (the KMB photos).
  // e = 0.7 x eave was a self-inflicted cap: the data eave IS the tall
  // white nave wall of every photo; the roof then ate the rest (s5: a hut
  // with a giant hat - 4.4 m of wall under a 5 m roof).
  const e = Math.min(eave, ridgeMax - 3.2);
  const nave = { x0: R.x0, x1: R.x1, z0: R.z0, z1: R.z1 };
  const rise = Math.max(3.0, Math.min(4.0, ridgeMax - e - 0.15));
  wallBox(K, nave, 0.4, e);
  plinth(K, nave, 0.35);
  corners(K, nave, 0.45, e, 0.2);
  gableRoof(K, nave, e, rise);
  // bargeboards along the gable slopes
  const zc = (nave.z0 + nave.z1) / 2;
  for (const x of [nave.x0, nave.x1]) {
    K.beam('wall', [x - 0.02, e - 0.05, nave.z0 - 0.15], [x - 0.02, e + rise - 0.05, zc], 0.18, 0.1);
    K.beam('wall', [x - 0.02, e - 0.05, nave.z1 + 0.15], [x - 0.02, e + rise - 0.05, zc], 0.18, 0.1);
  }
  // The photos (June_2019, KMB 0920) show THREE tall 2x3 many-light windows
  // per long flank with tapering buttresses between them. Buttress tops MUST
  // end below the roof-plate underside at their own face: the old top at e
  // pushed every pilaster head ~0.4 m through the 0.12 m plate - those were
  // the white "tabs" on the roof of s5 (round 3 blamed bargeboards and
  // round 4 the window frames, both wrongly).
  const nW = 3, spanX = nave.x1 - nave.x0;
  for (const s of [1, -1]) {
    const z = s > 0 ? nave.z1 : nave.z0;
    const M = K.face(0, z, s > 0 ? 0 : Math.PI);
    for (let i = 0; i < nW; i++) {
      const wx = nave.x0 + spanX * (i + 0.5) / nW;
      win(K, M, s > 0 ? wx : -wx, 2.95, 1.6, 3.0, 2, 3);
      if (i < nW - 1) {
        const bx = nave.x0 + spanX * (i + 1) / nW;
        K.box('wall', 0.46, e - 1.85, 0.34, bx, (e - 1.05) / 2, z + s * 0.17);
        K.box('wall', 0.3, 0.9, 0.26, bx, e - 1.0, z + s * 0.13);
      }
    }
  }
  // ONE entrance door on the long flank right beside the porch gable,
  // transom, jamb boards, short steps and a pipe rail on one side
  // (June_2019 + KMB 0920) - round 5's dark slab door read as a blob.
  const dU = nave.x0 + 1.45;
  const DM = K.face(0, nave.z1, 0);
  door(K, DM, dU, 0.45, 1.1, 2.25);
  K.boxM('wall', 1.1, 0.09, 0.07, DM, dU, 0.45 + 2.25 - 0.62, 0.17); // transom
  for (const s of [-1, 1]) { // jamb boards
    K.boxM('wall', 0.14, 2.5, 0.1, DM, dU + s * 0.66, 1.65, 0.1);
  }
  steps(K, dU, nave.z1, 0.45, 1.3, 2);
  K.beam('wall', [dU - 0.78, 0.12, nave.z1 + 0.82],
    [dU - 0.78, 1.08, nave.z1 + 0.12], 0.07, 0.07); // white rail (June_2019)
  // the small window at the far end of the same flank (June_2019)
  win(K, DM, nave.x1 - 1.05, 2.6, 0.75, 0.95);
  // entrance annex at the -X gable: the ring really carries a bump ~4.2-4.8
  // m wide and ~2 m deep against that gable (AERIAL__Sandhamns_kapell; ring
  // read in self-review 4). Round 3 tested 5.4 m widths the bump does not
  // hold, so no annex was ever built (tris=1156 is the proof). The porch
  // now stands as the cross-gable-against-nave-roof silhouette the aerial
  // shows.
  let p = null;
  for (const wd of [4.8, 4.2, 3.6]) {
    for (const d of [2.8, 2.4, 2.0, 1.6]) {
      const q = { x0: nave.x0 - d, x1: nave.x0 - 0.25,
        z0: zc - wd / 2, z1: zc + wd / 2 };
      if (rectInPoly(q, poly, 0.02)) { p = q; break; }
    }
    if (p) break;
  }
  if (p) {
    const pe = 4.7; // porch gable apex ~6.2 m: under the nave window sills
    wallBox(K, p, 0.4, pe);
    plinth(K, p, 0.3);
    corners(K, p, 0.45, pe, 0.14);
    gableRoof(K, p, pe, 1.55, { ov: 0.28 });
    // KMB 0922 + December_2025_01: the porch OUTWARD gable carries the
    // entrance itself - centred door, ONE narrow hooded window above it,
    // vent near the apex, axis steps with a rail on each side. June_2019's
    // big 2x3 many-light reads in the flank view, so it sits on the porch
    // flank wall; the flank door beside the porch stays as June_2019 has it.
    const wdp = (p.z1 - p.z0) / 2;
    const PFm = K.face(p.x0, zc, -Math.PI / 2);
    door(K, PFm, 0, 0.4, 1.25, 2.2);
    win(K, PFm, 0, 3.55, 0.5, 1.1, 1, 2);
    K.boxM('wall', 0.85, 0.12, 0.14, PFm, 0, 4.22, 0.14); // hood board
    win(K, PFm, 0, pe + 0.55, 0.45, 0.5); // apex vent
    for (const s of [1, -1]) {
      K.beam('wall', [p.x0 - 0.02, pe - 0.02, zc + s * (wdp + 0.22)],
        [p.x0 - 0.02, pe + 1.5, zc], 0.16, 0.09); // white bargeboards
      K.beam('wall', [p.x0 - 0.78, 0.15, zc + s * 0.95],
        [p.x0 - 0.05, 1.35, zc + s * 0.95], 0.08, 0.08); // white step rails
    }
    K.box('roof', 0.42, 0.2, 1.7, p.x0 - 0.24, 0.3, zc); // stone sills
    K.box('roof', 0.42, 0.2, 1.9, p.x0 - 0.66, 0.1, zc);
    win(K, K.face((p.x0 + p.x1) / 2, p.z1, 0), 0, 2.2, 1.2, 1.6, 2, 3);
    win(K, K.face(nave.x1, zc, Math.PI / 2), 0, 2.8, 0.9, 1.9, 1, 2);
  } else {
    // no annex fitted: the KMB gable entrance stays on the +X end
    const EF = K.face(nave.x1, zc, Math.PI / 2);
    door(K, EF, -0.62, 0.8, 0.95, 2.3);
    door(K, EF, 0.62, 0.8, 0.95, 2.3);
    win(K, EF, 0, 4.6, 0.95, 1.9, 1, 2);
    for (let i = 0; i < 3; i++) {
      const h = 0.75 - 0.25 * i;
      K.box('trim', 0.42, h, 1.9 + 0.25 * i, nave.x1 + 0.22 + 0.42 * i, h / 2, zc);
    }
    win(K, K.face(nave.x0, zc, -Math.PI / 2), 0, 2.6, 0.9, 1.5, 1, 2);
  }
  // low side annex near the +X end on the -z flank: the ring holds a
  // ~3.6 x 4.0 m strip outside that flank (the vestry of the aerial)
  let v = null;
  for (const d of [3.4, 2.8, 2.2]) {
    for (const wv of [4.0, 3.4, 2.8]) {
      const q = { x0: nave.x1 - wv, x1: nave.x1 - 0.25,
        z0: nave.z0 - d, z1: nave.z0 + 0.05 };
      if (rectInPoly(q, poly, 0.02)) { v = q; break; }
    }
    if (v) break;
  }
  if (v) {
    wallBox(K, v, 0.4, 2.8);
    plinth(K, v, 0.3);
    corners(K, v, 0.45, 2.8, 0.12);
    hipRoof(K, v, 2.8, 0.9, { ov: 0.28 });
    const VF = sideFaces(K, v);
    door(K, VF.N(K), -0.8, 0.55, 0.9, 2.0);
    win(K, VF.N(K), 0.9, 1.7, 0.9, 1.1);
    win(K, VF.E(K), 0, 1.7, 0.9, 1.1);
  }
  // ONE cross, at the tall gable above the porch - December_2025_01 shows
  // the iron cross on the entrance-end ridge only; director 22:35: "only
  // one cross or none as in the photo". The pair of ridge-end crosses of
  // s5 is cut to one. Below it, the tall gable's narrow late window seen
  // in the same photo, clear of the porch roof at ~5.5 m.
  const ryK = e + rise + 0.16;
  K.box('trim', 0.13, 1.0, 0.13, nave.x0 + 0.35, ryK + 0.5, zc);
  K.box('trim', 0.6, 0.13, 0.13, nave.x0 + 0.35, ryK + 0.68, zc);
  win(K, K.face(nave.x0, zc, -Math.PI / 2), 0, 6.55, 0.5, 1.2, 1, 2);
}

function bBBHotel(K, c) {
  const { R, eave, ridgeMax } = c;
  // Missionshuset: white panel house, hipped roof with two hip dormers, tall
  // many-light windows, corner veranda under a frieze board, dark plinth.
  const rise = Math.max(1.2, Math.min(1.9, ridgeMax - eave));
  wallBox(K, R, 0.4, eave);
  plinth(K, R, 0.4);
  corners(K, R, 0.45, eave);
  hipRoof(K, R, eave, rise);
  const F = facesOf(K, R);
  // two dormers on the front slope
  for (const du of [-1, 1]) {
    const u = (R.x0 + R.x1) / 2 + du * (R.x1 - R.x0) * 0.24;
    const dR = { x0: u - 0.95, x1: u + 0.95, z0: R.z1 - 2.6, z1: R.z1 - 0.2 };
    K.box('wall', 1.9, 1.05, 2.4, u, eave + 0.5, (dR.z0 + dR.z1) / 2);
    hipRoof(K, dR, eave + 1.0, 0.5, { ov: 0.25 });
    win(K, K.face(0, dR.z1, 0), u, eave + 0.55, 0.9, 1.0, 1, 1);
  }
  for (const y of [2.2, 5.0]) {
    winRow(K, F.S(K), R.x0 + 1.3, R.x1 - 1.3, y, 1.3, 1.9, 2, 2, 3.1);
    winRow(K, F.N(K), R.x0 + 1.3, R.x1 - 1.3, y, 1.3, 1.9, 2, 2, 3.1);
  }
  winRow(K, F.E(K), R.z0 + 1.3, R.z1 - 1.3, 2.2, 1.2, 1.7);
  winRow(K, F.W(K), R.z0 + 1.3, R.z1 - 1.3, 2.2, 1.2, 1.7);
  // corner veranda at the right front corner, inside the outline
  const vx0 = R.x1 - 4.6;
  veranda(K, { x0: vx0, x1: R.x1 - 0.05, z0: R.z1 - 2.1, z1: R.z1 - 0.1,
    deckY: 0.85, eave: 3.5 });
  door(K, F.S(K), (vx0 + R.x1) / 2, 0.85, 1.0, 2.1);
  steps(K, (vx0 + R.x1) / 2, R.z1, 0.85, 1.6, 3);
  K.box('wall', R.x1 - vx0 + 0.3, 0.4, 0.14,
    (vx0 + R.x1) / 2, 3.05, R.z1 - 0.1 + 0.02);
  chimney(K, R.x0 + 2.4, (R.z0 + R.z1) / 2, eave - 0.4, eave + rise + 1.0);
}

function bBageri(K, c) {
  const { R, poly, eave, ridgeMax } = c;
  // The data gives a STEEP tiled roof (eave 3.26, ridge 5.62 - 2.36 m of
  // rise) and the May + June photos show exactly that: steep gable, deep
  // WHITE fascia, ONE brick stack with a metal cap at the ridge near the
  // gable, white flat bargeboards, the big double window in an overwide
  // ornate frame on the gable facing the plaza side. No veranda exists
  // in any readable photo nor in the aerial (the old Bageriet.jpg is a
  // 0-byte file) - the invented deck + railings and the corbel tabs are
  // cut. The aerial's lower second volume is fitted where the ring holds
  // it, its ridge crossing the main one.
  const rise = Math.min(2.36, ridgeMax - eave - 0.2);
  const zc = (R.z0 + R.z1) / 2, dz = (R.z1 - R.z0) / 2, uc = (R.x0 + R.x1) / 2;
  wallBox(K, R, 0.4, eave);
  plinth(K, R, 0.4);
  corners(K, R, 0.45, eave);
  gableRoof(K, R, eave, rise);
  // deep eave fascia - white as the May photo, top meeting the plate
  K.box('wall', R.x1 - R.x0 + 0.9, 0.3, R.z1 - R.z0 + 0.9,
    uc, eave - 0.42, zc);
  // white flat bargeboards on both gable rakes (May photo)
  for (const x of [R.x0, R.x1]) {
    for (const s of [1, -1]) {
      K.beam('wall', [x - 0.04, eave - 0.05, zc + s * (dz + 0.12)],
        [x - 0.04, eave + rise - 0.05, zc], 0.08, 0.22);
    }
  }
  const F = facesOf(K, R);
  // long facade: three windows + door WITH its step; panes sized per the
  // 22:35 note
  const uL = R.x0 + (R.x1 - R.x0) * 0.2, uM = uc,
    uR = R.x0 + (R.x1 - R.x0) * 0.8;
  win(K, F.S(K), uL, 1.6, 1.15, 1.35, 1, 1);
  win(K, F.S(K), uM, 1.6, 1.35, 1.45, 2, 1);
  win(K, F.S(K), uM + 1.8, 1.55, 0.95, 0.95, 2, 1);
  door(K, F.S(K), uR, 0.4, 1.05, 2.1);
  steps(K, uR, R.z1, 0.4, 1.3, 1);
  winRow(K, F.N(K), R.x0 + 1.4, R.x1 - 1.4, 1.6, 1.05, 1.3);
  // the May photo's gable: ONE big double window in an overwide ornate
  // white frame board with a head board above; the other end stays plain
  win(K, F.W(K), zc, 1.75, 1.5, 1.6, 2, 2);
  K.boxM('wall', 2.3, 2.15, 0.07, F.W(K), zc, 1.75, 0.02);
  K.boxM('wall', 1.9, 0.2, 0.12, F.W(K), zc, 3.0, 0.07);
  win(K, F.E(K), zc, 1.7, 1.0, 1.3);
  // brick stack with cap at the ridge, near the gable end (both photos;
  // the black bent stove-pipe of s6 matched nothing)
  chimney(K, R.x0 + 1.5, zc, eave - 0.3, eave + rise + 0.8, 0.65, 0.7);
  // the aerial's lower second volume: fit it on a long side of the ring
  let L2 = null, sgnW = -1;
  for (const sgn of [-1, 1]) {
    for (const d of [3.4, 3.0, 2.4]) {
      const za = sgn < 0 ? R.z0 - d : R.z1 + 0.02;
      // the old uc-anchored offsets all fell off the ring band (hand
      // replay of rectInPoly on the ring: the band ends 0.4 m past the
      // fitted block's edge), so the wing was NEVER built. Anchor the
      // search on the block's own ends, both ends and the middle.
      for (const [xa, wv] of [[R.x0 + 0.3, 4.6], [R.x1 - 4.9, 4.6],
        [uc - 2.3, 4.6], [R.x0 + 0.3, 3.6], [R.x1 - 3.9, 3.6],
        [uc - 1.8, 3.6]]) {
        const q = { x0: xa, x1: xa + wv, z0: za, z1: za + d };
        if (rectInPoly(q, poly, 0.02)) { L2 = q; sgnW = sgn; break; }
      }
      if (L2) break;
    }
    if (L2) break;
  }
  if (L2) {
    const eW2 = eave - 0.7, dx2 = (L2.x1 - L2.x0) / 2;
    const xW = (L2.x0 + L2.x1) / 2, zW = (L2.z0 + L2.z1) / 2, ry2 = eW2 + 1.1;
    wallBox(K, L2, 0.3, eW2);
    plinth(K, L2, 0.3);
    for (const s of [1, -1]) { // ridge across the main one, along Z
      K.plate('roof', [[xW, ry2 + 0.05, L2.z0 - 0.26],
        [xW, ry2 + 0.05, L2.z1 + 0.26],
        [xW + s * (dx2 + 0.26), eW2 - 0.09, L2.z1 + 0.26],
        [xW + s * (dx2 + 0.26), eW2 - 0.09, L2.z0 - 0.26]]);
    }
    // gable wall only on the OUTER end; the inner end closes on the
    // main wall face (no coplanar faces there)
    const zg = sgnW < 0 ? L2.z0 : L2.z1;
    K.solid('wall', [[L2.x0, eW2, zg], [L2.x1, eW2, zg], [xW, ry2, zg]],
      [0, 0, sgnW < 0 ? 0.14 : -0.14]);
    K.box('roof', 0.3, 0.1, L2.z1 - L2.z0 + 0.52, xW, ry2 + 0.1, zW);
    const MF = sideFaces(K, L2);
    winRow(K, sgnW < 0 ? MF.N(K) : MF.S(K), -dx2 + 1.2, dx2 - 1.2,
      1.5, 1.0, 1.15);
    chimney(K, xW - 1.2, zW, eW2 - 0.2, ry2 + 0.7, 0.55, 0.6);
  }
}

// ---- modest archipelago wooden houses where no photo shows the building ----
function bModest(K, c, o) {
  const { R, eave, ridgeMax, ridge } = c;
  const F = facesOf(K, R);
  const rise = o.rise ?? 1.0;
  const e2 = Math.min(eave, ridgeMax - rise - 0.2);
  wallBox(K, R, 0.4, e2);
  plinth(K, R, 0.5);
  corners(K, R, 0.45, e2);
  if (o.hip) hipRoof(K, R, e2, rise);
  else gableRoof(K, R, e2, rise);
  const w = o.w ?? 1.05, h = o.h ?? 1.4;
  for (const y of (o.floors ?? [2.0])) {
    if (y + h / 2 + 0.35 > e2) continue;
    winRow(K, F.S(K), R.x0 + 1.1, R.x1 - 1.1, y, w, h, 1, 1, o.pitch);
    winRow(K, F.N(K), R.x0 + 1.1, R.x1 - 1.1, y, w, h, 1, 1, o.pitch);
    winRow(K, F.E(K), R.z0 + 1.1, R.z1 - 1.1, y, w, h, 1, 1, o.pitch);
    winRow(K, F.W(K), R.z0 + 1.1, R.z1 - 1.1, y, w, h, 1, 1, o.pitch);
  }
  const uc = (R.x0 + R.x1) / 2 + (o.doorU ?? 0);
  door(K, F.S(K), uc, 0.5, 1.0, 2.05);
  steps(K, uc, R.z1, 0.5, 1.5, 2);
  if (o.chim !== false) {
    chimney(K, R.x0 + (R.x1 - R.x0) * 0.28, (R.z0 + R.z1) / 2, e2 - 0.35,
      Math.min(e2 + rise + 0.9, (ridge ?? e2 + 1) + 0.5));
  }
}

function bHolken(K, c) {
  bModest(K, c, { rise: 0.6, h: 1.2, w: 1.0, floors: [1.45], pitch: 3.2 });
}

function bMuseum(K, c) {
  bModest(K, c, { rise: 0.9, floors: [1.9], doorU: -1.0 });
}

function bKiosk(K, c) {
  const { R, eave, ridgeMax } = c;
  const F = facesOf(K, R);
  const e2 = Math.min(eave, ridgeMax - 0.7);
  wallBox(K, R, 0.35, e2);
  plinth(K, R, 0.45);
  corners(K, R, 0.4, e2);
  gableRoof(K, R, e2, Math.max(0.5, ridgeMax - e2 - 0.05));
  const uc = (R.x0 + R.x1) / 2;
  win(K, F.S(K), uc - 2.2, 1.7, 1.8, 1.45, 2, 1);   // counter window
  K.boxM('wall', 2.1, 0.07, 0.4, F.S(K), uc - 2.2, 0.88, 0.28);
  door(K, F.S(K), uc + 1.2, 0.35, 0.95, 2.0);
  steps(K, uc + 1.2, R.z1, 0.35, 1.4, 2);
  winRow(K, F.S(K), uc + 2.4, R.x1 - 0.9, 1.7, 1.0, 1.2, 1, 1, 1.9);
  winRow(K, F.N(K), R.x0 + 1.1, R.x1 - 1.1, 1.7, 1.0, 1.2, 1, 1, 2.4);
  win(K, F.E(K), (R.z0 + R.z1) / 2, 1.7, 1.0, 1.2);
  win(K, F.W(K), (R.z0 + R.z1) / 2, 1.7, 1.0, 1.2);
  // small awning over the counter window
  const ax0 = uc - 3.4, ax1 = uc - 1.0, az1 = R.z1 + 0.9;
  K.plate('roof', [[ax0, 2.5, R.z1], [ax1, 2.5, R.z1],
    [ax1, 2.72, az1], [ax0, 2.72, az1]]);
  K.beam('trim', [ax0 + 0.2, 2.2, R.z1 + 0.05], [ax0 + 0.2, 2.5, az1 - 0.15], 0.08, 0.06);
  K.beam('trim', [ax1 - 0.2, 2.2, R.z1 + 0.05], [ax1 - 0.2, 2.5, az1 - 0.15], 0.08, 0.06);
  chimney(K, R.x1 - 1.4, (R.z0 + R.z1) / 2, e2 - 0.3, e2 + 1.1, 0.45, 0.45);
}

function bBrandstation(K, c) {
  const { R, eave, ridgeMax } = c;
  const F = facesOf(K, R);
  const e2 = Math.min(eave, ridgeMax - 0.7);
  wallBox(K, R, 0.35, e2);
  plinth(K, R, 0.5);
  corners(K, R, 0.4, e2);
  gableRoof(K, R, e2, Math.max(0.6, ridgeMax - e2 - 0.05));
  // two garage doors facing the landing strip
  const uc = (R.x0 + R.x1) / 2;
  for (const du of [-1, 1]) {
    const u = uc + du * (R.x1 - R.x0) * 0.24;
    K.boxM('trim', 3.3, 2.7, 0.08, F.S(K), u, 0.35 + 1.35, 0.04);
    for (let i = 0; i < 3; i++) {
      K.boxM('wall', 3.3, 0.09, 0.06, F.S(K), u, 0.9 + i * 0.85, 0.1);
    }
    K.boxM('wall', 3.6, 0.22, 0.16, F.S(K), u, 3.2, 0.06); // lintel board
  }
  door(K, F.S(K), R.x1 - 2.0, 0.5, 0.9, 2.0);
  steps(K, R.x1 - 2.0, R.z1, 0.5, 1.3, 2);
  win(K, F.S(K), R.x0 + 1.6, 2.2, 1.0, 1.2);
  winRow(K, F.N(K), R.x0 + 1.4, R.x1 - 1.4, 2.2, 1.1, 1.3, 1, 1, 3.0);
  winRow(K, F.E(K), -(R.z1 - 2.6), -(R.z0 + 1.4), 2.2, 1.0, 1.2, 1, 1, 3.0);
  winRow(K, F.W(K), R.z0 + 1.4, R.z1 - 1.4, 2.2, 1.0, 1.2, 1, 1, 3.0);
  door(K, F.W(K), (R.z0 + R.z1) / 2 + 2.0, 0.5, 0.9, 2.0);
  // ridge vent + hose mast beside the door
  K.box('wall', 0.7, 0.5, 0.7, uc, e2 + 0.9, (R.z0 + R.z1) / 2);
  pyramid(K, uc, (R.z0 + R.z1) / 2, 0.62, e2 + 1.15, 0.5);
  K.box('trim', 0.1, 3.4, 0.1, R.x1 + 0.6, 1.7, R.z1 - 0.9);
  K.beam('trim', [R.x1 + 0.6, 3.2, R.z1 - 0.9], [R.x1 + 0.6, 3.2, R.z1 - 2.3], 0.07, 0.05);
}

function bAnkaret(K, c) {
  const { R, poly, eave, ridgeMax } = c;
  const e2 = Math.min(eave, ridgeMax - 2.4);
  const A = { x0: R.x0, x1: R.x0 + (R.x1 - R.x0) * 0.62, z0: R.z0, z1: R.z1 };
  shrinkToPoly(A, poly, 0.15);
  const B = { x0: A.x1 + 0.2, x1: R.x1, z0: R.z0 + (R.z1 - R.z0) * 0.3, z1: R.z1 };
  shrinkToPoly(B, poly, 0.15);
  wallBox(K, A, 0.4, e2);
  plinth(K, A, 0.55);
  corners(K, A, 0.45, e2);
  gableRoof(K, A, e2, Math.min(2.2, ridgeMax - e2));
  wallBox(K, B, 0.4, e2 - 1.5);
  plinth(K, B, 0.55);
  corners(K, B, 0.45, e2 - 1.5);
  gableRoof(K, B, e2 - 1.5, 1.3, { ov: 0.35 });
  const AF = sideFaces(K, A), BF = sideFaces(K, B);
  const aXc = (A.x0 + A.x1) / 2, aL = (A.x1 - A.x0) / 2, aD = (A.z1 - A.z0) / 2;
  const bL = (B.x1 - B.x0) / 2;
  const dA = A.x0 + (A.x1 - A.x0) * 0.35;
  for (const y of [1.9, 4.5]) {
    winRow(K, AF.S(K), -(aL - 1.2), aL - 1.2, y, 1.1, 1.4);
    winRow(K, AF.N(K), -(aL - 1.2), aL - 1.2, y, 1.1, 1.4);
  }
  winRow(K, AF.W(K), -(aD - 1.2), aD - 1.2, 1.9, 1.1, 1.4);
  winRow(K, AF.W(K), -(aD - 1.2), aD - 1.2, 4.5, 1.1, 1.4);
  winRow(K, BF.N(K), -(bL - 1.2), bL - 1.2, 1.9, 1.1, 1.4);
  win(K, BF.E(K), 0, 1.9, 1.1, 1.4);
  door(K, AF.S(K), dA - aXc, 0.55, 1.0, 2.1);
  // cafe veranda along the front of the main body
  veranda(K, { x0: R.x0 + 0.6, x1: A.x1, z0: R.z1 - 2.2, z1: R.z1 - 0.3,
    deckY: 0.55, eave: e2 - 1.4 });
  steps(K, A.x0 + (A.x1 - A.x0) * 0.35, R.z1 - 0.3, 0.55, 1.6, 2);
  chimney(K, A.x0 + 2.0, A.z0 + 1.1, e2 - 0.3, e2 + 1.8);
  chimney(K, (B.x0 + B.x1) / 2, B.z0 + 0.9, e2 - 1.8, e2 - 0.3);
}

function bStrindberg(K, c) {
  const { R, poly, eave, ridgeMax } = c;
  const F = facesOf(K, R);
  const e2 = Math.min(eave, ridgeMax - 1.3);
  wallBox(K, R, 0.35, e2);
  plinth(K, R, 0.45);
  corners(K, R, 0.4, e2);
  gableRoof(K, R, e2, Math.max(0.8, ridgeMax - e2 - 0.06));
  const bxp = R.x1 - 3.0;
  // bay window box on the front (the ring has its bump)
  const bay = { x0: bxp, x1: R.x1, z0: R.z1 - 0.05, z1: R.z1 + 0.85 };
  shrinkToPoly(bay, poly, 0.02);
  if (bay.z1 > R.z1 + 0.3) {
    K.box('wall', bay.x1 - bay.x0, e2 - 1.2, bay.z1 - bay.z0,
      (bay.x0 + bay.x1) / 2, 0.35 + (e2 - 1.2) / 2, (bay.z0 + bay.z1) / 2);
    gableRoof(K, bay, e2 - 1.2, 0.7, { ov: 0.25 });
    win(K, K.face((bay.x0 + bay.x1) / 2, bay.z1, 0), 0, 1.7, 1.6, 1.35, 2, 1);
  }
  // terrace doors + windows across the cafe front
  door(K, F.S(K), R.x0 + 1.6, 0.4, 0.95, 2.0);
  door(K, F.S(K), R.x0 + 3.0, 0.4, 0.95, 2.0);
  winRow(K, F.S(K), R.x0 + 4.2, bxp - 0.6, 1.7, 1.15, 1.35, 1, 1, 2.1);
  winRow(K, F.N(K), R.x0 + 1.2, R.x1 - 1.2, 1.7, 1.1, 1.35, 1, 1, 2.3);
  win(K, F.E(K), (R.z0 + R.z1) / 2, 1.7, 1.0, 1.3);
  win(K, F.W(K), (R.z0 + R.z1) / 2, 1.7, 1.0, 1.3);
  // low terrace deck with X-railings, inside the outline
  const d = { x0: R.x0 + 0.5, x1: R.x0 + 5.5, z0: R.z1 - 1.9, z1: R.z1 - 0.25 };
  shrinkToPoly(d, poly, 0.02);
  K.box('trim', d.x1 - d.x0 + 0.2, 0.14, d.z1 - d.z0 + 0.2,
    (d.x0 + d.x1) / 2, 0.3, (d.z0 + d.z1) / 2);
  railPanel(K, d.x0, d.z1, d.x1, d.z1, 0.38);
  railPanel(K, d.x0, d.z0, d.x0, d.z1, 0.38);
  chimney(K, R.x0 + 1.6, (R.z0 + R.z1) / 2, e2 - 0.3, e2 + 1.3);
}

// ------------------------------------------------------------- dispatch ----
const BUILDERS = [
  ['seglarhotell', bSeglarhotell],
  ['sands hotell', bSands],
  ['holken', bHolken],
  ['pentaboden', bPentaboden],
  ['tullhus', bTullhus],
  ['dykarbaren', bDykarbaren],
  ['skola', bSkola],
  ['kapell', bKapell],
  ['b&b', bBBHotel],
  ['bageri', bBageri],
  ['museum', bMuseum],
  ['tempo', (K, c) => bModest(K, c, {
    rise: 2.4, floors: [2.0, 5.2, 8.1], w: 1.1, h: 1.5, pitch: 2.7 })],
  ['kiosk', bKiosk],
  ['brandstation', bBrandstation],
  ['ankaret', bAnkaret],
  ['strindberg', bStrindberg],
  ['v\u00e4rdshus', bVardshus],
  ['vardshus', bVardshus],
];

// ------------------------------------------------------- createLandmark ----
export function createLandmark(b, { THREE: T, materials } = {}) {
  if (!b || !T || !b.name || !Array.isArray(b.ring) || b.ring.length < 3) return null;
  const name = b.name.toLowerCase();
  let build = null;
  for (const [key, fn] of BUILDERS) {
    if (name.includes(key)) { build = fn; break; }
  }
  if (!build) return null;

  const k = typeof b.k === 'number' && b.k > 0 ? b.k : 1;
  const xs = b.ring.map(p => p[0]), ys = b.ring.map(p => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = (Math.min(...ys) + Math.max(...ys)) / 2;
  // The frame is built in measured metres; the whole group is scaled by k
  // at the end (TASK: eave/ridge scale by the same k, uniform). Scaling the
  // group keeps footprint and height in the true proportion - scaling only
  // the ring left every k>1 building 30 % too short for its footprint.
  const d = b.ring.map(p => [p[0] - cx, p[1] - cz]);
  // Axis frame: heading of the smallest bounding rectangle, +X along the long
  // side of the block that really fits, +Z on the side carrying the outline's
  // corner detail (porch bumps, bay notches, the gable-toothed harbour front).
  const frame = (a) => {
    const q = rotPts(d, a);
    const pxs = q.map(p => p[0]), pzs = q.map(p => p[1]);
    const R = shrinkToPoly({
      x0: Math.min(...pxs), x1: Math.max(...pxs),
      z0: Math.min(...pzs), z1: Math.max(...pzs),
    }, q, 0.15);
    return { a, q, R };
  };
  let fr = frame(minRectAngle(d));
  if (fr.R.z1 - fr.R.z0 > fr.R.x1 - fr.R.x0) fr = frame(fr.a + Math.PI / 2);
  {
    const zs = fr.q.map(p => p[1]);
    const zn = Math.min(...zs), zf = Math.max(...zs), sp = zf - zn;
    const nf = zs.filter((z) => z > zf - 0.14 * sp).length;
    const nb = zs.filter((z) => z < zn + 0.14 * sp).length;
    if (nb > nf) fr = frame(fr.a + Math.PI);
  }
  // Centred frame: local (0,0) goes to the centre of the fitted block and
  // the scaled outline shifts with it. facesOf()/K.face() take absolute
  // frame u along the wall and the face yaw mirrors u about the face
  // origin; on an off-centre block (every S/stepped ring: skola, hotel,
  // kapell) whole window rows mirrored past 0 onto empty ground - the
  // floating panels in the renders. A block symmetric about 0 makes a
  // mirrored u land back on the wall it belongs to.
  const ox = (fr.R.x0 + fr.R.x1) / 2, oz = (fr.R.z0 + fr.R.z1) / 2;
  const pts = fr.q.map(([x, z]) => [x - ox, z - oz]);
  const R = { x0: fr.R.x0 - ox, x1: fr.R.x1 - ox, z0: fr.R.z0 - oz, z1: fr.R.z1 - oz };
  const eave = b.eave ?? 3.5;
  const ridge = Math.max(b.ridge ?? eave + 0.5, eave + 0.2);

  const K = new Kit(T);
  build(K, { R, poly: pts, eave, ridge, ridgeMax: 1.2 * ridge,
    L: R.x1 - R.x0, D: R.z1 - R.z0 });

  const group = new T.Group();
  const mats = materials || {};
  for (const key of ['wall', 'roof', 'trim', 'glass']) {
    if (!K.g[key].length) continue;
    const merged = mergeGeometries(K.g[key], false);
    if (!merged) continue;
    const mesh = new T.Mesh(merged, mats[key] || null);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  group.position.set(cx, 0, cz);
  group.rotation.y = -fr.a;
  group.scale.setScalar(k); // footprint AND height, uniformly (GREY 4)
  group.userData = { name: b.name, tris: K.tris };
  if (K.tris > TRI_MAX) console.warn(`landmarks: ${b.name}: ${K.tris} tris > ${TRI_MAX}`);
  return group;
}
