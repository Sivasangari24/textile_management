import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createUserRouter } from './routes/userRoutes.js';
import { createProductionRouter } from './routes/productionRoutes.js';
import { createInspectionRouter } from './routes/inspectionRoutes.js';
import { createYarnInspectionRouter } from './routes/yarnInspectionRoutes.js';
import { createDashboardRouter } from './routes/dashboardRoutes.js';
import { createHistoryRouter, createReportRouter } from './routes/reportRoutes.js';
import { createNotificationRouter } from './routes/notificationRoutes.js';
import { createCloudinaryService } from './services/cloudinaryService.js';
import { createDefectAnalysisService } from './services/defectAnalysisService.js';

function normalizeOrigin(value) {
  return typeof value === 'string' ? value.trim().replace(/\/+$/, '') : '';
}

function matchesOriginPattern(origin, pattern) {
  if (!pattern.includes('*')) {
    return origin === pattern;
  }
  const match = pattern.match(/^(https?:)\/\/\*\.([a-z0-9.-]+)$/i);
  if (!match) return false;
  const [, proto, baseHost] = match;
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === proto.toLowerCase() &&
      parsed.hostname.toLowerCase().endsWith(`.${baseHost.toLowerCase()}`)
    );
  } catch {
    return false;
  }
}

export function isOriginAllowed(origin, config) {
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (config.clientOrigin.some((pattern) => matchesOriginPattern(normalized, pattern))) {
    return true;
  }
  if (!config.isProduction) {
    return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized);
  }
  return false;
}

/**
 * Create and configure the Express application instance.
 */
export function createApp({
  config,
  cloudinaryService = createCloudinaryService(config),
  defectAnalysisService = createDefectAnalysisService(config),
}) {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin(origin, callback) {
        if (isOriginAllowed(origin, config)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb' }));
  app.use(cookieParser());

  app.get('/api/health', (req, res) => {
    const readyStateMap = {
      0: 'disconnected',
      1: 'connected',
      2: 'connecting',
      3: 'disconnecting',
    };
    res.status(200).json({
      status: 'ok',
      service: 'textile-quality-inspection-api',
      database: readyStateMap[mongoose.connection.readyState] || 'unknown',
      cloudinaryConfigured: Boolean(cloudinaryService.isConfigured()),
      aiConfigured: {
        gemini: Boolean(defectAnalysisService.isGeminiConfigured()),
        groq: Boolean(defectAnalysisService.isGroqConfigured()),
      },
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', createAuthRouter({ config }));
  app.use('/api/users', createUserRouter({ config }));
  app.use('/api/batches', createProductionRouter({ config }));
  app.use(
    '/api/inspections',
    createInspectionRouter({ config, cloudinaryService, defectAnalysisService })
  );
  app.use(
    '/api/yarn-inspections',
    createYarnInspectionRouter({ config, cloudinaryService, defectAnalysisService })
  );
  app.use('/api/dashboard', createDashboardRouter({ config }));
  app.use('/api/notifications', createNotificationRouter({ config }));
  app.use('/api/history', createHistoryRouter({ config }));
  app.use('/api/reports', createReportRouter({ config }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
