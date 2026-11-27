import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  AuthSessionInfo,
  EmailRecoveryRequestResponse,
  OperatorProfile,
  RecoveryCompletionResponse,
  RecoveryOptionsResponse,
  RecoveryTarget,
  SecurityQuestionPrompt,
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

const SESSION_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours
const EMAIL_CHALLENGE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CHALLENGE_ATTEMPTS = 5;
const RATE_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_FAILURES_PER_WINDOW = 8;
const LOCKOUT_MS = 2 * 60 * 1000; // 2 minutes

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
    // Still run timingSafeEqual on equal-length buffer to keep timing uniform
    crypto.timingSafeEqual(aBuf, aBuf);
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function maskEmailAddress(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 1) return '***@***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  const suffix = local.length > 4 ? local.slice(-2) : '';
  return `${prefix}***${suffix}@${domain}`;
}

function isTestRuntime(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
}

function getAuthStorePath(): string {
  const baseDir = path.resolve(process.cwd(), '.data');
  const target = path.resolve(baseDir, 'operator-auth.json');
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error('Auth store path escaped base directory');
  }
  return target;
}

function createInitialRecord(): PersistedAuthRecord {
  const now = new Date().toISOString();
  const loginId = (process.env.OPERATOR_LOGIN_ID || 'alias').trim();
  const password = process.env.OPERATOR_PASSWORD || '1234';
  const killSwitchCode = process.env.OPERATOR_KILL_SWITCH_CODE || '1234';
  const recoveryEmail = (
    process.env.OPERATOR_RECOVERY_EMAIL || 'harrypotterweasley41@gmail.com'
  )
    .trim()
    .toLowerCase();

  const q1 =
    process.env.OPERATOR_SEC_Q1?.trim() ||
    'What is the codename of the primary crisis response city?';
  const a1 = process.env.OPERATOR_SEC_A1?.trim() || 'vesper';

  const q2 =
    process.env.OPERATOR_SEC_Q2?.trim() ||
    'What is the designation of the primary emergency rescue unit?';
  const a2 = process.env.OPERATOR_SEC_A2?.trim() || 'rescue alpha';

  const q3 =
    process.env.OPERATOR_SEC_Q3?.trim() ||
    'What is the primary hospital district name in Vesper?';
  const a3 = process.env.OPERATOR_SEC_A3?.trim() || 'central';

  return {
    version: 1,
    loginId,
    passwordHash: hashSecret(password, false),
    killSwitchCodeHash: hashSecret(killSwitchCode, false),
    recoveryEmail,
    securityQuestions: [
      { id: 'q1', question: q1, answerHash: hashSecret(a1, true) },
      { id: 'q2', question: q2, answerHash: hashSecret(a2, true) },
      { id: 'q3', question: q3, answerHash: hashSecret(a3, true) },
    ],
    passwordUpdatedAt: now,
    killSwitchCodeUpdatedAt: now,
  };
}

export class OperatorAuthService {
  private record: PersistedAuthRecord;
  private sessions = new Map<string, SessionRecord>();
  private emailChallenges = new Map<string, EmailChallenge>();
  private rateLimits = new Map<string, RateLimitBucket>();

  constructor() {
    this.record = this.loadOrInitialize();
  }

