import { describe, expect, it } from 'vitest';
import { createInitialWorldState } from '../src/backend/simulation/scenarios';
import { findShortestPath } from '../src/backend/simulation/graph';
import { injectDisruption, stepSimulationEnvironment } from '../src/backend/simulation/engine';
import { executeTool } from '../src/backend/tools/gateway';

describe('Simulation Engine', () => {
  it('initializes deterministic Operation: Blackout state with 5 emergencies and 2 blocked routes', () => {
    const s1 = createInitialWorldState('operation_blackout');
    const s2 = createInitialWorldState('operation_blackout');

    expect(s1.seed).toBe(s2.seed);
    expect(Object.keys(s1.incidents)).toHaveLength(5);
    expect(Object.keys(s1.units)).toHaveLength(5);
    expect(Object.keys(s1.districts)).toHaveLength(10);
    const blocked = Object.values(s1.routes).filter((r) => r.status === 'blocked');
    expect(blocked).toHaveLength(2);
  });

  it('moves units smoothly along route edges without teleporting and consumes real fuel', () => {
    const state = createInitialWorldState('the_plan_collapses');
    state.running = true;
    const fuelBefore = state.units.rescue_alpha.fuel;
    const globalFuelBefore = state.resources.fuel;

    const res = executeTool(state, 'evacuate_civilians', {
      unitId: 'rescue_alpha',
      districtId: 'riverside',
      incidentId: 'inc_riverside_evac',
    });

    expect(res.ok).toBe(true);
    expect(state.units.rescue_alpha.status).toBe('en_route');
    expect(state.units.rescue_alpha.currentDistrictId).toBe('supply_depot');
    expect(state.units.rescue_alpha.toDistrictId).toBe('riverside');

    // Step 1 tick: unit should advance along edge, NOT teleport instantly
    stepSimulationEnvironment(state);
    expect(state.units.rescue_alpha.edgeProgress).toBeGreaterThan(0);
    expect(state.units.rescue_alpha.edgeProgress).toBeLessThan(1);
    expect(state.units.rescue_alpha.fuel).toBeLessThan(fuelBefore);
    expect(state.resources.fuel).toBeLessThan(globalFuelBefore);
  });

  it('prevents ground units from routing through blocked roads while allowing aerial recon', () => {
    const state = createInitialWorldState('operation_blackout');
    // Block all exits from riverside
    state.routes.route_03.status = 'blocked';
    state.routes.route_05.status = 'blocked';

    const groundPath = findShortestPath(state, 'supply_depot', 'riverside', 'rescue');
    expect(groundPath.reachable).toBe(false);

    const reconPath = findShortestPath(state, 'central_district', 'riverside', 'recon');
    expect(reconPath.reachable).toBe(true);
  });

  it('enforces fuel limits and rejects dispatch when fuel is insufficient', () => {
    const state = createInitialWorldState('the_plan_collapses');
    state.units.rescue_alpha.fuel = 2;

    const res = executeTool(state, 'evacuate_civilians', {
      unitId: 'rescue_alpha',
      districtId: 'riverside',
      incidentId: 'inc_riverside_evac',
    });

    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/fuel/i);
  });

  it('mutates real environment state on event injection and invalidates current plan', () => {
    const state = createInitialWorldState('operation_blackout');
    const initialBackup = state.districts.north_hospital.backupPowerPct ?? 48;

    injectDisruption(state, 'critical_power_failure', 'COMMANDER');

    expect(state.districts.north_hospital.backupPowerPct).toBeLessThan(initialBackup);
    expect(state.districts.north_hospital.backupPowerPct).toBeLessThanOrEqual(18);
    expect(state.currentPlan.invalidationReason).toBeTruthy();
  });
});
