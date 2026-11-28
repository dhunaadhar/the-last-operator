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
import type { WorkspaceView } from './ControlSidebar';

interface HeaderBarProps {
  state: WorldState;
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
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
  activeView,
  onSelectView,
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
      : state.agentState === 'MISSION_FAILED'
        ? 'text-red-400'
        : state.agentState === 'REPLANNING' || state.agentState === 'RECOVERING'
          ? 'text-amber-400'
          : state.running && !state.paused
            ? 'text-cyan-400'
            : 'text-slate-400';

  const aiDisabledByOperator = state.aiEnabled === false;
  const aiIsLive =
    !aiDisabledByOperator && state.aiStatus.mode === 'gemini_hybrid' && state.aiStatus.available;
  const aiLabel = aiDisabledByOperator
    ? 'Deterministic'
    : aiIsLive
      ? 'Hybrid AI'
      : 'Fallback';

  const aiTooltip = aiDisabledByOperator
    ? 'Deterministic Engine (AI disabled by operator)'
    : aiIsLive
      ? 'Gemini Hybrid AI active'
      : 'Deterministic Fallback (Gemini API unavailable)';

  const aiTone = aiIsLive ? 'text-cyan-300' : 'text-amber-300';

  return (
    <header className="w-full bg-[#0B0F17] border-b border-white/[0.08] shrink-0 z-20">
      <div className="h-14 flex items-center justify-between gap-3 px-4 lg:px-5">
        {/* Zone 1: Brand Wordmark + Primary Workspace Navigation */}
        <div className="flex items-center gap-3.5 shrink-0">
          <button
            type="button"
            onClick={() => onSelectView('simulation')}
            className="flex items-center gap-2.5 text-left group cursor-pointer shrink-0"
          >
            <svg
              viewBox="0 0 28 28"
              className="w-7 h-7 shrink-0"
              aria-hidden="true"
            >
              <rect
                x="1"
                y="1"
                width="26"
                height="26"
                rx="6"
                fill="#0F172A"
                stroke="#22D3EE"
                strokeOpacity="0.45"
                strokeWidth="1.25"
              />
              <path
                d="M7.5 9.5h13M14 9.5v9.5M9.5 19h9"
                stroke="#22D3EE"
                strokeWidth="2"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
            <span className="text-[14px] font-bold tracking-[0.03em] text-white whitespace-nowrap group-hover:text-cyan-200 transition-colors">
              The Last Operator
            </span>
          </button>

          <div className="h-5 w-px bg-white/[0.08] hidden sm:block shrink-0" aria-hidden="true" />

          <nav
            aria-label="Primary Workspace"
            className="hidden sm:flex items-center gap-1 text-xs font-medium shrink-0"
          >
            {(
              [
                { id: 'simulation', label: 'Command Map' },
                { id: 'benchmark', label: 'Benchmark' },
                { id: 'stress', label: 'Stress Suite' },
              ] as Array<{ id: WorkspaceView; label: string }>
            ).map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectView(item.id)}
                  className={`px-2.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white/[0.08] text-white font-semibold'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Zone 2: Quiet Unboxed Live Operational Telemetry */}
        <div
          className="hidden xl:flex items-center gap-2 text-xs font-mono tabular-nums whitespace-nowrap text-slate-400 min-w-0 overflow-hidden"
          title={aiTooltip}
        >
          <span className={`font-semibold truncate ${statusTone}`}>
            {state.agentState.replace(/_/g, ' ')}
          </span>
          <span className="text-slate-700" aria-hidden="true">·</span>
          <span className="shrink-0">
            <span className="text-white font-medium">{formatSimClock(state.tick)}</span>
            <span className="hidden 2xl:inline text-slate-500 ml-1">
              ({state.tick}/{state.maxTicks})
            </span>
          </span>
          <span className="text-slate-700 hidden 2xl:inline" aria-hidden="true">·</span>
          <span className={`hidden 2xl:inline shrink-0 ${aiTone}`}>{aiLabel}</span>
          <span className="text-slate-700 hidden 2xl:inline" aria-hidden="true">·</span>
          <span className="hidden 2xl:inline text-slate-500 shrink-0">{wallClock}</span>
          {connectionLost && (
            <>
              <span className="text-slate-700" aria-hidden="true">·</span>
              <span className="text-amber-400 font-semibold shrink-0">Reconnecting</span>
            </>
          )}
        </div>

        {/* Zone 3: Mission Execution & Safety Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Primary Simulation Playback Group */}
          <div className="flex items-center gap-1.5">
            {!state.running && !isKilled && !isFinished ? (
              <button
                type="button"
                onClick={onStart}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-cyan-400 text-slate-950 hover:bg-cyan-300 shadow-sm shadow-cyan-500/20 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Start Mission
              </button>
            ) : state.paused && !isKilled ? (
              <button
                type="button"
                onClick={onResume}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-semibold bg-cyan-400 text-slate-950 hover:bg-cyan-300 shadow-sm shadow-cyan-500/20 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Resume
              </button>
            ) : !isKilled && !isFinished ? (
              <button
                type="button"
                onClick={onPause}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#151C2B] text-slate-100 border border-white/[0.1] hover:bg-[#1C2538] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Pause className="w-3.5 h-3.5" />
                Pause
              </button>
            ) : null}

            {!isKilled && !isFinished && (
              <button
                type="button"
                onClick={onSkipEvent}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[#121825] text-amber-300 border border-white/[0.08] hover:border-amber-400/40 hover:bg-[#192030] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                title="Advance simulation to the next scheduled disruption event"
              >
                <FastForward className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Next Event</span>
              </button>
            )}

            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-[#121825] text-slate-300 border border-white/[0.08] hover:text-white hover:bg-[#192030] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title={
                isKilled
                  ? 'Requires Kill Switch Reset Authorization Code'
                  : 'Reset mission to initial state'
              }
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Reset</span>
            </button>
          </div>

          <div className="h-5 w-px bg-white/[0.08] mx-0.5 hidden md:block" aria-hidden="true" />

          {/* Utility Actions */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onOpenReport}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="Open End-of-Mission Report"
            >
              <FileText className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden lg:inline">Report</span>
            </button>

            <button
              type="button"
              onClick={onOpenSecurity}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title={`Operator Security (${operatorLoginId})`}
            >
              <Shield className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden xl:inline">{operatorLoginId}</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center justify-center p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
              title="Sign out and lock console"
              aria-label="Sign out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Dedicated Hardware-Style Emergency Kill Switch */}
          <button
            type="button"
            onClick={onEmergencyStop}
            disabled={isKilled}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold tracking-wide transition-colors whitespace-nowrap shrink-0 ${
              isKilled
                ? 'bg-red-950/90 text-red-300 border border-red-700/80 cursor-not-allowed'
                : 'bg-red-600 text-white hover:bg-red-500 border border-red-400/40 shadow-sm shadow-red-600/25 cursor-pointer'
            }`}
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            {isKilled ? 'Stopped' : 'Emergency Stop'}
          </button>
        </div>
      </div>

      {/* Unmistakable Kill Switch Active Confirmation Banner */}
      {isKilled && (
        <div className="px-5 py-2.5 bg-red-950/95 border-t border-red-700/70 flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-3 text-red-100">
            <OctagonAlert className="w-4 h-4 text-red-400 shrink-0" />
            <span className="font-mono font-semibold text-red-200">
              EMERGENCY KILL SWITCH ENGAGED
            </span>
            <span className="text-red-200/85">
              {state.killSwitch.reason} — Autonomous execution terminated at{' '}
              {formatSimClock(state.killSwitch.activatedAtTick ?? state.tick)}. All units safely
              halted. Restart requires Human Reset Authorization Code.
            </span>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="px-3.5 py-1.5 rounded-md text-xs font-semibold bg-red-600 hover:bg-red-500 text-white transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            Authorized Human Reset
          </button>
        </div>
      )}
    </header>
  );
};
