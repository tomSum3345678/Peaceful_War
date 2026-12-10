export const CORE_CHARS = ['天', '下', '太', '平'];
export const MAX_FLAGS = 4;
export const MAX_BUILDING_SLOTS = 60;
export const MAX_BUILDING_LEVEL = 3;
export const NUKE_MAX_CHARGE = 5;
export const ION_MAX_CHARGE = 5;
export const IRON_CURTAIN_COST = 15;
export const IRON_CURTAIN_COOLDOWN = 5;
export const ABM_REBUILD_COOLDOWN = 2;
export const OVERKILL_GATE_CAP = 12;
export const MAX_THORNS = 4;
export const HAND_BAN_COST = 10;
export const HAND_BAN_COOLDOWN = 4;
export const TRUCE_COST = 4;
export const TRUCE_DURATION = 3;
export const TRUCE_COOLDOWN = 4;
export const GIFT_ENERGY_COST = 6;
export const JOINT_BOUNTY_COST = 6;
export const JOINT_BOUNTY_REWARD = 4;
export const JOINT_BOUNTY_DURATION = 2;
export const JOINT_BOUNTY_COOLDOWN = 3;
export const BETRAY_BOUNTY = 5;
export const BETRAY_DURATION = 3;
export const SPY_COST_LV1 = 4;
export const SPY_COST_LV2 = 6;

export const SIDES_2P = ['player', 'ai'];
export const SIDES_4P = ['player', 'ai', 'gold', 'green'];
export const SIDES_ALL = ['player', 'ai', 'gold', 'green', 'purple', 'orange', 'pink', 'silver'];

export function getSideIdsForCount(count = 2) {
  const n = Math.max(2, Math.min(8, Number(count) || 2));
  return SIDES_ALL.slice(0, n);
}

export const FACTION_META = {
  player: { id: 'player', colorHex: 0x06b6d4, accentHex: '#22d3ee', badge: 'blue',   emoji: '🔵' },
  ai:     { id: 'ai',     colorHex: 0xf43f5e, accentHex: '#fb7185', badge: 'red',    emoji: '🔴' },
  gold:   { id: 'gold',   colorHex: 0xeab308, accentHex: '#facc15', badge: 'gold',   emoji: '🟡' },
  green:  { id: 'green',  colorHex: 0x10b981, accentHex: '#34d399', badge: 'green',  emoji: '🟢' },
  purple: { id: 'purple', colorHex: 0xa855f7, accentHex: '#c084fc', badge: 'purple', emoji: '🟣' },
  orange: { id: 'orange', colorHex: 0xf97316, accentHex: '#fb923c', badge: 'orange', emoji: '🟠' },
  pink:   { id: 'pink',   colorHex: 0xec4899, accentHex: '#f472b6', badge: 'pink',   emoji: '🩷' },
  silver: { id: 'silver', colorHex: 0x94a3b8, accentHex: '#e2e8f0', badge: 'silver', emoji: '⚪' },
};

export const SURVIVAL_PERKS = [
  { id: 'cannonVolley', icon: '🔫', maxStacks: 2 },
  { id: 'armoredInfantry', icon: '🪖', maxStacks: 2 },
  { id: 'aaSalvage', icon: '🚀', maxStacks: 2 },
  { id: 'shieldOverhaul', icon: '🛡️', maxStacks: 2 },
  { id: 'fusionOverclock', icon: '⚡', maxStacks: 3 },
  { id: 'counterStrike', icon: '🛰️', maxStacks: 1 },
];

// Repeatable tactical energy sinks (spend surplus late-game energy without ending turn!)
export const ENERGY_SINKS = {
  shieldCap: { id: 'shieldCap', icon: '🔋', baseCost: 6, step: 2 },   // +2 Shields
  overclock: { id: 'overclock', icon: '🔥', baseCost: 8, step: 4 },   // +3 Salvo Firepower this turn
  nukeRush:  { id: 'nukeRush',  icon: '⚡', baseCost: 10, step: 10 }, // +1 Nuke Charge (max 1/turn)
};
export const ENERGY_SINK_ORDER = ['shieldCap', 'overclock', 'nukeRush'];

export const AI_DIFFICULTIES = ['easy', 'normal', 'hard'];

export const DEFAULT_RULES = {
  unlimitedShields: true,     // 無限疊盾 vs 最多 5 層
  allowMidBattleRepair: true, // 戰中補血修復
  handBonus: true,            // 三拳屬性加成
  superWeapons: true,         // 高階武器 (核彈 / EMP)
  battlefieldEvents: true,    // 戰場隨機事件與空投補給箱
};

export const DOCTRINES = {
  fortress: {
    id: 'fortress',
    icon: '🛡️',
    ironCurtainCost: IRON_CURTAIN_COST,
  },
  airforce: {
    id: 'airforce',
    icon: '✈️',
  },
  infantry: {
    id: 'infantry',
    icon: '🪖',
  },
  doomsday: {
    id: 'doomsday',
    icon: '☢️',
  },
};

export const DOCTRINE_ORDER = ['fortress', 'airforce', 'infantry', 'doomsday'];

export const TRAPS = {
  mirror: {
    id: 'mirror',
    icon: '🪞',
    cost: 15,
  },
  jammer: {
    id: 'jammer',
    icon: '🧲',
    cost: 15,
  },
  decoyNuke: {
    id: 'decoyNuke',
    icon: '🎭',
    cost: 7,
  },
};

export const TRAP_ORDER = ['mirror', 'jammer', 'decoyNuke'];

