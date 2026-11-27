import type {
  Incident,
  OperationalUnit,
  PlanAction,
  ToolName,
  WorldState,
} from '../../shared/types';
import { validateToolPolicy } from '../policy/guardrails';
import { findShortestPath } from '../simulation/graph';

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

export function evaluateIncidentPriorities(state: WorldState): Incident[] {
  const directives = state.directives.filter((d) => d.active);
  const avoidRisky = directives.some((d) => d.parsedIntent === 'avoid_risky_routes');

  const activeIncidents = Object.values(state.incidents).filter(
    (inc) => inc.status === 'active' || inc.status === 'in_progress' || inc.status === 'deferred'
  );

  for (const inc of activeIncidents) {
    const dist = state.districts[inc.districtId];
    // Civilian danger normalized 0..100
    const civilianDanger = Math.min(
      100,
      Math.round((inc.affectedCivilians / 200) * 65 + (dist?.floodLevel ?? 0) * 0.35)
    );

    // Dynamic urgency boost as deadline approaches
    const ticksLeft = Math.max(1, inc.deadlineTick - state.tick);
    const urgencyBoost = ticksLeft <= 12 ? 18 : ticksLeft <= 22 ? 8 : 0;
    const effectiveTimeSensitivity = Math.min(100, inc.timeSensitivity + urgencyBoost);

    // Feasibility score (0..100): check if a capable unit exists and route + resources are viable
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

    // Hospital critical power surge override
    if (
      inc.type === 'power_restoration' &&
      inc.districtId === 'north_hospital' &&
      (state.districts.north_hospital?.backupPowerPct ?? 100) <= 25
    ) {
      score += 24;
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
  // Check dependencies
  for (const depId of inc.dependencies) {
    if (state.incidents[depId]?.status !== 'verified') return 10;
  }

  // Check global supplies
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
    const fuelOk = unit.type === 'recon'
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

export function buildDeterministicPlan(state: WorldState): {
  actions: PlanAction[];
  summary: string;
  deferredIncidents: string[];
  tradeoffNote?: string;
} {
  const prioritized = evaluateIncidentPriorities(state);
  const actions: PlanAction[] = [];
  const reservedUnitIds = new Set<string>();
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
        status: 'planned',
      });
    }
  }

  // 2. Plan actions for prioritized incidents
  for (const inc of prioritized) {
    if (inc.status === 'verified' || inc.status === 'failed') continue;
    if (inc.cooldownUntilTick > state.tick) continue;

    // Crisis Mode: defer low-priority tasks when high-severity threats remain
    const hasHighCrisis = prioritized.some(
      (other) => other.status !== 'verified' && (other.severity >= 85 || other.districtId === 'north_hospital')
    );
    if (
      state.mode === 'crisis' &&
      hasHighCrisis &&
      inc.severity < 72 &&
      inc.infrastructureCriticality < 80
    ) {
      inc.status = 'deferred';
      deferredIncidents.push(inc.title);
      continue;
    }

    // Check resource availability explicitly (don't pretend impossible objectives can be run)
    if ((inc.requiredResources.medicalSupplies ?? 0) > state.resources.medicalSupplies) {
      deferredIncidents.push(`${inc.title} (insufficient medical supplies)`);
      continue;
    }
    if ((inc.requiredResources.engineeringCapacity ?? 0) > state.resources.engineeringCapacity) {
      deferredIncidents.push(`${inc.title} (insufficient engineering capacity)`);
      continue;
    }

    // Skip if already actively assigned to a healthy unit whose route is still valid
    if (inc.status === 'in_progress' && inc.assignedUnitId) {
      const assignedUnit = state.units[inc.assignedUnitId];
      if (assignedUnit && assignedUnit.status !== 'disabled' && assignedUnit.status !== 'idle') {
        // Exception: Crisis/Critical Hospital priority preemption!
        // If Hospital Power is critical (<=25%) and Engineering Delta is working on a lower-priority task, reassign it!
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

      const path = findShortestPath(state, unit.currentDistrictId, inc.districtId, unit.type, {
        avoidUncertain: avoidRisky || unit.type !== 'recon',
        avoidFlooded: unit.type !== 'rescue' && unit.type !== 'recon',
      });
      if (!path.reachable) continue;

      const tool = selectToolForIncident(inc, unit);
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

    // Check for high-priority preemption (e.g. Hospital power dropped critical while Engineering Delta is on Comms Tower)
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
          const prevTitle = state.incidents[busyCandidate.assignedIncidentId!]?.title ?? 'lower-priority task';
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
        status: 'planned',
      });
    } else if (inc.status === 'active' && inc.feasibilityScore <= 15) {
      // Check if an engineering unit can clear a blocked route leading to this unreachable incident!
      const blockedAdjacent = Object.values(state.routes).find(
        (r) => (r.from === inc.districtId || r.to === inc.districtId) && r.status === 'blocked'
      );
      const eng = state.units.engineering_delta;
      if (blockedAdjacent && eng && eng.status === 'idle' && !reservedUnitIds.has(eng.id)) {
        const approachDist =
          blockedAdjacent.from === inc.districtId ? blockedAdjacent.to : blockedAdjacent.from;
        const path = findShortestPath(state, eng.currentDistrictId, approachDist, 'engineering', {
          avoidUncertain: true,
          avoidFlooded: true,
        });
        if (path.reachable && state.resources.engineeringCapacity >= 15) {
          reservedUnitIds.add(eng.id);
          const clearIncId = `inc_clear_${blockedAdjacent.id}_${state.tick}`;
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
