export type AgentState =
  | 'INITIALIZING'
  | 'OBSERVING'
  | 'ASSESSING'
  | 'PLANNING'
  | 'EXECUTING'
  | 'VERIFYING'
  | 'REPLANNING'
  | 'RECOVERING'
  | 'PAUSED'
  | 'MISSION_COMPLETE'
  | 'MISSION_FAILED'
  | 'EMERGENCY_STOPPED';

export type MissionMode = 'autonomous' | 'command' | 'crisis';

export type ScenarioId = 'operation_blackout' | 'the_plan_collapses';

export type UnitType = 'rescue' | 'medical' | 'logistics' | 'engineering' | 'recon';

export type UnitStatus =
  | 'idle'
  | 'assigned'
  | 'en_route'
  | 'operating'
  | 'returning'
  | 'unavailable'
  | 'disabled';

export type RouteStatus = 'clear' | 'blocked' | 'flooded' | 'uncertain';

export type RiskLevel = 'low' | 'moderate' | 'high' | 'critical';

export type InfrastructureType =
  | 'hospital'
  | 'power'
  | 'communications'
  | 'water'
  | 'depot'
  | 'residential'
  | 'industrial';

export type IncidentType =
  | 'evacuation'
  | 'power_restoration'
  | 'medical_delivery'
  | 'medical_stabilization'
  | 'comms_repair'
  | 'route_clearance'
  | 'recon_verification'
  | 'hazard_containment';

export type IncidentStatus =
  | 'active'
  | 'in_progress'
  | 'completed_unverified'
  | 'verified'
  | 'failed'
  | 'deferred';

export interface District {
  id: string;
  name: string;
  code: string;
  x: number; // SVG map coordinate 0..1000
  y: number; // SVG map coordinate 0..620
  population: number;
  populationTier: 'Low' | 'Medium' | 'High';
  riskLevel: RiskLevel;
  infrastructureType: InfrastructureType;
  infrastructureHealth: number; // 0..100
  backupPowerPct?: number; // For hospital / critical infra
  floodLevel: number; // 0..100
  commsIntegrity: number; // 0..100
  intelVerified: boolean;
  notes: string;
}

export interface RouteEdge {
  id: string;
  label: string;
  from: string;
  to: string;
  distance: number; // km
  baseTravelTicks: number;
  fuelCost: number;
  status: RouteStatus;
  riskLevel: RiskLevel;
  intelConfidence: 'verified' | 'conflicting' | 'unverified';
  conflictReports?: string[];
  blockedReason?: string;
}

export interface UnitActionHistory {
  tick: number;
  action: string;
  target: string;
  outcome: 'dispatched' | 'completed' | 'failed' | 'cancelled' | 'rerouted';
  detail: string;
}

export interface OperationalUnit {
  id: string;
  name: string;
  callsign: string;
  type: UnitType;
  status: UnitStatus;
  currentDistrictId: string;
  fromDistrictId: string;
  toDistrictId: string | null;
  edgeProgress: number; // 0..1 interpolation along active edge
  activeEdgeId: string | null;
  remainingPath: string[]; // sequence of district IDs
  targetDistrictId: string | null;
  etaTicks: number;
  speed: number; // progress multiplier
  capacity: number; // civilians / patients / supply units
  fuel: number;
  maxFuel: number;
  supplies: number;
  maxSupplies: number;
  repairCapacity: number;
  maxRepairCapacity: number;
  battery: number;
  maxBattery: number;
  assignedIncidentId: string | null;
  assignedActionId: string | null;
  operatingTicksLeft: number;
  disabledReason?: string;
  recentActions: UnitActionHistory[];
}

export interface ResourceCost {
  fuel?: number;
  medicalSupplies?: number;
  food?: number;
  engineeringCapacity?: number;
  battery?: number;
}

export interface Incident {
  id: string;
  title: string;
  description: string;
  type: IncidentType;
  districtId: string;
  targetRouteId?: string;
  severity: number; // 0..100
  affectedCivilians: number;
  civiliansProtected: number;
  timeSensitivity: number; // 0..100
  deadlineTick: number;
  infrastructureCriticality: number; // 0..100
  requiredUnitTypes: UnitType[];
  requiredResources: ResourceCost;
  status: IncidentStatus;
  assignedUnitId: string | null;
  workTotal: number;
  workRemaining: number;
  dependencies: string[];
  priorityScore: number;
  feasibilityScore: number;
  retryCount: number;
  cooldownUntilTick: number;
  createdAtTick: number;
  verifiedAtTick?: number;
  verificationEvidence?: string;
  failureReason?: string;
}

