import type {
  AIProposalDecisionTrace,
  AIStrategicDecision,
  Incident,
  OperationalUnit,
  PlanAction,
  ToolName,
  WorldState,
} from '../../shared/types';
import { appendAuditRecord } from '../audit/hashChain';
import {
  groundAndValidateAIDecision,
  normalizeRiskLevel,
  validateToolPolicy,
} from '../policy/guardrails';
import { findShortestPath } from '../simulation/graph';
import { formatSimTime } from '../simulation/scenarios';
import { pushActivity } from '../tools/gateway';

// Documented priority weights (sum = 1.00)
export const PRIORITY_WEIGHTS = {
  civilianDanger: 0.30,
  incidentSeverity: 0.25,
  timeSensitivity: 0.20,
  infrastructureCriticality: 0.15,
  feasibility: 0.10,
} as const;

export const MAX_INCIDENT_RETRIES = 3;

export function selectToolForIncident(inc: Incident, unit: OperationalUnit): ToolName {
  if (unit.type === 'recon') return 'inspect_with_recon';
  switch (inc.type) {
    case 'evacuation':
      return 'evacuate_civilians';
    case 'power_restoration':
    case 'comms_repair':
      return 'repair_infrastructure';
    case 'medical_delivery':
    case 'medical_stabilization':
      return 'deliver_supplies';
    case 'route_clearance':
      return 'clear_route';
    default:
      return 'dispatch_unit';
  }
}

export function computePlanSignature(actions: PlanAction[]): string {
  if (actions.length === 0) return 'EMPTY';
  return actions
    .map(
      (a) =>
        `${a.unitId}:${a.tool}:${a.targetId}:${a.routePath.join('>')}`
    )
    .sort()
    .join('|');
}

export function evaluateIncidentPriorities(state: WorldState): Incident[] {
  const directives = state.directives.filter((d) => d.active);
  const avoidRisky = directives.some((d) => d.parsedIntent === 'avoid_risky_routes');

  const activeIncidents = Object.values(state.incidents).filter(
    (inc) => inc.status === 'active' || inc.status === 'in_progress' || inc.status === 'deferred'
  );

  for (const inc of activeIncidents) {
    const dist = state.districts[inc.districtId];
    const civilianDanger = Math.min(
      100,
      Math.round((inc.affectedCivilians / 200) * 65 + (dist?.floodLevel ?? 0) * 0.35)
    );

    const ticksLeft = Math.max(1, inc.deadlineTick - state.tick);
    const urgencyBoost = ticksLeft <= 12 ? 18 : ticksLeft <= 22 ? 8 : 0;
    const effectiveTimeSensitivity = Math.min(100, inc.timeSensitivity + urgencyBoost);

    const feasibility = computeFeasibility(state, inc, avoidRisky);
    inc.feasibilityScore = feasibility;

    let score =
      civilianDanger * PRIORITY_WEIGHTS.civilianDanger +
      inc.severity * PRIORITY_WEIGHTS.incidentSeverity +
      effectiveTimeSensitivity * PRIORITY_WEIGHTS.timeSensitivity +
      inc.infrastructureCriticality * PRIORITY_WEIGHTS.infrastructureCriticality +
      feasibility * PRIORITY_WEIGHTS.feasibility;

    // Apply active Human Commander Directives
    for (const dir of directives) {
      if (dir.parsedIntent === 'prioritize_hospital' && inc.districtId === 'north_hospital') {
        score += 22;
      }
      if (dir.parsedIntent === 'protect_riverside' && inc.districtId === 'riverside') {
        score += 22;
      }
      if (dir.parsedIntent === 'focus_evacuation' && inc.type === 'evacuation') {
        score += 18;
      }
      if (dir.parsedIntent === 'restore_power_first' && inc.type === 'power_restoration') {
        score += 20;
      }
      if (dir.parsedIntent === 'preserve_fuel' && (inc.requiredResources.fuel ?? 0) >= 10) {
        score -= 6;
      }
    }

    // Crisis mode sharpens focus on imminent life-safety & hospital power threats
    if (state.mode === 'crisis') {
      if (inc.severity >= 85 || inc.districtId === 'north_hospital') {
        score += 16;
      } else if (inc.severity < 72 && inc.infrastructureCriticality < 80) {
        score -= 18;
      }
    }

    // Hospital critical power surge override (hard life-safety priority)
    if (
      inc.type === 'power_restoration' &&
      inc.districtId === 'north_hospital' &&
      (state.districts.north_hospital?.backupPowerPct ?? 100) <= 25
    ) {
      score += 24;
    }

    // Apply validated AI strategic priority adjustment (meaningful bounded authority!)
    if (typeof inc.aiPriorityOverride === 'number') {
      // Normalize 1..10 rank or 1..100 score cleanly: if <=10, treat 1=highest(96), 2=86, etc.
      const aiScore =
        inc.aiPriorityOverride <= 10
          ? Math.max(40, 102 - inc.aiPriorityOverride * 8)
          : Math.max(0, Math.min(100, inc.aiPriorityOverride));
      score = score * 0.45 + aiScore * 0.55;
    }

    inc.priorityScore = Math.max(0, Math.min(100, Number(score.toFixed(1))));
  }

  return activeIncidents.sort((a, b) => b.priorityScore - a.priorityScore);
}

