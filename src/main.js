import './style.css';
import {
  CORE_CHARS,
  MAX_FLAGS,
  MAX_BUILDING_SLOTS,
  IRON_CURTAIN_COST,
  MAX_THORNS,
  DOCTRINES,
  DOCTRINE_ORDER,
  FACTION_META,
  getSideIdsForCount,
  TRAPS,
  TRAP_ORDER,
  ENERGY_SINKS,
  ENERGY_SINK_ORDER,
  SURVIVAL_PERKS,
  HAND_META,
  BUILDINGS,
  BUILDING_ORDER,
  THORNS_COST,
  getUpgradeCost,
  getEnergySinkCost,
  getSellRefund,
  getNukeMaxCharge,
  getIonMaxCharge,
} from './config.js';
import { LANGUAGES, getLang, getLangMeta, setLang, onLangChange, t } from './i18n.js';
import { BattlefieldScene } from './scene/BattlefieldScene.js';
import { GameEngine } from './game/GameEngine.js';
import { MultiplayerManager, normalizeRoomCode } from './net/MultiplayerManager.js';
import {
  ALLOWED_PLAYER_COUNTS,
  ALLOWED_HANDS,
  ALLOWED_CMD_ACTIONS,
  SYNCED_FX_METHODS,
  hasOwn,
  sanitizeGuestCmdPayload,
  sanitizeIncomingRules,
  sanitizeIncomingSeats,
  sanitizeIncomingState,
  sanitizeFxArgs,
  serializeStateForGuest as buildSanitizedGuestState,
  generateRpsSalt,
  isValidSha256Hex,
  isValidRpsSalt,
  computeRpsCommitment,
  verifyRpsProof,
  detectHostTampering,
} from './net/protocol.js';
import { soundFX } from './audio.js';

const canvasContainer = document.getElementById('canvas-container');
const floatingLayer = document.getElementById('floating-layer');

let nukeAlarmTimer = null;
let nukeFlashTimer = null;
let hitVignetteTimer = null;
let elimBannerTimer = null;

function handleScreenEffect(effectName, data = null) {
  if (inMenu) return;
  if (effectName === 'nuke_alarm') {
    const el = document.getElementById('nuke-alarm-overlay');
    if (!el) return;
    el.classList.remove('hidden');
    clearTimeout(nukeAlarmTimer);
    nukeAlarmTimer = setTimeout(() => el.classList.add('hidden'), 2150);
  } else if (effectName === 'nuke_flash' || effectName === 'elim_flash') {
    const el = document.getElementById('nuke-flash-overlay');
    if (!el) return;
    el.classList.remove('active');
    void el.offsetWidth;
    el.classList.add('active');
    clearTimeout(nukeFlashTimer);
    nukeFlashTimer = setTimeout(() => el.classList.remove('active'), 900);
  } else if (effectName === 'elim_banner') {
    const wrap = document.getElementById('elim-banner-overlay');
    const banner = document.getElementById('elim-banner');
    if (!wrap || !banner) return;
    const meta = data?.sideId && FACTION_META[data.sideId] ? FACTION_META[data.sideId] : null;
    const label = meta ? `${meta.emoji} ${sideName(data.sideId)}` : '';
    banner.textContent = t('elimBannerText', { side: label });
    banner.style.borderColor = meta?.accentHex || '#f87171';
    banner.style.boxShadow = `0 0 46px ${meta?.accentHex || '#ef4444'}99, 0 12px 34px rgba(0, 0, 0, 0.78)`;
    wrap.classList.remove('hidden');
    banner.classList.remove('pop');
    void banner.offsetWidth;
    banner.classList.add('pop');
    clearTimeout(elimBannerTimer);
    elimBannerTimer = setTimeout(() => wrap.classList.add('hidden'), 2650);
  } else if (effectName === 'hit_vignette') {
    const el = document.getElementById('hit-vignette-overlay');
    if (!el) return;
    el.classList.remove('active');
    void el.offsetWidth;
    el.classList.add('active');
    clearTimeout(hitVignetteTimer);
    hitVignetteTimer = setTimeout(() => el.classList.remove('active'), 560);
  }
}

const scene3D = new BattlefieldScene(canvasContainer, floatingLayer, handleScreenEffect);

let mp = null;
let clashTimer = null;
let lastShownRpsKey = null;
let lastGuestRpsAudioKey = null;
let lastToastProposalId = null;
let selectedDiploSide = null;
let inMenu = true;
let preferredStartMode = 'standard'; // 'standard' | 'late'
let preferredAiDiff = 'normal';      // 'easy' | 'normal' | 'hard'
let preferredDoctrine = 'fortress';  // 'fortress' | 'airforce' | 'infantry' | 'doomsday'
let preferredBrawlCount = 4;         // 4..8 players in Ring Brawl!
let preferredLocalCount = 2;         // 2 | 4..8 in Local Multiplayer!
let activeMpTab = 'online';          // 'online' | 'local'
let selectedSetupMode = 'ai';        // 'ai' | 'ffa4' | 'survival'
let lobbyState = {
  open: false,
  role: 'host', // 'host' | 'guest'
  connectedToHost: false,
  mySide: 'player',
  playerCount: 2, // 2 | 4 | 5 | 6 | 7 | 8
  seats: {}, // sideId -> { kind: 'host' | 'guest' | 'bot', doctrine, ready }
};
let lastInviteUrl = '';
let pendingConfirmAction = null;
let interactMode = null; // null | 'demolish' | 'upgrade'
let activeBuildTab = 'build'; // 'build' | 'tactics'

// Proxy wraps scene3D so Host automatically broadcasts all 3D battle FX to up to 7 Guests!
const sceneProxy = new Proxy(scene3D, {
  get(target, prop) {
    const value = target[prop];
    if (typeof value === 'function' && SYNCED_FX_METHODS.has(prop)) {
      return (...args) => {
        if (!inMenu && engine?.state?.mode === 'online' && mp?.role === 'host') {
          mp.broadcast({ type: 'fx', method: prop, args });
        }
        return value.apply(target, args);
      };
    }
    return typeof value === 'function' ? value.bind(target) : value;
  },
});

let guestSyncQueued = false;

// Cryptographic SHA-256 Commit-Reveal RPS State (prevents even a modified Host from peeking/altering hands!)
let hostRpsState = { round: 0, commits: {}, reveals: {}, opened: false };
let guestRpsSecret = null; // { round, sideId, hand, salt, hash }
let guestCommittedSides = new Set();
let guestVerifiedCommits = null; // { round, commits }
let guestVerifiedProof = null; // { round, hands }
let guestRevealRetryTimer = null;

function resetRpsCryptoState() {
  hostRpsState = { round: 0, commits: {}, reveals: {}, opened: false };
  guestRpsSecret = null;
  guestCommittedSides = new Set();
  guestVerifiedCommits = null;
  guestVerifiedProof = null;
  if (guestRevealRetryTimer) {
    clearTimeout(guestRevealRetryTimer);
    guestRevealRetryTimer = null;
  }
}

function ensureHostRpsRound() {
  const r = engine.state.round;
  if (hostRpsState.round !== r) {
    hostRpsState = { round: r, commits: {}, reveals: {}, opened: false };
  }
}

function getAliveOnlineHumans() {
  return engine.getAliveSides().filter((id) => !engine.isAiControlled(id));
}

function checkHostRpsCommitReady() {
  if (inMenu || engine.state.mode !== 'online' || mp?.role !== 'host') return;
  if (engine.state.turnStage !== 'rps') return;
  ensureHostRpsRound();

  const aliveHumans = getAliveOnlineHumans();
  if (aliveHumans.length === 0) {
    engine.tryResolveOnlineRps();
    return;
  }

  const allCommitted = aliveHumans.every((id) => isValidSha256Hex(hostRpsState.commits[id]));
  if (!allCommitted) return;

  if (!hostRpsState.opened) {
    hostRpsState.opened = true;
    const commitsSnapshot = {};
    aliveHumans.forEach((id) => {
      commitsSnapshot[id] = hostRpsState.commits[id];
    });
    mp.broadcast({
      type: 'rps_open',
      round: hostRpsState.round,
      commits: commitsSnapshot,
    });
  }
  checkHostRpsRevealReady();
}

function checkHostRpsRevealReady() {
  if (inMenu || engine.state.mode !== 'online' || mp?.role !== 'host') return;
  if (engine.state.turnStage !== 'rps' || !hostRpsState.opened) return;
  ensureHostRpsRound();

  const aliveHumans = getAliveOnlineHumans();
  if (aliveHumans.length === 0) {
    engine.tryResolveOnlineRps();
    return;
  }

  const allRevealed = aliveHumans.every((id) => Boolean(hostRpsState.reveals[id]));
  if (!allRevealed) return;

  const revealsSnapshot = {};
  aliveHumans.forEach((id) => {
    revealsSnapshot[id] = {
      hand: hostRpsState.reveals[id].hand,
      salt: hostRpsState.reveals[id].salt,
    };
  });

  // Broadcast cryptographic proof FIRST (ordered before state_sync microtask!)
  mp.broadcast({
    type: 'rps_proof',
    round: hostRpsState.round,
    reveals: revealsSnapshot,
  });

  // Submit all verified human hands into GameEngine to resolve the round cleanly
  aliveHumans.forEach((id) => {
    engine.submitRpsHand(revealsSnapshot[id].hand, id);
  });
}

function handleHostTamperDetected(tamperKey) {
  resetRpsCryptoState();
  returnToMainMenu();
  openNoticeDialog('mpTamperTitle', tamperKey || 'tamperRps');
}

function serializeStateForGuest(state, viewerSide) {
  return buildSanitizedGuestState(state, viewerSide, (v, tId) => engine.getIntelLevel(v, tId));
}

function sendLobbyStartToGuests() {
  if (!mp || mp.role !== 'host') return;
  const rules = sanitizeIncomingRules(engine.rules) || engine.rules;
  mp.getConnectedSides().forEach((sideId) => {
    mp.sendToSide(sideId, {
      type: 'lobby_start',
      playerCount: engine.state.playerCount,
      rules,
      initialState: serializeStateForGuest(engine.state, sideId),
    });
  });
}

function scheduleGuestStateSync() {
  if (guestSyncQueued) return;
  guestSyncQueued = true;
  queueMicrotask(() => {
    guestSyncQueued = false;
    if (inMenu || engine.state.mode !== 'online' || mp?.role !== 'host') return;
    const state = engine.state;
    const rules = engine.rules;
    mp.getConnectedSides().forEach((sideId) => {
      mp.sendToSide(sideId, {
        type: 'state_sync',
        state: serializeStateForGuest(state, sideId),
        rules,
      });
    });
  });
}

function applyHostStateSync(incomingState, incomingRules, snapCamera = false) {
  const sanitized = sanitizeIncomingState(incomingState);
  if (!sanitized) return;
  const mySide = mp.localSide || 'player';
  const prevState = engine.state;
  const prevCount = prevState?.playerCount || 2;
  const prevStealth = prevState?.stealthMode || 'base';
  const prevTarget = prevState?.selectedTarget || null;

  // Client-Side Host Anti-Tamper Sanity Audit (skipped only on initial lobby_start / rematch snapshot)
  if (!snapCamera && prevState?.mode === 'online' && mp?.role === 'guest') {
    const tamperKey = detectHostTampering(prevState, sanitized, mySide, guestVerifiedProof);
    if (tamperKey) {
      handleHostTamperDetected(tamperKey);
      return;
    }
  }

  // Clear per-round Guest crypto cache when a fresh RPS round starts
  if (sanitized.turnStage === 'rps' && prevState?.round !== sanitized.round) {
    guestRpsSecret = null;
    guestCommittedSides = new Set();
    guestVerifiedCommits = null;
    guestVerifiedProof = null;
    if (guestRevealRetryTimer) {
      clearTimeout(guestRevealRetryTimer);
      guestRevealRetryTimer = null;
    }
  }

  const cleanRules = sanitizeIncomingRules(incomingRules);
  if (cleanRules) {
    engine.rules = cleanRules;
    syncRuleCheckboxes();
  }

  const nextState = {
    ...sanitized,
    localSide: mySide,
    roundIncoming: {},
    stealthMode: prevStealth,
  };

  // Preserve Guest's own locally committed hand indicator during Commit-Reveal RPS
  if (nextState.turnStage === 'rps' && guestRpsSecret && guestRpsSecret.round === nextState.round) {
    nextState.pendingHands = { ...(nextState.pendingHands || {}), [mySide]: guestRpsSecret.hand };
  }

  // Preserve Guest's locally selected target if it is still a valid alive enemy
  const aliveEnemies = (nextState.sideIds || []).filter(
    (id) => id !== mySide && nextState[id] && !nextState[id].eliminated
  );
  if (prevTarget && aliveEnemies.includes(prevTarget)) {
    nextState.selectedTarget = prevTarget;
  } else if (!aliveEnemies.includes(nextState.selectedTarget)) {
    nextState.selectedTarget = aliveEnemies[0] || nextState.selectedTarget;
  }

  engine.state = nextState;

  if (nextState.lastRps) {
    const audioKey = `${nextState.round}-${nextState.lastRps.result}-${(nextState.lastRps.winners || []).join(',')}`;
    if (audioKey !== lastGuestRpsAudioKey) {
      lastGuestRpsAudioKey = audioKey;
      const winners = nextState.lastRps.winners || [];
      const res = winners.length === 0 ? 'draw' : winners.includes(mySide) ? 'win' : 'lose';
      soundFX.playRpsResult(res);
    }
  }

  if ((snapCamera || prevCount !== engine.state.playerCount) && scene3D.setArenaLayout) {
    scene3D.setArenaLayout(engine.state.playerCount);
  }
  scene3D.syncState(engine.state, snapCamera);
  if (!inMenu) renderHUD(engine.state, engine.rules);
}

const engine = new GameEngine(sceneProxy, null);
engine.onStateChange = (state, rules) => {
  if (!inMenu) {
    if (state.mode === 'online' && mp?.role === 'host') {
      scheduleGuestStateSync();
    }
    renderHUD(state, rules);
  }
};

// Host-Authoritative Star-Topology 2-8P P2P Lobby Helpers
function buildInitialSeats(count) {
  const seats = {};
  getSideIdsForCount(count).forEach((id, idx) => {
    seats[id] =
      id === 'player'
        ? { kind: 'host', doctrine: preferredDoctrine, ready: true }
        : {
            kind: 'bot',
            doctrine: DOCTRINE_ORDER[(idx + 1) % DOCTRINE_ORDER.length],
            ready: true,
          };
  });
  return seats;
}

function syncLobbyFromHost() {
  if (!lobbyState.open || lobbyState.role !== 'host') return;
  mp.broadcast({
    type: 'lobby_sync',
    playerCount: lobbyState.playerCount,
    seats: lobbyState.seats,
    rules: engine.rules,
    lateGame: preferredStartMode === 'late',
  });
}

function syncLobbyFromGuest() {
  if (!lobbyState.open || lobbyState.role !== 'guest' || !lobbyState.connectedToHost) return;
  const mySeat = lobbyState.seats[lobbyState.mySide];
  mp.sendToHost({
    type: 'lobby_guest',
    doctrine: mySeat?.doctrine || preferredDoctrine,
    ready: Boolean(mySeat?.ready),
  });
}

function openRoomLobby(role, roomCode = '...') {
  if (role === 'guest' && roomCode && roomCode !== '...' && roomCode !== '…') {
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomCode.toUpperCase());
    lastInviteUrl = url.toString();
  } else {
    lastInviteUrl = '';
  }
  lobbyState = {
    open: true,
    role,
    connectedToHost: role === 'host',
    mySide: role === 'host' ? 'player' : null,
    playerCount: 2,
    seats: buildInitialSeats(2),
  };
  document.querySelector('.menu-card').classList.add('lobby-wide');
  document.getElementById('menu-home-view').classList.add('hidden');
  document.getElementById('menu-setup-view').classList.add('hidden');
  document.getElementById('menu-mp-view').classList.add('hidden');
  document.getElementById('menu-lobby-view').classList.remove('hidden');
  document.getElementById('lobby-room-code').textContent = roomCode;
  renderRoomLobby();
}

