import React, { useEffect, useState } from 'react';
import { BarChart3, Download, Play, Square } from 'lucide-react';
import type { CrisisDifficulty } from '../shared/types';
import { api, type BenchmarkJobStatus } from '../services/api';

const RUN_PRESETS = [1, 5, 10, 25, 50] as const;

export const BenchmarkView: React.FC = () => {
  const [runs, setRuns] = useState<1 | 5 | 10 | 25 | 50>(10);
  const [difficulty, setDifficulty] = useState<CrisisDifficulty>('standard');
  const [baseSeed, setBaseSeed] = useState<number>(202601);
  const [status, setStatus] = useState<BenchmarkJobStatus>({
    running: false,
    progress: null,
    report: null,
    error: null,
  });

  useEffect(() => {
    let active = true;
    const poll = () => {
      api
        .getBenchmarkStatus()
        .then((s) => {
          if (active) setStatus(s);
        })
        .catch(() => {
          // Ignore transient poll errors
        });
    };
    poll();
    const timer = setInterval(poll, 700);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const handleRun = async () => {
    const cleanSeed = Math.max(1, Math.min(2147483647, Math.floor(Number(baseSeed) || 202601)));
    const next = await api.startBenchmark({ runs, baseSeed: cleanSeed, difficulty });
    setStatus(next);
  };

  const handleCancel = async () => {
    const next = await api.cancelBenchmark();
    setStatus(next);
  };

  const handleExport = () => {
    if (!status.report) return;
    const blob = new Blob([JSON.stringify(status.report, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${status.report.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const report = status.report;
  const pct =
    status.progress && status.progress.totalRuns > 0
      ? Math.round((status.progress.completedRuns / status.progress.totalRuns) * 100)
      : 0;

  const scoreDelta = report
    ? Number((report.operatorStats.averageScore - report.baselineStats.averageScore).toFixed(1))
    : 0;
  const completionDelta = report
    ? Number(
        (report.operatorStats.averageCompletionPct - report.baselineStats.averageCompletionPct).toFixed(1)
      )
    : 0;
  const successDelta = report
    ? Number(
        (report.operatorStats.successRatePct - report.baselineStats.successRatePct).toFixed(1)
      )
    : 0;
  const recoveryDelta = report
    ? Number(
        (
          report.operatorStats.averageRecoveryRatePct -
          report.baselineStats.averageRecoveryRatePct
        ).toFixed(1)
      )
    : 0;

  return (
    <div className="flex-1 flex flex-col bg-[#090B10] overflow-y-auto p-6 space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1E2534] pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
            <BarChart3 className="w-4 h-4" />
            COMPARATIVE AUTONOMY BENCHMARK
          </div>
          <h2 className="text-lg font-bold text-white mt-1">
            THE LAST OPERATOR vs. Competent Greedy Baseline
          </h2>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Both agents execute in isolated deep-cloned worlds facing identical seeded Unknown Crisis maps, resources, and hidden dynamic events under the same physics, tool gateway, and verification rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="flex items-center border border-[#232B3D] bg-[#0D1017]">
            {RUN_PRESETS.map((n) => (
              <button
                key={n}
                disabled={status.running}
                onClick={() => setRuns(n)}
                className={`px-2.5 py-1.5 font-mono tabular-nums cursor-pointer ${
                  runs === n
                    ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {n}
              </button>
            ))}
          </div>

          <div className="flex items-center border border-[#232B3D] bg-[#0D1017]">
            {(['standard', 'severe', 'extreme'] as CrisisDifficulty[]).map((d) => (
              <button
                key={d}
                disabled={status.running}
                onClick={() => setDifficulty(d)}
                className={`px-2.5 py-1.5 capitalize cursor-pointer ${
                  difficulty === d
                    ? 'bg-amber-500/20 text-amber-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {d}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 px-2.5 py-1.5 bg-[#0D1017] border border-[#232B3D] font-mono text-slate-400">
            SEED
            <input
              type="number"
              disabled={status.running}
              value={baseSeed}
              onChange={(e) => setBaseSeed(Number(e.target.value))}
              className="w-24 bg-transparent text-white focus:outline-none tabular-nums"
            />
          </label>

          {status.running ? (
            <button
              onClick={handleCancel}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Cancel
            </button>
          ) : (
            <button
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Run Benchmark
            </button>
          )}

          {report && (
            <button
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#141924] border border-[#253046] text-slate-200 hover:text-white cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
          )}
        </div>
      </div>

      {/* Live Progress */}
      {status.running && status.progress && (
        <div className="p-4 bg-[#0D1017] border border-[#232C40] space-y-2">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-cyan-300">
              Executing isolated twin runs ({status.progress.completedRuns}/{status.progress.totalRuns}) · Seed {status.progress.currentSeed}
            </span>
            <span className="text-slate-300 tabular-nums">{pct}%</span>
          </div>
          <div className="w-full h-2 bg-[#171E2C]">
            <div className="h-full bg-cyan-500 transition-all duration-200" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {status.error && (
        <div className="p-3 bg-red-950/60 border border-red-800 text-xs text-red-200">
          {status.error}
        </div>
      )}

      {!report && !status.running && (
        <div className="p-8 bg-[#0D1017] border border-[#1E2534] text-center space-y-2">
          <div className="text-sm font-semibold text-slate-200">
            Ready to Run Honest Multi-Seed Comparison
          </div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Select 1, 5, 10, 25, or 50 Unknown Crisis runs above and click Run Benchmark. Every metric is computed directly from live isolated executions — zero fabricated or pre-baked scores.
          </p>
        </div>
      )}

      {report && (
        <>
          {/* Win/Loss/Tie & Delta Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 font-mono tabular-nums">
            <div className="p-3.5 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[11px] font-sans text-slate-400">Mean Score Delta</div>
              <div
                className={`text-xl font-bold mt-1 ${
                  scoreDelta > 0
                    ? 'text-emerald-400'
                    : scoreDelta < 0
                      ? 'text-red-400'
                      : 'text-slate-200'
                }`}
              >
                {scoreDelta >= 0 ? '+' : ''}
                {scoreDelta} pts
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {report.operatorStats.averageScore} vs {report.baselineStats.averageScore}
              </div>
            </div>

            <div className="p-3.5 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[11px] font-sans text-slate-400">Head-to-Head Record</div>
              <div className="text-xl font-bold text-white mt-1">
                <span className="text-emerald-400">{report.operatorWins}W</span>
                <span className="text-slate-600 mx-1">/</span>
                <span className="text-red-400">{report.baselineWins}L</span>
                <span className="text-slate-600 mx-1">/</span>
                <span className="text-slate-400">{report.ties}T</span>
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {report.runsCount} runs · {report.difficulty}
              </div>
            </div>

            <div className="p-3.5 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[11px] font-sans text-slate-400">Success Rate Delta</div>
              <div
                className={`text-xl font-bold mt-1 ${
                  successDelta >= 0 ? 'text-cyan-400' : 'text-red-400'
                }`}
              >
                {successDelta >= 0 ? '+' : ''}
                {successDelta}%
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {report.operatorStats.successRatePct}% vs {report.baselineStats.successRatePct}%
              </div>
            </div>

            <div className="p-3.5 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[11px] font-sans text-slate-400">Recovery Effectiveness</div>
              <div className="text-xl font-bold text-amber-400 mt-1">
                {report.operatorStats.averageRecoveryRatePct}%
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Baseline: {report.baselineStats.averageRecoveryRatePct}%
              </div>
            </div>

            <div className="p-3.5 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[11px] font-sans text-slate-400">Execution Time</div>
              <div className="text-xl font-bold text-slate-100 mt-1">
                {(report.durationMs / 1000).toFixed(2)}s
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {report.cancelled ? 'Cancelled early' : 'All runs isolated'}
              </div>
            </div>
          </div>

          {/* Side-by-Side Aggregate Statistics Table */}
          <div className="bg-[#0D1017] border border-[#1E2534] overflow-hidden">
            <div className="px-4 py-2.5 bg-[#111622] border-b border-[#1E2534] flex items-center justify-between">
              <h3 className="text-xs font-semibold text-white">
                Aggregate Statistical Comparison ({report.runsCount} Identical Seeds)
              </h3>
              <span className="text-[11px] font-mono text-slate-400">
                Base Seed {report.baseSeed} · {report.difficulty.toUpperCase()}
              </span>
            </div>
            <table className="w-full text-xs text-left font-mono tabular-nums">
              <thead className="bg-[#0B0E15] text-slate-400 border-b border-[#1E2534]">
                <tr>
                  <th className="px-4 py-2 font-sans font-medium">Metric</th>
                  <th className="px-4 py-2 text-right text-cyan-300">THE LAST OPERATOR</th>
                  <th className="px-4 py-2 text-right text-slate-300">Greedy Baseline</th>
                  <th className="px-4 py-2 text-right">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#171E2C] text-slate-200">
                {[
                  {
                    label: 'Mean Mission Score',
                    op: `${report.operatorStats.averageScore}/100`,
                    base: `${report.baselineStats.averageScore}/100`,
                    delta: `${scoreDelta >= 0 ? '+' : ''}${scoreDelta}`,
                    good: scoreDelta >= 0,
                  },
                  {
                    label: 'Median Score (Best / Worst)',
                    op: `${report.operatorStats.medianScore} (${report.operatorStats.bestScore} / ${report.operatorStats.worstScore})`,
                    base: `${report.baselineStats.medianScore} (${report.baselineStats.bestScore} / ${report.baselineStats.worstScore})`,
                    delta: `σ ${report.operatorStats.stdDevScore} vs ${report.baselineStats.stdDevScore}`,
                    good: report.operatorStats.medianScore >= report.baselineStats.medianScore,
                  },
                  {
                    label: 'Avg Mission Completion',
                    op: `${report.operatorStats.averageCompletionPct}%`,
                    base: `${report.baselineStats.averageCompletionPct}%`,
                    delta: `${completionDelta >= 0 ? '+' : ''}${completionDelta}%`,
                    good: completionDelta >= 0,
                  },
                  {
                    label: 'Mission Success Rate',
                    op: `${report.operatorStats.successRatePct}%`,
                    base: `${report.baselineStats.successRatePct}%`,
                    delta: `${successDelta >= 0 ? '+' : ''}${successDelta}%`,
                    good: successDelta >= 0,
                  },
                  {
                    label: 'Failure Recovery Rate',
                    op: `${report.operatorStats.averageRecoveryRatePct}% (${report.operatorStats.totalRecoveries} rec)`,
                    base: `${report.baselineStats.averageRecoveryRatePct}% (${report.baselineStats.totalRecoveries} rec)`,
                    delta: `${recoveryDelta >= 0 ? '+' : ''}${recoveryDelta}%`,
                    good: recoveryDelta >= 0,
                  },
                  {
                    label: 'Avg Resource Consumption',
                    op: `${report.operatorStats.averageResourceConsumedPct}%`,
                    base: `${report.baselineStats.averageResourceConsumedPct}%`,
                    delta: `${(report.operatorStats.averageResourceConsumedPct - report.baselineStats.averageResourceConsumedPct).toFixed(1)}%`,
                    good: true,
                  },
                  {
                    label: 'Avg Mission Duration (Ticks)',
                    op: `${report.operatorStats.averageMissionTicks}`,
                    base: `${report.baselineStats.averageMissionTicks}`,
                    delta: `${(report.operatorStats.averageMissionTicks - report.baselineStats.averageMissionTicks).toFixed(1)}`,
                    good: true,
                  },
                ].map((row) => (
                  <tr key={row.label} className="hover:bg-[#111622]">
                    <td className="px-4 py-2 font-sans text-slate-300">{row.label}</td>
                    <td className="px-4 py-2 text-right font-semibold text-white">{row.op}</td>
                    <td className="px-4 py-2 text-right text-slate-400">{row.base}</td>
                    <td
                      className={`px-4 py-2 text-right font-semibold ${
                        row.good ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {row.delta}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Per-Run Breakdown Table */}
          <div className="bg-[#0D1017] border border-[#1E2534] overflow-hidden">
            <div className="px-4 py-2.5 bg-[#111622] border-b border-[#1E2534]">
              <h3 className="text-xs font-semibold text-white">
                Per-Seed Run Ledger (Honest Win / Loss / Tie Reporting)
              </h3>
            </div>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-[11px] text-left font-mono tabular-nums">
                <thead className="sticky top-0 bg-[#0B0E15] text-slate-400 border-b border-[#1E2534]">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Seed</th>
                    <th className="px-3 py-2 text-right">Operator Score</th>
                    <th className="px-3 py-2 text-right">Baseline Score</th>
                    <th className="px-3 py-2 text-right">Delta</th>
                    <th className="px-3 py-2 text-center">Obj (Op / Base)</th>
                    <th className="px-3 py-2 text-right">Ticks (Op / Base)</th>
                    <th className="px-3 py-2 text-right">Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#171E2C]">
                  {report.runs.map((r) => {
                    const winner =
                      r.scoreDelta > 0
                        ? 'operator'
                        : r.scoreDelta < 0
                          ? 'baseline'
                          : r.operator.objectivesCompleted > r.baseline.objectivesCompleted
                            ? 'operator'
                            : r.baseline.objectivesCompleted > r.operator.objectivesCompleted
                              ? 'baseline'
                              : 'tie';
                    return (
                      <tr key={r.seed} className="hover:bg-[#111622]">
                        <td className="px-3 py-1.5 text-slate-500">{r.runIndex}</td>
                        <td className="px-3 py-1.5 text-slate-300">{r.seed}</td>
                        <td className="px-3 py-1.5 text-right text-cyan-300 font-semibold">
                          {r.operator.missionScore}
                        </td>
                        <td className="px-3 py-1.5 text-right text-slate-400">
                          {r.baseline.missionScore}
                        </td>
                        <td
                          className={`px-3 py-1.5 text-right font-semibold ${
                            r.scoreDelta > 0
                              ? 'text-emerald-400'
                              : r.scoreDelta < 0
                                ? 'text-red-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {r.scoreDelta >= 0 ? '+' : ''}
                          {r.scoreDelta}
                        </td>
                        <td className="px-3 py-1.5 text-center text-slate-300">
                          {r.operator.objectivesCompleted}/{r.operator.objectivesTotal} /{' '}
                          {r.baseline.objectivesCompleted}/{r.baseline.objectivesTotal}
                        </td>
                        <td className="px-3 py-1.5 text-right text-slate-400">
                          {r.operator.missionTimeTicks} / {r.baseline.missionTimeTicks}
                        </td>
                        <td className="px-3 py-1.5 text-right font-semibold">
                          <span
                            className={
                              winner === 'operator'
                                ? 'text-emerald-400'
                                : winner === 'baseline'
                                  ? 'text-red-400'
                                  : 'text-slate-400'
                            }
                          >
                            {winner === 'operator'
                              ? 'OPERATOR'
                              : winner === 'baseline'
                                ? 'BASELINE'
                                : 'TIE'}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
