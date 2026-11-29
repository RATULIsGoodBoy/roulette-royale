import { calculateHandScore, GameEngine } from './GameEngine.ts';
import type { BotArchetype, ItemId, PlayerState } from './Types.ts';

const DIALOGUE_LINES: Record<BotArchetype, { calm: string[]; panic: string[]; taunt: string[] }> = {
  AGGRESSIVE: {
    calm: ['Deal it fast. I smell blood.', 'Raise the stakes. Pull the hammer.', 'No mercy at this table.'],
    panic: ['One bullet left? Bring it!', 'My hands aren’t shaking. Yours are!', 'All in. Do or die!'],
    taunt: ['Check your pulse, debtor.', 'You’re sitting on dead cards.', 'Sawed-off says goodnight.'],
  },
  TACTICAL: {
    calm: ['Odds are 60/40. Calculating.', 'Card count favors a stand.', 'Every shell tells a story.'],
    panic: ['Variance is unacceptable...', 'Recalculating survival margin.', 'Must optimize the chamber.'],
    taunt: ['Statistically, you’re already dead.', 'Predictable move.', 'I tracked every shell.'],
  },
  CAUTIOUS: {
    calm: ['Play it safe. Stay breathing.', 'I’ll hold right here.', 'Let the reckless ones bleed.'],
    panic: ['God... please be a blank...', 'Don’t aim that thing at me!', 'I just want out of this room!'],
    taunt: ['Greed kills faster than lead.', 'Should have stood.', 'Patience wins the Black Room.'],
  },
  HIGH_ROLLER: {
    calm: ['Style over survival, darling.', 'Let’s make this interesting.', 'House always blinks first.'],
    panic: ['Double or nothing, baby!', 'Not how I planned to cash out!', 'Spin it! Fortune loves madness!'],
    taunt: ['Nice try, amateur.', 'Watch how a pro handles brass.', 'Your debt is my entertainment.'],
  },
};

export class BotAI {
  private engine: GameEngine;
  private unsubs: (() => void)[] = [];
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private actionDelayMs: number;
  private rng: () => number;

