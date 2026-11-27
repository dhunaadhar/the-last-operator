import http from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCommandApp } from '../server';
import { operatorAuthService } from '../src/backend/auth/authService';
import { missionController } from '../src/backend/controller';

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
  operatorAuthService.resetForTests();
  missionController.reset('operation_blackout');
});

describe('Operator Authorization, Kill Switch Code (Engage & Reset) & Dual-Method Recovery', () => {
  it('blocks unauthenticated access to protected endpoints and signs in with alias / 1234', async () => {
    const unauthState = await requestJson('GET', '/api/state');
    expect(unauthState.status).toBe(401);

    const unauthStart = await requestJson('POST', '/api/mission/start', { body: {} });
    expect(unauthStart.status).toBe(401);

    const badLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: 'wrong' },
    });
    expect(badLogin.status).toBe(401);

    const goodLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: '1234' },
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.data.token).toBeTruthy();
    expect(goodLogin.data.operator.loginId).toBe('alias');
    expect(goodLogin.data.operator.recoveryEmail).toBe('harrypotterweasley41@gmail.com');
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

  it('requires code-only authorization (1234) for BOTH engaging and resetting the Emergency Kill Switch', async () => {
    const loginRes = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: '1234' },
    });
    const token = loginRes.data.token as string;

    // Engaging Kill Switch without code is blocked
    const noCodeStop = await requestJson('POST', '/api/mission/emergency-stop', {
      token,
      body: { reason: 'Unauthorized attempt' },
    });
    expect(noCodeStop.status).toBe(403);
    expect(noCodeStop.data.code).toBe('KILL_SWITCH_AUTH_REQUIRED');

    // Engaging Kill Switch with wrong code is rejected
    const badCodeStop = await requestJson('POST', '/api/mission/emergency-stop', {
      token,
      body: { authorizationCode: '9999' },
    });
    expect(badCodeStop.status).toBe(403);
    expect(badCodeStop.data.code).toBe('INVALID_KILL_SWITCH_CODE');

    // Engaging Kill Switch with valid code 1234 succeeds
    const okStop = await requestJson('POST', '/api/mission/emergency-stop', {
      token,
      body: { authorizationCode: '1234', reason: 'Authorized emergency halt' },
    });
    expect(okStop.status).toBe(200);
    expect(okStop.data.killSwitch.active).toBe(true);

    // Start / scenario switch cannot bypass Kill Switch
    const bypassStart = await requestJson('POST', '/api/mission/start', {
      token,
      body: { scenarioId: 'the_plan_collapses' },
    });
    expect(bypassStart.status).toBe(403);
    expect(bypassStart.data.code).toBe('KILL_SWITCH_AUTH_REQUIRED');

    // Reset without authorization code is blocked
    const noCodeReset = await requestJson('POST', '/api/mission/reset', {
      token,
      body: {},
    });
    expect(noCodeReset.status).toBe(403);
    expect(noCodeReset.data.code).toBe('KILL_SWITCH_AUTH_REQUIRED');

    // Reset with wrong code is rejected
    const badCodeReset = await requestJson('POST', '/api/mission/reset', {
      token,
      body: { authorizationCode: '9999' },
    });
    expect(badCodeReset.status).toBe(403);
    expect(badCodeReset.data.code).toBe('INVALID_KILL_SWITCH_CODE');

    // Reset with valid code 1234 succeeds and records audit trail
    const okReset = await requestJson('POST', '/api/mission/reset', {
      token,
      body: { authorizationCode: '1234' },
    });
    expect(okReset.status).toBe(200);
    expect(okReset.data.killSwitch.active).toBe(false);
    const hasAuthAudit = okReset.data.auditLog.some(
      (r: { eventType: string }) => r.eventType === 'KILL_SWITCH_RESET_AUTHORIZED'
    );
    expect(hasAuthAudit).toBe(true);
  });

  it('allows authorized personnel to change Login Password and Kill Switch Code by verifying previous secret', async () => {
    const loginRes = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: '1234' },
    });
    const token = loginRes.data.token as string;

    const badChange = await requestJson('POST', '/api/auth/change-password', {
      token,
      body: { previousPassword: 'wrong', newPassword: 'newpass99' },
    });
    expect(badChange.status).toBe(403);

    const okChange = await requestJson('POST', '/api/auth/change-password', {
      token,
      body: { previousPassword: '1234', newPassword: 'newpass99' },
    });
    expect(okChange.status).toBe(200);

    const oldLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: '1234' },
    });
    expect(oldLogin.status).toBe(401);

    const newLogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: 'newpass99' },
    });
    expect(newLogin.status).toBe(200);

    // Rotate Kill Switch Code with previous code verification
    const badKillChange = await requestJson('POST', '/api/auth/change-kill-switch-code', {
      token: newLogin.data.token,
      body: { previousCode: '0000', newCode: '8844' },
    });
    expect(badKillChange.status).toBe(403);

    const okKillChange = await requestJson('POST', '/api/auth/change-kill-switch-code', {
      token: newLogin.data.token,
      body: { previousCode: '1234', newCode: '8844' },
    });
    expect(okKillChange.status).toBe(200);

    // Old code 1234 can no longer engage Kill Switch; new code 8844 can engage and reset
    const oldEngage = await requestJson('POST', '/api/mission/emergency-stop', {
      token: newLogin.data.token,
      body: { authorizationCode: '1234' },
    });
    expect(oldEngage.status).toBe(403);

    const newEngage = await requestJson('POST', '/api/mission/emergency-stop', {
      token: newLogin.data.token,
      body: { authorizationCode: '8844' },
    });
    expect(newEngage.status).toBe(200);
    expect(newEngage.data.killSwitch.active).toBe(true);

    const newReset = await requestJson('POST', '/api/mission/reset', {
      token: newLogin.data.token,
      body: { authorizationCode: '8844' },
    });
    expect(newReset.status).toBe(200);
    expect(newReset.data.killSwitch.active).toBe(false);
  });

  it('recovers Login ID/Password and Kill Switch Code via Method 1 (Associated Email Verification)', async () => {
    const wrongEmail = await requestJson('POST', '/api/auth/recovery/email/request', {
      body: { email: 'notregistered@example.com', target: 'login' },
    });
    expect(wrongEmail.status).toBe(403);

    const reqLogin = await requestJson('POST', '/api/auth/recovery/email/request', {
      body: { email: 'harrypotterweasley41@gmail.com', target: 'login' },
    });
    expect(reqLogin.status).toBe(200);
    const loginOtp = reqLogin.data.testingInboxPreview.verificationCode as string;
    expect(loginOtp).toMatch(/^\d{6}$/);

    const badOtp = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqLogin.data.challengeId,
        code: '000000',
        target: 'login',
        newSecret: 'recoveredPass1',
      },
    });
    expect(badOtp.status).toBe(403);

    const okLoginRec = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqLogin.data.challengeId,
        code: loginOtp,
        target: 'login',
        newSecret: 'recoveredPass1',
      },
    });
    expect(okLoginRec.status).toBe(200);
    expect(okLoginRec.data.recoveredLoginId).toBe('alias');

    const replayOtp = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqLogin.data.challengeId,
        code: loginOtp,
        target: 'login',
        newSecret: 'anotherPass',
      },
    });
    expect(replayOtp.status).toBe(400);

    const loginAfter = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: 'recoveredPass1' },
    });
    expect(loginAfter.status).toBe(200);

    const reqKill = await requestJson('POST', '/api/auth/recovery/email/request', {
      body: { email: 'harrypotterweasley41@gmail.com', target: 'kill_switch' },
    });
    expect(reqKill.status).toBe(200);
    const killOtp = reqKill.data.testingInboxPreview.verificationCode as string;

    const okKillRec = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqKill.data.challengeId,
        code: killOtp,
        target: 'kill_switch',
        newSecret: '5678',
      },
    });
    expect(okKillRec.status).toBe(200);

    const engageWithRecovered = await requestJson('POST', '/api/mission/emergency-stop', {
      token: loginAfter.data.token,
      body: { authorizationCode: '5678' },
    });
    expect(engageWithRecovered.status).toBe(200);
    expect(engageWithRecovered.data.killSwitch.active).toBe(true);
  });

  it('lets authorized operator choose security questions from the bank and verifies one chosen question at a time', async () => {
    // Initially no unrequested trivia questions are pre-configured
    const initialOptions = await requestJson('GET', '/api/auth/recovery/options');
    expect(initialOptions.status).toBe(200);
    expect(initialOptions.data.securityQuestionsConfigured).toBe(false);
    expect(initialOptions.data.securityQuestions).toHaveLength(0);
    expect(initialOptions.data.questionBank.length).toBeGreaterThanOrEqual(6);

    const signIn = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: '1234' },
    });
    const token = signIn.data.token as string;
    const bank = signIn.data.operator.questionBank as string[];

    // Operator chooses 2 questions from the selectable bank and sets personal answers
    const saveQuestions = await requestJson('POST', '/api/auth/security-settings', {
      token,
      body: {
        currentPassword: '1234',
        recoveryEmail: 'harrypotterweasley41@gmail.com',
        securityQuestions: [
          { question: bank[0], answer: 'Hedwig' },
          { question: bank[1], answer: 'London' },
        ],
      },
    });
    expect(saveQuestions.status).toBe(200);
    expect(saveQuestions.data.operator.securityQuestionsConfigured).toBe(true);
    expect(saveQuestions.data.operator.securityQuestions).toHaveLength(2);

    const updatedOptions = await requestJson('GET', '/api/auth/recovery/options');
    expect(updatedOptions.data.securityQuestionsConfigured).toBe(true);
    const chosenQ2 = updatedOptions.data.securityQuestions[1];

    // Wrong answer for chosen question is rejected
    const wrongQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        questionId: chosenQ2.id,
        answer: 'Paris',
        target: 'login',
        newSecret: 'secPass77',
      },
    });
    expect(wrongQ.status).toBe(403);

    // Answering ONLY the single chosen question (case-insensitive) recovers Login ID & Password
    const okLoginQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        questionId: chosenQ2.id,
        answer: 'london',
        target: 'login',
        newSecret: 'secPass77',
      },
    });
    expect(okLoginQ.status).toBe(200);
    expect(okLoginQ.data.recoveredLoginId).toBe('alias');

    // Verify new password works
    const relogin = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: 'secPass77' },
    });
    expect(relogin.status).toBe(200);

    // Answering the other chosen question resets Kill Switch code
    const chosenQ1 = updatedOptions.data.securityQuestions[0];
    const okKillQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        questionId: chosenQ1.id,
        answer: 'HEDWIG',
        target: 'kill_switch',
        newSecret: '4321',
      },
    });
    expect(okKillQ.status).toBe(200);

    const engageUpdated = await requestJson('POST', '/api/mission/emergency-stop', {
      token: relogin.data.token,
      body: { authorizationCode: '4321' },
    });
    expect(engageUpdated.status).toBe(200);
  });
});
