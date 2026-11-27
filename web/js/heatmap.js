// Heatmap: splats points into a density grid in minimap-UV space, then colourises it.
// The grid is independent of screen zoom, so it is built once per selection and just scaled when drawn.
import { EVENTS } from './config.js';

const G = 512;                       // grid resolution (cells per side)
const KIND_OF = Object.fromEntries(EVENTS.map(e => [e.code, e.kind]));

// colour ramp: transparent -> indigo -> magenta -> orange -> pale yellow
const STOPS = [
  [0.00, 40, 20, 120, 0], [0.12, 60, 30, 150, 110], [0.35, 190, 40, 130, 190],
  [0.65, 255, 120, 40, 225], [1.00, 255, 245, 160, 245],
];
const LUT = new Uint8ClampedArray(256 * 4);
for (let i = 0; i < 256; i++) {
  const t = i / 255; let k = 0;
  while (k < STOPS.length - 2 && t > STOPS[k + 1][0]) k++;
  const a = STOPS[k], b = STOPS[k + 1], f = (t - a[0]) / (b[0] - a[0]);
  for (let c = 0; c < 4; c++) LUT[i * 4 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
}

/** Collects the points for one heatmap mode. Returns a flat [u, v, u, v, ...] array. */
export function collectPoints(matches, mode, { humans, bots }) {
  const pts = [];
  for (const m of matches) {
    for (const pl of m.players) {
      if (pl.bot ? !bots : !humans) continue;
      if (mode === 'traffic') {
        const p = pl.p;
        for (let i = 0; i < p.length; i += 3) pts.push(p[i + 1], p[i + 2]);
      } else {
        const want = mode === 'kills' ? 'kill' : mode === 'deaths' ? 'death' : 'loot';
        const e = pl.e;
        for (let i = 0; i < e.length; i += 4) if (KIND_OF[e[i + 3]] === want) pts.push(e[i + 1], e[i + 2]);
      }
    }
  }
  return pts;
}

/** Builds an offscreen canvas holding the coloured heatmap. radius is in grid cells. */
export function buildHeat(pts, radius) {
  const grid = new Float32Array(G * G);
  const r = Math.round(radius), sigma = r / 2.2;
  const kern = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const d2 = dx * dx + dy * dy;
    if (d2 <= r * r) kern.push(dx, dy, Math.exp(-d2 / (2 * sigma * sigma)));
  }
  for (let i = 0; i < pts.length; i += 2) {
    const cx = Math.floor(pts[i] * (G - 1)), cy = Math.floor(pts[i + 1] * (G - 1));
    for (let k = 0; k < kern.length; k += 3) {
      const x = cx + kern[k], y = cy + kern[k + 1];
      if (x >= 0 && x < G && y >= 0 && y < G) grid[y * G + x] += kern[k + 2];
    }
  }
  // normalise on the 99th percentile of non-empty cells so one outlier cell doesn't flatten everything
  const vals = [];
  for (let i = 0; i < grid.length; i++) if (grid[i] > 0.01) vals.push(grid[i]);
  vals.sort((a, b) => a - b);
  const hi = vals.length ? vals[Math.floor(vals.length * 0.99)] || vals[vals.length - 1] : 1;
  const cv = document.createElement('canvas'); cv.width = cv.height = G;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(G, G);
  for (let i = 0; i < grid.length; i++) {
    const t = Math.min(1, grid[i] / hi), li = Math.round(Math.sqrt(t) * 255) * 4;  // sqrt lifts faint areas
    img.data[i * 4] = LUT[li]; img.data[i * 4 + 1] = LUT[li + 1]; img.data[i * 4 + 2] = LUT[li + 2];
    img.data[i * 4 + 3] = grid[i] < 0.01 ? 0 : LUT[li + 3];
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: cv, count: pts.length / 2 };
}
