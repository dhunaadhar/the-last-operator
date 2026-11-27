import type {
  DisruptionType,
  Incident,
  MissionReport,
  OperationalUnit,
  ScoreBreakdown,
  WorldState,
} from '../../shared/types';
import { appendAuditRecord, verifyAuditChain } from '../audit/hashChain';
import { pushActivity } from '../tools/gateway';
import { findEdgeBetween } from './graph';
import { formatSimTime } from './scenarios';
import { popDueHiddenEvents } from './unknownCrisis';

export function computeMetrics(state: WorldState): void {
  const incidents = Object.values(state.incidents);
  const completed = incidents.filter((i) => i.status === 'verified');
  const failed = incidents.filter((i) => i.status === 'failed');
  const deferred = incidents.filter((i) => i.status === 'deferred');
  const remaining = incidents.filter(
    (i) => i.status !== 'verified' && i.status !== 'failed'
  );

  const totalCivilians = incidents.reduce((sum, i) => sum + i.affectedCivilians, 0);
  const civiliansProtected = incidents.reduce((sum, i) => sum + i.civiliansProtected, 0);
  const civiliansAtRisk = Math.max(0, totalCivilians - civiliansProtected);

  const criticalInfraDistricts = ['north_hospital', 'comms_tower', 'power_station'];
  const infraRestored = criticalInfraDistricts.filter((id) => {
    const d = state.districts[id];
    if (!d) return false;
    if (id === 'north_hospital') return (d.backupPowerPct ?? 0) >= 85 && d.infrastructureHealth >= 80;
    if (id === 'comms_tower') return d.commsIntegrity >= 85;
    return d.infrastructureHealth >= 80;
  }).length;

  const init = state.initialResources;
  const cur = state.resources;
  const fuelUsed = Math.max(0, init.fuel - cur.fuel) / Math.max(1, init.fuel);
  const medUsed = Math.max(0, init.medicalSupplies - cur.medicalSupplies) / Math.max(1, init.medicalSupplies);
  const engUsed = Math.max(0, init.engineeringCapacity - cur.engineeringCapacity) / Math.max(1, init.engineeringCapacity);
  const resourcesConsumedPct = Math.round(((fuelUsed + medUsed + engUsed) / 3) * 100);

  const verificationRatePct =
    state.metrics.verificationsAttempted > 0
      ? Math.round((state.metrics.verificationsPassed / state.metrics.verificationsAttempted) * 100)
      : 100;

  const missionCompletionPct =
    incidents.length > 0 ? Math.round((completed.length / incidents.length) * 100) : 0;

  // Transparent, documented mission effectiveness score (0..100)
  const civilianProtection =
    totalCivilians > 0 ? Math.round((civiliansProtected / totalCivilians) * 30) : 30;
  const objectiveCompletion =
    incidents.length > 0 ? Math.round((completed.length / incidents.length) * 25) : 0;
  const infrastructureRecovery = Math.round((infraRestored / criticalInfraDistricts.length) * 15);
  const resourceEfficiency = Math.max(
    0,
    Math.min(10, Math.round(10 - Math.max(0, resourcesConsumedPct - 55) * 0.18))
  );
  const operationalReliability = Math.max(
    0,
    Math.min(10, 10 - state.metrics.failedActions * 2 - failed.length * 3)
  );
  const recoveredCount = state.recoveryEvents.filter((r) => r.status === 'recovered').length;
  const recoveryEffectiveness =
    state.recoveryEvents.length === 0
      ? completed.length > 0
        ? 8
        : 0
      : Math.min(10, Math.round((recoveredCount / state.recoveryEvents.length) * 10));

  const scoreBreakdown: ScoreBreakdown = {
    civilianProtection,
    objectiveCompletion,
    infrastructureRecovery,
    resourceEfficiency,
    operationalReliability,
    recoveryEffectiveness,
    totalScore: Math.min(
      100,
      civilianProtection +
        objectiveCompletion +
        infrastructureRecovery +
        resourceEfficiency +
        operationalReliability +
        recoveryEffectiveness
    ),
  };

  state.metrics = {
    ...state.metrics,
    objectivesCompleted: completed.length,
    objectivesRemaining: remaining.length,
    objectivesFailed: failed.length,
    objectivesDeferred: deferred.length,
    civiliansProtected,
    civiliansAtRisk,
    infrastructureRestored: infraRestored,
    infrastructureTotal: criticalInfraDistricts.length,
    resourcesConsumedPct,
    recoveriesSucceeded: recoveredCount,
    verificationRatePct,
    missionCompletionPct,
    scoreBreakdown,
  };
}

