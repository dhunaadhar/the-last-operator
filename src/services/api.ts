import type {
  BenchmarkReport,
  CrisisDifficulty,
  DisruptionType,
  MissionMode,
  MissionReport,
  ScenarioId,
  StressTestReport,
  WorldState,
} from '../shared/types';

export interface ScenarioLaunchOptions {
  seed?: number;
  difficulty?: CrisisDifficulty;
}

export interface BenchmarkJobStatus {
  running: boolean;
  progress: { completedRuns: number; totalRuns: number; currentSeed: number } | null;
  report: BenchmarkReport | null;
  error: string | null;
}

export interface StressJobStatus {
  running: boolean;
  progress: { completedCases: number; totalCases: number; currentCaseName: string } | null;
  report: StressTestReport | null;
  error: string | null;
}

async function postJson<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : '{}',
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(errBody.error || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  async getState(): Promise<WorldState> {
    const res = await fetch('/api/state');
    if (!res.ok) throw new Error('Failed to fetch mission state');
    return res.json() as Promise<WorldState>;
  },

  startMission(scenarioId?: ScenarioId, options?: ScenarioLaunchOptions): Promise<WorldState> {
    return postJson('/api/mission/start', {
      ...(scenarioId ? { scenarioId } : {}),
      ...(options?.seed ? { seed: options.seed } : {}),
      ...(options?.difficulty ? { difficulty: options.difficulty } : {}),
    });
  },

  pauseMission(): Promise<WorldState> {
    return postJson('/api/mission/pause');
  },

  resumeMission(): Promise<WorldState> {
    return postJson('/api/mission/resume');
  },

  skipToNextEvent(): Promise<WorldState> {
    return postJson('/api/mission/skip-event');
  },

  resetMission(scenarioId?: ScenarioId, options?: ScenarioLaunchOptions): Promise<WorldState> {
    return postJson('/api/mission/reset', {
      ...(scenarioId ? { scenarioId } : {}),
      ...(options?.seed ? { seed: options.seed } : {}),
      ...(options?.difficulty ? { difficulty: options.difficulty } : {}),
    });
  },

  emergencyStop(reason?: string): Promise<WorldState> {
    return postJson('/api/mission/emergency-stop', reason ? { reason } : {});
  },

  setSpeed(speed: 1 | 2 | 4 | 8): Promise<WorldState> {
    return postJson('/api/mission/speed', { speed });
  },

  setMode(mode: MissionMode): Promise<WorldState> {
    return postJson('/api/mission/mode', { mode });
  },

  setApprovalGate(enabled: boolean): Promise<WorldState> {
    return postJson('/api/mission/approval-gate', { enabled });
  },

  issueDirective(text: string): Promise<WorldState> {
    return postJson('/api/mission/directive', { text });
  },

  toggleDirective(directiveId: string): Promise<WorldState> {
    return postJson('/api/mission/directive/toggle', { directiveId });
  },

  injectDisruption(type: DisruptionType): Promise<{ state: WorldState; summary: string }> {
    return postJson('/api/mission/inject', { type });
  },

  configureChaos(enabled: boolean, intervalTicks?: number): Promise<WorldState> {
    return postJson('/api/mission/chaos', { enabled, intervalTicks });
  },

  resolveApproval(approvalId: string, approved: boolean): Promise<WorldState> {
    return postJson('/api/mission/approve', { approvalId, approved });
  },

  async getReport(): Promise<MissionReport> {
    const res = await fetch('/api/mission/report');
    if (!res.ok) throw new Error('Failed to generate mission report');
    return res.json() as Promise<MissionReport>;
  },

  async getAuditExport(): Promise<Record<string, unknown>> {
    const res = await fetch('/api/mission/audit');
    if (!res.ok) throw new Error('Failed to export audit log');
    return res.json() as Promise<Record<string, unknown>>;
  },

  async getReadableAuditReport(): Promise<string> {
    const res = await fetch('/api/mission/audit-report');
    if (!res.ok) throw new Error('Failed to export readable audit report');
    return res.text();
  },

  // Comparative Benchmark API
  startBenchmark(params: {
    runs: 1 | 5 | 10 | 25 | 50;
    baseSeed: number;
    difficulty: CrisisDifficulty;
  }): Promise<BenchmarkJobStatus> {
    return postJson('/api/benchmark/run', params);
  },

  async getBenchmarkStatus(): Promise<BenchmarkJobStatus> {
    const res = await fetch('/api/benchmark/status');
    if (!res.ok) throw new Error('Failed to fetch benchmark status');
    return res.json() as Promise<BenchmarkJobStatus>;
  },

  cancelBenchmark(): Promise<BenchmarkJobStatus> {
    return postJson('/api/benchmark/cancel');
  },

  // Stress-Test Suite API
  startStressTest(): Promise<StressJobStatus> {
    return postJson('/api/stress/run');
  },

  async getStressStatus(): Promise<StressJobStatus> {
    const res = await fetch('/api/stress/status');
    if (!res.ok) throw new Error('Failed to fetch stress test status');
    return res.json() as Promise<StressJobStatus>;
  },

  cancelStressTest(): Promise<StressJobStatus> {
    return postJson('/api/stress/cancel');
  },
};
