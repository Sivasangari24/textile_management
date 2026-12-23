import mongoose from 'mongoose';

export const DEFAULT_DB_NAME = 'textile_management';

/**
 * Establish connection to MongoDB (Atlas or local) via Mongoose.
 */
export async function connectDb(mongoUri, options = {}) {
  const dbName = (options.dbName || DEFAULT_DB_NAME).trim() || DEFAULT_DB_NAME;
  mongoose.set('strictQuery', true);
  await mongoose.connect(mongoUri, {
    dbName,
    serverSelectionTimeoutMS: options.serverSelectionTimeoutMS ?? 10000,
  });
  return mongoose.connection;
}

/**
 * Gracefully close the active MongoDB connection.
 */
export async function disconnectDb() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