export const HAND_META = {
  rock: {
    id: 'rock',
    emoji: '✊',
    beats: 'scissors',
  },
  scissors: {
    id: 'scissors',
    emoji: '✌️',
    beats: 'paper',
  },
  paper: {
    id: 'paper',
    emoji: '🖐️',
    beats: 'rock',
  },
};

export const BUILDINGS = {
  reactor: {
    id: 'reactor',
    icon: '⚡',
    cost: 3,
    costStep: 2,
    costEvery: 1,
    category: 'eco',
    maxPerBase: 8,
    hp: 1,
  },
  cannon: {
    id: 'cannon',
    icon: '🔫',
    cost: 3,
    costStep: 1,
    costEvery: 2,
    category: 'attack',
    maxPerBase: 20,
    hp: 1,
  },
  barracks: {
    id: 'barracks',
    icon: '🪖',
    cost: 4,
    costStep: 1,
    costEvery: 2,
    category: 'attack',
    maxPerBase: 14,
    hp: 1,
  },
  shieldGen: {
    id: 'shieldGen',
    icon: '🛡️',
    cost: 4,
    costStep: 2,
    costEvery: 2,
    category: 'defense',
    maxPerBase: 10,
    hp: 1,
  },
  airfield: {
    id: 'airfield',
    icon: '✈️',
    cost: 5,
    costStep: 1,
    costEvery: 1,
    category: 'attack',
    maxPerBase: 12,
    hp: 1,
  },
  aa: {
    id: 'aa',
    icon: '🚀',
    cost: 4,
    costStep: 1,
    costEvery: 2,
    category: 'defense',
    maxPerBase: 12,
    hp: 1,
  },
  radar: {
    id: 'radar',
    icon: '📡',
    cost: 4,
    costStep: 2,
    costEvery: 1,
    category: 'defense',
    maxPerBase: 4,
    hp: 1,
  },
  stealth: {
    id: 'stealth',
    icon: '👻',
    cost: 8,
    costStep: 2,
    costEvery: 1,
    category: 'attack',
    maxPerBase: 8,
    hp: 1,
  },
  emp: {
    id: 'emp',
    icon: '💠',
    cost: 8,
    costStep: 3,
    costEvery: 1,
    category: 'super',
    maxPerBase: 6,
    hp: 1,
  },
  nuke: {
    id: 'nuke',
    icon: '☢️',
    cost: 12,
    costStep: 6,
    costEvery: 1,
    category: 'super',
    maxPerBase: 4,
    hp: 2,
  },
  abm: {
    id: 'abm',
    icon: '🛡️',
    cost: 12,
    costStep: 6,
    costEvery: 1,
    category: 'defense',
    maxPerBase: 1,
    hp: 1,
  },
  ionCannon: {
    id: 'ionCannon',
    icon: '🛰️',
    cost: 14,
    costStep: 8,
    costEvery: 1,
    category: 'super',
    maxPerBase: 1,
    hp: 2,
  },
};

export const BUILDING_ORDER = [
  'reactor',
  'cannon',
  'barracks',
  'shieldGen',
  'airfield',
  'aa',
  'radar',
  'stealth',
  'emp',
  'nuke',
  'abm',
  'ionCannon',
];

export const THORNS_COST = 8;

// Escalating marginal cost (soft cap instead of rigid turn build cap!)
export function getBaseBuildingCost(type, doctrine = 'fortress') {
  const def = BUILDINGS[type];
  if (!def) return 99;
  let cost = def.cost;
  if (doctrine === 'airforce' && (type === 'airfield' || type === 'stealth')) cost = Math.max(1, cost - 1);
  if (doctrine === 'infantry' && type === 'barracks') cost = Math.max(1, cost - 1);
  return cost;
}

export function getBuildingCost(type, doctrine = 'fortress', ownedCount = 0) {
  const def = BUILDINGS[type];
  if (!def) return 99;
  const base = getBaseBuildingCost(type, doctrine);
  const step = def.costStep || 0;
  const every = def.costEvery || 1;
  return base + Math.floor(ownedCount / every) * step;
}

export function getUpgradeCost(type, doctrine = 'fortress', targetLevel = 2) {
  const base = getBaseBuildingCost(type, doctrine);
  if (targetLevel >= 3) return Math.max(9, Math.ceil(base * 2.4));
  return Math.max(4, Math.ceil(base * 1.15));
}

export function getEnergySinkCost(sinkId, usedThisTurn = 0) {
  const def = ENERGY_SINKS[sinkId];
  if (!def) return 99;
  return def.baseCost + usedThisTurn * def.step;
}

export function getSellRefund(type, level = 1, doctrine = 'fortress') {
  const base = getBaseBuildingCost(type, doctrine);
  let totalInvested = base;
  if (level >= 2) totalInvested += getUpgradeCost(type, doctrine, 2);
  if (level >= 3) totalInvested += getUpgradeCost(type, doctrine, 3);
  const rate = doctrine === 'doomsday' ? 0.75 : 0.5;
  return Math.max(1, Math.ceil(totalInvested * rate));
}

export function getNukeMaxCharge(doctrine = 'fortress') {
  return doctrine === 'doomsday' ? NUKE_MAX_CHARGE - 1 : NUKE_MAX_CHARGE;
}

export function getIonMaxCharge(doctrine = 'fortress') {
  return doctrine === 'doomsday' ? ION_MAX_CHARGE - 1 : ION_MAX_CHARGE;
}
