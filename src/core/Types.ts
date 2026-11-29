export type ShellType = 'LIVE' | 'BLANK';

export type Suit = 'S' | 'H' | 'D' | 'C';
export type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K';

export interface Card {
  rank: Rank;
  suit: Suit;
}

export type ItemId =
  | 'MAGNIFIER'
  | 'INVERTER'
  | 'SAW'
  | 'BEER'
  | 'HANDCUFFS'
  | 'KEVLAR'
  | 'CYLINDER_SPIN'
  | 'BURNER_PHONE';

export interface ItemMeta {
  id: ItemId;
  name: string;
  shortCode: string;
  description: string;
  icon: string;
  color: string;
  requiresTarget?: boolean;
}

export const ITEM_CATALOG: Record<ItemId, ItemMeta> = {
  MAGNIFIER: {
    id: 'MAGNIFIER',
    name: 'Magnifier Loupe',
    shortCode: 'MAG',
    description: 'Secretly inspect the current chamber (LIVE or BLANK).',
    icon: '🔍',
    color: '#38bdf8',
  },
  INVERTER: {
    id: 'INVERTER',
    name: 'Polarity Inverter',
    shortCode: 'INV',
    description: 'Flip the current chamber polarity (LIVE ↔ BLANK).',
    icon: '⚡',
    color: '#a855f7',
  },
  SAW: {
    id: 'SAW',
    name: 'Bone Saw',
    shortCode: 'SAW',
    description: 'Saw off the barrel: next LIVE shot deals 2 HP damage.',
    icon: '🪚',
    color: '#f97316',
  },
  BEER: {
    id: 'BEER',
    name: 'Amber Beer',
    shortCode: 'BER',
    description: 'Rack and eject the current shell safely onto the felt.',
    icon: '🍺',
    color: '#eab308',
  },
  HANDCUFFS: {
    id: 'HANDCUFFS',
    name: 'Steel Handcuffs',
    shortCode: 'CUF',
    description: 'Lock an opponent’s wrists so they skip their next turn or shot.',
    icon: '⛓',
    color: '#94a3b8',
    requiresTarget: true,
  },
  KEVLAR: {
    id: 'KEVLAR',
    name: 'Kevlar Plate',
    shortCode: 'KEV',
    description: 'Absorb 1 HP damage from the next LIVE round that hits you.',
    icon: '🛡',
    color: '#22c55e',
  },
  CYLINDER_SPIN: {
    id: 'CYLINDER_SPIN',
    name: 'Cylinder Spinner',
    shortCode: 'SPN',
    description: 'Re-shuffle all remaining shells inside the revolver cylinder.',
    icon: '🌀',
    color: '#06b6d4',
  },
  BURNER_PHONE: {
    id: 'BURNER_PHONE',
    name: 'Burner Phone',
    shortCode: 'PHN',
    description: 'Intercept the Dealer’s feed: reveal a future chamber or top shoe card.',
    icon: '📱',
    color: '#ec4899',
  },
};

export const ALL_ITEM_IDS: ItemId[] = [
  'MAGNIFIER',
  'INVERTER',
  'SAW',
  'BEER',
  'HANDCUFFS',
  'KEVLAR',
  'CYLINDER_SPIN',
  'BURNER_PHONE',
];

export type BotArchetype = 'AGGRESSIVE' | 'TACTICAL' | 'CAUTIOUS' | 'HIGH_ROLLER';

export type GamePhase =
  | 'LOBBY'
  | 'SHELL_LOAD'
  | 'PLAYER_TURN'
  | 'BLIND_FIRE'
  | 'SHOWDOWN'
  | 'TARGET_SELECT'
  | 'ROUND_END'
  | 'GAME_OVER';

export interface FutureShellIntel {
  positionOneBased: number;
  shell: ShellType;
}

export interface PlayerState {
  id: string;
  name: string;
  seatIndex: number;
  isBot: boolean;
  archetype: BotArchetype;
  accentColor: string;
  hp: number;
  maxHp: number;
  cards: Card[];
  inventory: ItemId[];
  itemsUsedThisTurn: number;
  stood: boolean;
  busted: boolean;
  eliminated: boolean;
  handcuffed: boolean;
  armor: boolean;
  sawed: boolean;
  panic: boolean;
  tilt: boolean;
  knownCurrentShell: ShellType | null;
  knownFutureShell: FutureShellIntel | null;
  knownNextCard: Card | null;
}