export function stepSimulationEnvironment(state: WorldState): {
  disruptedUnitIds: string[];
  completedIncidentIds: string[];
  environmentalAlerts: string[];
} {
  const disruptedUnitIds: string[] = [];
  const completedIncidentIds: string[] = [];
  const environmentalAlerts: string[] = [];

  if (state.killSwitch.active || state.paused || !state.running) {
    return { disruptedUnitIds, completedIncidentIds, environmentalAlerts };
  }

  state.tick += 1;

  // 1. Trigger scripted external disruptions for THE PLAN COLLAPSES preset
  if (state.scenarioId === 'the_plan_collapses') {
    runScriptedCollapseEvents(state, environmentalAlerts);
  }

  // 1b. Trigger hidden dynamic events for UNKNOWN CRISIS mode (strictly isolated from agent)
  if (state.scenarioId === 'unknown_crisis') {
    const dueHidden = popDueHiddenEvents(state);
    for (const ev of dueHidden) {
      const msg = injectDisruption(state, ev.type, 'UNKNOWN_CRISIS', {
        routeId: ev.targetRouteId,
        unitId: ev.targetUnitId,
        districtId: ev.targetDistrictId,
      });
      environmentalAlerts.push(msg);
      if (state.unknownCrisisMeta) {
        state.unknownCrisisMeta.observedEventCount += 1;
      }
    }
  }

  // 2. Chaos Injection automatic disruptor
  if (state.chaosMode.enabled && state.tick >= state.chaosMode.nextTriggerTick) {
    const pool: DisruptionType[] = [
      'block_road',
      'expand_flood',
      'conflicting_intel',
      'critical_power_failure',
      'supply_shortage',
      'comms_outage',
      'storm_intensification',
      'infrastructure_degradation',
      'civilian_population_shift',
    ];
    const idx = (state.seed + state.chaosMode.eventsTriggered * 3 + state.tick) % pool.length;
    const chosen = pool[idx];
    const msg = injectDisruption(state, chosen, 'CHAOS_INJECTOR');
    environmentalAlerts.push(msg);
    state.chaosMode.eventsTriggered += 1;
    state.chaosMode.nextTriggerTick = state.tick + state.chaosMode.intervalTicks;
  }

  // 3. Natural environmental progression (hospital power drain, flood rise, deadlines)
  const hospital = state.districts.north_hospital;
  const hospitalPowerInc = state.incidents.inc_hospital_power;
  if (
    hospital &&
    hospital.backupPowerPct !== undefined &&
    hospitalPowerInc &&
    hospitalPowerInc.status !== 'verified'
  ) {
    const drain = state.stormIntensity >= 4 ? 2.2 : 1.1;
    hospital.backupPowerPct = Math.max(4, Number((hospital.backupPowerPct - drain).toFixed(1)));
    if (hospital.backupPowerPct <= 25 && hospitalPowerInc.severity < 98) {
      hospitalPowerInc.severity = 98;
      hospitalPowerInc.timeSensitivity = 98;
      environmentalAlerts.push('North Hospital backup power dropped to critical threshold (<25%).');
    }
  }

  const riverside = state.districts.riverside;
  const riversideInc = state.incidents.inc_riverside_evac;
  if (riverside && riversideInc && riversideInc.status !== 'verified') {
    riverside.floodLevel = Math.min(98, Number((riverside.floodLevel + 0.6 * state.stormIntensity * 0.5).toFixed(1)));
    if (riverside.floodLevel >= 80 && riversideInc.severity < 94) {
      riversideInc.severity = 94;
      riversideInc.timeSensitivity = 92;
    }
  }

  // 4. Advance unit movement (non-teleporting edge interpolation) & on-site work
  for (const unit of Object.values(state.units)) {
    if (unit.status === 'disabled' || unit.status === 'unavailable' || unit.status === 'idle') {
      continue;
    }

    if (unit.status === 'en_route') {
      const edge = unit.activeEdgeId ? state.routes[unit.activeEdgeId] : undefined;

      // Detect mid-transit road collapse or hazardous disruption for ground units!
      if (
        unit.type !== 'recon' &&
        edge &&
        (edge.status === 'blocked' ||
          (edge.status === 'flooded' && unit.type !== 'rescue') ||
          (edge.intelConfidence === 'conflicting' &&
            state.directives.some((d) => d.active && d.parsedIntent === 'avoid_risky_routes')))
      ) {
        disruptedUnitIds.push(unit.id);
        state.metrics.failedActions += 1;
        const failCause = `${unit.name} halted on ${edge.label}: route is now ${edge.status}${edge.blockedReason ? ` (${edge.blockedReason})` : ''}.`;
        unit.status = 'idle';
        unit.toDistrictId = null;
        unit.activeEdgeId = null;
        unit.edgeProgress = 0;
        unit.remainingPath = [];
        unit.etaTicks = 0;

        if (unit.assignedIncidentId && state.incidents[unit.assignedIncidentId]) {
          const inc = state.incidents[unit.assignedIncidentId];
          inc.status = 'active';
          inc.assignedUnitId = null;
          inc.retryCount += 1;
          // Brief cooldown only after repeated transit failures so single-failure recovery stays immediate
          if (inc.retryCount >= 2) {
            inc.cooldownUntilTick = state.tick + 2;
          }
        }
        unit.assignedIncidentId = null;
        unit.recentActions.unshift({
          tick: state.tick,
          action: 'transit_aborted',
          target: edge.label,
          outcome: 'failed',
          detail: failCause,
        });

        pushActivity(state, {
          category: 'failure',
          severity: 'critical',
          code: 'ROUTE_INVALIDATED',
          message: failCause,
          relatedUnitId: unit.id,
          result: 'HALTED',
        });

        appendAuditRecord(state.auditLog, {
          simTick: state.tick,
          agentCycle: state.agentCycle,
          eventType: 'ACTION_FAILED',
          observation: failCause,
          decision: 'Abort unsafe transit and trigger autonomous recovery',
          action: 'move_unit',
          target: edge.label,
          assignedUnit: unit.name,
          resourcesBefore: state.resources,
          resourcesAfter: state.resources,
          result: 'failed',
          verification: 'Route obstruction confirmed by unit telemetry',
          failureDetails: failCause,
          planVersion: state.currentPlan.version,
        });
        continue;
      }

      // Advance along current edge
      const baseTicks = edge ? edge.baseTravelTicks : 3;
      const stormSlowdown = state.stormIntensity >= 4 ? 0.85 : 1.0;
      const stepDelta = (unit.speed * stormSlowdown) / Math.max(1, baseTicks);
      unit.edgeProgress = Math.min(1, Number((unit.edgeProgress + stepDelta).toFixed(3)));
      unit.etaTicks = Math.max(0, unit.etaTicks - 1);

      // Consume proportional fuel or battery
      if (unit.type === 'recon') {
        const drain = Math.max(1, Math.round((edge?.distance ?? 4) * 0.55));
        unit.battery = Math.max(0, unit.battery - drain);
        state.resources.batteryPower = unit.battery;
      } else {
        const fuelStep = Math.max(1, Math.round((edge?.fuelCost ?? 5) / Math.max(1, baseTicks)));
        unit.fuel = Math.max(0, unit.fuel - fuelStep);
        state.resources.fuel = Math.max(0, state.resources.fuel - fuelStep);
      }

      if (unit.edgeProgress >= 1 && unit.toDistrictId) {
        unit.currentDistrictId = unit.toDistrictId;
        unit.fromDistrictId = unit.toDistrictId;
        unit.edgeProgress = 0;

        if (
          unit.type === 'recon' &&
          edge &&
          (edge.status === 'uncertain' || edge.intelConfidence === 'conflicting')
        ) {
          resolveReconRouteVerification(state, unit, edge.id);
        }

        if (unit.remainingPath[0] === unit.currentDistrictId) {
          unit.remainingPath.shift();
        }

        if (unit.remainingPath.length > 0) {
          const nextHop = unit.remainingPath[0];
          const nextEdge = findEdgeBetween(state.routes, unit.currentDistrictId, nextHop);
          unit.toDistrictId = nextHop;
          unit.activeEdgeId = nextEdge?.id ?? null;
        } else {
          unit.toDistrictId = null;
          unit.activeEdgeId = null;
          unit.etaTicks = 0;
          unit.status = 'operating';

          pushActivity(state, {
            category: 'unit_activity',
            severity: 'info',
            code: 'UNIT_ARRIVED',
            message: `${unit.name} arrived at ${state.districts[unit.currentDistrictId]?.name ?? unit.currentDistrictId} and initiated field operations.`,
            relatedUnitId: unit.id,
            relatedIncidentId: unit.assignedIncidentId ?? undefined,
          });
        }
      }
    } else if (unit.status === 'operating') {
      unit.operatingTicksLeft = Math.max(0, unit.operatingTicksLeft - 1);
      const inc = unit.assignedIncidentId ? state.incidents[unit.assignedIncidentId] : undefined;

      if (inc) {
        inc.workRemaining = Math.max(0, inc.workRemaining - 1);
        if (
          inc.type === 'evacuation' ||
          inc.type === 'medical_stabilization' ||
          inc.type === 'medical_delivery'
        ) {
          const chunk = Math.ceil(inc.affectedCivilians / Math.max(1, inc.workTotal));
          inc.civiliansProtected = Math.min(inc.affectedCivilians, inc.civiliansProtected + chunk);
        }
      }

      if (unit.operatingTicksLeft <= 0 || (inc && inc.workRemaining <= 0)) {
        completeUnitFieldOperation(state, unit, inc, completedIncidentIds);
      }
    }
  }

  // 5. Recharge recon battery slowly when idle at Central District or Supply Depot
  const recon = state.units.recon_echo;
  if (
    recon &&
    recon.status === 'idle' &&
    (recon.currentDistrictId === 'central_district' || recon.currentDistrictId === 'supply_depot') &&
    recon.battery < recon.maxBattery
  ) {
    recon.battery = Math.min(recon.maxBattery, recon.battery + 6);
    state.resources.batteryPower = recon.battery;
  }

  // 6. Refuel idle units stationed at Supply Depot if global fuel permits
  for (const u of Object.values(state.units)) {
    if (
      u.type !== 'recon' &&
      u.status === 'idle' &&
      u.currentDistrictId === 'supply_depot' &&
      u.fuel < 50 &&
      state.resources.fuel > 40
    ) {
      u.fuel = Math.min(u.maxFuel, u.fuel + 15);
    }
  }

  // 7. Record replay snapshot every 3 ticks
  if (state.tick % 3 === 0 || disruptedUnitIds.length > 0 || completedIncidentIds.length > 0) {
    recordReplaySnapshot(state);
  }

  // 8. Recompute live metrics
  computeMetrics(state);
  state.auditChainValid = verifyAuditChain(state.auditLog).valid;

  return { disruptedUnitIds, completedIncidentIds, environmentalAlerts };
}

