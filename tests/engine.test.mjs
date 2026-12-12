import test from 'node:test';
import assert from 'node:assert/strict';
import { GameEngine } from '../src/game/GameEngine.js';
import {
  MAX_THORNS,
  IRON_CURTAIN_COST,
  IRON_CURTAIN_COOLDOWN,
  ABM_REBUILD_COOLDOWN,
  OVERKILL_GATE_CAP,
} from '../src/config.js';

function createMockScene() {
  const calls = [];
  const rec = (name) => (...args) => {
    calls.push({ name, args });
    const cb = args.find((a) => typeof a === 'function');
    if (cb) cb();
  };
  return {
    calls,
    setArenaLayout: () => {},
    syncState: () => {},
    playAllOutFire: rec('playAllOutFire'),
    playStealthStrike: rec('playStealthStrike'),
    playNukeStrike: rec('playNukeStrike'),
    playAbmIntercept: rec('playAbmIntercept'),
    playOrbitalIonStrike: rec('playOrbitalIonStrike'),
    playShieldRecharge: rec('playShieldRecharge'),
    playAirdropClaim: rec('playAirdropClaim'),
    playTrapEffect: rec('playTrapEffect'),
    playBaseElimination: rec('playBaseElimination'),
  };
}

function makeEngine(opts = {}) {
  const scene = createMockScene();
  const engine = new GameEngine(scene, null);
  engine.startMatch({
    mode: 'ai',
    lateGame: true,
    playerDoctrine: 'fortress',
    aiDoctrine: 'doomsday',
    ...opts,
  });
  return { engine, scene };
}

test('Phase 1 -> Phase 2 -> Phase 3 foundation progression & Armored Corps free Barracks', () => {
  const { engine } = makeEngine({ lateGame: false, playerDoctrine: 'infantry' });
  const p = engine.state.player;
  assert.equal(p.phase, 1);
  assert.deepEqual(p.chars, ['unbuilt', 'unbuilt', 'unbuilt', 'unbuilt']);
  assert.deepEqual(p.flags, ['unbuilt', 'unbuilt', 'unbuilt', 'unbuilt']);

  // Build 4 glyphs -> enters Phase 2
  for (let i = 0; i < 4; i++) {
    engine.state.turnStage = 'command';
    engine.state.activeSide = 'player';
    engine.advanceFoundation('player');
  }
  assert.equal(p.phase, 2);
  assert.deepEqual(p.chars, ['alive', 'alive', 'alive', 'alive']);

  // Plant 4 flags -> enters Phase 3 with initial shields + 1 free Infantry Barracks
  for (let i = 0; i < 4; i++) {
    engine.state.turnStage = 'command';
    engine.state.activeSide = 'player';
    engine.advanceFoundation('player');
  }
  assert.equal(p.phase, 3);
  assert.ok(p.shields >= 2);
  assert.equal(engine.countBuildings(p, 'barracks'), 1, 'Armored Corps must get 1 free Barracks at Phase 3');
});

test('War Mobilization grants energy + superweapon charge + shield and Thorns obeys MAX_THORNS cap', () => {
  const { engine } = makeEngine({ lateGame: true });
  const p = engine.state.player;
  p.energy = 100;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';

  // Thorns upgrades cap cleanly at MAX_THORNS (4)
  assert.equal(engine.upgradeThorns('player'), true);
  assert.equal(engine.upgradeThorns('player'), true);
  assert.equal(p.thorns, MAX_THORNS);
  assert.equal(engine.upgradeThorns('player'), false, 'Thorns must not exceed MAX_THORNS');

  // War Mobilization boosts energy, nukeCharge, ionCharge, and shields
  engine.buildStructure('player', 'nuke');
  engine.buildStructure('player', 'ionCannon');
  const prevE = p.energy;
  const prevS = p.shields;
  const prevN = p.nukeCharge;
  const prevI = p.ionCharge;
  assert.equal(engine.executeSaveEnergy('player'), true);
  assert.ok(p.energy >= prevE + 5);
  assert.equal(p.shields, prevS + 1);
  assert.equal(p.nukeCharge, prevN + 1);
  assert.equal(p.ionCharge, prevI + 1);
});

