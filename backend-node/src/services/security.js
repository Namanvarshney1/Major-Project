import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { getCollection } from '../db/mongodb.js';

/**
 * Hashes password using modern Argon2id with parameters identical to Python's argon2-cffi.
 * Memory: 64MiB in prod (calibrated to 4MiB in test to avoid Windows memory pressure),
 * Time: 2, Parallelism: 1, Type: Argon2id.
 */
export async function hashPassword(plainPassword) {
  const isTest = config.environment === 'test' || process.env.NODE_ENV === 'test';
  return await argon2.hash(plainPassword, {
    type: argon2.argon2id,
    memoryCost: isTest ? 4096 : 65536,
    timeCost: 2,
    parallelism: 1,
    hashLength: 32,
  });
}

/**
 * Verifies plain password against an Argon2id hash.
 */
export async function verifyPassword(plainPassword, hashedPassword) {
  if (!plainPassword || !hashedPassword) return false;
  try {
    return await argon2.verify(hashedPassword, plainPassword);
  } catch {
    return false;
  }
}

/**
 * Creates a signed JWT access token with a unique jti for persistent revocation support.
 */
export function createAccessToken(payload, customExpires) {
  const tokenPayload = {
    ...payload,
    jti: payload.jti || randomUUID(),
    iat: Math.floor(Date.now() / 1000),
  };
  return jwt.sign(tokenPayload, config.jwtSecret, {
    expiresIn: customExpires || config.jwtExpiresIn,
    algorithm: 'HS256',
  });
}

/**
 * Verifies and decodes a JWT access token, returning detailed validity status.
 */
export function verifyAccessTokenDetailed(token) {
  if (!token || typeof token !== 'string') {
    return { valid: false, reason: 'invalid', payload: null };
  }
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    return { valid: true, reason: null, payload };
  } catch (err) {
    if (err && err.name === 'TokenExpiredError') {
      return { valid: false, reason: 'expired', payload: null };
    }
    return { valid: false, reason: 'invalid', payload: null };
  }
}

/**
 * Verifies and decodes a JWT access token.
 */
export function verifyAccessToken(token) {
  const result = verifyAccessTokenDetailed(token);
  return result.valid ? result.payload : null;
}

/**
 * Persists a revoked JWT identifier in MongoDB (TTL-indexed by expires_at).
 */
export async function revokeToken({ jti, userId, expiresAt }) {
  if (!jti) return false;
  const revokedColl = getCollection('revoked_tokens');
  const now = new Date();
  const expDate = expiresAt instanceof Date && !Number.isNaN(expiresAt.getTime())
    ? expiresAt
    : new Date(Date.now() + 24 * 60 * 60 * 1000);

  await revokedColl.updateOne(
    { jti },
    {
      $set: {
        jti,
        user_id: userId,
        expires_at: expDate,
        revoked_at: now,
      },
    },
    { upsert: true }
  );
  return true;
}

/**
 * Checks whether a JWT jti has been persistently revoked.
 */
export async function isTokenRevoked(jti) {
  if (!jti) return false;
  const revokedColl = getCollection('revoked_tokens');
  const record = await revokedColl.findOne({ jti });
  return Boolean(record);
}
