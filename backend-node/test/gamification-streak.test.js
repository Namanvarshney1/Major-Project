import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.ENVIRONMENT = 'test';
process.env.ALLOW_MOCK_DB = 'true';
process.env.PYTHON_AI_SERVICE_URL = 'http://127.0.0.1:59994';

import { connectToDatabase, getCollection, closeDatabaseConnection } from '../src/db/mongodb.js';
import {
  awardXp,
  getUserXpSummary,
  recordQualifyingPracticeDay,
  calculateStreakStats,
  evaluateAndUnlockAchievements,
} from '../src/services/gamificationService.js';
import { app } from '../src/app.js';

describe('Genuine Gamification, Streak, XP Ledger & Zero-Fake-Data Suite', () => {
  let server;
  let baseUrl;

  before(async () => {
    await connectToDatabase(true);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await closeDatabaseConnection();
  });

  it('new user begins with 0 XP, 0 streak, 0 interviews, empty velocity chart, and 0 unlocked achievements', async () => {
    const email = `fresh.${Date.now()}@example.com`;
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Fresh Candidate', email, password: 'ValidPassword123!' }),
    });
    assert.strictEqual(regRes.status, 201);
    const { access_token: token } = await regRes.json();

    const dashRes = await fetch(`${baseUrl}/api/v1/dashboard/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.strictEqual(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.strictEqual(dash.interviews_completed, 0);
    assert.strictEqual(dash.average_score, null);
    assert.strictEqual(dash.total_xp, 0);
    assert.strictEqual(dash.level, 1);
    assert.strictEqual(dash.streak_days, 0);
    assert.strictEqual(dash.longest_streak, 0);
    assert.strictEqual(dash.velocity_chart.length, 0);
    assert.strictEqual(dash.improving_competency, null);
    assert.strictEqual(dash.weakest_anchor, null);

    const achRes = await fetch(`${baseUrl}/api/v1/gamification/achievements`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.strictEqual(achRes.status, 200);
    const ach = await achRes.json();
    assert.strictEqual(ach.total_xp, 0);
    assert.strictEqual(ach.streak_days, 0);
    assert.strictEqual(ach.longest_streak, 0);
    assert.strictEqual(ach.achievements.filter((a) => a.unlocked).length, 0);
    assert.ok(Array.isArray(ach.directives) && ach.directives.length >= 1);
    assert.strictEqual(ach.directives[0].is_introductory, true);
  });

  it('prevents duplicate XP awards for identical idempotency keys', async () => {
    const userId = `xp_user_${Date.now()}`;
    const r1 = await awardXp({
      userId,
      sourceActivity: 'question_eval:int1:q1',
      rewardType: 'answer_evaluation',
      amount: 120,
      idempotencyKey: `eval:${userId}:int1:q1`,
    });
    const r2 = await awardXp({
      userId,
      sourceActivity: 'question_eval:int1:q1',
      rewardType: 'answer_evaluation',
      amount: 120,
      idempotencyKey: `eval:${userId}:int1:q1`,
    });

    assert.strictEqual(r1.awarded, true);
    assert.strictEqual(r2.awarded, false);
    assert.strictEqual(r2.duplicate, true);

    const summary = await getUserXpSummary(userId);
    assert.strictEqual(summary.total_xp, 120);
    assert.strictEqual(summary.transactions_count, 1);
  });

  it('calculates consecutive-day streaks accurately and resets after a missed day', async () => {
    const userId = `streak_user_${Date.now()}`;
    // 3 consecutive days ending 2026-12-25
    await recordQualifyingPracticeDay({ userId, dateKey: '2026-12-23', questionsCompleted: 2 });
    await recordQualifyingPracticeDay({ userId, dateKey: '2026-12-24', questionsCompleted: 1 });
    // Multiple sessions on same day still count once
    await recordQualifyingPracticeDay({ userId, dateKey: '2026-12-25', questionsCompleted: 1 });
    await recordQualifyingPracticeDay({ userId, dateKey: '2026-12-25', interviewsCompleted: 1 });

    const active = await calculateStreakStats(userId, new Date('2026-12-25T15:00:00Z'));
    assert.strictEqual(active.current_streak, 3);
    assert.strictEqual(active.longest_streak, 3);
    assert.strictEqual(active.practiced_today, true);

    // Missed 2026-12-26 -> checked on 2026-12-27 -> current_streak resets to 0, longest_streak stays 3
    const afterMiss = await calculateStreakStats(userId, new Date('2026-12-27T10:00:00Z'));
    assert.strictEqual(afterMiss.current_streak, 0);
    assert.strictEqual(afterMiss.longest_streak, 3);
    assert.strictEqual(afterMiss.practiced_today, false);
  });

  it('unlocks achievements automatically when conditions are met without duplicate rewards', async () => {
    const userId = `ach_user_${Date.now()}`;
    const interviewsColl = getCollection('interviews');
    const evalsColl = getCollection('evaluations');
    const answersColl = getCollection('answers');

    const intRes = await interviewsColl.insertOne({
      user_id: userId,
      status: 'completed',
      report: { answered_questions: 1 },
      created_at: new Date('2026-12-25T10:00:00Z'),
    });
    const intId = intRes.insertedId.toString();

    await evalsColl.insertOne({
      user_id: userId,
      interview_id: intId,
      question_id: 'q_fast_90',
      topic: 'Concurrency & Locks',
      technical_accuracy: 92,
      overall_score: 88,
      is_fallback: false,
      created_at: new Date('2026-12-25T10:05:00Z'),
    });
    await answersColl.insertOne({
      user_id: userId,
      interview_id: intId,
      question_id: 'q_fast_90',
      time_spent_seconds: 120,
    });

    const unlocked1 = await evaluateAndUnlockAchievements({ userId, now: new Date('2026-12-25T10:06:00Z') });
    assert.ok(unlocked1.includes('first_interview_complete'));
    assert.ok(unlocked1.includes('high_accuracy_90'));
    assert.ok(unlocked1.includes('speedy_synthesizer'));
    assert.ok(!unlocked1.includes('concurrency_specialist')); // Only 1 concurrency question, needs 5

    // Second run must be idempotent
    const unlocked2 = await evaluateAndUnlockAchievements({ userId, now: new Date('2026-12-25T10:07:00Z') });
    assert.strictEqual(unlocked2.length, 0);

    const summary = await getUserXpSummary(userId);
    assert.strictEqual(summary.total_xp, 200 + 500 + 250);
  });
});
