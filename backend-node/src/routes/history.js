import { Router } from 'express';
import { getCollection } from '../db/mongodb.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const status = req.query.status;
  const difficulty = req.query.difficulty;
  const role = req.query.role;
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit || '20', 10)));
  const skip = Math.max(0, parseInt(req.query.skip || '0', 10));

  const interviewsColl = getCollection('interviews');
  const query = { user_id: userId };
  if (status) query.status = status;

  const rawItems = await interviewsColl
    .find(query)
    .sort({ created_at: -1 })
    .toArray();

  let filtered = rawItems.map(item => ({
    ...item,
    id: item._id.toString(),
    round_type: item.round_type || item.interview_type || 'technical',
    evaluation_status: item.evaluation_status || (item.report ? 'completed' : 'not_started'),
    answered_count: item.report?.answered_questions ?? null,
    skipped_count: item.report?.skipped_questions ?? (Array.isArray(item.skipped_question_ids) ? item.skipped_question_ids.length : 0),
    duration_seconds: item.duration_seconds ?? item.report?.duration_seconds ?? null,
  }));

  if (difficulty) {
    filtered = filtered.filter(i => (i.difficulty || '').toLowerCase() === String(difficulty).toLowerCase());
  }
  if (role) {
    const searchRole = String(role).toLowerCase();
    filtered = filtered.filter(i => (i.job_role || '').toLowerCase().includes(searchRole));
  }

  const total = filtered.length;
  const paged = filtered.slice(skip, skip + limit);

  res.json({
    total,
    items: paged,
    limit,
    skip,
  });
}));

export default router;

