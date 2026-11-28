import type {
  BenchmarkReport,
  CrisisDifficulty,
  DisruptionType,
  HumanDirective,
  MissionMode,
  ScenarioId,
  StressTestReport,
  WorldState,
} from '../shared/types';
import { isAIConfigured } from './agent/aiAdvisor';
import { runAgentCycle } from './agent/orchestrator';
import { transitionAgentState } from './agent/stateMachine';
import { appendAuditRecord, verifyAuditChain } from './audit/hashChain';
import {
  runComparativeBenchmark,
  type BenchmarkConfig,
  type BenchmarkProgress,
} from './benchmark/runner';
import {
  computeMetrics,
  generateMissionReport,
  injectDisruption,
  triggerEmergencyKillSwitch,
} from './simulation/engine';
import { createInitialWorldState, formatSimTime } from './simulation/scenarios';
import { peekNextHiddenEventTickForController } from './simulation/unknownCrisis';
import { runRobustnessStressSuite, type StressProgress } from './stress/runner';
import { executeTool, formatReadableAuditReport, pushActivity } from './tools/gateway';

type StateListener = (state: WorldState) => void;

export interface ScenarioLaunchOptions {
  seed?: number;
  difficulty?: CrisisDifficulty;
}

export interface BenchmarkJobStatus {
  running: boolean;
  progress: BenchmarkProgress | null;
  report: BenchmarkReport | null;
  error: string | null;
}

export interface StressJobStatus {
  running: boolean;
  progress: StressProgress | null;
  report: StressTestReport | null;
  error: string | null;
}

export class MissionController {
  private state: WorldState;
  private timer: NodeJS.Timeout | null = null;
  private cycleInFlight = false;
  private listeners = new Set<StateListener>();

  // Comparative Benchmark job state
  private benchmarkAbort: AbortController | null = null;
  private benchmarkStatus: BenchmarkJobStatus = {
    running: false,
    progress: null,
    report: null,
    error: null,
  };

  // Stress-Test Suite job state
  private stressAbort: AbortController | null = null;
  private stressStatus: StressJobStatus = {
    running: false,
    progress: null,
    report: null,
    error: null,
  };

  constructor(initialScenario: ScenarioId = 'operation_blackout') {
    this.state = createInitialWorldState(initialScenario, isAIConfigured());
    this.state.aiEnabled = true;
  }

