import { getCollection } from '../db/mongodb.js';

export const ALL_ACHIEVEMENTS = [
  {
    key: 'first_interview_complete',
    title: 'First Step to Mastery',
    description: 'Completed your first full PrepPulse interview session with at least one evaluated answer',
    category: 'Milestone',
    xp_reward: 200,
    icon: 'military_tech',
  },
  {
    key: 'streak_3_days',
    title: 'Consistency Catalyst',
    description: 'Maintained an active interview preparation streak for 3 consecutive days',
    category: 'Streak',
    xp_reward: 300,
    icon: 'local_fire_department',
  },
  {
    key: 'high_accuracy_90',
    title: 'Staff Engineer Caliber',
    description: 'Scored 90% or above on technical accuracy in an evaluated response',
    category: 'Excellence',
    xp_reward: 500,
    icon: 'verified',
  },
  {
    key: 'concurrency_specialist',
    title: 'Concurrency Virtuoso',
    description: 'Successfully answered 5 Concurrency & Memory Model questions (score >= 60%)',
    category: 'Topic',
    xp_reward: 400,
    icon: 'terminal',
  },
  {
    key: 'speedy_synthesizer',
    title: 'Rapid Synthesizer',
    description: 'Submitted a strong evaluated response (score >= 70%) within 8 minutes',
    category: 'Pacing',
    xp_reward: 250,
    icon: 'timer',
  },
];

export function toUtcDateKey(dateInput = new Date()) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  return d.toISOString().slice(0, 10);
}

function addUtcDays(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export async function awardXp({
  userId,
  sourceActivity,
  rewardType,
  amount,
  idempotencyKey,
  metadata = {},
  now = new Date(),
}) {
  const numericAmount = Math.round(Number(amount) || 0);
  if (!userId || !idempotencyKey || numericAmount <= 0) {
    return { awarded: false, amount: 0, duplicate: false };
  }

  const ledgerColl = getCollection('xp_transactions');
  const existing = await ledgerColl.findOne({ user_id: userId, idempotency_key: idempotencyKey });
  if (existing) {
    return { awarded: false, amount: 0, duplicate: true };
  }

  try {
    await ledgerColl.insertOne({
      user_id: userId,
      source_activity: sourceActivity,
      reward_type: rewardType,
      xp_amount: numericAmount,
      idempotency_key: idempotencyKey,
      metadata,
      created_at: now,
    });

    // Keep legacy total_xp summary document synchronized with the auditable ledger
    const achievementsColl = getCollection('achievements');
    await achievementsColl.updateOne(
      { user_id: userId, type: 'total_xp' },
      { $inc: { value: numericAmount }, $setOnInsert: { created_at: now } },
      { upsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      return { awarded: false, amount: 0, duplicate: true };
    }
    throw err;
  }

  return { awarded: true, amount: numericAmount, duplicate: false };
}

export async function getUserXpSummary(userId) {
  const ledgerColl = getCollection('xp_transactions');
  const txns = await ledgerColl.find({ user_id: userId }).sort({ created_at: -1 }).toArray();
  const totalXp = txns.reduce((sum, t) => sum + (Number(t.xp_amount) || 0), 0);

  const level = Math.max(1, Math.floor(totalXp / 500) + 1);
  const nextLevelXp = level * 500;
  const currentLevelBase = (level - 1) * 500;
  const progressPct = Math.round(((totalXp - currentLevelBase) / 500) * 1000) / 10;

  return {
    total_xp: totalXp,
    level,
    next_level_xp: nextLevelXp,
    level_progress_percentage: Math.min(100.0, Math.max(0.0, progressPct)),
    transactions_count: txns.length,
    recent_transactions: txns.slice(0, 10).map((t) => ({
      source_activity: t.source_activity,
      reward_type: t.reward_type,
      xp_amount: t.xp_amount,
      created_at: t.created_at,
    })),
  };
}

export async function recordQualifyingPracticeDay({
  userId,
  dateKey = toUtcDateKey(new Date()),
  questionsCompleted = 0,
  interviewsCompleted = 0,
  xpAwarded = 0,
  now = new Date(),
}) {
  if (!userId || (questionsCompleted <= 0 && interviewsCompleted <= 0)) return;
  const activityColl = getCollection('practice_activity');
  await activityColl.updateOne(
    { user_id: userId, date: dateKey },
    {
      $inc: {
        questions_completed: questionsCompleted,
        interviews_completed: interviewsCompleted,
        xp_awarded: xpAwarded,
      },
      $set: { updated_at: now },
      $setOnInsert: { user_id: userId, date: dateKey, created_at: now },
    },
    { upsert: true }
  );
}

export async function calculateStreakStats(userId, now = new Date()) {
  const activityColl = getCollection('practice_activity');
  const rows = await activityColl.find({ user_id: userId }).toArray();

  const byDate = new Map();
  for (const r of rows) {
    if (!r.date) continue;
    const qCount = Number(r.questions_completed) || 0;
    const iCount = Number(r.interviews_completed) || 0;
    if (qCount > 0 || iCount > 0) {
      byDate.set(r.date, {
        date: r.date,
        questions_completed: (byDate.get(r.date)?.questions_completed || 0) + qCount,
        interviews_completed: (byDate.get(r.date)?.interviews_completed || 0) + iCount,
      });
    }
  }

  const todayKey = toUtcDateKey(now);
  const yesterdayKey = addUtcDays(todayKey, -1);
  const practicedToday = byDate.has(todayKey);

  // Recent 7-day calendar window (oldest -> today)
  const recentDays = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const dk = addUtcDays(todayKey, offset);
    const entry = byDate.get(dk);
    recentDays.push({
      date: dk,
      practiced: Boolean(entry),
      questions_completed: entry?.questions_completed || 0,
      interviews_completed: entry?.interviews_completed || 0,
    });
  }

  if (byDate.size === 0) {
    return {
      current_streak: 0,
      longest_streak: 0,
      practiced_today: false,
      last_practice_date: null,
      recent_days: recentDays,
      policy: 'Complete at least 1 evaluated interview answer per UTC calendar day to maintain your streak. Missing a full day resets the current streak to 0.',
    };
  }

  const sortedDates = Array.from(byDate.keys()).sort();
  let longestStreak = 1;
  let running = 1;
  for (let i = 1; i < sortedDates.length; i += 1) {
    if (addUtcDays(sortedDates[i - 1], 1) === sortedDates[i]) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 1;
    }
  }

  let currentStreak = 0;
  let cursor = practicedToday ? todayKey : (byDate.has(yesterdayKey) ? yesterdayKey : null);
  while (cursor && byDate.has(cursor)) {
    currentStreak += 1;
    cursor = addUtcDays(cursor, -1);
  }

  return {
    current_streak: currentStreak,
    longest_streak: longestStreak,
    practiced_today: practicedToday,
    last_practice_date: sortedDates[sortedDates.length - 1],
    recent_days: recentDays,
    policy: 'Complete at least 1 evaluated interview answer per UTC calendar day to maintain your streak. Missing a full day resets the current streak to 0.',
  };
}

