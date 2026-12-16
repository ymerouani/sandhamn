// Jetty: Swedish archipelago wooden pier along a world-space path.
// createJetty({path:[[x,z],...], width, deckY, seed, lamp})
//   -> { parts:{key:BufferGeometry}, length, width, deckY, poles:[{x,z,y,h,seed}] }
// Individual planks with per-plank variation, edge boards, stringers and cross
// ties, weathered piles down into the waterline (algae band painted in),
// cast bollards, galvanised ladders, thin mooring poles (vertex-sway via the
// shared wind shader — give meshes of key `pole` a customDepthMaterial patched
// the same way, as trees.js does), and a modern street lamp at the shore end.
// mergeJetties(list) + jettyMaterials() render a whole harbour in five draws.
// Units: metres, +Y up, origin at the water surface (y=0), waterline at y=0.
import * as THREE from 'three';
import {
  rng, C, clamp, vnoise3, paint, M, worldUV, Bag, mergeBags,
  lam, grainTexture, weatherCol, applyWind, swayAttr,
} from './util.js';

// Metres per texture repeat, per material key.
const UVS = { wood: 0.34, dark: 0.3, metal: 1.0, lamp: 1.0, pole: 0.45 };

// ----------------------------------------------------------- materials ----
// One material per key for the WHOLE jetty library: colour lives in vertex
// colours, so mergeJetties output renders with five materials total.
export function jettyMaterials() {
  const pole = lam({ map: grainTexture(60, 21, 0.09) });
  pole.onBeforeCompile = applyWind; // mooring poles breathe in the breeze
  return {
    wood: lam({ map: grainTexture(90, 5, 0.12) }),
    dark: lam({ map: grainTexture(70, 9, 0.16) }),
    metal: lam({}),
    lamp: lam({ emissive: 0x2c2c2c }),
    pole,
  };
}

// ------------------------------------------------------------- helpers ----
function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
function cyl(rT, rB, h, seg = 8) { return new THREE.CylinderGeometry(rT, rB, h, seg); }

function put(bag, key, geo, m4, col) {
  const g = bag.add(key, geo, m4);
  worldUV(g, UVS[key] || 1);
  if (col !== undefined) paint(g, col);
  return g;
}

// Board from p0 to p1, cross-section w x h (boats.js convention).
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

// Polyline frame: segments with start, unit dir, yaw (local +Z = along dir).
function frameOf(path) {
  const segs = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const dx = path[i + 1][0] - path[i][0], dz = path[i + 1][1] - path[i][1];
    const L = Math.hypot(dx, dz);
    if (L < 1e-4) continue;
    segs.push({ x: path[i][0], z: path[i][1], dx: dx / L, dz: dz / L, L, s0: total, th: Math.atan2(dx, dz) });
    total += L;
  }
  return { segs, total };
}
// Point at arc distance s: position, yaw, dir, and right-hand side [x,z].
function at(S, s) {
  s = clamp(s, 0, Math.max(S.total - 1e-4, 0));
  let sg = S.segs[S.segs.length - 1];
  for (const g of S.segs) if (s <= g.s0 + g.L) { sg = g; break; }
  const t = s - sg.s0;
  return { x: sg.x + sg.dx * t, z: sg.z + sg.dz * t, dx: sg.dx, dz: sg.dz, th: sg.th };
}
const edge = (f, w, sgn) => [f.x + f.dz * w * sgn, f.z - f.dx * w * sgn]; // side normal is (dz,-dx)

// ------------------------------------------------------------- palette ----
const PILE_TOP = C(0x767061), PILE_WET = C(0x3a4036);
function pileCol(x, y, z) {
  const t = clamp((0.35 - y) / 0.55, 0, 1);
  const c = PILE_TOP.clone().lerp(PILE_WET, t * t);
  c.multiplyScalar(0.85 + vnoise3(x * 1.7, y * 1.3, z * 1.7) * 0.3);
  return c;
}

// ----------------------------------------------------------- features ----
// Cast-iron bollard with a base plate, on the deck at (x,z).
function bollard(bag, x, z, y, R) {
  const c = 0x303336 * (0.9 + R() * 0.2) | 0;
  put(bag, 'metal', box(0.2, 0.024, 0.2), M({ pos: [x, y + 0.012, z] }), 0x24272a);
  put(bag, 'metal', cyl(0.068, 0.085, 0.26, 8), M({ pos: [x, y + 0.16, z] }), c);
  put(bag, 'metal', new THREE.SphereGeometry(0.085, 8, 5), M({ pos: [x, y + 0.3, z] }), c);
}

