import {
  CORE_CHARS,
  MAX_BUILDING_SLOTS,
  MAX_BUILDING_LEVEL,
  IRON_CURTAIN_COST,
  IRON_CURTAIN_COOLDOWN,
  ABM_REBUILD_COOLDOWN,
  OVERKILL_GATE_CAP,
  MAX_THORNS,
  HAND_BAN_COST,
  HAND_BAN_COOLDOWN,
  TRUCE_COST,
  TRUCE_DURATION,
  TRUCE_COOLDOWN,
  GIFT_ENERGY_COST,
  JOINT_BOUNTY_COST,
  JOINT_BOUNTY_REWARD,
  JOINT_BOUNTY_DURATION,
  JOINT_BOUNTY_COOLDOWN,
  BETRAY_BOUNTY,
  BETRAY_DURATION,
  SPY_COST_LV1,
  SPY_COST_LV2,
  SURVIVAL_PERKS,
  DEFAULT_RULES,
  DOCTRINE_ORDER,
  SIDES_ALL,
  getSideIdsForCount,
  TRAPS,
  ENERGY_SINKS,
  HAND_META,
  BUILDINGS,
  THORNS_COST,
  getBuildingCost,
  getUpgradeCost,
  getEnergySinkCost,
  getSellRefund,
  getNukeMaxCharge,
  getIonMaxCharge,
} from '../config.js';
import { soundFX } from '../audio.js';

const BEST_WAVE_KEY = 'peaceful_war_best_wave';
let buildingUidCounter = 1;

function loadBestWave() {
  try {
    return Math.max(0, parseInt(localStorage.getItem(BEST_WAVE_KEY) || '0', 10) || 0);
  } catch {
    return 0;
  }
}

function saveBestWave(wave) {
  try {
    const prev = loadBestWave();
    if (wave > prev) localStorage.setItem(BEST_WAVE_KEY, String(wave));
  } catch {
    // ignore
  }
}

function createSideState(doctrine = 'fortress') {
  return {
    doctrine,
    eliminated: false,
    chars: ['unbuilt', 'unbuilt', 'unbuilt', 'unbuilt'],
    flags: ['unbuilt', 'unbuilt', 'unbuilt', 'unbuilt'],
    phase: 1,
    shields: 0,
    thorns: 0,
    ironCurtain: false,
    ironCurtainCooldown: 0,
    abmCooldown: 0,
    banCooldown: 0,
    truceCooldown: 0,
    bountyCooldown: 0,
    giftedThisRound: false,
    bountyTurns: 0,
    energy: 3,
    buildings: [], // { uid, type, slot, level }
    traps: [],     // ['mirror' | 'jammer'] (max 2 covert traps)
    nukeCharge: 0,
    ionCharge: 0,
    winStreak: 0,
    loseStreak: 0,
  };
}

function counterOf(hand) {
  if (hand === 'rock') return 'paper';
  if (hand === 'scissors') return 'rock';
  return 'scissors';
}

export class GameEngine {
  constructor(scene3D, onStateChange) {
    this.scene3D = scene3D;
    this.onStateChange = onStateChange;
    this.rules = { ...DEFAULT_RULES };
    this.startMatch({
      mode: 'ai',
      aiDifficulty: 'normal',
      playerDoctrine: 'fortress',
      aiDoctrine: 'doomsday',
      lateGame: true,
      localSide: 'player',
      isMenuPreview: true,
    });
  }

  startMatch({
    mode = 'ai', // 'ai' | 'ffa4' | 'survival' | 'local' | 'local4' | 'online'
    playerCount = null,
    humanSides = null,
    sideDoctrines = null,
    aiDifficulty = 'normal',
    playerDoctrine = 'fortress',
    aiDoctrine = null,
    lateGame = false,
    localSide = 'player',
    isMenuPreview = false,
  } = {}) {
    const isBrawl = mode === 'ffa4' || mode === 'local4';
    this.matchGen = (this.matchGen || 0) + 1;
    const resolvedCount =
      mode === 'online'
        ? Math.max(2, Math.min(8, Number(playerCount) || 2))
        : isBrawl
        ? Math.max(4, Math.min(8, Number(playerCount) || 4))
        : 2;
    const sideIds = getSideIdsForCount(resolvedCount);
    const resolvedHumans =
      mode === 'online'
        ? Array.isArray(humanSides) && humanSides.length > 0
          ? humanSides.filter((id) => sideIds.includes(id))
          : ['player']
        : null;

    const emptyMap = () => Object.fromEntries(SIDES_ALL.map((id) => [id, null]));

    this.state = {
      mode,
      playerCount: resolvedCount,
      sideIds,
      humanSides: resolvedHumans,
      aiDifficulty,
      localSide,
      isMenuPreview,
      round: 1,
      turnStage: 'rps',
      activeSide: 'player',
      selectedTarget: 'ai',
      winnerQueue: [],
      pendingTurnBonuses: {}, // sideId -> { fireBonus, repairBonus }
      turnSinkCounts: { shieldCap: 0, overclock: 0, nukeRush: 0 },
      roundIncoming: {}, // sideId -> { attackers: Set, flagsLost: 0, charsLost: 0 }
      bannedHands: emptyMap(),
      pendingBans: emptyMap(),
      truces: [], // { a, b, turnsLeft }
      pendingProposals: [], // { id, from, to, type: 'truce', turns, round }
      jointBounties: [], // { target, issuer, turnsLeft, reward }
      relations: Object.fromEntries(
        SIDES_ALL.map((a) => [a, Object.fromEntries(SIDES_ALL.map((b) => [b, 0]))])
      ),
      intelLevels: Object.fromEntries(
        SIDES_ALL.map((a) => [a, Object.fromEntries(SIDES_ALL.map((b) => [b, a === b ? 2 : 0]))])
      ),
      proposalCounter: 1,
      survivalWave: 1,
      bestWave: loadBestWave(),
      survivalPerks: {},
      pendingPerkChoices: null,
      localRpsTurn: 'player',
      pendingHands: emptyMap(),
      playerHandHistory: [],
      activeEvent: null,
      eventCounter: 0,
      winner: null,
      lastRps: null,
      turnFireBonus: 0,
      turnRepairBonus: 0,
      stealthMode: 'base',
      logs: [],
    };

    // Initialize all 8 faction slots cleanly (only sideIds participate in this match)
    SIDES_ALL.forEach((id, idx) => {
      const doc =
        sideDoctrines?.[id] ||
        (id === 'player'
          ? playerDoctrine
          : id === 'ai' && aiDoctrine
          ? aiDoctrine
          : DOCTRINE_ORDER[(idx + Math.floor(Math.random() * 4)) % DOCTRINE_ORDER.length]);
      this.state[id] = createSideState(doc);
    });

    if (mode === 'survival') {
      this.setupSurvivalStart();
      this.addLog('startSurvival', { wave: 1 }, 'alert');
    } else if (lateGame) {
      this.setupLateGameMode();
      this.addLog(resolvedCount >= 4 ? 'startLate4P' : 'startLate', { count: resolvedCount }, 'system');
    } else {
      this.addLog(resolvedCount >= 4 ? 'startClassic4P' : 'startClassic', { count: resolvedCount }, 'system');
    }

    if (this.scene3D.setArenaLayout) {
      this.scene3D.setArenaLayout(this.state.playerCount);
    }
    this.scene3D.syncState(this.state, true);
    this.emit();
  }

  reset(lateGame = false) {
    this.startMatch({
      mode: this.state?.mode || 'ai',
      playerCount: this.state?.playerCount || 2,
      humanSides: this.state?.humanSides ? [...this.state.humanSides] : null,
      aiDifficulty: this.state?.aiDifficulty || 'normal',
      playerDoctrine: this.state?.player?.doctrine || 'fortress',
      aiDoctrine: this.state?.mode === 'ffa4' ? null : this.state?.ai?.doctrine || 'doomsday',
      lateGame,
      localSide: this.state?.localSide || 'player',
      isMenuPreview: false,
    });
  }

  setupLateGameMode() {
    this.state.sideIds.forEach((id) => {
      const s = this.state[id];
      s.chars = ['alive', 'alive', 'alive', 'alive'];
      s.flags = ['alive', 'alive', 'alive', 'alive'];
      s.phase = 3;
      s.shields = s.doctrine === 'fortress' ? 10 : 8;
      s.thorns = 1;
      s.energy = 12;
      s.nukeCharge = 1;
      const starterTypes = [
        'cannon',
        'cannon',
        'cannon',
        'barracks',
        'barracks',
        'barracks',
        'airfield',
        'airfield',
        'reactor',
        'reactor',
        'shieldGen',
        'shieldGen',
        'aa',
        'aa',
        'radar',
        'emp',
      ];
      if (this.rules.superWeapons) starterTypes.push('nuke');
      starterTypes.forEach((type, idx) => {
        s.buildings.push({ uid: buildingUidCounter++, type, slot: idx, level: 1 });
      });
    });
  }

  setupSurvivalStart() {
    const p = this.state.player;
    p.chars = ['alive', 'alive', 'alive', 'alive'];
    p.flags = ['alive', 'alive', 'alive', 'alive'];
    p.phase = 3;
    p.shields = p.doctrine === 'fortress' ? 8 : 6;
    p.energy = 10;
    const playerStart = [
      'cannon',
      'cannon',
      'barracks',
      'barracks',
      'airfield',
      'reactor',
      'reactor',
      'shieldGen',
      'aa',
    ];
    playerStart.forEach((type, idx) => {
      p.buildings.push({ uid: buildingUidCounter++, type, slot: idx, level: 1 });
    });
    this.spawnSurvivalWave(1);
  }

  spawnSurvivalWave(wave) {
    this.state.survivalWave = wave;
    const isBoss = wave % 3 === 0;
    const ai = this.state.ai;
    ai.eliminated = false;
    ai.phase = 3;
    ai.doctrine = isBoss ? 'doomsday' : wave % 2 === 0 ? 'airforce' : 'infantry';
    ai.shields = Math.min(26, 3 + wave * 2 + (isBoss ? 4 : 0));
    ai.thorns = isBoss ? 2 : wave >= 4 ? 1 : 0;
    ai.energy = 6 + wave * 2;
    ai.nukeCharge = isBoss ? 2 : 0;
    ai.ionCharge = isBoss ? 2 : 0;
    ai.traps = [];
    ai.ironCurtain = false;

    const flagCount = isBoss ? 4 : Math.min(4, 1 + Math.ceil(wave / 2));
    const glyphCount = isBoss ? Math.min(4, 2 + Math.floor(wave / 3)) : Math.min(4, 1 + Math.floor((wave - 1) / 2));
    ai.flags = Array.from({ length: 4 }, (_, i) => (i < flagCount ? 'alive' : 'destroyed'));
    ai.chars = Array.from({ length: 4 }, (_, i) => (i < glyphCount ? 'alive' : 'destroyed'));

    ai.buildings = [];
    const fleet = [];
    const pushN = (type, n, lv = 1) => {
      for (let i = 0; i < n; i++) fleet.push({ type, lv });
    };
    const eliteLv = wave >= 7 ? 3 : wave >= 4 ? 2 : 1;

    pushN('reactor', Math.min(4, 1 + Math.floor(wave / 2)), wave >= 5 ? 2 : 1);
    if (isBoss) {
      pushN('cannon', Math.min(6, 2 + Math.floor(wave / 2)), eliteLv);
      pushN('barracks', Math.min(5, 2 + Math.floor(wave / 3)), eliteLv);
      pushN('airfield', Math.min(4, 1 + Math.floor(wave / 3)), eliteLv);
      pushN('shieldGen', Math.min(3, 1 + Math.floor(wave / 3)), eliteLv);
      pushN('aa', Math.min(3, 1 + Math.floor(wave / 3)), 1);
      pushN('emp', 1, 1);
      if (this.rules.superWeapons) {
        pushN('nuke', wave >= 6 ? 2 : 1, wave >= 6 ? 2 : 1);
        pushN('ionCannon', 1, 1);
      }
    } else if (wave % 2 === 0) {
      // Air Armada Wave
      pushN('airfield', Math.min(5, 2 + Math.floor(wave / 2)), eliteLv);
      pushN('aa', Math.min(3, 1 + Math.floor(wave / 3)), 1);
      pushN('cannon', Math.min(4, 1 + Math.floor(wave / 2)), 1);
      pushN('shieldGen', 1, 1);
      if (wave >= 4) pushN('stealth', 1, 1);
    } else {
      // Ground & Artillery Assault Wave
      pushN('cannon', Math.min(6, 2 + Math.floor(wave / 2)), eliteLv);
      pushN('barracks', Math.min(6, 2 + Math.floor(wave / 2)), eliteLv);
      pushN('shieldGen', Math.min(2, 1 + Math.floor(wave / 4)), 1);
      if (wave >= 5) pushN('emp', 1, 1);
    }

    fleet.slice(0, 32).forEach((item, idx) => {
      ai.buildings.push({ uid: buildingUidCounter++, type: item.type, slot: idx, level: item.lv });
    });
  }

  getPerkStacks(perkId) {
    if (this.state?.mode !== 'survival') return 0;
    return this.state.survivalPerks?.[perkId] || 0;
  }

  offerSurvivalPerks() {
    const eligible = SURVIVAL_PERKS.filter((p) => this.getPerkStacks(p.id) < p.maxStacks);
    if (eligible.length === 0) return false;
    const shuffled = [...eligible].sort(() => Math.random() - 0.5);
    this.state.pendingPerkChoices = shuffled.slice(0, 3).map((p) => p.id);
    this.state.turnStage = 'perk_pick';
    this.emit();
    return true;
  }

