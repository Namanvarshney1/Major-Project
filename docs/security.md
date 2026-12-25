# PrepPulse — Security Architecture & Threat Model

PrepPulse implements a defense-in-depth security model across its Node.js primary API (`backend-node/`, Port `8000`) and Python FastAPI AI microservice (`backend/`, Port `8001`).

---

## 1. Cryptographic Authentication & Password Storage

- **Password Hashing Algorithm**: **Argon2id (RFC 9106)** via `argon2` in Node.js (and `argon2-cffi` in Python).
  - Parameters: Memory cost = 65,536 KiB (64 MiB in non-test environments; 4,096 KiB in automated test runs), Time cost = 2 iterations, Hash length = 32 bytes.
  - Zero plaintext passwords or weak MD5/SHA-256 hashes are ever stored or returned in API responses.
- **Session Tokens**: **Signed JWTs (`jsonwebtoken` in Node.js)** using HMAC-SHA256 (`HS256`).
  - Access tokens include `sub`, `email`, `jti` (`randomUUID`), `iat`, and `exp` (`ACCESS_TOKEN_EXPIRE_MINUTES`, default `120` minutes).
  - Invalid, tampered, or expired tokens trigger `401 Unauthorized` responses.
  - **Persistent Revocation**: `POST /api/v1/auth/logout` and `DELETE /api/v1/auth/me` store the token's `jti` in the MongoDB `revoked_tokens` collection (indexed uniquely on `jti` with a TTL index on `expires_at`).
  - **Production Secret Guard**: `validateProductionConfig()` rejects missing, short (`< 32` chars), or default/placeholder `JWT_SECRET_KEY` and `INTERNAL_SERVICE_SECRET` values when `ENVIRONMENT=production`.

---

## 2. Multi-Tenant Resource Isolation & Ownership

Every database query that retrieves, mutates, or deletes user-owned data is scoped to the authenticated `req.user.id`:

```javascript
// Enforced pattern across Node.js route handlers
const interview = await interviewsColl.findOne({ _id: new ObjectId(interview_id) });
if (!interview) return res.status(404).json({ detail: 'Interview not found' });
if (interview.user_id !== req.user.id) {
  return res.status(403).json({ detail: 'You do not own this interview' });
}
```

- Account deletion (`DELETE /api/v1/auth/me`) requires both `"DELETE"` confirmation and password verification, then executes scoped `deleteMany({ user_id: userId })` across all user-owned collections (`interviews`, `questions`, `answers`, `evaluations`, `achievements`, `practice_activity`, `revoked_tokens`), using MongoDB transactions on replica sets with a verified sequential fallback where transactions are unsupported.

---

## 3. Duplicate Protection & Mass-Assignment Prevention

- **Unique Email Index**: `users` enforces `{ email: 1 }, { unique: true }` alongside normalized lowercase/trimmed email handling.
- **Strict Zod Schemas**: All auth/profile/settings payloads are validated with `.strict()` Zod schemas so protected fields (`id`, `_id`, `email`, `password_hash`, `role`) cannot be modified via mass assignment.

---

## 4. API Key & Internal Service Confidentiality

- **Groq API Key**: Kept exclusively within backend environment variables (`GROQ_API_KEY`); never exposed to the React frontend.
- **Service-to-Service Auth**: Node.js authenticates requests to the Python AI microservice (`/internal/ai/*`) with the `X-Internal-Secret` header (`INTERNAL_SERVICE_SECRET`).

---

## 5. Input Sanitization, CORS & Rate Limiting

- **ObjectId Validation**: Route parameters are validated via `ObjectId.isValid()` before querying MongoDB.
- **Strict CORS**: Allowed origins are restricted to `FRONTEND_ORIGINS` (with `localhost`/`127.0.0.1` permitted only outside production); disallowed origins are rejected with `403`.
- **Auth Rate Limiting**: `POST /api/v1/auth/register` and `POST /api/v1/auth/login` enforce fixed-window per-IP rate limiting via `RATE_LIMIT_PER_MINUTE`, returning `429` with `Retry-After`.
- **Sanitized Error Handling**: Express 4 async handlers are wrapped with `asyncHandler`; centralized error middleware masks internal server errors (`500`) without exposing stack traces or connection URIs.