function renderRoomLobby() {
  if (!lobbyState.open) return;
  const isHost = lobbyState.role === 'host';
  const sideIds = getSideIdsForCount(lobbyState.playerCount);

  // Room Size Selector (Host editable, Guest synced read-only)
  document.querySelectorAll('#lobby-size-row [data-lobby-size]').forEach((b) => {
    b.disabled = !isHost;
    b.classList.toggle('active', Number(b.dataset.lobbySize) === lobbyState.playerCount);
  });

  // Render Dynamic 2-8 Player Seat Grid
  const slotsEl = document.getElementById('lobby-slots');
  slotsEl.classList.toggle('compact-grid', lobbyState.playerCount >= 5);
  slotsEl.innerHTML = sideIds
    .map((id) => {
      const seat = lobbyState.seats[id] || { kind: 'bot', doctrine: 'fortress', ready: true };
      const meta = FACTION_META[id];
      const docMeta = DOCTRINES[seat.doctrine] || DOCTRINES.fortress;
      const isMine = id === lobbyState.mySide;
      const statusText =
        seat.kind === 'host'
          ? t('lobbyHostStatus')
          : seat.kind === 'bot'
          ? t('lobbySeatBot')
          : seat.ready
          ? t('lobbyGuestReady')
          : t('lobbyGuestNotReady');
      const statusCls =
        seat.kind === 'guest' && seat.ready
          ? 'ready'
          : seat.kind === 'bot'
          ? 'bot-tag'
          : '';
      const youTag = isMine ? t('lobbySeatYou') : '';
      return `
        <div class="lobby-slot ${meta.badge} ${seat.kind === 'bot' ? 'bot' : ''} ${isMine ? 'mine' : ''}">
          <div class="lobby-slot-top">
            <span class="badge ${meta.badge}">${meta.emoji} ${sideName(id)}${youTag}</span>
            <span class="lobby-status ${statusCls}">${statusText}</span>
          </div>
          <div class="lobby-slot-doc">${docMeta.icon} ${t(`doctrines.${seat.doctrine}.name`)}</div>
        </div>
      `;
    })
    .join('');

  // Host controls start mode; Guest sees it synced read-only
  document.querySelectorAll('#lobby-start-mode-row [data-start-mode]').forEach((b) => {
    b.disabled = !isHost;
    b.classList.toggle('active', b.dataset.startMode === preferredStartMode);
  });

  const actionBtn = document.getElementById('btn-lobby-action');
  const hintEl = document.getElementById('lobby-status-hint');
  if (isHost) {
    const guestSeats = sideIds
      .map((id) => lobbyState.seats[id])
      .filter((s) => s && s.kind === 'guest');
    const total = sideIds.length;
    const humans = 1 + guestSeats.length;
    const bots = Math.max(0, total - humans);
    const hasGuest = guestSeats.length > 0;
    const allGuestsReady = guestSeats.every((s) => s.ready);
    actionBtn.textContent = t('setupLaunchBtn');
    actionBtn.disabled = !hasGuest || !allGuestsReady;
    actionBtn.classList.remove('alt');
    hintEl.textContent = !hasGuest
      ? t('lobbyWaitJoinHint')
      : !allGuestsReady
      ? t('lobbyWaitReadyHint', { humans, total })
      : t('lobbyReadyLaunchHint', { humans, total, bots });
  } else {
    const mySeat = lobbyState.mySide ? lobbyState.seats[lobbyState.mySide] : null;
    const isReady = Boolean(mySeat?.ready);
    actionBtn.textContent = isReady ? t('lobbyUnreadyBtn') : t('lobbyReadyBtn');
    actionBtn.disabled = !lobbyState.connectedToHost || !lobbyState.mySide;
    actionBtn.classList.toggle('alt', isReady);
    hintEl.textContent = !lobbyState.connectedToHost
      ? t('mpConnecting')
      : isReady
      ? t('lobbyGuestReadyHint')
      : t('lobbyGuestHint', { side: lobbyState.mySide ? sideName(lobbyState.mySide) : '' });
  }

  renderMpRulesStrip();
}

function executeEngineCommand(side, action, payload = {}) {
  switch (action) {
    case 'rps_pick':
      return engine.submitRpsHand(payload.hand, side);
    case 'foundation':
      return engine.advanceFoundation(side);
    case 'build':
      return engine.buildStructure(side, payload.buildingType);
    case 'upgrade':
      return engine.upgradeStructure(side, payload.buildingType);
    case 'upgrade_slot':
      return engine.upgradeStructureBySlot(side, payload.slot);
    case 'sell':
      return engine.sellStructure(side, payload.buildingType);
    case 'sell_slot':
      return engine.sellStructureBySlot(side, payload.slot);
    case 'trap':
      return engine.deployTrap(side, payload.trapId);
    case 'energy_sink':
      return engine.executeEnergySink(side, payload.sinkId);
    case 'iron_curtain':
      return engine.executeIronCurtain(side);
    case 'thorns':
      return engine.upgradeThorns(side);
    case 'ban_hand':
      return engine.executeHandBan(side, payload.hand, payload.targetId || null);
    case 'truce':
      return engine.formTruce(side, payload.targetId || engine.resolveTargetId(side));
    case 'respond_truce':
      return engine.respondTruceProposal(side, payload.proposalId, Boolean(payload.accept));
    case 'break_truce':
      return engine.breakTruce(side, payload.targetId);
    case 'send_gift':
      return engine.sendEnergyGift(side, payload.targetId);
    case 'joint_bounty':
      return engine.issueJointBounty(side, payload.targetId);
    case 'spy':
      return engine.dispatchSpy(side, payload.targetId);
    case 'fire':
      return engine.executeAllOutFire(side, payload.targetId || null);
    case 'stealth':
      return engine.executeStealthStrike(side, payload.targetMode || 'base', payload.targetId || null);
    case 'shield':
      return engine.executeShieldRepair(side);
    case 'nuke':
      return engine.executeNukeStrike(side, payload.targetId || null);
    case 'orbital_ion':
      return engine.executeOrbitalIon(side, payload.targetId || null);
    case 'save':
      return engine.executeSaveEnergy(side);
    default:
      return false;
  }
}

function dispatchAction(action, payload = {}, explicitSide = null) {
  const isOnline = engine.state.mode === 'online';
  if (isOnline && mp.role === 'guest') {
    if (action === 'rps_pick') {
      const mySide = engine.state.localSide;
      if (
        engine.state.turnStage !== 'rps' ||
        engine.state[mySide]?.eliminated ||
        !ALLOWED_HANDS.has(payload.hand) ||
        engine.state.bannedHands?.[mySide] === payload.hand ||
        (guestRpsSecret && guestRpsSecret.round === engine.state.round)
      ) {
        return false;
      }
      soundFX.playClick();
      const round = engine.state.round;
      const salt = generateRpsSalt();
      const hash = computeRpsCommitment(round, mySide, payload.hand, salt);
      guestRpsSecret = { round, sideId: mySide, hand: payload.hand, salt, hash };
      guestCommittedSides.add(mySide);
      engine.state.pendingHands[mySide] = payload.hand;
      renderHUD(engine.state, engine.rules);
      // Commit ONLY the SHA-256 hash — plaintext hand stays secret until Host commits too!
      mp.sendToHost({ type: 'rps_commit', round, hash });
      return true;
    }
    mp.sendToHost({ type: 'cmd', action, payload });
    return true;
  }

  // Host online RPS also uses SHA-256 Commit-Reveal (locks Host's own hash BEFORE Guests reveal!)
  if (isOnline && mp.role === 'host' && action === 'rps_pick') {
    const mySide = engine.state.localSide;
    if (
      engine.state.turnStage !== 'rps' ||
      engine.state[mySide]?.eliminated ||
      !ALLOWED_HANDS.has(payload.hand) ||
      engine.state.bannedHands?.[mySide] === payload.hand
    ) {
      return false;
    }
    ensureHostRpsRound();
    if (hostRpsState.commits[mySide]) return false;

    soundFX.playClick();
    const round = engine.state.round;
    const salt = generateRpsSalt();
    const hash = computeRpsCommitment(round, mySide, payload.hand, salt);
    hostRpsState.commits[mySide] = hash;
    hostRpsState.reveals[mySide] = { hand: payload.hand, salt };
    mp.broadcast({
      type: 'rps_status',
      round,
      committed: Object.keys(hostRpsState.commits),
    });
    renderHUD(engine.state, engine.rules);
    checkHostRpsCommitReady();
    return true;
  }

  const side =
    explicitSide ||
    (action === 'rps_pick' && isOnline ? engine.state.localSide : currentActorSide());
  return executeEngineCommand(side, action, payload);
}

