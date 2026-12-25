# PrepPulse — REST API Reference Guide

Base Path: `/api/v1`  
Authentication: HTTP Bearer Token (`Authorization: Bearer <token>`)

---

## 1. Authentication & User Management Endpoints

### `POST /auth/register`
Creates a new candidate account (rate-limited by `RATE_LIMIT_PER_MINUTE`). Email is normalized (`trim().toLowerCase()`).
- **Request Body**:
  ```json
  {
    "name": "Arjun Patel",
    "email": "arjun.patel@example.com",
    "password": "ValidPassword123!",
    "profile": {
      "target_role": "Backend Engineer",
      "target_level": "Mid",
      "experience_years": 3,
      "primary_language": "Java"
    }
  }
  ```
- **Response** (`201 Created`):
  ```json
  {
    "access_token": "eyJhbGciOi...",
    "token_type": "bearer",
    "user": {
      "id": "67b9f...",
      "name": "Arjun Patel",
      "email": "arjun.patel@example.com",
      "profile": {
        "target_role": "Backend Engineer",
        "target_level": "Mid",
        "experience_years": 3,
        "primary_language": "Java"
      },
      "preferences": {
        "theme": "light",
        "timed_mode_default": true,
        "sound_enabled": true
      }
    }
  }
  ```
- **Errors**: `400` duplicate email, `422` validation error, `429` rate limit exceeded.

### `POST /auth/login`
Authenticates with normalized email and password (rate-limited by `RATE_LIMIT_PER_MINUTE`). Returns an identical `401` message for unknown email or invalid password.
- **Request Body**:
  ```json
  {
    "email": "arjun.patel@example.com",
    "password": "ValidPassword123!"
  }
  ```
- **Response** (`200 OK`): Auth token (`HS256` JWT with `jti`) and sanitized user payload (no `password_hash`).

### `POST /auth/logout`
Requires Bearer token. Persistently revokes the current token's `jti` in the `revoked_tokens` collection.
- **Response** (`200 OK`):
  ```json
  { "success": true, "message": "Logged out successfully." }
  ```

### `GET /auth/me`
Requires Bearer token. Retrieves authenticated candidate's sanitized profile and preferences.

### `PUT /auth/me` and `PATCH /auth/me`
Requires Bearer token. Performs strict partial updates on `name`, `profile` (`target_role`, `target_level` in `Junior|Mid|Senior|Staff`, `experience_years` `0–50`, `primary_language`), and `preferences` (`theme` in `light|ivory|dark`, `timed_mode_default`, `sound_enabled`). Unspecified keys are preserved; protected fields (`id`, `_id`, `email`, `password_hash`, `role`) are rejected (`422`).

### `DELETE /auth/me`
Requires Bearer token, explicit confirmation, and password verification. Permanently deletes the user account and all associated `interviews`, `questions`, `answers`, `evaluations`, `achievements`, `practice_activity`, and `revoked_tokens` records, and revokes the active JWT.
- **Request Body**:
  ```json
  {
    "confirmation": "DELETE",
    "password": "ValidPassword123!"
  }
  ```
- **Response** (`200 OK`): `{ "success": true, "message": "Account and all associated records permanently deleted.", "deleted_counts": { ... } }`
- **Errors**: `401` unauthenticated, `403` incorrect password, `422` missing or invalid confirmation.

---

## 2. Interview Management Endpoints

### `POST /interviews/`
Configures and launches a new interview session.
- **Request Body**:
  ```json
  {
    "job_role": "Senior Backend Engineer (Java & Distributed Systems)",
    "interview_type": "technical",
    "difficulty": "senior",
    "selected_topics": ["Distributed Systems", "SQL Indexing"],
    "total_questions": 3,
    "timed_mode": true
  }
  ```
- **Response** (`201 Created`):
  ```json
  {
    "id": "67b9fa...",
    "job_role": "Senior Backend Engineer...",
    "status": "in_progress",
    "current_question_index": 0,
    "current_question": {
      "id": "67b9fb...",
      "question_text": "How do LSM-trees compare to B+ trees in high-write transactional systems?",
      "topic": "Distributed Storage",
      "difficulty": "senior",
      "order": 0
    }
  }
  ```

### `GET /interviews/active`
Retrieves currently unfinished interview session for session recovery.

### `GET /interviews/{id}`
Retrieves session details by ID.

### `POST /interviews/{id}/questions/{q_id}/answer`
Submits an answer and runs the LangGraph AI evaluation node.
- **Request Body**:
  ```json
  {
    "answer_text": "LSM-Trees append writes sequentially to a write-ahead log (WAL) and memory table, while B+ trees require random page writes..."
  }
  ```
- **Response** (`200 OK`):
  ```json
  {
    "technical_accuracy": 92.0,
    "relevance": 95.0,
    "completeness": 88.0,
    "clarity": 90.0,
    "overall_score": 91.5,
    "strengths": ["Clear distinction between sequential vs random I/O"],
    "missing_concepts": ["Bloom filters used to optimize read latency"],
    "feedback": "Strong architectural breakdown.",
    "model_answer": "A comprehensive answer highlights that LSM-Trees buffer in MemTable..."
  }
  ```

### `POST /interviews/{id}/skip`
Skips the current question and advances session.

### `POST /interviews/{id}/end`
Prematurely concludes the interview session.

### `GET /interviews/{id}/report`
Retrieves final interview debrief, aggregate score, and recommendations.

---

## 3. Analytics, Coach & Gamification

### `GET /dashboard/`
Returns candidate velocity curve, recent evaluations, and AI coach prescription.

### `GET /coach/`
Returns personalized practice drills and diagnostic telemetry.

### `GET /analytics/dna`
Returns multi-dimensional competency vector and topic mastery breakdown.

### `GET /analytics/skill-tree`
Returns competency Directed Acyclic Graph (DAG) with prerequisites and status.

### `GET /gamification/achievements`
Returns XP, levels, daily streak, and milestone badges.

### `GET /history/`
Returns paginated list of past interviews with query filters.
