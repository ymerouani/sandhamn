// Sandhamn Seglarhotell (KSSS clubhouse, 1897) -- one building, from the water to the tower top.
// Group origin = scene (160, 51); x east, z south, y up, base y = 0, real metres (no k).
// Six clay categories -- wall, trim, roof, glass, stone, deck -- one merged mesh each.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const DEG = Math.PI / 180;

export function hotelMaterials() {
  const M = THREE.MeshStandardMaterial;
  return {
    wall:  new M({ color: 0x8e2b22, roughness: 0.88, side: THREE.DoubleSide }),
    trim:  new M({ color: 0xf1efea, roughness: 0.72, side: THREE.DoubleSide }),
    roof:  new M({ color: 0x6b7076, roughness: 0.86, side: THREE.DoubleSide }),
    glass: new M({ color: 0x232d36, roughness: 0.16, metalness: 0.55, side: THREE.DoubleSide }),
    stone: new M({ color: 0x8d8a83, roughness: 0.95, side: THREE.DoubleSide }),
    deck:  new M({ color: 0xa5825a, roughness: 0.9,  side: THREE.DoubleSide }),
  };
}

export function createHotel({ materials } = {}) {
  const mats = materials || hotelMaterials();
  const P = { wall: [], trim: [], roof: [], glass: [], stone: [], deck: [] };

  function tri(a, b, c) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c], 3));
    g.computeVertexNormals();
    return g;
  }
  // beam between two absolute points
  function strut(key, p0, p1, t) {
    const v = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
    const len = v.length();
    const g = new THREE.BoxGeometry(t, len + t * 0.7, t);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize()));
    g.translate((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2);
    P[key].push(g);
  }

  // ---------------------------------------------------------------- roof
  // Footprint = wall box w*d; ridge along 'x' or 'z'. flat:true -> slab.
  // gable:true -> wall triangles close the ridge ends (ridge spans full length).
  function roof({ x, z, yaw = 0, w, d, ye, yr, rl = 0, axis = 'x', gable = false, over = 0.5, flat = false }) {
    const th = yaw * DEG;
    const az = axis === 'z';
    const ru = (az ? d : w) / 2, rv = (az ? w : d) / 2; // ridge-axis / slope-axis half-spans
    const W = ru + over, D = rv + over, L = Math.min(Math.max(rl, 0) / 2, W - 0.02);
    const tf = g => { if (az) g.rotateY(Math.PI / 2); if (th) g.rotateY(-th); g.translate(x, 0, z); return g; };
    const box = (key, ww, hh, dd, px, py, pz, rx = 0) => { const g = new THREE.BoxGeometry(ww, hh, dd); if (rx) g.rotateX(rx); g.translate(px, py, pz); P[key].push(tf(g)); };
    if (flat) { box('roof', w + 2 * over, 0.22, d + 2 * over, 0, ye + 0.11, 0); return; }
    const A = [-W, ye, -D], B = [W, ye, -D], C = [W, ye, D], E = [-W, ye, D];
    const R1 = [-L, yr, 0], R2 = [L, yr, 0];
    if (gable || rl >= (az ? d : w) - 0.05) {          // full ridge -> two slopes + gable ends
      P.roof.push(tf(tri(E, C, R2)), tf(tri(E, R2, R1)));
      P.roof.push(tf(tri(B, A, R1)), tf(tri(B, R1, R2)));
      // Self-review 7: the old "bargeboards" were FLAT slabs lying mid-slope at BOTH gable
      // ends; the buried south end poked out of the main slate as a floating white frame (s5
      // at CC and ML). Now: true diagonal rake boards ON the rake, north gable end only
      // (before tf the +x plane maps to the north face after the axis-z rotY(90)).
      const rise = yr - ye, slant = Math.hypot(rv, rise), rake = Math.atan2(rise, rv);
      for (const s of [-1, 1]) {
        const rg = new THREE.BoxGeometry(0.3, 0.13, slant);
        rg.rotateX(s > 0 ? Math.PI + rake : -rake);
        rg.translate(ru + 0.07, (ye + yr) / 2, s * rv / 2);
        P.trim.push(tf(rg));
      }
      if (gable) for (const s of [1, -1])                  // gable wall triangles, plane x=+/-ru
        P.wall.push(tf(tri([s * ru, ye, -rv], [s * ru, ye, rv], [s * ru, yr, 0])));
    } else {                                             // hip: 2 slopes + 2 hips
      P.roof.push(tf(tri(E, C, R2)), tf(tri(E, R2, R1)));
      P.roof.push(tf(tri(B, A, R1)), tf(tri(B, R1, R2)));
      P.roof.push(tf(tri(A, E, R1)), tf(tri(B, C, R2)));
    }
    for (const s of [1, -1]) box('trim', 2 * W, 0.22, 0.07, 0, ye - 0.07, s * (D - 0.03)); // eave fascia
    if (!gable && rl < (az ? d : w) - 0.05) for (const s of [1, -1]) box('trim', 0.07, 0.22, 2 * D, s * (W - 0.03), ye - 0.07, 0);
  }

  // ------------------------------------------------------------- openings
  // Built at origin facing +z, then side-rotated onto the wing wall, u = along face.
  function place({ x, z, yaw = 0, w, d, side }, key, g, u, y) {
    const off = (side === 'n' || side === 's') ? d / 2 : w / 2;
    if (side === 'n') { g.rotateY(Math.PI); g.translate(u, y, -off); }
    else if (side === 's') { g.translate(u, y, off); }
    else if (side === 'e') { g.rotateY(Math.PI / 2); g.translate(off, y, -u); }
    else { g.rotateY(-Math.PI / 2); g.translate(-off, y, u); }
    if (yaw) g.rotateY(-yaw * DEG);
    g.translate(x, 0, z);
    P[key].push(g);
  }
  function opening({ side, w, d, u, y, ow, oh, cols = 2, rows = 3, door = false }, W) {
    const S = Object.assign({}, W, { side });
    const fw = (ww, hh, px, py, z = 0.07) => { const g = new THREE.BoxGeometry(ww, hh, 0.13); g.translate(px, py, z); place(S, 'trim', g, u, y); };
    const gl = new THREE.PlaneGeometry(ow - 0.14, oh - 0.14); gl.translate(0, oh / 2, 0.02); place(S, 'glass', gl, u, y);
    fw(ow, 0.1, 0, oh - 0.05); fw(ow, 0.1, 0, 0.05);
    fw(0.1, oh, -ow / 2 + 0.05, oh / 2); fw(0.1, oh, ow / 2 - 0.05, oh / 2);
    for (let i = 1; i < cols; i++) fw(0.05, oh - 0.14, -ow / 2 + (ow * i) / cols, oh / 2);
    for (let i = 1; i < rows; i++) fw(ow - 0.14, 0.05, 0, (oh * i) / rows);
    if (!door) { const g = new THREE.BoxGeometry(ow + 0.22, 0.07, 0.22); g.translate(0, -0.03, 0.11); place(S, 'trim', g, u, y); }
    else fw(0.06, oh - 0.14, 0, oh / 2, 0.09);
  }
  function ribbon({ side, w, d, u0, u1, y, h, step = 0.55, transom = true, band = true }, W) {
    const S = Object.assign({}, W, { side });
    const L = u1 - u0, uc = (u0 + u1) / 2;
    const gl = new THREE.PlaneGeometry(L - 0.1, h - 0.1); gl.translate(uc, y + h / 2, 0.02); place(S, 'glass', gl, 0, 0);
    const fw = (ww, hh, px, py, z = 0.075) => { const g = new THREE.BoxGeometry(ww, hh, 0.14); g.translate(px, py, z); place(S, 'trim', g, 0, 0); };
    fw(L, 0.12, uc, y + h - 0.06); fw(L, 0.12, uc, y + 0.06);
    const n = Math.max(2, Math.round(L / step));
    for (let i = 0; i <= n; i++) fw(0.055, h - 0.12, u0 + (L * i) / n, y + h / 2, 0.06);
    if (transom) fw(L, 0.06, uc, y + h * 0.58);
    if (band) { const g = new THREE.BoxGeometry(L + 0.3, 0.16, 0.2); g.translate(uc, y - 0.14, 0.09); place(S, 'trim', g, 0, 0); }
  }
  function awning({ side, w, d, u, y, w2, dep = 1.5 }, W, key) {
    const S = Object.assign({}, W, { side });
    const kk = key || 'trim';
    const g = new THREE.BoxGeometry(w2, 0.06, dep); g.rotateX(0.3); g.translate(0, 0.42, dep / 2); place(S, kk, g, u, y);
    for (const s of [-1, 1]) { const k = new THREE.BoxGeometry(0.06, 0.06, dep); k.rotateX(0.3); k.translate(s * (w2 / 2 - 0.1), 0.36, dep / 2); place(S, kk, k, u, y); }
    // diagonal support braces (director 23:05 "awning supports"): wall face -> outer canvas edge
    const bl = Math.hypot(dep - 0.35, 0.62), bp = Math.atan2(-0.62, dep - 0.35);
    for (const s of [-1, 1]) { const b = new THREE.BoxGeometry(0.07, 0.07, bl); b.rotateX(bp); b.translate(s * (w2 / 2 - 0.18), 0.22, dep / 2 - 0.05); place(S, 'trim', b, u, y); }
  }

  // --------------------------------------------------------------- volumes
  function wing({ x, z, yaw = 0, w, d, h, plinth = 0.45, roof: r = null }) {
    const W = { x, z, yaw, w, d };
    const tf = g => { if (yaw) g.rotateY(-yaw * DEG); g.translate(x, 0, z); return g; };
    if (plinth > 0) { const g = new THREE.BoxGeometry(w, plinth, d); g.translate(0, plinth / 2, 0); P.stone.push(tf(g)); }
    { const g = new THREE.BoxGeometry(w, h - plinth, d); g.translate(0, plinth + (h - plinth) / 2, 0); P.wall.push(tf(g)); }
    for (const sx of [1, -1]) for (const sz of [1, -1]) {   // corner boards
      const a = new THREE.BoxGeometry(0.16, h - plinth, 0.06); a.translate(sx * (w / 2 - 0.08), plinth + (h - plinth) / 2, sz * (d / 2 + 0.02));
      const b = new THREE.BoxGeometry(0.06, h - plinth, 0.16); b.translate(sx * (w / 2 + 0.02), plinth + (h - plinth) / 2, sz * (d / 2 - 0.08));
      P.trim.push(tf(a)); P.trim.push(tf(b));
    }
    if (r) roof(Object.assign({ x, z, yaw, w, d, ye: h }, r));
    return W;
  }
  function railing({ x, z, yaw = 0, w, d, side, u0, u1, y, h = 0.92, step = 2.2 }) {
    const W = { x, z, yaw, w, d, side };
    const n = Math.max(2, Math.round((u1 - u0) / step));
    for (let i = 0; i <= n; i++) { const g = new THREE.BoxGeometry(0.09, h, 0.09); g.translate(0, y + h / 2, 0); place(W, 'trim', g, u0 + ((u1 - u0) * i) / n, 0); }
    for (const yy of [y + h, y + h * 0.55]) { const g = new THREE.BoxGeometry(u1 - u0, 0.07, 0.07); g.translate(0, yy, 0); place(W, 'trim', g, (u0 + u1) / 2, 0); }
  }
  function parasol(x, z, y) {
    const pole = new THREE.CylinderGeometry(0.05, 0.05, 2.3, 6); pole.translate(x, y + 1.15, z); P.trim.push(pole);
    const top = new THREE.ConeGeometry(1.45, 0.5, 10); top.translate(x, y + 2.5, z); P.trim.push(top);
  }
  // shed lean-to (south, axis-aligned): slope from (zWall, y0) down/out to (zWall+depth, y1)
  function leanTo({ x, zWall, w, y0, y1, depth }) {
    const z0 = zWall + 0.05, z1 = zWall + depth, len = Math.hypot(z1 - z0, y1 - y0), pitch = Math.atan2(y1 - y0, z1 - z0);
    const g = new THREE.BoxGeometry(w, 0.12, len); g.rotateX(pitch); g.translate(x, (y0 + y1) / 2, (z0 + z1) / 2); P.roof.push(g);
    // Self-review 5/6 on the "black slots" in s5/s4: the open body + full glass lid was the
    // first half; the second half is TOP EDGE FLOAT -- the old y0 ended the shed 0.36/0.40 m
    // BELOW the main roof slope (planes 6.81 at z 3.05, 6.78 at z 0.75), a shadow wedge that
    // reads as an open slot from above (director 23:05). y0 now bites ~0.15 m into the slate
    // and NO glass rides on the shed: the aerial shows a uniform dark strip, not black glass.
    for (const s of [1, -1])
      P.wall.push(tri([x + s * w / 2, 0.0, z0], [x + s * w / 2, y0 - 0.05, z0], [x + s * w / 2, y1, z1]),
                  tri([x + s * w / 2, 0.0, z0], [x + s * w / 2, y1, z0], [x + s * w / 2, y1, z1]));
    { const b = new THREE.BoxGeometry(w, y1, 0.2); b.translate(x, y1 / 2, z1 - 0.1); P.wall.push(b); }
  }

  // =========================================================== all LOCAL
  // 1. West main block -- WEST END of the ONE main roof (director line 23): the main ridge 12.6
  //    continues from the middle prism across this block; a 2.5 m west hip closes the landscape.
  const WW = wing({ x: -14.25, z: -5.4, w: 20.5, d: 16.8, h: 6.5, roof: { yr: 12.6, rl: 16.5 } });
  for (let u = -7.4; u <= 4.4; u += 2.35) {   // end 6.7 -> x -7.55: G2's west face now owns that spot
    opening(Object.assign({}, WW, { side: 'n', u, y: 1.05, ow: 1.15, oh: 1.8, cols: 2, rows: 3 }), WW);
    opening(Object.assign({}, WW, { side: 'n', u, y: 3.6, ow: 1.15, oh: 1.75, cols: 2, rows: 3 }), WW);
    opening(Object.assign({}, WW, { side: 's', u, y: 3.6, ow: 1.15, oh: 1.2, cols: 2, rows: 3 }), WW);
  }
  opening(Object.assign({}, WW, { side: 'n', u: 4.9, y: 0.02, ow: 1.7, oh: 2.6, cols: 1, rows: 2, door: true }), WW);
  for (let u = -4.8; u <= 5.21; u += 2) awning(Object.assign({}, WW, { side: 'n', u, y: 2.95, w2: 2.1 }), WW);
  // Self-review 7 on the AERIAL bright sheet (see the S2 cap block): it runs from the main
  // ridge DOWN the south slope to the flats, local x -8.6..+1.7, z -3..+10 -- not on the north
  // slope (uniform slate in the ground photos) and not a tiny cap buried behind S2 either.

  // 2. Mid-left (as seen from the water) steep gable block -- EAST of the centre gable, own
  //    gable ends, paired tall windows, two tall dark chimneys. Moved 0.6 m west: its eaves land
  //    under the middle prism's straight slopes (ridge end 24.8), not over its east hip.
  //    Self-review 7: z -4 -> -5.25: the north face sat at -11.05, 0.35 m BEHIND BD's -11.4 wall,
  //    so BD buried every ML window -> the blank red patch left of the gable in s1. Now flush
  //    with CC's gable face (-12.3), protruding past BD like the photo. Chimney z moved with it.
  const ML = wing({ x: 20.2, z: -5.25, w: 6.8, d: 14.1, h: 7.2, roof: { yr: 10.35, rl: 14.1, axis: 'z', gable: true } });
  for (const u of [-1.35, 1.35]) {
    opening(Object.assign({}, ML, { side: 'n', u, y: 0.95, ow: 1.0, oh: 2.6, cols: 2, rows: 5 }), ML);
    opening(Object.assign({}, ML, { side: 'n', u, y: 3.95, ow: 1.0, oh: 2.6, cols: 2, rows: 5 }), ML);
    opening(Object.assign({}, ML, { side: 's', u, y: 1.0, ow: 1.0, oh: 2.2, cols: 2, rows: 4 }), ML);
    opening(Object.assign({}, ML, { side: 's', u, y: 4.0, ow: 1.0, oh: 2.0, cols: 2, rows: 4 }), ML);
  }
  opening(Object.assign({}, ML, { side: 'n', u: 0, y: 6.0, ow: 0.85, oh: 0.95, cols: 1, rows: 2 }), ML);
  for (const cz of [-10.05, -5.05]) {   // -4.8 offset from ML centre, moved with the block
    const c = new THREE.BoxGeometry(0.72, 5.7, 0.72); c.translate(20.4, 11.05, cz); P.glass.push(c);
    const cap = new THREE.BoxGeometry(0.96, 0.22, 0.96); cap.translate(20.4, 13.95, cz); P.stone.push(cap);   // GREY cap clear of the dark flue (director 23:05)
  }

  // middle roof per director line 23: the main ridge 12.6 runs from the cross gable all the way
  // WEST into the WW prism -- two INTERSECTING prisms sharing one ridge line close the joint
  // (no flat slot, no high-vs-low double hip). Self-review 5 tried rl 20 for the aerial's 49 deg
  // EAST hip: two CENTRED prisms cannot match ridge ends at both sides, it cut a 5 m deep valley
  // into the WW/BD joint -- reverted. The east end stays a short 0.6 m hip at x 24.8; the joint
  // valley (lowest point ~9.1 m) is a sealed solid crease, not a hole. z -5.4 (self-review 5):
  // BD's ridge now sits exactly ON the WW ridge line -- one ridge, no 1 m jog. Band wall (eaves
  // 6.4) carries real window rows between the gable blocks.
  const BD = wing({ x: 10.15, z: -5.4, w: 29.5, d: 12.0, h: 6.4, roof: { yr: 12.6, rl: 29.3 } });
  for (const u of [-8.55, -6.55, 5.5]) {   // u -13.35/-10.95 removed: G2's wall now stands there
    opening(Object.assign({}, BD, { side: 'n', u, y: 1.05, ow: 1.15, oh: 1.8, cols: 2, rows: 3 }), BD);
    opening(Object.assign({}, BD, { side: 'n', u, y: 3.6, ow: 1.15, oh: 1.75, cols: 2, rows: 3 }), BD);
  }

  // 3. Centre cross gable toward the water
  const CC = wing({ x: 9.45, z: -5.15, w: 8.9, d: 14.3, h: 7.0, roof: { yr: 11.38, rl: 14.3, axis: 'z', gable: true } });   // -1 m with BD: keeps the 0.9 m protrusion past the BD north wall (-11.4)
  { // gable apex per director note (line 19) + FRONT_closeup: white BLANK sign panel HIGHEST,
    // small round clock BELOW it over the window group, half-timbered corners (white fields + red
    // timbers) at both lower ends of the rake. Rake half-width hw(y) = 4.45*(11.38-y)/4.38:
    // board half 1.4 < hw(9.25) = 2.17, clock r 0.4 spans 7.75..8.55 < hw(8.55) = 2.87, field
    // corner (4.35, 7.08) < 4.37, apex corner (3.55, 7.85) < 3.59.
    const cz = -12.3;
    const tri3 = (a, b, c) => tri([9.45 + a[0], a[1], cz + a[2]], [9.45 + b[0], b[1], cz + b[2]], [9.45 + c[0], c[1], cz + c[2]]);
    const sb = new THREE.BoxGeometry(2.8, 0.5, 0.22); sb.translate(9.45, 9.0, cz - 0.14); P.trim.push(sb);
    { const rg = new THREE.CircleGeometry(0.4, 16); rg.translate(9.45, 8.15, cz - 0.05); P.wall.push(rg);
      const fc = new THREE.CircleGeometry(0.32, 16); fc.translate(9.45, 8.15, cz - 0.09); P.trim.push(fc); }
    for (const s of [1, -1]) {
      P.trim.push(tri3([s * 4.42, 7.02, -0.06], [s * 2.60, 7.02, -0.06], [s * 3.45, 7.90, -0.06]));
      strut('wall', [9.45 + s * 4.24, 7.08, cz - 0.1], [9.45 + s * 3.40, 7.80, cz - 0.1], 0.10);
      strut('wall', [9.45 + s * 2.76, 7.08, cz - 0.1], [9.45 + s * 3.50, 7.80, cz - 0.1], 0.10);
      strut('wall', [9.45 + s * 3.52, 7.08, cz - 0.1], [9.45 + s * 3.52, 7.84, cz - 0.1], 0.10);
    }
  }
  for (const u of [-2.7, 0, 2.7])   // three-part tall window group, small panes
    opening(Object.assign({}, CC, { side: 'n', u, y: 3.35, ow: 1.9, oh: 3.5, cols: 2, rows: 6 }), CC);
  for (const u of [-2.7, 2.7])      // ground veranda doors/openings
    opening(Object.assign({}, CC, { side: 'n', u, y: 0.02, ow: 1.5, oh: 2.6, cols: 1, rows: 3, door: true }), CC);
  opening(Object.assign({}, CC, { side: 'n', u: 0, y: 0.02, ow: 1.6, oh: 2.6, cols: 1, rows: 3, door: true }), CC);
  for (const u of [-3.5, 0, 3.5]) {
    opening(Object.assign({}, CC, { side: 'e', u, y: 3.9, ow: 1.1, oh: 2.0, cols: 2, rows: 4 }), CC);
    opening(Object.assign({}, CC, { side: 'w', u, y: 3.9, ow: 1.1, oh: 2.0, cols: 2, rows: 4 }), CC);
  }
  for (let u = -2.7; u <= 2.71; u += 2.7) awning(Object.assign({}, CC, { side: 'n', u, y: 2.9, w2: 2.3 }), CC);

  // G2: the SECOND north-facing cross gable (self-review 7). The hotel.json outline carries its
  // own north notch at local x -5.6..-2 (points 155.29/157.99/158.29, z 37.4-39.6) and the AERIAL
  // shows the gable itself ~12 m west of CC; ours had 24 m of bare main slate there. Ridge 11.5,
  // just under the 12.6 main ridge, growing out of it like CC. One wide dark stack with grey cap
  // stands on the roof beside its west rake (both ground photos from NW).
  const G2 = wing({ x: -4.3, z: -5.35, w: 6.5, d: 14.9, h: 6.5, roof: { yr: 11.15, rl: 14.9, axis: 'z', gable: true } });   // apex just BELOW CC's 11.38 (FROM_NORTHWEST_2006)
  { const czg = -12.8;   // north face; board + window inside hw(y) = 3.25*(11.15-y)/4.65: hw(8.4)=1.92>1.1, hw(7.8)=2.34>0.59
    const sbg = new THREE.BoxGeometry(2.2, 0.5, 0.22); sbg.translate(-4.3, 8.15, czg - 0.14); P.trim.push(sbg);
    opening(Object.assign({}, G2, { side: 'n', u: 0, y: 6.95, ow: 0.95, oh: 0.85, cols: 1, rows: 2 }), G2);
    for (const u of [-1.6, 1.6]) {
      opening(Object.assign({}, G2, { side: 'n', u, y: 1.05, ow: 1.0, oh: 1.7, cols: 2, rows: 3 }), G2);
      opening(Object.assign({}, G2, { side: 'n', u, y: 3.55, ow: 1.0, oh: 1.55, cols: 2, rows: 3 }), G2);
    }
    const fl = new THREE.BoxGeometry(0.8, 3.7, 1.1); fl.translate(-8.1, 10.05, -8.6); P.glass.push(fl);
    const fcc = new THREE.BoxGeometry(1.05, 0.22, 1.35); fcc.translate(-8.1, 12.0, -8.6); P.stone.push(fcc);
  }


  // TOWER per TOWER_closeup + director note (line 18), standing ON the new 12.6 m main ridge:
  // (a) red boarded base 2.9 m, one row of three separate small white windows at its top, bottom
  // 0.6 m under the roof plane (ridge surface >= 11.2 m at all base edges); (b) projecting 4.2 m
  // balcony deck with RED railing, wider than the base; (c) open lattice 2.6 -> 0.8 m over 6.5 m,
  // legs leaning inward, X-braces + 2 girt rings, CLOSED boarded pyramid core in the upper third;
  // (d) small dark cap 0.8 m wide and STEEP (director line 23: 1.2 m too wide), no wide roof,
  //    no closed box; (e) flagpole 4 m + plain flag. Above the 12.6 m ridge the tower is ~14 m,
  //    about the building's ground-to-ridge height (TASK item 4).
  {
    const tx = 12, tz = -5.4;    // on the shared ridge line (z -5.4); aerial puts the tower about (12, -5)
    const base = new THREE.BoxGeometry(2.9, 3.3, 2.9); base.translate(tx, 12.25, tz); P.wall.push(base);
    const TW = { x: tx, z: tz, yaw: 0, w: 2.9, d: 2.9 };
    for (const s of ['n', 'e', 's']) for (const u of [-0.78, 0, 0.78])
      opening(Object.assign({}, TW, { side: s, u, y: 12.35, ow: 0.5, oh: 0.95, cols: 1, rows: 2 }), TW);
    { const g = new THREE.BoxGeometry(4.2, 0.25, 4.2); g.translate(tx, 14.025, tz); P.wall.push(g); }
    for (const s of ['n', 's', 'e', 'w']) {                  // red railing on the balcony ring
      const W4 = { x: tx, z: tz, yaw: 0, w: 4.2, d: 4.2, side: s };
      for (let i = 0; i <= 8; i++) { const g = new THREE.BoxGeometry(0.07, 0.72, 0.07); g.translate(0, 14.51, 0); place(W4, 'wall', g, -1.95 + 0.4875 * i, 0); }
      for (const yy of [14.83, 14.5]) { const g = new THREE.BoxGeometry(3.9, 0.07, 0.07); g.translate(0, yy, 0); place(W4, 'wall', g, 0, 0); }
    }
    const yb = 14.35, yt = 20.85, sb2 = 1.3, st = 0.4;       // lattice 2.6 -> 0.8 m over 6.5 m
    const ring = o => [[-o, -o], [o, -o], [o, o], [-o, o]];
    const cB = ring(sb2).map(p => [tx + p[0], yb, tz + p[1]]);
    const cT = ring(st).map(p => [tx + p[0], yt, tz + p[1]]);
    for (let i = 0; i < 4; i++) strut('wall', cB[i], cT[i], 0.14);                       // legs
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4;                                  // X braces
      strut('wall', [cB[i][0], yb + 0.05, cB[i][2]], [cT[j][0], yt - 0.05, cT[j][2]], 0.09);
      strut('wall', [cB[j][0], yb + 0.05, cB[j][2]], [cT[i][0], yt - 0.05, cT[i][2]], 0.09);
    }
    for (const gy of [16.3, 18.0]) {                           // girts
      const hw2 = sb2 + (st - sb2) * (gy - yb) / (yt - yb);
      const gr = ring(hw2).map(p => [tx + p[0], gy, tz + p[1]]);
      for (let i = 0; i < 4; i++) strut('wall', gr[i], gr[(i + 1) % 4], 0.1);
    }
    { const y0 = 18.35, y1 = 21.0, h0 = 1.0, h1 = 0.45;         // closed boarded core, upper third
      const q = (a, b, c, d) => { P.wall.push(tri(a, b, c), tri(a, c, d)); };
      const c0 = ring(h0).map(p => [tx + p[0], y0, tz + p[1]]);
      const c1 = ring(h1).map(p => [tx + p[0], y1, tz + p[1]]);
      for (let i = 0; i < 4; i++) q(c0[i], c0[(i + 1) % 4], c1[(i + 1) % 4], c1[i]);
      q(c1[0], c1[1], c1[2], c1[3]);
    }
    { const ap = [tx, 22.6, tz], h = 0.4;                      // small dark cap, 0.8 m, steep
      const c0 = ring(h).map(p => [tx + p[0], 21.0, tz + p[1]]);
      for (let i = 0; i < 4; i++) P.roof.push(tri(c0[i], c0[(i + 1) % 4], ap));
    }
    { const g = new THREE.CylinderGeometry(0.05, 0.05, 4.0, 6); g.translate(tx, 24.6, tz); P.trim.push(g); }
    { const g = new THREE.PlaneGeometry(1.15, 0.72); g.rotateY(0.4); g.translate(tx + 0.62, 25.9, tz + 0.1); P.trim.push(g); }
  }

  // 5. East wing -- rotated, glazed ribbon. Shortened 15.5 -> 13.5 m and moved 1.1 m west: the
  //    east roof corner comes back inside the aerial data outline (was ~2.5 m over), and the
  //    west end is buried in the ML gable block instead of slicing the middle roof's south slope.
  const EW = wing({ x: 25.2, z: 0.2, yaw: 19, w: 13.5, d: 9.2, h: 5.7, roof: { yr: 8.5, rl: 11.5 } });
  for (const s of ['n', 's']) {
    ribbon(Object.assign({}, EW, { side: s, u0: -5.4, u1: 5.4, y: 3.5, h: 1.8, step: 0.55 }), EW);
    for (let u = -5; u <= 5.01; u += 2.5)
      opening(Object.assign({}, EW, { side: s, u, y: 0.95, ow: 1.25, oh: 1.95, cols: 2, rows: 4 }), EW);
  }
  ribbon(Object.assign({}, EW, { side: 'e', u0: -4.0, u1: 4.0, y: 3.5, h: 1.8, step: 0.55 }), EW);   // ribbon wraps the end gable
  for (let u = -5.4; u <= 5.41; u += 1.8) {                // red wall posts in the ribbon (note 20)
    for (const s of [1, -1]) {
      const g = new THREE.BoxGeometry(0.42, 2.0, 0.22); g.translate(u, 3.4, s * (4.6 + 0.09));
      g.rotateY(-19 * DEG); g.translate(25.2, 0, 0.2); P.wall.push(g);
    }
  }

  // south low flats (terraces with furniture, per aerial)
  // self-review 7: the three flats now TOUCH each other and the main wall (S1 west face 0.0 =
  // S2 east face, S1 east 22.5 = S3 west, S2 north 0.6 = BD south wall, S1 north 1.1 = BD eave):
  // s5 showed tan rock + dark bands in every one of those gaps.
  const S1 = wing({ x: 11.25, z: 6.2, w: 22.5, d: 10.2, h: 4.4, roof: { flat: true } });
  const S2 = wing({ x: -4.5, z: 5.1, w: 9.0, d: 9.0, h: 4.1, roof: { flat: true } });
  wing({ x: 26.75, z: 7.5, w: 8.5, d: 8.0, h: 3.7, roof: { flat: true } });
  railing(Object.assign({}, S1, { side: 's', u0: -8.4, u1: 8.4, y: 4.56 }));
  railing(Object.assign({}, S2, { side: 's', u0: -4.2, u1: 4.2, y: 4.26 }));
  for (const u of [-6, -2, 2, 6]) opening(Object.assign({}, S1, { side: 's', u, y: 1.1, ow: 1.3, oh: 1.7, cols: 2, rows: 3 }), S1);
  leanTo({ x: -16.7, zWall: 3.0, w: 15.0, y0: 6.95, y1: 3.3, depth: 2.9 });   // east 5 m cut: it
  leanTo({ x: 9.45, zWall: 0.7, w: 9.5, y0: 6.95, y1: 3.3, depth: 2.9 });     // stood on grown S2
  { // the AERIAL's bright sheet, measured on the picture (11.6 px/m): light roof from just below
    // the main ridge down to the flats, local x -8.6..+1.7, z -3..+10, carrying 2 dark skylights
    // + a round vent. WW and BD south slopes are two DIFFERENT planes -> two flush stone quads
    // (0.06 proud of the slate, no float) + one light cap over S2's whole flat roof.
    const q1 = new THREE.BoxGeometry(6.0, 0.08, 6.42); q1.rotateX(-0.761); q1.translate(-1.0, 9.10, -1.63); P.stone.push(q1);
    const q2 = new THREE.BoxGeometry(4.5, 0.08, 5.67); q2.rotateX(-0.608); q2.translate(-6.25, 10.11, -1.63); P.stone.push(q2);
    const cap = new THREE.BoxGeometry(8.6, 0.10, 8.6); cap.translate(-4.5, 4.37, 5.1); P.stone.push(cap);
    for (const p of [[-5.8, 6.3], [-3.2, 8.4]]) { const v = new THREE.BoxGeometry(1.0, 0.06, 0.7); v.translate(p[0], 4.45, p[1]); P.glass.push(v); }
    const vent = new THREE.CylinderGeometry(0.45, 0.45, 0.3, 10); vent.translate(-4.7, 8.75, 0.4); P.glass.push(vent);
  }

  // 6. Far-west terrace building -- rotated, flat roof with deck, railings, parasols
  const TB = wing({ x: -24.1, z: -0.8, yaw: 103.5, w: 18.0, d: 9.8, h: 5.5, roof: { flat: true } });   // 1.6 m east + 1 m shorter: east face inside the data outline
  { const th = 103.5 * DEG;
    const g = new THREE.BoxGeometry(15.5, 0.08, 7.4); g.rotateY(-th); g.translate(-24.1, 5.69, -0.8); P.deck.push(g);
    const rot = (u, v) => [-24.1 + u * Math.cos(th) - v * Math.sin(th), -0.8 + u * Math.sin(th) + v * Math.cos(th)];
    for (const u of [-6, -3, 0, 3, 6]) for (const v of [-1.8, 1.8]) {   // table rows (aerial dots)
      const p = rot(u, v);
      const t = new THREE.CylinderGeometry(0.6, 0.08, 0.72, 10); t.translate(p[0], 6.09, p[1]); P.deck.push(t);
    }
    for (const u of [-8.0, 0, 8.0]) { const q = rot(u, 0); parasol(q[0], q[1], 5.73); }
  }
  for (const s of ['n', 's']) railing(Object.assign({}, TB, { side: s, u0: -8.7, u1: 8.7, y: 5.73 }));
  for (const s of ['e', 'w']) railing(Object.assign({}, TB, { side: s, u0: -4.6, u1: 4.6, y: 5.73 }));
  ribbon(Object.assign({}, TB, { side: 'n', u0: -8.6, u1: 8.6, y: 1.05, h: 2.3, step: 0.7 }), TB);
  for (const u of [-6, -2, 2, 6]) awning(Object.assign({}, TB, { side: 'n', u, y: 3.85, w2: 3.4, dep: 1.05 }), TB, 'roof');   // plain blue-grey awnings (note 20): shallow strips over the windows (self-review 5: the old 1.5 m-deep tilted slabs read as one melted canopy in s3)
  for (let u = -7; u <= 7.01; u += 3.5)
    opening(Object.assign({}, TB, { side: 's', u, y: 1.1, ow: 1.3, oh: 2.0, cols: 2, rows: 4 }), TB);

  // North promenade level + railings
  { const a = new THREE.BoxGeometry(25.6, 0.32, 3.7); a.translate(-18, 0.16, -12.6); P.deck.push(a);
    const b = new THREE.BoxGeometry(20.4, 0.32, 2.4); b.translate(5.4, 0.3, -12.5); P.deck.push(b); }
  railing({ x: -18, z: -12.6, w: 25.6, d: 3.7, side: 'n', u0: -12.5, u1: 12.5, y: 0.32 });
  railing({ x: 5.4, z: -12.5, w: 20.4, d: 2.4, side: 'n', u0: -9.9, u1: 9.9, y: 0.32 });

  // Small bridge to the conference building, south -- stops at the data outline
  {
    const bx = -9.8, z0 = 5.9, z1 = 10.5;
    const d = new THREE.BoxGeometry(2.4, 0.18, z1 - z0 + 0.5); d.translate(bx, 1.05, (z0 + z1) / 2); P.deck.push(d);
    for (const s of [-1, 1]) {
      const r = new THREE.BoxGeometry(0.08, 0.08, z1 - z0); r.translate(bx + s * 1.12, 2.05, (z0 + z1) / 2); P.trim.push(r);
      for (let z = z0; z <= z1 + 0.01; z += 2.1) { const p = new THREE.BoxGeometry(0.09, 1.05, 0.09); p.translate(bx + s * 1.12, 1.15, z); P.trim.push(p); }
      const sup = new THREE.BoxGeometry(0.18, 1.0, 0.18); sup.translate(bx + s * 0.9, 0.1, z1 - 0.7); P.stone.push(sup);
    }
  }

  // ------------------------------------------------------------- assemble
  const group = new THREE.Group();
  group.name = 'hotel';
  let tris = 0;
  for (const key of Object.keys(P)) {
    if (!P[key].length) continue;
    const parts = P[key].map(g => {
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      return g.index ? g.toNonIndexed() : g;
    });
    const merged = mergeGeometries(parts, false);
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, mats[key]);
    mesh.name = 'hotel_' + key;
    mesh.castShadow = mesh.receiveShadow = true;
    tris += merged.attributes.position.count / 3;
    group.add(mesh);
  }
  group.userData.tris = Math.round(tris);
  return group;
}
