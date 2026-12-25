import { verifyAccessTokenDetailed, isTokenRevoked } from '../services/security.js';
import { getCollection } from '../db/mongodb.js';
import { ObjectId } from 'mongodb';

export async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') {
    return res.status(401).json({ detail: 'Not authenticated. Bearer token missing.' });
  }

  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
    return res.status(401).json({ detail: 'Malformed Authorization header. Expected Bearer token.' });
  }

  const token = parts[1];
  const verification = verifyAccessTokenDetailed(token);
  if (!verification.valid) {
    const detail = verification.reason === 'expired'
      ? 'Access token has expired. Please sign in again.'
      : 'Invalid authentication token.';
    return res.status(401).json({ detail });
  }

  const payload = verification.payload;
  if (!payload || !payload.sub || !ObjectId.isValid(String(payload.sub))) {
    return res.status(401).json({ detail: 'Invalid authentication token payload.' });
  }

  try {
    if (payload.jti && await isTokenRevoked(payload.jti)) {
      return res.status(401).json({ detail: 'Session has been logged out. Please sign in again.' });
    }

    const usersColl = getCollection('users');
    const user = await usersColl.findOne({ _id: new ObjectId(String(payload.sub)) });

    if (!user) {
      return res.status(401).json({ detail: 'User session invalid or candidate account not found.' });
    }

    req.user = {
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      profile: user.profile || {},
      preferences: user.preferences || {},
      created_at: user.created_at,
      updated_at: user.updated_at,
    };
    req.auth = {
      jti: payload.jti || null,
      exp: payload.exp || null,
    };
    next();
  } catch (err) {
    next(err);
  }
}

