import { EventBus } from './EventBus.ts';
import { Persistence } from './Persistence.ts';
import {
  ALL_ITEM_IDS,
  ITEM_CATALOG,
  type BotArchetype,
  type Card,
  type GameConfig,
  type GamePhase,
  type GameStateDTO,
  type HandScore,
  type ItemId,
  type PlayerState,
  type Rank,
  type ShellType,
  type ShowdownStep,
  type Suit,
} from './Types.ts';

const RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUITS: Suit[] = ['S', 'H', 'D', 'C'];

interface BotProfile {
  name: string;
  archetype: BotArchetype;
  color: string;
}

const BOT_PROFILES: BotProfile[] = [
  { name: 'VIKTOR // THE BUTCHER', archetype: 'AGGRESSIVE', color: '#ef4444' },
  { name: 'SORA // THE ACTUARY', archetype: 'TACTICAL', color: '#38bdf8' },
  { name: 'MAREK // THE RAT', archetype: 'CAUTIOUS', color: '#22c55e' },
  { name: 'VEGA // HIGH ROLLER', archetype: 'HIGH_ROLLER', color: '#f59e0b' },
  { name: 'KAIN // ENFORCER', archetype: 'AGGRESSIVE', color: '#a855f7' },
];

export interface EngineTimings {
  shellLoadDelayMs: number;
  blindFireAutoDelayMs: number;
  showdownStepDelayMs: number;
  aimDelayMs: number;
  roundEndDelayMs: number;
}

const DEFAULT_TIMINGS: EngineTimings = {
  shellLoadDelayMs: 2100,
  blindFireAutoDelayMs: 1100,
  showdownStepDelayMs: 1400,
  aimDelayMs: 850,
  roundEndDelayMs: 2200,
};

export const INSTANT_TIMINGS: EngineTimings = {
  shellLoadDelayMs: 0,
  blindFireAutoDelayMs: 0,
  showdownStepDelayMs: 0,
  aimDelayMs: 0,
  roundEndDelayMs: 0,
};

export function calculateHandScore(cards: Card[]): HandScore {
  let total = 0;
  let acesAsEleven = 0;

  for (const card of cards) {
    if (card.rank === 'A') {
      total += 11;
      acesAsEleven += 1;
    } else if (card.rank === 'K' || card.rank === 'Q' || card.rank === 'J') {
      total += 10;
    } else {
      total += Number.parseInt(card.rank, 10);
    }
  }

  while (total > 21 && acesAsEleven > 0) {
    total -= 10;
    acesAsEleven -= 1;
  }

  return {
    total,
    isSoft: acesAsEleven > 0,
    isBlackjack: cards.length === 2 && total === 21,
  };
}

export class GameEngine {
  readonly events: EventBus;
  private timings: EngineTimings;
  private rng: () => number;
  private timers = new Set<ReturnType<typeof setTimeout>>();

  round = 1;
  debt = 100_000;
  startingDebt = 100_000;
  phase: GamePhase = 'LOBBY';
  currentTurnIndex = 0;
  shells: ShellType[] = [];
  initialShellBatch: ShellType[] = [];
  players: PlayerState[] = [];
  showdownQueue: ShowdownStep[] = [];
  activeShowdownStep: ShowdownStep | null = null;
  pendingTargetPurpose: 'SHOWDOWN_ATTACK' | 'HANDCUFFS' | null = null;
  pendingItemIndex: number | null = null;
  private shoe: Card[] = [];

