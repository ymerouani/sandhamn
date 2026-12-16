// Interface texts. English filled; Swedish carries the same keys (sv values
// fall back to English when empty). No facts live here — facts come from
// data/layers.json unchanged.

export const LANG = 'sv';

export const STR = {
  en: {
    appTitle: 'The context layers of Sandhamn',
    layersTitle: 'Layers',
    hintStart: 'Switch on a layer. Click what lights up.',
    wholeIsland: 'The whole island',
    onMap: 'On the map',
    alsoHere: 'Also belongs here',
    fromLayer: 'From the layer',
    keyTitle: 'Show the fact and its source',
    notKnown: 'What is not known',
    sourceLead: 'Source: ',
    pageShort: 'p.',
    notPublic: 'not public; ask the lecturer',
    originalBtn: 'Original words',
    checked: 'checked',
    certConfirmed: 'confirmed',
    certOne: 'one source',
    certDisagree: 'sources disagree',
    certHConfirmed: 'Several sources agree on this.',
    certHOne: 'Only one source was found for this.',
    certHDisagree: 'The sources do not say the same thing.',
    closeBtn: 'Close',
    playBtn: 'Play',
    pauseBtn: 'Pause',
    aiBtn: 'About this map',
    homeBtn: 'Show the village',
    aiText: 'The island and this page were built with AI from open map and laser data. Facts were checked against the sources shown. Confirmed = several sources. Buildings show what is known from photos; details may be wrong. Found something wrong? Good: tell us in class.',
    welterRef: 'The lecture uses Welter, F. (2011). Contextualizing entrepreneurship: conceptual challenges and ways forward. Entrepreneurship Theory and Practice, 35(1), 165-184.',
    allSources: 'All sources',
    moreFacts: 'facts at this place',
    yearWord: 'Year',
    legendOff: 'hidden',
    escHint: 'Esc closes',
    copied: 'Copied',
  },
  sv: {
    appTitle: 'Sandhamns kontextlager',
    layersTitle: 'Lager',
    hintStart: 'Slå på ett lager. Klicka på det som lyser. Sandhamn är byn, Sandön är ön.',
    wholeIsland: 'Hela ön',
    onMap: 'På kartan',
    alsoHere: 'Hör också hit',
    fromLayer: 'Från lagret',
    keyTitle: 'Visa fakta och källa',
    notKnown: 'Vad som inte är känt',
    sourceLead: 'Källa: ',
    pageShort: 's.',
    originalBtn: 'Originalord',
    checked: 'kontrollerad',
    certConfirmed: 'bekräftad',
    certOne: 'en källa',
    certDisagree: 'källorna motsäger varandra',
    certHConfirmed: 'Flera källor är överens om detta.',
    certHOne: 'Endast en källa hittades.',
    notPublic: 'inte offentlig; fråga lektorn',
    certHDisagree: 'Källorna säger inte samma sak.',
    closeBtn: 'Stäng',
    playBtn: 'Spela',
    pauseBtn: 'Paus',
    aiBtn: 'Om kartan',
    homeBtn: 'Visa byn',
    aiText: 'Ön och den här sidan byggdes med AI från öppna kart- och laserdata. Fakta kontrollerades mot källorna som visas. Bekräftad = flera källor. En källa = vi hittade bara en; det betyder inte att den är fel. OpenStreetMap ritas av frivilliga, Lantmäteriets karta är den officiella. Byggnader visar vad som syns från foton; detaljer kan vara fel. Hittade du något fel? Bra: säg det i klassen.',
    welterRef: 'Föreläsningen bygger på Welter, F. (2011). Contextualizing entrepreneurship: conceptual challenges and ways forward. Entrepreneurship Theory and Practice, 35(1), 165-184.',
    allSources: 'Alla källor',
    moreFacts: 'fakta på denna plats',
    yearWord: 'År',
    legendOff: 'dold',
    escHint: 'Esc stänger',
    copied: 'Kopierad',
  },
};

// sv keys exist for every en key (kept honest: missing values fall back).
for (const k of Object.keys(STR.en)) if (!(k in STR.sv)) STR.sv[k] = '';

export function t(key, vars) {
  let s = STR[LANG][key] || STR.en[key] || key;
  if (vars) for (const k of Object.keys(vars)) s = s.replaceAll('{' + k + '}', String(vars[k]));
  return s;
}

// Line icons, 20x20 viewBox, stroke only — drawn here, nowhere else.
export const ICONS = {
  boat: 'M3.5 12.5h13l-2 4h-9zM10 4.5v8M10 5.5l4.5 5H10',
  road: 'M6 17.5L8.5 3.5M14 17.5L11.5 3.5M10 5.5v2M10 10v2M10 14.5v2',
  signal: 'M10 14.2a1.4 1.4 0 1 0 .01 0M6.8 10.8a4.6 4.6 0 0 1 6.4 0M4.4 8.4a8 8 0 0 1 11.2 0M10 15.5v2.5',
  school: 'M10 4L2.5 7.8 10 11.6l7.5-3.8zM6 9.8v4c0 1.3 1.9 2.4 4 2.4s4-1.1 4-2.4v-4M17.5 7.8v4.5',
  bed: 'M3 16.5V5.5M3 11h10.5a3.5 3.5 0 0 1 3.5 3.5v2M3 14h15M6.5 11V8.5h3.5V11',
  work: 'M4 7.5L5 3.5h10l1 4M5.5 7.5v9h9v-9M8.5 16.5v-4.5h3v4.5',
  home: 'M3.5 9.8L10 4l6.5 5.8M5.5 8.8v7.5h9V8.8M8.5 16.3v-4h3v4',
  drop: 'M10 3.2s5 5.6 5 8.8a5 5 0 0 1-10 0c0-3.2 5-8.8 5-8.8z',
  rules: 'M5.5 3h6.2L14.5 6v11h-9zM8 8.5h4.5M8 11.5h4.5M8 14.5h3',
  people: 'M7.5 8a1.9 1.9 0 1 0 .01 0M3.8 16.5c0-2.4 1.7-4 3.7-4s3.7 1.6 3.7 4M12.8 8.4a1.7 1.7 0 1 0 .01 0M13.3 12.6c1.9.3 3 1.7 3 3.4',
  clock: 'M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0M10 10V6.8M10 10l3.4 2.1',
  question: 'M10 14.2c0-1.6 2.6-1.9 2.6-4a2.7 2.7 0 1 0-5.3.6M10 16.6a.8.8 0 1 0 .01 0',
  idea: 'M10 3.4a4.6 4.6 0 0 1 2.7 8.3c-.6.5-.9 1.1-.9 1.9H8.2c0-.8-.3-1.4-.9-1.9A4.6 4.6 0 0 1 10 3.4zM8.4 16.6h3.2',
  sun: 'M6.8 10a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0 -6.4 0M10 2.2v2.2M10 15.6v2.2M2.2 10h2.2M15.6 10h2.2M4.5 4.5l1.6 1.6M13.9 13.9l1.6 1.6M15.5 4.5l-1.6 1.6M6.1 13.9l-1.6 1.6',
};

// Layer id -> icon (TASK_NOW 8): asked gets its own light bulb, seasons its sun;
// the data still names the older icons for these two layers.
export const LAYER_ICON = { asked: 'idea', seasons: 'sun' };

export function iconSVG(name, cls) {
  const d = ICONS[name] || ICONS.rules;
  return `<svg class="${cls || 'ic'}" viewBox="0 0 20 20" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
