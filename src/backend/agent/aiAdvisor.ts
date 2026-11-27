import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AIReasoningResponse, WorldState } from '../../shared/types';
import { validateAIReasoningOutput } from '../policy/guardrails';

const MODEL_NAME = 'gemini-4-hydrogen';
const MIN_CALL_COOLDOWN_MS = 4500;

let lastApiCallTimestamp = 0;

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function isAIConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

export async function requestStrategicAssessment(
  state: WorldState,
  triggerReason: string
): Promise<{
  ok: boolean;
  reasoning?: AIReasoningResponse;
  fallbackReason?: string;
}> {
  const client = getClient();
  if (!client) {
    state.aiStatus.configured = false;
    state.aiStatus.available = false;
    state.aiStatus.mode = 'deterministic_fallback';
    state.aiStatus.lastCallStatus = 'fallback_no_key';
    return {
      ok: false,
      fallbackReason: 'GEMINI_API_KEY is not configured; operating in verified deterministic engine mode.',
    };
  }

  // Rate-limit guard to avoid unnecessary LLM calls
  const now = Date.now();
  if (now - lastApiCallTimestamp < MIN_CALL_COOLDOWN_MS) {
    return {
      ok: false,
      fallbackReason: 'Strategic cooldown active; using deterministic engine for intermediate cycle.',
    };
  }
  lastApiCallTimestamp = now;

  const compactContext = {
    mission: state.scenarioName,
    tick: state.tick,
    mode: state.mode,
    trigger: triggerReason,
    stormIntensity: state.stormIntensity,
    resources: state.resources,
    directives: state.directives.filter((d) => d.active).map((d) => d.text),
    hospitalBackupPowerPct: state.districts.north_hospital?.backupPowerPct,
    riversideFloodLevel: state.districts.riverside?.floodLevel,
    commsIntegrity: state.districts.comms_tower?.commsIntegrity,
    disruptedRoutes: Object.values(state.routes)
      .filter((r) => r.status !== 'clear')
      .map((r) => ({ id: r.id, label: r.label, status: r.status, intel: r.intelConfidence })),
    units: Object.values(state.units).map((u) => ({
      id: u.id,
      type: u.type,
      status: u.status,
      district: u.currentDistrictId,
      fuel: u.fuel,
      battery: u.battery,
      assignedIncidentId: u.assignedIncidentId,
    })),
    incidents: Object.values(state.incidents)
      .filter((i) => i.status !== 'verified')
      .map((i) => ({
        id: i.id,
        title: i.title,
        district: i.districtId,
        severity: i.severity,
        civilians: i.affectedCivilians,
        status: i.status,
        priorityScore: i.priorityScore,
      })),
  };

  const prompt = `You are the strategic reasoning advisor for THE LAST OPERATOR, an autonomous crisis-response simulation agent in the fictional city of Vesper.
Analyze ONLY the grounded state JSON below. Never invent districts, units, routes, or evidence not present in the state.
Respond concisely with a structured assessment explaining priority shifts, operational trade-offs, and fallback safety rules.

Trigger: ${triggerReason}
State:
${JSON.stringify(compactContext)}`;

  let attempt = 0;
  const maxAttempts = 2;

  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      const response = await client.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction:
            'You are a disciplined emergency operations planner. Be concise, factual, grounded strictly in the provided telemetry, and prioritize civilian survival and critical hospital power.',
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              observation_summary: { type: Type.STRING },
              situation_assessment: { type: Type.STRING },
              priority_changes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    objective: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['objective', 'reason'],
                },
              },
              plan: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    action: { type: Type.STRING },
                    target: { type: Type.STRING },
                    unit: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['action', 'target', 'unit', 'reason'],
                },
              },
              risk_assessment: {
                type: Type.OBJECT,
                properties: {
                  level: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['level', 'reason'],
              },
              verification_required: { type: Type.BOOLEAN },
              fallback: { type: Type.STRING },
            },
            required: [
              'observation_summary',
              'situation_assessment',
              'priority_changes',
              'plan',
              'risk_assessment',
              'verification_required',
              'fallback',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      const parsedJson = JSON.parse(rawText);
      const validation = validateAIReasoningOutput(parsedJson);

      if (!validation.valid || !validation.data) {
        state.aiStatus.lastError = validation.error;
        state.aiStatus.lastCallStatus = 'fallback_error';
        return { ok: false, fallbackReason: validation.error };
      }

      state.aiStatus.configured = true;
      state.aiStatus.available = true;
      state.aiStatus.mode = 'gemini_hybrid';
      state.aiStatus.lastCallTick = state.tick;
      state.aiStatus.lastCallStatus = 'ok';
      state.aiStatus.lastError = undefined;
      state.aiStatus.totalCalls += 1;
      state.aiStatus.lastReasoning = validation.data;

      return { ok: true, reasoning: validation.data };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < maxAttempts && !msg.includes('400') && !msg.includes('403')) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      state.aiStatus.available = false;
      state.aiStatus.mode = 'deterministic_fallback';
      state.aiStatus.lastCallStatus = msg.includes('429') ? 'rate_limited' : 'fallback_error';
      state.aiStatus.lastError = msg.slice(0, 180);
      return { ok: false, fallbackReason: `Gemini API unavailable (${msg.slice(0, 100)}); deterministic fallback active.` };
    }
  }

  return { ok: false, fallbackReason: 'Deterministic fallback active.' };
}
