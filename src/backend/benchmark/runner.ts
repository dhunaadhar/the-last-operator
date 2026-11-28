import type {
  AgentAggregateStats,
  AgentRunMetrics,
  BenchmarkComparisonMode,
  BenchmarkReport,
  BenchmarkRunComparison,
  CrisisDifficulty,
  Incident,
  OperationalUnit,
  PairedBenchmarkStats,
  WorldState,
} from '../../shared/types';
import { runAgentCycle } from '../agent/orchestrator';
import { selectToolForIncident } from '../agent/planner';
import { transitionAgentState } from '../agent/stateMachine';
import { SAFETY_RESERVES, validateToolPolicy } from '../policy/guardrails';
import {
  computeMetrics,
  generateMissionReport,
  stepSimulationEnvironment,
} from '../simulation/engine';
import { findShortestPath } from '../simulation/graph';
import { createInitialWorldState } from '../simulation/scenarios';
import {
  cloneHiddenSchedule,
  getHiddenScheduleCountForReporting,
} from '../simulation/unknownCrisis';
import { executeTool } from '../tools/gateway';

export interface BenchmarkConfig {
  runs: number;
  baseSeed: number;
  difficulty: CrisisDifficulty;
  allowAI?: boolean;
  comparisonMode?: BenchmarkComparisonMode;
}

export interface BenchmarkProgress {
  completedRuns: number;
  totalRuns: number;
  currentSeed: number;
}

const APP_VERSION = '2.3.0';
const AI_MODEL_NAME = 'gemini-4-hydrogen';

export function cloneWorldStateForBenchmark(source: WorldState): WorldState {
  const clone = structuredClone(source);
  cloneHiddenSchedule(source, clone);
  return clone;
}

/**
 * Capability- & Resource-Aware Greedy Baseline Planner:
 * A genuinely competent opponent that respects unit capabilities, blocked/uncertain/flooded
 * routes, fuel safety reserves, global supply limits, dependencies, and deadline urgency,
 * operating under the exact same simulation physics and Policy Gateway — WITHOUT Gemini AI,
 * Aerial Recon verification of conflicting routes, dependency route-clearance synthesis,
 * priority preemption, or anti-oscillation recovery.
 */
