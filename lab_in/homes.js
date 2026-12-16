// Sandhamn homes: the village houses, sheds, boathouses and lanes of the
// island as clay-grey shapes with Anno 1800-level charm (TASK.md).
//
//   createHome(b, {seed}) -> { parts: {wall,trim,roof,stone,glass}, kind, type,
//                               tris, theta, center, floorY, groundY, bounds }
//   createFence(points, {type, seed, y, gate, gateWidth})
//                         -> { parts: {trim[,hedge]}, type, length, tris }
//
// `b` is one entry of assets/buildings.json: {ring:[[x,z],..], y, eave, ridge,
// area, kind, k}. The ring is taken at true size, scaled about its bbox centre
// by k, and the measured eave/ridge heights are used at 1.08..1.24 times the
// measurement (never more than 1.25). Every outline decomposes into at most
// 4 rectangles that share ONE eave line. The main rectangle carries the house
// roof; every WING gets a low lean-to into the main volume, whose high edge
// stops just under the main eave (toward another wing the plate only runs
// 15 cm past its low eave) - two big plates crossing each other was what creased
// the decks and opened dark slots at every joint.
// A wall face buried by a brother is drawn only over the spans the brother
// does not cover, so jointed sides and courtyard notches keep their wall.
//
// Types (chosen by seed and size, 13 clearly different):
//   gable, hip, half-hip, mansard, dormer gable, glazed side veranda, corner
//   glass veranda with balcony, two-storey villa with balcony, outside stair
//   with loft door, long shallow business roof with awning, boathouse with
//   double doors and a ramp, small shed, stepped-gable grand house.
//
// Details from the photos: plain stone plinth; door steps of at most 5 ONLY
// under a door; windows with mullions on every wall longer than 2.5 m; corner
// boards, eaves fascia and rake fascia; chimneys; bargeboard gable ornament.
//
// Units: metres, +Y up. Everything is emitted in WORLD coordinates, fused
// into one non-indexed position+colour geometry per material key; colour is a
// grey multiplier, so the page owns the clay palette in the material colours.
// Budget: at most 4000 triangles per home.
import * as THREE from 'three';

// ------------------------------------------------------------------ random --
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// -------------------------------------------------------------------- bag --
// A bag collects raw triangles per material key plus a grey multiplier per
// vertex, and fuses them into one geometry. Vertices are transformed by the
// part matrix on entry, so every builder works in its local frame.
function makeBag() {
  const pos = {}, col = {};
  const bag = {
    tris: 0, groundY: 0,
    min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9],
    add(key, verts, m, tint) {
      const p = pos[key] || (pos[key] = []);
      const c = col[key] || (col[key] = []);
      const e = m ? m.elements : null;
      for (let i = 0; i < verts.length; i += 3) {
        const x = verts[i], y = verts[i + 1], z = verts[i + 2];
        let wx = x, wy = y, wz = z;
        if (e) {
          wx = e[0] * x + e[4] * y + e[8] * z + e[12];
          wy = e[1] * x + e[5] * y + e[9] * z + e[13];
          wz = e[2] * x + e[6] * y + e[10] * z + e[14];
        }
        p.push(wx, wy, wz);
        // gentle grounding shade + per-element tint
        const ao = 0.85 + 0.15 * clamp((wy - bag.groundY) / 2.4, 0, 1);
        const g = clamp(tint * ao, 0.5, 1.2);
        c.push(g, g, g);
        if (wx < bag.min[0]) bag.min[0] = wx; if (wx > bag.max[0]) bag.max[0] = wx;
        if (wy < bag.min[1]) bag.min[1] = wy; if (wy > bag.max[1]) bag.max[1] = wy;
        if (wz < bag.min[2]) bag.min[2] = wz; if (wz > bag.max[2]) bag.max[2] = wz;
      }
      bag.tris += verts.length / 9;
    },
    tri(key, a, b, cc, m, tint) {
      bag.add(key, [a[0], a[1], a[2], b[0], b[1], b[2], cc[0], cc[1], cc[2]], m, tint);
    },
    quad(key, a, b, cc, d, m, tint) {
      bag.add(key, [a[0], a[1], a[2], b[0], b[1], b[2], cc[0], cc[1], cc[2],
      a[0], a[1], a[2], cc[0], cc[1], cc[2], d[0], d[1], d[2]], m, tint);
    },
    parts() {
      const out = {};
      for (const k in pos) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos[k], 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col[k], 3));
        g.computeVertexNormals();
        out[k] = g;
      }
      return out;
    },
  };
  return bag;
}

// ---------------------------------------------------------------- solids --
function box(bag, key, x0, y0, z0, x1, y1, z1, m, tint) {
  const P = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
  [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
  const F = [[0, 1, 2, 3], [5, 4, 7, 6], [4, 0, 3, 7], [1, 5, 6, 2], [3, 2, 6, 7], [4, 5, 1, 0]];
  for (const f of F) bag.quad(key, P[f[0]], P[f[1]], P[f[2]], P[f[3]], m, tint);
}
function boxC(bag, key, cx, cy, cz, w, h, d, m, tint) {
  box(bag, key, cx - w / 2, cy - h / 2, cz - d / 2, cx + w / 2, cy + h / 2, cz + d / 2, m, tint);
}

// A flat top polygon (3..n pts [x,y,z]) extruded `t` down and closed under:
// the roof reads as a plate with real thickness from every angle.
function slab(bag, key, poly, t, m, tint) {
  const n = poly.length;
  if (n < 3) return;
  for (let i = 1; i < n - 1; i++) {
    bag.tri(key, poly[0], poly[i], poly[i + 1], m, tint);
    const a = poly[i], b = poly[i + 1];
    const ab = [a[0], a[1] - t, a[2]], bb = [b[0], b[1] - t, b[2]];
    bag.quad(key, a, b, bb, ab, m, tint * 0.9);
  }
  // last rim edge + whole underside as one fan
  const a0 = poly[0], aN = poly[n - 1];
  bag.quad(key, aN, a0, [a0[0], a0[1] - t, a0[2]], [aN[0], aN[1] - t, aN[2]], m, tint * 0.9);
  for (let i = 1; i < n - 1; i++) {
    const p1 = poly[i], p2 = poly[i + 1];
    bag.tri(key, [p1[0], p1[1] - t, p1[2]], [p2[0], p2[1] - t, p2[2]], [a0[0], a0[1] - t, a0[2]], m, tint * 0.86);
  }
}

// General roof shell: bottom rect (2A x 2B at y0) rising to top rect
// (2A2 x 2B2 at y1), centred. The top can collapse to a line (gable), a point
// (hip) or stay a deck (mansard). All five plates are slabs -> closed roof.
// `ovIn` trims each side's bottom edge inward at buried joints [u0,u1,v0,v1].
function shell(bag, key, A, B, y0, A2, B2, y1, m, tint, ovIn) {
  const o = ovIn || [0, 0, 0, 0];
  const xL = -A + o[0], xR = A - o[1], zF = B - o[3], zB = -B + o[2];
  const b = [[xL, y0, zF], [xR, y0, zF], [xR, y0, zB], [xL, y0, zB]];
  const t = [[-A2, y1, B2], [A2, y1, B2], [A2, y1, -B2], [-A2, y1, -B2]];
  slab(bag, key, [b[0], b[1], t[1], t[0]], 0.09, m, tint);
  slab(bag, key, [b[3], b[2], t[2], t[3]], 0.09, m, tint);
  slab(bag, key, [b[1], b[2], t[2], t[1]], 0.09, m, tint);
  slab(bag, key, [b[0], b[3], t[3], t[0]], 0.09, m, tint);
  slab(bag, key, [t[0], t[1], t[2], t[3]], 0.05, m, tint);
}

// ------------------------------------------------------------------ rings --
function ringArea(p) {
  let a = 0;
  for (let i = 0, n = p.length; i < n; i++) {
    const q = p[(i + 1) % n];
    a += p[i][0] * q[1] - q[0] * p[i][1];
  }
  return a / 2;
}
function cleanRing(ring) {
  const p = [];
  for (const q of ring) {
    const l = p[p.length - 1];
    if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.05) p.push([q[0], q[1]]);
  }
  while (p.length > 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.05) p.pop();
  return p;
}

// best axis frame: try every edge direction, keep the min-area bounding rect
function bestFrame(p) {
  let best = null;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length];
    let dx = q[0] - p[i][0], dz = q[1] - p[i][1];
    const L = Math.hypot(dx, dz);
    if (L < 0.05) continue;
    dx /= L; dz /= L;
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (const s of p) {
      const u = s[0] * dx + s[1] * dz;
      const v = -s[0] * dz + s[1] * dx;
      if (u < u0) u0 = u; if (u > u1) u1 = u;
      if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!best || area < best.area) best = { area, dx, dz };
  }
  return best || { area: 0, dx: 1, dz: 0 };
}

