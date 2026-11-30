export type ShellType = 'LIVE' | 'BLANK';

export type Suit = 'S' | 'H' | 'D' | 'C' | 'J';
export type Rank = 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'JOKER';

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
  | 'REVERSE_MAGNET'
  | 'FAKE_PAINT'
  | 'RIGGED_DICE'
  | 'PANIC_BUTTON'
  | 'ADRENALINE';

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
    name: 'Spy Loupe',
    shortCode: 'PEEK',
    description: 'Peek inside the center turret chamber (LIVE or BLANK).',
    icon: '🔍',
    color: '#38bdf8',
  },
  INVERTER: {
    id: 'INVERTER',
    name: 'Polarity Zap',
    shortCode: 'FLIP',
    description: 'Flip the current turret chamber (LIVE ↔ BLANK).',
    icon: '⚡',
    color: '#a855f7',
  },
  SAW: {
    id: 'SAW',
    name: 'Overcharge Saw',
    shortCode: '2X',
    description: 'Overcharge the turret barrel: next LIVE shot deals +1 extra HP damage.',
    icon: '🪚',
    color: '#f97316',
  },
  BEER: {
    id: 'BEER',
    name: 'Ejector Brew',
    shortCode: 'EJECT',
    description: 'Force the turret to rack & spit out the current shell onto the felt.',
    icon: '🍺',
    color: '#eab308',
  },
  HANDCUFFS: {
    id: 'HANDCUFFS',
    name: 'Shock Cuffs',
    shortCode: 'CUFF',
    description: 'Lock an opponent’s wrists: skips their draw turn AND disqualifies them from turret control this round.',
    icon: '⛓',
    color: '#94a3b8',
    requiresTarget: true,
  },
  KEVLAR: {
    id: 'KEVLAR',
    name: 'Riot Plate',
    shortCode: 'ARMOR',
    description: 'Blocks 100% of the next LIVE shot that hits you (even 2x overcharged shots!).',
    icon: '🛡',
    color: '#22c55e',
  },
  REVERSE_MAGNET: {
    id: 'REVERSE_MAGNET',
    name: 'Uno-Reverse Magnet',
    shortCode: 'UNO',
    description: 'Next time someone aims the turret at you, it spins 180° back at THEM!',
    icon: '🧲',
    color: '#f43f5e',
  },
  FAKE_PAINT: {
    id: 'FAKE_PAINT',
    name: 'Fake Blank Paint',
    shortCode: 'PAINT',
    description: 'Disguise the current shell so bots misread LIVE as BLANK (or vice versa)!',
    icon: '🎨',
    color: '#ec4899',
  },
  RIGGED_DICE: {
    id: 'RIGGED_DICE',
    name: 'Loaded Fate Dice',
    shortCode: 'DICE',
    description: 'Roll loaded fate: heals +1 HP, boosts your hand to 20–21, or deploys emergency Riot Plate / chamber intel!',
    icon: '🎲',
    color: '#14b8a6',
  },
  PANIC_BUTTON: {
    id: 'PANIC_BUTTON',
    name: 'Chaos Panic Button',
    shortCode: 'CHAOS',
    description: 'Slam the red button: turret spins wildly and fires 1 chamber at a random foe!',
    icon: '🚨',
    color: '#ef4444',
  },
  ADRENALINE: {
    id: 'ADRENALINE',
    name: 'Adrenaline Injector',
    shortCode: 'STEAL',
    description: 'Steal a random tactical item from an opponent into your hand!',
    icon: '💉',
    color: '#10b981',
    requiresTarget: true,
  },
};

export const ALL_ITEM_IDS: ItemId[] = [
  'MAGNIFIER',
  'INVERTER',
  'SAW',
  'BEER',
  'HANDCUFFS',
  'KEVLAR',
  'REVERSE_MAGNET',
  'FAKE_PAINT',
  'RIGGED_DICE',
  'PANIC_BUTTON',
  'ADRENALINE',
];

