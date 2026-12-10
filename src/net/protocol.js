import {
  MAX_FLAGS,
  MAX_BUILDING_SLOTS,
  MAX_THORNS,
  DOCTRINES,
  FACTION_META,
  BUILDINGS,
  TRAPS,
  ENERGY_SINKS,
  getSideIdsForCount,
  getNukeMaxCharge,
} from '../config.js';

export const ALLOWED_PLAYER_COUNTS = new Set([2, 4, 5, 6, 7, 8]);
export const ALLOWED_HANDS = new Set(['rock', 'scissors', 'paper']);
export const ALLOWED_STATUSES = new Set(['unbuilt', 'alive', 'destroyed']);
export const ALLOWED_TRAPS = new Set(['mirror', 'jammer', 'hidden']);
export const ALLOWED_TURN_STAGES = new Set(['rps', 'command', 'animating', 'gameover', 'perk_pick']);
export const ALLOWED_EVENTS = new Set(['airdrop', 'ionStorm', 'gale']);
export const ALLOWED_LOG_KINDS = new Set(['player', 'ai', 'alert', 'system']);

export const SYNCED_FX_METHODS = new Set([
  'playAllOutFire',
  'playStealthStrike',
  'playNukeStrike',
  'playAbmIntercept',
  'playOrbitalIonStrike',
  'playShieldRecharge',
  'playAirdropClaim',
  'playTrapEffect',
  'playBaseElimination',
]);

export const ALLOWED_CMD_ACTIONS = new Set([
  'rps_pick',
  'foundation',
  'build',
  'upgrade',
  'upgrade_slot',
  'sell',
  'sell_slot',
  'trap',
  'energy_sink',
  'iron_curtain',
  'thorns',
  'ban_hand',
  'truce',
  'respond_truce',
  'break_truce',
  'send_gift',
  'joint_bounty',
  'spy',
  'fire',
  'stealth',
  'shield',
  'nuke',
  'orbital_ion',
  'save',
]);

export function hasOwn(obj, key) {
  return Boolean(obj && typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key));
}

export function sanitizeGuestCmdPayload(action, raw) {
  if (!ALLOWED_CMD_ACTIONS.has(action)) return null;
  const p = raw && typeof raw === 'object' ? raw : {};
  switch (action) {
    case 'rps_pick':
      return ALLOWED_HANDS.has(p.hand) ? { hand: p.hand } : null;
    case 'build':
    case 'upgrade':
    case 'sell':
      return hasOwn(BUILDINGS, p.buildingType) ? { buildingType: p.buildingType } : null;
    case 'upgrade_slot':
    case 'sell_slot':
      return Number.isInteger(p.slot) && p.slot >= 0 && p.slot < MAX_BUILDING_SLOTS ? { slot: p.slot } : null;
    case 'trap':
      return hasOwn(TRAPS, p.trapId) ? { trapId: p.trapId } : null;
    case 'energy_sink':
      return hasOwn(ENERGY_SINKS, p.sinkId) ? { sinkId: p.sinkId } : null;
    case 'ban_hand':
      if (!ALLOWED_HANDS.has(p.hand)) return null;
      return {
        hand: p.hand,
        targetId: hasOwn(FACTION_META, p.targetId) ? p.targetId : null,
      };
    case 'respond_truce':
      return Number.isInteger(p.proposalId) ? { proposalId: p.proposalId, accept: Boolean(p.accept) } : null;
    case 'truce':
    case 'break_truce':
    case 'send_gift':
    case 'joint_bounty':
    case 'spy':
    case 'fire':
    case 'nuke':
    case 'orbital_ion':
      return { targetId: hasOwn(FACTION_META, p.targetId) ? p.targetId : null };
    case 'stealth':
      return {
        targetMode: p.targetMode === 'buildings' ? 'buildings' : 'base',
        targetId: hasOwn(FACTION_META, p.targetId) ? p.targetId : null,
      };
    default:
      return {};
  }
}

export function sanitizeIncomingRules(rawRules) {
  if (!rawRules || typeof rawRules !== 'object') return null;
  return {
    unlimitedShields: Boolean(rawRules.unlimitedShields),
    allowMidBattleRepair: Boolean(rawRules.allowMidBattleRepair),
    handBonus: Boolean(rawRules.handBonus),
    superWeapons: Boolean(rawRules.superWeapons),
    battlefieldEvents: Boolean(rawRules.battlefieldEvents),
  };
}

