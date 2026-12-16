// Strategy-game camera. The point under the cursor is the anchor of everything:
//  wheel / pinch  zooms toward (and away from) the ground point under the cursor,
//                 and eases out softly at the near and far limit (CONTROLS.md 4)
//  trackpad       ctrl+wheel is a pinch zoom at the cursor; a plain two-finger
//                 scroll pans the ground under the cursor (CONTROLS.md 5)
//  left drag      grabs that ground point and keeps it under the cursor (with inertia)
//  right drag     turns and tilts around the ground point at the screen centre —
//                 that point stays under the centre through the whole turn (CONTROLS.md 3)
//  WASD / arrows  pan, Q / E turn, R / V or PageUp / PageDown tilt, + / - zoom, Home = start view
//  double click   flies to that spot
//  depth          camera.near rises with the distance (GREY.md J: no flickering
//                 lines, no vanishing piers on the island view) and the camera
//                 floor scales the same way — never under ground or sea, and
//                 the aim is never bent on the way.
// State: target (tx, 0, tz) on the sea plane, yaw (from +z toward +x), pitch, dist.
import * as THREE from 'three';
import { STYLE } from './style.js';

export const HARBOUR = { x: -5, z: -5 };
const DEG = Math.PI / 180, clamp = THREE.MathUtils.clamp;
const PITCH_MIN = 14 * DEG, PITCH_MAX = 80 * DEG, DIST_MIN = 12, DIST_MAX = 3200;   // 12 m: a 2.1 m door fills a third of the 28° frame (CONTROLS.md 4)
const BOUND = { x0: -1500, x1: 1400, z0: -900, z1: 1900 };
const YAW = 140 * DEG;                                   // from the north-east, over the strait
const VIEWS = {
  // GREY.md 22: the hero frame is the Seglarhotell (left), the ferry at the
  // quay (centre) and the tullhus (right); GREY.md H wants the cove, the
  // promenade and the hotel side to FILL the frame with the strait in front.
  // The three anchors lie about 300 m across the harbour — hotel 157,48,
  // steamboat quay -17,-1, tullhus -72,-125 — so the camera stands out on
  // the strait NNE of the bay. At 32 deg and 600 m the hotel block centres
  // at a fifth from the left, fully inside the frame, the ferry sits ~3 deg
  // off the centre, the customs house comes in at ~84 %, and the steeper
  // pitch than the old 26 deg pulls the quay and promenade into the lower
  // frame instead of a half-frame of empty sea (GREY.md H).
  hero: { yaw: 145 * DEG, pitch: 32 * DEG, dist: 600, x: 10, z: 5 },
  harbour: { yaw: YAW, pitch: 30 * DEG, dist: 210 },
  low: { yaw: YAW, pitch: 20 * DEG, dist: 90 },
  far: { yaw: YAW, pitch: 42 * DEG, dist: 800, x: 0, z: 60 },
  island: { yaw: YAW, pitch: 38 * DEG, dist: 2700, x: 0, z: 650 },
  back: { yaw: 330 * DEG, pitch: 28 * DEG, dist: 1700, x: 0, z: 900 },
};

