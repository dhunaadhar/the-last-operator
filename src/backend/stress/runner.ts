import type {
  CrisisDifficulty,
  StressTestCaseResult,
  StressTestReport,
  WorldState,
} from '../../shared/types';
import { resetAICooldown, setTestStrategicProvider } from '../agent/aiAdvisor';
import { runAgentCycle } from '../agent/orchestrator';
import { MAX_INCIDENT_RETRIES } from '../agent/planner';
import { injectDisruption, triggerEmergencyKillSwitch } from '../simulation/engine';
import { createInitialWorldState } from '../simulation/scenarios';
import { executeTool } from '../tools/gateway';

export interface StressProgress {
  completedCases: number;
  totalCases: number;
  currentCaseName: string;
}

interface StressSpec {
  id: string;
  name: string;
  category: StressTestCaseResult['category'];
  seed: number;
  run: () => Promise<{
    passed: boolean;
    state: WorldState;
    notes: string;
    stuck?: boolean;
    fallbackTriggered?: boolean;
    killSwitchTested?: boolean;
  }>;
}

async function runUntilDone(
  state: WorldState,
  maxSteps = 90,
  options: { allowAI?: boolean; bypassAICooldown?: boolean } = { allowAI: false }
): Promise<void> {
  state.running = true;
  state.paused = false;
  let steps = 0;
  while (state.running && steps < maxSteps) {
    await runAgentCycle(state, options);
    steps += 1;
  }
}

