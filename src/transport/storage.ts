import type { Storage } from '../core/controller';

export interface AsyncStore {
  keys(): Promise<{ keys: string[] }>;
  get(o: { key: string }): Promise<{ value: string | null }>;
  set(o: { key: string; value: string }): Promise<void>;
}

const TRIES = 3;
/** The lowest limit the controller takes (the receiver's scale). */
const SAFE_CEILING = '30';

/**
 * Preferences if they can be read. If not, the user's volume limit is unknown, so the lowest one
 * applies; changes are still written to Preferences.
 */
export async function phoneStorage(store: AsyncStore): Promise<Storage> {
  for (let i = 0; i < TRIES; i++) {
    try {
      return await preloadedStorage(store);
    } catch {
      // Tried again below.
    }
  }
  return writeThrough(store, new Map([['ceiling', SAFE_CEILING]]));
}

function writeThrough(store: AsyncStore, values: Map<string, string | null>): Storage {
  return {
    get: (key) => values.get(key) ?? null,
    set: (key, value) => {
      values.set(key, value);
      void store.set({ key, value }).catch(() => {});
    },
  };
}

/** The controller reads storage synchronously: load everything once, then write through. */
export async function preloadedStorage(store: AsyncStore): Promise<Storage> {
  const { keys } = await store.keys();
  const values = new Map(
    await Promise.all(keys.map(async (key) => [key, (await store.get({ key })).value] as const)),
  );
  return writeThrough(store, values);
}
