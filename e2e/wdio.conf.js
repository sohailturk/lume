import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cargoBin = path.join(os.homedir(), '.cargo', 'bin');
const tauriDriverPath = path.join(cargoBin, 'tauri-driver.exe');
const edgeDriverPath = path.join(rootDir, '.e2e-tools', 'msedgedriver.exe');
const appBinaryPath = path.join(rootDir, 'src-tauri', 'target', 'debug', 'lume.exe');

let tauriDriver;
let exiting = false;

function envWithCargo() {
  const env = { ...process.env };
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH';
  const currentPath = env[pathKey] ?? '';
  if (!currentPath.toLowerCase().includes(cargoBin.toLowerCase())) {
    env[pathKey] = `${cargoBin}${path.delimiter}${currentPath}`;
  }
  return env;
}

function run(command, args, cwd) {
  const { status } = spawnSync(command, args, {
    cwd,
    env: envWithCargo(),
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (status !== 0) {
    throw new Error(`\`${command} ${args.join(' ')}\` failed with exit code ${status}`);
  }
}

export const config = {
  host: '127.0.0.1',
  port: 4444,
  specs: [path.resolve(__dirname, 'specs/**/*.e2e.js')],
  maxInstances: 1,
  capabilities: [
    {
      maxInstances: 1,
      'tauri:options': {
        application: appBinaryPath,
      },
    },
  ],
  reporters: ['spec'],
  framework: 'mocha',
  mochaOpts: {
    ui: 'bdd',
    timeout: 60000,
  },

  // Build the debug binary (includes the debug-only test bridge) before sessions start.
  onPrepare: () => {
    if (!existsSync(edgeDriverPath)) {
      throw new Error(
        `msedgedriver.exe not found at ${edgeDriverPath}. Run "pnpm e2e:setup" first.`,
      );
    }
    if (!existsSync(tauriDriverPath)) {
      throw new Error(
        `tauri-driver not found at ${tauriDriverPath}. Run "pnpm e2e:setup" first.`,
      );
    }
    run('pnpm', ['tauri', 'build', '--debug', '--no-bundle'], rootDir);
  },

  // Start tauri-driver with the matching msedgedriver before the WebDriver session.
  beforeSession: () => {
    if (!existsSync(edgeDriverPath)) {
      throw new Error(`msedgedriver.exe not found at ${edgeDriverPath}`);
    }
    tauriDriver = spawn(
      tauriDriverPath,
      ['--native-driver', edgeDriverPath],
      {
        cwd: rootDir,
        env: envWithCargo(),
        stdio: [null, process.stdout, process.stderr],
      },
    );

    tauriDriver.on('error', (error) => {
      console.error('tauri-driver error:', error);
      process.exit(1);
    });
    tauriDriver.on('exit', (code) => {
      if (!exiting) {
        console.error('tauri-driver exited with code:', code);
        process.exit(1);
      }
    });
  },

  afterSession: () => {
    closeTauriDriver();
  },
};

function closeTauriDriver() {
  exiting = true;
  tauriDriver?.kill();
}

function onShutdown(fn) {
  const cleanup = () => {
    try {
      fn();
    } finally {
      process.exit();
    }
  };

  process.on('exit', cleanup);
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('SIGHUP', cleanup);
  process.on('SIGBREAK', cleanup);
}

onShutdown(() => {
  closeTauriDriver();
});