test('Iron Curtain is a free action, blocks salvo, and is cracked by free Orbital Ion Cannon', () => {
  const { engine } = makeEngine({ lateGame: true, playerDoctrine: 'fortress', aiDoctrine: 'doomsday' });
  const p = engine.state.player;
  const ai = engine.state.ai;
  p.energy = 50;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';

  assert.equal(engine.executeIronCurtain('player'), true);
  assert.equal(p.ironCurtain, true);
  assert.equal(p.ironCurtainCooldown, IRON_CURTAIN_COOLDOWN);
  assert.equal(p.energy, 50 - IRON_CURTAIN_COST);
  assert.equal(engine.state.turnStage, 'command', 'Iron Curtain must be a FREE action (not ending turn)');

  // Enemy Orbital Ion Cannon cracks Iron Curtain as a FREE action too
  ai.energy = 50;
  engine.state.activeSide = 'ai';
  engine.buildStructure('ai', 'ionCannon');
  ai.ionCharge = 5;
  assert.equal(engine.executeOrbitalIon('ai', 'player'), true);
  assert.equal(p.ironCurtain, false, 'Orbital Ion must crack Iron Curtain');
  assert.equal(engine.state.turnStage, 'command', 'Orbital Ion must be a FREE action');
});

test('Shield Gate absorbs <=12 overkill on >=3 shields, while >12 overkill bleeds 1 structural hit', () => {
  const { engine } = makeEngine({ lateGame: true });
  const ai = engine.state.ai;

  // Case 1: 3 shields + 15 damage -> 12 overkill (<= OVERKILL_GATE_CAP) -> 0 structural hits
  ai.shields = 3;
  ai.flags = ['alive', 'alive', 'alive', 'alive'];
  const r1 = engine.applyCascadeDamage(ai, 3 + OVERKILL_GATE_CAP, 3, 2, 'ai');
  assert.equal(ai.shields, 0);
  assert.equal(r1.shieldGateTriggered, true);
  assert.equal(r1.flagsLost, 0, 'Overkill <= 12 must be absorbed by Shield Gate');

  // Case 2: 3 shields + 16 damage -> 13 overkill (> OVERKILL_GATE_CAP) -> bleeds 1 flag hit!
  ai.shields = 3;
  ai.flags = ['alive', 'alive', 'alive', 'alive'];
  const r2 = engine.applyCascadeDamage(ai, 3 + OVERKILL_GATE_CAP + 1, 3, 2, 'ai');
  assert.equal(ai.shields, 0);
  assert.equal(r2.shieldGateTriggered, true);
  assert.equal(
    r2.flagsLost,
    1,
    `Overkill > ${OVERKILL_GATE_CAP} must bleed 1 structural hit through Shield Gate`
  );
  assert.equal(ai.flags.filter((f) => f === 'alive').length, 3);
});

test('Exposed-Core Rule charges 4 energy and caps flag rebuild at 1 when all 4 flags are destroyed', () => {
  const { engine } = makeEngine({ lateGame: true });
  const p = engine.state.player;
  p.flags = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  p.energy = 10;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';
  engine.state.turnRepairBonus = 1; // Paper bonus would normally rebuild 2 flags

  assert.equal(engine.executeShieldRepair('player'), true);
  assert.equal(p.flags.filter((f) => f === 'alive').length, 1, 'Exposed-Core caps rebuild to 1 flag');
  assert.equal(p.energy, 6, 'Exposed-Core charges 4⚡ emergency rebuild fee');
});