mp = new MultiplayerManager({
  onRoomReady: (roomCode, inviteUrl) => {
    lastInviteUrl = inviteUrl;
    document.getElementById('lobby-room-code').textContent = roomCode;
    renderRoomLobby();
  },
  onGuestRequestSeat: () => {
    if (!lobbyState.open || lobbyState.role !== 'host') return null;
    const sideIds = getSideIdsForCount(lobbyState.playerCount);
    const freeSide = sideIds.find((id) => lobbyState.seats[id]?.kind === 'bot');
    if (!freeSide) return null;
    lobbyState.seats[freeSide] = {
      kind: 'guest',
      doctrine: lobbyState.seats[freeSide]?.doctrine || 'doomsday',
      ready: false,
    };
    return freeSide;
  },
  onGuestJoined: () => {
    soundFX.playBuild();
    syncLobbyFromHost();
    renderRoomLobby();
  },
  onGuestLeft: (sideId) => {
    if (lobbyState.open && lobbyState.role === 'host') {
      if (lobbyState.seats[sideId]) {
        lobbyState.seats[sideId] = {
          kind: 'bot',
          doctrine: lobbyState.seats[sideId].doctrine || 'doomsday',
          ready: true,
        };
      }
      syncLobbyFromHost();
      renderRoomLobby();
      return;
    }
    if (!inMenu && engine.state.mode === 'online') {
      engine.takeoverSideByAi(sideId);
      delete hostRpsState.commits[sideId];
      delete hostRpsState.reveals[sideId];
      if (engine.state.turnStage === 'rps') {
        checkHostRpsCommitReady();
        checkHostRpsRevealReady();
      }
    }
  },
  onHostReceive: (senderSide, msg) => {
    if (msg.type === 'lobby_guest' && lobbyState.open && lobbyState.role === 'host') {
      if (lobbyState.seats[senderSide]) {
        if (hasOwn(DOCTRINES, msg.doctrine)) {
          lobbyState.seats[senderSide].doctrine = msg.doctrine;
        }
        lobbyState.seats[senderSide].ready = Boolean(msg.ready);
      }
      syncLobbyFromHost();
      renderRoomLobby();
      return;
    }
    // Commit-Reveal Step 1: Guest commits SHA-256 hash
    if (msg.type === 'rps_commit' && !inMenu && engine.state.mode === 'online') {
      if (engine.state.turnStage !== 'rps' || engine.state[senderSide]?.eliminated) return;
      ensureHostRpsRound();
      if (msg.round !== hostRpsState.round || !isValidSha256Hex(msg.hash)) return;
      if (hostRpsState.commits[senderSide]) return;
      hostRpsState.commits[senderSide] = msg.hash;
      mp.broadcast({
        type: 'rps_status',
        round: hostRpsState.round,
        committed: Object.keys(hostRpsState.commits),
      });
      renderHUD(engine.state, engine.rules);
      checkHostRpsCommitReady();
      return;
    }
    // Commit-Reveal Step 2: Guest reveals plaintext hand + salt (verified against committed SHA-256!)
    if (msg.type === 'rps_reveal' && !inMenu && engine.state.mode === 'online') {
      if (engine.state.turnStage !== 'rps' || engine.state[senderSide]?.eliminated) return;
      ensureHostRpsRound();
      if (!hostRpsState.opened || msg.round !== hostRpsState.round) return;
      if (hostRpsState.reveals[senderSide]) return;
      if (!ALLOWED_HANDS.has(msg.hand) || !isValidRpsSalt(msg.salt)) return;
      if (engine.state.bannedHands?.[senderSide] === msg.hand) return;
      const expected = computeRpsCommitment(msg.round, senderSide, msg.hand, msg.salt);
      if (expected !== hostRpsState.commits[senderSide]) return; // Reject tampered reveal!
      hostRpsState.reveals[senderSide] = { hand: msg.hand, salt: msg.salt };
      checkHostRpsRevealReady();
      return;
    }
    if (msg.type === 'cmd' && !inMenu && engine.state.mode === 'online') {
      if (!ALLOWED_CMD_ACTIONS.has(msg.action)) return;
      if (msg.action === 'rps_pick') return; // Online RPS strictly uses cryptographic rps_commit/rps_reveal!
      const cleanPayload = sanitizeGuestCmdPayload(msg.action, msg.payload);
      if (!cleanPayload) return;

      if (msg.action === 'respond_truce') {
        if (!engine.state[senderSide]?.eliminated && !engine.state.winner) {
          executeEngineCommand(senderSide, 'respond_truce', cleanPayload);
        }
        return;
      }
      // All proactive actions (including spy & diplomacy) strictly require sender's own Command turn!
      if (engine.state.turnStage === 'command' && engine.state.activeSide === senderSide) {
        executeEngineCommand(senderSide, msg.action, cleanPayload);
      }
    }
  },
  onConnectedToHost: () => {
    lobbyState.connectedToHost = true;
    soundFX.playBuild();
    renderRoomLobby();
  },
  onGuestReceive: (msg) => {
    if (msg.type === 'lobby_welcome') {
      if (!hasOwn(FACTION_META, msg.assignedSide)) return;
      lobbyState.mySide = msg.assignedSide;
      lobbyState.seats[msg.assignedSide] = {
        kind: 'guest',
        doctrine: preferredDoctrine,
        ready: false,
      };
      syncLobbyFromGuest();
      renderRoomLobby();
      return;
    }
    if (msg.type === 'lobby_sync' && lobbyState.open && lobbyState.role === 'guest') {
      const safeCount = ALLOWED_PLAYER_COUNTS.has(msg.playerCount) ? msg.playerCount : 2;
      lobbyState.playerCount = safeCount;
      lobbyState.seats = sanitizeIncomingSeats(msg.seats, safeCount);
      const cleanRules = sanitizeIncomingRules(msg.rules);
      if (cleanRules) {
        engine.rules = cleanRules;
        syncRuleCheckboxes();
      }
      preferredStartMode = Boolean(msg.lateGame) ? 'late' : 'standard';
      renderRoomLobby();
      return;
    }
    if (msg.type === 'lobby_start') {
      if (!msg.initialState || typeof msg.initialState !== 'object') return;
      resetRpsCryptoState();
      lobbyState.open = false;
      document.querySelector('.menu-card').classList.remove('lobby-wide');
      inMenu = false;
      document.getElementById('menu-overlay').classList.add('hidden');
      document.getElementById('top-hud').classList.remove('hidden');
      document.getElementById('command-dock').classList.remove('hidden');
      scene3D.setMenuMode(false);
      if (window.location.search.includes('room=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      renderStaticText();
      applyHostStateSync(msg.initialState, msg.rules, true);
      return;
    }
    if (msg.type === 'rps_status' && !inMenu && msg.round === engine.state.round) {
      if (Array.isArray(msg.committed)) {
        guestCommittedSides = new Set(msg.committed.filter((id) => hasOwn(FACTION_META, id)));
        renderHUD(engine.state, engine.rules);
      }
      return;
    }
    if (msg.type === 'rps_open' && !inMenu) {
      if (msg.round !== engine.state.round || !msg.commits || typeof msg.commits !== 'object') return;
      const mySide = engine.state.localSide;
      const hostAlive = engine.state.player && !engine.state.player.eliminated;
      // Verify Host committed a valid SHA-256 hash before we EVER reveal our hand!
      if (hostAlive && !isValidSha256Hex(msg.commits.player)) {
        handleHostTamperDetected('tamperRps');
        return;
      }
      if (!engine.state[mySide]?.eliminated) {
        if (!guestRpsSecret || guestRpsSecret.round !== msg.round || msg.commits[mySide] !== guestRpsSecret.hash) {
          handleHostTamperDetected('tamperRps');
          return;
        }
      }
      guestVerifiedCommits = { round: msg.round, commits: { ...msg.commits } };
      if (guestRpsSecret && guestRpsSecret.round === msg.round) {
        const sendReveal = () => {
          if (
            !inMenu &&
            mp?.role === 'guest' &&
            engine.state.turnStage === 'rps' &&
            guestRpsSecret &&
            guestRpsSecret.round === engine.state.round
          ) {
            mp.sendToHost({
              type: 'rps_reveal',
              round: guestRpsSecret.round,
              hand: guestRpsSecret.hand,
              salt: guestRpsSecret.salt,
            });
          }
        };
        sendReveal();
        clearTimeout(guestRevealRetryTimer);
        guestRevealRetryTimer = setTimeout(sendReveal, 1800);
      }
      return;
    }
    if (msg.type === 'rps_proof' && !inMenu) {
      if (
        !guestVerifiedCommits ||
        guestVerifiedCommits.round !== msg.round ||
        !msg.reveals ||
        typeof msg.reveals !== 'object'
      ) {
        handleHostTamperDetected('tamperRps');
        return;
      }
      const mySide = engine.state.localSide;
      // Require Host (if alive) + self (if alive) + every side included in reveals (never false-positives if a 3rd Guest disconnects mid-reveal!)
      const reqSet = new Set();
      if (engine.state.player && !engine.state.player.eliminated) reqSet.add('player');
      if (engine.state[mySide] && !engine.state[mySide].eliminated) reqSet.add(mySide);
      Object.keys(msg.reveals).forEach((id) => {
        if (hasOwn(guestVerifiedCommits.commits, id)) reqSet.add(id);
      });
      const check = verifyRpsProof(msg.round, guestVerifiedCommits.commits, msg.reveals, [...reqSet]);
      if (!check.ok) {
        handleHostTamperDetected('tamperRps');
        return;
      }
      const hands = {};
      Object.entries(msg.reveals).forEach(([k, v]) => {
        if (v && ALLOWED_HANDS.has(v.hand)) hands[k] = v.hand;
      });
      guestVerifiedProof = { round: msg.round, hands };
      clearTimeout(guestRevealRetryTimer);
      guestRevealRetryTimer = null;
      return;
    }
    if (msg.type === 'state_sync' && !inMenu) {
      applyHostStateSync(msg.state, msg.rules, false);
      return;
    }
    if (msg.type === 'fx' && !inMenu && SYNCED_FX_METHODS.has(msg.method)) {
      const safeArgs = sanitizeFxArgs(msg.method, msg.args);
      if (safeArgs && typeof scene3D[msg.method] === 'function') {
        scene3D[msg.method](...safeArgs);
      }
    }
  },
  onHostDisconnected: () => {
    returnToMainMenu();
    openNoticeDialog('mpDisconnectedTitle', 'mpPeerLeft');
  },
  onError: (err) => {
    lobbyState.open = false;
    document.querySelector('.menu-card').classList.remove('lobby-wide');
    document.getElementById('menu-lobby-view').classList.add('hidden');
    document.getElementById('menu-mp-view').classList.remove('hidden');
    const errEl = document.getElementById('mp-error-text');
    const type = err?.type || '';
    if (type === 'not-configured') {
      errEl.textContent = t('mpErrNotConfigured');
    } else if (type === 'peer-unavailable') {
      errEl.textContent = t('mpErrNotFound');
    } else if (type === 'room-full') {
      errEl.textContent = t('mpErrFull');
    } else if (type === 'nat-timeout' || type === 'ice-failed') {
      errEl.textContent = t('mpErrNat');
    } else {
      errEl.textContent = t('mpConnError');
    }
    errEl.classList.remove('hidden');
  },
});

function enterGame({
  mode,
  playerCount = null,
  humanSides = null,
  sideDoctrines = null,
  lateGame,
  localSide = 'player',
  aiDifficulty = preferredAiDiff,
  playerDoctrine = preferredDoctrine,
  aiDoctrine = null,
}) {
  inMenu = false;
  resetRpsCryptoState();
  document.getElementById('menu-overlay').classList.add('hidden');
  document.getElementById('top-hud').classList.remove('hidden');
  document.getElementById('command-dock').classList.remove('hidden');

  scene3D.setMenuMode(false);
  engine.startMatch({
    mode,
    playerCount,
    humanSides,
    sideDoctrines,
    aiDifficulty,
    playerDoctrine,
    aiDoctrine,
    lateGame,
    localSide,
    isMenuPreview: false,
  });

  // Clean URL room query param once matched
  if (window.location.search.includes('room=')) {
    const cleanUrl = window.location.pathname;
    window.history.replaceState({}, '', cleanUrl);
  }
  renderStaticText();
  renderHUD(engine.state, engine.rules);
}

function returnToMainMenu() {
  resetRpsCryptoState();
  mp.disconnect();
  lobbyState.open = false;
  document.querySelector('.menu-card').classList.remove('lobby-wide');
  inMenu = true;
  document.getElementById('clash-banner').classList.add('hidden');
  document.getElementById('event-banner').classList.add('hidden');
  document.getElementById('nuke-alarm-overlay').classList.add('hidden');
  document.getElementById('elim-banner-overlay').classList.add('hidden');
  document.getElementById('perk-modal').classList.add('hidden');
  document.getElementById('intel-modal').classList.add('hidden');
  document.getElementById('diplomacy-modal').classList.add('hidden');
  document.getElementById('diplo-toast').classList.add('hidden');
  lastToastProposalId = null;
  document.getElementById('top-hud').classList.add('hidden');
  document.getElementById('command-dock').classList.add('hidden');
  document.getElementById('menu-overlay').classList.remove('hidden');
  document.getElementById('menu-home-view').classList.remove('hidden');
  document.getElementById('menu-setup-view').classList.add('hidden');
  document.getElementById('menu-mp-view').classList.add('hidden');
  document.getElementById('menu-lobby-view').classList.add('hidden');
  document.getElementById('mp-error-text').classList.add('hidden');

  scene3D.setMenuMode(true);
  engine.startMatch({ mode: 'ai', lateGame: true, localSide: 'player', isMenuPreview: true });
  renderStaticText();
}

function sideName(sideId) {
  const map = {
    player: 'sidePlayerShort',
    ai: 'sideAiShort',
    gold: 'sideGoldShort',
    green: 'sideGreenShort',
    purple: 'sidePurpleShort',
    orange: 'sideOrangeShort',
    pink: 'sidePinkShort',
    silver: 'sideSilverShort',
  };
  return map[sideId] ? t(map[sideId]) : sideId;
}

function formatLogEntry(entry) {
  const { key, data } = entry;
  const side = data.sideId ? sideName(data.sideId) : '';
  const targetTag =
    engine.state.playerCount >= 4 && data.targetId ? `→${sideName(data.targetId)}` : '';
  const sep = getLang() === 'en' ? ', ' : '、';

  switch (key) {
    case 'startClassic':
      return t('logs.startClassic');
    case 'startLate':
      return t('logs.startLate');
    case 'startClassic4P':
      return t('logs.startClassic4P', { count: data.count || engine.state.playerCount });
    case 'startLate4P':
      return t('logs.startLate4P', { count: data.count || engine.state.playerCount });
    case 'startSurvival':
      return t('logs.startSurvival', data);
    case 'survivalWaveClear':
      return t('logs.survivalWaveClear', data);
    case 'survivalDefeat':
      return t('logs.survivalDefeat', data);
    case 'perkPicked':
      return `${t('logs.perkPicked')} 【${t(`perks.${data.perkId}.name`)}】`;
    case 'nukeInterceptedAbm':
      return t('logs.nukeInterceptedAbm', {
        side,
        attacker: sideName(data.attackerId),
        fallout: data.fallout ?? 0,
      });
    case 'ionReadyAlert':
      return t('logs.ionReadyAlert', { side, max: data.max || 5 });
    case 'orbitalIon': {
      const names = (data.destroyedTypes || []).map((tp) => t(`buildings.${tp}.short`)).join(sep);
      const shieldPart = data.shieldsLost > 0 ? ` (-${data.shieldsLost}🛡️)` : '';
      return t('logs.orbitalIon', { side, targetTag, names, shieldPart });
    }
    case 'orbitalIonCrackCurtain':
      return t('logs.orbitalIonCrackCurtain', { side, targetTag });
    case 'antiFocusBonus':
      return t('logs.antiFocusBonus', { side, count: data.count || 2 });
    case 'handBanned':
      return t('logs.handBanned', { side, targetTag, hand: t(`hands.${data.hand}.name`) });
    case 'truceFormed':
      return t('logs.truceFormed', { side, target: sideName(data.targetId), turns: data.turns });
    case 'truceProposed':
      return t('logs.truceProposed', { side, target: sideName(data.targetId) });
    case 'truceRejected':
      return t('logs.truceRejected', {
        side,
        target: sideName(data.targetId),
        reason: t(data.reasonKey || 'diploReasonDistrust'),
      });
    case 'truceDeclined':
      return t('logs.truceDeclined', { side, target: sideName(data.targetId) });
    case 'giftSent':
      return t('logs.giftSent', { side, target: sideName(data.targetId), amount: data.amount });
    case 'jointBountyIssued':
      return t('logs.jointBountyIssued', {
        side,
        target: sideName(data.targetId),
        reward: data.reward,
        turns: data.turns,
      });
    case 'spySuccess':
      return t('logs.spySuccess', { side, target: sideName(data.targetId), pct: data.pct });
    case 'truceBroken':
      return t('logs.truceBroken', { side, target: sideName(data.targetId) });
    case 'bountyClaimed':
      return t('logs.bountyClaimed', { side, target: sideName(data.targetId), bonus: data.bonus });
    case 'build':
      return t('logs.build', {
        icon: data.icon,
        side,
        name: t(`buildings.${data.type}.name`),
      });
    case 'upgrade':
      return t('logs.upgrade', {
        side,
        name: t(`buildings.${data.type}.name`),
        lv: data.level || 2,
      });
    case 'sinkShieldCap':
      return t('logs.sinkShieldCap', { side, cost: data.cost, gained: data.gained });
    case 'sinkOverclock':
      return t('logs.sinkOverclock', { side, cost: data.cost, bonus: data.bonus });
    case 'sinkNukeRush':
      return t('logs.sinkNukeRush', { side, cost: data.cost, cur: data.cur, max: data.max });
    case 'draw4P':
      return t('logs.draw4P', data);
    case 'sideEliminated':
      return t('logs.sideEliminated', { side });
    case 'winSide':
      return t('logs.winSide', { side });
    case 'botTakeover':
      return t('logs.botTakeover', { side });
    case 'sell':
      return t('logs.sell', {
        side,
        name: t(`buildings.${data.type}.name`),
        refund: data.refund,
      });
    case 'trapPlaced':
      return t('logs.trapPlaced', { side });
    case 'decoyPlaced':
      return t('logs.decoyPlaced', { side });
    case 'ironCurtainOn':
      return t('logs.ironCurtainOn', { side });
    case 'ironCurtainBlocked':
      return t('logs.ironCurtainBlocked', { side });
    case 'ironCurtainNukeMitigated':
      return t('logs.ironCurtainNukeMitigated', { side, shields: data.shields });
    case 'mirrorTriggered':
      return t('logs.mirrorTriggered', { side, dmg: data.dmg });
    case 'mirrorNuke':
      return t('logs.mirrorNuke');
    case 'jammerTriggered':
      return t('logs.jammerTriggered');
    case 'decoyDestroyed':
      return t('logs.decoyDestroyed');
    case 'airdropSpawned':
      return t('logs.airdropSpawned');
    case 'airdropClaimed':
      return t('logs.airdropClaimed', { side });
    case 'eventIonStorm':
      return t('logs.eventIonStorm');
    case 'eventGale':
      return t('logs.eventGale');
    case 'thorns':
      return t('logs.thorns', { side });
    case 'nukeReadyAlert':
      return t('logs.nukeReadyAlert', { side, max: data.max || 5 });
    case 'comebackBonus':
      return t('logs.comebackBonus', {
        side,
        energy: data.energy,
        shield: data.shield ? t('logs.comebackShieldSuffix') : '',
      });
    case 'draw':
      return t('logs.draw', data);
    case 'charBuilt':
      return t('logs.charBuilt', { side, char: data.char, idx: data.idx });
    case 'phase2Unlock':
      return t('logs.phase2Unlock', { side });
    case 'flagBuilt':
      return t('logs.flagBuilt', { side, idx: data.idx });
    case 'phase3Unlock':
      return t('logs.phase3Unlock', { side });
    case 'salvo': {
      const parts = [];
      if (data.empShred > 0) parts.push(t('logs.empPart', { n: data.empShred }));
      if (data.interceptedJets > 0) parts.push(t('logs.aaPart', { n: data.interceptedJets }));
      if (data.shieldsLost > 0) parts.push(t('logs.shieldLostPart', { n: data.shieldsLost }));
      if (data.flagsLost > 0) parts.push(t('logs.flagLostPart', { n: data.flagsLost }));
      if (data.charsLost > 0) parts.push(t('logs.charLostPart', { n: data.charsLost }));
      if (data.shieldGateTriggered) parts.push(t('logs.shieldGateHold'));
      if (data.thornsTriggered) {
        parts.push(t(data.thornsDamagedInstead ? 'logs.thornsDmgPart' : 'logs.thornsLostPart'));
      }
      return t('logs.salvo', {
        side,
        targetTag,
        cannons: data.cannons,
        troops: data.troops || 0,
        jets: data.jets,
        emp: data.emps ? ' +EMP' : '',
        summary: parts.length > 0 ? parts.join(sep) : t('logs.salvoBlocked'),
      });
    }
    case 'stealth': {
      const parts = [];
      if (data.destroyedTypes && data.destroyedTypes.length > 0) {
        const names = data.destroyedTypes.map((tp) => t(`buildings.${tp}.short`)).join(sep);
        parts.push(t('logs.stealthBldgPart', { names }));
      }
      if (data.flagsLost > 0) parts.push(t('logs.flagLostPart', { n: data.flagsLost }));
      if (data.charsLost > 0) parts.push(t('logs.charLostPart', { n: data.charsLost }));
      if (data.intercepted > 0) parts.push(t('logs.stealthInterceptPart', { n: data.intercepted }));
      return t('logs.stealth', {
        side,
        targetTag,
        summary: parts.length > 0 ? parts.join(sep) : t('logs.stealthBlocked'),
      });
    }
    case 'shieldRepair':
      return t('logs.shieldRepair', {
        side,
        gained: data.gained,
        total: data.total,
        repaired: data.flagsFixed > 0 ? t('logs.repairedFlags', { n: data.flagsFixed }) : '',
      });
    case 'nuke': {
      const extra = data.flagsLost
        ? t('logs.nukeExtraFlag')
        : data.charsLost
        ? t('logs.nukeExtraChar')
        : '';
      return t('logs.nuke', {
        side,
        targetTag,
        shields: data.shieldsLost,
        bldgs: data.buildingsDestroyed,
        extra,
      });
    }
    case 'saveEnergy':
      return t('logs.saveEnergy', {
        side,
        gained: data.gained ?? 5,
        total: data.total,
        chargePart: data.charged ? t('saveChargeSuffix') : '',
        shield: data.shield ?? 0,
      });
    case 'winPlayer':
      return t('logs.winPlayer');
    case 'winAi':
      return t('logs.winAi');
    default:
      return '';
  }
}

function renderLangDropdowns() {
  const active = getLang();
  const markup = LANGUAGES.map(
    (lang) => `
      <button class="lang-option ${lang.code === active ? 'active' : ''}" data-lang="${lang.code}">
        <span>${lang.label}</span>
        <span>${lang.code === active ? '✓' : ''}</span>
      </button>
    `
  ).join('');
  document.getElementById('lang-dropdown').innerHTML = markup;
  document.getElementById('menu-lang-dropdown').innerHTML = markup;

  const btnText = `🗣️ ${getLangMeta().short} ▾`;
  document.getElementById('btn-lang').textContent = btnText;
  document.getElementById('menu-btn-lang').textContent = btnText;
}

function renderStaticText() {
  document.title = t('pageTitle');
  document.documentElement.lang = getLang() === 'en' ? 'en' : getLang() === 'zh-CN' ? 'zh-CN' : 'zh-HK';

  // Main Menu copy
  document.getElementById('menu-title-text').textContent = t('gameTitle');
  document.getElementById('menu-subtitle').textContent = t('menuSubtitle');
  document.getElementById('menu-start-mode-label').textContent = t('menuStartModeLabel');
  document.getElementById('mp-start-mode-label').textContent = t('menuStartModeLabel');
  document.getElementById('btn-mode-standard').textContent = t('menuStartStandard');
  document.getElementById('btn-mode-late').textContent = t('menuStartLate');
  document.getElementById('mp-btn-mode-standard').textContent = t('menuStartStandard');
  document.getElementById('mp-btn-mode-late').textContent = t('menuStartLate');
  document.getElementById('menu-ai-diff-label').textContent = t('menuAiDiffLabel');
  document.getElementById('btn-diff-easy').textContent = t('aiDiffEasy');
  document.getElementById('btn-diff-normal').textContent = t('aiDiffNormal');
  document.getElementById('btn-diff-hard').textContent = t('aiDiffHard');
  document.getElementById('menu-doctrine-label').textContent = t('menuDoctrineLabel');
  document.getElementById('lobby-my-doc-label').textContent = t('lobbyMyDocLabel');
  DOCTRINE_ORDER.forEach((docId) => {
    const label = `${DOCTRINES[docId].icon} ${t(`doctrines.${docId}.name`)}`;
    document.getElementById(`btn-doc-${docId}`).textContent = label;
    document.getElementById(`lobby-doc-${docId}`).textContent = label;
  });
  const docDesc = t(`doctrines.${preferredDoctrine}.desc`);
  document.getElementById('menu-doctrine-desc').textContent = docDesc;
  document.getElementById('lobby-my-doc-desc').textContent = docDesc;
  document.getElementById('menu-brawl-count-label').textContent = t('menuBrawlCountLabel');
  document.querySelectorAll('[data-brawl-count]').forEach((btn) => {
    btn.textContent = t('brawlPlayerUnit', { n: btn.dataset.brawlCount });
  });
  document.querySelectorAll('[data-local-count]').forEach((btn) => {
    btn.textContent = t('brawlPlayerUnit', { n: btn.dataset.localCount });
  });
  document.getElementById('btn-setup-back').textContent = t('backToMenu');
  document.getElementById('btn-setup-launch').textContent = t('setupLaunchBtn');
  if (selectedSetupMode) updateSetupViewHeader();
  document.getElementById('roster-title').textContent = t('rosterTitle');
  document.getElementById('menu-mode-ai-title').textContent = t('menuModeAiTitle');
  document.getElementById('menu-mode-ai-desc').textContent = t('menuModeAiDesc');
  document.getElementById('menu-mode-ffa4-title').textContent = t('menuModeFfa4Title');
  document.getElementById('menu-mode-ffa4-desc').textContent = t('menuModeFfa4Desc');
  document.getElementById('menu-mode-surv-title').textContent = t('menuModeSurvTitle');
  document.getElementById('menu-mode-surv-desc').textContent = t('menuModeSurvDesc');
  document.getElementById('menu-mode-multi-title').textContent = t('menuModeMultiTitle');
  document.getElementById('menu-mode-multi-desc').textContent = t('menuModeMultiDesc');
  document.getElementById('menu-btn-rules').textContent = t('menuRulesBtn');

  // Tabbed Multiplayer Entry & Live Room Lobby copy
  document.getElementById('btn-mp-back').textContent = t('backToMenu');
  document.getElementById('mp-title').textContent = t('mpTitle');
  document.getElementById('tab-mp-online').textContent = t('mpOnlineTitle');
  document.getElementById('tab-mp-local').textContent = t('mpLocalTitle');
  document.getElementById('mp-online-desc').textContent = t('mpOnlineDesc');
  document.getElementById('btn-mp-create').textContent = t('mpCreateRoom');
  document.getElementById('mp-or-join-label').textContent = t('mpOrJoin');
  document.getElementById('mp-join-input').placeholder = t('mpJoinPlaceholder');
  document.getElementById('btn-mp-join').textContent = t('mpJoinRoom');
  document.getElementById('mp-local-desc').textContent = t('mpLocalDesc');
  document.getElementById('mp-local-count-label').textContent = t('mpLocalCountLabel');
  document.getElementById('btn-mp-local-rules').textContent = t('menuRulesBtn');
  document.getElementById('btn-mp-local-launch').textContent = t('mpLocalLaunch');

  document.getElementById('btn-lobby-leave').textContent = t('lobbyLeave');
  document.getElementById('btn-lobby-copy').textContent = t('mpCopyLink');
  document.getElementById('btn-lobby-rules').textContent = t('menuRulesBtn');
  document.getElementById('lobby-size-label').textContent = t('lobbySizeLabel');
  document.querySelectorAll('[data-lobby-size]').forEach((btn) => {
    btn.textContent = t('brawlPlayerUnit', { n: btn.dataset.lobbySize });
  });
  document.getElementById('lobby-start-mode-label').textContent = t('menuStartModeLabel');
  document.getElementById('lobby-btn-mode-standard').textContent = t('menuStartStandard');
  document.getElementById('lobby-btn-mode-late').textContent = t('menuStartLate');
  if (lobbyState.open) renderRoomLobby();

  // In-game HUD static labels
  document.getElementById('game-title-text').textContent = t('gameTitle');
  document.getElementById('nuke-alarm-banner').textContent = t('nukeAlertBanner');
  document.getElementById('btn-back-menu').textContent = t('menuBtn');
  document.getElementById('btn-cam-overview').textContent = t('camOverview');
  document.getElementById('btn-cam-player').textContent = t('camPlayer');
  document.getElementById('btn-cam-ai').textContent = t('camAi');
  document.getElementById('btn-cam-gold').textContent = t('camGold');
  document.getElementById('btn-cam-green').textContent = t('camGreen');
  document.getElementById('btn-intel').textContent = t('intelBtn');
  document.getElementById('btn-diplomacy-label').textContent = t('diploBtn');
  document.getElementById('btn-intel-to-diplo').textContent = t('intelToDiploBtn');
  document.getElementById('btn-diplo-to-intel').textContent = t('diploToIntelBtn');
  document.getElementById('btn-toast-accept').textContent = t('diploAcceptBtn');
  document.getElementById('btn-toast-decline').textContent = t('diploDeclineBtn');
  document.getElementById('btn-toast-open').textContent = t('diploToastOpenBtn');
  document.getElementById('intel-modal-title').textContent = t('intelModalTitle');
  document.getElementById('intel-modal-sub').textContent = t('intelModalSub');
  document.getElementById('diplo-modal-title').textContent = t('diploModalTitle');
  document.getElementById('diplo-modal-sub').textContent = t('diploModalSub');
  document.getElementById('diplo-proposals-title').textContent = t('diploProposalsTitle');
  document.getElementById('diplo-timing-banner').textContent = t('diploWaitTurnHint');
  document.getElementById('intel-timing-banner').textContent = t('intelWaitTurnHint');

  const lateBtn = document.getElementById('btn-lategame');
  lateBtn.textContent = t('lateGameBtn');
  lateBtn.title = t('lateGameTitle');

  const rulesBtn = document.getElementById('btn-rules');
  rulesBtn.textContent = t('rulesBtn');
  rulesBtn.title = t('rulesTitle');

  document.getElementById('btn-sound').title = t('soundTitle');
  document.getElementById('menu-btn-sound').title = t('soundTitle');
  document.getElementById('btn-lang').title = t('langTitle');
  document.getElementById('menu-btn-lang').title = t('langTitle');

  document.getElementById('log-title').textContent = t('logTitle');

  ['rock', 'scissors', 'paper'].forEach((h) => {
    document.getElementById(`hand-${h}-name`).textContent = t(`hands.${h}.name`);
    document.getElementById(`hand-${h}-sub`).textContent = t(`hands.${h}.sub`);
  });

  document.getElementById('orders-header').textContent = t('ordersHeader');
  document.getElementById('order-fire-title').textContent = t('orderFireTitle');
  document.getElementById('order-shield-title').textContent = t('orderShieldTitle');
  document.getElementById('order-stealth-title').textContent = t('orderStealthTitle');
  document.getElementById('order-nuke-title').textContent = t('orderNukeTitle');
  document.getElementById('order-ion-title').textContent = t('orderIonTitle');
  document.getElementById('perk-modal-title').textContent = t('perkModalTitle');
  document.getElementById('order-thorns-title').textContent = t('orderThornsTitle');
  document.getElementById('order-thorns-desc').textContent = t('orderThornsDesc', {
    cur: 0,
    max: MAX_THORNS,
  });
  document.getElementById('order-save-title').textContent = t('orderSaveTitle');
  document.getElementById('order-save-desc').textContent = t('orderSaveDesc', { gained: 7 });
  document.getElementById('order-curtain-title').textContent = t('orderIronCurtainTitle');
  document.getElementById('order-curtain-desc').textContent = t('orderIronCurtainDesc');
  document.getElementById('trap-row-label').textContent = t('trapRowLabel');
  document.getElementById('sink-row-label').textContent = t('sinkRowLabel');
  document.getElementById('target-label').textContent = t('targetLabel');

  document.getElementById('stealth-target-label').textContent = t('stealthTargetLabel');
  document.getElementById('btn-stealth-base').textContent = t('stealthTargetBase');
  document.getElementById('btn-stealth-buildings').textContent = t('stealthTargetBuildings');

  document.getElementById('btn-restart-classic').textContent = t('restartClassic');
  document.getElementById('btn-restart-lategame').textContent = t('restartLate');
  document.getElementById('btn-gameover-menu').textContent = t('menuBtn');

  document.getElementById('modal-title').textContent = t('modalTitle');
  document.getElementById('menu-btn-settings').textContent = t('uiSettingsBtn');
  document.getElementById('ui-settings-title').textContent = t('uiSettingsTitle');
  document.getElementById('ui-grid-label').textContent = t('uiGridLabel');
  document.getElementById('btn-ui-grid-6x2').textContent = t('uiGrid6x2');
  document.getElementById('btn-ui-grid-4x3').textContent = t('uiGrid4x3');
  document.getElementById('ui-font-label').textContent = t('uiFontLabel');
  document.getElementById('btn-ui-font-standard').textContent = t('uiFontStandard');
  document.getElementById('btn-ui-font-large').textContent = t('uiFontLarge');
  document.getElementById('rules-locked-notice').textContent = t('modalLockedNotice');
  document.getElementById('rule-unlimited-name').textContent = t('ruleUnlimitedName');
  document.getElementById('rule-unlimited-desc').textContent = t('ruleUnlimitedDesc');
  document.getElementById('rule-repair-name').textContent = t('ruleRepairName');
  document.getElementById('rule-repair-desc').textContent = t('ruleRepairDesc');
  document.getElementById('rule-handbonus-name').textContent = t('ruleHandBonusName');
  document.getElementById('rule-handbonus-desc').textContent = t('ruleHandBonusDesc');
  document.getElementById('rule-super-name').textContent = t('ruleSuperName');
  document.getElementById('rule-super-desc').textContent = t('ruleSuperDesc');
  document.getElementById('rule-events-name').textContent = t('ruleEventsName');
  document.getElementById('rule-events-desc').textContent = t('ruleEventsDesc');
  document.getElementById('btn-modal-done').textContent = t('modalCloseDone');

  renderLangDropdowns();
  renderMpRulesStrip();
}

function renderMpRulesStrip() {
  const strip = document.getElementById('mp-rules-strip');
  if (!strip) return;
  const r = engine.rules;
  const chips = [
    { on: r.unlimitedShields, label: t('ruleUnlimitedName') },
    { on: r.allowMidBattleRepair, label: t('ruleRepairName') },
    { on: r.handBonus, label: t('ruleHandBonusName') },
    { on: r.superWeapons, label: t('ruleSuperName') },
    { on: r.battlefieldEvents, label: t('ruleEventsName') },
  ];
  strip.innerHTML = chips
    .map((c) => `<span class="mp-rule-chip ${c.on ? '' : 'off'}">${c.label}</span>`)
    .join('');
}

function isRulesLocked() {
  // Lock rules during active multiplayer matches, OR for Guest inside a live Room Lobby (Host can edit live!).
  if (
    !inMenu &&
    (engine.state.mode === 'online' || engine.state.mode === 'local' || engine.state.mode === 'local4')
  ) {
    return true;
  }
  if (inMenu && lobbyState.open && lobbyState.role === 'guest') return true;
  return false;
}

function updateRulesModalLockState() {
  const locked = isRulesLocked();
  document.getElementById('rules-locked-notice').classList.toggle('hidden', !locked);
  ['rule-unlimited-shields', 'rule-mid-repair', 'rule-hand-bonus', 'rule-superweapons', 'rule-events'].forEach((id) => {
    const el = document.getElementById(id);
    el.disabled = locked;
    el.closest('.rule-item')?.classList.toggle('locked', locked);
  });
}

function phaseLabel(phase) {
  if (phase === 1) return t('phase1');
  if (phase === 2) return t('phase2');
  return t('phase3');
}

function renderSideHUD(prefix, side, colorClass, actualSideId = prefix) {
  const panelEl = document.getElementById(`panel-${prefix}`);
  if (panelEl) {
    panelEl.classList.toggle('eliminated', Boolean(side.eliminated));
    panelEl.classList.toggle(
      'active-turn',
      engine.state.turnStage === 'command' && engine.state.activeSide === actualSideId
    );
  }
  document.getElementById(`${prefix}-phase`).textContent = side.eliminated
    ? t('eliminatedBadge')
    : phaseLabel(side.phase);

  const charsEl = document.getElementById(`${prefix}-chars`);
  charsEl.innerHTML = side.chars
    .map((st, i) => `<span class="glyph-chip ${st} ${colorClass}">${CORE_CHARS[i]}</span>`)
    .join('');

  const aliveFlags = side.flags.filter((f) => f === 'alive').length;
  document.getElementById(`${prefix}-flags`).textContent = `🚩 ${aliveFlags}/${MAX_FLAGS}`;

  const thornsSuffix = side.thorns > 0 ? ` 🌵×${side.thorns}` : '';
  document.getElementById(`${prefix}-shields`).textContent = `${t('shieldStat', { n: side.shields })}${thornsSuffix}`;

  const income = engine.getPassiveIncome(side);
  document.getElementById(`${prefix}-energy`).textContent = t('energyStat', {
    n: side.energy,
    inc: income,
  });

  const maxCharge = getNukeMaxCharge(side.doctrine);
  const nukeEl = document.getElementById(`${prefix}-nuke`);
  const hasRealNuke = engine.countBuildings(side, 'nuke') > 0;
  const hasDecoy = engine.countBuildings(side, 'decoyNuke') > 0;
  const isViewerOwner =
    engine.state.mode === 'local' ||
    engine.state.mode === 'local4' ||
    ((engine.state.mode === 'ai' || engine.state.mode === 'ffa4' || engine.state.mode === 'survival') &&
      actualSideId === 'player') ||
    (engine.state.mode === 'online' && actualSideId === engine.state.localSide);

  nukeEl.classList.toggle('hidden', !hasRealNuke && !(!isViewerOwner && hasDecoy));
  if (hasRealNuke) {
    nukeEl.textContent =
      side.nukeCharge >= maxCharge
        ? t('nukeReady')
        : t('nukeCharging', { n: side.nukeCharge, max: maxCharge });
  } else if (!isViewerOwner && hasDecoy) {
    const fakeCharge = (engine.state.round % maxCharge) + 1;
    nukeEl.textContent = t('nukeCharging', { n: fakeCharge, max: maxCharge });
  }

  const docEl = document.getElementById(`${prefix}-doctrine`);
  const docMeta = DOCTRINES[side.doctrine] || DOCTRINES.fortress;
  docEl.textContent = `${docMeta.icon} ${t(`doctrines.${side.doctrine}.name`)}`;

  const curtainEl = document.getElementById(`${prefix}-curtain`);
  curtainEl.classList.toggle('hidden', !side.ironCurtain);
  curtainEl.textContent = t('ironCurtainActiveBadge');

  const counts = {};
  const lv2Counts = {};
  const lv3Counts = {};
  side.buildings.forEach((b) => {
    const displayType = b.type === 'decoyNuke' && !isViewerOwner ? 'nuke' : b.type;
    counts[displayType] = (counts[displayType] || 0) + 1;
    if ((b.level || 1) === 2) lv2Counts[displayType] = (lv2Counts[displayType] || 0) + 1;
    if ((b.level || 1) >= 3) lv3Counts[displayType] = (lv3Counts[displayType] || 0) + 1;
  });
  const unitStrip = document.getElementById(`${prefix}-units`);
  const tags = Object.entries(counts).map(([type, cnt]) => {
    if (type === 'decoyNuke') {
      return `<span class="unit-tag">🎭${t('traps.decoyNuke.short')}×${cnt}</span>`;
    }
    const def = BUILDINGS[type];
    const name = t(`buildings.${type}.name`);
    const short = t(`buildings.${type}.short`);
    const star = `${lv2Counts[type] ? ` ★${lv2Counts[type]}` : ''}${lv3Counts[type] ? ` ★★${lv3Counts[type]}` : ''}`;
    return `<span class="unit-tag" title="${name}">${def.icon}${short}×${cnt}${star}</span>`;
  });
  if ((side.traps || []).length > 0) {
    tags.push(`<span class="unit-tag">🃏?×${side.traps.length}</span>`);
  }
  unitStrip.innerHTML = tags.length > 0 ? tags.join('') : `<span class="unit-tag">${t('noUnits')}</span>`;
}

function renderBrawlRoster(state) {
  const listEl = document.getElementById('roster-list');
  const mySide = state.mode === 'online' ? state.localSide : 'player';
  const viewer =
    state.mode === 'online'
      ? state.localSide
      : state.mode === 'local4'
      ? state.activeSide
      : 'player';
  const curTarget = engine.resolveTargetId(viewer);

  // Show all rival factions (excluding viewer's own left-panel faction), sorted alive first
  const others = state.sideIds
    .filter((id) => id !== mySide)
    .sort((a, b) => Number(state[a].eliminated) - Number(state[b].eliminated));

  listEl.innerHTML = others
    .map((id) => {
      const s = state[id];
      const meta = FACTION_META[id];
      const aliveGlyphs = s.chars.filter((c) => c === 'alive').length;
      const aliveFlags = s.flags.filter((f) => f === 'alive').length;
      const maxNuke = getNukeMaxCharge(s.doctrine);
      const hasNuke = engine.countBuildings(s, 'nuke') > 0;
      const nukeTag =
        hasNuke && !s.eliminated
          ? s.nukeCharge >= maxNuke
            ? `<span class="roster-nuke-ready">☢️!</span>`
            : `<span>☢️${s.nukeCharge}/${maxNuke}</span>`
          : '';
      const truceTag = engine.hasTruce(viewer, id) ? '🤝' : '';
      const bountyTag = `${s.bountyTurns > 0 ? '☠️' : ''}${engine.hasJointBounty(id) ? '🎯' : ''}`;
      const cls = [
        'roster-row',
        s.eliminated ? 'eliminated' : '',
        id === curTarget && !s.eliminated ? 'selected-target' : '',
        state.activeSide === id && state.turnStage !== 'rps' ? 'active-turn' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `
        <button class="${cls}" data-roster-side="${id}">
          <span class="roster-name">${meta.emoji} ${sideName(id)} ${truceTag}${bountyTag}</span>
          <span class="roster-stats">
            ${
              s.eliminated
                ? `<span>${t('eliminatedBadge')}</span>`
                : `<span>🏛️${aliveGlyphs}</span><span>🚩${aliveFlags}</span><span>🛡️${s.shields}</span><span>⚡${s.energy}</span>${nukeTag}`
            }
          </span>
        </button>
      `;
    })
    .join('');
}

function renderHUD(state, rules) {
  const isBrawl = state.playerCount >= 4;
  document.getElementById('top-hud').classList.toggle('mode-4p', isBrawl);
  document.getElementById('panel-ai').classList.toggle('hidden', isBrawl);
  document.getElementById('panel-gold').classList.add('hidden');
  document.getElementById('panel-green').classList.add('hidden');
  document.getElementById('brawl-roster').classList.toggle('hidden', !isBrawl);
  document.getElementById('btn-cam-ai').classList.toggle('hidden', isBrawl);
  document.getElementById('btn-cam-gold').classList.add('hidden');
  document.getElementById('btn-cam-green').classList.add('hidden');
  document.getElementById('btn-diplomacy').classList.toggle('hidden', !isBrawl);

  // Update incoming diplomacy proposal badge + eye-catching floating toast!
  const viewerSide = getLocalViewerSide();
  const incomingProps = (state.pendingProposals || []).filter((p) => p.to === viewerSide);
  const diploBadge = document.getElementById('diplo-badge');
  diploBadge.classList.toggle('hidden', incomingProps.length === 0);
  diploBadge.textContent = String(incomingProps.length);

  const diploToast = document.getElementById('diplo-toast');
  const diploModalOpen = !document.getElementById('diplomacy-modal').classList.contains('hidden');
  if (isBrawl && incomingProps.length > 0 && !diploModalOpen && state.turnStage !== 'gameover') {
    const topProp = incomingProps[0];
    const fromMeta = FACTION_META[topProp.from];
    document.getElementById('diplo-toast-text').textContent = t('diploPropIncoming', {
      from: `${fromMeta.emoji} ${sideName(topProp.from)}`,
      turns: topProp.turns,
    });
    diploToast.dataset.proposalId = String(topProp.id);
    diploToast.classList.remove('hidden');
    if (topProp.id !== lastToastProposalId) {
      lastToastProposalId = topProp.id;
      soundFX.playShield();
    }
  } else {
    diploToast.classList.add('hidden');
  }

  if (!document.getElementById('intel-modal').classList.contains('hidden')) {
    renderIntelModal();
  }
  if (diploModalOpen) {
    renderDiplomacyModal();
  }

  const diffKey =
    state.aiDifficulty === 'easy'
      ? 'aiDiffEasy'
      : state.aiDifficulty === 'hard'
      ? 'aiDiffHard'
      : 'aiDiffNormal';
  const playerBadgeEl = document.getElementById('player-side-label');
  playerBadgeEl.className = 'badge blue';
  if (state.mode === 'ai' || state.mode === 'ffa4' || state.mode === 'survival') {
    playerBadgeEl.textContent = t('sidePlayer');
    document.getElementById('ai-side-label').textContent =
      state.mode === 'survival'
        ? t(state.survivalWave % 3 === 0 ? 'waveBossBadge' : 'waveBadge', { n: state.survivalWave })
        : t('sideAiWithDiff', { diff: t(diffKey) });
  } else if (state.mode === 'local' || state.mode === 'local4') {
    playerBadgeEl.textContent = t('sideP1');
    document.getElementById('ai-side-label').textContent = t('sideP2');
  } else if (isBrawl) {
    const myMeta = FACTION_META[state.localSide] || FACTION_META.player;
    playerBadgeEl.className = `badge ${myMeta.badge}`;
    playerBadgeEl.textContent = `${myMeta.emoji} ${sideName(state.localSide)}${t('lobbySeatYou')}`;
  } else {
    playerBadgeEl.textContent =
      state.localSide === 'player' ? t('sidePlayer') : t('sideHost');
    document.getElementById('ai-side-label').textContent =
      state.localSide === 'ai' ? `${t('sideAiShort')}${t('lobbySeatYou')}` : t('sideGuest');
  }

  const roomBadge = document.getElementById('hud-room-badge');
  const isOnline = state.mode === 'online';
  const isSurvival = state.mode === 'survival';
  roomBadge.classList.toggle('hidden', !isOnline || !mp.roomCode);
  if (isOnline && mp.roomCode) roomBadge.textContent = `🌐 ${mp.roomCode}`;

  const waveBadge = document.getElementById('hud-wave-badge');
  waveBadge.classList.toggle('hidden', !isSurvival);
  if (isSurvival) {
    const isBoss = state.survivalWave % 3 === 0;
    waveBadge.classList.toggle('boss', isBoss);
    waveBadge.textContent = t(isBoss ? 'waveBossBadge' : 'waveBadge', { n: state.survivalWave });
  }

  document.getElementById('btn-lategame').classList.toggle('hidden', isOnline || isSurvival);

  document.getElementById('round-label').textContent = t('round', { n: state.round });
  if (isBrawl && isOnline) {
    const myMeta = FACTION_META[state.localSide] || FACTION_META.player;
    renderSideHUD('player', state[state.localSide], myMeta.badge, state.localSide);
    renderBrawlRoster(state);
  } else {
    renderSideHUD('player', state.player, 'blue', 'player');
    if (isBrawl) {
      renderBrawlRoster(state);
    } else {
      renderSideHUD('ai', state.ai, 'red', 'ai');
    }
  }

  // Dynamic Battlefield Event Banner
  const evBanner = document.getElementById('event-banner');
  if (state.activeEvent) {
    evBanner.classList.remove('hidden');
    evBanner.classList.toggle('storm', state.activeEvent.type !== 'airdrop');
    document.getElementById('event-title').textContent = t(`events.${state.activeEvent.type}.title`, {
      n: state.activeEvent.turnsLeft,
    });
    document.getElementById('event-desc').textContent = t(`events.${state.activeEvent.type}.desc`);
  } else {
    evBanner.classList.add('hidden');
  }

  const logList = document.getElementById('combat-log-list');
  const allowedLogKinds = new Set(['system', 'player', 'ai', 'alert', 'draw']);
  const frag = document.createDocumentFragment();
  (state.logs || []).forEach((entry) => {
    const text = formatLogEntry(entry);
    if (!text) return;
    const div = document.createElement('div');
    const safeKind = allowedLogKinds.has(entry.kind) ? entry.kind : 'system';
    div.className = `log-entry ${safeKind}`;
    div.textContent = `[R${Number(entry.round) || 1}] ${text}`;
    frag.appendChild(div);
  });
  logList.replaceChildren(frag);

  const banner = document.getElementById('clash-banner');
  if (state.lastRps && state.turnStage !== 'rps' && state.turnStage !== 'gameover') {
    const rpsKey = `${state.round}-${state.lastRps.result}-${(state.lastRps.winners || []).join(',')}`;
    if (rpsKey !== lastShownRpsKey) {
      lastShownRpsKey = rpsKey;
      const clashHandsEl = document.getElementById('clash-hands');
      if (isBrawl && state.lastRps.hands) {
        clashHandsEl.innerHTML = state.sideIds
          .filter((id) => state.lastRps.hands[id])
          .map((id) => {
            const meta = FACTION_META[id];
            const emoji = HAND_META[state.lastRps.hands[id]].emoji;
            return `<span class="hand-chip mini ${meta.badge}">${meta.emoji}${emoji}</span>`;
          })
          .join('');
        const winners = state.lastRps.winners || [];
        if (winners.length === 0) {
          document.getElementById('clash-result-text').textContent = t('clashDraw');
        } else {
          const sep = getLang() === 'en' ? ', ' : '、';
          const winNames = winners.map((id) => sideName(id)).join(sep);
          document.getElementById('clash-result-text').textContent = t('clashMultiWin', { winners: winNames });
        }
      } else {
        clashHandsEl.innerHTML = `
          <span class="hand-chip blue">${HAND_META[state.lastRps.playerHand].emoji}</span>
          <span class="vs-text">VS</span>
          <span class="hand-chip red">${HAND_META[state.lastRps.aiHand].emoji}</span>
        `;
        const resKey =
          state.lastRps.result === 'win'
            ? 'clashWin'
            : state.lastRps.result === 'lose'
            ? 'clashLose'
            : 'clashDraw';
        document.getElementById('clash-result-text').textContent = t(resKey);
      }
      document.getElementById('clash-bonus-text').textContent = t(state.lastRps.bonusKey);
      banner.classList.remove('hidden');
      clearTimeout(clashTimer);
      clashTimer = setTimeout(() => banner.classList.add('hidden'), 1450);
    }
  } else if (state.turnStage === 'rps' || state.turnStage === 'gameover') {
    lastShownRpsKey = null;
    banner.classList.add('hidden');
  }

  const rpsPanel = document.getElementById('rps-panel');
  const foundationPanel = document.getElementById('foundation-panel');
  const warPanel = document.getElementById('war-panel');
  const waitingPanel = document.getElementById('waiting-panel');
  const gameoverPanel = document.getElementById('gameover-panel');

  [rpsPanel, foundationPanel, warPanel, waitingPanel, gameoverPanel].forEach((el) =>
    el.classList.add('hidden')
  );

  if (state.turnStage !== 'command' && interactMode) {
    interactMode = null;
    scene3D.setInteractMode(null, null);
  }

  // Survival Roguelike Perk Picker Modal
  const perkModal = document.getElementById('perk-modal');
  if (state.turnStage === 'perk_pick' && state.pendingPerkChoices?.length) {
    perkModal.classList.remove('hidden');
    document.getElementById('perk-modal-sub').textContent = t('perkModalSub', {
      n: state.survivalWave - 1,
    });
    document.getElementById('perk-grid').innerHTML = state.pendingPerkChoices
      .map((pid) => {
        const meta = SURVIVAL_PERKS.find((p) => p.id === pid);
        const curStacks = engine.getPerkStacks(pid);
        return `
          <button class="perk-card" data-perk="${pid}">
            <div class="perk-icon">${meta?.icon || '🌟'}</div>
            <div class="perk-name">${t(`perks.${pid}.name`)}${curStacks > 0 ? ` Lv.${curStacks + 1}` : ''}</div>
            <div class="perk-desc">${t(`perks.${pid}.desc`)}</div>
          </button>
        `;
      })
      .join('');
  } else {
    perkModal.classList.add('hidden');
  }

  if (state.turnStage === 'rps') {
    rpsPanel.classList.remove('hidden');
    const rpsHint = document.getElementById('rps-hint');
    const rpsBtns = document.querySelectorAll('.rps-btn');
    const rpsActor =
      state.mode === 'online'
        ? state.localSide
        : state.mode === 'local' || state.mode === 'local4'
        ? state.localRpsTurn
        : 'player';
    const bannedForActor = state.bannedHands?.[rpsActor] || null;
    const banPrefix = bannedForActor
      ? `${t('rpsHintBanned', { hand: t(`hands.${bannedForActor}.name`) })} · `
      : '';

    if (state.mode === 'ffa4' && state.player.eliminated) {
      rpsHint.textContent = t('rpsHintSpectate');
      rpsBtns.forEach((b) => (b.disabled = true));
    } else if (state.mode === 'local' || state.mode === 'local4') {
      const curMeta = FACTION_META[state.localRpsTurn] || FACTION_META.player;
      rpsHint.textContent =
        banPrefix +
        (state.mode === 'local4'
          ? t('rpsHintLocalSide', { side: `${curMeta.emoji} ${sideName(state.localRpsTurn)}` })
          : state.localRpsTurn === 'player'
          ? t('rpsHintLocalP1')
          : t('rpsHintLocalP2'));
      rpsBtns.forEach((b) => (b.disabled = b.dataset.hand === bannedForActor));
    } else if (state.mode === 'online') {
      if (state[state.localSide]?.eliminated) {
        rpsHint.textContent = t('rpsHintSpectate');
        rpsBtns.forEach((b) => (b.disabled = true));
      } else {
        const isHostOnline = mp?.role === 'host';
        const myPick = isHostOnline
          ? Boolean(hostRpsState.round === state.round && hostRpsState.commits[state.localSide])
          : Boolean(state.pendingHands[state.localSide] || guestCommittedSides.has(state.localSide));
        const otherHumans = (state.humanSides || []).filter(
          (id) => id !== state.localSide && !state[id]?.eliminated
        );
        const oppPick = otherHumans.some((id) =>
          isHostOnline
            ? Boolean(hostRpsState.round === state.round && hostRpsState.commits[id])
            : Boolean(state.pendingHands[id] || guestCommittedSides.has(id))
        );
        if (myPick) {
          rpsHint.textContent = t('rpsHintOnlineWait');
          rpsBtns.forEach((b) => (b.disabled = true));
        } else {
          rpsHint.textContent = banPrefix + (oppPick ? t('rpsHintOnlineOpponentReady') : t('rpsHint'));
          rpsBtns.forEach((b) => (b.disabled = b.dataset.hand === bannedForActor));
        }
      }
    } else {
      rpsHint.textContent = banPrefix + t('rpsHint');
      rpsBtns.forEach((b) => (b.disabled = b.dataset.hand === bannedForActor));
    }
  } else if (state.turnStage === 'command') {
    const canLocalAct =
      state.mode === 'local' ||
      state.mode === 'local4' ||
      ((state.mode === 'ai' || state.mode === 'ffa4' || state.mode === 'survival') &&
        state.activeSide === 'player') ||
      (state.mode === 'online' && state.activeSide === state.localSide);

    if (!canLocalAct) {
      waitingPanel.classList.remove('hidden');
      document.getElementById('waiting-text').textContent = t('waitingRemote');
      return;
    }

    const activeObj = state[state.activeSide];
    const activeLabel = sideName(state.activeSide);

    if (activeObj.phase < 3) {
      foundationPanel.classList.remove('hidden');
      const btn = document.getElementById('btn-foundation');
      const hint = document.getElementById('foundation-hint');
      if (activeObj.phase === 1) {
        const nextIdx = activeObj.chars.indexOf('unbuilt');
        hint.textContent = t('foundationHint1', { side: activeLabel });
        btn.textContent = t('foundationBtn1', { char: CORE_CHARS[nextIdx], cur: nextIdx + 1 });
      } else {
        const nextIdx = activeObj.flags.indexOf('unbuilt');
        hint.textContent = t('foundationHint2', { side: activeLabel });
        btn.textContent = t('foundationBtn2', { cur: nextIdx + 1, max: MAX_FLAGS });
      }
    } else {
      warPanel.classList.remove('hidden');
      renderWarPanel(state, rules, state.activeSide);
    }
  } else if (state.turnStage === 'animating') {
    waitingPanel.classList.remove('hidden');
    document.getElementById('waiting-text').textContent =
      (state.mode === 'ai' || state.mode === 'ffa4' || state.mode === 'survival' || state.mode === 'online') &&
      engine.isAiControlled(state.activeSide)
        ? t('waitingAi')
        : t('waitingAnim');
  } else if (state.turnStage === 'gameover') {
    gameoverPanel.classList.remove('hidden');
    const isGuestOnline = state.mode === 'online' && mp.role === 'guest';
    document.getElementById('btn-restart-classic').classList.toggle('hidden', isGuestOnline);
    document.getElementById('btn-restart-lategame').classList.toggle('hidden', isGuestOnline);
    document.getElementById('gameover-title').textContent = isSurvival
      ? t('survivalDefeatTitle', { wave: state.survivalWave, best: state.bestWave })
      : isBrawl
      ? t('gameoverWinSide', { side: sideName(state.winner) })
      : state.winner === 'player'
      ? t('gameoverWinBlue')
      : t('gameoverWinRed');
  }
}

function renderWarPanel(state, rules, sideId) {
  const s = state[sideId];
  document.getElementById('tab-btn-build').textContent = t('buildHeader', {
    used: s.buildings.length,
    max: MAX_BUILDING_SLOTS,
  });
  document.getElementById('tab-btn-tactics').textContent = t('tabTactics');
  document.getElementById('tab-btn-build').classList.toggle('active', activeBuildTab === 'build');
  document.getElementById('tab-btn-tactics').classList.toggle('active', activeBuildTab === 'tactics');
  document.getElementById('build-tab-pane').classList.toggle('hidden', activeBuildTab !== 'build');
  document.getElementById('tactics-tab-pane').classList.toggle('hidden', activeBuildTab !== 'tactics');

  document.getElementById('dock-energy').textContent = t('energyAvail', { n: s.energy });

  const upBtn = document.getElementById('btn-upgrade-mode');
  upBtn.classList.toggle('active', interactMode === 'upgrade');
  upBtn.textContent = interactMode === 'upgrade' ? t('upgradeModeActive') : t('upgradeModeBtn');

  const demoBtn = document.getElementById('btn-demolish-mode');
  demoBtn.classList.toggle('active', interactMode === 'demolish');
  demoBtn.textContent = interactMode === 'demolish' ? t('demolishModeActive') : t('demolishModeBtn');

  const buildGrid = document.getElementById('build-grid');
  buildGrid.innerHTML = BUILDING_ORDER.map((type) => {
    const def = BUILDINGS[type];
    const check = engine.canBuild(sideId, type);
    const owned = engine.countBuildings(s, type);
    const cost = engine.getDynamicBuildCost(sideId, type);
    const upTarget = engine.getNextUpgradeTarget(sideId, type);
    const nextLv = upTarget ? (upTarget.level || 1) + 1 : 2;
    const upCost = getUpgradeCost(type, s.doctrine, nextLv);
    const canUp = engine.canUpgradeType(sideId, type);
    const refund = getSellRefund(type, 1, s.doctrine);
    const shortName = t(`buildings.${type}.short`);
    const fullDesc = t(`buildings.${type}.desc`);
    const cardDesc = t(`buildings.${type}.cardDesc`);
    const reasonText = check.ok ? cardDesc : t(check.reasonKey, check.reasonParams);
    const upChip = upTarget
      ? `<button class="upgrade-chip ${nextLv >= 3 ? 'lv3' : ''}" data-upgrade="${type}" ${canUp ? '' : 'disabled'} title="${t(
          'upgradeBtnTitle',
          { lv: nextLv, cost: upCost }
        )}">⬆L${nextLv} ${upCost}⚡</button>`
      : '';
    const sellBtn =
      owned > 0
        ? `<button class="sell-chip" data-sell="${type}" title="${t('sellBtnTitle', { refund })}">🔨+${refund}⚡</button>`
        : '';
    const actionBar =
      upChip || sellBtn
        ? `<div class="build-card-actions">${upChip}${sellBtn}</div>`
        : '';
    return `
      <div class="build-card-wrap">
        <button class="build-card" data-build="${type}" ${check.ok ? '' : 'disabled'} title="${check.ok ? `${fullDesc} (${owned}/${def.maxPerBase})` : reasonText}">
          <div class="build-top">
            <span class="build-name">${def.icon}${shortName}<span class="build-count">${owned > 0 ? `×${owned}` : ''}</span></span>
            <span class="build-cost">${cost}⚡</span>
          </div>
          <div class="build-desc">${reasonText}</div>
        </button>
        ${actionBar}
      </div>
    `;
  }).join('');

  // Tab 2: Covert Traps as spacious cards
  const trapWrap = document.getElementById('trap-buttons');
  trapWrap.innerHTML = TRAP_ORDER.map((trapId) => {
    const tr = TRAPS[trapId];
    const ok = engine.canDeployTrap(sideId, trapId);
    const armed =
      trapId === 'decoyNuke'
        ? engine.countBuildings(s, 'decoyNuke') > 0
        : s.traps.includes(trapId);
    return `
      <button class="tactic-card trap" data-trap="${trapId}" ${ok ? '' : 'disabled'} title="${t(`traps.${trapId}.desc`)}">
        <div class="tactic-top">
          <span>${tr.icon} ${t(`traps.${trapId}.short`)}${armed ? ' ✓' : ''}</span>
          <span class="build-cost">${tr.cost}⚡</span>
        </div>
        <div class="tactic-desc">${t(`traps.${trapId}.desc`)}</div>
      </button>
    `;
  }).join('');

  // Tab 2: Tactical Energy Boosts as spacious cards
  const sinkWrap = document.getElementById('sink-buttons');
  sinkWrap.innerHTML = ENERGY_SINK_ORDER.map((sinkId) => {
    const sk = ENERGY_SINKS[sinkId];
    const used = state.turnSinkCounts?.[sinkId] || 0;
    const cost = getEnergySinkCost(sinkId, used);
    const ok = engine.canUseEnergySink(sideId, sinkId);
    return `
      <button class="tactic-card" data-sink="${sinkId}" ${ok ? '' : 'disabled'} title="${t(`sinks.${sinkId}.desc`)}">
        <div class="tactic-top">
          <span>${sk.icon} ${t(`sinks.${sinkId}.short`)}</span>
          <span class="build-cost">${cost}⚡</span>
        </div>
        <div class="tactic-desc">${t(`sinks.${sinkId}.desc`)}</div>
      </button>
    `;
  }).join('');

  // Tab 2: Hand Ban strip (10⚡ · 4-round CD)
  const canBan = engine.canUseHandBan(sideId);
  document.getElementById('ban-row-label').textContent =
    s.banCooldown > 0 ? t('banCdLabel', { n: s.banCooldown }) : t('banRowLabel');
  document.querySelectorAll('[data-ban-hand]').forEach((btn) => {
    btn.disabled = !canBan;
  });

  // 4-8P Full-Width Attack Target Selector Bar
  const targetRow = document.getElementById('target-selector-row');
  const enemies = engine.getEnemySides(sideId);
  const showTargetPicker = state.playerCount >= 4 && enemies.length > 0;
  targetRow.classList.toggle('hidden', !showTargetPicker);
  if (showTargetPicker) {
    const curTarget = engine.resolveTargetId(sideId);
    document.getElementById('target-chips').innerHTML = enemies
      .map((eid) => {
        const meta = FACTION_META[eid];
        const es = state[eid];
        const aliveFlags = es.flags.filter((f) => f === 'alive').length;
        const active = eid === curTarget ? 'active' : '';
        const truceBadge = engine.hasTruce(sideId, eid) ? ` ${t('truceTag')}` : '';
        const bountyBadge = `${es.bountyTurns > 0 ? ` ${t('bountyTag')}` : ''}${
          engine.hasJointBounty(eid) ? ` ${t('jointBountyTag')}` : ''
        }`;
        return `<button class="target-chip ${active}" data-target-side="${eid}">${meta.emoji} ${sideName(eid)} (🛡️${es.shields} 🚩${aliveFlags})${truceBadge}${bountyBadge}</button>`;
      })
      .join('');
  }

  const fire = engine.getFirepowerSummary(sideId);
  const fireBtn = document.getElementById('btn-order-fire');
  fireBtn.disabled = !fire.canFire;
  document.getElementById('fire-preview').textContent = fire.canFire
    ? t('orderFirePreview', {
        cannons: fire.cannons,
        troops: fire.barracks,
        jets: fire.airfields,
        emp: fire.emps ? ` +${fire.emps}EMP` : '',
        dmg: fire.rawDamage,
      })
    : t('orderFireNeed');

  const genBonus = engine.sumBuildingPower(s, 'shieldGen', 2, 4, 6);
  const fortressFlat = s.doctrine === 'fortress' ? 2 : 0;
  const perkShield = sideId === 'player' ? engine.getPerkStacks('shieldOverhaul') * 4 : 0;
  const shieldGain = 3 + genBonus + fortressFlat + perkShield + state.turnRepairBonus;
  const brokenFlags = s.flags.filter((f) => f === 'destroyed').length;
  document.getElementById('shield-preview').textContent = t('orderShieldPreview', {
    n: shieldGain,
    repair: rules.allowMidBattleRepair && brokenFlags > 0 ? t('orderShieldRepairSuffix') : '',
  });

  const stealthCount = engine.countBuildings(s, 'stealth');
  const stealthBtn = document.getElementById('btn-order-stealth');
  stealthBtn.disabled = stealthCount === 0;
  document.getElementById('stealth-preview').textContent =
    stealthCount > 0 ? t('orderStealthPreview', { n: stealthCount }) : t('orderStealthNeed');
  document.getElementById('stealth-target-row').classList.toggle('hidden', stealthCount === 0);

  const maxNuke = getNukeMaxCharge(s.doctrine);
  const hasNuke = engine.countBuildings(s, 'nuke') > 0;
  const nukeBtn = document.getElementById('btn-order-nuke');
  nukeBtn.disabled = !hasNuke || s.nukeCharge < maxNuke;
  document.getElementById('nuke-preview').textContent = !hasNuke
    ? t('orderNukeNeed')
    : s.nukeCharge >= maxNuke
    ? t('orderNukeReady')
    : t('orderNukeCharge', { n: s.nukeCharge, max: maxNuke });

  const maxIon = getIonMaxCharge(s.doctrine);
  const hasIon = engine.countBuildings(s, 'ionCannon') > 0;
  const ionBtn = document.getElementById('btn-order-ion');
  ionBtn.disabled = !hasIon || s.ionCharge < maxIon;
  document.getElementById('ion-preview').textContent = !hasIon
    ? t('orderIonNeed')
    : s.ionCharge >= maxIon
    ? t('orderIonReady')
    : t('orderIonCharge', { n: s.ionCharge, max: maxIon });

  const thornsBtn = document.getElementById('btn-upgrade-thorns');
  const thornsMaxed = s.thorns >= MAX_THORNS;
  thornsBtn.disabled = s.energy < THORNS_COST || thornsMaxed;
  document.getElementById('order-thorns-desc').textContent = thornsMaxed
    ? t('orderThornsMax', { max: MAX_THORNS })
    : t('orderThornsDesc', { cur: s.thorns, max: MAX_THORNS });

  const mobilizeGain = 5 + Math.ceil(engine.getPassiveIncome(s) * 0.5);
  document.getElementById('order-save-desc').textContent = t('orderSaveDesc', { gained: mobilizeGain });

  // Fortress Doctrine exclusive Iron Curtain order (16⚡ + 4-round cooldown)
  const curtainBtn = document.getElementById('btn-order-curtain');
  const isFortress = s.doctrine === 'fortress';
  curtainBtn.classList.toggle('hidden', !isFortress);
  if (isFortress) {
    const onCd = s.ironCurtainCooldown > 0 && !s.ironCurtain;
    curtainBtn.disabled = s.energy < IRON_CURTAIN_COST || s.ironCurtain || onCd;
    document.getElementById('order-curtain-desc').textContent = onCd
      ? t('orderIronCurtainCd', { n: s.ironCurtainCooldown })
      : t('orderIronCurtainDesc');
  }
}

function syncRuleCheckboxes() {
  document.getElementById('rule-unlimited-shields').checked = engine.rules.unlimitedShields;
  document.getElementById('rule-mid-repair').checked = engine.rules.allowMidBattleRepair;
  document.getElementById('rule-hand-bonus').checked = engine.rules.handBonus;
  document.getElementById('rule-superweapons').checked = engine.rules.superWeapons;
  document.getElementById('rule-events').checked = engine.rules.battlefieldEvents;
}

function syncSoundIcons() {
  const icon = soundFX.enabled ? '🔊' : '🔇';
  document.getElementById('btn-sound').textContent = icon;
  document.getElementById('menu-btn-sound').textContent = icon;
}

// Initial render
renderStaticText();
onLangChange(() => {
  renderStaticText();
  if (!inMenu) renderHUD(engine.state, engine.rules);
});

// Wire BOTH Language Dropdowns (Menu + In-Game)
function bindLangDropdown(btnId, dropId) {
  const btn = document.getElementById(btnId);
  const drop = document.getElementById(dropId);

  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    soundFX.playClick();
    const isOpen = !drop.classList.contains('hidden');
    drop.classList.toggle('hidden', isOpen);
    btn.setAttribute('aria-expanded', String(!isOpen));
  });

  drop.addEventListener('click', (e) => {
    const opt = e.target.closest('[data-lang]');
    if (!opt) return;
    soundFX.playClick();
    setLang(opt.dataset.lang);
    drop.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
  });
}
bindLangDropdown('btn-lang', 'lang-dropdown');
bindLangDropdown('menu-btn-lang', 'menu-lang-dropdown');

document.addEventListener('click', () => {
  ['lang-dropdown', 'menu-lang-dropdown'].forEach((id) => {
    document.getElementById(id).classList.add('hidden');
  });
  document.getElementById('btn-lang').setAttribute('aria-expanded', 'false');
  document.getElementById('menu-btn-lang').setAttribute('aria-expanded', 'false');
});

// Main Menu Interactions (Progressive Disclosure: Home -> Context-Aware Mode Setup -> Battle!)
function updateSetupViewHeader() {
  const titleKey =
    selectedSetupMode === 'ffa4'
      ? 'menuModeFfa4Title'
      : selectedSetupMode === 'survival'
      ? 'menuModeSurvTitle'
      : 'menuModeAiTitle';
  document.getElementById('setup-mode-title').textContent = t(titleKey);

  const bestEl = document.getElementById('setup-best-wave');
  const best = engine.state?.bestWave || 0;
  bestEl.classList.toggle('hidden', selectedSetupMode !== 'survival' || best <= 0);
  if (best > 0) bestEl.textContent = t('setupBestWave', { n: best });
}

function openModeSetup(mode) {
  selectedSetupMode = mode;
  document.getElementById('menu-home-view').classList.add('hidden');
  document.getElementById('menu-mp-view').classList.add('hidden');
  document.getElementById('menu-setup-view').classList.remove('hidden');

  // Show ONLY options that actually apply to the chosen mode!
  document.getElementById('setup-row-brawl-count').classList.toggle('hidden', mode !== 'ffa4');
  document.getElementById('setup-row-start-mode').classList.toggle('hidden', mode === 'survival');
  document.getElementById('setup-row-ai-diff').classList.remove('hidden');
  document.getElementById('setup-row-doctrine').classList.remove('hidden');

  updateSetupViewHeader();
}

document.querySelectorAll('[data-start-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    soundFX.playClick();
    preferredStartMode = btn.dataset.startMode;
    document.querySelectorAll('[data-start-mode]').forEach((b) =>
      b.classList.toggle('active', b.dataset.startMode === preferredStartMode)
    );
    syncLobbyFromHost();
  });
});

