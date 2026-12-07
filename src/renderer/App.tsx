import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AppSnapshot, BinnacleApi, ProjectView, SessionView } from '../shared/ipc.ts';
import { DiffDrawer } from './components/DiffDrawer.tsx';
import { GatePanel } from './components/GatePanel.tsx';
import { SessionArea } from './components/SessionArea.tsx';
import { Sidebar, worktreeName } from './components/Sidebar.tsx';
import { TitleBar } from './components/TitleBar.tsx';
import { TerminalOutputRouter } from './terminal/outputRouter.ts';

const METRICS_POLL_MS = 5000;
const INITIAL_COLS = 120;
const INITIAL_ROWS = 32;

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

  useEffect(() => {
    const load = () =>
      void api.snapshot().then((latest) => {
        setSnapshot(latest);
        setProjects(latest.projects);
        setSessions(latest.sessions);
      });
    load();
    const stopData = api.onSessionData((sessionId, data) => router.push(sessionId, data));
    const stopState = api.onSessionState((sessionId, state) =>
      setSessions((current) => current.map((session) => (session.id === sessionId ? { ...session, state } : session))),
    );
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

  const createSession = useCallback(async () => {
    if (selectedWorktreeId === null) return;
    const result = await api.createSession(selectedWorktreeId, INITIAL_COLS, INITIAL_ROWS);
    if (!result.ok) {
      setCreateError(result.error);
      return;
    }
    setCreateError(null);
    setSessions((current) => [...current, result.session]);
    setActiveSessionId(result.session.id);
  }, [api, selectedWorktreeId]);

  const closeSession = useCallback(
    async (sessionId: string) => {
      await api.closeSession(sessionId);
      router.forget(sessionId);
      const remaining = sessions.filter((session) => session.id !== sessionId);
      setSessions(remaining);
      if (activeSessionId === sessionId) {
        setActiveSessionId(remaining.find((session) => session.worktreeId === selectedWorktreeId)?.id ?? null);
      }
    },
    [api, router, sessions, activeSessionId, selectedWorktreeId],
  );

  const selectedWorktree = projects.flatMap((project) => project.worktrees).find((worktree) => worktree.id === selectedWorktreeId);

  return (
    <div className="app-window">
      <TitleBar isDevBuild={snapshot !== null && !snapshot.isPackaged} loginShell={snapshot?.loginShell ?? null} totalMb={totalMb} />
      {snapshot?.binaries
        .filter((binary) => binary.path === null)
        .map((binary) => (
          <div className="global-banner" role="alert" key={binary.name}>
            {binary.name} not found. Searched: {binary.searched.join(', ')}
          </div>
        ))}
      <div className="workspace">
        <Sidebar
          projects={projects}
          sessions={sessions}
          selectedWorktreeId={selectedWorktreeId}
          addProjectError={addProjectError}
          onSelectWorktree={selectWorktree}
          onAddProject={() => void addProject()}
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
            onCreateSession={() => void createSession()}
            onCloseSession={(sessionId) => void closeSession(sessionId)}
          />
          <DiffDrawer />
        </main>
        <GatePanel worktreeName={selectedWorktree ? worktreeName(selectedWorktree) : null} />
      </div>
    </div>
  );
}
