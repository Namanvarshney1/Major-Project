import { MongoClient, ObjectId } from 'mongodb';
import { config } from '../config.js';
import { hashPassword } from '../services/security.js';

let client = null;
let db = null;
let isConnected = false;
let isMock = false;

function getNestedValue(obj, path) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, path)) return obj[path];
  const parts = path.split('.');
  let curr = obj;
  for (const part of parts) {
    if (curr === null || curr === undefined || typeof curr !== 'object') return undefined;
    curr = curr[part];
  }
  return curr;
}

function setNestedValue(obj, path, value) {
  const parts = path.split('.');
  let curr = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!curr[part] || typeof curr[part] !== 'object' || Array.isArray(curr[part])) {
      curr[part] = {};
    } else {
      curr[part] = { ...curr[part] };
    }
    curr = curr[part];
  }
  curr[parts[parts.length - 1]] = value;
}

function cloneDoc(doc) {
  if (doc === null || typeof doc !== 'object') return doc;
  if (doc instanceof ObjectId) return new ObjectId(doc.toHexString());
  if (doc instanceof Date) return new Date(doc.getTime());
  if (Array.isArray(doc)) return doc.map(cloneDoc);
  const copy = {};
  for (const [k, v] of Object.entries(doc)) {
    copy[k] = cloneDoc(v);
  }
  return copy;
}

// High-fidelity in-memory fallback store if MongoDB is offline and allowMockDb is enabled
class MockCollection {
  constructor(name) {
    this.name = name;
    this.docs = new Map();
    this.uniqueIndexes = [];
  }

  _checkUniqueConstraints(candidateDoc, ignoreId = null) {
    for (const fields of this.uniqueIndexes) {
      for (const [id, existing] of this.docs.entries()) {
        if (ignoreId && id === ignoreId) continue;
        const allMatch = fields.every((f) => {
          const v1 = getNestedValue(candidateDoc, f);
          const v2 = getNestedValue(existing, f);
          return v1 !== undefined && v1 === v2;
        });
        if (allMatch) {
          const err = new Error(`E11000 duplicate key error collection: ${this.name} index: ${fields.join('_')}`);
          err.code = 11000;
          throw err;
        }
      }
    }
  }

  async findOne(query) {
    for (const doc of this.docs.values()) {
      if (this.matches(doc, query)) {
        return cloneDoc(doc);
      }
    }
    return null;
  }

  find(query = {}) {
    let items = Array.from(this.docs.values()).filter(doc => this.matches(doc, query));
    let skipCount = 0;
    let limitCount = items.length;

    const cursor = {
      sort: (sortSpec) => {
        const [field, dir] = Object.entries(sortSpec)[0] || ['created_at', -1];
        items.sort((a, b) => {
          const valA = getNestedValue(a, field);
          const valB = getNestedValue(b, field);
          if (valA < valB) return dir === 1 ? -1 : 1;
          if (valA > valB) return dir === 1 ? 1 : -1;
          return 0;
        });
        return cursor;
      },
      skip: (n) => {
        skipCount = n;
        return cursor;
      },
      limit: (l) => {
        limitCount = l;
        return cursor;
      },
      toArray: async () => {
        return items.slice(skipCount, skipCount + limitCount).map(d => cloneDoc(d));
      }
    };

    return cursor;
  }

  async insertOne(doc) {
    const id = doc._id || new ObjectId();
    const toInsert = { ...cloneDoc(doc), _id: id };
    this._checkUniqueConstraints(toInsert);
    this.docs.set(id.toString(), toInsert);
    return { insertedId: id };
  }

