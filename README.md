# LILA BLACK · Player Journey Explorer

A browser tool for Level Designers to see how players actually move through LILA BLACK maps: where they walk, loot, fight and die, and which parts of the map nobody visits. It turns 5 days of raw telemetry (1,243 parquet files, 89k events, 796 matches) into an interactive minimap with playback and heatmaps.

**Live tool:** `<game-explorer-q9j6-ho5y6gato-kamal-yellayis-projects.vercel.app>`  ·  **Docs:** [ARCHITECTURE.md](ARCHITECTURE.md) · [INSIGHTS.md](INSIGHTS.md)

![Playback on Lockdown (dark theme)](docs/playback.png)

| Loot heatmap, light theme | Enlarged summary table |
|---|---|
| ![](docs/heatmap-loot.png) | ![](docs/summary-table.png) |

## What you can do

| Need | How |
|---|---|
| Pick a map, date and match | Map tabs (top), date chips, match list (sortable; quick filters such as *Died to storm* or *Human vs human fight*) |
| Tell humans from bots | Humans: solid cyan line + round head. Bots: dashed amber line + square head. Each can be toggled off |
| See what happened | Distinct markers for player kill, player death, bot kill, bot death, storm death and loot. Hover for who/when. Toggle each in the **Events** list |
| Watch a match | Play/pause, 1×–30× speed, scrubbable timeline with kill/death ticks. Space = play/pause, ←/→ = ±5 s |
| Find hot and cold areas | **Heatmap** layer: Traffic, Kills, Deaths, Loot, for one match or for every match matching the filters. Spread and opacity sliders |
| Share a view | The URL always encodes map, match, dates, filter and heatmap, so copy-paste it |

Pan with drag, zoom with the wheel or pinch, double-click to reset. Works on phones (filters live in the ☰ drawer).

**Interface**
* **Light and dark themes**: the sun/moon button in the top bar. It follows your system setting the first time and remembers your choice.
* **Collapsible panels**: every sidebar section (Date, Players, Layers, Events, Matches) folds with its chevron, and the ▯ button hides the whole sidebar to give the map the full width. Layout choices are remembered.
* **Summary dashboard**: totals and an event table for what is on screen. **Minimize** (−) it to a small bar, **enlarge** (⤢) it to a full-size view that adds a sortable table of every matching match (click a row to open that match; Esc restores). The *Summary* button in the top bar hides or shows it.
* **Playback bar**: play/pause, ±5 s steps, scrubber with kill/death ticks, 1×–30× speed.

Large selections stay readable on purpose: above 60 matches individual paths are hidden (use the heatmap), above 25 matches loot markers are hidden (use the Loot heatmap).

## Tech stack

* **Frontend:** plain HTML + CSS + ES modules + Canvas 2D. No framework, no bundler, no build step, no runtime dependencies.
* **Data build:** one Python script (`scripts/build_data.py`) turns the parquet files into static JSON.
* **Hosting:** any static host (Vercel / Netlify / GitHub Pages). **No backend, no env vars.**

## Run locally

```bash
git clone <this repo> && cd lila-journey
python3 -m http.server 8000 --directory web     # or: npx serve web
# open http://localhost:8000
```

The processed data (`web/data/*.json`) and resized minimaps (`web/maps/*.webp`, about 0.5 MB total) are committed, so this is all you need.

## Rebuild the data (only if the raw files change)

```bash
pip install -r requirements.txt
# put the unzipped dataset at raw_data/player_data  (February_10 … February_14, minimaps/)
python3 scripts/build_data.py                    # or: python3 scripts/build_data.py /path/to/player_data
python3 scripts/analyze_insights.py              # reproduces every number in INSIGHTS.md
```

`build_data.py` uses **pyarrow** when installed. Otherwise it falls back to `scripts/pq_mini.py`, a small pure-Python parquet reader (snappy + PLAIN/dictionary encodings) that was used for the committed build because pyarrow could not be installed in the build sandbox. If you run it with pyarrow and get a different row count, please open an issue; both paths are expected to match (1,243 files → 87,684 rows after de-duplication).

## Deploy

* **Vercel:** *New Project → import the repo →* leave the framework preset on "Other" (`vercel.json` already sets the output directory to `web`) → Deploy.
* **Netlify:** *Add new site → import from Git →* publish directory `web` (`netlify.toml` sets it), no build command.
* **GitHub Pages:** serve the `web/` folder (e.g. a Pages workflow publishing `web/`).

## Repo layout

```
web/                 the deployed site
  index.html  css/style.css
  js/main.js         state, sidebar, timeline, playback, URL state
  js/view.js         canvas renderer: minimap, paths, markers, pan/zoom, hover
  js/heatmap.js      density grid + colour ramp
  js/data.js         fetch + unpack JSON            js/config.js  events, colours
  data/              index.json (match list) + one JSON per map
  maps/              minimaps, 2048px WebP
scripts/
  build_data.py      parquet → JSON (the whole data pipeline)
  pq_mini.py, tcompact.py   fallback parquet reader
  analyze_insights.py       numbers behind INSIGHTS.md
```

## Data notes worth knowing

* Bots are identified by a numeric `user_id`; humans by UUID. A few numeric ids emit `Position` instead of `BotPosition`; they are still treated as bots.
* `ts` is **Unix time in seconds** (the README calls it milliseconds). Samples are 5 s apart. Times in the tool are seconds since the first event of the match; clock times shown in the match list are UTC.
* Only 52 of 796 matches have any bot journey file, and 98% of matches have a single human file, so "multi-player" views are sparse. Details and other assumptions are in [ARCHITECTURE.md](ARCHITECTURE.md).
