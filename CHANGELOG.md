# CHANGELOG.md — THE LAST OPERATOR Autonomy & Hackathon Upgrade

## v2.1.0 — Operator Authorization Gate, Kill Switch Reset Code & Dual-Method Recovery

### Security & Access Control
- **Operator Login & Authorization Gate (`src/backend/auth/authService.ts`, `src/components/LoginPage.tsx`)**: Protected all `/api/*` mission, telemetry, SSE, benchmark, and stress endpoints with server-verified `Authorization: Bearer` tokens held strictly in memory, salted `scrypt` hashing, and sliding-window brute-force rate limiting. Testing default credentials: Login ID `alias`, Password `1234` (overridable via `OPERATOR_LOGIN_ID` / `OPERATOR_PASSWORD`).
- **Authorized Kill Switch Human Reset (`src/components/KillSwitchResetModal.tsx`, `server.ts`, `src/backend/controller.ts`)**: Clearing an engaged Emergency Kill Switch now requires a verified **Kill Switch Reset Authorization Code** (testing default: `1234`, overridable via `OPERATOR_KILL_SWITCH_CODE`). Unauthorized reset attempts and scenario-switch bypasses are blocked (`403`) and logged to the SHA-256 audit chain (`KILL_SWITCH_RESET_DENIED` / `KILL_SWITCH_RESET_AUTHORIZED`).
- **Authorized Credential Rotation (`src/components/SecuritySettingsModal.tsx`)**: Signed-in operators can change their Login Password (by verifying the previous password), change the Kill Switch Reset Authorization Code (by verifying the previous code), and manage the associated recovery email and 3 security questions.
- **Dual-Method Recovery (`src/components/CredentialRecoveryPanel.tsx`)**: Added two independent recovery/retrieval channels for both Operator Login (ID & Password) and Kill Switch Reset Code:
  1. **Associated Email Verification** (`harrypotterweasley41@gmail.com` default; single-use hashed 6-digit OTP with 10-minute expiry and testing inbox preview when SMTP is unset).
  2. **3 Security Questions Challenge** (`vesper`, `rescue alpha`, `central` defaults; case-insensitive `scrypt`-hashed verification).
- **Automated Verification**: Added `tests/auth_and_kill_switch_auth.test.ts` covering login, Bearer enforcement, Kill Switch code enforcement, previous-password/code rotation, email OTP recovery, and security question recovery/customization.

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

### UI, Testing & Documentation
- Added `BenchmarkView.tsx`, `StressTestView.tsx`, Unknown Crisis seed/difficulty controls in `ControlSidebar.tsx`, **Next Event** demo resilience button in `HeaderBar.tsx`, **Live Autonomy Pipeline** & **Decision Impact Pipeline** (`AI Proposal → Policy Validation → Execution → Verified Outcome`) in `OperationsPanel.tsx`, readable `.txt` audit report export, and AI attribution metrics in `MissionReportModal.tsx`.
- Expanded automated Vitest suite from 18 to **29 tests across 7 files** (100% passing), executed 75 benchmark seed pairs and 24 stress cases, and updated all documentation including `BENCHMARK_REPORT.md` and `TEST_REPORT.md`.