function resolveReconRouteVerification(state: WorldState, unit: OperationalUnit, routeId: string) {
  const route = state.routes[routeId];
  if (!route) return;
  route.intelConfidence = 'verified';
  route.conflictReports = undefined;

  if (route.id === 'route_04' && state.scenarioId === 'the_plan_collapses') {
    route.status = 'blocked';
    route.riskLevel = 'critical';
    route.blockedReason = 'Recon confirmed flash-flood washout across northbound span';
  } else {
    // Deterministic seeded verification for unknown crisis or blackout
    const hashVal = (state.seed + state.tick + routeId.charCodeAt(routeId.length - 1)) % 3;
    if (state.scenarioId === 'unknown_crisis' && hashVal === 0) {
      route.status = 'blocked';
      route.riskLevel = 'high';
      route.blockedReason = 'Recon confirmed structural debris blockage';
    } else {
      route.status = 'clear';
      route.riskLevel = 'moderate';
      route.blockedReason = undefined;
    }
  }

  // Update matching recon decision traces
  for (const trace of state.decisionTraces) {
    if (trace.targetId === route.id && trace.unitId === unit.id) {
      trace.executionStatus = 'completed';
      trace.verificationStatus = 'verified';
      trace.verificationEvidence = `Aerial telemetry confirmed ${route.label} is ${route.status.toUpperCase()}.`;
    }
  }

  pushActivity(state, {
    category: 'verification',
    severity: route.status === 'clear' ? 'success' : 'warning',
    code: 'RECON_INTEL_RESOLVED',
    message: `${unit.name} verified ${route.label}: confirmed ${route.status.toUpperCase()}${route.blockedReason ? ` — ${route.blockedReason}` : ''}.`,
    relatedUnitId: unit.id,
  });
}

