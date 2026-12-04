import { describe, expect, it, vi } from 'vitest';
import {
  createLocalStoragePreferencesStore,
  createPreferencesStore,
  DEFAULT_READER_PREFERENCES,
  isValidPreference,
  PREFERENCE_STORAGE_PREFIX,
  type PreferencesStore,
} from '../stores/preferences';
import type { ReaderPreferences } from '../types';

function memoryBackend(initial: Partial<ReaderPreferences> = {}) {
  const values = new Map<string, unknown>(Object.entries(initial));
  const sets: Array<[string, unknown]> = [];
  const backend: PreferencesStore = {
    async get(key) {
      return values.get(key) as never;
    },
    async set(key, value) {
      values.set(key, value);
      sets.push([key, value]);
    },
  };
  return { backend, values, sets };
}

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    map,
  };
}

describe('ReaderPreferences store', () => {
  it('starts with the documented defaults before hydration', () => {
    const { backend } = memoryBackend();
    const store = createPreferencesStore(backend);
    expect(store.getState()).toMatchObject({ ...DEFAULT_READER_PREFERENCES, hydrated: false });
    expect(DEFAULT_READER_PREFERENCES).toEqual({
      theme: 'light',
      fontFamily: 'serif',
      fontSize: 18,
      lineHeight: 1.6,
      maxWidth: 720,
      readingMode: 'paginated',
    });
  });

  it('hydrates persisted values from the PreferencesStore backend', async () => {
    const { backend } = memoryBackend({ readingMode: 'scroll', fontSize: 22, theme: 'sepia' });
    const store = createPreferencesStore(backend);
    await store.getState().hydrate();
    expect(store.getState().readingMode).toBe('scroll');
    expect(store.getState().fontSize).toBe(22);
    expect(store.getState().theme).toBe('sepia');
    expect(store.getState().fontFamily).toBe('serif');
    expect(store.getState().hydrated).toBe(true);
  });

  it('ignores invalid persisted values and missing keys', async () => {
    const { backend, values } = memoryBackend();
    values.set('readingMode', 'sideways');
    values.set('fontSize', 9000);
    values.set('lineHeight', 'huge');
    values.set('maxWidth', 720);
    const store = createPreferencesStore(backend);
    await store.getState().hydrate();
    expect(store.getState().readingMode).toBe('paginated');
    expect(store.getState().fontSize).toBe(18);
    expect(store.getState().lineHeight).toBe(1.6);
    expect(store.getState().maxWidth).toBe(720);
  });

  it('persists updates through the backend and updates state', () => {
    const { backend, sets } = memoryBackend();
    const store = createPreferencesStore(backend);
    store.getState().setPreference('readingMode', 'scroll');
    expect(store.getState().readingMode).toBe('scroll');
    expect(sets).toEqual([['readingMode', 'scroll']]);

    store.getState().setPreference('readingMode', 'scroll');
    expect(sets).toHaveLength(1);

    store.getState().setPreference('fontSize', 20);
    expect(store.getState().fontSize).toBe(20);
    expect(sets).toEqual([
      ['readingMode', 'scroll'],
      ['fontSize', 20],
    ]);
  });

  it('rejects out-of-range or unknown preference values', () => {
    expect(isValidPreference('readingMode', 'scroll')).toBe(true);
    expect(isValidPreference('readingMode', 'scroll-mode')).toBe(false);
    expect(isValidPreference('fontSize', 8)).toBe(true);
    expect(isValidPreference('fontSize', 97)).toBe(false);
    expect(isValidPreference('fontSize', Number.NaN)).toBe(false);
    expect(isValidPreference('lineHeight', 0.5)).toBe(false);
    expect(isValidPreference('maxWidth', 100)).toBe(false);
    expect(isValidPreference('theme', 'midnight')).toBe(false);
    expect(isValidPreference('fontFamily', 'mono')).toBe(false);

    const { backend, sets } = memoryBackend();
    const store = createPreferencesStore(backend);
    store.getState().setPreference('fontSize', 1000);
    expect(store.getState().fontSize).toBe(18);
    expect(sets).toHaveLength(0);
  });
});

describe('localStorage PreferencesStore backend', () => {
  it('stores JSON values under the lume.preferences prefix', async () => {
    const storage = fakeStorage();
    const backend = createLocalStoragePreferencesStore(
      () => storage as unknown as Storage,
    );
    await backend.set('readingMode', 'scroll');
    await backend.set('fontSize', 21);
    expect(storage.map.get(`${PREFERENCE_STORAGE_PREFIX}readingMode`)).toBe('"scroll"');
    expect(storage.map.get(`${PREFERENCE_STORAGE_PREFIX}fontSize`)).toBe('21');
    expect(await backend.get('readingMode')).toBe('scroll');
    expect(await backend.get('fontSize')).toBe(21);
    expect(await backend.get('theme')).toBeUndefined();
  });

  it('returns undefined for corrupt JSON, invalid values and storage errors', async () => {
    const storage = fakeStorage({
      [`${PREFERENCE_STORAGE_PREFIX}readingMode`]: 'not json',
      [`${PREFERENCE_STORAGE_PREFIX}fontSize`]: '"huge"',
    });
    const backend = createLocalStoragePreferencesStore(
      () => storage as unknown as Storage,
    );
    expect(await backend.get('readingMode')).toBeUndefined();
    expect(await backend.get('fontSize')).toBeUndefined();

    const throwing = {
      getItem: vi.fn(() => {
        throw new Error('denied');
      }),
      setItem: vi.fn(() => {
        throw new Error('full');
      }),
    };
    const failing = createLocalStoragePreferencesStore(
      () => throwing as unknown as Storage,
    );
    expect(await failing.get('theme')).toBeUndefined();
    await expect(failing.set('theme', 'dark')).resolves.toBeUndefined();
  });

  it('persisted value survives a fresh store instance (restart simulation)', async () => {
    const storage = fakeStorage();
    const getStorage = () => storage as unknown as Storage;
    const first = createPreferencesStore(createLocalStoragePreferencesStore(getStorage));
    await first.getState().hydrate();
    first.getState().setPreference('readingMode', 'scroll');
    // Let the fire-and-forget backend.set settle.
    await Promise.resolve();

    const second = createPreferencesStore(createLocalStoragePreferencesStore(getStorage));
    expect(second.getState().readingMode).toBe('paginated');
    await second.getState().hydrate();
    expect(second.getState().readingMode).toBe('scroll');
  });
});
