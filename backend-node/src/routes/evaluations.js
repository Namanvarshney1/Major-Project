import { Router } from 'express';
import { z } from 'zod';
import { ObjectId } from 'mongodb';
import { getCollection } from '../db/mongodb.js';
import { requireAuth } from '../middleware/auth.js';
import { aiServiceClient } from '../services/aiService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  formatZodError,
  validateScore,
  computeTimerState,
  markInterviewExpiredIfNeeded,
  withKeyLock,
} from '../utils/interviewHelpers.js';
import {
  awardXp,
  recordQualifyingPracticeDay,
  evaluateAndUnlockAchievements,
  toUtcDateKey,
} from '../services/gamificationService.js';

const router = Router();

const submitAnswerSchema = z.object({
  answer_text: z.string({ required_error: 'Answer text is required.' })
    .transform((s) => s.trim())
    .refine((s) => s.length >= 1, 'Please enter an answer before submitting.')
    .refine((s) => s.length <= 20000, 'Answer text is too long (max 20,000 characters).'),
  time_spent_seconds: z.number().finite().min(0).max(86400).optional(),
});

async function buildTranscriptAndCounts(interview, interviewId, userId) {
  const questionsColl = getCollection('questions');
  const answersColl = getCollection('answers');

  const [questions, answers] = await Promise.all([
    questionsColl.find({ interview_id: interviewId }).sort({ order: 1 }).toArray(),
    answersColl.find({ interview_id: interviewId, user_id: userId }).toArray(),
  ]);

  const answerMap = new Map(answers.map((a) => [a.question_id, a]));
  const skippedSet = new Set(Array.isArray(interview.skipped_question_ids) ? interview.skipped_question_ids : []);

  let answeredCount = 0;
  let skippedCount = 0;
  let unansweredCount = 0;

  const transcript = questions.map((q) => {
    const qId = q._id.toString();
    const a = answerMap.get(qId);
    const isSkipped = a?.status === 'skipped' || skippedSet.has(qId);
    const rawText = (a?.answer_text ?? a?.draft_text ?? '').trim();
    const hasAnswer = !isSkipped && rawText.length > 0;

    let status = 'unanswered';
    if (isSkipped) {
      status = 'skipped';
      skippedCount += 1;
    } else if (hasAnswer) {
      status = a?.status === 'evaluated' ? 'evaluated' : 'submitted';
      answeredCount += 1;
    } else {
      unansweredCount += 1;
    }

    return {
      question_id: qId,
      order: q.order,
      topic: q.topic,
      difficulty: q.difficulty,
      question_text: q.question_text,
      expected_concepts: q.expected_concepts || [],
      evaluation_rubric: q.evaluation_rubric || '',
      // Never send skipped drafts to AI as completed answers
      candidate_answer: hasAnswer ? rawText : '',
      status,
      time_spent_seconds: a?.time_spent_seconds || 0,
    };
  });

  return {
    questions,
    answers,
    transcript,
    counts: {
      total_questions: questions.length,
      answered_questions: answeredCount,
      skipped_questions: skippedCount,
      unanswered_questions: unansweredCount,
    },
  };
}

function enrichReportPayload(report, interview, interviewId, userId) {
  const timer = computeTimerState(interview);
  return {
    ...report,
    interview_id: interviewId,
    user_id: userId,
    job_role: interview.job_role,
    round_type: interview.round_type || interview.interview_type || 'technical',
    interview_type: interview.interview_type || interview.round_type || 'technical',
    difficulty: interview.difficulty,
    selected_topics: interview.selected_topics || report.selected_topics || [],
    status: interview.status,
    ended_reason: interview.ended_reason || report.ended_reason || null,
    evaluation_status: report.evaluation_status || interview.evaluation_status || 'completed',
    evaluation_source: report.evaluation_source || interview.evaluation_source || 'offline_fallback',
    is_fallback: Boolean(report.is_fallback ?? (report.evaluation_source === 'offline_fallback')),
    started_at: interview.started_at || timer.started_at,
    completed_at: interview.completed_at || report.completed_at || null,
    duration_seconds: interview.duration_seconds ?? report.duration_seconds ?? timer.duration_seconds,
    total_questions: report.total_questions ?? interview.total_questions ?? 0,
    answered_questions: report.answered_questions ?? 0,
    skipped_questions: report.skipped_questions ?? 0,
    unanswered_questions: report.unanswered_questions ?? 0,
  };
}

