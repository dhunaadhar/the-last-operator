import type {
  CrisisDifficulty,
  DisruptionType,
  Incident,
  WorldState,
} from '../../shared/types';

/**
 * Deterministic PRNG (Mulberry32) so any seed + difficulty reproduces the exact
 * initial conditions and hidden dynamic event sequence.
 */
export function createSeededRng(seed: number): () => number {
  let t = seed >>> 0;
  return function nextRandom(): number {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

export interface HiddenScheduledEvent {
  id: string;
  triggerTick: number;
  type: DisruptionType;
  targetRouteId?: string;
  targetUnitId?: string;
  targetDistrictId?: string;
  fired: boolean;
}

interface HiddenCrisisSchedule {
  seed: number;
  difficulty: CrisisDifficulty;
  events: HiddenScheduledEvent[];
}

/**
 * STRICT INFORMATION ISOLATION BOUNDARY (Section 4.4):
 * Future event schedules are stored strictly inside this private WeakMap keyed
 * by WorldState object reference. They are NEVER stored on WorldState, NEVER
 * serialized to JSON, NEVER sent to the Observation Engine, and NEVER readable
 * by the AI Strategic Engine or Deterministic Planner.
 */
const hiddenSchedules = new WeakMap<WorldState, HiddenCrisisSchedule>();

const WEIGHTED_EVENT_POOL: Array<{ type: DisruptionType; weight: number }> = [
  { type: 'block_road', weight: 18 },
  { type: 'expand_flood', weight: 12 },
  { type: 'conflicting_intel', weight: 14 },
  { type: 'critical_power_failure', weight: 10 },
  { type: 'comms_outage', weight: 9 },
  { type: 'supply_shortage', weight: 9 },
  { type: 'disable_unit', weight: 7 },
  { type: 'new_emergency', weight: 9 },
  { type: 'civilian_population_shift', weight: 7 },
  { type: 'storm_intensification', weight: 7 },
  { type: 'infrastructure_degradation', weight: 8 },
  { type: 'route_reopening', weight: 6 },
  { type: 'secondary_incident', weight: 8 },
];

const CANDIDATE_BLOCK_ROUTES = [
  'route_03',
  'route_04',
  'route_05',
  'route_06',
  'route_07',
  'route_08',
  'route_09',
  'route_11',
  'route_14',
  'route_15',
];

const CANDIDATE_DISTRICTS = [
  'west_residential',
  'east_residential',
  'water_treatment',
  'industrial_zone',
  'central_district',
  'riverside',
];

function pickWeightedEvent(rng: () => number, exclude: Set<DisruptionType>): DisruptionType {
  const candidates = WEIGHTED_EVENT_POOL.filter((e) => !exclude.has(e.type));
  const total = candidates.reduce((s, c) => s + c.weight, 0);
  let r = rng() * total;
  for (const item of candidates) {
    r -= item.weight;
    if (r <= 0) return item.type;
  }
  return candidates[0]?.type ?? 'block_road';
}

export function generateUnknownCrisisIncidentsAndSchedule(
  state: WorldState,
  seed: number,
  difficulty: CrisisDifficulty
): {
  initialDistribution: Record<string, number>;
  initialConditionsSummary: string;
  scheduledCount: number;
} {
  const rng = createSeededRng(seed);

  // Difficulty parameters (balanced so scenarios stay genuinely challenging yet playable)
  const config =
    difficulty === 'extreme'
      ? {
          initialIncidents: 6,
          eventCount: 10,
          minInterval: 4,
          maxInterval: 8,
          simultaneousChance: 0.3,
          initialBlockedRoutes: 3,
          fuelScale: 0.85,
          medScale: 0.85,
          engScale: 0.9,
          stormStart: 3,
        }
      : difficulty === 'severe'
        ? {
            initialIncidents: 5,
            eventCount: 8,
            minInterval: 5,
            maxInterval: 10,
            simultaneousChance: 0.2,
            initialBlockedRoutes: 2,
            fuelScale: 0.92,
            medScale: 0.92,
            engScale: 0.95,
            stormStart: 2,
          }
        : {
            initialIncidents: 4,
            eventCount: 6,
            minInterval: 6,
            maxInterval: 12,
            simultaneousChance: 0.0,
            initialBlockedRoutes: 1,
            fuelScale: 1.0,
            medScale: 1.0,
            engScale: 1.0,
            stormStart: 2,
          };

  state.stormIntensity = config.stormStart;
  state.resources.fuel = Math.round(state.resources.fuel * config.fuelScale);
  state.resources.medicalSupplies = Math.round(state.resources.medicalSupplies * config.medScale);
  state.resources.engineeringCapacity = Math.round(state.resources.engineeringCapacity * config.engScale);
  state.initialResources = { ...state.resources };

  // Reset all routes clear, then deterministically disrupt N routes without isolating any node completely
  for (const route of Object.values(state.routes)) {
    route.status = 'clear';
    route.riskLevel = 'low';
    route.intelConfidence = 'verified';
    route.blockedReason = undefined;
    route.conflictReports = undefined;
  }

  const blockedInitially: string[] = [];
  const shuffledRoutes = [...CANDIDATE_BLOCK_ROUTES].sort(() => rng() - 0.5);
  for (const rId of shuffledRoutes) {
    if (blockedInitially.length >= config.initialBlockedRoutes) break;
    // Never block both exits of Riverside simultaneously at t=0
    if (rId === 'route_05' && blockedInitially.includes('route_03')) continue;
    if (rId === 'route_03' && blockedInitially.includes('route_05')) continue;
    const route = state.routes[rId];
    if (route) {
      route.status = 'blocked';
      route.riskLevel = 'critical';
      route.blockedReason = 'Initial seismic/storm debris blockage';
      blockedInitially.push(rId);
    }
  }

  // Build seeded incident templates
  const templatePool: Array<() => Incident> = [
    () => ({
      id: 'inc_hospital_power',
      title: 'Restore North Hospital Power',
      description: 'Hospital backup generators draining under storm surge load.',
      type: 'power_restoration',
      districtId: 'north_hospital',
      severity: Math.round(80 + rng() * 14),
      affectedCivilians: Math.round(140 + rng() * 80),
      civiliansProtected: 0,
      timeSensitivity: Math.round(78 + rng() * 14),
      deadlineTick: Math.round(44 + rng() * 16),
      infrastructureCriticality: 98,
      requiredUnitTypes: ['engineering'],
      requiredResources: { fuel: 10, engineeringCapacity: 22 },
      status: 'active',
      assignedUnitId: null,
      workTotal: 5,
      workRemaining: 5,
      dependencies: [],
      priorityScore: 0,
      feasibilityScore: 0,
      retryCount: 0,
      cooldownUntilTick: 0,
      createdAtTick: 0,
    }),
    () => ({
      id: 'inc_riverside_evac',
      title: 'Evacuate Riverside Flood Sector',
      description: 'Flood surge cresting embankment walls across Riverside.',
      type: 'evacuation',
      districtId: 'riverside',
      severity: Math.round(78 + rng() * 16),
      affectedCivilians: Math.round(95 + rng() * 65),
      civiliansProtected: 0,
      timeSensitivity: Math.round(76 + rng() * 16),
      deadlineTick: Math.round(48 + rng() * 18),
      infrastructureCriticality: 52,
      requiredUnitTypes: ['rescue'],
      requiredResources: { fuel: 10 },
      status: 'active',
      assignedUnitId: null,
      workTotal: 5,
      workRemaining: 5,
      dependencies: [],
      priorityScore: 0,
      feasibilityScore: 0,
      retryCount: 0,
      cooldownUntilTick: 0,
      createdAtTick: 0,
    }),
    () => {
      const distId = rng() > 0.5 ? 'east_residential' : 'west_residential';
      const distName = state.districts[distId].name;
      return {
        id: `inc_med_${distId}`,
        title: `Medical Stabilization — ${distName}`,
        description: `Emergency shelters at ${distName} report urgent trauma and oxygen shortages.`,
        type: 'medical_stabilization',
        districtId: distId,
        severity: Math.round(70 + rng() * 18),
        affectedCivilians: Math.round(60 + rng() * 50),
        civiliansProtected: 0,
        timeSensitivity: Math.round(68 + rng() * 18),
        deadlineTick: Math.round(54 + rng() * 18),
        infrastructureCriticality: 62,
        requiredUnitTypes: ['medical', 'logistics'],
        requiredResources: { fuel: 8, medicalSupplies: 20 },
        status: 'active',
        assignedUnitId: null,
        workTotal: 4,
        workRemaining: 4,
        dependencies: [],
        priorityScore: 0,
        feasibilityScore: 0,
        retryCount: 0,
        cooldownUntilTick: 0,
        createdAtTick: 0,
      };
    },
    () => ({
      id: 'inc_comms_repair',
      title: 'Restore Comms Tower Relay Array',
      description: 'Gale damage degraded citywide dispatch relay telemetry.',
      type: 'comms_repair',
      districtId: 'comms_tower',
      severity: Math.round(64 + rng() * 18),
      affectedCivilians: Math.round(35 + rng() * 35),
      civiliansProtected: 0,
      timeSensitivity: Math.round(60 + rng() * 18),
      deadlineTick: Math.round(60 + rng() * 20),
      infrastructureCriticality: 88,
      requiredUnitTypes: ['engineering'],
      requiredResources: { fuel: 8, engineeringCapacity: 18 },
      status: 'active',
      assignedUnitId: null,
      workTotal: 4,
      workRemaining: 4,
      dependencies: [],
      priorityScore: 0,
      feasibilityScore: 0,
      retryCount: 0,
      cooldownUntilTick: 0,
      createdAtTick: 0,
    }),
    () => ({
      id: 'inc_industrial_recon',
      title: 'Aerial Recon — Industrial Hazard Scan',
      description: 'Unverified containment alarms around Industrial Zone substation.',
      type: 'recon_verification',
      districtId: 'industrial_zone',
      severity: Math.round(62 + rng() * 16),
      affectedCivilians: Math.round(45 + rng() * 40),
      civiliansProtected: 0,
      timeSensitivity: Math.round(58 + rng() * 16),
      deadlineTick: Math.round(66 + rng() * 18),
      infrastructureCriticality: 76,
      requiredUnitTypes: ['recon', 'logistics'],
      requiredResources: { battery: 12, food: 12 },
      status: 'active',
      assignedUnitId: null,
      workTotal: 3,
      workRemaining: 3,
      dependencies: [],
      priorityScore: 0,
      feasibilityScore: 0,
      retryCount: 0,
      cooldownUntilTick: 0,
      createdAtTick: 0,
    }),
    () => ({
      id: 'inc_water_evac',
      title: 'Stabilize Water Treatment Surge',
      description: 'Backflow flooding threatens municipal pumping staff and water relays.',
      type: 'evacuation',
      districtId: 'water_treatment',
      severity: Math.round(68 + rng() * 18),
      affectedCivilians: Math.round(50 + rng() * 45),
      civiliansProtected: 0,
      timeSensitivity: Math.round(65 + rng() * 16),
      deadlineTick: Math.round(62 + rng() * 18),
      infrastructureCriticality: 80,
      requiredUnitTypes: ['rescue', 'medical'],
      requiredResources: { fuel: 8 },
      status: 'active',
      assignedUnitId: null,
      workTotal: 4,
      workRemaining: 4,
      dependencies: [],
      priorityScore: 0,
      feasibilityScore: 0,
      retryCount: 0,
      cooldownUntilTick: 0,
      createdAtTick: 0,
    }),
  ];

  // Always include top 2 core emergencies, then randomly pick remaining up to initialIncidents
  const selectedTemplates = [
    templatePool[0],
    templatePool[1],
    ...templatePool.slice(2).sort(() => rng() - 0.5),
  ].slice(0, config.initialIncidents);

  const incidents: Record<string, Incident> = {};
  const initialDistribution: Record<string, number> = {};
  for (const builder of selectedTemplates) {
    const inc = builder();
    incidents[inc.id] = inc;
    initialDistribution[inc.type] = (initialDistribution[inc.type] ?? 0) + 1;
  }
  state.incidents = incidents;

  // Vary hospital backup power & riverside flood slightly by seed
  if (state.districts.north_hospital) {
    state.districts.north_hospital.backupPowerPct = Math.round(36 + rng() * 20);
  }
  if (state.districts.riverside) {
    state.districts.riverside.floodLevel = Math.round(56 + rng() * 20);
  }

  // Generate HIDDEN future event schedule (strictly isolated from WorldState!)
  const events: HiddenScheduledEvent[] = [];
  let cursorTick = Math.max(3, Math.round(3 + rng() * 3));
  let disabledUnitBudget = difficulty === 'extreme' ? 1 : difficulty === 'severe' ? 1 : 0;
  let powerFailureCount = 0;

  for (let i = 0; i < config.eventCount && cursorTick < state.maxTicks - 12; i++) {
    const exclude = new Set<DisruptionType>();
    if (disabledUnitBudget <= 0) exclude.add('disable_unit');
    if (powerFailureCount >= 1) exclude.add('critical_power_failure');
    if (i === 0) exclude.add('route_reopening'); // don't reopen before disruptions happen

    const chosenType = pickWeightedEvent(rng, exclude);
    if (chosenType === 'disable_unit') disabledUnitBudget -= 1;
    if (chosenType === 'critical_power_failure') powerFailureCount += 1;

    events.push({
      id: `hid-${seed}-${i + 1}`,
      triggerTick: cursorTick,
      type: chosenType,
      targetRouteId:
        chosenType === 'block_road' || chosenType === 'conflicting_intel'
          ? CANDIDATE_BLOCK_ROUTES[Math.floor(rng() * CANDIDATE_BLOCK_ROUTES.length)]
          : undefined,
      targetDistrictId:
        CANDIDATE_DISTRICTS[Math.floor(rng() * CANDIDATE_DISTRICTS.length)],
      fired: false,
    });

    // Optional simultaneous second event on severe/extreme
    if (
      config.simultaneousChance > 0 &&
      i + 1 < config.eventCount &&
      rng() < config.simultaneousChance
    ) {
      const simExclude = new Set<DisruptionType>([chosenType, 'disable_unit', 'critical_power_failure']);
      const secondType = pickWeightedEvent(rng, simExclude);
      events.push({
        id: `hid-${seed}-${i + 1}b`,
        triggerTick: cursorTick,
        type: secondType,
        targetRouteId:
          secondType === 'conflicting_intel'
            ? CANDIDATE_BLOCK_ROUTES[Math.floor(rng() * CANDIDATE_BLOCK_ROUTES.length)]
            : undefined,
        targetDistrictId:
          CANDIDATE_DISTRICTS[Math.floor(rng() * CANDIDATE_DISTRICTS.length)],
        fired: false,
      });
      i += 1;
    }

    const step =
      config.minInterval + Math.floor(rng() * (config.maxInterval - config.minInterval + 1));
    cursorTick += step;
  }

  hiddenSchedules.set(state, {
    seed,
    difficulty,
    events,
  });

  return {
    initialDistribution,
    initialConditionsSummary: `${Object.keys(incidents).length} initial emergencies, ${blockedInitially.length} blocked corridor(s), Storm Cat ${state.stormIntensity}/5, Fuel ${state.resources.fuel}`,
    scheduledCount: events.length,
  };
}

/**
 * Called ONLY by the simulation environment ticker (`engine.ts`).
 * Pops events whose triggerTick <= current tick so they become real observable mutations.
 */
export function popDueHiddenEvents(state: WorldState): HiddenScheduledEvent[] {
  const schedule = hiddenSchedules.get(state);
  if (!schedule) return [];
  const due: HiddenScheduledEvent[] = [];
  for (const ev of schedule.events) {
    if (!ev.fired && ev.triggerTick <= state.tick) {
      ev.fired = true;
      due.push(ev);
    }
  }
  return due;
}

/**
 * Deep-clones the hidden schedule from a source WorldState to a twin WorldState
 * for strictly isolated baseline-vs-operator comparative benchmarks.
 */
export function cloneHiddenSchedule(source: WorldState, target: WorldState): void {
  const orig = hiddenSchedules.get(source);
  if (!orig) return;
  hiddenSchedules.set(target, {
    seed: orig.seed,
    difficulty: orig.difficulty,
    events: orig.events.map((e) => ({ ...e, fired: false })),
  });
}

/**
 * Used ONLY by the benchmark summary metadata (after run completes) or demo skip-to-event controller.
 * NEVER exposed to the agent observation or planner!
 */
export function getHiddenScheduleCountForReporting(state: WorldState): number {
  return hiddenSchedules.get(state)?.events.length ?? 0;
}

export function peekNextHiddenEventTickForController(state: WorldState): number | null {
  const schedule = hiddenSchedules.get(state);
  if (!schedule) return null;
  const next = schedule.events.find((e) => !e.fired && e.triggerTick > state.tick);
  return next ? next.triggerTick : null;
}

/**
 * Test helper to prove the schedule is isolated from WorldState serialization.
 */
export function hasHiddenScheduleAttached(state: WorldState): boolean {
  return hiddenSchedules.has(state);
}
