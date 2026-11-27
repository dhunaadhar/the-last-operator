# DEMO_SCRIPT.md — 3-Minute Live Hackathon Demo Script

> **Tagline**: *WHEN THE PLAN FAILS, THE MISSION DOESN'T.*

## Pre-Demo Check (15 seconds)
1. Open the app at `http://localhost:3000`.
2. Sign in on the **Operator Authorization** screen using the testing credentials:
   - **Login ID**: `alias`
   - **Password**: `1234`
   - *(Optional: click **Security** in the top bar after sign-in to change passwords/Kill Switch code or choose personal security questions from the dropdown bank under **Recovery & Questions**; or show **Recover / Reset Access** via Associated Email `harrypotterweasley41@gmail.com` or a chosen Security Question.)*
3. Verify the top header bar shows `ENGINE: Hybrid AI (gemini-4-hydrogen)` (if `GEMINI_API_KEY` is configured) or `ENGINE: Deterministic Engine` (honest fallback indicator).
4. Note the prominent red **EMERGENCY STOP** kill switch in the top-right header bar.

---

## Act 1 — Live Cascading Failure & Recovery (0:00 – 1:10)
1. Click **The Plan Collapses** in the left sidebar (auto-resets & starts the mission).
2. Set simulation speed to **2×** (or click **Next Event** in the top bar for instant demo pacing).
3. Point out the **Live Autonomy Pipeline** and **Decision Impact Pipeline** (`PROPOSAL → POLICY → VERIFY`) in the right **Plan & AI** tab.
4. Watch as **R03 South Embankment** collapses mid-transit, halting Rescue Unit Alpha:
   - Open the **Recovery** tab on the right: show `Failure → Diagnosis → Replanning → Recovery → Verification` with classified failure reason and safe detour routing (`R08 → R06 → R05`).
   - Show North Hospital backup power dropping and conflicting intel triggering Aerial Recon Echo before ground vehicles commit.

---

## Act 2 — Unseen Dynamic Crisis & Information Isolation (1:10 – 1:50)
1. In the left sidebar under **Unknown Crisis**, pick **Severe**, click the shuffle button to generate a brand-new unseen seed, and start.
2. Explain that all future disruptions live in a private `WeakMap` outside `WorldState` — the agent has **zero** lookahead and discovers events only when they strike.
3. Click **Next Event** once or twice to demonstrate live autonomous replanning on an unseen seed, and click **Copy** to show exact seed reproducibility.

---

## Act 3 — Quantitative Proof: Baseline Benchmark & Stress Suite (1:50 – 2:35)
1. Click **Benchmark (vs. Baseline)** in the left sidebar.
2. Select **10** (or **25**) runs at **Severe** or **Extreme** difficulty and click **Run Benchmark** (completes in `<1 second`).
3. Highlight the real side-by-side table: identical cloned seeds, honest win/loss/tie record, higher mission score, and dramatically higher mission success rate with `0` invalid gateway dispatches.
4. Click **Stress Test (24 Edge Cases)** and click **Run Stress Suite** (`~0.3s`): show **24/24 PASS** including hallucinated AI rejection + adaptation, AI timeout fallback, anti-oscillation guard, impossible mission safe-stop, and mid-action kill switch verification.

---

## Act 4 — Governance, Code-Authorized Kill Switch & Audit Export (2:35 – 3:00)
1. Return to the live simulation and click **EMERGENCY STOP** (top-right red button) to demonstrate the **Kill Switch Authorization Code** prompt (code only; default testing code `1234`, with built-in recovery via associated email `harrypotterweasley41@gmail.com` or a chosen security question). Enter `1234` to engage total halt and display the red confirmation banner.
2. Click **Authorized Human Reset** and enter `1234` again to authorize clearing the Emergency Stop lock.
3. Open the **Audit** tab, verify the green `SHA-256 Chain Intact` status (showing `KILL_SWITCH_ENGAGE_AUTHORIZED`, `KILL_SWITCH_RESET_AUTHORIZED`, and `OPERATOR_LOGIN`), and click **Report** (human-readable `.txt`) or **JSON** to export the tamper-evident mission record.
