import { describe, expect, it } from 'vitest';
import {
  cloneWorldStateForBenchmark,
  runComparativeBenchmark,
} from '../src/backend/benchmark/runner';
import { MissionController } from '../src/backend/controller';
import { createInitialWorldState } from '../src/backend/simulation/scenarios';
import { getHiddenScheduleCountForReporting } from '../src/backend/simulation/unknownCrisis';
import { runRobustnessStressSuite } from '../src/backend/stress/runner';

describe('Comparative Benchmark Engine & Automated Robustness Stress Suite', () => {
  it('clones WorldState and hidden crisis schedules in complete isolation for fair benchmarking', () => {
    const template = createInitialWorldState('unknown_crisis', false, {
      seed: 314159,
      difficulty: 'standard',
    });
    const cloneA = cloneWorldStateForBenchmark(template);
    const cloneB = cloneWorldStateForBenchmark(template);

    expect(getHiddenScheduleCountForReporting(cloneA)).toBe(
      getHiddenScheduleCountForReporting(cloneB)
    );
    expect(getHiddenScheduleCountForReporting(cloneA)).toBeGreaterThan(0);

    // Mutating cloneA must not leak into cloneB
    cloneA.resources.fuel = 1;
    cloneA.routes.route_04.status = 'blocked';
    expect(cloneB.resources.fuel).toBe(template.resources.fuel);
    expect(cloneB.routes.route_04.status).toBe(template.routes.route_04.status);
  });

  it('executes real multi-run comparative benchmarks with honest statistical aggregation', async () => {
    const report = await runComparativeBenchmark({
      runs: 5,
      baseSeed: 202601,
      difficulty: 'standard',
      allowAI: false,
    });

    expect(report.runsCount).toBe(5);
    expect(report.runs.length).toBe(5);
    expect(report.operatorWins + report.baselineWins + report.ties).toBe(5);
    expect(report.operatorStats.bestScore).toBeGreaterThanOrEqual(
      report.operatorStats.worstScore
    );
    expect(report.baselineStats.bestScore).toBeGreaterThanOrEqual(
      report.baselineStats.worstScore
    );
    expect(report.operatorStats.stdDevScore).toBeGreaterThanOrEqual(0);
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('passes all 24 adversarial edge-case and seeded variation stress tests', async () => {
    const stressReport = await runRobustnessStressSuite();

    expect(stressReport.totalCases).toBe(24);
    expect(stressReport.casesPassed).toBe(24);
    expect(stressReport.killSwitchResponseOk).toBe(true);
    expect(stressReport.invalidActionRejectionCount).toBeGreaterThanOrEqual(2);
  });

  it('supports Skip-to-Next-Event demo resilience and human-readable audit report export', async () => {
    const ctrl = new MissionController('the_plan_collapses');
    ctrl.start('the_plan_collapses');
    const beforeTick = ctrl.getState().tick;
    const afterState = await ctrl.skipToNextEvent();

    expect(afterState.tick).toBeGreaterThan(beforeTick);
    const readable = ctrl.getReadableAuditReport();
    expect(readable).toContain('THE LAST OPERATOR');
    expect(readable).toContain('SHA-256');
    expect(readable).toContain('AUD-0001');

    ctrl.emergencyStop('Test cleanup');
  });
});
