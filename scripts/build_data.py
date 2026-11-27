#!/usr/bin/env python3
"""
Build step: raw LILA BLACK parquet telemetry  ->  compact JSON the browser can load directly.

    python scripts/build_data.py [path/to/player_data] [--out web]

Outputs
    web/data/index.json          one row per match (filters + match picker, ~100 KB)
    web/data/<MapId>.json        all matches for one map, columnar + integer-quantised
    web/data/maps.json           per-map calibration (scale / origin), kept for reference
    web/maps/<MapId>.webp        minimap resized to 2048px

Everything the frontend draws is already projected to normalised minimap UV (0..1, y-down),
so the browser never needs the world-coordinate config and works with any minimap resolution.
"""
import glob, json, os, sys
from collections import defaultdict, Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

# ---------------------------------------------------------------- parquet reading
try:                                            # preferred: pyarrow
    import pyarrow.parquet as pq

    def read_cols(path):
        return pq.read_table(path).to_pydict()
except ImportError:                             # fallback: tiny pure-python reader (snappy + PLAIN/RLE_DICT)
    from pq_mini import read_file as read_cols


def s(v):  # bytes -> str
    return v.decode("utf-8") if isinstance(v, (bytes, bytearray)) else v


# ---------------------------------------------------------------- map calibration (from the data README)
MAPS = {
    "AmbroseValley": dict(scale=900,  ox=-370, oz=-473, img="AmbroseValley_Minimap.png"),
    "GrandRift":     dict(scale=581,  ox=-290, oz=-290, img="GrandRift_Minimap.png"),
    "Lockdown":      dict(scale=1000, ox=-500, oz=-500, img="Lockdown_Minimap.jpg"),
}
Q = 10000  # UV quantisation: 1 unit = 1/10000 of the map width (~0.1 world units)


def project(map_id, x, z):
    """world (x, z) -> normalised minimap (u, v_down) in [0,1].  y (elevation) is ignored."""
    m = MAPS[map_id]
    u = (x - m["ox"]) / m["scale"]
    v = (z - m["oz"]) / m["scale"]
    return u, 1.0 - v                            # image y grows downward


EVENT_CODE = {"Kill": 0, "Killed": 1, "BotKill": 2, "BotKilled": 3, "KilledByStorm": 4, "Loot": 5}
POSITION = {"Position", "BotPosition"}


def is_bot(user_id):
    return user_id.isdigit()                     # humans are UUIDs, bots are short numeric ids


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    out = "web"
    if "--out" in sys.argv:
        out = sys.argv[sys.argv.index("--out") + 1]
        args = [a for a in args if a != out]
    root = args[0] if args else os.path.join(HERE, "..", "raw_data", "player_data")
    out = out if os.path.isabs(out) else os.path.join(HERE, "..", out)
    files = sorted(glob.glob(os.path.join(root, "February_*", "*")))
    files = [f for f in files if not f.endswith(".md")]
    print(f"{len(files)} files under {root}")

    # ---- 1. read + normalise every file ------------------------------------------------------
    stats = Counter()
    matches = defaultdict(lambda: dict(players={}, map=None, days=Counter()))
    for f in files:
        c = read_cols(f)
        n = len(c["ts"])
        if n == 0:
            stats["empty_file"] += 1
            continue
        uid, mid, map_id = s(c["user_id"][0]), s(c["match_id"][0]), s(c["map_id"][0])
        mid = mid.replace(".nakama-0", "")
        day = os.path.basename(os.path.dirname(f)).replace("February_", "")
        m = matches[mid]
        m["map"] = map_id
        m["days"][day] += 1
        seen, rows = set(), []
        for i in range(n):
            ev = s(c["event"][i])
            key = (c["ts"][i], ev, round(c["x"][i], 3), round(c["z"][i], 3))
            if key in seen:                       # exact duplicate rows exist in the raw data
                stats["duplicate_rows_dropped"] += 1
                continue
            seen.add(key)
            rows.append((int(c["ts"][i]), ev, float(c["x"][i]), float(c["z"][i])))
        rows.sort(key=lambda r: r[0])
        m["players"][uid] = rows
        stats["rows_kept"] += len(rows)

    # ---- 2. per-match normalisation + serialisation ------------------------------------------
    per_map, index = defaultdict(list), []
    for mid, m in matches.items():
        map_id = m["map"]
        t0 = min(r[0] for rows in m["players"].values() for r in rows)
        t1 = max(r[0] for rows in m["players"].values() for r in rows)
        players, counts, n_h, n_b = [], Counter(), 0, 0
        for uid, rows in sorted(m["players"].items(), key=lambda kv: (is_bot(kv[0]), kv[0])):
            bot = is_bot(uid)
            n_b += bot
            n_h += (not bot)
            p, e = [], []
            for ts, ev, x, z in rows:
                u, v = project(map_id, x, z)
                if not (0 <= u <= 1 and 0 <= v <= 1):
                    stats["out_of_bounds_dropped"] += 1
                    continue
                t = ts - t0                       # seconds since the first event of the match
                qu, qv = round(u * Q), round(v * Q)
                if ev in POSITION:                # classify by id, not event name (some numeric ids emit 'Position')
                    p += [t, qu, qv]
                elif ev in EVENT_CODE:
                    e += [t, qu, qv, EVENT_CODE[ev]]
                    counts[ev] += 1
                else:
                    stats["unknown_event:" + ev] += 1
            players.append(dict(id=uid, bot=int(bot), p=p, e=e))
        day = m["days"].most_common(1)[0][0]
        per_map[map_id].append(dict(id=mid, day=int(day), t0=t0, dur=t1 - t0, players=players))
        index.append(dict(id=mid, map=map_id, day=int(day), t0=t0, dur=t1 - t0, humans=n_h, bots=n_b,
                          pos=sum(len(p["p"]) // 3 for p in players),
                          ev={k: counts.get(k, 0) for k in EVENT_CODE}))

    # ---- 3. write ----------------------------------------------------------------------------
    os.makedirs(os.path.join(out, "data"), exist_ok=True)
    os.makedirs(os.path.join(out, "maps"), exist_ok=True)
    index.sort(key=lambda r: (r["day"], r["t0"]))

    def dump(o):
        return json.dumps(o, separators=(",", ":"))

    open(os.path.join(out, "data", "index.json"), "w").write(dump(dict(matches=index)))
    for map_id, recs in per_map.items():
        recs.sort(key=lambda r: r["t0"])
        open(os.path.join(out, "data", f"{map_id}.json"), "w").write(dump(dict(map=map_id, q=Q, matches=recs)))
    open(os.path.join(out, "data", "maps.json"), "w").write(
        dump({k: dict(scale=v["scale"], originX=v["ox"], originZ=v["oz"]) for k, v in MAPS.items()}))

    # minimaps (optional: only if Pillow + the minimap folder exist)
    try:
        from PIL import Image
        Image.MAX_IMAGE_PIXELS = None
        for map_id, m in MAPS.items():
            src = os.path.join(root, "minimaps", m["img"])
            if not os.path.exists(src):
                print("  (minimap not found:", src, ")")
                continue
            im = Image.open(src).convert("RGB")
            w, h = im.size
            k = 2048 / max(w, h)
            im = im.resize((round(w * k), round(h * k)), Image.LANCZOS)
            im.save(os.path.join(out, "maps", f"{map_id}.webp"), quality=80, method=6)
            print(f"  minimap {map_id}: {w}x{h} -> {im.size}")
    except ImportError:
        print("Pillow not installed - skipped minimap resize")

    print(dict(stats))
    print(f"{len(index)} matches written")


if __name__ == "__main__":
    main()
