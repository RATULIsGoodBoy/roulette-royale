import type { CareerStats, GameStateDTO } from './Types.ts';

const SAVE_KEY = 'blackRoomV2_save';
const CAREER_KEY = 'blackRoomV2_career';

const DEFAULT_CAREER: CareerStats = {
  gamesPlayed: 0,
  victories: 0,
  roundsSurvived: 0,
  totalDebtCleared: 0,
  liveShotsSurvived: 0,
  bestDebtRemaining: null,
};

function getStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return null;
}

export class Persistence {
  static saveState(dto: GameStateDTO): boolean {
    const storage = getStorage();
    if (!storage) return false;
    try {
      storage.setItem(SAVE_KEY, JSON.stringify(dto));
      return true;
    } catch {
      return false;
    }
  }

  static loadState(): GameStateDTO | null {
    const storage = getStorage();
    if (!storage) return null;
    try {
      const raw = storage.getItem(SAVE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as GameStateDTO;
      if (!parsed || parsed.version !== 2 || !Array.isArray(parsed.players) || parsed.players.length < 2) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  static hasSavedState(): boolean {
    const dto = Persistence.loadState();
    return dto !== null && dto.phase !== 'GAME_OVER' && dto.phase !== 'LOBBY';
  }

  static clearState(): void {
    const storage = getStorage();
    if (!storage) return;
    try {
      storage.removeItem(SAVE_KEY);
    } catch {
      // Ignore
    }
  }

  static loadCareer(): CareerStats {
    const storage = getStorage();
    if (!storage) return { ...DEFAULT_CAREER };
    try {
      const raw = storage.getItem(CAREER_KEY);
      if (!raw) return { ...DEFAULT_CAREER };
      const parsed = JSON.parse(raw) as Partial<CareerStats>;
      return {
        ...DEFAULT_CAREER,
        ...parsed,
      };
    } catch {
      return { ...DEFAULT_CAREER };
    }
  }

  static updateCareer(updater: (current: CareerStats) => CareerStats): CareerStats {
    const current = Persistence.loadCareer();
    const next = updater(current);
    const storage = getStorage();
    if (storage) {
      try {
        storage.setItem(CAREER_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
    }
    return next;
  }
}
