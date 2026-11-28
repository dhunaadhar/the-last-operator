import type { AgentState, WorldState } from '../../shared/types';

export const ALLOWED_TRANSITIONS: Record<AgentState, AgentState[]> = {
  INITIALIZING: ['OBSERVING', 'PAUSED', 'EMERGENCY_STOPPED'],
  OBSERVING: ['ASSESSING', 'RECOVERING', 'PAUSED', 'MISSION_COMPLETE', 'MISSION_FAILED', 'EMERGENCY_STOPPED'],
  ASSESSING: ['PLANNING', 'REPLANNING', 'EXECUTING', 'VERIFYING', 'RECOVERING', 'OBSERVING', 'PAUSED', 'MISSION_COMPLETE', 'MISSION_FAILED', 'EMERGENCY_STOPPED'],
  PLANNING: ['EXECUTING', 'OBSERVING', 'RECOVERING', 'PAUSED', 'MISSION_COMPLETE', 'MISSION_FAILED', 'EMERGENCY_STOPPED'],
  EXECUTING: ['VERIFYING', 'OBSERVING', 'REPLANNING', 'RECOVERING', 'PAUSED', 'MISSION_COMPLETE', 'MISSION_FAILED', 'EMERGENCY_STOPPED'],
  VERIFYING: ['OBSERVING', 'REPLANNING', 'RECOVERING', 'MISSION_COMPLETE', 'MISSION_FAILED', 'PAUSED', 'EMERGENCY_STOPPED'],
  REPLANNING: ['PLANNING', 'EXECUTING', 'RECOVERING', 'OBSERVING', 'PAUSED', 'MISSION_COMPLETE', 'MISSION_FAILED', 'EMERGENCY_STOPPED'],
  RECOVERING: ['REPLANNING', 'PLANNING', 'EXECUTING', 'OBSERVING', 'PAUSED', 'MISSION_COMPLETE', 'MISSION_FAILED', 'EMERGENCY_STOPPED'],
  PAUSED: ['OBSERVING', 'ASSESSING', 'PLANNING', 'EXECUTING', 'VERIFYING', 'REPLANNING', 'RECOVERING', 'INITIALIZING', 'EMERGENCY_STOPPED'],
  MISSION_COMPLETE: ['INITIALIZING'],
  MISSION_FAILED: ['INITIALIZING'],
  EMERGENCY_STOPPED: ['INITIALIZING'],
};

export function canTransition(from: AgentState, to: AgentState): boolean {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function transitionAgentState(
  state: WorldState,
  target: AgentState
): { ok: boolean; error?: string } {
  // Hard invariant: once EMERGENCY_STOPPED, only explicit reset (INITIALIZING) can leave it
  if (state.killSwitch.active && target !== 'EMERGENCY_STOPPED' && target !== 'INITIALIZING') {
    return {
      ok: false,
      error: `Blocked state transition ${state.agentState} -> ${target}: Emergency Kill Switch is active`,
    };
  }

  if (!canTransition(state.agentState, target)) {
    return {
      ok: false,
      error: `Invalid state transition: ${state.agentState} -> ${target}`,
    };
  }

  if (state.agentState !== target) {
    if (target !== 'PAUSED') {
      state.previousAgentState = state.agentState;
    }
    state.agentState = target;
  }
  return { ok: true };
}