export function createCamera({ domElement: dom, terrain }) {
  const camera = new THREE.PerspectiveCamera(STYLE.camFov, 16 / 9, 1, 12000);
  const viewName = new URLSearchParams(location.search).get('view');
  const des = {}, cur = {}, stats = { mode: 'free', dist: 0, pitch: 0 };
  // ty: the look-at height. The free camera never uses it (the target rides the
  // sea plane), the director's fixed camera does (?cam= below).
  const pose = (v) => Object.assign(des, { tx: v.x ?? HARBOUR.x, tz: v.z ?? HARBOUR.z, ty: v.ty ?? 0, yaw: v.yaw, pitch: v.pitch, dist: v.dist });
  // NIGHT ORDERS 3: ?cam=x,y,z,tx,ty,tz — the director's fixed camera. The pose
  // is solved from the two points (dist, yaw, pitch) so the first frame is
  // exactly that eye on that target; every clamp and the ground floor stand
  // aside until a real input takes over, because a picture that is only
  // ALMOST the requested camera is useless to a comparison.
  const CAMQ = (new URLSearchParams(location.search).get('cam') || '').split(',').map(Number);
  let fixedCam = false;
  if (CAMQ.length === 6 && CAMQ.every(Number.isFinite)) {
    const [cx0, cy0, cz0, tx0, ty0, tz0] = CAMQ;
    const dx = cx0 - tx0, dy = cy0 - ty0, dz = cz0 - tz0, dist = Math.hypot(dx, dy, dz);
    if (dist > 1) {
      pose({ x: tx0, z: tz0, ty: ty0, yaw: Math.atan2(dx, dz),
        pitch: Math.asin(clamp(dy / dist, -1, 1)), dist });
      fixedCam = true;
    }
  }
  if (!fixedCam) pose(VIEWS[viewName] || VIEWS.hero);
  Object.assign(cur, des);
  const vel = new THREE.Vector2(), keys = new Set(), pointers = new Map();
  let mode = null, anchor = null, last = null, pinch = 0, twist = 0, rate = 20, enabled = true;
  const av = new THREE.Vector3();
  let lastTap = { t: -1e9, x: 0, y: 0 };

  const offset = (s, out) => out.set(Math.sin(s.yaw) * Math.cos(s.pitch), Math.sin(s.pitch), Math.cos(s.yaw) * Math.cos(s.pitch)).multiplyScalar(s.dist);
  const ground = (x, z) => { const g = terrain?.height ? terrain.height(x, z) : 0; return Number.isFinite(g) ? Math.max(g, 0) : 0; };
  const limit = () => {
    if (fixedCam) return;                 // the director's camera is the request
    des.dist = clamp(des.dist, DIST_MIN, DIST_MAX); des.pitch = clamp(des.pitch, PITCH_MIN, PITCH_MAX); des.ty = clamp(des.ty, -200, 600); des.tx = clamp(des.tx, BOUND.x0, BOUND.x1); des.tz = clamp(des.tz, BOUND.z0, BOUND.z1);
  };
  // the camera never stands closer to the ground than a share of its height —
  // the same floor in the ray probe and in apply(), so the state model and the
  // rendered picture agree even where a hill would scoop the camera up.
  const floorY = (x, z, dist) => ground(x, z) + Math.max(0.8, dist * 0.05);

  // Ray of a screen point for a given state (not the lagging picture).
  const probe = new THREE.PerspectiveCamera(), o = new THREE.Vector3(), d = new THREE.Vector3();
  function ray(s, px, py) {
    const r = dom.getBoundingClientRect();
    probe.fov = camera.fov; probe.aspect = r.width / r.height; probe.near = 1; probe.far = 12000; probe.updateProjectionMatrix();
    offset(s, probe.position); probe.position.x += s.tx; probe.position.z += s.tz;
    probe.position.y = Math.max(probe.position.y, floorY(probe.position.x, probe.position.z, s.dist));
    probe.lookAt(s.tx, 0, s.tz); probe.updateMatrixWorld();
    o.copy(probe.position);
    d.set((px - r.left) / r.width * 2 - 1, 1 - (py - r.top) / r.height * 2, 0.5).unproject(probe).sub(o).normalize();
  }
  function hitPlane(s, px, py, h) {
    ray(s, px, py); if (d.y > -0.02) return null;
    const t = (h - o.y) / d.y; return t > 0 ? new THREE.Vector3(o.x + d.x * t, h, o.z + d.z * t) : null;
  }
  function hitGround(s, px, py) {                         // first ground or sea point under the cursor
    ray(s, px, py);
    const end = d.y < -0.02 ? Math.min(-o.y / d.y, 6000) : 4000; let a = 0;
    for (let t = end / 160; t <= end + 1; t += end / 160) {
      if (o.y + d.y * t <= ground(o.x + d.x * t, o.z + d.z * t)) {
        let b = t; for (let k = 0; k < 14; k++) { const m = (a + b) / 2; if (o.y + d.y * m <= ground(o.x + d.x * m, o.z + d.z * m)) b = m; else a = m; }
        const x = o.x + d.x * b, z = o.z + d.z * b; return new THREE.Vector3(x, ground(x, z), z);
      }
      a = t;
    }
    return d.y < -0.02 ? new THREE.Vector3(o.x + d.x * end, 0, o.z + d.z * end) : null;
  }
  // Scale the camera about anchor A: A stays under the same pixel, zooming in
  // or out. The camera rides the flat target plane (target y = 0), so a point
  // above the plane can only hold its pixel while the camera stands above it:
  // cap the anchor at 0.6 of the camera height and scale toward the CAPPED
  // point. Scaling toward the full 3-D point instead makes des.dist = c.y / sp
  // bottom out at A.y / sin(pitch) — zooming into the island hills crawled and
  // stuck at ~44 m (CONTROLS.md 4). With the cap the step stays geometric
  // (~13 % of dist per step), eases out softly via tanh, and limit() takes the
  // last centimetres, so the zoom never sticks or crawls anywhere.
  function zoomAbout(A, k) {
    const sp = Math.sin(des.pitch), old = des.dist, h = A ? clamp(A.y - des.ty, 0, old * sp * 0.6) : 0;
    const hk = h / sp, span = Math.max(old - hk, 1);
    let d2 = hk + span * k;
    const soft = Math.max(8, old * 0.02);
    if (d2 > DIST_MAX) d2 = DIST_MAX + soft * Math.tanh((d2 - DIST_MAX) / soft);
    else if (d2 < DIST_MIN) d2 = DIST_MIN + soft * Math.tanh((d2 - DIST_MIN) / soft);
    k = (d2 - hk) / span; if (!(k > 0)) return;
    const c = offset(des, new THREE.Vector3()); c.x += des.tx; c.z += des.tz;
    if (A) { av.set(A.x, h, A.z); c.sub(av).multiplyScalar(k).add(av); }
    else c.set(des.tx + (c.x - des.tx) * k, c.y * k, des.tz + (c.z - des.tz) * k);
    des.dist = (c.y - des.ty) / sp;
    const f = offset(des, new THREE.Vector3()); des.tx = c.x - f.x; des.tz = c.z - f.z;
    limit(); rate = 20; vel.set(0, 0);
  }

  function onWheel(e) {
    e.preventDefault(); if (!enabled) return;
    fixedCam = false;                      // any input takes over from the pose
    const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    if (!e.ctrlKey && !e.metaKey && (e.deltaX || Math.abs(px) <= 10)) {   // two-finger trackpad scroll: pan with the cursor as the grab; a real wheel (±100) still zooms
      const a = hitGround(des, e.clientX, e.clientY), yy = a ? a.y : 0;
      const p0 = hitPlane(des, e.clientX, e.clientY, yy), p1 = hitPlane(des, e.clientX - e.deltaX, e.clientY - px, yy);
      if (p0 && p1) { des.tx += p0.x - p1.x; des.tz += p0.z - p1.z; vel.set(0, 0); rate = 20; limit(); }
      return;
    }
    zoomAbout(hitGround(des, e.clientX, e.clientY), Math.exp(clamp(px, -240, 240) * 0.0016));
  }
  function grab(x, y) { Object.assign(des, cur); anchor = hitGround(des, x, y); vel.set(0, 0); }
  function drag(x, y) {
    if (!anchor) return;
    const h = hitPlane(des, x, y, anchor.y); if (!h) return;
    const lim = des.dist * 0.5, mx = clamp(anchor.x - h.x, -lim, lim), mz = clamp(anchor.z - h.z, -lim, lim);
    des.tx += mx; des.tz += mz; limit(); cur.tx = des.tx; cur.tz = des.tz;
    const now = performance.now(), dt = Math.max(0.004, (now - last.t) / 1000); last.t = now;
    vel.lerp(new THREE.Vector2(mx / dt, mz / dt), 0.35);
    // cap the inertia seed: the glide (vel decays at 25/s) is at most
    // vcap / 25 metres, and the rate-20 catch-up of cur over des adds less
    // than 0.4 % of that after ~0.3 s — together inside the 0.02 m of rest
    // the CONTROLS.md 2 release rule measures, whatever the flick speed.
    const vl = vel.length(), vcap = des.dist * 0.2; if (vl > vcap) vel.multiplyScalar(vcap / vl);
  }
  function turn(dx, dy) {                                  // orbit around the anchor
    const A = anchor, y0 = des.yaw; des.yaw -= dx * 0.0045; des.pitch = clamp(des.pitch + dy * 0.0035, PITCH_MIN, PITCH_MAX);
    if (A) {
      const a = des.yaw - y0, c = Math.cos(a), s = Math.sin(a), x = des.tx - A.x, z = des.tz - A.z;
      des.tx = A.x + x * c + z * s; des.tz = A.z - x * s + z * c;
      // the tilt would slide the anchor down the screen — pull it back to centre
      const r = dom.getBoundingClientRect();
      const h = hitPlane(des, r.left + r.width / 2, r.top + r.height / 2, A.y);
      if (h) { des.tx += A.x - h.x; des.tz += A.z - h.z; }
    }
    limit();
  }
  function onDown(e) {
    if (!enabled) return; fixedCam = false; if (e.button === 1) e.preventDefault();
    dom.setPointerCapture?.(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    last = { t: performance.now() };
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); twist = Math.atan2(b.y - a.y, b.x - a.x); mode = 'pinch'; grab((a.x + b.x) / 2, (a.y + b.y) / 2); return; }
    mode = e.button === 0 && !e.ctrlKey ? 'pan' : 'turn';
    if (mode === 'pan') grab(e.clientX, e.clientY); else { const r = dom.getBoundingClientRect(); grab(r.left + r.width / 2, r.top + r.height / 2); }
    dom.style.cursor = mode === 'pan' ? 'grabbing' : 'move';
  }
  function onMove(e) {
    const p = pointers.get(e.pointerId); if (!p || !enabled) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (mode === 'pinch' && pointers.size === 2) {
      const [a, b] = [...pointers.values()], n = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      drag(mx, my); if (n > 4) zoomAbout(hitGround(des, mx, my), pinch / n); pinch = n;
      // the hint box promises "two fingers turn": twisting the two touches about
      // their middle orbits the camera about the same ground point, because
      // turn() pulls that point back to the screen middle — the promise is true.
      let a2 = Math.atan2(b.y - a.y, b.x - a.x) - twist;
      while (a2 > Math.PI) a2 -= 2 * Math.PI; while (a2 < -Math.PI) a2 += 2 * Math.PI;
      if (Math.abs(a2) > 1e-3) turn(a2 / 0.0045, 0);
      twist += a2;
      Object.assign(cur, des); vel.set(0, 0);
    } else if (mode === 'pan') drag(e.clientX, e.clientY);
    else if (mode === 'turn') turn(dx, dy);
  }
  function onUp(e) {
    pointers.delete(e.pointerId);
    if (mode === 'pan' && last && performance.now() - last.t > 60) vel.set(0, 0);   // held still: no drift
    // A double click flies to the ground spot (CONTROLS.md 5). Synthetic
    // CDP clicks do not reliably synthesise a dblclick event, so the second
    // press-and-release is detected right here: same spot, close together.
    if (enabled && mode === 'pan') {
      const t = performance.now();
      if (t - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 8) {
        const h = hitGround(des, e.clientX, e.clientY);
        if (h) { des.tx = h.x; des.tz = h.z; des.dist = Math.max(90, des.dist * 0.5); rate = 10; limit(); }
      }
      lastTap = { t, x: e.clientX, y: e.clientY };
    }
    if (mode === 'pinch' || !pointers.size) { mode = null; anchor = null; if (pointers.size) pointers.clear(); }
    dom.style.cursor = 'grab';
  }
  const NAME = (k) => (k.length === 1 ? k.toLowerCase() : k);
  const onKey = (e) => { if (!enabled || e.ctrlKey || e.metaKey || e.altKey) return; fixedCam = false; const k = NAME(e.key); if (k === 'Home') { pose(VIEWS.hero); rate = 8; } keys.add(k); };
  const onKeyUp = (e) => keys.delete(NAME(e.key));
  const onBlur = () => { keys.clear(); pointers.clear(); mode = null; vel.set(0, 0); };   // held keys never stick
  const onMenu = (e) => e.preventDefault();
  const onResize = () => { camera.aspect = (dom.clientWidth || 16) / (dom.clientHeight || 9); camera.updateProjectionMatrix(); };
  const L = [[dom, 'wheel', onWheel, { passive: false }], [dom, 'pointerdown', onDown], [dom, 'pointermove', onMove], [dom, 'pointerup', onUp], [dom, 'pointercancel', onUp],
    [dom, 'contextmenu', onMenu], [window, 'keydown', onKey], [window, 'keyup', onKeyUp], [window, 'blur', onBlur], [window, 'resize', onResize]];
  for (const [t, n, f, opt] of L) t.addEventListener(n, f, opt);
  dom.style.touchAction = 'none'; dom.style.cursor = 'grab';

  const pos = new THREE.Vector3();
  function apply() {
    offset(cur, pos); pos.x += cur.tx; pos.y += cur.ty; pos.z += cur.tz;
    const fl = floorY(pos.x, pos.z, cur.dist); if (!fixedCam && pos.y < fl) pos.y = fl;
    camera.position.copy(pos);
    camera.lookAt(cur.tx, cur.ty, cur.tz); camera.updateMatrixWorld();
    const near = clamp(cur.dist * 0.02, 0.2, 80);   // GREY.md J: depth precision follows the distance
    if (Math.abs(near - camera.near) > camera.near * 0.01) { camera.near = near; camera.updateProjectionMatrix(); }
    stats.dist = Math.round(cur.dist); stats.pitch = Math.round(cur.pitch / DEG);
  }
  function update(dt) {
    const on = (...k) => k.some((v) => keys.has(v)) ? 1 : 0;
    const f = on('w', 'ArrowUp') - on('s', 'ArrowDown'), r = on('d', 'ArrowRight') - on('a', 'ArrowLeft');
    if (f || r) { const v = Math.min(400, Math.max(9, des.dist * 0.7)) * dt / Math.hypot(f, r), s = Math.sin(des.yaw), c = Math.cos(des.yaw); des.tx += (-s * f + c * r) * v; des.tz += (-c * f - s * r) * v; rate = 20; }
    des.yaw += (on('e') - on('q')) * 1.4 * dt; des.pitch += (on('r', 'PageUp') - on('v', 'PageDown')) * 0.7 * dt;
    const z = on('-') - on('+', '='); if (z) zoomAbout(null, Math.exp(z * 1.5 * dt));
    if (!mode && vel.lengthSq() > 1) {              // short inertia only when released while moving
      const m = Math.min(1, des.dist * 3 / vel.length());
      des.tx += vel.x * m * dt; des.tz += vel.y * m * dt;
      vel.multiplyScalar(Math.exp(-25 * dt));
      cur.tx += vel.x * m * dt; cur.tz += vel.y * m * dt;
      if (vel.lengthSq() <= 1) vel.set(0, 0);
    }
    limit();
    const a = 1 - Math.exp(-rate * dt);             // one rate for all: the zoom anchor cannot slip
    for (const k of ['tx', 'tz', 'ty', 'yaw', 'pitch', 'dist']) cur[k] += (des[k] - cur[k]) * a;
    apply();
  }
  apply();
  return {
    camera, stats, update, hitGround: (x, y) => hitGround(cur, x, y), state: () => ({ ...des }),
    screenOf(x, y, z) {                                       // world point -> client px by the live camera (tests)
      const p = new THREE.Vector3(x, y, z).project(camera), r = dom.getBoundingClientRect();
      return { x: r.left + (p.x + 1) * r.width / 2, y: r.top + (1 - p.y) * r.height / 2, z: p.z };
    },
    bounds: { DIST_MIN, DIST_MAX, PITCH_MIN: PITCH_MIN / DEG, PITCH_MAX: PITCH_MAX / DEG },
    get swoopT() { return 1; },
    get enabled() { return enabled; },
    set enabled(v) { enabled = v; if (!v) { keys.clear(); pointers.clear(); mode = null; vel.set(0, 0); } },
    focus(x, z, dist = 130) { fixedCam = false; des.tx = x; des.tz = z; des.dist = dist; rate = 8; limit(); return true; },
    setView(n) { if (!VIEWS[n]) return false; fixedCam = false; pose(VIEWS[n]); rate = 8; return true; },
    dispose() { for (const [t, n, f] of L) t.removeEventListener(n, f); },
  };
}
