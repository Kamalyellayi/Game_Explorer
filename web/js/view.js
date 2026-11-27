// MapView: draws the minimap, heatmap, paths and markers on one canvas, and handles pan / zoom / hover.
// All data arrives in normalised minimap UV (0..1, y-down), so screen = origin + uv * size.
import { COLORS, EVENT_BY_CODE } from './config.js';

const DARK = '#0e1217';

/** Draws one event glyph centred on (x, y). Also used for the legend icons. */
export function drawMarker(ctx, x, y, r, color, shape) {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = DARK;
  ctx.fillStyle = color;
  ctx.beginPath();
  switch (shape) {
    case 'star':
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.48 : r * 1.15;
        ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath(); ctx.stroke(); ctx.fill();
      break;
    case 'triangle':
      ctx.moveTo(0, -r * 1.1); ctx.lineTo(r * 1.0, r * 0.8); ctx.lineTo(-r * 1.0, r * 0.8);
      ctx.closePath(); ctx.stroke(); ctx.fill();
      break;
    case 'bolt': {
      const pts = [[0.15, -1.15], [-0.65, 0.15], [-0.05, 0.15], [-0.25, 1.15], [0.65, -0.25], [0.05, -0.25]];
      pts.forEach(([px, py], i) => ctx[i ? 'lineTo' : 'moveTo'](px * r, py * r));
      ctx.closePath(); ctx.stroke(); ctx.fill();
      break;
    }
    case 'cross':
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = DARK; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = color; ctx.stroke();
      ctx.beginPath(); const k = r * 0.5;
      ctx.moveTo(-k, -k); ctx.lineTo(k, k); ctx.moveTo(k, -k); ctx.lineTo(-k, k);
      ctx.lineWidth = 1.8; ctx.stroke();
      break;
    case 'diamond':
    default:
      r *= 0.8;
      ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0);
      ctx.closePath(); ctx.lineWidth = 1.2; ctx.stroke(); ctx.fill();
  }
  ctx.restore();
}

