import dotenv from 'dotenv';

if (process.env.NODE_ENV !== 'test') {
  dotenv.config();
}

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

function isPlaceholder(val) {
  return (
    !val ||
    val.startsWith('your_') ||
    val.startsWith('replace_') ||
    val.includes('<db_password>') ||
    val.includes('<db_username>') ||
    val.includes('<cluster-url>')
  );
}

/**
 * Validate and normalize runtime configuration from environment variables.
 */
export function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const port = Number(env.PORT || 5000);

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new ConfigError('PORT must be a valid TCP port number.');
  }

  const mongoUri = (env.MONGO_URI || env.MONGODB_URI || '').trim();
  if (!mongoUri) {
    throw new ConfigError('MONGO_URI (or MONGODB_URI) environment variable is required.');
  }
  if (!mongoUri.startsWith('mongodb://') && !mongoUri.startsWith('mongodb+srv://')) {
    throw new ConfigError('MONGO_URI must start with mongodb:// or mongodb+srv://.');
  }
  if (isPlaceholder(mongoUri)) {
    throw new ConfigError(
      'MONGO_URI contains an unresolved placeholder (such as <db_password>). Update server/.env with your real MongoDB connection string.'
    );
  }

  const mongoDbName = (env.MONGO_DB_NAME || 'textile_management').trim() || 'textile_management';

  const jwtSecret = (env.JWT_SECRET || '').trim();
  if (isPlaceholder(jwtSecret) || jwtSecret.length < 16) {
    throw new ConfigError(
      'JWT_SECRET must be set to a non-placeholder secret at least 16 characters long.'
    );
  }

  const cloudName = (env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (env.CLOUDINARY_API_SECRET || '').trim();

  const cloudinaryConfigured =
    !isPlaceholder(cloudName) && !isPlaceholder(apiKey) && !isPlaceholder(apiSecret);

  const geminiApiKey = (env.GEMINI_API_KEY || '').trim();
  const geminiModel =
    (env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim() || 'gemini-3.5-flash-lite';
  const groqApiKey = (env.GROQ_API_KEY || '').trim();
  const groqModel = (env.GROQ_MODEL || 'qwen/qwen3.8-27b').trim() || 'qwen/qwen3.8-27b';

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port,
    mongoUri,
    mongoDbName,
    jwtSecret,
    jwtExpiresIn: env.JWT_EXPIRES_IN || '1d',
    cookieName: env.COOKIE_NAME || 'tqim_token',
    clientOrigin: (env.CLIENT_ORIGIN || 'http://localhost:5173')
      .split(',')
      .map((origin) => origin.trim().replace(/\/+$/, ''))
      .filter(Boolean),
    cloudinary: {
      cloudName,
      apiKey,
      apiSecret,
      isConfigured: cloudinaryConfigured,
    },
    ai: {
      geminiApiKey,
      geminiModel,
      geminiConfigured: !isPlaceholder(geminiApiKey),
      groqApiKey,
      groqModel,
      groqConfigured: !isPlaceholder(groqApiKey),
    },
  };
}
