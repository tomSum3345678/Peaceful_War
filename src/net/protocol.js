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
export const ALLOWED_LOG_KINDS = new Set(['player', 'ai', 'alert', 'system', 'draw']);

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

// ============================================================================
// Cryptographic SHA-256 Commit-Reveal RPS (prevents even a compromised Host
// from peeking at Guest hands or altering its own locked hand!)
// Zero external dependencies, synchronous (<0.02ms), RFC 6234 compliant.
// ============================================================================
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(message) {
  const bytes = new TextEncoder().encode(String(message));
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(padLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < padLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export function generateRpsSalt() {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isValidSha256Hex(val) {
  return typeof val === 'string' && /^[0-9a-f]{64}$/.test(val);
}

export function isValidRpsSalt(val) {
  return typeof val === 'string' && /^[0-9a-f]{16,64}$/.test(val);
}

export function computeRpsCommitment(round, sideId, hand, salt) {
  return sha256Hex(`pw-rps-v1:${round}:${sideId}:${hand}:${salt}`);
}

export function verifyRpsProof(round, commits, reveals, requiredSides = []) {
  if (!commits || typeof commits !== 'object' || !reveals || typeof reveals !== 'object') {
    return { ok: false, reason: 'missing-proof' };
  }
  for (const sideId of requiredSides) {
    const commitHash = commits[sideId];
    const rev = reveals[sideId];
    if (!isValidSha256Hex(commitHash)) return { ok: false, reason: `missing-commit:${sideId}` };
    if (!rev || !ALLOWED_HANDS.has(rev.hand) || !isValidRpsSalt(rev.salt)) {
      return { ok: false, reason: `invalid-reveal:${sideId}` };
    }
    const expected = computeRpsCommitment(round, sideId, rev.hand, rev.salt);
    if (expected !== commitHash) {
      return { ok: false, reason: `hash-mismatch:${sideId}` };
    }
  }
  return { ok: true, reason: null };
}

// Client-Side Host Anti-Tamper Sanity Audit:
// Flags impossible single-sync resource injections, unverified RPS hand switches, or instant fabricated victories!
export function detectHostTampering(prevState, nextState, mySide, verifiedRpsProof = null) {
  if (
    !prevState ||
    !nextState ||
    prevState.mode !== 'online' ||
    nextState.mode !== 'online' ||
    prevState.playerCount !== nextState.playerCount
  ) {
    return null;
  }

  const prevHost = prevState.player;
  const nextHost = nextState.player;
  if (prevHost && nextHost) {
    // 1. Impossible energy injection (+95⚡ in one sync step cannot occur under game rules)
    if (nextHost.energy - prevHost.energy > 95) {
      return 'tamperEnergy';
    }
    // 2. Impossible shield injection (+95🛡️ in one sync step cannot occur under game rules)
    if (!nextHost.ironCurtain && nextHost.shields - prevHost.shields > 95) {
      return 'tamperShield';
    }
  }

  // 3. Impossible instant Host victory while Guest was still in Phase 1/2 OR had >= 3 intact core glyphs
  const prevMe = prevState[mySide];
  if (nextState.winner === 'player' && !prevState.winner && prevMe && !prevMe.eliminated) {
    const prevAliveChars = (prevMe.chars || []).filter((c) => c === 'alive').length;
    if ((prevMe.phase || 1) < 3 || prevAliveChars >= 3) {
      return 'tamperWin';
    }
  }

  // 4. Cryptographic RPS Proof check: whenever RPS transitions out of 'rps' while Host & Guest were both alive,
  // Host MUST have passed SHA-256 Commit-Reveal and lastRps.hands must match the verified revealed hands!
  const nextRps = nextState.lastRps;
  const newRpsResolved =
    prevState.turnStage === 'rps' &&
    nextState.turnStage !== 'rps' &&
    nextRps &&
    nextRps.hands;

  const hostWasAlive = prevHost && !prevHost.eliminated;
  const meWasAlive = prevMe && !prevMe.eliminated;
  if (newRpsResolved && hostWasAlive && meWasAlive && nextRps.hands.player) {
    const proofRound = prevState.round;
    if (
      !verifiedRpsProof ||
      verifiedRpsProof.round !== proofRound ||
      verifiedRpsProof.hands?.player !== nextRps.hands.player ||
      (verifiedRpsProof.hands?.[mySide] && verifiedRpsProof.hands[mySide] !== nextRps.hands[mySide])
    ) {
      return 'tamperRps';
    }
  }

  return null;
}