export function runBaselineCycle(state: WorldState): void {
  if (state.killSwitch.active || state.paused || !state.running) return;
  state.agentCycle += 1;

  const envDelta = stepSimulationEnvironment(state);
  transitionAgentState(state, 'OBSERVING');

  if (envDelta.disruptedUnitIds.length > 0) {
    state.metrics.recoveryActions += 1;
  }

  const awaitingVerify = Object.values(state.incidents).filter(
    (i) => i.status === 'completed_unverified'
  );
  if (awaitingVerify.length > 0) {
    transitionAgentState(state, 'VERIFYING');
    for (const inc of awaitingVerify) {
      executeTool(state, 'verify_objective', { incidentId: inc.id });
    }
  }

  const allIncidents = Object.values(state.incidents);
  if (allIncidents.length > 0 && allIncidents.every((i) => i.status === 'verified')) {
    transitionAgentState(state, 'MISSION_COMPLETE');
    state.running = false;
    state.missionReport = generateMissionReport(state);
    computeMetrics(state);
    return;
  }

  if (state.tick >= state.maxTicks) {
    const partial = state.metrics.objectivesCompleted >= Math.ceil(allIncidents.length / 2);
    transitionAgentState(state, partial ? 'MISSION_COMPLETE' : 'MISSION_FAILED');
    state.running = false;
    state.missionReport = generateMissionReport(state);
    computeMetrics(state);
    return;
  }

  transitionAgentState(state, 'EXECUTING');
  const activeIncidents = allIncidents
    .filter((i) => i.status === 'active' || i.status === 'deferred')
    .sort((a, b) => greedyPriority(b, state.tick) - greedyPriority(a, state.tick));

  let dispatched = 0;
  const usedUnits = new Set<string>();

  for (const inc of activeIncidents) {
    const depsMet = inc.dependencies.every((depId) => state.incidents[depId]?.status === 'verified');
    if (!depsMet) continue;

    // Pre-check global supply availability before selecting a unit (prevents invalid dispatches)
    const req = inc.requiredResources;
    if ((req.medicalSupplies ?? 0) > state.resources.medicalSupplies) continue;
    if ((req.engineeringCapacity ?? 0) > state.resources.engineeringCapacity) continue;
    if ((req.food ?? 0) > state.resources.food) continue;

    let bestUnit: OperationalUnit | null = null;
    let bestTicks = Infinity;

    for (const unit of Object.values(state.units)) {
      if (usedUnits.has(unit.id)) continue;
      if (unit.status !== 'idle' || unit.type === 'recon') continue;
      if (!inc.requiredUnitTypes.includes(unit.type)) continue;

      const path = findShortestPath(state, unit.currentDistrictId, inc.districtId, unit.type, {
        avoidUncertain: true,
        avoidFlooded: unit.type !== 'rescue',
      });
      if (!path.reachable) continue;

      // Accurately check unit fuel, global fuel, and safety reserve policy (no double-counting)
      const neededFuel = path.totalFuelCost + (req.fuel ?? 0);
      const isCriticalHospital =
        inc.districtId === 'north_hospital' &&
        (state.districts.north_hospital?.backupPowerPct ?? 100) <= 30;
      const minReserve = isCriticalHospital ? 0 : SAFETY_RESERVES.MIN_UNIT_FUEL_RESERVE;

      if (unit.fuel < neededFuel) continue;
      if (state.resources.fuel < neededFuel) continue;
      if (unit.fuel - neededFuel < minReserve) continue;

      const tool = selectToolForIncident(inc, unit);
      const policy = validateToolPolicy(state, tool, {
        unitId: unit.id,
        districtId: inc.districtId,
        incidentId: inc.id,
        resourceCost: { ...inc.requiredResources },
        bypassApproval: true,
      });
      if (!policy.allowed) continue;

      if (path.totalTicks < bestTicks) {
        bestTicks = path.totalTicks;
        bestUnit = unit;
      }
    }

    if (bestUnit) {
      const tool = selectToolForIncident(inc, bestUnit);
      const res = executeTool(state, tool, {
        unitId: bestUnit.id,
        districtId: inc.districtId,
        incidentId: inc.id,
        resourceCost: { ...inc.requiredResources },
        reason: `Capability-aware greedy baseline dispatch to ${inc.title}`,
        bypassApproval: true,
      });
      if (res.ok) {
        usedUnits.add(bestUnit.id);
        dispatched += 1;
      }
    }
  }

  const anyActiveUnit = Object.values(state.units).some(
    (u) => u.status === 'en_route' || u.status === 'operating'
  );
  if (!anyActiveUnit && dispatched === 0) {
    state.stuckCounter += 1;
    if (state.stuckCounter >= 5) {
      for (const inc of activeIncidents) {
        inc.status = 'failed';
        inc.failureReason = 'Baseline agent unable to find feasible greedy dispatch.';
      }
      transitionAgentState(state, 'MISSION_FAILED');
      state.running = false;
      state.missionReport = generateMissionReport(state);
    }
  } else {
    state.stuckCounter = 0;
  }

  computeMetrics(state);
}

function greedyPriority(inc: Incident, currentTick: number): number {
  const ticksLeft = Math.max(0, inc.deadlineTick - currentTick);
  const deadlineUrgency = Math.max(0, 100 - ticksLeft * 3);
  return (
    inc.severity * 0.4 +
    deadlineUrgency * 0.25 +
    Math.min(100, inc.affectedCivilians * 0.5) * 0.2 +
    inc.infrastructureCriticality * 0.15
  );
}

