import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { loadConfig } from '../config/env.js';
import { createApp } from '../app.js';
import { User } from '../models/User.js';
import { ROLES } from '../constants/roles.js';
import { seedAdmin } from '../scripts/seedAdmin.js';
import { clearTestDb, setupTestDb } from './helpers/testDb.js';

const testConfig = loadConfig({
  NODE_ENV: 'test',
  PORT: '5000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/tqim_test',
  JWT_SECRET: 'phase2_super_secret_key_for_testing_only_999',
  JWT_EXPIRES_IN: '1h',
  CLIENT_ORIGIN: 'http://localhost:5173',
});

let dbHandle;
let app;

async function createUserDirect({ name, email, password, role, isActive = true }) {
  const passwordHash = await User.hashPassword(password);
  return User.create({ name, email, passwordHash, role, isActive });
}

async function loginAndGetToken(email, password) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  return res;
}

describe('Phase 2: Authentication, JWT, RBAC, and User Management', () => {
  before(async () => {
    dbHandle = await setupTestDb();
    app = createApp({ config: testConfig });
  });

  beforeEach(async () => {
    await clearTestDb();
  });

  after(async () => {
    if (dbHandle) {
      await dbHandle.teardown();
    }
  });

  it('seedAdmin safely seeds first admin without hardcoded password and stays idempotent', async () => {
    await assert.rejects(
      () =>
        seedAdmin({
          MONGO_URI: 'mongodb+srv://user:<db_password>@cluster0.example.mongodb.net/',
          SEED_ADMIN_EMAIL: 'admin@textile.local',
          SEED_ADMIN_PASSWORD: 'StrongDemoPassword!23',
        }),
      /<db_password>/i
    );

    await assert.rejects(
      () =>
        seedAdmin({
          MONGODB_URI: dbHandle.uri,
          SEED_ADMIN_EMAIL: 'admin@textile.local',
          SEED_ADMIN_PASSWORD: 'replace_with_strong_admin_password',
        }),
      /non-placeholder password/i
    );

    const firstRun = await seedAdmin({
      MONGODB_URI: dbHandle.uri,
      SEED_ADMIN_NAME: 'Plant Admin',
      SEED_ADMIN_EMAIL: 'admin@textile.local',
      SEED_ADMIN_PASSWORD: 'StrongDemoPassword!23',
    });
    assert.equal(firstRun.created, true);
    assert.equal(firstRun.user.role, ROLES.ADMIN);
    assert.equal(firstRun.user.passwordHash, undefined);

    const secondRun = await seedAdmin({
      MONGODB_URI: dbHandle.uri,
      SEED_ADMIN_NAME: 'Plant Admin',
      SEED_ADMIN_EMAIL: 'admin@textile.local',
      SEED_ADMIN_PASSWORD: 'StrongDemoPassword!23',
    });
    assert.equal(secondRun.created, false);
  });

  it('stores bcrypt hashed passwords, logs in with valid credentials, and rejects invalid credentials', async () => {
    const plainPassword = 'ManagerPassword!23';
    await createUserDirect({
      name: 'Meera Manager',
      email: 'meera@textile.local',
      password: plainPassword,
      role: ROLES.PRODUCTION_MANAGER,
    });

    const stored = await User.findOne({ email: 'meera@textile.local' }).select('+passwordHash');
    assert.notEqual(stored.passwordHash, plainPassword);
    assert.match(stored.passwordHash, /^\$2[aby]\$/);

    const okRes = await loginAndGetToken('meera@textile.local', plainPassword);
    assert.equal(okRes.status, 200);
    assert.ok(okRes.body.token);
    assert.equal(okRes.body.user.email, 'meera@textile.local');
    assert.equal(okRes.body.user.role, ROLES.PRODUCTION_MANAGER);
    assert.equal(okRes.body.user.passwordHash, undefined);
    assert.equal(JSON.stringify(okRes.body).includes('passwordHash'), false);

    const wrongPassRes = await loginAndGetToken('meera@textile.local', 'WrongPassword!99');
    assert.equal(wrongPassRes.status, 401);
    assert.equal(wrongPassRes.body.message, 'Invalid email or password');

    const unknownRes = await loginAndGetToken('nobody@textile.local', plainPassword);
    assert.equal(unknownRes.status, 401);
    assert.equal(unknownRes.body.message, 'Invalid email or password');

    // Public self-registration does not exist
    const registerRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Attacker', email: 'hack@textile.local', password: 'Password123!', role: 'admin' });
    assert.equal(registerRes.status, 404);
  });

  it('rejects missing, malformed, wrong-secret, expired, and deactivated-user JWTs', async () => {
    const inspector = await createUserDirect({
      name: 'Ravi Inspector',
      email: 'ravi@textile.local',
      password: 'InspectorPass!23',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    // Missing token
    const missingRes = await request(app).get('/api/auth/me');
    assert.equal(missingRes.status, 401);

    // Malformed header scheme
    const badSchemeRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Basic dXNlcjpwYXNz');
    assert.equal(badSchemeRes.status, 401);

    // Malformed JWT string
    const malformedRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', 'Bearer not.a.valid.jwt');
    assert.equal(malformedRes.status, 401);

    // Signed with wrong secret
    const wrongSecretToken = jwt.sign(
      { sub: inspector._id.toString(), role: inspector.role },
      'wrong_secret_1234567890'
    );
    const wrongSecretRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${wrongSecretToken}`);
    assert.equal(wrongSecretRes.status, 401);

    // Expired token
    const expiredToken = jwt.sign(
      { sub: inspector._id.toString(), role: inspector.role },
      testConfig.jwtSecret,
      { expiresIn: -10 }
    );
    const expiredRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${expiredToken}`);
    assert.equal(expiredRes.status, 401);

    // Valid token for deactivated user is rejected
    const loginRes = await loginAndGetToken('ravi@textile.local', 'InspectorPass!23');
    assert.equal(loginRes.status, 200);
    await User.findByIdAndUpdate(inspector._id, { isActive: false });
    const deactivatedRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    assert.equal(deactivatedRes.status, 401);
  });

  it('clears session cookie on logout', async () => {
    await createUserDirect({
      name: 'Cookie Tester',
      email: 'cookie@textile.local',
      password: 'CookiePass!23',
      role: ROLES.ADMIN,
    });

    const agent = request.agent(app);
    const loginRes = await agent
      .post('/api/auth/login')
      .send({ email: 'cookie@textile.local', password: 'CookiePass!23' });
    assert.equal(loginRes.status, 200);

    const meBeforeLogout = await agent.get('/api/auth/me');
    assert.equal(meBeforeLogout.status, 200);
    assert.equal(meBeforeLogout.body.user.passwordHash, undefined);

    const logoutRes = await agent.post('/api/auth/logout');
    assert.equal(logoutRes.status, 200);

    const meAfterLogout = await agent.get('/api/auth/me');
    assert.equal(meAfterLogout.status, 401);
  });

  it('enforces strict role checks and prevents non-admins from creating users or escalating roles', async () => {
    const admin = await createUserDirect({
      name: 'Admin User',
      email: 'admin@textile.local',
      password: 'AdminPass!23',
      role: ROLES.ADMIN,
    });
    const manager = await createUserDirect({
      name: 'Manager User',
      email: 'manager@textile.local',
      password: 'ManagerPass!23',
      role: ROLES.PRODUCTION_MANAGER,
    });
    const inspector = await createUserDirect({
      name: 'Inspector User',
      email: 'inspector@textile.local',
      password: 'InspectorPass!23',
      role: ROLES.PRODUCTION_INSPECTOR,
    });

    const adminToken = (await loginAndGetToken(admin.email, 'AdminPass!23')).body.token;
    const managerToken = (await loginAndGetToken(manager.email, 'ManagerPass!23')).body.token;
    const inspectorToken = (await loginAndGetToken(inspector.email, 'InspectorPass!23')).body.token;

    // Admin creates a new inspector via protected endpoint
    const createRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Anita Inspector',
        email: 'anita@textile.local',
        password: 'AnitaPassword!23',
        role: ROLES.PRODUCTION_INSPECTOR,
      });
    assert.equal(createRes.status, 201);
    assert.equal(createRes.body.user.email, 'anita@textile.local');
    assert.equal(createRes.body.user.passwordHash, undefined);

    // Duplicate email rejected with 409
    const dupRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Anita Clone',
        email: 'anita@textile.local',
        password: 'AnitaPassword!23',
        role: ROLES.PRODUCTION_INSPECTOR,
      });
    assert.equal(dupRes.status, 409);

    // Admin list never leaks passwordHash
    const listRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.users.length, 4);
    assert.equal(JSON.stringify(listRes.body).includes('passwordHash'), false);

    // Production Manager can list active inspectors, cannot manage users
    const mgrInspectorsRes = await request(app)
      .get('/api/users/inspectors')
      .set('Authorization', `Bearer ${managerToken}`);
    assert.equal(mgrInspectorsRes.status, 200);
    assert.equal(mgrInspectorsRes.body.inspectors.length, 2);
    assert.equal(JSON.stringify(mgrInspectorsRes.body).includes('passwordHash'), false);

    const mgrListUsersRes = await request(app)
      .get('/api/users')
      .set('Authorization', `Bearer ${managerToken}`);
    assert.equal(mgrListUsersRes.status, 403);

    const mgrCreateRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        name: 'Unauthorized Create',
        email: 'x@textile.local',
        password: 'Password!23',
        role: ROLES.ADMIN,
      });
    assert.equal(mgrCreateRes.status, 403);

    const mgrEscalateRes = await request(app)
      .patch(`/api/users/${manager._id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ role: ROLES.ADMIN });
    assert.equal(mgrEscalateRes.status, 403);

    // Production Inspector cannot list inspectors, list users, create users, or escalate own role
    const inspInspectorsRes = await request(app)
      .get('/api/users/inspectors')
      .set('Authorization', `Bearer ${inspectorToken}`);
    assert.equal(inspInspectorsRes.status, 403);

    const inspCreateRes = await request(app)
      .post('/api/users')
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({
        name: 'Rogue Admin',
        email: 'rogue@textile.local',
        password: 'Password!23',
        role: ROLES.ADMIN,
      });
    assert.equal(inspCreateRes.status, 403);

    const inspEscalateRes = await request(app)
      .patch(`/api/users/${inspector._id}`)
      .set('Authorization', `Bearer ${inspectorToken}`)
      .send({ role: ROLES.ADMIN });
    assert.equal(inspEscalateRes.status, 403);

    // Admin cannot deactivate or demote themselves
    const selfDeactivateRes = await request(app)
      .patch(`/api/users/${admin._id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false });
    assert.equal(selfDeactivateRes.status, 400);
  });
});
