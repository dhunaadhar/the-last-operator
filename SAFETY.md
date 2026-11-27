# SAFETY.md — Safety Architecture & Governance Invariants

**THE LAST OPERATOR** enforces deterministic safety guarantees that **AI proposals, human directives, and recovery loops can never bypass**.

## 1. Non-Bypassable Safety Invariants

1. **Emergency Kill Switch (`EMERGENCY STOP`) & Authorized Human Reset**
   - Located permanently in the top-right corner of the Command Center header (`HeaderBar.tsx`, red `EMERGENCY STOP` button) and exposed via `POST /api/mission/emergency-stop`.
   - Enforced at **four independent layers**:
     1. `MissionController` clears the simulation interval timer immediately.
     2. `triggerEmergencyKillSwitch()` transitions the agent to `EMERGENCY_STOPPED`, halts all active units, cancels pending actions, and appends a SHA-256 audit entry.
     3. `runAgentCycle()` immediately exits when `state.killSwitch.active === true`.
     4. `executeTool()` / `validateToolPolicy()` strictly rejects every tool invocation while the kill switch is active (`EMERGENCY KILL SWITCH ACTIVE: All autonomous actions are strictly blocked until human reset.`).
   - Cannot be bypassed by `start`, scenario switching, `resume`, `skip-event`, directives, or AI proposals.
   - **Human Reset Authorization Code**: Clearing an engaged Emergency Kill Switch via `POST /api/mission/reset` requires a verified **Kill Switch Reset Authorization Code** (server-side salted `scrypt` hash). Missing or invalid codes return `403 Forbidden`, keep the kill switch locked, and append a `KILL_SWITCH_RESET_DENIED` audit record; valid authorization logs `KILL_SWITCH_RESET_AUTHORIZED`.
     - **Testing Default Reset Code**: `1234` (override via `OPERATOR_KILL_SWITCH_CODE` in environment secrets; rotatable in **Security → Kill Switch Code** by entering the previous code).

2. **Operator Login & Command Authorization Gate (`src/backend/auth/authService.ts`)**
   - All operational API routes (`/api/state`, `/api/events`, `/api/ai/status`, `/api/mission/*`, `/api/benchmark/*`, `/api/stress/*`, and security management routes) require a valid server-issued `Authorization: Bearer` token held strictly in memory (never stored in `localStorage` or `sessionStorage`).
   - Credentials are salted and hashed server-side using `crypto.scryptSync` and compared with `crypto.timingSafeEqual`, protected by sliding-window brute-force rate limiting (8 failed attempts per 5 minutes triggers a 2-minute lockout).
   - **Testing Default Credentials**:
     - **Login ID**: `alias` (override via `OPERATOR_LOGIN_ID`)
     - **Password**: `1234` (override via `OPERATOR_PASSWORD`)
   - **Authorized Credential Rotation**: Signed-in operators can change their Login Password (by verifying the **previous password**) and Kill Switch Authorization Code (by verifying the **previous code**) via the **Security** modal (`POST /api/auth/change-password` and `POST /api/auth/change-kill-switch-code`). Password rotation automatically revokes other active sessions.

3. **Dual-Method Credential Recovery (For Both Login Access & Kill Switch Reset Code)**
   - If an authorized operator forgets their **Login ID**, **Login Password**, or **Kill Switch Reset Authorization Code**, two independent verification channels are available from both the Login page and the Kill Switch Reset modal:
     1. **Method 1 — Associated Email Verification**: Verifies the registered recovery email (testing default: `harrypotterweasley41@gmail.com`, override via `OPERATOR_RECOVERY_EMAIL`), issues a single-use hashed 6-digit OTP (10-minute TTL, max 5 attempts), reveals the verified Login ID, and allows setting a new Login Password or Kill Switch Reset Code. Uses SMTP when `SMTP_HOST` is configured, or Testing Mode Email Dispatch Preview in local/sandbox testing.
     2. **Method 2 — 3 Security Questions Challenge**: Verifies all 3 configured security questions (case-insensitive trimmed answers hashed with `scrypt`), reveals the verified Login ID, and allows resetting either the Login Password or Kill Switch Reset Code. Authorized personnel can update the recovery email and all 3 security questions/answers from **Security → Recovery & Questions** after confirming their current password.
     - **Testing Default Security Questions & Answers**:
       1. *"What is the codename of the primary crisis response city?"* → `vesper` (`OPERATOR_SEC_A1`)
       2. *"What is the designation of the primary emergency rescue unit?"* → `rescue alpha` (`OPERATOR_SEC_A2`)
       3. *"What is the primary hospital district name in Vesper?"* → `central` (`OPERATOR_SEC_A3`)

4. **Deterministic Policy Gateway & Entity Grounding (`src/backend/policy/guardrails.ts`)**
   - Every Gemini AI strategic decision is validated with Zod (`AIStrategicDecisionSchema`) and grounded against live world entities.
   - Hallucinated unit IDs, incident IDs, route IDs, or district IDs are immediately rejected, counted in `aiInfluence.hallucinationRejections`, and logged to the SHA-256 audit chain.
   - Ground units are strictly blocked from entering `blocked` or `uncertain` corridors (`intelConfidence === 'conflicting'`), and non-amphibious units are blocked from `flooded` corridors.
   - Unit capability compatibility (`requiredUnitTypes`), resource availability (fuel, battery, medical supplies, engineering capacity, food), and objective dependencies are checked before any mutation.
   - Human Commander Directives adjust priority weighting only; they can never force a unit onto a blocked corridor or into negative resources.

5. **Human-in-the-Loop High-Risk Approval Gate**
   - Toggleable in `ControlSidebar` (`Require Approval for High-Risk Ops`).
   - Intercepts high-risk dispatches before execution, holds them in `pendingApprovals`, and lets the commander click **Approve Dispatch** or **Deny & Replan** (where denial cancels the dispatch and triggers safe replanning).

6. **Evidence-Based Verification (No Fabricated Completion)**
   - Objectives can only transition to `verified` via `verify_objective` after physical unit arrival and work completion satisfy measurable environmental criteria.
   - Impossible or exhausted objectives honestly terminate as `failed` / `MISSION_FAILED`.

7. **Tamper-Evident SHA-256 Audit Chain (`src/backend/audit/hashChain.ts`)**
   - Every operator login/logout, denied/authorized kill-switch reset, credential rotation/recovery, mission start, plan creation/update, tool execution, AI rejection, AI fallback, kill switch activation, and verification links to the previous record's SHA-256 hash (raw passwords/codes/answers are never logged).
   - Exportable as JSON (`/api/mission/audit`) or a human-readable `.txt` report (`/api/mission/audit-report`).
