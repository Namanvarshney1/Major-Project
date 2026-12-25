import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { ObjectId } from 'mongodb';
import { config } from '../src/config.js';
import { app } from '../src/app.js';
import { connectToDatabase, closeDatabaseConnection, getCollection } from '../src/db/mongodb.js';
import { aiServiceClient } from '../src/services/aiService.js';

let server;
let baseUrl;
let stubAiServer;
let prevAiUrl;
let prevConfigAiUrl;
let prevSecret;
let aiMode = 'normal'; // 'normal' | 'error' | 'malformed' | 'incomplete_questions'
let aiEvalCalls = 0;
let aiDebriefCalls = 0;

let tokenA = '';
let userIdA = '';
let tokenB = '';

async function createUser(name, email, password = 'StrongPassword123!') {
  const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  assert.strictEqual(res.status, 201);
  return res.json();
}

before(async () => {
  process.env.NODE_ENV = 'test';
  config.environment = 'test';
  await connectToDatabase(true);

  stubAiServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const secret = req.headers['x-internal-secret'];
      if (secret !== config.internalServiceSecret) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ detail: 'Forbidden' }));
      }
      if (aiMode === 'error') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ detail: 'Upstream AI failure' }));
      }
      const parsed = body ? JSON.parse(body) : {};

      if (req.url === '/internal/ai/generate-questions') {
        if (aiMode === 'incomplete_questions') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            questions: [
              { order: 1, topic: parsed.topics?.[0] || 'Core', question_text: 'Explain the core design principles behind this topic in detail.' },
            ],
          }));
        }
        const total = parsed.total_questions || 1;
        const questions = Array.from({ length: total }, (_, idx) => ({
          order: idx + 1,
          topic: parsed.topics?.[idx % (parsed.topics?.length || 1)] || 'Core',
          difficulty: parsed.difficulty || 'senior',
          question_text: `Q${idx + 1}: Explain ${parsed.round_type} trade-offs for ${parsed.topics?.[idx % (parsed.topics?.length || 1)] || 'Core'} as a ${parsed.job_role}.`,
          expected_concepts: ['Core Mechanics', 'Trade-offs', 'Edge Cases'],
          evaluation_rubric: 'Clear structure and accuracy.',
          model_answer: 'SECRET_MODEL_ANSWER_SHOULD_NOT_LEAK',
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ questions, count: questions.length }));
      }

      if (req.url === '/internal/ai/evaluate-answer') {
        aiEvalCalls += 1;
        if (aiMode === 'malformed') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ garbage: true }));
        }
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            correctness_score: 86,
            relevance_score: 90,
            completeness_score: 82,
            reasoning_score: 88,
            overall_score: 86.5,
            is_relevant: true,
            strengths: ['Clear explanation of trade-offs'],
            missing_concepts: ['Failure recovery metrics'],
            feedback: 'Well-structured answer addressing the prompt.',
            improvement_suggestion: 'Mention operational failure bounds.',
            model_answer: 'Model answer specific to this question from AI stub.',
          }));
        }, 40);
        return;
      }

      if (req.url === '/internal/ai/whole-debrief') {
        aiDebriefCalls += 1;
        const transcript = parsed.transcript || [];
        const detailed = transcript.map((t) => {
          const isSkipped = t.status === 'skipped';
          const hasAnswer = !isSkipped && (t.candidate_answer || '').trim().length > 0;
          const sc = hasAnswer ? 84 : 0;
          return {
            question_id: t.question_id,
            order: t.order,
            question_text: t.question_text,
            topic: t.topic,
            candidate_answer: hasAnswer ? t.candidate_answer : '',
            score: sc,
            technical_accuracy: sc,
            relevance: sc,
            completeness: sc,
            clarity: sc,
            what_went_well: hasAnswer ? ['Solid reasoning'] : [],
            what_was_missing: hasAnswer ? ['Scale limits'] : ['Skipped or blank'],
            improvement_suggestion: hasAnswer ? 'Add metrics.' : 'Attempt this topic next time.',
            stronger_answer_example: `Model answer for ${t.topic}`,
          };
        });
        const mean = detailed.length > 0
          ? Math.round((detailed.reduce((a, q) => a + q.score, 0) / detailed.length) * 10) / 10
          : 0;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          overall_score: mean,
          performance_summary: `Evaluated ${transcript.length} questions.`,
          score_explanation: `Arithmetic mean is ${mean}/100.`,
          detailed_questions: detailed,
          strengths: ['Good structure'],
          areas_for_improvement: ['Cover edge cases'],
          strongest_topics: [transcript[0]?.topic || 'Core'],
          weakest_topics: [transcript[transcript.length - 1]?.topic || 'Core'],
          xp_earned: 500,
        }));
      }

      res.writeHead(404);
      res.end('{}');
    });
  });

  await new Promise((resolve) => stubAiServer.listen(0, '127.0.0.1', resolve));
  const aiPort = stubAiServer.address().port;

  prevAiUrl = aiServiceClient.baseUrl;
  prevConfigAiUrl = config.pythonAiServiceUrl;
  prevSecret = aiServiceClient.secret;
  aiServiceClient.baseUrl = `http://127.0.0.1:${aiPort}`;
  config.pythonAiServiceUrl = `http://127.0.0.1:${aiPort}`;
  aiServiceClient.secret = config.internalServiceSecret;

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const uA = await createUser('Part2 Candidate A', 'part2.a@example.com');
  tokenA = uA.access_token;
  userIdA = uA.user.id;
  const uB = await createUser('Part2 Candidate B', 'part2.b@example.com');
  tokenB = uB.access_token;
});

