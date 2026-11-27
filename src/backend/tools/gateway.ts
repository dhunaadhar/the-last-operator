import type {
  GlobalResources,
  PlanAction,
  ResourceCost,
  ToolName,
  WorldState,
} from '../../shared/types';
import { appendAuditRecord, verifyAuditChain } from '../audit/hashChain';
import { validateToolPolicy } from '../policy/guardrails';
import { findEdgeBetween, findShortestPath } from '../simulation/graph';
import { formatSimTime } from '../simulation/scenarios';

export interface ToolExecutionResult {
  ok: boolean;
  tool: ToolName;
  requiresApproval?: boolean;
  message: string;
  data?: unknown;
  error?: string;
}

function snapshotResources(res: GlobalResources): Partial<GlobalResources> {
  return {
    fuel: res.fuel,
    medicalSupplies: res.medicalSupplies,
    food: res.food,
    engineeringCapacity: res.engineeringCapacity,
    batteryPower: res.batteryPower,
  };
}

export function pushActivity(
  state: WorldState,
  input: {
    category: WorldState['activityStream'][number]['category'];
    severity: WorldState['activityStream'][number]['severity'];
    code: string;
    message: string;
    relatedUnitId?: string;
    relatedIncidentId?: string;
    result?: string;
    details?: Record<string, unknown>;
  }
) {
  state.activityStream.unshift({
    id: `act-${state.tick}-${Math.random().toString(36).slice(2, 7)}`,
    tick: state.tick,
    simTime: formatSimTime(state.tick),
    wallTime: new Date().toLocaleTimeString('en-US', { hour12: false }),
    ...input,
  });
  if (state.activityStream.length > 250) {
    state.activityStream.length = 250;
  }
}