export function sanitizeIncomingSeats(rawSeats, playerCount) {
  const safeCount = ALLOWED_PLAYER_COUNTS.has(playerCount) ? playerCount : 2;
  const validSides = getSideIdsForCount(safeCount);
  const clean = {};
  validSides.forEach((id) => {
    const s = rawSeats && typeof rawSeats === 'object' ? rawSeats[id] : null;
    const kind = s?.kind === 'host' || s?.kind === 'guest' || s?.kind === 'bot' ? s.kind : 'bot';
    const doctrine = hasOwn(DOCTRINES, s?.doctrine) ? s.doctrine : 'fortress';
    clean[id] = { kind, doctrine, ready: Boolean(s?.ready) };
  });
  return clean;
}

export function sanitizeIncomingState(rawState) {
  if (!rawState || typeof rawState !== 'object') return null;
  const count = ALLOWED_PLAYER_COUNTS.has(rawState.playerCount) ? rawState.playerCount : 2;
  const sideIds = getSideIdsForCount(count);
  const clean = {
    ...rawState,
    playerCount: count,
    sideIds,
    round: Number.isFinite(rawState.round) ? Math.max(1, Math.floor(rawState.round)) : 1,
    turnStage: ALLOWED_TURN_STAGES.has(rawState.turnStage) ? rawState.turnStage : 'rps',
    activeSide: sideIds.includes(rawState.activeSide) ? rawState.activeSide : 'player',
    winner: rawState.winner && sideIds.includes(rawState.winner) ? rawState.winner : null,
    selectedTarget: sideIds.includes(rawState.selectedTarget) ? rawState.selectedTarget : sideIds[1] || 'ai',
    activeEvent:
      rawState.activeEvent && ALLOWED_EVENTS.has(rawState.activeEvent.type)
        ? {
            type: rawState.activeEvent.type,
            turnsLeft: Number.isFinite(rawState.activeEvent.turnsLeft)
              ? Math.max(0, Math.min(10, Math.floor(rawState.activeEvent.turnsLeft)))
              : 1,
          }
        : null,
  };

  sideIds.forEach((id) => {
    const s = rawState[id];
    if (!s || typeof s !== 'object') return;
    const chars = Array.isArray(s.chars)
      ? s.chars.slice(0, 4).map((st) => (ALLOWED_STATUSES.has(st) ? st : 'unbuilt'))
      : ['unbuilt', 'unbuilt', 'unbuilt', 'unbuilt'];
    const flags = Array.isArray(s.flags)
      ? s.flags.slice(0, MAX_FLAGS).map((st) => (ALLOWED_STATUSES.has(st) ? st : 'unbuilt'))
      : Array(MAX_FLAGS).fill('unbuilt');
    const buildings = Array.isArray(s.buildings)
      ? s.buildings
          .slice(0, MAX_BUILDING_SLOTS)
          .filter((b) => b && (hasOwn(BUILDINGS, b.type) || b.type === 'decoyNuke'))
          .map((b, idx) => ({
            uid: Number.isFinite(b.uid) ? Math.floor(b.uid) : idx + 1,
            type: b.type,
            slot: Number.isInteger(b.slot) && b.slot >= 0 && b.slot < MAX_BUILDING_SLOTS ? b.slot : 0,
            level: Number.isInteger(b.level) ? Math.max(1, Math.min(3, b.level)) : 1,
          }))
      : [];
    const traps = Array.isArray(s.traps)
      ? s.traps.slice(0, 8).map((tr) => (ALLOWED_TRAPS.has(tr) ? tr : 'hidden'))
      : [];
    clean[id] = {
      ...s,
      id,
      doctrine: hasOwn(DOCTRINES, s.doctrine) ? s.doctrine : 'fortress',
      phase: Number.isInteger(s.phase) ? Math.max(1, Math.min(3, s.phase)) : 1,
      chars,
      flags,
      buildings,
      traps,
      shields: Number.isFinite(s.shields) ? Math.max(0, Math.floor(s.shields)) : 0,
      energy: Number.isFinite(s.energy) ? Math.max(0, Math.floor(s.energy)) : 0,
      thorns: Number.isFinite(s.thorns) ? Math.max(0, Math.min(MAX_THORNS, Math.floor(s.thorns))) : 0,
      nukeCharge: Number.isFinite(s.nukeCharge) ? Math.max(0, Math.floor(s.nukeCharge)) : 0,
      ionCharge: Number.isFinite(s.ionCharge) ? Math.max(0, Math.floor(s.ionCharge)) : 0,
      eliminated: Boolean(s.eliminated),
    };
  });

  clean.pendingProposals = Array.isArray(rawState.pendingProposals)
    ? rawState.pendingProposals
        .filter(
          (p) =>
            p &&
            Number.isInteger(p.id) &&
            sideIds.includes(p.from) &&
            sideIds.includes(p.to) &&
            Number.isFinite(p.turns)
        )
        .map((p) => ({
          id: p.id,
          from: p.from,
          to: p.to,
          type: 'truce',
          turns: Math.max(1, Math.min(10, Math.floor(p.turns))),
          round: Number.isFinite(p.round) ? Math.floor(p.round) : clean.round,
        }))
    : [];

  clean.truces = Array.isArray(rawState.truces)
    ? rawState.truces
        .filter((tr) => tr && sideIds.includes(tr.a) && sideIds.includes(tr.b) && Number.isFinite(tr.turnsLeft))
        .map((tr) => ({
          a: tr.a,
          b: tr.b,
          turnsLeft: Math.max(0, Math.min(10, Math.floor(tr.turnsLeft))),
        }))
    : [];

  clean.jointBounties = Array.isArray(rawState.jointBounties)
    ? rawState.jointBounties
        .filter(
          (jb) =>
            jb &&
            sideIds.includes(jb.target) &&
            sideIds.includes(jb.issuer) &&
            Number.isFinite(jb.turnsLeft)
        )
        .map((jb) => ({
          target: jb.target,
          issuer: jb.issuer,
          turnsLeft: Math.max(0, Math.min(10, Math.floor(jb.turnsLeft))),
          reward: Number.isFinite(jb.reward) ? Math.max(0, Math.min(20, Math.floor(jb.reward))) : 4,
        }))
    : [];

  clean.logs = Array.isArray(rawState.logs)
    ? rawState.logs
        .slice(0, 40)
        .filter((entry) => entry && typeof entry.key === 'string')
        .map((entry) => ({
          round: Number.isFinite(entry.round) ? Math.floor(entry.round) : clean.round,
          key: entry.key.slice(0, 64),
          data: entry.data && typeof entry.data === 'object' ? entry.data : {},
          kind: ALLOWED_LOG_KINDS.has(entry.kind) ? entry.kind : 'system',
        }))
    : [];

  return clean;
}

