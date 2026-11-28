# THE LAST OPERATOR

> **WHEN THE PLAN FAILS, THE MISSION DOESN'T.**

**THE LAST OPERATOR** is an autonomous crisis-response agent operating inside the simulated coastal city of **Vesper** (10 districts, 15 corridors, 5 specialized response units, depleting reserves, and cascading disruptions). Unlike passive LLM wrappers, it pairs **Gemini strategic planning** with a **Deterministic Policy Gateway**, evidence-based outcome verification, strict hidden-event isolation (`WeakMap`), tamper-evident SHA-256 auditing, and a code-authorized Emergency Kill Switch.

**Live Preview URL:** [https://the-last-operator.ai.studio](https://the-last-operator.ai.studio) *(verified HTTP 200; note that judges running locally can also operate the full demo without a Gemini API key via the built-in deterministic engine).*

![THE LAST OPERATOR — Command Center](docs/screenshots/01-command-center.png)

---

## What Makes the Autonomy Real

- **AI Proposals Affect Executable Plans — Never Bypass Safety**: When `GEMINI_API_KEY` is configured, Gemini (`gemini-4-hydrogen`) receives a structured observation snapshot (`buildWorldObservation`) and outputs concrete `AIStrategicDecision` JSON proposals (priority overrides, unit assignments, preferred/avoided corridors, deferrals, and fallback plans). Every proposal is grounded against live world entities and validated by the **Deterministic Policy Gateway** (`src/backend/policy/guardrails.ts`).
- **Rejection-Feedback Adaptation**: When the gateway blocks an unsafe or hallucinated AI proposal (e.g., routing a ground unit onto a blocked or unverified corridor), the rejection reason feeds immediately into `attemptRejectionAdaptation()` to deploy Aerial Recon Echo, compute a safe detour, or substitute a capable idle unit.
- **Honest Attribution & Zero-API Demo Reliability**: Every action is attributed (`GEMINI AI`, `ADAPTED`, or `DETERMINISTIC`). Without an API key—or on timeout, rate limit, or malformed JSON—the agent transparently logs `AI_FALLBACK_TRIGGERED` and executes reliably via the deterministic planner.
- **Unknown Crisis Information Isolation**: Seeded procedural crises (`standard`, `severe`, `extreme`) store future disruptions in a module-private `WeakMap<WorldState, HiddenCrisisSchedule>` excluded from `WorldState`, JSON serialization, SSE frames, and agent observations.

---

## Quick Start

```bash
npm install
# Optional: copy .env.example to .env and configure GEMINI_API_KEY, OPERATOR_*, or SMTP_*
npm run dev
```

Open `http://localhost:3000`:
- **First-Run Operator Setup**: On a fresh instance without `OPERATOR_PASSWORD` configured in the environment, the console displays a one-time **First-Run Operator Setup** screen to create your Login ID, Password (min 6 characters), and Kill Switch Authorization Code, then permanently locks setup.
- **No Gemini Key Required for Demo**: If `GEMINI_API_KEY` is unset, the top bar displays `ENGINE: Deterministic Fallback (no_key)` and all scenarios, Unknown Crisis seeds, Comparative Benchmarks, and Stress Tests run deterministically.

### Scripts
- `npm run dev` — Run Express backend + Vite middleware on port `3000`
- `npm run build` — Production Vite bundle (`dist/`)
- `npm run lint` — TypeScript strict check (`tsc --noEmit`)
- `npm test` — Run all automated Vitest suites (`8 files, 35 tests`)

---

## Evaluation: Comparative Benchmark vs. Adversarial Stress Suite

THE LAST OPERATOR separates **comparative performance benchmarking** from **adversarial robustness stress testing**:

### 1. Comparative Performance Benchmark (75 Twin Unknown Crisis Seeds)
Evaluates **THE LAST OPERATOR** against a competent greedy baseline on identical deep-cloned Unknown Crisis seeds (`allowAI: false` for deterministic reproducibility; full details in [`BENCHMARK_REPORT.md`](./BENCHMARK_REPORT.md)):

| Difficulty (25 Seeds Each) | Operator Score | Baseline Score | Operator Success | Baseline Success | Invalid Dispatches (Op / Base) | Record (W/L/T) |
| --- | ---: | ---: | ---: | ---: | :---: | ---: |
| **Standard** (`seed 202601+`) | **94.9** | 92.5 | **96.0%** | 80.0% | **0** / 195 | 7W / 0L / 18T |
| **Severe** (`seed 302601+`) | **90.2** | 87.0 | **64.0%** | 44.0% | **0** / 392 | 10W / 2L / 13T |
| **Extreme** (`seed 402601+`) | **85.4** | 80.6 | **52.0%** | 24.0% | **0** / 733 | 13W / 3L / 9T |

### 2. Adversarial Robustness Stress Suite (24 Edge & Failure Cases)
Tests **safety invariants and graceful failure** (blocked corridors, disabled units, depleted reserves, impossible missions, mid-action Kill Switch, hallucinated AI proposals, API timeouts, malformed JSON, unsafe directives, plan oscillation, and tight deadlines) — **not** a head-to-head score benchmark (full details in [`TEST_REPORT.md`](./TEST_REPORT.md)):
- **Vitest Automated Suite (`npm test`)**: **8/8 files passed, 35/35 tests passed**
- **Robustness Stress Suite**: **24/24 cases passed (100%)**, 100% recovery success rate, `5` invalid/hallucinated actions blocked, Kill Switch verified (`0` post-halt operations)
- **TypeScript & Build**: `npm run lint` **0 errors**, `npm run build` **clean**

---

## Security & Governance Summary

- **Operator Auth Gate & First-Run Provisioning**: All `/api/*` operational routes and SSE telemetry streams require an in-memory `Authorization: Bearer` token (never stored in `localStorage` or query strings). Passwords, Kill Switch codes, and security answers are hashed server-side with salted `scrypt` (`crypto.timingSafeEqual`) and protected by sliding-window rate limiting.
- **Code-Only Kill Switch Authorization**: Both engaging `EMERGENCY STOP` and performing **Authorized Human Reset** require a verified Kill Switch Authorization Code; unauthorized attempts return `403` and append to the SHA-256 audit chain.
- **Authenticated Credential Rotation & Dual-Method Recovery**: Signed-in operators can rotate credentials (requiring previous password/code), configure a recovery email, and select 1–3 personal security questions (verified one at a time). Kill Switch code recovery requires an active authenticated session (`401` if unauthenticated). Email OTP recovery requires live SMTP configuration in production (`503 SMTP_NOT_CONFIGURED` if unset; OTPs are never returned in production responses).

---

## Real Application Screenshots

All screenshots below were captured directly from the running production build (`1440×900`):

| Stage | Screenshot |
| --- | --- |
| 1. Command Center | [`docs/screenshots/01-command-center.png`](docs/screenshots/01-command-center.png) |
| 2. Mission Start | [`docs/screenshots/02-mission-start.png`](docs/screenshots/02-mission-start.png) |
| 3. Autonomous Planning | [`docs/screenshots/03-autonomous-planning.png`](docs/screenshots/03-autonomous-planning.png) |
| 4. Action Execution | [`docs/screenshots/04-action-execution.png`](docs/screenshots/04-action-execution.png) |
| 5. Plan Collapse | [`docs/screenshots/05-plan-collapse.png`](docs/screenshots/05-plan-collapse.png) |
| 6. Recovery & Detour | [`docs/screenshots/06-recovery.png`](docs/screenshots/06-recovery.png) |
| 7. Unknown Crisis (`SEVERE`) | [`docs/screenshots/07-unknown-crisis.png`](docs/screenshots/07-unknown-crisis.png) |
| 8. Comparative Benchmark | [`docs/screenshots/08-benchmark.png`](docs/screenshots/08-benchmark.png) |
| 9. 24-Case Stress Suite | [`docs/screenshots/09-stress-tests.png`](docs/screenshots/09-stress-tests.png) |
| 10. Mission Report | [`docs/screenshots/10-mission-report.png`](docs/screenshots/10-mission-report.png) |

![Plan Collapse & Autonomous Recovery](docs/screenshots/06-recovery.png)

---

## Documentation Index
- [`AGENT.md`](./AGENT.md) — Agent cognitive loop, Hybrid AI schema, policy validation, recovery & anti-oscillation mechanics
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System architecture, `WeakMap` hidden-event isolation, API surface, and security model
- [`BENCHMARK_REPORT.md`](./BENCHMARK_REPORT.md) — Executed 75-seed comparative benchmark results & statistical methodology
- [`TEST_REPORT.md`](./TEST_REPORT.md) — Executed Vitest (`35/35`) and 24-case adversarial robustness stress-test ledger
- [`SAFETY.md`](./SAFETY.md) — Safety invariants, Policy Gateway rules, Kill Switch, and operator authentication
- [`THREAT_MODEL.md`](./THREAT_MODEL.md) — Prompt injection, hallucination, oscillation, resource exhaustion, and auth threat mitigations
- [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md) — Step-by-step live demo walkthrough with `Next Event` pacing
- [`CHANGELOG.md`](./CHANGELOG.md) — Release & security hardening history
