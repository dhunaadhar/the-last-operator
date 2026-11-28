import type {
  AIStrategicDecision,
  FailureClassification,
  PlanAction,
  RecoveryEvent,
  WorldState,
} from '../../shared/types';
import { appendAuditRecord } from '../audit/hashChain';
import {
  computeMetrics,
  generateMissionReport,
  stepSimulationEnvironment,
} from '../simulation/engine';
import { formatSimTime } from '../simulation/scenarios';
import { executeTool, pushActivity } from '../tools/gateway';
import { requestStrategicAssessment } from './aiAdvisor';
import {
  buildHybridPlan,
  computePlanSignature,
  evaluateIncidentPriorities,
  MAX_INCIDENT_RETRIES,
  selectToolForIncident,
} from './planner';
import { transitionAgentState } from './stateMachine';

export interface CycleOutcome {
  replanned: boolean;
  recovered: boolean;
  verifiedCount: number;
  dispatchedCount: number;
  aiAlteredPlan: boolean;
  oscillationDetected: boolean;
}

function classifyFailure(detail: string, unitStatus?: string): FailureClassification {
  const lower = detail.toLowerCase();
  if (unitStatus === 'disabled' || lower.includes('disabled') || lower.includes('fault')) {
    return 'unit_disabled';
  }
  if (lower.includes('conflicting') || lower.includes('uncertain') || lower.includes('unverified')) {
    return 'intel_conflict';
  }
  if (lower.includes('blocked') || lower.includes('collapse') || lower.includes('flood') || lower.includes('impassable')) {
    return 'route_collapse';
  }
  if (lower.includes('fuel') || lower.includes('battery') || lower.includes('supply') || lower.includes('resource')) {
    return 'resource_exhausted';
  }
  if (lower.includes('policy') || lower.includes('rejected')) return 'policy_rejected';
  if (lower.includes('dependency')) return 'dependency_blocked';
  if (lower.includes('oscillat')) return 'plan_oscillation';
  return 'route_collapse';
}

function formatResourceCostSummary(cost: PlanAction['resourceCost']): string {
  const parts: string[] = [];
  if (cost.fuel) parts.push(`${cost.fuel} fuel`);
  if (cost.battery) parts.push(`${cost.battery}% batt`);
  if (cost.medicalSupplies) parts.push(`${cost.medicalSupplies} med`);
  if (cost.engineeringCapacity) parts.push(`${cost.engineeringCapacity} eng`);
  if (cost.food) parts.push(`${cost.food} food`);
  return parts.length > 0 ? parts.join(', ') : 'Minimal reserve impact';
}

