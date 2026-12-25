import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import { config } from '../src/config.js';
import { app } from '../src/app.js';
import { connectToDatabase, closeDatabaseConnection, getCollection } from '../src/db/mongodb.js';
import { aiServiceClient } from '../src/services/aiService.js';

let server;
let baseUrl;
let mockPyServer;
let mockPyPort;
let prevAiUrl;
let prevSecret;
let prevConfigAiUrl;
let simulatePyError = false;

before(async () => {
  process.env.NODE_ENV = 'test';
  config.environment = 'test';
  await connectToDatabase(true);

  // Spin up an HTTP server implementing the Python FastAPI /internal/ai/* contract
  mockPyServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      if (req.url === '/internal/ai/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ status: 'healthy', service: 'preppulse-python-ai-microservice' }));
      }

      const secret = req.headers['x-internal-secret'];
      if (secret !== config.internalServiceSecret) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ detail: 'Forbidden: Invalid or missing X-Internal-Secret header.' }));
      }

      if (simulatePyError) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ detail: 'Simulated AI upstream failure' }));
      }

      const parsed = body ? JSON.parse(body) : {};

      if (req.url === '/internal/ai/generate-questions' && req.method === 'POST') {
        const questions = Array.from({ length: parsed.total_questions || 1 }, (_, idx) => ({
          order: idx + 1,
          topic: parsed.topics?.[idx % parsed.topics.length] || 'System Architecture',
          difficulty: parsed.difficulty || 'senior',
          question_text: `Explain architectural trade-offs for ${parsed.topics?.[idx % parsed.topics.length] || 'System Architecture'} in ${parsed.job_role}.`,
          expected_concepts: ['Scalability', 'Consistency', 'Observability'],
          evaluation_rubric: 'Assess technical depth and trade-offs.',
        }));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ questions, count: questions.length }));
      }

      if (req.url === '/internal/ai/evaluate-answer' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          technical_accuracy: 91,
          relevance: 94,
          completeness: 88,
          clarity: 90,
          overall_score: 90.75,
          is_relevant: true,
          strengths: ['Clear architectural reasoning from Python AI service'],
          missing_concepts: ['Backpressure thresholds'],
          feedback: 'Strong response verified through Python AI contract.',
          model_answer: 'Discuss sequential I/O, bounded queues, and SLA targets.',
        }));
      }

      if (req.url === '/internal/ai/whole-debrief' && req.method === 'POST') {
        const transcript = parsed.transcript || [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          overall_score: 90,
          total_questions: transcript.length,
          answered_questions: transcript.length,
          strongest_topics: [transcript[0]?.topic || 'System Architecture'],
          weakest_topics: [transcript[transcript.length - 1]?.topic || 'Concurrency'],
          performance_summary: 'Verified end-to-end debrief from Python AI service.',
          detailed_questions: transcript.map((t) => ({
            question_id: t.question_id,
            order: t.order,
            question_text: t.question_text,
            topic: t.topic,
            candidate_answer: t.candidate_answer,
            score: 90,
            technical_accuracy: 91,
            relevance: 94,
            completeness: 88,
            clarity: 90,
            what_went_well: ['Strong technical clarity'],
            what_was_missing: ['Failure recovery metrics'],
            improvement_suggestion: 'Quantify recovery bounds.',
            stronger_answer_example: 'Include p99 latency budgets and fallback modes.',
          })),
          xp_earned: 900,
        }));
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ detail: 'Not found' }));
    });
  });

  await new Promise((resolve) => mockPyServer.listen(0, '127.0.0.1', resolve));
  mockPyPort = mockPyServer.address().port;

  prevAiUrl = aiServiceClient.baseUrl;
  prevSecret = aiServiceClient.secret;
  prevConfigAiUrl = config.pythonAiServiceUrl;
  aiServiceClient.baseUrl = `http://127.0.0.1:${mockPyPort}`;
  aiServiceClient.secret = config.internalServiceSecret;
  config.pythonAiServiceUrl = `http://127.0.0.1:${mockPyPort}`;

  server = app.listen(0);
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  aiServiceClient.baseUrl = prevAiUrl;
  aiServiceClient.secret = prevSecret;
  config.pythonAiServiceUrl = prevConfigAiUrl;
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  if (mockPyServer) {
    mockPyServer.closeAllConnections?.();
    await new Promise((resolve) => mockPyServer.close(resolve));
  }
  await closeDatabaseConnection();
});

