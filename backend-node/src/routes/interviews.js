import { Router } from 'express';
import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { getCollection } from '../db/mongodb.js';
import { requireAuth } from '../middleware/auth.js';
import { aiServiceClient } from '../services/aiService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  formatZodError,
  parseRoundType,
  parseDifficulty,
  sanitizeTopics,
  computeTimerState,
  markInterviewExpiredIfNeeded,
  formatSessionQuestion,
  computeQuestionCounts,
  withKeyLock,
  getCachedCreatedInterview,
  setCachedCreatedInterview,
} from '../utils/interviewHelpers.js';

const router = Router();

const interviewCreateSchema = z.object({
  job_role: z.string().trim().min(2, 'Target job role is required.').max(120).default('Software Engineer'),
  round_type: z.string().optional(),
  interview_type: z.string().optional(),
  difficulty: z.string().default('senior'),
  selected_topics: z.array(z.string()).default([]),
  total_questions: z.number().int('Question count must be an integer.').min(1, 'Select at least 1 question.').max(10, 'Maximum 10 questions allowed.').default(5),
  timed_mode: z.boolean().default(true),
  time_limit_mins: z.number().finite().min(1, 'Time limit must be at least 1 minute.').max(120, 'Time limit cannot exceed 120 minutes.').default(10),
  idempotency_key: z.string().trim().min(1).max(128).optional(),
});

const saveDraftSchema = z.object({
  answer_text: z.string().max(20000, 'Answer draft is too long (max 20,000 characters).').default(''),
  time_spent_seconds: z.number().finite().min(0).max(86400).optional(),
  update_index: z.boolean().optional(),
});

const skipQuestionSchema = z.object({
  question_id: z.string().trim().optional(),
}).optional();

async function buildFormattedSessionResponse(interview, userId, now = new Date()) {
  const interviewId = interview._id.toString();
  const questionsColl = getCollection('questions');
  const answersColl = getCollection('answers');
  const evaluationsColl = getCollection('evaluations');

  const [questions, answers, evals] = await Promise.all([
    questionsColl.find({ interview_id: interviewId }).sort({ order: 1 }).toArray(),
    answersColl.find({ interview_id: interviewId, user_id: userId }).toArray(),
    evaluationsColl.find({ interview_id: interviewId, user_id: userId }).toArray(),
  ]);

  const answerMap = new Map(answers.map((a) => [a.question_id, a]));
  const evalMap = new Map(evals.map((e) => [e.question_id, e]));
  const skippedSet = new Set(Array.isArray(interview.skipped_question_ids) ? interview.skipped_question_ids : []);

  const formattedQuestions = questions.map((q) => {
    const qId = q._id.toString();
    return formatSessionQuestion(
      q,
      interviewId,
      interview.total_questions || questions.length,
      answerMap.get(qId),
      evalMap.get(qId),
      skippedSet
    );
  });

  const counts = computeQuestionCounts(formattedQuestions);
  const timer = computeTimerState(interview, now);
  const currentIdx = Math.min(
    Math.max(0, interview.current_question_index || 0),
    Math.max(0, formattedQuestions.length - 1)
  );
  const currentQ = formattedQuestions[currentIdx] || null;

  return {
    id: interviewId,
    user_id: interview.user_id,
    job_role: interview.job_role,
    round_type: interview.round_type || interview.interview_type || 'technical',
    interview_type: interview.interview_type || interview.round_type || 'technical',
    difficulty: interview.difficulty,
    selected_topics: interview.selected_topics || [],
    total_questions: interview.total_questions || formattedQuestions.length,
    current_question_index: currentIdx,
    status: interview.status,
    evaluation_status: interview.evaluation_status || (interview.report ? 'completed' : 'not_started'),
    last_evaluation_error: interview.last_evaluation_error || null,
    question_source: interview.question_source || 'offline_fallback',
    ended_reason: interview.ended_reason || null,
    final_score: interview.final_score ?? null,
    timed_mode: Boolean(interview.timed_mode),
    time_limit_mins: interview.time_limit_mins || 10,
    started_at: timer.started_at,
    expires_at: timer.expires_at,
    remaining_seconds: timer.remaining_seconds,
    elapsed_seconds: timer.elapsed_seconds,
    duration_seconds: timer.duration_seconds,
    is_expired: timer.is_expired,
    server_time: now,
    created_at: interview.created_at,
    updated_at: interview.updated_at || interview.created_at,
    completed_at: interview.completed_at || null,
    skipped_question_ids: Array.from(skippedSet),
    answered_count: counts.answered_count,
    draft_count: counts.draft_count,
    skipped_count: counts.skipped_count,
    unanswered_count: counts.unanswered_count,
    evaluated_count: counts.evaluated_count,
    current_question: currentQ,
    questions: formattedQuestions,
  };
}

