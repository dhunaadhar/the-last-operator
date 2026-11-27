# 3-Minute Live Hackathon Demo Script — THE LAST OPERATOR

**Tagline:** *When the plan fails, the mission doesn't.*

---

## 0:00 – 0:30 | First Impression & Problem Framing

1. Open THE LAST OPERATOR directly to the live **Vesper Command Center** (no login screen, no empty landing page).
2. Point out the immediate operational state:
   - **10 connected districts**, **15 named corridors**, **5 operational units**, and live resource reserves.
   - **Explicit 12-state Agent Loop** (`OBSERVING → ASSESSING → PLANNING → EXECUTING → VERIFYING → REPLANNING → RECOVERING`) across the top of the map.
   - Honest **Simulation Only** boundary and real-time **AI Engine Status** (`Gemini Hybrid` or `Deterministic Fallback`).

> *"Most AI agents look smart when everything goes right—and collapse the second reality changes. THE LAST OPERATOR is an autonomous crisis command agent built around one principle: when the plan fails, the mission doesn't."*

---

## 0:30 – 1:30 | Live Launch: THE PLAN COLLAPSES

1. Click **The Plan Collapses** in the left **Mission Scenario** panel (set speed to `2×` for crisp pacing).
2. **Stage 1 (`T+00:02`):** Watch the agent synthesize **Plan v1** and dispatch Rescue Unit Alpha along `R03` toward Riverside, Engineering Delta toward North Hospital, and Logistics Charlie with medical supplies. Notice units actually move smoothly along route edges and consume fuel—no teleporting.
3. **Stage 2 (`T+00:06` — Road Collapse):** Route `R03` collapses mid-transit (`✖ R03` turns crimson).
   - Point to the **Activity Stream** and **Threats & Recovery** tab: Rescue Unit Alpha halts safely, logs **Recovery Event #01**, invalidates Plan v1, computes the western detour (`R08 → R06 → R05`), and immediately redirects Alpha without human intervention.
4. **Stage 3 (`T+00:14` — Hospital Power Crisis):** North Hospital backup power plunges to `18%`.
   - Open **Plan → Decision Explanations**: show how priorities recalculate immediately and explain the exact evidence-based trade-off.
5. **Stage 4 (`T+00:22` — Conflicting Intelligence):** Route `R04` receives conflicting flood reports (`? R04` turns amber).
   - Show the agent refusing to gamble a ground unit on unverified telemetry—**Aerial Recon Echo** deploys automatically to verify the route while ground units reroute safely.

---

## 1:30 – 2:20 | Human Command, Chaos Injection & Verification

1. Click a **Quick Directive** in the left sidebar (e.g., **Preserve fuel** or **Prioritize the hospital**) or switch to **Crisis Mode** to show live plan adaptation while safety guardrails remain intact.
2. Inject a manual disruption (**Expand Flood** or **Disable Unit**) to prove nothing is prerecorded—the agent immediately observes the mutation, replans, and logs the recovery.
3. Click **Scoreboard** to show transparent, telemetry-computed metrics (no fabricated confidence scores) and **Verified** badges only after real environmental checks succeed.

---

## 2:20 – 3:00 | Responsible Autonomy: Kill Switch, Audit Chain & Report

1. Click the crimson **EMERGENCY STOP** button in the top right.
   - Point out the immediate safe-stop banner, halted units, locked state machine (`EMERGENCY_STOPPED`), and that AI/planner transitions cannot bypass the kill switch.
2. Open the **Audit** tab to show the **SHA-256 Chain Intact** tamper-evident event ledger and click **Export JSON**.
3. Open **Report** to show the complete **End-of-Mission After-Action Report** generated strictly from live simulation data.

> *"Real autonomy isn't just acting—it's knowing when your plan broke, adapting safely under constraints, verifying the result, and always keeping a human kill switch in charge."*
