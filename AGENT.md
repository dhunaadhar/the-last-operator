# AGENT.md — THE LAST OPERATOR Autonomous Agent Design

## 1. Cognitive & Execution Architecture

**THE LAST OPERATOR** executes a closed-loop hybrid autonomy pipeline on every simulation cycle:

```
WORLD STATE
   ↓
OBSERVATION ENGINE (src/backend/agent/observation.ts)
   ↓  [Strict isolation: zero future hidden events]
AI STRATEGIC DECISION ENGINE (src/backend/agent/aiAdvisor.ts · gemini-4-hydrogen)
   ↓  [Structured JSON schema: priority changes, actions, routes, deferrals, tradeoffs]
ENTITY GROUNDING & DETERMINISTIC POLICY GATEWAY (src/backend/policy/guardrails.ts)
   ↓  [Validates IDs, capabilities, fuel/supplies, route safety, dependencies, kill switch]
   ├── VALIDATED → Hybrid Executable Plan (src/backend/agent/planner.ts)
   └── REJECTED  → Audit Log + Rejection Feedback → Safe Adaptation (Recon / Detour / Unit Sub)
   ↓
CONTROLLED TOOL GATEWAY (src/backend/tools/gateway.ts)
   ↓
WORLD STATE MUTATION (src/backend/simulation/engine.ts)
   ↓
EVIDENCE-BASED VERIFICATION (verify_objective / aerial recon telemetry)
   ↓
OUTCOME EVALUATION & ANTI-OSCILLATION GUARD → REPLAN
```

---

## 2. Explicit Agent State Machine

Managed strictly by `src/backend/agent/stateMachine.ts`:
- `INITIALIZING` → `OBSERVING` → `ASSESSING` → `PLANNING` / `REPLANNING` → `EXECUTING` → `VERIFYING`
- Disruption handling: `RECOVERING` → `REPLANNING` → `EXECUTING`
- Governance overrides: `PAUSED`, `EMERGENCY_STOPPED` (terminal until explicit human Reset)
- Terminal outcomes: `MISSION_COMPLETE` (verified), `MISSION_FAILED` (honest infeasibility/timeout)

---

## 3. Hybrid AI Strategic Influence (Non-Advisory)

Unlike advisory-only wrappers, `buildHybridPlan()` in `src/backend/agent/planner.ts` grants validated Gemini proposals direct authority over actual execution:
1. **Priority Re-Ranking**: Validated `priority_changes` blend into `evaluateIncidentPriorities()` (`0.45 * deterministic + 0.55 * aiScore`), genuinely reordering which emergencies receive resources first (while preserving hard ICU `<25%` life-safety priority).
2. **Action Selection & Unit Assignment**: Validated `actions` dispatch specific units (`rescue_alpha`, `medical_bravo`, `logistics_charlie`, `engineering_delta`, `recon_echo`) to specific incidents or corridors.
3. **Corridor Routing Preferences**: `route_preference` (`route_XX` or `avoid:route_XX`) is passed directly into `findShortestPath()` in `src/backend/simulation/graph.ts`, allowing AI to select safe alternative corridors while hard blocked/uncertain restrictions remain unbypassable.
4. **Objective Deferral**: Validated `deferred_objectives` defer non-imminent objectives to conserve fuel, engineering capacity, or unit availability.
5. **Rejection-Feedback Adaptation**: If the Policy Gateway rejects an AI proposal (e.g., blocked corridor, unverified intel, disabled/busy unit), `attemptRejectionAdaptation()` records `PolicyRejectionFeedback`, logs `AI_PROPOSAL_REJECTED` in the SHA-256 audit chain, and synthesizes a policy-valid alternative (deploying Recon Echo to verify uncertain routes, detouring around blocked routes, or substituting a capable idle unit).

---

## 4. Failure Recovery & Anti-Looping Safeguards

- **Failure Classification**: Every operational failure is classified (`route_collapse`, `unit_disabled`, `resource_exhausted`, `policy_rejected`, `plan_oscillation`, `dependency_blocked`, `intel_conflict`, `infeasible_objective`) and tracked in `RecoveryEvent` through `Failure → Diagnosis → Replanning → Recovery → Verification`.
- **Retry Budgets & Cooldowns**: Each incident has `MAX_INCIDENT_RETRIES = 3` and `cooldownUntilTick` exponential backoff on repeated failures.
- **Anti-Oscillation Guard**: `computePlanSignature()` tracks the last 8 plan signatures. If an identical non-empty plan repeats `>= 3` times without progress, `PLAN_OSCILLATION_DETECTED` is logged and a 3-tick cooldown + retry increment breaks the loop.
- **Repeated Rejection Suppression**: Any `(unitId, actionType, targetId)` tuple rejected twice within 12 ticks is automatically blocked from re-proposal.
- **Honest Infeasibility Termination**: If zero units are active and no policy-valid action exists for 5 consecutive ticks (`stuckCounter >= 5`), remaining blocked objectives are marked `failed` with explicit root causes and the mission terminates honestly as `MISSION_FAILED` without ever fabricating completion.

---

## 5. Honest Fallback & Error Classification

`requestStrategicAssessment()` enforces a 12-second timeout, 2-attempt bounded retry with backoff, and classifies every non-OK outcome (`no_key`, `timeout`, `rate_limited`, `invalid_json`, `schema_invalid`, `hallucinated_entity`, `api_error`). On any error, `AI_FALLBACK_TRIGGERED` is recorded in the audit log and activity stream, and execution continues seamlessly via `buildDeterministicPlan()`.
