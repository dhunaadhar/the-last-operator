import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthSessionInfo,
  CrisisDifficulty,
  DisruptionType,
  MissionMode,
  MissionReport,
  OperatorProfile,
  ScenarioId,
  WorldState,
} from './shared/types';
import {
  api,
  ApiRequestError,
  setUnauthorizedHandler,
  subscribeToMissionEvents,
} from './services/api';
import { ActivityStream } from './components/ActivityStream';
import { BenchmarkView } from './components/BenchmarkView';
import { CityMap, type SelectedEntity } from './components/CityMap';
import { ControlSidebar, type WorkspaceView } from './components/ControlSidebar';
import { HeaderBar } from './components/HeaderBar';
import { KillSwitchResetModal } from './components/KillSwitchResetModal';
import { LoginPage } from './components/LoginPage';
import { MissionReportModal } from './components/MissionReportModal';
import { OperationsPanel } from './components/OperationsPanel';
import { SecuritySettingsModal } from './components/SecuritySettingsModal';
import { StressTestView } from './components/StressTestView';

interface PendingKillModalRequest {
  action: 'engage' | 'reset';
  scenarioId?: ScenarioId;
  options?: { seed?: number; difficulty?: CrisisDifficulty };
  autoStartAfterReset?: boolean;
}

export function App() {
  const [authSession, setAuthSession] = useState<AuthSessionInfo | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [state, setState] = useState<WorldState | null>(null);
  const [activeView, setActiveView] = useState<WorkspaceView>('simulation');
  const [selected, setSelected] = useState<SelectedEntity>(null);
  const [report, setReport] = useState<MissionReport | null>(null);
  const [connectionLost, setConnectionLost] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [securityModalOpen, setSecurityModalOpen] = useState(false);
  const [pendingKillModal, setPendingKillModal] = useState<PendingKillModalRequest | null>(null);
  const lastAutoReportMissionRef = useRef<string | null>(null);

  // Register global 401 handler so expired/revoked sessions immediately return to LoginPage
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthSession(null);
      setState(null);
      setSecurityModalOpen(false);
      setPendingKillModal(null);
      setSessionNotice('Session locked or expired. Please sign in to continue.');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Connect to state + authenticated SSE stream only after operator signs in
  useEffect(() => {
    if (!authSession) return;
    let active = true;

    api
      .getState()
      .then((initial) => {
        if (active) {
          setState(initial);
          setConnectionLost(false);
        }
      })
      .catch(() => {
        if (active) setConnectionLost(true);
      });

    const unsubscribe = subscribeToMissionEvents(
      (parsed) => {
        if (!active) return;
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
      },
      (connected) => {
        if (active) setConnectionLost(!connected);
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authSession]);

  const handleAuthenticated = useCallback((session: AuthSessionInfo) => {
    setSessionNotice(null);
    setErrorBanner(null);
    setAuthSession(session);
  }, []);

  const handleLogout = useCallback(async () => {
    await api.logout();
    setAuthSession(null);
    setState(null);
    setReport(null);
    setSecurityModalOpen(false);
    setPendingKillModal(null);
    setSessionNotice('Signed out. Command Center console is now locked.');
  }, []);

  const handleOperatorUpdated = useCallback((operator: OperatorProfile) => {
    setAuthSession((prev) => (prev ? { ...prev, operator } : prev));
  }, []);

  const runAction = useCallback(async (fn: () => Promise<WorldState>) => {
    try {
      setErrorBanner(null);
      const next = await fn();
      setState(next);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'KILL_SWITCH_AUTH_REQUIRED') {
        setPendingKillModal({ action: state?.killSwitch.active ? 'reset' : 'engage' });
        return;
      }
      setErrorBanner(err instanceof Error ? err.message : 'Operation failed');
    }
  }, [state?.killSwitch.active]);

  const handleStart = useCallback(() => {
    if (state?.killSwitch.active) {
      setPendingKillModal({ action: 'reset', autoStartAfterReset: true });
      return;
    }
    setActiveView('simulation');
    void runAction(() => api.startMission());
  }, [runAction, state?.killSwitch.active]);

  const handleStartScenario = useCallback(
    (scenarioId: ScenarioId, options?: { seed?: number; difficulty?: CrisisDifficulty }) => {
      if (state?.killSwitch.active) {
        setPendingKillModal({
          action: 'reset',
          scenarioId,
          options,
          autoStartAfterReset: true,
        });
        return;
      }
      setReport(null);
      setActiveView('simulation');
      lastAutoReportMissionRef.current = null;
      void runAction(async () => {
        await api.resetMission(scenarioId, options);
        return api.startMission(scenarioId, options);
      });
    },
    [runAction, state?.killSwitch.active]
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
    if (state?.killSwitch.active) {
      setPendingKillModal({ action: 'reset' });
      return;
    }
    setReport(null);
    lastAutoReportMissionRef.current = null;
    void runAction(() => api.resetMission());
  }, [runAction, state?.killSwitch.active]);

  const handleEmergencyStop = useCallback(() => {
    if (state?.killSwitch.active) return;
    setPendingKillModal({ action: 'engage' });
  }, [state?.killSwitch.active]);

  const handleConfirmKillSwitchCode = useCallback(
    async (authorizationCode: string) => {
      if (!pendingKillModal) return;

      if (pendingKillModal.action === 'engage') {
        const next = await api.emergencyStop(
          authorizationCode,
          `Authorized operator (${authSession?.operator.loginId ?? 'authorized'}) triggered Emergency Kill Switch`
        );
        setPendingKillModal(null);
        setErrorBanner(null);
        setState(next);
        return;
      }

      const next = await api.resetMission(
        pendingKillModal.scenarioId,
        pendingKillModal.options,
        authorizationCode
      );
      setReport(null);
      lastAutoReportMissionRef.current = null;
      setPendingKillModal(null);
      setErrorBanner(null);

      if (pendingKillModal.autoStartAfterReset) {
        setActiveView('simulation');
        const started = await api.startMission(
          pendingKillModal.scenarioId,
          pendingKillModal.options
        );
        setState(started);
      } else {
        setState(next);
      }
    },
    [pendingKillModal, authSession?.operator.loginId]
  );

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

  const handleSetAIEnabled = useCallback(
    (enabled: boolean) => {
      void runAction(() => api.setAIMode(enabled));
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

  if (!authSession) {
    return (
      <LoginPage onAuthenticated={handleAuthenticated} sessionNotice={sessionNotice} />
    );
  }

  if (!state) {
    return (
      <div className="h-screen w-screen bg-[#070A10] text-slate-300 flex flex-col items-center justify-center gap-3 text-xs">
        <div className="text-sm font-bold tracking-[0.06em] text-white">The Last Operator</div>
        <div className="font-mono text-slate-500">Connecting to Vesper Simulation Engine...</div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#070A10] text-slate-100 overflow-hidden">
      <HeaderBar
        state={state}
        activeView={activeView}
        onSelectView={setActiveView}
        operatorLoginId={authSession.operator.loginId}
        connectionLost={connectionLost}
        onStart={handleStart}
        onPause={handlePause}
        onResume={handleResume}
        onSkipEvent={handleSkipEvent}
        onReset={handleReset}
        onEmergencyStop={handleEmergencyStop}
        onOpenReport={handleOpenReport}
        onOpenSecurity={() => setSecurityModalOpen(true)}
        onLogout={() => void handleLogout()}
      />

      {errorBanner && (
        <div className="px-5 py-2 bg-red-950/90 border-b border-red-700/60 text-xs text-red-100 flex items-center justify-between gap-4">
          <span>{errorBanner}</span>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-xs font-medium text-red-300 hover:text-white cursor-pointer"
          >
            Dismiss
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
          onSetAIEnabled={handleSetAIEnabled}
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

      {pendingKillModal && (
        <KillSwitchResetModal
          action={pendingKillModal.action}
          killReason={state.killSwitch.reason ?? 'Emergency Kill Switch engaged'}
          activatedTick={state.killSwitch.activatedAtTick ?? state.tick}
          onConfirmCode={handleConfirmKillSwitchCode}
          onClose={() => setPendingKillModal(null)}
        />
      )}

      {securityModalOpen && (
        <SecuritySettingsModal
          operator={authSession.operator}
          onOperatorUpdated={handleOperatorUpdated}
          onClose={() => setSecurityModalOpen(false)}
        />
      )}
    </div>
  );
}

export default App;
