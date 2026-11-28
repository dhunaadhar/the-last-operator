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

export type ScenarioId = 'operation_blackout' | 'the_plan_collapses' | 'unknown_crisis';

export type CrisisDifficulty = 'standard' | 'severe' | 'extreme';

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

export type FailureClassification =
  | 'route_collapse'
  | 'unit_disabled'
  | 'resource_exhausted'
  | 'policy_rejected'
  | 'plan_oscillation'
  | 'dependency_blocked'
  | 'intel_conflict'
  | 'infeasible_objective';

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
  aiPriorityOverride?: number;
  aiPriorityReason?: string;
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
  preferredRouteId?: string;
  avoidRouteIds?: string[];
  reason: string;
  priority: number;
  resourceCost: ResourceCost;
  expectedOutcome: string;
  estimatedDuration: number;
  dependencies: string[];
  riskLevel: RiskLevel;
  verificationCriteria: string;
  origin?: 'gemini_ai' | 'deterministic' | 'policy_adapted';
  status: 'planned' | 'awaiting_approval' | 'executing' | 'completed' | 'failed' | 'invalidated' | 'cancelled';
}

export interface MissionPlan {
  version: number;
  createdAtTick: number;
  summary: string;
  strategicObjective?: string;
  actions: PlanAction[];
  invalidationReason?: string;
  source: 'hybrid_ai' | 'deterministic_engine';
  planSignature?: string;
}

export interface DecisionExplanation {
  id: string;
  tick: number;
  timestamp: string;
  title: string;
  explanation: string;
  currentObjective?: string;
  previousObjective?: string;
  evidence?: string;
  selectedAction?: string;
  alternativeConsidered?: string;
  resourceCostSummary?: string;
  riskLevel?: RiskLevel;
  expectedOutcome?: string;
  verificationStatus?: 'pending' | 'verified' | 'failed';
  policyOutcome?: 'validated' | 'adapted' | 'rejected' | 'awaiting_approval' | 'fallback';
  nextDecision?: 'continue' | 'adapted' | 'replan' | 'halt';
  tradeoff?: string;
  source: 'gemini_ai' | 'ai_adapted' | 'deterministic' | 'deterministic_fallback' | 'recovery' | 'commander';
  planVersion: number;
  relatedIncidentId?: string;
  relatedUnitId?: string;
}