function computeFeasibility(
  state: WorldState,
  inc: Incident,
  avoidRisky: boolean
): number {
  for (const depId of inc.dependencies) {
    if (state.incidents[depId]?.status !== 'verified') return 10;
  }

  const cost = inc.requiredResources;
  if ((cost.medicalSupplies ?? 0) > state.resources.medicalSupplies) return 5;
  if ((cost.engineeringCapacity ?? 0) > state.resources.engineeringCapacity) return 5;
  if ((cost.food ?? 0) > state.resources.food) return 15;

  const capableUnits = Object.values(state.units).filter(
    (u) => u.status !== 'disabled' && u.status !== 'unavailable' && inc.requiredUnitTypes.includes(u.type)
  );
  if (capableUnits.length === 0) return 0;

  let bestFeasibility = 15;
  for (const unit of capableUnits) {
    const path = findShortestPath(state, unit.currentDistrictId, inc.districtId, unit.type, {
      avoidUncertain: avoidRisky || unit.type !== 'recon',
      avoidFlooded: unit.type !== 'rescue' && unit.type !== 'recon',
    });
    if (!path.reachable) continue;
    const fuelOk =
      unit.type === 'recon'
        ? unit.battery >= path.totalBatteryCost + (cost.battery ?? 0)
        : unit.fuel >= path.totalFuelCost + (cost.fuel ?? 0);
    if (!fuelOk) continue;

    const idleBonus = unit.status === 'idle' ? 35 : 15;
    const distScore = Math.max(10, 55 - path.totalTicks * 4);
    const candidate = Math.min(100, idleBonus + distScore - Math.round(path.riskScore * 0.25));
    if (candidate > bestFeasibility) bestFeasibility = candidate;
  }

  return bestFeasibility;
}

export interface PlanBuildOutput {
  actions: PlanAction[];
  summary: string;
  strategicObjective?: string;
  deferredIncidents: string[];
  tradeoffNote?: string;
  aiAlteredPlan: boolean;
  traces: AIProposalDecisionTrace[];
  oscillationDetected: boolean;
}

