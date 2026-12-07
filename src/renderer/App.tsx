import { useCallback, useEffect, useMemo, useState } from 'react';
import type { GateSnapshot } from '../shared/gate.ts';
import type { AppSnapshot, BinnacleApi, ProjectView, SessionView, WorktreeView } from '../shared/ipc.ts';
import { DiffDrawer } from './components/DiffDrawer.tsx';
import { GatePanel } from './components/GatePanel.tsx';
import { SessionArea } from './components/SessionArea.tsx';
import { missingRequiredBinaries, SetupScreen } from './components/SetupScreen.tsx';
import { DataDirsSheet, NewWorktreeSheet, PluginDirsSheet, RemoveProjectSheet, RemoveWorktreeSheet } from './components/Sheets.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { worktreeName } from '../shared/worktreeName.ts';
import { TitleBar } from './components/TitleBar.tsx';
import { withoutSession, type TerminalSize } from './state/sessionList.ts';
import { isLiveSession } from './state/viewModel.ts';
import { TerminalOutputRouter } from './terminal/outputRouter.ts';

const METRICS_POLL_MS = 5000;

type OpenSheet =
  | { kind: 'newWorktree'; project: ProjectView }
  | { kind: 'removeWorktree'; worktree: WorktreeView }
  | { kind: 'removeProject'; project: ProjectView };

