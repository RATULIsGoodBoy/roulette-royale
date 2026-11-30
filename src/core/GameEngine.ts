import { createWardenAppearance, generateCharacterAppearance } from './CharacterGenerator.ts';
import { EventBus } from './EventBus.ts';
import { Persistence } from './Persistence.ts';
import {
  ALL_ITEM_IDS,
  CARD_PHASE_ONLY_ITEMS,
  ITEM_CATALOG,
  ROUND_MODIFIERS,
  type BotArchetype,
  type BotReactionMood,
  type Card,
  type GameConfig,
  type GamePhase,
  type GameStateDTO,
  type HandScore,
  type ItemId,
  type PlayerState,
  type Rank,
  type RoundModifierId,
  type ShellType,
  type Suit,
} from './Types.ts';

const NORMAL_RANKS: Rank[] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const NORMAL_SUITS: Suit[] = ['S', 'H', 'D', 'C'];
const MODIFIER_POOL: RoundModifierId[] = ['DOUBLE_BARREL', 'RICOCHET', 'JOKER_FEVER', 'HIGH_VOLTAGE', 'STANDARD'];

interface BotProfile {
  name: string;
  archetype: BotArchetype;
  color: string;
}

const BOT_PROFILES: BotProfile[] = [
  { name: 'VIKTOR // BUTCHER', archetype: 'AGGRESSIVE', color: '#ef4444' },
  { name: 'SORA // ACTUARY', archetype: 'TACTICAL', color: '#38bdf8' },
  { name: 'MAREK // THE RAT', archetype: 'CAUTIOUS', color: '#22c55e' },
  { name: 'VEGA // GAMBLER', archetype: 'HIGH_ROLLER', color: '#f59e0b' },
  { name: 'KAIN // ENFORCER', archetype: 'AGGRESSIVE', color: '#a855f7' },
];

export interface EngineTimings {
  shellLoadDelayMs: number;
  bustAimDelayMs: number;
  aimDelayMs: number;
  postShotDelayMs: number;
  roundEndDelayMs: number;
}

const DEFAULT_TIMINGS: EngineTimings = {
  shellLoadDelayMs: 1450,
  bustAimDelayMs: 950,
  aimDelayMs: 950,
  postShotDelayMs: 950,
  roundEndDelayMs: 1150,
};

export const INSTANT_TIMINGS: EngineTimings = {
  shellLoadDelayMs: 0,
  bustAimDelayMs: 0,
  aimDelayMs: 0,
  postShotDelayMs: 0,
  roundEndDelayMs: 0,
};

export function calculateHandScore(cards: Card[]): HandScore {
  const hasJoker = cards.some((c) => c.rank === 'JOKER');
  if (hasJoker) {
    return {
      total: 21,
      isSoft: true,
      isBlackjack: true,
      hasJoker: true,
    };
  }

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
    hasJoker: false,
  };
}

export class GameEngine {
  readonly events: EventBus;
  private timings: EngineTimings;
  private rng: () => number;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private timerEpoch = 0;
  private stepBarrier: (() => Promise<void>) | null = null;
  private isBarrierBusyFn: (() => boolean) | null = null;

  round = 1;
  modifier: RoundModifierId = 'STANDARD';
  phase: GamePhase = 'LOBBY';
  currentTurnIndex = 0;
  shells: ShellType[] = [];
  initialShellBatch: ShellType[] = [];
  shellDisguised = false;
  shellDisguisedById: string | null = null;
  players: PlayerState[] = [];
  turretControllerId: string | null = null;
  turretBonusDamage = 0;
  turretSelfShotUsedThisRound = false;
  pendingTargetPurpose: 'TURRET_FIRE' | 'HANDCUFFS' | 'ADRENALINE' | null = null;
  pendingItemIndex: number | null = null;
  extraRoundTriggered = false;
  enableExtraRound = false;
  holeCardsRevealed = false;
  difficulty: 'HARD' | 'BRUTAL' = 'HARD';
  private returnToTurretAfterItem = false;
  private cowardRouletteUsedThisRound = false;
  private shoe: Card[] = [];

  constructor(
    events: EventBus = new EventBus(),
    options?: { timings?: Partial<EngineTimings>; rng?: () => number },
  ) {
    this.events = events;
    this.timings = { ...DEFAULT_TIMINGS, ...(options?.timings ?? {}) };
    this.rng = options?.rng ?? Math.random;
  }

  setStepBarrier(barrier: (() => Promise<void>) | null, isBusy?: (() => boolean) | null): void {
    this.stepBarrier = barrier;
    this.isBarrierBusyFn = isBusy ?? null;
  }

  waitForStepBarrier(): Promise<void> {
    return this.stepBarrier ? this.stepBarrier() : Promise.resolve();
  }

  isStepBarrierBusy(): boolean {
    return this.isBarrierBusyFn ? this.isBarrierBusyFn() : false;
  }

  private schedule(fn: () => void, ms: number): void {
    const epoch = this.timerEpoch;
    const runWhenReady = (): void => {
      if (epoch !== this.timerEpoch) return;
      if (!this.stepBarrier) {
        fn();
        return;
      }
      void this.stepBarrier().then(() => {
        if (epoch !== this.timerEpoch) return;
        fn();
      });
    };

    if (ms <= 0) {
      if (!this.stepBarrier) {
        fn();
      } else {
        runWhenReady();
      }
      return;
    }

    const id = setTimeout(() => {
      this.timers.delete(id);
      runWhenReady();
    }, ms);
    this.timers.add(id);
  }