// split the scaled outline into <= maxN rectangles in its axis frame
function decompose(poly, maxN) {
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const [u, v] of poly) {
    if (u < u0) u0 = u; if (u > u1) u1 = u;
    if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  const bbox = { u0, v0, u1, v1 };
  const boxArea = (u1 - u0) * (v1 - v0);
  if (Math.abs(ringArea(poly)) / Math.max(boxArea, 1e-6) >= 0.93) return [bbox];

  const slicesU = new Set();
  for (const [u] of poly) slicesU.add(Math.round(u / 0.3) * 0.3);
  const bounds = [u0];
  for (const c of [...slicesU].sort((a, b) => a - b)) {
    if (c > u0 + 0.7 && c < u1 - 0.7) bounds.push(c);
  }
  bounds.push(u1);

  const vExtent = (ua, ub) => {
    let a = 1e9, b = -1e9, seen = false;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      for (const pt of [p, q]) {
        if (pt[0] >= ua - 1e-6 && pt[0] <= ub + 1e-6) {
          seen = true;
          if (pt[1] < a) a = pt[1]; if (pt[1] > b) b = pt[1];
        }
      }
      if (Math.abs(q[0] - p[0]) > 1e-9) {
        for (const x of [ua, ub]) {
          if (x > Math.min(p[0], q[0]) && x < Math.max(p[0], q[0])) {
            const t = (x - p[0]) / (q[0] - p[0]);
            const v = p[1] + t * (q[1] - p[1]);
            seen = true;
            if (v < a) a = v; if (v > b) b = v;
          }
        }
      }
    }
    return seen && b - a > 0.3 ? { v0: a, v1: b } : null;
  };

  let rects = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const ext = vExtent(bounds[i], bounds[i + 1]);
    if (!ext) continue;
    if ((bounds[i + 1] - bounds[i]) * (ext.v1 - ext.v0) < Math.max(4, boxArea * 0.07)) continue;
    rects.push({ u0: bounds[i], v0: ext.v0, u1: bounds[i + 1], v1: ext.v1 });
  }
  if (!rects.length) return [bbox];

  const stitch = () => {
    for (let i = 0; i < rects.length - 1; i++) {
      const a = rects[i], b = rects[i + 1];
      if (Math.abs(a.v0 - b.v0) < 0.4 && Math.abs(a.v1 - b.v1) < 0.4) {
        rects[i] = { u0: a.u0, u1: b.u1, v0: Math.min(a.v0, b.v0), v1: Math.max(a.v1, b.v1) };
        rects.splice(i + 1, 1);
        return true;
      }
    }
    return false;
  };
  while (stitch());
  while (rects.length > maxN) {
    let bi = 0, bp = 1e9;
    for (let i = 0; i < rects.length - 1; i++) {
      const a = rects[i], b = rects[i + 1];
      const pen = (Math.max(a.v1, b.v1) - Math.min(a.v0, b.v0)) -
        Math.max(a.v1 - a.v0, b.v1 - b.v0);
      if (pen < bp) { bp = pen; bi = i; }
    }
    const a = rects[bi], b = rects[bi + 1];
    rects[bi] = { u0: a.u0, u1: b.u1, v0: Math.min(a.v0, b.v0), v1: Math.max(a.v1, b.v1) };
    rects.splice(bi + 1, 1);
  }
  return rects;
}

// which sides of each rect bury into a brother (shared edge, real overlap)
function buriedFaces(rects) {
  const out = rects.map(() => ({ u0: false, u1: false, v0: false, v1: false,
    ov: { u0: [], u1: [], v0: [], v1: [] }, nb: { u0: -1, u1: -1, v0: -1, v1: -1 } }));
  for (let i = 0; i < rects.length; i++) {
    for (let j = 0; j < rects.length; j++) {
      if (i === j) continue;
      const a = rects[i], b = rects[j];
      const vOv = Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0);
      const uOv = Math.min(a.u1, b.u1) - Math.max(a.u0, b.u0);
      if (vOv > 0.25 && Math.abs(a.u1 - b.u0) < 0.3) { out[i].u1 = true; out[i].nb.u1 = j; out[i].ov.u1.push([Math.max(a.v0, b.v0), Math.min(a.v1, b.v1)]); }
      if (vOv > 0.25 && Math.abs(a.u0 - b.u1) < 0.3) { out[i].u0 = true; out[i].nb.u0 = j; out[i].ov.u0.push([Math.max(a.v0, b.v0), Math.min(a.v1, b.v1)]); }
      if (uOv > 0.25 && Math.abs(a.v1 - b.v0) < 0.3) { out[i].v1 = true; out[i].nb.v1 = j; out[i].ov.v1.push([Math.max(a.u0, b.u0), Math.min(a.u1, b.u1)]); }
      if (uOv > 0.25 && Math.abs(a.v0 - b.v1) < 0.3) { out[i].v0 = true; out[i].nb.v0 = j; out[i].ov.v0.push([Math.max(a.u0, b.u0), Math.min(a.u1, b.u1)]); }
    }
  }
  return out;
}
// the free (uncovered) spans of a jointed face: [lo,hi] minus the overlaps
function spansFree(lo, hi, ovs) {
  let sp = [[lo, hi]];
  for (const [a, b] of ovs || []) {
    sp = sp.flatMap(([p, q]) => (b <= p + 0.05 || a >= q - 0.05) ? [[p, q]] :
      [].concat(a - p > 0.05 ? [[p, a]] : [], q - b > 0.05 ? [[b, q]] : []));
  }
  return sp;
}

// ------------------------------------------------------------------ types --
const TYPES = {
  gable: { id: 'gable', roof: 'gable', ornament: true, chimney: true },
  hip: { id: 'hip', roof: 'hip', chimney: true },
  halfhip: { id: 'halfhip', roof: 'halfhip', chimney: true },
  mansard: { id: 'mansard', roof: 'mansard', chimney: true, cornice: 0.5 },
  dormer: { id: 'dormer', roof: 'gable', dormers: 2, chimney: true },
  veranda: { id: 'veranda', roof: 'gable', veranda: 'side', chimney: true },
  cornerglass: { id: 'cornerglass', roof: 'hip', veranda: 'corner', balcony: true, chimney: true },
  villa: { id: 'villa', roof: 'hip', storeys: 2, balcony: true, dormers: 1, chimney: true },
  stair: { id: 'stair', roof: 'gable', stair: true, chimney: true },
  longhouse: { id: 'longhouse', roof: 'hipLow', awning: true },
  boathouse: { id: 'boathouse', roof: 'mono', boat: true },
  shed: { id: 'shed', roof: 'gableLow' },
  stepped: { id: 'stepped', roof: 'gable', stepped: true, chimney: true },
};
function pickType(kind, area, rnd) {
  let pool;
  const home = kind === 'home';
  if (kind === 'boathouse' || (area < 40 && !home)) pool = ['boathouse', 'shed', 'shed'];
  else if (area < 26) pool = ['shed'];
  else if (area < 70) pool = home
    ? ['gable', 'hip', 'halfhip', 'veranda', 'dormer', 'stair']
    : ['gable', 'hip', 'longhouse', 'halfhip'];
  else if (area < 160) pool = home
    ? ['gable', 'hip', 'halfhip', 'mansard', 'dormer', 'veranda', 'stair', 'cornerglass']
    : ['longhouse', 'hip', 'veranda', 'mansard', 'gable', 'stepped'];
  else pool = home
    ? ['villa', 'mansard', 'cornerglass', 'dormer', 'hip', 'veranda']
    : ['stepped', 'villa', 'longhouse', 'hip', 'mansard', 'cornerglass'];
  return TYPES[pool[Math.min(pool.length - 1, Math.floor(rnd() * pool.length))]];
}

// ---------------------------------------------------- openings (trim style) --
// Framed window sitting ON the wall face: clay style has no holes, so the
// frame boards, the mullions and a protruding sill must carry the whole read.
// axis 'z': wall at z=zv, outside toward +z when dir=+1; 'o' = centre along wall.
function addWindow(bag, axis, zv, dir, o, y, ow, oh, m, tint) {
  const f = zv + dir * 0.02, g = zv + dir * 0.07;
  const jw = 0.07, th = 0.05;
  if (axis === 'z') {
    const s = dir * th;
    box(bag, 'trim', o - ow / 2 - jw, y - jw, f, o - ow / 2, y + oh + jw, f + s, m, tint);
    box(bag, 'trim', o + ow / 2, y - jw, f, o + ow / 2 + jw, y + oh + jw, f + s, m, tint);
    box(bag, 'trim', o - ow / 2, y + oh, f, o + ow / 2, y + oh + jw, f + s, m, tint);
    box(bag, 'trim', o - ow / 2 - 0.09, y - jw - 0.06, f - dir * 0.09, o + ow / 2 + 0.09, y - jw + 0.02, f + s + dir * 0.1, m, tint);
    bag.quad('glass', [o - ow / 2, y, g], [o + ow / 2, y, g], [o + ow / 2, y + oh, g], [o - ow / 2, y + oh, g], m, tint);
    box(bag, 'trim', o - 0.028, y, g - dir * 0.02, o + 0.028, y + oh, g + dir * 0.03, m, tint);
    box(bag, 'trim', o - ow / 2, y + oh * 0.52 - 0.028, g - dir * 0.02, o + ow / 2, y + oh * 0.52 + 0.028, g + dir * 0.03, m, tint);
  } else {
    const s = dir * th;
    box(bag, 'trim', f, y - jw, o - ow / 2 - jw, f + s, y + oh + jw, o - ow / 2, m, tint);
    box(bag, 'trim', f, y - jw, o + ow / 2, f + s, y + oh + jw, o + ow / 2 + jw, m, tint);
    box(bag, 'trim', f, y + oh, o - ow / 2, f + s, y + oh + jw, o + ow / 2, m, tint);
    box(bag, 'trim', f - dir * 0.09, y - jw - 0.06, o - ow / 2 - 0.09, f + s + dir * 0.1, y - jw + 0.02, o + ow / 2 + 0.09, m, tint);
    bag.quad('glass', [g, y, o - ow / 2], [g, y, o + ow / 2], [g, y + oh, o + ow / 2], [g, y + oh, o - ow / 2], m, tint);
    box(bag, 'trim', g - dir * 0.02, y, o - 0.028, g + dir * 0.03, y + oh, o + 0.028, m, tint);
    box(bag, 'trim', g - dir * 0.02, y + oh * 0.52 - 0.028, o - ow / 2, g + dir * 0.03, y + oh * 0.52 + 0.028, o + ow / 2, m, tint);
  }
}

// door: one or two leaves flush on the wall, with a frame; steps are up to the
// caller (they belong under the door only, and never more than 5).
function addDoor(bag, axis, zv, dir, o, y0, dw, dh, m, tint, dbl) {
  const f = zv + dir * 0.02, s = dir * 0.06;
  const leaves = dbl ? [[o - dw / 2, o - 0.015], [o + 0.015, o + dw / 2]] : [[o - dw / 2, o + dw / 2]];
  for (const [a, b] of leaves) {
    if (axis === 'z') box(bag, 'trim', a, y0, f, b, y0 + dh, f + s, m, tint);
    else box(bag, 'trim', f, y0, a, f + s, y0 + dh, b, m, tint);
  }
  if (axis === 'z') {
    box(bag, 'trim', o - dw / 2 - 0.08, y0 - 0.02, f, o - dw / 2, y0 + dh + 0.08, f + dir * 0.09, m, 1.05);
    box(bag, 'trim', o + dw / 2, y0 - 0.02, f, o + dw / 2 + 0.08, y0 + dh + 0.08, f + dir * 0.09, m, 1.05);
    box(bag, 'trim', o - dw / 2, y0 + dh, f, o + dw / 2, y0 + dh + 0.08, f + dir * 0.09, m, 1.05);
  } else {
    box(bag, 'trim', f, y0 - 0.02, o - dw / 2 - 0.08, f + dir * 0.09, y0 + dh + 0.08, o - dw / 2, m, 1.05);
    box(bag, 'trim', f, y0 - 0.02, o + dw / 2, f + dir * 0.09, y0 + dh + 0.08, o + dw / 2 + 0.08, m, 1.05);
    box(bag, 'trim', f, y0 + dh, o - dw / 2, f + dir * 0.09, y0 + dh + 0.08, o + dw / 2, m, 1.05);
  }
}

