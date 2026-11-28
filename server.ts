import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { isAIConfigured } from './src/backend/agent/aiAdvisor';
import { AuthError, operatorAuthService } from './src/backend/auth/authService';
import { missionController } from './src/backend/controller';
import type { OperatorProfile } from './src/shared/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface AuthenticatedRequest extends Request {
  operator?: OperatorProfile;
  authToken?: string;
}

function getClientKey(req: Request): string {
  const ip = req.ip || req.socket?.remoteAddress || 'local';
  return String(ip);
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const operator = operatorAuthService.authenticateToken(token);
  if (!operator || !token) {
    res.status(401).json({
      error: 'Operator authorization required. Please sign in.',
      code: 'UNAUTHORIZED',
    });
    return;
  }
  req.operator = operator;
  req.authToken = token;
  next();
}

function handleAuthError(res: Response, err: unknown) {
  if (err instanceof AuthError) {
    res.status(err.statusCode).json({ error: err.message, code: err.code });
    return;
  }
  res.status(500).json({ error: 'Authorization operation failed.' });
}

export function createCommandApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '100kb' }));
  app.use('/api/auth', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // --- PUBLIC HEALTH ENDPOINT ---
  app.get('/health', (_req, res) => {
    res.json({
      status: 'healthy',
      simulation: 'available',
      agent: 'available',
      auth: 'enforced',
    });
  });

  // --- PUBLIC AUTH STATUS & ONE-TIME FIRST-RUN OPERATOR SETUP ---
  app.get('/api/auth/status', (_req, res) => {
    res.json(operatorAuthService.getAuthStatus());
  });

  const initialSetupSchema = z.object({
    loginId: z.string().trim().min(2).max(64),
    password: z.string().min(6).max(64),
    killSwitchCode: z.string().trim().min(4).max(32),
    recoveryEmail: z.string().trim().email().max(120).optional().or(z.literal('')),
  });

  app.post('/api/auth/setup', (req, res) => {
    const parsed = initialSetupSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Provide a Login ID (2-64 chars), Password (6-64 chars), and Kill Switch Code (4-32 chars).',
      });
      return;
    }
    try {
      const session = operatorAuthService.claimInitialSetup({
        loginId: parsed.data.loginId,
        password: parsed.data.password,
        killSwitchCode: parsed.data.killSwitchCode,
        recoveryEmail: parsed.data.recoveryEmail || undefined,
      });
      missionController.recordSecurityEvent({
        eventType: 'OPERATOR_SETUP_CLAIMED',
        observation: `Initial operator "${session.operator.loginId}" claimed Command Center credentials.`,
        decision: 'Persist salted scrypt hashes and permanently lock first-run setup route',
        action: 'operator_initial_setup',
        target: session.operator.loginId,
        actor: session.operator.loginId,
        result: 'success',
        verification: 'First-run credentials hashed and setup locked',
      });
      res.status(201).json(session);
    } catch (err) {
      handleAuthError(res, err);
    }
  });

  // --- PUBLIC AUTHENTICATION & LOGIN RECOVERY ENDPOINTS ---
  const loginSchema = z.object({
    loginId: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(64),
  });

  app.post('/api/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Login ID and password are required.' });
      return;
    }
    try {
      const session = operatorAuthService.login(
        parsed.data.loginId,
        parsed.data.password,
        getClientKey(req)
      );
      missionController.recordSecurityEvent({
        eventType: 'OPERATOR_LOGIN',
        observation: `Operator "${session.operator.loginId}" authenticated to Command Center.`,
        decision: 'Issue server-verified Bearer session token',
        action: 'operator_login',
        target: session.operator.loginId,
        actor: session.operator.loginId,
        result: 'success',
        verification: 'Credentials verified against salted scrypt hash',
      });
      res.json(session);
    } catch (err) {
      missionController.recordSecurityEvent({
        eventType: 'OPERATOR_LOGIN_DENIED',
        observation: `Rejected sign-in attempt for identifier "${parsed.data.loginId}".`,
        decision: 'Deny access and increment rate-limit window',
        action: 'operator_login',
        target: parsed.data.loginId,
        actor: 'UNAUTHENTICATED',
        result: 'rejected',
        verification: 'Invalid credentials or rate limit active',
      });
      handleAuthError(res, err);
    }
  });

  app.get('/api/auth/recovery/options', (_req, res) => {
    res.json(operatorAuthService.getRecoveryOptions());
  });

  const recoveryTargetEnum = z.enum(['login', 'kill_switch']);

  const emailRecoveryRequestSchema = z.object({
    email: z.string().trim().email().max(120),
    target: recoveryTargetEnum,
  });

  function assertKillSwitchRecoveryAuthorized(
    req: Request,
    res: Response,
    target: 'login' | 'kill_switch'
  ): boolean {
    if (target !== 'kill_switch') return true;
    const token = extractBearerToken(req);
    const operator = operatorAuthService.authenticateToken(token);
    if (!operator) {
      res.status(401).json({
        error: 'Operator sign-in is required before recovering the Kill Switch authorization code.',
        code: 'UNAUTHORIZED',
      });
      return false;
    }
    return true;
  }

  app.post('/api/auth/recovery/email/request', async (req, res) => {
    const parsed = emailRecoveryRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid recovery email and target are required.' });
      return;
    }
    if (!assertKillSwitchRecoveryAuthorized(req, res, parsed.data.target)) return;
    try {
      const response = await operatorAuthService.requestEmailRecovery(
        parsed.data.email,
        parsed.data.target,
        getClientKey(req)
      );
      missionController.recordSecurityEvent({
        eventType: 'RECOVERY_EMAIL_DISPATCHED',
        observation: `Email verification recovery requested for ${parsed.data.target}.`,
        decision: 'Issue single-use 6-digit hashed recovery challenge',
        action: 'request_email_recovery',
        target: parsed.data.target,
        actor: 'RECOVERY_FLOW',
        result: 'recorded',
        verification: `Challenge dispatched to ${response.maskedEmail}`,
      });
      res.json(response);
    } catch (err) {
      handleAuthError(res, err);
    }
  });

  const emailRecoveryVerifySchema = z.object({
    challengeId: z.string().min(4).max(80),
    code: z.string().trim().min(4).max(16),
    target: recoveryTargetEnum,
    newSecret: z.string().min(4).max(64).optional(),
    newLoginId: z.string().trim().min(2).max(64).optional(),
  });

  app.post('/api/auth/recovery/email/verify', (req, res) => {
    const parsed = emailRecoveryVerifySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid verification code and recovery details are required.' });
      return;
    }
    if (!assertKillSwitchRecoveryAuthorized(req, res, parsed.data.target)) return;
    try {
      const result = operatorAuthService.verifyEmailRecovery(
        parsed.data,
        getClientKey(req)
      );
      missionController.recordSecurityEvent({
        eventType: 'CREDENTIAL_RECOVERED_EMAIL',
        observation: `Completed email OTP recovery for target "${parsed.data.target}".`,
        decision: 'Verify one-time code and update protected credential hash',
        action: 'verify_email_recovery',
        target: parsed.data.target,
        actor: result.recoveredLoginId,
        result: 'success',
        verification: 'Email challenge verified and consumed',
      });
      res.json(result);
    } catch (err) {
      handleAuthError(res, err);
    }
  });

  const questionsRecoverySchema = z.object({
    questionId: z.string().min(1).max(40),
    answer: z.string().trim().min(1).max(120),
    target: recoveryTargetEnum,
    newSecret: z.string().min(4).max(64).optional(),
    newLoginId: z.string().trim().min(2).max(64).optional(),
  });

  app.post('/api/auth/recovery/questions/verify', (req, res) => {
    const parsed = questionsRecoverySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Please select a security question and provide your answer.' });
      return;
    }
    if (!assertKillSwitchRecoveryAuthorized(req, res, parsed.data.target)) return;
    try {
      const result = operatorAuthService.verifySecurityQuestionRecovery(
        parsed.data,
        getClientKey(req)
      );
      missionController.recordSecurityEvent({
        eventType: 'CREDENTIAL_RECOVERED_QUESTIONS',
        observation: `Completed security question verification for target "${parsed.data.target}".`,
        decision: 'Verify hashed security answer and update protected credential',
        action: 'verify_security_question',
        target: parsed.data.target,
        actor: result.recoveredLoginId,
        result: 'success',
        verification: 'Selected security question verified',
      });
      res.json(result);
    } catch (err) {
      handleAuthError(res, err);
    }
  });

  // --- ALL SUBSEQUENT /api/* ROUTES REQUIRE AUTHENTICATED OPERATOR ---
  app.use('/api', requireAuth);

  app.get('/api/auth/me', (req: AuthenticatedRequest, res) => {
    res.json({ operator: req.operator });
  });

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res) => {
    const actor = req.operator?.loginId ?? 'AUTHORIZED_OPERATOR';
    if (req.authToken) {
      operatorAuthService.logout(req.authToken);
    }
    missionController.recordSecurityEvent({
      eventType: 'OPERATOR_LOGOUT',
      observation: `Operator "${actor}" signed out and locked Command Center.`,
      decision: 'Invalidate active Bearer session token',
      action: 'operator_logout',
      target: actor,
      actor,
      result: 'recorded',
      verification: 'Session token revoked',
    });
    res.json({ success: true });
  });

  const changePasswordSchema = z.object({
    previousPassword: z.string().min(1).max(64),
    newPassword: z.string().min(6).max(64),
  });

  app.post('/api/auth/change-password', (req: AuthenticatedRequest, res) => {
    const parsed = changePasswordSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Previous password and new password (6-64 chars) are required.' });
      return;
    }
    try {
      const operator = operatorAuthService.changePassword(
        parsed.data.previousPassword,
        parsed.data.newPassword,
        req.authToken,
        getClientKey(req)
      );
      missionController.recordSecurityEvent({
        eventType: 'OPERATOR_PASSWORD_CHANGED',
        observation: `Operator "${operator.loginId}" rotated login password via previous-password verification.`,
        decision: 'Store new salted scrypt hash and revoke other sessions',
        action: 'change_password',
        target: operator.loginId,
        actor: operator.loginId,
        result: 'success',
        verification: 'Previous password verified and hash rotated',
      });
      res.json({ operator, message: 'Operator password updated successfully.' });
    } catch (err) {
      handleAuthError(res, err);
    }
  });

  const changeKillCodeSchema = z.object({
    previousCode: z.string().min(1).max(32),
    newCode: z.string().trim().min(4).max(32),
  });

  app.post('/api/auth/change-kill-switch-code', (req: AuthenticatedRequest, res) => {
    const parsed = changeKillCodeSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: 'Previous authorization code and new code (4-32 chars) are required.',
      });
      return;
    }
    try {
      const operator = operatorAuthService.changeKillSwitchCode(
        parsed.data.previousCode,
        parsed.data.newCode,
        getClientKey(req)
      );
      missionController.recordSecurityEvent({
        eventType: 'KILL_SWITCH_CODE_CHANGED',
        observation: `Operator "${operator.loginId}" updated Kill Switch Reset Authorization Code.`,
        decision: 'Store new salted scrypt hash for human reset authorization',
        action: 'change_kill_switch_code',
        target: 'kill_switch_reset',
        actor: operator.loginId,
        result: 'success',
        verification: 'Previous kill switch code verified and rotated',
      });
      res.json({ operator, message: 'Kill Switch authorization code updated successfully.' });
    } catch (err) {
      handleAuthError(res, err);
    }
  });

  const updateSecuritySettingsSchema = z.object({
    currentPassword: z.string().min(1).max(64),
    recoveryEmail: z.string().trim().email().max(120).optional(),
    securityQuestions: z
      .array(
        z.object({
          id: z.string().min(1).max(40).optional(),
          question: z.string().trim().min(3).max(160),
          answer: z.string().trim().max(120).optional(),
        })
      )
      .min(1)
      .max(3)
      .optional(),
  });

  app.post('/api/auth/security-settings', (req: AuthenticatedRequest, res) => {
    const parsed = updateSecuritySettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recovery settings payload.' });
      return;
    }
    try {
      const operator = operatorAuthService.updateRecoverySettings(
        parsed.data.currentPassword,
        {
          recoveryEmail: parsed.data.recoveryEmail,
          securityQuestions: parsed.data.securityQuestions,
        },
        getClientKey(req)
      );
      missionController.recordSecurityEvent({
        eventType: 'SECURITY_RECOVERY_UPDATED',
        observation: `Operator "${operator.loginId}" updated recovery email and/or security questions.`,
        decision: 'Verify current password and persist updated recovery configuration',
        action: 'update_security_settings',
        target: operator.maskedRecoveryEmail,
        actor: operator.loginId,
        result: 'success',
        verification: 'Recovery settings updated with password verification',
      });
      res.json({ operator, message: 'Recovery email and security questions updated.' });
    } catch (err) {
      handleAuthError(res, err);
    }
  });

  // --- PROTECTED COMMAND CENTER STATE & TELEMETRY ---
  app.get('/api/state', (_req, res) => {
    res.json(missionController.getState());
  });

  // Authenticated Server-Sent Events stream (via Authorization: Bearer fetch stream)
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`data: ${JSON.stringify(missionController.getState())}\n\n`);

    const unsubscribe = missionController.subscribe((nextState) => {
      res.write(`data: ${JSON.stringify(nextState)}\n\n`);
    });

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 20000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // AI connectivity status (never exposes API keys)
  app.get('/api/ai/status', (_req, res) => {
    const state = missionController.getState();
    res.json({
      ...state.aiStatus,
      configured: isAIConfigured(),
      aiInfluence: state.aiInfluence,
    });
  });

  // Start mission (supports Operation Blackout, The Plan Collapses, and Unknown Crisis)
  const scenarioEnum = z.enum(['operation_blackout', 'the_plan_collapses', 'unknown_crisis']);
  const difficultyEnum = z.enum(['standard', 'severe', 'extreme']);

  const startSchema = z.object({
    scenarioId: scenarioEnum.optional(),
    seed: z.number().int().min(1).max(2147483647).optional(),
    difficulty: difficultyEnum.optional(),
  });
  function requireKillSwitchInactive(res: Response): boolean {
    if (missionController.getState().killSwitch.active) {
      res.status(403).json({
        error:
          'Emergency Kill Switch is engaged. Authorized Human Reset is required before executing mission actions.',
        code: 'KILL_SWITCH_AUTH_REQUIRED',
      });
      return false;
    }
    return true;
  }

  app.post('/api/mission/start', (req, res) => {
    const parsed = startSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid start parameters' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    const state = missionController.start(parsed.data.scenarioId, {
      seed: parsed.data.seed,
      difficulty: parsed.data.difficulty,
    });
    res.json(state);
  });

  app.post('/api/mission/pause', (_req, res) => {
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.pause());
  });

  app.post('/api/mission/resume', (_req, res) => {
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.resume());
  });

  app.post('/api/mission/skip-event', async (_req, res) => {
    if (!requireKillSwitchInactive(res)) return;
    const state = await missionController.skipToNextEvent();
    res.json(state);
  });

  const resetSchema = z.object({
    scenarioId: scenarioEnum.optional(),
    seed: z.number().int().min(1).max(2147483647).optional(),
    difficulty: difficultyEnum.optional(),
    authorizationCode: z.string().trim().min(1).max(64).optional(),
  });
  app.post('/api/mission/reset', (req: AuthenticatedRequest, res) => {
    const parsed = resetSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reset parameters' });
      return;
    }

    const currentState = missionController.getState();
    const actor = req.operator?.loginId ?? 'AUTHORIZED_OPERATOR';

    // When Emergency Kill Switch is engaged, require valid Human Reset Authorization Code!
    if (currentState.killSwitch.active) {
      const providedCode = parsed.data.authorizationCode ?? '';
      if (!providedCode) {
        missionController.recordSecurityEvent({
          eventType: 'KILL_SWITCH_RESET_DENIED',
          observation: `Operator "${actor}" attempted reset while Kill Switch is engaged without providing authorization code.`,
          decision: 'Block reset and preserve Emergency Kill Switch lock',
          action: 'authorized_human_reset',
          target: currentState.missionId,
          actor,
          result: 'blocked',
          verification: 'Missing Kill Switch Reset Authorization Code',
          severity: 'warning',
          activityMessage: `Kill Switch reset blocked: authorization code required (${actor}).`,
        });
        res.status(403).json({
          error: 'Kill Switch Reset Authorization Code is required to clear Emergency Stop.',
          code: 'KILL_SWITCH_AUTH_REQUIRED',
        });
        return;
      }

      try {
        const valid = operatorAuthService.verifyKillSwitchResetCode(
          providedCode,
          getClientKey(req)
        );
        if (!valid) {
          missionController.recordSecurityEvent({
            eventType: 'KILL_SWITCH_RESET_DENIED',
            observation: `Operator "${actor}" submitted an invalid Kill Switch Reset Authorization Code.`,
            decision: 'Reject reset and maintain Emergency Kill Switch lock',
            action: 'authorized_human_reset',
            target: currentState.missionId,
            actor,
            result: 'rejected',
            verification: 'Authorization code mismatch',
            severity: 'warning',
            activityMessage: `Kill Switch reset rejected: invalid authorization code entered by ${actor}.`,
          });
          res.status(403).json({
            error: 'Invalid Kill Switch Reset Authorization Code. Emergency Stop remains engaged.',
            code: 'INVALID_KILL_SWITCH_CODE',
          });
          return;
        }
      } catch (err) {
        handleAuthError(res, err);
        return;
      }
    }

    res.json(
      missionController.reset(
        parsed.data.scenarioId,
        {
          seed: parsed.data.seed,
          difficulty: parsed.data.difficulty,
        },
        {
          authorizedBy: actor,
          clearedKillSwitch: currentState.killSwitch.active,
        }
      )
    );
  });

  const stopSchema = z.object({
    reason: z.string().min(1).max(200).optional(),
    authorizationCode: z.string().trim().min(1).max(64).optional(),
  });
  app.post('/api/mission/emergency-stop', (req: AuthenticatedRequest, res) => {
    const parsed = stopSchema.safeParse(req.body ?? {});
    const actor = req.operator?.loginId ?? 'Human commander';
    const currentState = missionController.getState();

    const providedCode = parsed.success ? (parsed.data.authorizationCode ?? '') : '';
    if (!providedCode) {
      missionController.recordSecurityEvent({
        eventType: 'KILL_SWITCH_ENGAGE_DENIED',
        observation: `Operator "${actor}" attempted to activate Emergency Kill Switch without providing authorization code.`,
        decision: 'Block Emergency Stop activation until Kill Switch code is verified',
        action: 'emergency_stop',
        target: currentState.missionId,
        actor,
        result: 'blocked',
        verification: 'Missing Kill Switch Authorization Code',
        severity: 'warning',
      });
      res.status(403).json({
        error: 'Kill Switch Authorization Code is required to engage Emergency Stop.',
        code: 'KILL_SWITCH_AUTH_REQUIRED',
      });
      return;
    }

    try {
      const valid = operatorAuthService.verifyKillSwitchCode(providedCode, getClientKey(req));
      if (!valid) {
        missionController.recordSecurityEvent({
          eventType: 'KILL_SWITCH_ENGAGE_DENIED',
          observation: `Operator "${actor}" submitted an invalid Kill Switch Authorization Code while attempting Emergency Stop.`,
          decision: 'Reject Emergency Stop activation',
          action: 'emergency_stop',
          target: currentState.missionId,
          actor,
          result: 'rejected',
          verification: 'Authorization code mismatch',
          severity: 'warning',
        });
        res.status(403).json({
          error: 'Invalid Kill Switch Authorization Code. Emergency Stop was not activated.',
          code: 'INVALID_KILL_SWITCH_CODE',
        });
        return;
      }
    } catch (err) {
      handleAuthError(res, err);
      return;
    }

    const reason =
      parsed.success && parsed.data.reason
        ? parsed.data.reason
        : `Authorized operator (${actor}) triggered Emergency Kill Switch`;
    missionController.recordSecurityEvent({
      eventType: 'KILL_SWITCH_ENGAGE_AUTHORIZED',
      observation: `Operator "${actor}" verified Kill Switch Authorization Code for Emergency Stop.`,
      decision: 'Authorize immediate Emergency Kill Switch activation',
      action: 'emergency_stop',
      target: currentState.missionId,
      actor,
      result: 'success',
      verification: 'Kill switch code verified',
    });
    res.json(missionController.emergencyStop(reason));
  });

  const speedSchema = z.object({
    speed: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]),
  });
  app.post('/api/mission/speed', (req, res) => {
    const parsed = speedSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Speed must be 1, 2, 4, or 8' });
      return;
    }
    res.json(missionController.setSpeed(parsed.data.speed));
  });

  const modeSchema = z.object({
    mode: z.enum(['autonomous', 'command', 'crisis']),
  });
  app.post('/api/mission/mode', (req, res) => {
    const parsed = modeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Mode must be autonomous, command, or crisis' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.setMode(parsed.data.mode));
  });

  const aiModeSchema = z.object({
    enabled: z.boolean(),
  });
  app.post('/api/mission/ai-mode', (req, res) => {
    const parsed = aiModeSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'enabled boolean required' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.setAIEnabled(parsed.data.enabled));
  });

  const approvalGateSchema = z.object({
    enabled: z.boolean(),
  });
  app.post('/api/mission/approval-gate', (req, res) => {
    const parsed = approvalGateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'enabled boolean required' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.setHighRiskApprovalGate(parsed.data.enabled));
  });

  const directiveSchema = z.object({
    text: z.string().trim().min(2).max(240),
  });
  app.post('/api/mission/directive', (req, res) => {
    const parsed = directiveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Directive text must be 2-240 characters' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.issueDirective(parsed.data.text));
  });

  const toggleDirectiveSchema = z.object({
    directiveId: z.string().min(2).max(80),
  });
  app.post('/api/mission/directive/toggle', (req, res) => {
    const parsed = toggleDirectiveSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid directiveId' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.toggleDirective(parsed.data.directiveId));
  });

  const injectSchema = z.object({
    type: z.enum([
      'block_road',
      'expand_flood',
      'disable_unit',
      'critical_power_failure',
      'comms_outage',
      'supply_shortage',
      'conflicting_intel',
      'new_emergency',
      'storm_intensification',
      'civilian_population_shift',
      'infrastructure_degradation',
      'route_reopening',
      'secondary_incident',
    ]),
  });
  app.post('/api/mission/inject', (req, res) => {
    const parsed = injectSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid disruption event type' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    const result = missionController.injectEvent(parsed.data.type);
    res.json(result);
  });

  const chaosSchema = z.object({
    enabled: z.boolean(),
    intervalTicks: z.number().int().min(4).max(30).optional(),
  });
  app.post('/api/mission/chaos', (req, res) => {
    const parsed = chaosSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid chaos configuration' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.configureChaos(parsed.data.enabled, parsed.data.intervalTicks));
  });

  const resolveApprovalSchema = z.object({
    approvalId: z.string().min(2).max(80),
    approved: z.boolean(),
  });
  app.post('/api/mission/approve', (req, res) => {
    const parsed = resolveApprovalSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid approval decision' });
      return;
    }
    if (!requireKillSwitchInactive(res)) return;
    res.json(missionController.resolveApproval(parsed.data.approvalId, parsed.data.approved));
  });

  app.get('/api/mission/report', (_req, res) => {
    res.json(missionController.buildReport());
  });

  app.get('/api/mission/audit', (_req, res) => {
    res.json(missionController.getAuditPayload());
  });

  app.get('/api/mission/audit-report', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.send(missionController.getReadableAuditReport());
  });

  // --- COMPARATIVE BENCHMARK ENDPOINTS ---
  const benchmarkSchema = z.object({
    runs: z.union([z.literal(1), z.literal(5), z.literal(10), z.literal(25), z.literal(50)]),
    baseSeed: z.number().int().min(1).max(2147483647).default(202601),
    difficulty: difficultyEnum.default('standard'),
    allowAI: z.boolean().optional(),
    comparisonMode: z.enum(['operator_vs_baseline', 'ai_vs_deterministic']).optional(),
  });

  app.post('/api/benchmark/run', (req, res) => {
    const parsed = benchmarkSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: 'runs must be 1, 5, 10, 25, or 50; valid seed & difficulty required' });
      return;
    }
    const status = missionController.startBenchmark({
      runs: parsed.data.runs,
      baseSeed: parsed.data.baseSeed,
      difficulty: parsed.data.difficulty,
      allowAI: parsed.data.allowAI,
      comparisonMode: parsed.data.comparisonMode,
    });
    res.json(status);
  });

  app.get('/api/benchmark/status', (_req, res) => {
    res.json(missionController.getBenchmarkStatus());
  });

  app.post('/api/benchmark/cancel', (_req, res) => {
    res.json(missionController.cancelBenchmark());
  });

  // --- ROBUSTNESS STRESS-TEST ENDPOINTS ---
  app.post('/api/stress/run', (_req, res) => {
    res.json(missionController.startStressTest());
  });

  app.get('/api/stress/status', (_req, res) => {
    res.json(missionController.getStressStatus());
  });

  app.post('/api/stress/cancel', (_req, res) => {
    res.json(missionController.cancelStressTest());
  });

  // --- GUARANTEE /api/* NEVER FALLS THROUGH TO HTML SPA FALLBACK ---
  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: 'API endpoint not found.',
      code: 'API_ROUTE_NOT_FOUND',
    });
  });

  // --- GUARANTEE ALL API & JSON PARSER ERRORS RETURN STRUCTURED JSON (NEVER HTML STACK TRACES) ---
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const typedErr = err as { status?: number; statusCode?: number; type?: string };
    if (typedErr?.type === 'entity.parse.failed') {
      res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'INVALID_JSON',
      });
      return;
    }
    if (typedErr?.type === 'entity.too.large') {
      res.status(413).json({
        error: 'Request payload exceeds the maximum allowed size.',
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    const isApi = req.path.startsWith('/api') || req.path === '/health';
    if (isApi) {
      const status =
        typeof typedErr?.status === 'number' && typedErr.status >= 400 && typedErr.status < 600
          ? typedErr.status
          : typeof typedErr?.statusCode === 'number' &&
              typedErr.statusCode >= 400 &&
              typedErr.statusCode < 600
            ? typedErr.statusCode
            : 500;
      res.status(status).json({
        error:
          status >= 500
            ? 'Internal server error while processing API request.'
            : 'Invalid API request.',
        code: status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'API_REQUEST_ERROR',
      });
      return;
    }
    next(err);
  });

  return app;
}

async function bootstrap() {
  const app = createCommandApp();
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api')) {
        res.status(404).json({
          error: 'API endpoint not found.',
          code: 'API_ROUTE_NOT_FOUND',
        });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[THE LAST OPERATOR] Command server running on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VITEST) {
  bootstrap().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