export const CARD_PHASE_ONLY_ITEMS: ItemId[] = ['HANDCUFFS', 'RIGGED_DICE', 'PANIC_BUTTON'];

export type RoundModifierId =
  | 'STANDARD'
  | 'DOUBLE_BARREL'
  | 'RICOCHET'
  | 'JOKER_FEVER'
  | 'HIGH_VOLTAGE';

export interface RoundModifierMeta {
  id: RoundModifierId;
  name: string;
  shortDesc: string;
  color: string;
}

export const ROUND_MODIFIERS: Record<RoundModifierId, RoundModifierMeta> = {
  STANDARD: {
    id: 'STANDARD',
    name: 'STANDARD PROTOCOL',
    shortDesc: 'Closest to 21 controls the turret. Shoot yourself on BLANK for an Extra Shot!',
    color: '#d4af37',
  },
  DOUBLE_BARREL: {
    id: 'DOUBLE_BARREL',
    name: 'DOUBLE BARREL OVERDRIVE',
    shortDesc: 'All LIVE turret shots deal +1 bonus damage this round!',
    color: '#ef4444',
  },
  RICOCHET: {
    id: 'RICOCHET',
    name: 'RICOCHET CHAMBER',
    shortDesc: 'LIVE shots have a 35% chance to ricochet 1 spark damage to a random neighbor!',
    color: '#f97316',
  },
  JOKER_FEVER: {
    id: 'JOKER_FEVER',
    name: 'JOKER FEVER',
    shortDesc: 'Extra Mystery Jokers in the shoe + 1 extra chaotic item for everyone!',
    color: '#a855f7',
  },
  HIGH_VOLTAGE: {
    id: 'HIGH_VOLTAGE',
    name: 'HIGH VOLTAGE CHAOS',
    shortDesc: 'Self-Shot BLANK grants +2 damage overdrive on your Extra Shot!',
    color: '#38bdf8',
  },
};

export type BotArchetype = 'AGGRESSIVE' | 'TACTICAL' | 'CAUTIOUS' | 'HIGH_ROLLER';

export type MaskStyle =
  | 'BALLISTIC_VISOR'
  | 'ONI_DEMON'
  | 'GAS_RESPIRATOR'
  | 'CYBER_CYCLOPS'
  | 'SKULL_PLATE'
  | 'WELDER_CAGE';

export type HeadgearStyle = 'NONE' | 'FEDORA_NOIR' | 'COMBAT_HOOD' | 'SPIKED_CROWN' | 'OFFICER_CAP';

export interface CharacterAppearance {
  seed: number;
  codename: string;
  title: string;
  maskStyle: MaskStyle;
  headgear: HeadgearStyle;
  coatColor: string;
  accentColor: string;
  metalColor: string;
  voicePitchHz: number;
  voiceWaveform: 'sawtooth' | 'square' | 'triangle';
}

export type GamePhase =
  | 'LOBBY'
  | 'SHELL_LOAD'
  | 'PLAYER_TURN'
  | 'BUST_ROULETTE'
  | 'TURRET_CONTROL'
  | 'TARGET_SELECT'
  | 'ROUND_END'
  | 'GAME_OVER';

export interface PlayerState {
  id: string;
  name: string;
  seatIndex: number;
  isBot: boolean;
  archetype: BotArchetype;
  accentColor: string;
  appearance: CharacterAppearance;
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
  reverseMagnet: boolean;
  panic: boolean;
  tilt: boolean;
  knownCurrentShell: ShellType | null;
}

export interface GameConfig {
  playerName: string;
  totalPlayers: number;
  startingHp: number;
  humanPlayers?: number;
  difficulty?: 'HARD' | 'BRUTAL';
  enableExtraRound?: boolean;
  playerSeed?: number;
}

export interface HandScore {
  total: number;
  isSoft: boolean;
  isBlackjack: boolean;
  hasJoker: boolean;
}

