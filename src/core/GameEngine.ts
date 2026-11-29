import { EventBus } from './EventBus.ts';
import { Persistence } from './Persistence.ts';
import {
  ALL_ITEM_IDS,
  CARD_PHASE_ONLY_ITEMS,
  ITEM_CATALOG,
  ROUND_MODIFIERS,
  type BotArchetype,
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
  shellLoadDelayMs: 1700,
  bustAimDelayMs: 1100,
  aimDelayMs: 1100,
  postShotDelayMs: 1100,
  roundEndDelayMs: 1300,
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
  players: PlayerState[] = [];
  turretControllerId: string | null = null;
  turretBonusDamage = 0;
  turretSelfShotUsedThisRound = false;
  pendingTargetPurpose: 'TURRET_FIRE' | 'HANDCUFFS' | null = null;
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

  private drawCard(allowJoker = true): Card {
    if (this.shoe.length < 12) {
      this.refillShoe(this.modifier === 'JOKER_FEVER' ? 4 : 0);
    }
    let card = this.shoe.pop()!;
    if (!allowJoker && card.rank === 'JOKER') {
      // Keep Jokers for exciting mid-turn hits rather than silent initial deals
      this.shoe.unshift(card);
      card = this.shoe.pop()!;
    }
    return card;
  }

  private drawRandomItem(): ItemId {
    const idx = Math.floor(this.rng() * ALL_ITEM_IDS.length);
    return ALL_ITEM_IDS[idx];
  }

  generateShellBatch(minCount = 4, maxCount = 6): ShellType[] {
    const count = minCount + Math.floor(this.rng() * (maxCount - minCount + 1));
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

    this.round = 1;
    this.modifier = 'STANDARD';
    this.phase = 'SHELL_LOAD';
    this.currentTurnIndex = 0;
    this.shellDisguised = false;
    this.turretControllerId = null;
    this.turretBonusDamage = 0;
    this.turretSelfShotUsedThisRound = false;
    this.pendingTargetPurpose = null;
    this.pendingItemIndex = null;
    this.refillShoe(0);

    const humanName = (config.playerName || 'YOU').trim().slice(0, 18) || 'YOU';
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
        reverseMagnet: false,
        panic: false,
        tilt: false,
        knownCurrentShell: null,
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
    this.turretControllerId = null;
    this.turretBonusDamage = 0;
    this.turretSelfShotUsedThisRound = false;
    this.pendingTargetPurpose = null;
    this.pendingItemIndex = null;

    // Pick Round Wildcard Modifier (Round 1 is Standard; Round 2+ escalates!)
    if (this.round === 1) {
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
      text: `ROUND ${this.round} [${modMeta.name}] — ${live} LIVE · ${blank} BLANK loaded.`,
      tone: 'accent',
    });
    this.events.emit('SHELL_BATCH_REVEALED', {
      batch: [...batch],
      liveCount: live,
      blankCount: blank,
      isReload: false,
    });

    // Deal 2 initial cards to each active player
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
          text: `${p.name} dealt NATURAL BLACKJACK 21!`,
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
    if (active.length <= 1 || this.players[0].eliminated) {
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
        // Keep candidate.handcuffed = true for the entire round so 3D cuffs stay visible
        // AND beginTurretPhase() disqualifies them from winning turret control this round!
        candidate.stood = true;
        this.events.emit('LOG_MESSAGE', {
          text: `⛓ ${candidate.name} is SHOCK-CUFFED — draw skipped & LOCKED OUT of Turret Control this round!`,
          tone: 'warn',
        });
        this.emitStateUpdate();
        const cuffDelay = this.timings.aimDelayMs > 0 ? 950 : 0;
        this.schedule(() => this.advanceTurn(), cuffDelay);
        return;
      }

      this.phase = 'PLAYER_TURN';
      this.emitStateUpdate();
      this.events.emit('TURN_STARTED', { player: { ...candidate }, state: this.getSerializableState() });
      return;
    }

    // All active players have stood or busted -> Crown Round Winner for Turret Control!
    this.beginTurretPhase();
  }

  useItem(playerId: string, itemIndex: number, targetPlayerId?: string): boolean {
    if (this.phase !== 'PLAYER_TURN' && this.phase !== 'TURRET_CONTROL' && this.phase !== 'TARGET_SELECT') {
      return false;
    }
    if (this.phase === 'TARGET_SELECT' && this.pendingTargetPurpose === 'HANDCUFFS') {
      return false;
    }
    const actor =
      this.phase === 'PLAYER_TURN'
        ? this.getCurrentPlayer()
        : this.getPlayerById(this.turretControllerId ?? '');
    if (!actor || actor.id !== playerId || actor.eliminated) return false;
    if (actor.itemsUsedThisTurn >= 2) {
      this.events.emit('LOG_MESSAGE', { text: 'Max 2 table items per turn.', tone: 'warn' });
      return false;
    }
    if (itemIndex < 0 || itemIndex >= actor.inventory.length) return false;

    const itemId = actor.inventory[itemIndex];

    if (this.phase !== 'PLAYER_TURN' && CARD_PHASE_ONLY_ITEMS.includes(itemId)) {
      this.events.emit('LOG_MESSAGE', {
        text: `Use ${ITEM_CATALOG[itemId].name} during your Card Draw turn!`,
        tone: 'warn',
      });
      return false;
    }

    // Handcuffs target selection if human didn't specify target
    if (itemId === 'HANDCUFFS' && !targetPlayerId) {
      const validTargets = this.getActivePlayers()
        .filter((p) => p.id !== actor.id && !p.handcuffed)
        .map((p) => p.id);
      if (validTargets.length === 0) {
        this.events.emit('LOG_MESSAGE', { text: 'No un-cuffed opponents left to cuff.', tone: 'warn' });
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
        shooterId: actor.id,
        purpose: 'HANDCUFFS',
        validTargetIds: validTargets,
        canShootSelf: false,
      });
      return true;
    }

    if (itemId === 'KEVLAR' && actor.armor) {
      this.events.emit('LOG_MESSAGE', { text: 'Riot Plate is already equipped.', tone: 'warn' });
      return false;
    }
    if (itemId === 'SAW' && actor.sawed) {
      this.events.emit('LOG_MESSAGE', { text: 'Turret barrel is already overcharged!', tone: 'warn' });
      return false;
    }
    if (itemId === 'REVERSE_MAGNET' && actor.reverseMagnet) {
      this.events.emit('LOG_MESSAGE', { text: 'Uno-Reverse Magnet is already armed on your seat!', tone: 'warn' });
      return false;
    }

    actor.inventory.splice(itemIndex, 1);
    actor.itemsUsedThisTurn += 1;

    let detail = '';
    let revealedShell: ShellType | undefined;
    let ejectedShell: ShellType | undefined;
    let diceRoll: number | undefined;

    switch (itemId) {
      case 'MAGNIFIER': {
        this.ensureChamberLoaded();
        const actual = this.shells[0];
        // If Fake Paint is active and a bot peeks, they get tricked!
        const perceived: ShellType =
          actor.isBot && this.shellDisguised ? (actual === 'LIVE' ? 'BLANK' : 'LIVE') : actual;
        revealedShell = perceived;
        actor.knownCurrentShell = perceived;
        detail = actor.isBot
          ? `${actor.name} peeked into the center turret chamber.`
          : `SPY LOUPE: Chamber is ${actual}${this.shellDisguised ? ' (painted decoy active!)' : ''}!`;
        break;
      }
      case 'INVERTER': {
        this.ensureChamberLoaded();
        this.shells[0] = this.shells[0] === 'LIVE' ? 'BLANK' : 'LIVE';
        this.shellDisguised = false;
        for (const p of this.players) {
          p.knownCurrentShell = p.id === actor.id && p.knownCurrentShell ? this.shells[0] : null;
        }
        detail = `${actor.name} zapped the turret — chamber polarity FLIPPED!`;
        break;
      }
      case 'SAW': {
        actor.sawed = true;
        detail = `${actor.name} overcharged the turret barrel! Next LIVE shot deals +1 extra damage!`;
        break;
      }
      case 'BEER': {
        this.ensureChamberLoaded();
        ejectedShell = this.shells.shift()!;
        this.shellDisguised = false;
        for (const p of this.players) p.knownCurrentShell = null;
        detail = `${actor.name} popped Ejector Brew — turret spit out a ${ejectedShell} shell!`;
        if (this.shells.length === 0) {
          this.reloadCylinderMidRound();
        }
        break;
      }
      case 'HANDCUFFS': {
        const target = this.getPlayerById(targetPlayerId ?? '');
        if (target && !target.eliminated) {
          target.handcuffed = true;
          detail = `${actor.name} snapped SHOCK CUFFS onto ${target.name}!`;
        }
        break;
      }
      case 'KEVLAR': {
        actor.armor = true;
        detail = `🛡 ${actor.name} deployed RIOT PLATE ARMOR (blocks 100% of next LIVE shot!).`;
        break;
      }
      case 'REVERSE_MAGNET': {
        actor.reverseMagnet = true;
        detail = `${actor.name} slammed an UNO-REVERSE MAGNET onto the felt! Next incoming shot reflects 180°!`;
        break;
      }
      case 'FAKE_PAINT': {
        this.ensureChamberLoaded();
        this.shellDisguised = true;
        for (const p of this.players) {
          if (p.isBot && p.id !== actor.id) {
            p.knownCurrentShell = this.shells[0] === 'LIVE' ? 'BLANK' : 'LIVE';
          }
        }
        detail = `${actor.name} sprayed FAKE BLANK PAINT into the turret — opponents' scanners are spoofed!`;
        break;
      }
      case 'RIGGED_DICE': {
        diceRoll = 1 + Math.floor(this.rng() * 6);
        const currentScore = calculateHandScore(actor.cards).total;
        if (diceRoll >= 5) {
          if (actor.hp < actor.maxHp) {
            actor.hp += 1;
            actor.panic = actor.hp <= 1;
            detail = `🎲 ${actor.name} rolled a JACKPOT ${diceRoll}! Restored +1 HP!`;
          } else {
            actor.cards = [
              { rank: 'A', suit: 'S' },
              { rank: 'K', suit: 'H' },
            ];
            detail = `🎲 ${actor.name} rolled a JACKPOT ${diceRoll}! Loaded Dice locked hand to EXACT 21!`;
          }
        } else if (diceRoll >= 3) {
          if (currentScore < 20) {
            actor.cards = [
              { rank: '10', suit: 'S' },
              { rank: 'Q', suit: 'D' },
            ];
            detail = `🎲 ${actor.name} rolled a ${diceRoll}! Loaded Dice upgraded hand to a clean 20!`;
          } else if (actor.inventory.length < 4) {
            const gift = this.drawRandomItem();
            actor.inventory.push(gift);
            detail = `🎲 ${actor.name} rolled a ${diceRoll} — Fate dropped a free ${ITEM_CATALOG[gift].name}!`;
          } else {
            actor.armor = true;
            detail = `🎲 ${actor.name} rolled a ${diceRoll} — Emergency RIOT PLATE deployed!`;
          }
        } else if (!actor.armor) {
          actor.armor = true;
          detail = `🎲 ${actor.name} rolled a ${diceRoll} — Emergency RIOT PLATE armor deployed!`;
        } else {
          this.ensureChamberLoaded();
          const actual = this.shells[0];
          actor.knownCurrentShell = actual;
          revealedShell = actual;
          detail = actor.isBot
            ? `🎲 ${actor.name} rolled a ${diceRoll} — scanned the turret chamber!`
            : `🎲 ROLLED ${diceRoll} — FREE CHAMBER SCAN: Current shell is ${actual}!`;
        }
        break;
      }
      case 'PANIC_BUTTON': {
        const foes = this.getActivePlayers().filter((p) => p.id !== actor.id);
        if (foes.length > 0) {
          const unlucky = foes[Math.floor(this.rng() * foes.length)];
          detail = `🚨 ${actor.name} SLAMMED THE PANIC BUTTON! Turret spins wildly toward ${unlucky.name}!`;
          // Lock phase while turret spins & fires so no race condition can occur
          this.phase = 'BUST_ROULETTE';
          this.events.emit('ITEM_USED', { playerId: actor.id, itemId, targetId: unlucky.id, detail });
          this.events.emit('LOG_MESSAGE', { text: detail, tone: 'danger' });
          this.emitStateUpdate();
          const preAimDelay = this.timings.aimDelayMs > 0 ? 250 : 0;
          this.schedule(() => {
            this.events.emit('REVOLVER_AIMING', { shooterId: actor.id, targetId: unlucky.id, isSelfShot: false });
            this.schedule(() => {
              this.fireRevolver(actor.id, unlucky.id, false);
              this.emitStateUpdate();
              this.schedule(() => {
                if (this.players[0].eliminated || this.getActivePlayers().length <= 1) {
                  this.completeRound();
                } else {
                  this.phase = 'PLAYER_TURN';
                  this.emitStateUpdate();
                  if (actor.isBot && !actor.eliminated && !actor.stood && !actor.busted) {
                    this.events.emit('TURN_STARTED', { player: { ...actor }, state: this.getSerializableState() });
                  }
                }
              }, this.timings.postShotDelayMs);
            }, this.timings.aimDelayMs);
          }, preAimDelay);
          return true;
        }
        detail = `${actor.name} slammed the Panic Button — nobody else left!`;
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
      tone: itemId === 'SAW' || itemId === 'HANDCUFFS' || itemId === 'REVERSE_MAGNET' ? 'danger' : 'accent',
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

    // Mystery JOKER Card! Instant 21 + bonus chaotic item!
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
        text: `🃏 MYSTERY JOKER! ${player.name} snaps to instant 21${bonusItem ? ` + ${ITEM_CATALOG[bonusItem].name}` : ''}!`,
        tone: 'success',
      });
      this.emitStateUpdate();
      this.advanceTurn();
      return true;
    }

    this.events.emit('LOG_MESSAGE', {
      text: `${player.name} HIT → ${card.rank}${this.suitSymbol(card.suit)} (${score.total})`,
      tone: 'info',
    });

    if (score.total === 21) {
      player.stood = true;
      this.events.emit('PERFECT_21', { playerId: player.id });
      this.events.emit('LOG_MESSAGE', {
        text: `BLACKJACK 21! ${player.name} locks in for turret control!`,
        tone: 'success',
      });
      this.emitStateUpdate();
      this.advanceTurn();
      return true;
    }

    if (score.total > 21) {
      // NEW RULE: Bust = Instant Automated Turret Roulette (NO automatic math HP damage!)
      player.busted = true;
      player.tilt = true;
      this.phase = 'BUST_ROULETTE';

      this.events.emit('PLAYER_BUSTED', { playerId: player.id, score: score.total });
      this.events.emit('LOG_MESSAGE', {
        text: `BUST (${score.total})! Automated Turret locks onto ${player.name} for Instant Roulette!`,
        tone: 'danger',
      });
      this.emitStateUpdate();

      const preAimDelay = this.timings.bustAimDelayMs > 0 ? 250 : 0;
      this.schedule(() => {
        this.events.emit('REVOLVER_AIMING', { shooterId: player.id, targetId: player.id, isSelfShot: true });
        this.schedule(() => {
          this.fireRevolver(player.id, player.id, true);
          this.emitStateUpdate();
          this.schedule(() => {
            if (this.players[0].eliminated || this.getActivePlayers().length <= 1) {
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
    this.events.emit('PLAYER_STOOD', { playerId: player.id, score });
    this.events.emit('LOG_MESSAGE', {
      text: `${player.name} STOOD on ${score}.`,
      tone: 'info',
    });

    this.emitStateUpdate();
    this.advanceTurn();
    return true;
  }

  private beginTurretPhase(): void {
    const active = this.getActivePlayers();
    if (this.players[0].eliminated || active.length <= 1) {
      this.completeRound();
      return;
    }

    const allStanding = active.filter((p) => p.stood && !p.busted);
    if (allStanding.length === 0) {
      // Everyone busted — announce reset and move cleanly to next round
      this.events.emit('TURRET_WINNER_CROWNED', {
        winnerId: null,
        score: 0,
        isTieBreak: false,
      });
      this.events.emit('LOG_MESSAGE', {
        text: 'Everyone busted! Turret resets for the next round.',
        tone: 'warn',
      });
      this.schedule(() => this.completeRound(), this.timings.roundEndDelayMs);
      return;
    }

    // Handcuffed players are disqualified from winning turret control this round!
    const cuffedStanding = allStanding.filter((p) => p.handcuffed);
    const eligibleStanding = allStanding.filter((p) => !p.handcuffed);
    const standing = eligibleStanding.length > 0 ? eligibleStanding : allStanding;

    if (cuffedStanding.length > 0 && eligibleStanding.length > 0) {
      const names = cuffedStanding.map((p) => p.name.split(' ')[0]).join(', ');
      this.events.emit('LOG_MESSAGE', {
        text: `⛓ ${names} disqualified from Turret Control by Shock Cuffs!`,
        tone: 'warn',
      });
    }

    // Find highest score <= 21
    const sorted = [...standing].sort(
      (a, b) => calculateHandScore(b.cards).total - calculateHandScore(a.cards).total,
    );
    const bestScore = calculateHandScore(sorted[0].cards).total;
    const tiedWinners = sorted.filter((p) => calculateHandScore(p.cards).total === bestScore);

    let winner = tiedWinners[0];
    let isTieBreak = false;
    if (tiedWinners.length > 1) {
      // Fate Tiebreaker: turret spins randomly to crown one of the tied winners!
      isTieBreak = true;
      winner = tiedWinners[Math.floor(this.rng() * tiedWinners.length)];
      this.events.emit('LOG_MESSAGE', {
        text: `TIE AT ${bestScore}! Turret fate-spin crowns ${winner.name} as Round Winner!`,
        tone: 'warn',
      });
    } else {
      this.events.emit('LOG_MESSAGE', {
        text: `${winner.name} WINS THE HAND (${bestScore}) and takes control of the Center Turret!`,
        tone: 'success',
      });
    }

    // Reset item budget so the Turret Winner can always use tactical items before firing!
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

    const prePromptDelay = this.timings.aimDelayMs > 0 ? 250 : 0;
    this.schedule(() => {
      this.promptTurretController();
    }, prePromptDelay);
  }

  private promptTurretController(): void {
    if (this.phase === 'GAME_OVER' || this.phase === 'ROUND_END') return;
    if (this.players[0].eliminated || this.getActivePlayers().length <= 1) {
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

    // Winner can shoot themselves for an Extra Shot gamble (once per round, or unlimited while surviving!)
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
    if (this.phase === 'TARGET_SELECT' && this.pendingTargetPurpose === 'HANDCUFFS') {
      this.phase = 'PLAYER_TURN';
      this.pendingTargetPurpose = null;
      this.pendingItemIndex = null;
      this.emitStateUpdate();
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

    // Check Uno-Reverse Magnet on opponent target!
    if (!isSelfShot && target.reverseMagnet) {
      target.reverseMagnet = false;
      finalTargetId = shooter.id;
      this.events.emit('REVERSE_MAGNET_TRIGGERED', {
        victimId: target.id,
        reflectedTargetId: shooter.id,
      });
      this.events.emit('LOG_MESSAGE', {
        text: `🧲 UNO-REVERSE MAGNET! ${target.name} yanked the turret 180° back at ${shooter.name}!`,
        tone: 'danger',
      });
    } else {
      this.events.emit('LOG_MESSAGE', {
        text: isSelfShot
          ? `${shooter.name} gambles on a SELF-SHOT for an Extra Shot!`
          : `${shooter.name} locks the center turret onto ${target.name}...`,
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

      if (this.players[0].eliminated || this.getActivePlayers().length <= 1) {
        this.schedule(() => this.completeRound(), this.timings.postShotDelayMs);
        return;
      }

      // WINNER SELF-SHOT GAMBLE REWARD:
      // If Round Winner intentionally aimed at themselves and clicked BLANK -> EXTRA SHOT + BONUS ITEM + BONUS DAMAGE!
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
          text: `🔥 CLICK BLANK! ${shooter.name} wins an EXTRA SHOT (+${extraDmg} DMG)${bonusItem ? ` & ${ITEM_CATALOG[bonusItem].name}` : ''}!`,
          tone: 'success',
        });
        this.emitStateUpdate();

        this.schedule(() => this.promptTurretController(), this.timings.postShotDelayMs);
        return;
      }

      // Otherwise turret firing turn ends -> proceed to next round cleanly!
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
    this.shellDisguised = false;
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
      text: `TURRET AUTO-RELOAD: ${live} LIVE · ${blank} BLANK!`,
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
        // Riot Plate blocks 100% of the next LIVE shot (even 2x sawed-off / overdrive!)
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

      // Ricochet Chamber modifier: 35% chance to splash 1 spark damage to a random other survivor (unless fully deflected)
      if (!armorBlocked && this.modifier === 'RICOCHET' && this.rng() < 0.35) {
        const bystanders = this.getActivePlayers().filter((p) => p.id !== target.id);
        if (bystanders.length > 0) {
          const splashTarget = bystanders[Math.floor(this.rng() * bystanders.length)];
          ricochetVictimId = splashTarget.id;
          splashTarget.hp = Math.max(0, splashTarget.hp - 1);
          if (splashTarget.hp <= 0) splashTarget.eliminated = true;
          else splashTarget.panic = splashTarget.hp <= 1;
          this.events.emit('LOG_MESSAGE', {
            text: `💥 RICOCHET SPARK! Stray shrapnel clips ${splashTarget.name} for 1 HP!`,
            tone: 'danger',
          });
        }
      }
    } else if (shell === 'BLANK') {
      // Blank resets sawed but preserves turretBonusDamage if self-shot succeeded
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
          text: `🛡 RIOT PLATE DEFLECTED THE LIVE ROUND on ${target?.name ?? targetId}! ZERO DAMAGE!`,
          tone: 'success',
        });
      } else {
        this.events.emit('LOG_MESSAGE', {
          text: `💥 BOOM! LIVE ROUND blasts ${target?.name ?? targetId} for ${damage} HP${eliminated ? ' — ELIMINATED!' : ''}`,
          tone: 'danger',
        });
      }
    } else {
      this.events.emit('LOG_MESSAGE', {
        text: `*CLICK* BLANK — ${target?.name ?? targetId} survives!`,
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
      this.finishGame(false, 'You were eliminated by the Center Turret. Only one walks out of the Black Room.');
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

    if (active.length === 1 && active[0].id === 'human') {
      this.finishGame(true, 'LAST PLAYER STANDING! Every rival flatlined — you own the Black Room!');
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
    const winnerName = victory ? this.players[0]?.name ?? 'YOU' : alive[0]?.name ?? 'THE TURRET';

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
      players: this.players.map((p) => ({
        ...p,
        cards: p.cards.map((c) => ({ ...c })),
        inventory: [...p.inventory],
      })),
      turretControllerId: this.turretControllerId,
      turretBonusDamage: this.turretBonusDamage,
      turretSelfShotUsedThisRound: this.turretSelfShotUsedThisRound,
      pendingTargetPurpose: this.pendingTargetPurpose,
      pendingItemIndex: this.pendingItemIndex,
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
    this.shellDisguised = dto.shellDisguised;
    this.players = dto.players.map((p) => ({
      ...p,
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
