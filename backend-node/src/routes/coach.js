import { Router } from 'express';
import { getCollection } from '../db/mongodb.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.get('/', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const user = req.user;
  const targetRole = user.profile?.target_role || 'Software Engineer';
  const targetLevel = user.profile?.target_level || 'Mid/Senior';

  const evaluationsColl = getCollection('evaluations');
  const evals = await evaluationsColl.find({ user_id: userId }).toArray();

  if (evals.length === 0) {
    return res.json({
      has_history: false,
      prescription: {
        ref_id: 'GENERAL-BASELINE',
        title: `General Baseline for ${targetRole}`,
        description:
          'You have no completed evaluation history yet. These are general starter recommendations tailored to your target role—complete a mock interview to unlock history-based coaching.',
        focus_topics: ['System Architecture', 'Concurrency & Locks'],
        recommended_difficulty: 'mid',
        estimated_mins: 10,
        scenarios_count: 5,
        impact: 'General Starter Recommendation',
        history_based: false,
        rationale:
          'No prior interview evaluations were found. Completing a baseline session establishes real performance metrics.',
      },
      historical_diagnostic: {
        completed_interviews: 0,
        average_score: null,
        detected_weaknesses: [],
        needs_baseline: true,
      },
      drills: [
        {
          id: 'drill-1',
          title: 'Database Indexing & B+ Trees',
          topic: 'Database Indexing & B+ Trees',
          difficulty: 'Mid',
          time_mins: 10,
          reason: `General foundational drill for ${targetRole}.`,
        },
        {
          id: 'drill-2',
          title: 'Concurrency & Locks',
          topic: 'Concurrency & Locks',
          difficulty: 'Senior',
          time_mins: 12,
          reason: 'General systems drill covering thread safety and synchronization.',
        },
        {
          id: 'drill-3',
          title: 'Distributed Transactions & Sagas',
          topic: 'Distributed Transactions & Sagas',
          difficulty: 'Senior',
          time_mins: 15,
          reason: 'General architecture drill for service-to-service consistency.',
        },
      ],
      target_role: targetRole,
      target_level: targetLevel,
    });
  }

  const topicScores = {};
  for (const e of evals) {
    const t = e.topic || 'System Architecture';
    if (!topicScores[t]) topicScores[t] = [];
    topicScores[t].push(Number(e.overall_score) || 0);
  }

  const sortedTopics = Object.entries(topicScores)
    .map(([t, scs]) => ({ topic: t, avg: Math.round((scs.reduce((a, b) => a + b, 0) / scs.length) * 10) / 10 }))
    .sort((a, b) => a.avg - b.avg);

  const weakest = sortedTopics[0]?.topic || 'System Architecture';
  const weakestAvg = sortedTopics[0]?.avg ?? 0;
  const overallAvg = Math.round((evals.reduce((a, e) => a + (Number(e.overall_score) || 0), 0) / evals.length) * 10) / 10;

  res.json({
    has_history: true,
    prescription: {
      ref_id: 'HISTORY-DRILL',
      title: `Strengthen ${weakest}`,
      description: `Based on ${evals.length} recorded evaluation(s) for ${targetRole}, ${weakest} has your lowest average score (${weakestAvg}%).`,
      focus_topics: [weakest],
      recommended_difficulty: weakestAvg < 60 ? 'mid' : 'senior',
      estimated_mins: 12,
      scenarios_count: 3,
      impact: 'History-Based Remediation',
      history_based: true,
      rationale: `Derived directly from your recorded evaluation scores across ${sortedTopics.length} topic(s).`,
    },
    historical_diagnostic: {
      completed_interviews: evals.length,
      average_score: overallAvg,
      detected_weaknesses: sortedTopics.filter((t) => t.avg < 75).map((t) => t.topic).slice(0, 3),
      needs_baseline: false,
    },
    drills: sortedTopics.slice(0, 3).map((item, idx) => ({
      id: `drill-${idx + 1}`,
      title: `Practice: ${item.topic}`,
      topic: item.topic,
      difficulty: item.avg < 60 ? 'Mid' : 'Senior',
      time_mins: 12,
      reason: `Recorded average score: ${item.avg}% across your evaluated answers.`,
    })),
    target_role: targetRole,
    target_level: targetLevel,
  });
}));

export default router;