export function App({ api }: { api: BinnacleApi }) {
  const router = useMemo(() => new TerminalOutputRouter(), []);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [selectedWorktreeId, setSelectedWorktreeId] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [addProjectError, setAddProjectError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [totalMb, setTotalMb] = useState<number | null>(null);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [gate, setGate] = useState<GateSnapshot>({ gates: [], queue: [] });
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [pluginDirsDismissed, setPluginDirsDismissed] = useState<string | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);

  useEffect(() => {
    const load = () =>
      void api.snapshot().then((latest) => {
        setSnapshot(latest);
        setProjects(latest.projects);
        setSessions(latest.sessions);
      });
    load();
    const stopData = api.onSessionData((sessionId, data) => router.push(sessionId, data));
    const stopState = api.onSessionState((sessionId, state) => {
      setSessions((current) => current.map((session) => (session.id === sessionId ? { ...session, state } : session)));
      if (state.phase === 'stopped') {
        setPluginDirsDismissed(null);
        load();
      }
    });
    const stopChanged = api.onAppChanged(load);
    return () => {
      stopData();
      stopState();
      stopChanged();
    };
  }, [api, router]);

  useEffect(() => {
    const worktrees = projects.flatMap((project) => project.worktrees);
    const selected = worktrees.some((worktree) => worktree.id === selectedWorktreeId) ? selectedWorktreeId : (worktrees[0]?.id ?? null);
    if (selected !== selectedWorktreeId) setSelectedWorktreeId(selected);
    const inWorktree = sessions.filter((session) => session.worktreeId === selected);
    if (!inWorktree.some((session) => session.id === activeSessionId)) setActiveSessionId(inWorktree[0]?.id ?? null);
  }, [projects, sessions, selectedWorktreeId, activeSessionId]);

  useEffect(() => {
    const load = () => void api.gateSnapshot().then(setGate);
    load();
    return api.onGateChanged(load);
  }, [api]);

  useEffect(() => {
    if (selectedWorktreeId !== null) void api.focusWorktree(selectedWorktreeId);
  }, [api, selectedWorktreeId]);

  const openApproval = useCallback(
    async (chainId: string) => {
      const result = await api.openApproval(chainId);
      setApprovalError(result.ok ? null : result.error);
    },
    [api],
  );

  const gatesByWorktree = useMemo(() => new Map(gate.gates.map((view) => [view.worktreeId, view])), [gate]);

  useEffect(() => {
    const read = () => void api.metrics().then((metrics) => setTotalMb(metrics.totalMb));
    read();
    const timer = setInterval(read, METRICS_POLL_MS);
    return () => clearInterval(timer);
  }, [api]);

  const addProject = useCallback(async () => {
    const result = await api.addProject();
    if (result.ok) {
      setAddProjectError(null);
      setProjects((current) => [...current, result.project]);
      setSelectedWorktreeId(result.project.worktrees[0]?.id ?? null);
    } else {
      setAddProjectError(result.error === 'Cancelled' ? null : result.error);
    }
  }, [api]);

  const selectWorktree = useCallback(
    (worktreeId: string) => {
      setSelectedWorktreeId(worktreeId);
      setActiveSessionId(sessions.find((session) => session.worktreeId === worktreeId)?.id ?? null);
    },
    [sessions],
  );

  const createSession = useCallback(async (size: TerminalSize) => {
    if (selectedWorktreeId === null) return;
    const result = await api.createSession(selectedWorktreeId, size.cols, size.rows);
    if (!result.ok) {
      setCreateError(result.error);
      return;
    }
    setCreateError(null);
    if (result.session.state.phase === 'refused') {
      setPluginDirsDismissed(null);
      void api.snapshot().then(setSnapshot);
    }
    setSessions((current) => [...current, result.session]);
    setActiveSessionId(result.session.id);
  }, [api, selectedWorktreeId]);

  const closeSession = useCallback(
    async (sessionId: string) => {
      setSessions((current) => withoutSession(current, sessionId));
      router.forget(sessionId);
      await api.closeSession(sessionId);
    },
    [api, router],
  );

  const removeProject = useCallback(
    async (project: ProjectView) => {
      setSheet(null);
      await api.removeProject(project.id);
    },
    [api],
  );

  const pendingPluginDirs = snapshot?.pluginDirs.pending ?? null;
  const selectedWorktree = projects.flatMap((project) => project.worktrees).find((worktree) => worktree.id === selectedWorktreeId);
  const missing = snapshot ? missingRequiredBinaries(snapshot.binaries) : [];
  const titleBar = (
    <TitleBar
      isDevBuild={snapshot !== null && !snapshot.isPackaged}
      loginShell={snapshot?.loginShell ?? null}
      dataDirChanges={snapshot?.firstLaunch.dataDirChanges ?? []}
      totalMb={totalMb}
    />
  );

  if (missing.length > 0) {
    return (
      <div className="app-window">
        {titleBar}
        <SetupScreen missing={missing} />
      </div>
    );
  }

  return (
    <div className="app-window">
      {titleBar}
      {snapshot && snapshot.loginShell.status !== 'reading' && !snapshot.firstLaunch.dataDirsConfirmed && (
        <DataDirsSheet loginShell={snapshot.loginShell} onUse={() => void api.confirmDataDirs()} onQuit={() => api.quit()} />
      )}
      {snapshot?.firstLaunch.dataDirsConfirmed && pendingPluginDirs && pluginDirsDismissed !== pendingPluginDirs.value && (
        <PluginDirsSheet
          file={pendingPluginDirs.file}
          value={pendingPluginDirs.value}
          onUse={() => void api.confirmPluginDirs(pendingPluginDirs.value)}
          onClose={() => setPluginDirsDismissed(pendingPluginDirs.value)}
        />
      )}
      {sheet?.kind === 'newWorktree' && <NewWorktreeSheet api={api} project={sheet.project} onDone={closeSheet} />}
      {sheet?.kind === 'removeWorktree' && <RemoveWorktreeSheet api={api} worktree={sheet.worktree} onDone={closeSheet} />}
      {sheet?.kind === 'removeProject' && (
        <RemoveProjectSheet
          project={sheet.project}
          runningSessions={sessions
            .filter((session) => sheet.project.worktrees.some((worktree) => worktree.id === session.worktreeId) && isLiveSession(session.state))
            .map((session) => session.label)}
          onRemove={() => void removeProject(sheet.project)}
          onDone={closeSheet}
        />
      )}
      <div className="workspace">
        <Sidebar
          projects={projects}
          sessions={sessions}
          selectedWorktreeId={selectedWorktreeId}
          addProjectError={addProjectError}
          gates={gatesByWorktree}
          queue={gate.queue}
          approvalError={approvalError}
          onOpenApproval={(chainId) => void openApproval(chainId)}
          onSelectWorktree={selectWorktree}
          onAddProject={() => void addProject()}
          onNewWorktree={(project) => setSheet({ kind: 'newWorktree', project })}
          onRemoveWorktree={(worktree) => setSheet({ kind: 'removeWorktree', worktree })}
          onRemoveProject={(project) => setSheet({ kind: 'removeProject', project })}
        />
        <main className="center-pane">
          <SessionArea
            api={api}
            router={router}
            selectedWorktreeId={selectedWorktreeId}
            sessions={sessions}
            activeSessionId={activeSessionId}
            sessionCap={snapshot?.sessionCap ?? 0}
            createError={createError}
            onSelectSession={setActiveSessionId}
            onCreateSession={(size) => void createSession(size)}
            onCloseSession={(sessionId) => void closeSession(sessionId)}
          />
          <DiffDrawer />
        </main>
        <GatePanel
          worktreeName={selectedWorktree ? worktreeName(selectedWorktree) : null}
          view={selectedWorktreeId === null ? null : (gatesByWorktree.get(selectedWorktreeId) ?? null)}
          openSessions={sessions}
          onJumpToSession={setActiveSessionId}
        />
      </div>
    </div>
  );
}
