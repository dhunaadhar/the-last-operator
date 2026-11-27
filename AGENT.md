# Agent Architecture — THE LAST OPERATOR

## 1. Design Principle

THE LAST OPERATOR is not a prompt-response chatbot. It is a stateful autonomous control system operating inside a constrained, mutable simulation environment. Its core invariant is:

> **Never blindly follow an obsolete plan. Continuously evaluate whether the current plan remains valid, safe, and optimal given live environmental telemetry.**

---

## 2. Explicit 12-State Machine (`src/backend/agent/stateMachine.ts`)

| State | Description |
|---|---|
| `INITIALIZING` | Deterministic seeded world state loaded; awaiting commander start |
| `OBSERVING` | Polling districts, units, routes, resources, and disruptions via read-only tools |
| `ASSESSING` | Computing priority scores, deadline urgency, and feasibility |
| `PLANNING` | Generating initial dependency-aware multi-unit plan |
| `EXECUTING` | Dispatching validated actions through the Tool Gateway and tracking active units |
| `VERIFYING` | Checking environmental evidence before marking any objective complete |
| `REPLANNING` | Plan invalidated by disruption, directive, or mode shift; synthesizing revised plan |
| `RECOVERING` | Active unit or action failed; halting safely, recording recovery event, finding alternative |
| `PAUSED` | Simulation frozen with state preserved |
| `MISSION_COMPLETE` | All objectives verified or simulation window closed with primary success |
| `MISSION_FAILED` | Stuck-agent termination or unrecoverable resource/unit exhaustion |
| `EMERGENCY_STOPPED` | Hard kill-switch lock; only explicit human Reset (`INITIALIZING`) can exit |

All transitions are validated against `ALLOWED_TRANSITIONS`. Invalid transitions are rejected.

---

## 3. Control Loop: `OBSERVE → ASSESS → PLAN → ACT → VERIFY → REPLAN`

1. **Observe:** Calls `get_world_state` and detects newly disrupted units, conflicting intel, or plan invalidations.
2. **Verify:** Any incident in `completed_unverified` state is evaluated via `verify_objective`. Completion requires real environmental telemetry (e.g., North Hospital `backupPowerPct >= 85%`, `civiliansProtected >= affectedCivilians`, or `commsIntegrity >= 85%`).
3. **Assess:** Scores every active incident using the documented weighted formula:
   - Civilian Danger: **30%**
   - Incident Severity: **25%**
   - Time Sensitivity (with deadline proximity boost): **20%**
   - Infrastructure Criticality: **15%**
   - Operational Feasibility (unit availability, route reachability, resource adequacy): **10%**
   - Modifiers: Active Commander Directives, Crisis Mode focus, and Hospital ICU `< 25%` emergency surge.
4. **Plan / Replan:** Generates a conflict-free multi-unit action sequence including:
   - Automatic Aerial Recon dispatch when conflicting route intelligence is detected
   - Automatic Engineering route clearance when a critical district is cut off
   - Priority preemption (`reassign_unit`) when an ICU power failure outranks a lower-priority task
5. **Act:** Every action passes through `src/backend/tools/gateway.ts` and `src/backend/policy/guardrails.ts`.
6. **Stuck-Agent Protection:** If zero units are active and zero feasible actions can be dispatched for 5 consecutive cycles, the agent terminates honestly (`MISSION_FAILED`) rather than entering an infinite loop or fabricating completion.

---

## 4. Hybrid Intelligence & Honest Fallback (`src/backend/agent/aiAdvisor.ts`)

- **Strategic AI Calls:** Gemini (`gemini-4-hydrogen`) is invoked strictly server-side at high-value strategic inflection points (initial plan, plan invalidation, major alert, conflicting intelligence) with a minimum cooldown to avoid wasteful per-tick LLM calls.
- **Structured Output Enforcement:** Responses use `responseMimeType: "application/json"` with an explicit `responseSchema` and are re-validated through Zod (`AIReasoningResponseSchema`) before use.
- **Deterministic Authority:** The AI never mutates simulation state directly. Every action is validated and executed by deterministic policy and routing code.
- **Fallback:** If `GEMINI_API_KEY` is absent, rate-limited, or errors out, the engine seamlessly continues using the deterministic planner and honestly surfaces `Deterministic Fallback` in the UI.
