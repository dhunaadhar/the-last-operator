import React, { useEffect, useState } from 'react';
import { BarChart3, Download, FileSpreadsheet, Play, Square } from 'lucide-react';
import type { BenchmarkComparisonMode, CrisisDifficulty } from '../shared/types';
import { api, type BenchmarkJobStatus } from '../services/api';

const RUN_PRESETS = [1, 5, 10, 25, 50] as const;

export const BenchmarkView: React.FC = () => {
  const [runs, setRuns] = useState<1 | 5 | 10 | 25 | 50>(10);
  const [difficulty, setDifficulty] = useState<CrisisDifficulty>('standard');
  const [comparisonMode, setComparisonMode] =
    useState<BenchmarkComparisonMode>('operator_vs_baseline');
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
    const next = await api.startBenchmark({
      runs,
      baseSeed: cleanSeed,
      difficulty,
      comparisonMode,
      allowAI: comparisonMode === 'ai_vs_deterministic',
    });
    setStatus(next);
  };

  const handleCancel = async () => {
    const next = await api.cancelBenchmark();
    setStatus(next);
  };

  const handleExportJson = () => {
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

  const handleExportCsv = () => {
    if (!status.report) return;
    const header = [
      'run_index',
      'seed',
      'difficulty',
      'comparison_mode',
      'agent_a_score',
      'agent_b_score',
      'score_delta',
      'agent_a_completed',
      'agent_a_total',
      'agent_b_completed',
      'agent_b_total',
      'agent_a_invalid_actions',
      'agent_b_invalid_actions',
      'agent_a_ticks',
      'agent_b_ticks',
      'agent_a_ai_calls',
      'agent_a_ai_fallbacks',
    ].join(',');
    const rows = status.report.runs.map((r) =>
      [
        r.runIndex,
        r.seed,
        r.difficulty,
        status.report?.comparisonMode ?? 'operator_vs_baseline',
        r.operator.missionScore,
        r.baseline.missionScore,
        r.scoreDelta,
        r.operator.objectivesCompleted,
        r.operator.objectivesTotal,
        r.baseline.objectivesCompleted,
        r.baseline.objectivesTotal,
        r.operator.invalidActionsRejected,
        r.baseline.invalidActionsRejected,
        r.operator.missionTimeTicks,
        r.baseline.missionTimeTicks,
        r.operator.aiCalls ?? 0,
        r.operator.aiFallbacks ?? 0,
      ].join(',')
    );
    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${status.report.id}.csv`;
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

  const agentALabel = report?.operatorLabel ?? 'The Last Operator';
  const agentBLabel =
    report?.baselineLabel ??
    (comparisonMode === 'ai_vs_deterministic'
      ? 'Deterministic Operator (AI Off)'
      : 'Capability-Aware Greedy Baseline');

  return (
    <div className="flex-1 flex flex-col bg-[#070A10] overflow-y-auto">
      <div className="max-w-7xl w-full mx-auto p-6 lg:p-8 space-y-6">
        {/* Header & Controls */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-cyan-400">
              <BarChart3 className="w-4 h-4" />
              Comparative Autonomy Benchmark & Ablation Harness
            </div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              {comparisonMode === 'ai_vs_deterministic'
                ? 'Hybrid AI Operator vs. Deterministic Operator'
                : 'The Last Operator vs. Capability-Aware Greedy Baseline'}
            </h2>
            <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
              Both agents execute in isolated deep-cloned worlds facing identical seeded Unknown Crisis maps, resources, and hidden dynamic events under identical physics, fuel reserves, tool gateway, and verification rules.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* Comparison Mode Selector */}
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0C1018] border border-white/[0.08]">
              <button
                type="button"
                disabled={status.running}
                onClick={() => setComparisonMode('operator_vs_baseline')}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  comparisonMode === 'operator_vs_baseline'
                    ? 'bg-cyan-400/15 text-cyan-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                vs. Baseline
              </button>
              <button
                type="button"
                disabled={status.running}
                onClick={() => setComparisonMode('ai_vs_deterministic')}
                className={`px-3 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  comparisonMode === 'ai_vs_deterministic'
                    ? 'bg-purple-400/15 text-purple-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                AI vs. Det Ablation
              </button>
            </div>

            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0C1018] border border-white/[0.08]">
              {RUN_PRESETS.map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={status.running}
                  onClick={() => setRuns(n)}
                  className={`px-2.5 py-1.5 rounded-md font-mono tabular-nums transition-colors cursor-pointer ${
                    runs === n
                      ? 'bg-cyan-400/15 text-cyan-300 font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0C1018] border border-white/[0.08]">
              {(['standard', 'severe', 'extreme'] as CrisisDifficulty[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  disabled={status.running}
                  onClick={() => setDifficulty(d)}
                  className={`px-2.5 py-1.5 rounded-md capitalize transition-colors cursor-pointer ${
                    difficulty === d
                      ? 'bg-amber-400/15 text-amber-300 font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>

            <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0C1018] border border-white/[0.08] font-mono text-slate-400">
              <span>Seed</span>
              <input
                type="number"
                disabled={status.running}
                value={baseSeed}
                onChange={(e) => setBaseSeed(Number(e.target.value))}
                className="w-20 bg-transparent text-white focus:outline-none tabular-nums"
              />
            </label>

            {status.running ? (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold bg-cyan-400 hover:bg-cyan-300 text-slate-950 shadow-sm shadow-cyan-500/20 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Run Benchmark
              </button>
            )}

            {report && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#111723] border border-white/[0.09] text-slate-200 hover:text-white hover:bg-[#172031] cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  JSON
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#111723] border border-white/[0.09] text-cyan-300 hover:text-white hover:bg-[#172031] cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  CSV
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Live Progress */}
        {status.running && status.progress && (
          <div className="p-4 rounded-xl bg-[#0C1018] border border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-cyan-300">
                Executing isolated twin runs ({status.progress.completedRuns}/
                {status.progress.totalRuns}) · Seed {status.progress.currentSeed}
              </span>
              <span className="text-slate-300 tabular-nums">{pct}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-[#151C2B] overflow-hidden">
              <div
                className="h-full rounded-full bg-cyan-400 transition-all duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}

        {status.error && (
          <div className="p-3.5 rounded-lg bg-red-950/60 border border-red-700/60 text-xs text-red-200">
            {status.error}
          </div>
        )}

        {!report && !status.running && (
          <div className="p-12 rounded-xl bg-[#0C1018] border border-white/[0.07] text-center space-y-2.5">
            <div className="text-base font-semibold text-white">
              Ready to Run Paired Multi-Seed Comparison
            </div>
            <p className="text-xs text-slate-400 max-w-xl mx-auto leading-relaxed">
              Select vs. Baseline or AI vs. Det Ablation above, choose 1–50 Unknown Crisis seeds, and click Run Benchmark. Paired 95% confidence intervals, invalid action counts, and per-seed deltas are computed live from isolated executions.
            </p>
          </div>
        )}

        {report && (
          <>
            {/* Unified 5-Column KPI Summary Bar */}
            <div className="grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] rounded-xl bg-[#0C1018] border border-white/[0.08] font-mono tabular-nums overflow-hidden">
              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Mean Score Delta</div>
                <div
                  className={`text-2xl font-bold mt-1.5 ${
                    scoreDelta > 0
                      ? 'text-emerald-400'
                      : scoreDelta < 0
                        ? 'text-red-400'
                        : 'text-slate-100'
                  }`}
                >
                  {scoreDelta >= 0 ? '+' : ''}
                  {scoreDelta} pts
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {report.pairedStats
                    ? `95% CI [${report.pairedStats.ci95Low >= 0 ? '+' : ''}${report.pairedStats.ci95Low}, ${report.pairedStats.ci95High >= 0 ? '+' : ''}${report.pairedStats.ci95High}]`
                    : `${report.operatorStats.averageScore} vs ${report.baselineStats.averageScore}`}
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Head-to-Head Record</div>
                <div className="text-2xl font-bold text-white mt-1.5">
                  <span className="text-emerald-400">{report.operatorWins}W</span>
                  <span className="text-slate-600 mx-1">/</span>
                  <span className="text-red-400">{report.baselineWins}L</span>
                  <span className="text-slate-600 mx-1">/</span>
                  <span className="text-slate-400">{report.ties}T</span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {report.pairedStats
                    ? report.pairedStats.statisticallySignificant95
                      ? 'Significant at 95% CI'
                      : 'Within 95% CI band'
                    : `${report.runsCount} runs · ${report.difficulty}`}
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Success Rate Delta</div>
                <div
                  className={`text-2xl font-bold mt-1.5 ${
                    successDelta >= 0 ? 'text-cyan-400' : 'text-red-400'
                  }`}
                >
                  {successDelta >= 0 ? '+' : ''}
                  {successDelta}%
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {report.operatorStats.successRatePct}% vs {report.baselineStats.successRatePct}%
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Invalid Dispatches</div>
                <div className="text-2xl font-bold text-emerald-400 mt-1.5">
                  {report.operatorStats.totalInvalidRejected} vs{' '}
                  {report.baselineStats.totalInvalidRejected}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Policy gateway enforced
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Execution Metadata</div>
                <div className="text-2xl font-bold text-slate-100 mt-1.5">
                  {(report.durationMs / 1000).toFixed(2)}s
                </div>
                <div className="text-[11px] text-slate-500 mt-1 truncate">
                  v{report.appVersion ?? '2.3.0'} ·{' '}
                  {report.aiEnabledForOperator ? report.aiModel : 'Deterministic'}
                </div>
              </div>
            </div>

            {/* Side-by-Side Aggregate Statistics Table */}
            <div className="rounded-xl bg-[#0C1018] border border-white/[0.08] overflow-hidden">
              <div className="px-5 py-3.5 bg-[#101623] border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  Aggregate Statistical Comparison ({report.runsCount} Identical Seeds)
                </h3>
                <span className="text-xs font-mono text-slate-400">
                  Base Seed {report.baseSeed} · {report.difficulty} ·{' '}
                  {report.comparisonMode === 'ai_vs_deterministic'
                    ? 'AI vs Deterministic'
                    : 'Operator vs Greedy Baseline'}
                </span>
              </div>
              <table className="w-full text-xs text-left font-mono tabular-nums">
                <thead className="bg-[#0A0E16] text-slate-400 border-b border-white/[0.07]">
                  <tr>
                    <th className="px-5 py-3 font-sans font-medium">Metric</th>
                    <th className="px-5 py-3 text-right font-sans font-semibold text-cyan-300">
                      {agentALabel}
                    </th>
                    <th className="px-5 py-3 text-right font-sans font-medium text-slate-300">
                      {agentBLabel}
                    </th>
                    <th className="px-5 py-3 text-right font-sans font-medium">Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-slate-200">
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
                      label: 'Average Mission Completion',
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
                      label: 'Invalid Policy Dispatches',
                      op: `${report.operatorStats.totalInvalidRejected}`,
                      base: `${report.baselineStats.totalInvalidRejected}`,
                      delta: `${report.operatorStats.totalInvalidRejected - report.baselineStats.totalInvalidRejected}`,
                      good:
                        report.operatorStats.totalInvalidRejected <=
                        report.baselineStats.totalInvalidRejected,
                    },
                    {
                      label: 'Average Critical Resolution Time',
                      op:
                        report.operatorStats.averageCriticalResolutionTicks != null
                          ? `${report.operatorStats.averageCriticalResolutionTicks} ticks`
                          : 'N/A',
                      base:
                        report.baselineStats.averageCriticalResolutionTicks != null
                          ? `${report.baselineStats.averageCriticalResolutionTicks} ticks`
                          : 'N/A',
                      delta:
                        report.operatorStats.averageCriticalResolutionTicks != null &&
                        report.baselineStats.averageCriticalResolutionTicks != null
                          ? `${(
                              report.operatorStats.averageCriticalResolutionTicks -
                              report.baselineStats.averageCriticalResolutionTicks
                            ).toFixed(1)}t`
                          : '—',
                      good: true,
                    },
                    {
                      label: 'Average Resource Consumption',
                      op: `${report.operatorStats.averageResourceConsumedPct}%`,
                      base: `${report.baselineStats.averageResourceConsumedPct}%`,
                      delta: `${(
                        report.operatorStats.averageResourceConsumedPct -
                        report.baselineStats.averageResourceConsumedPct
                      ).toFixed(1)}%`,
                      good: true,
                    },
                    {
                      label: 'Average Mission Duration (Ticks)',
                      op: `${report.operatorStats.averageMissionTicks}`,
                      base: `${report.baselineStats.averageMissionTicks}`,
                      delta: `${(
                        report.operatorStats.averageMissionTicks -
                        report.baselineStats.averageMissionTicks
                      ).toFixed(1)}`,
                      good: true,
                    },
                    {
                      label: 'AI Calls / Fallbacks',
                      op: `${report.operatorStats.totalAICalls ?? 0} / ${report.operatorStats.totalAIFallbacks ?? 0}`,
                      base: `${report.baselineStats.totalAICalls ?? 0} / ${report.baselineStats.totalAIFallbacks ?? 0}`,
                      delta: report.aiEnabledForOperator ? 'AI Enabled' : 'AI Off',
                      good: true,
                    },
                  ].map((row) => (
                    <tr key={row.label} className="hover:bg-white/[0.025] transition-colors">
                      <td className="px-5 py-2.5 font-sans text-slate-300">{row.label}</td>
                      <td className="px-5 py-2.5 text-right font-semibold text-white">{row.op}</td>
                      <td className="px-5 py-2.5 text-right text-slate-400">{row.base}</td>
                      <td
                        className={`px-5 py-2.5 text-right font-semibold ${
                          row.good ? 'text-emerald-400' : 'text-amber-300'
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
            <div className="rounded-xl bg-[#0C1018] border border-white/[0.08] overflow-hidden">
              <div className="px-5 py-3.5 bg-[#101623] border-b border-white/[0.07] flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  Per-Seed Run Ledger (Honest Win / Loss / Tie Reporting)
                </h3>
                <span className="text-xs font-mono text-slate-500">
                  Seeds {report.seeds?.[0] ?? report.baseSeed}..
                  {report.seeds?.[report.seeds.length - 1] ?? report.baseSeed} (stride 7919)
                </span>
              </div>
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-xs text-left font-mono tabular-nums">
                  <thead className="sticky top-0 bg-[#0A0E16] text-slate-400 border-b border-white/[0.07]">
                    <tr>
                      <th className="px-4 py-2.5 font-sans font-medium">#</th>
                      <th className="px-4 py-2.5 font-sans font-medium">Seed</th>
                      <th className="px-4 py-2.5 text-right font-sans font-medium">Agent A</th>
                      <th className="px-4 py-2.5 text-right font-sans font-medium">Agent B</th>
                      <th className="px-4 py-2.5 text-right font-sans font-medium">Delta</th>
                      <th className="px-4 py-2.5 text-center font-sans font-medium">Obj (A / B)</th>
                      <th className="px-4 py-2.5 text-center font-sans font-medium">Invalid (A / B)</th>
                      <th className="px-4 py-2.5 text-right font-sans font-medium">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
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
                        <tr key={r.seed} className="hover:bg-white/[0.025] transition-colors">
                          <td className="px-4 py-2 text-slate-500">{r.runIndex}</td>
                          <td className="px-4 py-2 text-slate-300">{r.seed}</td>
                          <td className="px-4 py-2 text-right text-cyan-300 font-semibold">
                            {r.operator.missionScore}
                          </td>
                          <td className="px-4 py-2 text-right text-slate-400">
                            {r.baseline.missionScore}
                          </td>
                          <td
                            className={`px-4 py-2 text-right font-semibold ${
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
                          <td className="px-4 py-2 text-center text-slate-300">
                            {r.operator.objectivesCompleted}/{r.operator.objectivesTotal} /{' '}
                            {r.baseline.objectivesCompleted}/{r.baseline.objectivesTotal}
                          </td>
                          <td className="px-4 py-2 text-center text-slate-400">
                            {r.operator.invalidActionsRejected} /{' '}
                            {r.baseline.invalidActionsRejected}
                          </td>
                          <td className="px-4 py-2 text-right font-semibold">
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
                                ? 'Agent A'
                                : winner === 'baseline'
                                  ? 'Agent B'
                                  : 'Tie'}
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
    </div>
  );
};
