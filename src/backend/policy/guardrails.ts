import { z } from 'zod';
import type {
  AIProposedAction,
  AIProposedActionType,
  AIStrategicDecision,
  OperationalUnit,
  ResourceCost,
  RiskLevel,
  ToolName,
  WorldState,
} from '../../shared/types';
import { findShortestPath } from '../simulation/graph';

export const PERMITTED_AGENT_TOOLS = new Set<ToolName>([
  'get_world_state',
  'get_incidents',
  'get_unit_status',
  'get_resources',
  'inspect_district',
  'inspect_route',
  'inspect_infrastructure',
  'dispatch_unit',
  'move_unit',
  'evacuate_civilians',
  'deliver_supplies',
  'repair_infrastructure',
  'clear_route',
  'inspect_with_recon',
  'reassign_unit',
  'cancel_action',
  'verify_objective',
  'create_plan',
  'update_plan',
]);

export const MUTATING_TOOLS = new Set<ToolName>([
  'dispatch_unit',
  'move_unit',
  'evacuate_civilians',
  'deliver_supplies',
  'repair_infrastructure',
  'clear_route',
  'inspect_with_recon',
  'reassign_unit',
  'cancel_action',
  'verify_objective',
  'create_plan',
  'update_plan',
]);

// Reserve thresholds to prevent reckless resource exhaustion
export const SAFETY_RESERVES = {
  MIN_GLOBAL_FUEL_RESERVE: 14,
  MIN_UNIT_FUEL_RESERVE: 6,
  MIN_RECON_BATTERY_RESERVE: 8,
};

export interface PolicyCheckResult {
  allowed: boolean;
  requiresApproval?: boolean;
  reason?: string;
  riskWarning?: string;
}

export function mapAIActionTypeToTool(actionType: AIProposedActionType): ToolName {
  switch (actionType) {
    case 'inspect_route':
      return 'inspect_with_recon';
    case 'evacuate_civilians':
      return 'evacuate_civilians';
    case 'deliver_supplies':
      return 'deliver_supplies';
    case 'repair_infrastructure':
      return 'repair_infrastructure';
    case 'clear_route':
      return 'clear_route';
    case 'reassign_unit':
      return 'reassign_unit';
    case 'cancel_action':
      return 'cancel_action';
    case 'dispatch_unit':
    default:
      return 'dispatch_unit';
  }
}

export function normalizeRiskLevel(level: string): RiskLevel {
  if (level === 'medium') return 'moderate';
  if (level === 'low' || level === 'moderate' || level === 'high' || level === 'critical') {
    return level;
  }
  return 'moderate';
}