router.post('/', requireAuth, asyncHandler(async (req, res) => {
  const parseRes = interviewCreateSchema.safeParse(req.body);
  if (!parseRes.success) {
    return res.status(422).json({ detail: formatZodError(parseRes.error) });
  }

  const data = parseRes.data;
  const round_type = parseRoundType(data.round_type, data.interview_type);
  if (!round_type) {
    return res.status(422).json({ detail: 'Invalid interview round type. Expected one of: technical, hr, pi, managerial.' });
  }

  const difficulty = parseDifficulty(data.difficulty);
  if (!difficulty) {
    return res.status(422).json({ detail: 'Invalid difficulty level. Expected one of: junior, mid, senior, staff.' });
  }

  const selected_topics = sanitizeTopics(data.selected_topics, round_type);
  const idempotencyKey = (req.headers['idempotency-key'] || data.idempotency_key || '').toString().trim();
  const lockKey = idempotencyKey
    ? `create:${req.user.id}:${idempotencyKey}`
    : `create:${req.user.id}:${Date.now()}:${Math.random()}`;

  const result = await withKeyLock(lockKey, async () => {
    const interviewsColl = getCollection('interviews');

    if (idempotencyKey) {
      const cachedId = getCachedCreatedInterview(`${req.user.id}:${idempotencyKey}`);
      if (cachedId && ObjectId.isValid(cachedId)) {
        const existing = await interviewsColl.findOne({ _id: new ObjectId(cachedId), user_id: req.user.id });
        if (existing) {
          return {
            statusCode: 200,
            payload: await buildFormattedSessionResponse(existing, req.user.id),
          };
        }
      }
      const existingByKey = await interviewsColl.findOne({
        user_id: req.user.id,
        idempotency_key: idempotencyKey,
      });
      if (existingByKey) {
        return {
          statusCode: 200,
          payload: await buildFormattedSessionResponse(existingByKey, req.user.id),
        };
      }
    }

    // Generate and validate questions BEFORE inserting the interview session
    const generatedQuestions = await aiServiceClient.generateQuestions({
      job_role: data.job_role,
      round_type,
      difficulty,
      topics: selected_topics,
      total_questions: data.total_questions,
    });

    if (!Array.isArray(generatedQuestions) || generatedQuestions.length !== data.total_questions) {
      return {
        statusCode: 503,
        payload: { detail: 'Unable to generate the requested number of interview questions. Please try again.' },
      };
    }

    const questionSource = generatedQuestions.every((q) => q.source === 'ai_service')
      ? 'ai_service'
      : 'offline_fallback';

    const now = new Date();
    const expiresAt = data.timed_mode
      ? new Date(now.getTime() + data.time_limit_mins * 60 * 1000)
      : null;

    const interviewDoc = {
      user_id: req.user.id,
      job_role: data.job_role,
      round_type,
      interview_type: round_type,
      difficulty,
      selected_topics,
      total_questions: data.total_questions,
      current_question_index: 0,
      status: 'in_progress',
      evaluation_status: 'not_started',
      last_evaluation_error: null,
      question_source: questionSource,
      timed_mode: data.timed_mode,
      time_limit_mins: data.time_limit_mins,
      started_at: now,
      expires_at: expiresAt,
      completed_at: null,
      ended_reason: null,
      skipped_question_ids: [],
      xp_awarded_for_completion: false,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
      created_at: now,
      updated_at: now,
    };

    let insertRes;
    try {
      insertRes = await interviewsColl.insertOne(interviewDoc);
    } catch (insertErr) {
      if (insertErr?.code === 11000 && idempotencyKey) {
        const existing = await interviewsColl.findOne({ user_id: req.user.id, idempotency_key: idempotencyKey });
        if (existing) {
          return {
            statusCode: 200,
            payload: await buildFormattedSessionResponse(existing, req.user.id),
          };
        }
      }
      throw insertErr;
    }
    const interviewId = insertRes.insertedId.toString();

    const questionsColl = getCollection('questions');
    try {
      for (const q of generatedQuestions) {
        const qDoc = {
          user_id: req.user.id,
          interview_id: interviewId,
          question_text: q.question_text,
          topic: q.topic,
          difficulty: q.difficulty || difficulty,
          expected_concepts: q.expected_concepts || ['Core Principles'],
          evaluation_rubric: q.evaluation_rubric || 'Standard evaluation rubric',
          reference_answer: q.reference_answer || '',
          source: q.source || questionSource,
          order: q.order,
          created_at: now,
        };
        await questionsColl.insertOne(qDoc);
      }
    } catch (persistErr) {
      // Roll back orphaned interview session and partial questions on persistence failure
      await questionsColl.deleteMany({ interview_id: interviewId });
      await interviewsColl.deleteOne({ _id: insertRes.insertedId });
      throw persistErr;
    }

    if (idempotencyKey) {
      setCachedCreatedInterview(`${req.user.id}:${idempotencyKey}`, interviewId);
    }

    const storedInterview = { ...interviewDoc, _id: insertRes.insertedId };
    return {
      statusCode: 201,
      payload: await buildFormattedSessionResponse(storedInterview, req.user.id, now),
    };
  });

  res.status(result.statusCode).json(result.payload);
}));

