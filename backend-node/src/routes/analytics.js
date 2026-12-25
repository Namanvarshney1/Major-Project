import { Router } from 'express';
import { getCollection } from '../db/mongodb.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.get('/dna', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const evaluationsColl = getCollection('evaluations');
  const evals = await evaluationsColl.find({ user_id: userId }).toArray();

  if (evals.length === 0) {
    return res.json({
      has_history: false,
      overall_readiness: null,
      cohort_percentile: null,
      learning_metrics_disclaimer:
        'Complete at least one evaluated interview to generate your Interview DNA profile from actual evaluation records.',
      dimension_scores: {},
      topic_breakdown: [],
      strengths_summary: [],
      growth_areas: [],
    });
  }

  const avgField = (key) =>
    Math.round((evals.reduce((a, e) => a + (Number(e[key]) || 0), 0) / evals.length) * 10) / 10;

  const accuracy = avgField('technical_accuracy');
  const relevance = avgField('relevance');
  const completeness = avgField('completeness');
  const clarity = avgField('clarity');
  const composite = avgField('overall_score');

  const topicScores = {};
  const strengthsSet = [];
  const gapsSet = [];
  for (const ev of evals) {
    const t = ev.topic || 'System Architecture';
    if (!topicScores[t]) topicScores[t] = [];
    topicScores[t].push(Number(ev.overall_score) || 0);

    for (const s of ev.strengths || []) {
      if (s && !strengthsSet.includes(s)) strengthsSet.push(s);
    }
    for (const g of ev.missing_concepts || []) {
      if (g && !gapsSet.includes(g)) gapsSet.push(g);
    }
  }

  const topic_breakdown = Object.entries(topicScores).map(([t, scs]) => {
    const sc = Math.round((scs.reduce((a, b) => a + b, 0) / scs.length) * 10) / 10;
    const status = sc >= 85 ? 'Proficient' : sc >= 70 ? 'Practising' : 'Needs Review';
    return { topic: t, score: sc, status };
  });

  res.json({
    has_history: true,
    overall_readiness: composite,
    cohort_percentile: null,
    learning_metrics_disclaimer:
      'These scores represent learning indicators derived from your actual evaluation history, not absolute measures of employability.',
    dimension_scores: {
      'Technical Accuracy': accuracy,
      'Relevance': relevance,
      'Completeness': completeness,
      'Clarity & Structure': clarity,
    },
    topic_breakdown,
    strengths_summary: strengthsSet.slice(0, 4),
    growth_areas: gapsSet.slice(0, 4),
  });
}));

router.get('/skill-tree', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.user.id;
  const evaluationsColl = getCollection('evaluations');
  const evals = await evaluationsColl.find({ user_id: userId }).toArray();

  const buckets = {
    foundations: [],
    oop: [],
    collections: [],
    concurrency: [],
    jvm: [],
    distributed: [],
    frameworks: [],
  };

  for (const ev of evals) {
    const t = (ev.topic || '').toLowerCase();
    const sc = Number(ev.overall_score) || 0;
    if (t.includes('concurrency') || t.includes('lock') || t.includes('thread') || t.includes('async')) {
      buckets.concurrency.push(sc);
    } else if (t.includes('jvm') || t.includes('gc') || t.includes('memory')) {
      buckets.jvm.push(sc);
    } else if (t.includes('distribut') || t.includes('saga') || t.includes('database') || t.includes('index') || t.includes('cach')) {
      buckets.distributed.push(sc);
    } else if (t.includes('spring') || t.includes('api') || t.includes('micro') || t.includes('event') || t.includes('kafka')) {
      buckets.frameworks.push(sc);
    } else if (t.includes('oop') || t.includes('solid') || t.includes('design')) {
      buckets.oop.push(sc);
    } else if (t.includes('collect') || t.includes('data struct') || t.includes('algorithm')) {
      buckets.collections.push(sc);
    } else {
      buckets.foundations.push(sc);
    }
  }

  const buildNode = (id, name, category, key, prerequisites) => {
    const scores = buckets[key] || [];
    if (scores.length === 0) {
      return {
        id,
        name,
        category,
        status: 'not_started',
        assessed: false,
        score: null,
        completed_sessions: 0,
        prerequisites,
      };
    }
    const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
    const status = avg >= 80 ? 'proficient' : avg >= 60 ? 'practising' : 'needs_practice';
    return {
      id,
      name,
      category,
      status,
      assessed: true,
      score: avg,
      completed_sessions: scores.length,
      prerequisites,
    };
  };

  const nodes = [
    buildNode('java_basics', 'Core Language & Fundamentals', 'Foundations', 'foundations', []),
    buildNode('oop_design', 'OOP & SOLID Architecture', 'Foundations', 'oop', ['java_basics']),
    buildNode('collections', 'Data Structures & Algorithms', 'Core Data Structures', 'collections', ['oop_design']),
    buildNode('concurrency', 'Concurrency, Locks & Async I/O', 'High Concurrency', 'concurrency', ['collections']),
    buildNode('jvm_internals', 'Runtime Memory & GC Tuning', 'Systems & Runtime', 'jvm', ['concurrency']),
    buildNode('distributed_tx', 'Distributed Systems & Databases', 'Distributed Systems', 'distributed', ['jvm_internals']),
    buildNode('spring_boot_microservices', 'APIs, Events & Resiliency Patterns', 'Frameworks & Production', 'frameworks', ['concurrency']),
  ];

  const assessedNodes = nodes.filter((n) => n.assessed).length;
  const proficientNodes = nodes.filter((n) => n.status === 'proficient').length;
  const overallProgress = Math.round((proficientNodes / nodes.length) * 1000) / 10;

  res.json({
    track_name: req.user.profile?.target_role || 'Backend & Distributed Systems Engineer',
    overall_progress: overallProgress,
    assessed_nodes: assessedNodes,
    total_nodes: nodes.length,
    nodes,
  });
}));

export default router;