// ------------------------------------------------------------------ roofs --
// shell parameters (top rect half-sizes) for a roof style on an a x b rect
// whose ridge runs along the local x axis.
function shellParams(style, a, b) {
  const t = 0.06;
  if (style === 'gable' || style === 'gableLow' || style === 'mono') return [a / 2 - 0.02, t];
  if (style === 'hip' || style === 'hipLow') return [Math.max(0.35, (a - b) / 2), 0.07];
  if (style === 'halfhip') return [Math.max(0.4, a / 2 - 0.32 * b), 0.2 * b];
  if (style === 'mansard') {
    const i = clamp(0.3 * b, 0.7, 1.9);   // steeper lower tier as in the photos
    return [a / 2 - i, b / 2 - i];
  }
  return [a / 2 - 0.02, t];
}

// Build the roof of one part. Returns the effective wall top (cornice for the
// mansard, otherwise the eave). ovIn: per-side inward trim at buried joints.
function roofForPart(bag, style, a, b, eaveY, ridgeY, P, ovU, ovV, ovIn, ridgeOnX) {
  const rise = ridgeY - eaveY;
  const cornice = style === 'mansard' ? eaveY + 0.4 * rise : eaveY;
  const mono = style === 'mono';
  if (mono) return monoRoof(bag, a, b, eaveY, rise, P, ovIn, ovU, ovV);

  const A = (ridgeOnX ? a / 2 + ovU : b / 2 + ovV);
  const B = (ridgeOnX ? b / 2 + ovV : a / 2 + ovU);
  const [pa, pb] = shellParams(style, ridgeOnX ? a : b, ridgeOnX ? b : a);
  const A2 = ridgeOnX ? pa : pb, B2 = ridgeOnX ? pb : pa;
  const oi = ridgeOnX ? ovIn : [ovIn[2], ovIn[3], ovIn[0], ovIn[1]];
  const y1 = style === 'mansard' ? ridgeY - 0.1 * rise : ridgeY;
  shell(bag, 'roof', A, B, cornice, A2, B2, y1, P, 1, oi);
  if (style === 'mansard') {
    // shallow hipped cap on the deck
    const A3 = Math.max(0.35, (A2 - B2) * 0.5), B3 = 0.06;
    shell(bag, 'roof', A2 + 0.02, B2 + 0.02, y1, A3, B3, ridgeY, P, 0.97, [0.05, 0.05, 0.05, 0.05]);
  }
  return cornice;
}

// lean-to: high front (+v), low back (-v). End walls climb with the plate;
// front/back walls are drawn to yF/yB by the wall loop.
function monoRoof(bag, a, b, eaveY, rise, P, ovIn, ovU, ovV) {
  const yF = eaveY + 0.35 * rise, yB = eaveY - 0.65 * rise;
  const A = a / 2 + ovU, B = b / 2 + ovV;
  const xL = -A + ovIn[0], xR = A - ovIn[1];
  const zF = B - ovIn[3], zB = -B + ovIn[2];
  slab(bag, 'roof', [[xL, yF, zF], [xR, yF, zF], [xR, yB, zB], [xL, yB, zB]], 0.09, P, 1);
  return { mono: true, yF, yB };
}
// lean-to wing roof: low at the outer edge, high edge stops under the main
// eave and runs 12 cm into the neighbour (the main plate's own overhang
// covers that joint); one light eave board sits on the low edge only
function shedRoof(bag, a, b, axis, sgn, lowY, topY, P, ovU, ovV, S) {
  const A = a / 2 + ovU, B = b / 2 + ovV;
  let poly;
  if (axis === 'x') {
    const hi = sgn * (a / 2 + 0.12 * S), lo = -sgn * A;
    poly = [[lo, lowY, B], [hi, topY, B], [hi, topY, -B], [lo, lowY, -B]];
  } else {
    const hi = sgn * (b / 2 + 0.12 * S), lo = -sgn * B;
    poly = [[-A, lowY, lo], [A, lowY, lo], [A, topY, hi], [-A, topY, hi]];
  }
  const ux = poly[1][0] - poly[0][0], uz = poly[1][2] - poly[0][2];
  const vx = poly[2][0] - poly[0][0], vz = poly[2][2] - poly[0][2];
  if (uz * vx - ux * vz < 0) poly.reverse();
  slab(bag, 'roof', poly, 0.09, P, 1);
  if (axis === 'x') {
    const lo = -sgn * A;
    box(bag, 'trim', Math.min(lo - sgn * 0.05 * S, lo), lowY - 0.13, -B,
      Math.max(lo - sgn * 0.05 * S, lo), lowY + 0.01, B, P, 1.06);
  } else {
    const lo = -sgn * B;
    box(bag, 'trim', -A, lowY - 0.13, Math.min(lo - sgn * 0.05 * S, lo),
      A, lowY + 0.01, Math.max(lo - sgn * 0.05 * S, lo), P, 1.06);
  }
}


// gable/half-hip end wall fill (plane x = half*a/2): the wall climbs to the
// roof soffit, which at that plane is min(long-face height, end-face height).
function gableEnd(bag, sgn, style, a, b, eaveY, ridgeY, ovU, ovV, P) {
  const rise = ridgeY - eaveY;
  const L = b / 2 + ovV, G = a / 2 + ovU;
  const c = (style === 'gable' || style === 'gableLow') ? G
    : style === 'halfhip' ? Math.max(0.4, a / 2 - 0.32 * b)
      : Math.max(0.35, (a - b) / 2);
  const x = sgn * a / 2;
  if (c >= G - 1e-4) {                                    // pure gable triangle
    bag.tri('wall', [x, eaveY, -b / 2], [x, eaveY, b / 2], [x, ridgeY, 0], P, 0.98);
    return;
  }
  const hE = eaveY + rise * (G - a / 2) / (G - c);        // end-face height at wall
  const hC = eaveY;                                        // soffit at the wall
  const zc = clamp((ridgeY - hE) * L / Math.max(rise, 1e-3), 0, b / 2);
  // polygon in (z, y): (-b/2,eave) (b/2,eave) (b/2,hC) (zc,hE) (-zc,hE) (-b/2,hC)
  const p1 = [x, eaveY, -b / 2], p2 = [x, eaveY, b / 2];
  const p3 = [x, hC, b / 2], p4 = [x, hE, zc], p5 = [x, hE, -zc], p6 = [x, hC, -b / 2];
  bag.quad('wall', p1, p2, p3, p6, P, 0.98);
  bag.quad('wall', p3, p4, p5, p6, P, 0.98);
}

// eave + rake fascia boards for one part
function fascia(bag, style, a, b, eaveY, ridgeY, P, ovU, ovV, buried, ridgeOnX) {
  const rise = ridgeY - eaveY;
  const t = 1.06;
  if (ridgeOnX) {
    // eave boards stop at the joint wall face: running past it sticks them
    // into the neighbour's wall as a white bar (s2 sticks)
    const xE0 = buried.u0 ? -a / 2 : -a / 2 - ovU, xE1 = buried.u1 ? a / 2 : a / 2 + ovU;
    if (!buried.v0) box(bag, 'trim', xE0, eaveY - 0.13, -b / 2 - ovV - 0.02, xE1, eaveY + 0.01, -b / 2 - ovV + 0.03, P, t);
    if (!buried.v1) box(bag, 'trim', xE0, eaveY - 0.13, b / 2 + ovV - 0.03, xE1, eaveY + 0.01, b / 2 + ovV + 0.02, P, t);
    if ((style === 'gable' || style === 'gableLow' || style === 'halfhip')) {
      const slope = Math.hypot(b / 2 + ovV * 0.5, rise);
      const pitch = Math.atan2(rise, b / 2 + ovV * 0.5);
      if (!buried.u0) rake(bag, -a / 2 - ovU * 0.4, eaveY + 0.05 * Math.sin(pitch), b / 2, slope - 0.18, pitch, P, t);
      if (!buried.u1) rake(bag, a / 2 + ovU * 0.4, eaveY + 0.05 * Math.sin(pitch), b / 2, slope - 0.18, pitch, P, t);
    }
  } else {
    const zE0 = buried.v0 ? -b / 2 : -b / 2 - ovV, zE1 = buried.v1 ? b / 2 : b / 2 + ovV;
    if (!buried.u0) box(bag, 'trim', -a / 2 - ovU - 0.02, eaveY - 0.13, zE0, -a / 2 - ovU + 0.03, eaveY + 0.01, zE1, P, t);
    if (!buried.u1) box(bag, 'trim', a / 2 + ovU - 0.03, eaveY - 0.13, zE0, a / 2 + ovU + 0.02, eaveY + 0.01, zE1, P, t);
    if ((style === 'gable' || style === 'gableLow' || style === 'halfhip')) {
      const slope = Math.hypot(a / 2 + ovU * 0.5, rise);
      const pitch = Math.atan2(rise, a / 2 + ovU * 0.5);
      if (!buried.v0) rakeZ(bag, -b / 2 - ovV * 0.4, eaveY + 0.05 * Math.sin(pitch), a / 2, slope - 0.18, pitch, P, t);
      if (!buried.v1) rakeZ(bag, b / 2 + ovV * 0.4, eaveY + 0.05 * Math.sin(pitch), a / 2, slope - 0.18, pitch, P, t);
    }
  }
}
// bargeboard on a gable at x = xa (slope running over z)
function rake(bag, xa, eaveY, halfB, slopeLen, pitch, P, t) {
  for (const s of [-1, 1]) {
    const m = new THREE.Matrix4().multiplyMatrices(P,
      new THREE.Matrix4().makeTranslation(xa, eaveY + slopeLen / 2 * Math.sin(pitch), s * halfB / 2 * 0.98)
        .multiply(new THREE.Matrix4().makeRotationX(-s * (Math.PI / 2 - pitch))));
    boxC(bag, 'trim', 0, 0, 0, 0.06, slopeLen, 0.1, m, t);
  }
}
function rakeZ(bag, za, eaveY, halfA, slopeLen, pitch, P, t) {
  for (const s of [-1, 1]) {
    const m = new THREE.Matrix4().multiplyMatrices(P,
      new THREE.Matrix4().makeTranslation(s * halfA / 2 * 0.98, eaveY + slopeLen / 2 * Math.sin(pitch), za)
        .multiply(new THREE.Matrix4().makeRotationZ(s > 0 ? Math.PI - pitch : pitch)));
    boxC(bag, 'trim', 0, 0, 0, slopeLen, 0.06, 0.1, m, t);
  }
}