export interface GlobalResources {
  fuel: number;
  maxFuel: number;
  medicalSupplies: number;
  maxMedicalSupplies: number;
  food: number;
  maxFood: number;
  rescueCapacity: number;
  maxRescueCapacity: number;
  engineeringCapacity: number;
  maxEngineeringCapacity: number;
  batteryPower: number;
  maxBatteryPower: number;
}

export type ToolName =
  | 'get_world_state'
  | 'get_incidents'
  | 'get_unit_status'
  | 'get_resources'
  | 'inspect_district'
  | 'inspect_route'
  | 'inspect_infrastructure'
  | 'dispatch_unit'
  | 'move_unit'
  | 'evacuate_civilians'
  | 'deliver_supplies'
  | 'repair_infrastructure'
  | 'clear_route'
  | 'inspect_with_recon'
  | 'reassign_unit'
  | 'cancel_action'
  | 'verify_objective'
  | 'create_plan'
  | 'update_plan';

export interface PlanAction {
  id: string;
  tool: ToolName;
  targetId: string;
  targetLabel: string;
  districtId: string;
  unitId: string;
  unitName: string;
  incidentId?: string;
  routePath: string[];
  reason: string;
  priority: number;
  resourceCost: ResourceCost;
  expectedOutcome: string;
  estimatedDuration: number;
  dependencies: string[];
  riskLevel: RiskLevel;
  verificationCriteria: string;
  status: 'planned' | 'awaiting_approval' | 'executing' | 'completed' | 'failed' | 'invalidated' | 'cancelled';
}

export interface MissionPlan {
  version: number;
  createdAtTick: number;
  summary: string;
  actions: PlanAction[];
  invalidationReason?: string;
  source: 'hybrid_ai' | 'deterministic_engine';
}

export interface DecisionExplanation {
  id: string;
  tick: number;
  timestamp: string;
  title: string;
  explanation: string;
  tradeoff?: string;
  source: 'gemini_ai' | 'deterministic';
  planVersion: number;
  relatedIncidentId?: string;
  relatedUnitId?: string;
}

export interface RecoveryEvent {
  id: string;
  sequenceNumber: number;
  tick: number;
  timestamp: string;
  cause: string;
  originalAction: string;
  affectedObjectiveId?: string;
  affectedUnitId?: string;
  steps: string[];
  status: 'detecting' | 'replanning' | 'executing' | 'recovered' | 'unrecoverable';
  resolvedAtTick?: number;
}

export type ActivityCategory =
  | 'agent_decision'
  | 'unit_activity'
  | 'threat'
  | 'failure'
  | 'recovery'
  | 'verification'
  | 'commander'
  | 'safety';

export type EventSeverity = 'info' | 'warning' | 'critical' | 'success';

export interface ActivityEvent {
  id: string;
  tick: number;
  simTime: string;
  wallTime: string;
  category: ActivityCategory;
  severity: EventSeverity;
  code: string;
  message: string;
  relatedUnitId?: string;
  relatedIncidentId?: string;
  result?: string;
  details?: Record<string, unknown>;
}

export interface AuditRecord {
  eventId: string;
  sequence: number;
  timestamp: string;
  simTick: number;
  agentCycle: number;
  eventType: string;
  observation: string;
  decision: string;
  action: string;
  target: string;
  assignedUnit: string;
  resourcesBefore: Partial<GlobalResources>;
  resourcesAfter: Partial<GlobalResources>;
  result: 'success' | 'failed' | 'rejected' | 'blocked' | 'recorded';
  verification: string;
  failureDetails?: string;
  planVersion: number;
  prevHash: string;
  hash: string;
}

export interface PendingApproval {
  id: string;
  tick: number;
  action: PlanAction;
  riskReason: string;
  status: 'pending' | 'approved' | 'denied';
}

export interface HumanDirective {
  id: string;
  tick: number;
  timestamp: string;
  text: string;
  parsedIntent:
    | 'prioritize_hospital'
    | 'preserve_fuel'
    | 'protect_riverside'
    | 'avoid_risky_routes'
    | 'focus_evacuation'
    | 'restore_power_first'
    | 'custom';
  active: boolean;
}

export interface AIReasoningResponse {
  observation_summary: string;
  situation_assessment: string;
  priority_changes: Array<{
    objective: string;
    reason: string;
  }>;
  plan: Array<{
    action: string;
    target: string;
    unit: string;
    reason: string;
  }>;
  risk_assessment: {
    level: RiskLevel;
    reason: string;
  };
  verification_required: boolean;
  fallback: string;
}

