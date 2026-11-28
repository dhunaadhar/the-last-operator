import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ActivityCategory, ActivityEvent } from '../shared/types';

interface ActivityStreamProps {
  events: ActivityEvent[];
}

type FilterOption = 'all' | ActivityCategory;

const FILTERS: Array<{ id: FilterOption; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'agent_decision', label: 'Decisions' },
  { id: 'unit_activity', label: 'Units' },
  { id: 'threat', label: 'Threats' },
  { id: 'failure', label: 'Failures' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'verification', label: 'Verification' },
];

export const ActivityStream: React.FC<ActivityStreamProps> = ({ events }) => {
  const [filter, setFilter] = useState<FilterOption>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === 'all') return events;
    return events.filter((e) => e.category === filter);
  }, [events, filter]);

  return (
    <div className="flex flex-col h-[220px] bg-[#0B0E16] border-t border-r border-white/[0.08] shrink-0">
      {/* Header & Filter Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-2 bg-[#0E131D] border-b border-white/[0.07] shrink-0">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-slate-200">Activity Stream</span>
          <span className="font-mono text-slate-500 tabular-nums">{filtered.length}</span>
        </div>

        <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[#080B12] border border-white/[0.06] overflow-x-auto">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-2.5 py-0.5 rounded-sm text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                filter === f.id
                  ? 'bg-[#1A2438] text-cyan-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Live Timeline Rows */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.04] font-mono text-[11px]">
        {filtered.length === 0 ? (
          <div className="px-4 py-8 text-slate-500 text-center font-sans text-xs">
            No operational events recorded for this filter yet.
          </div>
        ) : (
          filtered.slice(0, 80).map((ev) => {
            const isExpanded = expandedId === ev.id;
            const sevColor =
              ev.severity === 'critical'
                ? 'text-red-400'
                : ev.severity === 'warning'
                  ? 'text-amber-300'
                  : ev.severity === 'success'
                    ? 'text-emerald-400'
                    : 'text-cyan-400';

            return (
              <div key={ev.id} className="hover:bg-white/[0.03] transition-colors">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                  className="w-full flex items-start gap-3 px-4 py-2 text-left cursor-pointer"
                >
                  <span className="text-slate-500 shrink-0 tabular-nums w-[54px]">
                    {ev.simTime}
                  </span>
                  <span className={`font-semibold shrink-0 w-[144px] truncate ${sevColor}`}>
                    {ev.code}
                  </span>
                  <span className="text-slate-200 flex-1 font-sans text-xs leading-snug">
                    {ev.message}
                  </span>
                  {ev.result && (
                    <span className="text-slate-400 shrink-0 text-[10px] font-medium">
                      {ev.result}
                    </span>
                  )}
                  <span className="text-slate-600 shrink-0 mt-0.5">
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </span>
                </button>

                {isExpanded && (
                  <div className="px-4 pb-3 pt-1.5 pl-20 text-[11px] text-slate-400 bg-[#080B11] space-y-1.5">
                    <div className="flex flex-wrap gap-x-4 gap-y-1">
                      <span>Wall Time: {ev.wallTime}</span>
                      <span>Category: {ev.category}</span>
                      <span>Tick: {ev.tick}</span>
                      {ev.relatedUnitId && <span>Unit: {ev.relatedUnitId}</span>}
                      {ev.relatedIncidentId && <span>Objective: {ev.relatedIncidentId}</span>}
                    </div>
                    {ev.details && (
                      <pre className="text-[10px] text-slate-400 overflow-x-auto bg-[#0D111A] p-2.5 rounded-md border border-white/[0.07]">
                        {JSON.stringify(ev.details, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
