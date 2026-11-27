import type {
  DisruptionType,
  MissionMode,
  MissionReport,
  ScenarioId,
  WorldState,
} from '../shared/types';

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

  startMission(scenarioId?: ScenarioId): Promise<WorldState> {
    return postJson('/api/mission/start', scenarioId ? { scenarioId } : {});
  },

  pauseMission(): Promise<WorldState> {
    return postJson('/api/mission/pause');
  },

  resumeMission(): Promise<WorldState> {
    return postJson('/api/mission/resume');
  },

  resetMission(scenarioId?: ScenarioId): Promise<WorldState> {
    return postJson('/api/mission/reset', scenarioId ? { scenarioId } : {});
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
};
