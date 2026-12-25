import { Router } from 'express';
import { z } from 'zod';
import { getCollection, getMongoClient, isRealDbConnected } from '../db/mongodb.js';
import { hashPassword, verifyPassword, createAccessToken, revokeToken } from '../services/security.js';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { asyncHandler, AppError } from '../utils/asyncHandler.js';
import { config } from '../config.js';
import { ObjectId } from 'mongodb';

const router = Router();
const registerRateLimiter = createRateLimiter({
  keyPrefix: 'auth-register',
  max: () => config.rateLimitPerMinute,
});
const loginRateLimiter = createRateLimiter({
  keyPrefix: 'auth-login',
  max: () => config.rateLimitPerMinute,
});

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(100, 'Name must be at most 100 characters.'),
  email: z.string().trim().email('Please provide a valid email address.').max(254).transform((val) => val.toLowerCase()),
  password: z.string()
    .min(6, 'Password must be at least 6 characters.')
    .max(128, 'Password must be at most 128 characters.')
    .refine((val) => val.trim().length >= 6, 'Password cannot consist only of whitespace.'),
  profile: z.object({
    target_role: z.string().trim().min(2).max(120).optional(),
    target_level: z.string().trim().min(1).max(60).optional(),
    experience_years: z.number().min(0).max(50).optional(),
    primary_language: z.string().trim().min(1).max(60).optional(),
  }).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Please provide a valid email address.').transform((val) => val.toLowerCase()),
  password: z.string().min(1, 'Password is required.'),
});

const TARGET_LEVELS = ['Junior', 'Mid', 'Senior', 'Staff'];
const THEME_OPTIONS = ['light', 'ivory', 'dark'];

const profileUpdateSchema = z.object({
  target_role: z.string().trim().min(2, 'Target role must be at least 2 characters.').max(120, 'Target role must be at most 120 characters.').optional(),
  target_level: z.enum(TARGET_LEVELS, {
    errorMap: () => ({ message: 'Target level must be one of: Junior, Mid, Senior, Staff.' }),
  }).optional(),
  experience_years: z.number({ invalid_type_error: 'Experience years must be a number.' })
    .finite('Experience years must be a valid number.')
    .min(0, 'Experience years must be between 0 and 50.')
    .max(50, 'Experience years must be between 0 and 50.')
    .optional(),
  primary_language: z.string().trim().min(1, 'Primary language cannot be empty.').max(60, 'Primary language must be at most 60 characters.').optional(),
}).strict();

const preferencesUpdateSchema = z.object({
  theme: z.enum(THEME_OPTIONS, {
    errorMap: () => ({ message: 'Theme must be one of: light, ivory, dark.' }),
  }).optional(),
  timed_mode_default: z.boolean().optional(),
  sound_enabled: z.boolean().optional(),
}).strict();

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(100, 'Name must be at most 100 characters.').optional(),
  profile: profileUpdateSchema.optional(),
  preferences: preferencesUpdateSchema.optional(),
}).strict().refine(
  (data) =>
    data.name !== undefined ||
    (data.profile !== undefined && Object.keys(data.profile).length > 0) ||
    (data.preferences !== undefined && Object.keys(data.preferences).length > 0),
  { message: 'At least one profile or preference field must be provided.' }
);

const deleteAccountSchema = z.object({
  confirmation: z.literal('DELETE', {
    errorMap: () => ({ message: 'Confirmation must be the exact string DELETE.' }),
  }),
  password: z.string().min(1, 'Current password is required to delete your account.'),
}).strict();

const USER_OWNED_COLLECTIONS = [
  'interviews',
  'questions',
  'answers',
  'evaluations',
  'achievements',
  'xp_transactions',
  'practice_activity',
];

function formatUserResponse(userDoc, userIdOverride = null) {
  return {
    id: userIdOverride || userDoc._id.toString(),
    name: userDoc.name,
    email: userDoc.email,
    profile: userDoc.profile || {},
    preferences: userDoc.preferences || {},
    created_at: userDoc.created_at,
    updated_at: userDoc.updated_at,
  };
}

router.post('/register', registerRateLimiter, asyncHandler(async (req, res) => {
  const parseRes = registerSchema.safeParse(req.body);
  if (!parseRes.success) {
    return res.status(422).json({ detail: parseRes.error.errors });
  }

  const { name, email, password, profile } = parseRes.data;
  const usersColl = getCollection('users');

  const existing = await usersColl.findOne({ email });
  if (existing) {
    return res.status(400).json({ detail: 'A user with this email address already exists.' });
  }

  const pwdHash = await hashPassword(password);
  const now = new Date();
  const userDoc = {
    name,
    email,
    password_hash: pwdHash,
    profile: {
      target_role: profile?.target_role || 'Senior Backend Engineer (Java & Distributed Systems)',
      target_level: profile?.target_level || 'Senior',
      experience_years: profile?.experience_years ?? 4,
      primary_language: profile?.primary_language || 'Java',
    },
    preferences: {
      theme: 'light',
      timed_mode_default: true,
      sound_enabled: true,
    },
    created_at: now,
    updated_at: now,
  };

  let insertRes;
  try {
    insertRes = await usersColl.insertOne(userDoc);
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(400).json({ detail: 'A user with this email address already exists.' });
    }
    throw err;
  }

  const userId = insertRes.insertedId.toString();
  const token = createAccessToken({ sub: userId, email });

  res.status(201).json({
    access_token: token,
    token_type: 'bearer',
    user: formatUserResponse(userDoc, userId),
  });
}));

