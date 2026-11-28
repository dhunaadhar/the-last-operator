# SAFETY.md — Safety Architecture & Governance Invariants

**THE LAST OPERATOR** enforces deterministic safety guarantees that **AI proposals, human directives, and recovery loops can never bypass**.

## 1. Non-Bypassable Safety Invariants

1. **Emergency Kill Switch (`EMERGENCY STOP`) & Code-Only Authorization (Engage & Reset)**
   - Located permanently in the top-right corner of the Command Center header (`HeaderBar.tsx`, red `EMERGENCY STOP` button) and exposed via `POST /api/mission/emergency-stop`.
   - Enforced at **four independent layers**:
     1. `MissionController` clears the simulation interval timer immediately.
     2. `triggerEmergencyKillSwitch()` transitions the agent to `EMERGENCY_STOPPED`, halts all active units, cancels pending actions, and appends a SHA-256 audit entry.
     3. `runAgentCycle()` immediately exits when `state.killSwitch.active === true`.
     4. `executeTool()` / `validateToolPolicy()` strictly rejects every tool invocation while the kill switch is active (`EMERGENCY KILL SWITCH ACTIVE: All autonomous actions are strictly blocked until human reset.`).
    - Cannot be bypassed by `start`, `pause`, `resume`, `skip-event`, `mode`, `ai-mode`, `approval-gate`, `directive`, `directive/toggle`, `inject`, `chaos`, `approve`, scenario switching, or AI proposals — **all 12 mutating `/api/mission/*` endpoints** enforce `requireKillSwitchInactive()` returning HTTP `403 KILL_SWITCH_AUTH_REQUIRED`, backed by matching `MissionController` guards.
    - **Code-Only Kill Switch Authorization (Engage & Human Reset)**: Both activating `EMERGENCY STOP` (`POST /api/mission/emergency-stop`) and clearing an engaged Kill Switch (`POST /api/mission/reset`) require verifying the operator's **Kill Switch Authorization Code** (code only; server-side salted `scrypt` hash, configured during First-Run Setup or via `OPERATOR_KILL_SWITCH_CODE`). Missing or invalid codes return `403 Forbidden` and append `KILL_SWITCH_ENGAGE_DENIED` / `KILL_SWITCH_RESET_DENIED` audit records; valid authorization logs `KILL_SWITCH_ENGAGE_AUTHORIZED` / `KILL_SWITCH_RESET_AUTHORIZED`.

2. **Operator Authentication & First-Run Provisioning (`src/backend/auth/authService.ts`)**
   - **No Hardcoded Default Credentials**: On a fresh deployment without `OPERATOR_PASSWORD` configured in server environment secrets, the server enters one-time **First-Run Setup** (`POST /api/auth/setup`), requiring the operator to configure their Login ID, Login Password (min 6 characters), and Kill Switch Authorization Code before locking setup permanently (`403 ALREADY_CONFIGURED`).
   - All operational API routes (`/api/state`, `/api/events`, `/api/ai/status`, `/api/mission/*`, `/api/benchmark/*`, `/api/stress/*`, and security management routes) require a valid server-issued `Authorization: Bearer` token held strictly in memory (never stored in `localStorage`, `sessionStorage`, or URL query strings).
   - Credentials are salted and hashed server-side using `crypto.scryptSync` and compared with `crypto.timingSafeEqual`, protected by sliding-window brute-force rate limiting (8 failed attempts per 5 minutes triggers a 2-minute lockout) across login, Kill Switch authorization, credential rotation, and recovery endpoints.
   - **Authorized Credential Rotation**: Signed-in operators can change their Login Password (by verifying the previous password) and Kill Switch Authorization Code (by verifying the previous code) via the **Security** modal (`POST /api/auth/change-password` and `POST /api/auth/change-kill-switch-code`). Password rotation automatically revokes other active sessions.

3. **Dual-Method Credential Recovery (Strictly Scoped)**
   - **Kill Switch Recovery Requires Operator Session**: Attempting to recover or reset `target: "kill_switch"` without a valid `Authorization: Bearer` session token is blocked server-side (`401 UNAUTHORIZED`). The login screen only exposes login credential recovery.
   - Two independent verification channels are supported:
     1. **Method 1 — Associated Email Verification**: Verifies the operator's registered recovery email (configured via **Security → Recovery & Questions**, First-Run Setup, or `OPERATOR_RECOVERY_EMAIL`), issues a single-use hashed 6-digit OTP (10-minute TTL, max 5 attempts), and sends email via `nodemailer` SMTP (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`). In production (`NODE_ENV=production`), OTP codes are **never** leaked in API responses: missing SMTP returns `503 SMTP_NOT_CONFIGURED` and delivery failures return `502 SMTP_DELIVERY_FAILED`.
     2. **Method 2 — Operator-Chosen Security Question (Selectable Bank, 1 at a Time)**: Authorized personnel choose 1 to 3 personal security questions from a bank of 8 standard options (or write custom questions) inside **Security → Recovery & Questions** (zero pre-seeded trivia). During recovery, the operator selects **one question at a time** from a dropdown to verify (answers are trimmed, lowercased, and hashed with salted `scrypt`).

4. **Prompt-Injection Defense, Deterministic Policy Gateway & Entity Grounding (`src/backend/agent/observation.ts`, `src/backend/agent/aiAdvisor.ts`, `src/backend/policy/guardrails.ts`)**
   - Untrusted operational strings (directives, incident titles, district names, alerts) are sanitized via `sanitizeUntrustedText()` (stripping control characters/newlines and bounding lengths) and enclosed inside explicit `<UNTRUSTED_OBSERVATION_JSON>` data boundaries with explicit prompt instructions forbidding rule overrides.
   - Every Gemini AI strategic decision is validated with Zod (`AIStrategicDecisionSchema`) and grounded against live world entities; empty responses and invalid API keys are classified explicitly (`empty_response`, `invalid_key`) with clean fallback and automatic `AI_RECOVERED` logging upon recovery.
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
   - Every operator login/logout, denied/authorized kill-switch action, credential rotation/recovery, mission start, plan creation/update, tool execution, AI rejection, AI fallback, kill switch activation, and verification links to the previous record's SHA-256 hash (raw passwords/codes/answers are never logged).
   - Exportable as JSON (`/api/mission/audit`) or a human-readable `.txt` report (`/api/mission/audit-report`).
