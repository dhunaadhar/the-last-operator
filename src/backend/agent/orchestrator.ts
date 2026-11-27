import type {
  AIReasoningResponse,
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
import { buildDeterministicPlan, evaluateIncidentPriorities } from './planner';
import { transitionAgentState } from './stateMachine';

export interface CycleOutcome {
  replanned: boolean;
  recovered: boolean;
  verifiedCount: number;
  dispatchedCount: number;
}

export async function runAgentCycle(
  state: WorldState,
  options: { allowAI?: boolean } = { allowAI: true }
): Promise<CycleOutcome> {
  const outcome: CycleOutcome = {
    replanned: false,
    recovered: false,
    verifiedCount: 0,
    dispatchedCount: 0,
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
    const seq = state.recoveryEvents.length + 1;
    activeRecovery = {
      id: `rec-${seq}-${state.tick}`,
      sequenceNumber: seq,
      tick: state.tick,
      timestamp: formatSimTime(state.tick),
      cause: unit?.recentActions[0]?.detail ?? 'Active unit route invalidated by environmental disruption.',
      originalAction: state.currentPlan.actions.find((a) => a.unitId === unitId)?.targetLabel ?? 'Field Transit',
      affectedUnitId: unitId,
      steps: [
        'Detected transit failure and halted affected unit safely.',
        'Invalidated compromised route corridor in routing graph.',
      ],
      status: 'replanning',
    };
    state.recoveryEvents.unshift(activeRecovery);
    state.metrics.recoveryActions += 1;

    pushActivity(state, {
      category: 'recovery',
      severity: 'warning',
      code: `RECOVERY_EVENT_${String(seq).padStart(2, '0')}`,
      message: `Recovery initiated for ${unit?.name ?? unitId}: evaluating alternative corridors and unit allocations.`,
      relatedUnitId: unitId,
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
        // Mark any related recovery event as recovered!
        for (const rec of state.recoveryEvents) {
          if (rec.status === 'executing' && (!rec.affectedObjectiveId || rec.affectedObjectiveId === inc.id)) {
            rec.steps.push(`Objective verified complete: ${inc.title}.`);
            rec.status = 'recovered';
            rec.resolvedAtTick = state.tick;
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

  // Check if idle units exist or plan was invalidated -> PLAN / REPLAN
  const hasIdleUnits = Object.values(state.units).some((u) => u.status === 'idle');
  const hasUnassignedActive = prioritized.some((i) => i.status === 'active');
  const hasConflictingRoute = Object.values(state.routes).some(
    (r) => r.status === 'uncertain' || r.intelConfidence === 'conflicting'
  );
  const needsPlanning =
    isInitialPlan ||
    planInvalidated ||
    (hasIdleUnits && (hasUnassignedActive || hasConflictingRoute));

  if (needsPlanning) {
    const isReplan = !isInitialPlan && planInvalidated;
    transitionAgentState(state, isReplan ? 'REPLANNING' : 'PLANNING');

    // Strategic AI reasoning call ONLY on high-value inflection points
    // (initial plan, plan invalidation, major alert, conflicting intel)
    let aiReasoning: AIReasoningResponse | undefined;
    const shouldConsultAI =
      options.allowAI !== false &&
      (isInitialPlan || isReplan || envDelta.environmentalAlerts.length > 0 || hasConflictingRoute);

    if (shouldConsultAI) {
      const triggerText =
        state.currentPlan.invalidationReason ??
        envDelta.environmentalAlerts[0] ??
        (isInitialPlan ? 'Initial mission assessment and dispatch strategy' : 'Conflicting intelligence assessment');
      const aiRes = await requestStrategicAssessment(state, triggerText);
      if (aiRes.ok && aiRes.reasoning) {
        aiReasoning = aiRes.reasoning;
      }
    }

    // Build deterministic validated plan (safety & feasibility guaranteed)
    const deterministic = buildDeterministicPlan(state);

    if (isReplan) {
      state.metrics.replans += 1;
      outcome.replanned = true;
      pushActivity(state, {
        category: 'agent_decision',
        severity: 'warning',
        code: 'AUTONOMOUS_REPLAN',
        message: `Plan v${state.currentPlan.version} invalidated (${state.currentPlan.invalidationReason ?? 'environment changed'}). Generated Plan v${state.currentPlan.version + 1}: ${deterministic.summary}`,
      });
    }

    const planSummary = aiReasoning
      ? aiReasoning.situation_assessment
      : deterministic.summary;

    executeTool(state, isInitialPlan ? 'create_plan' : 'update_plan', {
      actions: deterministic.actions,
      summary: planSummary,
      source: aiReasoning ? 'hybrid_ai' : 'deterministic_engine',
      invalidationReason: undefined,
    });

    // Clear invalidation flag once replanned
    state.currentPlan.invalidationReason = undefined;

    // Record concise, evidence-grounded Decision Explanation
    if (isInitialPlan || isReplan || deterministic.actions.length > 0) {
      recordDecisionExplanation(
        state,
        deterministic.actions,
        deterministic.tradeoffNote,
        aiReasoning,
        isReplan
      );
    }

    // 5. ACT phase — dispatch planned actions through the Controlled Tool Gateway
    if (deterministic.actions.length > 0) {
      transitionAgentState(state, 'EXECUTING');
      for (const action of deterministic.actions) {
        if (state.killSwitch.active) break;

        const execRes = executeTool(state, action.tool, {
          unitId: action.unitId,
          districtId: action.districtId,
          incidentId: action.incidentId,
          resourceCost: action.resourceCost,
          reason: action.reason,
          actionId: action.id,
          planAction: action,
          newTool:
            action.tool === 'reassign_unit' && action.incidentId && state.incidents[action.incidentId]
              ? action.incidentId === 'inc_hospital_power'
                ? 'repair_infrastructure'
                : 'dispatch_unit'
              : undefined,
        });

        if (execRes.ok) {
          action.status = 'executing';
          outcome.dispatchedCount += 1;

          // Update recovery record if this resolves an active recovery
          const pendingRec = activeRecovery ?? state.recoveryEvents.find((r) => r.status === 'replanning');
          if (pendingRec) {
            pendingRec.steps.push(
              `Identified safe alternative route via ${action.routePath.map((id) => state.districts[id]?.code ?? id).join(' → ')}.`
            );
            pendingRec.steps.push(`${action.unitName} dispatched on recovery vector (${action.targetLabel}).`);
            pendingRec.status = 'recovered';
            pendingRec.resolvedAtTick = state.tick;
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
        } else {
          action.status = 'failed';
        }
      }
      state.stuckCounter = 0;
    }
  } else {
    // Units are actively executing in the field
    transitionAgentState(state, 'EXECUTING');
  }

  // Universal stuck-agent detection when zero units are active and no actions can proceed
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
        message: 'Remaining objectives are blocked by depleted resources, disabled units, or impassable corridors. Holding safely without fabricating completion.',
      });
      for (const inc of prioritized) {
        if (inc.status === 'active' || inc.status === 'deferred') {
          inc.status = 'failed';
          inc.failureReason = 'No capable unit, safe route, or required supplies available within safety constraints.';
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
  aiReasoning: AIReasoningResponse | undefined,
  isReplan: boolean
) {
  const lead = actions[0];
  let title = isReplan
    ? `Strategy Adapted — Plan v${state.currentPlan.version}`
    : `Operational Plan v${state.currentPlan.version}`;
  let explanation = '';

  if (aiReasoning) {
    title = isReplan
      ? `AI-Assisted Replan (v${state.currentPlan.version})`
      : `AI Strategic Assessment (v${state.currentPlan.version})`;
    explanation = `${aiReasoning.observation_summary} ${aiReasoning.situation_assessment}`;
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

  state.decisionExplanations.unshift({
    id: `exp-${state.tick}-${state.currentPlan.version}`,
    tick: state.tick,
    timestamp: formatSimTime(state.tick),
    title,
    explanation,
    tradeoff: aiReasoning?.fallback ?? tradeoffNote,
    source: aiReasoning ? 'gemini_ai' : 'deterministic',
    planVersion: state.currentPlan.version,
    relatedIncidentId: lead?.incidentId,
    relatedUnitId: lead?.unitId,
  });

  if (state.decisionExplanations.length > 25) {
    state.decisionExplanations.length = 25;
  }
}
