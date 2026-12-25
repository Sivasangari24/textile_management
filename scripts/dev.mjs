import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverDir = path.join(rootDir, 'server');
const clientDir = path.join(rootDir, 'client');
const viteBin = path.join(clientDir, 'node_modules', 'vite', 'bin', 'vite.js');

if (!fs.existsSync(viteBin)) {
  console.error('Missing client Vite binary. Run "npm --prefix client install" first.');
  process.exit(1);
}

// Spawn Node directly instead of npm.cmd to avoid Windows spawn EINVAL (CVE-2024-27980)
// Watch runtime code paths only so test/OneDrive metadata changes in src/tests do not restart the server
const serverWatchArgs = [
  '--watch-path=src/app.js',
  '--watch-path=src/server.js',
  '--watch-path=src/config',
  '--watch-path=src/constants',
  '--watch-path=src/middleware',
  '--watch-path=src/models',
  '--watch-path=src/routes',
  '--watch-path=src/services',
  '--watch-path=src/utils',
  '--watch-path=src/validators',
  'src/server.js',
];

const children = [
  spawn(process.execPath, serverWatchArgs, {
    cwd: serverDir,
    stdio: 'inherit',
  }),
  spawn(process.execPath, [viteBin], {
    cwd: clientDir,
    stdio: 'inherit',
  }),
];

let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill();
    }
  }
  process.exit(exitCode);
}

for (const child of children) {
  child.on('error', (err) => {
    console.error('Failed to start dev process:', err.message);
    shutdown(1);
  });
  child.on('exit', (code) => {
    if (!shuttingDown) {
      shutdown(code ?? 0);
    }
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