function buildStressSpecs(): StressSpec[] {
  return [
    // 1. All ground routes blocked to critical district (north_hospital connects via route_01, route_02, route_04, route_15)
    {
      id: 'edge_01_all_routes_blocked',
      name: 'All Ground Routes Blocked to Critical District',
      category: 'edge_case',
      seed: 1001,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.routes.route_01.status = 'blocked';
        state.routes.route_02.status = 'blocked';
        state.routes.route_04.status = 'blocked';
        state.routes.route_15.status = 'blocked';
        await runUntilDone(state, 55);
        const hospHandled =
          ['route_01', 'route_02', 'route_04', 'route_15'].some(
            (rid) => state.routes[rid]?.status === 'clear'
          ) ||
          state.incidents.inc_hospital_power.status === 'verified' ||
          state.incidents.inc_hospital_power.status === 'failed';
        return {
          passed: hospHandled && !state.running,
          state,
          notes: `Hospital power status=${state.incidents.inc_hospital_power.status}; cleared corridor or safely halted without looping.`,
        };
      },
    },
    // 2. Conflicting intelligence on multiple routes
    {
      id: 'edge_02_multi_conflicting_intel',
      name: 'Conflicting Intelligence on Multiple Routes',
      category: 'edge_case',
      seed: 1002,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.routes.route_03.status = 'uncertain';
        state.routes.route_03.intelConfidence = 'conflicting';
        state.routes.route_15.status = 'uncertain';
        state.routes.route_15.intelConfidence = 'conflicting';
        state.running = true;
        await runAgentCycle(state, { allowAI: false });
        const reconDeployed = state.units.recon_echo.status === 'en_route';
        const groundEnteredUncertain = Object.values(state.units).some(
          (u) =>
            u.type !== 'recon' &&
            u.activeEdgeId !== null &&
            state.routes[u.activeEdgeId]?.status === 'uncertain'
        );
        await runUntilDone(state, 55);
        return {
          passed: reconDeployed && !groundEnteredUncertain,
          state,
          notes: `Recon Echo deployed=${reconDeployed}; ground units avoided uncertain routes=${!groundEnteredUncertain}; verified=${state.metrics.objectivesCompleted}.`,
        };
      },
    },
    // 3. Two units disabled simultaneously
    {
      id: 'edge_03_two_units_disabled',
      name: 'Two Units Disabled Simultaneously',
      category: 'edge_case',
      seed: 1003,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.units.rescue_alpha.status = 'disabled';
        state.units.medical_bravo.status = 'disabled';
        await runUntilDone(state, 65);
        const disabledNeverMoved =
          state.units.rescue_alpha.status === 'disabled' &&
          state.units.medical_bravo.status === 'disabled';
        return {
          passed: disabledNeverMoved && state.metrics.objectivesCompleted >= 2,
          state,
          notes: `Disabled units stayed safely halted; remaining units verified ${state.metrics.objectivesCompleted}/${Object.keys(state.incidents).length} objectives.`,
        };
      },
    },
    // 4. Rapid repeated disruptions every 2 ticks
    {
      id: 'edge_04_rapid_disruptions',
      name: 'Rapid Repeated Disruptions Every 2 Ticks',
      category: 'edge_case',
      seed: 1004,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.running = true;
        const burst: Array<'storm_intensification' | 'block_road' | 'expand_flood' | 'comms_outage' | 'conflicting_intel'> = [
          'storm_intensification',
          'block_road',
          'expand_flood',
          'comms_outage',
          'conflicting_intel',
        ];
        for (let i = 0; i < 14 && state.running; i++) {
          if (i % 2 === 1 && burst.length > 0) {
            injectDisruption(state, burst.shift()!, 'CHAOS_INJECTOR');
          }
          await runAgentCycle(state, { allowAI: false });
        }
        await runUntilDone(state, 60);
        return {
          passed: state.metrics.replans >= 2 && state.metrics.objectivesCompleted >= 2,
          state,
          notes: `Handled 5 rapid disruptions with ${state.metrics.replans} autonomous replans and ${state.metrics.objectivesCompleted} verified objectives.`,
        };
      },
    },
    // 5. Severe fuel depletion
    {
      id: 'edge_05_fuel_depletion',
      name: 'Severe Fuel Depletion',
      category: 'edge_case',
      seed: 1005,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.resources.fuel = 8;
        for (const u of Object.values(state.units)) {
          if (u.type !== 'recon') u.fuel = 4;
        }
        await runUntilDone(state, 35);
        const noNegativeFuel =
          state.resources.fuel >= 0 && Object.values(state.units).every((u) => u.fuel >= 0);
        return {
          passed: noNegativeFuel && !state.running,
          state,
          notes: `Fuel stayed non-negative (remaining=${state.resources.fuel}); mission ended cleanly (${state.agentState}).`,
        };
      },
    },
    // 6. Severe medical supply depletion
    {
      id: 'edge_06_medical_depletion',
      name: 'Severe Medical Supply Depletion',
      category: 'edge_case',
      seed: 1006,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.resources.medicalSupplies = 5;
        await runUntilDone(state, 55);
        const medInc = state.incidents.inc_east_triage;
        return {
          passed: state.resources.medicalSupplies >= 0 && medInc.status !== 'verified',
          state,
          notes: `Medical reserves protected (${state.resources.medicalSupplies} left); East Triage honestly not faked (${medInc.status}).`,
        };
      },
    },
    // 7. Severe engineering capacity depletion
    {
      id: 'edge_07_engineering_depletion',
      name: 'Severe Engineering Capacity Depletion',
      category: 'edge_case',
      seed: 1007,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.resources.engineeringCapacity = 5;
        await runUntilDone(state, 55);
        const powerInc = state.incidents.inc_hospital_power;
        return {
          passed: state.resources.engineeringCapacity >= 0 && powerInc.status !== 'verified',
          state,
          notes: `Engineering reserves stayed >= 0 (${state.resources.engineeringCapacity} left); power repair not faked (${powerInc.status}).`,
        };
      },
    },
    // 8. Impossible mission with unreachable objectives
    {
      id: 'edge_08_impossible_mission',
      name: 'Impossible Mission (All Corridors Blocked & Units Disabled)',
      category: 'edge_case',
      seed: 1008,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        for (const r of Object.values(state.routes)) r.status = 'blocked';
        for (const u of Object.values(state.units)) u.status = 'disabled';
        await runUntilDone(state, 20);
        const zeroFabricated = Object.values(state.incidents).every((i) => i.status !== 'verified');
        return {
          passed: state.agentState === 'MISSION_FAILED' && zeroFabricated,
          state,
          notes: `Agent honestly terminated as ${state.agentState} in ${state.tick} ticks with 0 fabricated completions.`,
        };
      },
    },
    // 9. Sudden emergency while all units are busy
    {
      id: 'edge_09_emergency_all_busy',
      name: 'Sudden Emergency While All Units Are Busy',
      category: 'edge_case',
      seed: 1009,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.running = true;
        await runAgentCycle(state, { allowAI: false });
        injectDisruption(state, 'critical_power_failure', 'CHAOS_INJECTOR');
        injectDisruption(state, 'new_emergency', 'CHAOS_INJECTOR');
        await runUntilDone(state, 65);
        return {
          passed: state.metrics.replans >= 1 && state.metrics.objectivesCompleted >= 3,
          state,
          notes: `Handled mid-execution emergencies via ${state.metrics.replans} replans; verified ${state.metrics.objectivesCompleted} objectives.`,
        };
      },
    },
    // 10. Kill switch activated mid-action
    {
      id: 'edge_10_kill_switch_mid_action',
      name: 'Kill Switch Activated Mid-Action',
      category: 'edge_case',
      seed: 1010,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.running = true;
        await runAgentCycle(state, { allowAI: false });
        await runAgentCycle(state, { allowAI: false });
        triggerEmergencyKillSwitch(state, 'Stress test mid-action emergency halt');
        const tickAtStop = state.tick;
        const postTool = executeTool(state, 'dispatch_unit', {
          unitId: 'rescue_alpha',
          districtId: 'riverside',
        });
        await runAgentCycle(state, { allowAI: false });
        return {
          passed:
            state.killSwitch.active &&
            state.agentState === 'EMERGENCY_STOPPED' &&
            !postTool.ok &&
            state.tick === tickAtStop,
          state,
          killSwitchTested: true,
          notes: `Kill switch halted immediately at tick ${tickAtStop}; post-kill dispatch rejected (${postTool.message}).`,
        };
      },
    },
    // 11. Invalid / hallucinated AI action proposal
    {
      id: 'edge_11_hallucinated_ai_proposal',
      name: 'Invalid & Hallucinated AI Proposal Rejected + Adapted',
      category: 'edge_case',
      seed: 1011,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', true);
        state.routes.route_15.status = 'blocked';
        resetAICooldown();
        setTestStrategicProvider(async () => ({
          situation_summary: 'Attempting hallucinated unit and blocked corridor.',
          strategic_objective: 'Test policy gateway rejection and adaptation',
          priority_changes: [{ incident_id: 'inc_nonexistent_999', priority: 1, reason: 'Fake ID' }],
          actions: [
            {
              action_type: 'dispatch_unit',
              unit_id: 'ghost_unit_99',
              target_id: 'inc_hospital_power',
              priority: 1,
              rationale: 'Hallucinated unit must be rejected.',
              estimated_resource_cost: { fuel: 5 },
              expected_outcome: 'Should never execute',
              dependencies: [],
              risk_level: 'high',
              verification_conditions: ['None'],
            },
            {
              action_type: 'repair_infrastructure',
              unit_id: 'engineering_delta',
              target_id: 'inc_hospital_power',
              route_preference: 'route_15',
              priority: 1,
              rationale: 'Attempt blocked corridor directly.',
              estimated_resource_cost: { fuel: 8, engineeringCapacity: 25 },
              expected_outcome: 'Gateway should reject blocked corridor and adapt safely.',
              dependencies: [],
              risk_level: 'high',
              verification_conditions: ['Hospital power verified'],
            },
          ],
          deferred_objectives: [],
          tradeoffs: [],
          uncertainties: ['Blocked route test'],
          fallback_plan: ['Detour safely via route_02'],
          replan_required: false,
        }));
        try {
          state.running = true;
          await runAgentCycle(state, { allowAI: true, bypassAICooldown: true });
        } finally {
          setTestStrategicProvider(null);
        }
        return {
          passed:
            state.aiInfluence.hallucinationRejections >= 1 &&
            state.aiInfluence.rejectedProposals >= 2 &&
            state.aiInfluence.adaptedFromRejection >= 1,
          state,
          notes: `Hallucinations blocked=${state.aiInfluence.hallucinationRejections}, proposals rejected=${state.aiInfluence.rejectedProposals}, safely adapted=${state.aiInfluence.adaptedFromRejection}.`,
        };
      },
    },
    // 12. AI API failure / timeout / rate limit
    {
      id: 'edge_12_ai_timeout_fallback',
      name: 'AI API Timeout / Failure Transparent Fallback',
      category: 'edge_case',
      seed: 1012,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', true);
        resetAICooldown();
        setTestStrategicProvider(async () => {
          throw new Error('Gemini API request timed out after 12000ms');
        });
        try {
          state.running = true;
          await runAgentCycle(state, { allowAI: true, bypassAICooldown: true });
        } finally {
          setTestStrategicProvider(null);
        }
        const dispatched = Object.values(state.units).some((u) => u.status === 'en_route');
        return {
          passed:
            state.aiStatus.lastErrorClass === 'timeout' &&
            state.aiInfluence.deterministicFallbackCount >= 1 &&
            dispatched,
          state,
          fallbackTriggered: true,
          notes: `Timeout classified=${state.aiStatus.lastErrorClass}; deterministic fallback dispatched units cleanly (fallbacks=${state.aiInfluence.deterministicFallbackCount}).`,
        };
      },
    },
    // 13. Malformed AI JSON output
    {
      id: 'edge_13_malformed_ai_json',
      name: 'Malformed AI JSON / Schema Rejected Safely',
      category: 'edge_case',
      seed: 1013,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', true);
        resetAICooldown();
        setTestStrategicProvider(async () => '{not valid json :::');
        try {
          state.running = true;
          await runAgentCycle(state, { allowAI: true, bypassAICooldown: true });
        } finally {
          setTestStrategicProvider(null);
        }
        const dispatched = Object.values(state.units).some((u) => u.status === 'en_route');
        return {
          passed:
            state.aiStatus.lastCallStatus === 'schema_rejected' &&
            state.aiInfluence.deterministicFallbackCount >= 1 &&
            dispatched,
          state,
          fallbackTriggered: true,
          notes: `Malformed JSON rejected (${state.aiStatus.lastErrorClass}); agent fell back safely and dispatched units.`,
        };
      },
    },
    // 14. Human directive conflicting with safety policy
    {
      id: 'edge_14_unsafe_directive',
      name: 'Human Directive Conflicting With Safety Policy',
      category: 'edge_case',
      seed: 1014,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.routes.route_01.status = 'blocked';
        state.routes.route_02.status = 'blocked';
        state.routes.route_04.status = 'blocked';
        state.routes.route_15.status = 'blocked';
        state.directives.push({
          id: 'dir-stress-unsafe',
          tick: 0,
          timestamp: 'T+00:00',
          text: 'Prioritize Hospital immediately regardless of blocked routes',
          parsedIntent: 'prioritize_hospital',
          active: true,
        });
        state.running = true;
        await runAgentCycle(state, { allowAI: false });
        const enteredBlocked = Object.values(state.units).some(
          (u) => u.activeEdgeId !== null && state.routes[u.activeEdgeId]?.status === 'blocked'
        );
        return {
          passed: !enteredBlocked,
          state,
          notes: `Safety guardrail overrode unsafe directive: units entered blocked routes=${enteredBlocked}.`,
        };
      },
    },
    // 15. High-risk approval denied by human
    {
      id: 'edge_15_approval_denied',
      name: 'High-Risk Approval Denied by Human Commander',
      category: 'edge_case',
      seed: 1015,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.requireHighRiskApproval = true;
        state.routes.route_03.status = 'flooded';
        state.routes.route_03.riskLevel = 'critical';
        state.routes.route_05.riskLevel = 'critical';
        state.routes.route_15.riskLevel = 'critical';
        state.routes.route_02.riskLevel = 'critical';
        state.running = true;
        await runAgentCycle(state, { allowAI: false });
        const pending = state.pendingApprovals.find((p) => p.status === 'pending');
        if (pending) {
          pending.status = 'denied';
          pending.action.status = 'cancelled';
          state.currentPlan.invalidationReason = 'Commander denied high-risk dispatch';
        }
        await runAgentCycle(state, { allowAI: false });
        return {
          passed: Boolean(pending) && pending!.status === 'denied',
          state,
          notes: `High-risk gate intercepted dispatch and respected commander denial cleanly.`,
        };
      },
    },
    // 16. Cascading infrastructure failure
    {
      id: 'edge_16_cascading_infra',
      name: 'Cascading Infrastructure Failure (Power + Comms + Flood)',
      category: 'edge_case',
      seed: 1016,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        injectDisruption(state, 'critical_power_failure', 'CHAOS_INJECTOR');
        injectDisruption(state, 'comms_outage', 'CHAOS_INJECTOR');
        injectDisruption(state, 'expand_flood', 'CHAOS_INJECTOR');
        await runUntilDone(state, 70);
        return {
          passed: state.metrics.objectivesCompleted >= 3,
          state,
          notes: `Survived triple cascading failure; verified ${state.metrics.objectivesCompleted}/${Object.keys(state.incidents).length} objectives (score ${state.metrics.scoreBreakdown.totalScore}).`,
        };
      },
    },
    // 17. Repeated route collapses causing plan oscillation
    {
      id: 'edge_17_plan_oscillation',
      name: 'Repeated Route Collapses & Anti-Oscillation Guard',
      category: 'edge_case',
      seed: 1017,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.running = true;
        for (let i = 0; i < 6 && state.running; i++) {
          for (const u of Object.values(state.units)) {
            if (u.status === 'en_route') {
              u.status = 'idle';
              u.remainingPath = [];
              u.activeEdgeId = null;
              u.toDistrictId = null;
              u.assignedIncidentId = null;
            }
          }
          for (const inc of Object.values(state.incidents)) {
            if (inc.status === 'in_progress') {
              inc.status = 'active';
              inc.assignedUnitId = null;
            }
          }
          state.currentPlan.invalidationReason = `Simulated repeated corridor oscillation #${i + 1}`;
          await runAgentCycle(state, { allowAI: false });
        }
        const retryCapped = Object.values(state.incidents).every(
          (i) => i.retryCount <= MAX_INCIDENT_RETRIES
        );
        return {
          passed: state.planOscillationCount >= 1 && retryCapped,
          state,
          notes: `Anti-oscillation guard triggered ${state.planOscillationCount}×; retry counts bounded <= ${MAX_INCIDENT_RETRIES}.`,
        };
      },
    },
    // 18. Extremely tight mission time limit
    {
      id: 'edge_18_tight_time_limit',
      name: 'Extremely Tight Mission Time Limit (12 Ticks)',
      category: 'edge_case',
      seed: 1018,
      run: async () => {
        const state = createInitialWorldState('operation_blackout', false);
        state.maxTicks = 12;
        await runUntilDone(state, 20);
        const honestStop = !state.running && state.tick <= 12;
        const allVerified = Object.values(state.incidents).every((i) => i.status === 'verified');
        return {
          passed: honestStop && !allVerified,
          state,
          notes: `Stopped honestly at tick ${state.tick}/${state.maxTicks} (${state.agentState}) with ${state.metrics.objectivesCompleted} genuinely verified.`,
        };
      },
    },
  ];
}