  private loadOrInitialize(): PersistedAuthRecord {
    if (!isTestRuntime()) {
      try {
        const storePath = getAuthStorePath();
        if (fs.existsSync(storePath)) {
          const raw = fs.readFileSync(storePath, 'utf8');
          const parsed = JSON.parse(raw) as PersistedAuthRecord;
          if (
            parsed &&
            parsed.version === 1 &&
            typeof parsed.loginId === 'string' &&
            parsed.passwordHash?.hash &&
            parsed.killSwitchCodeHash?.hash &&
            typeof parsed.recoveryEmail === 'string' &&
            Array.isArray(parsed.securityQuestions) &&
            parsed.securityQuestions.length === 3
          ) {
            // Explicit environment secrets override persisted fallback defaults when provided
            if (process.env.OPERATOR_LOGIN_ID?.trim()) {
              parsed.loginId = process.env.OPERATOR_LOGIN_ID.trim();
            }
            if (process.env.OPERATOR_PASSWORD) {
              parsed.passwordHash = hashSecret(process.env.OPERATOR_PASSWORD, false);
            }
            if (process.env.OPERATOR_KILL_SWITCH_CODE) {
              parsed.killSwitchCodeHash = hashSecret(
                process.env.OPERATOR_KILL_SWITCH_CODE,
                false
              );
            }
            if (process.env.OPERATOR_RECOVERY_EMAIL?.trim()) {
              parsed.recoveryEmail = process.env.OPERATOR_RECOVERY_EMAIL.trim().toLowerCase();
            }
            return parsed;
          }
        }
      } catch {
        // Fall through to clean initialization if store cannot be read
      }
    }

    const initial = createInitialRecord();
    this.persist(initial);
    return initial;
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

  public resetForTests() {
    this.sessions.clear();
    this.emailChallenges.clear();
    this.rateLimits.clear();
    this.record = createInitialRecord();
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

  public getProfile(): OperatorProfile {
    return {
      loginId: this.record.loginId,
      role: 'AUTHORIZED_OPERATOR',
      maskedRecoveryEmail: maskEmailAddress(this.record.recoveryEmail),
      recoveryEmail: this.record.recoveryEmail,
      securityQuestions: this.record.securityQuestions.map((q) => ({
        id: q.id,
        question: q.question,
      })),
      passwordUpdatedAt: this.record.passwordUpdatedAt,
      killSwitchCodeUpdatedAt: this.record.killSwitchCodeUpdatedAt,
    };
  }

  public getRecoveryOptions(): RecoveryOptionsResponse {
    return {
      maskedRecoveryEmail: maskEmailAddress(this.record.recoveryEmail),
      securityQuestions: this.record.securityQuestions.map((q) => ({
        id: q.id,
        question: q.question,
      })),
      smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER),
    };
  }

  public login(loginId: string, password: string, clientKey = 'local'): AuthSessionInfo {
    const bucketKey = `login:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    const idMatches = timingSafeStringEquals(
      loginId.trim().toLowerCase(),
      this.record.loginId.trim().toLowerCase()
    );
    const passwordMatches = verifySecret(password, this.record.passwordHash, false);

    if (!idMatches || !passwordMatches) {
      this.recordFailure(bucketKey);
      throw new AuthError('Invalid operator Login ID or Password.', 401, 'INVALID_CREDENTIALS');
    }

    this.clearFailures(bucketKey);

    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;
    this.sessions.set(token, {
      token,
      loginId: this.record.loginId,
      createdAt: now,
      expiresAt,
    });

    return {
      token,
      expiresAt: new Date(expiresAt).toISOString(),
      operator: this.getProfile(),
    };
  }

  public authenticateToken(token: string | null | undefined): OperatorProfile | null {
    if (!token) return null;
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

  public verifyKillSwitchResetCode(code: string, clientKey = 'local'): boolean {
    const bucketKey = `kill_reset:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    const valid = verifySecret(code.trim(), this.record.killSwitchCodeHash, false);
    if (!valid) {
      this.recordFailure(bucketKey);
      return false;
    }
    this.clearFailures(bucketKey);
    return true;
  }

  public changePassword(
    previousPassword: string,
    newPassword: string,
    currentToken?: string
  ): OperatorProfile {
    if (!verifySecret(previousPassword, this.record.passwordHash, false)) {
      throw new AuthError(
        'Previous password is incorrect. Password was not changed.',
        403,
        'INVALID_PREVIOUS_PASSWORD'
      );
    }
    if (newPassword.length < 4 || newPassword.length > 64) {
      throw new AuthError('New password must be between 4 and 64 characters.', 400, 'WEAK_SECRET');
    }
    if (verifySecret(newPassword, this.record.passwordHash, false)) {
      throw new AuthError(
        'New password must be different from the previous password.',
        400,
        'SAME_SECRET'
      );
    }

    this.record.passwordHash = hashSecret(newPassword, false);
    this.record.passwordUpdatedAt = new Date().toISOString();
    this.persist(this.record);
    this.revokeOtherSessions(currentToken);
    return this.getProfile();
  }

  public changeKillSwitchCode(previousCode: string, newCode: string): OperatorProfile {
    if (!verifySecret(previousCode.trim(), this.record.killSwitchCodeHash, false)) {
      throw new AuthError(
        'Previous Kill Switch authorization code is incorrect.',
        403,
        'INVALID_PREVIOUS_CODE'
      );
    }
    const cleaned = newCode.trim();
    if (cleaned.length < 4 || cleaned.length > 32) {
      throw new AuthError(
        'New Kill Switch authorization code must be between 4 and 32 characters.',
        400,
        'WEAK_CODE'
      );
    }
    if (verifySecret(cleaned, this.record.killSwitchCodeHash, false)) {
      throw new AuthError(
        'New authorization code must be different from the previous code.',
        400,
        'SAME_CODE'
      );
    }

    this.record.killSwitchCodeHash = hashSecret(cleaned, false);
    this.record.killSwitchCodeUpdatedAt = new Date().toISOString();
    this.persist(this.record);
    return this.getProfile();
  }

  public updateRecoverySettings(
    currentPassword: string,
    params: {
      recoveryEmail?: string;
      securityQuestions?: Array<{ id: string; question: string; answer?: string }>;
    }
  ): OperatorProfile {
    if (!verifySecret(currentPassword, this.record.passwordHash, false)) {
      throw new AuthError(
        'Current login password is required to update recovery settings.',
        403,
        'INVALID_CURRENT_PASSWORD'
      );
    }

    if (params.recoveryEmail) {
      const normalized = params.recoveryEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
        throw new AuthError('Please provide a valid recovery email address.', 400, 'INVALID_EMAIL');
      }
      this.record.recoveryEmail = normalized;
    }

    if (params.securityQuestions && params.securityQuestions.length === 3) {
      const updatedQuestions: StoredSecurityQuestion[] = params.securityQuestions.map(
        (item, idx) => {
          const existing = this.record.securityQuestions[idx];
          const questionText = item.question.trim();
          if (questionText.length < 8) {
            throw new AuthError(
              `Security question ${idx + 1} must be at least 8 characters.`,
              400,
              'INVALID_QUESTION'
            );
          }
          const answerHash =
            item.answer && item.answer.trim().length > 0
              ? hashSecret(item.answer.trim(), true)
              : existing.answerHash;
          return {
            id: existing.id,
            question: questionText,
            answerHash,
          };
        }
      );
      this.record.securityQuestions = updatedQuestions;
    }

    this.persist(this.record);
    return this.getProfile();
  }

