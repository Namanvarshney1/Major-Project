# PrepPulse — Part 1 Implementation Report
## User Management & Platform Foundation

**Project**: PrepPulse — An AI-Powered Intelligent Interview Preparation and Evaluation System  
**Scope**: Part 1 (User Management & Platform Foundation)  
**Assessment Status**: **Implemented and locally verified** (MockDb, Node HTTP, JSDOM Vitest, Vite build, and Oxlint verified; live MongoDB & Python 3.12 runtime checks remain unverified locally due to environment unavailability)  

---

## 1. Project Architecture

PrepPulse uses a three-layer decoupled architecture that is fully preserved:

```
React Frontend (JavaScript/JSX, Vite, Tailwind CSS, React Router, TanStack Query) — Port 5173
        │  (/api/v1 proxy → http://127.0.0.1:8000, HS256 JWT Bearer)
        ▼
Node.js + Express Primary API Backend (ES Modules, MongoDB Driver, Argon2id, Zod) — Port 8000
        │                                               │
        │                                               ▼ (X-Internal-Secret, Port 8001)
        │                                   Python FastAPI AI Microservice
        │                                   (LangGraph 10-node workflow, LangChain, Groq)
        ▼                                               │
MongoDB (or MockDb fallback in dev/test) ◄──────────────┘
```

- **Node.js (`backend-node/`, Port `8000`)** is the primary client-facing REST backend.
- **Python (`backend/`, Port `8001`)** is preserved as the AI microservice and legacy reference service.

---

## 2. Part 1 Scope & Objectives

Part 1 establishes secure, reliable user management and platform infrastructure across:
1. Candidate registration & duplicate email prevention.
2. Login, Argon2id verification, HS256 JWT issuance/validation, and persistent logout revocation.
3. Centralized React authentication context, `ProtectedRoute` / `PublicOnlyRoute`, and automatic `401` session clearing.
4. Candidate profile retrieval and updates (`name`, `target_role`, `target_level`, `experience_years`, `primary_language`).
5. User settings/preferences persistence (`theme`, `timed_mode_default`, `sound_enabled`).
6. Safe, confirmed multi-collection account deletion with password verification.
7. Database foundation, indexing, and MockDb operator compatibility.
8. Security hardening (strict CORS, production secret validation, rate limiting, mass-assignment prevention, IDOR checks, Express 4 async error handling).
9. API & documentation standardization.

---

## 3. Phase C Implementation (Auth, JWT, Logout & Protected Routes)

- **Registration & Login (`backend-node/src/routes/auth.js`)**: Normalized emails (`trim().toLowerCase()`), trimmed names, validated password bounds (`6–128` chars, non-whitespace), hashed passwords with Argon2id (`security.js`), caught `E11000` duplicate-key races, omitted `password_hash` from all responses, and returned identical `401` messages for unknown email vs wrong password.
- **JWT & Persistent Revocation (`backend-node/src/services/security.js`, `src/middleware/auth.js`)**: Added cryptographic `jti` (`randomUUID`) to every JWT, implemented `verifyAccessTokenDetailed()` to distinguish expired vs invalid tokens, added `POST /api/v1/auth/logout` persisting `jti` to MongoDB `revoked_tokens` (TTL-indexed by `expires_at`), and tightened `requireAuth` to strictly look up users by `ObjectId` (`sub`) without email fallback.
- **Frontend Auth & Routes (`frontend/src/lib/api.js`, `authContext.jsx`, `ProtectedRoute.jsx`, `App.jsx`, `LoginPage.jsx`, `RegisterPage.jsx`)**: Wired `api.auth.logout()`, automatic `401` session clearing, `PublicOnlyRoute` redirecting authenticated users away from `/login` and `/register`, client-side form validation, consistent `target_level` options, `experience_years`/`primary_language` fields on registration, and dev/demo-gated quick-fill buttons (`import.meta.env.DEV || VITE_ENABLE_DEMO_AUTH === 'true'`).

---

## 4. Phase D Implementation (Profile Management & Settings)

