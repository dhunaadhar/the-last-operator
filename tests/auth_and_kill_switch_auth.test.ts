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

describe('Operator Authorization, Kill Switch Code & Dual-Method Recovery', () => {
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

    const authState = await requestJson('GET', '/api/state', { token: goodLogin.data.token });
    expect(authState.status).toBe(200);
    expect(authState.data.missionId).toBeTruthy();

    // Logout revokes token
    const logoutRes = await requestJson('POST', '/api/auth/logout', {
      token: goodLogin.data.token,
      body: {},
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await requestJson('GET', '/api/state', { token: goodLogin.data.token });
    expect(afterLogout.status).toBe(401);
  });

  it('enforces Kill Switch Reset Authorization Code (1234) on human reset and logs audit records', async () => {
    const loginRes = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: '1234' },
    });
    const token = loginRes.data.token as string;

    // Engage Kill Switch
    const stopRes = await requestJson('POST', '/api/mission/emergency-stop', {
      token,
      body: { reason: 'Test emergency halt' },
    });
    expect(stopRes.status).toBe(200);
    expect(stopRes.data.killSwitch.active).toBe(true);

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

    // Reset with wrong authorization code is rejected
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

    // Reject wrong previous password
    const badChange = await requestJson('POST', '/api/auth/change-password', {
      token,
      body: { previousPassword: 'wrong', newPassword: 'newpass99' },
    });
    expect(badChange.status).toBe(403);

    // Succeed with correct previous password
    const okChange = await requestJson('POST', '/api/auth/change-password', {
      token,
      body: { previousPassword: '1234', newPassword: 'newpass99' },
    });
    expect(okChange.status).toBe(200);

    // Old password rejected, new password accepted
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

    // Engage Kill Switch and confirm old code 1234 is rejected while 8844 succeeds
    await requestJson('POST', '/api/mission/emergency-stop', {
      token: newLogin.data.token,
      body: {},
    });
    const oldCodeAttempt = await requestJson('POST', '/api/mission/reset', {
      token: newLogin.data.token,
      body: { authorizationCode: '1234' },
    });
    expect(oldCodeAttempt.status).toBe(403);

    const newCodeAttempt = await requestJson('POST', '/api/mission/reset', {
      token: newLogin.data.token,
      body: { authorizationCode: '8844' },
    });
    expect(newCodeAttempt.status).toBe(200);
    expect(newCodeAttempt.data.killSwitch.active).toBe(false);
  });

  it('recovers Login ID/Password and Kill Switch Code via Method 1 (Associated Email Verification)', async () => {
    const wrongEmail = await requestJson('POST', '/api/auth/recovery/email/request', {
      body: { email: 'notregistered@example.com', target: 'login' },
    });
    expect(wrongEmail.status).toBe(403);

    // Recover login credentials via harrypotterweasley41@gmail.com
    const reqLogin = await requestJson('POST', '/api/auth/recovery/email/request', {
      body: { email: 'harrypotterweasley41@gmail.com', target: 'login' },
    });
    expect(reqLogin.status).toBe(200);
    const loginOtp = reqLogin.data.testingInboxPreview.verificationCode as string;
    expect(loginOtp).toMatch(/^\d{6}$/);

    // Wrong OTP rejected
    const badOtp = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqLogin.data.challengeId,
        code: '000000',
        target: 'login',
        newSecret: 'recoveredPass1',
      },
    });
    expect(badOtp.status).toBe(403);

    // Valid OTP recovers Login ID and resets password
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

    // Replay of consumed OTP must fail
    const replayOtp = await requestJson('POST', '/api/auth/recovery/email/verify', {
      body: {
        challengeId: reqLogin.data.challengeId,
        code: loginOtp,
        target: 'login',
        newSecret: 'anotherPass',
      },
    });
    expect(replayOtp.status).toBe(400);

    // Sign in with recovered password
    const loginAfter = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: 'recoveredPass1' },
    });
    expect(loginAfter.status).toBe(200);

    // Recover Kill Switch Code via associated email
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

    // Confirm 5678 clears engaged kill switch
    await requestJson('POST', '/api/mission/emergency-stop', {
      token: loginAfter.data.token,
      body: {},
    });
    const resetOk = await requestJson('POST', '/api/mission/reset', {
      token: loginAfter.data.token,
      body: { authorizationCode: '5678' },
    });
    expect(resetOk.status).toBe(200);
    expect(resetOk.data.killSwitch.active).toBe(false);
  });

  it('recovers Login ID/Password and Kill Switch Code via Method 2 (3 Security Questions) and supports updating questions', async () => {
    const optionsRes = await requestJson('GET', '/api/auth/recovery/options');
    expect(optionsRes.status).toBe(200);
    expect(optionsRes.data.securityQuestions).toHaveLength(3);
    expect(optionsRes.data.maskedRecoveryEmail).toContain('@gmail.com');

    // Wrong answers rejected
    const wrongQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        target: 'login',
        answers: [
          { id: 'q1', answer: 'wrong' },
          { id: 'q2', answer: 'rescue alpha' },
          { id: 'q3', answer: 'central' },
        ],
        newSecret: 'secPass77',
      },
    });
    expect(wrongQ.status).toBe(403);

    // Correct answers (case-insensitive) recover Login ID & reset Password
    const okLoginQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        target: 'login',
        answers: [
          { id: 'q1', answer: 'VESPER' },
          { id: 'q2', answer: 'Rescue Alpha' },
          { id: 'q3', answer: 'Central' },
        ],
        newSecret: 'secPass77',
      },
    });
    expect(okLoginQ.status).toBe(200);
    expect(okLoginQ.data.recoveredLoginId).toBe('alias');

    const signIn = await requestJson('POST', '/api/auth/login', {
      body: { loginId: 'alias', password: 'secPass77' },
    });
    expect(signIn.status).toBe(200);

    // Correct answers recover Kill Switch Authorization Code
    const okKillQ = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        target: 'kill_switch',
        answers: [
          { id: 'q1', answer: 'vesper' },
          { id: 'q2', answer: 'rescue alpha' },
          { id: 'q3', answer: 'central' },
        ],
        newSecret: '4321',
      },
    });
    expect(okKillQ.status).toBe(200);

    // Update security questions using current password
    const updateSec = await requestJson('POST', '/api/auth/security-settings', {
      token: signIn.data.token,
      body: {
        currentPassword: 'secPass77',
        recoveryEmail: 'harrypotterweasley41@gmail.com',
        securityQuestions: [
          { id: 'q1', question: 'What is the custom city codename?', answer: 'phoenix' },
          { id: 'q2', question: 'What is the custom rescue team?', answer: 'vanguard' },
          { id: 'q3', question: 'What is the custom bunker sector?', answer: 'north' },
        ],
      },
    });
    expect(updateSec.status).toBe(200);

    // Verify updated security questions work for recovery
    const verifyUpdated = await requestJson('POST', '/api/auth/recovery/questions/verify', {
      body: {
        target: 'kill_switch',
        answers: [
          { id: 'q1', answer: 'phoenix' },
          { id: 'q2', answer: 'vanguard' },
          { id: 'q3', answer: 'north' },
        ],
        newSecret: '7777',
      },
    });
    expect(verifyUpdated.status).toBe(200);
  });
});
