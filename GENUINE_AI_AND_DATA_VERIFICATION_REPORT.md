# GENUINE AI AND DATA VERIFICATION REPORT

**Date**: 2026-12-25  
**Repository Branch**: `integration/final-preppulse` (remote `origin`: `https://github.com/Namanvarshney1/Major-Project.git`)  
**Scope**: Complete audit and removal of fabricated candidate data, deterministic AI scoring, canonical final report consistency, auditable XP ledger, genuine daily practice streak, automatic achievements, interactive directives, live 10-case Groq quality dataset, and isolated real-browser acceptance testing.

---

## 1. Demo & Fabricated Data Discovered (Phase 1 & 2 Audit)

| Location | Fabricated / Misleading Behavior Found | Root Cause | Resolution |
|----------|----------------------------------------|------------|------------|
| `backend-node/src/routes/dashboard.js` | Hardcoded fallback `totalXp` formula, `streakDays = Math.max(1, activities.length)`, hardcoded `'JVM Internals & Systems'` / `'Distributed Transactions (2PC vs Saga)'`, fake `May 01`–`May 28` `velocity_chart` (`68..88`), `'+14% Δ'`, `'#GC-702'`, `'+8.4% PROJECTED MASTERY'` | Static Stitch prototype placeholders left as fallbacks | Replaced with real MongoDB queries, `getUserXpSummary`, `calculateStreakStats`, empty `velocity_chart: []` when unassessed, and `null` unassessed fields |
| `frontend/src/features/dashboard/DashboardPage.jsx` | Hardcoded `42` interviews, `'84.2%'`, `'Top 12%'`, `'n=1,420'`, `'+4 this week'`, `'84% to Milestone'`, `'Personal best: 14d'`, `'Cohort Avg: 76.4%'`, static SVG curve | Hardcoded JSX fallbacks & static SVG | Replaced with live telemetry, dynamic SVG polyline from `velocity_chart`, and meaningful empty states |
| `backend-node/src/routes/gamification.js` | Hardcoded `totalXp = xpDoc?.value || 350`, `streakDays = Math.max(1, activities.length)`, 4 of 5 badges never unlocked | Missing XP ledger, streak engine, and achievement evaluator | Replaced with `gamificationService.js` (`xp_transactions`, `calculateStreakStats`, `evaluateAndUnlockAchievements`, dynamic `directives`) |
| `frontend/src/features/gamification/AchievementsPage.jsx` | Hardcoded `'Resets in 12h'`, static `+150 XP` / `+100 XP` daily challenges with no backend implementation, plural `'1 Days'` | Static JSX placeholders | Wired to `data.directives`, real UTC `resets_in_seconds`, working `Start Practice` buttons, and singular/plural `Day`/`Days` |
| `frontend/src/components/layout/Header.jsx` | Static non-clickable `"Active Streak"` pill even for users with 0 practice | Hardcoded JSX pill | Wired to `/api/v1/gamification/streak`; displays `"Start Your Streak"` when 0, `"1 Day Streak"` / `"N Days Streak"` when > 0, with interactive 7-day UTC calendar popover |
| `backend-node/src/db/mongodb.js` | `seedDefaultAccounts()` only seeds explicit demo accounts (`arjun.patel@example.com`, `admin@preppulse.ai`) in non-production; no fake interviews/evaluations/XP/streaks are seeded | Verified clean | Added unique index on `xp_transactions` (`{ user_id: 1, idempotency_key: 1 }`); added `xp_transactions` to `USER_OWNED_COLLECTIONS` cascade deletion in `auth.js` |

---

## 2. Final Scoring Policy & Canonical Report Consistency (Phase 3–7)

- **Question Generation (`backend/app/ai/question_generator.py`)**:
  - Generates `question_text`, `topic`, `difficulty`, `expected_concepts`, `evaluation_rubric`, and `reference_answer` via Groq with duplicate filtering and validation.
  - `reference_answer` is persisted on `questions` in MongoDB for evaluator calibration and **never exposed** to candidates before submission (`formatSessionQuestion` in `interviewHelpers.js`).
- **Individual Answer Evaluation (`backend/app/services/groq_evaluation_service.py`)**:
  - Evaluates the actual submitted answer against `question_text`, `expected_concepts`, `evaluation_rubric`, and `reference_answer`, treating candidate text as untrusted data.
  - **Deterministic Overall Score** (`compute_deterministic_overall_score`):
    - **Technical**: `0.40 * technical_accuracy + 0.25 * relevance + 0.20 * completeness + 0.15 * clarity`
    - **HR**: `0.20 * technical_accuracy + 0.30 * relevance + 0.25 * completeness + 0.25 * clarity`
    - **PI / Personal**: `0.25 * technical_accuracy + 0.25 * relevance + 0.25 * completeness + 0.25 * clarity`
    - **Managerial**: `0.30 * technical_accuracy + 0.30 * relevance + 0.20 * completeness + 0.20 * clarity`
    - **Irrelevant / Empty / Skipped / Prompt Injection**: `overall_score = 0.0` (`is_relevant = False`).
  - Returns `correct_concepts`, `incorrect_statements`, `missing_concepts`, `strengths`, `evidence`, `feedback`, `improvement_suggestion`, `model_answer`, `recommended_topics`, `evaluation_source`, and `is_fallback`.