- **Profile & Settings Endpoints (`backend-node/src/routes/auth.js`)**: Hardened `PUT /api/v1/auth/me` and added `PATCH /api/v1/auth/me` using `.strict()` Zod schemas (`name`, `profile.{target_role, target_level, experience_years, primary_language}`, `preferences.{theme, timed_mode_default, sound_enabled}`).
- **Partial Update Preservation**: Updates build dot-notation `$set` maps only for explicitly provided keys, preserving unspecified preferences and profile fields. Protected fields (`id`, `_id`, `email`, `password_hash`, `role`) are rejected with `422`.
- **MockDb Dot-Notation Compatibility (`backend-node/src/db/mongodb.js`)**: Upgraded `MockCollection.updateOne` and `matches` to handle dot-notation paths and `$exists`/`$in` operators, plus `ObjectId`/`Date`-safe deep cloning.
- **Settings UI (`frontend/src/features/settings/SettingsPage.jsx`)**: Fixed `experience_years` zero-value handling using `?? 0`, expanded range to `0–50`, added UI controls for `theme` (`light`, `ivory`, `dark`), `timed_mode_default`, and `sound_enabled`, normalized legacy `target_level` labels, added inline validation, and refreshed `AuthContext` upon save.

---

## 5. Phase E Implementation (Account Deletion, Authorization, Security, CORS & Error Handling)

- **Account Deletion (`DELETE /api/v1/auth/me`)**: Requires `{ confirmation: "DELETE", password }` via `.strict()` schema, verifies Argon2id password (`403` on mismatch), deletes all user-owned records via `deleteMany({ user_id })` across `interviews`, `questions`, `answers`, `evaluations`, `achievements`, `practice_activity`, and `revoked_tokens`, deletes the user document, uses MongoDB transactions when supported by the deployment with a sequential fallback on standalone/mock deployments, verifies zero remaining user records across all collections before returning `200`, and revokes the active JWT.
- **Settings Danger Zone (`SettingsPage.jsx`)**: Added an explicit confirmation form requiring `"DELETE"` and current password, displaying validation/server errors without clearing local auth state unless deletion succeeds, and updating the security card protocol label to `JWT Bearer Token (HS256)`.
- **Authorization & Express 4 Error Handling**: Created `asyncHandler` and `AppError` (`utils/asyncHandler.js`), wrapped all async route handlers across `routes/*.js`, validated `ObjectId.isValid(...)` on route parameters, enforced interview ownership (`403`) on `GET /interviews/:interview_id/questions/:question_id/evaluation`, and exported sanitized `centralErrorHandler` (`app.js`).
- **Security, CORS & Rate Limiting**: Restricted CORS (`app.js`) to configured `FRONTEND_ORIGINS` (permitting `localhost`/`127.0.0.1` only in non-production, rejecting untrusted origins with `403`, and allowing `PATCH`); added `validateProductionConfig()` (`config.js`, invoked in `server.js`); gated demo/admin seeding to `environment !== 'production'`; and applied separate `registerRateLimiter` and `loginRateLimiter` (`middleware/rateLimit.js`) on `/register` and `/login`.

---

## 6. Phase F Integration Work

- **Frontend Navigation & Session Redirects**: Updated `AuthContext` (`loggedOut` flag) and `ProtectedRoute` so explicit logout clears `from` redirect state and logs back into `/dashboard` cleanly.
- **Responsive Layout (`AppLayout.jsx`, `Sidebar.jsx`, `Header.jsx`)**: Added a slide-over mobile/tablet drawer (`< lg`) while keeping the desktop `lg:pl-72` / `lg:left-72` layout and Stitch visual aesthetic unchanged.
- **End-to-End & AI Contract Verification**: Verified the full 9-step user journey against the Node.js HTTP server (`integration-phase-f.test.js`), Node-to-Python `/internal/ai/*` contract + `X-Internal-Secret` + fallback resilience against a local HTTP stub, and full React router/auth flow (`IntegrationFlow.test.jsx`).

---

## 7. Files Created, Modified, and Removed

