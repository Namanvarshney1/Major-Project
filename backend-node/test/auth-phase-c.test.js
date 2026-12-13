import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { config } from '../src/config.js';
import { app } from '../src/app.js';
import { connectToDatabase, closeDatabaseConnection, getCollection } from '../src/db/mongodb.js';
import { createAccessToken } from '../src/services/security.js';

let server;
let baseUrl;
let registeredToken = '';
let registeredUserId = '';

before(async () => {
  process.env.NODE_ENV = 'test';
  config.environment = 'test';
  await connectToDatabase(true);
  server = app.listen(0);
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeDatabaseConnection();
});

describe('Phase C: Registration, Login, JWT Auth & Persistent Logout', () => {
  it('registers a candidate with Argon2id hash, normalized email, and no password_hash in response', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '  Elena Vance  ',
        email: '  Elena.Vance@Example.COM  ',
        password: 'StrongPassword123!',
        profile: {
          target_role: 'Distributed Systems Architect',
          target_level: 'Senior',
          experience_years: 6,
          primary_language: 'Go',
        },
      }),
    });

    assert.strictEqual(res.status, 201);
    const data = await res.json();
    assert.ok(data.access_token);
    assert.strictEqual(data.token_type, 'bearer');
    assert.strictEqual(data.user.name, 'Elena Vance');
    assert.strictEqual(data.user.email, 'elena.vance@example.com');
    assert.strictEqual('password_hash' in data.user, false);

    const usersColl = getCollection('users');
    const stored = await usersColl.findOne({ email: 'elena.vance@example.com' });
    assert.ok(stored);
    assert.ok(stored.password_hash.startsWith('$argon2id$'));

    registeredToken = data.access_token;
    registeredUserId = data.user.id;
  });

  it('rejects case-insensitive duplicate email registration', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Duplicate Elena',
        email: 'ELENA.VANCE@example.com',
        password: 'AnotherPassword123!',
      }),
    });

    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.ok(data.detail.toLowerCase().includes('already exists'));
  });

  it('rejects invalid email, missing fields, and weak/whitespace passwords on registration', async () => {
    const badEmailRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bad Email',
        email: 'not-an-email',
        password: 'ValidPassword123!',
      }),
    });
    assert.strictEqual(badEmailRes.status, 422);

    const missingFieldsRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'missing@example.com' }),
    });
    assert.strictEqual(missingFieldsRes.status, 422);

    const blankPasswordRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Blank Password',
        email: 'blankpwd@example.com',
        password: '      ',
      }),
    });
    assert.strictEqual(blankPasswordRes.status, 422);
  });

  it('logs in case-insensitively and hides email existence on failed login', async () => {
    const okRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ELENA.VANCE@EXAMPLE.COM',
        password: 'StrongPassword123!',
      }),
    });
    assert.strictEqual(okRes.status, 200);
    const okData = await okRes.json();
    assert.ok(okData.access_token);
    assert.strictEqual('password_hash' in okData.user, false);

    const wrongPwdRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'elena.vance@example.com',
        password: 'WrongPassword!',
      }),
    });
    assert.strictEqual(wrongPwdRes.status, 401);
    const wrongPwdData = await wrongPwdRes.json();

    const unknownEmailRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'nonexistent.candidate@example.com',
        password: 'WrongPassword!',
      }),
    });
    assert.strictEqual(unknownEmailRes.status, 401);
    const unknownEmailData = await unknownEmailRes.json();

    assert.strictEqual(wrongPwdData.detail, unknownEmailData.detail);
  });

  it('rejects missing, invalid, and expired JWT tokens', async () => {
    const noAuth = await fetch(`${baseUrl}/api/v1/auth/me`);
    assert.strictEqual(noAuth.status, 401);

    const invalidAuth = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: 'Bearer not-a-valid-jwt' },
    });
    assert.strictEqual(invalidAuth.status, 401);

    const expiredToken = createAccessToken(
      { sub: registeredUserId, email: 'elena.vance@example.com' },
      '-10s'
    );
    const expiredAuth = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.strictEqual(expiredAuth.status, 401);
    const expData = await expiredAuth.json();
    assert.ok(expData.detail.toLowerCase().includes('expired'));
  });

  it('revokes token persistently on logout and rejects subsequent use', async () => {
    const meBefore = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${registeredToken}` },
    });
    assert.strictEqual(meBefore.status, 200);

    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${registeredToken}` },
    });
    assert.strictEqual(logoutRes.status, 200);
    const logoutData = await logoutRes.json();
    assert.strictEqual(logoutData.success, true);

    const revokedColl = getCollection('revoked_tokens');
    const revokedCount = await revokedColl.countDocuments({ user_id: registeredUserId });
    assert.ok(revokedCount >= 1);

    const meAfter = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${registeredToken}` },
    });
    assert.strictEqual(meAfter.status, 401);
  });
});
