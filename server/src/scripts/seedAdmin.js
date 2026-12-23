import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';
import { connectDb, disconnectDb } from '../config/db.js';
import { User } from '../models/User.js';
import { ROLES } from '../constants/roles.js';

if (process.env.NODE_ENV !== 'test') {
  dotenv.config();
}

function isPlaceholder(value) {
  return (
    !value ||
    value.startsWith('your_') ||
    value.startsWith('replace_') ||
    value.includes('<db_password>') ||
    value.includes('<db_username>') ||
    value.includes('<cluster-url>')
  );
}

/**
 * Validate seed environment variables before opening any MongoDB connection.
 */
export function validateSeedEnv(env = process.env) {
  const mongoUri = (env.MONGO_URI || env.MONGODB_URI || '').trim();
  const dbName = (env.MONGO_DB_NAME || 'textile_management').trim() || 'textile_management';
  const name = (env.SEED_ADMIN_NAME || 'Plant Administrator').trim();
  const email = (env.SEED_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = env.SEED_ADMIN_PASSWORD || '';

  if (!mongoUri) {
    throw new Error('MONGO_URI (or MONGODB_URI) is required to seed the initial admin.');
  }
  if (!mongoUri.startsWith('mongodb://') && !mongoUri.startsWith('mongodb+srv://')) {
    throw new Error('MONGO_URI must start with mongodb:// or mongodb+srv://.');
  }
  if (isPlaceholder(mongoUri)) {
    throw new Error(
      'Replace <db_password> in server/.env MONGO_URI with your MongoDB Atlas database user password first.'
    );
  }
  if (!email || isPlaceholder(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('SEED_ADMIN_EMAIL must be set to a valid email address.');
  }
  if (isPlaceholder(password) || password.length < 8) {
    throw new Error(
      'SEED_ADMIN_PASSWORD must be set to a non-placeholder password of at least 8 characters.'
    );
  }

  return { mongoUri, dbName, name, email, password };
}

/**
 * Safely create the initial Admin account using environment variables.
 * Refuses to run with missing, placeholder, or weak passwords.
 */
export async function seedAdmin(env = process.env) {
  const { name, email, password } = validateSeedEnv(env);

  const existing = await User.findOne({ email });
  if (existing) {
    if (existing.role !== ROLES.ADMIN) {
      throw new Error(
        `A non-admin user already exists with email ${email}. Refusing to escalate role.`
      );
    }
    return { created: false, user: existing.toJSON() };
  }

  const passwordHash = await User.hashPassword(password);
  const admin = await User.create({
    name,
    email,
    passwordHash,
    role: ROLES.ADMIN,
    isActive: true,
  });

  return { created: true, user: admin.toJSON() };
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  (async () => {
    try {
      const { mongoUri, dbName } = validateSeedEnv(process.env);
      await connectDb(mongoUri, { dbName });
      const result = await seedAdmin(process.env);
      if (result.created) {
        console.log(`Initial admin account created: ${result.user.email}`);
      } else {
        console.log(`Admin account already exists: ${result.user.email}`);
      }
      await disconnectDb();
      process.exit(0);
    } catch (err) {
      console.error('Admin seed failed:', err.message);
      if (/whitelist|ServerSelectionError|Could not connect to any servers/i.test(err.message)) {
        console.error(
          'Fix: In MongoDB Atlas -> Security -> Network Access, add your current IP (or 0.0.0.0/0 for testing), ensure the cluster is active, and verify port 27017 is not blocked by your Wi-Fi/VPN firewall.'
        );
      }
      await disconnectDb().catch(() => {});
      process.exit(1);
    }
  })();
}