// ------------------------------------------------------------ createHome --
export function createHome(b, opts = {}) {
  if (!b || !Array.isArray(b.ring) || b.ring.length < 4) throw new Error('homes: bad building');
  const seed = opts.seed === undefined || opts.seed === null ? 1 : (opts.seed | 0);
  const rnd = mulberry32((seed * 2654435761) >>> 0);
  const kind = b.kind || 'other';
  const k = b.k || 1;

  const ring = cleanRing(b.ring);
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const [x, z] of ring) {
    if (x < u0) u0 = x; if (x > u1) u1 = x;
    if (z < v0) v0 = z; if (z > v1) v1 = z;
  }
  const cx = (u0 + u1) / 2, cz = (v0 + v1) / 2;          // scale about this centre
  const fr = bestFrame(ring);
  const ct = fr.dx, st = fr.dz;
  const poly = ring.map(([x, z]) => {                    // scaled + axis-aligned
    const dx = (x - cx) * k, dz = (z - cz) * k;
    return [dx * ct + dz * st, -dx * st + dz * ct];
  });
  const areaScaled = Math.abs(ringArea(poly));

  const t = pickType(kind, areaScaled, rnd);
  const bag = makeBag();
  const rects = decompose(poly, 4);
  const buried = buriedFaces(rects);
  let minSide = 1e9;
  for (const r of rects) minSide = Math.min(minSide, r.u1 - r.u0, r.v1 - r.v0);
  // eave/pitch reference: only sides a real part can pitch over. A 1 m
  // digitised sliver must not flatten or squash the whole building.
  const bigSides = [];
  for (const r of rects) {
    if (r.u1 - r.u0 >= 1.5 * k) bigSides.push(r.u1 - r.u0);
    if (r.v1 - r.v0 >= 1.5 * k) bigSides.push(r.v1 - r.v0);
  }
  if (bigSides.length) minSide = Math.min(...bigSides);
  let main = 0;
  rects.forEach((r, i) => {
    if ((r.u1 - r.u0) * (r.v1 - r.v0) > (rects[main].u1 - rects[main].u0) * (rects[main].v1 - rects[main].v0)) main = i;
  });
  // the door goes on the main part; if all its sides bury into wings,
  // fall back to the first wing that has a free wall
  let altRect = main;
  if (buried[main].u0 && buried[main].u1 && buried[main].v0 && buried[main].v1) {
    for (let q = 0; q < rects.length; q++) {
      if (!buried[q].u0 || !buried[q].u1 || !buried[q].v0 || !buried[q].v1) { altRect = q; break; }
    }
  }

  // heights: measured eave/ridge, factor 1.08..1.24 (never past 1.25)
  const groundY = b.y || 0;
  const hA = 1.08 + 0.16 * rnd();
  const S = k;
  const ph = Math.min((t.boat ? 0.14 : t.id === 'shed' ? 0.12 : 0.3) * S, 0.4);
  const floorY = groundY + ph;
  let eaveY = groundY + Math.max(b.eave || 3.4, 2.2) * S * hA;
  eaveY = Math.max(eaveY, floorY + 1.95 * S);
  eaveY = Math.min(eaveY, floorY + Math.max(0.95 * minSide, 2.2 * S));
  const digRise = (b.ridge > b.eave ? b.ridge - b.eave : 0) * S * hA;
  // pitch as in the photos: the owner rule (TASK) beats the systematically
  // shallow digitised heights, PER PART: each part pitches over its own
  // cross-slope span (ridge runs along the part's long side) -> 30..43
  // degrees there. A sliver rectangle can no longer flatten the main roof.
  const ridgeOnXs = rects.map((r, j) => !((buried[j].u0 || buried[j].u1) && (r.u1 - r.u0) >= (r.v1 - r.v0)));
  const crossOf = (j) => (ridgeOnXs[j] ? rects[j].v1 - rects[j].v0 : rects[j].u1 - rects[j].u0);
  const partRise = (cross) => {
    let r = Math.max(digRise, 0.31 * cross);
    r = Math.min(r, 0.47 * cross, 4.6 * S);
    if (t.roof === 'gableLow' || t.roof === 'hipLow') r = Math.min(r, 0.18 * cross);
    if (t.roof === 'mono') r = Math.min(r, 0.22 * cross);
    return Math.max(r, 0.4 * S);
  };
  const rise = partRise(crossOf(main));
  // storeys from the real wall height, as the director rules: one full
  // 2.7 m storey (scaled) per storey, at least 1. Cottages keep ONE window
  // row and get their attic from the gable/dormer windows - the identical
  // double rows that read as barracks (s3/s4/s5) are gone. Only the villa
  // type builds its second storey into a taller eave.
  let storeys = t.storeys || Math.max(1, Math.round((eaveY - floorY) / (2.7 * S)));
  if (t.storeys === 2) eaveY = Math.max(eaveY, floorY + 5.15 * S);
  const ridgeY = eaveY + rise;
  bag.groundY = groundY;
  const theta = Math.atan2(-st, ct);
  // local home frame (u -> x, v -> z) into world:
  const M = new THREE.Matrix4().makeRotationY(theta).setPosition(cx, 0, cz);
  const ovU = 0.2 * S, ovV = 0.26 * S;
  const doorSide = {};
  let doorPlaced = false;

  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const a = r.u1 - r.u0, bb = r.v1 - r.v0;
    if (a < 0.8 || bb < 0.8) continue;
    const P = new THREE.Matrix4().makeTranslation((r.u0 + r.u1) / 2, 0, (r.v0 + r.v1) / 2).premultiply(M);
    const Hx = a / 2, Hz = bb / 2;
    const isMain = i === main;
    const mono = t.roof === 'mono';
    // WINGS: a non-main rectangle that buries into a brother gets a low
    // lean-to into the main volume instead of its own big plate (plates
    // crossing plates creased the decks in s2/s4 and opened the dark wedge
    // slots of s1). Toward the main the high edge stops 14 cm under the
    // main eave so it can never poke through the main slope; toward another
    // wing the plate just runs 15 cm past its own low eave.
    const ridgeOnX = !((buried[i].u0 || buried[i].u1) && a >= bb);
    const ovLen = (kk) => buried[i].ov[kk].reduce((t0, q) => t0 + q[1] - q[0], 0);
    let shedAxis = null, shedSgn = 1, wingLow = 0, shedTopY = 0;
    if (!isMain && !mono) {
      const lens = { u0: ovLen('u0'), u1: ovLen('u1'), v0: ovLen('v0'), v1: ovLen('v1') };
      if (lens.u0 + lens.u1 + lens.v0 + lens.v1 > 0.25) {
        shedTopY = eaveY - 0.14 * S;
        wingLow = Math.min(floorY + clamp((eaveY - floorY) * 0.55, 2.3 * S, 4.3 * S),
          shedTopY - 0.3 * S);
        const best = ['u0', 'u1', 'v0', 'v1'].sort((p, q) => lens[q] - lens[p])[0];
        shedAxis = best[0] === 'u' ? 'x' : 'z';
        shedSgn = best[1] === '1' ? 1 : -1;
        if (buried[i].nb[best] !== main) shedTopY = wingLow + 0.15 * S;
      }
    }
    const shed = shedAxis !== null;
    const eaveW = eaveY;
    const riseP = shed ? 0 : partRise(crossOf(i));
    const ridgeW = eaveW + riseP;
    const cornice = !shed && t.roof === 'mansard' ? eaveW + 0.4 * riseP : eaveW;
    // jointed faces keep their wall over exactly the spans no brother covers
    // (the whole-face skip is what left the blank courtyard panel of s2 and
    // the missing wing walls of v2 note 3)
    const faceSpans = (key) => {
      const half = key[0] === 'u' ? bb / 2 : a / 2;
      const c = key[0] === 'u' ? (r.v0 + r.v1) / 2 : (r.u0 + r.u1) / 2;
      return spansFree(-half, half, buried[i].ov[key].map(q => [q[0] - c, q[1] - c]));
    };
    const wallTopOf = (s, o) => {
      if (mono) {
        if (s.axis === 'x') return eaveW - 0.15 * riseP + riseP * o / (2 * Math.max(Hz, 1e-3));
        return s.key === 'v1' ? eaveW + 0.35 * riseP : eaveW - 0.65 * riseP;
      }
      if (!shed) return cornice;
      if (shedAxis === 'x') {
        if (s.axis === 'x') return wingLow;
        return (wingLow + shedTopY) / 2 + shedSgn * (shedTopY - wingLow) / 2 * (o / Math.max(Hx, 1e-3));
      }
      if (s.axis === 'z') return wingLow;
      return (wingLow + shedTopY) / 2 + shedSgn * (shedTopY - wingLow) / 2 * (o / Math.max(Hz, 1e-3));
    };

    // plain stone plinth, a little proud of the wall
    box(bag, 'stone', -Hx - 0.05 * S, groundY - 0.35, -Hz - 0.05 * S, Hx + 0.05 * S, floorY, Hz + 0.05 * S, P, 1.02);

    // walls: per exposed span of every face, flat or trapezoid top
    const sides = [
      { key: 'u0', axis: 'x', wv: -Hx, dir: -1 },
      { key: 'u1', axis: 'x', wv: Hx, dir: 1 },
      { key: 'v0', axis: 'z', wv: -Hz, dir: -1 },
      { key: 'v1', axis: 'z', wv: Hz, dir: 1 },
    ];
    for (const s of sides) {
      const spans = faceSpans(s.key);
      if (!spans.length) continue;
      for (const [p, q] of spans) {
        const tp = wallTopOf(s, p), tq = wallTopOf(s, q);
        if (s.axis === 'z') bag.quad('wall', [p, floorY, s.wv], [q, floorY, s.wv], [q, tq, s.wv], [p, tp, s.wv], P, 1);
        else bag.quad('wall', [s.wv, floorY, p], [s.wv, floorY, q], [s.wv, tq, q], [s.wv, tp, p], P, 1);
      }
      // corner boards only at truly exposed corners (no sticks on joints)
      const bw = 0.09 * S;
      const lo0 = s.axis === 'z' ? -Hx : -Hz;
      if (Math.abs(spans[0][0] - lo0) < 0.02) {
        const yb = wallTopOf(s, lo0);
        if (s.axis === 'z') box(bag, 'trim', lo0 - bw / 2, floorY, s.wv - bw / 2, lo0 + bw / 2, yb, s.wv + bw / 2, P, 1.05);
        else box(bag, 'trim', s.wv - bw / 2, floorY, lo0 - bw / 2, s.wv + bw / 2, yb, lo0 + bw / 2, P, 1.05);
      }
      if (Math.abs(spans[spans.length - 1][1] + lo0) < 0.02) {
        const yb = wallTopOf(s, -lo0);
        if (s.axis === 'z') box(bag, 'trim', -lo0 - bw / 2, floorY, s.wv - bw / 2, -lo0 + bw / 2, yb, s.wv + bw / 2, P, 1.05);
        else box(bag, 'trim', s.wv - bw / 2, floorY, -lo0 - bw / 2, s.wv + bw / 2, yb, -lo0 + bw / 2, P, 1.05);
      }
    }

    if (!t.boat && !doorPlaced && (isMain || i === altRect)) {
      const fs = frontSide(buried[i], a, bb);
      const s = sides.find(q => q.key === fs);
      const dSp = s ? faceSpans(s.key) : [];
      if (s && dSp.some(q => q[0] < -0.9 * S && q[1] > 0.9 * S)) {
        const dw = Math.min(1.0 * S, 1.15), dh = Math.min(2.1, wallTopOf(s, 0) - floorY - 0.12);
        addDoor(bag, s.axis, s.wv, s.dir, 0, floorY, dw, dh, P, 0.86, false);
        doorSide.rect = i; doorSide.key = s.key; doorSide.axis = s.axis; doorSide.wv = s.wv; doorSide.dir = s.dir;
        doorPlaced = true;
        // steps under the door ONLY, never more than 5
        const phH = floorY - groundY;
        if (phH > 0.06) {
          const n = clamp(Math.ceil(phH / (0.15 * S)), 1, 5);
          for (let q = 0; q < n; q++) {
            const z0 = 0.03 + q * 0.26 * S, z1 = z0 + 0.3 * S;
            const y0 = groundY - 0.1 + (q / n) * phH, y1 = floorY;
            const w = 0.6 * S + q * 0.12 * S;
            if (s.axis === 'z') {
              const za = s.dir > 0 ? s.wv + z0 : s.wv - z1;
              box(bag, 'stone', -w / 2, y0, za, w / 2, y1, za + (z1 - z0), P, 0.93);
            } else {
              const xa = s.dir > 0 ? s.wv + z0 : s.wv - z1;
              box(bag, 'stone', xa, y0, -w / 2, xa + (z1 - z0), y1, w / 2, P, 0.93);
            }
          }
        }
      }
    }

    // windows on every exposed span: the TASK rule forces them above 2.5 m,
    // but a narrow wall left bare reads as a hole (the s2 recess panel), so
    // anything >= 1.7 m gets one when it fits under the local roof top
    for (const s of sides) {
      const rowMax = shed || mono ? 1 : storeys;
      const winW = Math.min(0.95 * S, 1.05), winH = Math.min(1.25 * S, 1.4);
      const isDoorWall = doorPlaced && doorSide.rect === i && doorSide.key === s.key;
      for (const [p0, q0] of faceSpans(s.key)) {
        if (q0 - p0 < 1.7) continue;
        for (let row = 0; row < rowMax; row++) {
          const wtMid = wallTopOf(s, (p0 + q0) / 2);
          const sill = floorY + ((wtMid - floorY) / rowMax) * row + 0.85 * S;
          let runs = [[p0, q0]];
          if (isDoorWall && row === 0) {
            const dw = 1.0 * S;
            runs = [[p0, -dw / 2 - 0.3 * S], [dw / 2 + 0.3 * S, q0]].filter(r2 => r2[1] - r2[0] > winW + 0.6);
          }
          for (const [r0, r1] of runs) {
            const span = r1 - r0;
            if (span < winW + 0.6) continue;
            const n = clamp(Math.round(span / (winW + 1.3)), 1, Math.max(1, Math.floor(span / (winW + 0.9))));
            for (let q = 0; q < n; q++) {
              const o = r0 + ((q + 0.5) / n) * span;
              const wh = row === 0 ? winH : winH * 0.82;
              if (sill + wh > wallTopOf(s, o) - 0.14) continue;
              addWindow(bag, s.axis, s.wv, s.dir, o, sill, winW, wh, P, 1);
            }
          }
        }
      }
    }

    // roofs: mono whole-house; lean-to for wings (toward a wing brother a
    // near-flat run-on plate); the main part keeps its full house roof with
    // full overhang - the plate over the wing's high edge IS the joint cover.
    const ovIn = [0, 0, 0, 0];
    if (mono) {
      monoRoof(bag, a, bb, eaveW, riseP, P, ovIn, ovU, ovV);
    } else if (shed) {
      shedRoof(bag, a, bb, shedAxis, shedSgn, wingLow, shedTopY, P, ovU, ovV, S);
    } else {
      roofForPart(bag, t.roof, a, bb, eaveW, ridgeW, P, ovU, ovV, ovIn, ridgeOnX);
      const gableStyle = t.roof === 'gable' || t.roof === 'gableLow' || t.roof === 'halfhip';
      if (gableStyle) {
        if (ridgeOnX) {
          if (!buried[i].u0) gableEnd(bag, -1, t.roof, a, bb, eaveW, ridgeW, ovU, ovV, P);
          if (!buried[i].u1) gableEnd(bag, 1, t.roof, a, bb, eaveW, ridgeW, ovU, ovV, P);
        } else {
          const R = new THREE.Matrix4().makeRotationY(Math.PI / 2);
          const PS = new THREE.Matrix4().multiplyMatrices(P, R);
          if (!buried[i].v1) gableEnd(bag, -1, t.roof, bb, a, eaveW, ridgeW, ovV, ovU, PS);
          if (!buried[i].v0) gableEnd(bag, 1, t.roof, bb, a, eaveW, ridgeW, ovV, ovU, PS);
        }
      }
      fascia(bag, t.roof, a, bb, eaveW, ridgeW, P, ovU, ovV, buried[i], ridgeOnX);
    }

    // small window in a gable end under the eave when that wall is > 2.5 m
    if (!shed && (t.roof === 'gable' || t.roof === 'halfhip') && floorY + 2.2 * S > cornice - 0.14 * S) {
      const ends = ridgeOnX ? [sides[0], sides[1]] : [sides[2], sides[3]];
      const eL = ridgeOnX ? bb : a;
      if (eL > 2.5) for (const s of ends) {
        if (!faceSpans(s.key).some(q => q[0] < -0.5 && q[1] > 0.5)) continue;
        const sill = floorY + 0.95 * S, winH = Math.min(1.0 * S, 1.15);
        if (sill + winH > cornice - 0.2 * S) continue;
        addWindow(bag, s.axis, s.wv, s.dir, 0, sill, Math.min(0.7 * S, 0.85), winH, P, 1);
      }
    }
  }


  // ---------- features on the main part ----------
  const R0 = rects[main];
  const aM = R0.u1 - R0.u0, bM = R0.v1 - R0.v0;
  const PM = new THREE.Matrix4().makeTranslation((R0.u0 + R0.u1) / 2, 0, (R0.v0 + R0.v1) / 2).premultiply(M);
  const ridgeMainX = !((buried[main].u0 || buried[main].u1) && aM >= bM);
  const corniceM = t.roof === 'mansard' ? eaveY + 0.4 * (ridgeY - eaveY) : eaveY;
  const frontKey = frontSide(buried[main], aM, bM);
  const frontOnZ = frontKey === 'v0' || frontKey === 'v1';
  const fDir = frontKey === 'v1' ? 1 : frontKey === 'v0' ? -1 : frontKey === 'u1' ? 1 : -1;
  const fZ = frontKey === 'v1' ? bM / 2 : frontKey === 'v0' ? -bM / 2 : 0;

  // dormers on the front long slope
  if (t.dormers && t.roof === 'gable') {
    const nD = Math.min(t.dormers, 2);
    for (let d = 0; d < nD; d++) {
      const off = nD === 1 ? 0 : (d ? 1 : -1) * aM * 0.26;
      addDormer(bag, off, ridgeMainX, fDir, bM, aM, eaveY, ridgeY, rise, PM, S);
    }
  }

  // glazed veranda
  if (t.veranda) {
    if (frontOnZ) addVeranda(bag, 'z', fZ, fDir, aM * 0.85, floorY, groundY, Math.min(corniceM - 0.25 * S, eaveY), S, PM);
    if (t.veranda === 'corner') {
      const ek = ridgeMainX ? (rnd() > 0.5 ? 'u1' : 'u0') : (rnd() > 0.5 ? 'v1' : 'v0');
      const eDir = ek === 'u1' || ek === 'v1' ? 1 : -1;
      if ((ek === 'u1' || ek === 'u0') && !buried[main][ek]) {
        addVeranda(bag, 'x', eDir * aM / 2, eDir, bM * 0.7, floorY, groundY, Math.min(corniceM - 0.25 * S, eaveY), S, PM);
      } else if ((ek === 'v1' || ek === 'v0') && frontOnZ && !buried[main][ek]) {
        addVeranda(bag, 'z', eDir * bM / 2, eDir, aM * 0.7, floorY, groundY, Math.min(corniceM - 0.4 * S, eaveY), S, PM);
      }
    }
  }

  // balcony above the door
  if (t.balcony && doorPlaced && !t.boat && doorSide.rect === main) {
    const by = floorY + Math.max(2.3 * S, (corniceM - floorY) * 0.5);
    if (by + 0.6 * S < corniceM) addBalcony(bag, doorSide.axis, doorSide.wv, doorSide.dir, by, PM, S);
  }

  // outside stair with loft door on a gable end
  if (t.stair) {
    const [k1, k2] = ridgeMainX ? ['u1', 'u0'] : ['v1', 'v0'];
    const useKey = !buried[main][k1] ? k1 : !buried[main][k2] ? k2 : null;
    if (useKey) {
      const axis = useKey[0] === 'u' ? 'x' : 'z';
      const sgn = useKey === 'u1' || useKey === 'v1' ? 1 : -1;
      addOutsideStair(bag, axis, sgn, aM, bM, floorY, eaveY, groundY, PM, S);
    }
  }

  // awning strip over the long window row
  if (t.awning && frontOnZ) {
    const aw = aM * 0.86, ay = floorY + 0.95 * S + Math.min(1.25 * S, 1.4) + 0.16;
    box(bag, 'trim', -aw / 2, ay, fZ + fDir * 0.06, aw / 2, ay + 0.07, fZ + fDir * 0.55, PM, 1.04);
    for (const s of [-1, 1]) box(bag, 'trim', s * aw / 2 - 0.02, ay - 0.05, fZ + fDir * 0.45, s * aw / 2 + 0.02, ay - 0.05 + 0.5 * S, fZ + fDir * 0.55, PM, 1.04);
  }

  // boathouse: double doors + ramp down
  if (t.boat) {
    const fs = frontSide(buried[main], aM, bM);
    const ax = fs === 'v1' || fs === 'v0' ? 'z' : 'x';
    const wv = fs === 'v1' ? bM / 2 : fs === 'v0' ? -bM / 2 : fs === 'u1' ? aM / 2 : -aM / 2;
    const dir = fs === 'v1' || fs === 'u1' ? 1 : -1;
    const dw = Math.min(1.9 * S, (ax === 'z' ? aM : bM) * 0.55);
    const dh = Math.min(2.0 * S, eaveY - floorY - 0.06);
    addDoor(bag, ax, wv, dir, 0, floorY, dw, dh, PM, 0.84, true);
    const rl = 2.4 * S;
    const rz = wv + dir * (0.05 + rl / 2);
    const mRamp = ax === 'z'
      ? new THREE.Matrix4().multiplyMatrices(PM,
        new THREE.Matrix4().makeTranslation(0, floorY - rl / 2 * Math.sin(0.2) - 0.06, rz)
          .multiply(new THREE.Matrix4().makeRotationX(dir * 0.2)))
      : new THREE.Matrix4().multiplyMatrices(PM,
        new THREE.Matrix4().makeRotationY(Math.PI / 2)
          .multiply(new THREE.Matrix4().makeTranslation(0, floorY - rl / 2 * Math.sin(0.2) - 0.06, wv + dir * (0.05 + rl / 2))
            .multiply(new THREE.Matrix4().makeRotationX(0.2))));
    boxC(bag, 'stone', 0, 0, 0, dw + 0.25 * S, 0.1, rl, mRamp, 0.9);
    boxC(bag, 'stone', 0, -0.16, 0, dw + 0.18 * S, 0.26, rl * 0.9, mRamp, 0.85);
  }

  // stepped gable boards on the grand house
  if (t.stepped) {
    if (ridgeMainX) {
      for (const s of [-1, 1]) stepped(bag, 'x', s * aM / 2, bM, eaveY, ridgeY, PM, S);
    } else {
      for (const s of [-1, 1]) stepped(bag, 'z', s * bM / 2, aM, eaveY, ridgeY, PM, S);
    }
  }

  // gable ornament: crossed boards in the gable field
  if (t.ornament && t.roof === 'gable') {
    for (const s of [-1, 1]) {
      for (const rr of [0.7, -0.7]) {
        const T = ridgeMainX
          ? new THREE.Matrix4().makeTranslation(s * (aM / 2 + 0.06), eaveY + rise * 0.45, 0)
            .multiply(new THREE.Matrix4().makeRotationX(rr))
          : new THREE.Matrix4().makeTranslation(0, eaveY + rise * 0.45, s * (bM / 2 + 0.06))
            .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))
            .multiply(new THREE.Matrix4().makeRotationX(rr));
        const mX = new THREE.Matrix4().multiplyMatrices(PM, T);
        boxC(bag, 'trim', 0, 0, 0, 0.05, rise * 0.55, 0.08, mX, 1.1);
      }
    }
  }

  // chimney
  if (t.chimney) {
    const along = t.dormers ? 0 : ridgeMainX ? aM * 0.27 : bM * 0.27;
    const cxl = ridgeMainX ? along : 0;
    const czl = ridgeMainX ? 0 : along;
    const top = ridgeY + 0.85 * S;
    const chH = top - (ridgeY - 0.7 * S);
    boxC(bag, 'stone', cxl, ridgeY - 0.7 * S + chH / 2, czl, 0.4 * S, chH, 0.46 * S, PM, 0.87);
    boxC(bag, 'stone', cxl, top + 0.05, czl, 0.5 * S, 0.09, 0.56 * S, PM, 0.95);
  }

  const parts = bag.parts();
  return {
    parts, kind, type: t.id, tris: Math.round(bag.tris), theta,
    center: [cx, cz], floorY, groundY,
    bounds: { min: bag.min.slice(), max: bag.max.slice() },
  };
}

