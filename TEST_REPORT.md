# Test Report — THE LAST OPERATOR

All test results below reflect actual executed commands in this workspace. No results were fabricated or mocked.

---

## Executed Test Suite (`npm test`)

Command:

```bash
npm test
```

Framework: **Vitest v5.1.2**

### Summary

- **Test Files:** `4 passed (4)`
- **Total Tests:** `18 passed (18)`
- **Exit Code:** `0`
- **Duration:** `2.22s`

---

## Breakdown by Suite

### 1. `tests/simulation.test.ts` — 5/5 Passed (`33ms`)
- `initializes deterministic Operation: Blackout state with 5 emergencies and 2 blocked routes` — **PASS**
- `moves units smoothly along route edges without teleporting and consumes real fuel` — **PASS**
- `prevents ground units from routing through blocked roads while allowing aerial recon` — **PASS**
- `enforces fuel limits and rejects dispatch when fuel is insufficient` — **PASS**
- `mutates real environment state on event injection and invalidates current plan` — **PASS**

### 2. `tests/agent.test.ts` — 5/5 Passed (`42ms`)
- `ranks high-severity critical infrastructure & civilian risk incidents highest` — **PASS**
- `incorporates human commander directives into priority ranking` — **PASS**
- `generates multi-unit plan and autonomously replans + recovers when an active route collapses` — **PASS**
- `deploys Aerial Recon Echo when conflicting intelligence marks a route uncertain` — **PASS**
- `detects stuck-agent state honestly when all capable units are disabled rather than looping infinitely` — **PASS** *(Caught and resolved a real edge case during test execution where `stuckCounter` previously only incremented when `needsPlanning` was true; moved check to universal post-cycle guard and verified passing.)*

### 3. `tests/safety.test.ts` — 7/7 Passed (`53ms`)
- `enforces Emergency Kill Switch and prevents AI/agent from bypassing or dispatching actions` — **PASS**
- `rejects dispatching disabled units and incompatible unit capabilities` — **PASS**
- `blocks actions when required medical supplies are insufficient` — **PASS**
- `prevents agent from claiming objective completion without environmental verification evidence` — **PASS**
- `rejects malformed AI structured outputs via Zod policy validation` — **PASS**
- `falls back honestly to deterministic mode when GEMINI_API_KEY is absent` — **PASS**
- `maintains a tamper-evident SHA-256 hash-linked audit log and detects tampering` — **PASS**

### 4. `tests/demo_plan_collapses.test.ts` — 1/1 Passed (`58ms`)
- `executes full 10-point autonomy, disruption, replanning, recovery, verification, audit, and kill-switch sequence` — **PASS**
  - Verified: mission startup, initial plan creation, live dispatch, Route `R03` collapse injection, plan invalidation, autonomous replan, recovery execution, verified objective completion (`>=3` objectives + hospital power `>=85%`), SHA-256 audit chain integrity across all lifecycle event types, and Emergency Kill Switch enforcement.
