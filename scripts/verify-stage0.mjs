import { spawn, spawnSync, execFileSync } from 'node:child_process';
import {
  existsSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(import.meta.dirname, '..');
const isWindows = process.platform === 'win32';
const mode = process.argv[2] ?? 'all';
// Stage 1 replaced the Stage 0 "Hello Reader" placeholder with the reader
// empty state; the styled-shell checks below apply to the current shell.
const EXPECTED_HEADING = 'Open an EPUB or Markdown file to start reading';

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function runPnpm(args, options = {}) {
  return spawnSync('pnpm', args, {
    cwd: root,
    env: envWithCargo(),
    encoding: 'utf8',
    shell: isWindows,
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
}

function testVitest() {
  const human = runPnpm(['vitest', 'run']);
  assert(
    human.status === 0,
    `pnpm vitest run failed (exit ${human.status}):\n${human.stdout}\n${human.stderr}`,
  );
  const humanOut = `${human.stdout ?? ''}\n${human.stderr ?? ''}`;
  assert(
    /No test files found/.test(humanOut),
    `Expected "No test files found" from vitest, got:\n${humanOut}`,
  );

  const reportPath = path.join(os.tmpdir(), `lume-vitest-${process.pid}.json`);
  const jsonRun = runPnpm([
    'vitest',
    'run',
    '--reporter=json',
    `--outputFile=${reportPath}`,
  ]);
  assert(
    jsonRun.status === 0,
    `vitest json run failed (exit ${jsonRun.status}):\n${jsonRun.stdout}\n${jsonRun.stderr}`,
  );
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  rmSync(reportPath, { force: true });
  assert(
    report.success === true && report.numTotalTests === 0,
    `Expected zero tests and success=true, got numTotalTests=${report.numTotalTests}, success=${report.success}`,
  );
  console.log(
    `PASS vitest-zero: exit 0, "No test files found", numTotalTests=${report.numTotalTests}`,
  );
}

function testDecisions() {
  const decisionsPath = path.join(root, 'DECISIONS.md');
  assert(existsSync(decisionsPath), 'DECISIONS.md does not exist');
  const decisions = readFileSync(decisionsPath, 'utf8');

  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const npmPins = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
  };
  for (const [name, version] of Object.entries(npmPins)) {
    assert(
      decisions.includes(`${name}@${version}`),
      `DECISIONS.md is missing pinned npm version ${name}@${version}`,
    );
  }

  const cargoToml = readFileSync(
    path.join(root, 'src-tauri', 'Cargo.toml'),
    'utf8',
  );
  const cargoPins = [];
  for (const line of cargoToml.split(/\r?\n/)) {
    const inline = line.match(
      /^([A-Za-z0-9_-]+)\s*=\s*\{[^}]*version\s*=\s*"=([^"]+)"/,
    );
    const simple = line.match(/^([A-Za-z0-9_-]+)\s*=\s*"=([^"]+)"/);
    const match = inline ?? simple;
    if (match) {
      cargoPins.push([match[1], match[2]]);
    }
  }
  assert(cargoPins.length > 0, 'No pinned Cargo dependencies found');
  for (const [name, version] of cargoPins) {
    assert(
      decisions.includes(`${name}@${version}`),
      `DECISIONS.md is missing pinned Cargo version ${name}@${version}`,
    );
  }

  const rustc = spawnSync('rustc', ['--version'], {
    encoding: 'utf8',
    env: envWithCargo(),
  });
  assert(rustc.status === 0, `rustc --version failed: ${rustc.error ?? rustc.stderr}`);
  const rustcVersion = rustc.stdout.trim().split(' ')[1];
  assert(
    decisions.includes(`rustc@${rustcVersion}`),
    `DECISIONS.md is missing rustc@${rustcVersion}`,
  );
  const pnpmVersion = runPnpm(['--version']).stdout.trim();
  assert(
    decisions.includes(`pnpm@${pnpmVersion}`),
    `DECISIONS.md is missing pnpm@${pnpmVersion}`,
  );
  const nodeVersion = process.version;
  assert(
    decisions.includes(`node@${nodeVersion}`),
    `DECISIONS.md is missing node@${nodeVersion}`,
  );

  console.log(
    `PASS decisions: DECISIONS.md records ${Object.keys(npmPins).length} npm pins, ${cargoPins.length} Cargo pins, rustc@${rustcVersion}, pnpm@${pnpmVersion}, node@${nodeVersion}`,
  );
}