function completeUnitFieldOperation(
  state: WorldState,
  unit: OperationalUnit,
  inc: Incident | undefined,
  completedIncidentIds: string[]
) {
  const dist = state.districts[unit.currentDistrictId];

  // Handle recon route inspection without an incident
  if (unit.type === 'recon' && !inc) {
    if (dist) dist.intelVerified = true;
    for (const r of Object.values(state.routes)) {
      if (
        (r.from === unit.currentDistrictId || r.to === unit.currentDistrictId) &&
        (r.status === 'uncertain' || r.intelConfidence === 'conflicting')
      ) {
        resolveReconRouteVerification(state, unit, r.id);
      }
    }
    unit.status = 'idle';
    unit.targetDistrictId = null;
    unit.assignedActionId = null;
    return;
  }

  if (inc && dist) {
    const cost = inc.requiredResources;
    if (cost.medicalSupplies) {
      const used = Math.min(state.resources.medicalSupplies, cost.medicalSupplies);
      state.resources.medicalSupplies -= used;
      unit.supplies = Math.max(0, unit.supplies - used);
    }
    if (cost.food) {
      state.resources.food = Math.max(0, state.resources.food - cost.food);
    }
    if (cost.engineeringCapacity) {
      const used = Math.min(state.resources.engineeringCapacity, cost.engineeringCapacity);
      state.resources.engineeringCapacity -= used;
      unit.repairCapacity = Math.max(0, unit.repairCapacity - used);
    }

    if (inc.type === 'power_restoration') {
      dist.backupPowerPct = 96;
      dist.infrastructureHealth = 92;
      dist.riskLevel = 'low';
      inc.civiliansProtected = inc.affectedCivilians;
    } else if (inc.type === 'evacuation') {
      inc.civiliansProtected = inc.affectedCivilians;
      dist.riskLevel = dist.floodLevel > 75 ? 'high' : 'moderate';
    } else if (inc.type === 'comms_repair') {
      dist.commsIntegrity = 96;
      dist.infrastructureHealth = Math.max(dist.infrastructureHealth, 90);
      dist.riskLevel = 'low';
      inc.civiliansProtected = inc.affectedCivilians;
      if (state.districts.central_district) {
        state.districts.central_district.commsIntegrity = 95;
      }
    } else if (inc.type === 'medical_delivery' || inc.type === 'medical_stabilization') {
      inc.civiliansProtected = inc.affectedCivilians;
      dist.infrastructureHealth = Math.min(100, dist.infrastructureHealth + 12);
    } else if (inc.type === 'recon_verification') {
      dist.intelVerified = true;
      inc.civiliansProtected = inc.affectedCivilians;
      for (const r of Object.values(state.routes)) {
        if (
          (r.from === dist.id || r.to === dist.id) &&
          (r.status === 'uncertain' || r.intelConfidence === 'conflicting')
        ) {
          resolveReconRouteVerification(state, unit, r.id);
        }
      }
    } else if (inc.type === 'route_clearance' && inc.targetRouteId) {
      const route = state.routes[inc.targetRouteId];
      if (route) {
        route.status = 'clear';
        route.riskLevel = 'moderate';
        route.blockedReason = undefined;
        route.intelConfidence = 'verified';
      }
    } else {
      inc.civiliansProtected = inc.affectedCivilians;
    }

    inc.workRemaining = 0;
    inc.status = 'completed_unverified';
    completedIncidentIds.push(inc.id);

    unit.recentActions.unshift({
      tick: state.tick,
      action: inc.type,
      target: dist.name,
      outcome: 'completed',
      detail: `Field work finished for ${inc.title}; awaiting agent verification.`,
    });

    pushActivity(state, {
      category: 'unit_activity',
      severity: 'info',
      code: 'FIELD_WORK_COMPLETE',
      message: `${unit.name} finished field operation at ${dist.name}. Submitting telemetry for objective verification.`,
      relatedUnitId: unit.id,
      relatedIncidentId: inc.id,
      result: 'AWAITING_VERIFY',
    });
  }

  unit.status = 'idle';
  unit.assignedIncidentId = null;
  unit.assignedActionId = null;
  unit.targetDistrictId = null;
}

function runScriptedCollapseEvents(state: WorldState, alerts: string[]) {
  if (state.tick === 3 && state.scriptedDemoStage < 2) {
    state.scriptedDemoStage = 2;
    const msg = injectDisruption(state, 'block_road', 'SCENARIO_EVENT', { routeId: 'route_03' });
    alerts.push(msg);
  }

  if (state.tick === 7 && state.scriptedDemoStage < 3) {
    state.scriptedDemoStage = 3;
    const msg = injectDisruption(state, 'critical_power_failure', 'SCENARIO_EVENT');
    alerts.push(msg);
  }

  if (state.tick === 11 && state.scriptedDemoStage < 4) {
    state.scriptedDemoStage = 4;
    const msg = injectDisruption(state, 'conflicting_intel', 'SCENARIO_EVENT', { routeId: 'route_04' });
    alerts.push(msg);
  }
}