router.post('/interviews/:interview_id/questions/:question_id/answer', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  const question_id = String(req.params.question_id);
  if (!ObjectId.isValid(interview_id) || !ObjectId.isValid(question_id)) {
    return res.status(400).json({ detail: 'Invalid interview or question identifier.' });
  }

  const parseRes = submitAnswerSchema.safeParse(req.body);
  if (!parseRes.success) {
    return res.status(422).json({ detail: formatZodError(parseRes.error) });
  }
  const { answer_text: trimmedAnswer, time_spent_seconds } = parseRes.data;

  const result = await withKeyLock(`submit:${interview_id}:${question_id}`, async () => {
    const interviewsColl = getCollection('interviews');
    const interviewQuery = { _id: new ObjectId(interview_id) };

    const found = await interviewsColl.findOne(interviewQuery);
    if (!found) {
      return { statusCode: 404, payload: { detail: 'Interview not found' } };
    }
    if (found.user_id !== req.user.id) {
      return { statusCode: 403, payload: { detail: 'You do not own this interview' } };
    }

    const now = new Date();
    const { interview, expired } = await markInterviewExpiredIfNeeded(interviewsColl, found, now);
    if (expired || interview.status === 'expired') {
      return {
        statusCode: 409,
        payload: {
          detail: 'Interview time has expired. New answers cannot be submitted.',
          interview_status: 'expired',
        },
      };
    }
    if (interview.status !== 'in_progress') {
      return {
        statusCode: 409,
        payload: {
          detail: 'This interview is already completed. Answers cannot be submitted or modified.',
          interview_status: interview.status,
        },
      };
    }

    const questionsColl = getCollection('questions');
    const question = await questionsColl.findOne({ _id: new ObjectId(question_id) });
    if (!question || question.interview_id !== interview_id) {
      return { statusCode: 404, payload: { detail: 'Question not found' } };
    }

    const answersColl = getCollection('answers');
    const evaluationsColl = getCollection('evaluations');

    // Duplicate submission protection: check BEFORE overwriting answer_text or calling AI
    const [existingAnswer, existingEval] = await Promise.all([
      answersColl.findOne({ interview_id, question_id, user_id: req.user.id }),
      evaluationsColl.findOne({ interview_id, question_id, user_id: req.user.id }),
    ]);

    if (existingEval && existingAnswer && (existingAnswer.status === 'submitted' || existingAnswer.status === 'evaluated')) {
      return {
        statusCode: 200,
        payload: {
          ...existingEval,
          id: existingEval._id.toString(),
          question_text: question.question_text,
          topic: question.topic,
          candidate_answer: existingAnswer.answer_text,
          question_status: 'evaluated',
          duplicate: true,
        },
      };
    }

    if (existingAnswer && (existingAnswer.status === 'submitted' || existingAnswer.status === 'evaluated') && !existingEval) {
      return {
        statusCode: 409,
        payload: {
          detail: 'This answer was already submitted and is awaiting evaluation.',
          question_status: existingAnswer.status,
          duplicate: true,
        },
      };
    }

    // Mark answer as submitted first so concurrent requests see it as finalized
    const finalizedAnswerText = trimmedAnswer;
    await answersColl.updateOne(
      { interview_id, question_id, user_id: req.user.id },
      {
        $set: {
          answer_text: finalizedAnswerText,
          draft_text: finalizedAnswerText,
          status: 'submitted',
          time_spent_seconds: time_spent_seconds ?? existingAnswer?.time_spent_seconds ?? 0,
          submitted_at: now,
          updated_at: now,
        },
        $setOnInsert: {
          user_id: req.user.id,
          interview_id,
          question_id,
          created_at: now,
        },
      },
      { upsert: true }
    );

    // Clear from skipped_question_ids if candidate returned and submitted this question
    if (Array.isArray(interview.skipped_question_ids) && interview.skipped_question_ids.includes(question_id)) {
      const updatedSkipped = interview.skipped_question_ids.filter((id) => id !== question_id);
      await interviewsColl.updateOne(interviewQuery, {
        $set: { skipped_question_ids: updatedSkipped, updated_at: now },
      });
    }

    // Evaluate via AI service (falls back explicitly tagged as offline_fallback if Python service is down)
    let evalResult;
    try {
      evalResult = await aiServiceClient.evaluateAnswer({
        question,
        candidate_answer: finalizedAnswerText,
        job_role: interview.job_role,
        difficulty: interview.difficulty,
        round_type: interview.round_type,
      });
    } catch (evalErr) {
      await answersColl.updateOne(
        { interview_id, question_id, user_id: req.user.id },
        { $set: { status: 'submitted', evaluation_error: evalErr.message, updated_at: now } }
      );
      return {
        statusCode: 503,
        payload: {
          detail: 'Answer saved, but AI evaluation failed. Please retry shortly.',
          evaluation_status: 'failed',
        },
      };
    }

    const techScore = validateScore(evalResult.correctness_score ?? evalResult.technical_accuracy);
    const relScore = validateScore(evalResult.relevance_score ?? evalResult.relevance);
    const compScore = validateScore(evalResult.completeness_score ?? evalResult.completeness);
    const clarScore = validateScore(evalResult.reasoning_score ?? evalResult.clarity);
    const overallScore = validateScore(evalResult.overall_score ?? evalResult.score);

    if (techScore === null || relScore === null || compScore === null || clarScore === null || overallScore === null) {
      return {
        statusCode: 502,
        payload: {
          detail: 'AI evaluation returned invalid score data. Your answer has been preserved.',
          evaluation_status: 'failed',
        },
      };
    }

    const evalRecord = {
      user_id: req.user.id,
      interview_id,
      question_id,
      topic: question.topic,
      technical_accuracy: techScore,
      relevance: relScore,
      completeness: compScore,
      clarity: clarScore,
      overall_score: overallScore,
      is_relevant: typeof evalResult.is_relevant === 'boolean' ? evalResult.is_relevant : overallScore > 0,
      correct_concepts: Array.isArray(evalResult.correct_concepts) ? evalResult.correct_concepts : [],
      incorrect_statements: Array.isArray(evalResult.incorrect_statements) ? evalResult.incorrect_statements : [],
      strengths: Array.isArray(evalResult.strengths) ? evalResult.strengths : [],
      missing_concepts: Array.isArray(evalResult.missing_concepts) ? evalResult.missing_concepts : [],
      feedback: evalResult.feedback || '',
      model_answer: evalResult.model_answer || '',
      improvement_suggestion: evalResult.improvement_suggestion || '',
      evidence: Array.isArray(evalResult.evidence) ? evalResult.evidence : [],
      recommended_topics: Array.isArray(evalResult.recommended_topics) ? evalResult.recommended_topics : [],
      evaluation_status: 'completed',
      evaluation_source: evalResult.evaluation_source || 'offline_fallback',
      is_fallback: Boolean(evalResult.is_fallback),
      model_identifier: evalResult.is_fallback
        ? 'PrepPulse Offline Calibrated Engine'
        : 'PrepPulse Groq Evaluation Engine',
      created_at: now,
      updated_at: now,
    };

    // Atomic upsert prevents duplicate evaluation rows even under unexpected races
    await evaluationsColl.updateOne(
      { interview_id, question_id, user_id: req.user.id },
      { $set: evalRecord },
      { upsert: true }
    );
    const savedEval = await evaluationsColl.findOne({ interview_id, question_id, user_id: req.user.id });

    await answersColl.updateOne(
      { interview_id, question_id, user_id: req.user.id },
      { $set: { status: 'evaluated', evaluated_at: now, updated_at: now } }
    );

    // Award XP and log qualifying practice only for newly created genuine (non-fallback) evaluations
    if (!existingEval && !evalRecord.is_fallback) {
      const xp = Math.round(overallScore * 1.5);
      const xpRes = await awardXp({
        userId: req.user.id,
        sourceActivity: `question_eval:${interview_id}:${question_id}`,
        rewardType: 'answer_evaluation',
        amount: xp,
        idempotencyKey: `eval:${req.user.id}:${interview_id}:${question_id}`,
        metadata: { interview_id, question_id, score: overallScore },
        now,
      });

      await recordQualifyingPracticeDay({
        userId: req.user.id,
        dateKey: toUtcDateKey(now),
        questionsCompleted: 1,
        interviewsCompleted: 0,
        xpAwarded: xpRes.amount,
        now,
      });

      await evaluateAndUnlockAchievements({ userId: req.user.id, now });
    }

    return {
      statusCode: 200,
      payload: {
        ...evalRecord,
        id: savedEval?._id?.toString() || null,
        question_text: question.question_text,
        topic: question.topic,
        candidate_answer: finalizedAnswerText,
        question_status: 'evaluated',
        duplicate: false,
      },
    };
  });

  res.status(result.statusCode).json(result.payload);
}));