describe('Phase F: End-to-End Platform & AI Service Integration', () => {
  it('verifies Node-to-Python AI internal authentication, health check, and safe fallback on failure', async () => {
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    assert.strictEqual(healthRes.status, 200);
    const healthData = await healthRes.json();
    assert.strictEqual(healthData.python_ai_service, 'connected');

    // Wrong internal secret is rejected by Python AI contract; Node falls back safely without crashing
    aiServiceClient.secret = 'wrong-internal-secret';
    const fallbackQs = await aiServiceClient.generateQuestions({
      job_role: 'Backend Engineer',
      topics: ['Caching'],
      total_questions: 1,
    });
    assert.strictEqual(fallbackQs.length, 1);
    assert.ok(fallbackQs[0].question_text);

    // Upstream 500 error triggers safe deterministic fallback
    aiServiceClient.secret = config.internalServiceSecret;
    simulatePyError = true;
    const fallbackEval = await aiServiceClient.evaluateAnswer({
      question: { topic: 'Caching', question_text: 'Explain cache eviction.' },
      candidate_answer: 'LRU evicts least recently used keys when memory capacity is reached.',
    });
    assert.ok(fallbackEval.overall_score >= 0);
    simulatePyError = false;
  });

  it('executes full 9-step candidate lifecycle across auth, profile, settings, interview AI workflow, logout, and deletion', async () => {
    const email = 'e2e.phasef@example.com';
    const password = 'E2ePassword123!';

    // 1. Register new account
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Meera Nair',
        email,
        password,
        profile: {
          target_role: 'Backend Engineer',
          target_level: 'Junior',
          experience_years: 0,
          primary_language: 'Python',
        },
      }),
    });
    assert.strictEqual(regRes.status, 201);
    const regData = await regRes.json();
    assert.ok(regData.access_token);
    assert.strictEqual(regData.user.profile.experience_years, 0);
    const userId = regData.user.id;

    // 2. Log in
    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.strictEqual(loginRes.status, 200);
    let token = (await loginRes.json()).access_token;

    // 3. Retrieve and update profile
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.strictEqual(meRes.status, 200);
    assert.strictEqual((await meRes.json()).profile.experience_years, 0);

    const updateRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: 'Meera Nair (Senior)',
        profile: {
          target_role: 'Distributed Systems Engineer',
          target_level: 'Senior',
          experience_years: 4,
          primary_language: 'Go',
        },
      }),
    });
    assert.strictEqual(updateRes.status, 200);

    // 4. Change settings and verify persistence on fresh GET (refresh)
    const settingsRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        preferences: {
          theme: 'ivory',
          timed_mode_default: false,
          sound_enabled: false,
        },
      }),
    });
    assert.strictEqual(settingsRes.status, 200);

    const refreshRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const refreshed = await refreshRes.json();
    assert.strictEqual(refreshed.name, 'Meera Nair (Senior)');
    assert.strictEqual(refreshed.profile.primary_language, 'Go');
    assert.deepStrictEqual(refreshed.preferences, {
      theme: 'ivory',
      timed_mode_default: false,
      sound_enabled: false,
    });

    // 5. Access protected dashboard & analytics pages
    const dashRes = await fetch(`${baseUrl}/api/v1/dashboard/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.strictEqual(dashRes.status, 200);
    const dashData = await dashRes.json();
    assert.strictEqual(dashData.user_name, 'Meera Nair (Senior)');

    const dnaRes = await fetch(`${baseUrl}/api/v1/analytics/dna`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.strictEqual(dnaRes.status, 200);

    // 6. Start an interview and verify existing AI workflow end-to-end
    const createIntRes = await fetch(`${baseUrl}/api/v1/interviews/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        job_role: 'Distributed Systems Engineer',
        round_type: 'technical',
        difficulty: 'senior',
        selected_topics: ['Consensus & Raft', 'Caching'],
        total_questions: 2,
      }),
    });
    assert.strictEqual(createIntRes.status, 201);
    const interview = await createIntRes.json();
    assert.strictEqual(interview.questions.length, 2);
    assert.ok(interview.questions[0].question_text.includes('Distributed Systems Engineer'));

    const answerRes = await fetch(
      `${baseUrl}/api/v1/interviews/${interview.id}/questions/${interview.questions[0].id}/answer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          answer_text: 'Raft elects a leader via randomized election timeouts and replicates log entries through quorum AppendEntries.',
          time_spent_seconds: 40,
        }),
      }
    );
    assert.strictEqual(answerRes.status, 200);
    const evalData = await answerRes.json();
    assert.strictEqual(evalData.overall_score, 90.75);

    const completeRes = await fetch(`${baseUrl}/api/v1/interviews/${interview.id}/complete-evaluation`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.strictEqual(completeRes.status, 200);
    const reportData = await completeRes.json();
    assert.strictEqual(reportData.status, 'completed');
    // Only 1 of 2 questions was answered (90) and 1 was unanswered (0) => arithmetic mean is 45
    assert.strictEqual(reportData.overall_score, 45);
    assert.strictEqual(reportData.answered_questions, 1);
    assert.strictEqual(reportData.unanswered_questions, 1);

    // 7. Log out and verify protected pages require authentication
    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.strictEqual(logoutRes.status, 200);

    const blockedAfterLogout = await fetch(`${baseUrl}/api/v1/dashboard/`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.strictEqual(blockedAfterLogout.status, 401);

    // 8. Log back in and delete the account using required confirmation & password
    const reloginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.strictEqual(reloginRes.status, 200);
    const activeToken = (await reloginRes.json()).access_token;

    const deleteRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${activeToken}` },
      body: JSON.stringify({ confirmation: 'DELETE', password }),
    });
    assert.strictEqual(deleteRes.status, 200);
    assert.strictEqual((await deleteRes.json()).success, true);

    // 9. Verify deleted account cannot authenticate or access protected resources with previous JWT
    const loginDeletedRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.strictEqual(loginDeletedRes.status, 401);

    const meDeletedRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    assert.strictEqual(meDeletedRes.status, 401);

    const dashDeletedRes = await fetch(`${baseUrl}/api/v1/dashboard/`, {
      headers: { Authorization: `Bearer ${activeToken}` },
    });
    assert.strictEqual(dashDeletedRes.status, 401);

    // Confirm zero orphaned records remain
    for (const coll of ['interviews', 'questions', 'answers', 'evaluations', 'achievements', 'practice_activity']) {
      assert.strictEqual(await getCollection(coll).countDocuments({ user_id: userId }), 0);
    }
  });
});