export interface AIEngineStatus {
  configured: boolean;
  available: boolean;
  model: string;
  mode: 'gemini_hybrid' | 'deterministic_fallback';
  lastCallTick: number | null;
  lastCallStatus: 'idle' | 'ok' | 'fallback_no_key' | 'fallback_error' | 'rate_limited';
  lastError?: string;
  totalCalls: number;
  lastReasoning?: AIReasoningResponse;
}

export interface ScoreBreakdown {
  civilianProtection: number; // 0..30
  objectiveCompletion: number; // 0..25
  infrastructureRecovery: number; // 0..15
  resourceEfficiency: number; // 0..10
  operationalReliability: number; // 0..10
  recoveryEffectiveness: number; // 0..10
  totalScore: number; // 0..100
}

export interface MissionMetrics {
  objectivesCompleted: number;
  objectivesRemaining: number;
  objectivesFailed: number;
  civiliansProtected: number;
  civiliansAtRisk: number;
  infrastructureRestored: number;
  infrastructureTotal: number;
  resourcesConsumedPct: number;
  failedActions: number;
  recoveryActions: number;
  replans: number;
  verificationsPassed: number;
  verificationsAttempted: number;
  verificationRatePct: number;
  missionCompletionPct: number;
  scoreBreakdown: ScoreBreakdown;
}

export type DisruptionType =
  | 'block_road'
  | 'expand_flood'
  | 'disable_unit'
  | 'critical_power_failure'
  | 'comms_outage'
  | 'supply_shortage'
  | 'conflicting_intel'
  | 'new_emergency'
  | 'storm_intensification';

export interface ReplaySnapshot {
  tick: number;
  simTime: string;
  agentState: AgentState;
  planVersion: number;
  summary: string;
  units: Array<{ id: string; districtId: string; status: UnitStatus; fuel: number }>;
  incidents: Array<{ id: string; status: IncidentStatus; severity: number }>;
}

export interface MissionReport {
  missionId: string;
  scenarioName: string;
  objective: string;
  generatedAt: string;
  durationTicks: number;
  durationFormatted: string;
  finalState: AgentState;
  initialConditions: string[];
  finalConditions: string[];
  objectivesCompleted: Array<{ id: string; title: string; verifiedAtTick?: number; evidence?: string }>;
  objectivesIncomplete: Array<{ id: string; title: string; status: string; reason?: string }>;
  civiliansProtected: number;
  civiliansAtRisk: number;
  infrastructureRestored: string[];
  resourcesConsumed: Record<string, { initial: number; remaining: number; consumed: number }>;
  failures: Array<{ tick: number; action: string; cause: string }>;
  recoveryEvents: RecoveryEvent[];
  totalReplans: number;
  keyDecisions: DecisionExplanation[];
  humanDirectives: HumanDirective[];
  safetyInterventions: number;
  killSwitchActivated: boolean;
  killSwitchReason?: string;
  finalScore: ScoreBreakdown;
  lessonsLearned: string[];
  auditChainValid: boolean;
  auditRecordCount: number;
}

export interface WorldState {
  missionId: string;
  scenarioId: ScenarioId;
  scenarioName: string;
  missionObjective: string;
  seed: number;
  tick: number;
  maxTicks: number;
  simSpeed: 1 | 2 | 4 | 8;
  running: boolean;
  paused: boolean;
  mode: MissionMode;
  stormIntensity: number; // 1..5
  agentState: AgentState;
  previousAgentState: AgentState;
  agentCycle: number;
  killSwitch: {
    active: boolean;
    activatedAtTick: number | null;
    activatedAtWall: string | null;
    reason: string | null;
  };
  chaosMode: {
    enabled: boolean;
    intervalTicks: number;
    nextTriggerTick: number;
    eventsTriggered: number;
  };
  requireHighRiskApproval: boolean;
  districts: Record<string, District>;
  routes: Record<string, RouteEdge>;
  units: Record<string, OperationalUnit>;
  incidents: Record<string, Incident>;
  resources: GlobalResources;
  initialResources: GlobalResources;
  currentPlan: MissionPlan;
  decisionExplanations: DecisionExplanation[];
  recoveryEvents: RecoveryEvent[];
  pendingApprovals: PendingApproval[];
  directives: HumanDirective[];
  activityStream: ActivityEvent[];
  auditLog: AuditRecord[];
  auditChainValid: boolean;
  replaySnapshots: ReplaySnapshot[];
  aiStatus: AIEngineStatus;
  metrics: MissionMetrics;
  stuckCounter: number;
  safetyInterventions: number;
  scriptedDemoStage: number;
  missionReport: MissionReport | null;
}