async function runWholeInterviewEvaluation({ interview, interviewId, userId, forceRetry = false }) {
  const interviewsColl = getCollection('interviews');
  const interviewQuery = { _id: new ObjectId(interviewId) };
  const now = new Date();

  if (!forceRetry && interview.status === 'completed' && interview.report && interview.evaluation_status === 'completed') {
    return {
      statusCode: 200,
      payload: {
        ...enrichReportPayload(interview.report, interview, interviewId, userId),
        duplicate: true,
      },
    };
  }

  // Mark evaluation pending while running
  await interviewsColl.updateOne(interviewQuery, {
    $set: {
      evaluation_status: 'pending',
      last_evaluation_error: null,
      updated_at: now,
    },
  });

  const { transcript, counts } = await buildTranscriptAndCounts(interview, interviewId, userId);

  let rawReport;
  try {
    rawReport = await aiServiceClient.evaluateWholeInterview({
      interview: {
        id: interviewId,
        job_role: interview.job_role,
        round_type: interview.round_type || interview.interview_type || 'technical',
        difficulty: interview.difficulty,
        topics: interview.selected_topics || [],
        total_questions: counts.total_questions,
      },
      transcript,
    });
  } catch (err) {
    await interviewsColl.updateOne(interviewQuery, {
      $set: {
        evaluation_status: 'failed',
        last_evaluation_error: err.message || 'Evaluation service unavailable.',
        updated_at: new Date(),
      },
    });
    return {
      statusCode: 503,
      payload: {
        detail: 'Evaluation failed. Your answers have been safely preserved — please retry evaluation.',
        evaluation_status: 'failed',
      },
    };
  }

  const evaluationsColl = getCollection('evaluations');
  const answersColl = getCollection('answers');
  const existingEvals = await evaluationsColl.find({ interview_id: interviewId, user_id: userId }).toArray();
  const existingEvalMap = new Map(existingEvals.map((e) => [e.question_id, e]));
  const persistedEvals = [];

  const transcriptById = new Map(transcript.map((t) => [t.question_id, t]));
  const rawDetails = Array.isArray(rawReport.detailed_questions) ? rawReport.detailed_questions : [];

  const finalDetailedQuestions = rawDetails.map((qEval, idx) => {
    const qId = qEval.question_id || transcript[idx]?.question_id;
    const tItem = transcriptById.get(qId);
    const existingEv = existingEvalMap.get(qId);
    const isSkipped = tItem?.status === 'skipped';
    const isUnanswered = tItem?.status === 'unanswered';

    // Canonical scoring policy: preserve persisted individual evaluation scores when present
    const score = isSkipped || isUnanswered
      ? 0
      : (existingEv ? validateScore(existingEv.overall_score) : null) ?? (validateScore(qEval.score ?? qEval.overall_score) ?? 0);
    const techAcc = isSkipped || isUnanswered
      ? 0
      : (existingEv ? validateScore(existingEv.technical_accuracy) : null) ?? (validateScore(qEval.technical_accuracy) ?? score);
    const rel = isSkipped || isUnanswered
      ? 0
      : (existingEv ? validateScore(existingEv.relevance) : null) ?? (validateScore(qEval.relevance) ?? score);
    const comp = isSkipped || isUnanswered
      ? 0
      : (existingEv ? validateScore(existingEv.completeness) : null) ?? (validateScore(qEval.completeness) ?? score);
    const clar = isSkipped || isUnanswered
      ? 0
      : (existingEv ? validateScore(existingEv.clarity) : null) ?? (validateScore(qEval.clarity) ?? score);

    const status = isSkipped ? 'skipped' : isUnanswered ? 'unanswered' : 'evaluated';

    return {
      ...qEval,
      question_id: qId,
      order: qEval.order || tItem?.order || idx + 1,
      question_text: qEval.question_text || tItem?.question_text || '',
      topic: qEval.topic || tItem?.topic || 'General',
      status,
      candidate_answer: isSkipped || isUnanswered ? '' : (tItem?.candidate_answer || qEval.candidate_answer || ''),
      score,
      overall_score: score,
      technical_accuracy: techAcc,
      relevance: rel,
      completeness: comp,
      clarity: clar,
      what_went_well: Array.isArray(qEval.what_went_well) ? qEval.what_went_well : [],
      what_was_missing: Array.isArray(qEval.what_was_missing) ? qEval.what_was_missing : [],
      improvement_suggestion: qEval.improvement_suggestion || '',
      stronger_answer_example: qEval.stronger_answer_example || qEval.model_answer || '',
      model_answer: qEval.model_answer || qEval.stronger_answer_example || '',
    };
  });

  for (const qEval of finalDetailedQuestions) {
    if (!qEval.question_id) continue;
    // Do not persist fake evaluation records for skipped or unanswered questions
    if (qEval.status === 'skipped' || qEval.status === 'unanswered') {
      continue;
    }

    const evalRecord = {
      user_id: userId,
      interview_id: interviewId,
      question_id: qEval.question_id,
      topic: qEval.topic,
      technical_accuracy: qEval.technical_accuracy,
      relevance: qEval.relevance,
      completeness: qEval.completeness,
      clarity: qEval.clarity,
      overall_score: qEval.score,
      strengths: qEval.what_went_well,
      missing_concepts: qEval.what_was_missing,
      feedback: qEval.improvement_suggestion || qEval.feedback || '',
      model_answer: qEval.stronger_answer_example || qEval.model_answer || '',
      evaluation_status: 'completed',
      evaluation_source: rawReport.evaluation_source || 'offline_fallback',
      is_fallback: Boolean(rawReport.is_fallback),
      model_identifier: rawReport.is_fallback
        ? 'PrepPulse Offline Calibrated Engine'
        : 'PrepPulse Groq Evaluation Matrix',
      created_at: now,
      updated_at: now,
    };

    await evaluationsColl.updateOne(
      { interview_id: interviewId, question_id: qEval.question_id, user_id: userId },
      { $set: evalRecord },
      { upsert: true }
    );
    await answersColl.updateOne(
      { interview_id: interviewId, question_id: qEval.question_id, user_id: userId },
      { $set: { status: 'evaluated', evaluated_at: now, updated_at: now } }
    );
    persistedEvals.push(evalRecord);
  }

  const computedOverall = finalDetailedQuestions.length > 0
    ? Math.round((finalDetailedQuestions.reduce((acc, q) => acc + q.score, 0) / finalDetailedQuestions.length) * 10) / 10
    : (validateScore(rawReport.overall_score) ?? 0);

  const timer = computeTimerState(interview, now);
  const completedAt = interview.completed_at || now;
  const durationSeconds = interview.duration_seconds ?? timer.elapsed_seconds;
  const endedReason = interview.ended_reason || (timer.is_expired ? 'time_expired' : 'manual');

  const finalReport = {
    ...rawReport,
    overall_score: computedOverall,
    total_questions: counts.total_questions,
    answered_questions: counts.answered_questions,
    skipped_questions: counts.skipped_questions,
    unanswered_questions: counts.unanswered_questions,
    selected_topics: interview.selected_topics || [],
    detailed_questions: finalDetailedQuestions,
    evaluations: persistedEvals,
    evaluation_status: 'completed',
    evaluation_source: rawReport.evaluation_source || 'offline_fallback',
    is_fallback: Boolean(rawReport.is_fallback),
    started_at: interview.started_at || timer.started_at,
    completed_at: completedAt,
    duration_seconds: durationSeconds,
    ended_reason: endedReason,
    suggested_next_session: {
      topic: rawReport.weakest_topics?.[0] || interview.selected_topics?.[0] || 'Core Concepts',
      difficulty: interview.difficulty || 'senior',
      estimated_mins: 15,
    },
  };

  await interviewsColl.updateOne(interviewQuery, {
    $set: {
      status: 'completed',
      final_score: computedOverall,
      completed_at: completedAt,
      ended_reason: endedReason,
      duration_seconds: durationSeconds,
      evaluation_status: 'completed',
      evaluation_source: finalReport.evaluation_source,
      report: finalReport,
      last_evaluation_error: null,
      xp_awarded_for_completion: true,
      updated_at: now,
    },
  });

  // Award completion XP & unlock eligible achievements strictly ONCE for genuine (non-fallback) interviews
  if (!interview.xp_awarded_for_completion && !finalReport.is_fallback && counts.answered_questions > 0) {
    const xp = finalReport.xp_earned || Math.round(computedOverall * 10);
    const xpRes = await awardXp({
      userId,
      sourceActivity: `interview_complete:${interviewId}`,
      rewardType: 'interview_completion',
      amount: xp,
      idempotencyKey: `complete:${userId}:${interviewId}`,
      metadata: { interview_id: interviewId, overall_score: computedOverall },
      now,
    });

    await recordQualifyingPracticeDay({
      userId,
      dateKey: toUtcDateKey(now),
      questionsCompleted: 0,
      interviewsCompleted: 1,
      xpAwarded: xpRes.amount,
      now,
    });

    await evaluateAndUnlockAchievements({ userId, now });
  }

  const updatedInterview = {
    ...interview,
    status: 'completed',
    final_score: computedOverall,
    completed_at: completedAt,
    ended_reason: endedReason,
    duration_seconds: durationSeconds,
    evaluation_status: 'completed',
    evaluation_source: finalReport.evaluation_source,
    report: finalReport,
  };

  return {
    statusCode: 200,
    payload: {
      ...enrichReportPayload(finalReport, updatedInterview, interviewId, userId),
      duplicate: false,
    },
  };
}

