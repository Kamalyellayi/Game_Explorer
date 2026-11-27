# Architecture

## What I built it with, and why

A **static site**: plain HTML/CSS/ES modules with Canvas 2D, fed by JSON that a one-off Python script builds from the parquet files. The whole dataset is small (87k rows, **1.5 MB of JSON** plus three 2048px WebP minimaps at ~0.5 MB), so a backend, database or framework would add moving parts without adding capability. Everything runs client-side, deploys by dropping a folder on Vercel/Netlify, has no env vars, and can't go down. Canvas rather than SVG/DOM because a map can hold thousands of markers and a 60 fps playback loop.

## How data flows

```
 *.nakama-0 parquet (1,243 files)
   │  scripts/build_data.py
   │   · read each file, decode `event` bytes → str, drop exact duplicate rows (1,420)
   │   · classify human/bot from user_id (numeric = bot)
   │   · project world (x,z) → minimap UV (below), quantise to 1/10,000
   │   · time → seconds since the first event in that match
   │   · positions kept as one flat array [t,u,v,…], events as [t,u,v,code,…]
   ▼
 web/data/index.json  (one row per match: map, day, duration, counts → filters + match list)
 web/data/<Map>.json  (all matches of one map, loaded when the tab is opened)
   │  js/data.js  → typed arrays
   ▼
 js/main.js  state (map, days, match, filters, layers, time) → "selection" = list of matches on screen
   ├─ js/heatmap.js  selection → points → 512² density grid (Gaussian splat) → colour ramp → offscreen canvas
   └─ js/view.js     minimap + heatmap + paths (up to time t) + markers + player heads, redrawn on demand
```

The browser loads `index.json` (170 KB) first, then one map file (100–940 KB) on demand. Heatmaps are built in UV space, once per selection, and just rescaled when you zoom.

## How game coordinates become minimap pixels

This is the part the data README defines per map as `scale` and `origin (x, z)`:

```
u = (x − originX) / scale          v = (z − originZ) / scale          # world → 0..1
pixel_x = u · width                pixel_y = (1 − v) · height         # image y points down
```

* **Only `x` and `z` are used.** `y` is elevation and is ignored for 2D.
* **I never hard-code 1024.** The README says the minimaps are 1024², but the supplied files are 4320², 2160×2158 and 9000² px. The build step therefore stores positions as normalised UV (already y-flipped) and the renderer multiplies by whatever size it draws. The images are resized to 2048 px for the web without touching any coordinates. (GrandRift is 2160×2158; I treat it as square, which is a 0.1% error, about one pixel.)
* **Verified, not assumed.** All 89k points land inside [0,1]² for every map (0 out-of-bounds), and when overlaid on the minimaps, walking samples follow roads and bridges and avoid rocks, cliffs and water on all three maps. A transposed axis or missing flip would have been obvious.

## Assumptions where the data was ambiguous

| Issue | What I found | What I did |
|---|---|---|
| `ts` | README says milliseconds *elapsed in the match*. Values are ~1.77 × 10⁹ and sampled 5 apart, i.e. Unix **seconds** (9 Feb 23:58 → 14 Feb 15:01 UTC) | Treat as seconds; match time = `ts − min(ts)` over all files of that match |
| "Date" | Folder = day. 5 matches' start time falls on a neighbouring UTC day | Use the folder name as the date |
| Bot detection | Numeric `user_id` = bot. But 3 numeric ids emit `Position` (636 rows), not `BotPosition` | Classify by `user_id`, never by event name |
| Event ownership | `BotKill`/`BotKilled` also occur in bot files. A bot's `BotKilled` is its last event 99.7% of the time; its `BotKill` is mid-path | Events are the **owner's** perspective: Kill = owner killed, Killed = owner died. Tooltips say "Bot was killed" for bot-owned rows. Heatmaps follow the Humans/Bots toggles, so "human kills only" is one click |
| Duplicates | 1,420 rows (1.6%) repeat (same file, ts, event, x, z), mostly `Loot` | Dropped |
| Coverage | Only 1.56 files/match: 779 of 796 matches have exactly one human file, and only 52 matches have any bot file. In all 3 matches with a human-vs-human event the opponent's file is missing | Show what exists; note in the UI/insights that PvP and bot paths are under-represented |
| After death | A death ends the journey (≤ 1 s of data follows) | Heads disappear 30 s after the last sample; death markers stay |
| Extraction | No extract event exists, so "survived" is not observable | Not inferred anywhere |
| Position gaps | Samples every 5 s (sometimes 10–25 s) | Linear interpolation for the animated head only; drawn paths use raw samples |

## Trade-offs

| Decision | Alternatives considered | Why |
|---|---|---|
| Static JSON, no backend | FastAPI + DuckDB/Parquet in the browser | 1.5 MB total; zero ops; instant filters. Cost: re-run the build if data changes |
| One JSON per map, loaded on demand | One file per match; one big file | Heatmaps and "all matches" need whole-map data; per-match files would mean hundreds of requests |
| Integer-quantised UV (1/10,000) and flat arrays | Floats / objects per point | ~3× smaller; resolution ≈ 0.1 world unit, far below the 5 s sampling noise |
| Vanilla JS + Canvas | React/Vite, Deck.gl, Leaflet | No toolchain to break at review time; fastest to ship; Canvas handles the load. Cost: hand-written UI state |
| Hide paths above 60 matches (12 with heatmap on) | Draw everything | 566 overlapping polylines are unreadable; the heatmap answers that question better |
| Heatmap on a 512² grid with Gaussian splat + percentile normalisation | Per-frame canvas gradients; binned hex grid | Built once, resolution-independent, one outlier cell can't wash out the rest |
| Pure-Python parquet fallback | Require pyarrow | pyarrow wasn't installable in my build sandbox; script prefers pyarrow when present |
