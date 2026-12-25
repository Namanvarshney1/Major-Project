import { Router } from 'express';
import { getCollection } from '../db/mongodb.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  ALL_ACHIEVEMENTS,
  getUserXpSummary,
  calculateStreakStats,
  evaluateAndUnlockAchievements,
  toUtcDateKey,
} from '../services/gamificationService.js';

const router = Router();

function buildInteractiveDirectives({ user, evals, streakStats, now }) {
  const targetRole = user.profile?.target_role || 'Software Engineer';
  const todayKey = toUtcDateKey(now);
  const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const resetsInSeconds = Math.max(0, Math.floor((nextMidnight - now.getTime()) / 1000));

  const todayEvals = evals.filter((e) => !e.is_fallback && e.created_at && toUtcDateKey(e.created_at) === todayKey);
  const hasHighToday = todayEvals.some((e) => (Number(e.overall_score) || 0) >= 80);

  if (evals.length === 0) {
    return {
      resets_in_seconds: resetsInSeconds,
      directives: [
        {
          id: 'intro-baseline',
          title: 'Complete Your First Baseline Interview',
          description: `Take a 3-question introductory mock tailored to ${targetRole} to establish real competency metrics.`,
          topic: 'System Architecture',
          difficulty: 'mid',
          round_type: 'technical',
          completion_criteria: 'Complete 1 evaluated interview session',
          completed: false,
          is_introductory: true,
        },
        {
          id: 'intro-streak',
          title: 'Start Your Daily Practice Streak',
          description: 'Submit at least 1 genuine evaluated answer today to record your first qualifying practice day.',
          topic: 'Concurrency & Locks',
          difficulty: 'mid',
          round_type: 'technical',
          completion_criteria: '1 evaluated answer today',
          completed: streakStats.practiced_today,
          is_introductory: true,
        },
      ],
    };
  }

  const topicScores = {};
  for (const e of evals) {
    const t = e.topic || 'System Architecture';
    if (!topicScores[t]) topicScores[t] = [];
    topicScores[t].push(Number(e.overall_score) || 0);
  }
  const weakest = Object.entries(topicScores)
    .map(([t, scs]) => ({ topic: t, avg: scs.reduce((a, b) => a + b, 0) / scs.length }))
    .sort((a, b) => a.avg - b.avg)[0];

  const weakTopic = weakest?.topic || 'System Architecture';
  const weakDiff = (weakest?.avg ?? 70) < 60 ? 'mid' : 'senior';

  return {
    resets_in_seconds: resetsInSeconds,
    directives: [
      {
        id: 'weak-topic-drill',
        title: `Strengthen ${weakTopic}`,
        description: `Your recorded average in ${weakTopic} is ${Math.round(weakest?.avg ?? 0)}%. Practise a focused session to improve.`,
        topic: weakTopic,
        difficulty: weakDiff,
        round_type: 'technical',
        completion_criteria: `Submit a new evaluated answer on ${weakTopic} today`,
        completed: todayEvals.some((e) => (e.topic || '').toLowerCase() === weakTopic.toLowerCase()),
        is_introductory: false,
      },
      {
        id: 'high-bar-today',
        title: 'Score >= 80% on an Evaluated Question Today',
        description: 'Demonstrate accuracy, completeness, and clear reasoning in a live evaluated answer.',
        topic: weakTopic,
        difficulty: 'senior',
        round_type: 'technical',
        completion_criteria: '1 evaluated answer with score >= 80% today',
        completed: hasHighToday,
        is_introductory: false,
      },
    ],
  };
}

router.get('/achievements', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const now = new Date();

  await evaluateAndUnlockAchievements({ userId, now });

  const achievementsColl = getCollection('achievements');
  const evaluationsColl = getCollection('evaluations');
  const [userAchievements, evals, xpSummary, streakStats] = await Promise.all([
    achievementsColl.find({ user_id: userId, achievement_key: { $exists: true } }).toArray(),
    evaluationsColl.find({ user_id: userId }).toArray(),
    getUserXpSummary(userId),
    calculateStreakStats(userId, now),
  ]);

  const unlockedKeys = new Map(userAchievements.map((a) => [a.achievement_key, a.earned_at]));
  const achievementsList = ALL_ACHIEVEMENTS.map((ach) => {
    const isUnlocked = unlockedKeys.has(ach.key);
    return {
      key: ach.key,
      title: ach.title,
      description: ach.description,
      category: ach.category,
      xp_reward: ach.xp_reward,
      icon: ach.icon,
      unlocked: isUnlocked,
      earned_at: isUnlocked ? unlockedKeys.get(ach.key) : null,
    };
  });

  const { resets_in_seconds, directives } = buildInteractiveDirectives({
    user: req.user,
    evals,
    streakStats,
    now,
  });

  res.json({
    total_xp: xpSummary.total_xp,
    level: xpSummary.level,
    next_level_xp: xpSummary.next_level_xp,
    level_progress_percentage: xpSummary.level_progress_percentage,
    recent_xp_transactions: xpSummary.recent_transactions,
    streak_days: streakStats.current_streak,
    longest_streak: streakStats.longest_streak,
    practiced_today: streakStats.practiced_today,
    recent_practice_days: streakStats.recent_days,
    streak_policy: streakStats.policy,
    resets_in_seconds,
    directives,
    achievements: achievementsList,
  });
}));

router.get('/streak', requireAuth, asyncHandler(async (req, res) => {
  const streakStats = await calculateStreakStats(req.user.id, new Date());
  res.json(streakStats);
}));

export default router;
