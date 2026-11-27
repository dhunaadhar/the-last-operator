import { describe, expect, it } from 'vitest';
import { buildWorldObservation } from '../src/backend/agent/observation';
import { runAgentCycle } from '../src/backend/agent/orchestrator';
import { createInitialWorldState } from '../src/backend/simulation/scenarios';
import {
  getHiddenScheduleCountForReporting,
  hasHiddenScheduleAttached,
} from '../src/backend/simulation/unknownCrisis';

describe('Unknown Crisis Mode — Procedural Generation, Reproducibility & Information Isolation', () => {
  it('generates identical worlds for the same seed and distinct worlds for different seeds', () => {
    const s1 = createInitialWorldState('unknown_crisis', false, {
      seed: 424242,
      difficulty: 'severe',
    });
    const s2 = createInitialWorldState('unknown_crisis', false, {
      seed: 424242,
      difficulty: 'severe',
    });
    const s3 = createInitialWorldState('unknown_crisis', false, {
      seed: 989898,
      difficulty: 'severe',
    });

    expect(s1.seed).toBe(424242);
    expect(s1.difficulty).toBe('severe');
    expect(Object.keys(s1.incidents)).toEqual(Object.keys(s2.incidents));
    expect(s1.resources).toEqual(s2.resources);
    expect(getHiddenScheduleCountForReporting(s1)).toBe(getHiddenScheduleCountForReporting(s2));
    expect(getHiddenScheduleCountForReporting(s1)).toBeGreaterThanOrEqual(8);

    const s1Summary = JSON.stringify({
      inc: Object.values(s1.incidents).map((i) => [i.id, i.severity, i.affectedCivilians]),
      routes: Object.values(s1.routes).map((r) => r.status),
    });
    const s3Summary = JSON.stringify({
      inc: Object.values(s3.incidents).map((i) => [i.id, i.severity, i.affectedCivilians]),
      routes: Object.values(s3.routes).map((r) => r.status),
    });
    expect(s1Summary).not.toBe(s3Summary);
  });

  it('strictly isolates future hidden crisis events from WorldState serialization and agent observation', () => {
    const state = createInitialWorldState('unknown_crisis', false, {
      seed: 551122,
      difficulty: 'extreme',
    });

    expect(hasHiddenScheduleAttached(state)).toBe(true);

    // Serialized WorldState must NOT expose any future scheduled event list
    const serialized = JSON.stringify(state);
    expect(serialized).not.toContain('hiddenSchedule');
    expect(serialized).not.toContain('scheduledEvents');

    // Agent observation snapshot must also contain zero future events
    const obs = buildWorldObservation(state, 'Initial check');
    const obsJson = JSON.stringify(obs);
    expect(obsJson).not.toContain('hiddenSchedule');
    expect(obsJson).not.toContain('triggerTick');
    expect(state.unknownCrisisMeta?.observedEventCount).toBe(0);
  });

  it('triggers hidden dynamic events during simulation, mutates world state, and completes autonomous replanning', async () => {
    const state = createInitialWorldState('unknown_crisis', false, {
      seed: 777111,
      difficulty: 'severe',
    });
    state.running = true;

    let steps = 0;
    while (state.running && steps < 75) {
      await runAgentCycle(state, { allowAI: false });
      steps += 1;
    }

    expect(state.unknownCrisisMeta?.observedEventCount ?? 0).toBeGreaterThanOrEqual(2);
    expect(state.metrics.replans).toBeGreaterThanOrEqual(1);
    expect(state.metrics.objectivesCompleted).toBeGreaterThanOrEqual(2);
    expect(state.auditChainValid).toBe(true);
  });
});
