import http from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCommandApp } from '../server';
import { operatorAuthService } from '../src/backend/auth/authService';
import { missionController } from '../src/backend/controller';

const TEST_OPERATOR = {
  loginId: 'test-operator',
  password: 'TestPassword!90',
  killSwitchCode: 'KS-7741',
  recoveryEmail: 'operator-test@example.invalid',
};

let server: http.Server;
let baseUrl = '';

async function requestJson(
  method: 'GET' | 'POST',
  path: string,
  options?: { token?: string; body?: unknown }
) {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

beforeAll(async () => {
  const app = createCommandApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Unable to determine test server address');
  }
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

beforeEach(() => {
  operatorAuthService.resetForTests(TEST_OPERATOR);
  missionController.reset('operation_blackout');
});

describe('Operator Authorization, First-Run Setup, Kill Switch Code & Hardened Recovery', () => {
  it('supports one-time First-Run Operator Setup with zero hardcoded defaults and locks permanently once claimed', async () => {
    operatorAuthService.resetForTests(null);

    const statusBefore = await requestJson('GET', '/api/auth/status');
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.data.needsSetup).toBe(true);

    // Login fails cleanly before setup is claimed
    const earlyLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'commander', password: 'FirstRunPass!23' },
    });
    expect(earlyLogin.status).toBe(409);
    expect(earlyLogin.data.code).toBe('SETUP_REQUIRED');

    // Claim initial credentials via one-time setup
    const setupRes = await requestJson('POST', '/api/auth/setup', {
      body: {
        loginId: 'commander',
        password: 'FirstRunPass!23',
        killSwitchCode: 'STOP-9911',
        recoveryEmail: 'commander@example.invalid',
      },
    });
    expect(setupRes.status).toBe(201);
    expect(setupRes.data.token).toBeTruthy();
    expect(setupRes.data.operator.loginId).toBe('commander');

    // Setup route is now permanently locked
    const statusAfter = await requestJson('GET', '/api/auth/status');
    expect(statusAfter.data.needsSetup).toBe(false);

    const secondSetup = await requestJson('POST', '/api/auth/setup', {
      body: {
        loginId: 'attacker',
        password: 'AttackerPass!99',
        killSwitchCode: '0000',
      },
    });
    expect(secondSetup.status).toBe(403);
    expect(secondSetup.data.code).toBe('ALREADY_CONFIGURED');

    // Issued token accesses protected routes
    const stateRes = await requestJson('GET', '/api/state', { token: setupRes.data.token });
    expect(stateRes.status).toBe(200);
  });

  it('blocks unauthenticated access to protected endpoints and verifies Bearer sessions', async () => {
    const unauthState = await requestJson('GET', '/api/state');
    expect(unauthState.status).toBe(401);

    const unauthStart = await requestJson('POST', '/api/mission/start', { body: {} });
    expect(unauthStart.status).toBe(401);

    const badLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: 'wrong-password' },
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: TEST_OPERATOR.password },
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.data.token).toBeTruthy();
    expect(goodLogin.data.operator.loginId).toBe(TEST_OPERATOR.loginId);
    expect(goodLogin.data.operator.recoveryEmail).toBe(TEST_OPERATOR.recoveryEmail);
    expect(goodLogin.data.operator.questionBank.length).toBeGreaterThanOrEqual(6);
    expect(goodLogin.data.operator.securityQuestionsConfigured).toBe(false);

    const authState = await requestJson('GET', '/api/state', { token: goodLogin.data.token });
    expect(authState.status).toBe(200);
    expect(authState.data.missionId).toBeTruthy();

    const logoutRes = await requestJson('POST', '/api/auth/logout', {
      token: goodLogin.data.token,
      body: {},
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await requestJson('GET', '/api/state', { token: goodLogin.data.token });
    expect(afterLogout.status).toBe(401);
  });

  it('requires code-only authorization for BOTH engaging and resetting the Emergency Kill Switch', async () => {
    const loginRes = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: TEST_OPERATOR.password },
    });
    const token = loginRes.data.token as string;

    const noCodeStop = await requestJson('POST', '/api/mission/emergency-stop', {
      token,
      body: { reason: 'Unauthorized attempt' },
    });
    expect(noCodeStop.status).toBe(403);
    expect(noCodeStop.data.code).toBe('KILL_SWITCH_AUTH_REQUIRED');

    const badCodeStop = await requestJson('POST', '/api/mission/emergency-stop', {
      token,
      body: { authorizationCode: 'WRONG-CODE' },
    });
    expect(badCodeStop.status).toBe(403);
    expect(badCodeStop.data.code).toBe('INVALID_KILL_SWITCH_CODE');

    const okStop = await requestJson('POST', '/api/mission/emergency-stop', {
      token,
      body: { authorizationCode: TEST_OPERATOR.killSwitchCode, reason: 'Authorized emergency halt' },
    });
    expect(okStop.status).toBe(200);
    expect(okStop.data.killSwitch.active).toBe(true);

    const bypassStart = await requestJson('POST', '/api/mission/start', {
      token,
      body: { scenarioId: 'the_plan_collapses' },
    });
    expect(bypassStart.status).toBe(403);
    expect(bypassStart.data.code).toBe('KILL_SWITCH_AUTH_REQUIRED');

    const noCodeReset = await requestJson('POST', '/api/mission/reset', {
      token,
      body: {},
    });
    expect(noCodeReset.status).toBe(403);
    expect(noCodeReset.data.code).toBe('KILL_SWITCH_AUTH_REQUIRED');

    const badCodeReset = await requestJson('POST', '/api/mission/reset', {
      token,
      body: { authorizationCode: 'WRONG-CODE' },
    });
    expect(badCodeReset.status).toBe(403);
    expect(badCodeReset.data.code).toBe('INVALID_KILL_SWITCH_CODE');

    const okReset = await requestJson('POST', '/api/mission/reset', {
      token,
      body: { authorizationCode: TEST_OPERATOR.killSwitchCode },
    });
    expect(okReset.status).toBe(200);
    expect(okReset.data.killSwitch.active).toBe(false);
    expect(
      okReset.data.auditLog.some(
        (r: { eventType: string }) => r.eventType === 'KILL_SWITCH_RESET_AUTHORIZED'
      )
    ).toBe(true);
  });

  it('allows authorized personnel to rotate Login Password and Kill Switch Code by verifying previous secret', async () => {
    const loginRes = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: TEST_OPERATOR.password },
    });
    const token = loginRes.data.token as string;

    const badChange = await requestJson('POST', '/api/auth/change-password', {
      token,
      body: { previousPassword: 'wrong-password', newPassword: 'RotatedPassword!99' },
    });
    expect(badChange.status).toBe(403);

    const okChange = await requestJson('POST', '/api/auth/change-password', {
      token,
      body: { previousPassword: TEST_OPERATOR.password, newPassword: 'RotatedPassword!99' },
    });
    expect(okChange.status).toBe(200);

    const oldLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: TEST_OPERATOR.password },
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: 'RotatedPassword!99' },
    });
    expect(newLogin.status).toBe(200);

    const badKillChange = await requestJson('POST', '/api/auth/change-kill-switch-code', {
      token: newLogin.data.token,
      body: { previousCode: '0000', newCode: 'KS-8844' },
    });
    expect(badKillChange.status).toBe(403);

    const okKillChange = await requestJson('POST', '/api/auth/change-kill-switch-code', {
      token: newLogin.data.token,
      body: { previousCode: TEST_OPERATOR.killSwitchCode, newCode: 'KS-8844' },
    });
    expect(okKillChange.status).toBe(200);

    const oldEngage = await requestJson('POST', '/api/mission/emergency-stop', {
      token: newLogin.data.token,
      body: { authorizationCode: TEST_OPERATOR.killSwitchCode },
    });
    expect(oldEngage.status).toBe(403);

    const newEngage = await requestJson('POST', '/api/mission/emergency-stop', {
      token: newLogin.data.token,
      body: { authorizationCode: 'KS-8844' },
    });
    expect(newEngage.status).toBe(200);
    expect(newEngage.data.killSwitch.active).toBe(true);

    const newReset = await requestJson('POST', '/api/mission/reset', {
      token: newLogin.data.token,
      body: { authorizationCode: 'KS-8844' },
    });
    expect(newReset.status).toBe(200);
    expect(newReset.data.killSwitch.active).toBe(false);
  });

  it('recovers Login via Email OTP and enforces Bearer auth on Kill Switch code recovery', async () => {
    const wrongEmail = await requestJson('POST', '/api/auth/recovery/email/request', {
      body: { email: 'notregistered@example.invalid', target: 'login' },
    });
    expect(wrongEmail.status).toBe(403);

    // Unauthenticated Kill Switch recovery MUST be blocked server-side (401)
    const unauthKillReq = await requestJson('POST', '/api/auth/recovery/email/request', {
      body: { email: TEST_OPERATOR.recoveryEmail, target: 'kill_switch' },
    });
    expect(unauthKillReq.status).toBe(401);

    const reqLogin = await requestJson('POST', '/api/auth/recovery/email/request', {
      body: { email: TEST_OPERATOR.recoveryEmail, target: 'login' },
    });
    expect(reqLogin.status).toBe(200);
    const loginOtp = reqLogin.data.testingInboxPreview.verificationCode as string;
    expect(loginOtp).toMatch(/^\d{6}$/);

    const badOtp = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqLogin.data.challengeId,
        code: '000000',
        target: 'login',
        newSecret: 'RecoveredPass!1',
      },
    });
    expect(badOtp.status).toBe(403);

    const okLoginRec = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqLogin.data.challengeId,
        code: loginOtp,
        target: 'login',
        newSecret: 'RecoveredPass!1',
      },
    });
    expect(okLoginRec.status).toBe(200);
    expect(okLoginRec.data.recoveredLoginId).toBe(TEST_OPERATOR.loginId);

    // Single-use OTP replay rejected
    const replayOtp = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqLogin.data.challengeId,
        code: loginOtp,
        target: 'login',
        newSecret: 'AnotherPass!2',
      },
    });
    expect(replayOtp.status).toBe(400);

    const loginAfter = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: 'RecoveredPass!1' },
    });
    expect(loginAfter.status).toBe(200);

    // Authenticated operator CAN recover Kill Switch Code
    const reqKill = await requestJson('POST', '/api/auth/recovery/email/request', {
      token: loginAfter.data.token,
      body: { email: TEST_OPERATOR.recoveryEmail, target: 'kill_switch' },
    });
    expect(reqKill.status).toBe(200);
    const killOtp = reqKill.data.testingInboxPreview.verificationCode as string;

    const okKillRec = await requestJson('POST', '/api/auth/recovery/email/verify', {
      token: loginAfter.data.token,
      body: {
        challengeId: reqKill.data.challengeId,
        code: killOtp,
        target: 'kill_switch',
        newSecret: 'KS-5678',
      },
    });
    expect(okKillRec.status).toBe(200);

    const engageWithRecovered = await requestJson('POST', '/api/mission/emergency-stop', {
      token: loginAfter.data.token,
      body: { authorizationCode: 'KS-5678' },
    });
    expect(engageWithRecovered.status).toBe(200);
    expect(engageWithRecovered.data.killSwitch.active).toBe(true);
  });

  it('lets authorized operator choose security questions from the bank, verifies one at a time, and protects kill_switch target', async () => {
    const initialOptions = await requestJson('GET', '/api/auth/recovery/options');
    expect(initialOptions.status).toBe(200);
    expect(initialOptions.data.securityQuestionsConfigured).toBe(false);
    expect(initialOptions.data.securityQuestions).toHaveLength(0);
    expect(initialOptions.data.questionBank.length).toBeGreaterThanOrEqual(6);

    const signIn = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: TEST_OPERATOR.password },
    });
    const token = signIn.data.token as string;
    const bank = signIn.data.operator.questionBank as string[];

    const saveQuestions = await requestJson('POST', '/api/auth/security-settings', {
      token,
      body: {
        currentPassword: TEST_OPERATOR.password,
        recoveryEmail: TEST_OPERATOR.recoveryEmail,
        securityQuestions: [
          { question: bank[0], answer: 'Pixel' },
          { question: bank[1], answer: 'Oslo' },
        ],
      },
    });
    expect(saveQuestions.status).toBe(200);
    expect(saveQuestions.data.operator.securityQuestionsConfigured).toBe(true);
    expect(saveQuestions.data.operator.securityQuestions).toHaveLength(2);

    const updatedOptions = await requestJson('GET', '/api/auth/recovery/options');
    const chosenQ1 = updatedOptions.data.securityQuestions[0];
    const chosenQ2 = updatedOptions.data.securityQuestions[1];

    // Wrong answer rejected
    const wrongQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        questionId: chosenQ2.id,
        answer: 'Paris',
        target: 'login',
        newSecret: 'SecPass!77',
      },
    });
    expect(wrongQ.status).toBe(403);

    // Answering single chosen question recovers Login ID & Password
    const okLoginQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        questionId: chosenQ2.id,
        answer: 'oslo',
        target: 'login',
        newSecret: 'SecPass!77',
      },
    });
    expect(okLoginQ.status).toBe(200);
    expect(okLoginQ.data.recoveredLoginId).toBe(TEST_OPERATOR.loginId);

    // Unauthenticated kill_switch recovery via security question is strictly blocked (401)
    const unauthKillQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        questionId: chosenQ1.id,
        answer: 'PIXEL',
        target: 'kill_switch',
        newSecret: 'KS-4321',
      },
    });
    expect(unauthKillQ.status).toBe(401);

    // Sign in with recovered password, then recover Kill Switch code with Bearer token
    const relogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: TEST_OPERATOR.loginId, password: 'SecPass!77' },
    });
    expect(relogin.status).toBe(200);

    const okKillQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      token: relogin.data.token,
      body: {
        questionId: chosenQ1.id,
        answer: 'PIXEL',
        target: 'kill_switch',
        newSecret: 'KS-4321',
      },
    });
    expect(okKillQ.status).toBe(200);

    const engageUpdated = await requestJson('POST', '/api/mission/emergency-stop', {
      token: relogin.data.token,
      body: { authorizationCode: 'KS-4321' },
    });
    expect(engageUpdated.status).toBe(200);
  });
});
