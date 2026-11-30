import type { CharacterAppearance, HeadgearStyle, MaskStyle } from './Types.ts';

const CODENAMES = [
  'VIKTOR',
  'SORA',
  'MAREK',
  'VEGA',
  'KAIN',
  'NYX',
  'DRAGAN',
  'ZERO',
  'VEX',
  'MORI',
  'KASPAR',
  'RAVEN',
  'SOLIS',
  'KROK',
];

const TITLES = [
  '// BUTCHER',
  '// ACTUARY',
  '// THE RAT',
  '// GAMBLER',
  '// ENFORCER',
  '// FIXER',
  '// SURGEON',
  '// PHANTOM',
  '// BROKER',
  '// COLLECTOR',
];

const MASK_STYLES: MaskStyle[] = [
  'BALLISTIC_VISOR',
  'ONI_DEMON',
  'GAS_RESPIRATOR',
  'CYBER_CYCLOPS',
  'SKULL_PLATE',
  'WELDER_CAGE',
];

const HEADGEAR_STYLES: HeadgearStyle[] = [
  'NONE',
  'FEDORA_NOIR',
  'COMBAT_HOOD',
  'SPIKED_CROWN',
  'OFFICER_CAP',
];

const COAT_COLORS = [
  '#17191e',
  '#231618',
  '#131f24',
  '#1f1c14',
  '#1a1524',
  '#17211a',
  '#261c17',
];

const ACCENT_COLORS = [
  '#38bdf8',
  '#ef4444',
  '#22c55e',
  '#f59e0b',
  '#a855f7',
  '#ec4899',
  '#14b8a6',
  '#fb7185',
];

const METAL_COLORS = [
  '#3f4650',
  '#2b2f38',
  '#52483b',
  '#353e47',
  '#443538',
];

const WAVEFORMS: Array<'sawtooth' | 'square' | 'triangle'> = ['sawtooth', 'square', 'triangle'];

function seededNext(state: { s: number }): number {
  state.s = (1664525 * state.s + 1013904223) >>> 0;
  return state.s / 4294967296;
}

export function generateCharacterAppearance(
  seed: number,
  seatIndex: number,
  isBot: boolean,
  preferredName?: string,
): CharacterAppearance {
  const mixedSeed = ((seed ^ ((seatIndex + 1) * 2654435761)) >>> 0) || 1337;
  const rng = { s: mixedSeed };
  const pick = <T>(arr: T[]): T => arr[Math.floor(seededNext(rng) * arr.length)];

  const rawCodename = preferredName?.trim().split(' ')[0] || pick(CODENAMES);
  const codename = rawCodename.slice(0, 12).toUpperCase();
  const title = isBot ? pick(TITLES) : '// OPERATOR';

  const maskStyle = pick(MASK_STYLES);
  const headgear = pick(HEADGEAR_STYLES);
  const coatColor = pick(COAT_COLORS);
  const accentColor = ACCENT_COLORS[(seatIndex + Math.floor(seededNext(rng) * ACCENT_COLORS.length)) % ACCENT_COLORS.length];
  const metalColor = pick(METAL_COLORS);
  const voicePitchHz = Math.round(95 + seededNext(rng) * 145);
  const voiceWaveform = pick(WAVEFORMS);

  return {
    seed: mixedSeed,
    codename,
    title,
    maskStyle,
    headgear,
    coatColor,
    accentColor,
    metalColor,
    voicePitchHz,
    voiceWaveform,
  };
}

export function createWardenAppearance(): CharacterAppearance {
  return {
    seed: 999999,
    codename: 'WARDEN',
    title: '// OVERSEER',
    maskStyle: 'SKULL_PLATE',
    headgear: 'SPIKED_CROWN',
    coatColor: '#1f0c0e',
    accentColor: '#dc2626',
    metalColor: '#5c4d32',
    voicePitchHz: 88,
    voiceWaveform: 'sawtooth',
  };
}