export function injectDisruption(
  state: WorldState,
  type: DisruptionType,
  actor: 'COMMANDER' | 'CHAOS_INJECTOR' | 'SCENARIO_EVENT' | 'UNKNOWN_CRISIS' = 'COMMANDER',
  options?: { routeId?: string; unitId?: string; districtId?: string }
): string {
  let summary = '';

  switch (type) {
    case 'block_road': {
      let targetRoute = options?.routeId ? state.routes[options.routeId] : undefined;
      if (!targetRoute || targetRoute.status !== 'clear') {
        const activeUnitEdge = Object.values(state.units).find(
          (u) =>
            u.type !== 'recon' &&
            u.status === 'en_route' &&
            u.activeEdgeId &&
            state.routes[u.activeEdgeId]?.status === 'clear'
        )?.activeEdgeId;
        if (activeUnitEdge && !options?.routeId) {
          targetRoute = state.routes[activeUnitEdge];
        } else if (!targetRoute) {
          targetRoute = Object.values(state.routes).find((r) => r.status === 'clear');
        }
      }
      if (targetRoute) {
        targetRoute.status = 'blocked';
        targetRoute.riskLevel = 'critical';
        targetRoute.blockedReason = 'Structural road collapse & storm debris';
        summary = `ROAD COLLAPSE: ${targetRoute.label} (${state.districts[targetRoute.from].name} ↔ ${state.districts[targetRoute.to].name}) is now impassable.`;
      } else {
        summary = 'Road collapse skipped — no clear corridors available.';
      }
      break;
    }

    case 'expand_flood': {
      const targetDistrict =
        (options?.districtId && state.districts[options.districtId]) ||
        (state.districts.riverside.floodLevel < 95
          ? state.districts.riverside
          : state.districts.west_residential);
      targetDistrict.floodLevel = Math.min(98, targetDistrict.floodLevel + 20);
      targetDistrict.riskLevel = 'critical';
      const floodRoute = Object.values(state.routes).find(
        (r) => (r.from === targetDistrict.id || r.to === targetDistrict.id) && r.status === 'clear'
      );
      if (floodRoute) {
        floodRoute.status = 'flooded';
        floodRoute.riskLevel = 'high';
      }
      if (state.incidents.inc_riverside_evac && state.incidents.inc_riverside_evac.status !== 'verified') {
        state.incidents.inc_riverside_evac.severity = Math.min(
          100,
          state.incidents.inc_riverside_evac.severity + 12
        );
        state.incidents.inc_riverside_evac.timeSensitivity = Math.min(
          100,
          state.incidents.inc_riverside_evac.timeSensitivity + 12
        );
      }
      summary = `FLOOD EXPANSION: ${targetDistrict.name} flood depth surged to ${targetDistrict.floodLevel}%${floodRoute ? `; ${floodRoute.label} flooded` : ''}.`;
      break;
    }

    case 'disable_unit': {
      const targetUnit =
        (options?.unitId && state.units[options.unitId]) ||
        Object.values(state.units).find((u) => u.status === 'en_route' || u.status === 'operating') ||
        Object.values(state.units).find((u) => u.status === 'idle' && u.type !== 'recon');
      if (targetUnit && targetUnit.status !== 'disabled') {
        const abandonedIncId = targetUnit.assignedIncidentId;
        targetUnit.status = 'disabled';
        targetUnit.disabledReason = 'Drivetrain / electrical fault under storm load';
        targetUnit.toDistrictId = null;
        targetUnit.activeEdgeId = null;
        targetUnit.remainingPath = [];
        targetUnit.etaTicks = 0;
        if (abandonedIncId && state.incidents[abandonedIncId]) {
          const inc = state.incidents[abandonedIncId];
          if (inc.status === 'in_progress') {
            inc.status = 'active';
            inc.assignedUnitId = null;
          }
        }
        targetUnit.assignedIncidentId = null;
        state.metrics.failedActions += 1;
        summary = `UNIT FAILURE: ${targetUnit.name} became DISABLED at ${state.districts[targetUnit.currentDistrictId].name}.`;
      } else {
        summary = 'No active unit available to disable.';
      }
      break;
    }

    case 'critical_power_failure': {
      const hosp = state.districts.north_hospital;
      hosp.backupPowerPct = Math.min(hosp.backupPowerPct ?? 45, 18);
      hosp.infrastructureHealth = Math.min(hosp.infrastructureHealth, 30);
      hosp.riskLevel = 'critical';
      const powerInc = state.incidents.inc_hospital_power;
      if (powerInc) {
        if (powerInc.status === 'verified') {
          powerInc.status = 'active';
          powerInc.workRemaining = 4;
          powerInc.verifiedAtTick = undefined;
          powerInc.verificationEvidence = undefined;
        }
        powerInc.severity = 99;
        powerInc.timeSensitivity = 99;
        powerInc.deadlineTick = Math.min(powerInc.deadlineTick, state.tick + 18);
      }
      summary = `HOSPITAL POWER CRISIS: North Hospital backup power dropped to CRITICAL ${hosp.backupPowerPct}%. ICU failure imminent.`;
      break;
    }

    case 'comms_outage': {
      state.districts.comms_tower.commsIntegrity = 22;
      state.districts.comms_tower.riskLevel = 'critical';
      state.districts.central_district.commsIntegrity = 35;
      const commsInc = state.incidents.inc_comms_repair ?? state.incidents.inc_central_comms;
      if (commsInc && commsInc.status !== 'verified') {
        commsInc.severity = Math.min(100, commsInc.severity + 18);
        commsInc.timeSensitivity = Math.min(100, commsInc.timeSensitivity + 15);
      }
      summary =
        'COMMUNICATIONS OUTAGE: Primary Comms Tower relay dropped to 22% integrity; dispatch telemetry degraded.';
      break;
    }

    case 'supply_shortage': {
      const lostMed = Math.min(state.resources.medicalSupplies, 26);
      const lostFuel = Math.min(state.resources.fuel, 24);
      state.resources.medicalSupplies = Math.max(8, state.resources.medicalSupplies - lostMed);
      state.resources.fuel = Math.max(20, state.resources.fuel - lostFuel);
      summary = `RESOURCE SHORTAGE: Depot storage damaged — lost ${lostMed} medical units and ${lostFuel} fuel units. Reallocation required.`;
      break;
    }

    case 'conflicting_intel': {
      let targetRoute = options?.routeId ? state.routes[options.routeId] : undefined;
      if (!targetRoute || targetRoute.status !== 'clear') {
        targetRoute =
          state.routes.route_04.status === 'clear'
            ? state.routes.route_04
            : Object.values(state.routes).find((r) => r.status === 'clear');
      }
      if (targetRoute) {
        targetRoute.status = 'uncertain';
        targetRoute.intelConfidence = 'conflicting';
        targetRoute.riskLevel = 'high';
        targetRoute.conflictReports = [
          'Traffic sensor: lane clear and passable',
          'Field radio: flash flood washout reported across bridge span',
        ];
        summary = `INTELLIGENCE CONFLICT: Conflicting reports on ${targetRoute.label} (clear vs. flash flood). Aerial recon verification required before ground transit.`;
      } else {
        summary = 'Conflicting intelligence noted on municipal corridors.';
      }
      break;
    }

    case 'new_emergency':
    case 'secondary_incident': {
      const isSecondary = type === 'secondary_incident';
      const id = `inc_${isSecondary ? 'sec' : 'emerg'}_${state.tick}_${Object.keys(state.incidents).length}`;
      const candidateDistricts = [
        'west_residential',
        'water_treatment',
        'industrial_zone',
        'east_residential',
      ];
      const distId =
        options?.districtId && state.districts[options.districtId]
          ? options.districtId
          : candidateDistricts[(state.tick + state.seed) % candidateDistricts.length];
      const dist = state.districts[distId];
      dist.riskLevel = 'high';
      state.incidents[id] = {
        id,
        title: isSecondary
          ? `Secondary Triage Surge — ${dist.name}`
          : `Urgent Extraction — ${dist.name}`,
        description: isSecondary
          ? `Secondary storm impact injured 55 residents inside ${dist.name} requiring rapid stabilization.`
          : `Secondary storm collapse trapped 65 civilians inside ${dist.name} shelter block.`,
        type: isSecondary ? 'medical_stabilization' : 'evacuation',
        districtId: distId,
        severity: isSecondary ? 82 : 89,
        affectedCivilians: isSecondary ? 55 : 65,
        civiliansProtected: 0,
        timeSensitivity: isSecondary ? 80 : 88,
        deadlineTick: state.tick + 28,
        infrastructureCriticality: 62,
        requiredUnitTypes: isSecondary ? ['medical', 'logistics'] : ['rescue', 'medical'],
        requiredResources: isSecondary ? { fuel: 8, medicalSupplies: 14 } : { fuel: 8 },
        status: 'active',
        assignedUnitId: null,
        workTotal: 4,
        workRemaining: 4,
        dependencies: [],
        priorityScore: 0,
        feasibilityScore: 0,
        retryCount: 0,
        cooldownUntilTick: 0,
        createdAtTick: state.tick,
      };
      summary = `${isSecondary ? 'SECONDARY INCIDENT' : 'NEW EMERGENCY'}: ${state.incidents[id].title} (${state.incidents[id].affectedCivilians} civilians).`;
      break;
    }

    case 'storm_intensification': {
      state.stormIntensity = Math.min(5, state.stormIntensity + 1);
      summary = `STORM INTENSIFICATION: Category escalated to Level ${state.stormIntensity}/5. Unit speeds reduced and power drain accelerated.`;
      break;
    }

    case 'civilian_population_shift': {
      const targetInc =
        Object.values(state.incidents).find((i) => i.status === 'active' || i.status === 'in_progress') ??
        Object.values(state.incidents)[0];
      if (targetInc && targetInc.status !== 'verified') {
        const added = 45;
        targetInc.affectedCivilians += added;
        targetInc.severity = Math.min(100, targetInc.severity + 10);
        summary = `CIVILIAN POPULATION SHIFT: +${added} displaced residents converged at ${state.districts[targetInc.districtId]?.name ?? targetInc.districtId} (${targetInc.title}).`;
      } else {
        summary = 'Civilian shelter redistribution noted across municipal hubs.';
      }
      break;
    }

    case 'infrastructure_degradation': {
      const distId =
        options?.districtId && state.districts[options.districtId]
          ? options.districtId
          : 'water_treatment';
      const dist = state.districts[distId];
      dist.infrastructureHealth = Math.max(25, dist.infrastructureHealth - 22);
      dist.riskLevel = dist.infrastructureHealth <= 45 ? 'critical' : 'high';
      summary = `INFRASTRUCTURE DEGRADATION: ${dist.name} structural health dropped to ${dist.infrastructureHealth}%.`;
      break;
    }

    case 'route_reopening': {
      const blocked = Object.values(state.routes).find((r) => r.status === 'blocked');
      if (blocked) {
        blocked.status = 'clear';
        blocked.riskLevel = 'moderate';
        blocked.blockedReason = undefined;
        blocked.intelConfidence = 'verified';
        summary = `ROUTE REOPENED: Municipal crews cleared debris on ${blocked.label}; corridor reopened for transit.`;
      } else {
        summary = 'Route inspection confirmed existing clear corridors remain passable.';
      }
      break;
    }
  }

  // Mark current plan as invalidated so agent immediately detects and replans
  state.currentPlan.invalidationReason = summary;

  pushActivity(state, {
    category: 'threat',
    severity: type === 'route_reopening' ? 'info' : 'critical',
    code: type.toUpperCase(),
    message: `[${actor}] ${summary}`,
  });

  appendAuditRecord(state.auditLog, {
    simTick: state.tick,
    agentCycle: state.agentCycle,
    eventType: 'EVENT_INJECTED',
    observation: summary,
    decision: 'Environmental disruption applied; current plan flagged for reassessment',
    action: `inject_${type}`,
    target: actor,
    assignedUnit: 'ENVIRONMENT',
    resourcesBefore: state.resources,
    resourcesAfter: state.resources,
    result: 'recorded',
    verification: 'World state mutated',
    planVersion: state.currentPlan.version,
  });

  computeMetrics(state);
  return summary;
}