  clearTimers(): void {
    this.timerEpoch += 1;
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

  private refillShoe(extraJokers = 0): void {
    const fresh: Card[] = [];
    for (let deckIdx = 0; deckIdx < 2; deckIdx += 1) {
      for (const suit of NORMAL_SUITS) {
        for (const rank of NORMAL_RANKS) {
          fresh.push({ rank, suit });
        }
      }
    }
    const jokerCount = 2 + extraJokers;
    for (let j = 0; j < jokerCount; j += 1) {
      fresh.push({ rank: 'JOKER', suit: 'J' });
    }
    this.shoe = this.shuffle(fresh);
  }

  getShoeRemainingCards(): readonly Card[] {
    return this.shoe;
  }

  private drawCard(allowJoker = true): Card {
    if (this.shoe.length < 12) {
      this.refillShoe(this.modifier === 'JOKER_FEVER' ? 4 : 0);
    }
    if (!allowJoker) {
      for (let i = this.shoe.length - 1; i >= 0; i -= 1) {
        if (this.shoe[i].rank !== 'JOKER') {
          const [picked] = this.shoe.splice(i, 1);
          return picked;
        }
      }
    }
    return this.shoe.pop()!;
  }

  private drawRandomItem(): ItemId {
    const idx = Math.floor(this.rng() * ALL_ITEM_IDS.length);
    return ALL_ITEM_IDS[idx];
  }

  generateShellBatch(minCount = 4, maxCount = 6): ShellType[] {
    const count = minCount + Math.floor(this.rng() * (maxCount - minCount + 1));
    const brutalBonus = this.difficulty === 'BRUTAL' ? 1 : 0;
    const minLive = Math.min(count - 1, Math.max(1, Math.floor(count / 3) + brutalBonus));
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
    const humanPlayers = Math.max(1, Math.min(totalPlayers, Math.round(config.humanPlayers ?? 1)));
    const startingHp = Math.max(2, Math.min(5, Math.round(config.startingHp)));

    this.round = 1;
    this.modifier = 'STANDARD';
    this.phase = 'SHELL_LOAD';
    this.currentTurnIndex = 0;
    this.shellDisguised = false;
    this.shellDisguisedById = null;
    this.turretControllerId = null;
    this.turretBonusDamage = 0;
    this.turretSelfShotUsedThisRound = false;
    this.pendingTargetPurpose = null;
    this.pendingItemIndex = null;
    this.returnToTurretAfterItem = false;
    this.extraRoundTriggered = false;
    this.enableExtraRound = Boolean(config.enableExtraRound);
    this.holeCardsRevealed = false;
    this.difficulty = config.difficulty ?? 'HARD';
    this.cowardRouletteUsedThisRound = false;
    this.refillShoe(0);

    const baseSeed = config.playerSeed ?? Math.floor(this.rng() * 0x7fffffff);
    const humanName = (config.playerName || 'YOU').trim().slice(0, 18) || 'YOU';
    const players: PlayerState[] = [];

    for (let i = 0; i < humanPlayers; i += 1) {
      const id = i === 0 ? 'human' : `human-${i + 1}`;
      const label = i === 0 ? humanName : `P${i + 1} // OPERATIVE`;
      const appearance = generateCharacterAppearance(baseSeed, i, false, i === 0 ? humanName : `P${i + 1}`);
      players.push({
        id,
        name: label,
        seatIndex: i,
        isBot: false,
        archetype: 'TACTICAL',
        accentColor: appearance.accentColor,
        appearance,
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
        reverseMagnet: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
      });
    }

    for (let i = humanPlayers; i < totalPlayers; i += 1) {
      const botOrder = i - humanPlayers;
      const profile = BOT_PROFILES[botOrder % BOT_PROFILES.length];
      const appearance = generateCharacterAppearance(baseSeed + 7919, i, true);
      const generatedName = `${appearance.codename} ${appearance.title}`;
      players.push({
        id: `bot-${i}`,
        name: generatedName,
        seatIndex: i,
        isBot: true,
        archetype: profile.archetype,
        accentColor: appearance.accentColor,
        appearance,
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
        reverseMagnet: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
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

  hasActiveHuman(): boolean {
    return this.players.some((p) => !p.isBot && !p.eliminated && p.hp > 0);
  }

  getActiveHumanActorId(): string | null {
    if (this.phase === 'PLAYER_TURN') {
      const cur = this.getCurrentPlayer();
      if (cur && !cur.isBot && !cur.eliminated) return cur.id;
    }
    if (this.phase === 'TARGET_SELECT' || this.phase === 'TURRET_CONTROL') {
      if (this.pendingTargetPurpose === 'HANDCUFFS' || this.pendingTargetPurpose === 'ADRENALINE') {
        const cur = this.returnToTurretAfterItem
          ? this.getPlayerById(this.turretControllerId ?? '')
          : this.getCurrentPlayer();
        if (cur && !cur.isBot && !cur.eliminated) return cur.id;
      }
      const ctrl = this.getPlayerById(this.turretControllerId ?? '');
      if (ctrl && !ctrl.isBot && !ctrl.eliminated) return ctrl.id;
    }
    const firstAliveHuman = this.players.find((p) => !p.isBot && !p.eliminated);
    return firstAliveHuman?.id ?? this.players[0]?.id ?? null;
  }

  getVisibleHandScore(player: PlayerState, viewerId?: string): { total: number; hidden: boolean } {
    const full = calculateHandScore(player.cards);
    if (
      this.holeCardsRevealed ||
      player.busted ||
      player.eliminated ||
      player.id === viewerId ||
      full.total === 21 ||
      player.cards.length <= 1
    ) {
      return { total: full.total, hidden: false };
    }
    const visible = calculateHandScore(player.cards.slice(1));
    return { total: visible.total, hidden: true };
  }

  playerSay(playerId: string, text: string, mood: BotReactionMood = 'taunt'): boolean {
    const player = this.getPlayerById(playerId);
    const cleaned = text.trim().slice(0, 64);
    if (!player || player.eliminated || !cleaned) return false;
    this.events.emit('BOT_DIALOGUE', {
      playerId: player.id,
      seatIndex: player.seatIndex,
      text: cleaned,
      mood,
      isHuman: !player.isBot,
    });
    return true;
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
    this.shellDisguised = false;
    this.shellDisguisedById = null;
    this.turretControllerId = null;
    this.turretBonusDamage = 0;
    this.turretSelfShotUsedThisRound = false;
    this.pendingTargetPurpose = null;
    this.pendingItemIndex = null;
    this.returnToTurretAfterItem = false;
    this.holeCardsRevealed = false;
    this.cowardRouletteUsedThisRound = false;

    // Pick Round Wildcard Modifier (Round 1 is Standard; Round 2+ escalates; Overtime forces deadly modifiers!)
    if (this.extraRoundTriggered) {
      this.modifier = this.rng() < 0.5 ? 'DOUBLE_BARREL' : 'HIGH_VOLTAGE';
    } else if (this.round === 1) {
      this.modifier = 'STANDARD';
    } else {
      this.modifier = MODIFIER_POOL[Math.floor(this.rng() * MODIFIER_POOL.length)];
    }
    if (this.modifier === 'JOKER_FEVER') {
      this.refillShoe(4);
    }

    const itemsPerRound = this.modifier === 'JOKER_FEVER' ? 3 : 2;

    for (const p of this.players) {
      p.cards = [];
      p.stood = false;
      p.busted = false;
      p.handcuffed = false;
      p.sawed = false;
      p.itemsUsedThisTurn = 0;
      p.knownCurrentShell = null;
      p.panic = !p.eliminated && p.hp <= 1;

      if (!p.eliminated) {
        for (let k = 0; k < itemsPerRound; k += 1) {
          if (p.inventory.length < 4) {
            p.inventory.push(this.drawRandomItem());
          }
        }
      }
    }

    const batch = this.generateShellBatch(4, 6);
    this.shells = [...batch];
    this.initialShellBatch = [...batch];
    const { live, blank } = this.getShellCounts();
    const modMeta = ROUND_MODIFIERS[this.modifier];

    this.events.emit('ROUND_STARTED', {
      round: this.round,
      modifier: modMeta,
      state: this.getSerializableState(),
    });
    this.events.emit('LOG_MESSAGE', {
      text: `${this.extraRoundTriggered ? '⚡ OVERTIME ' : ''}R${this.round} [${modMeta.name}] — ${live} LIVE · ${blank} BLANK`,
      tone: 'accent',
    });
    this.events.emit('SHELL_BATCH_REVEALED', {
      batch: [...batch],
      liveCount: live,
      blankCount: blank,
      isReload: false,
    });

    // Deal 2 initial cards to each active player (card[0] is the hidden Hole Card until Showdown!)
    for (const p of this.getActivePlayers()) {
      const c1 = this.drawCard(false);
      const c2 = this.drawCard(false);
      p.cards.push(c1, c2);
      const score = calculateHandScore(p.cards);
      this.events.emit('CARD_DEALT', { playerId: p.id, card: c1, handScore: calculateHandScore([c1]), isInitial: true });
      this.events.emit('CARD_DEALT', { playerId: p.id, card: c2, handScore: score, isInitial: true });
      if (score.total === 21) {
        p.stood = true;
        this.events.emit('PERFECT_21', { playerId: p.id });
        this.events.emit('LOG_MESSAGE', {
          text: `${p.name} dealt NATURAL 21!`,
          tone: 'success',
        });
      }
    }

    this.emitStateUpdate();

    this.schedule(() => {
      if (this.phase !== 'SHELL_LOAD') return;
      this.phase = 'PLAYER_TURN';
      this.currentTurnIndex = -1;
      this.advanceTurn();
    }, this.timings.shellLoadDelayMs);
  }

  private advanceTurn(): void {
    if (this.phase === 'GAME_OVER' || this.phase === 'ROUND_END') return;

    const active = this.getActivePlayers();
    if (active.length <= 1 || !this.hasActiveHuman()) {
      this.completeRound();
      return;
    }

    const total = this.players.length;
    for (let offset = 1; offset <= total; offset += 1) {
      const nextIdx = (this.currentTurnIndex + offset + total) % total;
      const candidate = this.players[nextIdx];
      if (!candidate || candidate.eliminated || candidate.stood || candidate.busted) {
        continue;
      }

      this.currentTurnIndex = nextIdx;
      candidate.itemsUsedThisTurn = 0;

      if (candidate.handcuffed) {
        candidate.stood = true;
        this.events.emit('LOG_MESSAGE', {
          text: `⛓ ${candidate.name} CUFFED — turn & turret skipped!`,
          tone: 'warn',
        });
        this.emitStateUpdate();
        const cuffDelay = this.timings.aimDelayMs > 0 ? 750 : 0;
        this.schedule(() => this.advanceTurn(), cuffDelay);
        return;
      }

      this.phase = 'PLAYER_TURN';
      this.emitStateUpdate();
      this.events.emit('TURN_STARTED', { player: { ...candidate }, state: this.getSerializableState() });
      return;
    }

    // All active players have stood or busted -> Reveal Hole Cards & Crown Round Winner!
    this.beginTurretPhase();
  }

  useItem(playerId: string, itemIndex: number, targetPlayerId?: string): boolean {
    if (this.phase !== 'PLAYER_TURN' && this.phase !== 'TURRET_CONTROL' && this.phase !== 'TARGET_SELECT') {
      return false;
    }
    if (
      this.phase === 'TARGET_SELECT' &&
      (this.pendingTargetPurpose === 'HANDCUFFS' || this.pendingTargetPurpose === 'ADRENALINE')
    ) {
      return false;
    }
    const actor =
      this.phase === 'PLAYER_TURN'
        ? this.getCurrentPlayer()
        : this.getPlayerById(this.turretControllerId ?? '');
    if (!actor || actor.id !== playerId || actor.eliminated) return false;
    if (actor.itemsUsedThisTurn >= 2) {
      this.events.emit('LOG_MESSAGE', { text: 'Max 2 items per turn.', tone: 'warn' });
      return false;
    }
    if (itemIndex < 0 || itemIndex >= actor.inventory.length) return false;

    const itemId = actor.inventory[itemIndex];

    if (this.phase !== 'PLAYER_TURN' && CARD_PHASE_ONLY_ITEMS.includes(itemId)) {
      this.events.emit('LOG_MESSAGE', {
        text: `Use ${ITEM_CATALOG[itemId].name} during Card Draw!`,
        tone: 'warn',
      });
      return false;
    }

    // Handcuffs target validation (Bug 1 fix: never target already-busted players!)
    if (itemId === 'HANDCUFFS') {
      if (!targetPlayerId) {
        const validTargets = this.getActivePlayers()
          .filter((p) => p.id !== actor.id && !p.handcuffed && !p.busted)
          .map((p) => p.id);
        if (validTargets.length === 0) {
          this.events.emit('LOG_MESSAGE', { text: 'No active un-cuffed opponents to cuff.', tone: 'warn' });
          return false;
        }
        if (validTargets.length === 1) {
          return this.useItem(playerId, itemIndex, validTargets[0]);
        }
        this.returnToTurretAfterItem = false;
        this.phase = 'TARGET_SELECT';
        this.pendingTargetPurpose = 'HANDCUFFS';
        this.pendingItemIndex = itemIndex;
        this.emitStateUpdate();
        this.events.emit('TARGET_SELECT_REQUIRED', {
          shooterId: actor.id,
          purpose: 'HANDCUFFS',
          validTargetIds: validTargets,
          canShootSelf: false,
        });
        return true;
      }
      const explicitTarget = this.getPlayerById(targetPlayerId);
      if (!explicitTarget || explicitTarget.eliminated || explicitTarget.handcuffed || explicitTarget.busted) {
        return false;
      }
    }

    // Adrenaline target selection: steal a random item from an opponent who holds at least 1 item!
    if (itemId === 'ADRENALINE') {
      if (!targetPlayerId) {
        const validTargets = this.getActivePlayers()
          .filter((p) => p.id !== actor.id && p.inventory.length > 0)
          .map((p) => p.id);
        if (validTargets.length === 0) {
          this.events.emit('LOG_MESSAGE', { text: 'No opponent has items to steal!', tone: 'warn' });
          return false;
        }
        if (validTargets.length === 1) {
          return this.useItem(playerId, itemIndex, validTargets[0]);
        }
        this.returnToTurretAfterItem = this.phase === 'TARGET_SELECT' && this.pendingTargetPurpose === 'TURRET_FIRE';
        this.phase = 'TARGET_SELECT';
        this.pendingTargetPurpose = 'ADRENALINE';
        this.pendingItemIndex = itemIndex;
        this.emitStateUpdate();
        this.events.emit('TARGET_SELECT_REQUIRED', {
          shooterId: actor.id,
          purpose: 'ADRENALINE',
          validTargetIds: validTargets,
          canShootSelf: false,
        });
        return true;
      }
      const stealTarget = this.getPlayerById(targetPlayerId);
      if (!stealTarget || stealTarget.eliminated || stealTarget.inventory.length === 0) {
        return false;
      }
    }

    if (itemId === 'KEVLAR' && actor.armor) {
      this.events.emit('LOG_MESSAGE', { text: 'Riot Plate already equipped.', tone: 'warn' });
      return false;
    }
    if (itemId === 'SAW' && actor.sawed) {
      this.events.emit('LOG_MESSAGE', { text: 'Barrel already overcharged!', tone: 'warn' });
      return false;
    }
    if (itemId === 'REVERSE_MAGNET' && actor.reverseMagnet) {
      this.events.emit('LOG_MESSAGE', { text: 'Uno-Reverse Magnet already armed!', tone: 'warn' });
      return false;
    }

    actor.inventory.splice(itemIndex, 1);
    actor.itemsUsedThisTurn += 1;

    let detail = '';
    let revealedShell: ShellType | undefined;
    let ejectedShell: ShellType | undefined;
    let diceRoll: number | undefined;
    let lockedExact21 = false;

    switch (itemId) {
      case 'MAGNIFIER': {
        this.ensureChamberLoaded();
        const actual = this.shells[0];
        // Bug 3 fix: Fake Paint fools ANY opponent (human or bot) who wasn't the painter!
        const isFooled = this.shellDisguised && actor.id !== this.shellDisguisedById;
        const perceived: ShellType = isFooled ? (actual === 'LIVE' ? 'BLANK' : 'LIVE') : actual;
        revealedShell = perceived;
        actor.knownCurrentShell = perceived;
        detail = actor.isBot
          ? `${actor.name} peeked the chamber.`
          : `SPY LOUPE: Chamber reads ${perceived}!`;
        break;
      }
      case 'INVERTER': {
        this.ensureChamberLoaded();
        this.shells[0] = this.shells[0] === 'LIVE' ? 'BLANK' : 'LIVE';
        this.shellDisguised = false;
        this.shellDisguisedById = null;
        for (const p of this.players) {
          p.knownCurrentShell = p.id === actor.id && p.knownCurrentShell ? this.shells[0] : null;
        }
        detail = `${actor.name} flipped chamber polarity!`;
        break;
      }
      case 'SAW': {
        actor.sawed = true;
        detail = `${actor.name} overcharged the barrel (+1 DMG)!`;
        break;
      }
      case 'BEER': {
        this.ensureChamberLoaded();
        ejectedShell = this.shells.shift()!;
        this.shellDisguised = false;
        this.shellDisguisedById = null;
        for (const p of this.players) p.knownCurrentShell = null;
        detail = `${actor.name} ejected a ${ejectedShell} shell!`;
        if (this.shells.length === 0) {
          this.reloadCylinderMidRound();
        }
        break;
      }
      case 'HANDCUFFS': {
        const target = this.getPlayerById(targetPlayerId ?? '');
        if (target && !target.eliminated && !target.busted) {
          target.handcuffed = true;
          detail = `${actor.name} cuffed ${target.name}!`;
        }
        break;
      }
      case 'ADRENALINE': {
        const target = this.getPlayerById(targetPlayerId ?? '');
        if (target && !target.eliminated && target.inventory.length > 0) {
          const stealIdx = Math.floor(this.rng() * target.inventory.length);
          const [stolen] = target.inventory.splice(stealIdx, 1);
          if (actor.inventory.length < 4) {
            actor.inventory.push(stolen);
          }
          detail = `💉 ${actor.name} stole ${ITEM_CATALOG[stolen].name} from ${target.name}!`;
        }
        break;
      }
      case 'KEVLAR': {
        actor.armor = true;
        detail = `🛡 ${actor.name} deployed RIOT PLATE!`;
        break;
      }
      case 'REVERSE_MAGNET': {
        actor.reverseMagnet = true;
        detail = `🧲 ${actor.name} armed UNO-REVERSE MAGNET!`;
        break;
      }
      case 'FAKE_PAINT': {
        this.ensureChamberLoaded();
        this.shellDisguised = true;
        this.shellDisguisedById = actor.id;
        for (const p of this.players) {
          if (p.id !== actor.id && (p.isBot || p.knownCurrentShell !== null)) {
            p.knownCurrentShell = this.shells[0] === 'LIVE' ? 'BLANK' : 'LIVE';
          }
        }
        detail = `🎨 ${actor.name} painted a decoy shell inside the turret!`;
        break;
      }
      case 'RIGGED_DICE': {
        diceRoll = 1 + Math.floor(this.rng() * 6);
        const currentScore = calculateHandScore(actor.cards).total;
        if (diceRoll >= 5) {
          if (actor.hp < actor.maxHp) {
            actor.hp += 1;
            actor.panic = actor.hp <= 1;
            detail = `🎲 ${actor.name} rolled ${diceRoll} — +1 HP!`;
          } else {
            actor.cards = [
              { rank: 'A', suit: 'S' },
              { rank: 'K', suit: 'H' },
            ];
            actor.stood = true;
            lockedExact21 = true;
            this.events.emit('CARDS_SYNCHRONIZED', {
              playerId: actor.id,
              cards: actor.cards.map((c) => ({ ...c })),
            });
            this.events.emit('PERFECT_21', { playerId: actor.id });
            detail = `🎲 ${actor.name} rolled ${diceRoll} — locked EXACT 21!`;
          }
        } else if (diceRoll >= 3) {
          if (currentScore < 20) {
            actor.cards = [
              { rank: '10', suit: 'S' },
              { rank: 'Q', suit: 'D' },
            ];
            this.events.emit('CARDS_SYNCHRONIZED', {
              playerId: actor.id,
              cards: actor.cards.map((c) => ({ ...c })),
            });
            detail = `🎲 ${actor.name} rolled ${diceRoll} — upgraded hand to 20!`;
          } else if (actor.inventory.length < 4) {
            const gift = this.drawRandomItem();
            actor.inventory.push(gift);
            detail = `🎲 ${actor.name} rolled ${diceRoll} — got ${ITEM_CATALOG[gift].name}!`;
          } else {
            actor.armor = true;
            detail = `🎲 ${actor.name} rolled ${diceRoll} — deployed RIOT PLATE!`;
          }
        } else if (!actor.armor) {
          actor.armor = true;
          detail = `🎲 ${actor.name} rolled ${diceRoll} — deployed RIOT PLATE!`;
        } else {
          this.ensureChamberLoaded();
          const actual = this.shells[0];
          const perceived: ShellType =
            this.shellDisguised && actor.id !== this.shellDisguisedById
              ? actual === 'LIVE'
                ? 'BLANK'
                : 'LIVE'
              : actual;
          actor.knownCurrentShell = perceived;
          revealedShell = perceived;
          detail = actor.isBot
            ? `🎲 ${actor.name} rolled ${diceRoll} — scanned chamber.`
            : `🎲 ROLLED ${diceRoll} — CHAMBER: ${perceived}!`;
        }
        break;
      }
      case 'PANIC_BUTTON': {
        const foes = this.getActivePlayers().filter((p) => p.id !== actor.id);
        if (foes.length > 0) {
          const unlucky = foes[Math.floor(this.rng() * foes.length)];
          detail = `🚨 ${actor.name} SLAMMED PANIC BUTTON → ${unlucky.name}!`;
          this.phase = 'BUST_ROULETTE';
          this.events.emit('ITEM_USED', { playerId: actor.id, itemId, targetId: unlucky.id, detail });
          this.events.emit('LOG_MESSAGE', { text: detail, tone: 'danger' });
          this.emitStateUpdate();
          const preAimDelay = this.timings.aimDelayMs > 0 ? 220 : 0;
          this.schedule(() => {
            this.events.emit('REVOLVER_AIMING', { shooterId: actor.id, targetId: unlucky.id, isSelfShot: false });
            this.schedule(() => {
              this.fireRevolver(actor.id, unlucky.id, false);
              this.emitStateUpdate();
              this.schedule(() => {
                if (!this.hasActiveHuman() || this.getActivePlayers().length <= 1) {
                  this.completeRound();
                } else {
                  this.phase = 'PLAYER_TURN';
                  this.emitStateUpdate();
                  if (actor.eliminated || actor.stood || actor.busted) {
                    this.advanceTurn();
                  } else if (actor.isBot) {
                    this.events.emit('TURN_STARTED', { player: { ...actor }, state: this.getSerializableState() });
                  }
                }
              }, this.timings.postShotDelayMs);
            }, this.timings.aimDelayMs);
          }, preAimDelay);
          return true;
        }
        detail = `${actor.name} slammed Panic Button — no targets!`;
        break;
      }
    }

    this.events.emit('ITEM_USED', {
      playerId: actor.id,
      itemId,
      targetId: targetPlayerId,
      detail,
      revealedShell,
      ejectedShell,
      diceRoll,
    });
    this.events.emit('LOG_MESSAGE', {
      text: detail || `${actor.name} used ${ITEM_CATALOG[itemId].name}.`,
      tone:
        itemId === 'SAW' || itemId === 'HANDCUFFS' || itemId === 'REVERSE_MAGNET' || itemId === 'ADRENALINE'
          ? 'danger'
          : 'accent',
    });

    this.emitStateUpdate();

    // Bug 2 fix: if RIGGED_DICE locked hand to 21 during PLAYER_TURN, auto-advance turn cleanly!
    if (lockedExact21 && this.phase === 'PLAYER_TURN' && this.getCurrentPlayer()?.id === actor.id) {
      this.advanceTurn();
    }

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
      case 'J':
        return '🃏';
    }
  }

  playerHit(playerId: string): boolean {
    if (this.phase !== 'PLAYER_TURN') return false;
    const player = this.getCurrentPlayer();
    if (!player || player.id !== playerId || player.eliminated || player.stood || player.busted) {
      return false;
    }

    const card = this.drawCard(true);
    player.cards.push(card);
    const score = calculateHandScore(player.cards);

    this.events.emit('CARD_DEALT', { playerId: player.id, card, handScore: score, isInitial: false });

    if (card.rank === 'JOKER') {
      player.stood = true;
      let bonusItem: ItemId | null = null;
      if (player.inventory.length < 4) {
        bonusItem = this.drawRandomItem();
        player.inventory.push(bonusItem);
      }
      this.events.emit('JOKER_DRAWN', { playerId: player.id, bonusItem });
      this.events.emit('PERFECT_21', { playerId: player.id });
      this.events.emit('LOG_MESSAGE', {
        text: `🃏 JOKER! ${player.name} → 21${bonusItem ? ` + ${ITEM_CATALOG[bonusItem].name}` : ''}!`,
        tone: 'success',
      });
      this.emitStateUpdate();
      this.advanceTurn();
      return true;
    }

    const visibleInfo = this.getVisibleHandScore(player, player.isBot ? undefined : player.id);
    this.events.emit('LOG_MESSAGE', {
      text: `${player.name} HIT → ${card.rank}${this.suitSymbol(card.suit)} (${visibleInfo.hidden ? `?+${visibleInfo.total}` : score.total})`,
      tone: 'info',
    });

    if (score.total === 21) {
      player.stood = true;
      this.events.emit('PERFECT_21', { playerId: player.id });
      this.events.emit('LOG_MESSAGE', {
        text: `BLACKJACK 21! ${player.name} locks in!`,
        tone: 'success',
      });
      this.emitStateUpdate();
      this.advanceTurn();
      return true;
    }

    if (score.total > 21) {
      player.busted = true;
      player.tilt = true;
      this.phase = 'BUST_ROULETTE';

      this.events.emit('PLAYER_BUSTED', { playerId: player.id, score: score.total });
      this.events.emit('LOG_MESSAGE', {
        text: `BUST (${score.total})! Turret locks on ${player.name}!`,
        tone: 'danger',
      });
      this.emitStateUpdate();

      const preAimDelay = this.timings.bustAimDelayMs > 0 ? 220 : 0;
      this.schedule(() => {
        this.events.emit('REVOLVER_AIMING', { shooterId: player.id, targetId: player.id, isSelfShot: true });
        this.schedule(() => {
          this.fireRevolver(player.id, player.id, true);
          this.emitStateUpdate();
          this.schedule(() => {
            if (!this.hasActiveHuman() || this.getActivePlayers().length <= 1) {
              this.completeRound();
            } else {
              this.phase = 'PLAYER_TURN';
              this.advanceTurn();
            }
          }, this.timings.postShotDelayMs);
        }, this.timings.bustAimDelayMs);
      }, preAimDelay);
      return true;
    }

    this.emitStateUpdate();
    if (player.isBot) {
      this.events.emit('TURN_STARTED', { player: { ...player }, state: this.getSerializableState() });
    }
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
    const visibleInfo = this.getVisibleHandScore(player, player.isBot ? undefined : player.id);
    this.events.emit('PLAYER_STOOD', { playerId: player.id, score });
    this.events.emit('LOG_MESSAGE', {
      text: `${player.name} STOOD (${visibleInfo.hidden ? `?+${visibleInfo.total}` : score}).`,
      tone: 'info',
    });

    this.emitStateUpdate();
    this.advanceTurn();
    return true;
  }

  private beginTurretPhase(): void {
    // Showdown: reveal all hidden hole cards!
    this.holeCardsRevealed = true;

    const active = this.getActivePlayers();
    if (!this.hasActiveHuman() || active.length <= 1) {
      this.completeRound();
      return;
    }

    const allStanding = active.filter((p) => p.stood && !p.busted);
    if (allStanding.length === 0) {
      this.events.emit('TURRET_WINNER_CROWNED', {
        winnerId: null,
        score: 0,
        isTieBreak: false,
      });
      this.events.emit('LOG_MESSAGE', {
        text: 'Everyone busted! Turret resets.',
        tone: 'warn',
      });
      this.emitStateUpdate();
      this.schedule(() => this.completeRound(), this.timings.roundEndDelayMs);
      return;
    }

    const cuffedStanding = allStanding.filter((p) => p.handcuffed);
    const eligibleStanding = allStanding.filter((p) => !p.handcuffed);
    const standing = eligibleStanding.length > 0 ? eligibleStanding : allStanding;

    if (cuffedStanding.length > 0 && eligibleStanding.length > 0) {
      const names = cuffedStanding.map((p) => p.name.split(' ')[0]).join(', ');
      this.events.emit('LOG_MESSAGE', {
        text: `⛓ ${names} locked out by Shock Cuffs!`,
        tone: 'warn',
      });
    }

    const sorted = [...standing].sort(
      (a, b) => calculateHandScore(b.cards).total - calculateHandScore(a.cards).total,
    );
    const bestScore = calculateHandScore(sorted[0].cards).total;
    const tiedWinners = sorted.filter((p) => calculateHandScore(p.cards).total === bestScore);

    let winner = tiedWinners[0];
    let isTieBreak = false;
    if (tiedWinners.length > 1) {
      isTieBreak = true;
      winner = tiedWinners[Math.floor(this.rng() * tiedWinners.length)];

      // EXTRA COMBAT 1: Sudden-Death Tiebreaker Graze!
      // Losing tied contenders take a 1-HP spark graze if the chamber is hot (blocked by Riot Plate).
      const hotChamber = this.shells[0] === 'LIVE';
      if (hotChamber) {
        for (const loser of tiedWinners) {
          if (loser.id === winner.id || loser.eliminated) continue;
          if (loser.armor) {
            loser.armor = false;
            this.events.emit('LOG_MESSAGE', {
              text: `⚔ TIE AT ${bestScore}! ${loser.name}'s Riot Plate blocked the Sudden-Death graze!`,
              tone: 'accent',
            });
          } else {
            loser.hp = Math.max(0, loser.hp - 1);
            if (loser.hp <= 0) loser.eliminated = true;
            else loser.panic = loser.hp <= 1;
            this.events.emit('LOG_MESSAGE', {
              text: `⚔ SUDDEN-DEATH TIE AT ${bestScore}! Spark grazes ${loser.name} (-1 HP) — ${winner.name} takes turret!`,
              tone: 'danger',
            });
          }
        }
      } else {
        this.events.emit('LOG_MESSAGE', {
          text: `⚔ TIE AT ${bestScore}! Fate-spin crowns ${winner.name}!`,
          tone: 'warn',
        });
      }

      if (!this.hasActiveHuman() || this.getActivePlayers().length <= 1) {
        this.emitStateUpdate();
        this.completeRound();
        return;
      }
    } else {
      this.events.emit('LOG_MESSAGE', {
        text: `🎯 ${winner.name} WINS (${bestScore}) — TURRET CONTROL!`,
        tone: 'success',
      });
    }

    winner.itemsUsedThisTurn = 0;
    this.turretControllerId = winner.id;
    this.turretBonusDamage = 0;
    this.turretSelfShotUsedThisRound = false;
    this.phase = 'TURRET_CONTROL';

    this.events.emit('TURRET_WINNER_CROWNED', {
      winnerId: winner.id,
      score: bestScore,
      isTieBreak,
    });
    this.emitStateUpdate();

    const prePromptDelay = this.timings.aimDelayMs > 0 ? 220 : 0;
    this.schedule(() => {
      this.promptTurretController();
    }, prePromptDelay);
  }

  private promptTurretController(): void {
    if (this.phase === 'GAME_OVER' || this.phase === 'ROUND_END') return;
    if (!this.hasActiveHuman() || this.getActivePlayers().length <= 1) {
      this.completeRound();
      return;
    }

    const controller = this.getPlayerById(this.turretControllerId ?? '');
    if (!controller || controller.eliminated) {
      this.completeRound();
      return;
    }

    const validOpponents = this.getActivePlayers()
      .filter((p) => p.id !== controller.id)
      .map((p) => p.id);

    if (validOpponents.length === 0) {
      this.completeRound();
      return;
    }

    const canShootSelf = !this.turretSelfShotUsedThisRound;

    if (!controller.isBot) {
      this.phase = 'TARGET_SELECT';
      this.pendingTargetPurpose = 'TURRET_FIRE';
      this.emitStateUpdate();
      this.events.emit('TARGET_SELECT_REQUIRED', {
        shooterId: controller.id,
        purpose: 'TURRET_FIRE',
        validTargetIds: validOpponents,
        canShootSelf,
      });
      return;
    }

    this.phase = 'TURRET_CONTROL';
    this.emitStateUpdate();
    this.events.emit('TURRET_BOT_DECISION', {
      controllerId: controller.id,
      canShootSelf,
    });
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

    if (purpose === 'ADRENALINE') {
      const idx = this.pendingItemIndex;
      const restoreTurret = this.returnToTurretAfterItem;
      const actor = restoreTurret
        ? this.getPlayerById(this.turretControllerId ?? '')
        : this.getCurrentPlayer();
      this.phase = restoreTurret ? 'TURRET_CONTROL' : 'PLAYER_TURN';
      this.pendingTargetPurpose = null;
      this.pendingItemIndex = null;
      this.returnToTurretAfterItem = false;
      const ok = actor && idx !== null ? this.useItem(actor.id, idx, targetId) : false;
      if (restoreTurret) {
        this.promptTurretController();
      }
      return ok;
    }

    if (purpose === 'TURRET_FIRE') {
      const controllerId = this.turretControllerId;
      if (!controllerId) return false;
      const target = this.getPlayerById(targetId);
      if (!target || target.eliminated) return false;
      if (targetId === controllerId && this.turretSelfShotUsedThisRound) return false;

      this.phase = 'TURRET_CONTROL';
      this.pendingTargetPurpose = null;
      this.executeTurretShot(controllerId, targetId);
      return true;
    }

    return false;
  }

  cancelTargetSelection(): void {
    if (
      this.phase === 'TARGET_SELECT' &&
      (this.pendingTargetPurpose === 'HANDCUFFS' || this.pendingTargetPurpose === 'ADRENALINE')
    ) {
      const restoreTurret = this.returnToTurretAfterItem;
      this.pendingTargetPurpose = null;
      this.pendingItemIndex = null;
      this.returnToTurretAfterItem = false;
      if (restoreTurret) {
        this.promptTurretController();
      } else {
        this.phase = 'PLAYER_TURN';
        this.emitStateUpdate();
      }
    }
  }

  executeTurretShot(shooterId: string, targetId: string): void {
    const shooter = this.getPlayerById(shooterId);
    const target = this.getPlayerById(targetId);
    if (!shooter || !target || shooter.eliminated || target.eliminated) {
      this.completeRound();
      return;
    }

    const isSelfShot = shooter.id === target.id;
    let finalTargetId = target.id;

    if (!isSelfShot && target.reverseMagnet) {
      target.reverseMagnet = false;
      finalTargetId = shooter.id;
      this.events.emit('REVERSE_MAGNET_TRIGGERED', {
        victimId: target.id,
        reflectedTargetId: shooter.id,
      });
      this.events.emit('LOG_MESSAGE', {
        text: `🧲 UNO-REVERSE! ${target.name} reflected turret back at ${shooter.name}!`,
        tone: 'danger',
      });
    } else {
      this.events.emit('LOG_MESSAGE', {
        text: isSelfShot
          ? `${shooter.name} gambles on a SELF-SHOT!`
          : `${shooter.name} locks turret on ${target.name}...`,
        tone: isSelfShot ? 'accent' : 'warn',
      });
    }

    this.events.emit('REVOLVER_AIMING', {
      shooterId: shooter.id,
      targetId: finalTargetId,
      isSelfShot: finalTargetId === shooter.id,
    });

    this.schedule(() => {
      const result = this.fireRevolver(shooter.id, finalTargetId, finalTargetId === shooter.id);
      this.emitStateUpdate();

      if (!this.hasActiveHuman() || this.getActivePlayers().length <= 1) {
        this.schedule(() => this.completeRound(), this.timings.postShotDelayMs);
        return;
      }

      // WINNER SELF-SHOT GAMBLE REWARD
      if (isSelfShot && finalTargetId === shooter.id && result.shell === 'BLANK' && !shooter.eliminated) {
        this.turretSelfShotUsedThisRound = true;
        const extraDmg = this.modifier === 'HIGH_VOLTAGE' ? 2 : 1;
        this.turretBonusDamage += extraDmg;
        let bonusItem: ItemId | null = null;
        if (shooter.inventory.length < 4) {
          bonusItem = this.drawRandomItem();
          shooter.inventory.push(bonusItem);
        }

        if (!shooter.isBot) {
          Persistence.updateCareer((c) => ({
            ...c,
            selfShotGamblesWon: c.selfShotGamblesWon + 1,
          }));
        }

        this.events.emit('SELF_SHOT_EXTRA_TURN', {
          playerId: shooter.id,
          bonusItem,
          bonusDamage: this.turretBonusDamage,
        });
        this.events.emit('LOG_MESSAGE', {
          text: `🔥 BLANK! ${shooter.name} wins EXTRA SHOT (+${extraDmg} DMG)${bonusItem ? ` & ${ITEM_CATALOG[bonusItem].name}` : ''}!`,
          tone: 'success',
        });
        this.emitStateUpdate();

        this.schedule(() => this.promptTurretController(), this.timings.postShotDelayMs);
        return;
      }

      // EXTRA COMBAT 2: Coward's Grazing Roulette!
      // If 3+ survivors remain, any non-busted player who hid behind a cowardly hand (<16) faces a secondary turret check!
      if (!this.cowardRouletteUsedThisRound && this.getActivePlayers().length >= 3) {
        const cowards = this.getActivePlayers()
          .filter(
            (p) =>
              p.id !== shooter.id &&
              p.id !== finalTargetId &&
              p.stood &&
              !p.busted &&
              calculateHandScore(p.cards).total < 16,
          )
          .sort((a, b) => calculateHandScore(a.cards).total - calculateHandScore(b.cards).total);

        if (cowards.length > 0) {
          this.cowardRouletteUsedThisRound = true;
          const coward = cowards[0];
          const cowardScore = calculateHandScore(coward.cards).total;
          this.events.emit('LOG_MESSAGE', {
            text: `⚠ COWARD'S ROULETTE! ${coward.name} hid on ${cowardScore} — secondary turret strike!`,
            tone: 'danger',
          });
          this.schedule(() => {
            this.events.emit('REVOLVER_AIMING', {
              shooterId: coward.id,
              targetId: coward.id,
              isSelfShot: true,
            });
            this.schedule(() => {
              this.fireRevolver(coward.id, coward.id, true);
              this.emitStateUpdate();
              this.schedule(() => this.completeRound(), this.timings.roundEndDelayMs);
            }, this.timings.aimDelayMs);
          }, this.timings.postShotDelayMs);
          return;
        }
      }

      this.schedule(() => this.completeRound(), this.timings.roundEndDelayMs);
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
    this.initialShellBatch = [...batch];
    this.shellDisguised = false;
    this.shellDisguisedById = null;
    const { live, blank } = this.getShellCounts();
    for (const p of this.players) p.knownCurrentShell = null;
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
      text: `AUTO-RELOAD: ${live} LIVE · ${blank} BLANK!`,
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
    this.shellDisguised = false;
    this.shellDisguisedById = null;

    for (const p of this.players) p.knownCurrentShell = null;

    const sawedBonus = Boolean(shooter?.sawed);
    if (shooter) shooter.sawed = false;

    let damage = 0;
    let armorBlocked = false;
    let ricochetVictimId: string | undefined;

    if (shell === 'LIVE' && target && !target.eliminated) {
      const modBonus = this.modifier === 'DOUBLE_BARREL' ? 1 : 0;
      damage = 1 + (sawedBonus ? 1 : 0) + modBonus + this.turretBonusDamage;
      this.turretBonusDamage = 0;

      if (target.armor) {
        target.armor = false;
        armorBlocked = true;
        damage = 0;
      }

      target.hp = Math.max(0, target.hp - damage);
      if (target.hp <= 0) {
        target.eliminated = true;
        target.panic = false;
        if (shooter && !shooter.isBot && target.id !== shooter.id) {
          Persistence.updateCareer((c) => ({
            ...c,
            eliminationsScored: c.eliminationsScored + 1,
          }));
        }
      } else if (!armorBlocked) {
        target.panic = target.hp <= 1;
        target.tilt = true;
      }

      if (!armorBlocked && this.modifier === 'RICOCHET' && this.rng() < 0.35) {
        const bystanders = this.getActivePlayers().filter((p) => p.id !== target.id);
        if (bystanders.length > 0) {
          const splashTarget = bystanders[Math.floor(this.rng() * bystanders.length)];
          ricochetVictimId = splashTarget.id;
          splashTarget.hp = Math.max(0, splashTarget.hp - 1);
          if (splashTarget.hp <= 0) {
            splashTarget.eliminated = true;
            if (shooter && !shooter.isBot && splashTarget.id !== shooter.id) {
              Persistence.updateCareer((c) => ({
                ...c,
                eliminationsScored: c.eliminationsScored + 1,
              }));
            }
          } else {
            splashTarget.panic = splashTarget.hp <= 1;
          }
          this.events.emit('LOG_MESSAGE', {
            text: `💥 RICOCHET! Shrapnel clips ${splashTarget.name} (-1 HP)!`,
            tone: 'danger',
          });
        }
      }
    } else if (shell === 'BLANK') {
      if (!isSelfShot) this.turretBonusDamage = 0;
    }

    const eliminated = Boolean(target?.eliminated);

    this.events.emit('REVOLVER_FIRED', {
      shooterId,
      targetId,
      shell,
      damage,
      armorBlocked,
      sawedBonus,
      ricochetVictimId,
      targetHpAfter: target?.hp ?? 0,
      eliminated,
      isSelfShot,
    });

    if (shell === 'LIVE') {
      if (armorBlocked) {
        this.events.emit('LOG_MESSAGE', {
          text: `🛡 RIOT PLATE DEFLECTED LIVE ROUND on ${target?.name ?? targetId}!`,
          tone: 'success',
        });
      } else {
        this.events.emit('LOG_MESSAGE', {
          text: `💥 LIVE HIT! ${target?.name ?? targetId} -${damage} HP${eliminated ? ' — FLATLINED!' : ''}`,
          tone: 'danger',
        });
      }
    } else {
      this.events.emit('LOG_MESSAGE', {
        text: `*CLICK* BLANK — ${target?.name ?? targetId} lives!`,
        tone: 'success',
      });
    }

    // Bug 5 fix: auto-reload immediately when cylinder empties so HUD never shows 0 LIVE · 0 BLANK!
    if (this.shells.length === 0) {
      this.reloadCylinderMidRound();
    }

    return { shell, damage, eliminated };
  }

  completeRound(): void {
    if (this.phase === 'GAME_OVER' || this.phase === 'ROUND_END') return;
    this.clearTimers();
    this.phase = 'ROUND_END';

    if (!this.hasActiveHuman()) {
      this.finishGame(false, 'All operators flatlined. The Black Room claims another debt.');
      return;
    }

    const active = this.getActivePlayers();
    Persistence.updateCareer((c) => ({
      ...c,
      roundsSurvived: c.roundsSurvived + 1,
    }));

    this.events.emit('ROUND_ENDED', {
      round: this.round,
      survivorsCount: active.length,
    });

    if (active.length === 1 && !active[0].isBot) {
      // EXTRA ROUND: Final Overtime Boss ("THE WARDEN // OVERSEER")!
      if (this.enableExtraRound && !this.extraRoundTriggered) {
        this.extraRoundTriggered = true;
        const survivor = active[0];
        survivor.hp = Math.min(survivor.maxHp, survivor.hp + 1);
        if (survivor.inventory.length < 4) {
          survivor.inventory.push(this.drawRandomItem());
        }

        const deadBotIdx = this.players.findIndex((p) => p.isBot && p.eliminated);
        const bossSeatIndex = deadBotIdx >= 0 ? this.players[deadBotIdx].seatIndex : this.players.length;
        const wardenAppearance = createWardenAppearance();
        const warden: PlayerState = {
          id: 'bot-warden',
          name: 'WARDEN // OVERSEER',
          seatIndex: bossSeatIndex,
          isBot: true,
          archetype: 'TACTICAL',
          accentColor: wardenAppearance.accentColor,
          appearance: wardenAppearance,
          hp: Math.max(3, survivor.maxHp),
          maxHp: Math.max(3, survivor.maxHp),
          cards: [],
          inventory: ['MAGNIFIER', 'SAW'],
          itemsUsedThisTurn: 0,
          stood: false,
          busted: false,
          eliminated: false,
          handcuffed: false,
          armor: false,
          sawed: false,
          reverseMagnet: false,
          panic: false,
          tilt: false,
          knownCurrentShell: null,
        };

        if (deadBotIdx >= 0) {
          this.players[deadBotIdx] = warden;
        } else {
          this.players.push(warden);
        }

        this.round += 1;
        this.events.emit('EXTRA_ROUND_BOSS_ENTERED', { boss: { ...warden }, round: this.round });
        this.events.emit('LOG_MESSAGE', {
          text: `🔥 EXTRA ROUND! WARDEN // OVERSEER enters for Final Overtime (+1 HP granted)!`,
          tone: 'danger',
        });
        this.emitStateUpdate();

        this.schedule(() => {
          if (this.phase === 'ROUND_END') {
            this.startRound();
          }
        }, this.timings.roundEndDelayMs);
        return;
      }

      this.finishGame(
        true,
        this.extraRoundTriggered
          ? `${active[0].name} DEFEATED THE WARDEN! Ultimate champion of the Black Room!`
          : `LAST SURVIVOR! ${active[0].name} owns the Black Room!`,
      );
      return;
    }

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
      }));
    }

    const alive = this.getActivePlayers();
    const winnerName = victory ? alive[0]?.name ?? this.players[0]?.name ?? 'YOU' : alive[0]?.name ?? 'THE TURRET';

    this.emitStateUpdate();
    this.events.emit('GAME_OVER', {
      victory,
      reason,
      roundsSurvived: this.round,
      winnerName,
    });
  }

  getSerializableState(): GameStateDTO {
    return {
      version: 3,
      round: this.round,
      modifier: this.modifier,
      phase: this.phase,
      currentTurnIndex: this.currentTurnIndex,
      shells: [...this.shells],
      initialShellBatch: [...this.initialShellBatch],
      shellDisguised: this.shellDisguised,
      shellDisguisedById: this.shellDisguisedById,
      players: this.players.map((p) => ({
        ...p,
        appearance: { ...p.appearance },
        cards: p.cards.map((c) => ({ ...c })),
        inventory: [...p.inventory],
      })),
      turretControllerId: this.turretControllerId,
      turretBonusDamage: this.turretBonusDamage,
      turretSelfShotUsedThisRound: this.turretSelfShotUsedThisRound,
      pendingTargetPurpose: this.pendingTargetPurpose,
      pendingItemIndex: this.pendingItemIndex,
      extraRoundTriggered: this.extraRoundTriggered,
      holeCardsRevealed: this.holeCardsRevealed,
      difficulty: this.difficulty,
    };
  }

  restoreFromDTO(dto: GameStateDTO): boolean {
    if (!dto || dto.version !== 3 || !Array.isArray(dto.players) || dto.players.length < 2) {
      return false;
    }
    this.clearTimers();
    this.refillShoe(dto.modifier === 'JOKER_FEVER' ? 4 : 0);
    this.round = dto.round;
    this.modifier = dto.modifier;
    this.phase = dto.phase;
    this.currentTurnIndex = dto.currentTurnIndex;
    this.shells = [...dto.shells];
    this.initialShellBatch = [...dto.initialShellBatch];
    this.shellDisguised = Boolean(dto.shellDisguised);
    this.shellDisguisedById = dto.shellDisguisedById ?? null;
    this.extraRoundTriggered = Boolean(dto.extraRoundTriggered);
    this.holeCardsRevealed = Boolean(dto.holeCardsRevealed);
    this.difficulty = dto.difficulty ?? 'HARD';
    this.players = dto.players.map((p) => ({
      ...p,
      appearance: p.appearance
        ? { ...p.appearance }
        : generateCharacterAppearance(1337 + p.seatIndex, p.seatIndex, p.isBot, p.name),
      cards: p.cards.map((c) => ({ ...c })),
      inventory: [...p.inventory],
    }));
    this.turretControllerId = dto.turretControllerId;
    this.turretBonusDamage = dto.turretBonusDamage;
    this.turretSelfShotUsedThisRound = dto.turretSelfShotUsedThisRound;
    this.pendingTargetPurpose = dto.pendingTargetPurpose;
    this.pendingItemIndex = dto.pendingItemIndex;

    this.events.emit('GAME_RESTORED', { state: this.getSerializableState() });
    this.emitStateUpdate();

    if (this.phase === 'ROUND_END' || this.phase === 'SHELL_LOAD') {
      this.startRound();
    } else if (this.phase === 'BUST_ROULETTE') {
      this.phase = 'PLAYER_TURN';
      this.advanceTurn();
    } else if (this.phase === 'PLAYER_TURN') {
      const current = this.getCurrentPlayer();
      if (current && !current.eliminated && !current.stood && !current.busted) {
        this.events.emit('TURN_STARTED', { player: { ...current }, state: this.getSerializableState() });
      } else {
        this.advanceTurn();
      }
    } else if (this.phase === 'TURRET_CONTROL' || this.phase === 'TARGET_SELECT') {
      this.promptTurretController();
    }
    return true;
  }

  private emitStateUpdate(): void {
    this.events.emit('STATE_UPDATED', { state: this.getSerializableState() });
  }
}