export interface GameStateDTO {
  version: number;
  round: number;
  modifier: RoundModifierId;
  phase: GamePhase;
  currentTurnIndex: number;
  shells: ShellType[];
  initialShellBatch: ShellType[];
  shellDisguised: boolean;
  shellDisguisedById: string | null;
  players: PlayerState[];
  turretControllerId: string | null;
  turretBonusDamage: number;
  turretSelfShotUsedThisRound: boolean;
  pendingTargetPurpose: 'TURRET_FIRE' | 'HANDCUFFS' | 'ADRENALINE' | null;
  pendingItemIndex: number | null;
  extraRoundTriggered: boolean;
  holeCardsRevealed: boolean;
  difficulty: 'HARD' | 'BRUTAL';
}

export interface CareerStats {
  gamesPlayed: number;
  victories: number;
  roundsSurvived: number;
  eliminationsScored: number;
  selfShotGamblesWon: number;
}

export type BotReactionMood = 'calm' | 'panic' | 'taunt' | 'cower' | 'celebrate' | 'hit' | 'dead';

export interface GameEventMap {
  GAME_INITIALIZED: { state: GameStateDTO };
  GAME_RESTORED: { state: GameStateDTO };
  ROUND_STARTED: { round: number; modifier: RoundModifierMeta; state: GameStateDTO };
  SHELL_BATCH_REVEALED: { batch: ShellType[]; liveCount: number; blankCount: number; isReload: boolean };
  CHAMBER_AUTO_RELOAD: { batch: ShellType[]; liveCount: number; blankCount: number };
  TURN_STARTED: { player: PlayerState; state: GameStateDTO };
  CARD_DEALT: { playerId: string; card: Card; handScore: HandScore; isInitial: boolean };
  JOKER_DRAWN: { playerId: string; bonusItem: ItemId | null };
  PERFECT_21: { playerId: string };
  PLAYER_STOOD: { playerId: string; score: number };
  PLAYER_BUSTED: { playerId: string; score: number };
  ITEM_USED: {
    playerId: string;
    itemId: ItemId;
    targetId?: string;
    detail: string;
    revealedShell?: ShellType;
    ejectedShell?: ShellType;
    diceRoll?: number;
  };
  TURRET_WINNER_CROWNED: { winnerId: string | null; score: number; isTieBreak: boolean };
  TARGET_SELECT_REQUIRED: {
    shooterId: string;
    purpose: 'TURRET_FIRE' | 'HANDCUFFS' | 'ADRENALINE';
    validTargetIds: string[];
    canShootSelf: boolean;
  };
  TURRET_BOT_DECISION: { controllerId: string; canShootSelf: boolean };
  REVOLVER_AIMING: { shooterId: string; targetId: string; isSelfShot: boolean };
  REVERSE_MAGNET_TRIGGERED: { victimId: string; reflectedTargetId: string };
  REVOLVER_FIRED: {
    shooterId: string;
    targetId: string;
    shell: ShellType;
    damage: number;
    armorBlocked: boolean;
    sawedBonus: boolean;
    ricochetVictimId?: string;
    targetHpAfter: number;
    eliminated: boolean;
    isSelfShot: boolean;
  };
  SELF_SHOT_EXTRA_TURN: { playerId: string; bonusItem: ItemId | null; bonusDamage: number };
  CARDS_SYNCHRONIZED: { playerId: string; cards: Card[] };
  EXTRA_ROUND_BOSS_ENTERED: { boss: PlayerState; round: number };
  ROUND_ENDED: { round: number; survivorsCount: number };
  GAME_OVER: { victory: boolean; reason: string; roundsSurvived: number; winnerName: string };
  BOT_DIALOGUE: { playerId: string; seatIndex: number; text: string; mood: BotReactionMood; isHuman?: boolean };
  STATE_UPDATED: { state: GameStateDTO };
  LOG_MESSAGE: { text: string; tone: 'info' | 'danger' | 'accent' | 'success' | 'warn' };
}
