# PrepPulse — Part 1 Developer Handover Guide
## User Management & Platform Foundation (For Parts 2, 3 & 4 Team Members)

**Sources**: Verified repository codebase + [PART_1_IMPLEMENTATION_REPORT.md](file:///c:/Users/varsh/OneDrive/Desktop/Clg/Sem%203/Major%20Project/Project/docs/PART_1_IMPLEMENTATION_REPORT.md)  
**Target Audience**: Team members implementing Part 2 (Interview Engine), Part 3 (AI Evaluation & Coaching), and Part 4 (Analytics, History, Gamification & Polish)  

---

## 1. Final Architecture & Layer Responsibilities

PrepPulse runs a three-layer architecture with clear separation of concerns:

```
React SPA (frontend/, Port 5173)
  │  Vite proxy: /api/* → http://127.0.0.1:8000
  ▼  Bearer <HS256 JWT>
Node.js + Express Primary API (backend-node/, Port 8000)
  ├── Auth, Profile, Settings, Account Deletion, Rate Limiting, CORS
  ├── Interview CRUD, Dashboard, Coach, Analytics, Gamification, History
  │
  ├──► MongoDB (mongodb://localhost:27017 or Atlas; MockDb fallback in dev/test)
  │
  └──► Python FastAPI AI Microservice (backend/, Port 8001)
         Header: X-Internal-Secret
         ├── GET  /internal/ai/health
         ├── POST /internal/ai/generate-questions
         ├── POST /internal/ai/evaluate-answer
         └── POST /internal/ai/whole-debrief
```

- **React Frontend (`frontend/`)**: JavaScript/JSX + React 19 + Vite + Tailwind CSS v4 + React Router + TanStack Query. Handles UI rendering, form validation, `AuthContext` state, route guards, and API communication via `src/lib/api.js`.
- **Node.js Primary Backend (`backend-node/`, Port `8000`)**: ES Modules + Express 4 + Official MongoDB Driver + Argon2 + `jsonwebtoken` + Zod. Owns all client-facing `/api/v1/*` endpoints, authentication, authorization, database persistence, and proxying AI tasks to port `8001`.
- **Python AI Microservice (`backend/`, Port `8001`)**: FastAPI + LangGraph 10-node workflow + LangChain + Groq. Executes LLM question generation, answer evaluation, and whole-interview debriefs via `/internal/ai/*`. Legacy `/api/v1/*` FastAPI routes remain preserved for reference.
- **MongoDB**: Primary document store (`users`, `revoked_tokens`, `interviews`, `questions`, `answers`, `evaluations`, `achievements`, `practice_activity`).

---

## 2. Authentication Flow & JWT Handling

1. **Password Hashing (`backend-node/src/services/security.js`)**:
   - Uses `argon2` (`argon2.argon2id`, `timeCost: 2`, `parallelism: 1`, `hashLength: 32`, `memoryCost: 65536` in dev/prod and `4096` in `test`).
   - Passwords are never stored in plaintext and `password_hash` is never returned by any endpoint.
2. **JWT Generation (`createAccessToken`)**:
   - Signs `HS256` tokens using `config.jwtSecret` and `config.jwtExpiresIn` (default `120m`).
   - Payload includes `{ sub: userId, email, jti: randomUUID(), iat, exp }`.
3. **JWT Verification & Persistent Revocation (`backend-node/src/middleware/auth.js`)**:
   - `requireAuth` checks `Authorization: Bearer <token>`.
   - `verifyAccessTokenDetailed(token)` distinguishes expired (`401` `"Access token has expired. Please sign in again."`) vs invalid (`401` `"Invalid authentication token."`).
   - Validates `ObjectId.isValid(payload.sub)`.
   - Queries `revoked_tokens` via `isTokenRevoked(payload.jti)`. If present, rejects with `401` `"Session has been logged out. Please sign in again."`.
   - Loads user strictly by `_id: new ObjectId(payload.sub)` (no email fallback).
   - Attaches sanitized `req.user` (without `password_hash`) and `req.auth = { jti, exp }`.
4. **Logout (`POST /api/v1/auth/logout`)**:
   - Calls `revokeToken({ jti: req.auth.jti, userId: req.user.id, expiresAt })`, persisting `{ jti, user_id, expires_at, revoked_at }` in `revoked_tokens` (MongoDB TTL index automatically purges expired entries).

---

## 3. API Contracts & Stability Classification

### Stability Matrix

| Contract Group | Endpoints | Status | Notes for Parts 2–4 |
| :--- | :--- | :--- | :--- |
| **Auth & Session** | `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout` | **Stable (Frozen)** | Do not alter request/response shapes or status codes. |
| **Profile & Settings** | `GET /api/v1/auth/me`, `PUT /api/v1/auth/me`, `PATCH /api/v1/auth/me` | **Stable (Frozen)** | Strict partial updates; protected fields rejected (`422`). |
| **Account Deletion** | `DELETE /api/v1/auth/me` | **Stable (Frozen)** | Requires `{ confirmation: "DELETE", password }`. |
| **Health** | `GET /health`, `GET /api/v1/health`, `GET /health/db`, `GET /api/v1/health/db` | **Stable** | Used by monitoring and e2e health checks. |
| **Node → Python Internal AI** | `GET /internal/ai/health`, `POST /internal/ai/generate-questions`, `/evaluate-answer`, `/whole-debrief` | **Stable (Contract Locked)** | Protected by `X-Internal-Secret`; changes require updating both `aiService.js` and `internal_ai.py`. |
| **Interviews & Evaluations** | `/api/v1/interviews/*`, `/api/v1/interviews/:id/questions/:qId/*`, `/report` | **Coordinate if Extending** | Currently wrapped with `asyncHandler`, `ObjectId.isValid`, and ownership checks; coordinate before adding new fields or collections (see Section 5 & 13). |
| **Dashboard, Coach, Analytics, Gamification, History** | `/api/v1/dashboard/`, `/coach/`, `/analytics/dna`, `/analytics/skill-tree`, `/gamification/achievements`, `/history/` | **Coordinate if Extending** | Auth-gated and `user_id`-scoped; coordinate any new user-owned collections with account deletion. |

### Auth, Profile & Settings Contracts

- **`POST /api/v1/auth/register`** *(Rate-limited)*
  - Body: `{ name, email, password, profile?: { target_role?, target_level?, experience_years?, primary_language? } }`
  - Rules: `name` (`2–100`), `email` normalized (`trim().toLowerCase()`), `password` (`6–128`, non-whitespace).
  - Returns `201`: `{ access_token, token_type: "bearer", user }` | `400` duplicate email | `422` validation | `429` rate limit.
- **`POST /api/v1/auth/login`** *(Rate-limited)*
  - Body: `{ email, password }`
  - Returns `200`: `{ access_token, token_type: "bearer", user }` | `401` `"Invalid email or password."` (never reveals email existence) | `422` validation | `429` rate limit.
- **`POST /api/v1/auth/logout`** *(Bearer JWT)*
  - Returns `200`: `{ success: true, message: "Logged out successfully." }` | `401` unauthenticated.
- **`GET /api/v1/auth/me`** *(Bearer JWT)*
  - Returns `200`: `{ id, name, email, profile, preferences, created_at, updated_at }` | `401` missing/expired/invalid/revoked token.
- **`PUT /api/v1/auth/me` & `PATCH /api/v1/auth/me`** *(Bearer JWT)*
  - Body (`.strict()`, at least one field required):
    - `name`: string (`2–100`)
    - `profile`: `{ target_role (2–120), target_level ('Junior'|'Mid'|'Senior'|'Staff'), experience_years (0–50), primary_language (1–60) }`
    - `preferences`: `{ theme ('light'|'ivory'|'dark'), timed_mode_default (boolean), sound_enabled (boolean) }`
  - Unspecified sibling fields are preserved via dot-notation `$set`. Protected fields (`id`, `_id`, `email`, `password_hash`, `role`, etc.) return `422`.
- **`DELETE /api/v1/auth/me`** *(Bearer JWT)*
  - Body (`.strict()`): `{ confirmation: "DELETE", password }`
  - Returns `200`: `{ success: true, message, deleted_counts }` | `401` unauthenticated | `403` incorrect password | `422` missing/invalid confirmation.

---

## 4. User Schema & Database Collections

### `users` Document Shape
```json
{
  "_id": "ObjectId",
  "name": "Arjun Patel",
  "email": "arjun.patel@example.com",
  "password_hash": "$argon2id$...",
  "profile": {
    "target_role": "Senior Backend Engineer (Java & Distributed Systems)",
    "target_level": "Senior",
    "experience_years": 4,
    "primary_language": "Java"
  },
  "preferences": {
    "theme": "light",
    "timed_mode_default": true,
    "sound_enabled": true
  },
  "created_at": "ISODate",
  "updated_at": "ISODate"
}
```

### Collections & Indexes (`backend-node/src/db/mongodb.js`)
- `users`: `{ email: 1 }` (`unique: true`)
- `revoked_tokens`: `{ jti: 1 }` (`unique: true`), `{ expires_at: 1 }` (`expireAfterSeconds: 0` TTL index)
- `interviews`: `{ user_id: 1, status: 1 }`, `{ created_at: -1 }`
- `questions`: `{ interview_id: 1, order: 1 }`
- `answers`: `{ interview_id: 1, question_id: 1 }`
- `evaluations`: `{ interview_id: 1, question_id: 1 }`
- `achievements`: `{ user_id: 1, achievement_key: 1 }`
- `practice_activity`: `{ user_id: 1, date: 1 }`

---

## 5. Account Deletion Behavior

`DELETE /api/v1/auth/me` (`backend-node/src/routes/auth.js`):
1. Requires Bearer authentication, exact `confirmation: "DELETE"`, and valid current `password`.
2. Executes `deleteMany({ user_id: userId })` across all 6 user-owned feature collections (`interviews`, `questions`, `answers`, `evaluations`, `achievements`, `practice_activity`), clears `revoked_tokens` for `userId`, and deletes the `users` document.
3. Uses a MongoDB multi-document transaction (`session.withTransaction`) when running on a replica set / Atlas; safely falls back to sequential scoped cleanup when transactions are unsupported (`code: 20` on standalone MongoDB or `MockDb`).
4. Verifies `countDocuments({ user_id: userId }) === 0` across all 6 collections and absence of the user document before returning `200`, then revokes the active JWT's `jti`.

> **Important for Parts 2–4**: Every user-owned document in any collection **must** include `user_id: req.user.id` (string), and any new user-owned collection added in Parts 2–4 **must** be added to `USER_OWNED_COLLECTIONS` in `backend-node/src/routes/auth.js`.

---

## 6. Authorization & Ownership Conventions

- **Always protect candidate endpoints with `requireAuth`**. Read identity strictly from `req.user.id`—never from `req.body.user_id` or `req.query.user_id`.
- **Always wrap async route handlers with `asyncHandler(...)`** from `backend-node/src/utils/asyncHandler.js` (Express 4 does not catch rejected promises automatically).
- **Validate URL IDs before querying MongoDB**:
  ```javascript
  if (!ObjectId.isValid(interview_id)) {
    return res.status(400).json({ detail: 'Invalid interview identifier.' });
  }
  ```
- **Verify ownership before returning or mutating any resource**:
  ```javascript
  if (resource.user_id !== req.user.id) {
    return res.status(403).json({ detail: 'You do not own this resource.' });
  }
  ```
- **Validate inputs with `.strict()` Zod schemas** to block mass assignment.

---

## 7. Frontend `AuthProvider` & Route Guards

- **`AuthProvider` & `useAuth()` (`frontend/src/lib/authContext.jsx`)**:
  - Exposes `{ user, token, isAuthenticated, isLoading, loggedOut, login, register, logout, refreshUser }`.
  - Stores JWT in `localStorage` under `'preppulse_token'`.
  - Registers a `401` handler with `api.setUnauthorizedHandler(...)` (`frontend/src/lib/api.js`) so expired or revoked tokens automatically clear local auth state on any non-credential API call.
  - Call `await refreshUser()` after updating profile/preferences so `Header`, `Sidebar`, and `DashboardPage` reflect changes immediately.
- **Route Guards (`frontend/src/features/auth/ProtectedRoute.jsx`, `frontend/src/App.jsx`)**:
  - `<ProtectedRoute>`: Shows loading spinner while `isLoading`; redirects unauthenticated users to `/login` (preserving `state.from` unless `loggedOut` is true).
  - `<PublicOnlyRoute>`: Wraps `/login` and `/register` so already-authenticated users redirect to `/dashboard`.
- **Responsive Layout**: `AppLayout`, `Sidebar`, and `Header` include a mobile/tablet drawer (`< lg`) while keeping `lg:pl-72` on desktop.

---

## 8. Node-to-Python Internal Authentication Contract

- Client: `aiServiceClient` in `backend-node/src/services/aiService.js`
- Server: `backend/app/api/internal_ai.py`
- Every `POST` request from Node.js to Python includes:
  - Header: `X-Internal-Secret: <config.internalServiceSecret>`
  - Python `verify_internal_secret()` rejects missing/mismatched headers with `403`.
- Endpoints:
  - `GET /internal/ai/health` (no secret required; used by Node `/api/v1/health`)
  - `POST /internal/ai/generate-questions` → `{ job_role, round_type, difficulty, topics, total_questions }` → `{ questions, count }`
  - `POST /internal/ai/evaluate-answer` → `{ question, candidate_answer, job_role, difficulty, round_type }` → 4-metric evaluation JSON
  - `POST /internal/ai/whole-debrief` → `{ interview, transcript }` → whole-interview report JSON
- If Python is unreachable or returns non-200, `aiServiceClient` logs a warning and falls back to deterministic generators/evaluators so the Node.js API does not crash.

---

## 9. Environment Variables (Local Development)

Copy `.env.example` to `.env` (never commit `.env` or real secrets). Required names:

| Variable | Purpose | Dev Default / Example |
| :--- | :--- | :--- |
| `ENVIRONMENT` | Runtime mode (`development`, `test`, `production`) | `development` |
| `PORT` | Node.js API port | `8000` |
| `PYTHON_AI_SERVICE_URL` | Python AI service base URL | `http://127.0.0.1:8001` |
| `AI_SERVICE_PORT` | Python AI service port | `8001` |
| `INTERNAL_SERVICE_SECRET` | Shared Node↔Python secret (`>=32` chars in prod) | *(set secure secret)* |
| `GROQ_API_KEY` | Groq LLM API key (backend-only) | *(optional in dev)* |
| `GROQ_MODEL` | Groq model identifier | `openai/gpt-oss-120b` |
| `MONGODB_URI` | MongoDB connection string | `mongodb://localhost:27017` |
| `MONGODB_DATABASE` | Target MongoDB database name | `preppulse_db` |
| `ALLOW_MOCK_DB` | Allow in-memory `MockDb` fallback in dev/test (`false` required in prod) | `true` (dev) / `false` (prod) |
| `JWT_SECRET_KEY` | JWT signing key (`>=32` chars, non-default required in prod) | *(generate random hex)* |
| `JWT_ALGORITHM` | JWT signing algorithm | `HS256` |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Token lifetime in minutes | `120` |
| `FRONTEND_ORIGINS` | Comma-separated allowed CORS origins | `http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000` |
| `RATE_LIMIT_PER_MINUTE` | Max auth requests/IP/minute on `/register` & `/login` | `60` |

> In `ENVIRONMENT=production`, `validateProductionConfig()` throws on startup if `JWT_SECRET_KEY` or `INTERNAL_SERVICE_SECRET` uses a default/placeholder or is `< 32` chars, if `ALLOW_MOCK_DB=true`, or if `FRONTEND_ORIGINS` is empty. Demo accounts (`arjun.patel@example.com`, `admin@preppulse.ai`) and Login quick-fill buttons are disabled in production.

---

## 10. Startup Instructions & Ports

1. **MongoDB** (Port `27017`, or Atlas; optional in dev when `ALLOW_MOCK_DB=true`).
2. **Python AI Microservice (Port `8001`)** *(requires Python 3.12)*:
   ```powershell
   cd backend
   python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
   ```
3. **Node.js Primary Backend (Port `8000`)**:
   ```powershell
   cd backend-node
   npm install
   npm start
   ```
4. **React Frontend (Port `5173`)**:
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```

---

## 11. API Integration Examples for Team Members

### Frontend Component Using `api` & `useAuth`
```javascript
import { api } from '../../lib/api';
import { useAuth } from '../../lib/authContext';

// Inside a protected React component:
const { user, refreshUser } = useAuth();

// Example 1: Call a Part 2/3/4 endpoint (Authorization header & 401 auto-clear handled by api.js)
const data = await api.interviews.create({
  job_role: user.profile?.target_role || 'Backend Engineer',
  difficulty: 'senior',
  timed_mode: user.preferences?.timed_mode_default ?? true,
  total_questions: 5,
});

// Example 2: Update a single preference without resetting others
await api.auth.updateProfile({ preferences: { timed_mode_default: false } });
await refreshUser();
```

### New Protected Backend Route Template (`backend-node/src/routes/*.js`)
```javascript
import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getCollection } from '../db/mongodb.js';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

router.get('/:resource_id', requireAuth, asyncHandler(async (req, res) => {
  const id = String(req.params.resource_id);
  if (!ObjectId.isValid(id)) {
    return res.status(400).json({ detail: 'Invalid resource identifier.' });
  }
  const doc = await getCollection('interviews').findOne({ _id: new ObjectId(id) });
  if (!doc) return res.status(404).json({ detail: 'Resource not found.' });
  if (doc.user_id !== req.user.id) return res.status(403).json({ detail: 'Forbidden.' });
  res.json({ ...doc, id: doc._id.toString() });
}));
```

---

## 12. Known Limitations (Especially Live MongoDB & Python Verification)

1. **Live MongoDB Not Verified Locally**: Local `127.0.0.1:27017` / Docker / WSL were unavailable and the configured remote `MONGODB_URI` failed TLS handshake (`SSL alert number 80`). Therefore, live MongoDB unique index enforcement, replica-set multi-document transactions, standalone fallback, and `revoked_tokens` TTL purging were verified via `MockDb` and code inspection—not against a running MongoDB server.
2. **Python `pytest` Suite Not Run Locally**: `.venv` references an absent Python 3.12 runtime, and system Python 3.14/3.15 cannot load `.venv\Lib\site-packages` `cp312` binary wheels (`pydantic_core._pydantic_core` `ImportError`). Node-to-Python `/internal/ai/*` integration was verified against a local HTTP stub matching the FastAPI contract rather than a live Python 3.12 Uvicorn process.
3. **Single-Instance Rate Limiter**: `createRateLimiter` uses an in-memory `Map` per Node process; horizontal scaling requires replacing it with a shared store (e.g., Redis).

---

## 13. Rules for Modifying Shared Auth, User & Database Code Without Breaking Part 1

1. **Do NOT remove `asyncHandler`**, `validateProductionConfig()`, `requireAuth`, or `centralErrorHandler`.
2. **Do NOT relax `.strict()` Zod schemas** or expose `password_hash`, raw DB errors, or stack traces in API responses.
3. **Keep `user_id: req.user.id` on every user-owned document** and register any new user-owned collection in `USER_OWNED_COLLECTIONS` inside `backend-node/src/routes/auth.js` so account deletion leaves zero orphan data.
4. **Never reintroduce `structuredClone` in `MockCollection`** (it strips `ObjectId` prototypes and turns `_id.toString()` into `"[object Object]"`).
5. **Keep `MockDb` compatibility** if adding new MongoDB operators (update `MockCollection` in `backend-node/src/db/mongodb.js` alongside production queries).
6. **Never bypass `api.js` or duplicate auth state** in React components—always use `useAuth()` and `api.*`.
7. **Never log** `req.headers.authorization`, passwords, JWTs, or `.env` secrets, and never commit `.env`.
8. **Run full verification after every shared change**:
   - `cd backend-node; npm.cmd test` (40+ tests passing)
   - `cd frontend; npm.cmd test` (27+ tests passing)
   - `cd frontend; npm.cmd run build` and `npm.cmd run lint` (0 errors)
