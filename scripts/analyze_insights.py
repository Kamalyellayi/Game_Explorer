#!/usr/bin/env python3
"""
Reproduces every number quoted in INSIGHTS.md from the built JSON (web/data/*.json).
Needs only numpy.   python scripts/analyze_insights.py
"""
import json, os
from collections import Counter
import numpy as np

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "data")
MAPS = ["AmbroseValley", "GrandRift", "Lockdown"]
EV = {0: "Kill", 1: "Killed", 2: "BotKill", 3: "BotKilled", 4: "KilledByStorm", 5: "Loot"}
DEATHS = {"Killed", "BotKilled", "KilledByStorm"}
G = 16  # analysis grid: 16x16 cells (~56 world units per cell on Ambrose Valley, roughly one point of interest)

data = {m: json.load(open(os.path.join(ROOT, f"{m}.json"))) for m in MAPS}
Q = data[MAPS[0]]["q"]

# ---- flatten into per-human-journey records -------------------------------------------------
journeys = []      # one per human file
all_cells = {m: np.zeros((G, G)) for m in MAPS}   # any entity -> which cells are 'playable'
n_matches = Counter(); humans_per_match = Counter(); bot_match = 0
for m in MAPS:
    for match in data[m]["matches"]:
        n_matches[m] += 1
        h = [p for p in match["players"] if not p["bot"]]
        humans_per_match[len(h)] += 1
        bot_match += any(p["bot"] for p in match["players"])
        for p in match["players"]:
            for i in range(0, len(p["p"]), 3):
                cx = min(G - 1, int(p["p"][i + 1] / Q * G)); cy = min(G - 1, int(p["p"][i + 2] / Q * G))
                all_cells[m][cy, cx] += 1
            if p["bot"]:
                continue
            ev = [(p["e"][i], p["e"][i + 1] / Q, p["e"][i + 2] / Q, EV[p["e"][i + 3]]) for i in range(0, len(p["e"]), 4)]
            pos = [(p["p"][i], p["p"][i + 1] / Q, p["p"][i + 2] / Q) for i in range(0, len(p["p"]), 3)]
            dur = (pos[-1][0] - pos[0][0]) if len(pos) > 1 else 0
            journeys.append(dict(map=m, ev=ev, pos=pos, dur=dur, match=match["id"]))


def cell(u, v):
    return min(G - 1, int(v * G)), min(G - 1, int(u * G))


print("=== 1. Who is fighting whom ===")
print("matches:", dict(n_matches), "total", sum(n_matches.values()))
print("humans per match:", dict(humans_per_match), f"-> {humans_per_match[1] / sum(n_matches.values()):.1%} have exactly one human")
print("matches that have any bot file:", bot_match, "of", sum(n_matches.values()))
cnt = Counter(e[3] for j in journeys for e in j["ev"])
print("human-owned events:", dict(cnt))
died = [j for j in journeys if any(e[3] in DEATHS for e in j["ev"])]
dc = Counter(e[3] for j in died for e in j["ev"] if e[3] in DEATHS)
print(f"human journeys: {len(journeys)}, with a death: {len(died)} ({len(died) / len(journeys):.1%}); cause: {dict(dc)}")
print(f"  by bots {dc['BotKilled'] / sum(dc.values()):.1%}, storm {dc['KilledByStorm'] / sum(dc.values()):.1%}, players {dc['Killed'] / sum(dc.values()):.1%}")
print(f"bot kills vs bot deaths (human-owned): {cnt['BotKill']} vs {cnt['BotKilled']} = {cnt['BotKill'] / cnt['BotKilled']:.1f}:1")
pvp = {m: sum(1 for match in data[m]["matches"] if any(EV[p["e"][i + 3]] in ("Kill", "Killed") for p in match["players"] for i in range(0, len(p["e"]), 4))) for m in MAPS}
print("matches with a human-vs-human event:", pvp)

print("\n=== 2. The storm ===")
st = [(j, e) for j in journeys for e in j["ev"] if e[3] == "KilledByStorm"]
ts = [e[0] for _, e in st]
print(f"storm deaths: {len(st)}; match-time range {min(ts)}s-{max(ts)}s ({min(ts) / 60:.1f}-{max(ts) / 60:.1f} min), median {np.median(ts):.0f}s")
for thr in (600, 700):
    longj = [j for j in journeys if j["dur"] >= thr]
    s = sum(1 for j in longj if any(e[3] == "KilledByStorm" for e in j["ev"]))
    print(f"journeys >= {thr}s: {len(longj)}; storm deaths among them: {s} ({s / len(longj):.1%})")
for m in MAPS:
    js = [j for j in journeys if j["map"] == m]
    longj = [j for j in js if j["dur"] >= 600]
    s_all = sum(1 for j in js if any(e[3] == "KilledByStorm" for e in j["ev"]))
    s_long = sum(1 for j in longj if any(e[3] == "KilledByStorm" for e in j["ev"]))
    print(f"  {m}: journeys {len(js)}, storm deaths {s_all} ({s_all / len(js):.1%}); journeys>=600s {len(longj)} ({len(longj) / len(js):.0%}), of which storm-killed {s_long} ({s_long / max(1, len(longj)):.1%})")
    dd = np.array([e[1:3] for j in js for e in j["ev"] if e[3] == "KilledByStorm"])
    if len(dd):
        c = Counter(cell(u, v) for u, v in dd)
        print(f"     storm deaths in {len(c)} different cells of {int((all_cells[m] > 0).sum())} playable; busiest cell has {max(c.values())}")
med = {m: np.median([j["dur"] for j in journeys if j["map"] == m]) for m in MAPS}
print("median human journey length (s):", {k: round(v) for k, v in med.items()})
dt = [e[0] - j["pos"][0][0] for j in died for e in j["ev"] if e[3] in DEATHS and j["pos"]]
print(f"median time to death {np.median(dt):.0f}s; deaths in first 120 s: {np.mean(np.array(dt) <= 120):.1%}")

print("\n=== 3. Loot vs traffic vs risk ===")
for m in MAPS:
    js = [j for j in journeys if j["map"] == m]
    tr, lo, de = (np.zeros((G, G)) for _ in range(3))
    for j in js:
        for _, u, v in j["pos"]: tr[cell(u, v)] += 1
        for _, u, v, k in j["ev"]:
            if k == "Loot": lo[cell(u, v)] += 1
            if k in DEATHS: de[cell(u, v)] += 1
    play = all_cells[m] > 0
    k = max(3, int(round(play.sum() * 0.1)))
    top = np.zeros_like(play)
    for idx in np.argsort(-lo.ravel())[:k]: top[np.unravel_index(idx, lo.shape)] = True
    corr = np.corrcoef(tr[play], lo[play])[0, 1]
    print(f"{m}: playable cells {int(play.sum())}; top 10% loot cells (n={k}) hold {lo[top].sum() / lo.sum():.0%} of loot, {tr[top].sum() / tr.sum():.0%} of traffic, {de[top].sum() / de.sum():.0%} of deaths")
    print(f"   corr(traffic, loot) = {corr:.2f}; deaths per 100 position samples: loot-rich cells {de[top].sum() / tr[top].sum() * 100:.2f} vs everywhere else {de[play & ~top].sum() / tr[play & ~top].sum() * 100:.2f}")
    s = np.sort(tr[play])[::-1]
    print(f"   top 10% traffic cells carry {s[:k].sum() / s.sum():.0%} of human traffic; cells with <=3 human samples: {int(((tr <= 3) & play).sum())}/{int(play.sum())}; human journeys on this map: {len(js)}")