// front side of a part: prefer a long wall, skip buried ones
function frontSide(bur, a, b) {
  const order = b >= a ? ['u0', 'u1', 'v0', 'v1'] : ['v0', 'v1', 'u0', 'u1'];
  for (const s of order) if (!bur[s]) return s;
  return 'v1';
}

function stepped(bag, axis, wv, span, eaveY, ridgeY, P, S) {
  let y = eaveY + 0.05, hw = span / 2 - 0.2;
  for (let q = 0; q < 3; q++) {
    if (axis === 'x') box(bag, 'trim', wv - 0.03, y, -hw, wv + 0.03, y + 0.3 * S, hw, P, 1.07);
    else box(bag, 'trim', -hw, y, wv - 0.03, hw, y + 0.3 * S, wv + 0.03, P, 1.07);
    y += 0.31 * S; hw *= 0.66;
  }
  const py = Math.min(y + ridgeY * 0.06, ridgeY);
  if (axis === 'x') bag.tri('trim', [wv, y, -hw], [wv, y, hw], [wv, py, 0], P, 1.07);
  else bag.tri('trim', [-hw, y, wv], [hw, y, wv], [0, py, wv], P, 1.07);
}

// a closed small gabled dormer standing on the front slope (director rule:
// at most ~1.8 m wide, ridge horizontal running up INTO the roof, no open
// wedge, no cheek fins): a box with a level top, a windowed gable face, and
// two roof planes whose shared ridge is horizontal and sinks into the main
// roof where the roof surface reaches the ridge height.
function addDormer(bag, xu, ridgeOnX, fDir, bMain, aMain, eaveY, ridgeY, rise, P, S) {
  // work in the frame where the ridge runs along x and the slope faces +/- z;
  // if the main ridge runs along v, rotate through 90 degrees first
  const R = ridgeOnX ? null : new THREE.Matrix4().makeRotationY(Math.PI / 2);
  const m = R ? new THREE.Matrix4().multiplyMatrices(P, R) : P;
  const B = (ridgeOnX ? bMain : aMain) / 2 + 0.26 * S;
  const zf = 0.72 * B;                         // face near the eave
  const yy = (z) => ridgeY - rise * Math.abs(z) / B;   // main roof surface height
  const d = fDir;
  const wd = Math.min(1.8, 1.5 * S, (ridgeOnX ? aMain : bMain) * 0.25);
  const dh = 0.7 * S;                          // wall above the roof at the face
  const g = 0.3 * S;                           // gable above the level box top
  const top = yy(zf) + dh, yR = top + g;       // horizontal dormer ridge
  const zfA = d * zf, zfE = d * (zf + 0.14 * S);
  const zWA = Math.max(0.3 * B, zf - dh * B / Math.max(rise, 0.2) - 0.02, zf - 1.25 * S);
  const zRB = Math.max(0.2 * B, Math.min(zWA - 0.15, zf - (dh + g) * B / Math.max(rise, 0.2)));
  const zE = d * zWA, zRE = d * zRB, we = wd / 2 + 0.04 * S;
  // emit a quad / slab with the winding that faces its outward normal
  const face = (key, p0, p1, p2, p3, nx, ny, nz, tint) => {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const dot = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
    if (dot >= 0) bag.quad(key, p0, p1, p2, p3, m, tint);
    else bag.quad(key, p3, p2, p1, p0, m, tint);
  };
  const slabO = (poly, nx, nz) => {
    const ux = poly[1][0] - poly[0][0], uy = poly[1][1] - poly[0][1], uz = poly[1][2] - poly[0][2];
    const vx = poly[2][0] - poly[0][0], vy = poly[2][1] - poly[0][1], vz = poly[2][2] - poly[0][2];
    const dot = (uy * vz - uz * vy) * nx + (ux * vy - uy * vx) * nz;
    slab(bag, 'roof', dot >= 0 ? poly : poly.slice().reverse(), 0.05, m, 1);
  };
  // front wall + gable over it (facing the eave)
  face('wall', [xu - wd / 2, yy(zf) - 0.06, zfA], [xu + wd / 2, yy(zf) - 0.06, zfA],
    [xu + wd / 2, top, zfA], [xu - wd / 2, top, zfA], 0, 0, d, 1);
  if (d > 0) bag.tri('wall', [xu - wd / 2, top, zfA], [xu + wd / 2, top, zfA], [xu, yR, zfA], m, 0.99);
  else bag.tri('wall', [xu, yR, zfA], [xu + wd / 2, top, zfA], [xu - wd / 2, top, zfA], m, 0.99);
  // side walls: level top, bottom on the main roof, ending where the main
  // roof surface reaches the box top - no fins over the dormer roof
  for (const sx of [-1, 1]) {
    const x = xu + sx * wd / 2;
    face('wall', [x, yy(zf) - 0.06, zfA], [x, yy(zWA) - 0.06, zE], [x, top, zE], [x, top, zfA], sx, 0, 0, 0.99);
  }
  const gy = yy(zf) + 0.12 * S;
  if (gy + 0.5 * S < top - 0.05) addWindow(bag, 'z', zfA, d, xu, gy, 0.55 * S, 0.5 * S, m, 1);
  // the dormer roof: eaves along the wall tops up to the horizontal ridge
  for (const sx of [-1, 1]) {
    const xe = xu + sx * we;
    slabO([[xe, top + 0.04, zfE], [xe, top + 0.04, zRE], [xu, yR, zRE], [xu, yR, zfE]], sx, 0.7);
  }
}

