# System Architecture — THE LAST OPERATOR

## High-Level Data Flow

```text
+-----------------------------------------------------------------------------+
|                         REACT COMMAND CENTER (UI)                           |
|  HeaderBar · ControlSidebar · CityMap (SVG) · ActivityStream · OpsPanel     |
+-----------------------------+-----------------------------------------------+
                              | REST POST /api/mission/*   ^ SSE /api/events
                              v                            |
+-----------------------------------------------------------------------------+
|                     EXPRESS BACKEND SERVER (server.ts)                      |
|  Zod Input Validation · GET /health · MissionController (1x/2x/4x/8x loop)  |
+-----------------------------+-----------------------------------------------+
                              |
        +---------------------+---------------------+
        v                                           v
+-------------------------------+         +-----------------------------------+
|      AGENT ORCHESTRATOR       |         |       GEMINI AI ADVISOR           |
|  stateMachine.ts (12 states)  |<------->|  aiAdvisor.ts (@google/genai)     |
|  planner.ts (Priority Engine) |  JSON   |  gemini-4-hydrogen + Zod Schema   |
|  orchestrator.ts (OODA Loop)  |  Schema |  Rate Cooldown + Auto Fallback    |
+---------------+---------------+         +-----------------------------------+
                | Tool Requests (19 Registered Tools)
                v
+-----------------------------------------------------------------------------+
|                  CONTROLLED TOOL GATEWAY & POLICY LAYER                     |
|  tools/gateway.ts  -->  policy/guardrails.ts (Kill Switch, Reserves, Rules) |
+---------------+-------------------------------------+-----------------------+
                | Validated Mutations                 | Hash-Linked Records
                v                                     v
+-------------------------------+         +-----------------------------------+
|     SIMULATION ENGINE         |         |     TAMPER-EVIDENT AUDIT LOG      |
|  scenarios.ts (Seeded Vesper) |         |  audit/hashChain.ts (SHA-256)     |
|  graph.ts (Dijkstra Routing)  |         |  verifyAuditChain() + JSON Export |
|  engine.ts (Tick, Movement,   |         +-----------------------------------+
|  Events, Chaos, Score, Report)|
+-------------------------------+
```

---

## Module Separation

- `src/shared/types.ts` — Single source of truth for all simulation, agent, audit, and UI interfaces.
- `src/backend/simulation/` — Pure deterministic world state (`scenarios.ts`), Dijkstra pathfinding (`graph.ts`), tick progression, unit edge movement, disruption injection, scoring, and report generation (`engine.ts`).
- `src/backend/policy/` — Hard safety guardrails, kill switch gate, resource reserves, high-risk human approval queue, and Zod AI output schema validation (`guardrails.ts`).
- `src/backend/tools/` — Controlled Tool Gateway (`gateway.ts`) mediating all 19 read and write operations.
- `src/backend/agent/` — Explicit 12-state machine (`stateMachine.ts`), priority & multi-step sequence planner (`planner.ts`), server-side Gemini strategic advisor (`aiAdvisor.ts`), and OODA orchestrator (`orchestrator.ts`).
- `src/backend/audit/` — SHA-256 hash-linked audit record store and verifier (`hashChain.ts`).
- `src/backend/controller.ts` & `server.ts` — Live mission loop scheduler, SSE publisher, and Zod-validated REST API endpoints.
- `src/components/` — Modular tactical UI components (`HeaderBar`, `CityMap`, `ControlSidebar`, `OperationsPanel`, `ActivityStream`, `MissionReportModal`).
