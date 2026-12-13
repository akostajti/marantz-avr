import type { Storage } from '../core/controller';

export interface AsyncStore {
  keys(): Promise<{ keys: string[] }>;
  get(o: { key: string }): Promise<{ value: string | null }>;
  set(o: { key: string; value: string }): Promise<void>;
}

/** The controller reads storage synchronously: load everything once, then write through. */
export async function preloadedStorage(store: AsyncStore): Promise<Storage> {
  const { keys } = await store.keys();
  const values = new Map(
    await Promise.all(keys.map(async (key) => [key, (await store.get({ key })).value] as const)),
  );
  return {
    get: (key) => values.get(key) ?? null,
    set: (key, value) => {
      values.set(key, value);
      void store.set({ key, value }).catch(() => {});
    },
  };
}