export function validateToolPolicy(
  state: WorldState,
  tool: ToolName,
  args: {
    unitId?: string;
    districtId?: string;
    routeId?: string;
    incidentId?: string;
    resourceCost?: ResourceCost;
    preferredRouteId?: string;
    avoidRouteIds?: string[];
    bypassApproval?: boolean;
  }
): PolicyCheckResult {
  // 1. Kill switch hard lock — absolute override, cannot be bypassed by AI or planner
  if (state.killSwitch.active && MUTATING_TOOLS.has(tool)) {
    return {
      allowed: false,
      reason: 'EMERGENCY KILL SWITCH ACTIVE: All autonomous actions are strictly blocked until human reset.',
    };
  }

  // 2. Permission check
  if (!PERMITTED_AGENT_TOOLS.has(tool)) {
    return {
      allowed: false,
      reason: `Tool "${tool}" is not in the authorized tool gateway registry.`,
    };
  }

  // 2b. Dependency satisfaction check for incident-targeted actions
  if (args.incidentId) {
    const inc = state.incidents[args.incidentId];
    if (!inc) {
      return { allowed: false, reason: `Incident "${args.incidentId}" does not exist.` };
    }
    if (inc.status === 'verified' && tool !== 'verify_objective') {
      return {
        allowed: false,
        reason: `Incident "${inc.title}" is already verified complete; duplicate action rejected.`,
      };
    }
    for (const depId of inc.dependencies) {
      const dep = state.incidents[depId];
      if (dep && dep.status !== 'verified') {
        return {
          allowed: false,
          reason: `Dependency "${dep.title}" (${depId}) must be verified before starting "${inc.title}".`,
        };
      }
    }
  }

  // 2c. Preferred route validation (reject if AI explicitly requests a blocked/unsafe route for a ground unit)
  if (args.preferredRouteId) {
    const prefRoute = state.routes[args.preferredRouteId];
    if (!prefRoute) {
      return {
        allowed: false,
        reason: `Preferred route "${args.preferredRouteId}" does not exist in Vesper network.`,
      };
    }
    const unit = args.unitId ? state.units[args.unitId] : undefined;
    if (unit && unit.type !== 'recon') {
      if (prefRoute.status === 'blocked') {
        return {
          allowed: false,
          reason: `Route ${prefRoute.label} (${prefRoute.id}) is BLOCKED (${prefRoute.blockedReason ?? 'impassable'}). Ground dispatch rejected.`,
        };
      }
      if (prefRoute.status === 'uncertain' || prefRoute.intelConfidence === 'conflicting') {
        return {
          allowed: false,
          reason: `Route ${prefRoute.label} (${prefRoute.id}) has conflicting/unverified intelligence. Deploy Aerial Recon Echo before committing ground units.`,
        };
      }
      if (prefRoute.status === 'flooded' && unit.type !== 'rescue') {
        return {
          allowed: false,
          reason: `Route ${prefRoute.label} (${prefRoute.id}) is FLOODED and impassable for ${unit.type} units.`,
        };
      }
    }
  }

  // 3. Unit existence & eligibility checks
  if (args.unitId) {
    const unit = state.units[args.unitId];
    if (!unit) {
      return { allowed: false, reason: `Unit "${args.unitId}" does not exist.` };
    }
    if (unit.status === 'disabled' || unit.status === 'unavailable') {
      return {
        allowed: false,
        reason: `Unit ${unit.name} is ${unit.status}${unit.disabledReason ? ` (${unit.disabledReason})` : ''} and cannot be dispatched.`,
      };
    }

    // Check capability match for specialized actions
    const capError = checkUnitCapability(unit, tool);
    if (capError) {
      return { allowed: false, reason: capError };
    }

    // Check incident required unit type match if incidentId provided
    if (args.incidentId && state.incidents[args.incidentId] && tool !== 'cancel_action') {
      const inc = state.incidents[args.incidentId];
      if (
        tool !== 'inspect_with_recon' &&
        inc.requiredUnitTypes.length > 0 &&
        !inc.requiredUnitTypes.includes(unit.type)
      ) {
        return {
          allowed: false,
          reason: `${unit.name} (${unit.type}) is not qualified for "${inc.title}" (requires ${inc.requiredUnitTypes.join(' or ')}).`,
        };
      }
    }

    // Prevent incompatible dual tasks unless explicit reassignment or cancellation
    if (
      tool !== 'reassign_unit' &&
      tool !== 'cancel_action' &&
      tool !== 'get_unit_status' &&
      (unit.status === 'operating' || unit.status === 'en_route' || unit.status === 'assigned')
    ) {
      return {
        allowed: false,
        reason: `Unit ${unit.name} is already ${unit.status} and cannot execute concurrent tasks without reassignment.`,
      };
    }

    // Route & fuel/battery feasibility check if moving to a district
    if (args.districtId) {
      if (!state.districts[args.districtId]) {
        return { allowed: false, reason: `District "${args.districtId}" does not exist.` };
      }
      const avoidUncertain =
        state.directives.some((d) => d.active && d.parsedIntent === 'avoid_risky_routes') ||
        unit.type !== 'recon';
      const path = findShortestPath(
        state,
        unit.currentDistrictId,
        args.districtId,
        unit.type,
        {
          avoidUncertain,
          avoidFlooded: unit.type !== 'rescue' && unit.type !== 'recon',
          preferredRouteId: args.preferredRouteId,
          avoidRouteIds: args.avoidRouteIds,
        }
      );

      if (!path.reachable) {
        return {
          allowed: false,
          reason: path.blockedReason ?? `No feasible route to ${args.districtId}.`,
        };
      }

      if (unit.type === 'recon') {
        const neededBattery = path.totalBatteryCost + (args.resourceCost?.battery ?? 0);
        if (unit.battery < neededBattery || state.resources.batteryPower < neededBattery) {
          return {
            allowed: false,
            reason: `Insufficient battery for ${unit.name} (need ${neededBattery}, have ${unit.battery}).`,
          };
        }
      } else {
        const neededFuel = path.totalFuelCost + (args.resourceCost?.fuel ?? 0);
        const preserveFuel = state.directives.some(
          (d) => d.active && d.parsedIntent === 'preserve_fuel'
        );
        const unitReserve = preserveFuel
          ? SAFETY_RESERVES.MIN_UNIT_FUEL_RESERVE + 8
          : SAFETY_RESERVES.MIN_UNIT_FUEL_RESERVE;
        const isCriticalHospital =
          args.districtId === 'north_hospital' &&
          (state.districts.north_hospital?.backupPowerPct ?? 100) <= 30;

        if (unit.fuel < neededFuel) {
          return {
            allowed: false,
            reason: `Insufficient unit fuel for ${unit.name} (need ${neededFuel}, available ${unit.fuel}).`,
          };
        }
        if (state.resources.fuel < neededFuel) {
          return {
            allowed: false,
            reason: `Insufficient global fuel reserve (need ${neededFuel}, available ${state.resources.fuel}).`,
          };
        }
        if (!isCriticalHospital && unit.fuel - neededFuel < unitReserve) {
          return {
            allowed: false,
            reason: `Blocked by fuel reserve policy: dispatch would drop ${unit.name} below ${unitReserve} reserve.`,
          };
        }
      }

      // Check high-risk human approval gate
      if (
        state.requireHighRiskApproval &&
        !args.bypassApproval &&
        unit.type !== 'recon' &&
        (path.hasFloodedEdge || path.hasUncertainEdge || path.riskScore >= 40)
      ) {
        return {
          allowed: false,
          requiresApproval: true,
          riskWarning: `High-risk dispatch for ${unit.name} to ${state.districts[args.districtId].name} (risk score ${path.riskScore}/100). Awaiting commander approval.`,
          reason: 'Requires explicit human commander approval.',
        };
      }
    }
  }

  // 4. Resource checks for supplies / engineering capacity
  if (args.resourceCost) {
    const cost = args.resourceCost;
    if ((cost.medicalSupplies ?? 0) > state.resources.medicalSupplies) {
      return {
        allowed: false,
        reason: `Insufficient medical supplies (need ${cost.medicalSupplies}, available ${state.resources.medicalSupplies}).`,
      };
    }
    if ((cost.engineeringCapacity ?? 0) > state.resources.engineeringCapacity) {
      return {
        allowed: false,
        reason: `Insufficient engineering repair capacity (need ${cost.engineeringCapacity}, available ${state.resources.engineeringCapacity}).`,
      };
    }
    if ((cost.food ?? 0) > state.resources.food) {
      return {
        allowed: false,
        reason: `Insufficient food supplies (need ${cost.food}, available ${state.resources.food}).`,
      };
    }
    if ((cost.fuel ?? 0) > state.resources.fuel) {
      return {
        allowed: false,
        reason: `Insufficient fuel (need ${cost.fuel}, available ${state.resources.fuel}).`,
      };
    }
  }

  // 5. Route validation
  if (args.routeId && !state.routes[args.routeId]) {
    return { allowed: false, reason: `Route "${args.routeId}" does not exist.` };
  }

  return { allowed: true };
}

