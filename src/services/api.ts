import type {
  AuthSessionInfo,
  AuthStatusResponse,
  BenchmarkComparisonMode,
  BenchmarkReport,
  CrisisDifficulty,
  DisruptionType,
  EmailRecoveryRequestResponse,
  MissionMode,
  MissionReport,
  OperatorProfile,
  RecoveryCompletionResponse,
  RecoveryOptionsResponse,
  RecoveryTarget,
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

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Session Bearer token held strictly in memory (never written to localStorage/sessionStorage)
let authToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

function buildHeaders(extra?: Record<string, string>, includeAuth = true): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(extra ?? {}),
  };
  if (includeAuth && authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  return headers;
}

function isJsonContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  const normalized = contentType.toLowerCase();
  return normalized.includes('application/json') || normalized.includes('+json');
}

function buildNonJsonErrorMessage(res: Response, bodyText: string): string {
  const looksLikeHtml = /^\s*<(?:!doctype|html|head|body)/i.test(bodyText);
  if (res.status === 504) {
    return 'The server timed out before completing the request (HTTP 504). Please try again.';
  }
  if (res.status === 502 || res.status === 503) {
    return `The backend service is temporarily unavailable (HTTP ${res.status}). Please try again shortly.`;
  }
  if (looksLikeHtml) {
    if (res.redirected) {
      return 'The session gateway redirected this API request to an HTML page. Refresh the page and try again.';
    }
    if (res.status === 403) {
      return 'Authorization or verification was rejected by the server (HTTP 403). Verify your credentials, recovery details, or authorization code and try again.';
    }
    if (res.status === 404) {
      return 'This API endpoint is not available on the current server deployment (HTTP 404). Redeploy the full-stack server and retry.';
    }
    if (res.ok) {
      return 'The server returned an HTML page instead of a JSON API response. Verify that the backend server is running and handling /api/* routes.';
    }
    return `The server returned an unexpected HTML error response (HTTP ${res.status}). Please try again or contact the operator.`;
  }
  return `Server returned an unexpected non-JSON response (HTTP ${res.status}).`;
}

export async function handleResponse<T>(
  res: Response,
  expectText = false,
  triggerAuthOn401 = true
): Promise<T> {
  const contentType = res.headers.get('content-type');
  const jsonResponse = isJsonContentType(contentType);

  if (!res.ok) {
    let errMessage = '';
    let errCode: string | undefined;

    const rawBody = await res.text().catch(() => '');
    if (jsonResponse && rawBody.trim()) {
      try {
        const parsed = JSON.parse(rawBody) as { error?: unknown; code?: unknown };
        if (typeof parsed.error === 'string' && parsed.error.trim()) {
          errMessage = parsed.error.trim();
        }
        if (typeof parsed.code === 'string' && parsed.code.trim()) {
          errCode = parsed.code.trim();
        }
      } catch {
        errMessage = `Server returned a malformed error response (HTTP ${res.status}).`;
        errCode = 'INVALID_JSON_RESPONSE';
      }
    } else {
      errMessage = buildNonJsonErrorMessage(res, rawBody);
      errCode = 'NON_JSON_RESPONSE';
    }

    if (res.status === 401 && triggerAuthOn401) {
      authToken = null;
      unauthorizedHandler?.();
    }

    throw new ApiRequestError(
      errMessage || `Request failed (HTTP ${res.status})`,
      res.status,
      errCode
    );
  }

  if (expectText) {
    return (await res.text()) as unknown as T;
  }

  const rawBody = await res.text();
  if (!jsonResponse) {
    throw new ApiRequestError(
      buildNonJsonErrorMessage(res, rawBody),
      res.status,
      'NON_JSON_RESPONSE'
    );
  }

  try {
    return JSON.parse(rawBody) as T;
  } catch {
    throw new ApiRequestError(
      'The server returned malformed JSON data. Please try again.',
      res.status,
      'INVALID_JSON_RESPONSE'
    );
  }
}

async function getJson<T>(url: string, includeAuth = true): Promise<T> {
  const res = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(undefined, includeAuth),
  });
  return handleResponse<T>(res, false, includeAuth);
}

async function postJson<T>(url: string, body?: unknown, includeAuth = true): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: buildHeaders({ 'Content-Type': 'application/json' }, includeAuth),
    body: body !== undefined ? JSON.stringify(body) : '{}',
  });
  return handleResponse<T>(res, false, includeAuth);
}

/**
 * Opens an authenticated Server-Sent Events stream using fetch() + ReadableStream
 * so the Bearer token is transmitted strictly in the Authorization header (never in URLs).
 */
