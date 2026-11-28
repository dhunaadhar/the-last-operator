import http from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCommandApp } from '../server';
import {
  maskEmailAddress,
  normalizeSmtpPassword,
  operatorAuthService,
} from '../src/backend/auth/authService';
import { missionController } from '../src/backend/controller';
import { ApiRequestError, handleResponse } from '../src/services/api';

const TEST_OPERATOR = {
  loginId: 'recovery-ops',
  password: 'InitialPassword!88',
  killSwitchCode: 'KS-9182',
  recoveryEmail: 'recovery-ops@example.invalid',
};

let server: http.Server;
let baseUrl = '';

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

describe('Recovery Email End-to-End, JSON API Guarantees & Non-JSON Client Resilience', () => {
  it('returns structured JSON (never HTML or stack traces) for malformed JSON bodies and unknown /api/* routes', async () => {
    // 1. Malformed JSON on recovery endpoint must return 400 JSON, never Express HTML stack trace
    const malformedRes = await fetch(`${baseUrl}/api/auth/recovery/email/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: '{invalid-json',
    });
    expect(malformedRes.status).toBe(400);
    expect(malformedRes.headers.get('content-type')).toContain('application/json');
    const malformedBody = (await malformedRes.json()) as { error?: string; code?: string };
    expect(malformedBody.code).toBe('INVALID_JSON');
    expect(malformedBody.error).not.toContain('<!DOCTYPE');
    expect(malformedBody.error).not.toContain('node_modules');

    // 2. Authenticated request to nonexistent /api/* route returns 404 JSON (never HTML SPA fallback)
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: TEST_OPERATOR.loginId, password: TEST_OPERATOR.password }),
    });
    const session = (await loginRes.json()) as { token: string };

    const missingGet = await fetch(`${baseUrl}/api/does-not-exist`, {
      headers: { Authorization: `Bearer ${session.token}` },
    });
    expect(missingGet.status).toBe(404);
    expect(missingGet.headers.get('content-type')).toContain('application/json');
    const missingGetJson = (await missingGet.json()) as { code?: string };
    expect(missingGetJson.code).toBe('API_ROUTE_NOT_FOUND');

    const missingPost = await fetch(`${baseUrl}/api/auth/recovery/nonexistent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.token}`,
      },
      body: '{}',
    });
    expect(missingPost.status).toBe(404);
    expect(missingPost.headers.get('content-type')).toContain('application/json');

    // 3. Auth recovery options sets Cache-Control: no-store and masks full recovery email
    const optsRes = await fetch(`${baseUrl}/api/auth/recovery/options`);
    expect(optsRes.status).toBe(200);
    expect(optsRes.headers.get('cache-control')).toContain('no-store');
    expect(optsRes.headers.get('content-type')).toContain('application/json');
    const optsText = await optsRes.text();
    expect(optsText).not.toContain(TEST_OPERATOR.recoveryEmail);
    const opts = JSON.parse(optsText) as { maskedRecoveryEmail: string };
    expect(opts.maskedRecoveryEmail).toBe('re***ps@example.invalid');
  });

  it('gracefully handles HTTP 200 HTML, 404 HTML, 504 HTML, and malformed JSON in frontend handleResponse without raw JSON syntax errors', async () => {
    // Reproduces the exact reported bug: HTTP 200 text/html starting with "<!doctype html>"
    const spaFallbackRes = new Response('<!doctype html><html lang="en"><body>SPA</body></html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=UTF-8' },
    });
    await expect(handleResponse(spaFallbackRes)).rejects.toMatchObject({
      name: 'Error',
      status: 200,
      code: 'NON_JSON_RESPONSE',
    });
    try {
      await handleResponse(
        new Response('<!doctype html><html lang="en"><body>SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=UTF-8' },
        })
      );
    } catch (err) {
      expect(err).toBeInstanceOf(ApiRequestError);
      const msg = (err as Error).message;
      expect(msg).not.toContain('Unexpected token');
      expect(msg).not.toContain('<!doctype');
      expect(msg).toContain('HTML page instead of a JSON');
    }

    // 404 HTML error from misrouted/stale server
    const notFoundHtmlRes = new Response(
      '<!DOCTYPE html><html><body><pre>Cannot POST /api/auth/recovery/email/request</pre></body></html>',
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
    try {
      await handleResponse(notFoundHtmlRes);
      expect.unreachable('Expected handleResponse to reject 404 HTML');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiRequestError);
      expect((err as ApiRequestError).status).toBe(404);
      expect((err as ApiRequestError).code).toBe('NON_JSON_RESPONSE');
      expect((err as Error).message).not.toContain('<pre>');
    }

    // 504 Gateway Timeout HTML
    const timeoutHtmlRes = new Response('<html><body>504 Gateway Timeout</body></html>', {
      status: 504,
      headers: { 'Content-Type': 'text/html' },
    });
    try {
      await handleResponse(timeoutHtmlRes);
      expect.unreachable('Expected handleResponse to reject 504 HTML');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiRequestError);
      expect((err as ApiRequestError).status).toBe(504);
      expect((err as ApiRequestError).code).toBe('NON_JSON_RESPONSE');
      expect((err as Error).message).toContain('timed out');
    }

    // Malformed JSON despite application/json header
    const brokenJsonRes = new Response('{"broken":', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
    await expect(handleResponse(brokenJsonRes)).rejects.toMatchObject({
      status: 200,
      code: 'INVALID_JSON_RESPONSE',
    });
  });

  it('completes full SMTP-backed OTP recovery end-to-end, never exposes OTP in HTTP JSON, and invalidates active sessions', async () => {
    // Sign in first to create an active session that must be invalidated upon recovery
    const initialLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: TEST_OPERATOR.loginId, password: TEST_OPERATOR.password }),
    });
    const initialSession = (await initialLogin.json()) as { token: string };
    expect(initialSession.token).toBeTruthy();

    let capturedEmail: { to: string; subject: string; text: string } | null = null;
    operatorAuthService.setMailSenderForTests(async (payload) => {
      capturedEmail = { to: payload.to, subject: payload.subject, text: payload.text };
      return { accepted: [payload.to], rejected: [], messageId: 'msg-test-001' };
    });

    // Request OTP over SMTP path
    const reqRes = await fetch(`${baseUrl}/api/auth/recovery/email/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email: TEST_OPERATOR.recoveryEmail, target: 'login' }),
    });
    expect(reqRes.status).toBe(200);
    expect(reqRes.headers.get('content-type')).toContain('application/json');
    const reqBody = (await reqRes.json()) as {
      challengeId: string;
      deliveryMode: string;
      maskedEmail: string;
      testingInboxPreview?: unknown;
      message: string;
    };

    expect(reqBody.deliveryMode).toBe('smtp');
    expect(reqBody.testingInboxPreview).toBeUndefined();
    expect(reqBody.maskedEmail).toBe('re***ps@example.invalid');
    expect(reqBody.message).not.toContain(TEST_OPERATOR.recoveryEmail);

    expect(capturedEmail).not.toBeNull();
    expect(capturedEmail!.to).toBe(TEST_OPERATOR.recoveryEmail);
    const otpMatch = capturedEmail!.text.match(/One-Time 6-Digit Verification Code:\s*(\d{6})/);
    expect(otpMatch).not.toBeNull();
    const otp = otpMatch![1];

    // Verify OTP and rotate password
    const verifyRes = await fetch(`${baseUrl}/api/auth/recovery/email/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: reqBody.challengeId,
        code: otp,
        target: 'login',
        newSecret: 'PostRecovery!2026',
      }),
    });
    expect(verifyRes.status).toBe(200);
    const verifyBody = (await verifyRes.json()) as { success: boolean; recoveredLoginId: string };
    expect(verifyBody.success).toBe(true);
    expect(verifyBody.recoveredLoginId).toBe(TEST_OPERATOR.loginId);

    // Previous active Bearer session MUST be invalidated after password recovery
    const oldSessionCheck = await fetch(`${baseUrl}/api/state`, {
      headers: { Authorization: `Bearer ${initialSession.token}` },
    });
    expect(oldSessionCheck.status).toBe(401);

    // New password works
    const reloginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginId: TEST_OPERATOR.loginId, password: 'PostRecovery!2026' }),
    });
    expect(reloginRes.status).toBe(200);
  });

  it('rejects delivery if SMTP provider does not accept recipient and maps SMTP timeout/auth errors to proxy-safe 424 JSON without leaking OTP', async () => {
    // 1. Provider accepted[] empty -> 424 SMTP_DELIVERY_REJECTED (avoids nginx 502/503/504 interception)
    operatorAuthService.setMailSenderForTests(async () => ({
      accepted: [],
      rejected: [TEST_OPERATOR.recoveryEmail],
    }));
    const rejectedRes = await fetch(`${baseUrl}/api/auth/recovery/email/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: TEST_OPERATOR.recoveryEmail, target: 'login' }),
    });
    expect(rejectedRes.status).toBe(424);
    expect([502, 503, 504]).not.toContain(rejectedRes.status);
    expect(rejectedRes.headers.get('content-type')).toContain('application/json');
    const rejectedBody = (await rejectedRes.json()) as { code?: string; testingInboxPreview?: unknown };
    expect(rejectedBody.code).toBe('SMTP_DELIVERY_REJECTED');
    expect(rejectedBody.testingInboxPreview).toBeUndefined();

    // 2. SMTP timeout -> 424 SMTP_TIMEOUT
    operatorAuthService.setMailSenderForTests(async () => {
      const err = new Error('Connection timeout') as Error & { code?: string };
      err.code = 'ETIMEDOUT';
      throw err;
    });
    const timeoutRes = await fetch(`${baseUrl}/api/auth/recovery/email/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: TEST_OPERATOR.recoveryEmail, target: 'login' }),
    });
    expect(timeoutRes.status).toBe(424);
    expect([502, 503, 504]).not.toContain(timeoutRes.status);
    expect(timeoutRes.headers.get('content-type')).toContain('application/json');
    const timeoutBody = (await timeoutRes.json()) as { code?: string };
    expect(timeoutBody.code).toBe('SMTP_TIMEOUT');

    // 3. SMTP auth failure -> 424 SMTP_AUTH_FAILED
    operatorAuthService.setMailSenderForTests(async () => {
      const err = new Error('Invalid login') as Error & { code?: string; responseCode?: number };
      err.code = 'EAUTH';
      err.responseCode = 535;
      throw err;
    });
    const authFailRes = await fetch(`${baseUrl}/api/auth/recovery/email/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: TEST_OPERATOR.recoveryEmail, target: 'login' }),
    });
    expect(authFailRes.status).toBe(424);
    expect([502, 503, 504]).not.toContain(authFailRes.status);
    expect(authFailRes.headers.get('content-type')).toContain('application/json');
    const authFailBody = (await authFailRes.json()) as { code?: string };
    expect(authFailBody.code).toBe('SMTP_AUTH_FAILED');
  });

  it('enforces OTP dispatch rate limiting and masks short, medium, and long recovery emails safely', async () => {
    operatorAuthService.setMailSenderForTests(async (payload) => ({
      accepted: [payload.to],
    }));

    // 5 dispatches allowed in window; 6th MUST be rate-limited (429)
    for (let i = 0; i < 5; i++) {
      const ok = await fetch(`${baseUrl}/api/auth/recovery/email/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: TEST_OPERATOR.recoveryEmail, target: 'login' }),
      });
      expect(ok.status).toBe(200);
    }

    const sixth = await fetch(`${baseUrl}/api/auth/recovery/email/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: TEST_OPERATOR.recoveryEmail, target: 'login' }),
    });
    expect(sixth.status).toBe(429);
    const sixthBody = (await sixth.json()) as { code?: string };
    expect(sixthBody.code).toBe('RATE_LIMITED');

    // Email masking checks (never exposes full local part even on short emails)
    expect(maskEmailAddress('ab@example.com')).toBe('a***@example.com');
    expect(maskEmailAddress('alex@example.com')).toBe('a***x@example.com');
    expect(maskEmailAddress('commander@example.com')).toBe('co***er@example.com');
    expect(maskEmailAddress('')).toBe('Not configured');

    // Gmail 16-char App Password spacing & accidental surrounding quote normalization
    expect(normalizeSmtpPassword('smtp.gmail.com', 'abcd efgh ijkl mnop')).toBe('abcdefghijklmnop');
    expect(normalizeSmtpPassword('smtp.gmail.com', '"abcd efgh ijkl mnop"')).toBe('abcdefghijklmnop');
    expect(normalizeSmtpPassword('smtp.example.com', '"pass with spaces"')).toBe('pass with spaces');
  });
});
