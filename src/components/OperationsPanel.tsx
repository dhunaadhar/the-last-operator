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
    <aside className="w-[396px] shrink-0 bg-[#0C1018] border-l border-white/[0.08] flex flex-col min-h-0">
      {/* Sleek Tab Bar */}
      <div className="grid grid-cols-4 bg-[#0A0E16] border-b border-white/[0.08] shrink-0">
        {(
          [
            { id: 'plan', label: 'Plan & AI' },
            {
              id: 'threats',
              label:
                state.recoveryEvents.length > 0
                  ? `Recovery (${state.recoveryEvents.length})`
                  : 'Recovery',
            },
            { id: 'score', label: 'Scoreboard' },
            { id: 'audit', label: 'Audit' },
          ] as Array<{ id: PanelTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              tab === t.id
                ? 'border-cyan-400 text-white bg-white/[0.03]'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Pending Human Approval Queue */}
      {pendingApprovals.length > 0 && (
        <div className="p-3.5 bg-amber-950/35 border-b border-amber-500/35 space-y-2.5 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Commander Authorization Required ({pendingApprovals.length})
          </div>
          {pendingApprovals.map((req) => (
            <div key={req.id} className="space-y-2 text-xs">
              <p className="text-amber-100 leading-snug">{req.riskReason}</p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onResolveApproval(req.id, true)}
                  className="px-3 py-1.5 rounded-md text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Approve Dispatch
                </button>
                <button
                  type="button"
                  onClick={() => onResolveApproval(req.id, false)}
                  className="px-3 py-1.5 rounded-md text-[11px] font-semibold bg-red-600/85 hover:bg-red-500 text-white cursor-pointer"
                >
                  Deny & Replan
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.07]">
        {tab === 'plan' && (
          <>
            {/* Live Autonomy & Hybrid AI Telemetry Summary */}
            <section className="p-4 space-y-2.5 bg-[#0A0E16]/60">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                  Autonomy Pipeline
                </span>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  Cycle {state.agentCycle} · Plan v{state.currentPlan.version}
                </span>
              </div>
              <div className="grid grid-cols-4 divide-x divide-white/[0.07] rounded-lg bg-[#101623] border border-white/[0.07] font-mono tabular-nums">
                <div className="px-2.5 py-2">
                  <div className="text-[10px] font-sans text-slate-400">Validated</div>
                  <div className="text-sm font-semibold text-emerald-400 mt-0.5">
                    {state.aiInfluence.validatedProposals}
                  </div>
                </div>
                <div className="px-2.5 py-2">
                  <div className="text-[10px] font-sans text-slate-400">Altered</div>
                  <div className="text-sm font-semibold text-cyan-400 mt-0.5">
                    {state.aiInfluence.alteredExecutionCount}
                  </div>
                </div>
                <div className="px-2.5 py-2">
                  <div className="text-[10px] font-sans text-slate-400">Rejected</div>
                  <div className="text-sm font-semibold text-red-400 mt-0.5">
                    {state.aiInfluence.rejectedProposals}
                  </div>
                </div>
                <div className="px-2.5 py-2">
                  <div className="text-[10px] font-sans text-slate-400">Adapted</div>
                  <div className="text-sm font-semibold text-amber-300 mt-0.5">
                    {state.aiInfluence.adaptedFromRejection}
                  </div>
                </div>
              </div>
            </section>

            {/* Current Plan Summary & Queue */}
            <section className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">
                  Active Plan v{state.currentPlan.version}
                </h2>
                <span
                  className={`text-[11px] font-mono ${
                    state.currentPlan.source === 'hybrid_ai'
                      ? 'text-cyan-400 font-medium'
                      : 'text-slate-400'
                  }`}
                >
                  {state.currentPlan.source === 'hybrid_ai'
                    ? 'Hybrid AI + Policy'
                    : 'Deterministic Engine'}
                </span>
              </div>
              {state.currentPlan.strategicObjective && (
                <div className="text-xs text-cyan-200 font-medium">
                  Objective: {state.currentPlan.strategicObjective}
                </div>
              )}
              <p className="text-xs text-slate-300 leading-relaxed">
                {state.currentPlan.summary}
              </p>

              {state.currentPlan.actions.length === 0 ? (
                <div className="text-xs text-slate-500 py-1.5">
                  {state.running
                    ? 'Active units executing in field — monitoring live telemetry.'
                    : 'Start mission to synthesize a dependency-aware action plan.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {state.currentPlan.actions.map((act) => (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => onSelectUnit(act.unitId)}
                      className="w-full p-3 rounded-lg text-left bg-[#101623] border border-white/[0.07] hover:border-cyan-400/40 hover:bg-[#141C2C] transition-colors cursor-pointer space-y-1"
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
                                  : 'text-slate-400'
                            }
                          >
                            {act.origin === 'gemini_ai'
                              ? 'AI'
                              : act.origin === 'policy_adapted'
                                ? 'Adapted'
                                : 'Det'}
                          </span>
                          <span className="text-slate-600" aria-hidden="true">·</span>
                          <span className="text-cyan-400">P{act.priority}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                        <span className="text-slate-200">{act.unitName}</span>
                        <span aria-hidden="true">·</span>
                        <span>ETA {act.estimatedDuration * 2}m</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            act.riskLevel === 'high' || act.riskLevel === 'critical'
                              ? 'text-amber-300'
                              : 'text-emerald-400'
                          }
                        >
                          Risk: {act.riskLevel}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 leading-snug">{act.reason}</p>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Decision Impact Pipeline */}
            <section className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">Decision Impact Pipeline</h2>
                <span className="text-[11px] font-mono text-slate-500">
                  Proposal → Policy → Verify
                </span>
              </div>

              {state.decisionTraces.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Structured proposals, policy checks, adaptations, and verified outcomes appear here in real time.
                </p>
              ) : (
                <div className="space-y-2">
                  {state.decisionTraces.slice(0, 6).map((tr) => {
                    const policyColor =
                      tr.policyStatus === 'validated'
                        ? 'text-emerald-400'
                        : tr.policyStatus === 'adapted'
                          ? 'text-amber-300'
                          : 'text-red-400';
                    const verifyColor =
                      tr.verificationStatus === 'verified'
                        ? 'text-emerald-400'
                        : tr.verificationStatus === 'unverified'
                          ? 'text-amber-300'
                          : 'text-slate-400';
                    return (
                      <div
                        key={tr.id}
                        className="p-3 rounded-lg bg-[#101623] border border-white/[0.07] space-y-1.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                          <span
                            className={
                              tr.source === 'gemini_ai'
                                ? 'text-cyan-300 font-semibold'
                                : 'text-slate-400 font-medium'
                            }
                          >
                            {tr.source === 'gemini_ai' ? 'Gemini AI Proposal' : 'Deterministic Plan'}
                          </span>
                          <span className="text-slate-500 tabular-nums">{tr.simTime}</span>
                        </div>
                        <div className="text-xs font-medium text-slate-100">
                          {tr.proposalSummary}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                          <span className={`font-semibold capitalize ${policyColor}`}>
                            {tr.policyStatus}
                          </span>
                          <ArrowRight className="w-3 h-3 text-slate-600" />
                          <span className="text-slate-300 capitalize">{tr.executionStatus}</span>
                          <ArrowRight className="w-3 h-3 text-slate-600" />
                          <span className={`capitalize ${verifyColor}`}>
                            {tr.verificationStatus.replace(/_/g, ' ')}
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
            <section className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">Mission Objectives</h2>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {state.metrics.objectivesCompleted}/{activeIncidents.length} verified
                </span>
              </div>
              <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#0B101A] overflow-hidden">
                {activeIncidents.map((inc) => {
                  const statusTone =
                    inc.status === 'verified'
                      ? 'text-emerald-400'
                      : inc.status === 'in_progress'
                        ? 'text-cyan-400'
                        : inc.status === 'failed'
                          ? 'text-red-400'
                          : inc.status === 'deferred'
                            ? 'text-amber-300'
                            : 'text-slate-300';
                  return (
                    <button
                      key={inc.id}
                      type="button"
                      onClick={() => onSelectIncident(inc.id)}
                      className="w-full px-3 py-2.5 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-slate-100 truncate">{inc.title}</span>
                        <span
                          className={`font-mono text-[10px] font-semibold shrink-0 capitalize ${statusTone}`}
                        >
                          {inc.status === 'verified' ? '✓ Verified' : inc.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 text-[11px] font-mono text-slate-500 tabular-nums">
                        <span>{state.districts[inc.districtId]?.name}</span>
                        <span aria-hidden="true">·</span>
                        <span>Sev {inc.severity}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Civ {inc.civiliansProtected}/{inc.affectedCivilians}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>P{inc.priorityScore}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Evidence-Grounded 7-Field Decision Explanations */}
            <section className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">Decision Explanations</h2>
                <span className="text-[11px] font-mono text-slate-500">Traceable</span>
              </div>

              {state.decisionExplanations.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Major priority changes, route abandonments, and operational trade-offs will be documented here as the agent operates.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {state.decisionExplanations.slice(0, 6).map((exp) => {
                    const sourceMeta =
                      exp.source === 'gemini_ai'
                        ? { label: 'Gemini AI', cls: 'text-cyan-300' }
                        : exp.source === 'ai_adapted'
                          ? { label: 'AI-Adapted', cls: 'text-amber-300' }
                          : exp.source === 'deterministic_fallback'
                            ? { label: 'Det Fallback', cls: 'text-amber-300' }
                            : exp.source === 'recovery'
                              ? { label: 'Recovery', cls: 'text-emerald-400' }
                              : exp.source === 'commander'
                                ? { label: 'Commander', cls: 'text-purple-300' }
                                : { label: 'Deterministic', cls: 'text-slate-400' };

                    return (
                      <div
                        key={exp.id}
                        className="p-3 rounded-lg bg-[#101623] border border-white/[0.07] space-y-1.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white truncate">
                            {exp.title}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                            <span className={`font-semibold ${sourceMeta.cls}`}>
                              {sourceMeta.label}
                            </span>
                            <span className="text-slate-600" aria-hidden="true">·</span>
                            <span className="text-slate-500 tabular-nums">{exp.timestamp}</span>
                          </div>
                        </div>
                        {exp.evidence && (
                          <div className="text-[11px] font-mono text-slate-400 leading-snug">
                            <span className="text-slate-500">Situation:</span> {exp.evidence}
                          </div>
                        )}
                        <p className="text-xs text-slate-200 leading-relaxed">{exp.explanation}</p>
                        {exp.selectedAction && (
                          <div className="text-[11px] font-mono text-slate-300 leading-snug">
                            <span className="text-slate-500">Action:</span> {exp.selectedAction}
                            {exp.resourceCostSummary ? ` · ${exp.resourceCostSummary}` : ''}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-white/[0.06] font-mono text-[10px]">
                          {exp.policyOutcome && (
                            <span className="text-emerald-300/90">
                              Policy: {exp.policyOutcome}
                            </span>
                          )}
                          {exp.nextDecision && (
                            <span className="text-cyan-300/90">Next: {exp.nextDecision}</span>
                          )}
                        </div>
                        {exp.alternativeConsidered && (
                          <div className="text-[11px] text-amber-300/90 leading-snug">
                            <span className="font-mono text-slate-500">Trade-off:</span>{' '}
                            {exp.alternativeConsidered}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'threats' && (
          <>
            {/* Failure -> Diagnosis -> Replanning -> Recovery -> Verification */}
            <section className="p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-200">
                  Failure & Recovery Pipeline
                </h2>
                <span className="text-[11px] font-mono text-amber-300 tabular-nums">
                  {state.recoveryEvents.length} event(s)
                </span>
              </div>

              {state.recoveryEvents.length === 0 ? (
                <div className="p-3.5 rounded-lg bg-[#101623] border border-white/[0.07] text-xs text-slate-400 leading-relaxed">
                  No operational failures encountered yet. Inject a fault or run{' '}
                  <span className="text-amber-300 font-medium">The Plan Collapses</span> or{' '}
                  <span className="text-cyan-300 font-medium">Unknown Crisis</span> to observe live recovery.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {state.recoveryEvents.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-3.5 rounded-lg bg-[#101623] border border-white/[0.08] space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs font-mono">
                        <span className="font-semibold text-white">
                          Recovery #{String(rec.sequenceNumber).padStart(2, '0')}
                        </span>
                        <span
                          className={
                            rec.status === 'recovered'
                              ? 'text-emerald-400 font-semibold capitalize'
                              : rec.status === 'unrecoverable'
                                ? 'text-red-400 font-semibold capitalize'
                                : 'text-amber-300 font-semibold capitalize'
                          }
                        >
                          {rec.status}
                          {rec.verificationStatus === 'verified' ? ' · Verified' : ''}
                        </span>
                      </div>
                      {rec.failureClass && (
                        <div className="text-[11px] font-mono text-amber-300 capitalize">
                          {rec.failureClass.replace(/_/g, ' ')}
                          {typeof rec.retryBudgetUsed === 'number'
                            ? ` · Retry ${rec.retryBudgetUsed}/3`
                            : ''}
                        </div>
                      )}
                      <div className="text-xs text-red-300 leading-snug">
                        <span className="font-mono text-slate-500 mr-1">Failure:</span>
                        {rec.cause}
                      </div>
                      {rec.diagnosis && (
                        <div className="text-[11px] text-slate-300 leading-snug">
                          <span className="font-mono text-slate-500 mr-1">Diagnosis:</span>
                          {rec.diagnosis}
                        </div>
                      )}
                      <ul className="space-y-1.5 pt-2 border-t border-white/[0.06] text-[11px] text-slate-300">
                        {rec.steps.map((step, i) => (
                          <li key={i} className="flex items-start gap-2">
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
            <section className="p-4 space-y-2.5">
              <h2 className="text-xs font-semibold text-slate-200">
                Route Disruptions & Intel Conflicts
              </h2>
              {disruptedRoutes.length === 0 ? (
                <p className="text-xs text-slate-500">All 15 Vesper corridors currently clear.</p>
              ) : (
                <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#0B101A] overflow-hidden">
                  {disruptedRoutes.map((r) => (
                    <div key={r.id} className="p-3 text-xs space-y-1">
                      <div className="flex items-center justify-between font-mono">
                        <span className="text-slate-100 font-semibold">{r.label}</span>
                        <span
                          className={`capitalize font-medium ${
                            r.status === 'blocked'
                              ? 'text-red-400'
                              : r.status === 'uncertain'
                                ? 'text-amber-300'
                                : 'text-sky-400'
                          }`}
                        >
                          {r.status}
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

            {/* Critical Infrastructure Watch */}
            <section className="p-4 space-y-2.5">
              <h2 className="text-xs font-semibold text-slate-200">Critical Infrastructure Watch</h2>
              <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#0B101A] text-xs font-mono tabular-nums overflow-hidden">
                <div className="flex items-center justify-between px-3 py-2.5">
                  <span className="font-sans text-slate-300">North Hospital Backup</span>
                  <span
                    className={
                      (state.districts.north_hospital?.backupPowerPct ?? 0) <= 25
                        ? 'text-red-400 font-semibold'
                        : (state.districts.north_hospital?.backupPowerPct ?? 0) >= 85
                          ? 'text-emerald-400 font-semibold'
                          : 'text-amber-300'
                    }
                  >
                    {state.districts.north_hospital?.backupPowerPct ?? 0}%
                  </span>
                </div>
                <div className="flex items-center justify-between px-3 py-2.5">
                  <span className="font-sans text-slate-300">Riverside Flood Depth</span>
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
                <div className="flex items-center justify-between px-3 py-2.5">
                  <span className="font-sans text-slate-300">Comms Tower Relay</span>
                  <span
                    className={
                      (state.districts.comms_tower?.commsIntegrity ?? 0) <= 45
                        ? 'text-amber-300 font-semibold'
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
            {/* Live Effectiveness Scoreboard */}
            <section className="p-4 space-y-3.5">
              <div className="flex items-baseline justify-between">
                <div>
                  <h2 className="text-xs font-semibold text-slate-200">
                    Mission Effectiveness Score
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Computed from verified telemetry
                  </p>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <span className="text-3xl font-bold text-white">
                    {state.metrics.scoreBreakdown.totalScore}
                  </span>
                  <span className="text-xs text-slate-500">/100</span>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                {[
                  {
                    label: 'Civilian Protection',
                    val: state.metrics.scoreBreakdown.civilianProtection,
                    max: 30,
                  },
                  {
                    label: 'Objective Completion',
                    val: state.metrics.scoreBreakdown.objectiveCompletion,
                    max: 25,
                  },
                  {
                    label: 'Infrastructure Recovery',
                    val: state.metrics.scoreBreakdown.infrastructureRecovery,
                    max: 15,
                  },
                  {
                    label: 'Resource Efficiency',
                    val: state.metrics.scoreBreakdown.resourceEfficiency,
                    max: 10,
                  },
                  {
                    label: 'Operational Reliability',
                    val: state.metrics.scoreBreakdown.operationalReliability,
                    max: 10,
                  },
                  {
                    label: 'Disruption Recovery',
                    val: state.metrics.scoreBreakdown.recoveryEffectiveness,
                    max: 10,
                  },
                ].map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-400">{item.label}</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {item.val}/{item.max}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[#151C2B] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-cyan-400 transition-all duration-300"
                        style={{ width: `${Math.round((item.val / item.max) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Clean Structured Telemetry Ledger */}
            <section className="p-4 space-y-2.5">
              <h2 className="text-xs font-semibold text-slate-200">Live Mission Telemetry</h2>
              <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#0B101A] text-xs overflow-hidden">
                {[
                  { label: 'Objectives Completed', val: `${state.metrics.objectivesCompleted}` },
                  { label: 'Objectives Remaining', val: `${state.metrics.objectivesRemaining}` },
                  { label: 'Civilians Safe', val: `${state.metrics.civiliansProtected}` },
                  { label: 'Civilians At Risk', val: `${state.metrics.civiliansAtRisk}` },
                  {
                    label: 'Infrastructure Restored',
                    val: `${state.metrics.infrastructureRestored}/${state.metrics.infrastructureTotal}`,
                  },
                  { label: 'Resources Consumed', val: `${state.metrics.resourcesConsumedPct}%` },
                  { label: 'Autonomous Replans', val: `${state.metrics.replans}` },
                  { label: 'Recovery Events', val: `${state.metrics.recoveryActions}` },
                  { label: 'Invalid Actions Blocked', val: `${state.metrics.invalidActionsRejected}` },
                  { label: 'Verification Rate', val: `${state.metrics.verificationRatePct}%` },
                  { label: 'Oscillations Guarded', val: `${state.planOscillationCount}` },
                  { label: 'Ticks Remaining', val: `${Math.max(0, state.maxTicks - state.tick)}` },
                ].map((k) => (
                  <div
                    key={k.label}
                    className="px-3 py-2 flex items-center justify-between hover:bg-white/[0.02]"
                  >
                    <span className="text-slate-400">{k.label}</span>
                    <span className="font-mono font-semibold text-slate-100 tabular-nums">
                      {k.val}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {tab === 'audit' && (
          <section className="p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold text-slate-200">Tamper-Evident Audit Trail</h2>
                <div className="flex items-center gap-1.5 text-[11px] font-mono mt-1">
                  {state.auditChainValid ? (
                    <span className="text-emerald-400 flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      SHA-256 Intact ({state.auditLog.length})
                    </span>
                  ) : (
                    <span className="text-red-400 flex items-center gap-1">
                      <XCircle className="w-3.5 h-3.5" />
                      Hash Chain Mismatch
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onExportAudit}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#141B29] border border-white/[0.09] text-cyan-300 hover:bg-[#1B2538] cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  JSON
                </button>
                <button
                  type="button"
                  onClick={onExportReadableAudit}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#141B29] border border-white/[0.09] text-slate-200 hover:bg-[#1B2538] cursor-pointer"
                >
                  <FileText className="w-3 h-3" />
                  Report
                </button>
              </div>
            </div>

            {state.replaySnapshots.length > 0 && (
              <div className="p-3 rounded-lg bg-[#101623] border border-white/[0.07] space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-300 flex items-center gap-1.5">
                    <History className="w-3.5 h-3.5 text-cyan-400" />
                    Mission Replay Scrubber
                  </span>
                  <span className="font-mono text-slate-400 tabular-nums">
                    {activeSnapshot ? activeSnapshot.simTime : 'Live'}
                  </span>
                </div>
                <input
                  type="range"
                  min={-1}
                  max={state.replaySnapshots.length - 1}
                  value={replayIndex}
                  onChange={(e) => setReplayIndex(Number(e.target.value))}
                  className="w-full cursor-pointer"
                />
                {activeSnapshot && (
                  <div className="text-[11px] font-mono text-slate-300 space-y-0.5">
                    <div>
                      State: <span className="text-cyan-300">{activeSnapshot.agentState}</span> ·
                      Plan v{activeSnapshot.planVersion}
                    </div>
                    <div className="text-slate-400 font-sans">{activeSnapshot.summary}</div>
                  </div>
                )}
              </div>
            )}

            <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.07] bg-[#0B101A] overflow-hidden">
              {[...state.auditLog]
                .reverse()
                .slice(0, 35)
                .map((rec) => (
                  <div key={rec.eventId} className="p-3 text-[11px] space-y-1">
                    <div className="flex items-center justify-between font-mono">
                      <span className="text-slate-200 font-semibold">
                        {rec.eventId} · {rec.eventType}
                      </span>
                      <span
                        className={`capitalize font-medium ${
                          rec.result === 'success'
                            ? 'text-emerald-400'
                            : rec.result === 'failed' || rec.result === 'rejected'
                              ? 'text-red-400'
                              : rec.result === 'blocked'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                        }`}
                      >
                        {rec.result}
                      </span>
                    </div>
                    <div className="text-slate-300 leading-snug">{rec.observation}</div>
                    <div className="flex items-center justify-between font-mono text-[10px] text-slate-500">
                      <span>
                        {rec.assignedUnit} → {rec.target}
                      </span>
                      <span>#{rec.hash.slice(0, 10)}</span>
                    </div>
                  </div>
                ))}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
};