  async updateOne(filter, update, options = {}) {
    let targetId = null;
    let targetDoc = null;

    for (const [id, doc] of this.docs.entries()) {
      if (this.matches(doc, filter)) {
        targetId = id;
        targetDoc = doc;
        break;
      }
    }

    if (!targetDoc) {
      if (options.upsert) {
        const newDoc = { _id: filter._id || new ObjectId() };
        for (const [k, v] of Object.entries(filter)) {
          if (k !== '_id' && (typeof v !== 'object' || v === null || v instanceof Date || v instanceof ObjectId)) {
            setNestedValue(newDoc, k, v);
          }
        }
        if (update.$set) {
          for (const [k, v] of Object.entries(update.$set)) {
            setNestedValue(newDoc, k, v);
          }
        }
        if (update.$setOnInsert) {
          for (const [k, v] of Object.entries(update.$setOnInsert)) {
            setNestedValue(newDoc, k, v);
          }
        }
        if (update.$inc) {
          for (const [k, v] of Object.entries(update.$inc)) {
            const current = getNestedValue(newDoc, k) || 0;
            setNestedValue(newDoc, k, current + v);
          }
        }
        this._checkUniqueConstraints(newDoc);
        this.docs.set(newDoc._id.toString(), newDoc);
        return { upsertedId: newDoc._id, modifiedCount: 1 };
      }
      return { modifiedCount: 0 };
    }

    const updated = cloneDoc(targetDoc);
    updated._id = targetDoc._id;
    if (update.$set) {
      for (const [k, v] of Object.entries(update.$set)) {
        setNestedValue(updated, k, v);
      }
    }
    if (update.$inc) {
      for (const [k, v] of Object.entries(update.$inc)) {
        const current = getNestedValue(updated, k) || 0;
        setNestedValue(updated, k, current + v);
      }
    }
    this._checkUniqueConstraints(updated, targetId);
    this.docs.set(targetId, updated);
    return { modifiedCount: 1 };
  }

  async deleteOne(filter) {
    for (const [id, doc] of this.docs.entries()) {
      if (this.matches(doc, filter)) {
        this.docs.delete(id);
        return { deletedCount: 1 };
      }
    }
    return { deletedCount: 0 };
  }

  async deleteMany(filter = {}) {
    let deletedCount = 0;
    for (const [id, doc] of Array.from(this.docs.entries())) {
      if (this.matches(doc, filter)) {
        this.docs.delete(id);
        deletedCount++;
      }
    }
    return { deletedCount };
  }

  async countDocuments(query = {}) {
    let count = 0;
    for (const doc of this.docs.values()) {
      if (this.matches(doc, query)) count++;
    }
    return count;
  }

  async createIndex(keys, options = {}) {
    if (options && options.unique && keys && typeof keys === 'object') {
      const fields = Object.keys(keys);
      const exists = this.uniqueIndexes.some(
        (idx) => idx.length === fields.length && idx.every((f, i) => f === fields[i])
      );
      if (!exists && fields.length > 0) {
        this.uniqueIndexes.push(fields);
      }
    }
    return 'mock_index';
  }

  matches(doc, query) {
    if (!query || Object.keys(query).length === 0) return true;
    for (const [key, val] of Object.entries(query)) {
      if (key === '_id') {
        const docId = doc._id ? doc._id.toString() : '';
        const queryId = val instanceof ObjectId ? val.toString() : String(val);
        if (docId !== queryId) return false;
      } else if (typeof val === 'object' && val !== null && !(val instanceof Date) && !(val instanceof ObjectId)) {
        const docVal = getNestedValue(doc, key);
        if ('$ne' in val && docVal === val.$ne) return false;
        if ('$exists' in val) {
          const exists = docVal !== undefined;
          if (Boolean(val.$exists) !== exists) return false;
        }
        if ('$in' in val && Array.isArray(val.$in) && !val.$in.includes(docVal)) return false;
      } else if (getNestedValue(doc, key) !== val) {
        return false;
      }
    }
    return true;
  }
}

class MockDb {
  constructor() {
    this.collections = new Map();
  }

  collection(name) {
    if (!this.collections.has(name)) {
      this.collections.set(name, new MockCollection(name));
    }
    return this.collections.get(name);
  }
}

const mockDbInstance = new MockDb();

export async function connectToDatabase(forceMock = false) {
  if (forceMock || (config.allowMockDb && config.environment === 'test')) {
    console.log('[MongoDB] Running in Mock In-Memory Database Mode.');
    isMock = true;
    isConnected = true;
    db = mockDbInstance;
    await createDbIndexes();
    await seedDefaultAccounts();
    return db;
  }

  try {
    console.log(`[MongoDB] Connecting to database '${config.mongodbDatabase}'...`);
    client = new MongoClient(config.mongodbUri, {
      serverSelectionTimeoutMS: 3000,
      connectTimeoutMS: 3000,
    });
    await client.connect();
    await client.db('admin').command({ ping: 1 });
    db = client.db(config.mongodbDatabase);
    isConnected = true;
    isMock = false;
    console.log(`[MongoDB] Connected successfully to live MongoDB: '${config.mongodbDatabase}'.`);
    await createDbIndexes();
    await seedDefaultAccounts();
    return db;
  } catch (err) {
    console.warn(`[MongoDB] Live connection failed: ${err.message}.`);
    if (config.environment !== 'production' && config.allowMockDb) {
      console.warn('[MongoDB] Falling back to in-memory mock database store (ALLOW_MOCK_DB=true).');
      isMock = true;
      isConnected = true;
      db = mockDbInstance;
      await createDbIndexes();
      await seedDefaultAccounts();
      return db;
    }
    throw err;
  }
}