// glazed veranda: posts, glass with mullions, shallow lean-to plate
function addVeranda(bag, axis, wv, dir, span, floorY, groundY, roofTop, S, P) {
  const dv = Math.min(1.4 * S, 2.2);
  const vw = span;
  const roofY = Math.min(roofTop, floorY + 2.7 * S);
  const gz = wv + dir * (dv - 0.03);
  const along = (t) => (axis === 'z' ? [t, 0] : [0, t]);
  // floor slab on a solid stone base down to the ground: from the lane it
  // must read as a plinth, not as a floating white lid (s5 "blue-lid box")
  if (axis === 'z') box(bag, 'stone', -vw / 2, groundY - 0.35, wv + dir * 0.02, vw / 2, floorY - 0.02, wv + dir * dv, P, 0.92);
  else box(bag, 'stone', wv + dir * 0.02, groundY - 0.35, -vw / 2, wv + dir * dv, floorY - 0.02, vw / 2, P, 0.92);
  const nP = clamp(Math.round(vw / 1.7), 1, 5);
  for (let p = 0; p <= nP; p++) {
    const o = -vw / 2 + (p / nP) * vw;
    if (axis === 'z') box(bag, 'trim', o - 0.06, floorY, wv + dir * (dv - 0.06), o + 0.06, roofY + 0.04, wv + dir * dv, P, 1.05);
    else box(bag, 'trim', wv + dir * (dv - 0.06), floorY, o - 0.06, wv + dir * dv, roofY + 0.04, o + 0.06, P, 1.05);
  }
  // glass + mullions + rails
  if (axis === 'z') {
    bag.quad('glass', [-vw / 2, floorY + 0.12 * S, gz], [vw / 2, floorY + 0.12 * S, gz], [vw / 2, roofY - 0.12, gz], [-vw / 2, roofY - 0.12, gz], P, 1);
    const nM = clamp(Math.floor(vw / 0.85), 2, 8);
    for (let p = 0; p <= nM; p++) {
      const o = -vw / 2 + (p / nM) * vw;
      box(bag, 'trim', o - 0.025, floorY + 0.1 * S, gz - 0.03, o + 0.025, roofY - 0.08, gz + 0.03, P, 1.08);
    }
    box(bag, 'trim', -vw / 2, roofY - 0.18, gz - 0.05, vw / 2, roofY - 0.08, gz + 0.04, P, 1.08);
    box(bag, 'trim', -vw / 2, floorY + 0.05 * S, gz - 0.05, vw / 2, floorY + 0.14 * S, gz + 0.04, P, 1.08);
    // plate: one thin solid box, bright on every side (a slab's tinted
    // underside read as a black lid floating over the lane hedge - s5);
    // its inner end starts 4 cm inside the wall so no slit shows
    const dv2 = dv + 0.26, pa = Math.atan2(0.2, dv2);
    const mPl = new THREE.Matrix4().multiplyMatrices(P,
      new THREE.Matrix4().makeTranslation(0, roofY - 0.08, wv + dir * (dv2 / 2 - 0.04))
        .multiply(new THREE.Matrix4().makeRotationX(dir * pa)));
    boxC(bag, 'roof', 0, 0, 0, vw + 0.24, 0.16, Math.hypot(dv2, 0.2), mPl, 1.02);
    // light gutter fascia on the outer edge
    box(bag, 'trim', -vw / 2 - 0.12, roofY - 0.3, wv + dir * (dv + 0.16), vw / 2 + 0.12, roofY + 0.02, wv + dir * (dv2 + 0.04), P, 1.05);
  } else {
    bag.quad('glass', [gz, floorY + 0.12 * S, -vw / 2], [gz, floorY + 0.12 * S, vw / 2], [gz, roofY - 0.12, vw / 2], [gz, roofY - 0.12, -vw / 2], P, 1);
    const nM = clamp(Math.floor(vw / 0.85), 2, 8);
    for (let p = 0; p <= nM; p++) {
      const o = -vw / 2 + (p / nM) * vw;
      box(bag, 'trim', gz - 0.03, floorY + 0.1 * S, o - 0.025, gz + 0.03, roofY - 0.08, o + 0.025, P, 1.08);
    }
    box(bag, 'trim', gz - 0.05, roofY - 0.18, -vw / 2, gz + 0.04, roofY - 0.08, vw / 2, P, 1.08);
    box(bag, 'trim', gz - 0.05, floorY + 0.05 * S, -vw / 2, gz + 0.04, floorY + 0.14 * S, vw / 2, P, 1.08);
    // plate: solid light box, inner end inside the wall (see above)
    const dv3 = dv + 0.26, pb = Math.atan2(0.2, dv3);
    const mPx = new THREE.Matrix4().multiplyMatrices(P,
      new THREE.Matrix4().makeTranslation(wv + dir * (dv3 / 2 - 0.04), roofY - 0.08, 0)
        .multiply(new THREE.Matrix4().makeRotationZ(-dir * pb)));
    boxC(bag, 'roof', 0, 0, 0, Math.hypot(dv3, 0.2), 0.16, vw + 0.24, mPx, 1.02);
    box(bag, 'trim', wv + dir * (dv + 0.16), roofY - 0.3, -vw / 2 - 0.12, wv + dir * (dv3 + 0.04), roofY + 0.02, vw / 2 + 0.12, P, 1.05);
  }
}