router.post('/login', loginRateLimiter, asyncHandler(async (req, res) => {
  const parseRes = loginSchema.safeParse(req.body);
  if (!parseRes.success) {
    return res.status(422).json({ detail: parseRes.error.errors });
  }

  const { email, password } = parseRes.data;
  const usersColl = getCollection('users');
  const user = await usersColl.findOne({ email });

  if (!user || !(await verifyPassword(password, user.password_hash))) {
    return res.status(401).json({ detail: 'Invalid email or password.' });
  }

  const userId = user._id.toString();
  const token = createAccessToken({ sub: userId, email: user.email });

  res.json({
    access_token: token,
    token_type: 'bearer',
    user: formatUserResponse(user, userId),
  });
}));

router.post('/logout', requireAuth, asyncHandler(async (req, res) => {
  if (req.auth?.jti) {
    const expiresAt = req.auth.exp ? new Date(req.auth.exp * 1000) : null;
    await revokeToken({
      jti: req.auth.jti,
      userId: req.user.id,
      expiresAt,
    });
  }
  res.json({ success: true, message: 'Logged out successfully.' });
}));

router.get('/me', requireAuth, (req, res) => {
  res.json(req.user);
});

const handleUpdateProfile = asyncHandler(async (req, res) => {
  const parseRes = updateProfileSchema.safeParse(req.body);
  if (!parseRes.success) {
    return res.status(422).json({ detail: parseRes.error.errors });
  }

  const updateData = parseRes.data;
  const usersColl = getCollection('users');
  const userQuery = { _id: new ObjectId(req.user.id) };

  const setObj = { updated_at: new Date() };
  if (updateData.name !== undefined) {
    setObj.name = updateData.name;
  }
  if (updateData.profile) {
    for (const [k, v] of Object.entries(updateData.profile)) {
      if (v !== undefined) {
        setObj[`profile.${k}`] = v;
      }
    }
  }
  if (updateData.preferences) {
    for (const [k, v] of Object.entries(updateData.preferences)) {
      if (v !== undefined) {
        setObj[`preferences.${k}`] = v;
      }
    }
  }

  await usersColl.updateOne(userQuery, { $set: setObj });
  const updatedUser = await usersColl.findOne(userQuery);
  if (!updatedUser) {
    return res.status(404).json({ detail: 'Candidate account not found.' });
  }

  res.json(formatUserResponse(updatedUser));
});

router.put('/me', requireAuth, handleUpdateProfile);
router.patch('/me', requireAuth, handleUpdateProfile);

router.delete('/me', requireAuth, asyncHandler(async (req, res) => {
  const parseRes = deleteAccountSchema.safeParse(req.body || {});
  if (!parseRes.success) {
    return res.status(422).json({ detail: parseRes.error.errors });
  }

  const userId = req.user.id;
  const userQuery = { _id: new ObjectId(userId) };
  const usersColl = getCollection('users');
  const userDoc = await usersColl.findOne(userQuery);

  if (!userDoc) {
    return res.status(404).json({ detail: 'Candidate account not found.' });
  }

  const passwordValid = await verifyPassword(parseRes.data.password, userDoc.password_hash);
  if (!passwordValid) {
    return res.status(403).json({ detail: 'Incorrect password. Account deletion aborted.' });
  }

  const deletedCounts = {};
  const executeCascadeDeletion = async (session = null) => {
    const opts = session ? { session } : undefined;
    for (const collName of USER_OWNED_COLLECTIONS) {
      const coll = getCollection(collName);
      const delRes = opts
        ? await coll.deleteMany({ user_id: userId }, opts)
        : await coll.deleteMany({ user_id: userId });
      deletedCounts[collName] = delRes?.deletedCount ?? 0;
    }

    const revokedColl = getCollection('revoked_tokens');
    if (opts) {
      await revokedColl.deleteMany({ user_id: userId }, opts);
    } else {
      await revokedColl.deleteMany({ user_id: userId });
    }

    const userDelRes = opts
      ? await usersColl.deleteOne(userQuery, opts)
      : await usersColl.deleteOne(userQuery);
    if (!userDelRes || userDelRes.deletedCount !== 1) {
      throw new AppError(500, 'Failed to delete user record.');
    }
  };

  if (isRealDbConnected() && getMongoClient()) {
    const mongoClient = getMongoClient();
    const session = mongoClient.startSession();
    try {
      await session.withTransaction(async () => {
        await executeCascadeDeletion(session);
      });
    } catch (txErr) {
      const msg = String(txErr?.message || '');
      const isUnsupportedTx =
        txErr?.code === 20 ||
        msg.includes('Transaction numbers are only allowed on a replica set') ||
        msg.includes('sessions are not supported');
      if (!isUnsupportedTx) {
        throw txErr;
      }
      console.warn('[AccountDeletion] MongoDB transactions unsupported on current deployment; using scoped sequential deletion fallback.');
      await executeCascadeDeletion(null);
    } finally {
      await session.endSession();
    }
  } else {
    await executeCascadeDeletion(null);
  }

  // Verify no associated user-owned records remain
  for (const collName of USER_OWNED_COLLECTIONS) {
    const remaining = await getCollection(collName).countDocuments({ user_id: userId });
    if (remaining > 0) {
      throw new AppError(500, `Account deletion incomplete: remaining records detected in ${collName}.`);
    }
  }
  const stillExists = await usersColl.findOne(userQuery);
  if (stillExists) {
    throw new AppError(500, 'Account deletion incomplete: user record still exists.');
  }

  // Explicitly revoke current active JWT
  if (req.auth?.jti) {
    const expiresAt = req.auth.exp ? new Date(req.auth.exp * 1000) : null;
    await revokeToken({ jti: req.auth.jti, userId, expiresAt });
  }

  res.json({
    success: true,
    message: 'Account and all associated records permanently deleted.',
    deleted_counts: deletedCounts,
  });
}));

export default router;

