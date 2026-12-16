// Anno-style proportions, set by the director. Import these everywhere; never hard-code a scale.
export const STYLE = {
  board: 640,            // metres across: the playable close-up board around the harbour; beyond it detail fades out
  terrainY: 1.8,         // vertical stretch
  // Buildings: the TRUE footprint area picks the class, the class picks the
  // scales and what the building may carry (GREY.md A).
  shedMax: 20,           // m2: under this it is a shed or a boathouse
  largeMin: 150,         // m2: over this it is a large building
  shed: 1.6,             // shed / boathouse scale
  house: 2.0, houseHeight: 2.0,   // cottage: footprint scale, height scale
  large: 1.2, largeHeight: 1.4,   // large building: footprint scale, height scale
  houseMinWhenCrowded: 1.35,      // crowded cottage floor; the other classes keep their share of it
  wallOverWidth: 0.9,    // a wall is never taller than 0.9 x the building's shorter side
  riseOverWidth: { shed: 0.16, house: 0.55, large: 0.3 },   // roof rise over the shorter side
  window: [1.1, 1.4],    // m, before scaling: still readable from the hero camera
  plinth: { embed: 0.4, smallSlope: 0.4, tread: 0.6, step: 0.55, maxSteps: 4, pad: 0.2 },
  boat: 1.5, jettyWidth: 1.5, roadWidth: 1.9, boulder: 1.8, grass: 1.8,
  camMin: 45, camMax: 620, camHero: 330, camFov: 28, camTiltMin: 30, camTiltMax: 55,
};

// GREY.md order 4 — the COLOUR MODE palette (?look=colour). Nothing reads
// this without the flag; without it the page stays exactly grey.
export const COLOUR = {
  // walls per building, seeded for homes (falu red dominates, ochre second,
  // white and grey rare, pale green rarest)
  wall: [0x7a2f26, 0xd9b26a, 0xe9e6dc, 0x9a9a94, 0xb9c0a4],
  trim: 0xe9e6dc,          // white trim and window frames
  glass: 0x3d4a56,         // dark blue-grey
  roofTile: 0x9c5a44,      // roofs.json veg over 0.6 = unreliable -> tile
  // ground from the splat maps
  sand: 0xd8c8a4,          // sand paths
  grass: 0x9aa06a,         // dry grass
  forest: 0x7d7a55,        // pine-forest floor
  granite: 0x9c928a,       // shore granite
  sea: 0x2f5d6b,
  // warm sun, soft blue shadow
  sun: 0xffd9a4,
  hemiSky: 0xcfe0f0,
  hemiGround: 0x8e9aa6,
  // named buildings: the real wall colour read off
  // sandhamn_blender/refs/<name>/OBSERVED.md, keyed by the exact
  // buildings.json name (exact match only: "Sandhamns värdshus Holken"
  // is NOT the värdshus). A named building with no entry is seeded.
  namedWall: {
    'Sandhamn Seglarhotell / Sandhamns Hotell': 0x7a2f26, // refs/hotell: Falu-red boarding
    'Sandhamns skola': 0xe7dcb8,                          // refs/skola: pale yellow/cream boarding
    'Sandhamns värdshus': 0xd9b26a,                       // refs/vardshus: mustard yellow
    'Sands Hotell': 0x9a9a94,                             // refs/sands: mid grey render
    'Sandhamns tullhus': 0xd9b26a,                        // refs/tullhus: warm yellow ochre
    'Dykarbaren': 0xe7dcb8,                               // refs/dykarbaren: pale cream
    'Sandhamns kapell': 0xe9e6dc,                         // refs/kapell: weathered white
    'Sandhamns bageri': 0x7a2f26,                         // refs/bageri: falu-red boards
  },
};
// the seeded wall colour of one house: r1 in [0,1) picks the family
export function summerWall(r1) {
  const W = COLOUR.wall;
  return r1 < 0.46 ? W[0] : r1 < 0.72 ? W[1] : r1 < 0.86 ? W[2] : r1 < 0.95 ? W[3] : W[4];
}