document.querySelectorAll('[data-ai-diff]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    preferredAiDiff = btn.dataset.aiDiff;
    document.querySelectorAll('[data-ai-diff]').forEach((b) =>
      b.classList.toggle('active', b.dataset.aiDiff === preferredAiDiff)
    );
  });
});

document.querySelectorAll('[data-doctrine]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    preferredDoctrine = btn.dataset.doctrine;
    document.querySelectorAll('[data-doctrine]').forEach((b) =>
      b.classList.toggle('active', b.dataset.doctrine === preferredDoctrine)
    );
    const desc = t(`doctrines.${preferredDoctrine}.desc`);
    document.getElementById('menu-doctrine-desc').textContent = desc;
    document.getElementById('lobby-my-doc-desc').textContent = desc;
    if (lobbyState.open && lobbyState.mySide && lobbyState.seats[lobbyState.mySide]) {
      lobbyState.seats[lobbyState.mySide].doctrine = preferredDoctrine;
      if (lobbyState.role === 'host') {
        syncLobbyFromHost();
      } else {
        syncLobbyFromGuest();
      }
      renderRoomLobby();
    }
  });
});

// Host Room Size Selector inside 2-8P Online Lobby (preserves connected friends, auto-fills empty seats with AI!)
document.querySelectorAll('[data-lobby-size]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled || !lobbyState.open || lobbyState.role !== 'host') return;
    soundFX.playClick();
    const nextCount = Number(btn.dataset.lobbySize) || 2;
    const oldIds = getSideIdsForCount(lobbyState.playerCount);
    const newIds = getSideIdsForCount(nextCount);
    oldIds.forEach((id) => {
      if (!newIds.includes(id)) {
        if (lobbyState.seats[id]?.kind === 'guest') {
          mp.closeSeat(id);
        }
        delete lobbyState.seats[id];
      }
    });
    newIds.forEach((id, idx) => {
      if (!lobbyState.seats[id]) {
        lobbyState.seats[id] = {
          kind: 'bot',
          doctrine: DOCTRINE_ORDER[(idx + 1) % DOCTRINE_ORDER.length],
          ready: true,
        };
      }
    });
    lobbyState.playerCount = nextCount;
    syncLobbyFromHost();
    renderRoomLobby();
  });
});

