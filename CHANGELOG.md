# CHANGELOG.md — THE LAST OPERATOR Release & Hardening Log

## v2.3.0 — Competition-Grade Kill Switch Hardening, Prompt-Injection Defense, Scientific Benchmark & AI Ablation

### Security & AI Safety Hardening
- **Closed Remaining Server-Side Kill Switch Bypass Paths (`server.ts`, `src/backend/controller.ts`)**: Added `requireKillSwitchInactive()` returning HTTP `403 KILL_SWITCH_AUTH_REQUIRED` across all 12 mutating `/api/mission/*` endpoints (`start`, `pause`, `resume`, `skip-event`, `mode`, `ai-mode`, `approval-gate`, `directive`, `directive/toggle`, `inject`, `chaos`, `approve`) and added matching controller guards on `toggleDirective`, `injectEvent`, `configureChaos`, `setHighRiskApprovalGate`, and `setAIEnabled`.
- **Prompt-Injection Boundary & AI Error Recovery (`src/backend/agent/observation.ts`, `src/backend/agent/aiAdvisor.ts`, `src/backend/agent/orchestrator.ts`)**: Added `sanitizeUntrustedText()` stripping control chars/newlines and bounding untrusted operational text, framed prompts with `<UNTRUSTED_OBSERVATION_JSON>` data boundaries, added `invalid_key` and `empty_response` error classifications, and logged `AI_RECOVERED` in both Activity Stream and SHA-256 audit log upon recovery from fallback.

### Scientific Benchmark Credibility & AI Ablation
- **Upgraded Baseline to Capability- & Resource-Aware Greedy Planner (`src/backend/benchmark/runner.ts`)**: Eliminated transit fuel double-counting and added `SAFETY_RESERVES`, global supply, deadline urgency, and `validateToolPolicy()` capability pre-checks — reducing baseline invalid dispatches from `195 / 392 / 733` to **`0 / 0 / 0`** across all 75 paired seeds.
- **Paired 95% Confidence Intervals, Ablation Mode & CSV Export (`src/backend/benchmark/runner.ts`, `src/components/BenchmarkView.tsx`, `src/components/ControlSidebar.tsx`)**: Added Student-t 95% CIs (`pairedStats`), `averageCriticalResolutionTicks`, `totalAICalls`/`totalAIFallbacks`, reproducibility metadata (`appVersion`, `seeds[]`, `aiModel`), live **Hybrid AI vs. Deterministic** reasoning toggle (`POST /api/mission/ai-mode`), **AI vs. Deterministic Ablation** benchmark mode (`comparisonMode: 'ai_vs_deterministic'`), and **Export CSV** alongside JSON.
- **Observable 7-Field Decision Explanations (`src/components/OperationsPanel.tsx`, `src/backend/agent/orchestrator.ts`)**: Upgraded Decision Explanations cards with clear attribution badges (`GEMINI AI`, `AI-ADAPTED`, `DET FALLBACK`, `RECOVERY`, `COMMANDER`, `DETERMINISTIC`) and structured Situation, Reasoning, Action, Policy Outcome, Trade-off, and Next Decision fields.

### Adversarial Testing & Build Hygiene
- **Adversarial Audit Test Suite (`tests/adversarial_audit.test.ts`)**: Added 6 end-to-end adversarial judge tests verifying Kill Switch `403` enforcement across all 12 endpoints, prompt-injection sanitization + Policy Gateway rejection, `empty_response`/`invalid_key`/`AI_RECOVERED` lifecycle, scarce resource contention, upgraded Capability-Aware Greedy Baseline (`0` invalid dispatches + 95% CI), and AI-vs-Deterministic ablation (**9/9 files, 41/41 tests passing**).
- **Build & Identity Polish (`vite.config.ts`, `index.html`)**: Replaced deprecated `__dirname` with `import.meta.dirname` (zero Vitest 5 config warnings) and added crisp inline SVG tactical favicon.

---

## v2.2.0 — Judge-Readiness Security Hardening, Autonomy Side-Effect Fix & Real Visual Verification

### Security Hardening
- **Removed Hardcoded Default Credentials & Personal Recovery Email (`src/backend/auth/authService.ts`, `tests/auth_and_kill_switch_auth.test.ts`, public docs)**: Eliminated all static fallback credentials and personal email addresses from source code, tests, and public documentation. Added atomic one-time **First-Run Operator Setup** (`GET /api/auth/status`, `POST /api/auth/setup`, `LoginPage.tsx`) that locks permanently (`403 ALREADY_CONFIGURED`) once claimed.
- **Eliminated Production Email OTP Leakage (`src/backend/auth/authService.ts`)**: Production requests without SMTP configured now return `503 SMTP_NOT_CONFIGURED` (and `502 SMTP_DELIVERY_FAILED` on transport error) without ever returning raw OTP codes in HTTP responses. Testing inbox previews are strictly gated to test runtimes (`NODE_ENV=test`/`VITEST`) or explicit non-production local dev opt-in (`ALLOW_DEV_RECOVERY_PREVIEW=true`).
- **Enforced Server-Side Auth on Kill Switch Recovery (`server.ts`, `src/services/api.ts`)**: All recovery endpoints (`/api/auth/recovery/email/request`, `/api/auth/recovery/email/verify`, `/api/auth/recovery/questions/verify`) now enforce a valid `Authorization: Bearer` operator session (`401 UNAUTHORIZED`) whenever `target === 'kill_switch'`.
- **Rate Limiting & Transport Hardening (`src/backend/auth/authService.ts`, `server.ts`)**: Added sliding-window rate limiting on credential rotation and security-settings updates, raised minimum login password length to 6 characters, pruned expired sessions on login, disabled `X-Powered-By`, enabled `trust proxy`, and added `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`.