async function waitForPage(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'not started';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find(
          (target) => target.type === 'page' && target.webSocketDebuggerUrl,
        );
        if (page) {
          return page;
        }
      }
    } catch (error) {
      lastError = String(error);
    }
    await sleep(500);
  }
  throw new Error(`No CDP page target on port ${port} within ${timeoutMs} ms (${lastError})`);
}

function connectCdp(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let nextId = 1;
    const pending = new Map();

    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id && pending.has(message.id)) {
        const { resolve: resolveCall, reject: rejectCall } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) {
          rejectCall(new Error(JSON.stringify(message.error)));
        } else {
          resolveCall(message.result);
        }
      }
    });
    socket.addEventListener('error', () => reject(new Error('CDP websocket error')));
    socket.addEventListener('open', () => {
      resolve({
        send(method, params = {}) {
          return new Promise((resolveCall, rejectCall) => {
            const id = nextId++;
            pending.set(id, { resolve: resolveCall, reject: rejectCall });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          socket.close();
        },
      });
    });
  });
}

async function checkPlaceholder(port, expectUrlPart, timeoutMs) {
  const target = await waitForPage(port, timeoutMs);
  assert(
    !expectUrlPart || target.url.includes(expectUrlPart),
    `Expected target URL to include ${expectUrlPart}, got ${target.url}`,
  );
  const cdp = await connectCdp(target.webSocketDebuggerUrl);
  const expression = `(() => {
    const main = document.querySelector('main');
    const h1 = document.querySelector('h1');
    if (!main || !h1) return null;
    const mainStyle = getComputedStyle(main);
    const h1Style = getComputedStyle(h1);
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const toRgb = (color) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = '#000000';
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      return 'rgb(' + data[0] + ', ' + data[1] + ', ' + data[2] + ')';
    };
    return {
      readyState: document.readyState,
      text: (h1.textContent || '').trim(),
      mainClass: main.className,
      mainBackgroundRaw: mainStyle.backgroundColor,
      mainBackground: toRgb(mainStyle.backgroundColor),
      h1ColorRaw: h1Style.color,
      h1Color: toRgb(h1Style.color),
      h1FontSize: h1Style.fontSize,
      h1FontWeight: h1Style.fontWeight,
      title: document.title,
    };
  })()`;

  const deadline = Date.now() + 60_000;
  let snapshot = null;
  while (Date.now() < deadline) {
    const response = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
    });
    snapshot = response.result?.value ?? null;
    if (snapshot && snapshot.readyState === 'complete' && snapshot.text === EXPECTED_HEADING) {
      break;
    }
    await sleep(300);
  }
  cdp.close();

  assert(snapshot, 'Could not evaluate the rendered page');
  assert(
    snapshot.text === EXPECTED_HEADING,
    `Expected h1 ${JSON.stringify(EXPECTED_HEADING)}, got ${JSON.stringify(snapshot.text)}`,
  );
  const rgbClose = (actual, expected, tolerance = 3) => {
    const match = actual.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
    if (!match) return false;
    return [1, 2, 3].every(
      (index) => Math.abs(Number(match[index]) - expected[index - 1]) <= tolerance,
    );
  };
  // Stage 2: app chrome follows the theme tokens; the default theme is light.
  assert(
    rgbClose(snapshot.mainBackground, [248, 250, 252]),
    `Expected light theme --app-bg (#f8fafc ~rgb(248, 250, 252)), got ${snapshot.mainBackground} (raw ${snapshot.mainBackgroundRaw})`,
  );
  assert(
    rgbClose(snapshot.h1Color, [15, 23, 42]),
    `Expected light theme --app-fg (#0f172a ~rgb(15, 23, 42)), got ${snapshot.h1Color} (raw ${snapshot.h1ColorRaw})`,
  );
  assert(
    snapshot.h1FontSize === '24px',
    `Expected Tailwind text-2xl (24px), got ${snapshot.h1FontSize}`,
  );
  assert(
    snapshot.h1FontWeight === '700',
    `Expected Tailwind font-bold (700), got ${snapshot.h1FontWeight}`,
  );
  console.log(
    `PASS window-placeholder: url=${target.url} text="${snapshot.text}" mainBg=${snapshot.mainBackground} h1=${snapshot.h1Color}/${snapshot.h1FontSize}/${snapshot.h1FontWeight}`,
  );
}

function killTree(pid) {
  if (!pid) return;
  try {
    execFileSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
  } catch {
    // Process already exited.
  }
}