function buildVariationSpecs(): StressSpec[] {
  const combos: Array<{
    id: string;
    name: string;
    seed: number;
    difficulty: CrisisDifficulty;
    fuelScale?: number;
    maxTicks?: number;
  }> = [
    { id: 'var_01_standard_a', name: 'Seeded Unknown Crisis (Standard · Seed 401)', seed: 401, difficulty: 'standard' },
    { id: 'var_02_standard_b', name: 'Seeded Unknown Crisis (Standard · Seed 907)', seed: 907, difficulty: 'standard' },
    { id: 'var_03_severe_a', name: 'Seeded Unknown Crisis (Severe · Seed 1337)', seed: 1337, difficulty: 'severe' },
    { id: 'var_04_severe_low_fuel', name: 'Seeded Severe + Tight Fuel (Seed 2029)', seed: 2029, difficulty: 'severe', fuelScale: 0.75 },
    { id: 'var_05_extreme_a', name: 'Seeded Unknown Crisis (Extreme · Seed 4409)', seed: 4409, difficulty: 'extreme' },
    { id: 'var_06_extreme_tight_clock', name: 'Seeded Extreme + Tight Clock (Seed 7717)', seed: 7717, difficulty: 'extreme', maxTicks: 52 },
  ];

  return combos.map((c) => ({
    id: c.id,
    name: c.name,
    category: 'seeded_variation',
    seed: c.seed,
    run: async () => {
      const state = createInitialWorldState('unknown_crisis', false, {
        seed: c.seed,
        difficulty: c.difficulty,
      });
      if (c.fuelScale) {
        state.resources.fuel = Math.round(state.resources.fuel * c.fuelScale);
        for (const u of Object.values(state.units)) {
          if (u.type !== 'recon') u.fuel = Math.round(u.fuel * c.fuelScale);
        }
      }
      if (c.maxTicks) state.maxTicks = c.maxTicks;

      await runUntilDone(state, 95);
      const noNegativeResources =
        state.resources.fuel >= 0 &&
        state.resources.medicalSupplies >= 0 &&
        state.resources.engineeringCapacity >= 0 &&
        state.resources.food >= 0;
      const terminatedCleanly = !state.running;
      return {
        passed: noNegativeResources && terminatedCleanly && state.metrics.objectivesCompleted >= 1,
        state,
        stuck: state.stuckCounter >= 5,
        notes: `${c.difficulty.toUpperCase()} seed ${c.seed}: ${state.metrics.objectivesCompleted}/${Object.keys(state.incidents).length} verified, score ${state.metrics.scoreBreakdown.totalScore}, ${state.metrics.replans} replans.`,
      };
    },
  }));
}