function addBalcony(bag, axis, wv, dir, by, P, S) {
  const bw = 2.1 * S, bd = 1.1 * S;
  const zF = wv + dir * bd;
  if (axis === 'z') {
    box(bag, 'trim', -bw / 2, by, wv + dir * 0.02, bw / 2, by + 0.08, zF, P, 1.02);
    for (const s of [-1, 1]) box(bag, 'trim', s * bw / 2 - 0.04, by - 0.45, zF - dir * 0.08, s * bw / 2 + 0.04, by, zF, P, 1.02);
    for (const yy of [by + 0.5, by + 0.26]) box(bag, 'trim', -bw / 2, yy, zF - 0.04, bw / 2, yy + 0.05, zF + 0.02, P, 1.08);
    for (const s of [-1, 1]) box(bag, 'trim', s * bw / 2 - 0.03, by, zF - 0.04, s * bw / 2 + 0.03, by + 0.55, zF, P, 1.08);
    for (let q = 0; q < 5; q++) {
      const x = -bw / 2 + 0.12 + (q / 4) * (bw - 0.24);
      box(bag, 'trim', x - 0.02, by, zF - 0.04, x + 0.02, by + 0.5, zF - 0.01, P, 1.1);
    }
  } else {
    const xF = wv + dir * bd;
    box(bag, 'trim', wv + dir * 0.02, by, -bw / 2, xF, by + 0.08, bw / 2, P, 1.02);
    for (const s of [-1, 1]) box(bag, 'trim', xF, by - 0.45, s * bw / 2 - 0.04, xF - dir * 0.08, by, s * bw / 2 + 0.04, P, 1.02);
    for (const yy of [by + 0.5, by + 0.26]) box(bag, 'trim', xF - 0.04, yy, -bw / 2, xF + 0.02, yy + 0.05, bw / 2, P, 1.08);
    for (let q = 0; q < 5; q++) {
      const z = -bw / 2 + 0.12 + (q / 4) * (bw - 0.24);
      box(bag, 'trim', xF - 0.04, by, z - 0.02, xF - 0.01, by + 0.5, z + 0.02, P, 1.1);
    }
  }
}

// outside stair with loft door: treads step out from the gable end
function addOutsideStair(bag, axis, sgn, aM, bM, floorY, eaveY, groundY, P, S) {
  // build in the frame where the stair wall is local +x; rotate the matrix
  // about Y for the v-side ends
  const m = axis === 'z'
    ? new THREE.Matrix4().multiplyMatrices(P, new THREE.Matrix4().makeRotationY(-sgn * Math.PI / 2))
    : P;
  const aW = axis === 'z' ? bM : aM;               // across the stair wall
  const bW = axis === 'z' ? aM : bM;               // tread span direction
  const x = aW / 2;
  const landY = floorY + (eaveY - floorY) * 0.55;
  if (eaveY - landY < 1.7 * S) return;
  const wid = 0.9 * S;
  const z0 = bW * 0.18;
  const run = 2.8 * S;
  const nT = 5;                                    // five treads, then the landing
  addDoor(bag, 'x', x, 1, z0, landY, 0.8 * S, Math.min(1.9 * S, eaveY - landY - 0.12), m, 0.88, false);
  box(bag, 'trim', x, landY - 0.06, z0 - wid / 2, x + 0.85 * S, landY + 0.02, z0 + wid / 2, m, 1.02);
  for (let q = 0; q < nT; q++) {
    const yq = landY - (q + 1) * (landY - groundY) / (nT + 1);
    const zq = z0 + wid / 2 + 0.05 + (q + 1) * (run - 0.85 * S) / nT;
    box(bag, 'trim', x, yq - 0.05, zq - 0.13, x + 0.75 * S, yq + 0.03, zq + 0.13, m, 1.02);
  }
  // hand rail down the outer side
  const xh = x + 0.72 * S;
  for (let q = 0; q <= 3; q++) {
    const tq = q / 3;
    const yq = groundY + 0.02 + tq * (landY - groundY - 0.02);
    const zq = z0 + wid / 2 + 0.1 + tq * (run - 0.9 * S) * 0.92;
    box(bag, 'trim', xh - 0.025, yq, zq - 0.025, xh + 0.025, yq + 0.9 * S, zq + 0.025, m, 1.05);
  }
  const zL = (run - 0.9 * S) * 0.95;
  const mR = new THREE.Matrix4().multiplyMatrices(m,
    new THREE.Matrix4().makeTranslation(xh, (groundY + 0.02 + landY) / 2 + 0.85 * S, z0 + wid / 2 + 0.5 + zL * 0.46)
      .multiply(new THREE.Matrix4().makeRotationX(Math.atan2(landY - groundY, zL))));
  boxC(bag, 'trim', 0, 0, 0, 0.05, 0.05, Math.hypot(zL, landY - groundY), mR, 1.08);
}

