/**
 * Shared helpers for PrepPulse Part 2 Mock Interview System.
 * Keeps validation, timer computation, concurrency locking, and state mapping consistent across routes.
 */

export const VALID_ROUNDS = ['technical', 'hr', 'pi', 'managerial'];
export const VALID_DIFFICULTIES = ['junior', 'mid', 'senior', 'staff'];

export const DEFAULT_TOPICS_BY_ROUND = {
  technical: ['Data Structures and Algorithms', 'System Design and Architecture', 'Databases and SQL'],
  hr: ['Self-Introduction', 'Teamwork', 'Conflict Resolution'],
  pi: ['Resume-Based Questions', 'Academic Projects', 'Career Motivation'],
  managerial: ['Leadership', 'Decision-Making', 'Prioritization'],
};

/**
 * Formats Zod v4 (.issues) or Zod v3 (.errors) validation errors safely.
 */
export function formatZodError(error) {
  if (!error) return [{ message: 'Invalid request payload.' }];
  const list = error.issues || error.errors || [];
  if (list.length === 0) {
    return [{ message: error.message || 'Invalid request payload.' }];
  }
  return list.map((issue) => ({
    field: Array.isArray(issue.path) ? issue.path.join('.') : '',
    message: issue.message || 'Invalid value.',
  }));
}

/**
 * Validates and normalizes interview round string. Returns null if invalid.
 */
export function parseRoundType(round, type) {
  const raw = round ?? type;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return 'technical';
  }
  const val = String(raw).trim().toLowerCase();
  if (VALID_ROUNDS.includes(val)) return val;
  if (val === 'personal' || val === 'personal interview') return 'pi';
  return null;
}

/**
 * Validates and normalizes difficulty level. Returns null if invalid.
 */
export function parseDifficulty(difficulty) {
  if (difficulty === undefined || difficulty === null || String(difficulty).trim() === '') {
    return 'senior';
  }
  const val = String(difficulty).trim().toLowerCase();
  if (VALID_DIFFICULTIES.includes(val)) return val;
  return null;
}

/**
 * Trims, filters empty values, and deduplicates selected topics while keeping order.
 */
export function sanitizeTopics(topics, roundType = 'technical') {
  const arr = Array.isArray(topics) ? topics : [];
  const seen = new Set();
  const cleaned = [];
  for (const t of arr) {
    if (typeof t !== 'string') continue;
    const trimmed = t.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      cleaned.push(trimmed.slice(0, 120));
    }
  }
  if (cleaned.length > 0) return cleaned.slice(0, 20);
  return [...(DEFAULT_TOPICS_BY_ROUND[roundType] || DEFAULT_TOPICS_BY_ROUND.technical)];
}

/**
 * Clamps and validates a numeric score to [0, 100], returning null if invalid/non-finite.
 */
export function validateScore(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, Math.round(num * 100) / 100));
}

/**
 * Computes authoritative server-side timer telemetry for an interview document.
 */
export function computeTimerState(interview, now = new Date()) {
  const startedAt = interview.started_at
    ? new Date(interview.started_at)
    : interview.created_at
      ? new Date(interview.created_at)
      : now;

  const timedMode = Boolean(interview.timed_mode);
  const timeLimitMins = Number(interview.time_limit_mins) > 0 ? Number(interview.time_limit_mins) : 10;
  const expiresAt = timedMode
    ? interview.expires_at
      ? new Date(interview.expires_at)
      : new Date(startedAt.getTime() + timeLimitMins * 60 * 1000)
    : null;

  const endedAt = interview.completed_at ? new Date(interview.completed_at) : null;
  const referenceNow = endedAt && (interview.status === 'completed' || interview.status === 'expired')
    ? endedAt
    : now;

  const elapsedSeconds = Math.max(0, Math.floor((referenceNow.getTime() - startedAt.getTime()) / 1000));
  const remainingSeconds = timedMode && expiresAt
    ? Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000))
    : null;

  const isExpired = Boolean(
    interview.status === 'expired' ||
    (timedMode && interview.status === 'in_progress' && expiresAt && now.getTime() >= expiresAt.getTime())
  );

  return {
    started_at: startedAt,
    expires_at: expiresAt,
    remaining_seconds: interview.status === 'in_progress' ? remainingSeconds : 0,
    elapsed_seconds: elapsedSeconds,
    is_expired: isExpired,
    duration_seconds: interview.duration_seconds ?? elapsedSeconds,
  };
}

/**
 * Transitions an in_progress timed interview to 'expired' when server time passes expires_at.
 * Returns the updated interview object (in memory) and whether it expired.
 */