function summarizeRun(
  state: WorldState,
  agentName: AgentRunMetrics['agentName']
): AgentRunMetrics {
  computeMetrics(state);
  const all = Object.values(state.incidents);
  const completed = all.filter((i) => i.status === 'verified').length;
  const abandoned = all.filter((i) => i.status === 'failed' || i.status === 'deferred').length;
  const civiliansTotal = all.reduce((s, i) => s + i.affectedCivilians, 0);
  const civiliansProtected = all.reduce((s, i) => s + i.civiliansProtected, 0);
  const civiliansRescued = all
    .filter((i) => i.type === 'evacuation')
    .reduce((s, i) => s + i.civiliansProtected, 0);

  // Average ticks to verify critical incidents (severity >= 80)
  const criticalVerified = all.filter(
    (i) => i.severity >= 80 && i.status === 'verified' && typeof i.verifiedAtTick === 'number'
  );
  const criticalResolutionAvgTicks =
    criticalVerified.length > 0
      ? Number(
          (
            criticalVerified.reduce((acc, i) => acc + (i.verifiedAtTick ?? state.tick), 0) /
            criticalVerified.length
          ).toFixed(1)
        )
      : null;

  const recoveries = state.metrics.recoveryActions;
  const recoverySuccessCount =
    state.recoveryEvents.length > 0
      ? state.recoveryEvents.filter((r) => r.status === 'recovered').length
      : Math.min(recoveries, completed);
  const recoverySuccessRatePct =
    recoveries > 0
      ? Number(((Math.min(recoverySuccessCount, recoveries) / recoveries) * 100).toFixed(1))
      : 100;

  const success =
    state.agentState === 'MISSION_COMPLETE' && completed >= Math.ceil(all.length * 0.6);

  return {
    agentName,
    seed: state.seed,
    finalState: state.agentState,
    objectivesCompleted: completed,
    objectivesTotal: all.length,
    objectivesAbandoned: abandoned,
    civiliansRescued,
    civiliansProtected,
    civiliansTotal,
    infrastructureRestored: state.metrics.infrastructureRestored,
    infrastructureTotal: state.metrics.infrastructureTotal,
    missionCompletionPct: state.metrics.missionCompletionPct,
    missionTimeTicks: state.tick,
    criticalResolutionAvgTicks,
    resourcesConsumedPct: state.metrics.resourcesConsumedPct,
    resourceWaste: state.metrics.failedActions * 4,
    failedActions: state.metrics.failedActions,
    replans: state.metrics.replans,
    recoveries,
    recoverySuccessCount,
    recoverySuccessRatePct,
    invalidActionsRejected: state.metrics.invalidActionsRejected,
    aiCalls: state.aiStatus.totalCalls,
    aiFallbacks: state.aiInfluence.deterministicFallbackCount,
    missionScore: state.metrics.scoreBreakdown.totalScore,
    success,
  };
}

function computeAggregateStats(results: AgentRunMetrics[]): AgentAggregateStats {
  const n = results.length || 1;
  const scores = results.map((r) => r.missionScore).sort((a, b) => a - b);
  const avgScore = scores.reduce((acc, s) => acc + s, 0) / n;
  const mid = Math.floor(scores.length / 2);
  const medianScore =
    scores.length % 2 === 0
      ? (scores[mid - 1] + scores[mid]) / 2
      : scores[mid] ?? 0;
  const variance = scores.reduce((acc, s) => acc + (s - avgScore) ** 2, 0) / n;

  const totalRec = results.reduce((acc, r) => acc + r.recoveries, 0);
  const totalRecOk = results.reduce((acc, r) => acc + r.recoverySuccessCount, 0);
  const avgRecoveryRate = totalRec > 0 ? (Math.min(totalRecOk, totalRec) / totalRec) * 100 : 100;

  const avgCivPct =
    results.reduce(
      (acc, r) => acc + (r.civiliansTotal > 0 ? (r.civiliansProtected / r.civiliansTotal) * 100 : 100),
      0
    ) / n;

  const critSamples = results
    .map((r) => r.criticalResolutionAvgTicks)
    .filter((v): v is number => v !== null);
  const averageCriticalResolutionTicks =
    critSamples.length > 0
      ? Number((critSamples.reduce((a, b) => a + b, 0) / critSamples.length).toFixed(1))
      : null;

  return {
    averageScore: Number(avgScore.toFixed(1)),
    medianScore: Number(medianScore.toFixed(1)),
    bestScore: scores[scores.length - 1] ?? 0,
    worstScore: scores[0] ?? 0,
    stdDevScore: Number(Math.sqrt(variance).toFixed(2)),
    averageCompletionPct: Number(
      (results.reduce((acc, r) => acc + r.missionCompletionPct, 0) / n).toFixed(1)
    ),
    averageCivilianProtectedPct: Number(avgCivPct.toFixed(1)),
    averageRecoveryRatePct: Number(avgRecoveryRate.toFixed(1)),
    averageResourceConsumedPct: Number(
      (results.reduce((acc, r) => acc + r.resourcesConsumedPct, 0) / n).toFixed(1)
    ),
    averageFailedActions: Number(
      (results.reduce((acc, r) => acc + r.failedActions, 0) / n).toFixed(2)
    ),
    averageReplans: Number((results.reduce((acc, r) => acc + r.replans, 0) / n).toFixed(2)),
    averageMissionTicks: Number(
      (results.reduce((acc, r) => acc + r.missionTimeTicks, 0) / n).toFixed(1)
    ),
    averageCriticalResolutionTicks,
    successRatePct: Number(((results.filter((r) => r.success).length / n) * 100).toFixed(1)),
    totalRecoveries: totalRec,
    totalInvalidRejected: results.reduce((acc, r) => acc + r.invalidActionsRejected, 0),
    totalAICalls: results.reduce((acc, r) => acc + r.aiCalls, 0),
    totalAIFallbacks: results.reduce((acc, r) => acc + r.aiFallbacks, 0),
  };
}