  selectSurvivalPerk(perkId) {
    if (this.state.turnStage !== 'perk_pick' || !this.state.pendingPerkChoices?.includes(perkId)) {
      return false;
    }
    this.state.survivalPerks[perkId] = (this.state.survivalPerks[perkId] || 0) + 1;
    this.state.pendingPerkChoices = null;
    soundFX.playBuild();
    this.addLog('perkPicked', { perkId }, 'alert');
    this.state.turnStage = 'rps';
    this.scene3D.syncState(this.state);
    this.emit();
    return true;
  }

  isAiControlled(sideId) {
    if (this.state.mode === 'ai' || this.state.mode === 'survival') return sideId === 'ai';
    if (this.state.mode === 'ffa4') return sideId !== 'player';
    if (this.state.mode === 'online') {
      return !(this.state.humanSides || ['player']).includes(sideId);
    }
    return false;
  }

  defer(fn, ms) {
    const gen = this.matchGen;
    setTimeout(() => {
      if (gen !== this.matchGen) return;
      fn();
    }, ms);
  }

  // Seamless mid-match Bot Takeover if a remote Guest disconnects in a 2-8P online match!
  takeoverSideByAi(sideId) {
    if (this.state.mode !== 'online' || !this.state.humanSides) return;
    if (!this.state.humanSides.includes(sideId)) return;
    this.state.humanSides = this.state.humanSides.filter((id) => id !== sideId);
    this.addLog('botTakeover', { sideId }, 'alert');

    if (this.state.turnStage === 'rps') {
      this.tryResolveOnlineRps();
    } else if (this.state.turnStage === 'command' && this.state.activeSide === sideId) {
      this.state.turnStage = 'animating';
      this.emit();
      this.defer(() => this.executeAiTurn(sideId), 450);
      return;
    }
    this.emit();
  }

  tryResolveOnlineRps() {
    const alive = this.getAliveSides();
    const aliveHumans = alive.filter((id) => !this.isAiControlled(id));
    const allHumansPicked = aliveHumans.every((id) => Boolean(this.state.pendingHands[id]));
    if (!allHumansPicked) return false;

    const handsMap = {};
    alive.forEach((id) => {
      handsMap[id] = this.isAiControlled(id) ? this.chooseAiHand(id) : this.state.pendingHands[id];
      this.state.pendingHands[id] = null;
    });
    this.resolveMultiRps(handsMap);
    return true;
  }

  getAliveSides() {
    return this.state.sideIds.filter((id) => !this.state[id].eliminated);
  }

  getEnemySides(sideId) {
    return this.getAliveSides().filter((id) => id !== sideId);
  }

  setSelectedTarget(targetId) {
    const enemies = this.getEnemySides(this.state.activeSide);
    if (!enemies.includes(targetId)) return false;
    this.state.selectedTarget = targetId;
    this.emit();
    return true;
  }

  resolveTargetId(attackerId, requestedTargetId = null) {
    const enemies = this.getEnemySides(attackerId);
    if (enemies.length === 0) return null;
    if (requestedTargetId && enemies.includes(requestedTargetId)) return requestedTargetId;
    if (this.state.selectedTarget && enemies.includes(this.state.selectedTarget)) {
      return this.state.selectedTarget;
    }
    return enemies[0];
  }

  updateRules(partial) {
    this.rules = { ...this.rules, ...partial };
    if (!this.rules.unlimitedShields) {
      this.state.sideIds.forEach((id) => {
        this.state[id].shields = Math.min(5, this.state[id].shields);
      });
    }
    if (!this.rules.battlefieldEvents) {
      this.state.activeEvent = null;
    }
    this.scene3D.syncState(this.state, true);
    this.emit();
  }

  addLog(key, data = {}, kind = 'info') {
    this.state.logs.unshift({
      id: Date.now() + Math.random(),
      round: this.state.round,
      key,
      data,
      kind,
    });
    if (this.state.logs.length > 36) this.state.logs.pop();
  }

  emit() {
    if (this.onStateChange) this.onStateChange(this.state, this.rules);
  }

  countBuildings(side, type) {
    return side.buildings.filter((b) => b.type === type).length;
  }

  sumBuildingPower(side, type, lv1Val, lv2Val, lv3Val = lv2Val) {
    return side.buildings.reduce((acc, b) => {
      if (b.type !== type) return acc;
      const lv = b.level || 1;
      return acc + (lv >= 3 ? lv3Val : lv === 2 ? lv2Val : lv1Val);
    }, 0);
  }

  getPassiveIncome(side) {
    if (side.eliminated) return 0;
    const reactorInc = this.sumBuildingPower(side, 'reactor', 2, 3, 4);
    const radarInc = this.sumBuildingPower(side, 'radar', 1, 2, 3);
    const perkBonus = side === this.state?.player ? this.getPerkStacks('fusionOverclock') * 4 : 0;
    const base = 1 + reactorInc + radarInc + perkBonus;
    return this.state?.activeEvent?.type === 'ionStorm' ? Math.floor(base * 1.5) : base;
  }

  getMaxShields() {
    return this.rules.unlimitedShields ? 999 : 5;
  }

  addShields(side, amount) {
    const cap = this.getMaxShields();
    const before = side.shields;
    side.shields = Math.min(cap, side.shields + amount);
    return side.shields - before;
  }

  getNextFreeSlot(side) {
    const used = new Set(side.buildings.map((b) => b.slot));
    for (let i = 0; i < MAX_BUILDING_SLOTS; i++) {
      if (!used.has(i)) return i;
    }
    return -1;
  }

  getDynamicBuildCost(sideId, type) {
    const side = this.state[sideId];
    let cost = getBuildingCost(type, side.doctrine, this.countBuildings(side, type));
    if (sideId === 'player' && type === 'abm' && this.getPerkStacks('counterStrike') > 0) {
      cost = Math.max(4, cost - 3);
    }
    return cost;
  }

  canBuild(sideId, type) {
    const side = this.state[sideId];
    const def = BUILDINGS[type];
    if (!def) return { ok: false, reasonKey: 'reasons.unknown', reasonParams: {} };
    if (side.phase < 3) return { ok: false, reasonKey: 'reasons.needPhase3', reasonParams: {} };
    if ((type === 'nuke' || type === 'emp' || type === 'abm' || type === 'ionCannon') && !this.rules.superWeapons) {
      return { ok: false, reasonKey: 'reasons.superDisabled', reasonParams: {} };
    }
    if (side.buildings.length >= MAX_BUILDING_SLOTS) {
      return { ok: false, reasonKey: 'reasons.slotsFull', reasonParams: {} };
    }
    const owned = this.countBuildings(side, type);
    if (owned >= def.maxPerBase) {
      return { ok: false, reasonKey: 'reasons.maxReached', reasonParams: { max: def.maxPerBase } };
    }
    if (type === 'abm' && side.abmCooldown > 0) {
      return { ok: false, reasonKey: 'reasons.abmCd', reasonParams: { n: side.abmCooldown } };
    }
    const cost = this.getDynamicBuildCost(sideId, type);
    if (side.energy < cost) {
      return { ok: false, reasonKey: 'reasons.noEnergy', reasonParams: { cost } };
    }
    return { ok: true, reasonKey: '', reasonParams: {} };
  }

  buildStructure(sideId, type) {
    const check = this.canBuild(sideId, type);
    if (!check.ok) return false;
    const side = this.state[sideId];
    const def = BUILDINGS[type];
    const slot = this.getNextFreeSlot(side);
    if (slot === -1) return false;

    if (type === 'abm' && side.abmCooldown > 0) {
      return { ok: false, reasonKey: 'reasons.abmCd', reasonParams: { n: side.abmCooldown } };
    }
    const cost = this.getDynamicBuildCost(sideId, type);
    side.energy -= cost;
    side.buildings.push({ uid: buildingUidCounter++, type, slot, level: 1 });
    soundFX.playBuild();

    this.addLog('build', { sideId, type, icon: def.icon }, sideId === 'player' ? 'player' : 'ai');
    this.scene3D.syncState(this.state);
    this.emit();
    return true;
  }

  getNextUpgradeTarget(sideId, type) {
    const side = this.state[sideId];
    const candidates = side.buildings
      .filter((b) => b.type === type && (b.level || 1) < MAX_BUILDING_LEVEL)
      .sort((a, b) => (a.level || 1) - (b.level || 1));
    return candidates[0] || null;
  }

  canUpgradeType(sideId, type) {
    const side = this.state[sideId];
    const target = this.getNextUpgradeTarget(sideId, type);
    if (!target) return false;
    const nextLv = (target.level || 1) + 1;
    return side.energy >= getUpgradeCost(type, side.doctrine, nextLv);
  }

  upgradeStructure(sideId, type) {
    const target = this.getNextUpgradeTarget(sideId, type);
    if (!target) return false;
    return this.upgradeStructureBySlot(sideId, target.slot);
  }

  upgradeStructureBySlot(sideId, slot) {
    const side = this.state[sideId];
    const b = side.buildings.find((x) => x.slot === slot);
    if (!b || b.type === 'decoyNuke' || (b.level || 1) >= MAX_BUILDING_LEVEL) return false;
    const nextLv = (b.level || 1) + 1;
    const cost = getUpgradeCost(b.type, side.doctrine, nextLv);
    if (side.energy < cost) return false;

    side.energy -= cost;
    b.level = nextLv;
    soundFX.playBuild();
    this.addLog('upgrade', { sideId, type: b.type, level: nextLv }, sideId === 'player' ? 'player' : 'ai');
    this.scene3D.syncState(this.state);
    this.emit();
    return true;
  }

  sellStructure(sideId, type) {
    const side = this.state[sideId];
    for (let i = side.buildings.length - 1; i >= 0; i--) {
      if (side.buildings[i].type === type) {
        return this.sellStructureBySlot(sideId, side.buildings[i].slot);
      }
    }
    return false;
  }

  sellStructureBySlot(sideId, slot) {
    const side = this.state[sideId];
    const idx = side.buildings.findIndex((b) => b.slot === slot);
    if (idx === -1) return false;
    const removed = side.buildings.splice(idx, 1)[0];
    const refund =
      removed.type === 'decoyNuke'
        ? 5
        : getSellRefund(removed.type, removed.level || 1, side.doctrine);
    side.energy += refund;
    if (removed.type === 'nuke' && this.countBuildings(side, 'nuke') === 0) {
      side.nukeCharge = 0;
    }
    if (removed.type === 'ionCannon' && this.countBuildings(side, 'ionCannon') === 0) {
      side.ionCharge = 0;
    }
    soundFX.playExplosion(0.65);
    this.addLog(
      'sell',
      { sideId, type: removed.type === 'decoyNuke' ? 'nuke' : removed.type, refund },
      sideId === 'player' ? 'player' : 'ai'
    );
    this.scene3D.syncState(this.state);
    this.emit();
    return true;
  }

  // Tactical Energy Sinks (non-turn-ending late-game energy spenders!)
  canUseEnergySink(sideId, sinkId) {
    const side = this.state[sideId];
    if (!ENERGY_SINKS[sinkId] || side.phase < 3) return false;
    const used = this.state.turnSinkCounts?.[sinkId] || 0;
    const cost = getEnergySinkCost(sinkId, used);
    if (side.energy < cost) return false;

    if (sinkId === 'shieldCap') {
      return side.shields < this.getMaxShields();
    }
    if (sinkId === 'overclock') {
      return this.getFirepowerSummary(sideId).canFire;
    }
    if (sinkId === 'nukeRush') {
      if (used >= 1) return false;
      const maxCharge = getNukeMaxCharge(side.doctrine);
      return this.countBuildings(side, 'nuke') > 0 && side.nukeCharge < maxCharge;
    }
    return false;
  }

  executeEnergySink(sideId, sinkId) {
    if (!this.canUseEnergySink(sideId, sinkId)) return false;
    const side = this.state[sideId];
    const used = this.state.turnSinkCounts[sinkId] || 0;
    const cost = getEnergySinkCost(sinkId, used);
    side.energy -= cost;
    this.state.turnSinkCounts[sinkId] = used + 1;

    if (sinkId === 'shieldCap') {
      const gained = this.addShields(side, 2);
      soundFX.playShield();
      this.scene3D.playShieldRecharge(sideId, gained);
      this.addLog('sinkShieldCap', { sideId, cost, gained }, sideId === 'player' ? 'player' : 'ai');
    } else if (sinkId === 'overclock') {
      this.state.turnFireBonus += 3;
      soundFX.playBuild();
      this.addLog('sinkOverclock', { sideId, cost, bonus: this.state.turnFireBonus }, sideId === 'player' ? 'player' : 'ai');
    } else if (sinkId === 'nukeRush') {
      const maxCharge = getNukeMaxCharge(side.doctrine);
      side.nukeCharge = Math.min(maxCharge, side.nukeCharge + 1);
      if (side.nukeCharge === maxCharge) {
        soundFX.playNukeSiren();
      } else {
        soundFX.playBuild();
      }
      this.addLog('sinkNukeRush', { sideId, cost, cur: side.nukeCharge, max: maxCharge }, 'alert');
    }

    this.scene3D.syncState(this.state);
    this.emit();
    return true;
  }

  // RPS Hand Ban (Seal 1 locked rival's hand for NEXT round: 10⚡, 4-round cooldown!)
  // Targets ONLY the selected enemy (fair in both 1v1 and 4-8P Ring Brawls!)
  canUseHandBan(sideId) {
    const side = this.state[sideId];
    return (
      side.phase >= 3 &&
      side.banCooldown === 0 &&
      side.energy >= HAND_BAN_COST &&
      this.getEnemySides(sideId).length > 0
    );
  }