router.get('/active', requireAuth, asyncHandler(async (req, res) => {
  const interviewsColl = getCollection('interviews');
  const sessions = await interviewsColl
    .find({ user_id: req.user.id, status: 'in_progress' })
    .toArray();

  const now = new Date();
  let activeSession = null;
  for (const s of sessions) {
    const { interview: checked, expired } = await markInterviewExpiredIfNeeded(interviewsColl, s, now);
    if (!expired && checked.status === 'in_progress') {
      activeSession = checked;
      break;
    }
  }

  if (!activeSession) {
    return res.json(null);
  }

  res.json(await buildFormattedSessionResponse(activeSession, req.user.id, now));
}));

router.get('/:interview_id', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  if (!ObjectId.isValid(interview_id)) {
    return res.status(400).json({ detail: 'Invalid interview identifier.' });
  }
  const interviewsColl = getCollection('interviews');
  const found = await interviewsColl.findOne({ _id: new ObjectId(interview_id) });
  if (!found) {
    return res.status(404).json({ detail: 'Interview session not found.' });
  }
  if (found.user_id !== req.user.id) {
    return res.status(403).json({ detail: 'You do not have access to this interview session' });
  }

  const now = new Date();
  const { interview } = await markInterviewExpiredIfNeeded(interviewsColl, found, now);
  res.json(await buildFormattedSessionResponse(interview, req.user.id, now));
}));