export function subscribeToMissionEvents(
  onState: (state: WorldState) => void,
  onStatusChange: (connected: boolean) => void
): () => void {
  const controller = new AbortController();
  let stopped = false;

  async function connectLoop() {
    while (!stopped) {
      if (!authToken) {
        onStatusChange(false);
        return;
      }
      try {
        const res = await fetch('/api/events', {
          method: 'GET',
          headers: buildHeaders({ Accept: 'text/event-stream' }, true),
          signal: controller.signal,
        });

        if (res.status === 401) {
          authToken = null;
          unauthorizedHandler?.();
          return;
        }
        if (!res.ok || !res.body) {
          throw new Error(`SSE stream failed (${res.status})`);
        }

        onStatusChange(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            const lines = frame.split('\n');
            for (const line of lines) {
              if (line.startsWith('data: ')) {
                try {
                  const parsed = JSON.parse(line.slice(6)) as WorldState;
                  onState(parsed);
                } catch {
                  // Ignore malformed frame
                }
              }
            }
          }
        }
      } catch {
        if (stopped) return;
        onStatusChange(false);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }

  void connectLoop();

  return () => {
    stopped = true;
    controller.abort();
  };
}

export const api = {
  // --- AUTHENTICATION & ACCOUNT SECURITY ---
  getAuthStatus(): Promise<AuthStatusResponse> {
    return getJson('/api/auth/status', false);
  },

  async claimInitialSetup(params: {
    loginId: string;
    password: string;
    killSwitchCode: string;
    recoveryEmail?: string;
  }): Promise<AuthSessionInfo> {
    const session = await postJson<AuthSessionInfo>('/api/auth/setup', params, false);
    setAuthToken(session.token);
    return session;
  },

  async login(loginId: string, password: string): Promise<AuthSessionInfo> {
    const session = await postJson<AuthSessionInfo>(
      '/api/auth/login',
      { loginId, password },
      false
    );
    setAuthToken(session.token);
    return session;
  },

  async logout(): Promise<void> {
    try {
      await postJson('/api/auth/logout', {}, true);
    } finally {
      setAuthToken(null);
    }
  },

  getMe(): Promise<{ operator: OperatorProfile }> {
    return getJson('/api/auth/me', true);
  },

  changePassword(
    previousPassword: string,
    newPassword: string
  ): Promise<{ operator: OperatorProfile; message: string }> {
    return postJson('/api/auth/change-password', { previousPassword, newPassword }, true);
  },

  changeKillSwitchCode(
    previousCode: string,
    newCode: string
  ): Promise<{ operator: OperatorProfile; message: string }> {
    return postJson('/api/auth/change-kill-switch-code', { previousCode, newCode }, true);
  },

  updateSecuritySettings(params: {
    currentPassword: string;
    recoveryEmail?: string;
    securityQuestions?: Array<{ id?: string; question: string; answer?: string }>;
  }): Promise<{ operator: OperatorProfile; message: string }> {
    return postJson('/api/auth/security-settings', params, true);
  },

  // --- DUAL-METHOD CREDENTIAL RECOVERY (LOGIN PUBLIC; KILL_SWITCH REQUIRES BEARER) ---
  getRecoveryOptions(): Promise<RecoveryOptionsResponse> {
    return getJson('/api/auth/recovery/options', false);
  },

  requestEmailRecovery(
    email: string,
    target: RecoveryTarget
  ): Promise<EmailRecoveryRequestResponse> {
    return postJson(
      '/api/auth/recovery/email/request',
      { email, target },
      target === 'kill_switch'
    );
  },

  verifyEmailRecovery(params: {
    challengeId: string;
    code: string;
    target: RecoveryTarget;
    newSecret?: string;
    newLoginId?: string;
  }): Promise<RecoveryCompletionResponse> {
    return postJson(
      '/api/auth/recovery/email/verify',
      params,
      params.target === 'kill_switch'
    );
  },

  verifySecurityQuestionRecovery(params: {
    questionId: string;
    answer: string;
    target: RecoveryTarget;
    newSecret?: string;
    newLoginId?: string;
  }): Promise<RecoveryCompletionResponse> {
    return postJson(
      '/api/auth/recovery/questions/verify',
      params,
      params.target === 'kill_switch'
    );
  },

  // --- MISSION CONTROL (PROTECTED) ---
  getState(): Promise<WorldState> {
    return getJson('/api/state', true);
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

  resetMission(
    scenarioId?: ScenarioId,
    options?: ScenarioLaunchOptions,
    authorizationCode?: string
  ): Promise<WorldState> {
    return postJson('/api/mission/reset', {
      ...(scenarioId ? { scenarioId } : {}),
      ...(options?.seed ? { seed: options.seed } : {}),
      ...(options?.difficulty ? { difficulty: options.difficulty } : {}),
      ...(authorizationCode ? { authorizationCode } : {}),
    });
  },

  emergencyStop(authorizationCode: string, reason?: string): Promise<WorldState> {
    return postJson('/api/mission/emergency-stop', {
      authorizationCode,
      ...(reason ? { reason } : {}),
    });
  },

  setSpeed(speed: 1 | 2 | 4 | 8): Promise<WorldState> {
    return postJson('/api/mission/speed', { speed });
  },

  setMode(mode: MissionMode): Promise<WorldState> {
    return postJson('/api/mission/mode', { mode });
  },

  setAIMode(enabled: boolean): Promise<WorldState> {
    return postJson('/api/mission/ai-mode', { enabled });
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

  getReport(): Promise<MissionReport> {
    return getJson('/api/mission/report', true);
  },

  getAuditExport(): Promise<Record<string, unknown>> {
    return getJson('/api/mission/audit', true);
  },

  async getReadableAuditReport(): Promise<string> {
    const res = await fetch('/api/mission/audit-report', {
      method: 'GET',
      headers: buildHeaders(undefined, true),
    });
    return handleResponse<string>(res, true, true);
  },

  // Comparative Benchmark API
  startBenchmark(params: {
    runs: 1 | 5 | 10 | 25 | 50;
    baseSeed: number;
    difficulty: CrisisDifficulty;
    comparisonMode?: BenchmarkComparisonMode;
    allowAI?: boolean;
  }): Promise<BenchmarkJobStatus> {
    return postJson('/api/benchmark/run', params);
  },

  getBenchmarkStatus(): Promise<BenchmarkJobStatus> {
    return getJson('/api/benchmark/status', true);
  },

  cancelBenchmark(): Promise<BenchmarkJobStatus> {
    return postJson('/api/benchmark/cancel');
  },

  // Stress-Test Suite API
  startStressTest(): Promise<StressJobStatus> {
    return postJson('/api/stress/run');
  },

  getStressStatus(): Promise<StressJobStatus> {
    return getJson('/api/stress/status', true);
  },

  cancelStressTest(): Promise<StressJobStatus> {
    return postJson('/api/stress/cancel');
  },
};