// Galvanised swimming ladder hanging off the edge at (x,z), deck edge y.
function ladder(bag, x, z, th, yDeck, R) {
  const c = 0x7d8388 * (0.92 + R() * 0.12) | 0;
  const y0 = -0.6, y1 = yDeck + 0.85, cy = (y0 + y1) / 2, h = y1 - y0;
  const sx = Math.cos(th), sz = -Math.sin(th); // edge-normal offset dir
  for (const s of [-0.24, 0.24]) {
    const px = x + Math.sin(th) * s, pz = z + Math.cos(th) * s;
    put(bag, 'metal', box(0.05, h, 0.05), M({ pos: [px + sx * 0.14, cy, pz + sz * 0.14] }), c);
  }
  for (let y = y0 + 0.25; y < yDeck + 0.55; y += 0.28) {
    put(bag, 'metal', box(0.48, 0.04, 0.045), M({ pos: [x + sx * 0.14, y, z + sz * 0.14], rotY: th }), c);
  }
}

// Modern harbour street lamp at deck edge: slim pole, a short round arm
// reaching OVER the walkway along the jetty (yaw = toward the deck centre),
// and one compact hooded head under the arm tip — dark steel hood
// overhanging a small warm light face, so from the air it is a dot on a
// pole and at 2 m one fixture, never a cream board or a flag.
function lamp(bag, x, z, yDeck, R, yaw = 0) {
  const steel = 0x3d4145 * (0.94 + R() * 0.1) | 0;
  put(bag, 'metal', cyl(0.085, 0.115, 0.09, 8), M({ pos: [x, yDeck + 0.045, z] }), 0x2c2f31);
  put(bag, 'metal', cyl(0.038, 0.052, 2.9, 8), M({ pos: [x, yDeck + 1.55, z] }), steel);
  const ox = Math.sin(yaw), oz = Math.cos(yaw); // the way across the deck
  put(bag, 'metal', cyl(0.028, 0.028, 0.4, 6), M({ pos: [x + ox * 0.2, yDeck + 2.99, z + oz * 0.2], rot: [Math.PI / 2, yaw, 0] }), steel);
  const hx = x + ox * 0.4, hz = z + oz * 0.4;
  put(bag, 'metal', box(0.11, 0.07, 0.2), M({ pos: [hx, yDeck + 2.945, hz], rot: [0.1, 0, 0], rotY: yaw }), steel);
  put(bag, 'lamp', box(0.08, 0.05, 0.15), M({ pos: [hx, yDeck + 2.885, hz], rot: [0.1, 0, 0], rotY: yaw }), 0xffe1ae);
}

// Swaying mooring pole leaning outward; baked aSway (base at the deck).
function mooringPole(bag, x, z, y0, h, rB, lean, az, col, R) {
  const g = put(bag, 'pole', cyl(rB * 0.62, rB, h, 7), null, () => col);
  // lean: tilt toward azimuth az (rad, world). Local Rz tips +Y to -X, so
  // compose Ry(az) with Rz(lean) where Ry(az)*(-X) points along az's target.
  const q = new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(0, 1, 0), az)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), lean));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y0 + h / 2, z), q, new THREE.Vector3(1, 1, 1)));
  worldUV(g, UVS.pole);
  swayAttr(g, h, 0.05, 1.9, y0);
  return { x, z, y: y0 + h, h, seed: (R() * 65536) | 0 };
}