document.querySelectorAll('[data-brawl-count]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    preferredBrawlCount = Number(btn.dataset.brawlCount) || 4;
    document.querySelectorAll('[data-brawl-count]').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.brawlCount) === preferredBrawlCount)
    );
  });
});

document.getElementById('btn-start-ai').addEventListener('click', () => {
  soundFX.playClick();
  openModeSetup('ai');
});

document.getElementById('btn-start-ffa4').addEventListener('click', () => {
  soundFX.playClick();
  openModeSetup('ffa4');
});

document.getElementById('btn-start-survival').addEventListener('click', () => {
  soundFX.playClick();
  openModeSetup('survival');
});

document.getElementById('btn-setup-back').addEventListener('click', () => {
  soundFX.playClick();
  document.getElementById('menu-setup-view').classList.add('hidden');
  document.getElementById('menu-home-view').classList.remove('hidden');
});

document.getElementById('btn-setup-launch').addEventListener('click', () => {
  soundFX.playClick();
  enterGame({
    mode: selectedSetupMode,
    playerCount: selectedSetupMode === 'ffa4' ? preferredBrawlCount : 2,
    aiDifficulty: preferredAiDiff,
    playerDoctrine: preferredDoctrine,
    lateGame: selectedSetupMode === 'survival' ? false : preferredStartMode === 'late',
  });
});

