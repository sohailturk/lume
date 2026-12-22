import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '..', '..');
const rustRoot = path.join(root, 'src-tauri', 'src');
const frontendRoot = path.join(root, 'src');

function walk(directory: string, extensions: string[]): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory)) {
    const full = path.join(directory, entry);
    if (statSync(full).isDirectory()) {
      if (entry === 'vendor' || entry === 'node_modules') continue;
      files.push(...walk(full, extensions));
    } else if (extensions.some((extension) => entry.endsWith(extension))) {
      files.push(full);
    }
  }
  return files;
}

function handlerBlocks(libSource: string): string[] {
  return Array.from(libSource.matchAll(/generate_handler!\[([\s\S]*?)\]/g), (match) => match[1]);
}

function commandNamesInHandler(block: string): string[] {
  const names: string[] = [];
  for (const match of block.matchAll(/commands::[a-z_]+::([a-z_]+)/g)) {
    names.push(match[1]);
  }
  for (const match of block.matchAll(/\b(read_book_file|e2e_open_file_by_path)\b/g)) {
    names.push(match[1]);
  }
  return names;
}

describe('Stage 6 error handling audit', () => {
  const libSource = readFileSync(path.join(rustRoot, 'lib.rs'), 'utf8');
  const handlers = handlerBlocks(libSource);
  const rustSources = walk(rustRoot, ['.rs']).map((file) => readFileSync(file, 'utf8'));

  it('registers every Tauri command in the debug handler and every release command in the release handler', () => {
    expect(handlers).toHaveLength(2);
    const debugCommands = new Set(commandNamesInHandler(handlers[0]));
    const releaseCommands = new Set(commandNamesInHandler(handlers[1]));

    const commandFunctions = new Set<string>();
    for (const source of rustSources) {
      for (const match of source.matchAll(/#\[tauri::command\]/g)) {
        const tail = source.slice(match.index);
        const fn = tail.match(/fn\s+([a-z0-9_]+)\s*\(/);
        if (fn) commandFunctions.add(fn[1]);
      }
    }
    expect(commandFunctions.size).toBeGreaterThan(10);

    expect(Array.from(commandFunctions).sort()).toEqual(Array.from(debugCommands).sort());
    expect(releaseCommands.has('e2e_open_file_by_path')).toBe(false);
    expect(debugCommands.has('e2e_open_file_by_path')).toBe(true);
    expect(Array.from(releaseCommands).sort()).toEqual(
      Array.from(debugCommands)
        .filter((name) => name !== 'e2e_open_file_by_path')
        .sort(),
    );
  });

  it('makes every Tauri command return a typed Result error', () => {
    for (const source of rustSources) {
      for (const match of source.matchAll(/#\[tauri::command\][\s\S]*?(?:pub\s+)?fn\s+([a-z0-9_]+)\s*\([\s\S]*?\)\s*(->[^{]+)?\{/g)) {
        const name = match[1];
        const returnType = (match[2] ?? '').trim();
        expect(returnType, `${name} must declare -> Result<_, _>`).toMatch(/^->\s*Result</);
      }
    }
  });

  it('invokes only registered Tauri commands from the frontend', () => {
    const debugCommands = new Set(commandNamesInHandler(handlers[0]));
    const invoked = new Set<string>();
    const frontendFiles = walk(frontendRoot, ['.ts', '.tsx']).filter(
      (file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'),
    );
    for (const file of frontendFiles) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/invoke(?:<[^;]{0,200}?>)?\(\s*['"]([a-z_]+)['"]/g)) {
        invoked.add(match[1]);
      }
    }
    expect(invoked.size).toBeGreaterThan(5);
    for (const command of invoked) {
      expect(debugCommands.has(command), `frontend invokes unregistered command ${command}`).toBe(
        true,
      );
    }
  });
});
