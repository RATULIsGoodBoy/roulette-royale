import { calculateHandScore, GameEngine } from './GameEngine.ts';
import type { BotArchetype, BotReactionMood, ItemId, PlayerState } from './Types.ts';

// Ultra-short, punchy noir barks (2–5 words max so table talk stays snappy!)
const DIALOGUE_LINES: Record<BotArchetype, Record<'calm' | 'panic' | 'taunt' | 'cower' | 'celebrate', string[]>> = {
  AGGRESSIVE: {
    calm: ['Deal.', 'Turret is mine.', 'Bring it.'],
    panic: ['One HP. Still lethal.', 'Pull it!'],
    taunt: ['Eat brass.', 'Dead to rights.', 'Lights out.'],
    cower: ['Watch it!', 'Not me!'],
    celebrate: ['Pure steel.', 'Click! My turn.'],
  },
  TACTICAL: {
    calm: ['Odds locked.', 'Holding.', 'Calculated.'],
    panic: ['Bad odds.', 'Critical HP.'],
    taunt: ['Counted every shell.', 'Checkmate.'],
    cower: ['Suboptimal!', 'Ducking!'],
    celebrate: ['As predicted.', 'Clean math.'],
  },
  CAUTIOUS: {
    calm: ['I hold.', 'Staying alive.', 'Quiet table.'],
    panic: ['Be blank...', 'Please click...'],
    taunt: ['Greed kills.', 'Your mistake.'],
    cower: ['NOT ME!', 'Aim elsewhere!'],
    celebrate: ['Still breathing!', 'Blank!'],
  },
  HIGH_ROLLER: {
    calm: ['All in.', 'Let’s spin.', 'High stakes.'],
    panic: ['Double or nothing!', 'Madness!'],
    taunt: ['Say cheese.', 'Watch this.'],
    cower: ['Easy there!', 'Watch the suit!'],
    celebrate: ['Too slick!', 'Extra shot!'],
  },
};

export class BotAI {
  private engine: GameEngine;
  private unsubs: (() => void)[] = [];
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private timerEpoch = 0;
  private actionDelayMs: number;
  private rng: () => number;

  constructor(engine: GameEngine, options?: { actionDelayMs?: number; rng?: () => number }) {
    this.engine = engine;
    this.actionDelayMs = options?.actionDelayMs ?? 1250;
    this.rng = options?.rng ?? Math.random;
    this.bindEvents();
  }