document.getElementById('btn-open-multiplayer').addEventListener('click', () => {
  soundFX.playClick();
  document.getElementById('menu-home-view').classList.add('hidden');
  document.getElementById('menu-setup-view').classList.add('hidden');
  document.getElementById('menu-lobby-view').classList.add('hidden');
  document.getElementById('menu-mp-view').classList.remove('hidden');
});

document.getElementById('btn-mp-back').addEventListener('click', () => {
  soundFX.playClick();
  mp.disconnect();
  lobbyState.open = false;
  document.getElementById('mp-error-text').classList.add('hidden');
  document.getElementById('menu-mp-view').classList.add('hidden');
  document.getElementById('menu-home-view').classList.remove('hidden');
});

// Multiplayer Entry Tabs (Online P2P | Local Match)
document.querySelectorAll('[data-mp-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    activeMpTab = btn.dataset.mpTab;
    document.querySelectorAll('[data-mp-tab]').forEach((b) =>
      b.classList.toggle('active', b.dataset.mpTab === activeMpTab)
    );
    document.getElementById('mp-pane-online').classList.toggle('hidden', activeMpTab !== 'online');
    document.getElementById('mp-pane-local').classList.toggle('hidden', activeMpTab !== 'local');
  });
});

document.querySelectorAll('[data-local-count]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    preferredLocalCount = Number(btn.dataset.localCount) || 2;
    document.querySelectorAll('[data-local-count]').forEach((b) =>
      b.classList.toggle('active', Number(b.dataset.localCount) === preferredLocalCount)
    );
  });
});

document.getElementById('btn-mp-local-launch').addEventListener('click', () => {
  soundFX.playClick();
  enterGame({
    mode: preferredLocalCount >= 4 ? 'local4' : 'local',
    playerCount: preferredLocalCount,
    lateGame: preferredStartMode === 'late',
  });
});

// Open Live Online Game Room Lobby as Host
document.getElementById('btn-mp-create').addEventListener('click', () => {
  soundFX.playClick();
  document.getElementById('mp-error-text').classList.add('hidden');
  openRoomLobby('host', '…');
  mp.createRoom();
});

// Join Existing Online Game Room Lobby as Guest (supports PW-1122, 1122, or full pasted URL + Enter key!)
function submitJoinRoom() {
  soundFX.playClick();
  const raw = document.getElementById('mp-join-input').value.trim();
  const code = normalizeRoomCode(raw);
  if (!code) return;
  document.getElementById('mp-error-text').classList.add('hidden');
  openRoomLobby('guest', code);
  mp.joinRoom(code);
}
document.getElementById('btn-mp-join').addEventListener('click', submitJoinRoom);
document.getElementById('mp-join-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitJoinRoom();
});

document.getElementById('btn-lobby-copy').addEventListener('click', async () => {
  if (!lastInviteUrl) return;
  try {
    await navigator.clipboard.writeText(lastInviteUrl);
    const btn = document.getElementById('btn-lobby-copy');
    btn.textContent = t('mpCopied');
    setTimeout(() => (btn.textContent = t('mpCopyLink')), 1500);
  } catch {
    // ignore clipboard fallback
  }
});

document.getElementById('btn-lobby-leave').addEventListener('click', () => {
  soundFX.playClick();
  mp.disconnect();
  lobbyState.open = false;
  document.querySelector('.menu-card').classList.remove('lobby-wide');
  document.getElementById('menu-lobby-view').classList.add('hidden');
  document.getElementById('menu-mp-view').classList.remove('hidden');
});

document.getElementById('btn-lobby-action').addEventListener('click', () => {
  if (!lobbyState.open) return;
  soundFX.playClick();
  if (lobbyState.role === 'host') {
    const sideIds = getSideIdsForCount(lobbyState.playerCount);
    const guestSeats = sideIds
      .map((id) => lobbyState.seats[id])
      .filter((s) => s && s.kind === 'guest');
    if (guestSeats.length === 0 || !guestSeats.every((s) => s.ready)) return;

    const lateGame = preferredStartMode === 'late';
    const humanSides = sideIds.filter(
      (id) => lobbyState.seats[id]?.kind === 'host' || lobbyState.seats[id]?.kind === 'guest'
    );
    const sideDoctrines = {};
    sideIds.forEach((id) => {
      sideDoctrines[id] = lobbyState.seats[id]?.doctrine || 'fortress';
    });

    lobbyState.open = false;
    document.querySelector('.menu-card').classList.remove('lobby-wide');
    enterGame({
      mode: 'online',
      playerCount: lobbyState.playerCount,
      humanSides,
      sideDoctrines,
      aiDifficulty: preferredAiDiff,
      lateGame,
      localSide: 'player',
      playerDoctrine: sideDoctrines.player,
      aiDoctrine: sideDoctrines.ai,
    });

    sendLobbyStartToGuests();
  } else {
    if (!lobbyState.connectedToHost || !lobbyState.mySide || !lobbyState.seats[lobbyState.mySide]) return;
    lobbyState.seats[lobbyState.mySide].ready = !lobbyState.seats[lobbyState.mySide].ready;
    syncLobbyFromGuest();
    renderRoomLobby();
  }
});

// Auto-join into Live Room Lobby if opened with ?room=PW-XXXX invite link
const urlRoom = new URLSearchParams(window.location.search).get('room');
if (urlRoom) {
  const cleanCode = normalizeRoomCode(urlRoom);
  if (cleanCode) {
    openRoomLobby('guest', cleanCode);
    mp.joinRoom(cleanCode);
  }
}

// In-Game Actions (routed cleanly through Host-Authoritative dispatchAction in online mode!)
function currentActorSide() {
  return engine.state.activeSide;
}

document.querySelectorAll('.rps-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    dispatchAction('rps_pick', { hand: btn.dataset.hand });
  });
});

document.getElementById('btn-foundation').addEventListener('click', () => {
  dispatchAction('foundation');
});

