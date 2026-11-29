import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BotAI } from '../src/core/BotAI.ts';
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
});
