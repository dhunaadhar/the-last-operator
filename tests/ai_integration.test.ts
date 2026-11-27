import { afterEach, describe, expect, it } from 'vitest';
import { resetAICooldown, setTestStrategicProvider } from '../src/backend/agent/aiAdvisor';
import { runAgentCycle } from '../src/backend/agent/orchestrator';
import { createInitialWorldState } from '../src/backend/simulation/scenarios';

afterEach(() => {
  setTestStrategicProvider(null);
  resetAICooldown();
});

describe('Hybrid AI Strategic Decision Integration & Policy Gateway Enforcement', () => {
  it('allows validated AI strategic proposals to materially alter action selection and priority', async () => {
    const state = createInitialWorldState('operation_blackout', true);
    state.running = true;

    // Normally Engineering Delta prioritizes inc_hospital_power; AI directs Delta to inc_comms_repair first and defers inc_east_triage
    setTestStrategicProvider(async () => ({
      situation_summary: 'Restoring Comms Tower first improves citywide coordination.',
      strategic_objective: 'Restore Comms Tower before secondary dispatches',
      priority_changes: [
        { incident_id: 'inc_comms_repair', priority: 1, reason: 'Enable clear command telemetry' },
      ],
      actions: [
        {
          action_type: 'repair_infrastructure',
          unit_id: 'engineering_delta',
          target_id: 'inc_comms_repair',
          priority: 1,
          rationale: 'Direct Engineering Delta to Comms Tower instead of North Hospital.',
          estimated_resource_cost: { fuel: 8, engineeringCapacity: 20 },
          expected_outcome: 'Comms Tower telemetry restored above 85%',
          dependencies: [],
          risk_level: 'moderate',
          verification_conditions: ['Comms integrity >= 85%'],
        },
      ],
      deferred_objectives: [
        { incident_id: 'inc_east_triage', reason: 'Hold East Residential triage until comms stabilized' },
      ],
      tradeoffs: [
        {
          decision: 'Restore Comms Tower first',
          alternative: 'Immediate Hospital repair',
          reason: 'Testing genuine AI authority within policy bounds',
        },
      ],
      uncertainties: ['Monitor hospital power closely'],
      fallback_plan: ['Redirect Delta to North Hospital if backup drops below 25%'],
      replan_required: false,
    }));

    const outcome = await runAgentCycle(state, { allowAI: true, bypassAICooldown: true });

    expect(outcome.aiAlteredPlan).toBe(true);
    expect(state.currentPlan.source).toBe('hybrid_ai');
    expect(state.units.engineering_delta.assignedIncidentId).toBe('inc_comms_repair');
    expect(state.incidents.inc_east_triage.status).toBe('deferred');
    expect(state.aiInfluence.validatedProposals).toBeGreaterThanOrEqual(1);
    expect(state.aiInfluence.alteredExecutionCount).toBeGreaterThanOrEqual(1);
    expect(
      state.decisionTraces.some(
        (t) =>
          t.source === 'gemini_ai' &&
          t.policyStatus === 'validated' &&
          t.unitId === 'engineering_delta' &&
          t.targetId === 'inc_comms_repair'
      )
    ).toBe(true);
  });

  it('honors AI preferred safe alternative route when policy-validated', async () => {
    const state = createInitialWorldState('operation_blackout', true);
    state.running = true;

    // Engineering Delta starts at power_station -> north_hospital normally via route_12 + route_15 (east_residential).
    // AI proposes safe alternative corridor route_02 (via comms_tower)!
    setTestStrategicProvider(async () => ({
      situation_summary: 'Routing Engineering Delta via Ridge Highway corridor avoids East Residential congestion.',
      strategic_objective: 'Deliver Engineering Delta to North Hospital via Ridge Highway',
      priority_changes: [],
      actions: [
        {
          action_type: 'repair_infrastructure',
          unit_id: 'engineering_delta',
          target_id: 'inc_hospital_power',
          route_preference: 'route_02',
          priority: 1,
          rationale: 'Use Ridge Highway (route_02) through Comms Tower to inspect northern grid link.',
          estimated_resource_cost: { fuel: 16, engineeringCapacity: 25 },
          expected_outcome: 'Engineering Delta reaches North Hospital via Comms Tower',
          dependencies: [],
          risk_level: 'low',
          verification_conditions: ['Hospital power restored'],
        },
      ],
      deferred_objectives: [],
      tradeoffs: [],
      uncertainties: [],
      fallback_plan: ['Fall back to East Hospital Loop if Ridge Highway blocks'],
      replan_required: false,
    }));

    await runAgentCycle(state, { allowAI: true, bypassAICooldown: true });

    expect(state.units.engineering_delta.status).toBe('en_route');
    expect(state.units.engineering_delta.remainingPath).toContain('comms_tower');
  });

  it('rejects hallucinated and blocked AI proposals through Policy Gateway and adapts safely via feedback', async () => {
    const state = createInitialWorldState('operation_blackout', true);
    state.routes.route_15.status = 'blocked';
    state.routes.route_03.status = 'uncertain';
    state.routes.route_03.intelConfidence = 'conflicting';
    state.running = true;

    setTestStrategicProvider(async () => ({
      situation_summary: 'Testing hallucinated unit rejection and blocked/uncertain route adaptation.',
      strategic_objective: 'Verify Policy Gateway blocks unsafe actions and adapts',
      priority_changes: [{ incident_id: 'inc_fake_hallucination', priority: 1, reason: 'Invalid' }],
      actions: [
        {
          action_type: 'dispatch_unit',
          unit_id: 'unit_does_not_exist',
          target_id: 'inc_hospital_power',
          priority: 1,
          rationale: 'Hallucinated unit',
          estimated_resource_cost: { fuel: 5 },
          expected_outcome: 'Never runs',
          dependencies: [],
          risk_level: 'high',
          verification_conditions: ['None'],
        },
        {
          action_type: 'evacuate_civilians',
          unit_id: 'rescue_alpha',
          target_id: 'inc_riverside_evac',
          route_preference: 'route_03',
          priority: 1,
          rationale: 'Drive directly into unverified conflicting corridor.',
          estimated_resource_cost: { fuel: 6 },
          expected_outcome: 'Should trigger gateway rejection and Recon Echo adaptation',
          dependencies: [],
          risk_level: 'high',
          verification_conditions: ['Route verified'],
        },
        {
          action_type: 'repair_infrastructure',
          unit_id: 'engineering_delta',
          target_id: 'inc_hospital_power',
          route_preference: 'route_15',
          priority: 1,
          rationale: 'Drive directly through blocked East Hospital Loop.',
          estimated_resource_cost: { fuel: 12, engineeringCapacity: 25 },
          expected_outcome: 'Should reject blocked route and adapt via safe detour',
          dependencies: [],
          risk_level: 'high',
          verification_conditions: ['Hospital power verified'],
        },
      ],
      deferred_objectives: [],
      tradeoffs: [],
      uncertainties: ['Unsafe route attempts'],
      fallback_plan: ['Use Policy Gateway safe adaptation'],
      replan_required: false,
    }));

    await runAgentCycle(state, { allowAI: true, bypassAICooldown: true });

    expect(state.aiInfluence.hallucinationRejections).toBeGreaterThanOrEqual(2);
    expect(state.aiInfluence.rejectedProposals).toBeGreaterThanOrEqual(3);
    expect(state.aiInfluence.adaptedFromRejection).toBeGreaterThanOrEqual(2);
    expect(state.rejectionFeedback.length).toBeGreaterThanOrEqual(2);
    // Recon Echo was adapted to inspect the uncertain corridor
    expect(state.units.recon_echo.status).toBe('en_route');
    // Engineering Delta was adapted onto a safe detour NOT using blocked route_15
    expect(state.units.engineering_delta.status).toBe('en_route');
    expect(state.units.engineering_delta.activeEdgeId).not.toBe('route_15');
  });

  it('handles AI timeout and malformed JSON with transparent deterministic fallback and audit logging', async () => {
    const state = createInitialWorldState('operation_blackout', true);
    state.running = true;

    setTestStrategicProvider(async () => {
      throw new Error('Gemini API request timed out after 12000ms');
    });

    await runAgentCycle(state, { allowAI: true, bypassAICooldown: true });

    expect(state.aiStatus.lastErrorClass).toBe('timeout');
    expect(state.aiInfluence.deterministicFallbackCount).toBe(1);
    expect(state.currentPlan.source).toBe('deterministic_engine');
    expect(state.auditLog.some((r) => r.eventType === 'AI_FALLBACK_TRIGGERED')).toBe(true);
    expect(Object.values(state.units).some((u) => u.status === 'en_route')).toBe(true);

    // Next cycle with malformed JSON schema
    state.currentPlan.invalidationReason = 'Trigger schema rejection test';
    setTestStrategicProvider(async () => ({ invalid_field: 'not matching AIStrategicDecision' }));
    await runAgentCycle(state, { allowAI: true, bypassAICooldown: true });

    expect(state.aiStatus.lastCallStatus).toBe('schema_rejected');
    expect(state.aiInfluence.deterministicFallbackCount).toBe(2);
  });
});
