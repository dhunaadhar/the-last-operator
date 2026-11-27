import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CrisisDifficulty,
  DisruptionType,
  MissionMode,
  MissionReport,
  ScenarioId,
  WorldState,
} from './shared/types';
import { api } from './services/api';
import { ActivityStream } from './components/ActivityStream';
import { BenchmarkView } from './components/BenchmarkView';
import { CityMap, type SelectedEntity } from './components/CityMap';
import { ControlSidebar, type WorkspaceView } from './components/ControlSidebar';
import { HeaderBar } from './components/HeaderBar';
import { MissionReportModal } from './components/MissionReportModal';
import { OperationsPanel } from './components/OperationsPanel';
import { StressTestView } from './components/StressTestView';

export function App() {
  const [state, setState] = useState<WorldState | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceView>('simulation');
  const [selected, setSelected] = useState<SelectedEntity>(null);
  const [report, setReport] = useState<MissionReport | null>(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const lastAutoReportMissionRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;

    api
      .getState()
      .then((initial) => {
        if (active) setState(initial);
      })
      .catch(() => {
        if (active) setConnectionLost(true);
      });

    const es = new EventSource('/api/events');
    es.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(evt.data) as WorldState;
        if (active) {
          setState(parsed);
          setConnectionLost(false);
          if (
            parsed.missionReport &&
            (parsed.agentState === 'MISSION_COMPLETE' || parsed.agentState === 'MISSION_FAILED') &&
            lastAutoReportMissionRef.current !== `${parsed.missionId}-${parsed.tick}`
          ) {
            lastAutoReportMissionRef.current = `${parsed.missionId}-${parsed.tick}`;
            setReport(parsed.missionReport);
          }
        }
      } catch {
        // Ignore malformed frame
      }
    };
    es.onerror = () => {
      if (active) setConnectionLost(true);
    };

    const fallbackPoll = setInterval(() => {
      if (es.readyState !== EventSource.OPEN) {
        api
          .getState()
          .then((fresh) => {
            if (active) {
              setState(fresh);
              setConnectionLost(false);
            }
          })
          .catch(() => {
            if (active) setConnectionLost(true);
          });
      }
    }, 2500);

    return () => {
      active = false;
      es.close();
      clearInterval(fallbackPoll);
    };
  }, []);

  const runAction = useCallback(async (fn: () => Promise<WorldState>) => {
    try {
      setErrorBanner(null);
      const next = await fn();
      setState(next);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Operation failed');
    }
  }, []);

  const handleStart = useCallback(() => {
    setActiveView('simulation');
    void runAction(() => api.startMission());
  }, [runAction]);

  const handleStartScenario = useCallback(
    (scenarioId: ScenarioId, options?: { seed?: number; difficulty?: CrisisDifficulty }) => {
      setReport(null);
      setActiveView('simulation');
      lastAutoReportMissionRef.current = null;
      void runAction(async () => {
        await api.resetMission(scenarioId, options);
        return api.startMission(scenarioId, options);
      });
    },
    [runAction]
  );

  const handlePause = useCallback(() => {
    void runAction(() => api.pauseMission());
  }, [runAction]);

  const handleResume = useCallback(() => {
    void runAction(() => api.resumeMission());
  }, [runAction]);

  const handleSkipEvent = useCallback(() => {
    setActiveView('simulation');
    void runAction(() => api.skipToNextEvent());
  }, [runAction]);

  const handleReset = useCallback(() => {
    setReport(null);
    lastAutoReportMissionRef.current = null;
    void runAction(() => api.resetMission());
  }, [runAction]);

  const handleEmergencyStop = useCallback(() => {
    void runAction(() => api.emergencyStop('Human Commander triggered Emergency Kill Switch'));
  }, [runAction]);

  const handleSetSpeed = useCallback(
    (speed: 1 | 2 | 4 | 8) => {
      void runAction(() => api.setSpeed(speed));
    },
    [runAction]
  );

  const handleSetMode = useCallback(
    (mode: MissionMode) => {
      void runAction(() => api.setMode(mode));
    },
    [runAction]
  );

  const handleToggleApprovalGate = useCallback(
    (enabled: boolean) => {
      void runAction(() => api.setApprovalGate(enabled));
    },
    [runAction]
  );

  const handleIssueDirective = useCallback(
    (text: string) => {
      void runAction(() => api.issueDirective(text));
    },
    [runAction]
  );

  const handleToggleDirective = useCallback(
    (id: string) => {
      void runAction(() => api.toggleDirective(id));
    },
    [runAction]
  );

  const handleInjectDisruption = useCallback(
    (type: DisruptionType) => {
      void runAction(async () => {
        const res = await api.injectDisruption(type);
        return res.state;
      });
    },
    [runAction]
  );

  const handleConfigureChaos = useCallback(
    (enabled: boolean, intervalTicks: number) => {
      void runAction(() => api.configureChaos(enabled, intervalTicks));
    },
    [runAction]
  );

  const handleResolveApproval = useCallback(
    (approvalId: string, approved: boolean) => {
      void runAction(() => api.resolveApproval(approvalId, approved));
    },
    [runAction]
  );

  const handleOpenReport = useCallback(async () => {
    try {
      const r = await api.getReport();
      setReport(r);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to generate report');
    }
  }, []);

  const handleExportAudit = useCallback(async () => {
    try {
      const auditData = await api.getAuditExport();
      const blob = new Blob([JSON.stringify(auditData, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(state?.missionId ?? 'vesper').toLowerCase()}-audit-log.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to export audit log');
    }
  }, [state?.missionId]);

  const handleExportReadableAudit = useCallback(async () => {
    try {
      const reportText = await api.getReadableAuditReport();
      const blob = new Blob([reportText], {
        type: 'text/plain;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(state?.missionId ?? 'vesper').toLowerCase()}-audit-report.txt`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to export readable report');
    }
  }, [state?.missionId]);

  if (!state) {
    return (
      <div className="h-screen w-screen bg-[#090B10] text-slate-300 flex flex-col items-center justify-center gap-3 font-mono text-xs">
        <div className="text-white font-semibold tracking-widest">THE LAST OPERATOR</div>
        <div className="text-slate-500">Connecting to Vesper Simulation Engine...</div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#090B10] text-slate-100 overflow-hidden">
      <HeaderBar
        state={state}
        connectionLost={connectionLost}
        onStart={handleStart}
        onPause={handlePause}
        onResume={handleResume}
        onSkipEvent={handleSkipEvent}
        onReset={handleReset}
        onEmergencyStop={handleEmergencyStop}
        onOpenReport={handleOpenReport}
      />

      {errorBanner && (
        <div className="px-5 py-1.5 bg-red-950/80 border-b border-red-800/70 text-xs text-red-200 flex items-center justify-between">
          <span>{errorBanner}</span>
          <button
            onClick={() => setErrorBanner(null)}
            className="font-mono text-[11px] text-red-300 hover:text-white cursor-pointer"
          >
            DISMISS
          </button>
        </div>
      )}

      {/* Main Command Center Workspace */}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left: Scenarios, Unknown Crisis Generator, Mode Switchers, Resources, Directives, Event Injection */}
        <ControlSidebar
          state={state}
          activeView={activeView}
          onSelectView={setActiveView}
          onStartScenario={handleStartScenario}
          onSetSpeed={handleSetSpeed}
          onSetMode={handleSetMode}
          onToggleApprovalGate={handleToggleApprovalGate}
          onIssueDirective={handleIssueDirective}
          onToggleDirective={handleToggleDirective}
          onInjectDisruption={handleInjectDisruption}
          onConfigureChaos={handleConfigureChaos}
        />

        {activeView === 'benchmark' ? (
          <BenchmarkView />
        ) : activeView === 'stress' ? (
          <StressTestView />
        ) : (
          <>
            {/* Center: Dominant Interactive City Map + Persistent Live Activity Stream */}
            <div className="flex-1 flex flex-col min-w-0 min-h-0">
              <div className="flex-1 min-h-0">
                <CityMap
                  state={state}
                  selected={selected}
                  onSelect={setSelected}
                />
              </div>
              <ActivityStream events={state.activityStream} />
            </div>

            {/* Right: Live Autonomy Pipeline, Active Plan, Decision Impact, Recovery, Scoreboard, Audit */}
            <OperationsPanel
              state={state}
              onSelectIncident={(id) => setSelected({ kind: 'incident', id })}
              onSelectUnit={(id) => setSelected({ kind: 'unit', id })}
              onResolveApproval={handleResolveApproval}
              onExportAudit={handleExportAudit}
              onExportReadableAudit={handleExportReadableAudit}
            />
          </>
        )}
      </main>

      {report && (
        <MissionReportModal report={report} onClose={() => setReport(null)} />
      )}
    </div>
  );
}

export default App;
