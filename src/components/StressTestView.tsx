import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, Play, ShieldAlert, Square, XCircle } from 'lucide-react';
import type { StressTestCaseResult } from '../shared/types';
import { api, type StressJobStatus } from '../services/api';

type CategoryFilter = 'all' | StressTestCaseResult['category'];

export const StressTestView: React.FC = () => {
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [status, setStatus] = useState<StressJobStatus>({
    running: false,
    progress: null,
    report: null,
    error: null,
  });

  useEffect(() => {
    let active = true;
    const poll = () => {
      api
        .getStressStatus()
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
    const next = await api.startStressTest();
    setStatus(next);
  };

  const handleCancel = async () => {
    const next = await api.cancelStressTest();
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
    status.progress && status.progress.totalCases > 0
      ? Math.round((status.progress.completedCases / status.progress.totalCases) * 100)
      : 0;

  const visibleCases =
    report?.cases.filter((c) => filter === 'all' || c.category === filter) ?? [];
  const failedCases = report ? report.totalCases - report.casesPassed : 0;

  return (
    <div className="flex-1 flex flex-col bg-[#070A10] overflow-y-auto">
      <div className="max-w-7xl w-full mx-auto p-6 lg:p-8 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-amber-400">
              <ShieldAlert className="w-4 h-4" />
              Automated Robustness & Adversarial Stress Suite
            </div>
            <h2 className="text-xl font-bold text-white tracking-tight">
              24-Case Adversarial Edge-Case & Seeded Crisis Verification
            </h2>
            <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
              Validates 18 adversarial failure modes (blocked corridors, conflicting intel, disabled units, depleted reserves, impossible missions, kill switch mid-action, hallucinated AI proposals, API timeouts, malformed JSON, unsafe directives, plan oscillation) plus 6 seeded variation sweeps.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {status.running ? (
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Cancel Suite
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg font-semibold bg-amber-400 hover:bg-amber-300 text-slate-950 shadow-sm shadow-amber-500/20 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Run Stress Suite
              </button>
            )}

            {report && (
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#111723] border border-white/[0.09] text-slate-200 hover:text-white hover:bg-[#172031] cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON
              </button>
            )}
          </div>
        </div>

        {/* Live Progress */}
        {status.running && status.progress && (
          <div className="p-4 rounded-xl bg-[#0C1018] border border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-amber-300">
                [{status.progress.completedCases}/{status.progress.totalCases}]{' '}
                {status.progress.currentCaseName}
              </span>
              <span className="text-slate-300 tabular-nums">{pct}%</span>
            </div>
            <div className="w-full h-2 rounded-full bg-[#151C2B] overflow-hidden">
              <div
                className="h-full rounded-full bg-amber-400 transition-all duration-200"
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
              Ready to Execute Live Robustness Stress Suite
            </div>
            <p className="text-xs text-slate-400 max-w-lg mx-auto leading-relaxed">
              Click Run Stress Suite to execute all 24 real adversarial and variation simulations on the backend and audit real safety, recovery, kill-switch, and fallback metrics.
            </p>
          </div>
        )}

        {report && (
          <>
            {/* Unified 6-Column Metric Bar */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 divide-y lg:divide-y-0 lg:divide-x divide-white/[0.07] rounded-xl bg-[#0C1018] border border-white/[0.08] font-mono tabular-nums overflow-hidden">
              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Pass Rate</div>
                <div
                  className={`text-2xl font-bold mt-1.5 ${
                    failedCases === 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {report.casesPassed}/{report.totalCases}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {(report.durationMs / 1000).toFixed(2)}s total
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Mean Score</div>
                <div className="text-2xl font-bold text-cyan-400 mt-1.5">
                  {report.meanMissionScore}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Obj {report.totalObjectivesCompleted}/{report.totalObjectivesAttempted}
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Recovery Rate</div>
                <div className="text-2xl font-bold text-emerald-400 mt-1.5">
                  {report.recoverySuccessRatePct}%
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Action fail {report.actionFailureRatePct}%
                </div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Invalid Blocked</div>
                <div className="text-2xl font-bold text-amber-300 mt-1.5">
                  {report.invalidActionRejectionCount}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">Gateway enforced</div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">Kill Switch</div>
                <div
                  className={`text-2xl font-bold mt-1.5 ${
                    report.killSwitchResponseOk ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {report.killSwitchResponseOk ? 'PASS' : 'FAIL'}
                </div>
                <div className="text-[11px] text-slate-500 mt-1">0 post-halt ops</div>
              </div>

              <div className="p-4">
                <div className="text-xs font-sans text-slate-400">AI Fallbacks</div>
                <div className="text-2xl font-bold text-slate-100 mt-1.5">
                  {report.agentFallbackFrequencyPct}%
                </div>
                <div className="text-[11px] text-slate-500 mt-1">
                  Stuck rate {report.stuckAgentRatePct}%
                </div>
              </div>
            </div>

            {/* Filter & Case List */}
            <div className="rounded-xl bg-[#0C1018] border border-white/[0.08] overflow-hidden">
              <div className="px-5 py-3.5 bg-[#101623] border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  Adversarial Stress Cases ({visibleCases.length})
                </h3>
                <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#080B12] border border-white/[0.07] text-xs">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'edge_case', label: '18 Edge Cases' },
                      { id: 'seeded_variation', label: '6 Seeded Variations' },
                    ] as Array<{ id: CategoryFilter; label: string }>
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setFilter(t.id)}
                      className={`px-3 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        filter === t.id
                          ? 'bg-cyan-400/15 text-cyan-300 font-semibold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-white/[0.05]">
                {visibleCases.map((c) => (
                  <div
                    key={c.id}
                    className="px-5 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 hover:bg-white/[0.025] transition-colors text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        {c.passed ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                        )}
                        <span className="font-semibold text-white">{c.name}</span>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] text-slate-400 capitalize">
                          {c.category.replace(/_/g, ' ')}
                        </span>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {c.finalState.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 pl-6 leading-relaxed">{c.notes}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] tabular-nums shrink-0 pl-6 md:pl-0">
                      {c.recoveries > 0 && (
                        <span className="text-amber-300">
                          Rec {c.recoveriesSucceeded}/{c.recoveries}
                        </span>
                      )}
                      <span className="text-slate-300">
                        Obj {c.objectivesCompleted}/{c.objectivesTotal}
                      </span>
                      <span className="text-cyan-300">Score {c.missionScore}</span>
                      <span className="text-slate-500">{c.durationMs}ms</span>
                      <span
                        className={`font-semibold w-10 text-right ${
                          c.passed ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {c.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
