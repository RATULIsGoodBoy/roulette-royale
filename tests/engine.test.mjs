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

describe('BLACK ROOM v2.0 — Core GameEngine & BotAI', () => {
  it('calculates Blackjack hand scores including multi-Ace soft/hard reduction and Blackjack 21', () => {
    const bj = calculateHandScore([
      { rank: 'A', suit: 'S' },
      { rank: 'K', suit: 'H' },
    ]);
    assert.equal(bj.total, 21);
    assert.equal(bj.isSoft, true);
    assert.equal(bj.isBlackjack, true);

    const multiAce = calculateHandScore([
      { rank: 'A', suit: 'S' },
      { rank: 'A', suit: 'D' },
      { rank: '9', suit: 'C' },
      { rank: '5', suit: 'H' },
    ]);
    assert.equal(multiAce.total, 16);
    assert.equal(multiAce.isSoft, false);
    assert.equal(multiAce.isBlackjack, false);

    const bust = calculateHandScore([
      { rank: 'K', suit: 'S' },
      { rank: 'Q', suit: 'D' },
      { rank: '5', suit: 'C' },
    ]);
    assert.equal(bust.total, 25);
  });

  it('initializes table, generates balanced shell batch (>=1 LIVE and >=1 BLANK), and auto-reloads empty cylinder', () => {
    const events = new EventBus();
    let autoReloaded = false;
    events.on('CHAMBER_AUTO_RELOAD', () => {
      autoReloaded = true;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(7) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 4, startingHp: 3, startingDebt: 100_000 });

    assert.equal(engine.players.length, 4);
    assert.equal(engine.players[0].name, 'RATUL');
    assert.equal(engine.players[0].isBot, false);
    assert.equal(engine.players[1].isBot, true);

    const counts = engine.getShellCounts();
    assert.ok(counts.live >= 1, 'must have at least 1 LIVE shell');
    assert.ok(counts.blank >= 1, 'must have at least 1 BLANK shell');

    // Empty the cylinder and trigger fireRevolver -> must auto-reload without crashing
    engine.shells = [];
    const res = engine.fireRevolver('human', 'bot-1', false);
    assert.equal(autoReloaded, true);
    assert.ok(res.shell === 'LIVE' || res.shell === 'BLANK');
  });

  it('supports all 8 tactical items with exact effects and turn limits', () => {
    const events = new EventBus();
    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(99) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 3, startingHp: 3, startingDebt: 100_000 });

    // Force deterministic human turn
    engine.phase = 'PLAYER_TURN';
    engine.currentTurnIndex = 0;
    const human = engine.players[0];
    human.stood = false;
    human.busted = false;
    human.itemsUsedThisTurn = 0;
    engine.shells = ['LIVE', 'BLANK', 'LIVE'];

    // 1. MAGNIFIER + 2. INVERTER
    human.inventory = ['MAGNIFIER', 'INVERTER', 'SAW'];
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(human.knownCurrentShell, 'LIVE');

    assert.equal(engine.useItem('human', 0), true); // INVERTER flips LIVE -> BLANK
    assert.equal(engine.shells[0], 'BLANK');
    assert.equal(human.knownCurrentShell, 'BLANK');

    // Max 2 items per turn guard
    assert.equal(engine.useItem('human', 0), false);

    // Reset turn counter and test SAW + KEVLAR
    human.itemsUsedThisTurn = 0;
    human.inventory = ['SAW', 'KEVLAR'];
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(human.sawed, true);
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(human.armor, true);

    // Test sawed-off 2x damage vs Kevlar (-1 blocked = 1 net damage)
    engine.shells = ['LIVE', 'BLANK'];
    const bot1 = engine.players[1];
    bot1.armor = true;
    const hpBefore = bot1.hp;
    const shot = engine.fireRevolver('human', 'bot-1', false);
    assert.equal(shot.damage, 1);
    assert.equal(bot1.hp, hpBefore - 1);
    assert.equal(bot1.armor, false);
    assert.equal(human.sawed, false);

    // Test BEER + BURNER_PHONE + CYLINDER_SPIN + HANDCUFFS
    human.itemsUsedThisTurn = 0;
    engine.shells = ['LIVE', 'BLANK', 'LIVE'];
    human.inventory = ['BEER', 'BURNER_PHONE'];
    assert.equal(engine.useItem('human', 0), true); // Beer ejects LIVE
    assert.equal(engine.shells.length, 2);
    assert.equal(engine.useItem('human', 0), true); // Burner phone reveals shell #2
    assert.ok(human.knownFutureShell !== null);

    human.itemsUsedThisTurn = 0;
    human.inventory = ['CYLINDER_SPIN', 'HANDCUFFS'];
    assert.equal(engine.useItem('human', 0), true);
    assert.equal(human.knownFutureShell, null);
    assert.equal(engine.useItem('human', 0, 'bot-1'), true);
    assert.equal(engine.players[1].handcuffed, true);
  });

  it('applies Math + RNG Bust penalty (-1 HP + mandatory Blind Fire)', () => {
    const events = new EventBus();
    let bustedFired = false;
    let blindFired = false;
    events.on('PLAYER_BUSTED', () => {
      bustedFired = true;
    });
    events.on('REVOLVER_FIRED', ({ isSelfShot }) => {
      if (isSelfShot) blindFired = true;
    });

    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(11) });
    engine.initGame({ playerName: 'RATUL', totalPlayers: 2, startingHp: 3, startingDebt: 100_000 });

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

    // Force next hit to bust (score 20 + >=2 => >21 unless A, so set 20 with two 10s and hit until bust)
    engine.playerHit('human');
    if (!human.busted) {
      // Only happens if an Ace was drawn for 21
      assert.equal(calculateHandScore(human.cards).total, 21);
    } else {
      assert.equal(bustedFired, true);
      assert.equal(blindFired, true);
      assert.equal(human.hp, 2); // -1 HP bust penalty, blank blind fire dealt 0
    }
  });

  it('advances cleanly across multiple rounds (Round 1 -> Round 2 -> Round 3) without ever hanging', () => {
    const events = new EventBus();
    const engine = new GameEngine(events, { timings: INSTANT_TIMINGS, rng: makeSeededRng(1234) });
    const botAI = new BotAI(engine, { actionDelayMs: 0, rng: makeSeededRng(5678) });

    engine.initGame({ playerName: 'RATUL', totalPlayers: 3, startingHp: 4, startingDebt: 100_000 });

    let safety = 0;
    while (engine.round < 3 && engine.phase !== 'GAME_OVER' && safety < 50) {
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
    if (engine.phase !== 'GAME_OVER') {
      assert.ok(engine.debt < 100_000, 'Debt should decrease after surviving rounds');
    }

    botAI.destroy();
    engine.destroy();
  });

  it('serializes and restores pure DTO state cleanly without circular references', () => {
    const engine1 = new GameEngine(new EventBus(), { timings: INSTANT_TIMINGS, rng: makeSeededRng(77) });
    engine1.initGame({ playerName: 'RATUL', totalPlayers: 4, startingHp: 3, startingDebt: 100_000 });

    const dto = engine1.getSerializableState();
    const json = JSON.stringify(dto);
    const parsed = JSON.parse(json);

    const engine2 = new GameEngine(new EventBus(), { timings: INSTANT_TIMINGS, rng: makeSeededRng(77) });
    assert.equal(engine2.restoreFromDTO(parsed), true);
    assert.equal(engine2.round, engine1.round);
    assert.equal(engine2.debt, engine1.debt);
    assert.equal(engine2.players.length, engine1.players.length);
    assert.deepEqual(engine2.shells, engine1.shells);
  });
});