export function buildDeterministicPlan(
  state: WorldState,
  options: {
    reservedUnitIds?: Set<string>;
    skipIncidentIds?: Set<string>;
    blockedActionKeys?: Set<string>;
    dryRun?: boolean;
  } = {}
): {
  actions: PlanAction[];
  summary: string;
  deferredIncidents: string[];
  tradeoffNote?: string;
} {
  const prioritized = evaluateIncidentPriorities(state);
  const actions: PlanAction[] = [];
  const reservedUnitIds = new Set<string>(options.reservedUnitIds ?? []);
  const skipIncidentIds = options.skipIncidentIds ?? new Set<string>();
  const blockedActionKeys = options.blockedActionKeys ?? new Set<string>();
  const dryRun = Boolean(options.dryRun);
  const deferredIncidents: string[] = [];
  const directives = state.directives.filter((d) => d.active);
  const avoidRisky = directives.some((d) => d.parsedIntent === 'avoid_risky_routes');

  // 1. Check if any route has conflicting intelligence — prioritize Aerial Recon Echo to verify it!
  const conflictingRoute = Object.values(state.routes).find(
    (r) => r.status === 'uncertain' || r.intelConfidence === 'conflicting'
  );
  const recon = state.units.recon_echo;
  if (
    conflictingRoute &&
    recon &&
    recon.status === 'idle' &&
    !reservedUnitIds.has(recon.id) &&
    recon.battery >= 14
  ) {
    const targetDistId =
      recon.currentDistrictId === conflictingRoute.from
        ? conflictingRoute.to
        : conflictingRoute.from;
    const path = findShortestPath(state, recon.currentDistrictId, targetDistId, 'recon');
    if (path.reachable) {
      reservedUnitIds.add(recon.id);
      actions.push({
        id: `act-recon-${conflictingRoute.id}-${state.tick}`,
        tool: 'inspect_with_recon',
        targetId: conflictingRoute.id,
        targetLabel: `Verify ${conflictingRoute.label}`,
        districtId: targetDistId,
        unitId: recon.id,
        unitName: recon.name,
        routePath: path.districtPath,
        reason: `Conflicting intelligence on ${conflictingRoute.label}; deploying Aerial Recon Echo to verify route safety before committing ground units.`,
        priority: 97,
        resourceCost: { battery: path.totalBatteryCost },
        expectedOutcome: `Resolve conflicting telemetry on ${conflictingRoute.label}`,
        estimatedDuration: path.totalTicks + 1,
        dependencies: [],
        riskLevel: 'moderate',
        verificationCriteria: `Route ${conflictingRoute.label} intelligence confidence confirmed as verified`,
        origin: 'deterministic',
        status: 'planned',
      });
    }
  }

  // 2. Plan actions for prioritized incidents
  for (const inc of prioritized) {
    if (inc.status === 'verified' || inc.status === 'failed') continue;
    if (skipIncidentIds.has(inc.id)) {
      deferredIncidents.push(`${inc.title} (deferred by strategy)`);
      continue;
    }

    // Retry budget enforcement (anti-looping)
    if (inc.retryCount >= MAX_INCIDENT_RETRIES && inc.feasibilityScore <= 15) {
      if (!dryRun) {
        inc.status = 'failed';
        inc.failureReason = `Exhausted retry budget (${inc.retryCount}/${MAX_INCIDENT_RETRIES}) with no feasible safe corridor or unit.`;
      }
      deferredIncidents.push(`${inc.title} (infeasible after ${inc.retryCount} retries)`);
      continue;
    }

    if (inc.cooldownUntilTick > state.tick) {
      deferredIncidents.push(`${inc.title} (cooldown until T+${inc.cooldownUntilTick * 2}m)`);
      continue;
    }

    // Crisis Mode: defer low-priority tasks when high-severity threats remain
    const hasHighCrisis = prioritized.some(
      (other) =>
        other.status !== 'verified' &&
        other.status !== 'failed' &&
        (other.severity >= 85 || other.districtId === 'north_hospital')
    );
    if (
      state.mode === 'crisis' &&
      hasHighCrisis &&
      inc.severity < 72 &&
      inc.infrastructureCriticality < 80
    ) {
      if (!dryRun) {
        inc.status = 'deferred';
      }
      deferredIncidents.push(inc.title);
      continue;
    }

    // Explicit resource availability check (never pretend impossible objectives can run)
    if ((inc.requiredResources.medicalSupplies ?? 0) > state.resources.medicalSupplies) {
      if (!dryRun) {
        inc.status = 'deferred';
        inc.failureReason = `Insufficient medical supplies (need ${inc.requiredResources.medicalSupplies}, have ${state.resources.medicalSupplies}).`;
      }
      deferredIncidents.push(`${inc.title} (insufficient medical supplies)`);
      continue;
    }
    if ((inc.requiredResources.engineeringCapacity ?? 0) > state.resources.engineeringCapacity) {
      if (!dryRun) {
        inc.status = 'deferred';
        inc.failureReason = `Insufficient engineering capacity (need ${inc.requiredResources.engineeringCapacity}, have ${state.resources.engineeringCapacity}).`;
      }
      deferredIncidents.push(`${inc.title} (insufficient engineering capacity)`);
      continue;
    }

    // Skip if already actively assigned to a healthy unit
    if (inc.status === 'in_progress' && inc.assignedUnitId) {
      const assignedUnit = state.units[inc.assignedUnitId];
      if (assignedUnit && assignedUnit.status !== 'disabled' && assignedUnit.status !== 'idle') {
        continue;
      }
    }

    // Find best eligible idle unit
    let bestUnit: OperationalUnit | null = null;
    let bestPath: ReturnType<typeof findShortestPath> | null = null;
    let bestCost = Infinity;

    for (const unit of Object.values(state.units)) {
      if (reservedUnitIds.has(unit.id)) continue;
      if (!inc.requiredUnitTypes.includes(unit.type)) continue;
      if (unit.status !== 'idle') continue;

      const tool = selectToolForIncident(inc, unit);
      if (blockedActionKeys.has(`${unit.id}:${tool}:${inc.id}`)) continue;

      const path = findShortestPath(state, unit.currentDistrictId, inc.districtId, unit.type, {
        avoidUncertain: avoidRisky || unit.type !== 'recon',
        avoidFlooded: unit.type !== 'rescue' && unit.type !== 'recon',
      });
      if (!path.reachable) continue;

      const check = validateToolPolicy(state, tool, {
        unitId: unit.id,
        districtId: inc.districtId,
        incidentId: inc.id,
        resourceCost: {
          ...inc.requiredResources,
          fuel: unit.type === 'recon' ? 0 : path.totalFuelCost,
          battery: unit.type === 'recon' ? path.totalBatteryCost : 0,
        },
        bypassApproval: true,
      });
      if (!check.allowed) continue;

      const scoreCost = path.totalTicks + path.riskScore * 0.08;
      if (scoreCost < bestCost) {
        bestCost = scoreCost;
        bestUnit = unit;
        bestPath = path;
      }
    }

    // High-priority preemption (e.g. Hospital power critical while Engineering Delta is on Comms Tower)
    if (!bestUnit && inc.priorityScore >= 86) {
      const busyCandidate = Object.values(state.units).find(
        (u) =>
          !reservedUnitIds.has(u.id) &&
          inc.requiredUnitTypes.includes(u.type) &&
          (u.status === 'en_route' || u.status === 'operating') &&
          u.assignedIncidentId &&
          u.assignedIncidentId !== inc.id &&
          (state.incidents[u.assignedIncidentId]?.priorityScore ?? 0) + 12 < inc.priorityScore
      );
      if (busyCandidate) {
        const path = findShortestPath(
          state,
          busyCandidate.currentDistrictId,
          inc.districtId,
          busyCandidate.type,
          { avoidUncertain: true, avoidFlooded: busyCandidate.type !== 'rescue' }
        );
        if (path.reachable && busyCandidate.fuel >= path.totalFuelCost + 6) {
          reservedUnitIds.add(busyCandidate.id);
          const prevTitle =
            state.incidents[busyCandidate.assignedIncidentId!]?.title ?? 'lower-priority task';
          actions.push({
            id: `act-reassign-${inc.id}-${state.tick}`,
            tool: 'reassign_unit',
            targetId: inc.id,
            targetLabel: inc.title,
            districtId: inc.districtId,
            unitId: busyCandidate.id,
            unitName: busyCandidate.name,
            incidentId: inc.id,
            routePath: path.districtPath,
            reason: `Priority inversion: reallocating ${busyCandidate.name} from "${prevTitle}" to critical "${inc.title}" (priority ${inc.priorityScore}).`,
            priority: inc.priorityScore,
            resourceCost: {
              ...inc.requiredResources,
              fuel: path.totalFuelCost,
            },
            expectedOutcome: `Reallocate ${busyCandidate.name} to stabilize ${state.districts[inc.districtId].name}`,
            estimatedDuration: path.totalTicks + inc.workRemaining,
            dependencies: inc.dependencies,
            riskLevel: path.riskScore >= 40 ? 'high' : 'moderate',
            verificationCriteria: `Telemetry confirms ${inc.title} stabilization evidence`,
            origin: 'deterministic',
            status: 'planned',
          });
          deferredIncidents.push(`${prevTitle} (preempted for ${inc.title})`);
          continue;
        }
      }
    }

    if (bestUnit && bestPath) {
      reservedUnitIds.add(bestUnit.id);
      const tool = selectToolForIncident(inc, bestUnit);
      actions.push({
        id: `act-${inc.id}-${bestUnit.id}-${state.tick}`,
        tool,
        targetId: inc.id,
        targetLabel: inc.title,
        districtId: inc.districtId,
        unitId: bestUnit.id,
        unitName: bestUnit.name,
        incidentId: inc.id,
        routePath: bestPath.districtPath,
        reason: `Priority ${inc.priorityScore}/100 — ${bestUnit.name} routed via ${bestPath.edgeIds.map((e) => state.routes[e]?.label.split(' ')[0]).join('→') || 'on-site'} (ETA ${bestPath.totalTicks * 2}m).`,
        priority: inc.priorityScore,
        resourceCost: {
          ...inc.requiredResources,
          fuel: bestUnit.type === 'recon' ? 0 : bestPath.totalFuelCost,
          battery: bestUnit.type === 'recon' ? bestPath.totalBatteryCost : 0,
        },
        expectedOutcome: `Complete ${inc.title} at ${state.districts[inc.districtId].name}`,
        estimatedDuration: bestPath.totalTicks + inc.workRemaining,
        dependencies: inc.dependencies,
        riskLevel:
          bestPath.riskScore >= 45
            ? 'high'
            : bestPath.riskScore >= 20
              ? 'moderate'
              : 'low',
        verificationCriteria: `Environmental telemetry verifies completion of ${inc.title}`,
        origin: 'deterministic',
        status: 'planned',
      });
    } else if (inc.status === 'active' && inc.feasibilityScore <= 15) {
      // Dependency synthesis: check if Engineering Delta can clear a blocked adjacent road
      const blockedAdjacent = Object.values(state.routes).find(
        (r) => (r.from === inc.districtId || r.to === inc.districtId) && r.status === 'blocked'
      );
      const eng = state.units.engineering_delta;
      if (
        blockedAdjacent &&
        eng &&
        eng.status === 'idle' &&
        !reservedUnitIds.has(eng.id) &&
        !Object.values(state.incidents).some(
          (other) =>
            other.type === 'route_clearance' &&
            other.targetRouteId === blockedAdjacent.id &&
            other.status !== 'verified' &&
            other.status !== 'failed'
        )
      ) {
        const approachDist =
          blockedAdjacent.from === inc.districtId ? blockedAdjacent.to : blockedAdjacent.from;
        const path = findShortestPath(state, eng.currentDistrictId, approachDist, 'engineering', {
          avoidUncertain: true,
          avoidFlooded: true,
        });
        if (path.reachable && state.resources.engineeringCapacity >= 15) {
          reservedUnitIds.add(eng.id);
          const clearIncId = `inc_clear_${blockedAdjacent.id}_${state.tick}`;
          if (!dryRun) {
            state.incidents[clearIncId] = {
              id: clearIncId,
              title: `Clear ${blockedAdjacent.label}`,
              description: `Clear debris blocking ${blockedAdjacent.label} to restore access to ${state.districts[inc.districtId].name}.`,
              type: 'route_clearance',
              districtId: approachDist,
              targetRouteId: blockedAdjacent.id,
              severity: 82,
              affectedCivilians: 0,
              civiliansProtected: 0,
              timeSensitivity: 84,
              deadlineTick: state.tick + 25,
              infrastructureCriticality: 85,
              requiredUnitTypes: ['engineering'],
              requiredResources: { fuel: path.totalFuelCost, engineeringCapacity: 15 },
              status: 'active',
              assignedUnitId: null,
              workTotal: 3,
              workRemaining: 3,
              dependencies: [],
              priorityScore: 90,
              feasibilityScore: 85,
              retryCount: 0,
              cooldownUntilTick: 0,
              createdAtTick: state.tick,
            };
          }
          actions.push({
            id: `act-clear-${blockedAdjacent.id}-${state.tick}`,
            tool: 'clear_route',
            targetId: clearIncId,
            targetLabel: `Clear ${blockedAdjacent.label}`,
            districtId: approachDist,
            unitId: eng.id,
            unitName: eng.name,
            incidentId: clearIncId,
            routePath: path.districtPath,
            reason: `Dependency resolution: clearing ${blockedAdjacent.label} to unlock blocked access for ${inc.title}.`,
            priority: 90,
            resourceCost: { fuel: path.totalFuelCost, engineeringCapacity: 15 },
            expectedOutcome: `Reopen ${blockedAdjacent.label}`,
            estimatedDuration: path.totalTicks + 3,
            dependencies: [],
            riskLevel: 'moderate',
            verificationCriteria: `Route ${blockedAdjacent.label} status verified as clear`,
            origin: 'deterministic',
            status: 'planned',
          });
        }
      }
    }
  }

  const topAction = actions[0];
  const summary = topAction
    ? `${actions.length} action(s) queued — Lead priority: ${topAction.targetLabel} via ${topAction.unitName}.`
    : prioritized.some((i) => i.status === 'in_progress')
      ? `Monitoring ${prioritized.filter((i) => i.status === 'in_progress').length} active field operation(s) in Vesper.`
      : 'Evaluating remaining objectives and resource constraints.';

  const tradeoffNote =
    deferredIncidents.length > 0
      ? `Deferred/preempted: ${deferredIncidents.join('; ')}.`
      : undefined;

  return { actions, summary, deferredIncidents, tradeoffNote };
}

