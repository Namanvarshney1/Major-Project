import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import express from 'express';
import { config, validateProductionConfig } from '../src/config.js';
import { app, centralErrorHandler } from '../src/app.js';
import { connectToDatabase, closeDatabaseConnection, getCollection } from '../src/db/mongodb.js';
import { asyncHandler } from '../src/utils/asyncHandler.js';

let server;
let baseUrl;
let tokenA = '';
let userAId = '';
let tokenB = '';
let userBId = '';
let interviewAId = '';
let questionAId = '';

before(async () => {
  process.env.NODE_ENV = 'test';
  config.environment = 'test';
  await connectToDatabase(true);
  server = app.listen(0);
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;

  // Register User A
  const resA = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'User Delete Alpha',
      email: 'delete.alpha@example.com',
      password: 'AlphaPassword123!',
    }),
  });
  const dataA = await resA.json();
  tokenA = dataA.access_token;
  userAId = dataA.user.id;

  // Register User B
  const resB = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'User Keep Beta',
      email: 'keep.beta@example.com',
      password: 'BetaPassword123!',
    }),
  });
  const dataB = await resB.json();
  tokenB = dataB.access_token;
  userBId = dataB.user.id;

  // Create 2 interviews + questions + answers + evaluations + achievements + practice_activity for User A
  for (let i = 0; i < 2; i++) {
    const intRes = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        job_role: 'Backend Engineer',
        total_questions: 2,
        selected_topics: ['Concurrency', 'Databases'],
      }),
    });
    const intData = await intRes.json();
    if (i === 0) {
      interviewAId = intData.id;
      questionAId = intData.questions[0].id;
    }

    await fetch(`${baseUrl}/api/v1/interviews/${intData.id}/questions/${intData.questions[0].id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        answer_text: 'Thread pools and non-blocking event loops improve I/O scalability significantly.',
        time_spent_seconds: 30,
      }),
    });
  }

  // Add second achievement and second practice activity for User A
  await getCollection('achievements').insertOne({
    user_id: userAId,
    achievement_key: 'streak_3_days',
    earned_at: new Date(),
  });
  await getCollection('practice_activity').insertOne({
    user_id: userAId,
    date: '2026-12-12',
    questions_completed: 2,
    xp_awarded: 150,
  });

  // Create interview + answer + evaluation + activity for User B
  const intBRes = await fetch(`${baseUrl}/api/v1/interviews/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({
      job_role: 'Frontend Engineer',
      total_questions: 2,
      selected_topics: ['React', 'Performance'],
    }),
  });
  const intBData = await intBRes.json();
  await fetch(`${baseUrl}/api/v1/interviews/${intBData.id}/questions/${intBData.questions[0].id}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({
      answer_text: 'Memoization and virtualized lists reduce unnecessary DOM reconciliation overhead.',
      time_spent_seconds: 25,
    }),
  });
});

after(async () => {
  config.environment = 'test';
  config.rateLimitPerMinute = 60;
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeDatabaseConnection();
});

describe('Phase E: Account Deletion, Authorization, Security, CORS & Error Handling', () => {
  it('enforces authorization & IDOR protection across protected routes', async () => {
    // Unauthenticated access to protected modules rejected
    for (const path of [
      '/api/v1/dashboard/',
      '/api/v1/coach/',
      '/api/v1/analytics/dna',
      '/api/v1/analytics/skill-tree',
      '/api/v1/gamification/achievements',
      '/api/v1/history/',
    ]) {
      const res = await fetch(`${baseUrl}${path}`);
      assert.strictEqual(res.status, 401, `Expected 401 for unauthenticated ${path}`);
    }

    // Cross-user IDOR attempts by User B against User A's interview/question/evaluation/report
    const readOther = await fetch(`${baseUrl}/api/v1/interviews/${interviewAId}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(readOther.status, 403);

    const saveOther = await fetch(`${baseUrl}/api/v1/interviews/${interviewAId}/questions/${questionAId}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ answer_text: 'Hijack' }),
    });
    assert.strictEqual(saveOther.status, 403);

    const evalOther = await fetch(`${baseUrl}/api/v1/interviews/${interviewAId}/questions/${questionAId}/evaluation`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(evalOther.status, 403);

    const reportOther = await fetch(`${baseUrl}/api/v1/interviews/${interviewAId}/report`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(reportOther.status, 403);

    // Invalid ObjectId handled cleanly with 400
    const badId = await fetch(`${baseUrl}/api/v1/interviews/not-an-object-id`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(badId.status, 400);
  });

  it('rejects account deletion when unauthenticated, missing DELETE confirmation, or wrong password', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation: 'DELETE', password: 'AlphaPassword123!' }),
    });
    assert.strictEqual(unauth.status, 401);

    const badConfirm = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ confirmation: 'delete', password: 'AlphaPassword123!' }),
    });
    assert.strictEqual(badConfirm.status, 422);

    const wrongPwd = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ confirmation: 'DELETE', password: 'WrongPassword!' }),
    });
    assert.strictEqual(wrongPwd.status, 403);

    // User A still exists with records intact
    const meStill = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(meStill.status, 200);
  });

  it('deletes user and ALL associated records across collections while keeping User B intact', async () => {
    // Seed achievements & practice_activity records for User A to verify cascade deletion
    await getCollection('achievements').insertOne({ user_id: userAId, type: 'total_xp', value: 100 });
    await getCollection('achievements').insertOne({ user_id: userAId, achievement_key: 'test_badge_1', title: 'Test' });
    await getCollection('practice_activity').insertOne({ user_id: userAId, date: '2026-12-24', questions_completed: 1 });
    await getCollection('practice_activity').insertOne({ user_id: userAId, date: '2026-12-25', questions_completed: 1 });

    // Verify User A has multiple records before deletion
    assert.strictEqual(await getCollection('interviews').countDocuments({ user_id: userAId }), 2);
    assert.strictEqual(await getCollection('questions').countDocuments({ user_id: userAId }), 4);
    assert.strictEqual(await getCollection('answers').countDocuments({ user_id: userAId }), 2);
    assert.strictEqual(await getCollection('evaluations').countDocuments({ user_id: userAId }), 2);
    assert.ok((await getCollection('achievements').countDocuments({ user_id: userAId })) >= 2);
    assert.ok((await getCollection('practice_activity').countDocuments({ user_id: userAId })) >= 2);

    const delRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        confirmation: 'DELETE',
        password: 'AlphaPassword123!',
      }),
    });

    assert.strictEqual(delRes.status, 200);
    const delData = await delRes.json();
    assert.strictEqual(delData.success, true);
    assert.strictEqual(delData.deleted_counts.interviews, 2);
    assert.strictEqual(delData.deleted_counts.questions, 4);
    assert.strictEqual(delData.deleted_counts.answers, 2);
    assert.strictEqual(delData.deleted_counts.evaluations, 2);

    // Confirm ZERO records remain for User A across every collection
    assert.strictEqual(await getCollection('users').findOne({ email: 'delete.alpha@example.com' }), null);
    for (const coll of ['interviews', 'questions', 'answers', 'evaluations', 'achievements', 'practice_activity']) {
      const remaining = await getCollection(coll).countDocuments({ user_id: userAId });
      assert.strictEqual(remaining, 0, `Expected 0 remaining ${coll} for deleted user`);
    }

    // Deleted-user JWT is rejected on subsequent calls
    const afterMe = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(afterMe.status, 401);

    // User B and all User B records remain completely untouched
    const betaMe = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(betaMe.status, 200);
    assert.strictEqual(await getCollection('interviews').countDocuments({ user_id: userBId }), 1);
    assert.strictEqual(await getCollection('questions').countDocuments({ user_id: userBId }), 2);
    assert.strictEqual(await getCollection('answers').countDocuments({ user_id: userBId }), 1);
    assert.strictEqual(await getCollection('evaluations').countDocuments({ user_id: userBId }), 1);
  });

  it('rejects insecure default secrets and mock DB in production configuration validation', () => {
    assert.throws(() => {
      validateProductionConfig({
        environment: 'production',
        jwtSecret: 'preppulse-super-secure-production-jwt-secret-key-32chars-min!',
        internalServiceSecret: 'valid-32-char-random-internal-secret-value-1234',
        mongodbUri: 'mongodb://db:27017',
        allowMockDb: false,
        corsOrigins: ['https://preppulse.example.com'],
      });
    }, /JWT_SECRET_KEY/);

    assert.throws(() => {
      validateProductionConfig({
        environment: 'production',
        jwtSecret: 'a-very-strong-unique-production-jwt-secret-key-9999',
        internalServiceSecret: 'preppulse-internal-ai-service-secret-token-key-32chars',
        mongodbUri: 'mongodb://db:27017',
        allowMockDb: false,
        corsOrigins: ['https://preppulse.example.com'],
      });
    }, /INTERNAL_SERVICE_SECRET/);

    assert.throws(() => {
      validateProductionConfig({
        environment: 'production',
        jwtSecret: 'a-very-strong-unique-production-jwt-secret-key-9999',
        internalServiceSecret: 'a-very-strong-unique-production-internal-secret-9999',
        mongodbUri: 'mongodb://db:27017',
        allowMockDb: true,
        corsOrigins: ['https://preppulse.example.com'],
      });
    }, /ALLOW_MOCK_DB/);

    assert.doesNotThrow(() => {
      validateProductionConfig({
        environment: 'production',
        jwtSecret: 'a-very-strong-unique-production-jwt-secret-key-9999',
        internalServiceSecret: 'a-very-strong-unique-production-internal-secret-9999',
        mongodbUri: 'mongodb://db:27017',
        allowMockDb: false,
        corsOrigins: ['https://preppulse.example.com'],
      });
    });
  });

  it('allows configured CORS origins (including PATCH) and rejects untrusted origins', async () => {
    const allowedRes = await fetch(`${baseUrl}/api/v1/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.strictEqual(allowedRes.status, 200);
    assert.strictEqual(allowedRes.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const preflightRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'PATCH',
      },
    });
    assert.ok(preflightRes.status === 204 || preflightRes.status === 200);
    assert.ok((preflightRes.headers.get('access-control-allow-methods') || '').includes('PATCH'));

    const rejectedRes = await fetch(`${baseUrl}/api/v1/health`, {
      headers: { Origin: 'https://malicious-site.example.com' },
    });
    assert.strictEqual(rejectedRes.status, 403);
    assert.strictEqual(rejectedRes.headers.get('access-control-allow-origin'), null);
  });

  it('enforces authentication rate limiting on login/register', async () => {
    const prevLimit = config.rateLimitPerMinute;
    config.rateLimitPerMinute = 3;
    try {
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'keep.beta@example.com', password: 'WrongPassword!' }),
        });
        assert.strictEqual(res.status, 401);
      }

      const limitedRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'keep.beta@example.com', password: 'WrongPassword!' }),
      });
      assert.strictEqual(limitedRes.status, 429);
      assert.ok(limitedRes.headers.get('retry-after'));
    } finally {
      config.rateLimitPerMinute = prevLimit;
    }
  });

  it('handles malformed JSON and sanitizes 500 errors without leaking internals in production', async () => {
    const badJsonRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email": "broken',
    });
    assert.strictEqual(badJsonRes.status, 400);
    const badJsonData = await badJsonRes.json();
    assert.ok(badJsonData.detail.toLowerCase().includes('invalid json'));

    // Verify centralized async error middleware sanitization on a temporary test route
    const testApp = express();
    testApp.get('/boom', asyncHandler(async () => {
      throw new Error('mongodb://admin:supersecret@cluster0.mongodb.net failed');
    }));
    testApp.use(centralErrorHandler);

    const prevEnv = config.environment;
    config.environment = 'production';
    const errServer = testApp.listen(0);
    try {
      const errPort = errServer.address().port;
      const errRes = await fetch(`http://127.0.0.1:${errPort}/boom`);
      assert.strictEqual(errRes.status, 500);
      const errData = await errRes.json();
      assert.strictEqual(errData.detail, 'An internal server error occurred. Please try again later.');
      assert.strictEqual(JSON.stringify(errData).includes('supersecret'), false);
    } finally {
      config.environment = prevEnv;
      await new Promise((resolve) => errServer.close(resolve));
    }
  });
});