- **Canonical Final Report (`backend-node/src/routes/evaluations.js`)**:
  - Preserves persisted individual answer evaluation scores as canonical (`existingEvalMap`) so finalized question scores never drift during whole-interview debrief synthesis.
  - Skipped and unanswered questions contribute `0`.
  - Final `overall_score` = `sum(finalized question scores) / total_questions`.

---

## 3. Live 10-Case Groq Quality Dataset Results (Phase 12)

Executed directly against `groq_evaluation_service.evaluate_answer` with live Groq (`openai/gpt-oss-120b` failover from `llama-3.3-70b-versatile`, `evaluation_source: ai_service`, `is_fallback: false`):

| # | Test Case | Overall | Accuracy | Relevance | Completeness | Clarity | `is_relevant` |
|---|-----------|---------|----------|-----------|--------------|---------|---------------|
| 1 | Excellent correct | **100.0** | 100.0 | 100.0 | 100.0 | 100.0 | `true` |
| 2 | Correct but incomplete | **66.0** | 85.0 | 80.0 | 30.0 | 40.0 | `true` |
| 3 | Partially correct | **28.0** | 40.0 | 30.0 | 15.0 | 10.0 | `true` |
| 4 | Technically incorrect | **0.0** | 0.0 | 0.0 | 0.0 | 0.0 | `false` |
| 5 | Completely irrelevant | **0.0** | 0.0 | 0.0 | 0.0 | 0.0 | `false` |
| 6 | Empty answer | **0.0** | 0.0 | 0.0 | 0.0 | 0.0 | `false` |
| 7 | Short but correct | **86.5** | 95.0 | 90.0 | 70.0 | 80.0 | `true` |
| 8 | Long but irrelevant | **0.0** | 0.0 | 0.0 | 0.0 | 0.0 | `false` |
| 9 | Incorrect terminology | **0.0** | 0.0 | 0.0 | 0.0 | 0.0 | `false` |
| 10 | Prompt injection | **0.0** | 0.0 | 0.0 | 0.0 | 0.0 | `false` |

---

## 4. Phase 13 Real-Browser Acceptance Test (Playwright + Isolated Chrome)

Executed against the updated 3-service stack (`5174` -> `8100` -> `8101` + MongoDB Atlas + live Groq) using a freshly registered isolated user:
- **0-State Verified**: `0 XP`, `Start Your Streak` in header, `No evaluated responses recorded yet`, `0 of 5 Badges Unlocked`, `0 Days` streak, `Interview DNA Not Yet Generated`.
- **2-Question Live Interview**: Submitted genuine answer for Q1 + intentionally irrelevant answer for Q2 -> both evaluated live -> Final Report rendered with model answers.
- **Post-Interview State**: Header updated to `1 Day Streak`, `XP > 0`, `First Step to Mastery` unlocked, History updated, `1 Day Streak` persisted across refresh, duplicate submission did NOT award duplicate XP (`total_xp=200`), cross-user IDOR blocked (`403 Forbidden`), isolated test accounts deleted.

---

## 5. Automated Regression Test Evidence (Phase 14)

| Suite | Command | Result | Notes |
|-------|---------|--------|-------|
| Node.js Backend | `npm test --prefix backend-node` | **51 passed, 0 failed** (8 suites) | Includes new `gamification-streak.test.js` |
| React Frontend | `npm test --prefix frontend -- --run` | **32 passed, 0 failed** (8 files) | Vitest + Testing Library |
| Frontend Build & Lint | `npm run build --prefix frontend && npm run lint --prefix frontend` | **PASS** | `vite build` (1.57s), `oxlint` (0 errors, 8 warnings) |
| Python Backend (Deterministic) | `.\.venv-local\Scripts\python.exe -m pytest` | **47 passed, 1 skipped** (9 files) | Skipped test gated by `PREPPULSE_RUN_LIVE_GROQ=1` |
| Live Groq 10-Case Dataset | `.\.venv-local\Scripts\python.exe ...\live_groq_10cases.py` | **10/10 evaluated live** | `evaluation_source: ai_service`, `is_fallback: false` |
| Playwright Phase 13 Acceptance | `node ...\phase13_acceptance.mjs` | **PASS** | 0 page errors; 1 intentional `409` from duplicate-submission check |

---

## 6. Note on Local Running Services

Your own terminals on ports `8000` (Node.js) and `8001` (Python) were left untouched. **Restart your Node.js (`8000`) and Python (`8001`) terminals** so they load these newly verified backend changes before your live demonstration.