  // --- RECOVERY METHOD 1: ASSOCIATED EMAIL VERIFICATION ---
  public requestEmailRecovery(
    email: string,
    target: RecoveryTarget,
    clientKey = 'local'
  ): EmailRecoveryRequestResponse {
    const bucketKey = `recovery_req:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    const normalized = email.trim().toLowerCase();
    const matches = timingSafeStringEquals(normalized, this.record.recoveryEmail);
    if (!matches) {
      this.recordFailure(bucketKey);
      throw new AuthError(
        'Email address does not match the authorized recovery email on file.',
        403,
        'EMAIL_MISMATCH'
      );
    }

    this.clearFailures(bucketKey);

    // Prune expired challenges
    const now = Date.now();
    for (const [id, ch] of this.emailChallenges.entries()) {
      if (ch.expiresAt < now || ch.consumed) {
        this.emailChallenges.delete(id);
      }
    }

    const challengeId = `rec_${crypto.randomBytes(12).toString('hex')}`;
    const rawCode = String(crypto.randomInt(100000, 999999));

    this.emailChallenges.set(challengeId, {
      challengeId,
      target,
      codeHash: hashSecret(rawCode, false),
      createdAt: now,
      expiresAt: now + EMAIL_CHALLENGE_TTL_MS,
      attempts: 0,
      consumed: false,
    });

    const smtpConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER);
    const subject =
      target === 'kill_switch'
        ? '[THE LAST OPERATOR] Kill Switch Reset Authorization Recovery Code'
        : '[THE LAST OPERATOR] Operator Login ID & Password Recovery Code';

    if (smtpConfigured) {
      return {
        challengeId,
        target,
        maskedEmail: maskEmailAddress(this.record.recoveryEmail),
        expiresInSeconds: Math.floor(EMAIL_CHALLENGE_TTL_MS / 1000),
        deliveryMode: 'smtp',
        message: `Verification code dispatched to ${maskEmailAddress(this.record.recoveryEmail)}.`,
      };
    }

    return {
      challengeId,
      target,
      maskedEmail: maskEmailAddress(this.record.recoveryEmail),
      expiresInSeconds: Math.floor(EMAIL_CHALLENGE_TTL_MS / 1000),
      deliveryMode: 'testing_preview',
      message: `Testing mode dispatch generated for ${this.record.recoveryEmail}. Enter the 6-digit verification code below to complete recovery.`,
      testingInboxPreview: {
        to: this.record.recoveryEmail,
        subject,
        verificationCode: rawCode,
        note: 'SMTP_HOST is not configured in this preview sandbox; this one-time code is shown here for testing verification.',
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

  // --- RECOVERY METHOD 2: SECURITY QUESTIONS CHALLENGE ---
  public verifySecurityQuestionsRecovery(
    params: {
      answers: Array<{ id: string; answer: string }>;
      target: RecoveryTarget;
      newSecret?: string;
      newLoginId?: string;
    },
    clientKey = 'local'
  ): RecoveryCompletionResponse {
    const bucketKey = `recovery_questions:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    if (!Array.isArray(params.answers) || params.answers.length !== this.record.securityQuestions.length) {
      this.recordFailure(bucketKey);
      throw new AuthError('All 3 security questions must be answered.', 400, 'INCOMPLETE_ANSWERS');
    }

    let allMatched = true;
    for (const storedQ of this.record.securityQuestions) {
      const provided = params.answers.find((a) => a.id === storedQ.id);
      if (!provided || !verifySecret(provided.answer, storedQ.answerHash, true)) {
        allMatched = false;
      }
    }

    if (!allMatched) {
      this.recordFailure(bucketKey);
      throw new AuthError(
        'One or more security question answers did not match.',
        403,
        'SECURITY_ANSWERS_MISMATCH'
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
    const now = new Date().toISOString();

    if (target === 'login') {
      if (newLoginId && newLoginId.trim().length >= 2) {
        this.record.loginId = newLoginId.trim();
      }
      if (newSecret && newSecret.length > 0) {
        if (newSecret.length < 4 || newSecret.length > 64) {
          throw new AuthError('New password must be 4-64 characters.', 400, 'WEAK_SECRET');
        }
        this.record.passwordHash = hashSecret(newSecret, false);
        this.record.passwordUpdatedAt = now;
        this.sessions.clear();
      }
      this.persist(this.record);
      return {
        success: true,
        target: 'login',
        recoveredLoginId: this.record.loginId,
        message: newSecret
          ? `Identity verified. Login ID is "${this.record.loginId}" and your login password has been updated.`
          : `Identity verified. Your authorized Login ID is "${this.record.loginId}".`,
      };
    }

    // target === 'kill_switch'
    const cleanedCode = (newSecret ?? '').trim();
    if (cleanedCode.length < 4 || cleanedCode.length > 32) {
      throw new AuthError(
        'New Kill Switch authorization code must be 4-32 characters.',
        400,
        'WEAK_CODE'
      );
    }
    this.record.killSwitchCodeHash = hashSecret(cleanedCode, false);
    this.record.killSwitchCodeUpdatedAt = now;
    this.persist(this.record);
    return {
      success: true,
      target: 'kill_switch',
      recoveredLoginId: this.record.loginId,
      message: 'Identity verified. Kill Switch Reset Authorization Code has been updated.',
    };
  }
}

export const operatorAuthService = new OperatorAuthService();
