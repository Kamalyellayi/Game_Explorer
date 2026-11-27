// Shared constants: event catalogue, colours and the map list.

export const MAPS = [
  { id: 'AmbroseValley', label: 'Ambrose Valley', short: 'Ambrose' },
  { id: 'GrandRift',     label: 'Grand Rift',     short: 'Grand Rift' },
  { id: 'Lockdown',      label: 'Lockdown',       short: 'Lockdown' },
];

export const COLORS = { human: '#4fd8ff', bot: '#ffb02e' };

// code = value stored in the JSON by scripts/build_data.py
// shape = marker glyph, see drawMarker() in view.js
// kind  = how heatmaps group it ('kill' | 'death' | 'loot')
export const EVENTS = [
  { code: 0, key: 'Kill',          label: 'Killed a player',     short: 'Kill',        color: '#ff4057', shape: 'star',     kind: 'kill'  },
  { code: 1, key: 'Killed',        label: 'Killed by a player',  short: 'Death (PvP)', color: '#ff4057', shape: 'cross',    kind: 'death' },
  { code: 2, key: 'BotKill',       label: 'Killed a bot',        short: 'Bot kill',    color: '#9be564', shape: 'triangle', kind: 'kill'  },
  { code: 3, key: 'BotKilled',     label: 'Killed by a bot',     short: 'Bot death',   color: '#ff5bd1', shape: 'cross',    kind: 'death' },
  { code: 4, key: 'KilledByStorm', label: 'Died to the storm',   short: 'Storm death', color: '#5b8cff', shape: 'bolt',     kind: 'death' },
  { code: 5, key: 'Loot',          label: 'Picked up loot',      short: 'Loot',        color: '#ffe14d', shape: 'diamond',  kind: 'loot'  },
];
export const EVENT_BY_CODE = Object.fromEntries(EVENTS.map(e => [e.code, e]));

export const HEAT_MODES = {
  traffic: { label: 'Traffic', note: 'Position samples, one every ~5 s per player.' },
  kills:   { label: 'Kills',   note: 'Where kills happened, for the players shown (turn Bots off for humans only).' },
  deaths:  { label: 'Deaths',  note: 'Where deaths happened: to players, bots or the storm.' },
  loot:    { label: 'Loot',    note: 'Where loot was picked up.' },
};

export const fmtTime = (s) => {
  s = Math.max(0, Math.round(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
