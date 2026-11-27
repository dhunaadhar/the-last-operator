import React, { useMemo } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Compass,
  Cross,
  Factory,
  Home,
  Package,
  Radio,
  ShieldAlert,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import type {
  AgentState,
  District,
  Incident,
  OperationalUnit,
  RouteEdge,
  WorldState,
} from '../shared/types';

export type SelectedEntity =
  | { kind: 'unit'; id: string }
  | { kind: 'incident'; id: string }
  | { kind: 'district'; id: string }
  | { kind: 'route'; id: string }
  | null;

interface CityMapProps {
  state: WorldState;
  selected: SelectedEntity;
  onSelect: (entity: SelectedEntity) => void;
}

const STATE_MACHINE_FLOW: AgentState[] = [
  'OBSERVING',
  'ASSESSING',
  'PLANNING',
  'EXECUTING',
  'VERIFYING',
  'REPLANNING',
  'RECOVERING',
];

function getUnitCoords(
  unit: OperationalUnit,
  districts: Record<string, District>,
  indexOffset: number
): { x: number; y: number } {
  const from = districts[unit.fromDistrictId] ?? districts[unit.currentDistrictId];
  const to = unit.toDistrictId ? districts[unit.toDistrictId] : null;
  if (unit.status === 'en_route' && from && to) {
    const t = Math.max(0, Math.min(1, unit.edgeProgress));
    return {
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
    };
  }
  const base = districts[unit.currentDistrictId];
  if (!base) return { x: 500, y: 300 };
  // Offset idle/operating units cleanly around district perimeter so they never stack invisibly
  const angle = (indexOffset * 1.25) - 0.6;
  const radius = 38;
  return {
    x: base.x + Math.cos(angle) * radius,
    y: base.y + Math.sin(angle) * radius,
  };
}

function getUnitColor(type: OperationalUnit['type'], status: OperationalUnit['status']): string {
  if (status === 'disabled' || status === 'unavailable') return '#EF4444';
  switch (type) {
    case 'rescue':
      return '#06B6D4';
    case 'medical':
      return '#10B981';
    case 'logistics':
      return '#F59E0B';
    case 'engineering':
      return '#38BDF8';
    case 'recon':
      return '#A78BFA';
  }
}

function getDistrictBorderColor(dist: District): string {
  if (dist.riskLevel === 'critical') return '#EF4444';
  if (dist.riskLevel === 'high') return '#F59E0B';
  if (dist.infrastructureHealth >= 85 && dist.riskLevel === 'low') return '#10B981';
  return '#334155';
}

