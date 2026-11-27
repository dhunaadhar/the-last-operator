import { z } from 'zod';
import type {
  AIReasoningResponse,
  OperationalUnit,
  ResourceCost,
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

export function validateToolPolicy(
  state: WorldState,
  tool: ToolName,
  args: {
    unitId?: string;
    districtId?: string;
    routeId?: string;
    incidentId?: string;
    resourceCost?: ResourceCost;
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
    if (args.districtId && state.districts[args.districtId]) {
      const avoidUncertain =
        state.directives.some((d) => d.active && d.parsedIntent === 'avoid_risky_routes') ||
        unit.type !== 'recon';
      const path = findShortestPath(
        state,
        unit.currentDistrictId,
        args.districtId,
        unit.type,
        { avoidUncertain, avoidFlooded: unit.type !== 'rescue' && unit.type !== 'recon' }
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
        const unitReserve = preserveFuel ? SAFETY_RESERVES.MIN_UNIT_FUEL_RESERVE + 8 : SAFETY_RESERVES.MIN_UNIT_FUEL_RESERVE;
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

export const AIReasoningResponseSchema = z.object({
  observation_summary: z.string().min(5).max(500),
  situation_assessment: z.string().min(5).max(600),
  priority_changes: z
    .array(
      z.object({
        objective: z.string().min(2).max(160),
        reason: z.string().min(3).max(300),
      })
    )
    .max(6),
  plan: z
    .array(
      z.object({
        action: z.string().min(2).max(60),
        target: z.string().min(2).max(80),
        unit: z.string().min(2).max(60),
        reason: z.string().min(3).max(300),
      })
    )
    .max(8),
  risk_assessment: z.object({
    level: z.enum(['low', 'moderate', 'high', 'critical']),
    reason: z.string().min(3).max(300),
  }),
  verification_required: z.boolean(),
  fallback: z.string().min(3).max(300),
});

export function validateAIReasoningOutput(raw: unknown): {
  valid: boolean;
  data?: AIReasoningResponse;
  error?: string;
} {
  const parsed = AIReasoningResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      error: `Malformed AI structured response: ${parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`,
    };
  }
  return { valid: true, data: parsed.data };
}