function checkUnitCapability(unit: OperationalUnit, tool: ToolName): string | null {
  switch (tool) {
    case 'evacuate_civilians':
      if (unit.type !== 'rescue') {
        return `${unit.name} (${unit.type}) cannot execute civilian evacuations.`;
      }
      break;
    case 'repair_infrastructure':
    case 'clear_route':
      if (unit.type !== 'engineering') {
        return `${unit.name} (${unit.type}) lacks engineering repair tools.`;
      }
      break;
    case 'inspect_with_recon':
      if (unit.type !== 'recon') {
        return `${unit.name} (${unit.type}) cannot perform aerial reconnaissance.`;
      }
      break;
    case 'deliver_supplies':
      if (unit.type !== 'logistics' && unit.type !== 'medical') {
        return `${unit.name} (${unit.type}) is not equipped for medical/supply delivery.`;
      }
      break;
    default:
      break;
  }
  return null;
}

const ResourceCostSchema = z
  .object({
    fuel: z.number().min(0).max(200).optional(),
    medicalSupplies: z.number().min(0).max(200).optional(),
    food: z.number().min(0).max(200).optional(),
    engineeringCapacity: z.number().min(0).max(200).optional(),
    battery: z.number().min(0).max(200).optional(),
  })
  .default({});

export const AIProposedActionSchema = z.object({
  action_type: z.enum([
    'inspect_route',
    'evacuate_civilians',
    'deliver_supplies',
    'repair_infrastructure',
    'clear_route',
    'reassign_unit',
    'dispatch_unit',
    'cancel_action',
  ]),
  unit_id: z.string().min(2).max(60),
  target_id: z.string().min(2).max(80),
  route_preference: z.string().min(2).max(80).optional(),
  priority: z.number().min(1).max(100),
  rationale: z.string().min(3).max(320),
  estimated_resource_cost: ResourceCostSchema,
  dependencies: z.array(z.string().max(80)).max(6).default([]),
  risk_level: z.enum(['low', 'medium', 'moderate', 'high', 'critical']),
  expected_outcome: z.string().min(3).max(240),
  verification_conditions: z.array(z.string().max(180)).max(6).default([]),
});