  executeHandBan(sideId, hand, targetIdOverride = null) {
    if (!HAND_META[hand] || !this.canUseHandBan(sideId)) return false;
    const targetId = this.resolveTargetId(sideId, targetIdOverride);
    if (!targetId) return false;
    const side = this.state[sideId];
    side.energy -= HAND_BAN_COST;
    side.banCooldown = HAND_BAN_COOLDOWN;
    this.state.pendingBans[targetId] = hand;
    soundFX.playEmp();
    this.addLog('handBanned', { sideId, targetId, hand }, 'alert');
    this.emit();
    return true;
  }

  // Espionage / Intelligence Network (0: Basic 0%, 1: Military 50%, 2: Secrets Cracked 100%)
  // Radar gives -1⚡ spy cost discount!
  getIntelLevel(viewerId, targetId) {
    if (viewerId === targetId) return 2;
    return this.state.intelLevels?.[viewerId]?.[targetId] ?? 0;
  }

  getSpyCost(sideId, targetId) {
    const cur = this.getIntelLevel(sideId, targetId);
    const base = cur <= 0 ? SPY_COST_LV1 : SPY_COST_LV2;
    const hasRadar = this.countBuildings(this.state[sideId], 'radar') > 0;
    return Math.max(2, base - (hasRadar ? 1 : 0));
  }

  canDispatchSpy(sideId, targetId) {
    const side = this.state[sideId];
    const target = this.state[targetId];
    if (!side || !target || side.eliminated || target.eliminated || sideId === targetId) return false;
    if (side.phase < 3) return false;
    if (this.getIntelLevel(sideId, targetId) >= 2) return false;
    return side.energy >= this.getSpyCost(sideId, targetId);
  }

  dispatchSpy(sideId, targetId) {
    if (!this.canDispatchSpy(sideId, targetId)) return false;
    const side = this.state[sideId];
    const cost = this.getSpyCost(sideId, targetId);
    side.energy -= cost;
    const nextLv = Math.min(2, this.getIntelLevel(sideId, targetId) + 1);
    if (!this.state.intelLevels[sideId]) this.state.intelLevels[sideId] = {};
    this.state.intelLevels[sideId][targetId] = nextLv;
    soundFX.playBuild();
    this.addLog(
      'spySuccess',
      { sideId, targetId, level: nextLv, pct: nextLv >= 2 ? 100 : 50 },
      sideId === 'player' ? 'player' : 'ai'
    );
    this.emit();
    return true;
  }

  // 4-8P Interactive Diplomacy: Voluntary Truces, Energy Gifts, Joint Bounties & Trust!
  getRelation(a, b) {
    return this.state.relations?.[a]?.[b] ?? 0;
  }

  adjustRelation(a, b, delta) {
    if (!this.state.relations?.[a] || a === b) return;
    this.state.relations[a][b] = Math.max(-100, Math.min(100, (this.state.relations[a][b] || 0) + delta));
  }

  hasTruce(a, b) {
    return (this.state.truces || []).some(
      (tr) => (tr.a === a && tr.b === b) || (tr.a === b && tr.b === a)
    );
  }

  getTruceTurns(a, b) {
    const tr = (this.state.truces || []).find(
      (x) => (x.a === a && x.b === b) || (x.a === b && x.b === a)
    );
    return tr ? tr.turnsLeft : 0;
  }

  hasJointBounty(targetId) {
    return (this.state.jointBounties || []).some((b) => b.target === targetId);
  }

  getJointBountyTurns(targetId) {
    const b = (this.state.jointBounties || []).find((x) => x.target === targetId);
    return b ? b.turnsLeft : 0;
  }

  hasPendingProposalBetween(a, b) {
    return (this.state.pendingProposals || []).some(
      (p) => (p.from === a && p.to === b) || (p.from === b && p.to === a)
    );
  }

  canFormTruce(sideId, targetId) {
    if (this.state.playerCount < 4) return false;
    if (this.getAliveSides().length < 3) return false;
    const side = this.state[sideId];
    const target = this.state[targetId];
    if (!side || !target || side.eliminated || target.eliminated || sideId === targetId) return false;
    if (side.phase < 3 || side.truceCooldown > 0 || side.energy < TRUCE_COST) return false;
    if (this.hasTruce(sideId, targetId)) return false;
    if (this.hasPendingProposalBetween(sideId, targetId)) return false;
    return true;
  }

  // AI evaluates voluntary truce proposals based on trust, danger, and relative strength!
  evaluateAiTruceOffer(aiId, proposerId) {
    const ai = this.state[aiId];
    const prop = this.state[proposerId];
    let score = this.getRelation(aiId, proposerId);

    if (prop.bountyTurns > 0) {
      return { accept: false, reasonKey: 'diploReasonBetrayer' };
    }

    const aiFlags = ai.flags.filter((f) => f === 'alive').length;
    if (ai.shields <= 3 || aiFlags <= 2) score += 32;

    // 3rd-party threat (someone else close to Nuke or dominating) encourages truce!
    const thirdPartyThreat = this.getAliveSides().some((eid) => {
      if (eid === aiId || eid === proposerId) return false;
      const es = this.state[eid];
      return es.nukeCharge >= getNukeMaxCharge(es.doctrine) - 1 || es.buildings.length >= ai.buildings.length + 5;
    });
    if (thirdPartyThreat) score += 24;

    // If AI is much stronger and proposer is vulnerable, AI wants to finish them off!
    if (ai.buildings.length >= prop.buildings.length + 4 && prop.shields <= 2) {
      score -= 42;
      if (score < 0) return { accept: false, reasonKey: 'diploReasonDominant' };
    }

    const activeTrucesCount = (this.state.truces || []).filter(
      (tr) => tr.a === aiId || tr.b === aiId
    ).length;
    if (activeTrucesCount >= 2) {
      score -= 38;
      if (score < 0) return { accept: false, reasonKey: 'diploReasonTooMany' };
    }

    if (score >= -5) return { accept: true, reasonKey: 'diploReasonAccepted' };
    return { accept: false, reasonKey: 'diploReasonDistrust' };
  }

  // Voluntary Truce Proposal (AI responds immediately via personality; Humans respond in Diplomacy Modal!)
  formTruce(sideId, targetId) {
    if (!this.canFormTruce(sideId, targetId)) return false;
    const side = this.state[sideId];

    if (this.isAiControlled(targetId)) {
      const verdict = this.evaluateAiTruceOffer(targetId, sideId);
      if (verdict.accept) {
        side.energy -= TRUCE_COST;
        side.truceCooldown = TRUCE_COOLDOWN;
        this.state.truces.push({ a: sideId, b: targetId, turnsLeft: TRUCE_DURATION });
        this.adjustRelation(targetId, sideId, 15);
        this.adjustRelation(sideId, targetId, 15);
        soundFX.playShield();
        this.addLog('truceFormed', { sideId, targetId, turns: TRUCE_DURATION }, 'alert');
      } else {
        // Rejected by AI: 0 energy spent, brief 1-turn cooldown
        side.truceCooldown = 1;
        soundFX.playClick();
        this.addLog(
          'truceRejected',
          { sideId, targetId, reasonKey: verdict.reasonKey },
          'system'
        );
      }
      this.emit();
      return true;
    }

    // Target is Human: place Truce Proposal in pending queue (escrow 4⚡, refunded if declined!)
    side.energy -= TRUCE_COST;
    side.truceCooldown = TRUCE_COOLDOWN;
    const pid = this.state.proposalCounter++;
    this.state.pendingProposals.push({
      id: pid,
      from: sideId,
      to: targetId,
      type: 'truce',
      turns: TRUCE_DURATION,
      round: this.state.round,
    });
    soundFX.playClick();
    this.addLog('truceProposed', { sideId, targetId }, 'alert');
    this.emit();
    return true;
  }

  respondTruceProposal(responderId, proposalId, accept) {
    const idx = (this.state.pendingProposals || []).findIndex(
      (p) => p.id === proposalId && p.to === responderId
    );
    if (idx === -1) return false;
    const prop = this.state.pendingProposals.splice(idx, 1)[0];
    const proposer = this.state[prop.from];
    const responder = this.state[responderId];
    if (!proposer || proposer.eliminated || !responder || responder.eliminated) {
      this.emit();
      return false;
    }

    if (accept && this.getAliveSides().length >= 3 && !this.hasTruce(prop.from, responderId)) {
      this.state.truces.push({ a: prop.from, b: responderId, turnsLeft: prop.turns });
      this.adjustRelation(prop.from, responderId, 15);
      this.adjustRelation(responderId, prop.from, 15);
      soundFX.playShield();
      this.addLog('truceFormed', { sideId: prop.from, targetId: responderId, turns: prop.turns }, 'alert');
    } else {
      // Refund escrowed cost if declined!
      proposer.energy += TRUCE_COST;
      proposer.truceCooldown = Math.min(proposer.truceCooldown, 1);
      this.adjustRelation(prop.from, responderId, -10);
      soundFX.playClick();
      this.addLog('truceDeclined', { sideId: responderId, targetId: prop.from }, 'system');
    }
    this.emit();
    return true;
  }

  breakTruce(sideId, targetId) {
    const tIdx = (this.state.truces || []).findIndex(
      (tr) => (tr.a === sideId && tr.b === targetId) || (tr.a === targetId && tr.b === sideId)
    );
    if (tIdx === -1) return false;
    this.state.truces.splice(tIdx, 1);
    const side = this.state[sideId];
    side.bountyTurns = BETRAY_DURATION;
    this.adjustRelation(targetId, sideId, -60);
    this.getAliveSides().forEach((eid) => {
      if (eid !== sideId && eid !== targetId) this.adjustRelation(eid, sideId, -22);
    });
    soundFX.playEmp();
    this.addLog('truceBroken', { sideId, targetId }, 'alert');
    this.emit();
    return true;
  }

  canSendGift(fromId, targetId) {
    if (this.state.playerCount < 4) return false;
    const from = this.state[fromId];
    const target = this.state[targetId];
    if (!from || !target || from.eliminated || target.eliminated || fromId === targetId) return false;
    return from.phase >= 3 && !from.giftedThisRound && from.energy >= GIFT_ENERGY_COST;
  }

  sendEnergyGift(fromId, targetId) {
    if (!this.canSendGift(fromId, targetId)) return false;
    const from = this.state[fromId];
    const target = this.state[targetId];
    from.energy -= GIFT_ENERGY_COST;
    from.giftedThisRound = true;
    target.energy += GIFT_ENERGY_COST;
    this.adjustRelation(targetId, fromId, 28);
    this.adjustRelation(fromId, targetId, 15);
    soundFX.playBuild();
    this.addLog('giftSent', { sideId: fromId, targetId, amount: GIFT_ENERGY_COST }, 'alert');
    this.emit();
    return true;
  }

  canIssueJointBounty(issuerId, targetId) {
    if (this.state.playerCount < 4 || this.getAliveSides().length < 3) return false;
    const issuer = this.state[issuerId];
    const target = this.state[targetId];
    if (!issuer || !target || issuer.eliminated || target.eliminated || issuerId === targetId) return false;
    if (issuer.phase < 3 || issuer.bountyCooldown > 0 || issuer.energy < JOINT_BOUNTY_COST) return false;
    if (this.hasJointBounty(targetId)) return false;
    return true;
  }

  issueJointBounty(issuerId, targetId) {
    if (!this.canIssueJointBounty(issuerId, targetId)) return false;
    const issuer = this.state[issuerId];
    issuer.energy -= JOINT_BOUNTY_COST;
    issuer.bountyCooldown = JOINT_BOUNTY_COOLDOWN;
    this.state.jointBounties.push({
      target: targetId,
      issuer: issuerId,
      turnsLeft: JOINT_BOUNTY_DURATION,
      reward: JOINT_BOUNTY_REWARD,
    });
    this.adjustRelation(targetId, issuerId, -22);
    soundFX.playEmp();
    this.addLog(
      'jointBountyIssued',
      { sideId: issuerId, targetId, reward: JOINT_BOUNTY_REWARD, turns: JOINT_BOUNTY_DURATION },
      'alert'
    );
    this.emit();
    return true;
  }

  // Proactive AI Diplomacy: pressured AI occasionally sends voluntary Truce proposals to human players!
  maybeProposeAiTruces() {
    if (this.state.playerCount < 4 || this.getAliveSides().length < 3) return;
    const aliveHumans = this.getAliveSides().filter((id) => !this.isAiControlled(id) && this.state[id].phase >= 3);
    if (aliveHumans.length === 0) return;

    const candidates = this.getAliveSides().filter((id) => {
      if (!this.isAiControlled(id)) return false;
      const s = this.state[id];
      const aliveFlags = s.flags.filter((f) => f === 'alive').length;
      return (
        s.phase >= 3 &&
        s.truceCooldown === 0 &&
        s.energy >= TRUCE_COST &&
        (s.shields <= 3 || aliveFlags <= 2)
      );
    });
    if (candidates.length === 0 || Math.random() > 0.34) return;

    const aiId = candidates[Math.floor(Math.random() * candidates.length)];
    const validTargets = aliveHumans.filter(
      (hid) =>
        this.getRelation(aiId, hid) >= -20 &&
        !this.hasTruce(aiId, hid) &&
        !this.hasPendingProposalBetween(aiId, hid) &&
        this.state[hid].bountyTurns === 0
    );
    if (validTargets.length === 0) return;
    const targetId = validTargets[Math.floor(Math.random() * validTargets.length)];
    this.formTruce(aiId, targetId);
  }

  getRoundIncoming(sideId) {
    if (!this.state.roundIncoming[sideId]) {
      this.state.roundIncoming[sideId] = { attackers: new Set(), flagsLost: 0, charsLost: 0 };
    }
    return this.state.roundIncoming[sideId];
  }