export async function runAgentCycle(
  state: WorldState,
  options: { allowAI?: boolean; bypassAICooldown?: boolean } = { allowAI: true }
): Promise<CycleOutcome> {
  const outcome: CycleOutcome = {
    replanned: false,
    recovered: false,
    verifiedCount: 0,
    dispatchedCount: 0,
    aiAlteredPlan: false,
    oscillationDetected: false,
  };

  // Absolute Kill Switch & Pause guard
  if (state.killSwitch.active || state.paused || !state.running) {
    return outcome;
  }

  state.agentCycle += 1;

  // 1. Advance simulation world by 1 tick
  const envDelta = stepSimulationEnvironment(state);

  // 2. OBSERVE phase
  transitionAgentState(state, 'OBSERVING');
  executeTool(state, 'get_world_state');

  // Detect failures or newly disrupted units requiring recovery
  const needsRecovery = envDelta.disruptedUnitIds.length > 0;
  const planInvalidated = Boolean(state.currentPlan.invalidationReason) || needsRecovery;
  const isInitialPlan = state.currentPlan.version === 0;

  // Track active recovery events if a unit failed or route collapsed
  let activeRecovery: RecoveryEvent | null = null;
  if (needsRecovery) {
    transitionAgentState(state, 'RECOVERING');
    const unitId = envDelta.disruptedUnitIds[0];
    const unit = state.units[unitId];
    const causeDetail =
      unit?.recentActions[0]?.detail ??
      'Active unit route invalidated by environmental disruption.';
    const relatedAction = state.currentPlan.actions.find((a) => a.unitId === unitId);
    const affectedInc = relatedAction?.incidentId
      ? state.incidents[relatedAction.incidentId]
      : undefined;
    const failureClass = classifyFailure(causeDetail, unit?.status);
    const seq = state.recoveryEvents.length + 1;

    activeRecovery = {
      id: `rec-${seq}-${state.tick}`,
      sequenceNumber: seq,
      tick: state.tick,
      timestamp: formatSimTime(state.tick),
      failureClass,
      cause: causeDetail,
      diagnosis:
        failureClass === 'unit_disabled'
          ? `${unit?.name ?? unitId} suffered mechanical fault; requires capable substitute unit.`
          : failureClass === 'intel_conflict'
            ? `Conflicting telemetry on corridor; aerial recon verification required before ground commit.`
            : `Corridor compromised or collapsed; invalidated link in routing graph and searching safe detour or clearance vector.`,
      originalAction: relatedAction?.targetLabel ?? 'Field Transit',
      affectedUnitId: unitId,
      affectedObjectiveId: affectedInc?.id,
      retryBudgetUsed: affectedInc?.retryCount ?? 1,
      steps: [
        `Failure classified as ${failureClass.replace(/_/g, ' ').toUpperCase()}.`,
        'Halted compromised unit safely and invalidated affected corridor in routing graph.',
      ],
      status: 'replanning',
      verificationStatus: 'pending',
    };
    state.recoveryEvents.unshift(activeRecovery);
    state.metrics.recoveryActions += 1;

    pushActivity(state, {
      category: 'recovery',
      severity: 'warning',
      code: `RECOVERY_EVENT_${String(seq).padStart(2, '0')}`,
      message: `Recovery initiated [${failureClass.replace(/_/g, ' ')}] for ${unit?.name ?? unitId}: evaluating alternative corridors and substitute units.`,
      relatedUnitId: unitId,
      relatedIncidentId: affectedInc?.id,
    });
  }

  // 3. VERIFY phase — check any incidents awaiting environmental verification
  const awaitingVerify = Object.values(state.incidents).filter(
    (i) => i.status === 'completed_unverified'
  );
  if (awaitingVerify.length > 0) {
    transitionAgentState(state, 'VERIFYING');
    for (const inc of awaitingVerify) {
      const vRes = executeTool(state, 'verify_objective', { incidentId: inc.id });
      if (vRes.ok) {
        outcome.verifiedCount += 1;
        for (const rec of state.recoveryEvents) {
          if (
            (rec.status === 'executing' || rec.status === 'recovered') &&
            rec.verificationStatus !== 'verified' &&
            (!rec.affectedObjectiveId || rec.affectedObjectiveId === inc.id)
          ) {
            rec.steps.push(`Objective verified complete via environmental telemetry: ${inc.title}.`);
            rec.status = 'recovered';
            rec.verificationStatus = 'verified';
            rec.resolvedAtTick = rec.resolvedAtTick ?? state.tick;
          }
        }
        for (const exp of state.decisionExplanations) {
          if (exp.relatedIncidentId === inc.id && exp.verificationStatus !== 'verified') {
            exp.verificationStatus = 'verified';
          }
        }
      }
    }
  }

  // Check mission completion or timeout termination
  const allIncidents = Object.values(state.incidents);
  const allVerified = allIncidents.length > 0 && allIncidents.every((i) => i.status === 'verified');
  if (allVerified) {
    transitionAgentState(state, 'MISSION_COMPLETE');
    state.running = false;
    state.missionReport = generateMissionReport(state);
    pushActivity(state, {
      category: 'verification',
      severity: 'success',
      code: 'MISSION_COMPLETE',
      message: `All ${allIncidents.length} mission objectives verified complete at ${formatSimTime(state.tick)}. Final effectiveness score: ${state.metrics.scoreBreakdown.totalScore}/100.`,
      result: 'COMPLETE',
    });
    appendAuditRecord(state.auditLog, {
      simTick: state.tick,
      agentCycle: state.agentCycle,
      eventType: 'MISSION_COMPLETE',
      observation: `Verified ${allIncidents.length}/${allIncidents.length} objectives.`,
      decision: 'Terminate mission with verified success',
      action: 'complete_mission',
      target: state.missionId,
      assignedUnit: 'ORCHESTRATOR',
      resourcesBefore: state.resources,
      resourcesAfter: state.resources,
      result: 'success',
      verification: 'All objective evidence verified',
      planVersion: state.currentPlan.version,
    });
    return outcome;
  }

  if (state.tick >= state.maxTicks) {
    const partialSuccess = state.metrics.objectivesCompleted >= Math.ceil(allIncidents.length / 2);
    transitionAgentState(state, partialSuccess ? 'MISSION_COMPLETE' : 'MISSION_FAILED');
    state.running = false;
    state.missionReport = generateMissionReport(state);
    pushActivity(state, {
      category: 'agent_decision',
      severity: partialSuccess ? 'warning' : 'critical',
      code: 'MISSION_TIME_EXPIRED',
      message: `Simulation window reached (${formatSimTime(state.tick)}). ${state.metrics.objectivesCompleted}/${allIncidents.length} objectives verified.`,
    });
    return outcome;
  }

  // 4. ASSESS phase
  transitionAgentState(state, 'ASSESSING');
  const prioritized = evaluateIncidentPriorities(state);

  const hasIdleUnits = Object.values(state.units).some((u) => u.status === 'idle');
  const hasUnassignedActive = prioritized.some(
    (i) =>
      (i.status === 'active' || i.status === 'deferred') &&
      (!i.cooldownUntilTick || state.tick >= i.cooldownUntilTick)
  );
  const hasConflictingRoute = Object.values(state.routes).some(
    (r) => r.status === 'uncertain' || r.intelConfidence === 'conflicting'
  );
  const needsPlanning =
    isInitialPlan ||
    planInvalidated ||
    (hasIdleUnits && (hasUnassignedActive || hasConflictingRoute));

  if (needsPlanning) {
    const isReplan = !isInitialPlan && planInvalidated;
    const previousObjective =
      state.currentPlan.strategicObjective ?? state.currentPlan.actions[0]?.targetLabel;
    transitionAgentState(state, isReplan ? 'REPLANNING' : 'PLANNING');

    // Strategic AI reasoning call on high-value operational inflection points
    let aiDecision: AIStrategicDecision | undefined;
    const hasRecentRejection = state.rejectionFeedback.some(
      (fb) => state.tick - fb.tick <= 2 && !fb.adapted
    );
    const shouldConsultAI =
      options.allowAI !== false &&
      (isInitialPlan ||
        isReplan ||
        envDelta.environmentalAlerts.length > 0 ||
        hasConflictingRoute ||
        hasRecentRejection);

    if (shouldConsultAI) {
      const triggerText =
        state.currentPlan.invalidationReason ??
        envDelta.environmentalAlerts[0] ??
        (hasRecentRejection
          ? `Policy gateway rejected recent proposal: ${state.rejectionFeedback[0]?.reason}`
          : isInitialPlan
            ? 'Initial mission assessment and dispatch strategy'
            : 'Conflicting intelligence assessment');

      const aiRes = await requestStrategicAssessment(state, triggerText, {
        recentAlerts: envDelta.environmentalAlerts,
        bypassCooldown: options.bypassAICooldown,
      });

      if (aiRes.ok && aiRes.decision) {
        aiDecision = aiRes.decision;
        if (aiRes.recoveredFromFallback) {
          pushActivity(state, {
            category: 'agent_decision',
            severity: 'success',
            code: 'AI_RECOVERED',
            message: 'Gemini AI strategic engine recovered from prior fallback and resumed hybrid planning.',
            result: 'RECOVERED',
          });
          appendAuditRecord(state.auditLog, {
            simTick: state.tick,
            agentCycle: state.agentCycle,
            eventType: 'AI_RECOVERED',
            observation: 'Gemini strategic provider returned valid grounded JSON after prior fallback.',
            decision: 'Resume hybrid AI strategic planning under deterministic policy gateway',
            action: 'ai_strategic_assessment',
            target: state.missionId,
            assignedUnit: 'AI_DECISION_ENGINE',
            resourcesBefore: state.resources,
            resourcesAfter: state.resources,
            result: 'success',
            verification: 'Hybrid AI mode restored cleanly',
            planVersion: state.currentPlan.version,
          });
        }
      } else if (aiRes.errorClass !== 'none' && aiRes.errorClass !== 'no_key') {
        pushActivity(state, {
          category: 'safety',
          severity: 'warning',
          code: 'AI_FALLBACK_ACTIVE',
          message: `Gemini AI unavailable (${aiRes.errorClass}): ${aiRes.fallbackReason ?? 'using deterministic planner'}. Mission continuity preserved safely.`,
          result: 'FALLBACK',
        });
        appendAuditRecord(state.auditLog, {
          simTick: state.tick,
          agentCycle: state.agentCycle,
          eventType: 'AI_FALLBACK_TRIGGERED',
          observation: `AI error class: ${aiRes.errorClass}`,
          decision: 'Switch seamlessly to deterministic planning engine without weakening guardrails',
          action: 'ai_strategic_assessment',
          target: state.missionId,
          assignedUnit: 'AI_DECISION_ENGINE',
          resourcesBefore: state.resources,
          resourcesAfter: state.resources,
          result: 'recorded',
          verification: 'Deterministic fallback verified',
          failureDetails: aiRes.fallbackReason,
          planVersion: state.currentPlan.version,
        });
      }
    }

    // Build HYBRID plan: fuses policy-validated AI strategic proposals with deterministic safety engine
    const hybrid = buildHybridPlan(state, aiDecision);
    outcome.aiAlteredPlan = hybrid.aiAlteredPlan;
    outcome.oscillationDetected = hybrid.oscillationDetected;

    if (hybrid.oscillationDetected && hybrid.actions.length > 0) {
      const leadIncId = hybrid.actions[0].incidentId;
      if (leadIncId && state.incidents[leadIncId]) {
        const oscInc = state.incidents[leadIncId];
        oscInc.cooldownUntilTick = state.tick + 3;
        oscInc.retryCount = Math.min(MAX_INCIDENT_RETRIES, oscInc.retryCount + 1);
      }
    }

    if (isReplan) {
      state.metrics.replans += 1;
      outcome.replanned = true;
      pushActivity(state, {
        category: 'agent_decision',
        severity: 'warning',
        code: 'AUTONOMOUS_REPLAN',
        message: `Plan v${state.currentPlan.version} invalidated (${state.currentPlan.invalidationReason ?? 'environment changed'}). Generated Plan v${state.currentPlan.version + 1} (${aiDecision ? 'Hybrid AI + Policy' : 'Deterministic'}): ${hybrid.summary}`,
      });
    }

    if (hybrid.traces.length > 0) {
      state.decisionTraces.unshift(...hybrid.traces);
      if (state.decisionTraces.length > 40) {
        state.decisionTraces.length = 40;
      }
    }

    const planSource = aiDecision ? 'hybrid_ai' : 'deterministic_engine';
    const planSignature = computePlanSignature(hybrid.actions);

    executeTool(state, isInitialPlan ? 'create_plan' : 'update_plan', {
      actions: hybrid.actions,
      summary: hybrid.summary,
      strategicObjective: hybrid.strategicObjective,
      planSignature,
      source: planSource,
      invalidationReason: undefined,
    });

    state.currentPlan.invalidationReason = undefined;

    if (isInitialPlan || isReplan || hybrid.actions.length > 0) {
      recordDecisionExplanation(
        state,
        hybrid.actions,
        hybrid.tradeoffNote,
        aiDecision,
        isReplan,
        previousObjective,
        hybrid.aiAlteredPlan,
        envDelta.environmentalAlerts,
        Boolean(activeRecovery),
        hybrid.traces
      );
    }

    // 5. ACT phase — dispatch planned actions through the Controlled Tool Gateway
    if (hybrid.actions.length > 0) {
      transitionAgentState(state, 'EXECUTING');
      for (const action of hybrid.actions) {
        if (state.killSwitch.active) break;

        const targetInc = action.incidentId ? state.incidents[action.incidentId] : undefined;
        const targetUnit = state.units[action.unitId];

        const execRes = executeTool(state, action.tool, {
          unitId: action.unitId,
          districtId: action.districtId,
          incidentId: action.incidentId,
          resourceCost: action.resourceCost,
          reason: action.reason,
          actionId: action.id,
          planAction: action,
          preferredRouteId: action.preferredRouteId,
          avoidRouteIds: action.avoidRouteIds,
          newTool:
            action.tool === 'reassign_unit' && targetInc && targetUnit
              ? selectToolForIncident(targetInc, targetUnit)
              : undefined,
        });

        const matchingTrace = state.decisionTraces.find(
          (t) =>
            t.tick === state.tick &&
            t.executionStatus === 'pending' &&
            (t.unitId === action.unitId || (t.incidentId && t.incidentId === action.incidentId))
        );

        if (execRes.ok) {
          action.status = 'executing';
          outcome.dispatchedCount += 1;
          if (matchingTrace) matchingTrace.executionStatus = 'executing';

          const pendingRec = activeRecovery ?? state.recoveryEvents.find((r) => r.status === 'replanning');
          if (pendingRec) {
            const pathLabels = action.routePath
              .map((id) => state.districts[id]?.code ?? id)
              .join(' → ');
            pendingRec.steps.push(`Identified policy-validated corridor via ${pathLabels}.`);
            pendingRec.steps.push(
              `${action.unitName} dispatched on recovery vector (${action.targetLabel}).`
            );
            pendingRec.status = 'recovered';
            pendingRec.resolvedAtTick = state.tick;
            pendingRec.affectedObjectiveId = pendingRec.affectedObjectiveId ?? action.incidentId;
            outcome.recovered = true;
            pushActivity(state, {
              category: 'recovery',
              severity: 'success',
              code: `RECOVERY_EVENT_${String(pendingRec.sequenceNumber).padStart(2, '0')}_RECOVERED`,
              message: `Recovery #${String(pendingRec.sequenceNumber).padStart(2, '0')} RECOVERED: ${action.unitName} redirected via ${action.routePath.map((id) => state.districts[id]?.name ?? id).join(' → ')}.`,
              relatedUnitId: action.unitId,
              relatedIncidentId: action.incidentId,
              result: 'RECOVERED',
            });
          }
        } else if (execRes.requiresApproval) {
          action.status = 'awaiting_approval';
          if (matchingTrace) {
            matchingTrace.policyStatus = 'awaiting_approval';
            matchingTrace.executionStatus = 'pending';
          }
        } else {
          action.status = 'failed';
          if (matchingTrace) {
            matchingTrace.executionStatus = 'failed';
            matchingTrace.policyReason = execRes.message;
          }
          state.rejectionFeedback.unshift({
            tick: state.tick,
            unitId: action.unitId,
            targetId: action.targetId,
            actionType: action.tool,
            reason: execRes.message,
            adapted: false,
          });
          if (state.rejectionFeedback.length > 20) state.rejectionFeedback.length = 20;
        }
      }
      state.stuckCounter = 0;
    }
  } else {
    transitionAgentState(state, 'EXECUTING');
  }

  // Universal stuck-agent / infeasibility detection when zero units are active and no actions can proceed
  const anyActiveUnit = Object.values(state.units).some(
    (u) => u.status === 'en_route' || u.status === 'operating'
  );
  if (
    state.running &&
    !anyActiveUnit &&
    outcome.dispatchedCount === 0 &&
    state.pendingApprovals.every((p) => p.status !== 'pending')
  ) {
    state.stuckCounter += 1;
    if (state.stuckCounter >= 5) {
      pushActivity(state, {
        category: 'safety',
        severity: 'warning',
        code: 'STUCK_AGENT_DETECTED',
        message: 'Remaining objectives are blocked by depleted resources, disabled units, retry budget limits, or impassable corridors. Holding safely without fabricating completion.',
      });
      for (const inc of prioritized) {
        if (inc.status === 'active' || inc.status === 'deferred') {
          inc.status = 'failed';
          inc.failureReason =
            inc.retryCount >= MAX_INCIDENT_RETRIES
              ? `Retry budget exhausted (${inc.retryCount}/${MAX_INCIDENT_RETRIES}) without safe feasible path.`
              : 'No capable unit, safe route, or required supplies available within safety constraints.';
        }
      }
      for (const rec of state.recoveryEvents) {
        if (rec.status === 'replanning' || rec.status === 'executing') {
          rec.status = 'unrecoverable';
          rec.verificationStatus = 'unverified';
          rec.steps.push('Mission halted safely after infeasibility confirmation.');
        }
      }
      transitionAgentState(state, 'MISSION_FAILED');
      state.running = false;
      state.missionReport = generateMissionReport(state);
    }
  } else if (anyActiveUnit || outcome.dispatchedCount > 0) {
    state.stuckCounter = 0;
  }

  computeMetrics(state);
  return outcome;
}