/** Index of the last sample (stride 3) with time <= t, or -1. */
function lastIdx(p, t) {
  let lo = 0, hi = p.length / 3 - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (p[mid * 3] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export class MapView {
  constructor(canvas, onHover) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.onHover = onHover;
    this.img = null;
    this.scene = null;
    this.view = { x: 0, y: 0, s: 600 };   // origin in CSS px, image size in CSS px
    this.fitS = 600;
    this.hits = [];
    this.pointers = new Map();
    this.dirty = true;
    this.padBottom = 104;                 // keep the minimap clear of the timeline dock
    this.bg = '#060a10'; this.light = false;
    this._bind();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  setImage(img) { this.img = img; this.fit(); }
  setTheme(bg, light) { this.bg = bg; this.light = light; this.invalidate(); }
  setScene(scene) { this.scene = scene; this.invalidate(); }
  invalidate() { this.dirty = true; }

  fit() {
    const w = this.w || this.cv.clientWidth, h = this.h || this.cv.clientHeight;
    const s = Math.max(120, Math.min(w - 24, h - this.padBottom - 24));
    this.fitS = s;
    this.view = { s, x: (w - s) / 2, y: (h - this.padBottom - s) / 2 + 12 };
    this.invalidate();
  }

  zoomBy(f, cx = this.w / 2, cy = (this.h - this.padBottom) / 2) {
    const v = this.view;
    const s = Math.min(this.fitS * 12, Math.max(this.fitS * 0.6, v.s * f)), k = s / v.s;
    v.x = cx - (cx - v.x) * k; v.y = cy - (cy - v.y) * k; v.s = s;
    this.invalidate();
  }

  _resize() {
    const dpr = window.devicePixelRatio || 1;
    this.w = this.cv.clientWidth; this.h = this.cv.clientHeight;
    this.cv.width = Math.round(this.w * dpr); this.cv.height = Math.round(this.h * dpr);
    this.dpr = dpr;
    if (!this._fitted && this.img) { this.fit(); this._fitted = true; }
    this.invalidate();
  }

  _bind() {
    const cv = this.cv;
    new ResizeObserver(() => { const first = !this.w; this._resize(); if (first) this.fit(); }).observe(cv);
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect();
      this.zoomBy(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      cv.classList.add('dragging');
    });
    cv.addEventListener('pointermove', (e) => {
      const prev = this.pointers.get(e.pointerId);
      if (prev) {
        if (this.pointers.size === 1) {
          this.view.x += e.clientX - prev.x; this.view.y += e.clientY - prev.y; this.invalidate();
        } else if (this.pointers.size === 2) {   // pinch
          const other = [...this.pointers.entries()].find(([id]) => id !== e.pointerId)[1];
          const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
          const d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          const r = cv.getBoundingClientRect();
          if (d0 > 0) this.zoomBy(d1 / d0, (e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top);
        }
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.onHover(null);
      } else {
        const r = cv.getBoundingClientRect();
        this.onHover(this._hit(e.clientX - r.left, e.clientY - r.top));
      }
    });
    const up = (e) => { this.pointers.delete(e.pointerId); if (!this.pointers.size) cv.classList.remove('dragging'); };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', () => this.onHover(null));
    cv.addEventListener('dblclick', () => this.fit());
  }

  _hit(mx, my) {
    let best = null, bd = 11 * 11;
    for (const h of this.hits) {
      const d = (h.x - mx) ** 2 + (h.y - my) ** 2;
      if (d < bd) { bd = d; best = h; }
    }
    return best && { ...best, mx, my };
  }

  _loop() {
    if (this.dirty && this.w) { this.dirty = false; this._draw(); }
    requestAnimationFrame(this._loop);
  }

  // ------------------------------------------------------------------ drawing
  _draw() {
    const { ctx, view: v, scene: sc } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = this.bg; ctx.fillRect(0, 0, this.w, this.h);
    this.hits = [];
    if (!this.img) return;
    ctx.imageSmoothingQuality = 'high';
    const rr = Math.max(6, v.s * 0.012);          // soft corners + shadow so the map reads as a card in both themes
    ctx.save();
    if (this.light) { ctx.shadowColor = 'rgba(24,38,66,.28)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 6; }
    ctx.beginPath(); ctx.roundRect(v.x, v.y, v.s, v.s, rr); ctx.fillStyle = '#05080c'; ctx.fill();
    ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.roundRect(v.x, v.y, v.s, v.s, rr); ctx.clip();
    ctx.drawImage(this.img, v.x, v.y, v.s, v.s);
    ctx.restore();
    if (!sc) return;

    if (sc.heat) {
      ctx.save(); ctx.globalAlpha = sc.heat.opacity; ctx.imageSmoothingEnabled = true;
      ctx.drawImage(sc.heat.canvas, v.x, v.y, v.s, v.s); ctx.restore();
    }
    if (sc.layers.paths && sc.matches.length <= sc.pathLimit) this._paths(sc);
    if (sc.layers.markers && sc.matches.length <= sc.markerLimit) this._markers(sc);
    if (sc.layers.paths && sc.matches.length <= sc.headLimit) this._heads(sc);
  }

  _each(sc, fn) {
    for (const m of sc.matches) for (const pl of m.players) {
      if (pl.bot ? !sc.bots : !sc.humans) continue;
      fn(pl, m);
    }
  }

  _paths(sc) {
    const { ctx, view: v } = this, n = sc.matches.length;
    const single = n === 1;
    const alphaTrail = single ? 0.95 : Math.max(0.28, Math.min(0.8, 1.6 / Math.sqrt(n)));
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    this._each(sc, (pl) => {
      const p = pl.p; if (p.length < 6) return;
      const last = Math.min(lastIdx(p, sc.t), p.length / 3 - 1);
      const col = pl.bot ? COLORS.bot : COLORS.human;
      ctx.setLineDash(pl.bot ? [6, 4] : []);
      if (single) {            // ghost of the whole journey so the player can see where it goes next
        ctx.globalAlpha = 0.2; ctx.strokeStyle = col; ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (let i = 0; i < p.length; i += 3) ctx[i ? 'lineTo' : 'moveTo'](v.x + p[i + 1] * v.s, v.y + p[i + 2] * v.s);
        ctx.stroke();
      }
      if (last < 0) return;
      ctx.globalAlpha = alphaTrail; ctx.strokeStyle = col; ctx.lineWidth = single ? (pl.bot ? 2 : 2.6) : 1.4;
      ctx.beginPath();
      for (let i = 0; i <= last; i++) ctx[i ? 'lineTo' : 'moveTo'](v.x + p[i * 3 + 1] * v.s, v.y + p[i * 3 + 2] * v.s);
      const h = this._headPos(pl, sc.t);
      if (h && last < p.length / 3 - 1) ctx.lineTo(v.x + h[0] * v.s, v.y + h[1] * v.s);
      ctx.stroke();
    });
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }

  /** Interpolated position of a player at time t, or null if they have no samples yet / are done. */
  _headPos(pl, t) {
    const p = pl.p, i = lastIdx(p, t);
    if (i < 0) return null;
    if (i >= p.length / 3 - 1) return t - p[i * 3] <= 30 ? [p[i * 3 + 1], p[i * 3 + 2]] : null;
    const t0 = p[i * 3], t1 = p[i * 3 + 3], f = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
    return [p[i * 3 + 1] + (p[i * 3 + 4] - p[i * 3 + 1]) * f, p[i * 3 + 2] + (p[i * 3 + 5] - p[i * 3 + 2]) * f];
  }

  _heads(sc) {
    const { ctx, view: v } = this;
    this._each(sc, (pl, m) => {
      const h = this._headPos(pl, sc.t); if (!h) return;
      const x = v.x + h[0] * v.s, y = v.y + h[1] * v.s;
      ctx.lineWidth = 2; ctx.strokeStyle = '#06141a';
      if (pl.bot) {
        ctx.fillStyle = COLORS.bot; ctx.fillRect(x - 4.5, y - 4.5, 9, 9); ctx.strokeRect(x - 4.5, y - 4.5, 9, 9);
      } else {
        ctx.fillStyle = COLORS.human; ctx.beginPath(); ctx.arc(x, y, 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();
      }
      this.hits.push({ x, y, kind: 'player', bot: pl.bot, id: pl.id, matchId: m.id });
    });
  }

  _markers(sc) {
    const { ctx, view: v } = this;
    const zoom = v.s / this.fitS, r = Math.max(5, Math.min(11, 5.5 + Math.log2(zoom) * 1.6));
    const order = [5, 2, 0, 3, 1, 4];                  // loot at the bottom, deaths on top
    const batches = order.map(() => []);
    this._each(sc, (pl, m) => {
      const e = pl.e;
      for (let i = 0; i < e.length; i += 4) {
        const code = e[i + 3];
        if (e[i] > sc.t || !sc.events.has(code)) continue;
        batches[order.indexOf(code)].push([v.x + e[i + 1] * v.s, v.y + e[i + 2] * v.s, code, e[i], pl, m]);
      }
    });
    order.forEach((code, bi) => {
      const def = EVENT_BY_CODE[code], rr = code === 5 ? r * 0.8 : r;
      for (const [x, y, , t, pl, m] of batches[bi]) {
        if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
        const age = sc.t - t;
        if (code !== 5 && age >= 0 && age < 4 && sc.matches.length <= 8) {   // pulse for fresh events
          ctx.strokeStyle = def.color; ctx.globalAlpha = 1 - age / 4; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(x, y, rr + 4 + age * 5, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
        }
        ctx.globalAlpha = pl.bot ? 0.78 : 1;
        drawMarker(ctx, x, y, rr, def.color, def.shape);
        ctx.globalAlpha = 1;
        this.hits.push({ x, y, kind: 'event', code, t, bot: pl.bot, id: pl.id, matchId: m.id });
      }
    });
  }
}