export interface ShowdownStep {
  shooterId: string;
  kind: 'ATTACK' | 'SELF_SHOT' | 'SUDDEN_DEATH';
  tieOpponentId?: string;
}

export interface GameConfig {
  playerName: string;
  totalPlayers: number;
  startingHp: number;
  startingDebt: number;
}

export interface HandScore {
  total: number;
  isSoft: boolean;
  isBlackjack: boolean;
}

export interface GameStateDTO {
  version: number;
  round: number;
  debt: number;
  startingDebt: number;
  phase: GamePhase;
  currentTurnIndex: number;
  shells: ShellType[];
  initialShellBatch: ShellType[];
  players: PlayerState[];
  showdownQueue: ShowdownStep[];
  activeShowdownStep: ShowdownStep | null;
  pendingTargetPurpose: 'SHOWDOWN_ATTACK' | 'HANDCUFFS' | null;
  pendingItemIndex: number | null;
}

export interface CareerStats {
  gamesPlayed: number;
  victories: number;
  roundsSurvived: number;
  totalDebtCleared: number;
  liveShotsSurvived: number;
  bestDebtRemaining: number | null;
}

export interface GameEventMap {
  GAME_INITIALIZED: { state: GameStateDTO };
  GAME_RESTORED: { state: GameStateDTO };
  ROUND_STARTED: { round: number; debt: number; state: GameStateDTO };
  SHELL_BATCH_REVEALED: { batch: ShellType[]; liveCount: number; blankCount: number; isReload: boolean };
  CHAMBER_AUTO_RELOAD: { batch: ShellType[]; liveCount: number; blankCount: number };
  TURN_STARTED: { player: PlayerState; state: GameStateDTO };
  CARD_DEALT: { playerId: string; card: Card; handScore: HandScore; isInitial: boolean };
  PERFECT_21: { playerId: string; debtShaved: number };
  PLAYER_STOOD: { playerId: string; score: number };
  PLAYER_BUSTED: { playerId: string; score: number; damageTaken: number; survivingForBlindFire: boolean };
  BLIND_FIRE_PROMPT: { player: PlayerState };
  ITEM_USED: {
    playerId: string;
    itemId: ItemId;
    targetId?: string;
    detail: string;
    revealedShell?: ShellType;
    ejectedShell?: ShellType;
    futureIntel?: FutureShellIntel;
    nextCard?: Card;
  };
  SHOWDOWN_STARTED: { ranking: { playerId: string; score: number }[]; queueLength: number };
  TARGET_SELECT_REQUIRED: {
    shooterId: string;
    purpose: 'SHOWDOWN_ATTACK' | 'HANDCUFFS';
    validTargetIds: string[];
  };
  SHOWDOWN_BOT_STEP: { step: ShowdownStep; shooter: PlayerState };
  REVOLVER_AIMING: { shooterId: string; targetId: string; isSelfShot: boolean };
  REVOLVER_FIRED: {
    shooterId: string;
    targetId: string;
    shell: ShellType;
    damage: number;
    armorBlocked: boolean;
    sawedBonus: boolean;
    targetHpAfter: number;
    eliminated: boolean;
    isSelfShot: boolean;
  };
  SELF_SHOT_SURVIVED_BONUS: { playerId: string; bonusItem: ItemId | null; debtBonus: number };
  SUDDEN_DEATH_DUEL: { playerAId: string; playerBId: string; shellA: ShellType; shellB: ShellType; summary: string };
  ROUND_ENDED: { round: number; debtReduction: number; newDebt: number };
  GAME_OVER: { victory: boolean; reason: string; finalDebt: number; roundsSurvived: number; winnerName: string };
  BOT_DIALOGUE: { playerId: string; seatIndex: number; text: string; mood: 'calm' | 'panic' | 'taunt' | 'dead' };
  STATE_UPDATED: { state: GameStateDTO };
  LOG_MESSAGE: { text: string; tone: 'info' | 'danger' | 'accent' | 'success' | 'warn' };
}