### Created
- `backend-node/src/utils/asyncHandler.js`
- `backend-node/src/middleware/rateLimit.js`
- `backend-node/test/auth-phase-c.test.js`
- `backend-node/test/profile-settings-phase-d.test.js`
- `backend-node/test/security-deletion-phase-e.test.js`
- `backend-node/test/integration-phase-f.test.js`
- `frontend/src/test/SettingsProfile.test.jsx`
- `frontend/src/test/IntegrationFlow.test.jsx`
- `docs/PART_1_IMPLEMENTATION_REPORT.md`

### Modified
- `backend-node/src/app.js`, `config.js`, `server.js`, `db/mongodb.js`, `middleware/auth.js`, `services/security.js`
- `backend-node/src/routes/auth.js`, `interviews.js`, `evaluations.js`, `dashboard.js`, `coach.js`, `analytics.js`, `gamification.js`, `history.js`, `health.js`
- `frontend/src/App.jsx`, `lib/api.js`, `lib/authContext.jsx`, `components/layout/{AppLayout,Header,Sidebar}.jsx`, `features/auth/{LoginPage,RegisterPage,ProtectedRoute}.jsx`, `features/settings/SettingsPage.jsx`
- `frontend/src/test/{AuthValidation,NavigationAndApp}.test.jsx`
- `README.md`, `docs/api-guide.md`, `docs/security.md`

### Removed
- `backend-node/src/db/mongodb.ts` (verified unused broken TypeScript duplicate with zero imports or dependencies).

---

## 8. Authentication & Authorization Design

- **Password Hashing**: Argon2id (`argon2.argon2id`, 64 MiB memory in non-test / 4 MiB in test, `timeCost: 2`, `parallelism: 1`, `hashLength: 32`).
- **Tokens**: `HS256` JWTs containing `{ sub, email, jti, iat, exp }`.
- **Verification**: `requireAuth` checks `Bearer` header format, verifies signature/expiry, confirms `jti` is absent from `revoked_tokens`, loads user strictly by `_id: ObjectId(sub)`, and attaches sanitized `req.user` (without `password_hash`).
- **Multi-Tenant Isolation**: All user-owned queries and mutations filter by `user_id: req.user.id` and return `403` on cross-user access attempts.

---

## 9. API Endpoints & Request/Response Examples

- **Base URL**: `/api/v1` (Frontend Vite proxy forwards `/api` → `http://127.0.0.1:8000`).

### `POST /api/v1/auth/register`
Request:
```json
{
  "name": "Meera Nair",
  "email": "meera@example.com",
  "password": "StrongPassword123!",
  "profile": {
    "target_role": "Backend Engineer",
    "target_level": "Junior",
    "experience_years": 0,
    "primary_language": "Python"
  }
}
```
Response (`201 Created`):
```json
{
  "access_token": "<jwt>",
  "token_type": "bearer",
  "user": {
    "id": "67b9...",
    "name": "Meera Nair",
    "email": "meera@example.com",
    "profile": {
      "target_role": "Backend Engineer",
      "target_level": "Junior",
      "experience_years": 0,
      "primary_language": "Python"
    },
    "preferences": {
      "theme": "light",
      "timed_mode_default": true,
      "sound_enabled": true
    },
    "created_at": "2026-12-13T...",
    "updated_at": "2026-12-13T..."
  }
}
```

### `POST /api/v1/auth/login`
Request: `{ "email": "meera@example.com", "password": "StrongPassword123!" }`  
Response (`200 OK`): `{ "access_token": "<jwt>", "token_type": "bearer", "user": { ... } }` (`401` `"Invalid email or password."` for both unknown email and bad password).

### `POST /api/v1/auth/logout` (Bearer JWT)
Response (`200 OK`): `{ "success": true, "message": "Logged out successfully." }`

### `GET /api/v1/auth/me` (Bearer JWT)
Response (`200 OK`): Sanitized user object (`id`, `name`, `email`, `profile`, `preferences`, `created_at`, `updated_at`).

