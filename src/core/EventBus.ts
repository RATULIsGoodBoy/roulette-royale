import type { GameEventMap } from './Types.ts';

type EventKey = keyof GameEventMap;
type Listener<K extends EventKey> = (payload: GameEventMap[K]) => void;

export class EventBus {
  private listeners = new Map<EventKey, Set<Listener<EventKey>>>();

  on<K extends EventKey>(event: K, handler: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const wrapped = handler as Listener<EventKey>;
    set.add(wrapped);

    return () => {
      set?.delete(wrapped);
      if (set && set.size === 0) {
        this.listeners.delete(event);
      }
    };
  }

  once<K extends EventKey>(event: K, handler: Listener<K>): () => void {
    const unsub = this.on(event, (payload) => {
      unsub();
      handler(payload);
    });
    return unsub;
  }

  emit<K extends EventKey>(event: K, payload: GameEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    // Clone to stay safe if handlers unsubscribe during emit
    for (const listener of Array.from(set)) {
      listener(payload);
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