router.post('/interviews/:interview_id/complete-evaluation', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  if (!ObjectId.isValid(interview_id)) {
    return res.status(400).json({ detail: 'Invalid interview identifier.' });
  }

  const result = await withKeyLock(`complete:${interview_id}`, async () => {
    const interviewsColl = getCollection('interviews');
    const interview = await interviewsColl.findOne({ _id: new ObjectId(interview_id) });
    if (!interview) {
      return { statusCode: 404, payload: { detail: 'Interview not found' } };
    }
    if (interview.user_id !== req.user.id) {
      return { statusCode: 403, payload: { detail: 'You do not own this interview' } };
    }
    return runWholeInterviewEvaluation({
      interview,
      interviewId: interview_id,
      userId: req.user.id,
      forceRetry: false,
    });
  });

  res.status(result.statusCode).json(result.payload);
}));

router.post('/interviews/:interview_id/retry-evaluation', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  if (!ObjectId.isValid(interview_id)) {
    return res.status(400).json({ detail: 'Invalid interview identifier.' });
  }

  const result = await withKeyLock(`complete:${interview_id}`, async () => {
    const interviewsColl = getCollection('interviews');
    const interview = await interviewsColl.findOne({ _id: new ObjectId(interview_id) });
    if (!interview) {
      return { statusCode: 404, payload: { detail: 'Interview not found' } };
    }
    if (interview.user_id !== req.user.id) {
      return { statusCode: 403, payload: { detail: 'You do not own this interview' } };
    }
    return runWholeInterviewEvaluation({
      interview,
      interviewId: interview_id,
      userId: req.user.id,
      forceRetry: true,
    });
  });

  res.status(result.statusCode).json(result.payload);
}));