/**
 * Two-tailed 95% Student-t critical values for paired confidence interval computation.
 */
function tCritical95(df: number): number {
  const table: Record<number, number> = {
    1: 12.706,
    2: 4.303,
    3: 3.182,
    4: 2.776,
    5: 2.571,
    6: 2.447,
    7: 2.365,
    8: 2.306,
    9: 2.262,
    10: 2.228,
    15: 2.131,
    20: 2.086,
    24: 2.064,
    25: 2.06,
    30: 2.042,
    40: 2.021,
    49: 2.01,
  };
  if (df <= 1) return 12.706;
  if (table[df]) return table[df];
  if (df < 10) return table[df] ?? 2.262;
  if (df < 20) return 2.131;
  if (df < 30) return 2.064;
  if (df < 50) return 2.021;
  return 1.96;
}

function computePairedStats(deltas: number[]): PairedBenchmarkStats {
  const n = deltas.length;
  if (n === 0) {
    return {
      meanScoreDelta: 0,
      stdDevScoreDelta: 0,
      ci95Low: 0,
      ci95High: 0,
      statisticallySignificant95: false,
    };
  }
  const mean = deltas.reduce((a, b) => a + b, 0) / n;
  if (n === 1) {
    return {
      meanScoreDelta: Number(mean.toFixed(2)),
      stdDevScoreDelta: 0,
      ci95Low: Number(mean.toFixed(2)),
      ci95High: Number(mean.toFixed(2)),
      statisticallySignificant95: false,
    };
  }
  const sampleVariance = deltas.reduce((acc, d) => acc + (d - mean) ** 2, 0) / (n - 1);
  const sd = Math.sqrt(sampleVariance);
  const se = sd / Math.sqrt(n);
  const margin = tCritical95(n - 1) * se;
  const low = mean - margin;
  const high = mean + margin;
  return {
    meanScoreDelta: Number(mean.toFixed(2)),
    stdDevScoreDelta: Number(sd.toFixed(2)),
    ci95Low: Number(low.toFixed(2)),
    ci95High: Number(high.toFixed(2)),
    statisticallySignificant95: (low > 0 && high > 0) || (low < 0 && high < 0),
  };
}

