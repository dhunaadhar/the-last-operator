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
    <div className="flex-1 flex flex-col bg-[#090B10] overflow-y-auto p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#1E2534] pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono text-amber-400">
            <ShieldAlert className="w-4 h-4" />
            AUTOMATED ROBUSTNESS & ADVERSARIAL STRESS SUITE
          </div>
          <h2 className="text-lg font-bold text-white mt-1">
            24-Case Adversarial Edge-Case & Seeded Crisis Verification
          </h2>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Tests all 18 adversarial failure modes (blocked corridors, conflicting intel, disabled units, depleted reserves, impossible missions, kill switch mid-action, hallucinated AI proposals, API timeouts, malformed JSON, unsafe directives, plan oscillation) plus 6 seeded variation sweeps.
          </p>
        </div>

        <div className="flex items-center gap-2.5 text-xs">
          {status.running ? (
            <button
              onClick={handleCancel}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold bg-red-600 hover:bg-red-500 text-white cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Cancel Suite
            </button>
          ) : (
            <button
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Run Stress Suite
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
            <span className="text-amber-300">
              [{status.progress.completedCases}/{status.progress.totalCases}] {status.progress.currentCaseName}
            </span>
            <span className="text-slate-300 tabular-nums">{pct}%</span>
          </div>
          <div className="w-full h-2 bg-[#171E2C]">
            <div className="h-full bg-amber-500 transition-all duration-200" style={{ width: `${pct}%` }} />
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
            Ready to Execute Live Robustness Stress Suite
          </div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Click Run Stress Suite to execute all 24 real adversarial & variation simulations on the backend and audit real safety, recovery, kill-switch, and fallback metrics.
          </p>
        </div>
      )}

      {report && (
        <>
          {/* Aggregate Real Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 font-mono tabular-nums">
            <div className="p-3 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[10px] font-sans text-slate-400">Pass Rate</div>
              <div
                className={`text-xl font-bold mt-1 ${
                  failedCases === 0 ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {report.casesPassed}/{report.totalCases}
              </div>
              <div className="text-[10px] text-slate-500">{(report.durationMs / 1000).toFixed(2)}s</div>
            </div>

            <div className="p-3 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[10px] font-sans text-slate-400">Mean Score</div>
              <div className="text-xl font-bold text-cyan-400 mt-1">
                {report.meanMissionScore}
              </div>
              <div className="text-[10px] text-slate-500">
                Obj {report.totalObjectivesCompleted}/{report.totalObjectivesAttempted}
              </div>
            </div>

            <div className="p-3 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[10px] font-sans text-slate-400">Recovery Rate</div>
              <div className="text-xl font-bold text-emerald-400 mt-1">
                {report.recoverySuccessRatePct}%
              </div>
              <div className="text-[10px] text-slate-500">
                Action Fail {report.actionFailureRatePct}%
              </div>
            </div>

            <div className="p-3 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[10px] font-sans text-slate-400">Invalid Blocked</div>
              <div className="text-xl font-bold text-amber-300 mt-1">
                {report.invalidActionRejectionCount}
              </div>
              <div className="text-[10px] text-slate-500">Gateway Enforced</div>
            </div>

            <div className="p-3 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[10px] font-sans text-slate-400">Kill Switch</div>
              <div
                className={`text-xl font-bold mt-1 ${
                  report.killSwitchResponseOk ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {report.killSwitchResponseOk ? 'PASS' : 'FAIL'}
              </div>
              <div className="text-[10px] text-slate-500">0 Post-Halt Ops</div>
            </div>

            <div className="p-3 bg-[#0D1017] border border-[#1E2534]">
              <div className="text-[10px] font-sans text-slate-400">AI Fallbacks</div>
              <div className="text-xl font-bold text-slate-100 mt-1">
                {report.agentFallbackFrequencyPct}%
              </div>
              <div className="text-[10px] text-slate-500">
                Stuck Rate {report.stuckAgentRatePct}%
              </div>
            </div>
          </div>

          {/* Filter & Case Table */}
          <div className="bg-[#0D1017] border border-[#1E2534] overflow-hidden">
            <div className="px-4 py-2.5 bg-[#111622] border-b border-[#1E2534] flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-white">
                Adversarial Stress Cases ({visibleCases.length})
              </h3>
              <div className="flex items-center border border-[#232B3D] bg-[#090B10] text-[11px]">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'edge_case', label: '18 Edge Cases' },
                    { id: 'seeded_variation', label: '6 Seeded Variations' },
                  ] as Array<{ id: CategoryFilter; label: string }>
                ).map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setFilter(t.id)}
                    className={`px-2.5 py-1 cursor-pointer ${
                      filter === t.id
                        ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-[#171E2C]">
              {visibleCases.map((c) => (
                <div
                  key={c.id}
                  className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[#111622] text-xs"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      {c.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      )}
                      <span className="font-semibold text-slate-100">{c.name}</span>
                      <span className="font-mono text-[10px] text-slate-500 uppercase">
                        [{c.category.replace(/_/g, ' ')}]
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 pl-5">{c.notes}</p>
                  </div>

                  <div className="flex items-center gap-4 font-mono text-[11px] tabular-nums shrink-0 pl-5 sm:pl-0">
                    <span className="text-slate-300">
                      OBJ {c.objectivesCompleted}/{c.objectivesTotal}
                    </span>
                    <span className="text-cyan-400">SCORE {c.missionScore}</span>
                    <span className="text-slate-500">{c.durationMs}ms</span>
                    <span
                      className={`font-semibold ${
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
  );
};
