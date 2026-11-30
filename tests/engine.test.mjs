import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BotAI } from '../src/core/BotAI.ts';
import { generateCharacterAppearance } from '../src/core/CharacterGenerator.ts';
import { EventBus } from '../src/core/EventBus.ts';
import { calculateHandScore, GameEngine, INSTANT_TIMINGS } from '../src/core/GameEngine.ts';

function makeSeededRng(seed = 42) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

describe('BLACK ROOM v2.5 — PvP Automated Turret Engine & Chaotic Items', () => {
  it('calculates Blackjack scores including multi-Ace soft reduction and Mystery Joker instant 21', () => {
    const joker = calculateHandScore([
      { rank: '5', suit: 'S' },
      { rank: 'JOKER', suit: 'J' },
    ]);
    assert.equal(joker.total, 21);
    assert.equal(joker.hasJoker, true);
    assert.equal(joker.isBlackjack, true);

    const multiAce = calculateHandScore([
      { rank: 'A', suit: 'S' },
      { rank: 'A', suit: 'D' },
      { rank: '9', suit: 'C' },
      { rank: '5', suit: 'H' },
    ]);
    assert.equal(multiAce.total, 16);
    assert.equal(multiAce.isSoft, false);
  });

  it('triggers Instant Automated Turret Roulette on Bust (>21) with zero guaranteed math damage on BLANK', () => {
    const events = new EventBus();
    let bustFired = false;
    let shotFired = false;
    events.on('PLAYER_BUSTED', () => {
      bustFired = true;
    });
    events.on('REVOLVER_FIRED', ({ isSelfShot }) => {
      if (isSelfShot) shotFired = true;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(11) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3 });

    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    const human = engine.players[0];
    human.stood = false;
    human.busted = false;
    human.cards = [
      { rank: 'K', suit: 'S' },
      { rank: 'Q', suit: 'H' },
    ];
    engine.shells = ['BLANK', 'LIVE'];

    engine.playerHit('human');
    if (human.busted) {
      assert.equal(bustFired, true);
      assert.equal(shotFired, true);
      assert.equal(human.hp, 3, 'Surviving a BLANK bust roulette should deal 0 HP damage!');
    }
  });

  it('crowns Round Winner to control the turret and awards Extra Shot + Bonus Damage on BLANK Self-Shot', () => {
    const events = new EventBus();
    let extraShotGranted = false;
    events.on('SELF_SHOT_EXTRA_TURN', () => {
      extraShotGranted = true;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(7) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3 });

    // Force deterministic scores: Human = 20, Bot 1 = 15
    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    engine.players[0].cards = [{ rank: 'K', suit: 'S' }, { rank: 'Q', suit: 'D' }];
    engine.players[1].cards = [{ rank: '9', suit: 'C' }, { rank: '6', suit: 'H' }];
    engine.players[1].stood = true;
    engine.shells = ['BLANK', 'LIVE', 'BLANK'];

    engine.playerStand('human');
    assert.equal(engine.phase, 'TARGET_SELECT');
    assert.equal(engine.turretControllerId, 'human');

    // Human dares to SHOOT SELF on BLANK -> wins Extra Shot + Bonus Damage!
    assert.equal(engine.selectTarget('human'), true);
    assert.equal(extraShotGranted, true);
    assert.equal(engine.phase, 'TARGET_SELECT');
    assert.equal(engine.turretBonusDamage, 1);

    // Now Human uses Extra Shot on bot-1 with LIVE round -> deals 2 HP (1 base + 1 bonus)!
    const hpBefore = engine.players[1].hp;
    assert.equal(engine.selectTarget('bot-1'), true);
    assert.equal(engine.players[1].hp, hpBefore - 2);
  });

  it('supports chaotic items: UNO-REVERSE MAGNET, FAKE PAINT, RIGGED DICE, PANIC BUTTON, SAW, KEVLAR, BEER', () => {
    const events = new EventBus();
    let magnetReflected = false;
    events.on('REVERSE_MAGNET_TRIGGERED', () => {
      magnetReflected = true;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(101) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 3, startingHp: 4 });

    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    const human = engine.players[0];
    const bot1 = engine.players[1];
    human.stood = false;
    human.itemsUsedThisTurn = 0;
    engine.shells = ['LIVE', 'BLANK', 'LIVE'];

    // 1. Uno-Reverse Magnet reflects incoming bot shot back at bot!
    human.inventory = ['REVERSE_MAGNET', 'FAKE_PAINT'];
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(human.reverseMagnet, true);

    // 2. Fake Blank Paint disguises LIVE shell as BLANK for bots!
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(engine.shellDisguised, true);
    assert.equal(bot1.knownCurrentShell, 'BLANK');

    // Bot 1 shoots human -> magnet reflects shot back at Bot 1!
    const botHpBefore = bot1.hp;
    const humanHpBefore = human.hp;
    engine.executeTurretShot('bot-1', 'human');
    assert.equal(magnetReflected, true);
    assert.equal(human.hp, humanHpBefore);
    assert.equal(bot1.hp, botHpBefore - 1);
  });

  it('advances cleanly across multiple PvP rounds without ever hanging', () => {
    const events = new EventBus();
    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(1234) });
    const botAI = new BotAI(engine, { actionDelayMs: 0, rng: makeSeededRng(5678) });

    engine.initGame({ playerName: 'RATUL', totalPlayers: 4, startingHp: 3 });

    let safety = 0;
    while (engine.round < 3 && engine.phase !== 'GAME_OVER' && safety < 60) {
      safety += 1;
      if (engine.phase === 'PLAYER_TURN' && engine.getCurrentPlayer()?.id === 'human') {
        engine.playerStand('human');
      } else if (engine.phase === 'TARGET_SELECT') {
        const target = engine.getActivePlayers().find((p) => p.id !== 'human');
        if (target) engine.selectTarget(target.id);
      } else {
        break;
      }
    }

    assert.ok(
      engine.round >= 3 || engine.phase === 'GAME_OVER',
      `Expected progression to round 3 or game over, got round=${engine.round} phase=${engine.phase}`,
    );

    botAI.destroy();
    engine.destroy();
  });

  it('serializes and restores v3 DTO state cleanly', () => {
    const engine1 = new GameEngine(new EventBus(), { timings: INSTANT_TIMINGS, rng: makeSeededRng(77) });
    engine1.initGame({ playerName: 'RATUL', totalPlayers: 4, startingHp: 3 });
    const dto = JSON.parse(JSON.stringify(engine1.getSerializableState()));

    const engine2 = new GameEngine(new EventBus(), { timings: INSTANT_TIMINGS, rng: makeSeededRng(77) });
    assert.equal(engine2.restoreFromDTO(dto), true);
    assert.equal(engine2.round, engine1.round);
    assert.equal(engine2.players.length, 4);
    assert.deepEqual(engine2.shells, engine1.shells);
  });

  it('KEVLAR Riot Plate persists across rounds and blocks 100% of a 2x sawed-off LIVE shot', () => {
    const events = new EventBus();
    let firedPayload = null;
    events.on('REVOLVER_FIRED', (p) => {
      firedPayload = p;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(2026) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3 });

    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    const human = engine.players[0];
    const bot1 = engine.players[1];
    human.stood = false;
    human.itemsUsedThisTurn = 0;
    human.inventory = ['KEVLAR'];
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(human.armor, true);

    // Next round starts -> shield must persist!
    engine.startRound();
    assert.equal(human.armor, true, 'Riot Plate must persist into the next round until hit!');

    // Bot 1 fires a 2x sawed-off LIVE shot at human -> Shield blocks 100% (0 damage)!
    bot1.sawed = true;
    engine.shells = ['LIVE', 'BLANK'];
    const hpBefore = human.hp;
    const result = engine.fireRevolver('bot-1', 'human', false);
    assert.equal(result.shell, 'LIVE');
    assert.equal(result.damage, 0);
    assert.equal(human.hp, hpBefore);
    assert.equal(human.armor, false);
    assert.equal(firedPayload?.armorBlocked, true);
  });

  it('HANDCUFFS skips bot draw turn AND disqualifies cuffed bot from winning turret control that round', () => {
    const events = new EventBus();
    let crownedWinner = null;
    events.on('TURRET_WINNER_CROWNED', ({ winnerId }) => {
      crownedWinner = winnerId;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(99) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3 });

    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    const human = engine.players[0];
    const bot1 = engine.players[1];
    human.stood = false;
    human.busted = false;
    human.itemsUsedThisTurn = 0;
    human.cards = [
      { rank: '9', suit: 'S' },
      { rank: '6', suit: 'D' },
    ]; // 15
    bot1.stood = false;
    bot1.busted = false;
    bot1.cards = [
      { rank: 'K', suit: 'H' },
      { rank: 'Q', suit: 'C' },
    ]; // 20 (higher than human!)
    human.inventory = ['HANDCUFFS'];

    // Cuff bot-1 directly (only 1 opponent -> auto-applies)
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(bot1.handcuffed, true);

    // Human stands on 15 -> bot-1 is skipped AND disqualified from turret despite holding 20!
    assert.equal(engine.playerStand('human'), true);
    assert.equal(bot1.handcuffed, true, 'Handcuffs remain locked on bot for the entire round');
    assert.equal(crownedWinner, 'human', 'Uncuffed human (15) must beat cuffed bot (20) for turret control!');
    assert.equal(engine.phase, 'TARGET_SELECT');
    assert.equal(engine.turretControllerId, 'human');
  });

  it('allows tactical turret items during TARGET_SELECT, blocks card-only items, and reloads on last-shell BEER eject', () => {
    const events = new EventBus();
    let reloaded = false;
    events.on('CHAMBER_AUTO_RELOAD', () => {
      reloaded = true;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(303) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3 });

    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    const human = engine.players[0];
    const bot1 = engine.players[1];
    human.stood = false;
    human.cards = [{ rank: 'K', suit: 'S' }, { rank: 'Q', suit: 'D' }];
    bot1.cards = [{ rank: '8', suit: 'H' }, { rank: '7', suit: 'C' }];
    bot1.stood = true;
    human.inventory = ['MAGNIFIER', 'INVERTER', 'HANDCUFFS', 'BEER'];
    // Even if human used 2 items during card turn, winning turret resets item budget!
    human.itemsUsedThisTurn = 2;
    engine.shells = ['LIVE'];

    engine.playerStand('human');
    assert.equal(engine.phase, 'TARGET_SELECT');
    assert.equal(engine.pendingTargetPurpose, 'TURRET_FIRE');
    assert.equal(human.itemsUsedThisTurn, 0);

    // Card-only item HANDCUFFS must be blocked during TARGET_SELECT
    assert.equal(engine.useItem('human', 2), false);

    // MAGNIFIER works during TARGET_SELECT and reveals LIVE
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(human.knownCurrentShell, 'LIVE');

    // INVERTER works during TARGET_SELECT and flips LIVE -> BLANK (and updates knownCurrentShell!)
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(engine.shells[0], 'BLANK');
    assert.equal(human.knownCurrentShell, 'BLANK');

    // Reset turn item budget to also test BEER ejecting the final shell -> auto-reloads cylinder!
    human.itemsUsedThisTurn = 0;
    const beerIdx = human.inventory.indexOf('BEER');
    assert.ok(beerIdx >= 0);
    assert.equal(engine.useItem('human', beerIdx), true);
    assert.equal(reloaded, true);
    assert.ok(engine.shells.length >= 4);
    assert.equal(human.knownCurrentShell, null);
  });

  it('pauses progression until the PA step barrier resolves, then continues cleanly', async () => {
    const events = new EventBus();
    let releaseBarrier = null;
    let barrierActive = false;

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(404) });
    engine.setStepBarrier(
      () =>
        barrierActive
          ? new Promise((resolve) => {
              releaseBarrier = resolve;
            })
          : Promise.resolve(),
      () => barrierActive,
    );

    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3 });
    await new Promise((r) => setTimeout(r, 10));

    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    engine.players[0].stood = false;
    engine.players[0].cards = [{ rank: 'K', suit: 'S' }, { rank: 'Q', suit: 'D' }];
    engine.players[1].cards = [{ rank: '8', suit: 'H' }, { rank: '7', suit: 'C' }];
    engine.players[1].stood = true;

    // Activate PA speaking barrier right when TURRET_WINNER_CROWNED fires
    events.on('TURRET_WINNER_CROWNED', () => {
      barrierActive = true;
    });

    let targetPrompted = false;
    events.on('TARGET_SELECT_REQUIRED', () => {
      targetPrompted = true;
    });

    engine.playerStand('human');
    await new Promise((r) => setTimeout(r, 15));

    // Must remain paused in TURRET_CONTROL while PA announcement is active!
    assert.equal(targetPrompted, false, 'Target selection must wait until PA announcement finishes');
    assert.equal(engine.phase, 'TURRET_CONTROL');
    assert.ok(releaseBarrier, 'Engine must be awaiting the PA barrier promise');

    // Finish PA announcement -> game immediately advances to TARGET_SELECT!
    barrierActive = false;
    releaseBarrier();
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(targetPrompted, true);
    assert.equal(engine.phase, 'TARGET_SELECT');
  });

  it('prevents HANDCUFFS from targeting already-busted players (Bug 1 fix)', () => {
    const engine = new GameEngine(new EventBus(), { timings: INSTANT_TIMINGS, rng: makeSeededRng(505) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 3, startingHp: 3 });

    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    const human = engine.players[0];
    const bot1 = engine.players[1];
    const bot2 = engine.players[2];
    human.stood = false;
    human.itemsUsedThisTurn = 0;
    bot1.busted = true;
    bot2.busted = false;
    human.inventory = ['HANDCUFFS'];

    // Explicit cuff on busted bot1 must fail
    assert.equal(engine.useItem('human', 0, 'bot-1'), false);
    // Auto-select cuff with only 1 non-busted opponent cuffs bot2 cleanly
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(bot1.handcuffed, false);
    assert.equal(bot2.handcuffed, true);
  });

  it('auto-stands on 21 and emits CARDS_SYNCHRONIZED when RIGGED_DICE locks hand to 21 (Bug 2 fix)', () => {
    const events = new EventBus();
    let syncedCards = null;
    let perfect21 = false;
    events.on('CARDS_SYNCHRONIZED', ({ cards }) => {
      syncedCards = cards;
    });
    events.on('PERFECT_21', () => {
      perfect21 = true;
    });

    // RNG that always rolls 6 for RIGGED_DICE
    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: () => 0.95 });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3 });

    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    const human = engine.players[0];
    human.stood = false;
    human.hp = human.maxHp; // Full HP -> dice roll 6 locks hand to exact 21!
    human.itemsUsedThisTurn = 0;
    human.inventory = ['RIGGED_DICE'];

    assert.equal(engine.useItem('human', 0), true);
    assert.equal(calculateHandScore(human.cards).total, 21);
    assert.equal(human.stood, true);
    assert.equal(perfect21, true);
    assert.ok(syncedCards && syncedCards.length === 2);
  });

  it('fools a human opponent using MAGNIFIER when a bot sprays FAKE_PAINT (Bug 3 fix)', () => {
    const engine = new GameEngine(new EventBus(), { timings: INSTANT_TIMINGS, rng: makeSeededRng(606) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3 });

    const human = engine.players[0];
    const bot1 = engine.players[1];
    engine.shells = ['LIVE', 'BLANK'];

    // Bot 1 paints the LIVE shell
    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 1;
    bot1.stood = false;
    bot1.itemsUsedThisTurn = 0;
    bot1.inventory = ['FAKE_PAINT'];
    assert.equal(engine.useItem('bot-1', 0), true);

    // Human peeks with MAGNIFIER -> must be fooled into reading BLANK!
    engine.currentTurnIndex = 0;
    human.stood = false;
    human.itemsUsedThisTurn = 0;
    human.knownCurrentShell = null;
    human.inventory = ['MAGNIFIER'];
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(human.knownCurrentShell, 'BLANK');
  });

  it('supports ADRENALINE item stealing, Procedural Character Generator, and Player Talking', () => {
    const events = new EventBus();
    let dialogueEvent = null;
    events.on('BOT_DIALOGUE', (payload) => {
      dialogueEvent = payload;
    });

    const app = generateCharacterAppearance(12345, 0, false, 'ACE');
    assert.equal(app.codename, 'ACE');
    assert.ok(app.voicePitchHz >= 95 && app.voicePitchHz <= 240);

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(707) });
    engine.initGame({ playerName: 'ACE', totalPlayers: 2, startingHp: 3, humanPlayers: 2, playerSeed: 12345 });
    assert.equal(engine.players[0].isBot, false);
    assert.equal(engine.players[1].isBot, false);
    assert.ok(engine.players[0].appearance.maskStyle);

    // Player talking emits BOT_DIALOGUE with isHuman: true
    assert.equal(engine.playerSay('human', 'IT IS LIVE!'), true);
    assert.equal(dialogueEvent?.isHuman, true);
    assert.equal(dialogueEvent?.text, 'IT IS LIVE!');

    // Adrenaline steals an item from opponent
    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    engine.players[0].stood = false;
    engine.players[0].itemsUsedThisTurn = 0;
    engine.players[0].inventory = ['ADRENALINE'];
    engine.players[1].inventory = ['SAW'];
    assert.equal(engine.useItem('human', 0, 'human-2'), true);
    assert.deepEqual(engine.players[0].inventory, ['SAW']);
    assert.deepEqual(engine.players[1].inventory, []);
  });

  it('triggers Extra Combat (Coward Roulette) and Extra Round (THE WARDEN overtime boss)', () => {
    const events = new EventBus();
    let wardenSpawned = false;
    events.on('EXTRA_ROUND_BOSS_ENTERED', ({ boss }) => {
      if (boss.id === 'bot-warden') wardenSpawned = true;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(808) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 3, startingHp: 2, enableExtraRound: true });

    // Setup Coward Roulette: human wins with 20, bot-1 has 18 (target), bot-2 cowarded on 12 (<16)!
    engine.phase = 'TURRET_CONTROL';
    engine.turretControllerId = 'human';
    engine.players[0].cards = [{ rank: 'K', suit: 'S' }, { rank: 'Q', suit: 'H' }];
    engine.players[0].stood = true;
    engine.players[1].cards = [{ rank: '10', suit: 'S' }, { rank: '8', suit: 'H' }];
    engine.players[1].stood = true;
    engine.players[2].cards = [{ rank: '7', suit: 'S' }, { rank: '5', suit: 'H' }];
    engine.players[2].stood = true;
    engine.shells = ['BLANK', 'LIVE', 'BLANK', 'LIVE'];

    const bot2HpBefore = engine.players[2].hp;
    engine.executeTurretShot('human', 'bot-1');
    // bot-1 took BLANK -> 3 survivors remain -> Coward Roulette fires LIVE at bot-2!
    assert.equal(engine.players[2].hp, bot2HpBefore - 1);

    // Eliminate all bots -> Extra Round spawns THE WARDEN instead of ending immediately!
    engine.players[1].hp = 0;
    engine.players[1].eliminated = true;
    engine.players[2].hp = 0;
    engine.players[2].eliminated = true;
    engine.phase = 'PLAYER_TURN';
    engine.completeRound();
    assert.equal(wardenSpawned, true);
    assert.equal(engine.extraRoundTriggered, true);
    assert.ok(engine.players.some((p) => p.id === 'bot-warden' && !p.eliminated));
  });
});
