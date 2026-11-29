import { calculateHandScore, GameEngine } from './GameEngine.ts';
import type { BotArchetype, BotReactionMood, ItemId, PlayerState } from './Types.ts';

const DIALOGUE_LINES: Record<BotArchetype, Record<'calm' | 'panic' | 'taunt' | 'cower' | 'celebrate', string[]>> = {
  AGGRESSIVE: {
    calm: ['Deal faster! I want the turret!', 'No mercy in this circle.'],
    panic: ['One HP? Bring it on!', 'My hands aren’t shaking, yours are!'],
    taunt: ['Laser’s on your forehead, pal.', 'Hope you brought Riot Armor!'],
    cower: ['HEY! Watch that barrel!', 'Don’t even think about pulling it!'],
    celebrate: ['HAHA! Pure steel nerves!', 'CLICK! My turn to hunt!'],
  },
  TACTICAL: {
    calm: ['Calculating turret odds...', 'Card math favors a hold.'],
    panic: ['Survival margin critical!', 'Recalculating chamber probability...'],
    taunt: ['Statistically, you’re finished.', 'I counted every brass casing.'],
    cower: ['Wait—that trajectory is suboptimal!', 'Ducking behind the felt!'],
    celebrate: ['Exactly as calculated.', 'Optimal outcome achieved!'],
  },
  CAUTIOUS: {
    calm: ['Staying quiet. Staying alive.', 'I’ll hold right here...'],
    panic: ['Please be a blank... please!', 'I just want out of this room!'],
    taunt: ['Greed triggers the turret!', 'Patience beats brass.'],
    cower: ['NOT ME! AIM AT SOMEONE ELSE!', '*ducks under table* NOPE NOPE NOPE!'],
    celebrate: ['*exhales* Still breathing!!', 'Thank goodness for blanks!'],
  },
  HIGH_ROLLER: {
    calm: ['Let’s make this table chaotic!', 'Style over survival, baby!'],
    panic: ['Double or nothing, let’s spin!', 'Fortune loves absolute madness!'],
    taunt: ['Watch a pro work the laser!', 'Say cheese for the turret!'],
    cower: ['Whoa, careful with the suit!', 'Easy with that red dot, darling!'],
    celebrate: ['WOOHOO! Extra shot, baby!', 'Too slick to click!'],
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
    this.actionDelayMs = options?.actionDelayMs ?? 1500;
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

  private emitBark(bot: PlayerState, mood: BotReactionMood): void {
    const key = mood === 'hit' || mood === 'dead' ? 'panic' : mood;
    const pool = DIALOGUE_LINES[bot.archetype][key];
    if (!pool || pool.length === 0) return;
    if (mood === 'calm' && this.rng() > 0.45) return;
    const text = pool[Math.floor(this.rng() * pool.length)];
    this.engine.events.emit('BOT_DIALOGUE', {
      playerId: bot.id,
      seatIndex: bot.seatIndex,
      text,
      mood,
    });
  }

  private scheduleTurnDecision(botId: string): void {
    const bot = this.engine.getPlayerById(botId);
    if (!bot || bot.eliminated || bot.stood || bot.busted) return;

    const delay = bot.panic ? Math.round(this.actionDelayMs * 0.7) : this.actionDelayMs;
    this.schedule(() => this.takeTurnAction(botId), delay);
  }

  private takeTurnAction(botId: string): void {
    if (this.engine.phase !== 'PLAYER_TURN') return;
    const bot = this.engine.getCurrentPlayer();
    if (!bot || bot.id !== botId || !bot.isBot || bot.eliminated || bot.stood || bot.busted) return;

    const score = calculateHandScore(bot.cards).total;
    const shellCounts = this.engine.getShellCounts();
    const liveProb = shellCounts.total > 0 ? shellCounts.live / shellCounts.total : 0.5;

    // 1. Deploy tactical / chaotic items smartly
    if (bot.itemsUsedThisTurn < 2 && bot.inventory.length > 0) {
      const itemMove = this.chooseTurnItem(bot, score, liveProb);
      if (itemMove) {
        const used = this.engine.useItem(bot.id, itemMove.index, itemMove.targetId);
        if (used) {
          this.emitBark(bot, bot.panic ? 'panic' : 'taunt');
          if (this.engine.phase === 'PLAYER_TURN' && this.engine.getCurrentPlayer()?.id === bot.id) {
            this.schedule(() => this.takeTurnAction(bot.id), Math.round(this.actionDelayMs * 0.85));
          }
          return;
        }
      }
    }

    // 2. Hit or Stand decision
    let threshold = 17;
    if (bot.panic) {
      threshold = bot.archetype === 'CAUTIOUS' ? 14 : bot.archetype === 'AGGRESSIVE' ? 19 : 17;
      this.emitBark(bot, 'panic');
    } else {
      switch (bot.archetype) {
        case 'AGGRESSIVE':
          threshold = 18;
          break;
        case 'TACTICAL':
          threshold = liveProb >= 0.55 ? 16 : 17;
          break;
        case 'CAUTIOUS':
          threshold = 15;
          break;
        case 'HIGH_ROLLER':
          threshold = 16 + Math.floor(this.rng() * 4);
          break;
      }
      this.emitBark(bot, 'calm');
    }

    if (score < threshold) {
      this.engine.playerHit(bot.id);
    } else {
      this.engine.playerStand(bot.id);
    }
  }

  private chooseTurnItem(
    bot: PlayerState,
    score: number,
    liveProb: number,
  ): { index: number; targetId?: string } | null {
    const find = (id: ItemId) => bot.inventory.indexOf(id);

    // Defensive items first
    const magnetIdx = find('REVERSE_MAGNET');
    if (magnetIdx !== -1 && !bot.reverseMagnet) return { index: magnetIdx };

    const kevIdx = find('KEVLAR');
    if (kevIdx !== -1 && !bot.armor && (bot.hp <= 2 || liveProb >= 0.5)) return { index: kevIdx };

    // Intel
    const magIdx = find('MAGNIFIER');
    if (magIdx !== -1 && bot.knownCurrentShell === null) return { index: magIdx };

    // Chaos & Disruption
    const diceIdx = find('RIGGED_DICE');
    if (diceIdx !== -1 && (score < 15 || bot.hp < bot.maxHp)) return { index: diceIdx };

    const cuffIdx = find('HANDCUFFS');
    if (cuffIdx !== -1) {
      const foes = this.engine
        .getActivePlayers()
        .filter((p) => p.id !== bot.id && !p.handcuffed)
        .sort((a, b) => calculateHandScore(b.cards).total - calculateHandScore(a.cards).total);
      if (foes.length > 0) return { index: cuffIdx, targetId: foes[0].id };
    }

    const paintIdx = find('FAKE_PAINT');
    if (paintIdx !== -1 && this.rng() < 0.6) return { index: paintIdx };

    const panicIdx = find('PANIC_BUTTON');
    if (panicIdx !== -1 && (bot.archetype === 'HIGH_ROLLER' || bot.archetype === 'AGGRESSIVE') && this.rng() < 0.5) {
      return { index: panicIdx };
    }

    return null;
  }

  private scheduleTurretDecision(controllerId: string, canShootSelf: boolean, delayScale = 1.0): void {
    const bot = this.engine.getPlayerById(controllerId);
    if (!bot || !bot.isBot || bot.eliminated) return;

    this.schedule(() => {
      if (this.engine.phase !== 'TURRET_CONTROL' || this.engine.turretControllerId !== bot.id) return;

      // Bots use one turret-synergy item at a time so each PA announcement finishes cleanly before aiming!
      if (bot.itemsUsedThisTurn < 2) {
        const magIdx = bot.inventory.indexOf('MAGNIFIER');
        if (magIdx !== -1 && bot.knownCurrentShell === null) {
          if (this.engine.useItem(bot.id, magIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.55);
            return;
          }
        }
        const sawIdx = bot.inventory.indexOf('SAW');
        if (sawIdx !== -1 && !bot.sawed && bot.knownCurrentShell === 'LIVE') {
          if (this.engine.useItem(bot.id, sawIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.55);
            return;
          }
        }
        const invIdx = bot.inventory.indexOf('INVERTER');
        if (invIdx !== -1 && bot.knownCurrentShell === 'BLANK' && !canShootSelf && !this.engine.shellDisguised) {
          if (this.engine.useItem(bot.id, invIdx)) {
            this.scheduleTurretDecision(bot.id, canShootSelf, 0.55);
            return;
          }
        }
      }

      const counts = this.engine.getShellCounts();
      const blankProb = counts.total > 0 ? counts.blank / counts.total : 0.5;

      // Decide whether to gamble on a Self-Shot for Extra Shot!
      // Note: If Fake Blank Paint fooled the bot into thinking it's BLANK, they'll hilariously shoot themselves!
      const wantsSelfShot =
        canShootSelf &&
        (bot.knownCurrentShell === 'BLANK' ||
          (bot.knownCurrentShell === null &&
            ((bot.archetype === 'HIGH_ROLLER' && blankProb >= 0.55) || blankProb >= 0.72)));

      if (wantsSelfShot) {
        this.emitBark(bot, 'taunt');
        this.engine.executeTurretShot(bot.id, bot.id);
        return;
      }

      // Otherwise pick best opponent target (avoid opponents with visible Uno-Reverse Magnet if tactical!)
      const foes = this.engine.getActivePlayers().filter((p) => p.id !== bot.id);
      if (foes.length === 0) return;

      const safeFoes = foes.filter((f) => !f.reverseMagnet);
      const pool = safeFoes.length > 0 && bot.archetype === 'TACTICAL' ? safeFoes : foes;
      const target =
        bot.archetype === 'TACTICAL'
          ? [...pool].sort((a, b) => a.hp - b.hp)[0]
          : pool[Math.floor(this.rng() * pool.length)];

      this.emitBark(bot, 'taunt');
      this.engine.executeTurretShot(bot.id, target.id);
    }, Math.round(this.actionDelayMs * delayScale));
  }
}