function killLumeProcesses() {
  try {
    execFileSync('taskkill', ['/im', 'lume.exe', '/f'], { stdio: 'ignore' });
  } catch {
    // No lume.exe running.
  }
}

async function testDev() {
  const port = 9333;
  const logs = [];
  const env = {
    ...envWithCargo(),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  };
  killLumeProcesses();
  const child = spawn('cmd.exe', ['/d', '/s', '/c', 'pnpm tauri dev'], {
    cwd: root,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const collect = (chunk) => {
    logs.push(String(chunk));
    if (logs.length > 120) logs.shift();
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);

  try {
    await checkPlaceholder(port, 'localhost:1420', 15 * 60 * 1000);
  } catch (error) {
    console.error('--- tauri dev log tail ---');
    console.error(logs.join(''));
    throw error;
  } finally {
    killTree(child.pid);
    killLumeProcesses();
  }
  await sleep(1500);
}

function findInstaller() {
  const nsisDir = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis');
  assert(existsSync(nsisDir), `NSIS output directory missing: ${nsisDir}`);
  const installers = readdirSync(nsisDir)
    .filter((name) => name.endsWith('-setup.exe'))
    .map((name) => path.join(nsisDir, name));
  assert(installers.length > 0, `No NSIS installer found in ${nsisDir}`);
  const installer = installers.sort().at(-1);
  const size = statSync(installer).size;
  assert(size > 1024 * 1024, `Installer looks too small (${size} bytes): ${installer}`);
  return { installer, size };
}

function findInstalledExe() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA ?? '', 'Lume', 'Lume.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Lume', 'Lume.exe'),
    path.join(process.env.ProgramFiles ?? '', 'Lume', 'Lume.exe'),
    path.join(process.env['ProgramFiles(x86)'] ?? '', 'Lume', 'Lume.exe'),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  assert(found, `Installed Lume.exe not found in: ${candidates.join(', ')}`);
  return found;
}

async function testBuildAndInstaller() {
  console.log('Running pnpm tauri build ...');
  const build = runPnpm(['tauri', 'build'], { stdio: 'inherit' });
  assert(build.status === 0, `pnpm tauri build failed (exit ${build.status})`);

  const { installer, size } = findInstaller();
  console.log(`PASS build-installer-artifact: ${installer} (${size} bytes)`);

  // Install silently on this PC.
  killLumeProcesses();
  const install = spawnSync(installer, ['/S'], { stdio: 'inherit' });
  assert(install.status === 0, `Silent install failed (exit ${install.status})`);

  let exePath;
  const findDeadline = Date.now() + 30_000;
  while (Date.now() < findDeadline) {
    try {
      exePath = findInstalledExe();
      break;
    } catch {
      await sleep(500);
    }
  }
  assert(exePath, 'Installed Lume.exe did not appear after silent install');
  console.log(`PASS installed-exe: ${exePath}`);

  const port = 9334;
  const env = {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  };
  const child = spawn(exePath, [], {
    env,
    windowsHide: false,
    stdio: 'ignore',
  });
  try {
    await checkPlaceholder(port, '', 60_000);
    console.log('PASS installed-app-launch: installed build shows the styled placeholder');
  } finally {
    killTree(child.pid);
    killLumeProcesses();
  }
  await sleep(1000);

  // Uninstall silently to keep the machine clean.
  const uninstaller = path.join(path.dirname(exePath), 'uninstall.exe');
  if (existsSync(uninstaller)) {
    const uninstall = spawnSync(uninstaller, ['/S'], { stdio: 'inherit' });
    assert(uninstall.status === 0, `Silent uninstall failed (exit ${uninstall.status})`);
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline && existsSync(exePath)) {
      await sleep(500);
    }
    console.log(
      existsSync(exePath)
        ? 'NOTE uninstaller returned but exe still present (will be removed on reboot/temp cleanup)'
        : 'PASS uninstall: removed installed app after testing',
    );
  } else {
    console.log(`NOTE no uninstaller found at ${uninstaller}`);
  }
}

async function main() {
  if (mode === 'vitest') {
    testVitest();
  } else if (mode === 'decisions') {
    testDecisions();
  } else if (mode === 'dev') {
    await testDev();
  } else if (mode === 'build') {
    await testBuildAndInstaller();
  } else if (mode === 'all') {
    testVitest();
    testDecisions();
    await testDev();
    await testBuildAndInstaller();
  } else {
    throw new Error(`Unknown mode: ${mode}`);
  }
}

main().catch((error) => {
  console.error(`FAIL: ${error.stack ?? error.message}`);
  process.exit(1);
});