function toggle3DInteractMode(mode) {
  soundFX.playClick();
  interactMode = interactMode === mode ? null : mode;
  const side = currentActorSide();
  if (interactMode === 'demolish') {
    scene3D.setInteractMode(side, (_clickedSide, slot) => {
      dispatchAction('sell_slot', { slot });
    });
  } else if (interactMode === 'upgrade') {
    scene3D.setInteractMode(side, (_clickedSide, slot) => {
      dispatchAction('upgrade_slot', { slot });
    });
  } else {
    scene3D.setInteractMode(null, null);
  }
  renderHUD(engine.state, engine.rules);
}

document.getElementById('btn-demolish-mode').addEventListener('click', () => toggle3DInteractMode('demolish'));
document.getElementById('btn-upgrade-mode').addEventListener('click', () => toggle3DInteractMode('upgrade'));

document.querySelectorAll('[data-build-tab]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    activeBuildTab = btn.dataset.buildTab;
    renderHUD(engine.state, engine.rules);
  });
});

document.getElementById('btn-toggle-log').addEventListener('click', () => {
  soundFX.playClick();
  const logEl = document.getElementById('combat-log');
  const collapsed = logEl.classList.toggle('collapsed');
  document.getElementById('btn-toggle-log').textContent = collapsed ? '+' : '−';
});

document.getElementById('build-grid').addEventListener('click', (e) => {
  const upChip = e.target.closest('[data-upgrade]');
  if (upChip && !upChip.disabled) {
    e.stopPropagation();
    dispatchAction('upgrade', { buildingType: upChip.dataset.upgrade });
    return;
  }
  const sellChip = e.target.closest('[data-sell]');
  if (sellChip) {
    e.stopPropagation();
    dispatchAction('sell', { buildingType: sellChip.dataset.sell });
    return;
  }
  const card = e.target.closest('[data-build]');
  if (!card || card.disabled) return;
  dispatchAction('build', { buildingType: card.dataset.build });
});

document.getElementById('trap-buttons').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-trap]');
  if (!btn || btn.disabled) return;
  dispatchAction('trap', { trapId: btn.dataset.trap });
});

document.getElementById('sink-buttons').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-sink]');
  if (!btn || btn.disabled) return;
  dispatchAction('energy_sink', { sinkId: btn.dataset.sink });
});

document.getElementById('target-chips').addEventListener('click', (e) => {
  const chip = e.target.closest('[data-target-side]');
  if (!chip) return;
  soundFX.playClick();
  engine.setSelectedTarget(chip.dataset.targetSide);
});

document.getElementById('roster-list').addEventListener('click', (e) => {
  const row = e.target.closest('[data-roster-side]');
  if (!row) return;
  const rid = row.dataset.rosterSide;
  soundFX.playClick();
  scene3D.setCameraPreset(rid);
  if (engine.state.turnStage === 'command') {
    engine.setSelectedTarget(rid);
  }
});

function getLocalViewerSide() {
  const st = engine.state;
  if (st.mode === 'online') return st.localSide;
  if (st.mode === 'local' || st.mode === 'local4') {
    return st.turnStage === 'rps' ? st.localRpsTurn : st.activeSide;
  }
  return 'player';
}

// Strict Timing Rule: Answering incoming proposals is allowed ANYTIME while alive;
// initiating proactive diplomacy OR dispatching spies strictly requires YOUR OWN Command turn!
function canInitiateDiplomacyNow(viewer) {
  const st = engine.state;
  if (!st || st.winner || st[viewer]?.eliminated) return false;
  return st.turnStage === 'command' && st.activeSide === viewer;
}

function buildSecretsHtml(sideObj) {
  const exposed = [];
  (sideObj.traps || []).forEach((trId) => {
    const tr = TRAPS[trId];
    if (tr) exposed.push(`${tr.icon} ${t(`traps.${trId}.short`)}`);
  });
  const decoyCnt = engine.countBuildings(sideObj, 'decoyNuke');
  if (decoyCnt > 0) exposed.push(`🎭 ${t('traps.decoyNuke.short')}×${decoyCnt}`);
  if (exposed.length === 0) {
    return `<div class="intel-locked-note">${t('intelSecretsNone')}</div>`;
  }
  return `<div class="intel-stats-row"><span class="intel-stat nuke">${t('intelSecretExposed')} ${exposed.join(' · ')}</span></div>`;
}

function renderIntelModal() {
  const state = engine.state;
  const viewer = getLocalViewerSide();
  const isBrawl = state.playerCount >= 4;
  const canAct = canInitiateDiplomacyNow(viewer);

  document.getElementById('btn-intel-to-diplo').classList.toggle('hidden', !isBrawl);
  document.getElementById('intel-timing-banner').classList.toggle('hidden', canAct || state[viewer]?.eliminated);

  const grid = document.getElementById('intel-grid');
  const ordered = [...state.sideIds].sort((a, b) => {
    if (a === viewer) return -1;
    if (b === viewer) return 1;
    return Number(state[a].eliminated) - Number(state[b].eliminated);
  });

  grid.innerHTML = ordered
    .map((id) => {
      const s = state[id];
      const meta = FACTION_META[id];
      const docMeta = DOCTRINES[s.doctrine] || DOCTRINES.fortress;
      const isSelf = id === viewer;
      const intelLv = isSelf ? 2 : engine.getIntelLevel(viewer, id);
      const pct = intelLv >= 2 ? 100 : intelLv === 1 ? 50 : 0;
      const aliveFlags = s.flags.filter((f) => f === 'alive').length;
      const fire = engine.getFirepowerSummary(id);
      const income = engine.getPassiveIncome(s);
      const maxNuke = getNukeMaxCharge(s.doctrine);
      const maxIon = getIonMaxCharge(s.doctrine);
      const hasNuke = engine.countBuildings(s, 'nuke') > 0;
      const hasDecoy = engine.countBuildings(s, 'decoyNuke') > 0;
      const hasIon = engine.countBuildings(s, 'ionCannon') > 0;

      const glyphsHtml = s.chars
        .map((st, i) => `<span class="glyph-chip ${st} ${meta.badge}">${CORE_CHARS[i]}</span>`)
        .join('');

      let bldgsHtml = '';
      if (intelLv >= 1) {
        const counts = {};
        const lv2 = {};
        const lv3 = {};
        s.buildings.forEach((b) => {
          // Only Lv.2 (100% infiltration) exposes decoyNuke! At Lv.1 it stays disguised as nuke.
          const displayType = b.type === 'decoyNuke' && intelLv < 2 ? 'nuke' : b.type;
          counts[displayType] = (counts[displayType] || 0) + 1;
          if ((b.level || 1) === 2) lv2[displayType] = (lv2[displayType] || 0) + 1;
          if ((b.level || 1) >= 3) lv3[displayType] = (lv3[displayType] || 0) + 1;
        });

        const chips = Object.entries(counts).map(([type, cnt]) => {
          if (type === 'decoyNuke') {
            return `<span class="intel-bldg-chip super">🎭 ${t('traps.decoyNuke.short')}×${cnt}</span>`;
          }
          const def = BUILDINGS[type];
          const star = `${lv2[type] ? ` ★${lv2[type]}` : ''}${lv3[type] ? ` ★★${lv3[type]}` : ''}`;
          const isSuper = def.category === 'super' || type === 'abm';
          return `<span class="intel-bldg-chip ${isSuper ? 'super' : ''}">${def.icon} ${t(`buildings.${type}.short`)}×${cnt}${star}</span>`;
        });
        if (intelLv === 1 && (s.traps || []).length > 0) {
          chips.push(`<span class="intel-bldg-chip">🃏 ?×${s.traps.length}</span>`);
        }
        bldgsHtml = `<div class="intel-buildings">${
          chips.length > 0 ? chips.join('') : `<span class="intel-bldg-chip">${t('intelNoBldgs')}</span>`
        }</div>`;
      } else {
        bldgsHtml = `<div class="intel-locked-note">${t('intelBldgCountOnly', { n: s.buildings.length })} · ${t('intelLockedLv1')}</div>`;
      }

      const secretsHtml = isSelf
        ? ''
        : intelLv >= 2
        ? buildSecretsHtml(s)
        : `<div class="intel-locked-note">${t('intelLockedLv2')}</div>`;

      const nukeStat =
        intelLv >= 1
          ? hasNuke
            ? `<span class="intel-stat nuke">☢️ ${s.nukeCharge}/${maxNuke}</span>`
            : intelLv < 2 && hasDecoy
            ? `<span class="intel-stat nuke">☢️ ${(state.round % maxNuke) + 1}/${maxNuke}</span>`
            : ''
          : '';
      const ionStat = intelLv >= 1 && hasIon ? `<span class="intel-stat ion">🛰️ ${s.ionCharge}/${maxIon}</span>` : '';

      const spyCost = engine.getSpyCost(viewer, id);
      const canSpy = canAct && engine.canDispatchSpy(viewer, id);
      const spyBtnHtml =
        !isSelf && !s.eliminated
          ? intelLv >= 2
            ? `<button class="intel-spy-btn" disabled>${t('intelSpyMax')}</button>`
            : `<button class="intel-spy-btn" data-spy-target="${id}" ${canSpy ? '' : 'disabled'}>${t('intelSpyBtn', { cost: spyCost })}</button>`
          : '';
      const jumpDiploHtml =
        !isSelf && isBrawl && !s.eliminated
          ? `<button class="intel-diplo-btn" data-jump-diplo="${id}">${t('intelToNationDiplo')}</button>`
          : '';

      return `
        <div class="intel-card ${isSelf ? 'mine' : ''} ${s.eliminated ? 'eliminated' : ''}">
          <div class="intel-card-head">
            <span class="badge ${meta.badge}">${meta.emoji} ${sideName(id)}${isSelf ? t('lobbySeatYou') : ''}</span>
            <span class="stat-pill doctrine-pill">${docMeta.icon} ${t(`doctrines.${s.doctrine}.name`)}</span>
          </div>
          ${
            !isSelf && !s.eliminated
              ? `
                <div class="intel-infil-bar">
                  <span>${t('intelInfilLabel', { pct })}</span>
                  <div class="intel-infil-track"><div class="intel-infil-fill" style="width:${pct}%"></div></div>
                </div>
              `
              : ''
          }
          <div class="glyph-row">${glyphsHtml}</div>
          <div class="intel-stats-row">
            <span class="intel-stat">🚩 ${aliveFlags}/${MAX_FLAGS}</span>
            <span class="intel-stat shield">🛡️ ${s.shields}${s.thorns > 0 ? ` 🌵×${s.thorns}` : ''}</span>
            <span class="intel-stat">⚡ ${s.energy}${intelLv >= 1 ? ` (${t('intelIncomeStat', { n: income })})` : ''}</span>
            <span class="intel-stat fire">${intelLv >= 1 ? t('intelFireStat', { n: fire.rawDamage }) : t('intelFireUnknown')}</span>
            ${nukeStat}
            ${ionStat}
            ${s.ironCurtain ? `<span class="intel-stat">${t('ironCurtainActiveBadge')}</span>` : ''}
          </div>
          ${bldgsHtml}
          ${secretsHtml}
          ${
            !s.eliminated
              ? `
                <div class="intel-card-footer">
                  ${spyBtnHtml}
                  ${jumpDiploHtml}
                  <button class="intel-focus-btn" data-intel-focus="${id}">${t('intelFocusBtn')}</button>
                </div>
              `
              : ''
          }
        </div>
      `;
    })
    .join('');
}

function renderDiplomacyModal() {
  const state = engine.state;
  const viewer = getLocalViewerSide();
  const me = state[viewer];
  const aliveCount = engine.getAliveSides().length;
  const canInitiate = canInitiateDiplomacyNow(viewer);

  document.getElementById('diplo-timing-banner').classList.toggle('hidden', canInitiate || me.eliminated);

  // 1. Pending voluntary Truce proposals (answerable ANYTIME!)
  const propsSec = document.getElementById('diplo-proposals-section');
  const propsList = document.getElementById('diplo-proposals-list');
  const relevantProps = (state.pendingProposals || []).filter(
    (p) => p.to === viewer || p.from === viewer
  );
  propsSec.classList.toggle('hidden', relevantProps.length === 0);
  propsList.innerHTML = relevantProps
    .map((p) => {
      if (p.to === viewer) {
        const fromMeta = FACTION_META[p.from];
        return `
          <div class="diplo-prop-row">
            <span>${t('diploPropIncoming', { from: `${fromMeta.emoji} ${sideName(p.from)}`, turns: p.turns })}</span>
            <div class="diplo-prop-btns">
              <button class="diplo-accept-btn" data-prop-accept="${p.id}">${t('diploAcceptBtn')}</button>
              <button class="diplo-decline-btn" data-prop-decline="${p.id}">${t('diploDeclineBtn')}</button>
            </div>
          </div>
        `;
      }
      const toMeta = FACTION_META[p.to];
      return `
        <div class="diplo-prop-row">
          <span>${t('diploPropOutgoing', { to: `${toMeta.emoji} ${sideName(p.to)}` })}</span>
        </div>
      `;
    })
    .join('');

  // 2. Left Sidebar: Nation List (Master)
  const others = state.sideIds
    .filter((id) => id !== viewer)
    .sort((a, b) => Number(state[a].eliminated) - Number(state[b].eliminated));

  if (!selectedDiploSide || !others.includes(selectedDiploSide)) {
    selectedDiploSide = others[0] || null;
  }

  document.getElementById('diplo-nation-list').innerHTML = others
    .map((id) => {
      const s = state[id];
      const meta = FACTION_META[id];
      const hasInc = (state.pendingProposals || []).some((p) => p.from === id && p.to === viewer);
      const tags = [
        hasInc ? '📨' : '',
        engine.hasTruce(viewer, id) ? '🤝' : '',
        s.bountyTurns > 0 ? '☠️' : '',
        engine.hasJointBounty(id) ? '🎯' : '',
      ]
        .filter(Boolean)
        .join('');
      return `
        <button class="diplo-nation-item ${id === selectedDiploSide ? 'active' : ''} ${s.eliminated ? 'eliminated' : ''}" data-select-nation="${id}">
          <span>${meta.emoji} ${sideName(id)}</span>
          <span>${s.eliminated ? '💀' : tags || `${engine.getRelation(id, viewer) >= 20 ? '😊' : engine.getRelation(id, viewer) <= -20 ? '😡' : '😐'}`}</span>
        </button>
      `;
    })
    .join('');

  // 3. Right Panel: Focused Single-Nation Diplomacy View + Known Intel Summary + Quick Spy!
  const detailEl = document.getElementById('diplo-detail-pane');
  const id = selectedDiploSide;
  if (!id || !state[id]) {
    detailEl.innerHTML = '';
    return;
  }

  const s = state[id];
  const meta = FACTION_META[id];
  const docMeta = DOCTRINES[s.doctrine] || DOCTRINES.fortress;
  const rel = engine.getRelation(id, viewer);
  const relCls = rel >= 20 ? 'friendly' : rel <= -20 ? 'hostile' : '';
  const relLabel =
    rel >= 20
      ? t('diploRelFriendly', { n: rel > 0 ? `+${rel}` : rel })
      : rel <= -20
      ? t('diploRelHostile', { n: rel })
      : t('diploRelNeutral', { n: rel > 0 ? `+${rel}` : rel });

  const intelLv = engine.getIntelLevel(viewer, id);
  const pct = intelLv >= 2 ? 100 : intelLv === 1 ? 50 : 0;
  const spyCost = engine.getSpyCost(viewer, id);
  const canSpy = canInitiate && engine.canDispatchSpy(viewer, id);
  const fire = engine.getFirepowerSummary(id);
  const income = engine.getPassiveIncome(s);
  const aliveFlags = s.flags.filter((f) => f === 'alive').length;

  const inTruce = engine.hasTruce(viewer, id);
  const truceTurns = engine.getTruceTurns(viewer, id);
  const isPending = engine.hasPendingProposalBetween(viewer, id);
  const hasJB = engine.hasJointBounty(id);

  let truceBtnHtml = '';
  if (inTruce) {
    truceBtnHtml = `<button class="diplo-act-btn break" data-diplo-break="${id}" ${canInitiate ? '' : 'disabled'}>${t('diploBtnBreak')}</button>`;
  } else if (isPending) {
    truceBtnHtml = `<button class="diplo-act-btn truce" disabled>${t('diploBtnPending')}</button>`;
  } else {
    const canTruce = canInitiate && engine.canFormTruce(viewer, id);
    const label =
      me.phase < 3
        ? t('diploBtnNeedPhase3')
        : aliveCount < 3
        ? t('diploBtnFinalDuel')
        : me.truceCooldown > 0
        ? t('truceBtnCd', { n: me.truceCooldown })
        : t('diploBtnPropose');
    truceBtnHtml = `<button class="diplo-act-btn truce" data-diplo-truce="${id}" ${canTruce ? '' : 'disabled'}>${label}</button>`;
  }

  const canGift = canInitiate && engine.canSendGift(viewer, id);
  const giftLabel = me.giftedThisRound ? t('diploBtnGifted') : t('diploBtnGift');
  const canBounty = canInitiate && engine.canIssueJointBounty(viewer, id);
  const bountyLabel = hasJB
    ? t('diploBtnBountyOn')
    : me.bountyCooldown > 0
    ? t('truceBtnCd', { n: me.bountyCooldown })
    : t('diploBtnBounty');

  const spyQuickBtn = !s.eliminated
    ? intelLv >= 2
      ? `<button class="intel-spy-btn" disabled>${t('intelSpyMax')}</button>`
      : `<button class="intel-spy-btn" data-spy-target="${id}" ${canSpy ? '' : 'disabled'}>${t('intelSpyBtn', { cost: spyCost })}</button>`
    : '';

  detailEl.innerHTML = `
    <div class="diplo-detail-head">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="badge ${meta.badge}">${meta.emoji} ${sideName(id)}</span>
        <span class="stat-pill doctrine-pill">${docMeta.icon} ${t(`doctrines.${s.doctrine}.name`)}</span>
        ${inTruce ? `<span class="intel-stat">${t('diploTruceLeft', { n: truceTurns })}</span>` : ''}
        ${s.bountyTurns > 0 ? `<span class="intel-stat nuke">${t('bountyTag')}</span>` : ''}
        ${hasJB ? `<span class="intel-stat nuke">${t('diploJointBountyLeft', { n: engine.getJointBountyTurns(id) })}</span>` : ''}
      </div>
      <span class="diplo-rel-pill ${relCls}">${relLabel}</span>
    </div>

    <div class="diplo-intel-summary">
      <div class="diplo-intel-head">
        <span class="diplo-intel-title">${t('intelSummaryTitle')} · ${t('intelInfilLabel', { pct })}</span>
        <div class="diplo-intel-quick-btns">
          ${spyQuickBtn}
          <button class="intel-focus-btn" data-jump-intel="1">${t('diploToIntelBtn')}</button>
        </div>
      </div>
      <div class="intel-infil-track"><div class="intel-infil-fill" style="width:${pct}%"></div></div>
      <div class="intel-stats-row">
        <span class="intel-stat">🚩 ${aliveFlags}/${MAX_FLAGS}</span>
        <span class="intel-stat shield">🛡️ ${s.shields}</span>
        <span class="intel-stat">⚡ ${s.energy}${intelLv >= 1 ? ` (${t('intelIncomeStat', { n: income })})` : ''}</span>
        <span class="intel-stat fire">${intelLv >= 1 ? t('intelFireStat', { n: fire.rawDamage }) : t('intelFireUnknown')}</span>
        <span class="intel-stat">${t('intelBldgCountOnly', { n: s.buildings.length })}</span>
      </div>
      ${intelLv >= 2 ? buildSecretsHtml(s) : `<div class="intel-locked-note">${intelLv === 0 ? t('intelLockedLv1') : t('intelLockedLv2')}</div>`}
    </div>

    ${
      !s.eliminated && !me.eliminated
        ? `
          <div class="diplo-actions-panel">
            ${truceBtnHtml}
            <button class="diplo-act-btn gift" data-diplo-gift="${id}" ${canGift ? '' : 'disabled'}>${giftLabel}</button>
            <button class="diplo-act-btn bounty" data-diplo-bounty="${id}" ${canBounty ? '' : 'disabled'}>${bountyLabel}</button>
            <button class="diplo-act-btn" data-intel-focus="${id}">${t('intelFocusBtn')}</button>
          </div>
        `
        : `<div class="intel-locked-note">${t('eliminatedBadge')}</div>`
    }
  `;
}