  public getState(): WorldState {
    return this.state;
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcast() {
    for (const listener of this.listeners) {
      try {
        listener(this.state);
      } catch {
        // Ignore broken listener pipes
      }
    }
  }

  private clearTimer() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private scheduleLoop() {
    this.clearTimer();
    if (!this.state.running || this.state.paused || this.state.killSwitch.active) {
      return;
    }
    // 1x = 1200ms per tick, 2x = 650ms, 4x = 340ms, 8x = 180ms
    const intervalMs =
      this.state.simSpeed === 8
        ? 180
        : this.state.simSpeed === 4
          ? 340
          : this.state.simSpeed === 2
            ? 650
            : 1200;

    this.timer = setInterval(async () => {
      if (this.cycleInFlight) return;
      if (!this.state.running || this.state.paused || this.state.killSwitch.active) {
        this.clearTimer();
        return;
      }
      this.cycleInFlight = true;
      try {
        await runAgentCycle(this.state, { allowAI: this.state.aiEnabled !== false });
      } finally {
        this.cycleInFlight = false;
        this.broadcast();
        if (!this.state.running || this.state.killSwitch.active) {
          this.clearTimer();
        }
      }
    }, intervalMs);
  }

  public start(scenarioId?: ScenarioId, options?: ScenarioLaunchOptions): WorldState {
    if (this.state.killSwitch.active) {
      return this.state; // Kill switch cannot be bypassed by start or scenario switch — requires authorized human reset!
    }
    const wantsNewSeedOrDiff =
      Boolean(options?.seed && options.seed !== this.state.seed) ||
      Boolean(options?.difficulty && options.difficulty !== this.state.difficulty);

    if ((scenarioId && scenarioId !== this.state.scenarioId) || wantsNewSeedOrDiff) {
      this.reset(scenarioId ?? this.state.scenarioId, options);
    }
    if (
      this.state.agentState === 'MISSION_COMPLETE' ||
      this.state.agentState === 'MISSION_FAILED'
    ) {
      this.reset(this.state.scenarioId, {
        seed: options?.seed ?? this.state.seed,
        difficulty: options?.difficulty ?? this.state.difficulty,
      });
    }

    this.state.running = true;
    this.state.paused = false;
    transitionAgentState(this.state, 'OBSERVING');

    pushActivity(this.state, {
      category: 'commander',
      severity: 'info',
      code: 'MISSION_STARTED',
      message: `Mission ${this.state.missionId} (${this.state.scenarioName}) started in ${this.state.mode.toUpperCase()} mode.${this.state.scenarioId === 'unknown_crisis' ? ` Seed ${this.state.seed} · ${this.state.difficulty?.toUpperCase()}.` : ''}`,
    });

    appendAuditRecord(this.state.auditLog, {
      simTick: this.state.tick,
      agentCycle: this.state.agentCycle,
      eventType: 'MISSION_STARTED',
      observation: `Commander initiated ${this.state.scenarioName}.`,
      decision: 'Begin autonomous OODA execution cycle',
      action: 'start_mission',
      target: this.state.missionId,
      assignedUnit: 'HUMAN_COMMANDER',
      resourcesBefore: this.state.resources,
      resourcesAfter: this.state.resources,
      result: 'success',
      verification: 'Simulation loop active',
      planVersion: this.state.currentPlan.version,
    });

    // Trigger immediate first cycle so UI responds within <200ms
    void this.stepOnce();
    this.scheduleLoop();
    this.broadcast();
    return this.state;
  }

  public async stepOnce(): Promise<WorldState> {
    if (this.cycleInFlight || this.state.killSwitch.active || this.state.paused || !this.state.running) {
      return this.state;
    }
    this.cycleInFlight = true;
    try {
      await runAgentCycle(this.state, { allowAI: this.state.aiEnabled !== false });
    } finally {
      this.cycleInFlight = false;
      this.broadcast();
    }
    return this.state;
  }

  /**
   * Demo Resilience Control (Section 10):
   * Safely fast-forwards simulation cycles up to the next scheduled scripted/hidden
   * disruption event (or up to 12 ticks) without revealing future events in advance.
   */
  public async skipToNextEvent(): Promise<WorldState> {
    if (this.state.killSwitch.active) return this.state;
    if (!this.state.running) {
      this.start(this.state.scenarioId);
    }

    // Wait briefly if initial stepOnce is finishing
    let waitGuard = 0;
    while (this.cycleInFlight && waitGuard < 20) {
      await new Promise((r) => setTimeout(r, 15));
      waitGuard += 1;
    }
    if (this.cycleInFlight || !this.state.running || this.state.killSwitch.active) {
      return this.state;
    }

    const wasPaused = this.state.paused;
    this.state.paused = false;
    this.clearTimer();
    this.cycleInFlight = true;

    try {
      let targetTick = this.state.tick + 5;

      if (this.state.scenarioId === 'unknown_crisis') {
        const nextHidden = peekNextHiddenEventTickForController(this.state);
        if (nextHidden !== null) {
          targetTick = Math.min(this.state.maxTicks, Math.max(this.state.tick + 1, nextHidden));
        }
      } else if (this.state.scenarioId === 'the_plan_collapses') {
        const stageTicks = [5, 11, 17, 23];
        const nextStage = stageTicks.find((t) => t > this.state.tick);
        if (nextStage !== undefined) {
          targetTick = nextStage;
        }
      }

      const maxJump = Math.min(15, Math.max(1, targetTick - this.state.tick));
      for (let i = 0; i < maxJump; i++) {
        if (!this.state.running || this.state.killSwitch.active) break;
        const isLastStep = i === maxJump - 1;
        await runAgentCycle(this.state, {
          allowAI: isLastStep && this.state.aiEnabled !== false,
        });
      }
    } finally {
      this.cycleInFlight = false;
      this.state.paused = wasPaused;
      if (this.state.running && !this.state.paused && !this.state.killSwitch.active) {
        this.scheduleLoop();
      }
      this.broadcast();
    }

    return this.state;
  }

  public pause(): WorldState {
    if (this.state.killSwitch.active) return this.state;
    this.state.paused = true;
    this.clearTimer();
    transitionAgentState(this.state, 'PAUSED');

    pushActivity(this.state, {
      category: 'commander',
      severity: 'warning',
      code: 'MISSION_PAUSED',
      message: `Simulation and agent execution paused by commander at ${formatSimTime(this.state.tick)}.`,
    });

    appendAuditRecord(this.state.auditLog, {
      simTick: this.state.tick,
      agentCycle: this.state.agentCycle,
      eventType: 'MISSION_PAUSED',
      observation: 'Pause requested by human commander.',
      decision: 'Freeze agent cycle and preserve mission state',
      action: 'pause_mission',
      target: this.state.missionId,
      assignedUnit: 'HUMAN_COMMANDER',
      resourcesBefore: this.state.resources,
      resourcesAfter: this.state.resources,
      result: 'recorded',
      verification: 'State preserved cleanly',
      planVersion: this.state.currentPlan.version,
    });

    this.broadcast();
    return this.state;
  }

  public resume(): WorldState {
    if (this.state.killSwitch.active) return this.state;
    if (!this.state.running) return this.start();
    this.state.paused = false;
    transitionAgentState(this.state, 'OBSERVING');

    pushActivity(this.state, {
      category: 'commander',
      severity: 'info',
      code: 'MISSION_RESUMED',
      message: `Autonomous execution resumed at ${formatSimTime(this.state.tick)}.`,
    });

    appendAuditRecord(this.state.auditLog, {
      simTick: this.state.tick,
      agentCycle: this.state.agentCycle,
      eventType: 'MISSION_RESUMED',
      observation: 'Resume requested by human commander.',
      decision: 'Resume autonomous OODA loop',
      action: 'resume_mission',
      target: this.state.missionId,
      assignedUnit: 'HUMAN_COMMANDER',
      resourcesBefore: this.state.resources,
      resourcesAfter: this.state.resources,
      result: 'recorded',
      verification: 'Execution resumed',
      planVersion: this.state.currentPlan.version,
    });

    this.scheduleLoop();
    this.broadcast();
    return this.state;
  }

  public emergencyStop(reason = 'Human commander triggered Emergency Kill Switch'): WorldState {
    this.clearTimer();
    triggerEmergencyKillSwitch(this.state, reason);
    this.broadcast();
    return this.state;
  }

  public recordSecurityEvent(params: {
    eventType: string;
    observation: string;
    decision: string;
    action: string;
    target: string;
    actor: string;
    result: 'success' | 'failed' | 'rejected' | 'blocked' | 'recorded';
    verification: string;
    severity?: 'info' | 'warning' | 'critical' | 'success';
    activityMessage?: string;
  }) {
    appendAuditRecord(this.state.auditLog, {
      simTick: this.state.tick,
      agentCycle: this.state.agentCycle,
      eventType: params.eventType,
      observation: params.observation,
      decision: params.decision,
      action: params.action,
      target: params.target,
      assignedUnit: params.actor,
      resourcesBefore: this.state.resources,
      resourcesAfter: this.state.resources,
      result: params.result,
      verification: params.verification,
      planVersion: this.state.currentPlan.version,
    });
    if (params.activityMessage) {
      pushActivity(this.state, {
        category: 'safety',
        severity: params.severity ?? 'info',
        code: params.eventType,
        message: params.activityMessage,
      });
      this.broadcast();
    }
  }

  public reset(
    scenarioId?: ScenarioId,
    options?: ScenarioLaunchOptions,
    meta?: { authorizedBy?: string; clearedKillSwitch?: boolean }
  ): WorldState {
    const wasKilled = this.state.killSwitch.active;
    this.clearTimer();
    this.cycleInFlight = false;
    const targetScenario = scenarioId ?? this.state.scenarioId;
    const resolvedOptions: ScenarioLaunchOptions =
      targetScenario === 'unknown_crisis'
        ? {
            seed: options?.seed ?? Math.floor(100000 + Math.random() * 899999),
            difficulty: options?.difficulty ?? this.state.difficulty ?? 'standard',
          }
        : {};
    const previousAiEnabled = this.state.aiEnabled !== false;
    this.state = createInitialWorldState(
      targetScenario,
      previousAiEnabled && isAIConfigured(),
      resolvedOptions
    );
    this.state.aiEnabled = previousAiEnabled;
    if (wasKilled || meta?.clearedKillSwitch) {
      const actor = meta?.authorizedBy ?? 'AUTHORIZED_OPERATOR';
      this.recordSecurityEvent({
        eventType: 'KILL_SWITCH_RESET_AUTHORIZED',
        observation: `Authorized operator (${actor}) verified Kill Switch Reset Authorization Code.`,
        decision: 'Clear Emergency Kill Switch lock and initialize clean mission state',
        action: 'authorized_human_reset',
        target: this.state.missionId,
        actor,
        result: 'success',
        verification: 'Kill switch lock cleared with verified authorization code',
        severity: 'success',
        activityMessage: `Emergency Kill Switch cleared via verified Human Reset Authorization Code by ${actor}.`,
      });
      return this.state;
    }
    this.broadcast();
    return this.state;
  }

  public setSpeed(speed: 1 | 2 | 4 | 8): WorldState {
    this.state.simSpeed = speed;
    if (this.state.running && !this.state.paused && !this.state.killSwitch.active) {
      this.scheduleLoop();
    }
    this.broadcast();
    return this.state;
  }

  public setMode(mode: MissionMode): WorldState {
    if (this.state.killSwitch.active) return this.state;
    const prev = this.state.mode;
    this.state.mode = mode;

    if (mode === 'crisis' && prev !== 'crisis') {
      this.state.stormIntensity = Math.max(4, this.state.stormIntensity);
      this.state.currentPlan.invalidationReason =
        'CRISIS MODE ACTIVATED: Stopping low-priority tasks and reallocating to imminent threats.';
      pushActivity(this.state, {
        category: 'commander',
        severity: 'critical',
        code: 'CRISIS_MODE_ENGAGED',
        message:
          'CRISIS MODE activated: low-priority tasks deferred, critical resources protected, units reallocating to life-safety threats.',
      });
    } else {
      this.state.currentPlan.invalidationReason = `Mission mode switched to ${mode.toUpperCase()}.`;
      pushActivity(this.state, {
        category: 'commander',
        severity: 'info',
        code: 'MODE_CHANGED',
        message: `Operational mode updated from ${prev.toUpperCase()} to ${mode.toUpperCase()}.`,
      });
    }

    appendAuditRecord(this.state.auditLog, {
      simTick: this.state.tick,
      agentCycle: this.state.agentCycle,
      eventType: 'MODE_CHANGED',
      observation: `Operational mode changed to ${mode}.`,
      decision: 'Re-evaluate plan under new operational posture',
      action: 'set_mode',
      target: mode,
      assignedUnit: 'HUMAN_COMMANDER',
      resourcesBefore: this.state.resources,
      resourcesAfter: this.state.resources,
      result: 'recorded',
      verification: 'Mode updated',
      planVersion: this.state.currentPlan.version,
    });

    this.broadcast();
    return this.state;
  }

  public setHighRiskApprovalGate(enabled: boolean): WorldState {
    if (this.state.killSwitch.active) return this.state;
    this.state.requireHighRiskApproval = enabled;
    pushActivity(this.state, {
      category: 'safety',
      severity: 'info',
      code: 'APPROVAL_GATE_UPDATED',
      message: enabled
        ? 'Human-in-the-loop approval gate ENABLED for high-risk dispatches.'
        : 'Human-in-the-loop approval gate set to autonomous policy validation.',
    });
    this.broadcast();
    return this.state;
  }

  public setAIEnabled(enabled: boolean): WorldState {
    if (this.state.killSwitch.active) return this.state;
    this.state.aiEnabled = enabled;
    const configured = isAIConfigured();
    this.state.aiStatus.mode = enabled && configured ? 'gemini_hybrid' : 'deterministic_fallback';
    this.state.aiStatus.available = enabled && configured;
    this.state.currentPlan.invalidationReason = enabled
      ? 'Reasoning mode switched to Hybrid AI + Deterministic Policy Gateway.'
      : 'Reasoning mode switched to Deterministic Ablation (AI bypassed by operator).';

    pushActivity(this.state, {
      category: 'commander',
      severity: 'info',
      code: 'AI_MODE_UPDATED',
      message: enabled
        ? configured
          ? 'Reasoning Mode set to HYBRID AI (Gemini strategic planner + Policy Gateway).'
          : 'Reasoning Mode set to HYBRID AI (awaiting GEMINI_API_KEY; deterministic fallback active).'
        : 'Reasoning Mode set to DETERMINISTIC ABLATION (AI strategic layer disabled by operator).',
    });

    appendAuditRecord(this.state.auditLog, {
      simTick: this.state.tick,
      agentCycle: this.state.agentCycle,
      eventType: 'AI_MODE_UPDATED',
      observation: `Operator set aiEnabled=${enabled} (configured=${configured}).`,
      decision: enabled
        ? 'Enable Hybrid AI strategic assessment under deterministic policy gateway'
        : 'Run pure Deterministic Operator ablation mode',
      action: 'set_ai_mode',
      target: enabled ? 'hybrid_ai' : 'deterministic_ablation',
      assignedUnit: 'HUMAN_COMMANDER',
      resourcesBefore: this.state.resources,
      resourcesAfter: this.state.resources,
      result: 'recorded',
      verification: 'Reasoning mode updated cleanly',
      planVersion: this.state.currentPlan.version,
    });

    this.broadcast();
    return this.state;
  }

  public issueDirective(text: string): WorldState {
    if (this.state.killSwitch.active) return this.state;
    const cleaned = text.trim().slice(0, 240);
    if (!cleaned) return this.state;

    const lower = cleaned.toLowerCase();
    let parsedIntent: HumanDirective['parsedIntent'] = 'custom';
    if (lower.includes('hospital')) parsedIntent = 'prioritize_hospital';
    else if (lower.includes('fuel')) parsedIntent = 'preserve_fuel';
    else if (lower.includes('riverside')) parsedIntent = 'protect_riverside';
    else if (lower.includes('risk') || lower.includes('safe') || lower.includes('avoid')) parsedIntent = 'avoid_risky_routes';
    else if (lower.includes('evac')) parsedIntent = 'focus_evacuation';
    else if (lower.includes('power')) parsedIntent = 'restore_power_first';

    const directive: HumanDirective = {
      id: `dir-${this.state.tick}-${Math.random().toString(36).slice(2, 6)}`,
      tick: this.state.tick,
      timestamp: formatSimTime(this.state.tick),
      text: cleaned,
      parsedIntent,
      active: true,
    };

    this.state.directives.unshift(directive);
    this.state.mode = 'command';
    this.state.currentPlan.invalidationReason = `Human Commander Directive: "${cleaned}"`;

    pushActivity(this.state, {
      category: 'commander',
      severity: 'warning',
      code: 'DIRECTIVE_ISSUED',
      message: `Commander Directive received: "${cleaned}" (intent: ${parsedIntent.replace(/_/g, ' ')}). Incorporating into plan while preserving safety constraints.`,
    });

    appendAuditRecord(this.state.auditLog, {
      simTick: this.state.tick,
      agentCycle: this.state.agentCycle,
      eventType: 'DIRECTIVE_ISSUED',
      observation: cleaned,
      decision: `Incorporate directive (${parsedIntent}) into priority weights without violating safety guardrails`,
      action: 'issue_directive',
      target: parsedIntent,
      assignedUnit: 'HUMAN_COMMANDER',
      resourcesBefore: this.state.resources,
      resourcesAfter: this.state.resources,
      result: 'recorded',
      verification: 'Directive active',
      planVersion: this.state.currentPlan.version,
    });

    this.broadcast();
    return this.state;
  }

  public toggleDirective(directiveId: string): WorldState {
    if (this.state.killSwitch.active) return this.state;
    const dir = this.state.directives.find((d) => d.id === directiveId);
    if (dir) {
      dir.active = !dir.active;
      this.state.currentPlan.invalidationReason = `Directive "${dir.text}" ${dir.active ? 're-enabled' : 'cleared'}.`;
      this.broadcast();
    }
    return this.state;
  }

  public injectEvent(type: DisruptionType): { state: WorldState; summary: string } {
    if (this.state.killSwitch.active) {
      return {
        state: this.state,
        summary: 'Blocked: Emergency Kill Switch is active.',
      };
    }
    const summary = injectDisruption(this.state, type, 'COMMANDER');
    this.broadcast();
    return { state: this.state, summary };
  }

  public configureChaos(enabled: boolean, intervalTicks?: number): WorldState {
    if (this.state.killSwitch.active) return this.state;
    this.state.chaosMode.enabled = enabled;
    if (intervalTicks && intervalTicks >= 4 && intervalTicks <= 30) {
      this.state.chaosMode.intervalTicks = intervalTicks;
    }
    this.state.chaosMode.nextTriggerTick = this.state.tick + this.state.chaosMode.intervalTicks;

    pushActivity(this.state, {
      category: 'threat',
      severity: enabled ? 'warning' : 'info',
      code: enabled ? 'CHAOS_MODE_ENABLED' : 'CHAOS_MODE_DISABLED',
      message: enabled
        ? `Chaos Injection ENABLED: automated unforeseen disruptions every ${this.state.chaosMode.intervalTicks} ticks.`
        : 'Chaos Injection DISABLED.',
    });

    this.broadcast();
    return this.state;
  }

  public resolveApproval(approvalId: string, approved: boolean): WorldState {
    const item = this.state.pendingApprovals.find((p) => p.id === approvalId && p.status === 'pending');
    if (!item || this.state.killSwitch.active) return this.state;

    item.status = approved ? 'approved' : 'denied';
    if (approved) {
      executeTool(this.state, item.action.tool, {
        unitId: item.action.unitId,
        districtId: item.action.districtId,
        incidentId: item.action.incidentId,
        resourceCost: item.action.resourceCost,
        reason: `Commander-approved high-risk action: ${item.action.reason}`,
        bypassApproval: true,
      });
      pushActivity(this.state, {
        category: 'commander',
        severity: 'success',
        code: 'ACTION_APPROVED',
        message: `Commander APPROVED restricted dispatch: ${item.action.unitName} → ${item.action.targetLabel}.`,
      });
    } else {
      item.action.status = 'cancelled';
      this.state.currentPlan.invalidationReason = `Commander denied high-risk dispatch for ${item.action.unitName}; seeking safer alternative.`;
      pushActivity(this.state, {
        category: 'safety',
        severity: 'warning',
        code: 'ACTION_DENIED',
        message: `Commander DENIED restricted dispatch: ${item.action.unitName} → ${item.action.targetLabel}. Agent replanning safer vector.`,
      });
    }

    computeMetrics(this.state);
    this.broadcast();
    return this.state;
  }

  public buildReport() {
    this.state.missionReport = generateMissionReport(this.state);
    return this.state.missionReport;
  }

  public getAuditPayload() {
    const verification = verifyAuditChain(this.state.auditLog);
    return {
      missionId: this.state.missionId,
      scenarioName: this.state.scenarioName,
      seed: this.state.seed,
      difficulty: this.state.difficulty,
      tamperEvidentHashChain: verification,
      aiInfluence: this.state.aiInfluence,
      recordCount: this.state.auditLog.length,
      exportedAt: new Date().toISOString(),
      records: this.state.auditLog,
    };
  }

  public getReadableAuditReport(): string {
    return formatReadableAuditReport(this.state);
  }

  // --- COMPARATIVE BENCHMARK CONTROLLER ---
  public getBenchmarkStatus(): BenchmarkJobStatus {
    return this.benchmarkStatus;
  }

  public startBenchmark(config: BenchmarkConfig): BenchmarkJobStatus {
    if (this.benchmarkStatus.running) {
      return this.benchmarkStatus;
    }
    this.benchmarkAbort = new AbortController();
    this.benchmarkStatus = {
      running: true,
      progress: { completedRuns: 0, totalRuns: config.runs, currentSeed: config.baseSeed },
      report: null,
      error: null,
    };

    void runComparativeBenchmark(
      config,
      this.benchmarkAbort.signal,
      (progress) => {
        this.benchmarkStatus.progress = progress;
      }
    )
      .then((report) => {
        this.benchmarkStatus = {
          running: false,
          progress: {
            completedRuns: report.runsCount,
            totalRuns: config.runs,
            currentSeed: config.baseSeed,
          },
          report,
          error: null,
        };
      })
      .catch((err) => {
        this.benchmarkStatus = {
          running: false,
          progress: this.benchmarkStatus.progress,
          report: null,
          error: err instanceof Error ? err.message : 'Benchmark failed unexpectedly',
        };
      });

    return this.benchmarkStatus;
  }

  public cancelBenchmark(): BenchmarkJobStatus {
    if (this.benchmarkAbort) {
      this.benchmarkAbort.abort();
      this.benchmarkAbort = null;
    }
    return this.benchmarkStatus;
  }

  // --- ROBUSTNESS STRESS-TEST CONTROLLER ---
  public getStressStatus(): StressJobStatus {
    return this.stressStatus;
  }

  public startStressTest(): StressJobStatus {
    if (this.stressStatus.running) {
      return this.stressStatus;
    }
    this.stressAbort = new AbortController();
    this.stressStatus = {
      running: true,
      progress: { completedCases: 0, totalCases: 24, currentCaseName: 'Initializing stress harness...' },
      report: null,
      error: null,
    };

    void runRobustnessStressSuite(this.stressAbort.signal, (progress) => {
      this.stressStatus.progress = progress;
    })
      .then((report) => {
        this.stressStatus = {
          running: false,
          progress: {
            completedCases: report.totalCases,
            totalCases: report.totalCases,
            currentCaseName: 'Completed',
          },
          report,
          error: null,
        };
      })
      .catch((err) => {
        this.stressStatus = {
          running: false,
          progress: this.stressStatus.progress,
          report: null,
          error: err instanceof Error ? err.message : 'Stress test failed unexpectedly',
        };
      });

    return this.stressStatus;
  }

  public cancelStressTest(): StressJobStatus {
    if (this.stressAbort) {
      this.stressAbort.abort();
      this.stressAbort = null;
    }
    return this.stressStatus;
  }
}

export const missionController = new MissionController('operation_blackout');
