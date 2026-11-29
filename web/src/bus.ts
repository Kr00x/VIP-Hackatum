// Tiny typed event bus shared by all browser modules.
import type { AppEvents as SharedAppEvents, SessionLog } from '../../shared/types';

type AppEvents = Omit<SharedAppEvents, 'session:end'> & {
  'session:end': { reason: SharedAppEvents['session:end']['reason'] | 'time_limit' };
  'identity:known': { id: string };
  'patient:character-break': SessionLog['characterBreaks'][number];
};

type Handler<T> = (payload: T) => void;

class Bus {
  private handlers = new Map<keyof AppEvents, Set<Handler<any>>>();

  on<K extends keyof AppEvents>(type: K, fn: Handler<AppEvents[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }

  emit<K extends keyof AppEvents>(type: K, payload: AppEvents[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[bus] handler for ${String(type)} failed`, err);
      }
    }
  }
}

export const bus = new Bus();
(globalThis as any).vipBus = bus; // for debugging in the console