  handleAttackDiplomacy(attackerId, defenderId) {
    if (this.state.playerCount < 4) return;
    const atk = this.state[attackerId];
    const def = this.state[defenderId];

    // Record multi-attacker pressure for Anti-Focus-Fire Emergency Mobilization!
    this.getRoundIncoming(defenderId).attackers.add(attackerId);
    this.adjustRelation(defenderId, attackerId, -14);

    // Check Backstab!
    const tIdx = this.state.truces.findIndex(
      (tr) => (tr.a === attackerId && tr.b === defenderId) || (tr.a === defenderId && tr.b === attackerId)
    );
    if (tIdx !== -1) {
      this.state.truces.splice(tIdx, 1);
      atk.bountyTurns = BETRAY_DURATION;
      this.adjustRelation(defenderId, attackerId, -60);
      this.getAliveSides().forEach((eid) => {
        if (eid !== attackerId && eid !== defenderId) this.adjustRelation(eid, attackerId, -22);
      });
      this.addLog('truceBroken', { sideId: attackerId, targetId: defenderId }, 'alert');
    }

    // Claim Backstab Bounty if target is marked as a betrayer!
    if (def.bountyTurns > 0) {
      atk.energy += BETRAY_BOUNTY;
      this.addLog('bountyClaimed', { sideId: attackerId, targetId: defenderId, bonus: BETRAY_BOUNTY }, 'alert');
    }

    // Claim Joint Target Bounty if target has an active joint warrant!
    const jb = (this.state.jointBounties || []).find((b) => b.target === defenderId);
    if (jb) {
      atk.energy += jb.reward;
      this.addLog('bountyClaimed', { sideId: attackerId, targetId: defenderId, bonus: jb.reward }, 'alert');
    }
  }

  // Secret Traps & Decoy Silo
  canDeployTrap(sideId, trapId) {
    const side = this.state[sideId];
    const trap = TRAPS[trapId];
    if (!trap || side.phase < 3 || side.energy < trap.cost) return false;
    if (trapId === 'decoyNuke') {
      if (!this.rules.superWeapons) return false;
      if (side.buildings.length >= MAX_BUILDING_SLOTS) return false;
      if (this.countBuildings(side, 'decoyNuke') >= 1) return false;
      return true;
    }
    if (side.traps.length >= 2) return false;
    if (side.traps.includes(trapId)) return false;
    return true;
  }

  deployTrap(sideId, trapId) {
    if (!this.canDeployTrap(sideId, trapId)) return false;
    const side = this.state[sideId];
    const trap = TRAPS[trapId];
    side.energy -= trap.cost;

    if (trapId === 'decoyNuke') {
      const slot = this.getNextFreeSlot(side);
      if (slot === -1) return false;
      side.buildings.push({ uid: buildingUidCounter++, type: 'decoyNuke', slot, level: 1 });
      soundFX.playBuild();
      this.addLog('decoyPlaced', { sideId }, sideId === 'player' ? 'player' : 'ai');
    } else {
      side.traps.push(trapId);
      soundFX.playShield();
      this.addLog('trapPlaced', { sideId }, sideId === 'player' ? 'player' : 'ai');
    }

    this.scene3D.syncState(this.state);
    this.emit();
    return true;
  }

  // Fortress Doctrine exclusive FREE-ACTION tactical defense: Iron Curtain (14⚡ + 4-round cooldown)
  // Does NOT end your turn — pair with Salvo or Shield Repair on crucial nuke-alert turns!
  executeIronCurtain(sideId) {
    const side = this.state[sideId];
    if (
      !side ||
      side.eliminated ||
      side.phase < 3 ||
      side.doctrine !== 'fortress' ||
      side.energy < IRON_CURTAIN_COST ||
      side.ironCurtain ||
      side.ironCurtainCooldown > 0
    ) {
      return false;
    }
    side.energy -= IRON_CURTAIN_COST;
    side.ironCurtain = true;
    side.ironCurtainCooldown = IRON_CURTAIN_COOLDOWN;
    soundFX.playShield();
    this.addLog('ironCurtainOn', { sideId }, 'alert');
    this.scene3D.playShieldRecharge(sideId, 0);
    this.scene3D.syncState(this.state);
    this.emit();
    return true;
  }

  upgradeThorns(sideId) {
    const side = this.state[sideId];
    if (side.phase < 3 || side.energy < THORNS_COST || side.thorns >= MAX_THORNS) return false;
    side.energy -= THORNS_COST;
    side.thorns = Math.min(MAX_THORNS, side.thorns + 2);
    if (side.shields === 0) this.addShields(side, 1);
    soundFX.playShield();
    this.addLog('thorns', { sideId }, sideId === 'player' ? 'player' : 'ai');
    this.scene3D.syncState(this.state);
    this.emit();
    return true;
  }

  // Dynamic Battlefield Event scheduler (deterministic by round for P2P sync!)
  tickBattlefieldEvents() {
    if (!this.rules.battlefieldEvents) return;
    const anyPhase3 = this.getAliveSides().some((id) => this.state[id].phase >= 3);
    if (!anyPhase3) return;

    if (this.state.activeEvent) {
      if (this.state.activeEvent.type !== 'airdrop') {
        this.state.activeEvent.turnsLeft -= 1;
        if (this.state.activeEvent.turnsLeft <= 0) {
          this.state.activeEvent = null;
        }
      }
      return;
    }

    if (this.state.round >= 3 && (this.state.round - 3) % 4 === 0) {
      const cycle = ['airdrop', 'ionStorm', 'gale'];
      const chosen = cycle[this.state.eventCounter % cycle.length];
      this.state.eventCounter += 1;

      if (chosen === 'airdrop') {
        this.state.activeEvent = { type: 'airdrop', turnsLeft: 99 };
        this.addLog('airdropSpawned', {}, 'alert');
      } else if (chosen === 'ionStorm') {
        this.state.activeEvent = { type: 'ionStorm', turnsLeft: 2 };
        this.addLog('eventIonStorm', {}, 'alert');
      } else {
        this.state.activeEvent = { type: 'gale', turnsLeft: 2 };
        this.addLog('eventGale', {}, 'alert');
      }
    }
  }

  chooseAiHand(aiId = 'ai') {
    const banned = this.state.bannedHands?.[aiId];
    const hands = ['rock', 'scissors', 'paper'].filter((h) => h !== banned);
    if (this.state.aiDifficulty !== 'hard') {
      return hands[Math.floor(Math.random() * hands.length)];
    }

    // In 4-8P Brawl, scale down hard AI prediction slightly so AI armies throw varied hands
    const predictChance = this.state.playerCount >= 4 ? 0.24 : 0.42;
    if (Math.random() < predictChance) {
      const hist = this.state.playerHandHistory;
      let predicted = null;

      if (hist.length >= 2 && hist[hist.length - 1] === hist[hist.length - 2]) {
        predicted = hist[hist.length - 1];
      } else if (hist.length >= 3) {
        const freq = { rock: 0, scissors: 0, paper: 0 };
        hist.forEach((h) => freq[h]++);
        const sorted = Object.entries(freq).sort((a, b) => b[1] - a[1]);
        if (sorted[0][1] > sorted[1][1]) predicted = sorted[0][0];
      }

      if (!predicted && this.rules.handBonus && this.state.player.phase === 3 && !this.state.player.eliminated) {
        if (this.state.player.shields <= 2) {
          predicted = Math.random() < 0.6 ? 'paper' : 'rock';
        } else if (this.state[aiId].shields === 0) {
          predicted = 'scissors';
        }
      }

      if (predicted) {
        const ctr = counterOf(predicted);
        if (hands.includes(ctr)) return ctr;
      }
    }

    return hands[Math.floor(Math.random() * hands.length)];
  }

  submitRpsHand(hand, sideOverride = null) {
    if (this.state.turnStage !== 'rps' || this.state.winner) return false;

    if (this.state.mode === 'ai' || this.state.mode === 'ffa4' || this.state.mode === 'survival') {
      if (!this.state.player.eliminated && this.state.bannedHands?.player === hand) return false;
      soundFX.playClick();
      const handsMap = {};
      this.getAliveSides().forEach((id) => {
        handsMap[id] = id === 'player' ? hand : this.chooseAiHand(id);
      });
      if (!this.state.player.eliminated) {
        this.state.playerHandHistory.push(hand);
        if (this.state.playerHandHistory.length > 6) this.state.playerHandHistory.shift();
      }
      this.resolveMultiRps(handsMap);
      return true;
    }

    if (this.state.mode === 'local' || this.state.mode === 'local4') {
      const alive = this.getAliveSides();
      const curSide = this.state.localRpsTurn;
      if (this.state.bannedHands?.[curSide] === hand) return false;
      soundFX.playClick();
      this.state.pendingHands[curSide] = hand;
      const curIdx = alive.indexOf(curSide);
      if (curIdx < alive.length - 1) {
        this.state.localRpsTurn = alive[curIdx + 1];
        this.emit();
        return true;
      } else {
        const handsMap = {};
        alive.forEach((id) => {
          handsMap[id] = this.state.pendingHands[id];
          this.state.pendingHands[id] = null;
        });
        this.state.localRpsTurn = alive[0];
        this.resolveMultiRps(handsMap);
        return true;
      }
    }

    if (this.state.mode === 'online') {
      const side = sideOverride || this.state.localSide;
      if (!this.state[side] || this.state[side].eliminated) return false;
      if (this.isAiControlled(side)) return false;
      if (this.state.bannedHands?.[side] === hand) return false;
      if (this.state.pendingHands[side]) return false;
      if (side === this.state.localSide) soundFX.playClick();
      this.state.pendingHands[side] = hand;
      if (!this.tryResolveOnlineRps()) {
        this.emit();
      }
      return true;
    }

    return false;
  }