/**
 * HYBRID STRATEGIC PLANNER (Section 2 & Section 3.3 / 3.4):
 * Fuses validated AI Strategic Decisions into the ACTUAL executable action plan
 * while enforcing every deterministic policy guardrail, logging rejections,
 * feeding rejection feedback into immediate safe adaptation, and preventing
 * plan oscillation.
 */
export function buildHybridPlan(
  state: WorldState,
  aiDecision?: AIStrategicDecision
): PlanBuildOutput {
  const traces: AIProposalDecisionTrace[] = [];

  // Build blocked action keys from repeated policy rejections (anti-looping)
  const rejectionCounts = new Map<string, number>();
  for (const fb of state.rejectionFeedback) {
    if (state.tick - fb.tick <= 12 && fb.unitId && fb.targetId) {
      const k = `${fb.unitId}:${fb.actionType}:${fb.targetId}`;
      rejectionCounts.set(k, (rejectionCounts.get(k) ?? 0) + 1);
    }
  }
  const blockedActionKeys = new Set<string>();
  for (const [k, count] of rejectionCounts.entries()) {
    if (count >= 2) blockedActionKeys.add(k);
  }

  // Baseline deterministic reference plan (truly side-effect-free when AI decision is present)
  const deterministicBaseline = buildDeterministicPlan(state, {
    blockedActionKeys,
    dryRun: Boolean(aiDecision),
  });

  if (!aiDecision) {
    // Pure deterministic fallback path
    const sig = computePlanSignature(deterministicBaseline.actions);
    const oscillationDetected = checkAndRecordOscillation(state, sig);

    for (const act of deterministicBaseline.actions.slice(0, 3)) {
      traces.push({
        id: `tr-det-${state.tick}-${act.unitId}-${act.targetId}`,
        tick: state.tick,
        simTime: formatSimTime(state.tick),
        source: 'deterministic',
        proposalSummary: `${act.tool} (${act.unitName} → ${act.targetLabel})`,
        actionType: act.tool,
        unitId: act.unitId,
        targetId: act.targetId,
        rationale: act.reason,
        policyStatus: 'validated',
        executionStatus: 'pending',
        verificationStatus: 'pending',
        differsFromDeterministic: false,
        incidentId: act.incidentId,
      });
    }

    return {
      actions: deterministicBaseline.actions,
      summary: deterministicBaseline.summary,
      deferredIncidents: deterministicBaseline.deferredIncidents,
      tradeoffNote: deterministicBaseline.tradeoffNote,
      aiAlteredPlan: false,
      traces,
      oscillationDetected,
    };
  }

  // --- HYBRID AI + DETERMINISTIC POLICY GATEWAY FUSION ---
  const grounded = groundAndValidateAIDecision(aiDecision, state);
  let aiAlteredPlan = false;

  // Record any hallucinated IDs rejected by entity grounding
  if (grounded.hallucinationErrors.length > 0) {
    state.aiInfluence.hallucinationRejections += grounded.hallucinationErrors.length;
    state.metrics.invalidActionsRejected += grounded.hallucinationErrors.length;
    for (const hErr of grounded.hallucinationErrors) {
      pushActivity(state, {
        category: 'safety',
        severity: 'warning',
        code: 'AI_HALLUCINATION_REJECTED',
        message: `Policy Gateway blocked hallucinated AI reference: ${hErr}`,
        result: 'REJECTED',
      });
      appendAuditRecord(state.auditLog, {
        simTick: state.tick,
        agentCycle: state.agentCycle,
        eventType: 'AI_PROPOSAL_REJECTED',
        observation: hErr,
        decision: 'Reject hallucinated entity reference in AI proposal',
        action: 'validate_ai_decision',
        target: 'ENTITY_GROUNDING',
        assignedUnit: 'POLICY_GATEWAY',
        resourcesBefore: state.resources,
        resourcesAfter: state.resources,
        result: 'rejected',
        verification: 'Entity grounding invariant enforced',
        failureDetails: hErr,
        planVersion: state.currentPlan.version,
      });
    }
  }

  // 1. Apply validated AI priority changes (actually alters priority ranking!)
  for (const pc of grounded.validPriorityChanges) {
    const inc = state.incidents[pc.incident_id];
    if (inc && inc.status !== 'verified' && inc.status !== 'failed') {
      inc.aiPriorityOverride = pc.priority;
      inc.aiPriorityReason = pc.reason;
      aiAlteredPlan = true;
    }
  }
  if (grounded.validPriorityChanges.length > 0) {
    evaluateIncidentPriorities(state);
  }

  // 2. Apply validated AI deferred objectives (unless hospital ICU is critically <25%)
  const deferredByAI = new Set<string>();
  const deferredLabels: string[] = [];
  for (const def of grounded.validDeferrals) {
    const inc = state.incidents[def.incident_id];
    if (!inc || inc.status === 'verified' || inc.status === 'failed') continue;
    const isHospitalImminent =
      inc.districtId === 'north_hospital' &&
      (state.districts.north_hospital?.backupPowerPct ?? 100) <= 25;
    if (isHospitalImminent) {
      // Safety invariant: cannot defer imminent ICU failure
      continue;
    }
    if (inc.status === 'active') {
      inc.status = 'deferred';
      deferredByAI.add(inc.id);
      deferredLabels.push(`${inc.title} (AI deferred: ${def.reason})`);
      aiAlteredPlan = true;
      traces.push({
        id: `tr-defer-${state.tick}-${inc.id}`,
        tick: state.tick,
        simTime: formatSimTime(state.tick),
        source: 'gemini_ai',
        proposalSummary: `Defer ${inc.title}`,
        actionType: 'defer_objective',
        targetId: inc.id,
        rationale: def.reason,
        policyStatus: 'validated',
        executionStatus: 'completed',
        verificationStatus: 'not_applicable',
        differsFromDeterministic: deterministicBaseline.actions.some((a) => a.incidentId === inc.id),
        deterministicAlternative: deterministicBaseline.actions.find((a) => a.incidentId === inc.id)
          ? `Deterministic would dispatch immediately`
          : undefined,
        incidentId: inc.id,
      });
    }
  }

  // 3. Evaluate & adopt valid AI-proposed actions; log & adapt rejected ones!
  const finalActions: PlanAction[] = [];
  const reservedUnitIds = new Set<string>();
  const assignedIncidentIds = new Set<string>();

  for (const chk of grounded.checkedActions) {
    state.aiInfluence.totalProposals += 1;
    const prop = chk.proposal;
    const detMatch = deterministicBaseline.actions.find((a) => a.unitId === prop.unit_id);

    if (!chk.allowed || !chk.resolvedDistrictId) {
      // Policy Gateway REJECTED this AI proposal -> log, record feedback, and adapt!
      state.aiInfluence.rejectedProposals += 1;
      if (!chk.hallucinated) {
        state.metrics.invalidActionsRejected += 1;
      }

      const rejectReason = chk.reason ?? 'Rejected by deterministic policy gateway.';
      pushActivity(state, {
        category: 'safety',
        severity: 'warning',
        code: 'AI_PROPOSAL_REJECTED',
        message: `Gateway rejected AI proposal (${prop.action_type} ${prop.unit_id} → ${prop.target_id}): ${rejectReason}`,
        relatedUnitId: state.units[prop.unit_id]?.id,
        relatedIncidentId: chk.resolvedIncidentId,
        result: 'REJECTED',
      });

      appendAuditRecord(state.auditLog, {
        simTick: state.tick,
        agentCycle: state.agentCycle,
        eventType: 'AI_PROPOSAL_REJECTED',
        observation: `AI proposed ${prop.action_type} for ${prop.unit_id} -> ${prop.target_id}`,
        decision: 'Policy gateway rejected unsafe or infeasible AI proposal',
        action: chk.tool,
        target: prop.target_id,
        assignedUnit: prop.unit_id,
        resourcesBefore: state.resources,
        resourcesAfter: state.resources,
        result: 'rejected',
        verification: 'Deterministic guardrail enforced',
        failureDetails: rejectReason,
        planVersion: state.currentPlan.version,
      });

      // --- REAL REJECTION FEEDBACK ADAPTATION LOOP (Section 3.4) ---
      const adapted = attemptRejectionAdaptation(
        state,
        chk,
        rejectReason,
        reservedUnitIds,
        assignedIncidentIds
      );

      state.rejectionFeedback.unshift({
        tick: state.tick,
        unitId: prop.unit_id,
        targetId: prop.target_id,
        actionType: prop.action_type,
        reason: rejectReason,
        adapted: Boolean(adapted),
        adaptedSummary: adapted ? `${adapted.tool}: ${adapted.unitName} → ${adapted.targetLabel}` : undefined,
      });
      if (state.rejectionFeedback.length > 20) state.rejectionFeedback.length = 20;

      if (adapted) {
        state.aiInfluence.adaptedFromRejection += 1;
        reservedUnitIds.add(adapted.unitId);
        if (adapted.incidentId) assignedIncidentIds.add(adapted.incidentId);
        finalActions.push(adapted);

        pushActivity(state, {
          category: 'recovery',
          severity: 'info',
          code: 'REJECTION_FEEDBACK_ADAPTED',
          message: `Agent adapted to gateway rejection: substituted ${adapted.unitName} (${adapted.tool.replace(/_/g, ' ')}) → ${adapted.targetLabel}.`,
          relatedUnitId: adapted.unitId,
          relatedIncidentId: adapted.incidentId,
          result: 'ADAPTED',
        });
      }

      traces.push({
        id: `tr-ai-rej-${state.tick}-${prop.unit_id}-${prop.target_id}`,
        tick: state.tick,
        simTime: formatSimTime(state.tick),
        source: 'gemini_ai',
        proposalSummary: `${prop.action_type} (${prop.unit_id} → ${prop.target_id}${prop.route_preference ? ` via ${prop.route_preference}` : ''})`,
        actionType: prop.action_type,
        unitId: prop.unit_id,
        targetId: prop.target_id,
        rationale: prop.rationale,
        policyStatus: adapted ? 'adapted' : 'rejected',
        policyReason: rejectReason,
        adaptedActionSummary: adapted
          ? `${adapted.tool} (${adapted.unitName} → ${adapted.targetLabel})`
          : undefined,
        executionStatus: adapted ? 'pending' : 'skipped',
        verificationStatus: adapted ? 'pending' : 'not_applicable',
        differsFromDeterministic: true,
        deterministicAlternative: detMatch
          ? `${detMatch.tool} (${detMatch.unitName} → ${detMatch.targetLabel})`
          : undefined,
        incidentId: adapted?.incidentId ?? chk.resolvedIncidentId,
      });
      continue;
    }

    // Skip if unit or incident already reserved in this plan
    if (reservedUnitIds.has(prop.unit_id)) continue;
    if (chk.resolvedIncidentId && assignedIncidentIds.has(chk.resolvedIncidentId)) continue;

    const unit = state.units[prop.unit_id];
    const path = findShortestPath(
      state,
      unit.currentDistrictId,
      chk.resolvedDistrictId,
      unit.type,
      {
        avoidUncertain: unit.type !== 'recon',
        avoidFlooded: unit.type !== 'rescue' && unit.type !== 'recon',
        preferredRouteId: chk.preferredRouteId,
        avoidRouteIds: chk.avoidRouteIds,
      }
    );
    if (!path.reachable) continue;

    const inc = chk.resolvedIncidentId ? state.incidents[chk.resolvedIncidentId] : undefined;
    const routeObj = chk.resolvedRouteId ? state.routes[chk.resolvedRouteId] : undefined;
    const targetLabel = inc
      ? inc.title
      : routeObj
        ? `Verify ${routeObj.label}`
        : state.districts[chk.resolvedDistrictId]?.name ?? prop.target_id;

    const normalizedPriority =
      prop.priority <= 10 ? Math.max(50, 102 - prop.priority * 6) : Math.round(prop.priority);

    const planAct: PlanAction = {
      id: `act-ai-${prop.unit_id}-${prop.target_id}-${state.tick}`,
      tool: chk.tool,
      targetId: prop.target_id,
      targetLabel,
      districtId: chk.resolvedDistrictId,
      unitId: unit.id,
      unitName: unit.name,
      incidentId: chk.resolvedIncidentId,
      routePath: path.districtPath,
      preferredRouteId: chk.preferredRouteId,
      avoidRouteIds: chk.avoidRouteIds,
      reason: `[AI Strategy] ${prop.rationale}`,
      priority: normalizedPriority,
      resourceCost: {
        ...(inc?.requiredResources ?? {}),
        ...prop.estimated_resource_cost,
        fuel: unit.type === 'recon' ? 0 : path.totalFuelCost,
        battery: unit.type === 'recon' ? path.totalBatteryCost : 0,
      },
      expectedOutcome: prop.expected_outcome,
      estimatedDuration: path.totalTicks + (inc?.workRemaining ?? 2),
      dependencies: prop.dependencies,
      riskLevel: normalizeRiskLevel(prop.risk_level),
      verificationCriteria:
        prop.verification_conditions.join('; ') ||
        `Environmental telemetry confirms ${targetLabel}`,
      origin: 'gemini_ai',
      status: 'planned',
    };

    const differs =
      !detMatch ||
      detMatch.targetId !== planAct.targetId ||
      detMatch.tool !== planAct.tool ||
      (Boolean(planAct.preferredRouteId) &&
        detMatch.routePath.join('>') !== planAct.routePath.join('>'));

    if (differs) {
      aiAlteredPlan = true;
      state.aiInfluence.alteredExecutionCount += 1;
    }

    state.aiInfluence.validatedProposals += 1;
    reservedUnitIds.add(unit.id);
    if (chk.resolvedIncidentId) assignedIncidentIds.add(chk.resolvedIncidentId);
    finalActions.push(planAct);

    traces.push({
      id: `tr-ai-ok-${state.tick}-${unit.id}-${prop.target_id}`,
      tick: state.tick,
      simTime: formatSimTime(state.tick),
      source: 'gemini_ai',
      proposalSummary: `${prop.action_type} (${unit.name} → ${targetLabel}${chk.preferredRouteId ? ` via ${chk.preferredRouteId}` : ''})`,
      actionType: prop.action_type,
      unitId: unit.id,
      targetId: prop.target_id,
      rationale: prop.rationale,
      policyStatus: 'validated',
      executionStatus: 'pending',
      verificationStatus: 'pending',
      differsFromDeterministic: differs,
      deterministicAlternative:
        differs && detMatch
          ? `${detMatch.tool} (${detMatch.unitName} → ${detMatch.targetLabel})`
          : undefined,
      incidentId: chk.resolvedIncidentId,
    });
  }

  // 4. Fill remaining idle capable units with valid deterministic actions for non-deferred incidents
  const supplemental = buildDeterministicPlan(state, {
    reservedUnitIds,
    skipIncidentIds: new Set([...deferredByAI, ...assignedIncidentIds]),
    blockedActionKeys,
  });

  for (const supAct of supplemental.actions) {
    if (!reservedUnitIds.has(supAct.unitId)) {
      reservedUnitIds.add(supAct.unitId);
      finalActions.push(supAct);
    }
  }

  // Sort final actions by priority descending
  finalActions.sort((a, b) => b.priority - a.priority);

  const sig = computePlanSignature(finalActions);
  const oscillationDetected = checkAndRecordOscillation(state, sig);

  const tradeoffParts: string[] = [];
  for (const t of aiDecision.tradeoffs) {
    tradeoffParts.push(`${t.decision} over ${t.alternative} (${t.reason})`);
  }
  if (deferredLabels.length > 0) {
    tradeoffParts.push(`Deferred: ${deferredLabels.join('; ')}`);
  }

  return {
    actions: finalActions,
    summary: aiDecision.situation_summary,
    strategicObjective: aiDecision.strategic_objective,
    deferredIncidents: [...deferredLabels, ...supplemental.deferredIncidents],
    tradeoffNote: tradeoffParts.length > 0 ? tradeoffParts.join(' | ') : supplemental.tradeoffNote,
    aiAlteredPlan,
    traces,
    oscillationDetected,
  };
}