export async function markInterviewExpiredIfNeeded(interviewsColl, interview, now = new Date()) {
  if (!interview) return { interview: null, expired: false };
  if (interview.status === 'expired') {
    return { interview, expired: true };
  }
  if (interview.status !== 'in_progress') {
    return { interview, expired: false };
  }

  const timer = computeTimerState(interview, now);
  if (timer.is_expired) {
    const expiredAt = timer.expires_at && timer.expires_at.getTime() <= now.getTime()
      ? timer.expires_at
      : now;
    const durationSeconds = Math.max(
      0,
      Math.floor((expiredAt.getTime() - timer.started_at.getTime()) / 1000)
    );
    await interviewsColl.updateOne(
      { _id: interview._id, status: 'in_progress' },
      {
        $set: {
          status: 'expired',
          completed_at: expiredAt,
          ended_reason: 'time_expired',
          duration_seconds: durationSeconds,
          updated_at: now,
        },
      }
    );
    return {
      interview: {
        ...interview,
        status: 'expired',
        completed_at: expiredAt,
        ended_reason: 'time_expired',
        duration_seconds: durationSeconds,
      },
      expired: true,
    };
  }

  return { interview, expired: false };
}

/**
 * Determines the lifecycle status of a single question for a candidate session.
 */
export function resolveQuestionStatus(answerDoc, evalDoc, skippedSet) {
  if (evalDoc && answerDoc?.status !== 'skipped') {
    return 'evaluated';
  }
  if (answerDoc?.status === 'evaluated') return 'evaluated';
  if (answerDoc?.status === 'submitted') return 'submitted';
  if (answerDoc?.status === 'skipped' || skippedSet?.has(answerDoc?.question_id)) return 'skipped';
  const draftText = (answerDoc?.draft_text ?? answerDoc?.answer_text ?? '').trim();
  if (draftText.length > 0) return 'draft';
  return 'unanswered';
}

/**
 * Formats a question document for active session responses WITHOUT exposing model answers.
 */
export function formatSessionQuestion(q, interviewId, totalQuestions, answerDoc, evalDoc, skippedSet) {
  const qId = q._id.toString();
  const status = resolveQuestionStatus(answerDoc, evalDoc, skippedSet);
  const isFinalized = status === 'submitted' || status === 'evaluated';
  const draftText = answerDoc?.draft_text ?? (!isFinalized ? (answerDoc?.answer_text || '') : '');
  const submittedText = isFinalized ? (answerDoc?.answer_text || '') : '';
  const visibleAnswer = isFinalized ? submittedText : draftText;

  return {
    id: qId,
    interview_id: interviewId,
    question_text: q.question_text,
    topic: q.topic,
    difficulty: q.difficulty,
    expected_concepts: q.expected_concepts || [],
    evaluation_rubric: q.evaluation_rubric || '',
    order: q.order,
    total_questions: totalQuestions,
    created_at: q.created_at,
    question_status: status,
    saved_answer: visibleAnswer,
    draft_answer: draftText,
    submitted_answer: submittedText,
    is_submitted: isFinalized,
    is_skipped: status === 'skipped',
    has_evaluation: Boolean(evalDoc && status !== 'skipped'),
    evaluation_score: evalDoc && status !== 'skipped' ? evalDoc.overall_score : null,
    time_spent_seconds: answerDoc?.time_spent_seconds || 0,
    submitted_at: answerDoc?.submitted_at || null,
    skipped_at: answerDoc?.skipped_at || null,
  };
}

/**
 * Computes exact question status counts for a session.
 */
export function computeQuestionCounts(formattedQuestions) {
  const counts = {
    total_questions: formattedQuestions.length,
    answered_count: 0,
    draft_count: 0,
    skipped_count: 0,
    unanswered_count: 0,
    evaluated_count: 0,
  };

  for (const q of formattedQuestions) {
    if (q.question_status === 'evaluated') {
      counts.answered_count += 1;
      counts.evaluated_count += 1;
    } else if (q.question_status === 'submitted') {
      counts.answered_count += 1;
    } else if (q.question_status === 'skipped') {
      counts.skipped_count += 1;
    } else if (q.question_status === 'draft') {
      counts.draft_count += 1;
    } else {
      counts.unanswered_count += 1;
    }
  }
  return counts;
}

// In-process async key mutex to prevent concurrent duplicate submissions & double evaluations
const activeLocks = new Map();

export async function withKeyLock(key, fn) {
  const previous = activeLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  activeLocks.set(key, chained);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (activeLocks.get(key) === chained) {
      activeLocks.delete(key);
    }
  }
}

// Simple TTL idempotency cache for Start Interview double-click protection
const createIdempotencyCache = new Map();

export function getCachedCreatedInterview(cacheKey) {
  const entry = createIdempotencyCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.timestamp > 5 * 60 * 1000) {
    createIdempotencyCache.delete(cacheKey);
    return null;
  }
  return entry.interviewId;
}

export function setCachedCreatedInterview(cacheKey, interviewId) {
  if (createIdempotencyCache.size > 500) {
    const now = Date.now();
    for (const [k, v] of createIdempotencyCache.entries()) {
      if (now - v.timestamp > 5 * 60 * 1000) {
        createIdempotencyCache.delete(k);
      }
    }
  }
  createIdempotencyCache.set(cacheKey, { interviewId, timestamp: Date.now() });
}