export const CityMap: React.FC<CityMapProps> = ({ state, selected, onSelect }) => {
  const districts = Object.values(state.districts);
  const routes = Object.values(state.routes);
  const units = Object.values(state.units);
  const incidents = Object.values(state.incidents);

  // Determine which route edges are currently part of an active unit trajectory or planned path
  const activeEdgeIds = useMemo(() => {
    const set = new Set<string>();
    for (const u of units) {
      if (u.activeEdgeId) set.add(u.activeEdgeId);
    }
    for (const act of state.currentPlan.actions) {
      if (act.status === 'planned' || act.status === 'executing') {
        for (let i = 0; i < act.routePath.length - 1; i++) {
          const a = act.routePath[i];
          const b = act.routePath[i + 1];
          const r = routes.find(
            (e) => (e.from === a && e.to === b) || (e.from === b && e.to === a)
          );
          if (r) set.add(r.id);
        }
      }
    }
    return set;
  }, [units, state.currentPlan.actions, routes]);

  const incidentsByDistrict = useMemo(() => {
    const map: Record<string, Incident[]> = {};
    for (const inc of incidents) {
      if (!map[inc.districtId]) map[inc.districtId] = [];
      map[inc.districtId].push(inc);
    }
    return map;
  }, [incidents]);

  const unitPositions = useMemo(() => {
    const districtCounters: Record<string, number> = {};
    return units.map((u) => {
      const idx = districtCounters[u.currentDistrictId] ?? 0;
      districtCounters[u.currentDistrictId] = idx + 1;
      return {
        unit: u,
        pos: getUnitCoords(u, state.districts, idx),
      };
    });
  }, [units, state.districts]);

  return (
    <div className="flex flex-col h-full bg-[#0A0D13] border-r border-[#1E2534] min-h-0">
      {/* Agent State Machine Strip */}
      <div className="flex items-center justify-between gap-4 px-4 py-2 bg-[#0E121B] border-b border-[#1E2534] text-[11px] font-mono overflow-x-auto shrink-0">
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-slate-500 mr-1">AGENT LOOP</span>
          {STATE_MACHINE_FLOW.map((st, idx) => {
            const active = state.agentState === st;
            const tone = active
              ? st === 'REPLANNING' || st === 'RECOVERING'
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/60'
                : 'bg-cyan-500/20 text-cyan-300 border-cyan-500/60'
              : 'text-slate-500 border-transparent';
            return (
              <React.Fragment key={st}>
                <span className={`px-1.5 py-0.5 border ${tone}`}>
                  {st}
                </span>
                {idx < STATE_MACHINE_FLOW.length - 1 && (
                  <span className="text-slate-700" aria-hidden="true">→</span>
                )}
              </React.Fragment>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
          <span>VESPER SECTOR</span>
          <span className="text-slate-600">·</span>
          <span>STORM CAT {state.stormIntensity}/5</span>
          <span className="text-slate-600">·</span>
          <span>PLAN v{state.currentPlan.version}</span>
          <span className="text-slate-600">·</span>
          <span>CYCLE #{state.agentCycle}</span>
        </div>
      </div>

      {/* Main Interactive Tactical Map Stage */}
      <div className="relative flex-1 min-h-[340px] overflow-hidden bg-[#080B10]">
        <svg
          viewBox="0 0 1000 620"
          className="w-full h-full select-none"
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="Vesper City Emergency Operations Tactical Map"
        >
          <defs>
            <pattern id="vesper-grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path
                d="M 40 0 L 0 0 0 40"
                fill="none"
                stroke="#151C28"
                strokeWidth="0.75"
              />
            </pattern>
            <radialGradient id="flood-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.28" />
              <stop offset="70%" stopColor="#0284C7" stopOpacity="0.10" />
              <stop offset="100%" stopColor="#0284C7" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Tactical Grid Canvas */}
          <rect width="1000" height="620" fill="url(#vesper-grid)" />

          {/* Stylized Vesper River along western-southern basin */}
          <path
            d="M 75,0 C 120,90 85,180 70,295 C 55,405 115,495 180,555 C 235,605 290,620 355,620"
            fill="none"
            stroke="#0C253A"
            strokeWidth="36"
            strokeLinecap="round"
          />
          <path
            d="M 75,0 C 120,90 85,180 70,295 C 55,405 115,495 180,555 C 235,605 290,620 355,620"
            fill="none"
            stroke="#0E3A5C"
            strokeWidth="2"
            strokeDasharray="6 6"
          />
          <text
            x="44"
            y="435"
            fill="#1E4E73"
            fontSize="10"
            fontFamily="IBM Plex Mono, monospace"
            letterSpacing="2"
            transform="rotate(-76 44 435)"
          >
            VESPER RIVER BASIN
          </text>

          {/* Expanding Flood Risk Zones */}
          {districts
            .filter((d) => d.floodLevel >= 30)
            .map((d) => {
              const radius = 38 + d.floodLevel * 0.72;
              return (
                <g key={`flood-${d.id}`}>
                  <circle cx={d.x} cy={d.y} r={radius} fill="url(#flood-glow)" />
                  <circle
                    cx={d.x}
                    cy={d.y}
                    r={radius * 0.85}
                    fill="none"
                    stroke="#0284C7"
                    strokeOpacity="0.35"
                    strokeWidth="1"
                    strokeDasharray="4 4"
                  />
                </g>
              );
            })}

          {/* Routes Layer */}
          {routes.map((route) => {
            const from = state.districts[route.from];
            const to = state.districts[route.to];
            if (!from || !to) return null;

            const isSelected = selected?.kind === 'route' && selected.id === route.id;
            const isActivePath = activeEdgeIds.has(route.id);
            const mx = (from.x + to.x) / 2;
            const my = (from.y + to.y) / 2;

            let stroke = '#253044';
            let strokeWidth = 2;
            let dashArray: string | undefined;

            if (route.status === 'blocked') {
              stroke = '#EF4444';
              strokeWidth = 2.5;
              dashArray = '6 4';
            } else if (route.status === 'uncertain' || route.intelConfidence === 'conflicting') {
              stroke = '#F59E0B';
              strokeWidth = 2.5;
              dashArray = '3 4';
            } else if (route.status === 'flooded') {
              stroke = '#38BDF8';
              strokeWidth = 2.5;
              dashArray = '5 3';
            } else if (isActivePath) {
              stroke = '#06B6D4';
              strokeWidth = 3;
              dashArray = '8 4';
            }

            if (isSelected) {
              strokeWidth += 1.5;
            }

            return (
              <g
                key={route.id}
                onClick={() => onSelect({ kind: 'route', id: route.id })}
                className="cursor-pointer"
              >
                {/* Wider invisible click hit area */}
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke="transparent"
                  strokeWidth="14"
                />
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeDasharray={dashArray}
                  strokeOpacity={route.status === 'clear' && !isActivePath ? 0.7 : 0.95}
                />

                {/* Route label / status marker at midpoint */}
                <g transform={`translate(${mx}, ${my})`}>
                  <rect
                    x="-17"
                    y="-9"
                    width="34"
                    height="18"
                    rx="2"
                    fill="#0B0F17"
                    stroke={
                      route.status === 'blocked'
                        ? '#EF4444'
                        : route.status === 'uncertain'
                          ? '#F59E0B'
                          : isSelected
                            ? '#06B6D4'
                            : '#1F2937'
                    }
                    strokeWidth="1"
                  />
                  <text
                    x="0"
                    y="3.5"
                    textAnchor="middle"
                    fontSize="9.5"
                    fontFamily="IBM Plex Mono, monospace"
                    fontWeight="500"
                    fill={
                      route.status === 'blocked'
                        ? '#FCA5A5'
                        : route.status === 'uncertain'
                          ? '#FCD34D'
                          : isActivePath
                            ? '#67E8F9'
                            : '#94A3B8'
                    }
                  >
                    {route.status === 'blocked'
                      ? `✖ ${route.label.split(' ')[0]}`
                      : route.status === 'uncertain'
                        ? `? ${route.label.split(' ')[0]}`
                        : route.label.split(' ')[0]}
                  </text>
                </g>
              </g>
            );
          })}

          {/* Districts Layer */}
          {districts.map((dist) => {
            const isSelected = selected?.kind === 'district' && selected.id === dist.id;
            const distIncidents = incidentsByDistrict[dist.id] ?? [];
            const activeInc = distIncidents.find(
              (i) => i.status === 'active' || i.status === 'in_progress' || i.status === 'completed_unverified'
            );
            const allDone =
              distIncidents.length > 0 && distIncidents.every((i) => i.status === 'verified');
            const borderColor = isSelected ? '#06B6D4' : getDistrictBorderColor(dist);

            return (
              <g
                key={dist.id}
                transform={`translate(${dist.x}, ${dist.y})`}
                onClick={() => onSelect({ kind: 'district', id: dist.id })}
                className="cursor-pointer"
              >
                {/* Node tactical container */}
                <rect
                  x="-54"
                  y="-28"
                  width="108"
                  height="56"
                  rx="3"
                  fill={isSelected ? '#142030' : '#101520'}
                  stroke={borderColor}
                  strokeWidth={isSelected ? 2 : 1.25}
                />

                {/* Top code & infrastructure health */}
                <text
                  x="-46"
                  y="-12"
                  fontSize="9"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#64748B"
                >
                  {dist.code}
                </text>
                <text
                  x="46"
                  y="-12"
                  textAnchor="end"
                  fontSize="9"
                  fontFamily="IBM Plex Mono, monospace"
                  fill={
                    dist.backupPowerPct !== undefined
                      ? dist.backupPowerPct <= 25
                        ? '#F87171'
                        : dist.backupPowerPct >= 85
                          ? '#34D399'
                          : '#FBBF24'
                      : dist.floodLevel >= 65
                        ? '#38BDF8'
                        : '#94A3B8'
                  }
                >
                  {dist.backupPowerPct !== undefined
                    ? `PWR ${Math.round(dist.backupPowerPct)}%`
                    : dist.floodLevel >= 40
                      ? `FLD ${Math.round(dist.floodLevel)}%`
                      : `HLT ${Math.round(dist.infrastructureHealth)}%`}
                </text>

                {/* District Name */}
                <text
                  x="0"
                  y="4"
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="600"
                  fill="#F1F5F9"
                >
                  {dist.name.length > 15 ? dist.name.slice(0, 14) + '…' : dist.name}
                </text>

                {/* Health bar track */}
                <rect x="-46" y="14" width="92" height="4" rx="1" fill="#1E2534" />
                <rect
                  x="-46"
                  y="14"
                  width={Math.max(
                    4,
                    (92 *
                      (dist.backupPowerPct !== undefined
                        ? dist.backupPowerPct
                        : dist.infrastructureHealth)) /
                      100
                  )}
                  height="4"
                  rx="1"
                  fill={
                    dist.backupPowerPct !== undefined
                      ? dist.backupPowerPct <= 25
                        ? '#EF4444'
                        : dist.backupPowerPct >= 85
                          ? '#10B981'
                          : '#F59E0B'
                      : dist.infrastructureHealth >= 80
                        ? '#10B981'
                        : dist.infrastructureHealth >= 55
                          ? '#06B6D4'
                          : '#F59E0B'
                  }
                />

                {/* Active Incident Diamond Marker (Clickable) */}
                {activeInc && (
                  <g
                    transform="translate(46, -26)"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect({ kind: 'incident', id: activeInc.id });
                    }}
                  >
                    <polygon
                      points="0,-12 12,0 0,12 -12,0"
                      fill={
                        activeInc.severity >= 85
                          ? '#DC2626'
                          : activeInc.status === 'in_progress'
                            ? '#0891B2'
                            : '#D97706'
                      }
                      stroke="#090B10"
                      strokeWidth="1.5"
                    />
                    <text
                      x="0"
                      y="3.5"
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill="#FFFFFF"
                    >
                      !
                    </text>
                  </g>
                )}

                {/* Verified Objective Check Marker */}
                {!activeInc && allDone && (
                  <g transform="translate(46, -26)">
                    <circle r="9" fill="#059669" stroke="#090B10" strokeWidth="1.5" />
                    <text
                      x="0"
                      y="3.5"
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill="#FFFFFF"
                    >
                      ✓
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Operational Units Layer (Smoothly Interpolated) */}
          {unitPositions.map(({ unit, pos }) => {
            const isSelected = selected?.kind === 'unit' && selected.id === unit.id;
            const color = getUnitColor(unit.type, unit.status);
            const energy = unit.type === 'recon' ? unit.battery : unit.fuel;

            return (
              <g
                key={unit.id}
                transform={`translate(${pos.x}, ${pos.y})`}
                onClick={() => onSelect({ kind: 'unit', id: unit.id })}
                className="cursor-pointer transition-transform duration-300"
              >
                {/* Selection reticle */}
                {isSelected && (
                  <circle
                    r="18"
                    fill="none"
                    stroke="#06B6D4"
                    strokeWidth="1.5"
                    strokeDasharray="3 2"
                  />
                )}

                {/* Unit body */}
                <circle
                  r="12"
                  fill="#0D1119"
                  stroke={color}
                  strokeWidth={unit.status === 'en_route' || unit.status === 'operating' ? 2.5 : 1.75}
                />

                {/* Unit Type Glyph Letter */}
                <text
                  x="0"
                  y="3.5"
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="700"
                  fontFamily="IBM Plex Mono, monospace"
                  fill={color}
                >
                  {unit.status === 'disabled'
                    ? '✖'
                    : unit.type === 'rescue'
                      ? 'R'
                      : unit.type === 'medical'
                        ? 'M'
                        : unit.type === 'logistics'
                          ? 'L'
                          : unit.type === 'engineering'
                            ? 'E'
                            : 'A'}
                </text>

                {/* Callsign & Fuel Tag */}
                <rect
                  x="-28"
                  y="14"
                  width="56"
                  height="13"
                  rx="2"
                  fill="#090C12"
                  fillOpacity="0.92"
                  stroke="#1E2534"
                  strokeWidth="0.75"
                />
                <text
                  x="0"
                  y="23"
                  textAnchor="middle"
                  fontSize="8"
                  fontFamily="IBM Plex Mono, monospace"
                  fill="#E2E8F0"
                >
                  {unit.callsign.split('-')[0]} {energy}%
                </text>
              </g>
            );
          })}
        </svg>

        {/* Compact Map Legend Overlay (Top-Left) */}
        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-3 px-3 py-1.5 bg-[#0D1119]/90 border border-[#1E2534] text-[11px] font-mono text-slate-300 pointer-events-none">
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-cyan-400 inline-block" /> Active Path
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-red-500 inline-block" /> Blocked
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-amber-400 inline-block" /> Conflicting Intel
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-sky-500/30 border border-sky-400/60 inline-block" /> Flood Zone
          </span>
        </div>

        {/* Quick Unit Strip Overlay (Top-Right) for fast selection */}
        <div className="absolute top-3 right-3 flex flex-col gap-1 bg-[#0D1119]/92 border border-[#1E2534] p-2 text-[11px] font-mono">
          {units.map((u) => {
            const isSel = selected?.kind === 'unit' && selected.id === u.id;
            return (
              <button
                key={u.id}
                onClick={() => onSelect({ kind: 'unit', id: u.id })}
                className={`flex items-center justify-between gap-3 px-2 py-0.5 text-left transition-colors cursor-pointer ${
                  isSel ? 'bg-cyan-500/20 text-cyan-200' : 'hover:bg-[#171E2C] text-slate-300'
                }`}
              >
                <span className="font-semibold">{u.callsign}</span>
                <span
                  className={
                    u.status === 'disabled'
                      ? 'text-red-400'
                      : u.status === 'en_route' || u.status === 'operating'
                        ? 'text-cyan-400'
                        : 'text-slate-500'
                  }
                >
                  {u.status.toUpperCase()}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Contextual Entity Inspector Bar (Shown when clicking a District, Unit, Incident, or Route) */}
      {selected && (
        <EntityInspectorBar state={state} selected={selected} onClose={() => onSelect(null)} />
      )}
    </div>
  );
};

const EntityInspectorBar: React.FC<{
  state: WorldState;
  selected: NonNullable<SelectedEntity>;
  onClose: () => void;
}> = ({ state, selected, onClose }) => {
  if (selected.kind === 'unit') {
    const unit = state.units[selected.id];
    if (!unit) return null;
    const loc = state.districts[unit.currentDistrictId]?.name ?? unit.currentDistrictId;
    const assignedInc = unit.assignedIncidentId ? state.incidents[unit.assignedIncidentId] : null;
    return (
      <div className="px-4 py-2.5 bg-[#0F141F] border-t border-[#222B3D] text-xs shrink-0">
        <div className="flex items-center justify-between gap-4 mb-1.5">
          <div className="flex items-center gap-2.5">
            <Compass className="w-3.5 h-3.5 text-cyan-400" />
            <span className="font-semibold text-white">{unit.name}</span>
            <span className="font-mono text-slate-400">{unit.callsign} · {unit.type.toUpperCase()}</span>
            <span className="text-slate-600">·</span>
            <span
              className={`font-mono font-semibold ${
                unit.status === 'disabled'
                  ? 'text-red-400'
                  : unit.status === 'en_route' || unit.status === 'operating'
                    ? 'text-cyan-400'
                    : 'text-slate-300'
              }`}
            >
              {unit.status.toUpperCase()}
            </span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer" aria-label="Close inspector">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 font-mono text-[11px] tabular-nums text-slate-300">
          <div><span className="text-slate-500">LOC:</span> {loc}</div>
          <div>
            <span className="text-slate-500">{unit.type === 'recon' ? 'BATT:' : 'FUEL:'}</span>{' '}
            {unit.type === 'recon' ? `${unit.battery}/${unit.maxBattery}` : `${unit.fuel}/${unit.maxFuel}`}
          </div>
          <div>
            <span className="text-slate-500">CAP:</span>{' '}
            {unit.type === 'engineering' ? `${unit.repairCapacity} eng` : `${unit.capacity} units`}
          </div>
          <div><span className="text-slate-500">ETA:</span> {unit.etaTicks > 0 ? `${unit.etaTicks * 2}m` : 'On Station'}</div>
          <div className="truncate"><span className="text-slate-500">TASK:</span> {assignedInc?.title ?? 'Standby'}</div>
        </div>
        {unit.recentActions[0] && (
          <div className="mt-1.5 text-[11px] text-slate-400 truncate">
            Latest: {unit.recentActions[0].detail}
          </div>
        )}
      </div>
    );
  }

  if (selected.kind === 'incident') {
    const inc = state.incidents[selected.id];
    if (!inc) return null;
    const dist = state.districts[inc.districtId];
    const unit = inc.assignedUnitId ? state.units[inc.assignedUnitId] : null;
    return (
      <div className="px-4 py-2.5 bg-[#0F141F] border-t border-[#222B3D] text-xs shrink-0">
        <div className="flex items-center justify-between gap-4 mb-1.5">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
            <span className="font-semibold text-white">{inc.title}</span>
            <span className="font-mono text-slate-400">· {dist?.name} · SEV {inc.severity}/100</span>
            <span className="font-mono text-cyan-400">· {inc.status.toUpperCase()}</span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer" aria-label="Close inspector">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <p className="text-slate-300 text-[11px] mb-1.5">{inc.description}</p>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 font-mono text-[11px] tabular-nums text-slate-300">
          <div><span className="text-slate-500">CIVILIANS:</span> {inc.civiliansProtected}/{inc.affectedCivilians}</div>
          <div><span className="text-slate-500">PRIORITY:</span> {inc.priorityScore}/100</div>
          <div><span className="text-slate-500">TIME SENS:</span> {inc.timeSensitivity}/100</div>
          <div><span className="text-slate-500">UNIT:</span> {unit?.name ?? 'Unassigned'}</div>
          <div><span className="text-slate-500">WORK LEFT:</span> {inc.workRemaining}/{inc.workTotal}</div>
        </div>
      </div>
    );
  }

  if (selected.kind === 'district') {
    const dist = state.districts[selected.id];
    if (!dist) return null;
    const distIncs = Object.values(state.incidents).filter((i) => i.districtId === dist.id);
    const Icon =
      dist.infrastructureType === 'hospital'
        ? Cross
        : dist.infrastructureType === 'power'
          ? Zap
          : dist.infrastructureType === 'communications'
            ? Radio
            : dist.infrastructureType === 'water'
              ? Waves
              : dist.infrastructureType === 'depot'
                ? Package
                : dist.infrastructureType === 'industrial'
                  ? Factory
                  : Home;
    return (
      <div className="px-4 py-2.5 bg-[#0F141F] border-t border-[#222B3D] text-xs shrink-0">
        <div className="flex items-center justify-between gap-4 mb-1.5">
          <div className="flex items-center gap-2">
            <Icon className="w-3.5 h-3.5 text-cyan-400" />
            <span className="font-semibold text-white">{dist.name}</span>
            <span className="font-mono text-slate-400">{dist.code} · POP {dist.population.toLocaleString()} ({dist.populationTier})</span>
            <span className="font-mono text-amber-400">· RISK {dist.riskLevel.toUpperCase()}</span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer" aria-label="Close inspector">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 font-mono text-[11px] tabular-nums text-slate-300">
          <div><span className="text-slate-500">INFRA:</span> {dist.infrastructureHealth}%</div>
          <div><span className="text-slate-500">FLOOD:</span> {dist.floodLevel}%</div>
          <div><span className="text-slate-500">COMMS:</span> {dist.commsIntegrity}%</div>
          <div>
            <span className="text-slate-500">INTEL:</span>{' '}
            {dist.intelVerified ? 'VERIFIED' : 'UNVERIFIED'}
          </div>
          <div>
            <span className="text-slate-500">INCIDENTS:</span> {distIncs.length}
          </div>
        </div>
        <div className="mt-1 text-[11px] text-slate-400">{dist.notes}</div>
      </div>
    );
  }

  // Route inspector
  const route = state.routes[selected.id];
  if (!route) return null;
  return (
    <div className="px-4 py-2.5 bg-[#0F141F] border-t border-[#222B3D] text-xs shrink-0">
      <div className="flex items-center justify-between gap-4 mb-1">
        <div className="flex items-center gap-2">
          {route.status === 'clear' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          ) : route.status === 'uncertain' ? (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
          ) : (
            <Activity className="w-3.5 h-3.5 text-red-400" />
          )}
          <span className="font-semibold text-white">{route.label}</span>
          <span className="font-mono text-slate-400">
            {state.districts[route.from]?.name} ↔ {state.districts[route.to]?.name}
          </span>
          <span className="font-mono text-amber-400">· {route.status.toUpperCase()}</span>
        </div>
        <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer" aria-label="Close inspector">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex flex-wrap gap-4 font-mono text-[11px] tabular-nums text-slate-300">
        <span>DIST: {route.distance} km</span>
        <span>FUEL: {route.fuelCost}</span>
        <span>INTEL: {route.intelConfidence.toUpperCase()}</span>
        {route.blockedReason && <span className="text-red-400">CAUSE: {route.blockedReason}</span>}
        {route.conflictReports && (
          <span className="text-amber-300">CONFLICT: {route.conflictReports.join(' vs. ')}</span>
        )}
      </div>
    </div>
  );
};