export async function runComparativeBenchmark(
  config: BenchmarkConfig,
  abortSignal?: AbortSignal,
  onProgress?: (progress: BenchmarkProgress) => void
): Promise<BenchmarkReport> {
  const startedAt = Date.now();
  const safeRuns = Math.max(1, Math.min(50, Math.floor(config.runs)));
  const comparisonMode: BenchmarkComparisonMode =
    config.comparisonMode ?? 'operator_vs_baseline';
  const aiEnabledForOperator =
    comparisonMode === 'ai_vs_deterministic' ? true : Boolean(config.allowAI);

  const operatorResults: AgentRunMetrics[] = [];
  const baselineResults: AgentRunMetrics[] = [];
  const runs: BenchmarkRunComparison[] = [];
  const seeds: number[] = [];

  let operatorWins = 0;
  let baselineWins = 0;
  let ties = 0;

  for (let i = 0; i < safeRuns; i++) {
    if (abortSignal?.aborted) break;

    const seed = (config.baseSeed + i * 7919) >>> 0;
    seeds.push(seed);
    onProgress?.({ completedRuns: i, totalRuns: safeRuns, currentSeed: seed });

    const templateState = createInitialWorldState('unknown_crisis', false, {
      seed,
      difficulty: config.difficulty,
    });
    const eventCount = getHiddenScheduleCountForReporting(templateState);
    const operatorState = cloneWorldStateForBenchmark(templateState);
    const baselineState = cloneWorldStateForBenchmark(templateState);

    operatorState.running = true;
    operatorState.paused = false;
    while (operatorState.running && operatorState.tick < operatorState.maxTicks + 2) {
      if (abortSignal?.aborted) break;
      await runAgentCycle(operatorState, {
        allowAI: aiEnabledForOperator,
        bypassAICooldown: comparisonMode === 'ai_vs_deterministic',
      });
    }

    baselineState.running = true;
    baselineState.paused = false;
    while (baselineState.running && baselineState.tick < baselineState.maxTicks + 2) {
      if (abortSignal?.aborted) break;
      if (comparisonMode === 'ai_vs_deterministic') {
        await runAgentCycle(baselineState, { allowAI: false });
      } else {
        runBaselineCycle(baselineState);
      }
    }

    if (abortSignal?.aborted) break;

    const opMetrics = summarizeRun(
      operatorState,
      comparisonMode === 'ai_vs_deterministic' ? 'hybrid_ai_operator' : 'the_last_operator'
    );
    const baseMetrics = summarizeRun(
      baselineState,
      comparisonMode === 'ai_vs_deterministic' ? 'deterministic_operator' : 'baseline'
    );
    operatorResults.push(opMetrics);
    baselineResults.push(baseMetrics);

    const scoreDelta = opMetrics.missionScore - baseMetrics.missionScore;
    if (scoreDelta > 0) {
      operatorWins += 1;
    } else if (scoreDelta < 0) {
      baselineWins += 1;
    } else if (opMetrics.objectivesCompleted > baseMetrics.objectivesCompleted) {
      operatorWins += 1;
    } else if (baseMetrics.objectivesCompleted > opMetrics.objectivesCompleted) {
      baselineWins += 1;
    } else {
      ties += 1;
    }

    runs.push({
      runIndex: i + 1,
      seed,
      difficulty: config.difficulty,
      eventCount,
      baseline: baseMetrics,
      operator: opMetrics,
      scoreDelta,
      completionDeltaPct: Number(
        (opMetrics.missionCompletionPct - baseMetrics.missionCompletionPct).toFixed(1)
      ),
    });

    await new Promise<void>((resolve) => setImmediate(resolve));
  }

  return {
    id: `bench-${comparisonMode === 'ai_vs_deterministic' ? 'ablation-' : ''}${config.difficulty}-${config.baseSeed}-${Date.now().toString(36)}`,
    generatedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    comparisonMode,
    operatorLabel:
      comparisonMode === 'ai_vs_deterministic'
        ? 'Mode A: Hybrid AI Operator'
        : 'THE LAST OPERATOR',
    baselineLabel:
      comparisonMode === 'ai_vs_deterministic'
        ? 'Mode B: Deterministic Operator'
        : 'Capability-Aware Greedy Baseline',
    aiModel: AI_MODEL_NAME,
    aiEnabledForOperator,
    runsCount: runs.length,
    baseSeed: config.baseSeed,
    seeds,
    difficulty: config.difficulty,
    durationMs: Date.now() - startedAt,
    cancelled: Boolean(abortSignal?.aborted),
    baselineStats: computeAggregateStats(baselineResults),
    operatorStats: computeAggregateStats(operatorResults),
    pairedStats: computePairedStats(runs.map((r) => r.scoreDelta)),
    operatorWins,
    baselineWins,
    ties,
    runs,
  };
}
