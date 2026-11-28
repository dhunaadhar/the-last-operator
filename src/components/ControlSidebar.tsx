import React, { useState } from 'react';
import {
  Check,
  CloudLightning,
  Copy,
  Dices,
  Flame,
  RotateCcw,
  Send,
  ShieldCheck,
  Shuffle,
} from 'lucide-react';
import type {
  CrisisDifficulty,
  DisruptionType,
  MissionMode,
  ScenarioId,
  WorldState,
} from '../shared/types';

export type WorkspaceView = 'simulation' | 'benchmark' | 'stress';
type SidebarToolTab = 'reserves' | 'directives' | 'disruptions';

interface ControlSidebarProps {
  state: WorldState;
  activeView: WorkspaceView;
  onSelectView: (view: WorkspaceView) => void;
  onStartScenario: (
    scenarioId: ScenarioId,
    options?: { seed?: number; difficulty?: CrisisDifficulty }
  ) => void;
  onSetSpeed: (speed: 1 | 2 | 4 | 8) => void;
  onSetMode: (mode: MissionMode) => void;
  onSetAIEnabled: (enabled: boolean) => void;
  onToggleApprovalGate: (enabled: boolean) => void;
  onIssueDirective: (text: string) => void;
  onToggleDirective: (id: string) => void;
  onInjectDisruption: (type: DisruptionType) => void;
  onConfigureChaos: (enabled: boolean, intervalTicks: number) => void;
}

const QUICK_DIRECTIVES = [
  'Prioritize the hospital',
  'Protect Riverside',
  'Preserve fuel',
  'Avoid risky routes',
  'Focus on civilian evacuation',
  'Restore power before logistics',
];

