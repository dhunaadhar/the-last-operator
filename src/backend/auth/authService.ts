import crypto from 'crypto';
import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';
import type {
  AuthSessionInfo,
  AuthStatusResponse,
  EmailRecoveryRequestResponse,
  OperatorProfile,
  RecoveryCompletionResponse,
  RecoveryOptionsResponse,
  RecoveryTarget,
} from '../../shared/types';

interface HashedSecret {
  salt: string;
  hash: string;
}

interface StoredSecurityQuestion {
  id: string;
  question: string;
  answerHash: HashedSecret;
}

interface PersistedAuthRecord {
  version: number;
  loginId: string;
  passwordHash: HashedSecret;
  killSwitchCodeHash: HashedSecret;
  recoveryEmail: string;
  securityQuestions: StoredSecurityQuestion[];
  passwordUpdatedAt: string;
  killSwitchCodeUpdatedAt: string;
  envSecQuestionsFingerprint?: string;
}

interface SessionRecord {
  token: string;
  loginId: string;
  createdAt: number;
  expiresAt: number;
}

interface EmailChallenge {
  challengeId: string;
  target: RecoveryTarget;
  codeHash: HashedSecret;
  createdAt: number;
  expiresAt: number;
  attempts: number;
  consumed: boolean;
}

interface RateLimitBucket {
  failures: number[];
  lockedUntil: number;
}

export class AuthError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(message: string, statusCode = 400, code = 'AUTH_ERROR') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const SECURITY_QUESTION_BANK: readonly string[] = [
  'What was the name of your first pet?',
  'What city were you born in?',
  'What was the name of your first school?',
  "What is your mother's maiden name?",
  'What was the model of your first car or bike?',
  'What is the name of your childhood best friend?',
  'What was your favorite book or movie growing up?',
  'What street did you grow up on?',
] as const;

const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
const EMAIL_CHALLENGE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CHALLENGE_ATTEMPTS = 5;
const RATE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_FAILURES_PER_WINDOW = 8;
const LOCKOUT_MS = 2 * 60 * 1000; // 2 minutes
const OTP_DISPATCH_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_OTP_DISPATCHES_PER_WINDOW = 5;
const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
const SMTP_GREETING_TIMEOUT_MS = 10_000;
const SMTP_SOCKET_TIMEOUT_MS = 15_000;

export interface MailDeliveryResult {
  accepted: unknown[];
  rejected?: unknown[];
  messageId?: string;
}

export type MailSenderFn = (payload: {
  from: string;
  to: string;
  subject: string;
  text: string;
}) => Promise<MailDeliveryResult>;

function hashSecret(plain: string, normalizeLower = false): HashedSecret {
  const input = normalizeLower ? plain.trim().toLowerCase() : plain;
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(input, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt, hash: derived.toString('hex') };
}

function verifySecret(plain: string, stored: HashedSecret, normalizeLower = false): boolean {
  const input = normalizeLower ? plain.trim().toLowerCase() : plain;
  const derived = crypto.scryptSync(input, stored.salt, 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function timingSafeStringEquals(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) {
    crypto.timingSafeEqual(aBuf, aBuf);
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  if (!trimmed) return 'Not configured';
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0 || atIdx === trimmed.length - 1) return '***@***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  if (local.length <= 5) {
    return `${local[0]}***${local.slice(-1)}@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-2)}@${domain}`;
}

function isTestRuntime(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
}

function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production';
}

interface ResolvedSmtpConfig {
  configured: boolean;
  host: string;
  port: number;
  portValid: boolean;
  secure: boolean;
  requireTLS: boolean;
  user: string;
  pass: string;
  from: string;
}