  constructor(engine: GameEngine, options?: { actionDelayMs?: number; rng?: () => number }) {
    this.engine = engine;
    this.actionDelayMs = options?.actionDelayMs ?? 950;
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
      this.engine.events.on('SHOWDOWN_BOT_STEP', ({ shooter }) => {
        if (!shooter.isBot) return;
        this.scheduleShowdownTarget(shooter.id);
      }),
    );
  }

  destroy(): void {
    for (const unsub of this.unsubs) unsub();
    this.unsubs = [];
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
  }

  private schedule(fn: () => void, ms: number): void {
    if (ms <= 0) {
      fn();
      return;
    }
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  private emitBark(bot: PlayerState, mood: 'calm' | 'panic' | 'taunt'): void {
    if (this.rng() > 0.55 && mood === 'calm') return;
    const pool = DIALOGUE_LINES[bot.archetype][mood];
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

    const delay = bot.panic ? Math.round(this.actionDelayMs * 0.65) : this.actionDelayMs;
    this.schedule(() => this.takeTurnAction(botId), delay);
  }

  private takeTurnAction(botId: string): void {
    if (this.engine.phase !== 'PLAYER_TURN') return;
    const bot = this.engine.getCurrentPlayer();
    if (!bot || bot.id !== botId || !bot.isBot || bot.eliminated || bot.stood || bot.busted) return;

    const score = calculateHandScore(bot.cards).total;
    const shellCounts = this.engine.getShellCounts();
    const liveProb = shellCounts.total > 0 ? shellCounts.live / shellCounts.total : 0.5;

    // Step 1: Consider using a tactical item (up to 2 per turn)
    if (bot.itemsUsedThisTurn < 2 && bot.inventory.length > 0) {
      const itemMove = this.chooseItemMove(bot, score, liveProb);
      if (itemMove) {
        const used = this.engine.useItem(bot.id, itemMove.index, itemMove.targetId);
        if (used) {
          this.emitBark(bot, bot.panic ? 'panic' : 'taunt');
          // Continue turn after brief pause for 3D item animation
          this.schedule(() => this.takeTurnAction(bot.id), Math.round(this.actionDelayMs * 0.8));
          return;
        }
      }
    }

    // Step 2: Decide HIT vs STAND based on archetype, HP panic, tilt, and card score
    let threshold = 17;
    if (bot.panic) {
      if (bot.archetype === 'AGGRESSIVE') threshold = this.rng() > 0.45 ? 19 : 14;
      else if (bot.archetype === 'CAUTIOUS') threshold = 13;
      else if (bot.archetype === 'HIGH_ROLLER') threshold = 18;
      else threshold = 17;
      this.emitBark(bot, 'panic');
    } else {
      switch (bot.archetype) {
        case 'AGGRESSIVE':
          threshold = bot.tilt ? 19 : 18;
          break;
        case 'TACTICAL':
          threshold = liveProb >= 0.6 ? 17 : 16;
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

    // Respect Burner Phone shoe intel if available!
    if (bot.knownNextCard) {
      const simulated = calculateHandScore([...bot.cards, bot.knownNextCard]).total;
      if (simulated <= 21) {
        this.engine.playerHit(bot.id);
        return;
      } else {
        this.engine.playerStand(bot.id);
        return;
      }
    }

    if (score < threshold) {
      this.engine.playerHit(bot.id);
    } else {
      this.engine.playerStand(bot.id);
    }
  }

  private chooseItemMove(
    bot: PlayerState,
    score: number,
    liveProb: number,
  ): { index: number; targetId?: string } | null {
    const findItem = (id: ItemId) => bot.inventory.indexOf(id);

    // 1. Always equip Kevlar if unarmored and HP <= 2
    const kevIdx = findItem('KEVLAR');
    if (kevIdx !== -1 && !bot.armor && (bot.hp <= 2 || liveProb >= 0.5)) {
      return { index: kevIdx };
    }

    // 2. Use Magnifier or Burner Phone if we don't know current chamber
    const magIdx = findItem('MAGNIFIER');
    if (magIdx !== -1 && bot.knownCurrentShell === null) {
      return { index: magIdx };
    }

    const phoneIdx = findItem('BURNER_PHONE');
    if (phoneIdx !== -1 && !bot.knownFutureShell && !bot.knownNextCard) {
      return { index: phoneIdx };
    }

    // 3. Handcuff highest-scoring active un-cuffed opponent
    const cuffIdx = findItem('HANDCUFFS');
    if (cuffIdx !== -1) {
      const opponents = this.engine
        .getActivePlayers()
        .filter((p) => p.id !== bot.id && !p.handcuffed)
        .sort((a, b) => calculateHandScore(b.cards).total - calculateHandScore(a.cards).total);
      if (opponents.length > 0) {
        return { index: cuffIdx, targetId: opponents[0].id };
      }
    }

    // 4. If we know current shell is LIVE and we hold a strong hand (>=17), saw barrel!
    const sawIdx = findItem('SAW');
    if (sawIdx !== -1 && !bot.sawed && (bot.knownCurrentShell === 'LIVE' || (score >= 18 && liveProb >= 0.55))) {
      return { index: sawIdx };
    }

    // 5. If we know current shell is BLANK and we hold a strong hand (>=18), invert it to LIVE
    const invIdx = findItem('INVERTER');
    if (invIdx !== -1 && bot.knownCurrentShell === 'BLANK' && score >= 18) {
      return { index: invIdx };
    }

    // 6. If we know current shell is LIVE and our hand is weak (<15), Beer-eject it
    const beerIdx = findItem('BEER');
    if (beerIdx !== -1 && bot.knownCurrentShell === 'LIVE' && score < 15) {
      return { index: beerIdx };
    }

    // 7. Cylinder Spin if High Roller is panicking or odds look bad
    const spinIdx = findItem('CYLINDER_SPIN');
    if (spinIdx !== -1 && bot.knownCurrentShell === null && bot.archetype === 'HIGH_ROLLER' && this.rng() < 0.4) {
      return { index: spinIdx };
    }

    return null;
  }

  private scheduleShowdownTarget(botId: string): void {
    const bot = this.engine.getPlayerById(botId);
    if (!bot || bot.eliminated) return;

    const opponents = this.engine.getActivePlayers().filter((p) => p.id !== bot.id);
    if (opponents.length === 0) return;

    // Pick target: Tactical targets lowest HP / highest score; Aggressive prefers Human or highest HP
    let target = opponents[0];
    if (bot.archetype === 'TACTICAL') {
      target = [...opponents].sort((a, b) => a.hp - b.hp || calculateHandScore(b.cards).total - calculateHandScore(a.cards).total)[0];
    } else if (bot.archetype === 'AGGRESSIVE') {
      const human = opponents.find((p) => !p.isBot);
      target = human && this.rng() < 0.7 ? human : opponents[Math.floor(this.rng() * opponents.length)];
    } else {
      target = [...opponents].sort((a, b) => calculateHandScore(b.cards).total - calculateHandScore(a.cards).total)[0];
    }

    this.emitBark(bot, 'taunt');
    this.schedule(() => {
      if (this.engine.phase === 'SHOWDOWN') {
        this.engine.executeShowdownAttack(bot.id, target.id);
      }
    }, Math.round(this.actionDelayMs * 0.8));
  }
}
