# THE LAST OPERATOR

> **WHEN THE PLAN FAILS, THE MISSION DOESN'T.**

**THE LAST OPERATOR** (`v2.3.0`) is an autonomous crisis-response agent operating inside the simulated coastal city of **Vesper** (10 districts, 15 corridors, 5 specialized response units, depleting reserves, and cascading disruptions). Unlike passive LLM wrappers, it pairs **Gemini strategic planning** with a **Deterministic Policy Gateway**, prompt-injection boundary defense, evidence-based outcome verification, strict hidden-event isolation (`WeakMap`), tamper-evident SHA-256 auditing, and a server-enforced code-authorized Emergency Kill Switch.

**Live Preview URL:** [https://the-last-operator.ai.studio](https://the-last-operator.ai.studio) *(verified HTTP 200; note: the public hosted preview may lag the latest `v2.3.0` local commit until redeployed — run locally via Quick Start below to evaluate all `v2.3.0` features without needing a Gemini API key).*

![THE LAST OPERATOR — Command Center](docs/screenshots/01-command-center.png)

---

## What Makes the Autonomy Real

- **AI Proposals Affect Executable Plans — Never Bypass Safety**: When `GEMINI_API_KEY` is configured and **Reasoning Engine** is set to **Hybrid AI**, Gemini (`gemini-4-hydrogen`) receives a sanitized `<UNTRUSTED_OBSERVATION_JSON>` operational snapshot (`buildWorldObservation`) and outputs concrete `AIStrategicDecision` JSON proposals (priority overrides, unit assignments, preferred/avoided corridors, deferrals, and fallback plans). Every proposal is grounded against live world entities and validated by the **Deterministic Policy Gateway** (`src/backend/policy/guardrails.ts`).
- **Rejection-Feedback Adaptation**: When the gateway blocks an unsafe, prompt-injected, or hallucinated AI proposal (e.g., routing a ground unit onto a blocked or unverified corridor), the rejection reason feeds immediately into `attemptRejectionAdaptation()` to deploy Aerial Recon Echo, compute a safe detour, or substitute a capable idle unit.
- **Observable 7-Field Decision Traces & Live Ablation**: Every decision displays explicit attribution (`GEMINI AI`, `AI-ADAPTED`, `DET FALLBACK`, `RECOVERY`, `DETERMINISTIC`), Situation, Reasoning, Action, Policy Outcome, Trade-off, and Next Decision. Operators can toggle **Hybrid AI vs. Deterministic** live in the sidebar or run paired **AI vs. Deterministic Ablation** benchmarks.
- **Transparent Fallback & Recovery**: Without an API key—or on `timeout`, `rate_limited`, `invalid_key`, `empty_response`, `invalid_json`, or `schema_invalid`—the agent logs `AI_FALLBACK_TRIGGERED` and executes deterministically, logging `AI_RECOVERED` automatically if Gemini recovers.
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
- `npm test` — Run all automated Vitest suites (`9 files, 41 tests`)

---

## Evaluation: Comparative Benchmark vs. Adversarial Stress Suite

THE LAST OPERATOR separates **comparative performance benchmarking** from **adversarial robustness stress testing**:

### 1. Comparative Performance Benchmark (75 Twin Unknown Crisis Seeds · `v2.3.0`)
Evaluates **THE LAST OPERATOR** (`allowAI: false` for deterministic reproducibility) against an upgraded **Capability- & Resource-Aware Greedy Baseline** (`0` invalid dispatches for both agents; paired 95% confidence intervals and CSV/JSON export; full methodology & prior-vs-current disclosure in [`BENCHMARK_REPORT.md`](./BENCHMARK_REPORT.md)):

| Difficulty (25 Seeds Each) | Operator Score | Baseline Score | Paired Delta (95% CI) | Invalid (Op / Base) | Record (W/L/T) |
| --- | ---: | ---: | --- | :---: | ---: |
| **Standard** (`202601+`) | **94.9** | 94.5 | **+0.44** `[-0.17, +1.05]` | **0** / **0** | 3W / 0L / 22T |
| **Severe** (`302601+`) | **90.2** | 89.6 | **+0.60** `[-1.90, +3.10]` | **0** / **0** | 5W / 4L / 16T |
| **Extreme** (`402601+`) | **85.4** | 84.8 | **+0.52** `[-1.29, +2.33]` | **0** / **0** | 10W / 4L / 11T |

> **Honest Interpretation**: After fixing a v2.2.0 baseline fuel/capability bug (`0` invalid baseline dispatches in v2.3.0), the deterministic operator maintains an `18W / 8L / 49T` record and higher mean score/completion across all 3 tiers, though the deterministic-only margin is not statistically significant at 95% CI. Use **Benchmark → AI vs. Det Ablation** with `GEMINI_API_KEY` set to measure live Gemini strategic gain on identical seeds.

### 2. Adversarial Robustness Stress Suite & Automated Tests
Tests **safety invariants and graceful failure** (Kill Switch `403` bypass resistance, prompt injection, blocked corridors, disabled units, depleted reserves, impossible missions, hallucinated AI proposals, AI outages/recovery, oscillation guard, and tight deadlines) — full ledger in [`TEST_REPORT.md`](./TEST_REPORT.md):
- **Vitest Automated Suite (`npm test`)**: **9/9 files passed, 41/41 tests passed (0 warnings)**
- **Robustness Stress Suite**: **24/24 cases passed (100%)**, 100% recovery success rate, `5` invalid/hallucinated actions blocked, Kill Switch verified (`0` post-halt operations)
- **TypeScript & Build**: `npm run lint` **0 errors**, `npm run build` **clean**

---

## Security & Governance Summary

- **Operator Auth Gate & First-Run Provisioning**: All `/api/*` operational routes and SSE telemetry streams require an in-memory `Authorization: Bearer` token (never stored in `localStorage` or query strings). Passwords, Kill Switch codes, and security answers are hashed server-side with salted `scrypt` (`crypto.timingSafeEqual`) and protected by sliding-window rate limiting.
- **Server-Enforced Code-Only Kill Switch**: Both engaging `EMERGENCY STOP` and performing **Authorized Human Reset** require a verified Kill Switch Authorization Code; while engaged, **all 12 mutating `/api/mission/*` endpoints** return `403 KILL_SWITCH_AUTH_REQUIRED` and log attempts to the SHA-256 audit chain.
- **Prompt-Injection Defense**: Operational strings (directives, incident titles, alerts) are sanitized in `observation.ts`, wrapped inside explicit `<UNTRUSTED_OBSERVATION_JSON>` boundaries in `aiAdvisor.ts`, and unconditionally enforced by the deterministic Policy Gateway.
- **Authenticated Credential Rotation & Dual-Method Recovery**: Signed-in operators can rotate credentials, configure a recovery email, and select 1–3 personal security questions (verified one at a time). Kill Switch code recovery requires an active authenticated session (`401` if unauthenticated). Production Email OTP strictly requires SMTP (`503 SMTP_NOT_CONFIGURED` if unset).

---

## Real Application Screenshots

All screenshots below were captured directly from the running production build (`1440×900`):

| Stage | Screenshot |
| --- | --- |
| 1. Command Center | [`docs/screenshots/01-command-center.png`](docs/screenshots/01-command-center.png) |
| 2. Mission Start | [`docs/screenshots/02-mission-start.png`](docs/screenshots/02-mission-start.png) |
| 3. Autonomous Planning & 7-Field Trace | [`docs/screenshots/03-autonomous-planning.png`](docs/screenshots/03-autonomous-planning.png) |
| 4. Action Execution | [`docs/screenshots/04-action-execution.png`](docs/screenshots/04-action-execution.png) |
| 5. Plan Collapse | [`docs/screenshots/05-plan-collapse.png`](docs/screenshots/05-plan-collapse.png) |
| 6. Recovery & Detour | [`docs/screenshots/06-recovery.png`](docs/screenshots/06-recovery.png) |
| 7. Unknown Crisis (`SEVERE`) | [`docs/screenshots/07-unknown-crisis.png`](docs/screenshots/07-unknown-crisis.png) |
| 8. Comparative Benchmark & 95% CI | [`docs/screenshots/08-benchmark.png`](docs/screenshots/08-benchmark.png) |
| 9. 24-Case Stress Suite | [`docs/screenshots/09-stress-tests.png`](docs/screenshots/09-stress-tests.png) |
| 10. Mission Report | [`docs/screenshots/10-mission-report.png`](docs/screenshots/10-mission-report.png) |

![Comparative Benchmark & Paired 95% CI](docs/screenshots/08-benchmark.png)

---

## Documentation Index
- [`AGENT.md`](./AGENT.md) — Agent cognitive loop, Hybrid AI schema, policy validation, recovery & anti-oscillation mechanics
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System architecture, `WeakMap` hidden-event isolation, API surface, and security model
- [`BENCHMARK_REPORT.md`](./BENCHMARK_REPORT.md) — Executed 75-seed comparative benchmark results, paired 95% CIs & baseline audit disclosure
- [`TEST_REPORT.md`](./TEST_REPORT.md) — Executed Vitest (`41/41`) and 24-case adversarial robustness stress-test ledger
- [`SAFETY.md`](./SAFETY.md) — Safety invariants, Policy Gateway rules, Kill Switch, and operator authentication
- [`THREAT_MODEL.md`](./THREAT_MODEL.md) — Prompt injection, hallucination, oscillation, resource exhaustion, and auth threat mitigations
- [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md) — Step-by-step live demo walkthrough with `Next Event` pacing
- [`CHANGELOG.md`](./CHANGELOG.md) — Release & security hardening history