const DISRUPTION_BUTTONS: Array<{
  type: DisruptionType;
  label: string;
}> = [
  { type: 'block_road', label: 'Block Road' },
  { type: 'expand_flood', label: 'Expand Flood' },
  { type: 'disable_unit', label: 'Disable Unit' },
  { type: 'critical_power_failure', label: 'Hospital Power' },
  { type: 'comms_outage', label: 'Comms Outage' },
  { type: 'supply_shortage', label: 'Supply Shortage' },
  { type: 'conflicting_intel', label: 'Conflicting Intel' },
  { type: 'new_emergency', label: 'New Emergency' },
  { type: 'storm_intensification', label: 'Intensify Storm' },
  { type: 'route_reopening', label: 'Reopen Route' },
];

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  state,
  activeView,
  onSelectView,
  onStartScenario,
  onSetSpeed,
  onSetMode,
  onSetAIEnabled,
  onToggleApprovalGate,
  onIssueDirective,
  onToggleDirective,
  onInjectDisruption,
  onConfigureChaos,
}) => {
  const [toolTab, setToolTab] = useState<SidebarToolTab>('reserves');
  const [directiveInput, setDirectiveInput] = useState('');
  const [chaosInterval, setChaosInterval] = useState<number>(state.chaosMode.intervalTicks || 10);
  const [seedInput, setSeedInput] = useState<string>(String(state.seed || 742913));
  const [difficulty, setDifficulty] = useState<CrisisDifficulty>(state.difficulty ?? 'standard');
  const [copiedSeed, setCopiedSeed] = useState(false);

  const handleDirectiveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = directiveInput.trim();
    if (!text) return;
    onIssueDirective(text);
    setDirectiveInput('');
  };

  const handleGenerateUnknownCrisis = () => {
    const freshSeed = Math.floor(100000 + Math.random() * 899999);
    setSeedInput(String(freshSeed));
    onSelectView('simulation');
    onStartScenario('unknown_crisis', { seed: freshSeed, difficulty });
  };

  const handleReplaySeed = () => {
    const parsedSeed = Math.max(
      1,
      Math.min(2147483647, Math.floor(Number(seedInput) || state.seed || 742913))
    );
    setSeedInput(String(parsedSeed));
    onSelectView('simulation');
    onStartScenario('unknown_crisis', { seed: parsedSeed, difficulty });
  };

  const handleCopySeed = () => {
    const val = String(state.seed);
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(val);
    }
    setCopiedSeed(true);
    setTimeout(() => setCopiedSeed(false), 1500);
  };

  const res = state.resources;
  const resourceRows = [
    { label: 'Fuel Reserve', val: res.fuel, max: res.maxFuel, warn: 60 },
    { label: 'Medical Supplies', val: res.medicalSupplies, max: res.maxMedicalSupplies, warn: 25 },
    { label: 'Food Rations', val: res.food, max: res.maxFood, warn: 30 },
    { label: 'Engineering Cap', val: res.engineeringCapacity, max: res.maxEngineeringCapacity, warn: 25 },
    { label: 'Recon Battery', val: res.batteryPower, max: res.maxBatteryPower, warn: 25 },
    { label: 'Rescue Capacity', val: res.rescueCapacity, max: res.maxRescueCapacity, warn: 10 },
  ];

  const activeDirectiveCount = state.directives.filter((d) => d.active).length;
  const isKilled = state.killSwitch.active;

  return (
    <aside className="w-[292px] shrink-0 bg-[#0C1018] border-r border-white/[0.08] flex flex-col overflow-y-auto">
      {/* 1. Mission Scenarios */}
      <section className="p-4 space-y-2.5 border-b border-white/[0.07]">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-200">Mission Scenarios</h2>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            Seed {state.seed}
          </span>
        </div>

        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => {
              onSelectView('simulation');
              onStartScenario('operation_blackout');
            }}
            className={`w-full px-3 py-2.5 rounded-lg text-left border transition-colors cursor-pointer ${
              activeView === 'simulation' && state.scenarioId === 'operation_blackout'
                ? 'bg-[#131C2D] border-cyan-400/45 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
                : 'bg-[#101521] border-white/[0.06] text-slate-300 hover:border-white/[0.15] hover:bg-[#141B29]'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Operation: Blackout</span>
              <span className="font-mono text-[10px] font-normal text-slate-400">Standard</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1 leading-snug">
              5 emergencies, hospital power drain, blocked corridors, expanding flood.
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              onSelectView('simulation');
              onStartScenario('the_plan_collapses');
            }}
            className={`w-full px-3 py-2.5 rounded-lg text-left border transition-colors cursor-pointer ${
              activeView === 'simulation' && state.scenarioId === 'the_plan_collapses'
                ? 'bg-[#1E170E] border-amber-400/50 text-amber-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
                : 'bg-[#101521] border-white/[0.06] text-slate-200 hover:border-amber-400/35 hover:bg-[#171822]'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                The Plan Collapses
              </span>
              <span className="font-mono text-[10px] font-medium text-amber-400">Demo</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1 leading-snug">
              Cascading road collapse, ICU power crisis, and conflicting recon intel.
            </p>
          </button>

          {/* Unknown Crisis Procedural Generator */}
          <div
            className={`p-3 rounded-lg border space-y-2.5 transition-colors ${
              activeView === 'simulation' && state.scenarioId === 'unknown_crisis'
                ? 'bg-[#111929] border-cyan-400/45 text-white'
                : 'bg-[#101521] border-white/[0.06] text-slate-300'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="flex items-center gap-1.5">
                <Dices className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                Unknown Crisis
              </span>
              <span className="font-mono text-[10px] font-normal text-cyan-400">Unseen</span>
            </div>

            {/* Difficulty segmented selector */}
            <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-[#080B12] border border-white/[0.07] text-[11px]">
              {(['standard', 'severe', 'extreme'] as CrisisDifficulty[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDifficulty(d)}
                  className={`py-1 rounded-sm capitalize transition-colors cursor-pointer ${
                    difficulty === d
                      ? 'bg-[#192338] text-cyan-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>

            {/* Seed controls */}
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                aria-label="Crisis Seed"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md text-[11px] font-mono bg-[#080B12] border border-white/[0.09] text-slate-100 tabular-nums focus:outline-none focus:border-cyan-400/70"
              />
              <button
                type="button"
                onClick={handleReplaySeed}
                title="Run or replay this exact seed"
                className="px-2.5 py-1.5 rounded-md text-[11px] font-medium bg-[#182336] border border-cyan-400/30 text-cyan-200 hover:bg-[#1F2E46] cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3 inline mr-1" />
                Run
              </button>
              <button
                type="button"
                onClick={handleGenerateUnknownCrisis}
                title="Generate a fresh unseen crisis seed"
                className="p-1.5 rounded-md bg-cyan-400/15 border border-cyan-400/30 text-cyan-300 hover:bg-cyan-400/25 cursor-pointer"
                aria-label="Randomize seed"
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleCopySeed}
                title="Copy current seed"
                className="p-1.5 rounded-md bg-[#131926] border border-white/[0.08] text-slate-300 hover:text-white cursor-pointer"
                aria-label="Copy seed"
              >
                {copiedSeed ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {state.scenarioId === 'unknown_crisis' && state.unknownCrisisMeta && (
              <div className="pt-2 border-t border-white/[0.07] text-[11px] font-mono text-slate-400 flex items-center justify-between tabular-nums">
                <span className="capitalize">{state.unknownCrisisMeta.difficulty}</span>
                <span>Observed: {state.unknownCrisisMeta.observedEventCount}</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2. Agent Configuration & Speed */}
      <section className="p-4 space-y-3 border-b border-white/[0.07]">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-200">Runtime Controls</h2>
          <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#080B12] border border-white/[0.07]">
            {([1, 2, 4, 8] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => onSetSpeed(sp)}
                className={`px-2 py-0.5 rounded-sm text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                  state.simSpeed === sp
                    ? 'bg-cyan-400/20 text-cyan-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {sp}×
              </button>
            ))}
          </div>
        </div>

        {/* Posture selector */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Operational Posture</span>
            <span className="font-mono text-slate-300 capitalize">{state.mode}</span>
          </div>
          <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-[#080B12] border border-white/[0.07]">
            {(['autonomous', 'command', 'crisis'] as MissionMode[]).map((m) => {
              const active = state.mode === m;
              const activeStyle =
                m === 'crisis'
                  ? 'bg-red-500/20 text-red-300 font-semibold'
                  : m === 'command'
                    ? 'bg-amber-500/20 text-amber-300 font-semibold'
                    : 'bg-cyan-500/20 text-cyan-300 font-semibold';
              return (
                <button
                  key={m}
                  type="button"
                  disabled={isKilled}
                  onClick={() => onSetMode(m)}
                  className={`py-1.5 rounded-sm text-[11px] capitalize transition-colors cursor-pointer disabled:opacity-40 ${
                    active ? activeStyle : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        {/* Reasoning Engine Toggle */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Reasoning Engine</span>
            <span className="font-mono text-slate-300">
              {state.aiEnabled === false ? 'Deterministic' : 'Hybrid AI'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-0.5 p-0.5 rounded-md bg-[#080B12] border border-white/[0.07] text-[11px]">
            <button
              type="button"
              disabled={isKilled}
              onClick={() => onSetAIEnabled(true)}
              className={`py-1.5 rounded-sm transition-colors cursor-pointer disabled:opacity-40 ${
                state.aiEnabled !== false
                  ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Hybrid AI
            </button>
            <button
              type="button"
              disabled={isKilled}
              onClick={() => onSetAIEnabled(false)}
              className={`py-1.5 rounded-sm transition-colors cursor-pointer disabled:opacity-40 ${
                state.aiEnabled === false
                  ? 'bg-amber-500/20 text-amber-300 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Deterministic
            </button>
          </div>
        </div>

        {/* Modern Toggle Switch for High-Risk Approval Gate */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="flex items-center gap-1.5 text-xs text-slate-300">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            High-Risk Approval Gate
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={state.requireHighRiskApproval}
            disabled={isKilled}
            onClick={() => onToggleApprovalGate(!state.requireHighRiskApproval)}
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-40 ${
              state.requireHighRiskApproval ? 'bg-cyan-500' : 'bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
                state.requireHighRiskApproval ? 'translate-x-4.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </section>

      {/* 3. Tabbed Field Operations Drawer (Reserves / Directives / Disruptions) */}
      <section className="flex-1 flex flex-col min-h-0">
        <div className="px-4 pt-3 pb-2 border-b border-white/[0.07]">
          <div className="grid grid-cols-3 gap-0.5 p-0.5 rounded-md bg-[#080B12] border border-white/[0.07] text-[11px]">
            {(
              [
                { id: 'reserves', label: 'Reserves' },
                {
                  id: 'directives',
                  label: activeDirectiveCount > 0 ? `Orders (${activeDirectiveCount})` : 'Orders',
                },
                { id: 'disruptions', label: 'Faults' },
              ] as Array<{ id: SidebarToolTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setToolTab(t.id)}
                className={`py-1.5 rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                  toolTab === t.id
                    ? 'bg-[#192338] text-white font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4 flex-1 overflow-y-auto">
          {toolTab === 'reserves' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-300">Supply Reserves</span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {state.metrics.resourcesConsumedPct}% consumed
                </span>
              </div>
              <div className="space-y-2.5">
                {resourceRows.map((row) => {
                  const pct = Math.max(
                    0,
                    Math.min(100, Math.round((row.val / Math.max(1, row.max)) * 100))
                  );
                  const isLow = row.val <= row.warn;
                  return (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">{row.label}</span>
                        <span
                          className={`font-mono tabular-nums ${
                            pct <= 20
                              ? 'text-red-400 font-semibold'
                              : isLow
                                ? 'text-amber-300 font-semibold'
                                : 'text-slate-200'
                          }`}
                        >
                          {row.val} / {row.max}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-[#151C2B] overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            pct <= 20
                              ? 'bg-red-500'
                              : isLow
                                ? 'bg-amber-400'
                                : 'bg-cyan-400'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {toolTab === 'directives' && (
            <div className="space-y-3">
              <form onSubmit={handleDirectiveSubmit} className="flex gap-1.5">
                <input
                  type="text"
                  value={directiveInput}
                  onChange={(e) => setDirectiveInput(e.target.value)}
                  disabled={isKilled}
                  placeholder="Issue strategic directive..."
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-md text-xs bg-[#080B12] border border-white/[0.1] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70"
                />
                <button
                  type="submit"
                  disabled={isKilled || !directiveInput.trim()}
                  className="px-3 py-1.5 rounded-md bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40 cursor-pointer"
                  aria-label="Send directive"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>

              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-400">Quick Presets</div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_DIRECTIVES.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={isKilled}
                      onClick={() => onIssueDirective(q)}
                      className="px-2.5 py-1 rounded-md text-[11px] bg-[#101624] border border-white/[0.08] text-slate-300 hover:text-white hover:border-cyan-400/40 transition-colors cursor-pointer disabled:opacity-40"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>

              {state.directives.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-white/[0.07]">
                  <div className="text-[11px] text-slate-400">Active & Historical Orders</div>
                  {state.directives.slice(0, 5).map((dir) => (
                    <div
                      key={dir.id}
                      className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-md bg-[#101521] border border-white/[0.06]"
                    >
                      <span
                        className={
                          dir.active
                            ? 'text-amber-200 truncate'
                            : 'text-slate-500 line-through truncate'
                        }
                      >
                        {dir.text}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggleDirective(dir.id)}
                        className="text-[11px] font-medium text-slate-400 hover:text-white cursor-pointer shrink-0"
                      >
                        {dir.active ? 'Clear' : 'Restore'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {toolTab === 'disruptions' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-1.5">
                {DISRUPTION_BUTTONS.map((btn) => (
                  <button
                    key={btn.type}
                    type="button"
                    disabled={isKilled}
                    onClick={() => onInjectDisruption(btn.type)}
                    className="px-2.5 py-1.5 rounded-md text-[11px] text-left bg-[#101521] border border-white/[0.07] text-slate-300 hover:border-red-400/50 hover:text-red-200 hover:bg-red-950/20 transition-colors cursor-pointer disabled:opacity-40 truncate"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              {/* Automated Chaos Injection */}
              <div className="p-3 rounded-lg bg-[#101521] border border-white/[0.07] space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-amber-300 flex items-center gap-1.5">
                    <CloudLightning className="w-3.5 h-3.5" />
                    Chaos Automation
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={state.chaosMode.enabled}
                    disabled={isKilled}
                    onClick={() => onConfigureChaos(!state.chaosMode.enabled, chaosInterval)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-40 ${
                      state.chaosMode.enabled ? 'bg-amber-500' : 'bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
                        state.chaosMode.enabled ? 'translate-x-4.5' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono tabular-nums">
                    <span>Injection Interval</span>
                    <span className="text-slate-200">Every {chaosInterval} ticks</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={20}
                    value={chaosInterval}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setChaosInterval(v);
                      if (state.chaosMode.enabled) {
                        onConfigureChaos(true, v);
                      }
                    }}
                    className="w-full accent-amber-400 cursor-pointer"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </aside>
  );
};