  constructor(
    events: EventBus = new EventBus(),
    options?: { timings?: Partial<EngineTimings>; rng?: () => number },
  ) {
    this.events = events;
    this.timings = { ...DEFAULT_TIMINGS, ...(options?.timings ?? {}) };
    this.rng = options?.rng ?? Math.random;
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

  clearTimers(): void {
    for (const id of this.timers) {
      clearTimeout(id);
    }
    this.timers.clear();
  }

  destroy(): void {
    this.clearTimers();
  }

  private shuffle<T>(arr: T[]): T[] {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.rng() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  private refillShoe(): void {
    const fresh: Card[] = [];
    // 2 decks in shoe for clean Blackjack rhythm
    for (let deckIdx = 0; deckIdx < 2; deckIdx += 1) {
      for (const suit of SUITS) {
        for (const rank of RANKS) {
          fresh.push({ rank, suit });
        }
      }
    }
    this.shoe = this.shuffle(fresh);
  }

  private drawCard(): Card {
    if (this.shoe.length < 10) {
      this.refillShoe();
    }
    return this.shoe.pop()!;
  }

  peekShoeTop(): Card {
    if (this.shoe.length < 2) {
      this.refillShoe();
    }
    return this.shoe[this.shoe.length - 1];
  }

  private drawRandomItem(): ItemId {
    const idx = Math.floor(this.rng() * ALL_ITEM_IDS.length);
    return ALL_ITEM_IDS[idx];
  }

  generateShellBatch(minCount = 3, maxCount = 6): ShellType[] {
    const count = minCount + Math.floor(this.rng() * (maxCount - minCount + 1));
    // Guarantee at least 1 LIVE and at least 1 BLANK
    const minLive = Math.max(1, Math.floor(count / 3));
    const maxLive = Math.max(minLive, count - 1);
    const liveCount = minLive + Math.floor(this.rng() * (maxLive - minLive + 1));
    const blankCount = count - liveCount;

    const batch: ShellType[] = [];
    for (let i = 0; i < liveCount; i += 1) batch.push('LIVE');
    for (let i = 0; i < blankCount; i += 1) batch.push('BLANK');
    return this.shuffle(batch);
  }

  initGame(config: GameConfig): void {
    this.clearTimers();
    const totalPlayers = Math.max(2, Math.min(6, Math.round(config.totalPlayers)));
    const startingHp = Math.max(2, Math.min(5, Math.round(config.startingHp)));
    const startingDebt = Math.max(25_000, Math.round(config.startingDebt));

    this.round = 1;
    this.debt = startingDebt;
    this.startingDebt = startingDebt;
    this.phase = 'SHELL_LOAD';
    this.currentTurnIndex = 0;
    this.showdownQueue = [];
    this.activeShowdownStep = null;
    this.pendingTargetPurpose = null;
    this.pendingItemIndex = null;
    this.refillShoe();

    const humanName = (config.playerName || 'DEBTOR #01').trim().slice(0, 22) || 'DEBTOR #01';
    const players: PlayerState[] = [
      {
        id: 'human',
        name: humanName,
        seatIndex: 0,
        isBot: false,
        archetype: 'TACTICAL',
        accentColor: '#38bdf8',
        hp: startingHp,
        maxHp: startingHp,
        cards: [],
        inventory: [],
        itemsUsedThisTurn: 0,
        stood: false,
        busted: false,
        eliminated: false,
        handcuffed: false,
        armor: false,
        sawed: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
        knownFutureShell: null,
        knownNextCard: null,
      },
    ];

    for (let i = 1; i < totalPlayers; i += 1) {
      const profile = BOT_PROFILES[(i - 1) % BOT_PROFILES.length];
      players.push({
        id: `bot-${i}`,
        name: profile.name,
        seatIndex: i,
        isBot: true,
        archetype: profile.archetype,
        accentColor: profile.color,
        hp: startingHp,
        maxHp: startingHp,
        cards: [],
        inventory: [],
        itemsUsedThisTurn: 0,
        stood: false,
        busted: false,
        eliminated: false,
        handcuffed: false,
        armor: false,
        sawed: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
        knownFutureShell: null,
        knownNextCard: null,
      });
    }

    this.players = players;

    Persistence.updateCareer((c) => ({
      ...c,
      gamesPlayed: c.gamesPlayed + 1,
    }));

    this.events.emit('GAME_INITIALIZED', { state: this.getSerializableState() });
    this.startRound();
  }

  getActivePlayers(): PlayerState[] {
    return this.players.filter((p) => !p.eliminated && p.hp > 0);
  }

  getPlayerById(id: string): PlayerState | undefined {
    return this.players.find((p) => p.id === id);
  }

  getCurrentPlayer(): PlayerState | undefined {
    return this.players[this.currentTurnIndex];
  }

  getShellCounts(): { total: number; live: number; blank: number } {
    let live = 0;
    let blank = 0;
    for (const s of this.shells) {
      if (s === 'LIVE') live += 1;
      else blank += 1;
    }
    return { total: this.shells.length, live, blank };
  }

  startRound(): void {
    this.clearTimers();
    this.phase = 'SHELL_LOAD';
    this.showdownQueue = [];
    this.activeShowdownStep = null;
    this.pendingTargetPurpose = null;
    this.pendingItemIndex = null;

    // Reset per-round player flags, deal 2 cards & 2 items (max 4 inventory)
    for (const p of this.players) {
      p.cards = [];
      p.stood = false;
      p.busted = false;
      p.sawed = false;
      p.itemsUsedThisTurn = 0;
      p.knownCurrentShell = null;
      p.knownFutureShell = null;
      p.knownNextCard = null;
      p.panic = !p.eliminated && p.hp <= 1;

      if (!p.eliminated) {
        const itemsToGrant = 2;
        for (let k = 0; k < itemsToGrant; k += 1) {
          if (p.inventory.length < 4) {
            p.inventory.push(this.drawRandomItem());
          }
        }
      }
    }

    // Load fresh shell cylinder for the round
    const batch = this.generateShellBatch(3, 6);
    this.shells = [...batch];
    this.initialShellBatch = [...batch];

    const { live, blank } = this.getShellCounts();
    this.events.emit('ROUND_STARTED', {
      round: this.round,
      debt: this.debt,
      state: this.getSerializableState(),
    });
    this.events.emit('LOG_MESSAGE', {
      text: `ROUND ${this.round} — ${live} LIVE, ${blank} BLANK loaded into the cylinder.`,
      tone: 'accent',
    });
    this.events.emit('SHELL_BATCH_REVEALED', {
      batch: [...batch],
      liveCount: live,
      blankCount: blank,
      isReload: false,
    });

    // Deal 2 initial Blackjack cards to every alive player
    for (const p of this.getActivePlayers()) {
      const c1 = this.drawCard();
      const c2 = this.drawCard();
      p.cards.push(c1, c2);
      const score = calculateHandScore(p.cards);
      this.events.emit('CARD_DEALT', { playerId: p.id, card: c1, handScore: calculateHandScore([c1]), isInitial: true });
      this.events.emit('CARD_DEALT', { playerId: p.id, card: c2, handScore: score, isInitial: true });
      if (score.total === 21) {
        p.stood = true;
        this.applyPerfect21Bonus(p);
      }
    }

    this.emitStateUpdate();

    // Begin first active player's turn after shell inspection animation
    this.schedule(() => {
      if (this.phase !== 'SHELL_LOAD') return;
      this.phase = 'PLAYER_TURN';
      this.currentTurnIndex = -1;
      this.advanceTurn();
    }, this.timings.shellLoadDelayMs);
  }

  private applyPerfect21Bonus(player: PlayerState): void {
    const bonus = player.isBot ? 0 : 2500;
    if (!player.isBot) {
      this.debt = Math.max(0, this.debt - bonus);
    }
    this.events.emit('PERFECT_21', { playerId: player.id, debtShaved: bonus });
    this.events.emit('LOG_MESSAGE', {
      text: player.isBot
        ? `${player.name} hit BLACKJACK 21 and locked in!`
        : `BLACKJACK 21! You locked in and shaved $${bonus.toLocaleString()} off your debt.`,
      tone: 'success',
    });
  }

  private advanceTurn(): void {
    if (this.phase === 'GAME_OVER' || this.phase === 'ROUND_END') return;

    const active = this.getActivePlayers();
    if (active.length <= 1 || this.players[0].eliminated) {
      this.completeRound();
      return;
    }

    // Find next alive player who has neither stood nor busted
    const total = this.players.length;
    for (let offset = 1; offset <= total; offset += 1) {
      const nextIdx = (this.currentTurnIndex + offset + total) % total;
      const candidate = this.players[nextIdx];
      if (!candidate || candidate.eliminated || candidate.stood || candidate.busted) {
        continue;
      }

      this.currentTurnIndex = nextIdx;
      candidate.itemsUsedThisTurn = 0;

      // Check Handcuffs skip
      if (candidate.handcuffed) {
        candidate.handcuffed = false;
        candidate.stood = true;
        this.events.emit('LOG_MESSAGE', {
          text: `${candidate.name} is HANDCUFFED and forced to stand on ${calculateHandScore(candidate.cards).total}.`,
          tone: 'warn',
        });
        this.emitStateUpdate();
        this.advanceTurn();
        return;
      }

      this.phase = 'PLAYER_TURN';
      this.emitStateUpdate();
      this.events.emit('TURN_STARTED', { player: { ...candidate }, state: this.getSerializableState() });
      return;
    }

    // Everyone alive has either stood or busted -> Begin Showdown Cascade
    this.beginShowdown();
  }

  useItem(playerId: string, itemIndex: number, targetPlayerId?: string): boolean {
    if (this.phase !== 'PLAYER_TURN') return false;
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId || player.eliminated || player.stood || player.busted) {
      return false;
    }
    if (player.itemsUsedThisTurn >= 2) {
      this.events.emit('LOG_MESSAGE', { text: 'Max 2 tactical items allowed per turn.', tone: 'warn' });
      return false;
    }
    if (itemIndex < 0 || itemIndex >= player.inventory.length) return false;

    const itemId = player.inventory[itemIndex];
    const meta = ITEM_CATALOG[itemId];

    // If Handcuffs requires target selection from human
    if (itemId === 'HANDCUFFS' && !targetPlayerId) {
      const validTargets = this.getActivePlayers()
        .filter((p) => p.id !== player.id && !p.handcuffed)
        .map((p) => p.id);
      if (validTargets.length === 0) {
        this.events.emit('LOG_MESSAGE', { text: 'No un-cuffed opponents available to handcuff.', tone: 'warn' });
        return false;
      }
      if (validTargets.length === 1) {
        return this.useItem(playerId, itemIndex, validTargets[0]);
      }
      this.phase = 'TARGET_SELECT';
      this.pendingTargetPurpose = 'HANDCUFFS';
      this.pendingItemIndex = itemIndex;
      this.emitStateUpdate();
      this.events.emit('TARGET_SELECT_REQUIRED', {
        shooterId: player.id,
        purpose: 'HANDCUFFS',
        validTargetIds: validTargets,
      });
      return true;
    }

    // Validate item-specific guards
    if (itemId === 'KEVLAR' && player.armor) {
      this.events.emit('LOG_MESSAGE', { text: 'Kevlar plate is already equipped.', tone: 'warn' });
      return false;
    }
    if (itemId === 'SAW' && player.sawed) {
      this.events.emit('LOG_MESSAGE', { text: 'Barrel is already sawed off for 2x damage.', tone: 'warn' });
      return false;
    }

    // Consume item
    player.inventory.splice(itemIndex, 1);
    player.itemsUsedThisTurn += 1;

    let detail = '';
    let revealedShell: ShellType | undefined;
    let ejectedShell: ShellType | undefined;
    let futureIntel: { positionOneBased: number; shell: ShellType } | undefined;
    let nextCard: Card | undefined;

    switch (itemId) {
      case 'MAGNIFIER': {
        this.ensureChamberLoaded();
        revealedShell = this.shells[0];
        player.knownCurrentShell = revealedShell;
        detail = player.isBot
          ? `${player.name} peered into the chamber with a Magnifier.`
          : `MAGNIFIER: Current chamber is ${revealedShell}!`;
        break;
      }
      case 'INVERTER': {
        this.ensureChamberLoaded();
        this.shells[0] = this.shells[0] === 'LIVE' ? 'BLANK' : 'LIVE';
        // Clear everyone's stale chamber intel except caster if they knew it
        for (const p of this.players) {
          if (p.id === player.id && p.knownCurrentShell) {
            p.knownCurrentShell = this.shells[0];
          } else {
            p.knownCurrentShell = null;
          }
        }
        detail = `${player.name} triggered the Polarity Inverter — current shell flipped!`;
        break;
      }
      case 'SAW': {
        player.sawed = true;
        detail = `${player.name} sawed off the barrel! Next LIVE shot deals 2 HP damage.`;
        break;
      }
      case 'BEER': {
        this.ensureChamberLoaded();
        ejectedShell = this.shells.shift()!;
        for (const p of this.players) {
          p.knownCurrentShell = null;
          if (p.knownFutureShell) {
            p.knownFutureShell.positionOneBased -= 1;
            if (p.knownFutureShell.positionOneBased <= 1) {
              p.knownFutureShell = null;
            }
          }
        }
        detail = `${player.name} racked the slide and ejected a ${ejectedShell} shell onto the felt.`;
        if (this.shells.length === 0) {
          this.reloadCylinderMidRound();
        }
        break;
      }
      case 'HANDCUFFS': {
        const target = this.getPlayerById(targetPlayerId ?? '');
        if (target && !target.eliminated) {
          target.handcuffed = true;
          detail = `${player.name} locked STEEL HANDCUFFS on ${target.name}!`;
        } else {
          detail = `${player.name} fumbled the Handcuffs.`;
        }
        break;
      }
      case 'KEVLAR': {
        player.armor = true;
        detail = `${player.name} strapped on a Kevlar Plate (absorbs 1 LIVE hit).`;
        break;
      }
      case 'CYLINDER_SPIN': {
        this.ensureChamberLoaded();
        this.shells = this.shuffle(this.shells);
        for (const p of this.players) {
          p.knownCurrentShell = null;
          p.knownFutureShell = null;
        }
        detail = `${player.name} spun the revolver cylinder — chamber order scrambled!`;
        break;
      }
      case 'BURNER_PHONE': {
        this.ensureChamberLoaded();
        if (this.shells.length > 1) {
          const idx = 1 + Math.floor(this.rng() * (this.shells.length - 1));
          futureIntel = { positionOneBased: idx + 1, shell: this.shells[idx] };
          player.knownFutureShell = futureIntel;
          detail = player.isBot
            ? `${player.name} answered a static whisper on a Burner Phone.`
            : `BURNER PHONE: "Shell #${futureIntel.positionOneBased} in the cylinder is ${futureIntel.shell}."`;
        } else {
          nextCard = this.peekShoeTop();
          player.knownNextCard = nextCard;
          detail = player.isBot
            ? `${player.name} intercepted the card shoe feed.`
            : `BURNER PHONE: Next card in the shoe is ${nextCard.rank}${this.suitSymbol(nextCard.suit)}.`;
        }
        break;
      }
    }

    this.events.emit('ITEM_USED', {
      playerId: player.id,
      itemId,
      targetId: targetPlayerId,
      detail,
      revealedShell,
      ejectedShell,
      futureIntel,
      nextCard,
    });
    this.events.emit('LOG_MESSAGE', {
      text: detail || `${player.name} used ${meta.name}.`,
      tone: itemId === 'SAW' || itemId === 'HANDCUFFS' ? 'danger' : 'accent',
    });

    this.emitStateUpdate();
    return true;
  }

  private suitSymbol(suit: Suit): string {
    switch (suit) {
      case 'S':
        return '♠';
      case 'H':
        return '♥';
      case 'D':
        return '♦';
      case 'C':
        return '♣';
    }
  }

  playerHit(playerId: string): boolean {
    if (this.phase !== 'PLAYER_TURN') return false;
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId || player.eliminated || player.stood || player.busted) {
      return false;
    }

    const card = this.drawCard();
    player.cards.push(card);
    player.knownNextCard = null;
    const score = calculateHandScore(player.cards);

    this.events.emit('CARD_DEALT', { playerId: player.id, card, handScore: score, isInitial: false });
    this.events.emit('LOG_MESSAGE', {
      text: `${player.name} HIT → ${card.rank}${this.suitSymbol(card.suit)} (Score: ${score.total})`,
      tone: 'info',
    });

    if (score.total === 21) {
      player.stood = true;
      this.applyPerfect21Bonus(player);
      this.emitStateUpdate();
      this.advanceTurn();
      return true;
    }

    if (score.total > 21) {
      // Pre-flight audit rule: Bust = -1 HP mathematical penalty AND mandatory Blind Fire
      player.busted = true;
      player.tilt = true;
      player.hp = Math.max(0, player.hp - 1);
      const survivedPenalty = player.hp > 0;
      if (!survivedPenalty) {
        player.eliminated = true;
      } else {
        player.panic = player.hp <= 1;
      }

      this.events.emit('PLAYER_BUSTED', {
        playerId: player.id,
        score: score.total,
        damageTaken: 1,
        survivingForBlindFire: survivedPenalty,
      });
      this.events.emit('LOG_MESSAGE', {
        text: survivedPenalty
          ? `${player.name} BUSTED (${score.total})! -1 HP penalty & mandatory BLIND FIRE!`
          : `${player.name} BUSTED (${score.total}) and bled out from the -1 HP penalty!`,
        tone: 'danger',
      });

      this.emitStateUpdate();

      if (!survivedPenalty) {
        if (player.id === 'human' || this.getActivePlayers().length <= 1) {
          this.completeRound();
        } else {
          this.advanceTurn();
        }
        return true;
      }

      // Enter BLIND_FIRE phase for mandatory self-shot
      this.phase = 'BLIND_FIRE';
      this.emitStateUpdate();
      this.events.emit('BLIND_FIRE_PROMPT', { player: { ...player } });

      // Automatically trigger blind fire after dramatic beat
      this.schedule(() => {
        if (this.phase === 'BLIND_FIRE') {
          this.executeBlindFire(player.id);
        }
      }, this.timings.blindFireAutoDelayMs);
      return true;
    }

    // Still under 21: player retains turn
    this.emitStateUpdate();
    if (player.isBot) {
      this.events.emit('TURN_STARTED', { player: { ...player }, state: this.getSerializableState() });
    }
    return true;
  }

