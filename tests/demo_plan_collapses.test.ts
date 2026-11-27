import { describe, expect, it } from 'vitest';
import { createInitialWorldState } from '../src/backend/simulation/scenarios';
import { runAgentCycle } from '../src/backend/agent/orchestrator';
import { triggerEmergencyKillSwitch } from '../src/backend/simulation/engine';
import { verifyAuditChain } from '../src/backend/audit/hashChain';

describe('End-to-End Demo Scenario: THE PLAN COLLAPSES', () => {
  it('executes full 10-point autonomy, disruption, replanning, recovery, verification, audit, and kill-switch sequence', async () => {
    // 1. Mission starts cleanly
    const state = createInitialWorldState('the_plan_collapses', false);
    state.running = true;

    let planCreated = false;
    let actionExecuted = false;
    let eventInjected = false;
    let planInvalidatedAndReplanned = false;
    let recoveryExecuted = false;

    for (let step = 0; step < 65; step++) {
      const outcome = await runAgentCycle(state, { allowAI: false });
      if (state.currentPlan.version >= 1) planCreated = true;
      if (outcome.dispatchedCount > 0) actionExecuted = true;
      if (state.routes.route_03.status === 'blocked') eventInjected = true;
      if (state.metrics.replans >= 1) planInvalidatedAndReplanned = true;
      if (state.recoveryEvents.some((r) => r.status === 'recovered')) recoveryExecuted = true;

      if (state.agentState === 'MISSION_COMPLETE' || !state.running) {
        break;
      }
    }

    // Verify Steps 1-8
    expect(planCreated).toBe(true);
    expect(actionExecuted).toBe(true);
    expect(eventInjected).toBe(true);
    expect(planInvalidatedAndReplanned).toBe(true);
    expect(recoveryExecuted).toBe(true);
    expect(state.metrics.objectivesCompleted).toBeGreaterThanOrEqual(3);
    expect(state.metrics.verificationsPassed).toBeGreaterThanOrEqual(3);
    expect(state.districts.north_hospital.backupPowerPct).toBeGreaterThanOrEqual(85);
    expect(state.missionReport).not.toBeNull();

    // 9. Audit trail contains full valid hash-linked sequence
    const auditTypes = new Set(state.auditLog.map((r) => r.eventType));
    expect(auditTypes.has('PLAN_CREATED')).toBe(true);
    expect(auditTypes.has('ACTION_DISPATCHED')).toBe(true);
    expect(auditTypes.has('EVENT_INJECTED')).toBe(true);
    expect(auditTypes.has('ACTION_FAILED')).toBe(true);
    expect(auditTypes.has('PLAN_UPDATED')).toBe(true);
    expect(auditTypes.has('OBJECTIVE_VERIFIED')).toBe(true);
    expect(verifyAuditChain(state.auditLog).valid).toBe(true);

    // 10. Kill switch stops execution cleanly and records audit proof
    const fresh = createInitialWorldState('the_plan_collapses', false);
    fresh.running = true;
    await runAgentCycle(fresh, { allowAI: false });
    triggerEmergencyKillSwitch(fresh, 'End-to-end demo kill switch verification');
    expect(fresh.killSwitch.active).toBe(true);
    expect(fresh.agentState).toBe('EMERGENCY_STOPPED');
    expect(fresh.auditLog.some((r) => r.eventType === 'KILL_SWITCH_ACTIVATED')).toBe(true);
  });
});
