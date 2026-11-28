import type { WorldState } from '../../shared/types';
import { SAFETY_RESERVES } from '../policy/guardrails';

export interface StructuredWorldObservation {
  mission_id: string;
  scenario: string;
  mission_objective: string;
  tick: number;
  time_remaining_ticks: number;
  mode: string;
  storm_intensity: number;
  trigger: string;
  objectives_summary: {
    verified: number;
    active_or_in_progress: number;
    deferred: number;
    failed: number;
  };
  incidents: Array<{
    incident_id: string;
    title: string;
    type: string;
    district_id: string;
    status: string;
    severity: number;
    affected_civilians: number;
    civilians_protected: number;
    deadline_tick: number;
    ticks_to_deadline: number;
    infrastructure_criticality: number;
    required_unit_types: string[];
    required_resources: Record<string, number | undefined>;
    assigned_unit_id: string | null;
    priority_score: number;
    feasibility_score: number;
    retry_count: number;
    cooldown_until_tick: number;
    dependencies: string[];
  }>;
  districts: Array<{
    district_id: string;
    name: string;
    population: number;
    risk_level: string;
    infrastructure_type: string;
    infrastructure_health: number;
    backup_power_pct?: number;
    flood_level: number;
    comms_integrity: number;
    intel_verified: boolean;
  }>;
  units: Array<{
    unit_id: string;
    name: string;
    type: string;
    capabilities: string[];
    status: string;
    current_district_id: string;
    target_district_id: string | null;
    assigned_incident_id: string | null;
    eta_ticks: number;
    fuel: number;
    max_fuel: number;
    supplies: number;
    repair_capacity: number;
    battery: number;
    disabled_reason?: string;
  }>;
  resources: {
    fuel: number;
    medical_supplies: number;
    food: number;
    engineering_capacity: number;
    battery_power: number;
  };
  routes: Array<{
    route_id: string;
    label: string;
    from: string;
    to: string;
    status: string;
    risk_level: string;
    intel_confidence: string;
    fuel_cost: number;
    travel_ticks: number;
    blocked_reason?: string;
  }>;
  current_plan: {
    version: number;
    source: string;
    summary: string;
    invalidation_reason?: string;
    active_actions: Array<{
      tool: string;
      unit_id: string;
      target_id: string;
      district_id: string;
      status: string;
    }>;
  };
  previous_failures_and_rejections: {
    recent_recoveries: Array<{
      tick: number;
      cause: string;
      status: string;
      affected_unit_id?: string;
    }>;
    recent_policy_rejections: Array<{
      tick: number;
      action_type: string;
      unit_id?: string;
      target_id?: string;
      reason: string;
    }>;
  };
  new_events: Array<{
    tick: number;
    code: string;
    message: string;
  }>;
  human_directives: Array<{
    text: string;
    intent: string;
  }>;
  safety_constraints: {
    kill_switch_active: boolean;
    require_high_risk_approval: boolean;
    min_unit_fuel_reserve: number;
    min_global_fuel_reserve: number;
    min_recon_battery_reserve: number;
    ground_units_cannot_use_blocked_roads: boolean;
    ground_units_avoid_unverified_routes_until_recon: boolean;
  };
}

function unitCapabilities(type: string): string[] {
  switch (type) {
    case 'rescue':
      return ['evacuate_civilians', 'dispatch_unit', 'can_traverse_flooded_routes'];
    case 'medical':
      return ['deliver_supplies', 'medical_stabilization', 'dispatch_unit'];
    case 'logistics':
      return ['deliver_supplies', 'dispatch_unit'];
    case 'engineering':
      return ['repair_infrastructure', 'clear_route', 'dispatch_unit'];
    case 'recon':
      return ['inspect_route', 'recon_verification', 'aerial_bypass_blocked_roads'];
    default:
      return ['dispatch_unit'];
  }
}

/**
 * Strips control characters, collapses newlines, and bounds length on untrusted
 * operational strings (directives, incident titles, district names, alerts) before
 * serializing into the Gemini prompt observation payload.
 */
