# Safety & Responsible Autonomy — THE LAST OPERATOR

## 1. Simulation-Only Boundary

THE LAST OPERATOR is an educational and hackathon-grade autonomous simulation operating strictly over the fictional city of Vesper. It does **not**:
- Interface with real emergency dispatch systems (911 / EMS / fire / police)
- Control physical power grids, hospitals, or communications hardware
- Transmit external SMS, email, or automated alerts
- Replace trained human emergency managers or first responders

The UI explicitly labels the system as `Simulation Only`.

---

## 2. Hard Safety Guardrails (`src/backend/policy/guardrails.ts`)

Every mutating agent action passes through the Controlled Tool Gateway (`src/backend/tools/gateway.ts`), which enforces deterministic, non-bypassable checks:

1. **Emergency Kill Switch Invariant:** When activated, `state.killSwitch.active` blocks every mutating tool call and rejects every state transition except an explicit human Reset. All moving units immediately enter a safe-stop state and pending actions are cancelled.
2. **Tool Permission Allowlist:** Only the 19 registered simulation tools may be invoked.
3. **Unit Eligibility & Capability Enforcement:** Disabled or unavailable units are rejected. Units cannot perform incompatible operations (e.g., a Logistics truck cannot repair high-voltage infrastructure; a Rescue unit cannot perform aerial recon).
4. **No Concurrent Conflicting Tasks:** Active units cannot accept a second task unless explicitly released via `reassign_unit` or `cancel_action`.
5. **Resource & Fuel Reserve Protection:** Actions requiring more fuel, medical supplies, food, engineering capacity, or battery than available are rejected. Fuel reserve thresholds prevent stranding vehicles unless explicitly waived for an imminent Hospital ICU power crisis.
6. **Route Feasibility:** Ground units are barred from traversing blocked corridors and avoid unverified/conflicting routes until Aerial Recon Echo verifies them.
7. **Evidence-Based Verification:** `verify_objective` rejects premature completion claims unless simulation telemetry confirms the real underlying condition was resolved.

---

## 3. Human-in-the-Loop Controls

- **Pause / Resume:** Freezes the simulation and agent cycle while preserving full state.
- **Emergency Stop (Kill Switch):** Overrides all controls, stops execution immediately, preserves state, records a hash-linked audit entry, and generates an After-Action Report.
- **High-Risk Approval Gate:** Commanders can toggle **Require Approval for High-Risk Ops** to hold dispatches traversing flooded, uncertain, or high-risk corridors in an explicit Approve / Deny queue.
- **Command Mode Directives:** Human directives reshape mission priorities without disabling safety guardrails.

---

## 4. Tamper-Evident Audit Trail (`src/backend/audit/hashChain.ts`)

Every significant lifecycle event (mission start, pause, directive, dispatch, failure, rejection, replan, verification, kill switch) is recorded with a sequential ID, timestamp, resource snapshots before/after, and a SHA-256 hash linking `prevHash` to the current record's canonical payload.

> **Honest Security Description:** Because the audit log resides in application memory and can be exported as JSON, it is described accurately as **tamper-evident** (retroactive edits to prior entries break the SHA-256 chain and are immediately detected by `verifyAuditChain`), not cryptographically tamper-proof against full runtime compromise.
