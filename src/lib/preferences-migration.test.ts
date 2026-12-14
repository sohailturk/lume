import { describe, expect, it } from 'vitest';
import {
  migrateLocalStoragePreferences,
  PREFERENCE_MIGRATION_KEY,
  type RawPreferenceBackend,
  type StorageLike,
} from './preferences-migration';

const PREFIX = 'lume.preferences.';
const isValid = (key: string, value: unknown) => {
  if (key === 'fontSize') return typeof value === 'number';
  if (key === 'theme') return ['light', 'sepia', 'dark', 'oled'].includes(value as string);
  if (key === 'readingMode') return value === 'paginated' || value === 'scroll';
  return false;
};

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { dump(): Record<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    key: (index) => Array.from(data.keys())[index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    dump: () => Object.fromEntries(data),
  };
}

function memoryBackend(initial: Record<string, string> = {}): RawPreferenceBackend & {
  data: Map<string, string>;
} {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getRaw: async (key) => data.get(key) ?? null,
    setRaw: async (key, value) => {
      data.set(key, value);
    },
  };
}

describe('localStorage → SQLite preference migration', () => {
  it('copies valid preferences, clears localStorage, and marks the migration done', async () => {
    const storage = memoryStorage({
      'lume.preferences.theme': '"dark"',
      'lume.preferences.fontSize': '24',
      'lume.preferences.readingMode': '"scroll"',
      'lume.preferences.fontSize.bad': 'not json',
      'unrelated.key': 'keep me',
    });
    const backend = memoryBackend();
    const migrated = await migrateLocalStoragePreferences({ storage, backend, prefix: PREFIX, isValid });

    expect(migrated.sort()).toEqual(['fontSize', 'readingMode', 'theme']);
    expect(backend.data.get('theme')).toBe('"dark"');
    expect(backend.data.get('fontSize')).toBe('24');
    expect(backend.data.get('readingMode')).toBe('"scroll"');
    expect(backend.data.get(PREFERENCE_MIGRATION_KEY)).toBe('true');
    expect(storage.dump()).toEqual({ 'unrelated.key': 'keep me' });
  });

  it('ignores invalid values and unknown preference keys but still clears them', async () => {
    const storage = memoryStorage({
      'lume.preferences.theme': '"purple"',
      'lume.preferences.fontSize': '"big"',
      'lume.preferences.unknown': '123',
    });
    const backend = memoryBackend();
    const migrated = await migrateLocalStoragePreferences({ storage, backend, prefix: PREFIX, isValid });
    expect(migrated).toEqual([]);
    expect(backend.data.has('theme')).toBe(false);
    expect(backend.data.has('fontSize')).toBe(false);
    expect(storage.dump()).toEqual({});
    expect(backend.data.get(PREFERENCE_MIGRATION_KEY)).toBe('true');
  });

  it('keeps existing SQLite values instead of overwriting them with localStorage', async () => {
    const storage = memoryStorage({ 'lume.preferences.theme': '"sepia"' });
    const backend = memoryBackend({ theme: '"oled"' });
    const migrated = await migrateLocalStoragePreferences({ storage, backend, prefix: PREFIX, isValid });
    expect(migrated).toEqual([]);
    expect(backend.data.get('theme')).toBe('"oled"');
    expect(storage.dump()).toEqual({});
  });

  it('does not migrate again after the marker exists, only clears stale localStorage', async () => {
    const storage = memoryStorage({ 'lume.preferences.theme': '"dark"' });
    const backend = memoryBackend({ [PREFERENCE_MIGRATION_KEY]: 'true' });
    const migrated = await migrateLocalStoragePreferences({ storage, backend, prefix: PREFIX, isValid });
    expect(migrated).toEqual([]);
    expect(backend.data.has('theme')).toBe(false);
    expect(storage.dump()).toEqual({});
  });
});