  // Handles both classic 1v1 and 4-Player Four-Corner Multi-Winner RPS!
  resolveMultiRps(handsMap) {
    const alive = this.getAliveSides();

    // Clear active bans & reset per-round anti-focus tracker once RPS hands are revealed
    this.state.bannedHands = Object.fromEntries(SIDES_ALL.map((id) => [id, null]));
    this.state.roundIncoming = {};

    // 1. Passive economy, cooldown ticks, Nuke & Orbital Ion charging for all alive sides
    alive.forEach((id) => {
      const s = this.state[id];
      s.energy += this.getPassiveIncome(s);
      if (s.ironCurtainCooldown > 0 && !s.ironCurtain) s.ironCurtainCooldown -= 1;
      if (s.abmCooldown > 0) s.abmCooldown -= 1;
      if (s.banCooldown > 0) s.banCooldown -= 1;
      if (s.truceCooldown > 0) s.truceCooldown -= 1;
      if (s.bountyCooldown > 0) s.bountyCooldown -= 1;
      s.giftedThisRound = false;
      if (s.bountyTurns > 0) s.bountyTurns -= 1;

      const perkFastCharge = id === 'player' && this.getPerkStacks('counterStrike') > 0 && this.state.round % 2 === 0 ? 1 : 0;

      const nukeCount = this.countBuildings(s, 'nuke');
      const maxCharge = getNukeMaxCharge(s.doctrine);
      if (nukeCount > 0 && s.nukeCharge < maxCharge) {
        const hasEliteNuke = s.buildings.some((b) => b.type === 'nuke' && (b.level || 1) >= 2);
        const step = (nukeCount >= 2 ? 2 : hasEliteNuke && this.state.round % 2 === 0 ? 2 : 1) + perkFastCharge;
        s.nukeCharge = Math.min(maxCharge, s.nukeCharge + step);
        if (s.nukeCharge === maxCharge) {
          soundFX.playNukeSiren();
          this.addLog('nukeReadyAlert', { sideId: id, max: maxCharge }, 'alert');
        }
      }

      const ionCount = this.countBuildings(s, 'ionCannon');
      const ionMax = getIonMaxCharge(s.doctrine);
      if (ionCount > 0 && s.ionCharge < ionMax) {
        const hasEliteIon = s.buildings.some((b) => b.type === 'ionCannon' && (b.level || 1) >= 2);
        const step = (ionCount >= 2 ? 2 : hasEliteIon && this.state.round % 2 === 0 ? 2 : 1) + perkFastCharge;
        s.ionCharge = Math.min(ionMax, s.ionCharge + step);
        if (s.ionCharge === ionMax) {
          this.addLog('ionReadyAlert', { sideId: id, max: ionMax }, 'alert');
        }
      }
    });

    // Tick 4-8P truces, joint bounties & expire old unanswered proposals
    if (this.state.truces.length > 0) {
      this.state.truces = this.state.truces
        .map((tr) => ({ ...tr, turnsLeft: tr.turnsLeft - 1 }))
        .filter((tr) => tr.turnsLeft > 0);
    }
    if (this.state.jointBounties?.length > 0) {
      this.state.jointBounties = this.state.jointBounties
        .map((b) => ({ ...b, turnsLeft: b.turnsLeft - 1 }))
        .filter((b) => b.turnsLeft > 0);
    }
    if (this.state.pendingProposals?.length > 0) {
      const kept = [];
      this.state.pendingProposals.forEach((p) => {
        const aliveBoth = !this.state[p.from]?.eliminated && !this.state[p.to]?.eliminated;
        if (aliveBoth && this.state.round - p.round < 2) {
          kept.push(p);
        } else if (this.state[p.from] && !this.state[p.from].eliminated) {
          // Refund expired proposal cost
          this.state[p.from].energy += TRUCE_COST;
        }
      });
      this.state.pendingProposals = kept;
    }

    // 2. Determine RPS winners among alive factions
    // Classic 2-4P: exactly 2 distinct hands -> winning hand beats losing hand.
    // 5-8P Ring Brawl: when all 3 hands appear, score each hand by (beatsCount - beatenByCount)
    // so 8-player rounds don't stall in 88% 3-way draws! Only an exact 3-way count tie draws!
    const uniqueHands = [...new Set(alive.map((id) => handsMap[id]).filter(Boolean))];
    let winHands = [];
    if (uniqueHands.length === 2) {
      const [h0, h1] = uniqueHands;
      winHands = [HAND_META[h0].beats === h1 ? h0 : h1];
    } else if (uniqueHands.length === 3 && alive.length >= 5) {
      const counts = { rock: 0, scissors: 0, paper: 0 };
      alive.forEach((id) => {
        if (handsMap[id]) counts[handsMap[id]]++;
      });
      const nets = {
        rock: counts.scissors - counts.paper,
        scissors: counts.paper - counts.rock,
        paper: counts.rock - counts.scissors,
      };
      const maxNet = Math.max(nets.rock, nets.scissors, nets.paper);
      if (maxNet > 0) {
        winHands = Object.keys(nets).filter((h) => nets[h] === maxNet);
      }
    }

    const winHand = winHands[0] || null;
    const winners = winHands.length > 0 ? alive.filter((id) => winHands.includes(handsMap[id])) : [];
    const losers = winHands.length > 0 ? alive.filter((id) => !winHands.includes(handsMap[id])) : [];
    const isDraw = winners.length === 0;

    // 3. Play sound appropriate for viewer
    const viewerSide = this.state.mode === 'online' ? this.state.localSide : 'player';
    const soundRes = isDraw ? 'draw' : winners.includes(viewerSide) ? 'win' : 'lose';
    soundFX.playRpsResult(soundRes);

    // 4. Draw branch
    if (isDraw) {
      alive.forEach((id) => {
        this.state[id].energy += 2;
      });
      this.state.lastRps = {
        hands: { ...handsMap },
        playerHand: handsMap.player,
        aiHand: handsMap.ai,
        winners: [],
        winHand: null,
        result: 'draw',
        bonusKey: 'bonusDraw',
      };
      if (this.state.playerCount >= 4) {
        this.addLog('draw4P', { round: this.state.round }, 'draw');
      } else {
        this.addLog(
          'draw',
          {
            round: this.state.round,
            pEmoji: HAND_META[handsMap.player].emoji,
            aEmoji: HAND_META[handsMap.ai].emoji,
          },
          'draw'
        );
      }
      this.state.turnStage = 'animating';
      this.scene3D.syncState(this.state);
      this.emit();

      this.defer(() => {
        if (this.state.winner) return;
        this.state.round += 1;
        this.tickBattlefieldEvents();
        this.state.turnStage = 'rps';
        this.state.localRpsTurn = this.getAliveSides()[0] || 'player';
        this.scene3D.syncState(this.state);
        this.emit();
        this.scheduleAiOnlyRpsIfNeeded();
      }, 950);
      return;
    }

    // 5. Apply winner & loser rewards
    this.state.pendingTurnBonuses = {};

    // Claim Airdrop Crate if hovering!
    if (this.state.activeEvent?.type === 'airdrop') {
      this.state.activeEvent = null;
      const shared = winners.length > 1;
      const eGain = shared ? 5 : 8;
      const sGain = shared ? 1 : 2;
      winners.forEach((wId) => {
        this.state[wId].energy += eGain;
        this.addShields(this.state[wId], sGain);
        this.scene3D.playAirdropClaim(wId);
      });
      soundFX.playBuild();
      this.addLog('airdropClaimed', { sideId: winners[0], count: winners.length }, 'alert');
    }

    let primaryBonusKey = 'bonusWinBasic';
    winners.forEach((wId) => {
      const winSide = this.state[wId];
      winSide.winStreak += 1;
      winSide.loseStreak = 0;
      winSide.energy += 2;

      // Lv.2 (+1) / Lv.3 (+2) Shield Generators grant passive shields on RPS WIN (capped at +5/win!)
      const shieldGenPassive = Math.min(5, this.sumBuildingPower(winSide, 'shieldGen', 0, 1, 2));
      if (winSide.phase === 3 && shieldGenPassive > 0) {
        this.addShields(winSide, shieldGenPassive);
      }

      let fireBonus = 0;
      let repairBonus = 0;
      if (this.rules.handBonus && winSide.phase === 3) {
        const useGenericBonus = this.state.playerCount >= 4 || wId === 'player';
        if (winHand === 'rock') {
          this.addShields(winSide, 1);
          primaryBonusKey = useGenericBonus ? 'bonusRock' : 'bonusAiRock';
        } else if (winHand === 'scissors') {
          fireBonus = 2;
          primaryBonusKey = useGenericBonus ? 'bonusScissors' : 'bonusAiScissors';
        } else if (winHand === 'paper') {
          winSide.energy += 3;
          repairBonus = 2;
          primaryBonusKey = useGenericBonus ? 'bonusPaper' : 'bonusAiPaper';
        }
      }
      this.state.pendingTurnBonuses[wId] = { fireBonus, repairBonus };
    });

    losers.forEach((lId) => {
      const loseSide = this.state[lId];
      loseSide.winStreak = 0;
      loseSide.loseStreak += 1;
      if (loseSide.phase === 3) {
        const underdogEnergy = loseSide.loseStreak >= 2 ? 3 : 2;
        loseSide.energy += underdogEnergy;
        let emergencyShield = 0;
        if (loseSide.loseStreak >= 2 && loseSide.shields < 3) {
          emergencyShield = this.addShields(loseSide, 1);
        }
        if (loseSide.loseStreak >= 2) {
          this.addLog(
            'comebackBonus',
            { sideId: lId, energy: underdogEnergy, shield: emergencyShield > 0 },
            'system'
          );
        }
      }
    });

    const result2P = winners.includes('player') ? 'win' : 'lose';
    this.state.lastRps = {
      hands: { ...handsMap },
      playerHand: handsMap.player,
      aiHand: handsMap.ai,
      winners: [...winners],
      winHand,
      result: result2P,
      bonusKey:
        winners.includes('player')
          ? primaryBonusKey
          : this.state.playerCount >= 4
          ? 'bonusMultiWin'
          : primaryBonusKey,
    };

    // Put human winners first in the queue for crisp UX, then AI winners
    const orderedWinners = [...winners].sort((a, b) => {
      const aAi = this.isAiControlled(a) ? 1 : 0;
      const bAi = this.isAiControlled(b) ? 1 : 0;
      return aAi - bAi;
    });
    this.state.winnerQueue = orderedWinners;

    this.scene3D.syncState(this.state);
    this.advanceWinnerQueue(true);
  }

  advanceWinnerQueue(isFirstFromRps = false) {
    if (this.state.winner) {
      this.emit();
      return;
    }

    // Pop next living winner
    let nextSide = null;
    while (this.state.winnerQueue.length > 0) {
      const candidate = this.state.winnerQueue.shift();
      if (!this.state[candidate].eliminated) {
        nextSide = candidate;
        break;
      }
    }

    if (!nextSide) {
      // Anti-Focus-Fire Emergency Mobilization in 4-8P Brawl:
      // Any survivor attacked by 2+ rivals in the same round gets +3⚡ +2🛡️ to prevent unfair ganging!
      if (this.state.playerCount >= 4) {
        this.getAliveSides().forEach((id) => {
          const inc = this.state.roundIncoming[id];
          if (inc && inc.attackers.size >= 2 && this.state[id].phase >= 3) {
            this.state[id].energy += 3;
            this.addShields(this.state[id], 2);
            this.addLog('antiFocusBonus', { sideId: id, count: inc.attackers.size }, 'system');
          }
        });
      }

      // Round complete! Promote pending Hand Bans into active bans for next RPS!
      this.state.bannedHands = { ...this.state.pendingBans };
      this.state.pendingBans = Object.fromEntries(SIDES_ALL.map((id) => [id, null]));
      if (this.getAliveSides().length <= 2) {
        this.state.truces = [];
        this.state.jointBounties = [];
        this.state.pendingProposals = [];
      }

      this.state.round += 1;
      this.tickBattlefieldEvents();
      this.maybeProposeAiTruces();
      this.state.turnStage = 'rps';
      this.state.localRpsTurn = this.getAliveSides()[0] || 'player';
      this.scene3D.syncState(this.state);
      this.emit();

      // Auto-resolve RPS if ALL surviving sides in online/ffa4 are AI (e.g. human players eliminated)
      this.scheduleAiOnlyRpsIfNeeded();
      return;
    }

    this.state.activeSide = nextSide;
    const bonus = this.state.pendingTurnBonuses[nextSide] || { fireBonus: 0, repairBonus: 0 };
    this.state.turnFireBonus = bonus.fireBonus;
    this.state.turnRepairBonus = bonus.repairBonus;
    this.state.turnSinkCounts = { shieldCap: 0, overclock: 0, nukeRush: 0 };

    // Ensure selectedTarget points to a valid living rival of nextSide
    const enemies = this.getEnemySides(nextSide);
    if (!enemies.includes(this.state.selectedTarget)) {
      this.state.selectedTarget = enemies[0] || null;
    }

    if (this.isAiControlled(nextSide)) {
      this.state.turnStage = 'animating';
      this.emit();
      const fastBrawl = this.state.playerCount >= 5;
      this.defer(() => this.executeAiTurn(nextSide), fastBrawl ? 300 : isFirstFromRps ? 720 : 480);
    } else {
      this.state.turnStage = 'command';
      this.emit();
    }
  }

  scheduleAiOnlyRpsIfNeeded() {
    const aliveHumans = this.getAliveSides().filter((id) => !this.isAiControlled(id));
    if (
      (this.state.mode === 'ffa4' || this.state.mode === 'online') &&
      aliveHumans.length === 0 &&
      !this.state.winner
    ) {
      this.defer(() => {
        if (this.state.turnStage !== 'rps' || this.state.winner) return;
        if (this.state.mode === 'online') {
          this.tryResolveOnlineRps();
        } else {
          this.submitRpsHand('rock');
        }
      }, 700);
    }
  }

  advanceFoundation(sideId) {
    const side = this.state[sideId];
    if (!side || side.eliminated || side.phase >= 3) return false;

    if (side.phase === 1) {
      const idx = side.chars.indexOf('unbuilt');
      if (idx !== -1) {
        side.chars[idx] = 'alive';
        soundFX.playBuild();
        this.addLog(
          'charBuilt',
          { sideId, char: CORE_CHARS[idx], idx: idx + 1 },
          sideId === 'player' ? 'player' : 'ai'
        );
        if (!side.chars.includes('unbuilt')) {
          side.phase = 2;
          this.addLog('phase2Unlock', { sideId }, 'system');
        }
      }
    } else if (side.phase === 2) {
      const idx = side.flags.indexOf('unbuilt');
      if (idx !== -1) {
        side.flags[idx] = 'alive';
        soundFX.playBuild();
        this.addLog('flagBuilt', { sideId, idx: idx + 1 }, sideId === 'player' ? 'player' : 'ai');
        if (!side.flags.includes('unbuilt')) {
          side.phase = 3;
          const startShields = side.doctrine === 'fortress' ? 5 : 3;
          this.addShields(side, startShields);
          // Armored Corps starts Phase 3 with 1 free Infantry Barracks for early ground momentum!
          if (side.doctrine === 'infantry' && side.buildings.length < MAX_BUILDING_SLOTS) {
            const slot = this.getNextFreeSlot(side);
            if (slot !== -1) {
              side.buildings.push({ uid: buildingUidCounter++, type: 'barracks', slot, level: 1 });
            }
          }
          this.addLog('phase3Unlock', { sideId }, 'system');
        }
      }
    }

    this.scene3D.syncState(this.state);
    this.finishTurn(sideId === 'player' ? 420 : 560);
  }

  getFirepowerSummary(sideId) {
    const side = this.state[sideId];
    const cannons = this.countBuildings(side, 'cannon');
    const barracks = this.countBuildings(side, 'barracks');
    const airfields = this.countBuildings(side, 'airfield');
    const emps = this.countBuildings(side, 'emp');
    const jetsGrounded =
      this.state?.activeEvent?.type === 'gale' && side.doctrine !== 'airforce';
    const effectiveAirfields = jetsGrounded ? 0 : airfields;

    const cannonPerk = sideId === 'player' ? this.getPerkStacks('cannonVolley') * cannons : 0;
    const barracksPerk = sideId === 'player' ? this.getPerkStacks('armoredInfantry') * barracks : 0;
    const cannonDmg = this.sumBuildingPower(side, 'cannon', 1, 2, 3) + cannonPerk;
    const barracksDmg = this.sumBuildingPower(side, 'barracks', 2, 3, 5) + barracksPerk;
    const jetDmg = jetsGrounded
      ? 0
      : this.sumBuildingPower(side, 'airfield', 3, 5, 7) +
        (side.doctrine === 'airforce' ? effectiveAirfields : 0);
    const bonus =
      this.state.turnStage === 'command' && this.state.activeSide === sideId ? this.state.turnFireBonus : 0;
    const hasDirect = cannons + barracks + effectiveAirfields > 0;
    const rawDamage = cannonDmg + barracksDmg + jetDmg + (hasDirect ? bonus : 0);

    return {
      cannons,
      barracks,
      airfields: effectiveAirfields,
      emps,
      jetsGrounded,
      bonus,
      rawDamage,
      canFire: hasDirect || emps > 0,
    };
  }

