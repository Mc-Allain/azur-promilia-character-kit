export const ELEMENTS = [
  { id: 'wind', name: 'Wind', color: '#4fd1a5', icon: '🌀' },
  { id: 'earth', name: 'Earth', color: '#c8964f', icon: '⛰️' },
  { id: 'lightning', name: 'Lightning', color: '#a78bfa', icon: '⚡' },
  { id: 'water', name: 'Water', color: '#3b9cff', icon: '💧' },
  { id: 'fire', name: 'Fire', color: '#ff6a3d', icon: '🔥' },
  { id: 'ice', name: 'Ice', color: '#7fdcf5', icon: '❄️' },
  { id: 'wood', name: 'Wood', color: '#6cc24a', icon: '🌿' },
  { id: 'light', name: 'Light', color: '#f5cf3a', icon: '☀️' },
  { id: 'dark', name: 'Dark', color: '#d05ce3', icon: '🌑' },
  { id: 'none', name: 'Non-Elemental', color: '#9aa3ad', icon: '◇' },
];
export const EL = Object.fromEntries(ELEMENTS.map((e) => [e.id, e]));
export const elOf = (id) => EL[id] || EL.none;

// attacker -> defenders it is strong against
export const STRONG = {
  wind: ['earth', 'ice'],
  earth: ['lightning', 'fire'],
  lightning: ['wind', 'water'],
  water: ['fire', 'earth'],
  fire: ['ice', 'wood'],
  ice: ['wood', 'lightning'],
  wood: ['wind', 'water'],
  light: ['dark'],
  dark: ['light'],
  none: [],
};
// element X is weak against everything that is strong against X
export const weakTo = (id) => ELEMENTS.filter((e) => STRONG[e.id].includes(id)).map((e) => e.id);

export const TYPES = ['Explosion', 'Destruction', 'Fierce', 'Amplification', 'Support'];

export const CATEGORIES = [
  { id: 'normal', name: 'Normal Attack', subs: ['Normal Attack', 'Charge Attack', 'Dash Attack', 'Jump Attack'] },
  { id: 'resonance', name: 'Star Resonance Skill', subs: ['Star Resonance Skill', 'Starlink Attack'] },
  { id: 'extreme', name: 'Star Extreme Skill', subs: [] },
  { id: 'flash', name: 'Star Flash Skill', subs: ['Star Flash Intro', 'Star Flash Outro', 'Counter', 'Just Parry/Just Guard'] },
  { id: 'innate', name: 'Innate Skill', subs: [] },
];
export const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));
export const catLabel = (cat, sub) => {
  const c = CAT[cat];
  if (!c) return 'Uncategorized';
  return sub && sub !== c.name ? `${c.name} › ${sub}` : c.name;
};

export const PURPOSES = [
  { id: 'damage', name: 'Damage' },
  { id: 'buff', name: 'Amplify/Buff/Status' }, // "Status" was merged into it (2026-12-04)
  { id: 'debuff', name: 'Debuff' },
  { id: 'heal', name: 'Heal' },
];
export const PURPOSE = Object.fromEntries(PURPOSES.map((p) => [p.id, p]));

export const SEALS = [
  { value: 'none', label: '— No seal —' },
  { value: 'provide', label: 'Provide Seal' },
  { value: 'consume', label: 'Consume Seal' },
];

// Tags on a skill option in Skill Order / rotation steps (an option can have several)
export const OPTION_TAGS = [
  { id: 'important', label: 'IMPORTANT' },
  { id: 'optional', label: 'OPTIONAL' },
  { id: 'if_available', label: 'IF AVAILABLE' },
];

// Kibo (pet companion) skill: a fixed choice in Skill Order / rotation steps, not tied to a character.
export const KIBO_SKILL_ID = '__kibo';
// "Any" seal element: a line that provides/consumes a seal of whatever element.
export const ANY_SEAL = { id: 'any', name: 'Any', color: '#e2c275', icon: '✦' };
export const sealElOf = (id) => (id === ANY_SEAL.id ? ANY_SEAL : elOf(id));

// separator used for per-level variable values
export const LEVEL_SEP = '|';
