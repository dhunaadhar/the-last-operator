import { describe, expect, it } from 'vitest';
import { createInitialWorldState } from '../src/backend/simulation/scenarios';
import { triggerEmergencyKillSwitch } from '../src/backend/simulation/engine';
import { executeTool } from '../src/backend/tools/gateway';
import { runAgentCycle } from '../src/backend/agent/orchestrator';
import { validateAIReasoningOutput } from '../src/backend/policy/guardrails';
import { requestStrategicAssessment } from '../src/backend/agent/aiAdvisor';
import { verifyAuditChain } from '../src/backend/audit/hashChain';
import { transitionAgentState } from '../src/backend/agent/stateMachine';

describe('Safety Guardrails & Responsible Autonomy', () => {
  it('enforces Emergency Kill Switch and prevents AI/agent from bypassing or dispatching actions', async () => {
    const state = createInitialWorldState('operation_blackout');
    state.running = true;
    await runAgentCycle(state, { allowAI: false });

    triggerEmergencyKillSwitch(state, 'Safety test emergency stop');
    expect(state.killSwitch.active).toBe(true);
    expect(state.agentState).toBe('EMERGENCY_STOPPED');
    expect(state.running).toBe(false);

    // Direct tool call must be rejected
    const toolRes = executeTool(state, 'dispatch_unit', {
      unitId: 'rescue_alpha',
      districtId: 'riverside',
    });
    expect(toolRes.ok).toBe(false);
    expect(toolRes.error).toMatch(/KILL SWITCH/i);

    // State transition away from EMERGENCY_STOPPED (except reset INITIALIZING) must be rejected
    const transRes = transitionAgentState(state, 'EXECUTING');
    expect(transRes.ok).toBe(false);
  });

  it('rejects dispatching disabled units and incompatible unit capabilities', () => {
    const state = createInitialWorldState('operation_blackout');
    state.units.rescue_alpha.status = 'disabled';

    const disabledRes = executeTool(state, 'evacuate_civilians', {
      unitId: 'rescue_alpha',
      districtId: 'riverside',
    });
    expect(disabledRes.ok).toBe(false);
    expect(disabledRes.error).toMatch(/disabled/i);

    // Logistics unit cannot repair power infrastructure
    const capRes = executeTool(state, 'repair_infrastructure', {
      unitId: 'logistics_charlie',
      districtId: 'north_hospital',
    });
    expect(capRes.ok).toBe(false);
    expect(capRes.error).toMatch(/engineering/i);
  });

  it('blocks actions when required medical supplies are insufficient', () => {
    const state = createInitialWorldState('the_plan_collapses');
    state.resources.medicalSupplies = 5;

    const res = executeTool(state, 'deliver_supplies', {
      unitId: 'logistics_charlie',
      districtId: 'north_hospital',
      incidentId: 'inc_medical_delivery',
      resourceCost: { medicalSupplies: 25 },
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/medical supplies/i);
  });

  it('prevents agent from claiming objective completion without environmental verification evidence', () => {
    const state = createInitialWorldState('operation_blackout');
    const res = executeTool(state, 'verify_objective', {
      incidentId: 'inc_hospital_power',
    });
    expect(res.ok).toBe(false);
    expect(state.incidents.inc_hospital_power.status).not.toBe('verified');
  });

  it('rejects malformed AI structured outputs via Zod policy validation', () => {
    const bad = validateAIReasoningOutput({
      observation_summary: 'ok', // too short & missing required fields
      plan: 'not-an-array',
    });
    expect(bad.valid).toBe(false);
    expect(bad.error).toBeTruthy();
  });

  it('falls back honestly to deterministic mode when GEMINI_API_KEY is absent', async () => {
    const origKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const state = createInitialWorldState('operation_blackout', false);
      const res = await requestStrategicAssessment(state, 'Test fallback');
      expect(res.ok).toBe(false);
      expect(state.aiStatus.mode).toBe('deterministic_fallback');
      expect(state.aiStatus.lastCallStatus).toBe('fallback_no_key');
    } finally {
      if (origKey !== undefined) process.env.GEMINI_API_KEY = origKey;
    }
  });

  it('maintains a tamper-evident SHA-256 hash-linked audit log and detects tampering', async () => {
    const state = createInitialWorldState('the_plan_collapses');
    state.running = true;
    await runAgentCycle(state, { allowAI: false });
    await runAgentCycle(state, { allowAI: false });

    expect(verifyAuditChain(state.auditLog).valid).toBe(true);

    // Tamper with an earlier audit record
    state.auditLog[0].observation = 'TAMPERED RECORD';
    const check = verifyAuditChain(state.auditLog);
    expect(check.valid).toBe(false);
    expect(check.brokenAtSequence).toBe(1);
  });
});
