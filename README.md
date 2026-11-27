# THE LAST OPERATOR

**When the plan fails, the mission doesn't.**

THE LAST OPERATOR is an interactive autonomous crisis-command and mission-recovery agent operating inside a deterministic simulated emergency environment (the fictional city of Vesper). Unlike a chatbot or static dashboard, the agent executes a live `OBSERVE → ASSESS → PLAN → ACT → VERIFY → REPLAN` control loop through a policy-gated tool gateway, adapts when routes collapse or infrastructure degrades, recovers from operational failures, verifies outcomes from environmental evidence, and preserves a tamper-evident SHA-256 hash-linked audit trail.

> **Simulation Boundary Notice:** This project is strictly a self-contained simulation of a fictional city (Vesper). It does not interface with real emergency services, dispatch real units, or control real infrastructure.

---

## Core Capabilities

- **Interactive Tactical Map of Vesper:** 10 connected districts, 15 corridors, expanding flood zones, live infrastructure health, blocked roads, conflicting intelligence markers, and 5 smoothly moving non-teleporting operational units (`ALPHA-1` Rescue, `BRAVO-2` Medical, `CHARLIE-3` Logistics, `DELTA-4` Engineering, `ECHO-5` Aerial Recon).
- **Hybrid Autonomous Architecture:** Deterministic policy & routing engine handles resource validation, route feasibility, fuel reserves, safety constraints, and evidence-based verification. Server-side Gemini API (`gemini-4-hydrogen` via `@google/genai`) provides strategic reasoning and trade-off summaries at key inflection points, with automatic transparent fallback to deterministic mode if unavailable.
- **Autonomous Replanning & Failure Recovery:** Live disruption injection (9 disruption triggers + automated **Chaos Injection**) breaks active plans mid-flight. The agent detects route collapse, halts affected units, records structured Recovery Events, evaluates detours or recon verification, reassigns units, and resumes execution.
- **Three Operational Modes:** `Autonomous`, `Command` (human strategic directives incorporated without violating safety constraints), and `Crisis` (defers low-priority work to protect critical life-safety objectives).
- **Responsible Autonomy & Kill Switch:** Prominent **EMERGENCY STOP** button immediately halts all autonomous execution, places units in safe-stop, locks out AI and planner transitions, and requires explicit human reset. Optional human-in-the-loop approval gate for high-risk dispatches.
- **Tamper-Evident Audit Trail & End-of-Mission Report:** SHA-256 hash-linked event records with integrity verification, JSON export, Mission Replay scrubber, and computed End-of-Mission After-Action Reports.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Lucide Icons
- **Backend:** Node.js, Express, TypeScript (`tsx`), Zod validation, Server-Sent Events (`/api/events`)
- **AI Layer:** `@google/genai` (`gemini-4-hydrogen`, server-side only, structured JSON schema)
- **Testing:** Vitest (18 unit, safety, agent, and end-to-end tests)

---

## Running Locally

```bash
npm install
cp .env.example .env
# Optional: set GEMINI_API_KEY in .env for Gemini hybrid strategic reasoning
# (If omitted, the deterministic planning engine runs automatically and transparently.)
npm run dev
```

Open `http://localhost:3000`.

### Production Build & Deployment

```bash
npm run build
NODE_ENV=production npm start
```

Health check endpoint:

```http
GET /health
```

Returns:

```json
{
  "status": "healthy",
  "simulation": "available",
  "agent": "available"
}
```

---

## Live Demo: THE PLAN COLLAPSES

1. Open the application (defaults to **Operation: Blackout** ready to launch).
2. Click **The Plan Collapses** in the left **Mission Scenario** panel (or press **Start Mission**).
3. Watch the agent plan and dispatch units across Vesper.
4. At `T+00:06`, Route `R03` collapses mid-transit — Rescue Unit Alpha halts, logs **Recovery Event #01**, replans around the western bypass (`R08 → R06 → R05`), and resumes evacuation.
5. At `T+00:14`, North Hospital backup power plunges to `18%` — priorities recalculate immediately.
6. At `T+00:22`, conflicting flood intelligence strikes Route `R04` — Aerial Recon Echo deploys to verify route safety while ground units avoid unverified hazards.
7. Upon objective verification, inspect the **End-of-Mission Report** and **SHA-256 Audit Trail**.

See `DEMO_SCRIPT.md` for the full 3-minute presentation script.

---

## Testing

```bash
npm test
npm run lint
npm run build
```

See `TEST_REPORT.md` for actual executed test outputs.

---

## Documentation Index

- `AGENT.md` — Agent state machine, OODA loop, priority model, tool gateway, and AI fallback
- `SAFETY.md` — Safety guardrails, kill switch invariant, permissions, and responsible autonomy boundaries
- `ARCHITECTURE.md` — System diagram, module boundaries, and data flow
- `THREAT_MODEL.md` — Threat classes and engineering mitigations
- `DEMO_SCRIPT.md` — 3-minute live hackathon demonstration script
- `TEST_REPORT.md` — Executed test commands and observed results