// --------------------------------------------------------------- fences --
// createFence(points, {type, seed, y, gate, gateWidth}) -> {parts}
// points: [[x,z],...] or [[x,y,z],...] polyline; y(x,z) samples the ground
// when the points carry no height. Types: 'picket', 'plank' (high board
// fence), 'hedge'. A gate (default mid-span) breaks the line; wood fences
// get two closed leaves, the hedge just stops at two capped posts.
export function createFence(points, opts = {}) {
  const type = opts.type || 'picket';
  const seed = opts.seed ?? 7;
  const rnd = mulberry32((Math.imul(seed | 0, 2246822519) >>> 0) + 1);
  const yFn = opts.y || null;

  // normalise points to [x, z, yGiven, hasY]
  const P = points.map(p => p.length >= 3 ? [p[0], p[2], p[1], true] : [p[0], p[1], 0, false]);
  const seg = [];
  let total = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L > 0.01) { seg.push({ a, b, L, s0: total }); total += L; }
  }
  if (!seg.length) throw new Error('fence: degenerate polyline');

  const at = (s) => {
    s = clamp(s, 0, total - 1e-6);
    let q = seg[0];
    for (let i = 0; i < seg.length; i++) { if (s <= seg[i].s0 + seg[i].L) { q = seg[i]; break; } q = seg[i]; }
    const t = clamp((s - q.s0) / q.L, 0, 1);
    const x = q.a[0] + t * (q.b[0] - q.a[0]);
    const z = q.a[1] + t * (q.b[1] - q.a[1]);
    const y = q.a[3] && q.b[3] ? q.a[2] + t * (q.b[2] - q.a[2]) : (yFn ? yFn(x, z) : 0);
    let tx = q.b[0] - q.a[0], tz = q.b[1] - q.a[1];
    const tl = Math.hypot(tx, tz) || 1;
    return { x, z, y, tx: tx / tl, tz: tz / tl, yaw: Math.atan2(-tz / tl, tx / tl) };
  };

  const bag = makeBag();
  bag.groundY = Math.min(...[0, total].map(s => at(s).y));

  let gw = opts.gateWidth || (type === 'hedge' ? 1.7 : 1.45);
  let gs = -1;
  if (opts.gate !== false) {
    let g = opts.gate === undefined ? 0.5 : opts.gate;
    if (g && typeof g === 'object') { gw = g.width || gw; g = g.at; }
    if (g !== false && g !== null && g !== undefined) gs = clamp(g, 0.08, 0.92) * total;
  }
  const inGate = (s) => gs >= 0 && s > gs - gw / 2 + 0.02 && s < gs + gw / 2 - 0.02;
  const gateZone = gs >= 0 ? [gs - gw / 2 - 0.05, gs + gw / 2 + 0.05] : null;

  // upright/plank placed at arc s, standing on the ground, following its height
  const stand = (s, w, h, d, tint, roll, y0, yaw) => {
    const p = at(s);
    bag.groundY = Math.min(bag.groundY, p.y);
    const m = new THREE.Matrix4().makeTranslation(p.x, p.y + (y0 === undefined ? -0.06 : y0) + h / 2, p.z)
      .multiply(new THREE.Matrix4().makeRotationY(p.yaw + (yaw || 0)));
    if (roll) m.multiply(new THREE.Matrix4().makeRotationX(roll));
    boxC(bag, type === 'hedge' ? 'hedge' : 'trim', 0, 0, 0, w, h, d, m, tint);
  };

  if (type === 'hedge') {
    // one clipped hedge: every block is a single soft chamfered prism
    // (8-point rounded cross section), never stacked shelf boxes - the
    // stepped dark slab the director has banned twice. Light clay tint,
    // per-block yaw/width/height jitter so no two faces stay coplanar.
    const prof = [[0.56, -0.12], [0.55, 0.5], [0.44, 0.84], [0.24, 0.99],
    [-0.24, 0.99], [-0.44, 0.84], [-0.55, 0.5], [-0.56, -0.12]];
    for (let s = 0.4; s < total - 0.1; s += 0.72) {
      if (inGate(s)) continue;
      const p = at(s);
      bag.groundY = Math.min(bag.groundY, p.y);
      const hs = 0.92 + 0.14 * rnd(), ws = 0.92 + 0.12 * rnd(), j = (rnd() - 0.5) * 0.16;
      const m = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z)
        .multiply(new THREE.Matrix4().makeRotationY(p.yaw + j));
      const hl = 0.44, n = prof.length, r0 = [], r1 = [];
      for (const pt of prof) {
        r0.push([pt[0] * ws, pt[1] * hs, -hl]);
        r1.push([pt[0] * ws, pt[1] * hs, hl]);
      }
      const tint = 1.0 + 0.08 * rnd();
      for (let q = 0; q < n; q++) {
        const r = (q + 1) % n;
        bag.quad('hedge', r0[q], r0[r], r1[r], r1[q], m, tint);
      }
      for (let q = 1; q < n - 1; q++) {
        bag.tri('hedge', r1[0], r1[q], r1[q + 1], m, tint * 0.96);
        bag.tri('hedge', r0[0], r0[q + 1], r0[q], m, tint * 0.9);
      }
    }
  } else if (type === 'plank') {
    for (let s = 0.1; s < total + 0.01; s += 0.21) {
      if (inGate(s)) continue;
      stand(s, 0.235, 1.72, 0.05, 0.96 + 0.08 * rnd(), 0);
    }
    // rails on the inner face of each straight run
    for (const q of seg) railsFor(q, at, bag, -0.04, [0.35, 1.05], gateZone);
  } else {
    for (let s = 0.05; s < total + 0.01; s += 0.13) {
      if (inGate(s)) continue;
      const h = 0.98 + 0.1 * Math.abs(Math.sin(s * 0.8 + seed));
      stand(s, 0.085, h, 0.035, 0.95 + 0.1 * rnd(), 0);
    }
    for (const q of seg) railsFor(q, at, bag, 0, [0.32, 0.68], gateZone);
  }

  // posts every ~2.5 m and at every corner
  const posts = [];
  for (let s = 0.2; s < total + 0.01; s += 2.5) posts.push(Math.min(s, total - 0.02));
  for (let i = 1; i < seg.length; i++) posts.push(seg[i].s0);
  const H = type === 'hedge' ? 1.12 : type === 'plank' ? 1.56 : 1.15;
  for (const s of posts) {
    if (type === 'hedge') continue;   // a clipped hedge shows no posts
    if (inGate(s)) continue;
    const p = at(s);
    const m = new THREE.Matrix4().makeTranslation(p.x, p.y - 0.08 + (H + 0.14) / 2, p.z)
      .multiply(new THREE.Matrix4().makeRotationY(p.yaw));
    boxC(bag, 'trim', 0, 0, 0, 0.13, H + 0.14, 0.13, m, 1.04);
  }

  // gate: two posts + closed leaves for wood fences
  if (gs >= 0) {
    for (const s of [gs - gw / 2 - 0.1, gs + gw / 2 + 0.1]) {
      const p = at(clamp(s, 0, total - 0.01));
      const m = new THREE.Matrix4().makeTranslation(p.x, p.y - 0.1 + (H + 0.3) / 2, p.z)
        .multiply(new THREE.Matrix4().makeRotationY(p.yaw));
      boxC(bag, 'trim', 0, 0, 0, 0.17, H + 0.3, 0.17, m, 1.08);
      if (type === 'hedge') {
        // a wooden cap flush ON the post: a floating stone cap read as a
        // bench at eye height (s5)
        const m2 = new THREE.Matrix4().makeTranslation(p.x, p.y - 0.1 + H + 0.3 + 0.035, p.z)
          .multiply(new THREE.Matrix4().makeRotationY(p.yaw));
        boxC(bag, 'trim', 0, 0, 0, 0.24, 0.08, 0.24, m2, 1.02);
      }
    }
    if (type !== 'hedge') {
      const leafW = gw / 2 - 0.12;
      const leafH = type === 'plank' ? 1.62 : 0.94;
      for (const sgn of [-1, 1]) {
        const p = at(gs + sgn * (gw / 2 - 0.1));
        const dir = -sgn;                        // leaf reaches toward mid-span
        const ux = Math.cos(p.yaw), uz = -Math.sin(p.yaw);   // tangent in world
        const leafMid = (frac) => ({
          x: p.x + ux * dir * leafW * frac,
          z: p.z + uz * dir * leafW * frac,
        });
        for (let q = 0; q < 4; q++) {
          const c = leafMid(q / 3);
          const m = new THREE.Matrix4().makeTranslation(c.x, p.y - 0.08 + leafH / 2, c.z)
            .multiply(new THREE.Matrix4().makeRotationY(p.yaw));
          boxC(bag, 'trim', 0, 0, 0, type === 'plank' ? leafW / 3 + 0.02 : 0.085, leafH, 0.04, m, 1.0);
        }
        for (const hy of [0.16, leafH - 0.14]) {
          const c = leafMid(0.5);
          const m = new THREE.Matrix4().makeTranslation(c.x, p.y - 0.08 + hy, c.z)
            .multiply(new THREE.Matrix4().makeRotationY(p.yaw));
          boxC(bag, 'trim', 0, 0, 0, leafW, 0.09, 0.03, m, 1.05);
        }
      }
    }
  }

  return { parts: bag.parts(), type, length: total, tris: Math.round(bag.tris) };
}

// horizontal rails along one straight segment, split around the gate
function railsFor(q, at, bag, inner, heights, gateZone) {
  const nR = Math.max(1, Math.min(4, Math.floor(q.L / 6)));
  for (let part = 0; part < nR; part++) {
    const s0 = q.s0 + (part / nR) * q.L + 0.12;
    const s1 = q.s0 + ((part + 1) / nR) * q.L - 0.12;
    let spans = s1 - s0 > 0.5 ? [[s0, s1]] : [];
    if (gateZone) {
      const [gl, gh] = gateZone;
      spans = spans.flatMap(([a, b]) => b <= gl || a >= gh ? [[a, b]] :
        [].concat(gl - a > 0.5 ? [[a, gl]] : [], b - gh > 0.5 ? [[gh, b]] : []));
    }
    for (const [a, b] of spans) if (b - a > 0.5) railPiece(at(a), at(b), bag, inner, heights);
  }
}
function railPiece(a, b, bag, inner, heights) {
  const yaw = Math.atan2(-(b.z - a.z), b.x - a.x);
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  if (len < 0.4) return;
  const nx = Math.sin(yaw) * inner, nz = Math.cos(yaw) * inner;
  for (const hy of heights) {
    const mx = (a.x + b.x) / 2 + nx, mz = (a.z + b.z) / 2 + nz;
    const my = (a.y + b.y) / 2 + hy;
    const m = new THREE.Matrix4().makeRotationY(yaw).setPosition(mx, my, mz);
    boxC(bag, 'trim', 0, 0, 0, len, 0.09, 0.03, m, 1.02);
  }
}