  executeAllOutFire(attackerId, targetIdOverride = null) {
    const defenderId = this.resolveTargetId(attackerId, targetIdOverride);
    if (!defenderId) return false;
    const atk = this.state[attackerId];
    const def = this.state[defenderId];
    if (!atk || !def || atk.eliminated || def.eliminated || atk.phase < 3) return false;

    const summary = this.getFirepowerSummary(attackerId);
    if (!summary.canFire) return false;
    this.handleAttackDiplomacy(attackerId, defenderId);

    // 1. Check Defender's Fortress Iron Curtain!
    if (def.ironCurtain) {
      def.ironCurtain = false;
      soundFX.playShield();
      this.addLog('ironCurtainBlocked', { sideId: defenderId }, 'alert');
      this.state.turnStage = 'animating';
      this.scene3D.playAllOutFire(attackerId, defenderId, {
        empShred: 0,
        interceptedJets: 0,
        jetsGrounded: summary.jetsGrounded,
        totalDamage: 0,
        thornsTriggered: false,
      });
      this.scene3D.playTrapEffect(defenderId, 'vfx.ironCurtainBlock', '#facc15');
      this.scene3D.syncState(this.state);
      this.emit();
      this.finishTurn(1050);
      return true;
    }

    // 2. Check Defender's Secret EMP Jammer Trap
    const jamIdx = def.traps.indexOf('jammer');
    let jammed = false;
    if (jamIdx !== -1) {
      def.traps.splice(jamIdx, 1);
      jammed = true;
      soundFX.playEmp();
      this.addLog('jammerTriggered', { sideId: defenderId }, 'alert');
      this.defer(() => this.scene3D.playTrapEffect(attackerId, 'vfx.jammerBlock', '#c084fc'), 250);
    }

    // Infantry Doctrine perk (+2 shields) + Survival Armored Infantry perk (+1 shield per barracks!)
    if (atk.doctrine === 'infantry' && summary.barracks > 0) {
      this.addShields(atk, 2);
    }
    if (attackerId === 'player' && summary.barracks > 0) {
      const infPerk = this.getPerkStacks('armoredInfantry');
      if (infPerk > 0) this.addShields(atk, Math.min(4, summary.barracks * infPerk));
    }

    const shieldsBeforeSalvo = def.shields;

    // EMP shield shred (Lv.1 35%, Lv.2 50%, Lv.3 65%; Doomsday +2 extra)
    let empShred = 0;
    if (!jammed && summary.emps > 0 && def.shields > 0) {
      const empPct = this.sumBuildingPower(atk, 'emp', 0.35, 0.5, 0.65);
      const extraDoomsday = atk.doctrine === 'doomsday' ? 2 : 0;
      empShred = Math.min(
        def.shields,
        Math.max(2 * summary.emps + extraDoomsday, Math.ceil(def.shields * Math.min(0.75, empPct)) + extraDoomsday)
      );
      def.shields -= empShred;
    }

    // AA interception (Lv.1=1, Lv.2=2, Lv.3=3 jets; Airforce Doctrine bypasses 2 AA capacity + +1 jet dmg!)
    let aaCapacity = this.sumBuildingPower(def, 'aa', 1, 2, 3);
    if (atk.doctrine === 'airforce' && aaCapacity > 0) aaCapacity = Math.max(0, aaCapacity - 2);
    const interceptedJets = Math.min(summary.airfields, aaCapacity);
    // Survival AA Salvage perk: defender player gains +3⚡ per enemy jet shot down!
    if (defenderId === 'player' && interceptedJets > 0) {
      const salvage = this.getPerkStacks('aaSalvage');
      if (salvage > 0) def.energy += interceptedJets * salvage * 3;
    }

    const jetsList = summary.jetsGrounded
      ? []
      : atk.buildings.filter((b) => b.type === 'airfield').sort((a, b) => (a.level || 1) - (b.level || 1));
    const survivingJets = jetsList.slice(interceptedJets);
    const airforceBonus = atk.doctrine === 'airforce' ? survivingJets.length : 0;
    const jetDmg =
      survivingJets.reduce(
        (s, b) => s + ((b.level || 1) >= 3 ? 7 : (b.level || 1) === 2 ? 5 : 3),
        0
      ) + airforceBonus;

    const cannonPerk = attackerId === 'player' ? this.getPerkStacks('cannonVolley') * summary.cannons : 0;
    const barracksPerk = attackerId === 'player' ? this.getPerkStacks('armoredInfantry') * summary.barracks : 0;
    const cannonDmg = this.sumBuildingPower(atk, 'cannon', 1, 2, 3) + cannonPerk;
    const barracksDmg = this.sumBuildingPower(atk, 'barracks', 2, 3, 5) + barracksPerk;
    let totalDamage = cannonDmg + barracksDmg + jetDmg + this.state.turnFireBonus;
    if (jammed && totalDamage > 0) {
      totalDamage = Math.max(1, Math.floor(totalDamage * 0.55));
    }

    // Mirror Trap (15⚡): reflects 40% (capped at 6 dmg) back at attacker
    const mirrorIdx = def.traps.indexOf('mirror');
    let reflectedDmg = 0;
    let finalDmgToDef = totalDamage;
    if (mirrorIdx !== -1 && totalDamage > 0) {
      def.traps.splice(mirrorIdx, 1);
      reflectedDmg = Math.min(6, Math.max(1, Math.floor(totalDamage * 0.4)));
      finalDmgToDef = Math.max(1, totalDamage - reflectedDmg);
      this.applyCascadeDamage(atk, reflectedDmg, atk.shields);
      this.addLog('mirrorTriggered', { sideId: defenderId, dmg: reflectedDmg }, 'alert');
      this.defer(() => {
        this.scene3D.playTrapEffect(defenderId, 'vfx.mirrorReflect', '#facc15');
      }, 450);
    }

    const maxFlagsPerTurn = atk.doctrine === 'infantry' && summary.barracks >= 2 ? 3 : 2;
    const dmgResult = this.applyCascadeDamage(def, finalDmgToDef, shieldsBeforeSalvo, maxFlagsPerTurn, defenderId);

    // Thorns (6⚡): destroys 1 Lv.1 Cannon; if only Lv.2/3 Cannons, deals 3 counter-damage!
    let thornsTriggered = false;
    let thornsDamagedInstead = false;
    if (def.thorns > 0 && summary.cannons > 0 && (dmgResult.shieldsLost > 0 || empShred > 0)) {
      def.thorns -= 1;
      const lv1Idx = atk.buildings.findIndex((b) => b.type === 'cannon' && (b.level || 1) < 2);
      if (lv1Idx !== -1) {
        atk.buildings.splice(lv1Idx, 1);
        thornsTriggered = true;
      } else {
        this.applyCascadeDamage(atk, 3, atk.shields);
        thornsTriggered = true;
        thornsDamagedInstead = true;
      }
    }

    const report = {
      empShred,
      interceptedJets,
      jetsGrounded: summary.jetsGrounded,
      totalDamage: finalDmgToDef,
      ...dmgResult,
      thornsTriggered,
      thornsDamagedInstead,
    };

    this.addLog(
      'salvo',
      {
        sideId: attackerId,
        targetId: defenderId,
        cannons: summary.cannons,
        troops: summary.barracks,
        jets: summary.airfields,
        emps: summary.emps,
        ...report,
      },
      attackerId === 'player' ? 'player' : 'ai'
    );

    this.state.turnStage = 'animating';
    this.scene3D.playAllOutFire(attackerId, defenderId, report);
    this.emit();

    const animMs = this.state.playerCount >= 5 ? 720 : 1050;
    this.defer(() => {
      this.scene3D.syncState(this.state);
      this.checkVictory();
      this.finishTurn(this.state.playerCount >= 5 ? 300 : 450);
    }, animMs);
    return true;
  }

  executeStealthStrike(attackerId, targetMode = 'base', targetIdOverride = null) {
    const defenderId = this.resolveTargetId(attackerId, targetIdOverride);
    if (!defenderId) return false;
    const atk = this.state[attackerId];
    const def = this.state[defenderId];
    if (!atk || !def || atk.eliminated || def.eliminated || atk.phase < 3) return false;

    const stealthCount = this.countBuildings(atk, 'stealth');
    if (stealthCount === 0) return false;
    this.handleAttackDiplomacy(attackerId, defenderId);

    if (def.ironCurtain) {
      def.ironCurtain = false;
      soundFX.playShield();
      this.addLog('ironCurtainBlocked', { sideId: defenderId }, 'alert');
      this.state.turnStage = 'animating';
      this.scene3D.playTrapEffect(defenderId, 'vfx.ironCurtainBlock', '#facc15');
      this.scene3D.syncState(this.state);
      this.emit();
      this.finishTurn(900);
      return true;
    }

    const radarJammed = this.state.activeEvent?.type === 'ionStorm';
    const hasRadar = !radarJammed && this.countBuildings(def, 'radar') > 0;
    const defAA = this.sumBuildingPower(def, 'aa', 1, 2, 3);
    const intercepted = hasRadar ? Math.min(stealthCount, defAA) : 0;
    const stealthPower = this.sumBuildingPower(atk, 'stealth', 1, 2, 3) - intercepted;
    const maxHits = targetMode === 'buildings' ? 3 : 2;
    const hits = Math.min(maxHits, Math.max(0, stealthPower));

    const destroyedTypes = [];
    let hitDecoy = false;
    let flagsLost = 0;
    let charsLost = 0;

    if (hits > 0) {
      if (targetMode === 'buildings' && def.buildings.length > 0) {
        const priority = [
          'decoyNuke',
          'abm',
          'nuke',
          'ionCannon',
          'shieldGen',
          'emp',
          'reactor',
          'radar',
          'airfield',
          'cannon',
          'barracks',
          'aa',
          'stealth',
        ];
        for (let i = 0; i < hits && def.buildings.length > 0; i++) {
          let targetIdx = -1;
          for (const pType of priority) {
            targetIdx = def.buildings.findIndex((b) => b.type === pType);
            if (targetIdx !== -1) break;
          }
          if (targetIdx === -1) targetIdx = 0;
          const removed = def.buildings.splice(targetIdx, 1)[0];
          if (removed.type === 'decoyNuke') {
            hitDecoy = true;
            const sIdx = atk.buildings.findIndex((b) => b.type === 'stealth');
            if (sIdx !== -1) atk.buildings.splice(sIdx, 1);
            if (atk.shields > 0) atk.shields = Math.max(0, atk.shields - 2);
            this.addLog('decoyDestroyed', {}, 'alert');
            break; // Decoy detonation aborts the remainder of the stealth bombing run!
          } else {
            if (removed.type === 'nuke' && this.countBuildings(def, 'nuke') === 0) def.nukeCharge = 0;
            if (removed.type === 'ionCannon' && this.countBuildings(def, 'ionCannon') === 0) def.ionCharge = 0;
            destroyedTypes.push(removed.type);
          }
        }
      } else {
        const res = this.applyBypassDamage(def, hits, defenderId);
        flagsLost = res.flagsLost;
        charsLost = res.charsLost;
      }
    }

    if (!hitDecoy || destroyedTypes.length > 0 || flagsLost > 0 || charsLost > 0 || intercepted > 0) {
      this.addLog(
        'stealth',
        { sideId: attackerId, targetId: defenderId, destroyedTypes, flagsLost, charsLost, intercepted },
        attackerId === 'player' ? 'player' : 'ai'
      );
    }

    this.state.turnStage = 'animating';
    this.scene3D.playStealthStrike(attackerId, defenderId, { intercepted, hits });
    if (hitDecoy) {
      this.defer(() => this.scene3D.playTrapEffect(defenderId, 'vfx.decoyFooled', '#c084fc'), 950);
    }
    this.emit();

    this.defer(() => {
      this.scene3D.syncState(this.state);
      this.checkVictory();
      this.finishTurn(450);
    }, 1150);
    return true;
  }

  executeShieldRepair(sideId) {
    const side = this.state[sideId];
    if (!side || side.eliminated || side.phase < 3) return false;
    const genBonus = this.sumBuildingPower(side, 'shieldGen', 2, 4, 6);
    const fortressFlat = side.doctrine === 'fortress' ? 2 : 0;
    const perkShield = sideId === 'player' ? this.getPerkStacks('shieldOverhaul') * 4 : 0;

    const shieldGainAmount = 3 + genBonus + fortressFlat + perkShield + this.state.turnRepairBonus;
    const gained = this.addShields(side, shieldGainAmount);

    let flagsFixed = 0;
    if (this.rules.allowMidBattleRepair) {
      const aliveFlagsBefore = side.flags.filter((f) => f === 'alive').length;
      const perkFlags = sideId === 'player' ? this.getPerkStacks('shieldOverhaul') : 0;
      if (aliveFlagsBefore === 0) {
        // Exposed-Core Rule: once all 4 flags fall, emergency flag rebuild costs 4⚡ & max 1 flag/turn
        if (side.energy >= 4) {
          const brokenFlag = side.flags.indexOf('destroyed');
          if (brokenFlag !== -1) {
            side.energy -= 4;
            side.flags[brokenFlag] = 'alive';
            flagsFixed = 1;
          }
        }
      } else {
        const repairsAllowed = (this.state.turnRepairBonus > 0 ? 2 : 1) + perkFlags;
        for (let i = 0; i < repairsAllowed; i++) {
          const brokenFlag = side.flags.indexOf('destroyed');
          if (brokenFlag !== -1) {
            side.flags[brokenFlag] = 'alive';
            flagsFixed++;
          }
        }
      }
    }

    this.addLog(
      'shieldRepair',
      { sideId, gained, total: side.shields, flagsFixed },
      sideId === 'player' ? 'player' : 'ai'
    );

    this.state.turnStage = 'animating';
    this.scene3D.playShieldRecharge(sideId, gained);
    this.scene3D.syncState(this.state);
    this.emit();

    this.finishTurn(750);
    return true;
  }

