import React from 'react';
import { CheckCircle2, Cpu, Download, ShieldCheck, X, XCircle } from 'lucide-react';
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="End-of-Mission Operational Report"
    >
      <div className="w-full max-w-4xl max-h-[88vh] bg-[#0D1017] border border-[#273145] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 bg-[#111622] border-b border-[#222B3E] shrink-0">
          <div>
            <div className="text-[11px] font-mono text-cyan-400">
              END-OF-MISSION AFTER-ACTION REPORT · {report.missionId}
            </div>
            <h2 className="text-base font-bold text-white mt-0.5">
              {report.scenarioName} — {report.finalState.replace(/_/g, ' ')}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
            <button
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white border border-[#253046] cursor-pointer"
              aria-label="Close report"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Top Metrics Row */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 font-mono tabular-nums">
            <div className="p-3 bg-[#111622] border border-[#1E2637]">
              <div className="text-[10px] text-slate-500 font-sans">Mission Score</div>
              <div className="text-xl font-bold text-cyan-400 mt-0.5">
                {report.finalScore.totalScore}/100
              </div>
            </div>
            <div className="p-3 bg-[#111622] border border-[#1E2637]">
              <div className="text-[10px] text-slate-500 font-sans">Duration</div>
              <div className="text-xl font-bold text-white mt-0.5">
                {report.durationFormatted}
              </div>
            </div>
            <div className="p-3 bg-[#111622] border border-[#1E2637]">
              <div className="text-[10px] text-slate-500 font-sans">Civilians Protected</div>
              <div className="text-xl font-bold text-emerald-400 mt-0.5">
                {report.civiliansProtected}
              </div>
            </div>
            <div className="p-3 bg-[#111622] border border-[#1E2637]">
              <div className="text-[10px] text-slate-500 font-sans">Autonomous Replans</div>
              <div className="text-xl font-bold text-amber-400 mt-0.5">
                {report.totalReplans}
              </div>
            </div>
            <div className="p-3 bg-[#111622] border border-[#1E2637]">
              <div className="text-[10px] text-slate-500 font-sans">Safety Interventions</div>
              <div className="text-xl font-bold text-slate-200 mt-0.5">
                {report.safetyInterventions}
              </div>
            </div>
          </div>

          {/* Honest AI Strategic Influence & Policy Gateway Accountability */}
          {report.aiInfluence && (
            <div className="p-3.5 bg-[#10141E] border border-[#1E2534] space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                  AI Strategic Influence & Policy Gateway Attribution
                </h3>
                <span className="font-mono text-[10px] text-slate-400">
                  {report.aiInfluence.totalProposals > 0 ? 'HYBRID AI ACTIVE' : 'DETERMINISTIC RUN'}
                </span>
              </div>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 font-mono tabular-nums text-[11px]">
                <div className="p-2 bg-[#0B0E15] border border-[#1B2333]">
                  <div className="text-[10px] font-sans text-slate-500">AI Proposals</div>
                  <div className="text-sm font-semibold text-white">{report.aiInfluence.totalProposals}</div>
                </div>
                <div className="p-2 bg-[#0B0E15] border border-[#1B2333]">
                  <div className="text-[10px] font-sans text-slate-500">Validated</div>
                  <div className="text-sm font-semibold text-emerald-400">{report.aiInfluence.validatedProposals}</div>
                </div>
                <div className="p-2 bg-[#0B0E15] border border-[#1B2333]">
                  <div className="text-[10px] font-sans text-slate-500">AI-Altered</div>
                  <div className="text-sm font-semibold text-cyan-400">{report.aiInfluence.alteredExecutionCount}</div>
                </div>
                <div className="p-2 bg-[#0B0E15] border border-[#1B2333]">
                  <div className="text-[10px] font-sans text-slate-500">Rejected</div>
                  <div className="text-sm font-semibold text-red-400">{report.aiInfluence.rejectedProposals}</div>
                </div>
                <div className="p-2 bg-[#0B0E15] border border-[#1B2333]">
                  <div className="text-[10px] font-sans text-slate-500">Adapted</div>
                  <div className="text-sm font-semibold text-amber-400">{report.aiInfluence.adaptedFromRejection}</div>
                </div>
                <div className="p-2 bg-[#0B0E15] border border-[#1B2333]">
                  <div className="text-[10px] font-sans text-slate-500">Hallucinations</div>
                  <div className="text-sm font-semibold text-red-300">{report.aiInfluence.hallucinationRejections}</div>
                </div>
              </div>
            </div>
          )}

          {/* Objective & Conditions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-3.5 bg-[#10141E] border border-[#1E2534] space-y-2">
              <h3 className="font-semibold text-slate-200">Mission Objective & Initial State</h3>
              <p className="text-slate-300 leading-relaxed">{report.objective}</p>
              <ul className="space-y-1 text-slate-400 list-disc pl-4">
                {report.initialConditions.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
            </div>

            <div className="p-3.5 bg-[#10141E] border border-[#1E2534] space-y-2">
              <h3 className="font-semibold text-slate-200">Final State & Governance</h3>
              <ul className="space-y-1 text-slate-300 list-disc pl-4">
                {report.finalConditions.map((c, idx) => (
                  <li key={idx}>{c}</li>
                ))}
              </ul>
              <div className="pt-2 border-t border-[#1D2434] flex flex-wrap gap-4 font-mono text-[11px]">
                <span className={report.killSwitchActivated ? 'text-red-400' : 'text-emerald-400'}>
                  Kill Switch: {report.killSwitchActivated ? 'ACTIVATED' : 'STANDBY'}
                </span>
                <span className={report.auditChainValid ? 'text-emerald-400' : 'text-red-400'}>
                  Audit Chain: {report.auditChainValid ? `VERIFIED (${report.auditRecordCount})` : 'BROKEN'}
                </span>
              </div>
            </div>
          </div>

          {/* Objectives Completed vs Incomplete */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-3.5 bg-[#10141E] border border-[#1E2534] space-y-2">
              <h3 className="font-semibold text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Verified Completed Objectives ({report.objectivesCompleted.length})
              </h3>
              {report.objectivesCompleted.length === 0 ? (
                <p className="text-slate-500">None verified prior to termination.</p>
              ) : (
                <div className="space-y-2">
                  {report.objectivesCompleted.map((o) => (
                    <div key={o.id} className="border-t border-[#1B2232] pt-1.5">
                      <div className="font-medium text-slate-100">{o.title}</div>
                      {o.evidence && <div className="text-[11px] text-slate-400">{o.evidence}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-3.5 bg-[#10141E] border border-[#1E2534] space-y-2">
              <h3 className="font-semibold text-amber-400 flex items-center gap-1.5">
                <XCircle className="w-3.5 h-3.5" />
                Incomplete / Deferred Objectives ({report.objectivesIncomplete.length})
              </h3>
              {report.objectivesIncomplete.length === 0 ? (
                <p className="text-emerald-400/90">All mission objectives verified complete.</p>
              ) : (
                <div className="space-y-2">
                  {report.objectivesIncomplete.map((o) => (
                    <div key={o.id} className="border-t border-[#1B2232] pt-1.5">
                      <div className="font-medium text-slate-100">{o.title}</div>
                      <div className="text-[11px] text-slate-400">
                        Status: {o.status.toUpperCase()} — {o.reason}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Resource Consumption & Failures/Recoveries */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-3.5 bg-[#10141E] border border-[#1E2534] space-y-2">
              <h3 className="font-semibold text-slate-200">Resource Consumption</h3>
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead className="text-slate-500 border-b border-[#1D2434]">
                  <tr>
                    <th className="py-1 font-normal">Resource</th>
                    <th className="py-1 text-right font-normal">Initial</th>
                    <th className="py-1 text-right font-normal">Used</th>
                    <th className="py-1 text-right font-normal">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#171D2A] text-slate-300">
                  {Object.entries(report.resourcesConsumed).map(([name, val]) => (
                    <tr key={name}>
                      <td className="py-1.5 capitalize font-sans">{name.replace(/([A-Z])/g, ' $1')}</td>
                      <td className="py-1.5 text-right">{val.initial}</td>
                      <td className="py-1.5 text-right text-amber-300">{val.consumed}</td>
                      <td className="py-1.5 text-right text-cyan-300">{val.remaining}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-3.5 bg-[#10141E] border border-[#1E2534] space-y-2">
              <h3 className="font-semibold text-slate-200">
                Failures ({report.failures.length}) & Recoveries ({report.recoveryEvents.length})
              </h3>
              {report.recoveryEvents.length === 0 && report.failures.length === 0 ? (
                <p className="text-slate-500">Zero execution failures recorded.</p>
              ) : (
                <div className="space-y-2">
                  {report.recoveryEvents.map((r) => (
                    <div key={r.id} className="border-t border-[#1B2232] pt-1.5">
                      <div className="flex justify-between font-mono text-[11px]">
                        <span className="text-slate-100">
                          Recovery #{String(r.sequenceNumber).padStart(2, '0')}
                          {r.failureClass ? ` · ${r.failureClass.toUpperCase()}` : ''}
                        </span>
                        <span className="text-emerald-400">{r.status.toUpperCase()}</span>
                      </div>
                      <div className="text-[11px] text-slate-400">{r.cause}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Lessons Learned */}
          <div className="p-3.5 bg-[#10141E] border border-[#1E2534] space-y-2">
            <h3 className="font-semibold text-slate-200 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
              Operational Takeaways & Responsible Autonomy Audit
            </h3>
            <ul className="space-y-1 text-slate-300 list-disc pl-4">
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
