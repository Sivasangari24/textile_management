import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import mongoose from 'mongoose';

function findMongodBinary() {
  if (process.env.MONGOD_PATH && fs.existsSync(process.env.MONGOD_PATH)) {
    return process.env.MONGOD_PATH;
  }

  if (process.platform === 'win32') {
    const baseDir = 'C:\\Program Files\\MongoDB\\Server';
    if (fs.existsSync(baseDir)) {
      const versions = fs
        .readdirSync(baseDir)
        .sort()
        .reverse();
      for (const version of versions) {
        const candidate = path.join(baseDir, version, 'bin', 'mongod.exe');
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    }
  }

  return 'mongod';
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForMongodReady(uri, proc, timeoutMs = 15000) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (proc.exitCode !== null) {
      throw new Error(`Local mongod exited early with code ${proc.exitCode}`);
    }
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 1000 });
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  throw new Error('Timed out waiting for local test mongod to start');
}

/**
 * Start an isolated MongoDB test database (using MONGODB_TEST_URI or local mongod).
 */
export async function setupTestDb() {
  mongoose.set('strictQuery', true);

  if (process.env.MONGODB_TEST_URI) {
    await mongoose.connect(process.env.MONGODB_TEST_URI);
    return {
      uri: process.env.MONGODB_TEST_URI,
      async teardown() {
        await mongoose.disconnect();
      },
    };
  }

  const mongodBin = findMongodBinary();
  const dbPath = fs.mkdtempSync(path.join(os.tmpdir(), 'tqim-test-db-'));
  const port = await getFreePort();
  const uri = `mongodb://127.0.0.1:${port}/tqim_test`;

  const proc = spawn(
    mongodBin,
    ['--port', String(port), '--dbpath', dbPath, '--bind_ip', '127.0.0.1', '--quiet'],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let stderr = '';
  proc.stderr?.on('data', (chunk) => {
    stderr += chunk.toString();
  });

  try {
    await waitForMongodReady(uri, proc);
  } catch (err) {
    proc.kill('SIGTERM');
    fs.rmSync(dbPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    throw new Error(`${err.message}${stderr ? `: ${stderr}` : ''}`);
  }

  return {
    uri,
    async teardown() {
      await mongoose.disconnect().catch(() => {});
      await new Promise((resolve) => {
        if (proc.exitCode !== null) return resolve();
        proc.once('exit', resolve);
        proc.kill('SIGTERM');
        setTimeout(() => {
          if (proc.exitCode === null) proc.kill('SIGKILL');
          resolve();
        }, 3000);
      });
      fs.rmSync(dbPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}

export async function clearTestDb() {
  const collections = Object.values(mongoose.connection.collections);
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}