router.post('/:interview_id/questions/:question_id/save', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  const question_id = String(req.params.question_id);
  if (!ObjectId.isValid(interview_id) || !ObjectId.isValid(question_id)) {
    return res.status(400).json({ detail: 'Invalid interview or question identifier.' });
  }

  const parseRes = saveDraftSchema.safeParse(req.body || {});
  if (!parseRes.success) {
    return res.status(422).json({ detail: formatZodError(parseRes.error) });
  }

  const { answer_text, time_spent_seconds, update_index } = parseRes.data;
  const interviewsColl = getCollection('interviews');
  const interviewQuery = { _id: new ObjectId(interview_id) };

  const found = await interviewsColl.findOne(interviewQuery);
  if (!found) {
    return res.status(404).json({ detail: 'Interview not found' });
  }
  if (found.user_id !== req.user.id) {
    return res.status(403).json({ detail: 'You do not own this interview' });
  }

  const now = new Date();
  const { interview, expired } = await markInterviewExpiredIfNeeded(interviewsColl, found, now);
  if (expired || interview.status === 'expired') {
    return res.status(409).json({
      detail: 'Interview time has expired. Drafts can no longer be modified.',
      interview_status: 'expired',
    });
  }
  if (interview.status !== 'in_progress') {
    return res.status(409).json({
      detail: 'This interview is already completed and cannot be modified.',
      interview_status: interview.status,
    });
  }

  const questionsColl = getCollection('questions');
  const question = await questionsColl.findOne({ _id: new ObjectId(question_id) });
  if (!question || question.interview_id !== interview_id) {
    return res.status(404).json({ detail: 'Question not found' });
  }

  const answersColl = getCollection('answers');
  const existingAnswer = await answersColl.findOne({
    interview_id,
    question_id,
    user_id: req.user.id,
  });

  // Prevent stale draft from overwriting a finalized submitted/evaluated answer
  if (existingAnswer && (existingAnswer.status === 'submitted' || existingAnswer.status === 'evaluated')) {
    return res.status(409).json({
      detail: 'This question has already been submitted and cannot be overwritten by a draft.',
      question_status: existingAnswer.status,
    });
  }

  const hasText = answer_text.trim().length > 0;
  // Preserve 'skipped' status when saving an empty draft so skipping isn't accidentally cleared
  let nextStatus = 'unanswered';
  if (existingAnswer?.status === 'skipped' && !hasText) {
    nextStatus = 'skipped';
  } else if (hasText) {
    nextStatus = 'draft';
  } else if (existingAnswer?.status === 'draft') {
    nextStatus = 'unanswered';
  }

  const updateSet = {
    draft_text: answer_text,
    answer_text,
    status: nextStatus,
    draft_updated_at: now,
    updated_at: now,
  };
  if (time_spent_seconds !== undefined) {
    updateSet.time_spent_seconds = time_spent_seconds;
  }

  await answersColl.updateOne(
    { interview_id, question_id, user_id: req.user.id },
    {
      $set: updateSet,
      $setOnInsert: {
        user_id: req.user.id,
        interview_id,
        question_id,
        created_at: now,
      },
    },
    { upsert: true }
  );

  // If user typed a substantive draft for a previously skipped question, remove it from skipped list
  const order = question.order || 1;
  const targetIdx = Math.max(0, order - 1);
  const interviewUpdates = { updated_at: now };
  if (update_index !== false) {
    interviewUpdates.current_question_index = targetIdx;
  }
  if (existingAnswer?.status === 'skipped' && hasText && Array.isArray(interview.skipped_question_ids)) {
    interviewUpdates.skipped_question_ids = interview.skipped_question_ids.filter((id) => id !== question_id);
  }
  await interviewsColl.updateOne(interviewQuery, { $set: interviewUpdates });

  res.json({
    status: 'saved',
    question_status: nextStatus,
    question_id,
    interview_id,
    order,
    saved_at: now,
  });
}));