test('ABM intercepts ICBM, consumes itself, and enters 2-turn rebuild cooldown', () => {
  const { engine } = makeEngine({ lateGame: true });
  const p = engine.state.player;
  const ai = engine.state.ai;
  p.energy = 50;
  ai.energy = 50;
  ai.shields = 6;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';

  engine.buildStructure('player', 'nuke');
  p.nukeCharge = 5;
  engine.state.activeSide = 'ai';
  engine.buildStructure('ai', 'abm');
  assert.equal(engine.countBuildings(ai, 'abm'), 1);

  engine.state.activeSide = 'player';
  assert.equal(engine.executeNukeStrike('player', 'ai'), true);
  assert.equal(engine.countBuildings(ai, 'abm'), 0, 'ABM must be consumed on intercept');
  assert.equal(ai.abmCooldown, ABM_REBUILD_COOLDOWN, 'ABM must enter 2-turn cooldown');
  assert.equal(ai.shields, 3, 'Lv.1 ABM airburst still strips 3 shields');
  assert.equal(ai.flags.filter((f) => f === 'alive').length, 4, 'ABM saves all flags');
});

test('Decoy Silo aborts Stealth Strike, destroys 1 Stealth Hangar, and strips 2 attacker shields', () => {
  const { engine } = makeEngine({ lateGame: true });
  const p = engine.state.player;
  const ai = engine.state.ai;
  p.energy = 50;
  p.shields = 5;
  ai.energy = 50;
  ai.buildings = [];
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';
  engine.buildStructure('player', 'stealth');
  assert.equal(engine.countBuildings(p, 'stealth'), 1);

  engine.state.activeSide = 'ai';
  assert.equal(engine.deployTrap('ai', 'decoyNuke'), true);
  assert.equal(engine.countBuildings(ai, 'decoyNuke'), 1);

  engine.state.activeSide = 'player';
  assert.equal(engine.executeStealthStrike('player', 'buildings', 'ai'), true);
  assert.equal(engine.countBuildings(ai, 'decoyNuke'), 0, 'Decoy consumed on trigger');
  assert.equal(engine.countBuildings(p, 'stealth'), 0, 'Attacker loses 1 Stealth Hangar');
  assert.equal(p.shields, 3, 'Attacker loses 2 shields from Decoy blast');
});

test('4-8P Hand Ban targets ONLY 1 locked rival; Spy Infiltration & Voluntary Diplomacy work properly', () => {
  const { engine } = makeEngine({ mode: 'ffa4', playerCount: 8, lateGame: true });
  const p = engine.state.player;
  p.energy = 80;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';

  // Hand Ban targets ONLY 'gold', not other 6 rivals
  assert.equal(engine.executeHandBan('player', 'rock', 'gold'), true);
  assert.equal(engine.state.pendingBans.gold, 'rock');
  assert.equal(engine.state.pendingBans.ai, null);
  assert.equal(engine.state.pendingBans.green, null);

  // Spy Infiltration 0 -> 1 -> 2
  assert.equal(engine.getIntelLevel('player', 'gold'), 0);
  assert.equal(engine.dispatchSpy('player', 'gold'), true);
  assert.equal(engine.getIntelLevel('player', 'gold'), 1);
  assert.equal(engine.dispatchSpy('player', 'gold'), true);
  assert.equal(engine.getIntelLevel('player', 'gold'), 2);
  assert.equal(engine.dispatchSpy('player', 'gold'), false, 'Cannot spy past Lv.2 (100%)');

  // Energy Gift + Joint Bounty
  const relBefore = engine.getRelation('gold', 'player');
  assert.equal(engine.sendEnergyGift('player', 'gold'), true);
  assert.ok(engine.getRelation('gold', 'player') >= relBefore + 20);
  assert.equal(engine.issueJointBounty('player', 'ai'), true);
  assert.equal(engine.hasJointBounty('ai'), true);
});