export function executeTool(
  state: WorldState,
  tool: ToolName,
  args: Record<string, unknown> = {}
): ToolExecutionResult {
  const resourcesBefore = snapshotResources(state.resources);
  const unitId = typeof args.unitId === 'string' ? args.unitId : undefined;
  const districtId = typeof args.districtId === 'string' ? args.districtId : undefined;
  const routeId = typeof args.routeId === 'string' ? args.routeId : undefined;
  const incidentId = typeof args.incidentId === 'string' ? args.incidentId : undefined;
  const preferredRouteId =
    typeof args.preferredRouteId === 'string' ? args.preferredRouteId : undefined;
  const avoidRouteIds = Array.isArray(args.avoidRouteIds)
    ? (args.avoidRouteIds.filter((x) => typeof x === 'string') as string[])
    : undefined;
  const resourceCost = (args.resourceCost as ResourceCost | undefined) ?? undefined;
  const bypassApproval = args.bypassApproval === true;

  // Read-only inspection tools
  if (
    tool === 'get_world_state' ||
    tool === 'get_incidents' ||
    tool === 'get_unit_status' ||
    tool === 'get_resources' ||
    tool === 'inspect_district' ||
    tool === 'inspect_route' ||
    tool === 'inspect_infrastructure'
  ) {
    if (tool === 'get_world_state') {
      return {
        ok: true,
        tool,
        message: 'World state observed.',
        data: { tick: state.tick, mode: state.mode, stormIntensity: state.stormIntensity },
      };
    }
    if (tool === 'get_incidents') {
      return { ok: true, tool, message: 'Incidents queried.', data: Object.values(state.incidents) };
    }
    if (tool === 'get_unit_status') {
      return {
        ok: true,
        tool,
        message: 'Unit status queried.',
        data: unitId ? state.units[unitId] : Object.values(state.units),
      };
    }
    if (tool === 'get_resources') {
      return { ok: true, tool, message: 'Resources queried.', data: state.resources };
    }
    if (tool === 'inspect_district') {
      const dist = districtId ? state.districts[districtId] : undefined;
      if (!dist) return { ok: false, tool, message: 'Unknown district.', error: 'Invalid districtId' };
      return { ok: true, tool, message: `Inspected ${dist.name}.`, data: dist };
    }
    if (tool === 'inspect_route') {
      const route = routeId ? state.routes[routeId] : undefined;
      if (!route) return { ok: false, tool, message: 'Unknown route.', error: 'Invalid routeId' };
      return {
        ok: true,
        tool,
        message: `Inspected ${route.label}: ${route.status} (${route.intelConfidence}).`,
        data: route,
      };
    }
    if (tool === 'inspect_infrastructure') {
      const infra = Object.values(state.districts).map((d) => ({
        id: d.id,
        name: d.name,
        type: d.infrastructureType,
        health: d.infrastructureHealth,
        backupPowerPct: d.backupPowerPct,
      }));
      return { ok: true, tool, message: 'Infrastructure telemetry retrieved.', data: infra };
    }
  }

  // Validate against hard deterministic policy guardrails
  const policy = validateToolPolicy(state, tool, {
    unitId,
    districtId,
    routeId,
    incidentId,
    resourceCost,
    preferredRouteId,
    avoidRouteIds,
    bypassApproval,
  });

  if (!policy.allowed) {
    state.safetyInterventions += 1;
    if (!policy.requiresApproval) {
      state.metrics.invalidActionsRejected += 1;
    }
    appendAuditRecord(state.auditLog, {
      simTick: state.tick,
      agentCycle: state.agentCycle,
      eventType: policy.requiresApproval ? 'APPROVAL_REQUIRED' : 'TOOL_REJECTED',
      observation: `Tool request ${tool} evaluated by policy gateway.`,
      decision: policy.requiresApproval
        ? 'Queued for human commander approval'
        : 'Blocked by safety guardrail',
      action: tool,
      target: districtId ?? routeId ?? incidentId ?? 'N/A',
      assignedUnit: unitId ?? 'NONE',
      resourcesBefore,
      resourcesAfter: snapshotResources(state.resources),
      result: policy.requiresApproval ? 'blocked' : 'rejected',
      verification: 'Policy enforcement active',
      failureDetails: policy.reason,
      planVersion: state.currentPlan.version,
    });

    if (policy.requiresApproval && args.planAction) {
      const pa = args.planAction as PlanAction;
      const alreadyQueued = state.pendingApprovals.some(
        (p) => p.status === 'pending' && p.action.unitId === pa.unitId && p.action.targetId === pa.targetId
      );
      if (!alreadyQueued) {
        state.pendingApprovals.push({
          id: `apr-${state.tick}-${Math.random().toString(36).slice(2, 6)}`,
          tick: state.tick,
          action: { ...pa, status: 'awaiting_approval' },
          riskReason: policy.riskWarning ?? policy.reason ?? 'High-risk operation requires approval.',
          status: 'pending',
        });
        pushActivity(state, {
          category: 'safety',
          severity: 'warning',
          code: 'HUMAN_APPROVAL_REQUIRED',
          message: policy.riskWarning ?? `High-risk action ${tool} awaiting commander authorization.`,
          relatedUnitId: unitId,
          relatedIncidentId: incidentId,
        });
      }
    }

    return {
      ok: false,
      tool,
      requiresApproval: policy.requiresApproval,
      message: policy.reason ?? 'Tool rejected by safety policy.',
      error: policy.reason,
    };
  }

  // Execute mutating tools
  switch (tool) {
    case 'dispatch_unit':
    case 'move_unit':
    case 'evacuate_civilians':
    case 'deliver_supplies':
    case 'repair_infrastructure':
    case 'clear_route':
    case 'inspect_with_recon': {
      const unit = state.units[unitId!];
      const targetDistId = districtId!;
      const avoidUncertain =
        state.directives.some((d) => d.active && d.parsedIntent === 'avoid_risky_routes') ||
        unit.type !== 'recon';

      const path = findShortestPath(
        state,
        unit.currentDistrictId,
        targetDistId,
        unit.type,
        {
          avoidUncertain,
          avoidFlooded: unit.type !== 'rescue' && unit.type !== 'recon',
          preferredRouteId,
          avoidRouteIds,
        }
      );

      if (!path.reachable) {
        return {
          ok: false,
          tool,
          message: path.blockedReason ?? 'Destination unreachable.',
          error: path.blockedReason,
        };
      }

      unit.targetDistrictId = targetDistId;
      unit.assignedIncidentId = incidentId ?? null;
      unit.assignedActionId = typeof args.actionId === 'string' ? args.actionId : `${tool}-${state.tick}`;

      if (path.districtPath.length <= 1) {
        unit.status = 'operating';
        unit.remainingPath = [];
        unit.toDistrictId = null;
        unit.activeEdgeId = null;
        unit.edgeProgress = 0;
        unit.etaTicks = 0;
        unit.operatingTicksLeft =
          incidentId && state.incidents[incidentId]
            ? Math.max(1, state.incidents[incidentId].workRemaining)
            : 2;
      } else {
        const nextDistrict = path.districtPath[1];
        const edge = findEdgeBetween(state.routes, unit.currentDistrictId, nextDistrict);
        unit.status = 'en_route';
        unit.fromDistrictId = unit.currentDistrictId;
        unit.toDistrictId = nextDistrict;
        unit.activeEdgeId = edge?.id ?? null;
        unit.edgeProgress = 0;
        unit.remainingPath = path.districtPath.slice(1);
        unit.etaTicks = path.totalTicks;
        unit.operatingTicksLeft =
          incidentId && state.incidents[incidentId]
            ? Math.max(1, state.incidents[incidentId].workRemaining)
            : 2;
      }

      if (incidentId && state.incidents[incidentId]) {
        const inc = state.incidents[incidentId];
        inc.assignedUnitId = unit.id;
        inc.status = 'in_progress';
      }

      const targetLabel = state.districts[targetDistId]?.name ?? targetDistId;
      unit.recentActions.unshift({
        tick: state.tick,
        action: tool,
        target: targetLabel,
        outcome: 'dispatched',
        detail:
          path.edgeIds.length > 0
            ? `Route via ${path.edgeIds.map((e) => state.routes[e]?.label.split(' ')[0]).join(' → ')} (ETA ${path.totalTicks * 2}m)`
            : `On-site operation started at ${targetLabel}`,
      });
      if (unit.recentActions.length > 12) unit.recentActions.length = 12;

      pushActivity(state, {
        category: 'unit_activity',
        severity: 'info',
        code: tool === 'inspect_with_recon' ? 'RECON_DISPATCHED' : 'UNIT_DISPATCHED',
        message: `${unit.name} dispatched to ${targetLabel} (${tool.replace(/_/g, ' ')}) — ETA ${path.totalTicks * 2}m.`,
        relatedUnitId: unit.id,
        relatedIncidentId: incidentId,
        result: 'EN_ROUTE',
        details: {
          path: path.districtPath,
          edges: path.edgeIds,
          estimatedFuel: path.totalFuelCost,
          preferredRouteId,
        },
      });

      appendAuditRecord(state.auditLog, {
        simTick: state.tick,
        agentCycle: state.agentCycle,
        eventType: 'ACTION_DISPATCHED',
        observation: `Assigned ${unit.name} from ${state.districts[unit.currentDistrictId].name} toward ${targetLabel}.`,
        decision: typeof args.reason === 'string' ? args.reason : `Execute ${tool}`,
        action: tool,
        target: targetLabel,
        assignedUnit: unit.name,
        resourcesBefore,
        resourcesAfter: snapshotResources(state.resources),
        result: 'success',
        verification: 'Pending arrival and environmental verification',
        planVersion: state.currentPlan.version,
      });

      return {
        ok: true,
        tool,
        message: `${unit.name} dispatched to ${targetLabel}.`,
        data: { path: path.districtPath, edgeIds: path.edgeIds, etaTicks: path.totalTicks },
      };
    }

    case 'reassign_unit': {
      const unit = state.units[unitId!];
      const prevIncidentId = unit.assignedIncidentId;
      if (prevIncidentId && state.incidents[prevIncidentId]) {
        const prevInc = state.incidents[prevIncidentId];
        if (prevInc.status === 'in_progress') {
          prevInc.status = 'active';
          prevInc.assignedUnitId = null;
        }
      }
      unit.status = 'idle';
      unit.assignedIncidentId = null;
      unit.assignedActionId = null;
      unit.toDistrictId = null;
      unit.activeEdgeId = null;
      unit.edgeProgress = 0;
      unit.remainingPath = [];
      unit.targetDistrictId = null;
      unit.etaTicks = 0;

      if (districtId) {
        const subTool: ToolName =
          typeof args.newTool === 'string' ? (args.newTool as ToolName) : 'dispatch_unit';
        const res = executeTool(state, subTool, {
          unitId,
          districtId,
          incidentId,
          resourceCost,
          preferredRouteId,
          avoidRouteIds,
          reason: args.reason,
          bypassApproval,
        });
        if (res.ok) {
          pushActivity(state, {
            category: 'agent_decision',
            severity: 'warning',
            code: 'UNIT_REASSIGNED',
            message: `${unit.name} reassigned to ${state.districts[districtId]?.name ?? districtId}. Previous task rescheduled.`,
            relatedUnitId: unit.id,
            relatedIncidentId: incidentId,
          });
        }
        return res;
      }

      appendAuditRecord(state.auditLog, {
        simTick: state.tick,
        agentCycle: state.agentCycle,
        eventType: 'UNIT_REASSIGNED',
        observation: `Released ${unit.name} from prior task ${prevIncidentId ?? 'none'}.`,
        decision: typeof args.reason === 'string' ? args.reason : 'Reallocate unit',
        action: 'reassign_unit',
        target: prevIncidentId ?? 'IDLE',
        assignedUnit: unit.name,
        resourcesBefore,
        resourcesAfter: snapshotResources(state.resources),
        result: 'success',
        verification: 'Unit returned to idle staging state',
        planVersion: state.currentPlan.version,
      });

      return { ok: true, tool, message: `${unit.name} released for reassignment.` };
    }

    case 'cancel_action': {
      const unit = unitId ? state.units[unitId] : undefined;
      if (!unit)
        return { ok: false, tool, message: 'Unit not found for cancellation.', error: 'Missing unit' };
      if (unit.assignedIncidentId && state.incidents[unit.assignedIncidentId]) {
        const inc = state.incidents[unit.assignedIncidentId];
        if (inc.status === 'in_progress') {
          inc.status = 'active';
          inc.assignedUnitId = null;
        }
      }
      unit.status = 'idle';
      unit.assignedIncidentId = null;
      unit.assignedActionId = null;
      unit.toDistrictId = null;
      unit.activeEdgeId = null;
      unit.remainingPath = [];
      unit.edgeProgress = 0;
      unit.etaTicks = 0;

      appendAuditRecord(state.auditLog, {
        simTick: state.tick,
        agentCycle: state.agentCycle,
        eventType: 'ACTION_CANCELLED',
        observation: `Cancelled active operation for ${unit.name}.`,
        decision: typeof args.reason === 'string' ? args.reason : 'Abort unsafe or invalidated movement',
        action: 'cancel_action',
        target: unit.currentDistrictId,
        assignedUnit: unit.name,
        resourcesBefore,
        resourcesAfter: snapshotResources(state.resources),
        result: 'success',
        verification: 'Unit safely halted at current node',
        planVersion: state.currentPlan.version,
      });

      return { ok: true, tool, message: `Cancelled active task for ${unit.name}.` };
    }

    case 'verify_objective': {
      const inc = incidentId ? state.incidents[incidentId] : undefined;
      if (!inc) return { ok: false, tool, message: 'Incident not found.', error: 'Unknown incident' };
      state.metrics.verificationsAttempted += 1;

      const hasWorkDone = inc.workRemaining <= 0 && inc.status === 'completed_unverified';
      const dist = state.districts[inc.districtId];
      let environmentalEvidenceOk = false;
      let evidenceText = '';

      if (hasWorkDone && dist) {
        if (inc.type === 'power_restoration') {
          environmentalEvidenceOk =
            (dist.backupPowerPct ?? 100) >= 85 && dist.infrastructureHealth >= 80;
          evidenceText = `Verified ${dist.name} power telemetry: backup ${dist.backupPowerPct ?? 100}%, grid health ${dist.infrastructureHealth}%.`;
        } else if (inc.type === 'evacuation') {
          environmentalEvidenceOk = inc.civiliansProtected >= inc.affectedCivilians;
          evidenceText = `Verified ${inc.civiliansProtected}/${inc.affectedCivilians} civilians evacuated from ${dist.name}.`;
        } else if (inc.type === 'comms_repair') {
          environmentalEvidenceOk = dist.commsIntegrity >= 85;
          evidenceText = `Verified ${dist.name} communications relay integrity at ${dist.commsIntegrity}%.`;
        } else if (inc.type === 'medical_delivery' || inc.type === 'medical_stabilization') {
          environmentalEvidenceOk = inc.civiliansProtected >= inc.affectedCivilians;
          evidenceText = `Verified medical supplies delivered and ${inc.civiliansProtected} patients stabilized at ${dist.name}.`;
        } else if (inc.type === 'recon_verification') {
          environmentalEvidenceOk = dist.intelVerified;
          evidenceText = `Verified aerial telemetry and hazard scan for ${dist.name}.`;
        } else if (inc.type === 'route_clearance' && inc.targetRouteId) {
          environmentalEvidenceOk = state.routes[inc.targetRouteId]?.status === 'clear';
          evidenceText = `Verified ${state.routes[inc.targetRouteId]?.label} reopened for transit.`;
        } else {
          environmentalEvidenceOk = true;
          evidenceText = `Verified environmental stabilization at ${dist.name}.`;
        }
      }

      if (!hasWorkDone || !environmentalEvidenceOk) {
        appendAuditRecord(state.auditLog, {
          simTick: state.tick,
          agentCycle: state.agentCycle,
          eventType: 'VERIFICATION_FAILED',
          observation: `Attempted verification of ${inc.title}, but environmental evidence is incomplete.`,
          decision: 'Reject premature completion claim',
          action: 'verify_objective',
          target: inc.title,
          assignedUnit: inc.assignedUnitId ?? 'NONE',
          resourcesBefore,
          resourcesAfter: snapshotResources(state.resources),
          result: 'rejected',
          verification: 'FAILED — insufficient environmental evidence',
          failureDetails: `workRemaining=${inc.workRemaining}, status=${inc.status}`,
          planVersion: state.currentPlan.version,
        });
        return {
          ok: false,
          tool,
          message: `Verification rejected for ${inc.title}: environmental completion evidence not yet satisfied.`,
          error: 'Unverified completion blocked',
        };
      }

      inc.status = 'verified';
      inc.verifiedAtTick = state.tick;
      inc.verificationEvidence = evidenceText;
      state.metrics.verificationsPassed += 1;

      // Update matching decision traces & explanations with verified outcome
      for (const trace of state.decisionTraces) {
        if (trace.incidentId === inc.id || trace.targetId === inc.id) {
          trace.executionStatus = 'completed';
          trace.verificationStatus = 'verified';
          trace.verificationEvidence = evidenceText;
        }
      }
      for (const exp of state.decisionExplanations) {
        if (exp.relatedIncidentId === inc.id) {
          exp.verificationStatus = 'verified';
        }
      }

      pushActivity(state, {
        category: 'verification',
        severity: 'success',
        code: 'OBJECTIVE_VERIFIED',
        message: `${inc.title} VERIFIED — ${evidenceText}`,
        relatedIncidentId: inc.id,
        result: 'VERIFIED',
      });

      appendAuditRecord(state.auditLog, {
        simTick: state.tick,
        agentCycle: state.agentCycle,
        eventType: 'OBJECTIVE_VERIFIED',
        observation: evidenceText,
        decision: 'Mark objective complete with confirmed evidence',
        action: 'verify_objective',
        target: inc.title,
        assignedUnit: inc.assignedUnitId ?? 'SYSTEM',
        resourcesBefore,
        resourcesAfter: snapshotResources(state.resources),
        result: 'success',
        verification: evidenceText,
        planVersion: state.currentPlan.version,
      });

      return { ok: true, tool, message: evidenceText };
    }

    case 'create_plan':
    case 'update_plan': {
      const actions = Array.isArray(args.actions) ? (args.actions as PlanAction[]) : [];
      const summary = typeof args.summary === 'string' ? args.summary : 'Updated operational plan.';
      const strategicObjective =
        typeof args.strategicObjective === 'string' ? args.strategicObjective : undefined;
      const source = args.source === 'hybrid_ai' ? 'hybrid_ai' : 'deterministic_engine';
      const invalidationReason =
        typeof args.invalidationReason === 'string' ? args.invalidationReason : undefined;
      const planSignature =
        typeof args.planSignature === 'string' ? args.planSignature : undefined;

      state.currentPlan = {
        version: state.currentPlan.version + 1,
        createdAtTick: state.tick,
        summary,
        strategicObjective,
        actions,
        invalidationReason,
        source,
        planSignature,
      };

      appendAuditRecord(state.auditLog, {
        simTick: state.tick,
        agentCycle: state.agentCycle,
        eventType: tool === 'create_plan' ? 'PLAN_CREATED' : 'PLAN_UPDATED',
        observation: invalidationReason ?? 'Synthesized prioritized dependency-aware action sequence.',
        decision: summary,
        action: tool,
        target: `Plan v${state.currentPlan.version}`,
        assignedUnit: 'ORCHESTRATOR',
        resourcesBefore,
        resourcesAfter: snapshotResources(state.resources),
        result: 'success',
        verification: `${actions.length} feasible action(s) validated (${source})`,
        planVersion: state.currentPlan.version,
      });

      return {
        ok: true,
        tool,
        message: `Plan v${state.currentPlan.version} active (${actions.length} actions).`,
      };
    }

    default:
      return { ok: false, tool, message: `Unhandled tool ${tool}.`, error: 'Unhandled tool' };
  }
}