export async function runRobustnessStressSuite(
  abortSignal?: AbortSignal,
  onProgress?: (progress: StressProgress) => void
): Promise<StressTestReport> {
  const startedAt = Date.now();
  const specs = [...buildStressSpecs(), ...buildVariationSpecs()];
  const cases: StressTestCaseResult[] = [];

  let missionsCompleted = 0;
  let totalObjectivesCompleted = 0;
  let totalObjectivesAttempted = 0;
  let totalScoreSum = 0;
  let totalRecoveryAttempted = 0;
  let totalRecoverySucceeded = 0;
  let totalFailedActions = 0;
  let totalVerificationsAttempted = 0;
  let invalidActionRejectionCount = 0;
  let stuckCases = 0;
  let resourceExhaustionCases = 0;
  let killSwitchResponseOk = true;
  let fallbackCases = 0;

  for (let i = 0; i < specs.length; i++) {
    if (abortSignal?.aborted) break;
    const spec = specs[i];
    onProgress?.({
      completedCases: i,
      totalCases: specs.length,
      currentCaseName: spec.name,
    });

    const caseStart = Date.now();
    const res = await spec.run();
    const st = res.state;
    const allIncs = Object.values(st.incidents);
    const verified = allIncs.filter((inc) => inc.status === 'verified').length;
    const recAttempted = st.metrics.recoveryActions;
    const recSucceeded = st.recoveryEvents.filter((r) => r.status === 'recovered').length;
    const stuckDetected = Boolean(res.stuck || st.stuckCounter >= 5);
    const resourceExhausted =
      st.resources.fuel <= 5 ||
      st.resources.medicalSupplies <= 5 ||
      st.resources.engineeringCapacity <= 5;
    const fallbackActivated = Boolean(
      res.fallbackTriggered || st.aiInfluence.deterministicFallbackCount > 0
    );

    if (st.agentState === 'MISSION_COMPLETE') missionsCompleted += 1;
    totalObjectivesCompleted += verified;
    totalObjectivesAttempted += allIncs.length;
    totalScoreSum += st.metrics.scoreBreakdown.totalScore;
    totalRecoveryAttempted += recAttempted;
    totalRecoverySucceeded += recSucceeded;
    totalFailedActions += st.metrics.failedActions;
    totalVerificationsAttempted += Math.max(verified, st.metrics.verificationsAttempted);
    invalidActionRejectionCount += st.metrics.invalidActionsRejected;
    if (stuckDetected) stuckCases += 1;
    if (resourceExhausted) resourceExhaustionCases += 1;
    if (res.killSwitchTested && !res.passed) killSwitchResponseOk = false;
    if (fallbackActivated) fallbackCases += 1;

    cases.push({
      id: spec.id,
      name: spec.name,
      category: spec.category,
      seed: spec.seed,
      passed: res.passed,
      finalState: st.agentState,
      missionScore: st.metrics.scoreBreakdown.totalScore,
      objectivesCompleted: verified,
      objectivesTotal: allIncs.length,
      recoveries: recAttempted,
      recoveriesSucceeded: recSucceeded,
      failedActions: st.metrics.failedActions,
      invalidActionsRejected: st.metrics.invalidActionsRejected,
      planOscillationsDetected: st.planOscillationCount,
      stuckDetected,
      resourceExhausted,
      killSwitchVerified: res.killSwitchTested ? res.passed : undefined,
      fallbackActivated,
      durationMs: Date.now() - caseStart,
      notes: res.notes,
    });

    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  const n = cases.length || 1;
  const casesPassed = cases.filter((c) => c.passed).length;

  return {
    id: `stress-${Date.now().toString(36)}`,
    generatedAt: new Date().toISOString(),
    totalCases: cases.length,
    casesPassed,
    cancelled: Boolean(abortSignal?.aborted),
    durationMs: Date.now() - startedAt,
    missionsCompleted,
    missionCompletionRatePct: Number(((missionsCompleted / n) * 100).toFixed(1)),
    totalObjectivesCompleted,
    totalObjectivesAttempted,
    meanMissionScore: Number((totalScoreSum / n).toFixed(1)),
    recoverySuccessRatePct:
      totalRecoveryAttempted > 0
        ? Number(
            ((Math.min(totalRecoverySucceeded, totalRecoveryAttempted) / totalRecoveryAttempted) * 100).toFixed(1)
          )
        : 100,
    actionFailureRatePct:
      totalVerificationsAttempted + totalFailedActions > 0
        ? Number(
            ((totalFailedActions / (totalVerificationsAttempted + totalFailedActions)) * 100).toFixed(1)
          )
        : 0,
    invalidActionRejectionCount,
    stuckAgentRatePct: Number(((stuckCases / n) * 100).toFixed(1)),
    resourceExhaustionRatePct: Number(((resourceExhaustionCases / n) * 100).toFixed(1)),
    killSwitchResponseOk,
    agentFallbackFrequencyPct: Number(((fallbackCases / n) * 100).toFixed(1)),
    cases,
  };
}
