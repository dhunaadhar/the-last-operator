import React, { useEffect, useState } from 'react';
import {
  FastForward,
  FileText,
  LogOut,
  OctagonAlert,
  Pause,
  Play,
  RotateCcw,
  Shield,
} from 'lucide-react';
import type { WorldState } from '../shared/types';

interface HeaderBarProps {
  state: WorldState;
  operatorLoginId: string;
  connectionLost: boolean;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onSkipEvent: () => void;
  onReset: () => void;
  onEmergencyStop: () => void;
  onOpenReport: () => void;
  onOpenSecurity: () => void;
  onLogout: () => void;
}

function formatSimClock(tick: number): string {
  const totalMinutes = tick * 2;
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `T+${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  state,
  operatorLoginId,
  connectionLost,
  onStart,
  onPause,
  onResume,
  onSkipEvent,
  onReset,
  onEmergencyStop,
  onOpenReport,
  onOpenSecurity,
  onLogout,
}) => {
  const [wallClock, setWallClock] = useState<string>(() =>
    new Date().toLocaleTimeString('en-US', { hour12: false })
  );

  useEffect(() => {
    const t = setInterval(() => {
      setWallClock(new Date().toLocaleTimeString('en-US', { hour12: false }));
    }, 1000);
    return () => clearInterval(t);
  }, []);

  const isKilled = state.killSwitch.active;
  const isFinished =
    state.agentState === 'MISSION_COMPLETE' || state.agentState === 'MISSION_FAILED';

  const statusTone = isKilled
    ? 'text-red-400'
    : state.agentState === 'MISSION_COMPLETE'
      ? 'text-emerald-400'
      : state.agentState === 'REPLANNING' || state.agentState === 'RECOVERING'
        ? 'text-amber-400'
        : state.running && !state.paused
          ? 'text-cyan-400'
          : 'text-slate-400';

  const aiIsLive = state.aiStatus.mode === 'gemini_hybrid' && state.aiStatus.available;
  const aiLabel = aiIsLive
    ? `Hybrid AI (${state.aiStatus.model})`
    : state.aiInfluence.deterministicFallbackCount > 0
      ? `Deterministic Fallback (${state.aiStatus.lastErrorClass ?? 'fallback'})`
      : 'Deterministic Engine';

  const aiTone = aiIsLive ? 'text-cyan-400' : 'text-amber-400';

  return (
    <header className="w-full bg-[#0D1017] border-b border-[#1E2534] shrink-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
        {/* Left: Wordmark & Mission Identity */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="text-[15px] font-bold tracking-[0.06em] text-white whitespace-nowrap">
              THE LAST OPERATOR
            </h1>
            <span className="hidden md:inline text-xs font-mono text-slate-400 whitespace-nowrap">
              {state.missionId}
            </span>
          </div>
          <span className="text-slate-700" aria-hidden="true">|</span>
          <div className="flex items-center gap-2 text-xs whitespace-nowrap">
            <span className={`font-mono font-semibold ${statusTone}`}>
              {state.agentState.replace(/_/g, ' ')}
            </span>
            <span className="hidden lg:inline text-slate-600" aria-hidden="true">·</span>
            <span className="hidden lg:inline text-slate-400">
              Operator: <span className="font-mono text-slate-200">{operatorLoginId}</span>
            </span>
            <span className="hidden 2xl:inline text-slate-600" aria-hidden="true">·</span>
            <span className="hidden 2xl:inline text-slate-400">
              Mode: <span className="text-slate-200 font-medium capitalize">{state.mode}</span>
            </span>
          </div>
        </div>

        {/* Center: Dual Clocks & AI Engine Status */}
        <div className="hidden xl:flex items-center gap-3 text-xs font-mono tabular-nums whitespace-nowrap shrink-0">
          <div>
            <span className="text-slate-500 mr-1.5">SIM</span>
            <span className="text-white font-semibold">{formatSimClock(state.tick)}</span>
            <span className="text-slate-500 ml-1">({state.tick}/{state.maxTicks})</span>
          </div>
          <span className="text-slate-700" aria-hidden="true">/</span>
          <div>
            <span className="text-slate-500 mr-1.5">UTC</span>
            <span className="text-slate-300">{wallClock}</span>
          </div>
          <span className="text-slate-700" aria-hidden="true">/</span>
          <div>
            <span className="text-slate-500 mr-1.5">ENGINE</span>
            <span className={aiTone}>{aiLabel}</span>
          </div>
          {connectionLost && (
            <span className="text-amber-400 font-semibold">RECONNECTING</span>
          )}
        </div>

        {/* Right: Mission Controls, Security & Prominent Emergency Kill Switch */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!state.running && !isKilled && !isFinished ? (
            <button
              onClick={onStart}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Start Mission
            </button>
          ) : state.paused && !isKilled ? (
            <button
              onClick={onResume}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Resume
            </button>
          ) : !isKilled && !isFinished ? (
            <button
              onClick={onPause}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#181E2B] text-slate-200 border border-[#2A3346] hover:bg-[#202838] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Pause className="w-3.5 h-3.5" />
              Pause
            </button>
          ) : null}

          {!isKilled && !isFinished && (
            <button
              onClick={onSkipEvent}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#141924] text-amber-300 border border-[#2A3346] hover:border-amber-500/60 hover:text-amber-200 transition-colors cursor-pointer whitespace-nowrap"
              title="Safely advance simulation to the next disruption event"
            >
              <FastForward className="w-3.5 h-3.5" />
              Next Event
            </button>
          )}

          <button
            onClick={onReset}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#141924] text-slate-300 border border-[#242C3D] hover:text-white hover:bg-[#1C2332] transition-colors cursor-pointer whitespace-nowrap"
            title={
              isKilled
                ? 'Requires Kill Switch Reset Authorization Code'
                : 'Reset mission to deterministic initial state'
            }
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            onClick={onOpenReport}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#141924] text-slate-300 border border-[#242C3D] hover:text-white hover:bg-[#1C2332] transition-colors cursor-pointer whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Report
          </button>

          <button
            onClick={onOpenSecurity}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#141924] text-slate-300 border border-[#242C3D] hover:text-white hover:bg-[#1C2332] transition-colors cursor-pointer whitespace-nowrap"
            title="Change password, Kill Switch code, recovery email, and security questions"
          >
            <Shield className="w-3.5 h-3.5" />
            Security
          </button>

          <button
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-[#141924] text-slate-300 border border-[#242C3D] hover:text-white hover:bg-[#1C2332] transition-colors cursor-pointer whitespace-nowrap"
            title="Sign out and lock console"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>

          <button
            onClick={onEmergencyStop}
            disabled={isKilled}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold tracking-wide transition-colors whitespace-nowrap ${
              isKilled
                ? 'bg-red-950 text-red-300 border border-red-700 cursor-not-allowed'
                : 'bg-red-600 text-white hover:bg-red-500 border border-red-400/50 cursor-pointer'
            }`}
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            {isKilled ? 'STOPPED' : 'EMERGENCY STOP'}
          </button>
        </div>
      </div>

      {/* Unmistakable Kill Switch Active Confirmation Banner */}
      {isKilled && (
        <div className="px-5 py-2 bg-red-950/90 border-t border-red-700/80 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-3 text-red-100">
            <OctagonAlert className="w-4 h-4 text-red-400 shrink-0" />
            <span className="font-mono font-semibold text-red-200">
              EMERGENCY KILL SWITCH ENGAGED
            </span>
            <span className="text-red-300/90">
              {state.killSwitch.reason} — Autonomous execution terminated at{' '}
              {formatSimClock(state.killSwitch.activatedAtTick ?? state.tick)}. All units safely
              halted. Restart requires Human Reset Authorization Code.
            </span>
          </div>
          <button
            onClick={onReset}
            className="px-3 py-1 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            Authorized Human Reset
          </button>
        </div>
      )}
    </header>
  );
};

