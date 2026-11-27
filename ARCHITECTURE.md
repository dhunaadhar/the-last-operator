# ARCHITECTURE.md — THE LAST OPERATOR System Architecture

## 1. High-Level Topology

THE LAST OPERATOR is a full-stack TypeScript web application served from a single Node.js/Express backend (`server.ts`, port `3000`) with a React 19 + Tailwind CSS v4 tactical command UI and Server-Sent Events (`/api/events`) real-time state streaming.

```
┌──────────────────────────────────────────────────────────────────────────┐
│                         REACT TACTICAL COMMAND UI                        │
│  LoginPage · CredentialRecoveryPanel · KillSwitchResetModal              │
│  SecuritySettingsModal · HeaderBar · ControlSidebar · CityMap (SVG)      │
│  OperationsPanel (Plan & AI · Decision Impact · Recovery · Score · Audit)│
│  BenchmarkView (vs Baseline) · StressTestView (24 Edge Cases)            │
└──────────────────────────┬──────────────────────────▲────────────────────┘
                           │ REST + Bearer Auth       │ Authenticated SSE
┌──────────────────────────▼──────────────────────────┴────────────────────┐
│                       EXPRESS SERVER (server.ts)                         │
│     OperatorAuthService (scrypt + Bearer) · MissionController            │
├──────────────────────┬───────────────────────┬───────────────────────────┤
│  HYBRID AGENT CORE   │  SIMULATION ENGINE    │  EVALUATION HARNESSES     │
│  - observation.ts    │  - scenarios.ts       │  - benchmark/runner.ts    │
│  - aiAdvisor.ts      │  - unknownCrisis.ts   │    (Isolated twin worlds  │
│  - planner.ts        │    (WeakMap hidden    │     + Greedy Baseline)    │
│  - orchestrator.ts   │     future schedule)  │  - stress/runner.ts       │
│  - stateMachine.ts   │  - engine.ts          │    (18 edge cases + 6     │
├──────────────────────┴─ - graph.ts           │     seeded variations)    │
│  AUTH, POLICY & AUDIT  └─────────────────────┴───────────────────────────┤
│  - auth/authService.ts (scrypt auth, Kill Switch code, dual recovery)    │
│  - policy/guardrails.ts (Entity grounding + tool policy validation)      │
│  - tools/gateway.ts (Controlled execution + readable audit formatter)    │
│  - audit/hashChain.ts (SHA-256 tamper-evident ledger)                    │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Strict Information Isolation in Unknown Crisis Mode

In `src/backend/simulation/unknownCrisis.ts`, procedural crisis generation uses a deterministic **Mulberry32 PRNG** seeded by `(seed, difficulty)`.
- Future dynamic events (up to 13 disruption types, including simultaneous multi-event ticks on `severe` and `extreme`) are stored in a module-private `WeakMap<WorldState, HiddenCrisisSchedule>`.
- Because the schedule is never attached as a property on `WorldState`, it **cannot** appear in `JSON.stringify(state)`, SSE frames, `buildWorldObservation()`, or any prompt sent to Gemini.
- Events become visible to the simulation and agent **only** when `popDueHiddenEvents(state, state.tick)` releases events whose `triggerTick <= state.tick`.

---

## 3. Isolated Twin Benchmarking Architecture

`src/backend/benchmark/runner.ts` ensures scientifically fair comparison:
1. One authoritative `templateState` is created via `createInitialWorldState('unknown_crisis', false, { seed, difficulty })`.
2. `cloneWorldStateForBenchmark(templateState)` executes `structuredClone(source)` AND calls `cloneHiddenSchedule(source, clone)` to attach an independent copy of the exact same hidden event queue.
3. **THE LAST OPERATOR** (`runAgentCycle`) and the **Competent Greedy Baseline** (`runBaselineCycle`) execute in complete isolation on identical initial conditions, physics, tool gateway, and verification rules.
4. Multi-run jobs (`1, 5, 10, 25, 50` runs) yield between runs with `setImmediate` and accept an `AbortController` signal for instant cancellation without blocking SSE or HTTP requests.

---

## 4. Operator Authorization, Kill Switch Code & Dual-Method Recovery

`src/backend/auth/authService.ts` secures every operational route and both Emergency Kill Switch actions (engage & reset):
- **Password & Code Storage**: Salted `scrypt` hashes persisted in `.data/operator-auth.json` (gitignored, zero plaintext secrets on disk), with `process.env` override support (`OPERATOR_LOGIN_ID`, `OPERATOR_PASSWORD`, `OPERATOR_KILL_SWITCH_CODE`, `OPERATOR_RECOVERY_EMAIL`, `OPERATOR_SEC_Q1..3`, `OPERATOR_SEC_A1..3`).
- **Testing Defaults**: Login ID `alias`, Password `1234`, Kill Switch Authorization Code `1234` (required for both engaging `EMERGENCY STOP` and Authorized Human Reset), and Associated Recovery Email `harrypotterweasley41@gmail.com`. Security questions are operator-chosen from a selectable bank of 8 standard questions (or custom) inside **Security → Recovery & Questions** rather than pre-filled with unrequested trivia.
- **In-Memory Bearer Auth + Authenticated SSE**: Session tokens (`Authorization: Bearer`) live exclusively in React memory (never `localStorage`/`sessionStorage`) and authenticate `/api/events` via a `fetch()` `ReadableStream` SSE client so no tokens ever appear in query strings.
- **Dual Recovery Channels**: Both Login ID/Password and Kill Switch Authorization Code can be retrieved/reset via **Method 1 (Associated Email 6-digit OTP via `nodemailer` SMTP or testing preview)** or **Method 2 (choosing 1 configured Security Question at a time from a dropdown)**.

---

## 5. API Surface (`server.ts`, Zod-Validated)

| Endpoint | Method | Auth | Purpose |
| --- | --- | :---: | --- |
| `/health` | `GET` | Public | Liveness check (`healthy`, `simulation`, `agent`, `auth`) |
| `/api/auth/login` | `POST` | Public | Authenticate operator (`alias` / `1234` default) and issue Bearer token |
| `/api/auth/recovery/options` | `GET` | Public | Masked recovery email, configured question prompts, and selectable question bank (no answers) |
| `/api/auth/recovery/email/request` | `POST` | Public | Issue single-use hashed 6-digit OTP for `login` or `kill_switch` (sends real SMTP email if configured) |
| `/api/auth/recovery/email/verify` | `POST` | Public | Verify email OTP, recover Login ID, and reset password or Kill Switch code |
| `/api/auth/recovery/questions/verify` | `POST` | Public | Verify 1 chosen security question (`questionId` + `answer`), recover Login ID, and reset password or Kill Switch code |
| `/api/auth/me` / `logout` | `GET`/`POST` | Bearer | Inspect active operator profile or revoke session |
| `/api/auth/change-password` | `POST` | Bearer | Rotate Login Password after verifying previous password |
| `/api/auth/change-kill-switch-code` | `POST` | Bearer | Rotate Kill Switch Authorization Code after verifying previous code |
| `/api/auth/security-settings` | `POST` | Bearer | Update recovery email and/or 1–3 operator-chosen security questions (requires current password) |
| `/api/state` | `GET` | Bearer | Authoritative `WorldState` snapshot |
| `/api/events` | `GET` | Bearer | Authenticated real-time Server-Sent Events stream |
| `/api/ai/status` | `GET` | Bearer | AI engine status & `aiInfluence` counters (never exposes keys) |
| `/api/mission/start` | `POST` | Bearer | Start scenario (`operation_blackout`, `the_plan_collapses`, `unknown_crisis` + `seed`, `difficulty`); blocked (`403`) if Kill Switch active |
| `/api/mission/pause` / `resume` | `POST` | Bearer | Pause or resume autonomous loop |
| `/api/mission/skip-event` | `POST` | Bearer | Demo resilience: safely advance to next disruption tick |
| `/api/mission/reset` | `POST` | Bearer | Reset mission; requires verified `authorizationCode` (`1234` default) when Kill Switch is active |
| `/api/mission/emergency-stop` | `POST` | Bearer | Activate Emergency Kill Switch immediately; requires verified `authorizationCode` (`1234` default, code only) |
| `/api/mission/speed` / `mode` | `POST` | Bearer | Adjust speed (`1x..8x`) or posture (`autonomous`, `command`, `crisis`) |
| `/api/mission/approval-gate` / `approve` | `POST` | Bearer | Toggle or resolve human-in-the-loop high-risk approval |
| `/api/mission/directive` / `directive/toggle` | `POST` | Bearer | Issue or toggle commander strategic directives |
| `/api/mission/inject` / `chaos` | `POST` | Bearer | Inject any of 13 live disruptions or configure Chaos Mode |
| `/api/mission/report` | `GET` | Bearer | Structured after-action `MissionReport` JSON |
| `/api/mission/audit` | `GET` | Bearer | Tamper-evident SHA-256 audit log JSON |
| `/api/mission/audit-report` | `GET` | Bearer | Human-readable plain-text mission audit report (`.txt`) |
| `/api/benchmark/run` / `status` / `cancel` | `POST`/`GET` | Bearer | Run, poll, or cancel 1–50 seed comparative benchmarks |
| `/api/stress/run` / `status` / `cancel` | `POST`/`GET` | Bearer | Run, poll, or cancel the 24-case robustness stress suite |
