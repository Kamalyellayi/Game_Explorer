# Insights

Three things I learned about LILA BLACK using the tool. Every number is reproducible with `python scripts/analyze_insights.py`. Links open the exact view in the deployed tool (append them to the site URL).

Caveat that applies to all three: the dataset has 781 human journeys over 796 matches, so rates are per human journey, and small counts (storm deaths: 39) are directional, not statistically tight.

---

## 1. Combat is almost entirely player-vs-bot, and the dataset under-records the humans

**What caught my eye.** Filtering matches by *Human vs human fight* leaves almost nothing, and the Kill / Death (PvP) legend counts sit at 3 and 3.
`/?map=AmbroseValley&filter=pvp`

**Evidence.**
- 779 of 796 matches (97.9%) have exactly one human journey; 16 have none; 1 has two.
- Human-owned events: 2,193 bot kills, 400 deaths to bots, **3 player kills, 3 player deaths** in 5 days. Humans beat bots 5.5 : 1.
- 442 of 781 human journeys (56.6%) end in a death, and the killer is a bot in **90.5%** of them, the storm in 8.8%, another player in 0.7%.
- Those 6 PvP events fall in 3 matches, and in **all 3** only one human file exists: the same player logs both a Kill and a Killed, but their opponent's journey is absent. (The only two-human match in the data has no PvP event.) So human opponents are missing from the telemetry and PvP is under-counted.

**Actionable.**
- *If bots-heavy matches are intended:* treat bot encounters as the core combat loop. Tune sightlines, cover and spawn spacing for fights against AI, and review whether a 5.5 : 1 win rate means bots are too easy to be a meaningful threat on the maps' "danger zones".
- *If not intended:* the matchmaking fill/timeout is producing near-solo lobbies. Check queue time and lobby fill rate.
- Either way, log every human in a match, plus an extraction event.
- Metrics affected: PvP encounters per match, human-to-bot ratio at match start, deaths-to-bots per journey, D1/D7 retention, session length.

**Why a Level Designer should care.** PvP-oriented features (flank routes, choke points, high-ground duels) can't be judged from this data, and the fights that do occur are against bots, whose behaviour, not player skill, is shaping where fights happen.

---

## 2. The storm only matters after ~11 minutes, and it is 3× deadlier on Lockdown and Grand Rift

**What caught my eye.** Filtering matches by *Died to storm* gives 39 deaths, and scrubbing those matches shows the death tick always lands at the very end of a long timeline.
`/?map=Lockdown&filter=storm&heat=deaths`

**Evidence.**
- All 39 storm deaths happen between **10.9 and 14.8 min** match time (median 12.3 min); none earlier.
- The median human journey is only 5.9–7.0 min (Ambrose 352 s, Grand Rift 403 s, Lockdown 420 s), so most players are gone before the storm can reach them.
- Of journeys lasting ≥ 10 min, 20.5% die to the storm (35.7% at ≥ 11.7 min).
- Split by map, for journeys ≥ 10 min: **Ambrose 12.6%** (16/127), **Grand Rift 35.7%** (5/14), **Lockdown 38.6%** (17/44). Per journey overall: 3.1% / 8.8% / 10.0%.
- Storm deaths are scattered: 17 deaths in 17 different cells on Ambrose, 17 in 15 cells on Lockdown, with no repeated hotspot, so it isn't a single choke point.

**Actionable.**
- On Lockdown and Grand Rift, check whether the route from mid-map POIs to the safe zone / extraction is too slow (blocked sightlines, ravines, rocks, loops). Candidate fixes: an extra road or shortcut on the late-game side, a vehicle or traversal aid, or a slower storm for those maps.
- Check storm speed against average path length per map.
- Metrics affected: storm-death rate for ≥ 10-minute journeys, extraction rate, late-game session length, rage-quit rate at the storm phase.

**Why a Level Designer should care.** The late-game zone of every map is the least tested part of the map: few players see it, and the ones who do are being killed by traversal time, not by fights. It's a map-flow problem that only the level layout can solve.

---

## 3. Loot concentrates in a few places, players follow it, and risk doesn't rise with reward

**What caught my eye.** The Loot heatmap and the Traffic heatmap look almost identical, and both are dominated by a handful of hot spots.
`/?map=AmbroseValley&heat=loot` (compare with `heat=traffic`)

**Evidence** (16 × 16 grid, "loot-rich" = the 10% of playable cells with the most loot):
- Loot-rich cells hold **57%** of all loot on Ambrose Valley (49% on Grand Rift and Lockdown) but only 38% / 31% / 35% of human traffic.
- Traffic and loot correlate at **r = 0.93** (Ambrose), 0.87 (Grand Rift), 0.91 (Lockdown): players route to loot.
- On Ambrose, loot-rich cells are *safer*: 0.74 deaths per 100 position samples vs 0.98 everywhere else. On Grand Rift (0.87 vs 0.78) and Lockdown (0.87 vs 0.85) there is no premium for the best loot either.
- Ambrose is the only map with a large sample (554 journeys); Grand Rift has 57, so treat that map's numbers as indicative.

**Actionable.**
- Move or add high-tier loot into the low-traffic parts of the map (the dark areas on the Traffic heatmap) so it pulls players there, and pair the best loot with exposed positions or bot density so risk matches reward.
- Re-run the heatmaps after each change.
- Metrics affected: map coverage (share of cells with meaningful traffic), time-to-first-loot, loot per minute, deaths per 100 samples in high-tier loot zones, distribution of death locations.

**Why a Level Designer should care.** If a few hotspots receive most of the traffic and are not more dangerous, then most of the map is just a corridor between loot points, and the time spent building the rest of it isn't being seen. This is the direct lever level design has over where players go.