### Autonomy & Presentation Fixes
- **Eliminated Hybrid Planner Dry-Run Side-Effect Leakage (`src/backend/agent/planner.ts`)**: Added `dryRun` mode to `buildDeterministicPlan()` so baseline comparison inside `buildHybridPlan()` no longer mutates `state.incidents` (`failed`/`deferred`/`inc_clear_*`) before evaluating AI proposals.
- **Package Metadata & Real Screenshots (`package.json`, `README.md`, `docs/screenshots/`)**: Replaced boilerplate package metadata with project metadata, reconciled automated test counts (`8/8 files, 35/35 tests`), separated Comparative Benchmark vs. Adversarial Stress Suite reporting, and captured 10 genuine application screenshots from the live production build.

---

## v2.1.0 — Operator Authorization Gate, Code-Authorized Kill Switch & Dual-Method Recovery

### Security & Access Control
- **Operator Login & Authorization Gate (`src/backend/auth/authService.ts`, `src/components/LoginPage.tsx`)**: Protected all `/api/*` mission, telemetry, SSE, benchmark, and stress endpoints with server-verified `Authorization: Bearer` tokens held strictly in memory, salted `scrypt` hashing, and sliding-window brute-force rate limiting.
- **Code-Only Kill Switch Authorization — Engage & Reset (`src/components/KillSwitchResetModal.tsx`, `server.ts`, `src/backend/controller.ts`)**: Both **engaging** `EMERGENCY STOP` and performing **Authorized Human Reset** require a verified **Kill Switch Authorization Code** (code only). Unauthorized attempts and scenario-switch bypasses are blocked (`403`) and logged to the SHA-256 audit chain (`KILL_SWITCH_ENGAGE_DENIED` / `KILL_SWITCH_ENGAGE_AUTHORIZED` / `KILL_SWITCH_RESET_DENIED` / `KILL_SWITCH_RESET_AUTHORIZED`).
- **Authorized Credential Rotation (`src/components/SecuritySettingsModal.tsx`)**: Signed-in operators can change their Login Password (by verifying the previous password), change the Kill Switch Authorization Code (by verifying the previous code), update the associated recovery email, and choose 1–3 personal security questions from a selectable 8-question bank (or custom questions).
- **Dual-Method Recovery (`src/components/CredentialRecoveryPanel.tsx`)**: Added two independent recovery channels:
  1. **Associated Email Verification** (single-use hashed 6-digit OTP with 10-minute expiry and live `nodemailer` SMTP transport).
  2. **Operator-Chosen Security Question** (choose **one** question at a time from a dropdown of the operator's configured questions — never all at once).

---

## v2.0.0 — Hybrid AI Autonomy, Unknown Crisis, Benchmarking & Stress-Test Release

### Central AI Autonomy Upgrade
- **Structured World Observation Engine (`src/backend/agent/observation.ts`)**: Builds complete operational snapshots (objectives, incidents, districts, unit capabilities, reserves, corridors, current plan, recent alerts, policy rejection feedback, safety constraints) with strict isolation from hidden future events.
- **Hybrid AI Strategic Decision Engine (`src/backend/agent/aiAdvisor.ts`, `src/backend/agent/planner.ts`, `src/backend/agent/orchestrator.ts`)**:
  - Upgraded Gemini (`gemini-4-hydrogen`) from passive commentary to structured `AIStrategicDecision` JSON proposals that materially alter priorities, unit assignments, preferred/avoided safe routes, and objective deferrals.
  - Added 12-second timeout, bounded 2-attempt retry, explicit error classification (`AIErrorClass`), honest deterministic fallback (`AI_FALLBACK_TRIGGERED`), and deterministic test provider hooks.
- **Entity Grounding & Rejection-Feedback Adaptation (`src/backend/policy/guardrails.ts`, `src/backend/agent/planner.ts`)**:
  - Added `groundAndValidateAIDecision()` to reject hallucinated IDs and unsafe proposals at the Policy Gateway.
  - Implemented `attemptRejectionAdaptation()` so rejected AI proposals feed directly into safe alternatives (aerial recon inspection, safe corridor detour, or capable unit substitution).
- **Routing Preferences (`src/backend/simulation/graph.ts`, `src/backend/tools/gateway.ts`)**: Extended `findShortestPath` and `executeTool` with `preferredRouteId` and `avoidRouteIds` while keeping hard safety constraints unbypassable.

### Unknown Crisis Mode (Unseen Procedural Crises)
- Added `src/backend/simulation/unknownCrisis.ts` with deterministic Mulberry32 PRNG, `standard`/`severe`/`extreme` difficulties, 13 dynamic event types (including `civilian_population_shift`, `infrastructure_degradation`, `route_reopening`, `secondary_incident`), and simultaneous multi-event ticks.
- Enforced strict hidden-event isolation via module-private `WeakMap<WorldState, HiddenCrisisSchedule>`.

### Recovery & Anti-Looping Hardening
- Added failure classification (`FailureClassification`), diagnosis strings, `MAX_INCIDENT_RETRIES = 3`, `cooldownUntilTick` backoff, repeated-rejection suppression, and plan-signature anti-oscillation detection (`PLAN_OSCILLATION_DETECTED`).

### Comparative Benchmark & Robustness Stress-Test Systems
- Added `src/backend/benchmark/runner.ts` (isolated twin cloning + Competent Greedy Baseline + 1/5/10/25/50 multi-run statistical aggregation + cancellation).
- Added `src/backend/stress/runner.ts` (all 18 adversarial edge cases + 6 seeded variation sweeps + cancellation).
- Added Express Zod-validated routes for Unknown Crisis launch/reset, `POST /api/mission/skip-event`, `GET /api/mission/audit-report`, `/api/benchmark/*`, and `/api/stress/*`.
