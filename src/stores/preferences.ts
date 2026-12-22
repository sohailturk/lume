import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import type { ReaderPreferences } from '../types';
import {
  migrateLocalStoragePreferences,
  PREFERENCE_MIGRATION_KEY,
  type RawPreferenceBackend,
} from '../lib/preferences-migration';
import { useReaderStore } from './reader';

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type PreferenceErrorReporter = (description: string, error: unknown) => void;

function reportPreferenceError(description: string, error: unknown): void {
  useReaderStore.getState().showError(description, errorDetail(error) || 'Unknown error');
}

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  theme: 'light',
  fontFamily: 'serif',
  fontSize: 18,
  lineHeight: 1.6,
  maxWidth: 720,
  readingMode: 'paginated',
};

export const PREFERENCE_STORAGE_PREFIX = 'lume.preferences.';

/**
 * Storage boundary for reader preferences. Stage 1 ships a localStorage
 * implementation; Stage 4 swaps in a SQLite-backed implementation without
 * touching call sites.
 */
export interface PreferencesStore {
  get<K extends keyof ReaderPreferences>(
    key: K,
  ): Promise<ReaderPreferences[K] | undefined>;
  set<K extends keyof ReaderPreferences>(
    key: K,
    value: ReaderPreferences[K],
  ): Promise<void>;
}

const PREFERENCE_KEYS = Object.keys(
  DEFAULT_READER_PREFERENCES,
) as (keyof ReaderPreferences)[];

type Validator<K extends keyof ReaderPreferences> = (
  value: unknown,
) => value is ReaderPreferences[K];

const VALIDATORS: { [K in keyof ReaderPreferences]: Validator<K> } = {
  theme: (value): value is ReaderPreferences['theme'] =>
    value === 'light' || value === 'sepia' || value === 'dark' || value === 'oled',
  fontFamily: (value): value is ReaderPreferences['fontFamily'] =>
    value === 'serif' || value === 'sans',
  fontSize: (value): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 8 && value <= 96,
  lineHeight: (value): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= 3,
  maxWidth: (value): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 240 && value <= 2400,
  readingMode: (value): value is ReaderPreferences['readingMode'] =>
    value === 'paginated' || value === 'scroll',
};

export function isValidPreference<K extends keyof ReaderPreferences>(
  key: K,
  value: unknown,
): value is ReaderPreferences[K] {
  return VALIDATORS[key](value);
}

export function createLocalStoragePreferencesStore(
  getStorage: () => Storage = () => globalThis.localStorage,
  onError?: PreferenceErrorReporter,
): PreferencesStore {
  return {
    async get(key) {
      try {
        const raw = getStorage().getItem(PREFERENCE_STORAGE_PREFIX + key);
        if (raw == null) return undefined;
        const parsed: unknown = JSON.parse(raw);
        return isValidPreference(key, parsed) ? parsed : undefined;
      } catch (error) {
        if (error instanceof SyntaxError) return undefined;
        onError?.('Could not load preferences', error);
        return undefined;
      }
    },
    async set(key, value) {
      try {
        getStorage().setItem(PREFERENCE_STORAGE_PREFIX + key, JSON.stringify(value));
      } catch (error) {
        // Storage may be unavailable or full; preferences stay in memory.
        onError?.('Could not save preference', error);
      }
    },
  };
}

/** SQLite-backed PreferencesStore (Stage 4). Values are JSON in `preferences`. */
export function createSqlitePreferencesStore(
  call: typeof invoke = invoke,
  onError?: PreferenceErrorReporter,
): PreferencesStore {
  return {
    async get(key) {
      try {
        const raw = await call<string | null>('get_preference', { key });
        if (raw == null) return undefined;
        const parsed: unknown = JSON.parse(raw);
        return isValidPreference(key, parsed) ? parsed : undefined;
      } catch (error) {
        onError?.('Could not load preferences', error);
        return undefined;
      }
    },
    async set(key, value) {
      try {
        await call('set_preference', { key, value: JSON.stringify(value) });
      } catch (error) {
        console.warn('Failed to save preference', key, error);
        onError?.('Could not save preference', error);
      }
    },
  };
}

const rawSqliteBackend: RawPreferenceBackend = {
  async getRaw(key) {
    return invoke<string | null>('get_preference', { key });
  },
  async setRaw(key, value) {
    await invoke('set_preference', { key, value });
  },
};

let migrationPromise: Promise<void> | null = null;

/** Moves Stage 2 localStorage preferences into SQLite once and clears them. */
export function runPreferenceMigration(): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = (async () => {
      if (typeof localStorage === 'undefined') return;
      try {
        await migrateLocalStoragePreferences({
          storage: localStorage,
          backend: rawSqliteBackend,
          prefix: PREFERENCE_STORAGE_PREFIX,
          isValid: (key, value) =>
            PREFERENCE_KEYS.includes(key as keyof ReaderPreferences) &&
            isValidPreference(key as keyof ReaderPreferences, value),
          onError: (key, error) => {
            console.warn('Could not migrate preference', key, error);
            reportPreferenceError('Could not migrate preferences', error);
          },
        });
      } catch (error) {
        console.warn('Preference migration failed; will retry on next launch', error);
        reportPreferenceError('Could not migrate preferences', error);
        migrationPromise = null;
      }
    })();
  }
  return migrationPromise;
}

export { PREFERENCE_MIGRATION_KEY };

export interface PreferencesState extends ReaderPreferences {
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setPreference: <K extends keyof ReaderPreferences>(
    key: K,
    value: ReaderPreferences[K],
  ) => void;
}

export type PreferencesStoreHook = ReturnType<typeof createPreferencesStore>;

export function createPreferencesStore(backend: PreferencesStore) {
  return create<PreferencesState>((set, get) => ({
    ...DEFAULT_READER_PREFERENCES,
    hydrated: false,
    hydrate: async () => {
      await runPreferenceMigration();
      const loaded = await Promise.all(
        PREFERENCE_KEYS.map(async (key) => [key, await backend.get(key)] as const),
      );
      const next: Partial<ReaderPreferences> = {};
      for (const [key, value] of loaded) {
        if (value !== undefined && isValidPreference(key, value)) {
          (next as Record<string, unknown>)[key] = value;
        }
      }
      set({ ...next, hydrated: true } as Partial<PreferencesState>);
    },
    setPreference: (key, value) => {
      if (!isValidPreference(key, value)) return;
      if (get()[key] === value) return;
      set({ [key]: value } as Partial<PreferencesState>);
      void backend.set(key, value);
    },
  }));
}

export const localStoragePreferencesStore = createLocalStoragePreferencesStore(
  undefined,
  reportPreferenceError,
);
export const sqlitePreferencesStore = createSqlitePreferencesStore(
  invoke,
  reportPreferenceError,
);

export const usePreferencesStore = createPreferencesStore(sqlitePreferencesStore);
