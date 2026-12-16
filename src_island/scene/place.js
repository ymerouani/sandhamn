// Where the data lies, read from assets/meta.json; never hard-code a place.
const m = await (await fetch('assets/meta.json', { cache: 'no-store' })).json();
const [e0, n0, e1, n1] = m.boxes.outer, [i0, j0, i1, j1] = m.boxes.inner;
const ox = (i0 + i1) / 2, oz = (j0 + j1) / 2;
export const OUTER = { x0: e0 - ox, x1: e1 - ox, z0: oz - n1, z1: oz - n0 };
