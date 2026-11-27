import React, { useState } from 'react';
import {
  AlertTriangle,
  CloudLightning,
  Flame,
  RadioTower,
  Send,
  ShieldCheck,
  Truck,
  Waves,
  ZapOff,
} from 'lucide-react';
import type {
  DisruptionType,
  MissionMode,
  ScenarioId,
  WorldState,
} from '../shared/types';

interface ControlSidebarProps {
  state: WorldState;
  onStartScenario: (scenarioId: ScenarioId) => void;
  onSetSpeed: (speed: 1 | 2 | 4 | 8) => void;
  onSetMode: (mode: MissionMode) => void;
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
  { type: 'critical_power_failure', label: 'Hospital Power Crisis' },
  { type: 'comms_outage', label: 'Comms Outage' },
  { type: 'supply_shortage', label: 'Supply Shortage' },
  { type: 'conflicting_intel', label: 'Conflicting Intel' },
  { type: 'new_emergency', label: 'New Emergency' },
  { type: 'storm_intensification', label: 'Intensify Storm' },
];

export const ControlSidebar: React.FC<ControlSidebarProps> = ({
  state,
  onStartScenario,
  onSetSpeed,
  onSetMode,
  onToggleApprovalGate,
  onIssueDirective,
  onToggleDirective,
  onInjectDisruption,
  onConfigureChaos,
}) => {
  const [directiveInput, setDirectiveInput] = useState('');
  const [chaosInterval, setChaosInterval] = useState<number>(state.chaosMode.intervalTicks || 10);

  const handleDirectiveSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = directiveInput.trim();
    if (!text) return;
    onIssueDirective(text);
    setDirectiveInput('');
  };

  const res = state.resources;
  const resourceRows = [
    { label: 'Fuel Reserve', val: res.fuel, max: res.maxFuel, warn: 60 },
    { label: 'Medical Supplies', val: res.medicalSupplies, max: res.maxMedicalSupplies, warn: 25 },
    { label: 'Food Rations', val: res.food, max: res.maxFood, warn: 30 },
    { label: 'Engineering Cap', val: res.engineeringCapacity, max: res.maxEngineeringCapacity, warn: 25 },
    { label: 'Recon Battery', val: res.batteryPower, max: res.maxBatteryPower, warn: 25 },
    { label: 'Rescue Cap', val: res.rescueCapacity, max: res.maxRescueCapacity, warn: 10 },
  ];

  const isKilled = state.killSwitch.active;

  return (
    <aside className="w-[304px] shrink-0 bg-[#0D1017] border-r border-[#1E2534] flex flex-col overflow-y-auto divide-y divide-[#1A2130]">
      {/* 1. Mission Scenario & Speed */}
      <section className="p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-200 tracking-wide">
            Mission Scenario
          </h2>
          <span className="text-[11px] font-mono text-slate-500">
            SEED {state.seed}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-1.5">
          <button
            onClick={() => onStartScenario('operation_blackout')}
            className={`px-3 py-2 text-left border transition-colors cursor-pointer ${
              state.scenarioId === 'operation_blackout'
                ? 'bg-[#141D2D] border-cyan-500/60 text-white'
                : 'bg-[#111520] border-[#1F2737] text-slate-300 hover:border-slate-600'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Operation: Blackout</span>
              <span className="font-mono text-[10px] text-slate-400">DEFAULT</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
              5 emergencies, hospital backup drain, 2 blocked roads, expanding flood.
            </p>
          </button>

          <button
            onClick={() => onStartScenario('the_plan_collapses')}
            className={`px-3 py-2 text-left border transition-colors cursor-pointer ${
              state.scenarioId === 'the_plan_collapses'
                ? 'bg-[#211A10] border-amber-500/70 text-amber-100'
                : 'bg-[#14161D] border-amber-500/30 text-amber-200 hover:border-amber-500/60'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-amber-400" />
                The Plan Collapses
              </span>
              <span className="font-mono text-[10px] text-amber-400">LIVE DEMO</span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
              Cascading road collapse, ICU power crisis, and intel conflict requiring live replanning.
            </p>
          </button>
        </div>

        {/* Simulation Speed */}
        <div className="flex items-center justify-between pt-1">
          <span className="text-[11px] font-medium text-slate-400">Sim Speed</span>
          <div className="flex items-center border border-[#232B3D] bg-[#0A0D13]">
            {([1, 2, 4, 8] as const).map((sp) => (
              <button
                key={sp}
                onClick={() => onSetSpeed(sp)}
                className={`px-2.5 py-1 text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
                  state.simSpeed === sp
                    ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {sp}×
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 2. Operational Mode & Safety Gate */}
      <section className="p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-200 tracking-wide">
            Operational Posture
          </h2>
          <span className="text-[11px] font-mono text-slate-500 uppercase">
            {state.mode}
          </span>
        </div>

        <div className="grid grid-cols-3 border border-[#232B3D] bg-[#0A0D13]">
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
                disabled={isKilled}
                onClick={() => onSetMode(m)}
                className={`py-1.5 text-[11px] capitalize transition-colors cursor-pointer ${
                  active ? activeStyle : 'text-slate-400 hover:text-white'
                }`}
              >
                {m}
              </button>
            );
          })}
        </div>

        <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300 cursor-pointer pt-0.5">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Require Approval for High-Risk Ops
          </span>
          <input
            type="checkbox"
            checked={state.requireHighRiskApproval}
            onChange={(e) => onToggleApprovalGate(e.target.checked)}
            className="accent-cyan-500 cursor-pointer"
          />
        </label>
      </section>

      {/* 3. Live Resource Telemetry */}
      <section className="p-3.5 space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-200 tracking-wide">
            Resource Reserves
          </h2>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {state.metrics.resourcesConsumedPct}% USED
          </span>
        </div>

        <div className="space-y-2">
          {resourceRows.map((row) => {
            const pct = Math.max(0, Math.min(100, Math.round((row.val / Math.max(1, row.max)) * 100)));
            const isLow = row.val <= row.warn;
            return (
              <div key={row.label} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">{row.label}</span>
                  <span
                    className={`font-mono tabular-nums ${
                      isLow ? 'text-amber-400 font-semibold' : 'text-slate-200'
                    }`}
                  >
                    {row.val}/{row.max}
                  </span>
                </div>
                <div className="w-full h-1.5 bg-[#171D2A] overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      pct <= 20
                        ? 'bg-red-500'
                        : isLow
                          ? 'bg-amber-500'
                          : 'bg-cyan-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Commander Directives (Command Mode) */}
      <section className="p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-200 tracking-wide">
            Commander Directives
          </h2>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            {state.directives.filter((d) => d.active).length} ACTIVE
          </span>
        </div>

        <form onSubmit={handleDirectiveSubmit} className="flex gap-1.5">
          <input
            type="text"
            value={directiveInput}
            onChange={(e) => setDirectiveInput(e.target.value)}
            disabled={isKilled}
            placeholder="Issue strategic directive..."
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#090B10] border border-[#232B3D] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
          />
          <button
            type="submit"
            disabled={isKilled || !directiveInput.trim()}
            className="px-2.5 py-1.5 bg-[#182131] border border-[#28354D] text-cyan-300 hover:bg-[#1E2A3F] disabled:opacity-40 cursor-pointer"
            aria-label="Send directive"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="flex flex-wrap gap-1">
          {QUICK_DIRECTIVES.map((q) => (
            <button
              key={q}
              disabled={isKilled}
              onClick={() => onIssueDirective(q)}
              className="px-2 py-1 text-[10px] bg-[#121722] border border-[#212A3C] text-slate-300 hover:text-white hover:border-cyan-500/50 transition-colors cursor-pointer disabled:opacity-40"
            >
              {q}
            </button>
          ))}
        </div>

        {state.directives.length > 0 && (
          <div className="space-y-1 pt-1">
            {state.directives.slice(0, 4).map((dir) => (
              <div
                key={dir.id}
                className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 bg-[#101520] border border-[#1E2738]"
              >
                <span
                  className={
                    dir.active ? 'text-amber-200 truncate' : 'text-slate-500 line-through truncate'
                  }
                >
                  {dir.text}
                </span>
                <button
                  onClick={() => onToggleDirective(dir.id)}
                  className="text-[10px] font-mono text-slate-400 hover:text-white cursor-pointer shrink-0"
                >
                  {dir.active ? 'CLEAR' : 'RESTORE'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 5. Dynamic Disruption Injector & Chaos Mode */}
      <section className="p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-200 tracking-wide">
            Event Injection
          </h2>
          <span className="text-[11px] font-mono text-slate-500">
            LIVE DISRUPTIONS
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {DISRUPTION_BUTTONS.map((btn) => (
            <button
              key={btn.type}
              disabled={isKilled}
              onClick={() => onInjectDisruption(btn.type)}
              className="px-2 py-1.5 text-[11px] text-left bg-[#131722] border border-[#232B3D] text-slate-300 hover:border-red-500/60 hover:text-red-200 transition-colors cursor-pointer disabled:opacity-40 truncate"
            >
              {btn.label}
            </button>
          ))}
        </div>

        {/* Chaos Injection Automated Disruptor */}
        <div className="pt-2 border-t border-[#1A2130] space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-amber-300 flex items-center gap-1.5">
              <CloudLightning className="w-3.5 h-3.5" />
              Chaos Injection
            </span>
            <button
              disabled={isKilled}
              onClick={() => onConfigureChaos(!state.chaosMode.enabled, chaosInterval)}
              className={`px-2 py-0.5 font-mono text-[10px] border cursor-pointer ${
                state.chaosMode.enabled
                  ? 'bg-amber-500/20 border-amber-500 text-amber-300 font-semibold'
                  : 'bg-[#121620] border-[#263044] text-slate-400 hover:text-white'
              }`}
            >
              {state.chaosMode.enabled ? 'ACTIVE' : 'ENABLE'}
            </button>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
            <span>Interval: every {chaosInterval} ticks</span>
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
              className="w-24 accent-amber-500 cursor-pointer"
            />
          </div>
        </div>
      </section>
    </aside>
  );
};