/**
 * Real rejection-feedback adaptation (Section 3.4):
 * When the Policy Gateway rejects an AI proposal (e.g., blocked/conflicting route,
 * busy/disabled unit, or insufficient fuel), the agent inspects the rejection reason
 * and synthesizes a policy-valid alternative (recon inspection, detour corridor, or substitute unit).
 */
function attemptRejectionAdaptation(
  state: WorldState,
  chk: ReturnType<typeof groundAndValidateAIDecision>['checkedActions'][number],
  rejectReason: string,
  reservedUnitIds: Set<string>,
  assignedIncidentIds: Set<string>
): PlanAction | null {
  const lower = rejectReason.toLowerCase();

  // Case A: Route blocked or conflicting/unverified -> if an uncertain route exists and Recon Echo is idle, dispatch Echo to inspect!
  if (
    lower.includes('blocked') ||
    lower.includes('conflicting') ||
    lower.includes('unverified') ||
    lower.includes('route')
  ) {
    const uncertainRoute =
      (chk.preferredRouteId &&
        state.routes[chk.preferredRouteId] &&
        (state.routes[chk.preferredRouteId].status === 'uncertain' ||
          state.routes[chk.preferredRouteId].intelConfidence === 'conflicting')
        ? state.routes[chk.preferredRouteId]
        : Object.values(state.routes).find(
            (r) => r.status === 'uncertain' || r.intelConfidence === 'conflicting'
          ));

    const recon = state.units.recon_echo;
    if (uncertainRoute && recon && recon.status === 'idle' && !reservedUnitIds.has(recon.id)) {
      const targetDistId =
        recon.currentDistrictId === uncertainRoute.from ? uncertainRoute.to : uncertainRoute.from;
      const reconPath = findShortestPath(state, recon.currentDistrictId, targetDistId, 'recon');
      if (reconPath.reachable && recon.battery >= reconPath.totalBatteryCost) {
        return {
          id: `act-adapt-recon-${uncertainRoute.id}-${state.tick}`,
          tool: 'inspect_with_recon',
          targetId: uncertainRoute.id,
          targetLabel: `Verify ${uncertainRoute.label}`,
          districtId: targetDistId,
          unitId: recon.id,
          unitName: recon.name,
          routePath: reconPath.districtPath,
          reason: `Adapted after gateway rejection (${rejectReason}): deploying Aerial Recon Echo to inspect ${uncertainRoute.label} before committing ground units.`,
          priority: 96,
          resourceCost: { battery: reconPath.totalBatteryCost },
          expectedOutcome: `Verify passability of ${uncertainRoute.label}`,
          estimatedDuration: reconPath.totalTicks + 1,
          dependencies: [],
          riskLevel: 'moderate',
          verificationCriteria: `Route ${uncertainRoute.label} verified by aerial recon`,
          origin: 'policy_adapted',
          status: 'planned',
        };
      }
    }

    // Otherwise try routing the SAME unit around the blocked preferred route!
    const unit = state.units[chk.proposal.unit_id];
    const inc = chk.resolvedIncidentId ? state.incidents[chk.resolvedIncidentId] : undefined;
    if (
      unit &&
      unit.status === 'idle' &&
      !reservedUnitIds.has(unit.id) &&
      chk.resolvedDistrictId &&
      (!inc || !assignedIncidentIds.has(inc.id))
    ) {
      const altPath = findShortestPath(
        state,
        unit.currentDistrictId,
        chk.resolvedDistrictId,
        unit.type,
        {
          avoidUncertain: unit.type !== 'recon',
          avoidFlooded: unit.type !== 'rescue' && unit.type !== 'recon',
          avoidRouteIds: chk.preferredRouteId ? [chk.preferredRouteId] : undefined,
        }
      );
      if (altPath.reachable) {
        const subTool = inc ? selectToolForIncident(inc, unit) : chk.tool;
        const recheck = validateToolPolicy(state, subTool, {
          unitId: unit.id,
          districtId: chk.resolvedDistrictId,
          incidentId: inc?.id,
          resourceCost: {
            ...(inc?.requiredResources ?? {}),
            fuel: unit.type === 'recon' ? 0 : altPath.totalFuelCost,
            battery: unit.type === 'recon' ? altPath.totalBatteryCost : 0,
          },
          avoidRouteIds: chk.preferredRouteId ? [chk.preferredRouteId] : undefined,
          bypassApproval: true,
        });
        if (recheck.allowed) {
          return {
            id: `act-adapt-detour-${unit.id}-${state.tick}`,
            tool: subTool,
            targetId: inc?.id ?? chk.resolvedDistrictId,
            targetLabel: inc?.title ?? state.districts[chk.resolvedDistrictId]?.name ?? chk.resolvedDistrictId,
            districtId: chk.resolvedDistrictId,
            unitId: unit.id,
            unitName: unit.name,
            incidentId: inc?.id,
            routePath: altPath.districtPath,
            avoidRouteIds: chk.preferredRouteId ? [chk.preferredRouteId] : undefined,
            reason: `Adapted after gateway rejection: rerouted ${unit.name} via verified safe corridor ${altPath.edgeIds.map((e) => state.routes[e]?.label.split(' ')[0]).join('→')}.`,
            priority: Math.max(70, Math.round(inc?.priorityScore ?? 80)),
            resourceCost: {
              ...(inc?.requiredResources ?? {}),
              fuel: unit.type === 'recon' ? 0 : altPath.totalFuelCost,
              battery: unit.type === 'recon' ? altPath.totalBatteryCost : 0,
            },
            expectedOutcome: `Reach ${state.districts[chk.resolvedDistrictId]?.name} via safe detour`,
            estimatedDuration: altPath.totalTicks + (inc?.workRemaining ?? 2),
            dependencies: inc?.dependencies ?? [],
            riskLevel: altPath.riskScore >= 40 ? 'high' : 'moderate',
            verificationCriteria: `Telemetry confirms ${inc?.title ?? chk.resolvedDistrictId}`,
            origin: 'policy_adapted',
            status: 'planned',
          };
        }
      }
    }
  }

  // Case B: Unit disabled / busy / incompatible -> try unit substitution!
  if (
    chk.resolvedIncidentId &&
    state.incidents[chk.resolvedIncidentId] &&
    !assignedIncidentIds.has(chk.resolvedIncidentId)
  ) {
    const inc = state.incidents[chk.resolvedIncidentId];
    for (const subUnit of Object.values(state.units)) {
      if (subUnit.id === chk.proposal.unit_id) continue;
      if (reservedUnitIds.has(subUnit.id) || subUnit.status !== 'idle') continue;
      if (!inc.requiredUnitTypes.includes(subUnit.type)) continue;
      const subTool = selectToolForIncident(inc, subUnit);
      const path = findShortestPath(state, subUnit.currentDistrictId, inc.districtId, subUnit.type, {
        avoidUncertain: subUnit.type !== 'recon',
        avoidFlooded: subUnit.type !== 'rescue' && subUnit.type !== 'recon',
      });
      if (!path.reachable) continue;
      const recheck = validateToolPolicy(state, subTool, {
        unitId: subUnit.id,
        districtId: inc.districtId,
        incidentId: inc.id,
        resourceCost: {
          ...inc.requiredResources,
          fuel: subUnit.type === 'recon' ? 0 : path.totalFuelCost,
          battery: subUnit.type === 'recon' ? path.totalBatteryCost : 0,
        },
        bypassApproval: true,
      });
      if (recheck.allowed) {
        return {
          id: `act-adapt-sub-${subUnit.id}-${inc.id}-${state.tick}`,
          tool: subTool,
          targetId: inc.id,
          targetLabel: inc.title,
          districtId: inc.districtId,
          unitId: subUnit.id,
          unitName: subUnit.name,
          incidentId: inc.id,
          routePath: path.districtPath,
          reason: `Adapted after gateway rejection (${rejectReason}): substituted capable unit ${subUnit.name}.`,
          priority: Math.max(70, Math.round(inc.priorityScore)),
          resourceCost: {
            ...inc.requiredResources,
            fuel: subUnit.type === 'recon' ? 0 : path.totalFuelCost,
            battery: subUnit.type === 'recon' ? path.totalBatteryCost : 0,
          },
          expectedOutcome: `Complete ${inc.title} using substitute unit ${subUnit.name}`,
          estimatedDuration: path.totalTicks + inc.workRemaining,
          dependencies: inc.dependencies,
          riskLevel: path.riskScore >= 40 ? 'high' : 'moderate',
          verificationCriteria: `Telemetry confirms ${inc.title}`,
          origin: 'policy_adapted',
          status: 'planned',
        };
      }
    }
  }

  return null;
}