router.post('/:interview_id/skip', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  if (!ObjectId.isValid(interview_id)) {
    return res.status(400).json({ detail: 'Invalid interview identifier.' });
  }

  const parseRes = skipQuestionSchema.safeParse(req.body);
  if (!parseRes.success) {
    return res.status(422).json({ detail: formatZodError(parseRes.error) });
  }

  const interviewsColl = getCollection('interviews');
  const interviewQuery = { _id: new ObjectId(interview_id) };

  const found = await interviewsColl.findOne(interviewQuery);
  if (!found) {
    return res.status(404).json({ detail: 'Interview not found' });
  }
  if (found.user_id !== req.user.id) {
    return res.status(403).json({ detail: 'Forbidden' });
  }

  const now = new Date();
  const { interview, expired } = await markInterviewExpiredIfNeeded(interviewsColl, found, now);
  if (expired || interview.status === 'expired') {
    return res.status(409).json({
      detail: 'Interview time has expired. Questions can no longer be skipped.',
      interview_status: 'expired',
    });
  }
  if (interview.status !== 'in_progress') {
    return res.status(409).json({
      detail: 'This interview is already completed and cannot be modified.',
      interview_status: interview.status,
    });
  }

  const questionsColl = getCollection('questions');
  const questions = await questionsColl.find({ interview_id }).sort({ order: 1 }).toArray();
  const totalQ = questions.length || interview.total_questions || 1;
  const currentIdx = Math.min(Math.max(0, interview.current_question_index || 0), Math.max(0, totalQ - 1));

  let targetQuestion = null;
  const requestedQId = parseRes.data?.question_id;
  if (requestedQId) {
    if (!ObjectId.isValid(requestedQId)) {
      return res.status(400).json({ detail: 'Invalid question identifier.' });
    }
    targetQuestion = questions.find((q) => q._id.toString() === requestedQId);
    if (!targetQuestion) {
      return res.status(404).json({ detail: 'Question not found in this interview session.' });
    }
  } else {
    targetQuestion = questions[currentIdx] || null;
  }

  const answersColl = getCollection('answers');
  let skippedQuestionId = null;
  let targetIdx = currentIdx;

  if (targetQuestion) {
    skippedQuestionId = targetQuestion._id.toString();
    targetIdx = Math.max(0, (targetQuestion.order || 1) - 1);

    const existingAnswer = await answersColl.findOne({
      interview_id,
      question_id: skippedQuestionId,
      user_id: req.user.id,
    });

    if (existingAnswer && (existingAnswer.status === 'submitted' || existingAnswer.status === 'evaluated')) {
      return res.status(409).json({
        detail: 'Cannot skip a question that has already been submitted.',
        question_status: existingAnswer.status,
      });
    }

    // Mark as skipped while preserving any existing draft text
    await answersColl.updateOne(
      { interview_id, question_id: skippedQuestionId, user_id: req.user.id },
      {
        $set: {
          status: 'skipped',
          skipped_at: now,
          updated_at: now,
        },
        $setOnInsert: {
          user_id: req.user.id,
          interview_id,
          question_id: skippedQuestionId,
          answer_text: '',
          draft_text: '',
          time_spent_seconds: 0,
          created_at: now,
        },
      },
      { upsert: true }
    );
  }

  const skippedSet = new Set(Array.isArray(interview.skipped_question_ids) ? interview.skipped_question_ids : []);
  if (skippedQuestionId) skippedSet.add(skippedQuestionId);

  const isLastQuestion = targetIdx >= totalQ - 1;
  const nextIdx = Math.min(targetIdx + 1, Math.max(0, totalQ - 1));

  await interviewsColl.updateOne(interviewQuery, {
    $set: {
      current_question_index: nextIdx,
      skipped_question_ids: Array.from(skippedSet),
      updated_at: now,
    },
  });

  const updated = {
    ...interview,
    current_question_index: nextIdx,
    skipped_question_ids: Array.from(skippedSet),
    updated_at: now,
  };

  const responsePayload = await buildFormattedSessionResponse(updated, req.user.id, now);
  res.json({
    ...responsePayload,
    skipped_question_id: skippedQuestionId,
    is_last_question: isLastQuestion,
  });
}));

router.post('/:interview_id/end', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  if (!ObjectId.isValid(interview_id)) {
    return res.status(400).json({ detail: 'Invalid interview identifier.' });
  }

  const result = await withKeyLock(`end:${interview_id}`, async () => {
    const interviewsColl = getCollection('interviews');
    const interviewQuery = { _id: new ObjectId(interview_id) };

    const interview = await interviewsColl.findOne(interviewQuery);
    if (!interview) {
      return { statusCode: 404, payload: { detail: 'Interview not found' } };
    }
    if (interview.user_id !== req.user.id) {
      return { statusCode: 403, payload: { detail: 'Forbidden' } };
    }

    // Idempotent: do not overwrite completed_at on repeated End Interview requests
    if (interview.status === 'completed') {
      return {
        statusCode: 200,
        payload: {
          ...(await buildFormattedSessionResponse(interview, req.user.id)),
          duplicate: true,
        },
      };
    }

    const now = new Date();
    const timer = computeTimerState(interview, now);
    const endedReason =
      interview.status === 'expired' || timer.is_expired || req.body?.reason === 'time_expired'
        ? 'time_expired'
        : 'manual';
    const nextEvalStatus = interview.report ? 'completed' : 'pending';

    await interviewsColl.updateOne(interviewQuery, {
      $set: {
        status: 'completed',
        completed_at: interview.completed_at || now,
        ended_reason: interview.ended_reason || endedReason,
        duration_seconds: interview.duration_seconds ?? timer.elapsed_seconds,
        evaluation_status: interview.evaluation_status === 'completed' ? 'completed' : nextEvalStatus,
        updated_at: now,
      },
    });

    const updated = {
      ...interview,
      status: 'completed',
      completed_at: interview.completed_at || now,
      ended_reason: interview.ended_reason || endedReason,
      duration_seconds: interview.duration_seconds ?? timer.elapsed_seconds,
      evaluation_status: interview.evaluation_status === 'completed' ? 'completed' : nextEvalStatus,
      updated_at: now,
    };

    return {
      statusCode: 200,
      payload: await buildFormattedSessionResponse(updated, req.user.id, now),
    };
  });

  res.status(result.statusCode).json(result.payload);
}));

export default router;