  executeBlindFire(playerId: string): boolean {
    if (this.phase !== 'BLIND_FIRE') return false;
    const player = this.getPlayerById(playerId);
    if (!player || player.eliminated) {
      this.advanceTurn();
      return false;
    }

    this.events.emit('REVOLVER_AIMING', { shooterId: player.id, targetId: player.id, isSelfShot: true });
    this.schedule(() => {
      this.fireRevolver(player.id, player.id, true);
      if (this.players[0].eliminated || this.getActivePlayers().length <= 1) {
        this.completeRound();
      } else {
        this.phase = 'PLAYER_TURN';
        this.advanceTurn();
      }
    }, this.timings.aimDelayMs);

    return true;
  }

  playerStand(playerId: string): boolean {
    if (this.phase !== 'PLAYER_TURN') return false;
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId || player.eliminated || player.stood || player.busted) {
      return false;
    }

    player.stood = true;
    const score = calculateHandScore(player.cards).total;
    this.events.emit('PLAYER_STOOD', { playerId: player.id, score });
    this.events.emit('LOG_MESSAGE', {
      text: `${player.name} STOOD on ${score}.`,
      tone: 'info',
    });

    this.emitStateUpdate();
    this.advanceTurn();
    return true;
  }

  private beginShowdown(): void {
    const aliveStanding = this.getActivePlayers().filter((p) => p.stood && !p.busted);
    if (this.players[0].eliminated || this.getActivePlayers().length <= 1) {
      this.completeRound();
      return;
    }

    if (aliveStanding.length === 0) {
      this.events.emit('LOG_MESSAGE', {
        text: 'All hands busted — proceeding to next round.',
        tone: 'warn',
      });
      this.schedule(() => this.completeRound(), this.timings.roundEndDelayMs);
      return;
    }

    // Sort descending by Blackjack score (tie-breaker: fewer cards, then seat order)
    const ranked = [...aliveStanding].sort((a, b) => {
      const scoreDiff = calculateHandScore(b.cards).total - calculateHandScore(a.cards).total;
      if (scoreDiff !== 0) return scoreDiff;
      return a.cards.length - b.cards.length;
    });

    const queue: ShowdownStep[] = [];
    if (ranked.length === 1) {
      // Sole standing survivor shoots an alive opponent if one exists, otherwise round ends cleanly
      const opponents = this.getActivePlayers().filter((p) => p.id !== ranked[0].id);
      if (opponents.length > 0) {
        queue.push({ shooterId: ranked[0].id, kind: 'ATTACK' });
      }
    } else {
      // Check for exact top-score tie -> Sudden Death Duel between top 2
      const topScore = calculateHandScore(ranked[0].cards).total;
      const secondScore = calculateHandScore(ranked[1].cards).total;
      let startIdx = 0;

      if (topScore === secondScore && ranked.length === 2) {
        queue.push({
          shooterId: ranked[0].id,
          kind: 'SUDDEN_DEATH',
          tieOpponentId: ranked[1].id,
        });
        startIdx = 2;
      }

      // Showdown Cascade: highest -> second-lowest shoot an opponent; lowest shoots self
      for (let i = startIdx; i < ranked.length; i += 1) {
        const isLowest = i === ranked.length - 1;
        queue.push({
          shooterId: ranked[i].id,
          kind: isLowest ? 'SELF_SHOT' : 'ATTACK',
        });
      }
    }

    this.phase = 'SHOWDOWN';
    this.showdownQueue = queue;
    this.activeShowdownStep = null;

    this.events.emit('SHOWDOWN_STARTED', {
      ranking: ranked.map((p) => ({ playerId: p.id, score: calculateHandScore(p.cards).total })),
      queueLength: queue.length,
    });
    this.events.emit('LOG_MESSAGE', {
      text: `SHOWDOWN CASCADE — ${ranked.map((p) => `${p.name.split(' ')[0]}(${calculateHandScore(p.cards).total})`).join(' > ')}`,
      tone: 'accent',
    });
    this.emitStateUpdate();

    this.schedule(() => this.processNextShowdownStep(), this.timings.showdownStepDelayMs);
  }

  private processNextShowdownStep(): void {
    if (this.phase === 'GAME_OVER' || this.phase === 'ROUND_END') return;

    if (this.players[0].eliminated || this.getActivePlayers().length <= 1) {
      this.completeRound();
      return;
    }

    while (this.showdownQueue.length > 0) {
      const step = this.showdownQueue.shift()!;
      const shooter = this.getPlayerById(step.shooterId);
      if (!shooter || shooter.eliminated) continue;

      if (shooter.handcuffed) {
        shooter.handcuffed = false;
        this.events.emit('LOG_MESSAGE', {
          text: `${shooter.name} is HANDCUFFED and skips their Showdown shot!`,
          tone: 'warn',
        });
        continue;
      }

      this.activeShowdownStep = step;

      if (step.kind === 'SUDDEN_DEATH' && step.tieOpponentId) {
        const opponent = this.getPlayerById(step.tieOpponentId);
        if (opponent && !opponent.eliminated) {
          this.resolveSuddenDeath(shooter, opponent);
          return;
        }
        continue;
      }

      if (step.kind === 'SELF_SHOT') {
        this.events.emit('LOG_MESSAGE', {
          text: `${shooter.name} holds the lowest hand and MUST pull the trigger on themselves!`,
          tone: 'danger',
        });
        this.events.emit('REVOLVER_AIMING', { shooterId: shooter.id, targetId: shooter.id, isSelfShot: true });
        this.schedule(() => {
          const result = this.fireRevolver(shooter.id, shooter.id, true);
          if (result.shell === 'BLANK' && !shooter.eliminated) {
            // Self-Shot Survival Incentive: bonus item & debt reduction
            let bonusItem: ItemId | null = null;
            if (shooter.inventory.length < 4) {
              bonusItem = this.drawRandomItem();
              shooter.inventory.push(bonusItem);
            }
            const debtBonus = shooter.isBot ? 0 : 5000;
            if (!shooter.isBot) {
              this.debt = Math.max(0, this.debt - debtBonus);
            }
            this.events.emit('SELF_SHOT_SURVIVED_BONUS', {
              playerId: shooter.id,
              bonusItem,
              debtBonus,
            });
            this.events.emit('LOG_MESSAGE', {
              text: shooter.isBot
                ? `${shooter.name} survived the self-shot! Gained bonus item.`
                : `NERVES OF STEEL! Survived self-shot: -$5,000 Debt${bonusItem ? ` + ${ITEM_CATALOG[bonusItem].name}` : ''}.`,
              tone: 'success',
            });
          }
          this.emitStateUpdate();
          this.schedule(() => this.processNextShowdownStep(), this.timings.showdownStepDelayMs);
        }, this.timings.aimDelayMs);
        return;
      }

      // ATTACK step
      const validTargets = this.getActivePlayers()
        .filter((p) => p.id !== shooter.id)
        .map((p) => p.id);

      if (validTargets.length === 0) {
        this.completeRound();
        return;
      }

      if (!shooter.isBot) {
        if (validTargets.length === 1) {
          this.executeShowdownAttack(shooter.id, validTargets[0]);
          return;
        }
        this.phase = 'TARGET_SELECT';
        this.pendingTargetPurpose = 'SHOWDOWN_ATTACK';
        this.emitStateUpdate();
        this.events.emit('TARGET_SELECT_REQUIRED', {
          shooterId: shooter.id,
          purpose: 'SHOWDOWN_ATTACK',
          validTargetIds: validTargets,
        });
        return;
      }

      // Bot attack step: emit event so BotAI can pick target or fallback deterministically
      this.emitStateUpdate();
      this.events.emit('SHOWDOWN_BOT_STEP', { step, shooter: { ...shooter } });
      return;
    }

    // Queue exhausted -> Complete Round cleanly
    this.activeShowdownStep = null;
    this.schedule(() => this.completeRound(), this.timings.roundEndDelayMs);
  }

  selectTarget(targetId: string): boolean {
    if (this.phase !== 'TARGET_SELECT' || !this.pendingTargetPurpose) return false;
    const purpose = this.pendingTargetPurpose;

    if (purpose === 'HANDCUFFS') {
      const idx = this.pendingItemIndex;
      const current = this.getCurrentPlayer();
      this.phase = 'PLAYER_TURN';
      this.pendingTargetPurpose = null;
      this.pendingItemIndex = null;
      if (current && idx !== null) {
        return this.useItem(current.id, idx, targetId);
      }
      return false;
    }

    if (purpose === 'SHOWDOWN_ATTACK') {
      const step = this.activeShowdownStep;
      const target = this.getPlayerById(targetId);
      if (!step || !target || target.eliminated || target.id === step.shooterId) {
        return false;
      }
      this.phase = 'SHOWDOWN';
      this.pendingTargetPurpose = null;
      this.executeShowdownAttack(step.shooterId, target.id);
      return true;
    }

    return false;
  }

  cancelTargetSelection(): void {
    if (this.phase === 'TARGET_SELECT' && this.pendingTargetPurpose === 'HANDCUFFS') {
      this.phase = 'PLAYER_TURN';
      this.pendingTargetPurpose = null;
      this.pendingItemIndex = null;
      this.emitStateUpdate();
    }
  }

  executeShowdownAttack(shooterId: string, targetId: string): void {
    const shooter = this.getPlayerById(shooterId);
    const target = this.getPlayerById(targetId);
    if (!shooter || !target || shooter.eliminated || target.eliminated) {
      this.processNextShowdownStep();
      return;
    }

    this.events.emit('REVOLVER_AIMING', { shooterId: shooter.id, targetId: target.id, isSelfShot: false });
    this.events.emit('LOG_MESSAGE', {
      text: `${shooter.name} aims the revolver at ${target.name}...`,
      tone: 'warn',
    });

    this.schedule(() => {
      this.fireRevolver(shooter.id, target.id, false);
      this.emitStateUpdate();
      this.schedule(() => this.processNextShowdownStep(), this.timings.showdownStepDelayMs);
    }, this.timings.aimDelayMs);
  }

  private resolveSuddenDeath(playerA: PlayerState, playerB: PlayerState): void {
    this.events.emit('LOG_MESSAGE', {
      text: `SUDDEN DEATH TIE! ${playerA.name} and ${playerB.name} draw simultaneously!`,
      tone: 'danger',
    });

    this.events.emit('REVOLVER_AIMING', { shooterId: playerA.id, targetId: playerB.id, isSelfShot: false });

    this.schedule(() => {
      const resA = this.fireRevolver(playerA.id, playerB.id, false);
      const resB = this.fireRevolver(playerB.id, playerA.id, false);
      let summary = 'Both chambers clicked BLANK — standoff!';
      if (resA.shell === 'LIVE' && resB.shell === 'LIVE') {
        summary = 'DOUBLE LIVE FIRE! Both duelists took heavy hits!';
      } else if (resA.shell === 'LIVE') {
        summary = `${playerA.name} fired LIVE while ${playerB.name} clicked BLANK!`;
      } else if (resB.shell === 'LIVE') {
        summary = `${playerB.name} fired LIVE while ${playerA.name} clicked BLANK!`;
      }

      this.events.emit('SUDDEN_DEATH_DUEL', {
        playerAId: playerA.id,
        playerBId: playerB.id,
        shellA: resA.shell,
        shellB: resB.shell,
        summary,
      });
      this.emitStateUpdate();
      this.schedule(() => this.processNextShowdownStep(), this.timings.showdownStepDelayMs);
    }, this.timings.aimDelayMs);
  }

  private ensureChamberLoaded(): void {
    if (this.shells.length === 0) {
      this.reloadCylinderMidRound();
    }
  }

  private reloadCylinderMidRound(): void {
    const batch = this.generateShellBatch(4, 6);
    this.shells = [...batch];
    const { live, blank } = this.getShellCounts();
    for (const p of this.players) {
      p.knownCurrentShell = null;
      p.knownFutureShell = null;
    }
    this.events.emit('CHAMBER_AUTO_RELOAD', {
      batch: [...batch],
      liveCount: live,
      blankCount: blank,
    });
    this.events.emit('SHELL_BATCH_REVEALED', {
      batch: [...batch],
      liveCount: live,
      blankCount: blank,
      isReload: true,
    });
    this.events.emit('LOG_MESSAGE', {
      text: `CYLINDER EMPTY — DEALER RELOADS: ${live} LIVE, ${blank} BLANK!`,
      tone: 'accent',
    });
  }

  fireRevolver(
    shooterId: string,
    targetId: string,
    isSelfShot: boolean,
  ): { shell: ShellType; damage: number; eliminated: boolean } {
    this.ensureChamberLoaded();

    const shooter = this.getPlayerById(shooterId);
    const target = this.getPlayerById(targetId);
    const shell = this.shells.shift()!;

    // Shift future intel indices
    for (const p of this.players) {
      p.knownCurrentShell = null;
      if (p.knownFutureShell) {
        p.knownFutureShell.positionOneBased -= 1;
        if (p.knownFutureShell.positionOneBased <= 1) {
          p.knownCurrentShell = p.knownFutureShell.positionOneBased === 1 ? p.knownFutureShell.shell : null;
          p.knownFutureShell = null;
        }
      }
    }

    const sawedBonus = Boolean(shooter?.sawed);
    if (shooter) shooter.sawed = false;

    let damage = 0;
    let armorBlocked = false;

    if (shell === 'LIVE' && target && !target.eliminated) {
      damage = sawedBonus ? 2 : 1;
      if (target.armor) {
        target.armor = false;
        armorBlocked = true;
        damage = Math.max(0, damage - 1);
      }
      target.hp = Math.max(0, target.hp - damage);
      if (target.hp <= 0) {
        target.eliminated = true;
        target.panic = false;
      } else {
        target.panic = target.hp <= 1;
        target.tilt = true;
        if (target.id === 'human' && damage > 0) {
          Persistence.updateCareer((c) => ({ ...c, liveShotsSurvived: c.liveShotsSurvived + 1 }));
        }
      }
    }

    const eliminated = Boolean(target?.eliminated);

    this.events.emit('REVOLVER_FIRED', {
      shooterId,
      targetId,
      shell,
      damage,
      armorBlocked,
      sawedBonus,
      targetHpAfter: target?.hp ?? 0,
      eliminated,
      isSelfShot,
    });

    if (shell === 'LIVE') {
      const armorMsg = armorBlocked ? ' (KEVLAR ABSORBED 1 DMG!)' : '';
      const sawMsg = sawedBonus ? ' [SAWED-OFF 2X]' : '';
      this.events.emit('LOG_MESSAGE', {
        text: `BOOM! LIVE ROUND${sawMsg} hits ${target?.name ?? targetId} for ${damage} HP${armorMsg}${eliminated ? ' — ELIMINATED!' : '.'}`,
        tone: 'danger',
      });
    } else {
      this.events.emit('LOG_MESSAGE', {
        text: `*CLICK* BLANK CHAMBER — ${target?.name ?? targetId} breathes another second.`,
        tone: 'success',
      });
    }

    return { shell, damage, eliminated };
  }

  completeRound(): void {
    if (this.phase === 'GAME_OVER' || this.phase === 'ROUND_END') return;
    this.clearTimers();
    this.phase = 'ROUND_END';

    const human = this.players[0];
    if (!human || human.eliminated || human.hp <= 0) {
      this.debt += 50_000;
      this.finishGame(false, 'You flatlined in the Black Room. The Syndicate collects your estate.');
      return;
    }

    // Debt reduction for surviving the round
    const debtReduction = 15_000;
    const prevDebt = this.debt;
    this.debt = Math.max(0, this.debt - debtReduction);
    const clearedThisRound = prevDebt - this.debt;

    Persistence.updateCareer((c) => ({
      ...c,
      roundsSurvived: c.roundsSurvived + 1,
      totalDebtCleared: c.totalDebtCleared + clearedThisRound,
      bestDebtRemaining:
        c.bestDebtRemaining === null ? this.debt : Math.min(c.bestDebtRemaining, this.debt),
    }));

    this.events.emit('ROUND_ENDED', {
      round: this.round,
      debtReduction: clearedThisRound,
      newDebt: this.debt,
    });

    const active = this.getActivePlayers();
    if (this.debt <= 0) {
      this.finishGame(true, 'DEBT CLEARED TO $0! The steel door unlocks — you walk out alive.');
      return;
    }

    if (active.length === 1 && active[0].id === 'human') {
      this.debt = 0;
      this.finishGame(true, 'LAST DEBTOR STANDING! The table is empty and your ledger is wiped clean.');
      return;
    }

    // Advance cleanly to next round
    this.round += 1;
    Persistence.saveState(this.getSerializableState());
    this.emitStateUpdate();

    this.schedule(() => {
      if (this.phase === 'ROUND_END') {
        this.startRound();
      }
    }, this.timings.roundEndDelayMs);
  }

  private finishGame(victory: boolean, reason: string): void {
    this.clearTimers();
    this.phase = 'GAME_OVER';
    Persistence.clearState();

    if (victory) {
      Persistence.updateCareer((c) => ({
        ...c,
        victories: c.victories + 1,
        bestDebtRemaining: 0,
      }));
    }

    const alive = this.getActivePlayers();
    const winnerName = victory
      ? this.players[0]?.name ?? 'YOU'
      : alive[0]?.name ?? 'THE HOUSE';

    this.emitStateUpdate();
    this.events.emit('GAME_OVER', {
      victory,
      reason,
      finalDebt: this.debt,
      roundsSurvived: this.round,
      winnerName,
    });
  }

  getSerializableState(): GameStateDTO {
    return {
      version: 2,
      round: this.round,
      debt: this.debt,
      startingDebt: this.startingDebt,
      phase: this.phase,
      currentTurnIndex: this.currentTurnIndex,
      shells: [...this.shells],
      initialShellBatch: [...this.initialShellBatch],
      players: this.players.map((p) => ({
        ...p,
        cards: p.cards.map((c) => ({ ...c })),
        inventory: [...p.inventory],
        knownFutureShell: p.knownFutureShell ? { ...p.knownFutureShell } : null,
        knownNextCard: p.knownNextCard ? { ...p.knownNextCard } : null,
      })),
      showdownQueue: this.showdownQueue.map((s) => ({ ...s })),
      activeShowdownStep: this.activeShowdownStep ? { ...this.activeShowdownStep } : null,
      pendingTargetPurpose: this.pendingTargetPurpose,
      pendingItemIndex: this.pendingItemIndex,
    };
  }

  restoreFromDTO(dto: GameStateDTO): boolean {
    if (!dto || dto.version !== 2 || !Array.isArray(dto.players) || dto.players.length < 2) {
      return false;
    }
    this.clearTimers();
    this.refillShoe();
    this.round = dto.round;
    this.debt = dto.debt;
    this.startingDebt = dto.startingDebt;
    this.phase = dto.phase;
    this.currentTurnIndex = dto.currentTurnIndex;
    this.shells = [...dto.shells];
    this.initialShellBatch = [...dto.initialShellBatch];
    this.players = dto.players.map((p) => ({
      ...p,
      cards: p.cards.map((c) => ({ ...c })),
      inventory: [...p.inventory],
      knownFutureShell: p.knownFutureShell ? { ...p.knownFutureShell } : null,
      knownNextCard: p.knownNextCard ? { ...p.knownNextCard } : null,
    }));
    this.showdownQueue = dto.showdownQueue.map((s) => ({ ...s }));
    this.activeShowdownStep = dto.activeShowdownStep ? { ...dto.activeShowdownStep } : null;
    this.pendingTargetPurpose = dto.pendingTargetPurpose;
    this.pendingItemIndex = dto.pendingItemIndex;

    this.events.emit('GAME_RESTORED', { state: this.getSerializableState() });
    this.emitStateUpdate();

    // Resume safely from the restored phase
    if (this.phase === 'ROUND_END' || this.phase === 'SHELL_LOAD') {
      this.startRound();
    } else if (this.phase === 'PLAYER_TURN') {
      const current = this.getCurrentPlayer();
      if (current && !current.eliminated && !current.stood && !current.busted) {
        this.events.emit('TURN_STARTED', { player: { ...current }, state: this.getSerializableState() });
      } else {
        this.advanceTurn();
      }
    } else if (this.phase === 'SHOWDOWN') {
      this.processNextShowdownStep();
    }
    return true;
  }

  private emitStateUpdate(): void {
    this.events.emit('STATE_UPDATED', { state: this.getSerializableState() });
  }
}
