# THE LAST OPERATOR

> **WHEN THE PLAN FAILS, THE MISSION DOESN'T.**

**Live Published App:** [https://the-last-operator.ai.studio](https://the-last-operator.ai.studio)

**THE LAST OPERATOR** is an autonomous crisis-response simulation agent built for the **Agentware 72-Hour Hackathon (Hackathon Raptors)**. It operates inside the simulated coastal city of **Vesper** (10 districts, 15 corridors, 5 specialized response units, depleting reserves, and cascading disruptions), combining **Gemini AI strategic decision-making** with a **Deterministic Policy Gateway**, evidence-based outcome verification, tamper-evident SHA-256 auditing, and an absolute Emergency Kill Switch.

---

## Key Capabilities

### 1. Hybrid AI Strategic Autonomy + Deterministic Policy Gateway
Gemini (`gemini-4-hydrogen`) is no longer a passive commentator — it receives a structured world observation snapshot and proposes concrete operational decisions (`AIStrategicDecision` JSON schema): priority overrides, unit assignments, preferred/avoided corridors, objective deferrals, trade-offs, and fallback plans.

Every AI proposal passes through the **Deterministic Policy Gateway**:
- **Entity Grounding**: Rejects any hallucinated unit, incident, route, or district ID.
- **Safety & Feasibility Verification**: Enforces unit capability matching, resource reserves, blocked/flooded/unverified corridor restrictions, and dependency ordering.
- **Rejection-Feedback Adaptation Loop**: When the Policy Gateway rejects an unsafe or infeasible AI proposal (e.g., driving onto an unverified or blocked route), the rejection reason feeds immediately into safe adaptation (deploying Aerial Recon Echo, computing a safe detour corridor, or substituting a capable idle unit).
- **Honest Attribution & Fallback**: Every decision trace in the UI and audit log is explicitly attributed (`GEMINI AI`, `ADAPTED`, or `DETERMINISTIC`). On API timeout, rate limit, missing key, or invalid JSON, the agent transparently logs `AI_FALLBACK_TRIGGERED` and continues safely via the deterministic engine.

### 2. Mission & Evaluation Modes
- **Operation: Blackout** — Default 5-emergency blackout crisis with degrading North Hospital backup power, blocked corridors, and expanding Riverside flooding.
- **The Plan Collapses** — Live demonstration scenario featuring cascading road collapse, ICU power crisis, and conflicting route intelligence requiring live recovery and replanning.
- **Unknown Crisis Mode** — Seeded procedural crisis generator (`standard`, `severe`, `extreme` difficulties, 13 dynamic event types, simultaneous events) with **strict information isolation**: future events are stored in a private `WeakMap` inaccessible to the agent observation engine, planner, or serialized `WorldState`.
- **Comparative Benchmark Dashboard** — Evaluates **THE LAST OPERATOR** head-to-head against a competent greedy baseline agent across 1, 5, 10, 25, or 50 identical cloned Unknown Crisis seeds with isolated state and honest win/loss/tie reporting.
- **Automated 24-Case Stress-Test Suite** — Runs 18 adversarial edge cases (blocked routes, conflicting intel, disabled units, depleted reserves, impossible missions, mid-action kill switch, hallucinated AI proposals, timeouts, malformed JSON, unsafe directives, plan oscillation, tight clocks) plus 6 seeded variation sweeps.

### 3. Verified Quantitative Results (Executed, Non-Fabricated)
Across **75 isolated twin Unknown Crisis runs** (25 seeds each at `standard`, `severe`, and `extreme` difficulty; see [`BENCHMARK_REPORT.md`](./BENCHMARK_REPORT.md)):

| Difficulty (25 Seeds Each) | Operator Score | Baseline Score | Operator Success Rate | Baseline Success Rate | Record (W/L/T) |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Standard** (`seed 202601+`) | **94.9** | 92.5 | **96.0%** | 80.0% | 7W / 0L / 18T |
| **Severe** (`seed 302601+`) | **90.2** | 87.0 | **64.0%** | 44.0% | 10W / 2L / 13T |
| **Extreme** (`seed 402601+`) | **85.4** | 80.6 | **52.0%** | 24.0% | 13W / 3L / 9T |

Automated Verification Suite (see [`TEST_REPORT.md`](./TEST_REPORT.md)):
- **Vitest Suite**: **8/8 test files passed, 34/34 tests passed** (`npm test`)
- **Robustness Stress Suite**: **24/24 cases passed (100%)**, 100% recovery success rate, Kill Switch verified (`0` post-halt operations)
- **TypeScript & Build**: `npm run lint` (`tsc --noEmit`) **0 errors**, `npm run build` **clean**

### 4. Operator Authorization, Kill Switch Code & Dual-Method Recovery
- **Command Authorization Gate (`LoginPage`)**: All operational API routes and live SSE telemetry streams require a verified `Authorization: Bearer` session token (held strictly in memory; passwords hashed server-side via salted `scrypt`).
- **Code-Only Kill Switch Authorization (`KillSwitchResetModal`)**: Both **engaging** `EMERGENCY STOP` (`POST /api/mission/emergency-stop`) and performing **Authorized Human Reset** (`POST /api/mission/reset`) require entering the **Kill Switch Authorization Code** (code only; testing default: `1234`). Unauthorized attempts are blocked (`403`) and logged in the SHA-256 audit chain.
- **Authorized Credential Rotation (`SecuritySettingsModal`)**: Signed-in personnel can change their Login Password (by verifying the **previous password**), change the Kill Switch Authorization Code (by verifying the **previous code**), update the recovery email, and choose 1–3 personal security questions from the selectable question bank (or write custom questions).
- **Dual-Method Recovery (Login ID/Password & Kill Switch Code)**:
  1. **Associated Email Verification**: Single-use hashed 6-digit OTP sent via `nodemailer` SMTP when `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS` are configured (e.g., `smtp.gmail.com` port `587` with a Gmail App Password), or testing inbox preview when SMTP is unset. Testing email: `harrypotterweasley41@gmail.com`.
  2. **Operator-Chosen Security Question**: Operators choose their own questions and answers inside **Security → Recovery & Questions** from a selectable bank of 8 standard questions (or custom). During recovery, the user selects **one question at a time** from a dropdown (never all questions at once).

| Testing Default Setting | Value | Environment Override |
| --- | --- | --- |
| **Login ID** | `alias` | `OPERATOR_LOGIN_ID` |
| **Login Password** | `1234` | `OPERATOR_PASSWORD` |
| **Kill Switch Authorization Code (Engage & Reset)** | `1234` | `OPERATOR_KILL_SWITCH_CODE` |
| **Associated Recovery Email** | `harrypotterweasley41@gmail.com` | `OPERATOR_RECOVERY_EMAIL` |
| **Security Questions** | Operator-chosen in **Security → Recovery & Questions** (none pre-seeded unless env vars set) | `OPERATOR_SEC_Q1..3` / `OPERATOR_SEC_A1..3` |
| **Optional Live Email SMTP** | Recommended: `smtp.gmail.com` (port `587`, Gmail App Password) or Resend/Brevo | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` |

---

## Quick Start

```bash
npm install
# Optional: set GEMINI_API_KEY in your environment for Hybrid Gemini AI mode
# Optional: override OPERATOR_* and SMTP_* variables from .env.example before production deployment
npm run dev
```

Open `http://localhost:3000` and sign in with Login ID `alias` and Password `1234` (testing defaults).

### Scripts
- `npm run dev` — Run Express backend + Vite middleware on port `3000`
- `npm run build` — Production Vite bundle
- `npm run lint` — TypeScript strict type-check (`tsc --noEmit`)
- `npm test` — Run all automated Vitest tests (simulation, agent, safety, auth & kill-switch authorization, AI integration, Unknown Crisis, benchmark, and 24-case stress suite)

---

## Documentation Index
- [`AGENT.md`](./AGENT.md) — Agent cognitive loop, Hybrid AI schema, policy validation, recovery & anti-oscillation mechanics
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — System architecture, information isolation (`WeakMap`), API surface, and UI panels
- [`BENCHMARK_REPORT.md`](./BENCHMARK_REPORT.md) — Real executed 75-run comparative benchmark results & statistical methodology
- [`TEST_REPORT.md`](./TEST_REPORT.md) — Real executed Vitest and 24-case adversarial stress-test results
- [`SAFETY.md`](./SAFETY.md) — Safety invariants, Policy Gateway rules, Emergency Kill Switch, and human approval gate
- [`THREAT_MODEL.md`](./THREAT_MODEL.md) — Prompt injection, hallucination, loop, resource exhaustion, and failure threat mitigations
- [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md) — Step-by-step live hackathon demo script with Demo Resilience (`Next Event`) workflow
- [`CHANGELOG.md`](./CHANGELOG.md) — Full engineering upgrade log
