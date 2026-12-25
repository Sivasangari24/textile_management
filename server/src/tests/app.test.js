import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import request from 'supertest';
import express from 'express';
import { loadConfig, ConfigError } from '../config/env.js';
import { createApp } from '../app.js';
import { startServer } from '../server.js';
import { errorHandler } from '../middleware/errorHandler.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, '../..');

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '5000',
  MONGO_URI: 'mongodb://127.0.0.1:27017/textile_management',
  JWT_SECRET: 'test_secret_key_for_phase1_and_2_12345',
  CLIENT_ORIGIN: 'http://localhost:5173',
});

describe('Phase 1 & Baseline: Health Check and Startup Configuration', () => {
  it('GET /api/health returns service status and security headers', async () => {
    const app = createApp({ config: testConfig });
    const res = await request(app).get('/api/health');

    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.service, 'textile-quality-inspection-api');
    assert.ok(['connected', 'disconnected', 'connecting', 'disconnecting'].includes(res.body.database));
    assert.equal(res.headers['x-powered-by'], undefined);
    assert.ok(res.headers['x-content-type-options']);
  });

  it('rejects missing, invalid, or placeholder MONGO_URI/MONGODB_URI and weak JWT_SECRET', async () => {
    assert.throws(
      () => loadConfig({ MONGO_URI: '', MONGODB_URI: '', JWT_SECRET: 'valid_secret_at_least_16_chars' }),
      (err) => err instanceof ConfigError && /MONGO_URI \(or MONGODB_URI\) environment variable is required/i.test(err.message)
    );
    assert.throws(
      () => loadConfig({ MONGO_URI: 'http://not-mongo', JWT_SECRET: 'valid_secret_at_least_16_chars' }),
      (err) => err instanceof ConfigError && /mongodb:\/\//i.test(err.message)
    );
    assert.throws(
      () =>
        loadConfig({
          MONGO_URI: 'mongodb+srv://user:<db_password>@cluster0.example.mongodb.net/',
          JWT_SECRET: 'valid_secret_at_least_16_chars',
        }),
      (err) => err instanceof ConfigError && /<db_password>/i.test(err.message)
    );
    assert.throws(
      () => loadConfig({ MONGO_URI: 'mongodb://127.0.0.1:27017/db', JWT_SECRET: 'replace_with_secret' }),
      (err) => err instanceof ConfigError && /JWT_SECRET/i.test(err.message)
    );

    const legacyCfg = loadConfig({
      MONGODB_URI: 'mongodb://127.0.0.1:27017/custom',
      JWT_SECRET: 'valid_secret_at_least_16_chars',
    });
    assert.equal(legacyCfg.mongoDbName, 'textile_management');

    await assert.rejects(
      () => startServer({ MONGO_URI: '', MONGODB_URI: '', JWT_SECRET: 'valid_secret_at_least_16_chars' }),
      (err) => err instanceof ConfigError && /MONGO_URI/i.test(err.message)
    );
  });

  it('server CLI exits non-zero with clear message when MONGO_URI is missing', async () => {
    let failed = false;
    try {
      await execFileAsync(process.execPath, ['src/server.js'], {
        cwd: serverRoot,
        env: {
          ...process.env,
          MONGO_URI: '',
          MONGODB_URI: '',
          JWT_SECRET: 'valid_secret_at_least_16_chars',
          NODE_ENV: 'test',
        },
      });
    } catch (err) {
      failed = true;
      assert.notEqual(err.code, 0);
      assert.match(err.stderr, /Server startup error: MONGO_URI \(or MONGODB_URI\) environment variable is required\./);
    }
    assert.equal(failed, true);
  });

  it('returns safe 404 JSON for unknown routes and masks unexpected errors', async () => {
    const app = createApp({ config: testConfig });
    const notFoundRes = await request(app).get('/api/does-not-exist');
    assert.equal(notFoundRes.status, 404);
    assert.deepEqual(notFoundRes.body, { message: 'Route not found' });

    const errorApp = express();
    errorApp.get('/boom', () => {
      throw new Error('Sensitive internal connection detail');
    });
    errorApp.use(errorHandler);

    const errRes = await request(errorApp).get('/boom');
    assert.equal(errRes.status, 500);
    assert.deepEqual(errRes.body, { message: 'Internal server error' });
    assert.equal(JSON.stringify(errRes.body).includes('Sensitive'), false);
  });

  it('normalizes CLIENT_ORIGIN trailing slashes, matches safe Vercel wildcards, and rejects unpermitted origins with 403', async () => {
    const prodConfig = loadConfig({
      NODE_ENV: 'production',
      PORT: '5000',
      MONGO_URI: 'mongodb://127.0.0.1:27017/textile_management',
      JWT_SECRET: 'prod_secret_key_for_cors_test_123456',
      CLIENT_ORIGIN: 'https://texqms.vercel.app/, https://*.vercel.app',
    });
    const prodApp = createApp({ config: prodConfig });

    const exactOk = await request(prodApp)
      .get('/api/health')
      .set('Origin', 'https://texqms.vercel.app');
    assert.equal(exactOk.status, 200);
    assert.equal(exactOk.headers['access-control-allow-origin'], 'https://texqms.vercel.app');

    const previewOk = await request(prodApp)
      .get('/api/health')
      .set('Origin', 'https://texqms-git-main-team.vercel.app');
    assert.equal(previewOk.status, 200);
    assert.equal(
      previewOk.headers['access-control-allow-origin'],
      'https://texqms-git-main-team.vercel.app'
    );

    const evilBlocked = await request(prodApp)
      .get('/api/health')
      .set('Origin', 'https://texqms.vercel.app.evil.com');
    assert.equal(evilBlocked.status, 403);
    assert.deepEqual(evilBlocked.body, { message: 'CORS origin not permitted' });
  });
});
