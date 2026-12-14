/** Marker stored in the preferences table once the localStorage migration ran. */
export const PREFERENCE_MIGRATION_KEY = 'migration.localStorage.done';

export interface RawPreferenceBackend {
  getRaw(key: string): Promise<string | null>;
  setRaw(key: string, value: string): Promise<void>;
}

export interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

/**
 * Moves `lume.preferences.*` values from localStorage into the SQLite
 * preferences table once, then clears them from localStorage. Existing SQLite
 * values win over localStorage values. Later runs only clear stale leftovers.
 */
export async function migrateLocalStoragePreferences(options: {
  storage: StorageLike;
  backend: RawPreferenceBackend;
  prefix: string;
  isValid: (key: string, value: unknown) => boolean;
  onError?: (key: string, error: unknown) => void;
}): Promise<string[]> {
  const { storage, backend, prefix, isValid, onError } = options;
  const migrated: string[] = [];

  const storageKeys: string[] = [];
  for (let index = 0; index < storage.length; index += 1) {
    const storageKey = storage.key(index);
    if (storageKey && storageKey.startsWith(prefix)) storageKeys.push(storageKey);
  }

  const done = await backend.getRaw(PREFERENCE_MIGRATION_KEY);
  if (done != null) {
    for (const storageKey of storageKeys) storage.removeItem(storageKey);
    return migrated;
  }

  for (const storageKey of storageKeys) {
    const key = storageKey.slice(prefix.length);
    const raw = storage.getItem(storageKey);
    storage.removeItem(storageKey);
    if (raw == null) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isValid(key, parsed)) {
        const existing = await backend.getRaw(key);
        if (existing == null) {
          await backend.setRaw(key, JSON.stringify(parsed));
          migrated.push(key);
        }
      }
    } catch (error) {
      onError?.(key, error);
    }
  }

  await backend.setRaw(PREFERENCE_MIGRATION_KEY, 'true');
  return migrated;
}
