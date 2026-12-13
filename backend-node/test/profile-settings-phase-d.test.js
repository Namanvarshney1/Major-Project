import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { config } from '../src/config.js';
import { app } from '../src/app.js';
import { connectToDatabase, closeDatabaseConnection, getCollection } from '../src/db/mongodb.js';

let server;
let baseUrl;
let tokenA = '';
let userAId = '';
let tokenB = '';

before(async () => {
  process.env.NODE_ENV = 'test';
  config.environment = 'test';
  await connectToDatabase(true);
  server = app.listen(0);
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;

  const resA = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'User Alpha',
      email: 'alpha.profile@example.com',
      password: 'Password123!',
      profile: {
        target_role: 'Backend Engineer',
        target_level: 'Mid',
        experience_years: 2,
        primary_language: 'Java',
      },
    }),
  });
  const dataA = await resA.json();
  tokenA = dataA.access_token;
  userAId = dataA.user.id;

  const resB = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'User Beta',
      email: 'beta.profile@example.com',
      password: 'Password123!',
      profile: {
        target_role: 'Frontend Engineer',
        target_level: 'Junior',
        experience_years: 1,
        primary_language: 'TypeScript',
      },
    }),
  });
  const dataB = await resB.json();
  tokenB = dataB.access_token;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeDatabaseConnection();
});

describe('Phase D: Profile Management & Settings Persistence', () => {
  it('retrieves authenticated profile without password_hash and rejects unauthenticated requests', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/auth/me`);
    assert.strictEqual(unauth.status, 401);

    const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.id, userAId);
    assert.strictEqual(data.email, 'alpha.profile@example.com');
    assert.strictEqual('password_hash' in data, false);
    assert.deepStrictEqual(data.preferences, {
      theme: 'light',
      timed_mode_default: true,
      sound_enabled: true,
    });
  });

  it('updates profile (including 0 experience_years) and settings and persists them', async () => {
    const updateRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        name: '  User Alpha Updated  ',
        profile: {
          target_role: 'Principal Systems Engineer',
          target_level: 'Staff',
          experience_years: 0,
          primary_language: 'Rust',
        },
        preferences: {
          theme: 'ivory',
          timed_mode_default: false,
          sound_enabled: false,
        },
      }),
    });

    assert.strictEqual(updateRes.status, 200);
    const updated = await updateRes.json();
    assert.strictEqual(updated.name, 'User Alpha Updated');
    assert.strictEqual(updated.profile.target_role, 'Principal Systems Engineer');
    assert.strictEqual(updated.profile.target_level, 'Staff');
    assert.strictEqual(updated.profile.experience_years, 0);
    assert.strictEqual(updated.profile.primary_language, 'Rust');
    assert.deepStrictEqual(updated.preferences, {
      theme: 'ivory',
      timed_mode_default: false,
      sound_enabled: false,
    });

    // Confirm persistence on subsequent GET
    const getRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(getRes.status, 200);
    const persisted = await getRes.json();
    assert.strictEqual(persisted.profile.experience_years, 0);
    assert.strictEqual(persisted.preferences.theme, 'ivory');
    assert.strictEqual(persisted.preferences.sound_enabled, false);
  });

  it('preserves unspecified preferences and profile fields during partial updates', async () => {
    const patchRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        preferences: {
          timed_mode_default: true,
        },
      }),
    });

    assert.strictEqual(patchRes.status, 200);
    const patched = await patchRes.json();
    assert.strictEqual(patched.preferences.timed_mode_default, true);
    assert.strictEqual(patched.preferences.theme, 'ivory');
    assert.strictEqual(patched.preferences.sound_enabled, false);
    assert.strictEqual(patched.profile.experience_years, 0);
    assert.strictEqual(patched.profile.primary_language, 'Rust');
  });

  it('rejects invalid profile and preference values', async () => {
    const badLevel = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ profile: { target_level: 'Grandmaster' } }),
    });
    assert.strictEqual(badLevel.status, 422);

    const badExpNegative = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ profile: { experience_years: -1 } }),
    });
    assert.strictEqual(badExpNegative.status, 422);

    const badExpHigh = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ profile: { experience_years: 51 } }),
    });
    assert.strictEqual(badExpHigh.status, 422);

    const badTheme = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ preferences: { theme: 'neon-pink' } }),
    });
    assert.strictEqual(badTheme.status, 422);

    const shortName = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ name: 'A' }),
    });
    assert.strictEqual(shortName.status, 422);

    const emptyBody = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({}),
    });
    assert.strictEqual(emptyBody.status, 422);
  });

  it('prevents mass assignment of protected fields (id, email, password_hash, role)', async () => {
    const usersColl = getCollection('users');
    const beforeDoc = await usersColl.findOne({ email: 'alpha.profile@example.com' });

    const attempts = [
      { email: 'hacked@example.com' },
      { id: '000000000000000000000000' },
      { _id: '000000000000000000000000' },
      { password_hash: 'tampered_hash' },
      { role: 'admin' },
    ];

    for (const payload of attempts) {
      const res = await fetch(`${baseUrl}/api/v1/auth/me`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
        body: JSON.stringify(payload),
      });
      assert.strictEqual(res.status, 422);
    }

    const afterDoc = await usersColl.findOne({ email: 'alpha.profile@example.com' });
    assert.ok(afterDoc);
    assert.strictEqual(afterDoc.password_hash, beforeDoc.password_hash);
    assert.strictEqual(afterDoc.role, undefined);
  });

  it('updates only the authenticated user and leaves other users untouched', async () => {
    const betaRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(betaRes.status, 200);
    const betaData = await betaRes.json();
    assert.strictEqual(betaData.name, 'User Beta');
    assert.strictEqual(betaData.profile.target_role, 'Frontend Engineer');
    assert.strictEqual(betaData.profile.target_level, 'Junior');
    assert.strictEqual(betaData.profile.experience_years, 1);
    assert.strictEqual(betaData.preferences.theme, 'light');
    assert.strictEqual(betaData.preferences.timed_mode_default, true);
  });
});