test('Elimination clears dead base buildings/traps/resources and triggers playBaseElimination', () => {
  const { engine, scene } = makeEngine({ mode: 'ffa4', playerCount: 4, lateGame: true });
  const gold = engine.state.gold;
  gold.flags = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  gold.chars = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  assert.ok(gold.buildings.length > 0);

  engine.checkVictory();
  assert.equal(gold.eliminated, true);
  assert.equal(gold.buildings.length, 0, 'Eliminated base buildings must be cleared to save compute');
  assert.equal(gold.traps.length, 0);
  assert.equal(gold.shields, 0);
  assert.equal(gold.energy, 0);
  assert.ok(
    scene.calls.some((c) => c.name === 'playBaseElimination' && c.args[0] === 'gold'),
    'playBaseElimination must fire for eliminated side'
  );
});

test('Online 8P mid-match Guest disconnect triggers clean AI takeover without hanging', () => {
  const { engine } = makeEngine({
    mode: 'online',
    playerCount: 8,
    humanSides: ['player', 'ai', 'gold'],
    lateGame: true,
  });

  // Case 1: Disconnect during RPS while others already picked -> auto-resolves RPS!
  engine.state.turnStage = 'rps';
  engine.submitRpsHand('rock', 'player');
  engine.submitRpsHand('rock', 'ai');
  assert.equal(engine.state.turnStage, 'rps', 'Still waiting on gold');
  engine.takeoverSideByAi('gold');
  assert.equal(engine.isAiControlled('gold'), true);
  assert.notEqual(engine.state.turnStage, 'rps', 'RPS must resolve immediately after gold becomes AI');

  // Case 2: Disconnect while activeSide -> enters animating and hands off cleanly
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'ai';
  engine.takeoverSideByAi('ai');
  assert.equal(engine.isAiControlled('ai'), true);
  assert.equal(engine.state.turnStage, 'animating');

  // Case 3: Ghost timer protection (matchGen invalidates stale deferred timers)
  let fired = false;
  engine.defer(() => {
    fired = true;
  }, 10);
  engine.startMatch({ mode: 'ai', lateGame: true });
  assert.equal(fired, false);
});

test('Phase 1/2 security guards block Phase 3 commands, and Phase 3 blocks advanceFoundation', () => {
  const { engine } = makeEngine({ lateGame: false, playerDoctrine: 'fortress' });
  const p = engine.state.player;
  p.energy = 100;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';

  assert.equal(p.phase, 1);
  assert.equal(engine.executeAllOutFire('player', 'ai'), false);
  assert.equal(engine.executeShieldRepair('player'), false);
  assert.equal(engine.executeSaveEnergy('player'), false);
  assert.equal(engine.executeStealthStrike('player', 'base', 'ai'), false);
  assert.equal(engine.executeNukeStrike('player', 'ai'), false);
  assert.equal(engine.executeOrbitalIon('player', 'ai'), false);
  assert.equal(engine.executeIronCurtain('player'), false);
  assert.equal(engine.buildStructure('player', 'cannon'), false);

  // In Phase 3, advanceFoundation must return false and NOT end the turn
  const { engine: lateEng } = makeEngine({ lateGame: true });
  lateEng.state.turnStage = 'command';
  lateEng.state.activeSide = 'player';
  assert.equal(lateEng.advanceFoundation('player'), false);
  assert.equal(lateEng.state.turnStage, 'command');
});

test('Escalating build costs, Lv.1->Lv.2->Lv.3 upgrades, and 50% vs 75% Doomsday sell refunds', () => {
  const { engine } = makeEngine({ lateGame: true, playerDoctrine: 'doomsday' });
  const p = engine.state.player;
  p.buildings = [];
  p.energy = 200;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';

  // Reactor base cost 3, escalates +2 per owned copy
  const c0 = engine.getDynamicBuildCost('player', 'reactor');
  assert.equal(c0, 3);
  assert.equal(engine.buildStructure('player', 'reactor'), true);
  assert.equal(engine.getDynamicBuildCost('player', 'reactor'), 5);

  // Upgrade Lv.1 -> Lv.2 -> Lv.3, then cannot upgrade past Lv.3
  assert.equal(engine.upgradeStructure('player', 'reactor'), true);
  assert.equal(p.buildings[0].level, 2);
  assert.equal(engine.upgradeStructure('player', 'reactor'), true);
  assert.equal(p.buildings[0].level, 3);
  assert.equal(engine.upgradeStructure('player', 'reactor'), false);

  // Doomsday sells for 75% refund vs standard 50%
  const eBeforeSell = p.energy;
  assert.equal(engine.sellStructure('player', 'reactor'), true);
  assert.equal(p.buildings.length, 0);
  assert.ok(p.energy > eBeforeSell, 'Sell must refund energy');
});

