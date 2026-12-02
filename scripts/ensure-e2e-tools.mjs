import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cargoBin = path.join(os.homedir(), '.cargo', 'bin');
const tauriDriverVersion = '2.2.0';
const tauriDriverPath = path.join(cargoBin, 'tauri-driver.exe');
const driverDir = path.join(root, '.e2e-tools');
const edgeDriverPath = path.join(driverDir, 'msedgedriver.exe');
const versionFilePath = path.join(driverDir, 'VERSION.txt');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function envWithCargo() {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const currentPath = env[pathKey] ?? '';
  if (!currentPath.toLowerCase().includes(cargoBin.toLowerCase())) {
    env[pathKey] = `${cargoBin}${path.delimiter}${currentPath}`;
  }
  return env;
}

function ensureTauriDriver() {
  if (existsSync(tauriDriverPath)) {
    console.log(`tauri-driver present: ${tauriDriverPath}`);
    return;
  }
  const cargo = existsSync(path.join(cargoBin, 'cargo.exe'))
    ? path.join(cargoBin, 'cargo.exe')
    : 'cargo';
  console.log(`Installing tauri-driver ${tauriDriverVersion} via cargo ...`);
  const result = spawnSync(
    cargo,
    ['install', 'tauri-driver', '--locked', '--version', tauriDriverVersion],
    { stdio: 'inherit', env: envWithCargo() },
  );
  assert(
    result.status === 0,
    `cargo install tauri-driver failed (exit ${result.status ?? 'unknown'})`,
  );
  assert(
    existsSync(tauriDriverPath),
    `tauri-driver was not installed to ${tauriDriverPath}`,
  );
}

function detectWebView2Version() {
  const registryKeys = [
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKCU\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKLM\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{56EB18F8-B008-4CBD-B6D2-8C97FE7E9062}',
  ];
  for (const key of registryKeys) {
    const result = spawnSync('reg.exe', ['query', key, '/v', 'pv'], {
      encoding: 'utf8',
    });
    if (result.status !== 0) continue;
    const match = `${result.stdout}\n${result.stderr}`.match(
      /pv\s+REG_SZ\s+(\d+\.\d+\.\d+\.\d+)/,
    );
    if (match && match[1] !== '0.0.0.0') {
      return match[1];
    }
  }
  throw new Error(
    'Could not detect WebView2/Edge version from the Windows registry',
  );
}

async function ensureEdgeDriver(webViewVersion) {
  if (
    existsSync(edgeDriverPath) &&
    existsSync(versionFilePath) &&
    readFileSync(versionFilePath, 'utf8').trim() === webViewVersion
  ) {
    console.log(`msedgedriver present: ${edgeDriverPath} (${webViewVersion})`);
    return;
  }

  mkdirSync(driverDir, { recursive: true });
  const url = `https://msedgedriver.microsoft.com/${webViewVersion}/edgedriver_win64.zip`;
  console.log(`Downloading msedgedriver ${webViewVersion} from ${url} ...`);
  const response = await fetch(url);
  assert(
    response.ok,
    `Failed to download msedgedriver ${webViewVersion}: HTTP ${response.status}`,
  );
  const zipPath = path.join(
    os.tmpdir(),
    `lume-msedgedriver-${webViewVersion}-${process.pid}.zip`,
  );
  writeFileSync(zipPath, Buffer.from(await response.arrayBuffer()));
  try {
    const psQuote = (value) => `'${value.replaceAll("'", "''")}'`;
    const extract = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Expand-Archive -LiteralPath ${psQuote(zipPath)} -DestinationPath ${psQuote(driverDir)} -Force`,
      ],
      { stdio: 'inherit' },
    );
    assert(
      extract.status === 0,
      `Failed to extract msedgedriver archive (exit ${extract.status ?? 'unknown'})`,
    );
  } finally {
    rmSync(zipPath, { force: true });
  }

  assert(existsSync(edgeDriverPath), `msedgedriver.exe missing at ${edgeDriverPath}`);
  const versionCheck = spawnSync(edgeDriverPath, ['--version'], {
    encoding: 'utf8',
  });
  assert(
    versionCheck.status === 0 &&
      `${versionCheck.stdout}\n${versionCheck.stderr}`.includes(webViewVersion),
    `msedgedriver version check failed: ${versionCheck.stdout} ${versionCheck.stderr}`,
  );
  writeFileSync(versionFilePath, `${webViewVersion}\n`);
}

async function main() {
  assert(process.platform === 'win32', 'E2E setup is Windows-only');
  ensureTauriDriver();
  const webViewVersion = detectWebView2Version();
  await ensureEdgeDriver(webViewVersion);
  console.log(
    `PASS e2e-tools: tauri-driver@${tauriDriverVersion}, msedgedriver@${webViewVersion}`,
  );
}

main().catch((error) => {
  console.error(`FAIL: ${error.stack ?? error.message}`);
  process.exit(1);
});
