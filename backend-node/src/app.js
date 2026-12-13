import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import { AppError } from './utils/asyncHandler.js';

// Route imports
import authRouter from './routes/auth.js';
import interviewsRouter from './routes/interviews.js';
import evaluationsRouter from './routes/evaluations.js';
import dashboardRouter from './routes/dashboard.js';
import coachRouter from './routes/coach.js';
import analyticsRouter from './routes/analytics.js';
import gamificationRouter from './routes/gamification.js';
import historyRouter from './routes/history.js';
import healthRouter from './routes/health.js';

export const app = express();

function isOriginAllowed(origin) {
  if (!origin) return true;
  if (config.corsOrigins.includes(origin)) return true;
  if (config.environment !== 'production') {
    if (origin.startsWith('http://localhost:') || origin === 'http://localhost' ||
        origin.startsWith('http://127.0.0.1:') || origin === 'http://127.0.0.1') {
      return true;
    }
  }
  return false;
}

// Strict CORS configuration
app.use(cors({
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(new AppError(403, 'Origin not allowed by CORS policy.'));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Internal-Secret'],
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Health routes
app.use('/', healthRouter);

// Version 1 REST API routers
const apiV1 = express.Router();
apiV1.use('/auth', authRouter);
apiV1.use('/interviews', interviewsRouter);
apiV1.use('/', evaluationsRouter);
apiV1.use('/dashboard', dashboardRouter);
apiV1.use('/coach', coachRouter);
apiV1.use('/analytics', analyticsRouter);
apiV1.use('/gamification', gamificationRouter);
apiV1.use('/history', historyRouter);

app.use('/api/v1', apiV1);

// Global 404 handler
app.use((req, res) => {
  res.status(404).json({ detail: `Route '${req.method} ${req.path}' not found.` });
});

// Centralized error handling middleware (sanitized for production)
export function centralErrorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  let status = err?.status || err?.statusCode || 500;
  let message = err?.message || 'Internal Server Error';

  if (err?.type === 'entity.parse.failed') {
    status = 400;
    message = 'Invalid JSON request payload.';
  } else if (err?.code === 11000) {
    status = 409;
    message = 'A record with these unique details already exists.';
  } else if (err?.name === 'BSONError' || err?.name === 'BSONTypeError') {
    status = 400;
    message = 'Invalid resource identifier.';
  }

  if (status >= 500) {
    console.error(`[Server Error] ${req.method} ${req.path}:`, err?.message || 'Unexpected error');
    return res.status(status).json({
      detail: config.environment === 'production'
        ? 'An internal server error occurred. Please try again later.'
        : 'Internal server error.',
    });
  }

  res.status(status).json({ detail: message });
}

app.use(centralErrorHandler);

export default app;