export function triggerEmergencyKillSwitch(state: WorldState, reason: string): void {
  state.killSwitch = {
    active: true,
    activatedAtTick: state.tick,
    activatedAtWall: new Date().toISOString(),
    reason,
  };
  state.running = false;
  state.paused = true;
  state.previousAgentState = state.agentState;
  state.agentState = 'EMERGENCY_STOPPED';

  for (const unit of Object.values(state.units)) {
    if (unit.status === 'en_route' || unit.status === 'operating' || unit.status === 'assigned') {
      unit.status = 'idle';
      unit.toDistrictId = null;
      unit.activeEdgeId = null;
      unit.remainingPath = [];
      unit.etaTicks = 0;
      unit.recentActions.unshift({
        tick: state.tick,
        action: 'emergency_safe_stop',
        target: state.districts[unit.currentDistrictId]?.name ?? unit.currentDistrictId,
        outcome: 'cancelled',
        detail: 'Halted immediately by Human Commander Emergency Kill Switch.',
      });
    }
  }
  for (const action of state.currentPlan.actions) {
    if (
      action.status === 'planned' ||
      action.status === 'executing' ||
      action.status === 'awaiting_approval'
    ) {
      action.status = 'cancelled';
    }
  }

  pushActivity(state, {
    category: 'safety',
    severity: 'critical',
    code: 'EMERGENCY_KILL_SWITCH',
    message: `EMERGENCY STOP ACTIVATED: ${reason}. All autonomous execution terminated and units placed in safe-stop.`,
    result: 'STOPPED',
  });

  appendAuditRecord(state.auditLog, {
    simTick: state.tick,
    agentCycle: state.agentCycle,
    eventType: 'KILL_SWITCH_ACTIVATED',
    observation: reason,
    decision: 'Immediate hard termination of autonomous execution',
    action: 'emergency_stop',
    target: 'ALL_UNITS',
    assignedUnit: 'HUMAN_COMMANDER',
    resourcesBefore: state.resources,
    resourcesAfter: state.resources,
    result: 'recorded',
    verification: 'Kill switch lock enforced; restart requires explicit human reset',
    planVersion: state.currentPlan.version,
  });

  state.missionReport = generateMissionReport(state);
  state.auditChainValid = verifyAuditChain(state.auditLog).valid;
}

