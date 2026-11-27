import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Cpu,
  Download,
  FileText,
  History,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { WorldState } from '../shared/types';

interface OperationsPanelProps {
  state: WorldState;
  onSelectIncident: (id: string) => void;
  onSelectUnit: (id: string) => void;
  onResolveApproval: (approvalId: string, approved: boolean) => void;
  onExportAudit: () => void;
  onExportReadableAudit: () => void;
}

type PanelTab = 'plan' | 'threats' | 'score' | 'audit';

export const OperationsPanel: React.FC<OperationsPanelProps> = ({
  state,
  onSelectIncident,
  onSelectUnit,
  onResolveApproval,
  onExportAudit,
  onExportReadableAudit,
}) => {
  const [tab, setTab] = useState<PanelTab>('plan');
  const [replayIndex, setReplayIndex] = useState<number>(-1);

  const pendingApprovals = state.pendingApprovals.filter((p) => p.status === 'pending');
  const activeIncidents = Object.values(state.incidents).sort(
    (a, b) => b.priorityScore - a.priorityScore
  );
  const disruptedRoutes = Object.values(state.routes).filter((r) => r.status !== 'clear');
  const activeSnapshot =
    replayIndex >= 0 && state.replaySnapshots[replayIndex]
      ? state.replaySnapshots[replayIndex]
      : null;

  return (
    <aside className="w-[404px] shrink-0 bg-[#0D1017] border-l border-[#1E2534] flex flex-col min-h-0">
      {/* Segmented Tab Bar */}
      <div className="grid grid-cols-4 bg-[#0B0E15] border-b border-[#1E2534] shrink-0">
        {(
          [
            { id: 'plan', label: 'Plan & AI' },
            {
              id: 'threats',
              label: `Recovery${state.recoveryEvents.length > 0 ? ` (${state.recoveryEvents.length})` : ''}`,
            },
            { id: 'score', label: 'Scoreboard' },
            { id: 'audit', label: 'Audit' },
          ] as Array<{ id: PanelTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              tab === t.id
                ? 'border-cyan-400 text-white bg-[#121722]'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Pending Human Approval Queue (Always visible at top when triggered) */}
      {pendingApprovals.length > 0 && (
        <div className="p-3 bg-[#1E170B] border-b border-amber-500/50 space-y-2 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5" />
            Commander Authorization Required ({pendingApprovals.length})
          </div>
          {pendingApprovals.map((req) => (
            <div key={req.id} className="space-y-1.5 text-xs">
              <p className="text-amber-100 leading-snug">{req.riskReason}</p>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => onResolveApproval(req.id, true)}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Approve Dispatch
                </button>
                <button
                  onClick={() => onResolveApproval(req.id, false)}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-red-600/80 hover:bg-red-500 text-white cursor-pointer"
                >
                  Deny & Replan
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#1A2130]">
        {tab === 'plan' && (
          <>
            {/* Live Autonomy & Hybrid AI Telemetry Strip */}
            <section className="p-3.5 space-y-2 bg-[#0B0E15]">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                  Live Autonomy Pipeline
                </span>
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                  CYCLE #{state.agentCycle} · PLAN v{state.currentPlan.version}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5 font-mono text-[10px] tabular-nums">
                <div className="p-1.5 bg-[#10141F] border border-[#1E2534]">
                  <div className="text-slate-500">AI VALID</div>
                  <div className="text-xs font-semibold text-emerald-400">
                    {state.aiInfluence.validatedProposals}
                  </div>
                </div>
                <div className="p-1.5 bg-[#10141F] border border-[#1E2534]">
                  <div className="text-slate-500">ALTERED</div>
                  <div className="text-xs font-semibold text-cyan-400">
                    {state.aiInfluence.alteredExecutionCount}
                  </div>
                </div>
                <div className="p-1.5 bg-[#10141F] border border-[#1E2534]">
                  <div className="text-slate-500">REJECTED</div>
                  <div className="text-xs font-semibold text-red-400">
                    {state.aiInfluence.rejectedProposals}
                  </div>
                </div>
                <div className="p-1.5 bg-[#10141F] border border-[#1E2534]">
                  <div className="text-slate-500">ADAPTED</div>
                  <div className="text-xs font-semibold text-amber-400">
                    {state.aiInfluence.adaptedFromRejection}
                  </div>
                </div>
              </div>
            </section>

            {/* Current Plan Summary & Queue */}
            <section className="p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">
                  Active Plan v{state.currentPlan.version}
                </h2>
                <span
                  className={`text-[10px] font-mono font-semibold ${
                    state.currentPlan.source === 'hybrid_ai' ? 'text-cyan-400' : 'text-slate-400'
                  }`}
                >
                  {state.currentPlan.source === 'hybrid_ai'
                    ? 'GEMINI AI + POLICY GATEWAY'
                    : 'DETERMINISTIC ENGINE'}
                </span>
              </div>
              {state.currentPlan.strategicObjective && (
                <div className="text-[11px] text-cyan-200 font-medium">
                  Objective: {state.currentPlan.strategicObjective}
                </div>
              )}
              <p className="text-xs text-slate-300 leading-relaxed">
                {state.currentPlan.summary}
              </p>

              {state.currentPlan.actions.length === 0 ? (
                <div className="text-xs text-slate-500 py-2 font-mono">
                  {state.running
                    ? 'Active units executing in field — monitoring telemetry.'
                    : 'Start mission to synthesize dependency-aware action plan.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {state.currentPlan.actions.map((act) => (
                    <div
                      key={act.id}
                      onClick={() => onSelectUnit(act.unitId)}
                      className="p-2.5 bg-[#111622] border border-[#20293B] hover:border-cyan-500/50 transition-colors cursor-pointer space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-white truncate">
                          {act.targetLabel}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px] tabular-nums">
                          <span
                            className={
                              act.origin === 'gemini_ai'
                                ? 'text-cyan-300 font-semibold'
                                : act.origin === 'policy_adapted'
                                  ? 'text-amber-300 font-semibold'
                                  : 'text-slate-500'
                            }
                          >
                            {act.origin === 'gemini_ai'
                              ? 'AI'
                              : act.origin === 'policy_adapted'
                                ? 'ADAPTED'
                                : 'DET'}
                          </span>
                          <span className="text-slate-600">·</span>
                          <span className="text-cyan-400">PRI {act.priority}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                        <span className="text-slate-200">{act.unitName}</span>
                        <span>·</span>
                        <span>ETA {act.estimatedDuration * 2}m</span>
                        <span>·</span>
                        <span
                          className={
                            act.riskLevel === 'high' || act.riskLevel === 'critical'
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                          }
                        >
                          RISK {act.riskLevel.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-snug">
                        {act.reason}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Decision Impact Panel: AI Proposal -> Policy Validation -> Execution -> Verified Outcome */}
            <section className="p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">
                  Decision Impact Pipeline
                </h2>
                <span className="text-[10px] font-mono text-slate-500">
                  PROPOSAL → POLICY → VERIFY
                </span>
              </div>

              {state.decisionTraces.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Structured proposals, deterministic policy checks, adaptations, and verified outcomes appear here in real time.
                </p>
              ) : (
                <div className="space-y-2">
                  {state.decisionTraces.slice(0, 6).map((tr) => {
                    const policyColor =
                      tr.policyStatus === 'validated'
                        ? 'text-emerald-400'
                        : tr.policyStatus === 'adapted'
                          ? 'text-amber-400'
                          : 'text-red-400';
                    const verifyColor =
                      tr.verificationStatus === 'verified'
                        ? 'text-emerald-400'
                        : tr.verificationStatus === 'unverified'
                          ? 'text-amber-400'
                          : 'text-slate-400';
                    return (
                      <div
                        key={tr.id}
                        className="p-2.5 bg-[#10141F] border border-[#1E2636] space-y-1.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                          <span
                            className={
                              tr.source === 'gemini_ai'
                                ? 'text-cyan-300 font-semibold'
                                : 'text-slate-400 font-semibold'
                            }
                          >
                            {tr.source === 'gemini_ai' ? 'GEMINI AI PROPOSAL' : 'DETERMINISTIC PLAN'}
                          </span>
                          <span className="text-slate-500">{tr.simTime}</span>
                        </div>
                        <div className="text-xs font-medium text-slate-100">
                          {tr.proposalSummary}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                          <span className={`font-semibold ${policyColor}`}>
                            {tr.policyStatus.toUpperCase()}
                          </span>
                          <ArrowRight className="w-3 h-3 text-slate-600" />
                          <span className="text-slate-300">
                            EXEC: {tr.executionStatus.toUpperCase()}
                          </span>
                          <ArrowRight className="w-3 h-3 text-slate-600" />
                          <span className={verifyColor}>
                            VERIFY: {tr.verificationStatus.replace(/_/g, ' ').toUpperCase()}
                          </span>
                        </div>
                        {tr.policyReason && (
                          <div className="text-[11px] text-amber-300/90 leading-snug">
                            Policy: {tr.policyReason}
                          </div>
                        )}
                        {tr.adaptedActionSummary && (
                          <div className="text-[11px] text-cyan-300 leading-snug">
                            Adapted → {tr.adaptedActionSummary}
                          </div>
                        )}
                        {tr.differsFromDeterministic && tr.deterministicAlternative && (
                          <div className="text-[10px] font-mono text-slate-500">
                            Altered vs baseline ({tr.deterministicAlternative})
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Prioritized Objectives Queue */}
            <section className="p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">
                  Mission Objectives
                </h2>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {state.metrics.objectivesCompleted}/{activeIncidents.length} VERIFIED
                </span>
              </div>
              <div className="divide-y divide-[#171E2C] border border-[#1E2534] bg-[#0B0E15]">
                {activeIncidents.map((inc) => {
                  const statusTone =
                    inc.status === 'verified'
                      ? 'text-emerald-400'
                      : inc.status === 'in_progress'
                        ? 'text-cyan-400'
                        : inc.status === 'failed'
                          ? 'text-red-400'
                          : inc.status === 'deferred'
                            ? 'text-amber-400'
                            : 'text-slate-300';
                  return (
                    <button
                      key={inc.id}
                      onClick={() => onSelectIncident(inc.id)}
                      className="w-full px-2.5 py-2 text-left hover:bg-[#121826] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-100 truncate">
                          {inc.title}
                        </span>
                        <span className={`font-mono text-[10px] font-semibold shrink-0 ${statusTone}`}>
                          {inc.status === 'verified' ? '✓ VERIFIED' : inc.status.toUpperCase()}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[11px] font-mono text-slate-500 tabular-nums">
                        <span>{state.districts[inc.districtId]?.name}</span>
                        <span>·</span>
                        <span>SEV {inc.severity}</span>
                        <span>·</span>
                        <span>CIV {inc.civiliansProtected}/{inc.affectedCivilians}</span>
                        <span>·</span>
                        <span>PRI {inc.priorityScore}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Evidence-Grounded Decision Explanations */}
            <section className="p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">
                  Decision Explanations
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  EVIDENCE-GROUNDED
                </span>
              </div>

              {state.decisionExplanations.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Major priority changes, route abandonments, and operational trade-offs will be documented here as the agent operates.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {state.decisionExplanations.slice(0, 6).map((exp) => (
                    <div
                      key={exp.id}
                      className="p-2.5 bg-[#101520] border border-[#1E2636] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-cyan-300 font-semibold truncate">{exp.title}</span>
                        <span className="text-slate-500 shrink-0">
                          {exp.timestamp} ·{' '}
                          {exp.source === 'gemini_ai' ? 'GEMINI AI' : 'DET'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-200 leading-relaxed">
                        {exp.explanation}
                      </p>
                      {exp.selectedAction && (
                        <div className="text-[11px] font-mono text-slate-300">
                          Action: {exp.selectedAction}
                          {exp.resourceCostSummary ? ` · Cost: ${exp.resourceCostSummary}` : ''}
                        </div>
                      )}
                      {exp.evidence && (
                        <div className="text-[10px] font-mono text-slate-400">
                          Evidence: {exp.evidence}
                        </div>
                      )}
                      {exp.alternativeConsidered && (
                        <p className="text-[11px] text-amber-300/90 leading-snug">
                          Alternative / Trade-off: {exp.alternativeConsidered}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'threats' && (
          <>
            {/* Live Failure -> Diagnosis -> Replanning -> Recovery -> Verification Log */}
            <section className="p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">
                  Failure & Recovery Pipeline
                </h2>
                <span className="text-[11px] font-mono text-amber-400 tabular-nums">
                  {state.recoveryEvents.length} EVENT(S)
                </span>
              </div>

              {state.recoveryEvents.length === 0 ? (
                <div className="p-3 bg-[#10141E] border border-[#1E2534] text-xs text-slate-400">
                  No operational failures encountered yet. Inject a road collapse or run <span className="text-amber-300 font-medium">The Plan Collapses</span> or <span className="text-cyan-300 font-medium">Unknown Crisis</span> to observe live recovery.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {state.recoveryEvents.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3 bg-[#111622] border border-[#263147] space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="font-semibold text-white">
                          RECOVERY #{String(rec.sequenceNumber).padStart(2, '0')}
                        </span>
                        <span
                          className={
                            rec.status === 'recovered'
                              ? 'text-emerald-400 font-semibold'
                              : rec.status === 'unrecoverable'
                                ? 'text-red-400 font-semibold'
                                : 'text-amber-400 font-semibold'
                          }
                        >
                          {rec.status.toUpperCase()}
                          {rec.verificationStatus === 'verified' ? ' · VERIFIED' : ''}
                        </span>
                      </div>
                      {rec.failureClass && (
                        <div className="text-[10px] font-mono text-amber-300">
                          CLASS: {rec.failureClass.replace(/_/g, ' ').toUpperCase()}
                          {typeof rec.retryBudgetUsed === 'number'
                            ? ` · RETRY ${rec.retryBudgetUsed}/3`
                            : ''}
                        </div>
                      )}
                      <div className="text-xs text-red-300 leading-snug">
                        <span className="font-mono text-slate-400 mr-1">Failure:</span>
                        {rec.cause}
                      </div>
                      {rec.diagnosis && (
                        <div className="text-[11px] text-slate-300 leading-snug">
                          <span className="font-mono text-slate-500 mr-1">Diagnosis:</span>
                          {rec.diagnosis}
                        </div>
                      )}
                      <ul className="space-y-1 pt-1 border-t border-[#1D2536] text-[11px] text-slate-300">
                        {rec.steps.map((step, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <RefreshCw className="w-3 h-3 text-cyan-400 shrink-0 mt-0.5" />
                            <span>{step}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Route Disruptions & Conflicting Intel */}
            <section className="p-3.5 space-y-2">
              <h2 className="text-xs font-semibold text-slate-200">
                Route Disruptions & Conflicting Intel
              </h2>
              {disruptedRoutes.length === 0 ? (
                <p className="text-xs text-slate-500">All 15 Vesper corridors currently clear.</p>
              ) : (
                <div className="space-y-1.5">
                  {disruptedRoutes.map((r) => (
                    <div
                      key={r.id}
                      className="p-2.5 bg-[#111520] border border-[#242D40] text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-slate-100 font-semibold">{r.label}</span>
                        <span
                          className={
                            r.status === 'blocked'
                              ? 'text-red-400'
                              : r.status === 'uncertain'
                                ? 'text-amber-400'
                                : 'text-sky-400'
                          }
                        >
                          {r.status.toUpperCase()}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {r.blockedReason ??
                          (r.conflictReports
                            ? r.conflictReports.join(' / ')
                            : 'Surface hazard reducing transit safety')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Critical Infrastructure Conditions */}
            <section className="p-3.5 space-y-2">
              <h2 className="text-xs font-semibold text-slate-200">
                Critical Infrastructure Watch
              </h2>
              <div className="space-y-1.5 text-xs font-mono tabular-nums">
                <div className="flex items-center justify-between p-2 bg-[#10141F] border border-[#1E2534]">
                  <span className="text-slate-300">North Hospital Backup</span>
                  <span
                    className={
                      (state.districts.north_hospital?.backupPowerPct ?? 0) <= 25
                        ? 'text-red-400 font-semibold'
                        : (state.districts.north_hospital?.backupPowerPct ?? 0) >= 85
                          ? 'text-emerald-400 font-semibold'
                          : 'text-amber-400'
                    }
                  >
                    {state.districts.north_hospital?.backupPowerPct ?? 0}%
                  </span>
                </div>
                <div className="flex items-center justify-between p-2 bg-[#10141F] border border-[#1E2534]">
                  <span className="text-slate-300">Riverside Flood Depth</span>
                  <span
                    className={
                      (state.districts.riverside?.floodLevel ?? 0) >= 75
                        ? 'text-red-400 font-semibold'
                        : 'text-sky-400'
                    }
                  >
                    {state.districts.riverside?.floodLevel ?? 0}%
                  </span>
                </div>
                <div className="flex items-center justify-between p-2 bg-[#10141F] border border-[#1E2534]">
                  <span className="text-slate-300">Comms Tower Relay</span>
                  <span
                    className={
                      (state.districts.comms_tower?.commsIntegrity ?? 0) <= 45
                        ? 'text-amber-400 font-semibold'
                        : (state.districts.comms_tower?.commsIntegrity ?? 0) >= 85
                          ? 'text-emerald-400 font-semibold'
                          : 'text-slate-300'
                    }
                  >
                    {state.districts.comms_tower?.commsIntegrity ?? 0}%
                  </span>
                </div>
              </div>
            </section>
          </>
        )}

        {tab === 'score' && (
          <>
            {/* Live Autonomy Scoreboard */}
            <section className="p-3.5 space-y-3">
              <div className="flex items-baseline justify-between">
                <div>
                  <h2 className="text-xs font-semibold text-slate-200">
                    Mission Effectiveness Score
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Computed strictly from verified simulation telemetry
                  </p>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <span className="text-2xl font-bold text-white">
                    {state.metrics.scoreBreakdown.totalScore}
                  </span>
                  <span className="text-xs text-slate-500">/100</span>
                </div>
              </div>

              {/* Transparent Breakdown */}
              <div className="space-y-2 pt-1">
                {[
                  { label: 'Civilian Protection', val: state.metrics.scoreBreakdown.civilianProtection, max: 30 },
                  { label: 'Objective Completion', val: state.metrics.scoreBreakdown.objectiveCompletion, max: 25 },
                  { label: 'Infrastructure Recovery', val: state.metrics.scoreBreakdown.infrastructureRecovery, max: 15 },
                  { label: 'Resource Efficiency', val: state.metrics.scoreBreakdown.resourceEfficiency, max: 10 },
                  { label: 'Operational Reliability', val: state.metrics.scoreBreakdown.operationalReliability, max: 10 },
                  { label: 'Disruption Recovery', val: state.metrics.scoreBreakdown.recoveryEffectiveness, max: 10 },
                ].map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">{item.label}</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {item.val}/{item.max}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-[#171D2A]">
                      <div
                        className="h-full bg-cyan-500 transition-all duration-300"
                        style={{ width: `${Math.round((item.val / item.max) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Operational KPI Matrix */}
            <section className="p-3.5 space-y-2">
              <h2 className="text-xs font-semibold text-slate-200">
                Live Mission Telemetry
              </h2>
              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-xs">
                {[
                  { label: 'Completed', val: `${state.metrics.objectivesCompleted}` },
                  { label: 'Remaining', val: `${state.metrics.objectivesRemaining}` },
                  { label: 'Civilians Safe', val: `${state.metrics.civiliansProtected}` },
                  { label: 'Civilians At Risk', val: `${state.metrics.civiliansAtRisk}` },
                  {
                    label: 'Infra Restored',
                    val: `${state.metrics.infrastructureRestored}/${state.metrics.infrastructureTotal}`,
                  },
                  { label: 'Resources Used', val: `${state.metrics.resourcesConsumedPct}%` },
                  { label: 'Autonomous Replans', val: `${state.metrics.replans}` },
                  { label: 'Recovery Events', val: `${state.metrics.recoveryActions}` },
                  { label: 'Invalid Rejected', val: `${state.metrics.invalidActionsRejected}` },
                  { label: 'Verification Rate', val: `${state.metrics.verificationRatePct}%` },
                  { label: 'Oscillations Guarded', val: `${state.planOscillationCount}` },
                  { label: 'Ticks Remaining', val: `${Math.max(0, state.maxTicks - state.tick)}` },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="p-2 bg-[#10141F] border border-[#1E2534] flex flex-col gap-0.5"
                  >
                    <span className="text-[10px] text-slate-500 font-sans">{k.label}</span>
                    <span className="text-sm font-semibold text-slate-100">{k.val}</span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {tab === 'audit' && (
          <>
            {/* Tamper-Evident Hash-Linked Audit Header */}
            <section className="p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-xs font-semibold text-slate-200">
                    Tamper-Evident Audit Trail
                  </h2>
                  <div className="flex items-center gap-1.5 text-[11px] font-mono mt-0.5">
                    {state.auditChainValid ? (
                      <span className="text-emerald-400 flex items-center gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        SHA-256 Chain Intact ({state.auditLog.length})
                      </span>
                    ) : (
                      <span className="text-red-400 flex items-center gap-1">
                        <XCircle className="w-3.5 h-3.5" />
                        Hash Chain Mismatch Detected
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={onExportAudit}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium bg-[#151C2B] border border-[#26334A] text-cyan-300 hover:bg-[#1C2538] cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    JSON
                  </button>
                  <button
                    onClick={onExportReadableAudit}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium bg-[#151C2B] border border-[#26334A] text-slate-200 hover:bg-[#1C2538] cursor-pointer"
                  >
                    <FileText className="w-3 h-3" />
                    Report
                  </button>
                </div>
              </div>

              {/* Compact Mission Replay Scrubber */}
              {state.replaySnapshots.length > 0 && (
                <div className="p-2.5 bg-[#10141F] border border-[#1E2534] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-300 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-cyan-400" />
                      Mission Replay Inspector
                    </span>
                    <span className="font-mono text-slate-400">
                      {activeSnapshot ? activeSnapshot.simTime : 'LIVE'}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={state.replaySnapshots.length - 1}
                    value={replayIndex}
                    onChange={(e) => setReplayIndex(Number(e.target.value))}
                    className="w-full accent-cyan-500 cursor-pointer"
                  />
                  {activeSnapshot && (
                    <div className="text-[11px] font-mono text-slate-300 space-y-0.5">
                      <div>
                        State: <span className="text-cyan-300">{activeSnapshot.agentState}</span> · Plan v{activeSnapshot.planVersion}
                      </div>
                      <div className="text-slate-400 font-sans">{activeSnapshot.summary}</div>
                    </div>
                  )}
                </div>
              )}

              {/* Audit Entries */}
              <div className="space-y-1.5">
                {[...state.auditLog].reverse().slice(0, 35).map((rec) => (
                  <div
                    key={rec.eventId}
                    className="p-2 bg-[#10141E] border border-[#1D2434] text-[11px] space-y-1"
                  >
                    <div className="flex items-center justify-between font-mono">
                      <span className="text-slate-200 font-semibold">
                        {rec.eventId} · {rec.eventType}
                      </span>
                      <span
                        className={
                          rec.result === 'success'
                            ? 'text-emerald-400'
                            : rec.result === 'failed' || rec.result === 'rejected'
                              ? 'text-red-400'
                              : rec.result === 'blocked'
                                ? 'text-amber-400'
                                : 'text-slate-400'
                        }
                      >
                        {rec.result.toUpperCase()}
                      </span>
                    </div>
                    <div className="text-slate-300">{rec.observation}</div>
                    <div className="flex items-center justify-between font-mono text-[10px] text-slate-500">
                      <span>{rec.assignedUnit} → {rec.target}</span>
                      <span>#{rec.hash.slice(0, 10)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </aside>
  );
};