### `PUT /api/v1/auth/me` & `PATCH /api/v1/auth/me` (Bearer JWT)
Request: `{ "preferences": { "timed_mode_default": false } }`  
Response (`200 OK`): Updated user object with `theme` and `sound_enabled` preserved (`422` on invalid values or protected fields like `email`/`password_hash`/`id`/`role`).

### `DELETE /api/v1/auth/me` (Bearer JWT)
Request: `{ "confirmation": "DELETE", "password": "StrongPassword123!" }`  
Response (`200 OK`): `{ "success": true, "message": "Account and all associated records permanently deleted.", "deleted_counts": { "interviews": 1, ... } }`

---

## 10. MongoDB Collections & Relevant Indexes

Configured in `backend-node/src/db/mongodb.js` (`createDbIndexes()`):
- **`users`**: `{ email: 1 }` (`unique: true`).
- **`revoked_tokens`**: `{ jti: 1 }` (`unique: true`), `{ expires_at: 1 }` (`expireAfterSeconds: 0` TTL index).
- **`interviews`**: `{ user_id: 1, status: 1 }`, `{ created_at: -1 }`.
- **`questions`**: `{ interview_id: 1, order: 1 }`.
- **`answers`**: `{ interview_id: 1, question_id: 1 }`.
- **`evaluations`**: `{ interview_id: 1, question_id: 1 }`.
- **`achievements`**: `{ user_id: 1, achievement_key: 1 }`.
- **`practice_activity`**: `{ user_id: 1, date: 1 }`.

---

## 11. Account Deletion Behavior

1. Validates `"DELETE"` literal + non-empty `password` (`422` if invalid).
2. Verifies Argon2id password (`403` if incorrect).
3. Deletes all documents matching `{ user_id: userId }` across `interviews`, `questions`, `answers`, `evaluations`, `achievements`, `practice_activity`, and `revoked_tokens`, plus `{ _id: ObjectId(userId) }` in `users`.
4. Uses MongoDB multi-document transactions (`session.withTransaction`) when supported, falling back to sequential scoped cleanup if the deployment does not support transactions (e.g., standalone MongoDB or `MockDb`).
5. Verifies `countDocuments({ user_id: userId }) === 0` across all 6 collections and user absence before returning `200`, and revokes the current token's `jti`.

---

## 12. Security & Configuration Requirements

- `validateProductionConfig()` requires `ENVIRONMENT=production` deployments to provide:
  - Non-default `JWT_SECRET_KEY` (`>= 32` characters).
  - Non-default `INTERNAL_SERVICE_SECRET` (`>= 32` characters).
  - Non-empty `MONGODB_URI` with `ALLOW_MOCK_DB` disabled (`false`).
  - Non-empty `FRONTEND_ORIGINS`.
- Demo/admin account seeding (`arjun.patel@example.com`, `admin@preppulse.ai`) and Login quick-fill buttons are restricted to non-production/demo modes.
- Passwords, tokens, hashes, and API keys are never logged or returned in API error responses.

---

## 13. Environment Variables (Template Names Only)

Documented in `.env.example` (no real secrets included):
- `ENVIRONMENT`, `LOG_LEVEL`, `PORT`
- `PYTHON_AI_SERVICE_URL`, `AI_SERVICE_PORT`, `INTERNAL_SERVICE_SECRET`
- `GROQ_API_KEY`, `GROQ_MODEL`
- `MONGODB_URI`, `MONGODB_DATABASE`, `ALLOW_MOCK_DB`
- `JWT_SECRET_KEY`, `JWT_ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES`
- `FRONTEND_ORIGINS`, `RATE_LIMIT_PER_MINUTE`

---

## 14. Installation & Startup Instructions

1. **Configure `.env`** from `.env.example` in root/backend directories (set secure `JWT_SECRET_KEY` and `INTERNAL_SERVICE_SECRET`; enable `ALLOW_MOCK_DB=true` in development if MongoDB is offline).
2. **Start Python AI Microservice (Port `8001`)** *(requires Python 3.12 environment)*:
   ```powershell
   cd backend
   python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
   ```