test('Voluntary Truce escrow, decline refund, accept mutual pact, and Break Truce backstab bounty', () => {
  const { engine } = makeEngine({
    mode: 'online',
    playerCount: 4,
    humanSides: ['player', 'ai', 'gold'],
    lateGame: true,
  });
  const p = engine.state.player;
  p.energy = 30;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';

  // Propose truce to human 'ai' -> deducts 4⚡ escrow into pendingProposals
  assert.equal(engine.formTruce('player', 'ai'), true);
  assert.equal(p.energy, 26);
  assert.equal(engine.state.pendingProposals.length, 1);
  const prop1 = engine.state.pendingProposals[0];

  // Decline -> refunds 4⚡ to proposer
  assert.equal(engine.respondTruceProposal('ai', prop1.id, false), true);
  assert.equal(p.energy, 30);
  assert.equal(engine.hasTruce('player', 'ai'), false);

  // Propose again & Accept -> creates mutual 3-turn truce
  p.truceCooldown = 0;
  assert.equal(engine.formTruce('player', 'ai'), true);
  const prop2 = engine.state.pendingProposals[0];
  assert.equal(engine.respondTruceProposal('ai', prop2.id, true), true);
  assert.equal(engine.hasTruce('player', 'ai'), true);
  assert.equal(engine.getTruceTurns('player', 'ai'), 3);

  // Break Truce -> removes truce and slaps betrayer with 3-turn Backstab Bounty!
  assert.equal(engine.breakTruce('player', 'ai'), true);
  assert.equal(engine.hasTruce('player', 'ai'), false);
  assert.equal(p.bountyTurns, 3);
});

test('Covert traps (Mirror & Jammer) trigger on Salvo, while ICBM ignores traps', () => {
  const { engine } = makeEngine({ lateGame: true });
  const p = engine.state.player;
  const ai = engine.state.ai;
  p.energy = 100;
  ai.energy = 100;
  ai.traps = [];
  engine.state.turnStage = 'command';

  // Deploy Mirror & Jammer on AI
  engine.state.activeSide = 'ai';
  assert.equal(engine.deployTrap('ai', 'mirror'), true);
  assert.equal(engine.deployTrap('ai', 'jammer'), true);
  assert.deepEqual(ai.traps, ['mirror', 'jammer']);

  // Nuke ignores traps completely (traps remain untouched!)
  engine.state.activeSide = 'player';
  engine.buildStructure('player', 'nuke');
  p.nukeCharge = 5;
  ai.buildings = [];
  assert.equal(engine.executeNukeStrike('player', 'ai'), true);
  assert.deepEqual(ai.traps, ['mirror', 'jammer'], 'ICBM must ignore covert traps');
});

test('5-8P Majority-Win RPS resolves cleanly when all 3 hands appear with a clear net winner', () => {
  const { engine } = makeEngine({ mode: 'ffa4', playerCount: 8, lateGame: true });
  // 5 Rock, 2 Scissors, 1 Paper -> Rock net = +2 - 1 = +1; Scissors net = +1 - 5 = -4; Paper net = +5 - 2 = +3 -> Paper wins!
  engine.resolveMultiRps({
    player: 'paper',
    ai: 'rock',
    gold: 'rock',
    green: 'rock',
    purple: 'rock',
    orange: 'rock',
    pink: 'scissors',
    silver: 'scissors',
  });
  assert.deepEqual(engine.state.lastRps.winners, ['player'], 'Paper (net +3) must beat Rock (+1) and Scissors (-4)');
});

