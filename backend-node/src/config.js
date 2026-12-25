
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Environment file locations
const nodeEnv = path.resolve(__dirname, '../.env.node');
const rootEnv = path.resolve(__dirname, '../../.env');
const backendEnv = path.resolve(__dirname, '../../backend/.env');
const localEnv = path.resolve(__dirname, '../.env');

// Load Node-specific configuration first.
// override: true ensures Node-specific values take priority.
if (fs.existsSync(nodeEnv)) {
  dotenv.config({ path: nodeEnv, override: true });
} else if (fs.existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv });
} else if (fs.existsSync(backendEnv)) {
  dotenv.config({ path: backendEnv });
} else if (fs.existsSync(localEnv)) {
  dotenv.config({ path: localEnv });
} else {
  dotenv.config();
}

const INSECURE_DEFAULT_SECRETS = new Set([
  'preppulse-super-secure-production-jwt-secret-key-32chars-min!',
  'change_this_to_a_random_secure_hex_key_for_production',
  'preppulse-internal-ai-service-secret-token-key-32chars',
  'preppulse-internal-secret-change-in-prod',
  'secret',
  'changeme',
]);

export const config = {
  port: parseInt(process.env.PORT || '8000', 10),

  environment: process.env.ENVIRONMENT || 'development',

  jwtSecret:
    process.env.JWT_SECRET_KEY ||
    process.env.JWT_SECRET ||
    'preppulse-super-secure-production-jwt-secret-key-32chars-min!',

  jwtExpiresIn: process.env.ACCESS_TOKEN_EXPIRE_MINUTES
    ? `${process.env.ACCESS_TOKEN_EXPIRE_MINUTES}m`
    : '120m',

  mongodbUri: process.env.MONGODB_URI || 'mongodb://localhost:27017',

  mongodbDatabase: process.env.MONGODB_DATABASE || 'preppulse_db',

  allowMockDb: process.env.ALLOW_MOCK_DB === 'true',

  pythonAiServiceUrl:
    process.env.PYTHON_AI_SERVICE_URL ||
    `http://127.0.0.1:${process.env.AI_SERVICE_PORT || process.env.PYTHON_PORT || '8001'
    }`,

  internalServiceSecret:
    process.env.INTERNAL_SERVICE_SECRET ||
    process.env.AI_SERVICE_SECRET ||
    'preppulse-internal-ai-service-secret-token-key-32chars',

  corsOrigins: (
    process.env.FRONTEND_ORIGINS ||
    process.env.BACKEND_CORS_ORIGINS ||
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  rateLimitPerMinute: Math.max(
    1,
    parseInt(process.env.RATE_LIMIT_PER_MINUTE || '60', 10) || 60
  ),

  groqApiKey: process.env.GROQ_API_KEY || '',

  groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
};

/**
 * Validates required environment settings when running in production.
 * Rejects missing, short, or known insecure default secrets.
 */
export function validateProductionConfig(cfg = config) {
  if (cfg.environment !== 'production') return;

  if (
    !cfg.jwtSecret ||
    cfg.jwtSecret.length < 32 ||
    INSECURE_DEFAULT_SECRETS.has(cfg.jwtSecret)
  ) {
    throw new Error(
      'Production configuration error: JWT_SECRET_KEY must be a secure secret of at least 32 characters and cannot use default values.'
    );
  }

  if (
    !cfg.internalServiceSecret ||
    cfg.internalServiceSecret.length < 32 ||
    INSECURE_DEFAULT_SECRETS.has(cfg.internalServiceSecret)
  ) {
    throw new Error(
      'Production configuration error: INTERNAL_SERVICE_SECRET must be a secure secret of at least 32 characters and cannot use default values.'
    );
  }

  if (!cfg.mongodbUri) {
    throw new Error(
      'Production configuration error: MONGODB_URI must be configured.'
    );
  }

  if (cfg.allowMockDb) {
    throw new Error(
      'Production configuration error: ALLOW_MOCK_DB cannot be enabled in production.'
    );
  }

  if (!Array.isArray(cfg.corsOrigins) || cfg.corsOrigins.length === 0) {
    throw new Error(
      'Production configuration error: FRONTEND_ORIGINS must include at least one allowed origin.'
    );
  }
}