function openIntelModal() {
  soundFX.playClick();
  document.getElementById('diplomacy-modal').classList.add('hidden');
  renderIntelModal();
  document.getElementById('intel-modal').classList.remove('hidden');
}

function openDiplomacyModal(focusSideId = null) {
  if (engine.state.playerCount < 4) return;
  soundFX.playClick();
  if (focusSideId) selectedDiploSide = focusSideId;
  document.getElementById('intel-modal').classList.add('hidden');
  document.getElementById('diplo-toast').classList.add('hidden');
  renderDiplomacyModal();
  document.getElementById('diplomacy-modal').classList.remove('hidden');
}

document.getElementById('btn-intel').addEventListener('click', openIntelModal);
document.getElementById('btn-diplomacy').addEventListener('click', () => openDiplomacyModal());
document.getElementById('btn-intel-to-diplo').addEventListener('click', () => openDiplomacyModal());
document.getElementById('btn-diplo-to-intel').addEventListener('click', openIntelModal);

// Floating Diplomacy Toast 1-Click Controls
document.getElementById('btn-toast-accept').addEventListener('click', () => {
  const pid = Number(document.getElementById('diplo-toast').dataset.proposalId);
  if (!pid) return;
  dispatchAction('respond_truce', { proposalId: pid, accept: true }, getLocalViewerSide());
});
document.getElementById('btn-toast-decline').addEventListener('click', () => {
  const pid = Number(document.getElementById('diplo-toast').dataset.proposalId);
  if (!pid) return;
  dispatchAction('respond_truce', { proposalId: pid, accept: false }, getLocalViewerSide());
});
document.getElementById('btn-toast-open').addEventListener('click', () => {
  const pid = Number(document.getElementById('diplo-toast').dataset.proposalId);
  const prop = (engine.state.pendingProposals || []).find((p) => p.id === pid);
  openDiplomacyModal(prop ? prop.from : null);
});

const intelModal = document.getElementById('intel-modal');
document.getElementById('btn-close-intel').addEventListener('click', () => intelModal.classList.add('hidden'));
intelModal.addEventListener('click', (e) => {
  if (e.target === intelModal) intelModal.classList.add('hidden');
});
document.getElementById('intel-grid').addEventListener('click', (e) => {
  const viewer = getLocalViewerSide();
  const spyBtn = e.target.closest('[data-spy-target]');
  if (spyBtn && !spyBtn.disabled && canInitiateDiplomacyNow(viewer)) {
    dispatchAction('spy', { targetId: spyBtn.dataset.spyTarget }, viewer);
    renderIntelModal();
    return;
  }
  const jumpDiplo = e.target.closest('[data-jump-diplo]');
  if (jumpDiplo) {
    openDiplomacyModal(jumpDiplo.dataset.jumpDiplo);
    return;
  }
  const focusBtn = e.target.closest('[data-intel-focus]');
  if (!focusBtn) return;
  const rid = focusBtn.dataset.intelFocus;
  soundFX.playClick();
  scene3D.setCameraPreset(rid);
  if (engine.state.turnStage === 'command' && rid !== currentActorSide()) {
    engine.setSelectedTarget(rid);
  }
  intelModal.classList.add('hidden');
});

const diploModal = document.getElementById('diplomacy-modal');
document.getElementById('btn-close-diplo').addEventListener('click', () => diploModal.classList.add('hidden'));
diploModal.addEventListener('click', (e) => {
  if (e.target === diploModal) diploModal.classList.add('hidden');
});
diploModal.addEventListener('click', (e) => {
  const viewer = getLocalViewerSide();
  const selNation = e.target.closest('[data-select-nation]');
  if (selNation) {
    soundFX.playClick();
    selectedDiploSide = selNation.dataset.selectNation;
    renderDiplomacyModal();
    return;
  }
  const jumpIntel = e.target.closest('[data-jump-intel]');
  if (jumpIntel) {
    openIntelModal();
    return;
  }
  const spyBtn = e.target.closest('[data-spy-target]');
  if (spyBtn && !spyBtn.disabled && canInitiateDiplomacyNow(viewer)) {
    dispatchAction('spy', { targetId: spyBtn.dataset.spyTarget }, viewer);
    renderDiplomacyModal();
    return;
  }
  const acc = e.target.closest('[data-prop-accept]');
  if (acc) {
    dispatchAction('respond_truce', { proposalId: Number(acc.dataset.propAccept), accept: true }, viewer);
    renderDiplomacyModal();
    return;
  }
  const dec = e.target.closest('[data-prop-decline]');
  if (dec) {
    dispatchAction('respond_truce', { proposalId: Number(dec.dataset.propDecline), accept: false }, viewer);
    renderDiplomacyModal();
    return;
  }
  const prop = e.target.closest('[data-diplo-truce]');
  if (prop && !prop.disabled && canInitiateDiplomacyNow(viewer)) {
    dispatchAction('truce', { targetId: prop.dataset.diploTruce }, viewer);
    renderDiplomacyModal();
    return;
  }
  const brk = e.target.closest('[data-diplo-break]');
  if (brk && !brk.disabled && canInitiateDiplomacyNow(viewer)) {
    dispatchAction('break_truce', { targetId: brk.dataset.diploBreak }, viewer);
    renderDiplomacyModal();
    return;
  }
  const gift = e.target.closest('[data-diplo-gift]');
  if (gift && !gift.disabled && canInitiateDiplomacyNow(viewer)) {
    dispatchAction('send_gift', { targetId: gift.dataset.diploGift }, viewer);
    renderDiplomacyModal();
    return;
  }
  const bounty = e.target.closest('[data-diplo-bounty]');
  if (bounty && !bounty.disabled && canInitiateDiplomacyNow(viewer)) {
    dispatchAction('joint_bounty', { targetId: bounty.dataset.diploBounty }, viewer);
    renderDiplomacyModal();
    return;
  }
  const focusBtn = e.target.closest('[data-intel-focus]');
  if (focusBtn) {
    const rid = focusBtn.dataset.intelFocus;
    soundFX.playClick();
    scene3D.setCameraPreset(rid);
    if (engine.state.turnStage === 'command' && rid !== currentActorSide()) {
      engine.setSelectedTarget(rid);
    }
    diploModal.classList.add('hidden');
  }
});

document.getElementById('ban-buttons').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-ban-hand]');
  if (!btn || btn.disabled) return;
  const targetId = engine.resolveTargetId(currentActorSide());
  dispatchAction('ban_hand', { hand: btn.dataset.banHand, targetId });
});

document.getElementById('btn-order-ion').addEventListener('click', () => {
  const targetId = engine.resolveTargetId(currentActorSide());
  dispatchAction('orbital_ion', { targetId });
});

document.getElementById('perk-grid').addEventListener('click', (e) => {
  const card = e.target.closest('[data-perk]');
  if (!card) return;
  engine.selectSurvivalPerk(card.dataset.perk);
});

document.getElementById('btn-order-curtain').addEventListener('click', () => {
  dispatchAction('iron_curtain');
});

document.getElementById('btn-order-fire').addEventListener('click', () => {
  const targetId = engine.resolveTargetId(currentActorSide());
  dispatchAction('fire', { targetId });
});

document.getElementById('btn-order-shield').addEventListener('click', () => {
  dispatchAction('shield');
});

document.getElementById('btn-order-stealth').addEventListener('click', () => {
  const targetId = engine.resolveTargetId(currentActorSide());
  dispatchAction('stealth', { targetMode: engine.state.stealthMode, targetId });
});

document.getElementById('btn-order-nuke').addEventListener('click', () => {
  const targetId = engine.resolveTargetId(currentActorSide());
  dispatchAction('nuke', { targetId });
});

document.getElementById('btn-upgrade-thorns').addEventListener('click', () => {
  dispatchAction('thorns');
});

document.getElementById('btn-order-save').addEventListener('click', () => {
  dispatchAction('save');
});

document.querySelectorAll('[data-stealth-target]').forEach((btn) => {
  btn.addEventListener('click', () => {
    engine.state.stealthMode = btn.dataset.stealthTarget;
    document.querySelectorAll('[data-stealth-target]').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
  });
});

document.querySelectorAll('[data-cam]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    const preset =
      btn.dataset.cam === 'player' && engine.state.mode === 'online' && engine.state.playerCount >= 4
        ? engine.state.localSide
        : btn.dataset.cam;
    scene3D.setCameraPreset(preset);
  });
});

const confirmModal = document.getElementById('confirm-modal');

function openConfirmDialog(titleKey, descKey, onConfirm) {
  pendingConfirmAction = onConfirm;
  document.getElementById('confirm-title').textContent = t(titleKey);
  document.getElementById('confirm-desc').textContent = t(descKey);
  const cancelBtn = document.getElementById('btn-confirm-cancel');
  cancelBtn.classList.remove('hidden');
  cancelBtn.textContent = t('confirmCancel');
  document.getElementById('btn-confirm-ok').textContent = t('confirmOk');
  confirmModal.querySelector('.confirm-actions').classList.remove('single-btn');
  confirmModal.classList.remove('hidden');
}

function openNoticeDialog(titleKey, descKey) {
  pendingConfirmAction = null;
  document.getElementById('confirm-title').textContent = t(titleKey);
  document.getElementById('confirm-desc').textContent = t(descKey);
  document.getElementById('btn-confirm-cancel').classList.add('hidden');
  document.getElementById('btn-confirm-ok').textContent = t('modalCloseDone');
  confirmModal.querySelector('.confirm-actions').classList.add('single-btn');
  confirmModal.classList.remove('hidden');
}

function closeConfirmDialog() {
  pendingConfirmAction = null;
  confirmModal.classList.add('hidden');
}

document.getElementById('btn-confirm-cancel').addEventListener('click', () => {
  soundFX.playClick();
  closeConfirmDialog();
});
document.getElementById('btn-confirm-close').addEventListener('click', closeConfirmDialog);
confirmModal.addEventListener('click', (e) => {
  if (e.target === confirmModal) closeConfirmDialog();
});
document.getElementById('btn-confirm-ok').addEventListener('click', () => {
  soundFX.playClick();
  const action = pendingConfirmAction;
  closeConfirmDialog();
  if (action) action();
});

document.getElementById('btn-back-menu').addEventListener('click', () => {
  soundFX.playClick();
  if (engine.state.turnStage === 'gameover') {
    returnToMainMenu();
  } else {
    openConfirmDialog('confirmMenuTitle', 'confirmMenuDesc', () => returnToMainMenu());
  }
});

document.getElementById('btn-gameover-menu').addEventListener('click', () => {
  soundFX.playClick();
  returnToMainMenu();
});

document.getElementById('btn-lategame').addEventListener('click', () => {
  soundFX.playClick();
  if (engine.state.turnStage === 'gameover') {
    engine.reset(true);
  } else {
    openConfirmDialog('confirmLateTitle', 'confirmLateDesc', () => engine.reset(true));
  }
});

function triggerRematch(lateGame) {
  soundFX.playClick();
  if (engine.state.mode === 'online') {
    if (mp.role !== 'host') return;
    resetRpsCryptoState();
    const sideDoctrines = {};
    engine.state.sideIds.forEach((id) => {
      sideDoctrines[id] = engine.state[id]?.doctrine || 'fortress';
    });
    engine.startMatch({
      mode: 'online',
      playerCount: engine.state.playerCount,
      humanSides: [...(engine.state.humanSides || ['player'])],
      sideDoctrines,
      aiDifficulty: engine.state.aiDifficulty || preferredAiDiff,
      lateGame,
      localSide: 'player',
      isMenuPreview: false,
    });
    sendLobbyStartToGuests();
    return;
  }
  engine.reset(lateGame);
}
document.getElementById('btn-restart-classic').addEventListener('click', () => triggerRematch(false));
document.getElementById('btn-restart-lategame').addEventListener('click', () => triggerRematch(true));

// Sound toggle (Menu + In-Game)
['btn-sound', 'menu-btn-sound'].forEach((id) => {
  document.getElementById(id).addEventListener('click', () => {
    soundFX.toggle();
    syncSoundIcons();
  });
});

// Local UI Display Preferences (Build Grid: 6x2 default | 4x3 large cards; Font Size: standard default | large)
let uiGridLayout = '6x2';
let uiFontSize = 'standard';
try {
  const savedGrid = localStorage.getItem('peaceful_war_ui_grid');
  if (savedGrid === '6x2' || savedGrid === '4x3') uiGridLayout = savedGrid;
  const savedFont = localStorage.getItem('peaceful_war_ui_font');
  if (savedFont === 'standard' || savedFont === 'large') uiFontSize = savedFont;
} catch {
  // ignore storage errors in private mode
}

function applyDisplaySettings() {
  document.body.classList.toggle('ui-grid-4x3', uiGridLayout === '4x3');
  document.documentElement.classList.toggle('ui-font-large', uiFontSize === 'large');
  document.querySelectorAll('[data-ui-grid]').forEach((b) => {
    b.classList.toggle('active', b.dataset.uiGrid === uiGridLayout);
  });
  document.querySelectorAll('[data-ui-font]').forEach((b) => {
    b.classList.toggle('active', b.dataset.uiFont === uiFontSize);
  });
}

document.querySelectorAll('[data-ui-grid]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    uiGridLayout = btn.dataset.uiGrid === '4x3' ? '4x3' : '6x2';
    try {
      localStorage.setItem('peaceful_war_ui_grid', uiGridLayout);
    } catch {
      // ignore
    }
    applyDisplaySettings();
  });
});

document.querySelectorAll('[data-ui-font]').forEach((btn) => {
  btn.addEventListener('click', () => {
    soundFX.playClick();
    uiFontSize = btn.dataset.uiFont === 'large' ? 'large' : 'standard';
    try {
      localStorage.setItem('peaceful_war_ui_font', uiFontSize);
    } catch {
      // ignore
    }
    applyDisplaySettings();
  });
});
applyDisplaySettings();

// Rules & Display Settings Modal (Display Settings ALWAYS editable; match rules locked for Guest / active MP)
const rulesModal = document.getElementById('rules-modal');
['btn-rules', 'menu-btn-rules', 'menu-btn-settings', 'btn-mp-local-rules', 'btn-lobby-rules'].forEach((id) => {
  document.getElementById(id).addEventListener('click', () => {
    soundFX.playClick();
    syncRuleCheckboxes();
    updateRulesModalLockState();
    applyDisplaySettings();
    rulesModal.classList.remove('hidden');
  });
});
['btn-close-rules', 'btn-modal-done'].forEach((id) => {
  document.getElementById(id).addEventListener('click', () => {
    rulesModal.classList.add('hidden');
  });
});
rulesModal.addEventListener('click', (e) => {
  if (e.target === rulesModal) rulesModal.classList.add('hidden');
});

const bindRuleCheckbox = (id, key) => {
  const el = document.getElementById(id);
  el.addEventListener('change', () => {
    if (isRulesLocked()) {
      syncRuleCheckboxes();
      return;
    }
    engine.updateRules({ [key]: el.checked });
    renderMpRulesStrip();
    syncLobbyFromHost();
  });
};
bindRuleCheckbox('rule-unlimited-shields', 'unlimitedShields');
bindRuleCheckbox('rule-mid-repair', 'allowMidBattleRepair');
bindRuleCheckbox('rule-hand-bonus', 'handBonus');
bindRuleCheckbox('rule-superweapons', 'superWeapons');
bindRuleCheckbox('rule-events', 'battlefieldEvents');