  private bindEvents(): void {
    this.unsubs.push(
      this.engine.events.on('TURN_STARTED', ({ player }) => {
        if (!player.isBot) return;
        this.scheduleTurnDecision(player.id);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('TURRET_BOT_DECISION', ({ controllerId, canShootSelf }) => {
        this.scheduleTurretDecision(controllerId, canShootSelf);
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_AIMING', ({ targetId, isSelfShot }) => {
        const target = this.engine.getPlayerById(targetId);
        if (target && target.isBot && !isSelfShot) {
          this.emitBark(target, 'cower');
        }
      }),
    );

    this.unsubs.push(
      this.engine.events.on('REVOLVER_FIRED', ({ targetId, shell, eliminated }) => {
        const target = this.engine.getPlayerById(targetId);
        if (target && target.isBot && !eliminated && shell === 'BLANK') {
          this.emitBark(target, 'celebrate');
        }
      }),
    );

    // Bots occasionally bark back when a human player talks at the table!
    this.unsubs.push(
      this.engine.events.on('BOT_DIALOGUE', ({ isHuman }) => {
        if (!isHuman || this.actionDelayMs <= 0) return;
        if (this.rng() > 0.48) return;
        const aliveBots = this.engine.getActivePlayers().filter((p) => p.isBot);
        if (aliveBots.length === 0) return;
        const responder = aliveBots[Math.floor(this.rng() * aliveBots.length)];
        this.schedule(() => {
          if (responder.eliminated || this.engine.phase === 'GAME_OVER' || this.engine.phase === 'LOBBY') return;
          this.emitBark(responder, this.rng() < 0.65 ? 'taunt' : 'calm', true);
        }, 620);
      }),
    );
  }

  destroy(): void {
    this.timerEpoch += 1;
    for (const unsub of this.unsubs) unsub();
    this.unsubs = [];
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
  }

  private schedule(fn: () => void, ms: number): void {
    const epoch = this.timerEpoch;
    const runWhenReady = (): void => {
      if (epoch !== this.timerEpoch) return;
      if (!this.engine.isStepBarrierBusy()) {
        fn();
        return;
      }
      void this.engine.waitForStepBarrier().then(() => {
        if (epoch !== this.timerEpoch) return;
        fn();
      });
    };

    if (ms <= 0) {
      runWhenReady();
      return;
    }
    const id = setTimeout(() => {
      this.timers.delete(id);
      runWhenReady();
    }, ms);
    this.timers.add(id);
  }

  private emitBark(bot: PlayerState, mood: BotReactionMood, force = false): void {
    const key = mood === 'hit' || mood === 'dead' ? 'panic' : mood;
    const pool = DIALOGUE_LINES[bot.archetype][key];
    if (!pool || pool.length === 0) return;
    if (!force && mood === 'calm' && this.rng() > 0.38) return;
    const text = pool[Math.floor(this.rng() * pool.length)];
    this.engine.events.emit('BOT_DIALOGUE', {
      playerId: bot.id,
      seatIndex: bot.seatIndex,
      text,
      mood,
      isHuman: false,
    });
  }

  private estimateBustProbability(bot: PlayerState): number {
    const hs = calculateHandScore(bot.cards);
    if (hs.total <= 11 || hs.isSoft) return 0;
    const margin = 21 - hs.total;
    const shoe = this.engine.getShoeRemainingCards();
    if (shoe.length === 0) return Math.min(1, Math.max(0, (hs.total - 11) / 10));

    let bustCards = 0;
    for (const c of shoe) {
      if (c.rank === 'JOKER' || c.rank === 'A') continue;
      const val = c.rank === 'K' || c.rank === 'Q' || c.rank === 'J' ? 10 : Number.parseInt(c.rank, 10);
      if (val > margin) bustCards += 1;
    }
    return bustCards / shoe.length;
  }

  private scheduleTurnDecision(botId: string): void {
    const bot = this.engine.getPlayerById(botId);
    if (!bot || bot.eliminated || bot.stood || bot.busted) return;

    const delay = bot.panic ? Math.round(this.actionDelayMs * 0.65) : this.actionDelayMs;
    this.schedule(() => this.takeTurnAction(botId), delay);
  }

  private takeTurnAction(botId: string): void {
    if (this.engine.phase !== 'PLAYER_TURN') return;
    const bot = this.engine.getCurrentPlayer();
    if (!bot || bot.id !== botId || !bot.isBot || bot.eliminated || bot.stood || bot.busted) return;

    const hs = calculateHandScore(bot.cards);
    const score = hs.total;
    const shellCounts = this.engine.getShellCounts();
    const liveProb = shellCounts.total > 0 ? shellCounts.live / shellCounts.total : 0.5;
    const bustProb = this.estimateBustProbability(bot);
    const isBrutal = this.engine.difficulty === 'BRUTAL' || bot.id === 'bot-warden';

    // 1. Smart item deployment & chaining
    if (bot.itemsUsedThisTurn < 2 && bot.inventory.length > 0) {
      const itemMove = this.chooseTurnItem(bot, score, liveProb, bustProb, isBrutal);
      if (itemMove) {
        const used = this.engine.useItem(bot.id, itemMove.index, itemMove.targetId);
        if (used) {
          this.emitBark(bot, bot.panic ? 'panic' : 'taunt');
          if (this.engine.phase === 'PLAYER_TURN' && this.engine.getCurrentPlayer()?.id === bot.id) {
            this.schedule(() => this.takeTurnAction(bot.id), Math.round(this.actionDelayMs * 0.72));
          }
          return;
        }
      }
    }

    // 2. Card-counting & Coward's Roulette aware Hit/Stand decision
    // Bots avoid standing below 16 when 3+ players are alive (Coward's Roulette penalty!)
    const cowardRisk = this.engine.getActivePlayers().length >= 3 && score < 16;
    const maxAcceptableBust =
      bot.archetype === 'AGGRESSIVE'
        ? isBrutal
          ? 0.58
          : 0.52
        : bot.archetype === 'HIGH_ROLLER'
          ? 0.56
          : bot.archetype === 'TACTICAL'
            ? isBrutal
              ? 0.48
              : 0.42
            : 0.32;

    // Account for live-shell danger when risking a bust!
    const livePenalty = bot.knownCurrentShell === 'BLANK' ? -0.25 : bot.knownCurrentShell === 'LIVE' ? 0.2 : (liveProb - 0.5) * 0.22;
    const armorBonus = bot.armor ? -0.2 : 0;
    const effectiveBustRisk = bustProb + livePenalty + armorBonus;

    // Check highest visible rival score so bots push harder when behind!
    const highestVisibleFoe = this.engine
      .getActivePlayers()
      .filter((p) => p.id !== bot.id && !p.busted)
      .reduce((max, p) => {
        const vis = this.engine.getVisibleHandScore(p, bot.id);
        const est = vis.hidden ? vis.total + 8 : vis.total;
        return Math.max(max, Math.min(21, est));
      }, 0);

    const trailingPush = score < highestVisibleFoe && score <= 17 && (isBrutal || bot.archetype !== 'CAUTIOUS');

    const shouldHit =
      hs.isSoft
        ? score <= 17
        : score <= 11 ||
          (cowardRisk && effectiveBustRisk < maxAcceptableBust + 0.14) ||
          (trailingPush && effectiveBustRisk < maxAcceptableBust + 0.08) ||
          (score < 19 && effectiveBustRisk < maxAcceptableBust);

    if (bot.panic) {
      this.emitBark(bot, 'panic');
    } else {
      this.emitBark(bot, 'calm');
    }

    if (shouldHit) {
      this.engine.playerHit(bot.id);
    } else {
      this.engine.playerStand(bot.id);
    }
  }

  private chooseTurnItem(
    bot: PlayerState,
    score: number,
    liveProb: number,
    bustProb: number,
    isBrutal: boolean,
  ): { index: number; targetId?: string } | null {
    const find = (id: ItemId) => bot.inventory.indexOf(id);

    // Defensive items first
    const magnetIdx = find('REVERSE_MAGNET');
    if (magnetIdx !== -1 && !bot.reverseMagnet) return { index: magnetIdx };

    const kevIdx = find('KEVLAR');
    if (kevIdx !== -1 && !bot.armor && (bot.hp <= 2 || liveProb >= 0.45 || isBrutal)) {
      return { index: kevIdx };
    }

    // Adrenaline steal: strip armor/items from the strongest opponent!
    const adrIdx = find('ADRENALINE');
    if (adrIdx !== -1 && bot.inventory.length <= 3) {
      const richFoes = this.engine
        .getActivePlayers()
        .filter((p) => p.id !== bot.id && p.inventory.length > 0)
        .sort((a, b) => b.inventory.length - a.inventory.length);
      if (richFoes.length > 0) {
        return { index: adrIdx, targetId: richFoes[0].id };
      }
    }

    // Intel
    const magIdx = find('MAGNIFIER');
    if (magIdx !== -1 && bot.knownCurrentShell === null) return { index: magIdx };

    // Eject known LIVE shell before taking a risky hit!
    const beerIdx = find('BEER');
    if (beerIdx !== -1 && bot.knownCurrentShell === 'LIVE' && bustProb >= 0.35 && score < 17) {
      return { index: beerIdx };
    }

    // Rigged Dice when hurt or stuck on a weak hand
    const diceIdx = find('RIGGED_DICE');
    if (diceIdx !== -1 && (score < 16 || bot.hp < bot.maxHp)) return { index: diceIdx };

    // Bug 1 fix: NEVER cuff already-busted players! Target highest active non-busted threat.
    const cuffIdx = find('HANDCUFFS');
    if (cuffIdx !== -1) {
      const foes = this.engine
        .getActivePlayers()
        .filter((p) => p.id !== bot.id && !p.handcuffed && !p.busted)
        .sort((a, b) => {
          const sa = this.engine.getVisibleHandScore(a, bot.id).total + (a.isBot ? 0 : 2);
          const sb = this.engine.getVisibleHandScore(b, bot.id).total + (b.isBot ? 0 : 2);
          return sb - sa;
        });
      if (foes.length > 0) return { index: cuffIdx, targetId: foes[0].id };
    }

    const paintIdx = find('FAKE_PAINT');
    if (paintIdx !== -1 && (isBrutal || this.rng() < 0.65)) return { index: paintIdx };

    const panicIdx = find('PANIC_BUTTON');
    if (
      panicIdx !== -1 &&
      (bot.knownCurrentShell === 'LIVE' || (liveProb >= 0.55 && (bot.archetype === 'HIGH_ROLLER' || bot.archetype === 'AGGRESSIVE')))
    ) {
      return { index: panicIdx };
    }

    return null;
  }

  private scheduleTurretDecision(controllerId: string, canShootSelf: boolean, delayScale = 1.0): void {
    const bot = this.engine.getPlayerById(controllerId);
    if (!bot || !bot.isBot || bot.eliminated) return;

    this.schedule(() => {
      if (this.engine.phase !== 'TURRET_CONTROL' || this.engine.turretControllerId !== bot.id) return;

      const counts = this.engine.getShellCounts();
      const blankProb = counts.total > 0 ? counts.blank / counts.total : 0.5;
      const liveProb = 1 - blankProb;

      // Smart Turret-Phase item chaining (uses all eligible turret items!)
      if (bot.itemsUsedThisTurn < 2) {
        const adrIdx = bot.inventory.indexOf('ADRENALINE');
        if (adrIdx !== -1 && bot.inventory.length <= 3) {
          const richFoes = this.engine.getActivePlayers().filter((p) => p.id !== bot.id && p.inventory.length > 0);
          if (richFoes.length > 0 && this.engine.useItem(bot.id, adrIdx, richFoes[0].id)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.5);
            return;
          }
        }

        const magIdx = bot.inventory.indexOf('MAGNIFIER');
        if (magIdx !== -1 && bot.knownCurrentShell === null) {
          if (this.engine.useItem(bot.id, magIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.5);
            return;
          }
        }

        const kevIdx = bot.inventory.indexOf('KEVLAR');
        if (kevIdx !== -1 && !bot.armor && bot.hp <= 2) {
          if (this.engine.useItem(bot.id, kevIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.5);
            return;
          }
        }

        const magDefIdx = bot.inventory.indexOf('REVERSE_MAGNET');
        if (magDefIdx !== -1 && !bot.reverseMagnet) {
          if (this.engine.useItem(bot.id, magDefIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.5);
            return;
          }
        }

        // Bug 3 fix: bots no longer cheat by reading engine.shellDisguised!
        const invIdx = bot.inventory.indexOf('INVERTER');
        if (invIdx !== -1 && bot.knownCurrentShell === 'BLANK' && !canShootSelf) {
          if (this.engine.useItem(bot.id, invIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.5);
            return;
          }
        }

        // Eject a known BLANK with BEER if self-shot is already spent and another live shell remains!
        const beerIdx = bot.inventory.indexOf('BEER');
        if (beerIdx !== -1 && bot.knownCurrentShell === 'BLANK' && !canShootSelf && counts.live > 0) {
          if (this.engine.useItem(bot.id, beerIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.5);
            return;
          }
        }

        const sawIdx = bot.inventory.indexOf('SAW');
        if (sawIdx !== -1 && !bot.sawed && (bot.knownCurrentShell === 'LIVE' || (bot.knownCurrentShell === null && liveProb >= 0.65))) {
          if (this.engine.useItem(bot.id, sawIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.5);
            return;
          }
        }
      }

      // Decide whether to gamble on a Self-Shot for Extra Shot!
      const wantsSelfShot =
        canShootSelf &&
        (bot.knownCurrentShell === 'BLANK' ||
          (bot.knownCurrentShell === null &&
            ((bot.archetype === 'HIGH_ROLLER' && blankProb >= 0.55) || blankProb >= 0.68)));

      if (wantsSelfShot) {
        this.emitBark(bot, 'taunt', true);
        this.engine.executeTurretShot(bot.id, bot.id);
        return;
      }

      // Threat-weighted target selection: avoid reverseMagnet, prioritize un-armored low-HP threats!
      const foes = this.engine.getActivePlayers().filter((p) => p.id !== bot.id);
      if (foes.length === 0) return;

      const noMagnetFoes = foes.filter((f) => !f.reverseMagnet);
      const pool = noMagnetFoes.length > 0 ? noMagnetFoes : foes;
      const scored = [...pool].sort((a, b) => {
        const threatA = (a.armor ? -2 : 0) + (5 - a.hp) * 2 + (!a.isBot && this.engine.difficulty === 'BRUTAL' ? 1.5 : 0);
        const threatB = (b.armor ? -2 : 0) + (5 - b.hp) * 2 + (!b.isBot && this.engine.difficulty === 'BRUTAL' ? 1.5 : 0);
        return threatB - threatA;
      });
      const target =
        bot.archetype === 'HIGH_ROLLER' && this.rng() < 0.35
          ? pool[Math.floor(this.rng() * pool.length)]
          : scored[0];

      this.emitBark(bot, 'taunt', true);
      this.engine.executeTurretShot(bot.id, target.id);
    }, Math.round(this.actionDelayMs * delayScale));
  }
}