export interface RecoveryEvent {
  id: string;
  sequenceNumber: number;
  tick: number;
  timestamp: string;
  failureClass?: FailureClassification;
  cause: string;
  diagnosis?: string;
  originalAction: string;
  affectedObjectiveId?: string;
  affectedUnitId?: string;
  retryBudgetUsed?: number;
  steps: string[];
  status: 'detecting' | 'replanning' | 'executing' | 'recovered' | 'unrecoverable';
  resolvedAtTick?: number;
  verificationStatus?: 'pending' | 'verified' | 'unverified';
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

// Upgraded AI Strategic Decision Schema (Section 3.2)
export type AIProposedActionType =
  | 'inspect_route'
  | 'evacuate_civilians'
  | 'deliver_supplies'
  | 'repair_infrastructure'
  | 'clear_route'
  | 'reassign_unit'
  | 'dispatch_unit'
  | 'cancel_action';

export interface AIProposedAction {
  action_type: AIProposedActionType;
  unit_id: string;
  target_id: string; // incident_id, route_id, or district_id
  route_preference?: string; // optional preferred route_id or 'avoid:<route_id>'
  priority: number; // 1..100 (or 1..10 rank)
  rationale: string;
  estimated_resource_cost: ResourceCost;
  dependencies: string[];
  risk_level: 'low' | 'medium' | 'moderate' | 'high' | 'critical';
  expected_outcome: string;
  verification_conditions: string[];
}

export interface AIStrategicDecision {
  situation_summary: string;
  strategic_objective: string;
  priority_changes: Array<{
    incident_id: string;
    priority: number;
    reason: string;
  }>;
  actions: AIProposedAction[];
  deferred_objectives: Array<{
    incident_id: string;
    reason: string;
  }>;
  tradeoffs: Array<{
    decision: string;
    alternative: string;
    reason: string;
  }>;
  uncertainties: string[];
  fallback_plan: string[];
  replan_required: boolean;
}

// Kept as alias for compatibility
export type AIReasoningResponse = AIStrategicDecision;

export interface AIProposalDecisionTrace {
  id: string;
  tick: number;
  simTime: string;
  source: 'gemini_ai' | 'deterministic';
  proposalSummary: string;
  actionType?: string;
  unitId?: string;
  targetId?: string;
  rationale: string;
  policyStatus: 'validated' | 'rejected' | 'awaiting_approval' | 'adapted';
  policyReason?: string;
  adaptedActionSummary?: string;
  executionStatus: 'pending' | 'executing' | 'completed' | 'failed' | 'skipped';
  verificationStatus: 'pending' | 'verified' | 'unverified' | 'not_applicable';
  verificationEvidence?: string;
  differsFromDeterministic: boolean;
  deterministicAlternative?: string;
  incidentId?: string;
}

export interface PolicyRejectionFeedback {
  tick: number;
  unitId?: string;
  targetId?: string;
  actionType: string;
  reason: string;
  adapted: boolean;
  adaptedSummary?: string;
}

export interface AIInfluenceMetrics {
  totalProposals: number;
  validatedProposals: number;
  rejectedProposals: number;
  hallucinationRejections: number;
  adaptedFromRejection: number;
  alteredExecutionCount: number;
  deterministicFallbackCount: number;
}

export type AIErrorClass =
  | 'none'
  | 'no_key'
  | 'invalid_key'
  | 'empty_response'
  | 'timeout'
  | 'rate_limited'
  | 'invalid_json'
  | 'schema_invalid'
  | 'hallucinated_entity'
  | 'api_error';

export interface AIEngineStatus {
  configured: boolean;
  available: boolean;
  model: string;
  mode: 'gemini_hybrid' | 'deterministic_fallback';
  lastCallTick: number | null;
  lastCallStatus:
    | 'idle'
    | 'ok'
    | 'fallback_no_key'
    | 'fallback_error'
    | 'rate_limited'
    | 'timeout'
    | 'schema_rejected';
  lastErrorClass?: AIErrorClass;
  lastError?: string;
  totalCalls: number;
  successfulCalls: number;
  failedCalls: number;
  lastReasoning?: AIStrategicDecision;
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
  objectivesDeferred: number;
  civiliansProtected: number;
  civiliansAtRisk: number;
  infrastructureRestored: number;
  infrastructureTotal: number;
  resourcesConsumedPct: number;
  failedActions: number;
  invalidActionsRejected: number;
  recoveryActions: number;
  recoveriesSucceeded: number;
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
  | 'storm_intensification'
  | 'civilian_population_shift'
  | 'infrastructure_degradation'
  | 'route_reopening'
  | 'secondary_incident';

export interface UnknownCrisisMeta {
  seed: number;
  difficulty: CrisisDifficulty;
  initialConditionsSummary: string;
  observedEventCount: number;
  initialIncidentDistribution: Record<string, number>;
  simultaneousEventsEnabled: boolean;
}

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
  decisionTraces: AIProposalDecisionTrace[];
  aiInfluence: AIInfluenceMetrics;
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
  difficulty?: CrisisDifficulty;
  unknownCrisisMeta?: UnknownCrisisMeta;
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
  decisionTraces: AIProposalDecisionTrace[];
  rejectionFeedback: PolicyRejectionFeedback[];
  recentPlanSignatures: string[];
  planOscillationCount: number;
  aiInfluence: AIInfluenceMetrics;
  recoveryEvents: RecoveryEvent[];
  pendingApprovals: PendingApproval[];
  directives: HumanDirective[];
  activityStream: ActivityEvent[];
  auditLog: AuditRecord[];
  auditChainValid: boolean;
  replaySnapshots: ReplaySnapshot[];
  aiStatus: AIEngineStatus;
  aiEnabled?: boolean;
  metrics: MissionMetrics;
  stuckCounter: number;
  safetyInterventions: number;
  scriptedDemoStage: number;
  missionReport: MissionReport | null;
}

// Benchmark & Comparative Evaluation Types (Section 5)
export type BenchmarkComparisonMode = 'operator_vs_baseline' | 'ai_vs_deterministic';

export interface AgentRunMetrics {
  agentName: 'baseline' | 'the_last_operator' | 'deterministic_operator' | 'hybrid_ai_operator';
  seed: number;
  finalState: AgentState;
  objectivesCompleted: number;
  objectivesTotal: number;
  objectivesAbandoned: number;
  civiliansRescued: number;
  civiliansProtected: number;
  civiliansTotal: number;
  infrastructureRestored: number;
  infrastructureTotal: number;
  missionCompletionPct: number;
  missionTimeTicks: number;
  criticalResolutionAvgTicks: number | null;
  resourcesConsumedPct: number;
  resourceWaste: number;
  failedActions: number;
  replans: number;
  recoveries: number;
  recoverySuccessCount: number;
  recoverySuccessRatePct: number;
  invalidActionsRejected: number;
  aiCalls: number;
  aiFallbacks: number;
  missionScore: number;
  success: boolean;
}

export interface BenchmarkRunComparison {
  runIndex: number;
  seed: number;
  difficulty: CrisisDifficulty;
  eventCount: number;
  baseline: AgentRunMetrics;
  operator: AgentRunMetrics;
  scoreDelta: number; // operator - baseline (honest: can be positive, 0, or negative)
  completionDeltaPct: number;
}

export interface AgentAggregateStats {
  averageScore: number;
  medianScore: number;
  bestScore: number;
  worstScore: number;
  stdDevScore: number;
  averageCompletionPct: number;
  averageCivilianProtectedPct: number;
  averageRecoveryRatePct: number;
  averageResourceConsumedPct: number;
  averageFailedActions: number;
  averageReplans: number;
  averageMissionTicks: number;
  averageCriticalResolutionTicks: number | null;
  successRatePct: number;
  totalRecoveries: number;
  totalInvalidRejected: number;
  totalAICalls: number;
  totalAIFallbacks: number;
}

export interface PairedBenchmarkStats {
  meanScoreDelta: number;
  stdDevScoreDelta: number;
  ci95Low: number;
  ci95High: number;
  statisticallySignificant95: boolean;
}

export interface BenchmarkReport {
  id: string;
  generatedAt: string;
  appVersion: string;
  comparisonMode: BenchmarkComparisonMode;
  operatorLabel: string;
  baselineLabel: string;
  aiModel: string;
  aiEnabledForOperator: boolean;
  runsCount: number;
  baseSeed: number;
  seeds: number[];
  difficulty: CrisisDifficulty;
  durationMs: number;
  cancelled: boolean;
  baselineStats: AgentAggregateStats;
  operatorStats: AgentAggregateStats;
  pairedStats: PairedBenchmarkStats;
  operatorWins: number;
  baselineWins: number;
  ties: number;
  runs: BenchmarkRunComparison[];
}

// Stress Test & Robustness Suite Types (Section 6)
export interface StressTestCaseResult {
  id: string;
  name: string;
  category: 'edge_case' | 'seeded_variation';
  seed: number;
  passed: boolean;
  finalState: AgentState;
  missionScore: number;
  objectivesCompleted: number;
  objectivesTotal: number;
  recoveries: number;
  recoveriesSucceeded: number;
  failedActions: number;
  invalidActionsRejected: number;
  planOscillationsDetected: number;
  stuckDetected: boolean;
  resourceExhausted: boolean;
  killSwitchVerified?: boolean;
  fallbackActivated?: boolean;
  durationMs: number;
  notes: string;
}

export interface StressTestReport {
  id: string;
  generatedAt: string;
  totalCases: number;
  casesPassed: number;
  cancelled: boolean;
  durationMs: number;
  missionsCompleted: number;
  missionCompletionRatePct: number;
  totalObjectivesCompleted: number;
  totalObjectivesAttempted: number;
  meanMissionScore: number;
  recoverySuccessRatePct: number;
  actionFailureRatePct: number;
  invalidActionRejectionCount: number;
  stuckAgentRatePct: number;
  resourceExhaustionRatePct: number;
  killSwitchResponseOk: boolean;
  agentFallbackFrequencyPct: number;
  cases: StressTestCaseResult[];
}

// Operator Authorization, Kill Switch Code & Credential Recovery Types
export type RecoveryTarget = 'login' | 'kill_switch';

export interface SecurityQuestionPrompt {
  id: string;
  question: string;
}

export interface OperatorProfile {
  loginId: string;
  role: 'AUTHORIZED_OPERATOR';
  maskedRecoveryEmail: string;
  recoveryEmail: string;
  securityQuestions: SecurityQuestionPrompt[];
  securityQuestionsConfigured: boolean;
  questionBank: string[];
  passwordUpdatedAt: string;
  killSwitchCodeUpdatedAt: string;
}

export interface AuthStatusResponse {
  needsSetup: boolean;
  authEnforced: boolean;
  smtpConfigured: boolean;
  emailRecoveryConfigured: boolean;
}

export interface AuthSessionInfo {
  token: string;
  expiresAt: string;
  operator: OperatorProfile;
}

export interface RecoveryOptionsResponse {
  maskedRecoveryEmail: string;
  emailRecoveryConfigured: boolean;
  securityQuestions: SecurityQuestionPrompt[];
  securityQuestionsConfigured: boolean;
  questionBank: string[];
  smtpConfigured: boolean;
}

export interface EmailRecoveryRequestResponse {
  challengeId: string;
  target: RecoveryTarget;
  maskedEmail: string;
  expiresInSeconds: number;
  deliveryMode: 'smtp' | 'testing_preview';
  message: string;
  testingInboxPreview?: {
    to: string;
    subject: string;
    verificationCode: string;
    note: string;
  };
}

export interface RecoveryCompletionResponse {
  success: boolean;
  target: RecoveryTarget;
  recoveredLoginId: string;
  message: string;
}