export async function evaluateAndUnlockAchievements({ userId, now = new Date() }) {
  const achievementsColl = getCollection('achievements');
  const interviewsColl = getCollection('interviews');
  const evaluationsColl = getCollection('evaluations');
  const answersColl = getCollection('answers');

  const [existingAchs, completedInterviews, evals, answers, streakStats] = await Promise.all([
    achievementsColl.find({ user_id: userId, achievement_key: { $exists: true } }).toArray(),
    interviewsColl.find({ user_id: userId, status: 'completed' }).toArray(),
    evaluationsColl.find({ user_id: userId }).toArray(),
    answersColl.find({ user_id: userId }).toArray(),
    calculateStreakStats(userId, now),
  ]);

  const unlockedSet = new Set(existingAchs.map((a) => a.achievement_key));
  const genuineEvals = evals.filter((e) => !e.is_fallback);
  const answerTimeMap = new Map(answers.map((a) => [`${a.interview_id}:${a.question_id}`, Number(a.time_spent_seconds) || 0]));

  const hasCompletedWithEval = completedInterviews.some((i) => (Number(i.report?.answered_questions) || 0) > 0 || genuineEvals.some((e) => e.interview_id === i._id.toString()));
  const hasHighAccuracy = genuineEvals.some((e) => (Number(e.technical_accuracy) || 0) >= 90 && (Number(e.overall_score) || 0) >= 80);
  const concurrencyCount = genuineEvals.filter((e) => /concurrency|lock|thread|async/i.test(e.topic || '') && (Number(e.overall_score) || 0) >= 60).length;
  const hasSpeedySynth = genuineEvals.some((e) => {
    const t = answerTimeMap.get(`${e.interview_id}:${e.question_id}`) || 0;
    return (Number(e.overall_score) || 0) >= 70 && t > 0 && t <= 480;
  });

  const conditions = {
    first_interview_complete: hasCompletedWithEval,
    streak_3_days: streakStats.longest_streak >= 3,
    high_accuracy_90: hasHighAccuracy,
    concurrency_specialist: concurrencyCount >= 5,
    speedy_synthesizer: hasSpeedySynth,
  };

  const newlyUnlocked = [];
  for (const def of ALL_ACHIEVEMENTS) {
    if (!unlockedSet.has(def.key) && conditions[def.key]) {
      try {
        await achievementsColl.insertOne({
          user_id: userId,
          achievement_key: def.key,
          title: def.title,
          description: def.description,
          category: def.category,
          xp_reward: def.xp_reward,
          earned_at: now,
        });
        await awardXp({
          userId,
          sourceActivity: `achievement:${def.key}`,
          rewardType: 'achievement_unlock',
          amount: def.xp_reward,
          idempotencyKey: `ach:${userId}:${def.key}`,
          metadata: { achievement_key: def.key },
          now,
        });
        newlyUnlocked.push(def.key);
      } catch (err) {
        if (err?.code !== 11000) throw err;
      }
    }
  }

  return newlyUnlocked;
}