export function sanitizeFxArgs(method, args) {
  if (!SYNCED_FX_METHODS.has(method) || !Array.isArray(args) || args.length === 0 || args.length > 8) {
    return null;
  }
  const first = args[0];
  if (!hasOwn(FACTION_META, first)) return null;

  if (
    method === 'playAllOutFire' ||
    method === 'playStealthStrike' ||
    method === 'playNukeStrike' ||
    method === 'playAbmIntercept' ||
    method === 'playOrbitalIonStrike'
  ) {
    if (!hasOwn(FACTION_META, args[1])) return null;
  }

  return args;
}

// Per-Guest Fog-of-War & Secret Masking:
// Never leaks other players' RPS picks, hidden traps, decoy silos, or un-scouted Ion charges over WebSocket!
export function serializeStateForGuest(state, viewerSide, getIntelLevelFn) {
  const { roundIncoming, localSide, playerHandHistory, ...rest } = state;
  const clone = JSON.parse(JSON.stringify(rest));
  clone.roundIncoming = {};

  if (clone.turnStage === 'rps' && clone.pendingHands) {
    const masked = {};
    Object.keys(clone.pendingHands).forEach((k) => {
      masked[k] = k === viewerSide ? clone.pendingHands[k] : clone.pendingHands[k] ? true : null;
    });
    clone.pendingHands = masked;
  }

  // Strip proposals not involving this guest
  if (Array.isArray(clone.pendingProposals)) {
    clone.pendingProposals = clone.pendingProposals.filter(
      (p) => p && (p.from === viewerSide || p.to === viewerSide)
    );
  }

  // Mask enemy hidden traps, decoy silos & un-scouted ionCharge according to viewer's Spy Infiltration level
  (clone.sideIds || []).forEach((id) => {
    if (id === viewerSide || !clone[id]) return;
    const intelLv = typeof getIntelLevelFn === 'function' ? getIntelLevelFn(viewerSide, id) : 0;
    if (intelLv < 2) {
      if (Array.isArray(clone[id].traps)) {
        clone[id].traps = clone[id].traps.map(() => 'hidden');
      }
      if (Array.isArray(clone[id].buildings)) {
        const hadRealNuke = clone[id].buildings.some((b) => b && b.type === 'nuke');
        const hadDecoy = clone[id].buildings.some((b) => b && b.type === 'decoyNuke');
        clone[id].buildings = clone[id].buildings.map((b) =>
          b && b.type === 'decoyNuke' ? { ...b, type: 'nuke', level: 1 } : b
        );
        if (!hadRealNuke && hadDecoy) {
          const maxNuke = getNukeMaxCharge(clone[id].doctrine);
          clone[id].nukeCharge = (clone.round % maxNuke) + 1;
        }
      }
    }
    if (intelLv < 1) {
      clone[id].ionCharge = 0;
    }
  });

  return clone;
}