/**
 * Plan signature anti-oscillation tracker (Section 7).
 * Detects when the exact same non-empty plan signature repeats >= 3 times
 * inside the last 6 replans without resolving the underlying blocker.
 */
function checkAndRecordOscillation(state: WorldState, signature: string): boolean {
  if (signature === 'EMPTY') return false;
  state.recentPlanSignatures.push(signature);
  if (state.recentPlanSignatures.length > 8) {
    state.recentPlanSignatures.shift();
  }
  const occurrences = state.recentPlanSignatures.filter((s) => s === signature).length;
  if (occurrences >= 3) {
    state.planOscillationCount += 1;
    pushActivity(state, {
      category: 'safety',
      severity: 'warning',
      code: 'PLAN_OSCILLATION_DETECTED',
      message: `Anti-loop guard detected repeating plan signature (${occurrences}×). Deferring oscillating target and forcing alternative strategy.`,
      result: 'MITIGATED',
    });
    appendAuditRecord(state.auditLog, {
      simTick: state.tick,
      agentCycle: state.agentCycle,
      eventType: 'PLAN_OSCILLATION_DETECTED',
      observation: `Repeated identical plan signature detected ${occurrences} times: ${signature}`,
      decision: 'Trigger anti-oscillation cooldown to prevent infinite replan loop',
      action: 'anti_oscillation_guard',
      target: signature.slice(0, 80),
      assignedUnit: 'ORCHESTRATOR',
      resourcesBefore: state.resources,
      resourcesAfter: state.resources,
      result: 'recorded',
      verification: 'Anti-loop protection active',
      planVersion: state.currentPlan.version,
    });
    return true;
  }
  return false;
}
