// Data access: fetches the pre-built JSON and caches it. Nothing here touches the DOM.

let indexPromise = null;
const mapCache = new Map();

export function loadIndex() {
  indexPromise ??= fetch('data/index.json').then(r => {
    if (!r.ok) throw new Error('Could not load data/index.json — did you run scripts/build_data.py?');
    return r.json();
  }).then(j => j.matches);
  return indexPromise;
}

/** Loads one map's matches and unpacks the flat arrays into typed arrays with UV in 0..1 (y-down). */
export function loadMap(mapId) {
  if (!mapCache.has(mapId)) {
    mapCache.set(mapId, fetch(`data/${mapId}.json`).then(r => r.json()).then(j => {
      const q = j.q, byId = new Map();
      for (const m of j.matches) {
        m.maxT = m.dur;
        for (const pl of m.players) {
          const p = pl.p, e = pl.e;
          pl.p = Float32Array.from(p, (v, i) => (i % 3 === 0 ? v : v / q));
          pl.e = Float32Array.from(e, (v, i) => (i % 4 === 0 || i % 4 === 3 ? v : v / q));
          pl.tEnd = p.length ? p[p.length - 3] : 0;
        }
        byId.set(m.id, m);
      }
      return { matches: j.matches, byId };
    }));
  }
  return mapCache.get(mapId);
}

export function loadImage(mapId) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error(`Could not load minimap for ${mapId}`));
    img.src = `maps/${mapId}.webp`;
  });
}