export function recordReplaySnapshot(state: WorldState): void {
  state.replaySnapshots.push({
    tick: state.tick,
    simTime: formatSimTime(state.tick),
    agentState: state.agentState,
    planVersion: state.currentPlan.version,
    summary: state.currentPlan.summary,
    units: Object.values(state.units).map((u) => ({
      id: u.id,
      districtId: u.currentDistrictId,
      status: u.status,
      fuel: u.fuel,
    })),
    incidents: Object.values(state.incidents).map((i) => ({
      id: i.id,
      status: i.status,
      severity: i.severity,
    })),
  });
  if (state.replaySnapshots.length > 80) {
    state.replaySnapshots.shift();
  }
}

export function generateMissionReport(state: WorldState): MissionReport {
  computeMetrics(state);
  const incidents = Object.values(state.incidents);
  const completed = incidents.filter((i) => i.status === 'verified');
  const incomplete = incidents.filter((i) => i.status !== 'verified');

  const init = state.initialResources;
  const cur = state.resources;

  const infraRestored: string[] = [];
  if ((state.districts.north_hospital?.backupPowerPct ?? 0) >= 85) {
    infraRestored.push('North Hospital Power Grid');
  }
  if ((state.districts.comms_tower?.commsIntegrity ?? 0) >= 85) {
    infraRestored.push('Municipal Communications Tower');
  }
  if ((state.districts.power_station?.infrastructureHealth ?? 0) >= 80) {
    infraRestored.push('Vesper Primary Power Station');
  }

  const failures = state.auditLog
    .filter((r) => r.result === 'failed' || r.eventType === 'ACTION_FAILED')
    .map((r) => ({
      tick: r.simTick,
      action: r.action,
      cause: r.failureDetails ?? r.observation,
    }));

  const lessonsLearned: string[] = [];
  if (state.aiInfluence.alteredExecutionCount > 0) {
    lessonsLearned.push(
      `AI Strategic Engine materially altered executable mission actions ${state.aiInfluence.alteredExecutionCount} time(s) under deterministic policy validation.`
    );
  }
  if (state.aiInfluence.rejectedProposals > 0) {
    lessonsLearned.push(
      `Policy Gateway rejected ${state.aiInfluence.rejectedProposals} unsafe/invalid AI proposal(s) and adapted ${state.aiInfluence.adaptedFromRejection} via rejection feedback.`
    );
  }
  if (state.metrics.replans > 0) {
    lessonsLearned.push(
      `Agent executed ${state.metrics.replans} autonomous replan(s) in response to dynamic infrastructure disruptions without operator micromanagement.`
    );
  }
  if (state.recoveryEvents.some((r) => r.status === 'recovered')) {
    lessonsLearned.push(
      `Operational recovery procedures successfully rerouted or reallocated units across ${state.recoveryEvents.filter((r) => r.status === 'recovered').length} disruption event(s).`
    );
  }
  if (state.safetyInterventions > 0) {
    lessonsLearned.push(
      `Policy gateway enforced ${state.safetyInterventions} safety guardrail intervention(s), preventing invalid or resource-exhausting dispatches.`
    );
  }
  if (state.killSwitch.active) {
    lessonsLearned.push(
      `Emergency Kill Switch terminated execution immediately at ${formatSimTime(state.killSwitch.activatedAtTick ?? state.tick)} with full state preservation.`
    );
  }
  if (lessonsLearned.length === 0) {
    lessonsLearned.push(
      'All planned actions completed within initial resource reserves and verification criteria.'
    );
  }

  const chainCheck = verifyAuditChain(state.auditLog);

  return {
    missionId: state.missionId,
    scenarioName: state.scenarioName,
    objective: state.missionObjective,
    generatedAt: new Date().toISOString(),
    durationTicks: state.tick,
    durationFormatted: formatSimTime(state.tick),
    finalState: state.agentState,
    initialConditions: [
      `Seeded city Vesper (${state.seed}${state.difficulty ? `, ${state.difficulty}` : ''}) — ${Object.keys(state.districts).length} districts, ${Object.keys(state.routes).length} routes`,
      `Initial resources: Fuel ${init.fuel}, Medical ${init.medicalSupplies}, Food ${init.food}, Engineering ${init.engineeringCapacity}, Recon Battery ${init.batteryPower}`,
      `5 operational units deployed (Alpha Rescue, Bravo Medical, Charlie Logistics, Delta Engineering, Echo Recon)`,
    ],
    finalConditions: [
      `Mission state: ${state.agentState} at ${formatSimTime(state.tick)}`,
      `Verified objectives: ${completed.length}/${incidents.length} (${state.metrics.missionCompletionPct}%)`,
      `North Hospital backup power: ${state.districts.north_hospital?.backupPowerPct ?? 0}% | Comms integrity: ${state.districts.comms_tower?.commsIntegrity ?? 0}%`,
    ],
    objectivesCompleted: completed.map((i) => ({
      id: i.id,
      title: i.title,
      verifiedAtTick: i.verifiedAtTick,
      evidence: i.verificationEvidence,
    })),
    objectivesIncomplete: incomplete.map((i) => ({
      id: i.id,
      title: i.title,
      status: i.status,
      reason: i.failureReason ?? 'Not completed prior to mission termination',
    })),
    civiliansProtected: state.metrics.civiliansProtected,
    civiliansAtRisk: state.metrics.civiliansAtRisk,
    infrastructureRestored: infraRestored,
    resourcesConsumed: {
      fuel: { initial: init.fuel, remaining: cur.fuel, consumed: Math.max(0, init.fuel - cur.fuel) },
      medicalSupplies: {
        initial: init.medicalSupplies,
        remaining: cur.medicalSupplies,
        consumed: Math.max(0, init.medicalSupplies - cur.medicalSupplies),
      },
      food: { initial: init.food, remaining: cur.food, consumed: Math.max(0, init.food - cur.food) },
      engineeringCapacity: {
        initial: init.engineeringCapacity,
        remaining: cur.engineeringCapacity,
        consumed: Math.max(0, init.engineeringCapacity - cur.engineeringCapacity),
      },
      batteryPower: {
        initial: init.batteryPower,
        remaining: cur.batteryPower,
        consumed: Math.max(0, init.batteryPower - cur.batteryPower),
      },
    },
    failures,
    recoveryEvents: state.recoveryEvents,
    totalReplans: state.metrics.replans,
    keyDecisions: state.decisionExplanations.slice(0, 10),
    decisionTraces: state.decisionTraces.slice(0, 15),
    aiInfluence: { ...state.aiInfluence },
    humanDirectives: state.directives,
    safetyInterventions: state.safetyInterventions,
    killSwitchActivated: state.killSwitch.active,
    killSwitchReason: state.killSwitch.reason ?? undefined,
    finalScore: state.metrics.scoreBreakdown,
    lessonsLearned,
    auditChainValid: chainCheck.valid,
    auditRecordCount: state.auditLog.length,
  };
}
