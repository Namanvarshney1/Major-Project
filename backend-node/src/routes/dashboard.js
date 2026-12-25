import { Router } from 'express';
import { getCollection } from '../db/mongodb.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { getUserXpSummary, calculateStreakStats } from '../services/gamificationService.js';

const router = Router();

router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const user = req.user;
  const targetRole = user.profile?.target_role || 'Software Engineer';
  const targetLevel = user.profile?.target_level || 'Mid/Senior';

  const interviewsColl = getCollection('interviews');
  const evaluationsColl = getCollection('evaluations');
  const answersColl = getCollection('answers');

  const [completedInterviews, allEvals, allAnswers, recentSessions, activeSession, xpSummary, streakStats] =
    await Promise.all([
      interviewsColl.find({ user_id: userId, status: 'completed' }).toArray(),
      evaluationsColl.find({ user_id: userId }).toArray(),
      answersColl.find({ user_id: userId }).toArray(),
      interviewsColl.find({ user_id: userId }).sort({ created_at: -1 }).limit(5).toArray(),
      interviewsColl.findOne({ user_id: userId, status: 'in_progress' }),
      getUserXpSummary(userId),
      calculateStreakStats(userId, new Date()),
    ]);

  const completedCount = completedInterviews.length;

  let avgScore = null;
  if (completedCount > 0) {
    const scores = completedInterviews
      .map((i) => i.final_score)
      .filter((s) => typeof s === 'number' && !Number.isNaN(s));
    if (scores.length > 0) {
      avgScore = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
    }
  } else if (allEvals.length > 0) {
    avgScore = Math.round((allEvals.reduce((acc, e) => acc + (Number(e.overall_score) || 0), 0) / allEvals.length) * 10) / 10;
  }

  const totalPracticeSeconds = allAnswers.reduce((sum, a) => sum + (Number(a.time_spent_seconds) || 0), 0);

  let formattedActive = null;
  if (activeSession) {
    formattedActive = {
      id: activeSession._id.toString(),
      job_role: activeSession.job_role || targetRole,
      topics: (activeSession.selected_topics || []).slice(0, 2).join(', '),
      current_question: (activeSession.current_question_index || 0) + 1,
      total_questions: activeSession.total_questions || 5,
    };
  }

  const topicScores = {};
  for (const e of allEvals) {
    const t = e.topic || 'General';
    if (!topicScores[t]) topicScores[t] = [];
    topicScores[t].push(Number(e.overall_score) || 0);
  }

  let strongestTopic = null;
  let weakestTopic = null;
  let weakestAvg = null;
  if (Object.keys(topicScores).length > 0) {
    const sorted = Object.entries(topicScores)
      .map(([t, scs]) => ({ topic: t, avg: Math.round((scs.reduce((a, b) => a + b, 0) / scs.length) * 10) / 10 }))
      .sort((a, b) => a.avg - b.avg);
    weakestTopic = sorted[0].topic;
    weakestAvg = sorted[0].avg;
    strongestTopic = sorted[sorted.length - 1].topic;
  }

  const formattedRecent = recentSessions.map((s) => {
    const sc = s.final_score;
    const isCompleted = s.status === 'completed';
    const label = isCompleted && typeof sc === 'number'
      ? `${Math.round(sc)}%`
      : s.status === 'expired'
        ? 'Expired'
        : 'In Progress';
    const ts = s.created_at instanceof Date
      ? s.created_at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      : 'Recent';
    return {
      id: s._id.toString(),
      role: s.job_role || targetRole,
      topics: (s.selected_topics || ['General']).join(', '),
      mode: (s.round_type || s.interview_type || 'technical').toUpperCase(),
      completion: `${s.answered_questions ?? s.current_question_index ?? 0} / ${s.total_questions || 5}`,
      timestamp: ts,
      result: label,
      status: s.status || 'in_progress',
    };
  });

  // Real velocity chart points strictly from recorded evaluations (empty if none)
  const velocityChart = allEvals
    .slice(-10)
    .map((ev, idx) => ({
      date: ev.created_at instanceof Date
        ? ev.created_at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
        : `Eval ${idx + 1}`,
      score: Math.round(Number(ev.overall_score) || 0),
      topic: ev.topic || 'General',
    }));

  const aiCoachPrescription = weakestTopic
    ? {
        ref_id: 'HISTORY-FOCUS',
        title: `Strengthen ${weakestTopic}`,
        description: `Based on your recorded evaluations, ${weakestTopic} has an average score of ${weakestAvg}%. Complete a focused drill to reinforce this area.`,
        topic: weakestTopic,
        difficulty: weakestAvg < 60 ? 'mid' : 'senior',
        estimated_mins: 10,
        scenarios_count: 3,
        impact: 'History-Based Remediation',
        history_based: true,
      }
    : {
        ref_id: 'BASELINE-START',
        title: `Start Your ${targetRole} Baseline`,
        description: 'Complete your first mock interview to generate real competency scores, performance trends, and personalized coaching.',
        topic: 'System Architecture',
        difficulty: 'mid',
        estimated_mins: 10,
        scenarios_count: 3,
        impact: 'Starter Recommendation',
        history_based: false,
      };

  res.json({
    user_name: user.name,
    target_role: targetRole,
    target_level: targetLevel,
    streak_days: streakStats.current_streak,
    longest_streak: streakStats.longest_streak,
    practiced_today: streakStats.practiced_today,
    interviews_completed: completedCount,
    evaluations_count: allEvals.length,
    average_score: avgScore,
    total_practice_seconds: totalPracticeSeconds,
    improving_competency: strongestTopic,
    weakest_anchor: weakestTopic,
    active_session: formattedActive,
    ai_coach_prescription: aiCoachPrescription,
    recent_evaluations: formattedRecent,
    velocity_chart: velocityChart,
    total_xp: xpSummary.total_xp,
    level: xpSummary.level,
  });
}));

export default router;