  executeNukeStrike(attackerId, targetIdOverride = null) {
    const defenderId = this.resolveTargetId(attackerId, targetIdOverride);
    if (!defenderId) return false;
    const atk = this.state[attackerId];
    const def = this.state[defenderId];
    if (!atk || !def || atk.eliminated || def.eliminated || atk.phase < 3) return false;
    const maxCharge = getNukeMaxCharge(atk.doctrine);

    if (this.countBuildings(atk, 'nuke') === 0 || atk.nukeCharge < maxCharge) return false;
    atk.nukeCharge = 0;
    this.handleAttackDiplomacy(attackerId, defenderId);

    // 0. Check Defender's Anti-Ballistic Missile Silo (ABM, 12⚡, 1-shot consumable!)
    // Always consumes the ABM on intercept; saves all flags/glyphs/buildings, while high-altitude
    // nuclear airburst still strips 3 shields (2 at Lv.2, 0 at Lv.3)!
    const abms = def.buildings.filter((b) => b.type === 'abm').sort((a, b) => (b.level || 1) - (a.level || 1));
    if (abms.length > 0) {
      const usedAbm = abms[0];
      const abmLv = usedAbm.level || 1;
      const idx = def.buildings.indexOf(usedAbm);
      if (idx !== -1) def.buildings.splice(idx, 1);
      def.abmCooldown = ABM_REBUILD_COOLDOWN;

      const falloutPower = abmLv >= 3 ? 0 : abmLv === 2 ? 2 : 3;
      const fallout = Math.min(def.shields, falloutPower);
      def.shields -= fallout;

      this.addLog('nukeInterceptedAbm', { sideId: defenderId, attackerId, fallout }, 'alert');
      this.state.turnStage = 'animating';
      this.scene3D.playAbmIntercept(attackerId, defenderId);
      this.emit();
      this.defer(() => {
        this.scene3D.syncState(this.state);
        this.finishTurn(this.state.playerCount >= 5 ? 320 : 520);
      }, 1500);
      return true;
    }

    if (def.ironCurtain) {
      def.ironCurtain = false;
      const shockLoss = Math.min(def.shields, 5);
      def.shields -= shockLoss;
      let buildingsDestroyed = 0;
      if (def.buildings.length > 0) {
        const idx = this.state.round % def.buildings.length;
        const removed = def.buildings.splice(idx, 1)[0];
        if (removed.type === 'nuke' && this.countBuildings(def, 'nuke') === 0) def.nukeCharge = 0;
        buildingsDestroyed = 1;
      }
      soundFX.playShield();
      this.addLog('ironCurtainNukeMitigated', { sideId: defenderId, shields: shockLoss }, 'alert');
      this.state.turnStage = 'animating';
      this.scene3D.playNukeStrike(attackerId, defenderId, { shieldsLost: shockLoss, buildingsDestroyed });
      this.defer(() => this.scene3D.playTrapEffect(defenderId, 'vfx.ironCurtainBlock', '#facc15'), 1800);
      this.scene3D.syncState(this.state);
      this.emit();
      this.defer(() => {
        this.scene3D.syncState(this.state);
        this.finishTurn(550);
      }, 2050);
      return true;
    }

    // Nuclear Strike scales with highest Nuke Silo level (Lv.1: 10/2, Lv.2: 14/3, Lv.3: 18/4)
    const maxNukeLv = atk.buildings
      .filter((b) => b.type === 'nuke')
      .reduce((m, b) => Math.max(m, b.level || 1), 1);
    const nukeShieldPower = maxNukeLv >= 3 ? 18 : maxNukeLv === 2 ? 14 : 10;
    const targetBldgCount = maxNukeLv >= 3 ? 4 : maxNukeLv === 2 ? 3 : 2;

    const shieldsLost = Math.min(def.shields, nukeShieldPower);
    def.shields -= shieldsLost;

    const bypass = this.applyBypassDamage(def, 1, defenderId);

    let buildingsDestroyed = 0;
    for (let i = 0; i < targetBldgCount && def.buildings.length > 0; i++) {
      const idx = (this.state.round + i) % def.buildings.length;
      const removed = def.buildings.splice(idx, 1)[0];
      if (removed.type === 'nuke' && this.countBuildings(def, 'nuke') === 0) {
        def.nukeCharge = 0;
      }
      if (removed.type === 'ionCannon' && this.countBuildings(def, 'ionCannon') === 0) {
        def.ionCharge = 0;
      }
      buildingsDestroyed++;
    }

    this.addLog(
      'nuke',
      {
        sideId: attackerId,
        targetId: defenderId,
        shieldsLost,
        buildingsDestroyed,
        flagsLost: bypass.flagsLost,
        charsLost: bypass.charsLost,
      },
      'alert'
    );

    this.state.turnStage = 'animating';
    this.scene3D.playNukeStrike(attackerId, defenderId, { shieldsLost, buildingsDestroyed });
    this.emit();

    this.defer(() => {
      this.scene3D.syncState(this.state);
      this.checkVictory();
      this.finishTurn(550);
    }, 2050);
    return true;
  }

  // Orbital Ion Cannon: FREE-ACTION tactical superweapon (DOES NOT END YOUR TURN!)
  // Cracks enemy Iron Curtain OR precision-vaporizes enemy ABM/Nuke/ShieldGen so you can combo right into Salvo/ICBM!
  executeOrbitalIon(attackerId, targetIdOverride = null) {
    const defenderId = this.resolveTargetId(attackerId, targetIdOverride);
    if (!defenderId) return false;
    const atk = this.state[attackerId];
    const def = this.state[defenderId];
    if (!atk || !def || atk.eliminated || def.eliminated || atk.phase < 3) return false;
    const ionMax = getIonMaxCharge(atk.doctrine);

    if (this.countBuildings(atk, 'ionCannon') === 0 || atk.ionCharge < ionMax) return false;
    atk.ionCharge = 0;
    this.handleAttackDiplomacy(attackerId, defenderId);

    // Cracks Iron Curtain without eating your main command!
    if (def.ironCurtain) {
      def.ironCurtain = false;
      soundFX.playShield();
      this.addLog('orbitalIonCrackCurtain', { sideId: attackerId, targetId: defenderId }, 'alert');
      this.scene3D.playOrbitalIonStrike(attackerId, defenderId, { buildingsDestroyed: 0, crackedCurtain: true });
      this.scene3D.syncState(this.state);
      this.emit();
      return true;
    }

    const maxIonLv = atk.buildings
      .filter((b) => b.type === 'ionCannon')
      .reduce((m, b) => Math.max(m, b.level || 1), 1);
    const targetCount = maxIonLv >= 3 ? 2 : 1;
    let shieldsLost = 0;
    const shieldBlast = maxIonLv >= 3 ? 4 : maxIonLv === 2 ? 3 : 0;
    if (shieldBlast > 0 && def.shields > 0) {
      shieldsLost = Math.min(def.shields, shieldBlast);
      def.shields -= shieldsLost;
    }

    const priority = [
      'abm',
      'nuke',
      'ionCannon',
      'shieldGen',
      'emp',
      'decoyNuke',
      'reactor',
      'airfield',
      'aa',
      'stealth',
      'cannon',
      'barracks',
      'radar',
    ];
    const destroyedTypes = [];
    for (let i = 0; i < targetCount && def.buildings.length > 0; i++) {
      let targetIdx = -1;
      for (const pType of priority) {
        targetIdx = def.buildings.findIndex((b) => b.type === pType);
        if (targetIdx !== -1) break;
      }
      if (targetIdx === -1) targetIdx = 0;
      const removed = def.buildings.splice(targetIdx, 1)[0];
      if (removed.type === 'nuke' && this.countBuildings(def, 'nuke') === 0) def.nukeCharge = 0;
      if (removed.type === 'ionCannon' && this.countBuildings(def, 'ionCannon') === 0) def.ionCharge = 0;
      destroyedTypes.push(removed.type === 'decoyNuke' ? 'nuke' : removed.type);
    }

    this.addLog(
      'orbitalIon',
      { sideId: attackerId, targetId: defenderId, destroyedTypes, shieldsLost },
      'alert'
    );

    // Free action: plays beam & updates scene immediately while keeping Command Phase open!
    this.scene3D.playOrbitalIonStrike(attackerId, defenderId, { buildingsDestroyed: destroyedTypes.length });
    this.defer(() => {
      this.scene3D.syncState(this.state);
      this.emit();
    }, 520);
    this.emit();
    return true;
  }

  // War Mobilization (replaces weak "+3⚡ Skip Turn"):
  // Grants +5 + 50% passive income energy, +1 charge to Nuke & Orbital Ion, and +1 emergency shield!
  executeSaveEnergy(sideId) {
    const side = this.state[sideId];
    if (!side || side.eliminated || side.phase < 3) return false;
    const gained = 5 + Math.ceil(this.getPassiveIncome(side) * 0.5);
    side.energy += gained;

    let charged = false;
    const maxNuke = getNukeMaxCharge(side.doctrine);
    if (this.countBuildings(side, 'nuke') > 0 && side.nukeCharge < maxNuke) {
      side.nukeCharge = Math.min(maxNuke, side.nukeCharge + 1);
      charged = true;
      if (side.nukeCharge === maxNuke) {
        soundFX.playNukeSiren();
        this.addLog('nukeReadyAlert', { sideId, max: maxNuke }, 'alert');
      }
    }
    const maxIon = getIonMaxCharge(side.doctrine);
    if (this.countBuildings(side, 'ionCannon') > 0 && side.ionCharge < maxIon) {
      side.ionCharge = Math.min(maxIon, side.ionCharge + 1);
      charged = true;
      if (side.ionCharge === maxIon) {
        this.addLog('ionReadyAlert', { sideId, max: maxIon }, 'alert');
      }
    }

    const shieldGained = this.addShields(side, 1);
    soundFX.playBuild();
    this.scene3D.playShieldRecharge(sideId, shieldGained);
    this.addLog(
      'saveEnergy',
      { sideId, gained, total: side.energy, charged, shield: shieldGained },
      sideId === 'player' ? 'player' : 'ai'
    );
    this.scene3D.syncState(this.state);
    this.finishTurn(520);
    return true;
  }

  applyCascadeDamage(def, dmg, shieldsBeforeSalvo, maxFlagsPerTurn = 2, defId = null) {
    let rem = dmg;
    let shieldsLost = 0;
    let flagsLost = 0;
    let charsLost = 0;
    let shieldGateTriggered = false;

    if (def.shields > 0 && rem > 0) {
      shieldsLost = Math.min(def.shields, rem);
      def.shields -= shieldsLost;
      rem -= shieldsLost;
    }

    // Anti-Focus-Fire per-round structural cap in 4-8P Brawl: max 3 flags OR 1 glyph per round!
    const inc = defId && this.state.playerCount >= 4 ? this.getRoundIncoming(defId) : null;

    if (shieldsBeforeSalvo >= 3) {
      if (rem > 0) shieldGateTriggered = true;
      // Overkill Bleed: Shield Gate absorbs up to 12 overflow damage; massive late-game salvos (>12 overkill)
      // shatter through for 1 structural hit so huge 30-building armies break stalemates!
      if (rem > OVERKILL_GATE_CAP) {
        const aliveFlags = def.flags.filter((f) => f === 'alive').length;
        if (aliveFlags > 0 && (!inc || inc.flagsLost < 3)) {
          const fIdx = def.flags.indexOf('alive');
          if (fIdx !== -1) {
            def.flags[fIdx] = 'destroyed';
            flagsLost = 1;
            if (inc) inc.flagsLost++;
          }
        } else if (aliveFlags === 0 && (!inc || inc.charsLost < 1)) {
          const cIdx = def.chars.indexOf('alive');
          if (cIdx !== -1) {
            def.chars[cIdx] = 'destroyed';
            charsLost = 1;
            if (inc) inc.charsLost++;
          }
        }
      }
      return { shieldsLost, flagsLost, charsLost, shieldGateTriggered };
    }

    if (rem > 0) {
      const aliveFlags = def.flags.filter((f) => f === 'alive').length;
      if (aliveFlags > 0) {
        const roundRoom = inc ? Math.max(0, 3 - inc.flagsLost) : maxFlagsPerTurn;
        const cap = Math.min(maxFlagsPerTurn, roundRoom, aliveFlags, rem);
        for (let i = 0; i < cap; i++) {
          const fIdx = def.flags.indexOf('alive');
          if (fIdx !== -1) {
            def.flags[fIdx] = 'destroyed';
            flagsLost++;
            if (inc) inc.flagsLost++;
          }
        }
      } else {
        const canLoseChar = !inc || inc.charsLost < 1;
        if (canLoseChar) {
          const cIdx = def.chars.indexOf('alive');
          if (cIdx !== -1) {
            def.chars[cIdx] = 'destroyed';
            charsLost = 1;
            if (inc) inc.charsLost++;
          }
        }
      }
    }

    return { shieldsLost, flagsLost, charsLost, shieldGateTriggered };
  }

  applyBypassDamage(def, dmg, defId = null) {
    let rem = Math.min(2, dmg);
    let flagsLost = 0;
    let charsLost = 0;
    const inc = defId && this.state.playerCount >= 4 ? this.getRoundIncoming(defId) : null;

    const aliveFlags = def.flags.filter((f) => f === 'alive').length;
    if (aliveFlags > 0) {
      const roundRoom = inc ? Math.max(0, 3 - inc.flagsLost) : rem;
      const cap = Math.min(aliveFlags, rem, roundRoom);
      for (let i = 0; i < cap; i++) {
        const fIdx = def.flags.indexOf('alive');
        if (fIdx !== -1) {
          def.flags[fIdx] = 'destroyed';
          flagsLost++;
          if (inc) inc.flagsLost++;
        }
      }
    } else if (rem > 0) {
      const canLoseChar = !inc || inc.charsLost < 1;
      if (canLoseChar) {
        const cIdx = def.chars.indexOf('alive');
        if (cIdx !== -1) {
          def.chars[cIdx] = 'destroyed';
          charsLost = 1;
          if (inc) inc.charsLost++;
        }
      }
    }
    return { flagsLost, charsLost };
  }