// ----------------------------------------------------------- createJetty ----
export function createJetty(opts = {}) {
  const path = (opts.path && opts.path.length >= 2) ? opts.path : [[0, 0], [0, 12]];
  const W = opts.width ?? 2.4;
  const deckY = opts.deckY ?? 0.38;
  const R = rng((Math.imul(opts.seed | 0, 2654435761) ^ 0x5eed) >>> 0);
  const S = frameOf(path);
  if (!S.segs.length) return { parts: {}, length: 0, width: W, deckY, poles: [] };
  const bag = new Bag();
  const poles = [];

  const woodC = C(opts.wood ?? 0x9a8a71);
  const edgeC = woodC.clone().multiplyScalar(1.08);
  const strCol = woodC.clone().multiplyScalar(0.62);
  const tieCol = woodC.clone().multiplyScalar(0.55);
  const half = W / 2;

  // ---- deck: individual planks across the path, per-plank variation ----
  const pw = 0.24; // nominal plank face width
  for (let s = pw * 0.5; s < S.total; s += pw + (R() - 0.5) * 0.02) {
    const sc = Math.min(s, S.total - pw * 0.5); // last plank sits flush with the head
    const f = at(S, sc);
    const across = W - 0.1 - R() * 0.04;
    const tint = 0.78 + R() * 0.4;
    put(bag, 'wood', box(across, 0.05, pw),
      M({ pos: [f.x, deckY + (R() - 0.5) * 0.014, f.z], rot: [0, 0, (R() - 0.5) * 0.012], rotY: f.th + (R() - 0.5) * 0.02 }),
      (x, y, z) => {
        const c = weatherCol(woodC, strCol, deckY - 0.1, deckY + 0.1, y);
        return c.multiplyScalar(tint * (0.9 + vnoise3(x * 2.3, y, z * 2.3) * 0.22));
      });
    if (sc !== s) break;
  }

  // ---- per-segment structure: stringers + white-ish edge boards ----
  for (const sg of S.segs) {
    const a = [sg.x, 0, sg.z], b = [sg.x + sg.dx * sg.L, 0, sg.z + sg.dz * sg.L];
    for (const sgn of [-1, 1]) {
      const off = (sgn * (half - 0.3));
      const ox = sg.dz * off, oz = -sg.dx * off;
      // twin stringers under the deck
      beam(bag, 'dark', [a[0] + ox, deckY - 0.13, a[2] + oz], [b[0] + ox, deckY - 0.13, b[2] + oz], 0.09, 0.19, strCol);
      // edge board hides plank ends, reads clean from afar
      const e = half - 0.03;
      const ex = sg.dz * e * sgn, ez = -sg.dx * e * sgn;
      beam(bag, 'wood', [a[0] + ex, deckY + 0.025, a[2] + ez], [b[0] + ex, deckY + 0.025, b[2] + ez], 0.07, 0.095, edgeC);
    }
  }

  // ---- piles every ~2.3 m down into the water, cross ties between ----
  const pileOff = half - 0.32, pileY0 = deckY - 0.02, pileY1 = -1.9 - R() * 0.5;
  for (let s = 0.9; s < S.total - 0.3; s += 2.3 + (R() - 0.5) * 0.3) {
    const f = at(S, s);
    const tops = [];
    for (const sgn of [-1, 1]) {
      const [ex, ez] = edge(f, pileOff, sgn);
      const h = pileY0 - pileY1;
      put(bag, 'dark', cyl(0.075, 0.095, h, 8),
        M({ pos: [ex + (R() - 0.5) * 0.05, (pileY0 + pileY1) / 2, ez + (R() - 0.5) * 0.05], rot: [(R() - 0.5) * 0.05, 0, (R() - 0.5) * 0.05] }),
        pileCol);
      tops.push([ex, deckY - 0.3, ez]);
    }
    beam(bag, 'dark', tops[0], tops[1], 0.1, 0.14, tieCol);
  }

  // ---- bollards on both edges ----
  for (let s = 1.5; s < S.total - 0.6; s += 4.8) {
    const f = at(S, s);
    for (const sgn of [-1, 1]) {
      const [ex, ez] = edge(f, half - 0.18, sgn);
      bollard(bag, ex, ez, deckY, R);
    }
  }

  // ---- mooring poles, alternating sides, leaning out ----
  for (let s = 2.6, i = 0; s < S.total - 0.8; s += 4.6, i++) {
    const f = at(S, s);
    const sgn = i % 2 ? 1 : -1;
    const [ex, ez] = edge(f, half + 0.06, sgn);
    const red = R() < 0.35;
    const col = red
      ? C(0x7d3a26).multiplyScalar(0.85 + R() * 0.3)
      : woodC.clone().multiplyScalar(0.72 + R() * 0.3);
    // Ry(az) tips the pole's local -X toward the outward edge normal (dz*sgn, -dx*sgn)
    const ox = f.dz * sgn, oz = -f.dx * sgn;
    poles.push(mooringPole(bag, ex, ez, deckY, 1.02 + R() * 0.15, 0.05,
      0.08 + R() * 0.06, Math.atan2(oz, -ox) + (R() - 0.5) * 0.2, col, R));
  }

  // ---- ladders off the water edge ----
  for (const s of (S.total > 18 ? [S.total * 0.32, S.total * 0.72] : [S.total * 0.72])) {
    const f = at(S, s);
    const [ex, ez] = edge(f, half, 1);
    ladder(bag, ex, ez, f.th, deckY, R);
  }

  // ---- street lamp: shore end, plus one at the outer tip of long jetties.
  // The arm reaches inward, over the walkway — never sideways off the deck.
  if (opts.lamp !== false) {
    const f0 = at(S, Math.min(3.2, S.total * 0.25));
    lamp(bag, f0.x + f0.dz * (half - 0.28), f0.z - f0.dx * (half - 0.28), deckY, R, Math.atan2(-f0.dz, f0.dx));
    if (S.total > 22) {
      const f = at(S, S.total * 0.85);
      lamp(bag, f.x + f.dz * (half - 0.25), f.z - f.dx * (half - 0.25), deckY, R, Math.atan2(-f.dz, f.dx));
    }
  }

  return { parts: bag.merge(), length: S.total, width: W, deckY, poles };
}

// Merge many jetties: list of createJetty results (or bare {key:geometry}).
export function mergeJetties(list) {
  return mergeBags(list.map(j => (j && j.parts ? j.parts : j)));
}