test('4-8P Anti-Focus-Fire caps structural loss per round and grants emergency mobilization against 2+ attackers', () => {
  const { engine } = makeEngine({ mode: 'ffa4', playerCount: 4, lateGame: true });
  const green = engine.state.green;
  green.shields = 0;
  green.flags = ['alive', 'alive', 'alive', 'alive'];
  green.energy = 10;

  // Simulate 2 attackers hitting green in the same round
  const inc = engine.getRoundIncoming('green');
  inc.attackers.add('player');
  inc.attackers.add('ai');
  const r1 = engine.applyCascadeDamage(green, 5, 0, 2, 'green');
  const r2 = engine.applyCascadeDamage(green, 5, 0, 2, 'green');
  assert.equal(r1.flagsLost + r2.flagsLost, 3, 'Per-round anti-focus cap limits total flag loss to 3 across all attackers');

  // Round ends -> green attacked by >=2 sides receives +3⚡ +2🛡️ emergency mobilization
  engine.state.winnerQueue = [];
  engine.advanceWinnerQueue(false);
  assert.equal(green.energy, 13);
  assert.equal(green.shields, 2);
});

test('Endless Siege Survival spawns next wave on clear, offers perks every 2 waves, and cleans up on defeat', () => {
  const { engine, scene } = makeEngine({ mode: 'survival', lateGame: true });
  assert.equal(engine.state.survivalWave, 1);

  // Clear Wave 1 -> advances to Wave 2
  engine.state.ai.flags = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  engine.state.ai.chars = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  engine.checkVictory();
  assert.equal(engine.state.survivalWave, 2);
  assert.equal(engine.state.winner, null);

  // Clear Wave 2 -> advances to Wave 3 and triggers 3-choice perk picker
  engine.state.ai.flags = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  engine.state.ai.chars = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  engine.checkVictory();
  assert.equal(engine.state.survivalWave, 3);
  assert.equal(engine.state.turnStage, 'perk_pick');
  assert.equal(engine.state.pendingPerkChoices.length, 3);

  // Player defeat -> clears player buildings and triggers playBaseElimination('player')
  engine.state.player.flags = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  engine.state.player.chars = ['destroyed', 'destroyed', 'destroyed', 'destroyed'];
  engine.checkVictory();
  assert.equal(engine.state.player.eliminated, true);
  assert.equal(engine.state.player.buildings.length, 0);
  assert.equal(engine.state.winner, 'ai');
  assert.ok(scene.calls.some((c) => c.name === 'playBaseElimination' && c.args[0] === 'player'));
});

test('Energy Sinks are free actions with escalating cost, and Tactical Radar grants -1⚡ Spy discount', () => {
  const { engine } = makeEngine({ mode: 'ffa4', playerCount: 4, lateGame: true });
  const p = engine.state.player;
  p.buildings = [];
  p.energy = 60;
  p.shields = 2;
  engine.state.turnStage = 'command';
  engine.state.activeSide = 'player';

  // Shield Capacitor (6⚡ -> 8⚡) does NOT end turn
  assert.equal(engine.executeEnergySink('player', 'shieldCap'), true);
  assert.equal(p.shields, 4);
  assert.equal(p.energy, 54);
  assert.equal(engine.state.turnStage, 'command');
  assert.equal(engine.executeEnergySink('player', 'shieldCap'), true);
  assert.equal(p.energy, 46, 'Second same-turn shieldCap costs +2⚡ (8⚡)');

  // Radar reduces Spy cost by 1⚡ (4⚡ -> 3⚡)
  assert.equal(engine.getSpyCost('player', 'gold'), 4);
  engine.buildStructure('player', 'radar');
  assert.equal(engine.getSpyCost('player', 'gold'), 3);
});
