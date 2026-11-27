import crypto from 'crypto';
import fs from 'fs';
import nodemailer from 'nodemailer';
import path from 'path';
import type {
  AuthSessionInfo,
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
        answerHash: hashSecret(aTrimSafe(a), true),
      });
    }
  }
  const fingerprint =
    rawMaterial.length > 0
      ? crypto.createHash('sha256').update(rawMaterial.join('|')).digest('hex')
      : '';
  return { questions, fingerprint };
}

function aTrimSafe(value: string): string {
  return value.trim();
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

  // Only pre-seed security questions if explicitly provided via environment variables;
  // otherwise the authorized operator chooses their own questions from SECURITY_QUESTION_BANK
  // (or writes custom questions) inside Security -> Recovery & Questions.
  const { questions: securityQuestions, fingerprint: envSecQuestionsFingerprint } =
    readEnvSecurityQuestions();

  return {
    version: 2,
    loginId,
    passwordHash: hashSecret(password, false),
    killSwitchCodeHash: hashSecret(killSwitchCode, false),
    recoveryEmail,
    securityQuestions,
    passwordUpdatedAt: now,
    killSwitchCodeUpdatedAt: now,
    ...(envSecQuestionsFingerprint ? { envSecQuestionsFingerprint } : {}),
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
        // Fall through to clean initialization if store is legacy v1 or unreadable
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
      securityQuestionsConfigured: this.record.securityQuestions.length > 0,
      questionBank: [...SECURITY_QUESTION_BANK],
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
      securityQuestionsConfigured: this.record.securityQuestions.length > 0,
      questionBank: [...SECURITY_QUESTION_BANK],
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

  /**
   * Code-only authorization verification required for BOTH engaging Emergency Stop
   * and performing Authorized Human Reset.
   */
  public verifyKillSwitchCode(code: string, clientKey = 'local'): boolean {
    const bucketKey = `kill_auth:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    const valid = verifySecret(code.trim(), this.record.killSwitchCodeHash, false);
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
      securityQuestions?: Array<{ id?: string; question: string; answer?: string }>;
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
            (item.id ? this.record.securityQuestions.find((q) => q.id === item.id) : undefined) ??
            this.record.securityQuestions.find(
              (q) => q.question.trim().toLowerCase() === lowerQ
            );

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

      this.record.securityQuestions = updatedQuestions;
    }

    this.persist(this.record);
    return this.getProfile();
  }

  // --- RECOVERY METHOD 1: ASSOCIATED EMAIL VERIFICATION ---
  public async requestEmailRecovery(
    email: string,
    target: RecoveryTarget,
    clientKey = 'local'
  ): Promise<EmailRecoveryRequestResponse> {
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

    const smtpHost = process.env.SMTP_HOST?.trim();
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    const smtpPort = Number(process.env.SMTP_PORT || 587);
    const smtpFrom = process.env.SMTP_FROM?.trim() || smtpUser || 'no-reply@the-last-operator.local';
    const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass) && !isTestRuntime();

    const subject =
      target === 'kill_switch'
        ? '[THE LAST OPERATOR] Kill Switch Authorization Code Recovery'
        : '[THE LAST OPERATOR] Operator Login ID & Password Recovery Code';

    if (smtpConfigured && smtpHost && smtpUser && smtpPass) {
      try {
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: {
            user: smtpUser,
            pass: smtpPass,
          },
        });
        await transporter.sendMail({
          from: smtpFrom,
          to: this.record.recoveryEmail,
          subject,
          text: [
            'THE LAST OPERATOR — Command Authorization Recovery',
            '',
            `Target: ${target === 'kill_switch' ? 'Kill Switch Authorization Code' : 'Operator Login ID & Password'}`,
            `One-Time 6-Digit Verification Code: ${rawCode}`,
            '',
            'This code expires in 10 minutes and can only be used once.',
            'If you did not request this code, ignore this message and review your Command Center audit log.',
          ].join('\n'),
        });

        return {
          challengeId,
          target,
          maskedEmail: maskEmailAddress(this.record.recoveryEmail),
          expiresInSeconds: Math.floor(EMAIL_CHALLENGE_TTL_MS / 1000),
          deliveryMode: 'smtp',
          message: `Verification code sent via SMTP to ${maskEmailAddress(this.record.recoveryEmail)}.`,
        };
      } catch (err) {
        const detail = err instanceof Error ? err.message : 'SMTP dispatch error';
        return {
          challengeId,
          target,
          maskedEmail: maskEmailAddress(this.record.recoveryEmail),
          expiresInSeconds: Math.floor(EMAIL_CHALLENGE_TTL_MS / 1000),
          deliveryMode: 'testing_preview',
          message: `SMTP delivery failed (${detail}). Showing testing fallback code for ${this.record.recoveryEmail}.`,
          testingInboxPreview: {
            to: this.record.recoveryEmail,
            subject,
            verificationCode: rawCode,
            note: 'Verify SMTP_HOST, SMTP_PORT, SMTP_USER, and SMTP_PASS (e.g. Gmail App Password) in Secrets for live email delivery.',
          },
        };
      }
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
        note: 'SMTP is not configured yet; this one-time code is shown here for testing verification.',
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
    const bucketKey = `recovery_questions:${clientKey}`;
    this.assertNotRateLimited(bucketKey);

    if (this.record.securityQuestions.length === 0) {
      throw new AuthError(
        'No personal security questions have been set up yet. Use Recovery Email or configure security questions in Security Settings.',
        400,
        'SECURITY_QUESTIONS_NOT_CONFIGURED'
      );
    }

    const storedQ = this.record.securityQuestions.find((q) => q.id === params.questionId);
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
      message: 'Identity verified. Kill Switch authorization code has been updated.',
    };
  }
}

export const operatorAuthService = new OperatorAuthService();