function stripWrappingQuotes(value: string): string {
  const trimmed = value.replace(/[\u200B-\u200D\uFEFF\r\n]/g, '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function normalizeSmtpPassword(host: string, rawPass: string): string {
  const unquoted = stripWrappingQuotes(rawPass);
  const lowerHost = host.toLowerCase();
  // Google displays 16-character App Passwords in four 4-letter groups separated by spaces
  // (e.g. "abcd efgh ijkl mnop"); strip internal spaces/hyphens for Gmail SMTP hosts.
  if (
    (lowerHost === 'smtp.gmail.com' || lowerHost === 'smtp.googlemail.com') &&
    /^[a-z0-9]{4}(?:[\s\u00A0-]+?[a-z0-9]{4}){3}$/i.test(unquoted)
  ) {
    return unquoted.replace(/[\s\u00A0-]+/g, '');
  }
  return unquoted;
}

function resolveSmtpConfig(): ResolvedSmtpConfig {
  const rawHost = stripWrappingQuotes(process.env.SMTP_HOST ?? '');
  const host = rawHost
    .replace(/^(?:smtps?|https?):\/\//i, '')
    .replace(/\/.*$/, '')
    .trim();
  const user = stripWrappingQuotes(process.env.SMTP_USER ?? '');
  const pass = normalizeSmtpPassword(host, process.env.SMTP_PASS ?? '');
  const rawPort = stripWrappingQuotes(process.env.SMTP_PORT ?? '');
  const parsedPort = rawPort ? Number(rawPort) : 587;
  const portValid = Number.isInteger(parsedPort) && parsedPort >= 1 && parsedPort <= 65535;
  const port = portValid ? parsedPort : 587;
  const rawSecure = stripWrappingQuotes(process.env.SMTP_SECURE ?? '').toLowerCase();
  const secure =
    rawSecure === 'true' || rawSecure === '1'
      ? true
      : rawSecure === 'false' || rawSecure === '0'
        ? false
        : port === 465;
  const requireTLS = !secure && port === 587;
  const from =
    stripWrappingQuotes(process.env.SMTP_FROM ?? '') ||
    user ||
    'no-reply@the-last-operator.local';

  return {
    configured: Boolean(host && user && pass && portValid),
    host,
    port,
    portValid,
    secure,
    requireTLS,
    user,
    pass,
    from,
  };
}

function isSmtpConfigured(): boolean {
  return resolveSmtpConfig().configured;
}

function getAuthStorePath(): string {
  const baseDir = path.resolve(process.cwd(), '.data');
  const target = path.resolve(baseDir, 'operator-auth.json');
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error('Auth store path escaped base directory');
  }
  return target;
}

function readEnvSecurityQuestions(): {
  questions: StoredSecurityQuestion[];
  fingerprint: string;
} {
  const envPairs: Array<[string, string | undefined, string | undefined]> = [
    ['q1', process.env.OPERATOR_SEC_Q1, process.env.OPERATOR_SEC_A1],
    ['q2', process.env.OPERATOR_SEC_Q2, process.env.OPERATOR_SEC_A2],
    ['q3', process.env.OPERATOR_SEC_Q3, process.env.OPERATOR_SEC_A3],
  ];
  const rawMaterial: string[] = [];
  const questions: StoredSecurityQuestion[] = [];
  for (const [id, q, a] of envPairs) {
    if (q?.trim() && a?.trim()) {
      const qTrim = q.trim();
      const aNorm = a.trim().toLowerCase();
      rawMaterial.push(`${id}:${qTrim}:${aNorm}`);
      questions.push({
        id,
        question: qTrim,
        answerHash: hashSecret(a.trim(), true),
      });
    }
  }
  const fingerprint =
    rawMaterial.length > 0
      ? crypto.createHash('sha256').update(rawMaterial.join('|')).digest('hex')
      : '';
  return { questions, fingerprint };
}

function createRecordFromEnv(): PersistedAuthRecord | null {
  const envPassword = process.env.OPERATOR_PASSWORD?.trim();
  const envKillCode = process.env.OPERATOR_KILL_SWITCH_CODE?.trim();
  if (!envPassword) {
    return null;
  }

  const now = new Date().toISOString();
  const loginId = (process.env.OPERATOR_LOGIN_ID || 'operator').trim();
  const killSwitchCode = envKillCode || envPassword;
  const recoveryEmail = (process.env.OPERATOR_RECOVERY_EMAIL || '').trim().toLowerCase();
  const { questions: securityQuestions, fingerprint: envSecQuestionsFingerprint } =
    readEnvSecurityQuestions();

  return {
    version: 2,
    loginId,
    passwordHash: hashSecret(envPassword, false),
    killSwitchCodeHash: hashSecret(killSwitchCode, false),
    recoveryEmail,
    securityQuestions,
    passwordUpdatedAt: now,
    killSwitchCodeUpdatedAt: now,
    ...(envSecQuestionsFingerprint ? { envSecQuestionsFingerprint } : {}),
  };
}

export interface TestAuthSeed {
  loginId: string;
  password: string;
  killSwitchCode: string;
  recoveryEmail?: string;
  securityQuestions?: Array<{ id?: string; question: string; answer: string }>;
}

export class OperatorAuthService {
  private record: PersistedAuthRecord | null;
  private sessions = new Map<string, SessionRecord>();
  private emailChallenges = new Map<string, EmailChallenge>();
  private rateLimits = new Map<string, RateLimitBucket>();
  private otpDispatchHistory = new Map<string, number[]>();
  private testMailSender: MailSenderFn | null = null;

  constructor() {
    this.record = this.loadOrInitialize();
  }

  private loadOrInitialize(): PersistedAuthRecord | null {
    if (!isTestRuntime()) {
      try {
        const storePath = getAuthStorePath();
        if (fs.existsSync(storePath)) {
          const raw = fs.readFileSync(storePath, 'utf8');
          const parsed = JSON.parse(raw) as PersistedAuthRecord;
          if (
            parsed &&
            parsed.version === 2 &&
            typeof parsed.loginId === 'string' &&
            parsed.passwordHash?.hash &&
            parsed.killSwitchCodeHash?.hash &&
            typeof parsed.recoveryEmail === 'string' &&
            Array.isArray(parsed.securityQuestions)
          ) {
            let dirty = false;
            if (process.env.OPERATOR_LOGIN_ID?.trim()) {
              parsed.loginId = process.env.OPERATOR_LOGIN_ID.trim();
            }
            if (process.env.OPERATOR_PASSWORD?.trim()) {
              parsed.passwordHash = hashSecret(process.env.OPERATOR_PASSWORD.trim(), false);
            }
            if (process.env.OPERATOR_KILL_SWITCH_CODE?.trim()) {
              parsed.killSwitchCodeHash = hashSecret(
                process.env.OPERATOR_KILL_SWITCH_CODE.trim(),
                false
              );
            }
            if (process.env.OPERATOR_RECOVERY_EMAIL?.trim()) {
              parsed.recoveryEmail = process.env.OPERATOR_RECOVERY_EMAIL.trim().toLowerCase();
            }
            const envSec = readEnvSecurityQuestions();
            if (
              envSec.fingerprint &&
              envSec.fingerprint !== parsed.envSecQuestionsFingerprint
            ) {
              parsed.securityQuestions = envSec.questions;
              parsed.envSecQuestionsFingerprint = envSec.fingerprint;
              dirty = true;
            }
            if (dirty) {
              this.persist(parsed);
            }
            return parsed;
          }
        }
      } catch {
        // Fall through to env or first-run claim setup if store is unreadable
      }
    }

    const fromEnv = createRecordFromEnv();
    if (fromEnv) {
      this.persist(fromEnv);
      return fromEnv;
    }

    // No hardcoded fallback password/email: requires one-time First-Run Operator Setup
    return null;
  }

  private persist(record: PersistedAuthRecord) {
    if (isTestRuntime()) return;
    try {
      const storePath = getAuthStorePath();
      fs.mkdirSync(path.dirname(storePath), { recursive: true });
      fs.writeFileSync(storePath, JSON.stringify(record, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // Non-fatal in read-only runtimes; in-memory hashes remain active
    }
  }

  private requireRecord(): PersistedAuthRecord {
    if (!this.record) {
      throw new AuthError(
        'Operator account has not been initialized yet. Complete First-Run Operator Setup first.',
        409,
        'SETUP_REQUIRED'
      );
    }
    return this.record;
  }

  public needsSetup(): boolean {
    return this.record === null;
  }

  public getAuthStatus(): AuthStatusResponse {
    return {
      needsSetup: this.record === null,
      authEnforced: true,
      smtpConfigured: isSmtpConfigured(),
      emailRecoveryConfigured: Boolean(this.record?.recoveryEmail),
    };
  }

  /**
   * One-time atomic First-Run Operator Setup.
   * Locks permanently once credentials are claimed or when OPERATOR_PASSWORD is set in env.
   */
  public claimInitialSetup(params: {
    loginId: string;
    password: string;
    killSwitchCode: string;
    recoveryEmail?: string;
  }): AuthSessionInfo {
    if (this.record !== null) {
      throw new AuthError(
        'Operator credentials are already configured. Sign in or use recovery instead.',
        403,
        'ALREADY_CONFIGURED'
      );
    }

    const loginId = params.loginId.trim();
    if (loginId.length < 2 || loginId.length > 64) {
      throw new AuthError('Login ID must be between 2 and 64 characters.', 400, 'INVALID_LOGIN_ID');
    }
    if (params.password.length < 6 || params.password.length > 64) {
      throw new AuthError('Password must be between 6 and 64 characters.', 400, 'WEAK_SECRET');
    }
    const cleanedKillCode = params.killSwitchCode.trim();
    if (cleanedKillCode.length < 4 || cleanedKillCode.length > 32) {
      throw new AuthError(
        'Kill Switch authorization code must be between 4 and 32 characters.',
        400,
        'WEAK_CODE'
      );
    }

    let normalizedEmail = '';
    if (params.recoveryEmail && params.recoveryEmail.trim()) {
      normalizedEmail = params.recoveryEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        throw new AuthError('Please provide a valid recovery email address.', 400, 'INVALID_EMAIL');
      }
    }

    const now = new Date().toISOString();
    const created: PersistedAuthRecord = {
      version: 2,
      loginId,
      passwordHash: hashSecret(params.password, false),
      killSwitchCodeHash: hashSecret(cleanedKillCode, false),
      recoveryEmail: normalizedEmail,
      securityQuestions: [],
      passwordUpdatedAt: now,
      killSwitchCodeUpdatedAt: now,
    };

    this.record = created;
    this.persist(created);

    return this.issueSession(created.loginId);
  }

  public setMailSenderForTests(sender: MailSenderFn | null) {
    if (!isTestRuntime()) return;
    this.testMailSender = sender;
  }

  public resetForTests(seed?: TestAuthSeed | null) {
    this.sessions.clear();
    this.emailChallenges.clear();
    this.rateLimits.clear();
    this.otpDispatchHistory.clear();
    this.testMailSender = null;

    if (seed === null) {
      this.record = null;
      return;
    }

    if (seed) {
      const now = new Date().toISOString();
      this.record = {
        version: 2,
        loginId: seed.loginId.trim(),
        passwordHash: hashSecret(seed.password, false),
        killSwitchCodeHash: hashSecret(seed.killSwitchCode.trim(), false),
        recoveryEmail: (seed.recoveryEmail ?? '').trim().toLowerCase(),
        securityQuestions: (seed.securityQuestions ?? []).map((q, idx) => ({
          id: q.id ?? `q${idx + 1}`,
          question: q.question.trim(),
          answerHash: hashSecret(q.answer.trim(), true),
        })),
        passwordUpdatedAt: now,
        killSwitchCodeUpdatedAt: now,
      };
      return;
    }

    this.record = createRecordFromEnv();
  }

  private issueSession(loginId: string): AuthSessionInfo {
    const now = Date.now();
    // Prune expired sessions to prevent unbounded memory growth
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.expiresAt <= now) {
        this.sessions.delete(tok);
      }
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = now + SESSION_TTL_MS;
    this.sessions.set(token, {
      token,
      loginId,
      createdAt: now,
      expiresAt,
    });

    return {
      token,
      expiresAt: new Date(expiresAt).toISOString(),
      operator: this.getProfile(),
    };
  }

  private assertNotRateLimited(bucketKey: string) {
    const now = Date.now();
    const bucket = this.rateLimits.get(bucketKey);
    if (!bucket) return;
    if (bucket.lockedUntil > now) {
      const waitSec = Math.ceil((bucket.lockedUntil - now) / 1000);
      throw new AuthError(
        `Too many failed attempts. Try again in ${waitSec} seconds.`,
        429,
        'RATE_LIMITED'
      );
    }
  }

  private recordFailure(bucketKey: string) {
    const now = Date.now();
    const bucket = this.rateLimits.get(bucketKey) ?? { failures: [], lockedUntil: 0 };
    bucket.failures = bucket.failures.filter((ts) => now - ts < RATE_WINDOW_MS);
    bucket.failures.push(now);
    if (bucket.failures.length >= MAX_FAILURES_PER_WINDOW) {
      bucket.lockedUntil = now + LOCKOUT_MS;
      bucket.failures = [];
    }
    this.rateLimits.set(bucketKey, bucket);
  }

  private clearFailures(bucketKey: string) {
    this.rateLimits.delete(bucketKey);
  }

  private assertOtpDispatchAllowed(clientKey: string) {
    const now = Date.now();
    const recent = (this.otpDispatchHistory.get(clientKey) ?? []).filter(
      (ts) => now - ts < OTP_DISPATCH_WINDOW_MS
    );
    if (recent.length >= MAX_OTP_DISPATCHES_PER_WINDOW) {
      const oldest = recent[0];
      const waitSec = Math.max(1, Math.ceil((oldest + OTP_DISPATCH_WINDOW_MS - now) / 1000));
      this.otpDispatchHistory.set(clientKey, recent);
      throw new AuthError(
        `Too many verification code requests. Try again in ${waitSec} seconds.`,
        429,
        'RATE_LIMITED'
      );
    }
    this.otpDispatchHistory.set(clientKey, recent);
  }

  private recordOtpDispatch(clientKey: string) {
    const now = Date.now();
    const recent = (this.otpDispatchHistory.get(clientKey) ?? []).filter(
      (ts) => now - ts < OTP_DISPATCH_WINDOW_MS
    );
    recent.push(now);
    this.otpDispatchHistory.set(clientKey, recent);
  }

  public getProfile(): OperatorProfile {
    const rec = this.requireRecord();
    return {
      loginId: rec.loginId,
      role: 'AUTHORIZED_OPERATOR',
      maskedRecoveryEmail: maskEmailAddress(rec.recoveryEmail),
      recoveryEmail: rec.recoveryEmail,
      securityQuestions: rec.securityQuestions.map((q) => ({
        id: q.id,
        question: q.question,
      })),
      securityQuestionsConfigured: rec.securityQuestions.length > 0,
      questionBank: [...SECURITY_QUESTION_BANK],
      passwordUpdatedAt: rec.passwordUpdatedAt,
      killSwitchCodeUpdatedAt: rec.killSwitchCodeUpdatedAt,
    };
  }

  public getRecoveryOptions(): RecoveryOptionsResponse {
    const rec = this.record;
    return {
      maskedRecoveryEmail: rec ? maskEmailAddress(rec.recoveryEmail) : 'Not configured',
      emailRecoveryConfigured: Boolean(rec?.recoveryEmail),
      securityQuestions: rec
        ? rec.securityQuestions.map((q) => ({
            id: q.id,
            question: q.question,
          }))
        : [],
      securityQuestionsConfigured: Boolean(rec && rec.securityQuestions.length > 0),
      questionBank: [...SECURITY_QUESTION_BANK],
      smtpConfigured: isSmtpConfigured(),
    };
  }

  public login(loginId: string, password: string, clientKey = 'local'): AuthSessionInfo {
    const rec = this.requireRecord();
    const bucketKey = `login:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    const idMatches = timingSafeStringEquals(
      loginId.trim().toLowerCase(),
      rec.loginId.trim().toLowerCase()
    );
    const passwordMatches = verifySecret(password, rec.passwordHash, false);

    if (!idMatches || !passwordMatches) {
      this.recordFailure(bucketKey);
      throw new AuthError('Invalid operator Login ID or Password.', 401, 'INVALID_CREDENTIALS');
    }

    this.clearFailures(bucketKey);
    return this.issueSession(rec.loginId);
  }

  public authenticateToken(token: string | null | undefined): OperatorProfile | null {
    if (!token || !this.record) return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    if (Date.now() > session.expiresAt) {
      this.sessions.delete(token);
      return null;
    }
    return this.getProfile();
  }

  public logout(token: string) {
    this.sessions.delete(token);
  }

  public revokeOtherSessions(keepToken?: string) {
    for (const key of this.sessions.keys()) {
      if (key !== keepToken) {
        this.sessions.delete(key);
      }
    }
  }

  /**
   * Code-only authorization verification required for BOTH engaging Emergency Stop
   * and performing Authorized Human Reset.
   */
  public verifyKillSwitchCode(code: string, clientKey = 'local'): boolean {
    const rec = this.requireRecord();
    const bucketKey = `kill_auth:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    const valid = verifySecret(code.trim(), rec.killSwitchCodeHash, false);
    if (!valid) {
      this.recordFailure(bucketKey);
      return false;
    }
    this.clearFailures(bucketKey);
    return true;
  }

  public verifyKillSwitchResetCode(code: string, clientKey = 'local'): boolean {
    return this.verifyKillSwitchCode(code, clientKey);
  }

  public changePassword(
    previousPassword: string,
    newPassword: string,
    currentToken?: string,
    clientKey = 'local'
  ): OperatorProfile {
    const rec = this.requireRecord();
    const bucketKey = `change_pw:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    if (!verifySecret(previousPassword, rec.passwordHash, false)) {
      this.recordFailure(bucketKey);
      throw new AuthError(
        'Previous password is incorrect. Password was not changed.',
        403,
        'INVALID_PREVIOUS_PASSWORD'
      );
    }
    this.clearFailures(bucketKey);

    if (newPassword.length < 6 || newPassword.length > 64) {
      throw new AuthError('New password must be between 6 and 64 characters.', 400, 'WEAK_SECRET');
    }
    if (verifySecret(newPassword, rec.passwordHash, false)) {
      throw new AuthError(
        'New password must be different from the previous password.',
        400,
        'SAME_SECRET'
      );
    }

    rec.passwordHash = hashSecret(newPassword, false);
    rec.passwordUpdatedAt = new Date().toISOString();
    this.persist(rec);
    this.revokeOtherSessions(currentToken);
    return this.getProfile();
  }

  public changeKillSwitchCode(
    previousCode: string,
    newCode: string,
    clientKey = 'local'
  ): OperatorProfile {
    const rec = this.requireRecord();
    const bucketKey = `change_ks:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    if (!verifySecret(previousCode.trim(), rec.killSwitchCodeHash, false)) {
      this.recordFailure(bucketKey);
      throw new AuthError(
        'Previous Kill Switch authorization code is incorrect.',
        403,
        'INVALID_PREVIOUS_CODE'
      );
    }
    this.clearFailures(bucketKey);

    const cleaned = newCode.trim();
    if (cleaned.length < 4 || cleaned.length > 32) {
      throw new AuthError(
        'New Kill Switch authorization code must be between 4 and 32 characters.',
        400,
        'WEAK_CODE'
      );
    }
    if (verifySecret(cleaned, rec.killSwitchCodeHash, false)) {
      throw new AuthError(
        'New authorization code must be different from the previous code.',
        400,
        'SAME_CODE'
      );
    }

    rec.killSwitchCodeHash = hashSecret(cleaned, false);
    rec.killSwitchCodeUpdatedAt = new Date().toISOString();
    this.persist(rec);
    return this.getProfile();
  }

  public updateRecoverySettings(
    currentPassword: string,
    params: {
      recoveryEmail?: string;
      securityQuestions?: Array<{ id?: string; question: string; answer?: string }>;
    },
    clientKey = 'local'
  ): OperatorProfile {
    const rec = this.requireRecord();
    const bucketKey = `update_rec:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    if (!verifySecret(currentPassword, rec.passwordHash, false)) {
      this.recordFailure(bucketKey);
      throw new AuthError(
        'Current login password is required to update recovery settings.',
        403,
        'INVALID_CURRENT_PASSWORD'
      );
    }
    this.clearFailures(bucketKey);

    if (params.recoveryEmail !== undefined) {
      const normalized = params.recoveryEmail.trim().toLowerCase();
      if (normalized && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
        throw new AuthError('Please provide a valid recovery email address.', 400, 'INVALID_EMAIL');
      }
      rec.recoveryEmail = normalized;
    }

    if (params.securityQuestions) {
      if (params.securityQuestions.length < 1 || params.securityQuestions.length > 3) {
        throw new AuthError(
          'Please configure between 1 and 3 security questions.',
          400,
          'INVALID_QUESTION_COUNT'
        );
      }

      const seenQuestions = new Set<string>();
      const updatedQuestions: StoredSecurityQuestion[] = params.securityQuestions.map(
        (item, idx) => {
          const questionText = item.question.trim();
          if (questionText.length < 3) {
            throw new AuthError(
              `Security question ${idx + 1} must be at least 3 characters.`,
              400,
              'INVALID_QUESTION'
            );
          }
          const lowerQ = questionText.toLowerCase();
          if (seenQuestions.has(lowerQ)) {
            throw new AuthError(
              'Please choose distinct security questions.',
              400,
              'DUPLICATE_QUESTION'
            );
          }
          seenQuestions.add(lowerQ);

          const existing =
            (item.id ? rec.securityQuestions.find((q) => q.id === item.id) : undefined) ??
            rec.securityQuestions.find((q) => q.question.trim().toLowerCase() === lowerQ);

          const providedAnswer = item.answer?.trim() ?? '';
          if (!providedAnswer && !existing) {
            throw new AuthError(
              `Please enter an answer for security question ${idx + 1}.`,
              400,
              'MISSING_ANSWER'
            );
          }

          return {
            id: existing?.id ?? `q_${idx + 1}_${crypto.randomBytes(3).toString('hex')}`,
            question: questionText,
            answerHash: providedAnswer
              ? hashSecret(providedAnswer, true)
              : existing!.answerHash,
          };
        }
      );

      rec.securityQuestions = updatedQuestions;
    }

    this.persist(rec);
    return this.getProfile();
  }

  // --- RECOVERY METHOD 1: ASSOCIATED EMAIL VERIFICATION ---
  public async requestEmailRecovery(
    email: string,
    target: RecoveryTarget,
    clientKey = 'local'
  ): Promise<EmailRecoveryRequestResponse> {
    const rec = this.requireRecord();
    const bucketKey = `recovery_req:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    if (!rec.recoveryEmail) {
      throw new AuthError(
        'No recovery email is configured for this operator account. Use your Security Question or configure an email in Security Settings.',
        400,
        'EMAIL_RECOVERY_NOT_CONFIGURED'
      );
    }

    const normalized = email.trim().toLowerCase();
    const matches = timingSafeStringEquals(normalized, rec.recoveryEmail);
    if (!matches) {
      this.recordFailure(bucketKey);
      throw new AuthError(
        'Email address does not match the authorized recovery email on file.',
        403,
        'EMAIL_MISMATCH'
      );
    }

    this.clearFailures(bucketKey);
    this.assertOtpDispatchAllowed(clientKey);

    const smtp = resolveSmtpConfig();
    const useTestTransport = isTestRuntime() && this.testMailSender !== null;
    const smtpEnabled = (smtp.configured && !isTestRuntime()) || useTestTransport;
    const allowPreview =
      (isTestRuntime() && !useTestTransport) ||
      (!isProductionRuntime() && process.env.ALLOW_DEV_RECOVERY_PREVIEW === 'true');

    // SECURITY: Never leak raw OTPs in HTTP responses when SMTP is unset in production
    // or in normal runtime without explicit dev-preview opt-in!
    // Use HTTP 422 (never 502/503/504) so reverse proxies with error_page interception
    // pass the structured JSON error through to the browser intact.
    if (!smtpEnabled && !allowPreview) {
      throw new AuthError(
        'Email recovery requires SMTP_HOST, SMTP_USER, and SMTP_PASS to be configured on the server. Configure SMTP in Secrets or use Security Question recovery.',
        422,
        'SMTP_NOT_CONFIGURED'
      );
    }

    const now = Date.now();
    for (const [id, ch] of this.emailChallenges.entries()) {
      if (ch.expiresAt < now || ch.consumed) {
        this.emailChallenges.delete(id);
      }
    }

    const challengeId = `rec_${crypto.randomBytes(12).toString('hex')}`;
    const rawCode = String(crypto.randomInt(100000, 1000000));

    this.emailChallenges.set(challengeId, {
      challengeId,
      target,
      codeHash: hashSecret(rawCode, false),
      createdAt: now,
      expiresAt: now + EMAIL_CHALLENGE_TTL_MS,
      attempts: 0,
      consumed: false,
    });

    const maskedEmail = maskEmailAddress(rec.recoveryEmail);
    const subject =
      target === 'kill_switch'
        ? '[THE LAST OPERATOR] Kill Switch Authorization Code Recovery'
        : '[THE LAST OPERATOR] Operator Login ID & Password Recovery Code';
    const textBody = [
      'THE LAST OPERATOR — Command Authorization Recovery',
      '',
      `Target: ${target === 'kill_switch' ? 'Kill Switch Authorization Code' : 'Operator Login ID & Password'}`,
      `One-Time 6-Digit Verification Code: ${rawCode}`,
      '',
      'This code expires in 10 minutes and can only be used once.',
      'If you did not request this code, ignore this message and review your Command Center audit log.',
    ].join('\n');

    if (smtpEnabled) {
      let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;
      try {
        let info: MailDeliveryResult;
        if (useTestTransport && this.testMailSender) {
          info = await this.testMailSender({
            from: smtp.from,
            to: rec.recoveryEmail,
            subject,
            text: textBody,
          });
        } else {
          transporter = nodemailer.createTransport({
            host: smtp.host,
            port: smtp.port,
            secure: smtp.secure,
            requireTLS: smtp.requireTLS,
            connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
            greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
            socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
            auth: {
              user: smtp.user,
              pass: smtp.pass,
            },
          });
          info = await transporter.sendMail({
            from: smtp.from,
            to: rec.recoveryEmail,
            subject,
            text: textBody,
          });
        }

        const acceptedCount = Array.isArray(info?.accepted) ? info.accepted.length : 0;
        if (acceptedCount === 0) {
          this.emailChallenges.delete(challengeId);
          throw new AuthError(
            'The mail provider did not accept the recovery email recipient. Verify the recovery address and SMTP sender settings, or use Security Question recovery.',
            424,
            'SMTP_DELIVERY_REJECTED'
          );
        }

        this.recordOtpDispatch(clientKey);
        return {
          challengeId,
          target,
          maskedEmail,
          expiresInSeconds: Math.floor(EMAIL_CHALLENGE_TTL_MS / 1000),
          deliveryMode: 'smtp',
          message: `Verification code sent via SMTP to ${maskedEmail}.`,
        };
      } catch (err) {
        // Never leak the verification code or SMTP credentials if delivery fails!
        // Use HTTP 424 Failed Dependency (never 502/503/504) so reverse proxies with
        // proxy_intercept_errors never overwrite our structured JSON error with an HTML page.
        this.emailChallenges.delete(challengeId);
        if (err instanceof AuthError) {
          throw err;
        }
        const smtpErr = err as { code?: string; responseCode?: number; command?: string };
        console.info('[AuthService] SMTP delivery rejected by upstream server', {
          code: smtpErr?.code ?? 'UNKNOWN',
          responseCode: smtpErr?.responseCode ?? null,
          command: smtpErr?.command ?? null,
        });
        const code = String(smtpErr?.code ?? '').toUpperCase();
        if (code === 'ETIMEDOUT' || code === 'ESOCKET') {
          throw new AuthError(
            'SMTP server connection timed out before accepting the recovery email. Verify SMTP host/port settings or use Security Question recovery.',
            424,
            'SMTP_TIMEOUT'
          );
        }
        if (code === 'EAUTH' || smtpErr?.responseCode === 535) {
          throw new AuthError(
            'SMTP login was rejected by the mail server (535). For Gmail, set SMTP_USER to your full Gmail address and SMTP_PASS to a 16-character Google App Password (not your regular account password), or use Security Question recovery.',
            424,
            'SMTP_AUTH_FAILED'
          );
        }
        if (code === 'ECONNECTION' || code === 'ECONNREFUSED' || code === 'ENOTFOUND' || code === 'EDNS') {
          throw new AuthError(
            'Unable to reach the configured SMTP server. Check SMTP_HOST and SMTP_PORT or use Security Question recovery.',
            424,
            'SMTP_UNREACHABLE'
          );
        }
        throw new AuthError(
          'Unable to send recovery email via configured SMTP server. Check SMTP credentials and try again, or use Security Question recovery.',
          424,
          'SMTP_DELIVERY_FAILED'
        );
      } finally {
        transporter?.close();
      }
    }

    // Explicit test / dev-opt-in preview path only
    this.recordOtpDispatch(clientKey);
    return {
      challengeId,
      target,
      maskedEmail,
      expiresInSeconds: Math.floor(EMAIL_CHALLENGE_TTL_MS / 1000),
      deliveryMode: 'testing_preview',
      message: `Local testing preview code generated for ${maskedEmail}.`,
      testingInboxPreview: {
        to: maskedEmail,
        subject,
        verificationCode: rawCode,
        note: 'Visible only in automated tests or when ALLOW_DEV_RECOVERY_PREVIEW=true outside production.',
      },
    };
  }

  public verifyEmailRecovery(
    params: {
      challengeId: string;
      code: string;
      target: RecoveryTarget;
      newSecret?: string;
      newLoginId?: string;
    },
    clientKey = 'local'
  ): RecoveryCompletionResponse {
    this.requireRecord();
    const bucketKey = `recovery_verify:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    const challenge = this.emailChallenges.get(params.challengeId);
    if (!challenge || challenge.consumed || challenge.target !== params.target) {
      this.recordFailure(bucketKey);
      throw new AuthError(
        'Recovery challenge is invalid or has already been used. Request a new code.',
        400,
        'INVALID_CHALLENGE'
      );
    }

    if (Date.now() > challenge.expiresAt) {
      this.emailChallenges.delete(params.challengeId);
      throw new AuthError(
        'Verification code expired. Please request a new verification code.',
        400,
        'CHALLENGE_EXPIRED'
      );
    }

    challenge.attempts += 1;
    if (challenge.attempts > MAX_CHALLENGE_ATTEMPTS) {
      challenge.consumed = true;
      this.recordFailure(bucketKey);
      throw new AuthError(
        'Maximum verification attempts exceeded for this code. Request a new code.',
        429,
        'CHALLENGE_LOCKED'
      );
    }

    if (!verifySecret(params.code.trim(), challenge.codeHash, false)) {
      this.recordFailure(bucketKey);
      throw new AuthError('Invalid 6-digit verification code.', 403, 'INVALID_OTP');
    }

    challenge.consumed = true;
    this.clearFailures(bucketKey);

    return this.applyRecoveryUpdate(params.target, params.newSecret, params.newLoginId);
  }

  // --- RECOVERY METHOD 2: SINGLE CHOSEN SECURITY QUESTION ---
  public verifySecurityQuestionRecovery(
    params: {
      questionId: string;
      answer: string;
      target: RecoveryTarget;
      newSecret?: string;
      newLoginId?: string;
    },
    clientKey = 'local'
  ): RecoveryCompletionResponse {
    const rec = this.requireRecord();
    const bucketKey = `recovery_questions:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    if (rec.securityQuestions.length === 0) {
      throw new AuthError(
        'No personal security questions have been set up yet. Use Recovery Email or configure security questions in Security Settings.',
        400,
        'SECURITY_QUESTIONS_NOT_CONFIGURED'
      );
    }

    const storedQ = rec.securityQuestions.find((q) => q.id === params.questionId);
    if (!storedQ) {
      this.recordFailure(bucketKey);
      throw new AuthError('Selected security question is invalid.', 400, 'INVALID_QUESTION');
    }

    if (!verifySecret(params.answer, storedQ.answerHash, true)) {
      this.recordFailure(bucketKey);
      throw new AuthError(
        'Security question answer did not match.',
        403,
        'SECURITY_ANSWER_MISMATCH'
      );
    }

    this.clearFailures(bucketKey);
    return this.applyRecoveryUpdate(params.target, params.newSecret, params.newLoginId);
  }

  private applyRecoveryUpdate(
    target: RecoveryTarget,
    newSecret?: string,
    newLoginId?: string
  ): RecoveryCompletionResponse {
    const rec = this.requireRecord();
    const now = new Date().toISOString();

    if (target === 'login') {
      let credentialMutated = false;
      if (newLoginId && newLoginId.trim().length >= 2) {
        rec.loginId = newLoginId.trim();
        credentialMutated = true;
      }
      if (newSecret && newSecret.length > 0) {
        if (newSecret.length < 6 || newSecret.length > 64) {
          throw new AuthError('New password must be 6-64 characters.', 400, 'WEAK_SECRET');
        }
        rec.passwordHash = hashSecret(newSecret, false);
        rec.passwordUpdatedAt = now;
        credentialMutated = true;
      }
      if (credentialMutated) {
        this.sessions.clear();
      }
      for (const [id, ch] of this.emailChallenges.entries()) {
        if (ch.target === 'login') {
          this.emailChallenges.delete(id);
        }
      }
      this.persist(rec);
      return {
        success: true,
        target: 'login',
        recoveredLoginId: rec.loginId,
        message: newSecret
          ? `Identity verified. Login ID is "${rec.loginId}" and your login password has been updated.`
          : `Identity verified. Your authorized Login ID is "${rec.loginId}".`,
      };
    }

    const cleanedCode = (newSecret ?? '').trim();
    if (cleanedCode.length < 4 || cleanedCode.length > 32) {
      throw new AuthError(
        'A new Kill Switch Authorization Code (4-32 characters) is required.',
        400,
        'WEAK_CODE'
      );
    }
    rec.killSwitchCodeHash = hashSecret(cleanedCode, false);
    rec.killSwitchCodeUpdatedAt = now;
    for (const [id, ch] of this.emailChallenges.entries()) {
      if (ch.target === 'kill_switch') {
        this.emailChallenges.delete(id);
      }
    }
    this.persist(rec);

    return {
      success: true,
      target: 'kill_switch',
      recoveredLoginId: rec.loginId,
      message:
        'Identity verified. Your Kill Switch Authorization Code has been reset and is ready for use.',
    };
  }
}

export const operatorAuthService = new OperatorAuthService();