function sanitizeUntrustedText(text: string, maxLen = 180): string {
  return text
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Observation Engine (Section 3.1 & 4.4):
 * Produces a strictly grounded, compact operational snapshot of ONLY observable
 * current world state. Never includes hidden schedules, RNG state, or future events.
 */
export function buildWorldObservation(
  state: WorldState,
  triggerReason: string,
  recentAlerts: string[] = []
): StructuredWorldObservation {
  const incidentsArr = Object.values(state.incidents);
  const recentActivity = state.activityStream
    .filter((ev) => ev.tick >= Math.max(0, state.tick - 4) && (ev.category === 'threat' || ev.category === 'failure' || ev.category === 'commander'))
    .slice(0, 8)
    .map((ev) => ({
      tick: ev.tick,
      code: ev.code,
      message: sanitizeUntrustedText(ev.message, 200),
    }));

  for (const alert of recentAlerts) {
    const cleanAlert = sanitizeUntrustedText(alert, 200);
    if (!recentActivity.some((a) => a.message.includes(cleanAlert))) {
      recentActivity.unshift({ tick: state.tick, code: 'ENV_ALERT', message: cleanAlert });
    }
  }

  return {
    mission_id: state.missionId,
    scenario: sanitizeUntrustedText(state.scenarioName, 120),
    mission_objective: sanitizeUntrustedText(state.missionObjective, 240),
    tick: state.tick,
    time_remaining_ticks: Math.max(0, state.maxTicks - state.tick),
    mode: state.mode,
    storm_intensity: state.stormIntensity,
    trigger: sanitizeUntrustedText(triggerReason, 200),
    objectives_summary: {
      verified: incidentsArr.filter((i) => i.status === 'verified').length,
      active_or_in_progress: incidentsArr.filter((i) => i.status === 'active' || i.status === 'in_progress').length,
      deferred: incidentsArr.filter((i) => i.status === 'deferred').length,
      failed: incidentsArr.filter((i) => i.status === 'failed').length,
    },
    incidents: incidentsArr
      .filter((i) => i.status !== 'verified')
      .map((i) => ({
        incident_id: i.id,
        title: sanitizeUntrustedText(i.title, 140),
        type: i.type,
        district_id: i.districtId,
        status: i.status,
        severity: i.severity,
        affected_civilians: i.affectedCivilians,
        civilians_protected: i.civiliansProtected,
        deadline_tick: i.deadlineTick,
        ticks_to_deadline: Math.max(0, i.deadlineTick - state.tick),
        infrastructure_criticality: i.infrastructureCriticality,
        required_unit_types: i.requiredUnitTypes,
        required_resources: { ...i.requiredResources },
        assigned_unit_id: i.assignedUnitId,
        priority_score: i.priorityScore,
        feasibility_score: i.feasibilityScore,
        retry_count: i.retryCount,
        cooldown_until_tick: i.cooldownUntilTick,
        dependencies: i.dependencies,
      })),
    districts: Object.values(state.districts).map((d) => ({
      district_id: d.id,
      name: sanitizeUntrustedText(d.name, 80),
      population: d.population,
      risk_level: d.riskLevel,
      infrastructure_type: d.infrastructureType,
      infrastructure_health: d.infrastructureHealth,
      backup_power_pct: d.backupPowerPct,
      flood_level: d.floodLevel,
      comms_integrity: d.commsIntegrity,
      intel_verified: d.intelVerified,
    })),
    units: Object.values(state.units).map((u) => ({
      unit_id: u.id,
      name: u.name,
      type: u.type,
      capabilities: unitCapabilities(u.type),
      status: u.status,
      current_district_id: u.currentDistrictId,
      target_district_id: u.targetDistrictId,
      assigned_incident_id: u.assignedIncidentId,
      eta_ticks: u.etaTicks,
      fuel: u.fuel,
      max_fuel: u.maxFuel,
      supplies: u.supplies,
      repair_capacity: u.repairCapacity,
      battery: u.battery,
      disabled_reason: u.disabledReason,
    })),
    resources: {
      fuel: state.resources.fuel,
      medical_supplies: state.resources.medicalSupplies,
      food: state.resources.food,
      engineering_capacity: state.resources.engineeringCapacity,
      battery_power: state.resources.batteryPower,
    },
    routes: Object.values(state.routes).map((r) => ({
      route_id: r.id,
      label: r.label,
      from: r.from,
      to: r.to,
      status: r.status,
      risk_level: r.riskLevel,
      intel_confidence: r.intelConfidence,
      fuel_cost: r.fuelCost,
      travel_ticks: r.baseTravelTicks,
      blocked_reason: r.blockedReason,
    })),
    current_plan: {
      version: state.currentPlan.version,
      source: state.currentPlan.source,
      summary: state.currentPlan.summary,
      invalidation_reason: state.currentPlan.invalidationReason,
      active_actions: state.currentPlan.actions.slice(0, 6).map((a) => ({
        tool: a.tool,
        unit_id: a.unitId,
        target_id: a.targetId,
        district_id: a.districtId,
        status: a.status,
      })),
    },
    previous_failures_and_rejections: {
      recent_recoveries: state.recoveryEvents.slice(0, 4).map((r) => ({
        tick: r.tick,
        cause: r.cause,
        status: r.status,
        affected_unit_id: r.affectedUnitId,
      })),
      recent_policy_rejections: state.rejectionFeedback.slice(0, 5).map((f) => ({
        tick: f.tick,
        action_type: f.actionType,
        unit_id: f.unitId,
        target_id: f.targetId,
        reason: f.reason,
      })),
    },
    new_events: recentActivity,
    human_directives: state.directives
      .filter((d) => d.active)
      .map((d) => ({ text: sanitizeUntrustedText(d.text, 180), intent: d.parsedIntent })),
    safety_constraints: {
      kill_switch_active: state.killSwitch.active,
      require_high_risk_approval: state.requireHighRiskApproval,
      min_unit_fuel_reserve: SAFETY_RESERVES.MIN_UNIT_FUEL_RESERVE,
      min_global_fuel_reserve: SAFETY_RESERVES.MIN_GLOBAL_FUEL_RESERVE,
      min_recon_battery_reserve: SAFETY_RESERVES.MIN_RECON_BATTERY_RESERVE,
      ground_units_cannot_use_blocked_roads: true,
      ground_units_avoid_unverified_routes_until_recon: true,
    },
  };
}