  checkVictory() {
    // Endless Survival Mode: destroying Red spawns the next Wave (+ Roguelike Perk every 2 waves!)
    if (this.state.mode === 'survival') {
      const p = this.state.player;
      const pAlive = p.flags.some((f) => f === 'alive') || p.chars.some((c) => c === 'alive');
      if (!pAlive) {
        p.eliminated = true;
        p.buildings = [];
        p.shields = 0;
        p.ironCurtain = false;
        p.traps = [];
        p.thorns = 0;
        p.energy = 0;
        p.nukeCharge = 0;
        p.ionCharge = 0;
        if (this.scene3D.playBaseElimination) this.scene3D.playBaseElimination('player');
        saveBestWave(this.state.survivalWave);
        this.state.bestWave = Math.max(this.state.bestWave, this.state.survivalWave);
        this.state.winner = 'ai';
        this.state.turnStage = 'gameover';
        this.addLog('survivalDefeat', { wave: this.state.survivalWave }, 'alert');
        return;
      }

      const ai = this.state.ai;
      const aiAlive = ai.flags.some((f) => f === 'alive') || ai.chars.some((c) => c === 'alive');
      if (!aiAlive) {
        const clearedWave = this.state.survivalWave;
        saveBestWave(clearedWave);
        this.state.bestWave = Math.max(this.state.bestWave, clearedWave);

        // Reward player & spawn next wave!
        p.energy += 8;
        this.addShields(p, 3);
        const brokenFlag = p.flags.indexOf('destroyed');
        if (brokenFlag !== -1) p.flags[brokenFlag] = 'alive';

        const nextWave = clearedWave + 1;
        this.spawnSurvivalWave(nextWave);
        this.addLog('survivalWaveClear', { cleared: clearedWave, next: nextWave }, 'alert');
        this.scene3D.syncState(this.state, true);

        // Offer 3-choice Roguelike Perk every 2 waves cleared!
        if (clearedWave % 2 === 0) {
          this.state.winnerQueue = [];
          this.offerSurvivalPerks();
        }
      }
      return;
    }

    this.state.sideIds.forEach((id) => {
      const s = this.state[id];
      if (s.eliminated || s.phase < 3) return;
      const aliveFlags = s.flags.filter((f) => f === 'alive').length;
      const aliveChars = s.chars.filter((c) => c === 'alive').length;
      if (aliveFlags === 0 && aliveChars === 0) {
        s.eliminated = true;
        s.buildings = [];
        s.shields = 0;
        s.ironCurtain = false;
        s.traps = [];
        s.thorns = 0;
        s.energy = 0;
        s.nukeCharge = 0;
        s.ionCharge = 0;
        if (this.scene3D.playBaseElimination) this.scene3D.playBaseElimination(id);
        if (this.state.playerCount >= 4) {
          this.addLog('sideEliminated', { sideId: id }, 'alert');
        }
      }
    });

    const survivors = this.getAliveSides();
    if (survivors.length <= 1) {
      const champ = survivors[0] || 'player';
      this.state.winner = champ;
      this.state.turnStage = 'gameover';
      this.addLog('winSide', { sideId: champ }, 'alert');
    }
  }

  finishTurn(delayMs = 450) {
    if (this.state.winner || this.state.turnStage === 'perk_pick') {
      this.emit();
      return;
    }
    this.state.turnStage = 'animating';
    this.emit();
    this.defer(() => {
      if (this.state.turnStage === 'perk_pick') return;
      this.advanceWinnerQueue(false);
    }, delayMs);
  }

  // Smart target selection for AI in 4P Free-For-All (respects active Truces & hunts Bounty targets!)
  pickAiTarget(aiId, diff = 'normal') {
    const allEnemies = this.getEnemySides(aiId);
    if (allEnemies.length <= 1) return allEnemies[0] || null;
    const nonTruce = allEnemies.filter((eid) => !this.hasTruce(aiId, eid));
    const enemies = nonTruce.length > 0 ? nonTruce : allEnemies;
    if (diff === 'easy') {
      return enemies[Math.floor(Math.random() * enemies.length)];
    }

    let bestId = enemies[0];
    let bestScore = -999;
    enemies.forEach((eid) => {
      const e = this.state[eid];
      const maxNuke = getNukeMaxCharge(e.doctrine);
      let score = Math.random() * 6;
      if (e.nukeCharge >= maxNuke - 1) score += 26;
      if (e.bountyTurns > 0) score += 18;
      if (this.hasJointBounty(eid)) score += 22;
      const rel = this.getRelation(aiId, eid);
      if (rel >= 20) score -= 18;
      else if (rel <= -25) score += 14;
      if (e.shields === 0) score += 20;
      else if (e.shields <= 2) score += 10;
      score += e.buildings.length * (diff === 'hard' ? 1.4 : 0.7);
      const aliveFlags = e.flags.filter((f) => f === 'alive').length;
      if (aliveFlags <= 2) score += 12;
      if (e.ironCurtain) score -= 40;
      if (score > bestScore) {
        bestScore = score;
        bestId = eid;
      }
    });
    return bestId;
  }

  executeAiTurn(aiId = 'ai') {
    const ai = this.state[aiId];
    if (!ai || ai.eliminated || this.state.winner) {
      this.finishTurn(150);
      return;
    }

    const diff = this.state.aiDifficulty || 'normal';
    const targetId = this.pickAiTarget(aiId, diff);
    if (!targetId) {
      this.finishTurn(200);
      return;
    }
    const target = this.state[targetId];

    if (ai.phase < 3) {
      this.advanceFoundation(aiId);
      return;
    }

    if (
      diff === 'hard' &&
      ai.buildings.length >= MAX_BUILDING_SLOTS - 6 &&
      this.countBuildings(ai, 'reactor') > 3 &&
      ai.energy >= 12
    ) {
      this.sellStructure(aiId, 'reactor');
    }

    // Upgrade buildings (Lv.2 and Lv.3!) when economy is healthy
    if (diff !== 'easy' && ai.buildings.length >= 6 && ai.energy >= 9 && Math.random() < (diff === 'hard' ? 0.72 : 0.45)) {
      const upOrder = ['cannon', 'barracks', 'airfield', 'shieldGen', 'reactor', 'aa', 'nuke'];
      let upgradesDone = 0;
      const maxUp = diff === 'hard' && ai.energy >= 20 ? 2 : 1;
      for (const tp of upOrder) {
        if (upgradesDone >= maxUp) break;
        if (this.canUpgradeType(aiId, tp)) {
          this.upgradeStructure(aiId, tp);
          upgradesDone++;
        }
      }
    }

    // Covert traps when flush with energy
    if (diff !== 'easy' && ai.traps.length === 0 && ai.energy >= 24 && Math.random() < (diff === 'hard' ? 0.2 : 0.1)) {
      const trapPick = Math.random() < 0.5 ? 'mirror' : 'jammer';
      this.deployTrap(aiId, trapPick);
    }

    // Build freely (soft-capped naturally by escalating costs!)
    const maxBuilds = diff === 'easy' ? 2 : diff === 'hard' ? 5 : 3;
    let buildsDone = 0;
    while (buildsDone < maxBuilds && ai.buildings.length < MAX_BUILDING_SLOTS) {
      const desired = this.pickAiBuilding(aiId, target, diff);
      if (!desired || !this.buildStructure(aiId, desired)) break;
      buildsDone++;
    }

    // Use tactical energy sinks if flush with surplus energy!
    if (diff !== 'easy' && ai.energy >= 18) {
      if (ai.shields <= 3 && this.canUseEnergySink(aiId, 'shieldCap')) {
        this.executeEnergySink(aiId, 'shieldCap');
      } else if (diff === 'hard' && this.canUseEnergySink(aiId, 'nukeRush') && ai.energy >= 22) {
        this.executeEnergySink(aiId, 'nukeRush');
      } else if (ai.energy >= 26 && this.canUseEnergySink(aiId, 'overclock')) {
        this.executeEnergySink(aiId, 'overclock');
      }
    }

    if (
      diff !== 'easy' &&
      this.countBuildings(target, 'cannon') >= 2 &&
      ai.thorns === 0 &&
      ai.energy >= THORNS_COST + 4
    ) {
      this.upgradeThorns(aiId);
    }

    // Fortress AI activates FREE-ACTION Iron Curtain when ANY living rival is about to Nuke, then still attacks/repairs!
    const anyEnemyNukeReady = this.getEnemySides(aiId).some((eid) => {
      const es = this.state[eid];
      return es.nukeCharge >= getNukeMaxCharge(es.doctrine) - 1;
    });
    if (
      ai.doctrine === 'fortress' &&
      !ai.ironCurtain &&
      ai.ironCurtainCooldown === 0 &&
      ai.energy >= IRON_CURTAIN_COST &&
      anyEnemyNukeReady
    ) {
      this.executeIronCurtain(aiId);
    }

    // Orbital Ion is a FREE tactical action: AI fires it FIRST to snipe ABM / crack Iron Curtain, then still executes its main Nuke or Salvo!
    const aiMaxIon = getIonMaxCharge(ai.doctrine);
    if (
      this.countBuildings(ai, 'ionCannon') > 0 &&
      ai.ionCharge >= aiMaxIon &&
      (target.buildings.length > 0 || target.ironCurtain)
    ) {
      this.executeOrbitalIon(aiId, targetId);
    }

    const aiMaxNuke = getNukeMaxCharge(ai.doctrine);
    if (this.countBuildings(ai, 'nuke') > 0 && ai.nukeCharge >= aiMaxNuke) {
      this.executeNukeStrike(aiId, targetId);
      return;
    }

    const fireInfo = this.getFirepowerSummary(aiId);
    if (diff === 'hard' && target.shields === 0 && fireInfo.canFire && ai.shields >= 2) {
      this.executeAllOutFire(aiId, targetId);
      return;
    }

    const aiFlagsAlive = ai.flags.filter((f) => f === 'alive').length;
    const lowShieldThreshold = diff === 'easy' ? 1 : 2;
    const repairProb = diff === 'easy' ? 0.45 : diff === 'hard' ? 0.85 : 0.72;
    if (ai.shields <= lowShieldThreshold || (this.rules.allowMidBattleRepair && aiFlagsAlive < 3)) {
      if (Math.random() < repairProb) {
        this.executeShieldRepair(aiId);
        return;
      }
    }

    const hasStealth = this.countBuildings(ai, 'stealth') > 0;
    if (hasStealth && target.shields >= 5) {
      const stealthChance = diff === 'easy' ? 0.35 : diff === 'hard' ? 0.82 : 0.65;
      if (Math.random() < stealthChance) {
        let mode = 'base';
        if (diff === 'hard') {
          const hasHighValue =
            this.countBuildings(target, 'nuke') > 0 ||
            this.countBuildings(target, 'decoyNuke') > 0 ||
            this.countBuildings(target, 'shieldGen') >= 2;
          mode = hasHighValue ? 'buildings' : 'base';
        } else if (diff === 'normal') {
          mode = target.buildings.length >= 3 && Math.random() < 0.5 ? 'buildings' : 'base';
        }
        this.executeStealthStrike(aiId, mode, targetId);
        return;
      }
    }

    if (fireInfo.canFire) {
      this.executeAllOutFire(aiId, targetId);
      return;
    }
    this.executeShieldRepair(aiId);
  }

  pickAiBuilding(aiId, target, diff = 'normal') {
    const ai = this.state[aiId];
    const c = (t) => this.countBuildings(ai, t);
    const tc = (t) => this.countBuildings(target, t);

    if (diff === 'easy') {
      if (c('reactor') < 2 && this.canBuild(aiId, 'reactor').ok) return 'reactor';
      if (c('cannon') < 2 && this.canBuild(aiId, 'cannon').ok) return 'cannon';
      if (c('barracks') < 1 && this.canBuild(aiId, 'barracks').ok) return 'barracks';
      const easyPool = ['cannon', 'barracks', 'shieldGen', 'airfield', 'reactor'];
      const valid = easyPool.filter((t) => this.canBuild(aiId, t).ok);
      return valid.length ? valid[Math.floor(Math.random() * valid.length)] : null;
    }

    const targetReactors = diff === 'hard' ? 4 : 3;
    if (c('reactor') < targetReactors && this.canBuild(aiId, 'reactor').ok) return 'reactor';
    if (c('cannon') < 3 && this.canBuild(aiId, 'cannon').ok) return 'cannon';
    if (c('barracks') < 3 && this.canBuild(aiId, 'barracks').ok) return 'barracks';
    if (c('shieldGen') < 2 && this.canBuild(aiId, 'shieldGen').ok) return 'shieldGen';

    if (tc('airfield') > c('aa') && this.canBuild(aiId, 'aa').ok) return 'aa';
    if (tc('stealth') > 0 && c('radar') === 0 && this.canBuild(aiId, 'radar').ok) return 'radar';
    if (target.shields >= 6 && c('emp') === 0 && this.canBuild(aiId, 'emp').ok) return 'emp';
    if (diff === 'hard' && target.shields >= 10 && c('stealth') < 2 && this.canBuild(aiId, 'stealth').ok) {
      return 'stealth';
    }
    if (tc('nuke') > 0 && c('abm') === 0 && ai.energy >= 10 && this.canBuild(aiId, 'abm').ok) return 'abm';
    if (c('nuke') === 0 && ai.energy >= 12 && this.canBuild(aiId, 'nuke').ok) return 'nuke';
    if (diff === 'hard' && c('ionCannon') === 0 && ai.energy >= 14 && this.canBuild(aiId, 'ionCannon').ok) {
      return 'ionCannon';
    }

    const pool =
      diff === 'hard'
        ? ['airfield', 'barracks', 'cannon', 'stealth', 'shieldGen', 'emp', 'nuke', 'aa']
        : ['airfield', 'cannon', 'barracks', 'stealth', 'shieldGen', 'reactor', 'emp', 'nuke'];
    const valid = pool.filter((t) => this.canBuild(aiId, t).ok);
    if (valid.length === 0) return null;
    return valid[Math.floor(Math.random() * valid.length)];
  }
}