/**
 * Generates a human-readable operational audit transcript alongside JSON export (Section 13).
 */
export function formatReadableAuditReport(state: WorldState): string {
  const chainCheck = verifyAuditChain(state.auditLog);
  const lines: string[] = [
    '========================================================================',
    `THE LAST OPERATOR — TAMPER-EVIDENT OPERATIONAL AUDIT REPORT`,
    '========================================================================',
    `Mission ID       : ${state.missionId}`,
    `Scenario         : ${state.scenarioName} (Seed: ${state.seed}${state.difficulty ? `, Difficulty: ${state.difficulty}` : ''})`,
    `Final State      : ${state.agentState}`,
    `Sim Clock        : ${formatSimTime(state.tick)} (Tick ${state.tick}/${state.maxTicks})`,
    `AI Engine        : ${state.aiStatus.mode} (${state.aiStatus.model}, calls: ${state.aiStatus.totalCalls})`,
    `AI Proposals     : ${state.aiInfluence.totalProposals} total | ${state.aiInfluence.validatedProposals} validated | ${state.aiInfluence.rejectedProposals} rejected | ${state.aiInfluence.adaptedFromRejection} adapted`,
    `Hash Chain Check : ${chainCheck.valid ? 'INTACT (SHA-256 verified)' : `BROKEN at seq ${chainCheck.brokenAtSequence}`}`,
    `Total Records    : ${state.auditLog.length}`,
    `Generated At     : ${new Date().toISOString()}`,
    '========================================================================',
    '',
  ];

  for (const rec of state.auditLog) {
    lines.push(
      `[${rec.eventId}] Tick ${String(rec.simTick).padStart(2, '0')} | ${rec.eventType} | ${rec.result.toUpperCase()} | Plan v${rec.planVersion}`
    );
    lines.push(`  Unit / Target : ${rec.assignedUnit} -> ${rec.target} (${rec.action})`);
    lines.push(`  Observation   : ${rec.observation}`);
    lines.push(`  Decision      : ${rec.decision}`);
    lines.push(`  Verification  : ${rec.verification}`);
    if (rec.failureDetails) {
      lines.push(`  Failure/Block : ${rec.failureDetails}`);
    }
    lines.push(
      `  Resources     : Fuel ${rec.resourcesBefore.fuel ?? '-'}->${rec.resourcesAfter.fuel ?? '-'}, Med ${rec.resourcesBefore.medicalSupplies ?? '-'}->${rec.resourcesAfter.medicalSupplies ?? '-'}, Eng ${rec.resourcesBefore.engineeringCapacity ?? '-'}->${rec.resourcesAfter.engineeringCapacity ?? '-'}`
    );
    lines.push(`  SHA-256       : ${rec.hash}`);
    lines.push('');
  }

  return lines.join('\n');
}
