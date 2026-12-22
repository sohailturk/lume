import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const isWindows = process.platform === 'win32';
const distAssets = path.join(root, 'dist', 'assets');
const debugExe = path.join(root, 'src-tauri', 'target', 'debug', 'lume.exe');
const releaseExe = path.join(root, 'src-tauri', 'target', 'release', 'lume.exe');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function envWithCargo() {
  const env = { ...process.env };
  const cargoBin = path.join(os.homedir(), '.cargo', 'bin');
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const currentPath = env[pathKey] ?? '';
  if (!currentPath.toLowerCase().includes(cargoBin.toLowerCase())) {
    env[pathKey] = `${cargoBin}${path.delimiter}${currentPath}`;
  }
  return env;
}

function runPnpm(args) {
  const result = spawnSync('pnpm', args, {
    cwd: root,
    env: envWithCargo(),
    stdio: 'inherit',
    shell: isWindows,
  });
  assert(result.status === 0, `pnpm ${args.join(' ')} failed (exit ${result.status})`);
}

function distJsText() {
  assert(existsSync(distAssets), `dist assets directory missing: ${distAssets}`);
  const jsFiles = readdirSync(distAssets).filter((name) => name.endsWith('.js'));
  assert(jsFiles.length > 0, `no built JS in ${distAssets}`);
  return jsFiles
    .map((name) => readFileSync(path.join(distAssets, name), 'utf8'))
    .join('\n');
}

function binaryContains(filePath, needle) {
  assert(existsSync(filePath), `binary missing: ${filePath}`);
  return readFileSync(filePath).includes(Buffer.from(needle, 'utf8'));
}

function assertDebugBuild() {
  const js = distJsText();
  assert(
    js.includes('__LUME_E2E__') && js.includes('e2e_open_file_by_path'),
    'debug frontend bundle is missing the e2e bridge',
  );
  assert(
    binaryContains(debugExe, 'e2e_open_file_by_path'),
    'debug lume.exe is missing the e2e_open_file_by_path command',
  );
  console.log('PASS debug-build-bridge: frontend bundle and debug exe include the bridge');
}

function assertReleaseBuild() {
  const js = distJsText();
  for (const forbidden of ['__LUME_E2E__', 'e2e_open_file_by_path', 'openFileByPath', 'setNextSavePath', 'setNextOpenPath']) {
    assert(!js.includes(forbidden), `release frontend bundle still contains "${forbidden}"`);
    assert(
      !binaryContains(releaseExe, forbidden),
      `release lume.exe still contains "${forbidden}"`,
    );
  }
  console.log('PASS release-build-excludes-bridge: frontend bundle and release exe contain no bridge');
}

function main() {
  assert(isWindows, 'e2e verification is Windows-only');
  console.log('Running pnpm test:e2e (builds debug app and runs e2e specs) ...');
  runPnpm(['test:e2e']);
  assertDebugBuild();

  console.log('Running pnpm tauri build (release app + installer) ...');
  runPnpm(['tauri', 'build']);
  assertReleaseBuild();
}

try {
  main();
} catch (error) {
  console.error(`FAIL: ${error.stack ?? error.message}`);
  process.exit(1);
}
