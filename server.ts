import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { isAIConfigured } from './src/backend/agent/aiAdvisor';
import { missionController } from './src/backend/controller';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.use(express.json({ limit: '100kb' }));

// Health check endpoint (exact specification)
app.get('/health', (_req, res) => {
  res.json({
    status: 'healthy',
    simulation: 'available',
    agent: 'available',
  });
});

// Get current WorldState snapshot
app.get('/api/state', (_req, res) => {
  res.json(missionController.getState());
});

// Server-Sent Events stream for low-latency real-time command updates
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  // Send immediate initial state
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
app.post('/api/mission/start', (req, res) => {
  const parsed = startSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid start parameters' });
    return;
  }
  const state = missionController.start(parsed.data.scenarioId, {
    seed: parsed.data.seed,
    difficulty: parsed.data.difficulty,
  });
  res.json(state);
});

app.post('/api/mission/pause', (_req, res) => {
  res.json(missionController.pause());
});

app.post('/api/mission/resume', (_req, res) => {
  res.json(missionController.resume());
});

// Demo resilience: skip safely to next scheduled or hidden disruption event
app.post('/api/mission/skip-event', async (_req, res) => {
  const state = await missionController.skipToNextEvent();
  res.json(state);
});

const resetSchema = z.object({
  scenarioId: scenarioEnum.optional(),
  seed: z.number().int().min(1).max(2147483647).optional(),
  difficulty: difficultyEnum.optional(),
});
app.post('/api/mission/reset', (req, res) => {
  const parsed = resetSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reset parameters' });
    return;
  }
  res.json(
    missionController.reset(parsed.data.scenarioId, {
      seed: parsed.data.seed,
      difficulty: parsed.data.difficulty,
    })
  );
});

const stopSchema = z.object({
  reason: z.string().min(1).max(200).optional(),
});
app.post('/api/mission/emergency-stop', (req, res) => {
  const parsed = stopSchema.safeParse(req.body ?? {});
  const reason =
    parsed.success && parsed.data.reason
      ? parsed.data.reason
      : 'Human commander triggered Emergency Kill Switch';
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
  res.json(missionController.setMode(parsed.data.mode));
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
});

app.post('/api/benchmark/run', (req, res) => {
  const parsed = benchmarkSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'runs must be 1, 5, 10, 25, or 50; valid seed & difficulty required' });
    return;
  }
  const status = missionController.startBenchmark({
    runs: parsed.data.runs,
    baseSeed: parsed.data.baseSeed,
    difficulty: parsed.data.difficulty,
    allowAI: parsed.data.allowAI,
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

async function bootstrap() {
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
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[THE LAST OPERATOR] Command server running on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