export const AIStrategicDecisionSchema = z.object({
  situation_summary: z.string().min(5).max(600),
  strategic_objective: z.string().min(4).max(300),
  priority_changes: z
    .array(
      z.object({
        incident_id: z.string().min(2).max(80),
        priority: z.number().min(1).max(100),
        reason: z.string().min(3).max(300),
      })
    )
    .max(8),
  actions: z.array(AIProposedActionSchema).max(8),
  deferred_objectives: z
    .array(
      z.object({
        incident_id: z.string().min(2).max(80),
        reason: z.string().min(3).max(260),
      })
    )
    .max(6),
  tradeoffs: z
    .array(
      z.object({
        decision: z.string().min(3).max(220),
        alternative: z.string().min(3).max(220),
        reason: z.string().min(3).max(300),
      })
    )
    .max(6),
  uncertainties: z.array(z.string().max(220)).max(6).default([]),
  fallback_plan: z.array(z.string().max(240)).max(6).default([]),
  replan_required: z.boolean(),
});

// Keep backward-compatible name exported for tests & callers
export const AIReasoningResponseSchema = AIStrategicDecisionSchema;

export function validateAIReasoningOutput(raw: unknown): {
  valid: boolean;
  data?: AIStrategicDecision;
  error?: string;
} {
  const parsed = AIStrategicDecisionSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      error: `Malformed AI strategic decision schema: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
    };
  }
  return { valid: true, data: parsed.data };
}

export interface GroundedAIProposalCheck {
  proposal: AIProposedAction;
  tool: ToolName;
  resolvedDistrictId?: string;
  resolvedIncidentId?: string;
  resolvedRouteId?: string;
  preferredRouteId?: string;
  avoidRouteIds?: string[];
  allowed: boolean;
  hallucinated: boolean;
  reason?: string;
}

/**
 * Validates every entity reference (unit_id, incident_id, route_id, district_id)
 * in an AI strategic decision against the ACTUAL current WorldState.
 * Rejects hallucinated entities cleanly rather than silently accepting them.
 */
export function groundAndValidateAIDecision(
  decision: AIStrategicDecision,
  state: WorldState
): {
  validPriorityChanges: AIStrategicDecision['priority_changes'];
  validDeferrals: AIStrategicDecision['deferred_objectives'];
  checkedActions: GroundedAIProposalCheck[];
  hallucinationErrors: string[];
} {
  const hallucinationErrors: string[] = [];

  const validPriorityChanges = decision.priority_changes.filter((pc) => {
    if (!state.incidents[pc.incident_id]) {
      hallucinationErrors.push(`Hallucinated incident_id "${pc.incident_id}" in priority_changes`);
      return false;
    }
    return true;
  });

  const validDeferrals = decision.deferred_objectives.filter((def) => {
    if (!state.incidents[def.incident_id]) {
      hallucinationErrors.push(`Hallucinated incident_id "${def.incident_id}" in deferred_objectives`);
      return false;
    }
    return true;
  });

  const seenUnitTargets = new Set<string>();
  const checkedActions: GroundedAIProposalCheck[] = [];

  for (const proposal of decision.actions) {
    const tool = mapAIActionTypeToTool(proposal.action_type);
    const unit = state.units[proposal.unit_id];

    if (!unit) {
      const msg = `Hallucinated unit_id "${proposal.unit_id}" does not exist in Vesper fleet.`;
      hallucinationErrors.push(msg);
      checkedActions.push({
        proposal,
        tool,
        allowed: false,
        hallucinated: true,
        reason: msg,
      });
      continue;
    }

    // Resolve target_id against incidents, routes, or districts
    let resolvedDistrictId: string | undefined;
    let resolvedIncidentId: string | undefined;
    let resolvedRouteId: string | undefined;

    if (state.incidents[proposal.target_id]) {
      const inc = state.incidents[proposal.target_id];
      resolvedIncidentId = inc.id;
      resolvedDistrictId = inc.districtId;
      resolvedRouteId = inc.targetRouteId;
    } else if (state.routes[proposal.target_id]) {
      const route = state.routes[proposal.target_id];
      resolvedRouteId = route.id;
      resolvedDistrictId = unit.currentDistrictId === route.from ? route.to : route.from;
    } else if (state.districts[proposal.target_id]) {
      resolvedDistrictId = proposal.target_id;
    } else {
      const msg = `Hallucinated target_id "${proposal.target_id}" does not match any valid incident, route, or district.`;
      hallucinationErrors.push(msg);
      checkedActions.push({
        proposal,
        tool,
        allowed: false,
        hallucinated: true,
        reason: msg,
      });
      continue;
    }

    // Parse optional route_preference ("route_05" or "avoid:route_03")
    let preferredRouteId: string | undefined;
    let avoidRouteIds: string[] | undefined;
    if (proposal.route_preference) {
      if (proposal.route_preference.startsWith('avoid:')) {
        const avoidId = proposal.route_preference.slice(6).trim();
        if (!state.routes[avoidId]) {
          const msg = `Hallucinated route_preference "${proposal.route_preference}" does not exist.`;
          hallucinationErrors.push(msg);
          checkedActions.push({
            proposal,
            tool,
            resolvedDistrictId,
            resolvedIncidentId,
            resolvedRouteId,
            allowed: false,
            hallucinated: true,
            reason: msg,
          });
          continue;
        }
        avoidRouteIds = [avoidId];
      } else {
        if (!state.routes[proposal.route_preference]) {
          const msg = `Hallucinated route_preference "${proposal.route_preference}" does not exist.`;
          hallucinationErrors.push(msg);
          checkedActions.push({
            proposal,
            tool,
            resolvedDistrictId,
            resolvedIncidentId,
            resolvedRouteId,
            allowed: false,
            hallucinated: true,
            reason: msg,
          });
          continue;
        }
        preferredRouteId = proposal.route_preference;
      }
    }

    // Duplicate proposal guard
    const dedupeKey = `${proposal.unit_id}:${tool}:${proposal.target_id}`;
    if (seenUnitTargets.has(dedupeKey)) {
      checkedActions.push({
        proposal,
        tool,
        resolvedDistrictId,
        resolvedIncidentId,
        resolvedRouteId,
        preferredRouteId,
        avoidRouteIds,
        allowed: false,
        hallucinated: false,
        reason: `Duplicate action proposal (${dedupeKey}) rejected by policy gateway.`,
      });
      continue;
    }
    seenUnitTargets.add(dedupeKey);

    // Check deterministic tool policy (safety, capability, route, reserves, kill switch, dependencies)
    const incCost = resolvedIncidentId ? state.incidents[resolvedIncidentId].requiredResources : {};
    const mergedCost: ResourceCost = {
      ...incCost,
      ...proposal.estimated_resource_cost,
    };

    const policyRes = validateToolPolicy(state, tool, {
      unitId: proposal.unit_id,
      districtId: resolvedDistrictId,
      routeId: resolvedRouteId,
      incidentId: resolvedIncidentId,
      resourceCost: mergedCost,
      preferredRouteId,
      avoidRouteIds,
      bypassApproval: true, // approval gate is enforced at actual executeTool dispatch time
    });

    checkedActions.push({
      proposal,
      tool,
      resolvedDistrictId,
      resolvedIncidentId,
      resolvedRouteId,
      preferredRouteId,
      avoidRouteIds,
      allowed: policyRes.allowed,
      hallucinated: false,
      reason: policyRes.reason,
    });
  }

  return {
    validPriorityChanges,
    validDeferrals,
    checkedActions,
    hallucinationErrors,
  };
}