after(async () => {
  aiServiceClient.baseUrl = prevAiUrl;
  config.pythonAiServiceUrl = prevConfigAiUrl;
  aiServiceClient.secret = prevSecret;
  if (server) {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }
  if (stubAiServer) {
    stubAiServer.closeAllConnections?.();
    await new Promise((r) => stubAiServer.close(r));
  }
  await closeDatabaseConnection();
});

describe('Part 2: Mock Interview System Verification Suite (MockDb + AI HTTP Stub)', () => {
  it('validates setup inputs with readable Zod v4 error messages and round-appropriate defaults', async () => {
    // Invalid question counts (0, 11, 2.5)
    for (const badCount of [0, 11, 2.5]) {
      const res = await fetch(`${baseUrl}/api/v1/interviews/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ total_questions: badCount }),
      });
      assert.strictEqual(res.status, 422);
      const body = await res.json();
      assert.ok(Array.isArray(body.detail) && body.detail.length > 0, 'Expected readable Zod v4 validation details');
      assert.ok(body.detail[0].message);
    }

    // Invalid round & difficulty rejected
    const badRound = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ round_type: 'invalid_round' }),
    });
    assert.strictEqual(badRound.status, 422);

    const badDiff = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ difficulty: 'nightmare' }),
    });
    assert.strictEqual(badDiff.status, 422);

    // HR round with empty topics uses HR defaults (NOT technical defaults!)
    const hrRes = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        job_role: 'Frontend Developer',
        round_type: 'hr',
        difficulty: 'mid',
        selected_topics: [],
        total_questions: 2,
      }),
    });
    assert.strictEqual(hrRes.status, 201);
    const hrSession = await hrRes.json();
    assert.ok(hrSession.selected_topics.includes('Self-Introduction'));
    assert.ok(!hrSession.selected_topics.includes('Concurrency & Locks'));
  });

  it('pads incomplete AI question responses and guarantees unique 1..10 questions even with 1 topic', async () => {
    aiMode = 'incomplete_questions';
    const res = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        job_role: 'Backend Developer',
        round_type: 'technical',
        difficulty: 'senior',
        selected_topics: ['Caching'],
        total_questions: 10,
      }),
    });
    aiMode = 'normal';

    assert.strictEqual(res.status, 201);
    const session = await res.json();
    assert.strictEqual(session.questions.length, 10);
    const uniqueTexts = new Set(session.questions.map((q) => q.question_text));
    assert.strictEqual(uniqueTexts.size, 10, 'All 10 questions must be unique even for 1 topic');
    // Verify model_answer is NOT exposed before evaluation
    for (const q of session.questions) {
      assert.strictEqual(q.model_answer, undefined);
      assert.strictEqual(q.stronger_answer_example, undefined);
    }
  });

  it('prevents duplicate session creation with Idempotency-Key', async () => {
    const key = 'idem-start-12345';
    const payload = {
      job_role: 'Python Developer',
      round_type: 'technical',
      difficulty: 'mid',
      selected_topics: ['AsyncIO'],
      total_questions: 1,
    };

    const [r1, r2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/interviews/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
          'Idempotency-Key': key,
        },
        body: JSON.stringify(payload),
      }),
      fetch(`${baseUrl}/api/v1/interviews/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenA}`,
          'Idempotency-Key': key,
        },
        body: JSON.stringify(payload),
      }),
    ]);

    assert.ok([200, 201].includes(r1.status));
    assert.ok([200, 201].includes(r2.status));
    const d1 = await r1.json();
    const d2 = await r2.json();
    assert.strictEqual(d1.id, d2.id, 'Duplicate clicks with same Idempotency-Key must return same session');
  });

  it('enforces server-side timer persistence and rejects actions after expiry', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        job_role: 'Java Developer',
        round_type: 'technical',
        difficulty: 'senior',
        selected_topics: ['Core Java'],
        total_questions: 2,
        timed_mode: true,
        time_limit_mins: 5,
      }),
    });
    assert.strictEqual(createRes.status, 201);
    const session = await createRes.json();
    assert.ok(session.started_at);
    assert.ok(session.expires_at);
    assert.ok(session.remaining_seconds > 290 && session.remaining_seconds <= 300);

    // Backdate expires_at directly in MockDb to simulate time expiry
    const interviewsColl = getCollection('interviews');
    await interviewsColl.updateOne(
      { _id: new ObjectId(session.id) },
      { $set: { expires_at: new Date(Date.now() - 5000) } }
    );

    // Fetching session transitions it to expired
    const getRes = await fetch(`${baseUrl}/api/v1/interviews/${session.id}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(getRes.status, 200);
    const expiredSession = await getRes.json();
    assert.strictEqual(expiredSession.status, 'expired');
    assert.strictEqual(expiredSession.is_expired, true);
    assert.strictEqual(expiredSession.remaining_seconds, 0);

    const qId = session.questions[0].id;

    // Draft save rejected
    const saveRes = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${qId}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: 'Late draft' }),
    });
    assert.strictEqual(saveRes.status, 409);

    // Answer submission rejected
    const subRes = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${qId}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: 'Late answer after expiry' }),
    });
    assert.strictEqual(subRes.status, 409);

    // Skip rejected
    const skipRes = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/skip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ question_id: qId }),
    });
    assert.strictEqual(skipRes.status, 409);
  });

  it('runs complete 3-question E2E acceptance flow: draft, submit, concurrent dedupe, skip, end, report, history & IDOR', async () => {
    aiEvalCalls = 0;
    aiDebriefCalls = 0;

    // Create 3-question interview
    const createRes = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        job_role: 'Full Stack Developer',
        round_type: 'technical',
        difficulty: 'senior',
        selected_topics: ['React', 'Node.js', 'SQL'],
        total_questions: 3,
        timed_mode: true,
        time_limit_mins: 15,
      }),
    });
    assert.strictEqual(createRes.status, 201);
    const session = await createRes.json();
    const [q1, q2, q3] = session.questions;

    // Save draft on Q1
    const draftRes = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q1.id}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: 'Initial React draft about virtual DOM and reconciliation.' }),
    });
    assert.strictEqual(draftRes.status, 200);
    assert.strictEqual((await draftRes.json()).question_status, 'draft');

    // Empty submission rejected with 422
    const emptySub = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q1.id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: '   ' }),
    });
    assert.strictEqual(emptySub.status, 422);

    // Concurrent duplicate submission on Q1 (3 parallel requests)
    const xpBefore = (await getCollection('achievements').findOne({ user_id: userIdA, type: 'total_xp' }))?.value || 0;
    const parallelSubs = await Promise.all([1, 2, 3].map((n) =>
      fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q1.id}/answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({
          answer_text: n === 1
            ? 'React uses a Virtual DOM and fiber reconciliation to batch minimal DOM mutations efficiently.'
            : `Attempt ${n} should NOT overwrite original submitted answer.`,
        }),
      })
    ));
    for (const r of parallelSubs) {
      assert.strictEqual(r.status, 200);
    }
    assert.strictEqual(aiEvalCalls, 1, 'Concurrent duplicate submissions must only call AI evaluation ONCE');
    assert.strictEqual(
      await getCollection('evaluations').countDocuments({ interview_id: session.id, question_id: q1.id }),
      1,
      'Exactly one evaluation record must exist for Q1'
    );
    const xpAfterQ1 = (await getCollection('achievements').findOne({ user_id: userIdA, type: 'total_xp' }))?.value || 0;
    assert.ok(xpAfterQ1 > xpBefore);
    assert.strictEqual(xpAfterQ1 - xpBefore, Math.round(86.5 * 1.5), 'XP must only be awarded ONCE');

    // Stale draft cannot overwrite finalized Q1 answer
    const staleDraftRes = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q1.id}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: 'Stale draft overwriting submitted answer' }),
    });
    assert.strictEqual(staleDraftRes.status, 409);

    // Cannot skip already-submitted Q1
    const skipQ1Res = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/skip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ question_id: q1.id }),
    });
    assert.strictEqual(skipQ1Res.status, 409);

    // Draft + Skip Q2 (draft preserved, status marked skipped, NOT evaluated as completed answer)
    await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q2.id}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: 'Partial thought about event loop...' }),
    });
    const skipQ2Res = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/skip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ question_id: q2.id }),
    });
    assert.strictEqual(skipQ2Res.status, 200);
    const skipQ2Data = await skipQ2Res.json();
    assert.strictEqual(skipQ2Data.skipped_question_id, q2.id);
    assert.strictEqual(skipQ2Data.skipped_count, 1);

    // Verify GET evaluation for skipped Q2 returns skipped marker without fake score
    const evalQ2 = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q2.id}/evaluation`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(evalQ2.status, 200);
    const evalQ2Body = await evalQ2.json();
    assert.strictEqual(evalQ2Body.is_skipped, true);
    assert.strictEqual(evalQ2Body.overall_score, null);

    // Draft Q3 and let final evaluation auto-include it
    await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q3.id}/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: 'SQL indexes speed up lookups via B-Tree structures while adding write overhead.' }),
    });

    // Cross-user IDOR checks by User B
    assert.strictEqual((await fetch(`${baseUrl}/api/v1/interviews/${session.id}`, { headers: { Authorization: `Bearer ${tokenB}` } })).status, 403);
    assert.strictEqual((await fetch(`${baseUrl}/api/v1/interviews/${session.id}/report`, { headers: { Authorization: `Bearer ${tokenB}` } })).status, 403);
    assert.strictEqual((await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q1.id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ answer_text: 'Hijack attempt' }),
    })).status, 403);

    // Concurrent End + Complete Evaluation
    const [end1, end2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/interviews/${session.id}/end`, { method: 'POST', headers: { Authorization: `Bearer ${tokenA}` } }),
      fetch(`${baseUrl}/api/v1/interviews/${session.id}/end`, { method: 'POST', headers: { Authorization: `Bearer ${tokenA}` } }),
    ]);
    assert.strictEqual(end1.status, 200);
    assert.strictEqual(end2.status, 200);
    const e1 = await end1.json();
    const e2 = await end2.json();
    assert.strictEqual(new Date(e1.completed_at).getTime(), new Date(e2.completed_at).getTime());

    // Submit after completed interview rejected
    const postEndAns = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${q3.id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: 'Late submission after ending interview' }),
    });
    assert.strictEqual(postEndAns.status, 409);

    // Concurrent complete-evaluation runs AI debrief ONCE
    const [rep1, rep2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/interviews/${session.id}/complete-evaluation`, { method: 'POST', headers: { Authorization: `Bearer ${tokenA}` } }),
      fetch(`${baseUrl}/api/v1/interviews/${session.id}/complete-evaluation`, { method: 'POST', headers: { Authorization: `Bearer ${tokenA}` } }),
    ]);
    assert.strictEqual(rep1.status, 200);
    assert.strictEqual(rep2.status, 200);
    assert.strictEqual(aiDebriefCalls, 1, 'Whole debrief must only run ONCE for concurrent requests');

    const report = await rep1.json();
    assert.strictEqual(report.total_questions, 3);
    assert.strictEqual(report.answered_questions, 2);
    assert.strictEqual(report.skipped_questions, 1);
    assert.strictEqual(report.unanswered_questions, 0);
    assert.strictEqual(report.evaluation_status, 'completed');
    assert.strictEqual(report.evaluation_source, 'ai_service');
    assert.strictEqual(report.is_fallback, false);
    assert.deepStrictEqual(report.selected_topics, ['React', 'Node.js', 'SQL']);
    assert.strictEqual(report.overall_score, 56.8); // Canonical persisted evals (85.2 + 0 + 85.2) / 3 = 56.8
    assert.strictEqual(report.detailed_questions[1].status, 'skipped');
    assert.strictEqual(report.detailed_questions[1].score, 0);
    assert.strictEqual(report.detailed_questions[1].candidate_answer, '');

    // Refresh GET report persists identically
    const refreshRep = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/report`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(refreshRep.status, 200);
    assert.strictEqual((await refreshRep.json()).overall_score, 56.8);

    // History filter total matches filtered count accurately
    const histRes = await fetch(`${baseUrl}/api/v1/history/?role=Full%20Stack&difficulty=senior`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(histRes.status, 200);
    const histData = await histRes.json();
    assert.strictEqual(histData.total, histData.items.length);
    assert.ok(histData.items.some((i) => i.id === session.id));
  });

  it('handles AI service failure/malformed response with honest offline_fallback flag and never fabricates fake report scores on unfinished interviews', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        job_role: 'Data Analyst',
        round_type: 'technical',
        difficulty: 'junior',
        selected_topics: ['SQL'],
        total_questions: 1,
      }),
    });
    const session = await createRes.json();

    // Before evaluation, GET /report returns null overall_score (NO fake 78 score!)
    const preRep = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/report`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(preRep.status, 200);
    const preBody = await preRep.json();
    assert.strictEqual(preBody.overall_score, null);
    assert.strictEqual(preBody.evaluation_status, 'not_started');

    // Submit with malformed AI response -> explicitly flags offline_fallback
    aiMode = 'malformed';
    const ansRes = await fetch(`${baseUrl}/api/v1/interviews/${session.id}/questions/${session.questions[0].id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ answer_text: 'INNER JOIN returns matching rows while LEFT JOIN preserves unmatched left rows.' }),
    });
    aiMode = 'normal';
    assert.strictEqual(ansRes.status, 200);
    const ansBody = await ansRes.json();
    assert.strictEqual(ansBody.is_fallback, true);
    assert.strictEqual(ansBody.evaluation_source, 'offline_fallback');
  });

  it('rejects unauthenticated and malformed ID requests', async () => {
    assert.strictEqual((await fetch(`${baseUrl}/api/v1/interviews/active`)).status, 401);
    assert.strictEqual((await fetch(`${baseUrl}/api/v1/interviews/not-an-id`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    })).status, 400);
  });
});