router.get('/interviews/:interview_id/questions/:question_id/evaluation', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  const question_id = String(req.params.question_id);
  if (!ObjectId.isValid(interview_id) || !ObjectId.isValid(question_id)) {
    return res.status(400).json({ detail: 'Invalid interview or question identifier.' });
  }

  const interviewsColl = getCollection('interviews');
  const interview = await interviewsColl.findOne({ _id: new ObjectId(interview_id) });
  if (!interview) {
    return res.status(404).json({ detail: 'Interview not found' });
  }
  if (interview.user_id !== req.user.id) {
    return res.status(403).json({ detail: 'You do not own this interview' });
  }

  const [evaluation, question, answer] = await Promise.all([
    getCollection('evaluations').findOne({ interview_id, question_id, user_id: req.user.id }),
    getCollection('questions').findOne({ _id: new ObjectId(question_id) }),
    getCollection('answers').findOne({ interview_id, question_id, user_id: req.user.id }),
  ]);

  if (!question || question.interview_id !== interview_id) {
    return res.status(404).json({ detail: 'Question not found' });
  }

  if (answer?.status === 'skipped' && !evaluation) {
    return res.json({
      interview_id,
      question_id,
      question_text: question.question_text,
      topic: question.topic,
      candidate_answer: '',
      question_status: 'skipped',
      is_skipped: true,
      evaluation_status: 'skipped',
      overall_score: null,
      technical_accuracy: null,
      relevance: null,
      completeness: null,
      clarity: null,
      strengths: [],
      missing_concepts: [],
      feedback: 'This question was skipped and was not evaluated.',
      model_answer: null,
    });
  }

  if (!evaluation) {
    return res.json(null);
  }

  res.json({
    ...evaluation,
    id: evaluation._id.toString(),
    question_text: question.question_text || '',
    topic: question.topic || '',
    candidate_answer: answer?.answer_text || '',
    question_status: answer?.status || 'evaluated',
    interview_status: interview.status,
    evaluation_status: evaluation.evaluation_status || 'completed',
    evaluation_source: evaluation.evaluation_source || 'offline_fallback',
    is_fallback: Boolean(evaluation.is_fallback),
  });
}));

