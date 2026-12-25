import { pathToFileURL } from 'node:url';
import { loadConfig } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import { createApp } from './app.js';

export async function startServer(env = process.env) {
  const config = loadConfig(env);
  const connection = await connectDb(config.mongoUri, { dbName: config.mongoDbName });
  if (config.nodeEnv !== 'test') {
    console.log(`Connected to MongoDB database: ${connection.name}`);
  }

  const app = createApp({ config });
  const server = await new Promise((resolve, reject) => {
    const httpServer = app.listen(config.port, () => {
      console.log(`Server listening on http://localhost:${config.port} (${config.nodeEnv})`);
      resolve(httpServer);
    });
    httpServer.once('error', async (err) => {
      await disconnectDb().catch(() => {});
      if (err?.code === 'EADDRINUSE') {
        reject(
          new Error(
            `Port ${config.port} is already in use. Stop the existing backend process or set a different PORT in server/.env.`
          )
        );
        return;
      }
      reject(err);
    });
  });

  const shutdown = async (signal) => {
    console.log(`Received ${signal}, shutting down cleanly...`);
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    const forceTimer = setTimeout(() => {
      process.exit(0);
    }, 1500);
    forceTimer.unref?.();
    server.close(async () => {
      clearTimeout(forceTimer);
      await disconnectDb().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return { app, server, config };
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Server startup error:', err.message);
    process.exit(1);
  });
}
