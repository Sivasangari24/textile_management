import dotenv from 'dotenv';
import { connectDb, disconnectDb, DEFAULT_DB_NAME } from '../config/db.js';

dotenv.config();

async function checkDbConnection() {
  const mongoUri = (process.env.MONGO_URI || process.env.MONGODB_URI || '').trim();
  const dbName = (process.env.MONGO_DB_NAME || DEFAULT_DB_NAME).trim() || DEFAULT_DB_NAME;

  if (!mongoUri) {
    throw new Error('MONGO_URI is missing in server/.env.');
  }
  if (!mongoUri.startsWith('mongodb://') && !mongoUri.startsWith('mongodb+srv://')) {
    throw new Error('MONGO_URI must start with mongodb:// or mongodb+srv://.');
  }
  if (mongoUri.includes('<db_password>') || mongoUri.includes('<db_username>')) {
    throw new Error(
      'Replace <db_password> in server/.env MONGO_URI with your MongoDB Atlas database user password before testing.'
    );
  }

  const connection = await connectDb(mongoUri, { dbName });
  await connection.db.admin().command({ ping: 1 });
  console.log(`MongoDB connection successful! Active database: ${connection.name}`);
  await disconnectDb();
}

checkDbConnection().catch(async (err) => {
  console.error('MongoDB connection check failed:', err.message);
  if (/whitelist|ServerSelectionError|Could not connect to any servers/i.test(err.message)) {
    console.error(
      'Fix: In MongoDB Atlas -> Security -> Network Access, add your current IP (or 0.0.0.0/0 for testing), ensure the cluster is active, and verify port 27017 is not blocked by your Wi-Fi/VPN firewall.'
    );
  }
  await disconnectDb().catch(() => {});
  process.exit(1);
});
