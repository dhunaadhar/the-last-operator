import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { MissionReport } from '../shared/types';

interface MissionReportModalProps {
  report: MissionReport;
  onClose: () => void;
}

export const MissionReportModal: React.FC<MissionReportModalProps> = ({
  report,
  onClose,
}) => {
  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.missionId.toLowerCase()}-mission-report.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasLimitations =
    report.objectivesIncomplete.length > 0 ||
    report.killSwitchActivated ||
    (report.aiInfluence && report.aiInfluence.totalProposals === 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="End-of-Mission Operational Report"
    >
      <div className="w-full max-w-4xl max-h-[88vh] rounded-xl bg-[#0C1018] border border-white/[0.1] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 bg-[#101623] border-b border-white/[0.08] shrink-0">
          <div>
            <div className="text-xs font-mono text-cyan-400">
              After-Action Report · {report.missionId}
            </div>
            <h2 className="text-lg font-bold text-white mt-0.5 tracking-tight">
              {report.scenarioName} — {report.finalState.replace(/_/g, ' ')}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-cyan-400 text-slate-950 hover:bg-cyan-300 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] border border-white/[0.08] cursor-pointer"
              aria-label="Close report"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
          {/* Unified Top Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07] rounded-xl bg-[#101623] border border-white/[0.08] font-mono tabular-nums overflow-hidden">
            <div className="p-3.5">
              <div className="text-[11px] text-slate-400 font-sans">Mission Score</div>
              <div className="text-xl font-bold text-cyan-400 mt-1">
                {report.finalScore.totalScore}/100
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-400 font-sans">Duration</div>
              <div className="text-xl font-bold text-white mt-1">{report.durationFormatted}</div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-400 font-sans">Civilians Safe</div>
              <div className="text-xl font-bold text-emerald-400 mt-1">
                {report.civiliansProtected}
              </div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-400 font-sans">Replans</div>
              <div className="text-xl font-bold text-amber-300 mt-1">{report.totalReplans}</div>
            </div>
            <div className="p-3.5">
              <div className="text-[11px] text-slate-400 font-sans">Policy Blocks</div>
              <div className="text-xl font-bold text-slate-100 mt-1">
                {report.safetyInterventions}
              </div>
            </div>
          </div>

          {/* Operational Limitations & Honesty Notice */}
          {hasLimitations && (
            <div className="p-3.5 rounded-xl bg-amber-950/25 border border-amber-500/30 flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-amber-100/90 leading-relaxed">
                <div className="font-semibold text-amber-300">Operational Limitations Noted</div>
                <p>
                  {[
                    report.killSwitchActivated
                      ? 'Mission terminated early via Human Emergency Kill Switch.'
                      : null,
                    report.objectivesIncomplete.length > 0
                      ? `${report.objectivesIncomplete.length} objective(s) remained unverified due to resource, unit, or corridor constraints.`
                      : null,
                    report.aiInfluence && report.aiInfluence.totalProposals === 0
                      ? 'Executed in deterministic planner mode (0 external LLM proposals).'
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </p>
              </div>
            </div>
          )}

          {/* AI Strategic Influence & Policy Gateway Attribution */}
          {report.aiInfluence && (
            <div className="p-4 rounded-xl bg-[#101623] border border-white/[0.07] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-100 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-cyan-400" />
                  AI Strategic Influence & Policy Gateway Attribution
                </h3>
                <span className="font-mono text-[11px] text-slate-400">
                  {report.aiInfluence.totalProposals > 0 ? 'Hybrid AI Active' : 'Deterministic Run'}
                </span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 divide-x divide-white/[0.06] rounded-lg bg-[#0A0E16] border border-white/[0.06] font-mono tabular-nums">
                <div className="p-2.5">
                  <div className="text-[10px] font-sans text-slate-500">Proposals</div>
                  <div className="text-sm font-semibold text-white mt-0.5">
                    {report.aiInfluence.totalProposals}
                  </div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] font-sans text-slate-500">Validated</div>
                  <div className="text-sm font-semibold text-emerald-400 mt-0.5">
                    {report.aiInfluence.validatedProposals}
                  </div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] font-sans text-slate-500">Altered</div>
                  <div className="text-sm font-semibold text-cyan-400 mt-0.5">
                    {report.aiInfluence.alteredExecutionCount}
                  </div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] font-sans text-slate-500">Rejected</div>
                  <div className="text-sm font-semibold text-red-400 mt-0.5">
                    {report.aiInfluence.rejectedProposals}
                  </div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] font-sans text-slate-500">Adapted</div>
                  <div className="text-sm font-semibold text-amber-300 mt-0.5">
                    {report.aiInfluence.adaptedFromRejection}
                  </div>
                </div>
                <div className="p-2.5">
                  <div className="text-[10px] font-sans text-slate-500">Hallucinations</div>
                  <div className="text-sm font-semibold text-red-300 mt-0.5">
                    {report.aiInfluence.hallucinationRejections}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Objective & Conditions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#101623] border border-white/[0.07] space-y-2.5">
              <h3 className="font-semibold text-slate-100">Mission Objective & Initial State</h3>
              <p className="text-slate-300 leading-relaxed">{report.objective}</p>
              <ul className="space-y-1 text-slate-400 list-disc pl-4">
                {report.initialConditions.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-[#101623] border border-white/[0.07] space-y-2.5">
              <h3 className="font-semibold text-slate-100">Final State & Governance</h3>
              <ul className="space-y-1 text-slate-300 list-disc pl-4">
                {report.finalConditions.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
              <div className="pt-2.5 border-t border-white/[0.07] flex flex-wrap gap-4 font-mono text-[11px]">
                <span className={report.killSwitchActivated ? 'text-red-400' : 'text-emerald-400'}>
                  Kill Switch: {report.killSwitchActivated ? 'Activated' : 'Standby'}
                </span>
                <span className={report.auditChainValid ? 'text-emerald-400' : 'text-red-400'}>
                  Audit Chain:{' '}
                  {report.auditChainValid ? `Verified (${report.auditRecordCount})` : 'Broken'}
                </span>
              </div>
            </div>
          </div>

          {/* Objectives Completed vs Incomplete */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#101623] border border-white/[0.07] space-y-2.5">
              <h3 className="font-semibold text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Verified Completed Objectives ({report.objectivesCompleted.length})
              </h3>
              {report.objectivesCompleted.length === 0 ? (
                <p className="text-slate-500">None verified prior to termination.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {report.objectivesCompleted.map((o) => (
                    <div key={o.id} className="py-2 first:pt-0 last:pb-0">
                      <div className="font-medium text-slate-100">{o.title}</div>
                      {o.evidence && (
                        <div className="text-[11px] text-slate-400 mt-0.5">{o.evidence}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 rounded-xl bg-[#101623] border border-white/[0.07] space-y-2.5">
              <h3 className="font-semibold text-amber-300 flex items-center gap-1.5">
                <XCircle className="w-4 h-4" />
                Incomplete / Deferred Objectives ({report.objectivesIncomplete.length})
              </h3>
              {report.objectivesIncomplete.length === 0 ? (
                <p className="text-emerald-400/90">All mission objectives verified complete.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {report.objectivesIncomplete.map((o) => (
                    <div key={o.id} className="py-2 first:pt-0 last:pb-0">
                      <div className="font-medium text-slate-100">{o.title}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {o.status.toUpperCase()} — {o.reason}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Resource Consumption & Failures/Recoveries */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-[#101623] border border-white/[0.07] space-y-2.5">
              <h3 className="font-semibold text-slate-100">Resource Consumption</h3>
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead className="text-slate-500 border-b border-white/[0.07]">
                  <tr>
                    <th className="py-1.5 font-sans font-normal">Resource</th>
                    <th className="py-1.5 text-right font-sans font-normal">Initial</th>
                    <th className="py-1.5 text-right font-sans font-normal">Used</th>
                    <th className="py-1.5 text-right font-sans font-normal">Left</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-slate-300">
                  {Object.entries(report.resourcesConsumed).map(([name, val]) => (
                    <tr key={name}>
                      <td className="py-2 capitalize font-sans">
                        {name.replace(/([A-Z])/g, ' $1')}
                      </td>
                      <td className="py-2 text-right">{val.initial}</td>
                      <td className="py-2 text-right text-amber-300">{val.consumed}</td>
                      <td className="py-2 text-right text-cyan-300">{val.remaining}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-4 rounded-xl bg-[#101623] border border-white/[0.07] space-y-2.5">
              <h3 className="font-semibold text-slate-100">
                Failures ({report.failures.length}) & Recoveries ({report.recoveryEvents.length})
              </h3>
              {report.recoveryEvents.length === 0 && report.failures.length === 0 ? (
                <p className="text-slate-500">Zero execution failures recorded.</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {report.recoveryEvents.map((r) => (
                    <div key={r.id} className="py-2 first:pt-0 last:pb-0">
                      <div className="flex justify-between font-mono text-[11px]">
                        <span className="text-slate-100">
                          Recovery #{String(r.sequenceNumber).padStart(2, '0')}
                          {r.failureClass ? ` · ${r.failureClass.replace(/_/g, ' ')}` : ''}
                        </span>
                        <span className="text-emerald-400 capitalize">{r.status}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{r.cause}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Lessons Learned */}
          <div className="p-4 rounded-xl bg-[#101623] border border-white/[0.07] space-y-2.5">
            <h3 className="font-semibold text-slate-100 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-cyan-400" />
              Operational Takeaways & Responsible Autonomy Audit
            </h3>
            <ul className="space-y-1.5 text-slate-300 list-disc pl-4 leading-relaxed">
              {report.lessonsLearned.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