3. **Start Node.js Primary Backend (Port `8000`)**:
   ```powershell
   cd backend-node
   npm install
   npm start
   ```
4. **Start React Frontend (Port `5173`)**:
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
   Access the app at `http://localhost:5173`.

---

## 15. Test Results (Executed After Final Code Edits)

| Suite / Check | Command | Mode | Result |
| :--- | :--- | :--- | :--- |
| **Node.js Backend Suite** | `cd backend-node; npm.cmd test` | `MockDb` + Express HTTP + local AI HTTP stub | **40 passed, 0 failed** across 6 suites (`ai-service-e2e`: 2, `backend`: 17, `auth-phase-c`: 6, `profile-settings-phase-d`: 6, `security-deletion-phase-e`: 7, `integration-phase-f`: 2) |
| **Frontend Test Suite** | `cd frontend; npm.cmd test` | Vitest + JSDOM + mocked `fetch` | **7 files passed, 27 tests passed** (`UIComponents`: 5, `NavigationAndApp`: 4, `AuthValidation`: 6, `InterviewSetup`: 2, `QuestionNavigationAndReport`: 5, `SettingsProfile`: 4, `IntegrationFlow`: 1) |
| **Frontend Production Build** | `cd frontend; npm.cmd run build` | Vite `v8.3.5` | **Passed** (`2586` modules transformed, built in `900ms`) |
| **Frontend Linter** | `cd frontend; npm.cmd run lint` | `oxlint` | **0 errors** (`27` non-blocking warnings across `37` files in `43ms`) |
| **Python FastAPI `pytest`** | Attempted `.venv` & Python `3.14` | Local workstation | **Not run / Blocked** (missing Python 3.12 runtime) |

---

## 16. Manual & Automated Integration Verification Performed

- Verified `aiServiceClient` against a real local HTTP server implementing `/internal/ai/health`, `/internal/ai/generate-questions`, `/internal/ai/evaluate-answer`, and `/internal/ai/whole-debrief` with `X-Internal-Secret` verification and `403`/`500`/offline fallback.
- Verified the complete 9-step candidate workflow (register → login → profile retrieve/update → settings persistence → dashboard/analytics → interview AI workflow → logout → re-login & delete account → old JWT rejection) over real HTTP against the Express app.
- Attempted live MongoDB connectivity check (`MongoClient` ping) against configured `MONGODB_URI`; connection failed during TLS handshake (`SSL alert number 80`), and no local `mongod` / Docker daemon / WSL runtime was installed.

---

## 17. Unverified Behavior & Environment Limitations

1. **Live MongoDB Behavior**: Unique index enforcement under real MongoDB, replica-set transaction commit/rollback, standalone transaction fallback on a real server, and background TTL deletion of `revoked_tokens` were verified via `MockDb` and code inspection only—not against a live MongoDB server.
2. **Python FastAPI Service (`backend/`)**: `.venv` references an absent Python 3.12 executable (`C:\Users\varsh\AppData\Roaming\uv\python\cpython-3.12-windows-x86_64-none`), and global Python 3.14/3.15 cannot load `.venv\Lib\site-packages` `cp312` binary wheels (`ImportError: cannot import name 'ArgsKwargs' from 'pydantic_core._pydantic_core'`). The Node-to-Python HTTP contract was tested against a local HTTP stub rather than the live FastAPI process.

---

## 18. Known Issues & Recommended Future Work

1. **Provision Python 3.12 + MongoDB Environment**: Install Python 3.12 (or recreate `.venv` with compatible wheels) and allowlist/start MongoDB (local `mongod`, Docker, or Atlas IP allowlist) to run live DB and `pytest` verification in CI/staging.
2. **Distributed Rate Limiting Store**: `createRateLimiter` uses an in-memory `Map`; for multi-instance horizontal scaling in production, swap to a shared Redis-backed store.
3. **Chunk Code-Splitting**: Vite production build emits a standard warning on bundle size (`> 500 kB`); route-level `React.lazy` splitting can be added in future optimization without changing behavior.
