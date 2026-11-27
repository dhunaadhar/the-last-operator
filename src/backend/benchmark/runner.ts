import type {
  AgentAggregateStats,
  AgentRunMetrics,
  BenchmarkReport,
  BenchmarkRunComparison,
  CrisisDifficulty,
  Incident,
  OperationalUnit,
  WorldState,
} from '../../shared/types';
import { runAgentCycle } from '../agent/orchestrator';
import { selectToolForIncident } from '../agent/planner';
import { transitionAgentState } from '../agent/stateMachine';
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
}

export interface BenchmarkProgress {
  completedRuns: number;
  totalRuns: number;
  currentSeed: number;
}

export function cloneWorldStateForBenchmark(source: WorldState): WorldState {
  const clone = structuredClone(source);
  cloneHiddenSchedule(source, clone);
  return clone;
}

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
    .sort((a, b) => greedyPriority(b) - greedyPriority(a));

  let dispatched = 0;
  const usedUnits = new Set<string>();

  for (const inc of activeIncidents) {
    const depsMet = inc.dependencies.every((depId) => state.incidents[depId]?.status === 'verified');
    if (!depsMet) continue;

    let bestUnit: OperationalUnit | null = null;
    let bestTicks = Infinity;
    let bestFuel = 0;

    for (const unit of Object.values(state.units)) {
      if (usedUnits.has(unit.id)) continue;
      if (unit.status !== 'idle' || unit.type === 'recon') continue;
      if (!inc.requiredUnitTypes.includes(unit.type)) continue;

      const path = findShortestPath(state, unit.currentDistrictId, inc.districtId, unit.type, {
        avoidUncertain: true,
        avoidFlooded: unit.type !== 'rescue',
      });
      if (!path.reachable) continue;
      if (unit.fuel < path.totalFuelCost) continue;
      if (path.totalTicks < bestTicks) {
        bestTicks = path.totalTicks;
        bestUnit = unit;
        bestFuel = path.totalFuelCost;
      }
    }

    if (bestUnit) {
      const tool = selectToolForIncident(inc, bestUnit);
      const res = executeTool(state, tool, {
        unitId: bestUnit.id,
        districtId: inc.districtId,
        incidentId: inc.id,
        resourceCost: {
          ...inc.requiredResources,
          fuel: bestFuel,
        },
        reason: `Greedy baseline dispatch to ${inc.title}`,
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
        inc.failureReason = 'Baseline agent unable to find greedy feasible dispatch.';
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

function greedyPriority(inc: Incident): number {
  return (
    inc.severity * 0.5 +
    Math.min(100, inc.affectedCivilians * 0.5) * 0.25 +
    inc.infrastructureCriticality * 0.25
  );
}

function summarizeRun(
  state: WorldState,
  agentName: 'baseline' | 'the_last_operator'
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
    resourcesConsumedPct: state.metrics.resourcesConsumedPct,
    resourceWaste: state.metrics.failedActions * 4,
    failedActions: state.metrics.failedActions,
    replans: state.metrics.replans,
    recoveries,
    recoverySuccessCount,
    recoverySuccessRatePct,
    invalidActionsRejected: state.metrics.invalidActionsRejected,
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
    successRatePct: Number(((results.filter((r) => r.success).length / n) * 100).toFixed(1)),
    totalRecoveries: totalRec,
    totalInvalidRejected: results.reduce((acc, r) => acc + r.invalidActionsRejected, 0),
  };
}

export async function runComparativeBenchmark(
  config: BenchmarkConfig,
  abortSignal?: AbortSignal,
  onProgress?: (progress: BenchmarkProgress) => void
): Promise<BenchmarkReport> {
  const startedAt = Date.now();
  const safeRuns = Math.max(1, Math.min(50, Math.floor(config.runs)));
  const operatorResults: AgentRunMetrics[] = [];
  const baselineResults: AgentRunMetrics[] = [];
  const runs: BenchmarkRunComparison[] = [];

  let operatorWins = 0;
  let baselineWins = 0;
  let ties = 0;

  for (let i = 0; i < safeRuns; i++) {
    if (abortSignal?.aborted) break;

    const seed = (config.baseSeed + i * 7919) >>> 0;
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
      await runAgentCycle(operatorState, { allowAI: Boolean(config.allowAI) });
    }

    baselineState.running = true;
    baselineState.paused = false;
    while (baselineState.running && baselineState.tick < baselineState.maxTicks + 2) {
      if (abortSignal?.aborted) break;
      runBaselineCycle(baselineState);
    }

    if (abortSignal?.aborted) break;

    const opMetrics = summarizeRun(operatorState, 'the_last_operator');
    const baseMetrics = summarizeRun(baselineState, 'baseline');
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
    id: `bench-${config.difficulty}-${config.baseSeed}-${Date.now().toString(36)}`,
    generatedAt: new Date().toISOString(),
    runsCount: runs.length,
    baseSeed: config.baseSeed,
    difficulty: config.difficulty,
    durationMs: Date.now() - startedAt,
    cancelled: Boolean(abortSignal?.aborted),
    baselineStats: computeAggregateStats(baselineResults),
    operatorStats: computeAggregateStats(operatorResults),
    operatorWins,
    baselineWins,
    ties,
    runs,
  };
}
