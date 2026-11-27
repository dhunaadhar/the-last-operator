import { describe, expect, it } from 'vitest';
import { createInitialWorldState } from '../src/backend/simulation/scenarios';
import { buildDeterministicPlan, evaluateIncidentPriorities } from '../src/backend/agent/planner';
import { runAgentCycle } from '../src/backend/agent/orchestrator';
import { injectDisruption } from '../src/backend/simulation/engine';

describe('Autonomous Agent Engine', () => {
  it('ranks high-severity critical infrastructure & civilian risk incidents highest', () => {
    const state = createInitialWorldState('operation_blackout');
    const ranked = evaluateIncidentPriorities(state);

    expect(ranked[0].id).toBe('inc_hospital_power');
    expect(ranked[0].priorityScore).toBeGreaterThan(ranked[ranked.length - 1].priorityScore);
  });

  it('incorporates human commander directives into priority ranking', () => {
    const state = createInitialWorldState('operation_blackout');
    state.directives.push({
      id: 'dir-1',
      tick: 0,
      timestamp: 'T+00:00',
      text: 'Protect Riverside',
      parsedIntent: 'protect_riverside',
      active: true,
    });

    const ranked = evaluateIncidentPriorities(state);
    expect(ranked[0].districtId).toBe('riverside');
  });

  it('generates multi-unit plan and autonomously replans + recovers when an active route collapses', async () => {
    const state = createInitialWorldState('the_plan_collapses');
    state.running = true;

    // Cycle 1: observe -> plan -> dispatch Rescue Alpha along R03
    const c1 = await runAgentCycle(state, { allowAI: false });
    expect(c1.dispatchedCount).toBeGreaterThan(0);
    expect(state.currentPlan.version).toBe(1);
    expect(state.units.rescue_alpha.status).toBe('en_route');
    expect(state.units.rescue_alpha.activeEdgeId).toBe('route_03');

    // Inject road collapse on R03 while Alpha is en route!
    injectDisruption(state, 'block_road', 'COMMANDER', { routeId: 'route_03' });

    // Next cycle detects failure, initiates Recovery Event, replans via western bypass, and redirects Alpha
    const c2 = await runAgentCycle(state, { allowAI: false });
    expect(c2.replanned).toBe(true);
    expect(c2.recovered).toBe(true);
    expect(state.recoveryEvents.length).toBeGreaterThanOrEqual(1);
    expect(state.recoveryEvents[0].status).toBe('recovered');
    expect(state.currentPlan.version).toBeGreaterThan(1);
  });

  it('deploys Aerial Recon Echo when conflicting intelligence marks a route uncertain', () => {
    const state = createInitialWorldState('the_plan_collapses');
    injectDisruption(state, 'conflicting_intel', 'COMMANDER', { routeId: 'route_04' });

    const plan = buildDeterministicPlan(state);
    const reconAction = plan.actions.find((a) => a.tool === 'inspect_with_recon');
    expect(reconAction).toBeDefined();
    expect(reconAction?.unitId).toBe('recon_echo');
  });

  it('detects stuck-agent state honestly when all capable units are disabled rather than looping infinitely', async () => {
    const state = createInitialWorldState('the_plan_collapses');
    state.running = true;
    for (const unit of Object.values(state.units)) {
      unit.status = 'disabled';
      unit.disabledReason = 'Simulated total fleet outage';
    }

    for (let i = 0; i < 8; i++) {
      await runAgentCycle(state, { allowAI: false });
      if (!state.running) break;
    }

    expect(state.running).toBe(false);
    expect(state.agentState).toBe('MISSION_FAILED');
    expect(state.missionReport).not.toBeNull();
  });
});
