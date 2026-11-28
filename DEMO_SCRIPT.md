# DEMO_SCRIPT.md — 3-Minute Live Hackathon Demo Script

> **Tagline**: *WHEN THE PLAN FAILS, THE MISSION DOESN'T.*

## Pre-Demo Check (15 seconds)
1. Open the app at `http://localhost:3000`.
2. On a fresh local instance without `OPERATOR_PASSWORD` set in `.env`, complete the one-time **First-Run Operator Setup** screen to choose your Login ID, Password (min 6 characters), and Kill Switch Authorization Code (this locks setup permanently). On an already-configured instance, sign in with your configured operator credentials.
   - *(Optional: click **Security** in the top bar after sign-in to rotate your password or Kill Switch code, update your recovery email, or configure 1–3 personal security questions from the dropdown bank under **Recovery & Questions**.)*
3. Verify the top header bar shows `ENGINE: Hybrid AI (gemini-4-hydrogen)` (when `GEMINI_API_KEY` is configured) or `ENGINE: Deterministic Fallback (no_key)` (when running without an API key — the full demo works reliably in both modes).
4. Note the prominent red **EMERGENCY STOP** kill switch in the top-right header bar.

---

## Act 1 — Live Cascading Failure & Recovery (0:00 – 1:10)
1. Click **The Plan Collapses** in the left sidebar (auto-resets & starts the mission).
2. Set simulation speed to **2×** (or click **Next Event** in the top bar for deterministic instant pacing).
3. Point out the **Live Autonomy Pipeline** and **Decision Impact Pipeline** (`PROPOSAL → POLICY → VERIFY`) in the right **Plan & AI** tab.
4. Watch as **R03 South Embankment** collapses mid-transit, halting Rescue Unit Alpha:
   - Open the **Recovery** tab on the right: show `Failure → Diagnosis → Replanning → Recovery → Verification` with classified failure reason (`ROUTE COLLAPSE`) and safe detour routing (`DEP-08 → CTR-05 → WRS-04 → RVS-07`).
   - Show North Hospital backup power dropping and conflicting intel on `R04` triggering Aerial Recon Echo before ground vehicles commit.

---

## Act 2 — Unseen Dynamic Crisis & Information Isolation (1:10 – 1:50)
1. In the left sidebar under **Unknown Crisis**, select **Severe**, click the shuffle button (or enter a reproducible seed like `302601`), and click **Run Seed**.
2. Explain that all future disruptions live in a private `WeakMap` outside `WorldState` — the agent has **zero** lookahead and discovers events only when they strike.
3. Click **Next Event** once or twice to demonstrate live autonomous replanning on an unseen seed, and click **Copy** to show exact seed reproducibility.

---

## Act 3 — Quantitative Proof: Comparative Benchmark, Ablation & Stress Suite (1:50 – 2:35)
1. Click **Benchmark (vs. Baseline)** in the left sidebar.
2. Select **vs. Baseline** (or **AI vs. Det Ablation** when `GEMINI_API_KEY` is configured), choose **10** or **25** runs at **Standard**, **Severe**, or **Extreme** difficulty, and click **Run Benchmark** (completes in `~1 second`).
3. Highlight the honest side-by-side table: identical cloned seeds, Capability-Aware Greedy Baseline with `0 vs 0` invalid dispatches, paired **95% Confidence Interval**, honest Win/Loss/Tie ledger, and one-click **JSON / CSV** export.
4. Click **Stress Test (24 Edge Cases)** and click **Run Stress Suite** (`~0.4s`): show **24/24 PASS** including hallucinated AI rejection + adaptation, AI timeout fallback, anti-oscillation guard, impossible mission safe-stop, and mid-action Kill Switch verification.

---

## Act 4 — Governance, Code-Authorized Kill Switch & Audit Export (2:35 – 3:00)
1. Return to the live simulation and click **EMERGENCY STOP** (top-right red button) to demonstrate the **Kill Switch Authorization Code** prompt (code only). Enter your configured Kill Switch code to engage total halt and display the red confirmation banner.
2. Click **Authorized Human Reset** and enter your Kill Switch code again to clear the Emergency Stop lock.
3. Open the **Audit** tab, verify the green `SHA-256 Chain Intact` status (showing `KILL_SWITCH_ENGAGE_AUTHORIZED`, `KILL_SWITCH_RESET_AUTHORIZED`, and `OPERATOR_LOGIN`), and click **Report** (human-readable `.txt`) or **JSON** to export the tamper-evident mission record.
