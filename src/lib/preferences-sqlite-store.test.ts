import { describe, expect, it } from 'vitest';
import { createSqlitePreferencesStore } from '../stores/preferences';

describe('SQLite PreferencesStore backend', () => {
  it('reads and writes JSON-encoded preferences through Tauri commands', async () => {
    const rows = new Map<string, string>();
    const calls: unknown[] = [];
    const fakeInvoke = (async (command: string, args?: Record<string, unknown>) => {
      calls.push([command, args]);
      if (command === 'set_preference') {
        rows.set(String(args?.key), String(args?.value));
        return undefined;
      }
      if (command === 'get_preference') {
        return rows.get(String(args?.key)) ?? null;
      }
      throw new Error(`unexpected command ${command}`);
    }) as unknown as Parameters<typeof createSqlitePreferencesStore>[0];

    const store = createSqlitePreferencesStore(fakeInvoke);
    await store.set('theme', 'dark');
    await store.set('fontSize', 24);
    expect(rows.get('theme')).toBe('"dark"');
    expect(rows.get('fontSize')).toBe('24');
    expect(await store.get('theme')).toBe('dark');
    expect(await store.get('fontSize')).toBe(24);
    expect(await store.get('lineHeight')).toBeUndefined();
    expect(calls).toContainEqual(['get_preference', { key: 'lineHeight' }]);
  });

  it('returns undefined for invalid stored values and swallows command errors on get', async () => {
    const fakeInvoke = (async (command: string, args?: Record<string, unknown>) => {
      if (command === 'get_preference') {
        if (args?.key === 'theme') return '"neon"';
        throw new Error('db unavailable');
      }
      throw new Error('db unavailable');
    }) as unknown as Parameters<typeof createSqlitePreferencesStore>[0];
    const store = createSqlitePreferencesStore(fakeInvoke);
    expect(await store.get('theme')).toBeUndefined();
    expect(await store.get('fontSize')).toBeUndefined();
    await expect(store.set('theme', 'light')).resolves.toBeUndefined();
  });

  it('reports command failures through the toast reporter callback', async () => {
    const fakeInvoke = (async () => {
      throw new Error('db unavailable');
    }) as unknown as Parameters<typeof createSqlitePreferencesStore>[0];
    const errors: Array<[string, unknown]> = [];
    const store = createSqlitePreferencesStore(fakeInvoke, (description, error) => {
      errors.push([description, error]);
    });
    expect(await store.get('theme')).toBeUndefined();
    await store.set('theme', 'dark');
    expect(errors.map(([description]) => description)).toEqual([
      'Could not load preferences',
      'Could not save preference',
    ]);
    expect(errors[0]![1]).toBeInstanceOf(Error);
    expect(errors[1]![1]).toBeInstanceOf(Error);
  });
});