export function getDb() {
  if (!db) {
    if (config.environment !== 'production' && config.allowMockDb) {
      isMock = true;
      isConnected = true;
      db = mockDbInstance;
      return db;
    }
    throw new Error('Database is not initialized. Call connectToDatabase() first.');
  }
  return db;
}

export function getMongoClient() {
  return client;
}

export function getCollection(name) {
  return getDb().collection(name);
}

export async function createDbIndexes() {
  if (!db) return;
  const ensureIndex = async (collectionName, keys, options = {}) => {
    try {
      await db.collection(collectionName).createIndex(keys, options);
    } catch (err) {
      // MongoDB raises IndexOptionsConflict (85) when Python/legacy created same key with different options
      console.warn(`[MongoDB] Index note on '${collectionName}' (${JSON.stringify(keys)}):`, err.message);
    }
  };

  await ensureIndex('users', { email: 1 }, { unique: true });
  await ensureIndex('revoked_tokens', { jti: 1 }, { unique: true });
  await ensureIndex('revoked_tokens', { expires_at: 1 }, { expireAfterSeconds: 0 });
  await ensureIndex('interviews', { user_id: 1, status: 1 });
  await ensureIndex('interviews', { created_at: -1 });
  await ensureIndex(
    'interviews',
    { user_id: 1, idempotency_key: 1 },
    {
      unique: true,
      name: 'uniq_interview_idempotency_key',
      partialFilterExpression: { idempotency_key: { $type: 'string' } },
    }
  );
  await ensureIndex('questions', { interview_id: 1, order: 1 });
  await ensureIndex('answers', { interview_id: 1, question_id: 1 }, { unique: true });
  await ensureIndex(
    'answers',
    { interview_id: 1, question_id: 1, user_id: 1 },
    { unique: true, name: 'uniq_answer_per_user_question' }
  );
  await ensureIndex('evaluations', { interview_id: 1, question_id: 1 });
  await ensureIndex(
    'evaluations',
    { interview_id: 1, question_id: 1, user_id: 1 },
    { unique: true, name: 'uniq_evaluation_per_user_question' }
  );
  await ensureIndex('achievements', { user_id: 1, achievement_key: 1 }, { unique: true });
  await ensureIndex('xp_transactions', { user_id: 1, idempotency_key: 1 }, { unique: true, name: 'uniq_xp_idempotency' });
  await ensureIndex('practice_activity', { user_id: 1, date: 1 });
}

export async function seedDefaultAccounts() {
  if (!db || config.environment === 'production') return;
  const usersColl = db.collection('users');
  const now = new Date();

  const demoAccounts = [
    {
      name: 'Arjun Patel',
      email: 'arjun.patel@example.com',
      password: 'ValidPassword123!',
      profile: {
        target_role: 'Senior Backend Engineer (Java & Distributed Systems)',
        target_level: 'Senior',
        experience_years: 4,
        primary_language: 'Java',
      },
    },
    {
      name: 'PrepPulse Administrator',
      email: 'admin@preppulse.ai',
      password: 'AdminPassword123!',
      profile: {
        target_role: 'Platform Administrator / Evaluator',
        target_level: 'Staff',
        experience_years: 8,
        primary_language: 'JavaScript',
      },
    },
  ];

  for (const account of demoAccounts) {
    const existing = await usersColl.findOne({ email: account.email });
    if (!existing) {
      const pwdHash = await hashPassword(account.password);
      await usersColl.insertOne({
        name: account.name,
        email: account.email,
        password_hash: pwdHash,
        profile: account.profile,
        preferences: {
          theme: 'light',
          timed_mode_default: true,
          sound_enabled: true,
        },
        created_at: now,
        updated_at: now,
      });
      console.log(`[MongoDB] Seeded default demo account: ${account.email}`);
    }
  }
}

export function isRealDbConnected() {
  return isConnected && !isMock;
}

export async function closeDatabaseConnection() {
  if (client) {
    await client.close();
    client = null;
    db = null;
    isConnected = false;
  }
}