router.get('/interviews/:interview_id/report', requireAuth, asyncHandler(async (req, res) => {
  const interview_id = String(req.params.interview_id);
  if (!ObjectId.isValid(interview_id)) {
    return res.status(400).json({ detail: 'Invalid interview identifier.' });
  }

  const interviewsColl = getCollection('interviews');
  const found = await interviewsColl.findOne({ _id: new ObjectId(interview_id) });
  if (!found) {
    return res.status(404).json({ detail: 'Interview not found' });
  }
  if (found.user_id !== req.user.id) {
    return res.status(403).json({ detail: 'Forbidden' });
  }

  const { interview } = await markInterviewExpiredIfNeeded(interviewsColl, found);

  if (interview.report) {
    return res.json(enrichReportPayload(interview.report, interview, interview_id, req.user.id));
  }

  // Build truthful report from actual stored DB records without fabricating fake scores
  const questionsColl = getCollection('questions');
  const answersColl = getCollection('answers');
  const evaluationsColl = getCollection('evaluations');

  const [questions, answers, evals] = await Promise.all([
    questionsColl.find({ interview_id }).sort({ order: 1 }).toArray(),
    answersColl.find({ interview_id, user_id: req.user.id }).toArray(),
    evaluationsColl.find({ interview_id, user_id: req.user.id }).toArray(),
  ]);

  const evalMap = new Map(evals.map((e) => [e.question_id, e]));
  const answerMap = new Map(answers.map((a) => [a.question_id, a]));
  const skippedSet = new Set(Array.isArray(interview.skipped_question_ids) ? interview.skipped_question_ids : []);

  let answeredCount = 0;
  let skippedCount = 0;
  let unansweredCount = 0;

  const detailed_questions = questions.map((q) => {
    const qId = q._id.toString();
    const ev = evalMap.get(qId);
    const ans = answerMap.get(qId);
    const isSkipped = ans?.status === 'skipped' || skippedSet.has(qId);
    const isSubmitted = ans?.status === 'submitted' || ans?.status === 'evaluated' || Boolean(ev);
    const hasDraft = !isSkipped && !isSubmitted && (ans?.draft_text || ans?.answer_text || '').trim().length > 0;

    let status = 'unanswered';
    if (isSkipped) {
      status = 'skipped';
      skippedCount += 1;
    } else if (ev) {
      status = 'evaluated';
      answeredCount += 1;
    } else if (isSubmitted) {
      status = 'submitted';
      answeredCount += 1;
    } else if (hasDraft) {
      status = 'draft';
      unansweredCount += 1;
    } else {
      unansweredCount += 1;
    }

    return {
      question_id: qId,
      order: q.order,
      question_text: q.question_text,
      topic: q.topic,
      status,
      candidate_answer: isSkipped ? '' : (ans?.answer_text || ''),
      score: ev ? ev.overall_score : null,
      technical_accuracy: ev ? ev.technical_accuracy : null,
      relevance: ev ? ev.relevance : null,
      completeness: ev ? ev.completeness : null,
      clarity: ev ? ev.clarity : null,
      what_went_well: ev?.strengths || [],
      what_was_missing: ev?.missing_concepts || [],
      improvement_suggestion: ev?.feedback || '',
      stronger_answer_example: ev?.model_answer || '',
      model_answer: ev?.model_answer || '',
    };
  });

  const evaluatedCount = evals.length;
  const overallScore = evaluatedCount > 0
    ? Math.round((evals.reduce((acc, e) => acc + (e.overall_score || 0), 0) / evaluatedCount) * 10) / 10
    : null;
  const derivedEvalStatus = interview.evaluation_status === 'failed'
    ? 'failed'
    : interview.evaluation_status === 'pending'
      ? 'pending'
      : evaluatedCount > 0
        ? 'partial'
        : 'not_started';

  const timer = computeTimerState(interview);

  res.json({
    interview_id,
    user_id: req.user.id,
    job_role: interview.job_role,
    round_type: interview.round_type || interview.interview_type || 'technical',
    difficulty: interview.difficulty,
    selected_topics: interview.selected_topics || [],
    status: interview.status,
    ended_reason: interview.ended_reason || null,
    evaluation_status: derivedEvalStatus,
    evaluation_source: interview.evaluation_source || 'none',
    is_fallback: interview.evaluation_source === 'offline_fallback',
    last_evaluation_error: interview.last_evaluation_error || null,
    started_at: timer.started_at,
    completed_at: interview.completed_at || null,
    duration_seconds: timer.duration_seconds,
    overall_score: overallScore,
    total_questions: questions.length,
    answered_questions: answeredCount,
    skipped_questions: skippedCount,
    unanswered_questions: unansweredCount,
    strongest_topics: [],
    weakest_topics: [],
    strengths: [],
    areas_for_improvement: [],
    recommendations: [],
    performance_summary: evaluatedCount > 0
      ? `Partial evaluation available for ${evaluatedCount} of ${questions.length} questions.`
      : 'Final evaluation has not been completed yet. Click Retry Evaluation to generate the full performance report.',
    detailed_questions,
    xp_earned: null,
  });
}));

export default router;