function recordDecisionExplanation(
  state: WorldState,
  actions: PlanAction[],
  tradeoffNote: string | undefined,
  aiDecision: AIStrategicDecision | undefined,
  isReplan: boolean,
  previousObjective: string | undefined,
  aiAlteredPlan: boolean,
  recentAlerts: string[],
  isRecoveryCycle: boolean,
  cycleTraces: WorldState['decisionTraces']
) {
  const lead = actions[0];
  let title = isReplan
    ? `Strategy Adapted — Plan v${state.currentPlan.version}`
    : `Operational Plan v${state.currentPlan.version}`;
  let explanation = '';

  const hadAdapted = cycleTraces.some((t) => t.policyStatus === 'adapted');
  const hadRejected = cycleTraces.some((t) => t.policyStatus === 'rejected');
  const isFallback = !aiDecision && state.aiStatus.mode === 'deterministic_fallback' && state.aiStatus.lastErrorClass !== 'none';

  const source: WorldState['decisionExplanations'][number]['source'] = isRecoveryCycle
    ? 'recovery'
    : aiDecision && hadAdapted
      ? 'ai_adapted'
      : aiDecision
        ? 'gemini_ai'
        : isFallback
          ? 'deterministic_fallback'
          : 'deterministic';

  const policyOutcome: WorldState['decisionExplanations'][number]['policyOutcome'] = hadAdapted
    ? 'adapted'
    : hadRejected && actions.length === 0
      ? 'rejected'
      : isFallback
        ? 'fallback'
        : 'validated';

  const nextDecision: WorldState['decisionExplanations'][number]['nextDecision'] = isReplan || isRecoveryCycle
    ? 'replan'
    : hadAdapted
      ? 'adapted'
      : actions.length === 0
        ? 'continue'
        : 'continue';

  if (aiDecision) {
    title = isReplan
      ? `Hybrid AI Replan (v${state.currentPlan.version})${aiAlteredPlan ? ' · AI-Directed' : ''}`
      : `Hybrid AI Strategy (v${state.currentPlan.version})${aiAlteredPlan ? ' · AI-Directed' : ''}`;
    explanation = `${aiDecision.situation_summary} Strategic objective: ${aiDecision.strategic_objective}`;
  } else if (lead) {
    const dist = state.districts[lead.districtId];
    if (lead.tool === 'inspect_with_recon') {
      explanation = `${lead.reason} Proceeding without verified route telemetry risks vehicle loss; ground units are held off unverified links until Echo reports back.`;
    } else if (lead.districtId === 'north_hospital' && (dist?.backupPowerPct ?? 100) <= 30) {
      explanation = `North Hospital was prioritized because backup power dropped to ${dist?.backupPowerPct}%, placing ICU patients at immediate risk. ${lead.unitName} was assigned via verified corridor (${lead.routePath.map((id) => state.districts[id]?.name ?? id).join(' → ')}).`;
    } else if (isReplan) {
      explanation = `Previous plan was invalidated by changing conditions. Rerouted ${lead.unitName} toward ${dist?.name ?? lead.districtId} via ${lead.routePath.map((id) => state.districts[id]?.name ?? id).join(' → ')} to preserve mission continuity.`;
    } else {
      explanation = `Selected ${lead.targetLabel} (priority ${lead.priority}/100) using ${lead.unitName}. Estimated duration ${lead.estimatedDuration * 2}m within fuel and supply reserve constraints.`;
    }
  } else {
    explanation = state.currentPlan.summary;
  }

  const evidenceParts: string[] = [];
  if (recentAlerts.length > 0) evidenceParts.push(recentAlerts[0]);
  if (lead?.incidentId && state.incidents[lead.incidentId]) {
    const inc = state.incidents[lead.incidentId];
    evidenceParts.push(`Severity ${inc.severity}/100 · ${inc.affectedCivilians} civilians · Priority ${inc.priorityScore}/100`);
  }
  if (lead?.routePath.length) {
    evidenceParts.push(`Route: ${lead.routePath.map((id) => state.districts[id]?.code ?? id).join(' → ')}`);
  }

  const firstTradeoff = aiDecision?.tradeoffs[0];
  const alternativeConsidered = firstTradeoff
    ? `${firstTradeoff.alternative} (${firstTradeoff.reason})`
    : tradeoffNote;

  state.decisionExplanations.unshift({
    id: `exp-${state.tick}-${state.currentPlan.version}`,
    tick: state.tick,
    timestamp: formatSimTime(state.tick),
    title,
    explanation,
    tradeoff: aiDecision?.fallback_plan?.[0] ?? tradeoffNote,
    source,
    policyOutcome,
    nextDecision,
    planVersion: state.currentPlan.version,
    relatedIncidentId: lead?.incidentId,
    relatedUnitId: lead?.unitId,
    currentObjective: aiDecision?.strategic_objective ?? lead?.targetLabel,
    previousObjective,
    evidence: evidenceParts.length > 0 ? evidenceParts.join(' | ') : undefined,
    selectedAction: lead ? `${lead.tool.replace(/_/g, ' ')} — ${lead.unitName} → ${lead.targetLabel}` : undefined,
    alternativeConsidered,
    resourceCostSummary: lead ? formatResourceCostSummary(lead.resourceCost) : undefined,
    riskLevel: lead?.riskLevel,
    expectedOutcome: lead?.expectedOutcome,
    verificationStatus: lead ? 'pending' : undefined,
  });

  if (state.decisionExplanations.length > 30) {
    state.decisionExplanations.length = 30;
  }
}
