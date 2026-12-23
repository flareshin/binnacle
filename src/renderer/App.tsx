import { useCallback, useEffect, useEffectEvent, useMemo, useReducer, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent } from 'react';
import type { GateSnapshot } from '../shared/gate.ts';
import type { ChatItem } from '../shared/chat.ts';
import { isTranscriptKind } from '../shared/ipc.ts';
import type { AppMetrics, AppSnapshot, BinnacleApi, ClaudeChoiceView, ProjectView, SessionKind, SessionState, SessionView, WorktreeOpener, WorktreeTitles, WorktreeView } from '../shared/ipc.ts';
import { mergedItems, upsertItem } from './chat/chatView.ts';
import { tabIndexOf, type MenuCommand } from '../shared/menu.ts';
import { CommandPalette } from './components/CommandPalette.tsx';
import { bannerFocusAfterLoss, closedWithFocusLost, focusGoesWithBulkBar, openPopoverTakesEscape, pressLandsOnDisabledControl, focusFirstTaking, gateFocusAfterLoss, gateRegionsDrawn, leftWithFocus, overlayClosesOn, overlayClosesUnderFocus, overlayJustOpened, overlayOpenerAmong, overlayTakesEscape, panelFocusPlace, panelTabSwitchedUnderFocus, shownTabTakesFocus, type GateRegion, type HeldSidebarFocus, type SidebarRegion } from './state/focusLoss.ts';
import { needingYouEntries, paletteEntries, sheetCommandsNotReady, type PaletteEntry } from './state/palette.ts';
import { chatForDiffNote, type DraftNote } from './state/diffNote.ts';
import { nextSessionNeedingYou, NO_SESSION_NEEDS_YOU_TEXT, NOTHING_UNSEEN, sessionOnScreen, sessionsNeedingYou, unseenAfter } from './state/attention.ts';
import { addProjectErrorText, alreadyAddedWorktreeId, type CloseTabReason } from './state/sheetText.ts';
import { bannersWith, noticeKey, withoutViewedNotices, type Notice, type NoticeTarget } from '../shared/notice.ts';
import { ArtifactsPanel } from './components/ArtifactsPanel.tsx';
import { ProgressPanel } from './components/ProgressPanel.tsx';
import { DiffDrawer } from './components/DiffDrawer.tsx';
import { DeliveryPanel } from './components/DeliveryPanel.tsx';
import { GatePanel } from './components/GatePanel.tsx';
import { panelTabAfterNotice, panelTabId, panelTabRequestedBy, SidePanel, type PanelTab } from './components/PanelTabs.tsx';
import { withFetchedDelivery, withPushedDelivery, type DeliveriesBySession } from './state/deliveryView.ts';
import { GateRail, SidebarRail } from './components/Rails.tsx';
import { TaskSheet, WorktreeActions, type TaskRequest } from './components/WorktreeTasks.tsx';
import { Sheet } from './components/Sheet.tsx';
import { FALLBACK_TERMINAL_SIZE } from './state/sessionList.ts';
import { ChangeLinks } from './chat/ChangeLinks.tsx';
import type { LineLink } from './state/taskFlow.ts';
import { inventoryReader, type Inventory } from './state/taskFlow.ts';
import type { TaskCommand } from './state/palette.ts';
import { SessionArea } from './components/SessionArea.tsx';
import { missingRequiredBinaries, SetupScreen } from './components/SetupScreen.tsx';
import { InstallFailureBanner } from './components/InstallFailureBanner.tsx';
import { KeelSetupSheet } from './components/KeelSetupSheet.tsx';
import { PreferencesSheet } from './components/PreferencesSheet.tsx';
import { keelLessBadge as keelLessBadgeFor, keelSheetOpensUnasked } from '../shared/keelSetup.ts';
import { CloseTabSheet, CredentialHelperSheet, DataDirsSheet, NewWorktreeSheet, PluginDirsSheet, RemoveProjectSheet, RemoveWorktreeSheet } from './components/Sheets.tsx';
import { OverviewSheet } from './components/OverviewSheet.tsx';
import { PastChatsSheet } from './components/PastChatsSheet.tsx';
import { closeTabWarning } from '../shared/ownerAttention.ts';
import { Sidebar } from './components/Sidebar.tsx';
import { shownWorktreeName } from '../shared/worktreeName.ts';
import { TitleBar } from './components/TitleBar.tsx';
import { TooltipLayer } from './components/Tooltip.tsx';
import { memoryBannerText } from './state/memory.ts';
import { DEFAULT_PANE_WIDTHS, type PaneSide, type StoredPaneWidths } from '../shared/paneWidths.ts';
import { DEFAULT_PREFERENCES } from '../shared/preferences.ts';
import type { UpdateView } from '../shared/update.ts';
import { readyBannerText, restartWarningText } from './state/updateText.ts';
import { PaneSplitter } from './components/PaneSplitter.tsx';
import { ElementWidthTracker } from './state/elementWidth.ts';
import { fitPaneWidths, GATE_RAIL_BELOW_PX, layoutMode, neighborId, railErrorLines, SIDEBAR_RAIL_BELOW_PX, type LayoutMode, type PaneTracks, type SidebarErrorKind } from './state/layout.ts';
import { overviewRows, type OverviewFilter } from './state/overview.ts';
import { paneWidthActions } from './state/paneWidthActions.ts';
import { withWorktreeText, worktreeText, type WorktreeTexts } from './state/worktreeTexts.ts';
import { preferencesSheetOpen, sheetRequestedBy } from './state/preferencesSheet.ts';
import { closeTabTarget, modalDialogOpen, tabCommandRuns, type OpenOverlays } from './state/tabCommands.ts';
import { closedTabFocus, sessionReadyForFocus, tabCommandCarriesFocusIntoContent, selectedTabAfter, sessionPanelId, tabShownOnReturn, withoutSession, type TerminalSize } from './state/sessionList.ts';
import { archivesSelected, bulkArchivePlan, markableWorktreeIds, runBulkArchive, marksAfterPress, marksStillListed, NO_MARKS, type MarkPress } from './state/worktreeMarks.ts';
import { ownedWorktree, projectIdOfFocusedRow, removalSheetFor, selectedWorktreeNote, archiveRefusal, archivedWorktreeCount, capRefusal, carriedFocusRequest, heldSidebarKey, movedSelectionFocusRequest, drawnWorktreeIds, failedStart, goneFolderOf, isLiveSession, latestChatAuth, NO_ARCHIVED_PATHS, ADD_PROJECT_FOCUS, ownFolderIdBesideProject, selectionFocusRequest, ownFolderIdOfProjectWith, sidebarFocusKey, shownArchiveError, shownStartError, withoutStaleArchiveError, withoutStaleCapRefusals, withStartError, withToggledId, worktreeOnBranch, type ArchiveError, type SidebarFocusRequest, type StartError, type StartErrors } from './state/viewModel.ts';
import { firstMessageRefusal, startFirstChat, startSessionOfKind, worktreeNotListedError } from './state/newTask.ts';
import { pullRequestOutcome, pushOutcome, type PushOutcome } from './state/pushText.ts';
import { TerminalOutputRouter } from './terminal/outputRouter.ts';

const METRICS_POLL_MS = 5000;
const NO_CLAUDE_CHOICE: ClaudeChoiceView = { saved: null, atStart: null };
const WORKTREE_TITLES_POLL_MS = 10000;

type OpenSheet =
  | { kind: 'newWorktree'; project: ProjectView }
  | { kind: 'removeWorktree'; worktree: WorktreeView }
  | { kind: 'pastChats'; worktree: WorktreeView }
  | { kind: 'removeProject'; project: ProjectView }
  | { kind: 'closeTab'; session: SessionView; reason: CloseTabReason; fromContent: boolean };

export function App({ api }: { api: BinnacleApi }) {
  const router = useMemo(() => new TerminalOutputRouter(), []);
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [projects, setProjects] = useState<ProjectView[]>([]);
  const [sessions, setSessions] = useState<SessionView[]>([]);
  const [chatItems, setChatItems] = useState<Record<string, ChatItem[]>>({});
  const [deliveries, setDeliveries] = useState<DeliveriesBySession>({});
  const [panelTab, setPanelTab] = useState<PanelTab>('gate');
  const [panelShowSignal, setPanelShowSignal] = useState(0);
  const [openArtifact, setOpenArtifact] = useState<{ worktreeId: string; name: string } | null>(null);
  const [artifactFilters, setArtifactFilters] = useState<WorktreeTexts>(new Map());
  const [progressDrafts, setProgressDrafts] = useState<WorktreeTexts>(new Map());
  const [selectedWorktreeId, setSelectedWorktreeId] = useState<string | null>(null);
  const selectedWorktreeNow = useRef(selectedWorktreeId);
  selectedWorktreeNow.current = selectedWorktreeId;
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const previousTabIds = useRef<readonly string[]>([]);
  const lastTabOfWorktree = useRef(new Map<string, string>());
  const [selectionRestored, setSelectionRestored] = useState(false);
  const [addProjectError, setAddProjectError] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState<ArchiveError | null>(null);
  const [markedWorktreeIds, setMarkedWorktreeIds] = useState<readonly string[]>(NO_MARKS);
  const [bulkNote, setBulkNote] = useState<{ text: string; worktreeId: string | null } | null>(null);
  const markAnchorId = useRef<string | null>(null);
  const [archivedShownProjectIds, setArchivedShownProjectIds] = useState<string[]>([]);
  const [sidebarFocusRequest, setSidebarFocusRequest] = useState<SidebarFocusRequest | null>(null);
  const [startErrors, setStartErrors] = useState<StartErrors>(new Map());
  const setStartError = useCallback((worktreeId: string | null, error: StartError | null) => setStartErrors((current) => withStartError(current, worktreeId, error)), []);
  const [metrics, setMetrics] = useState<AppMetrics | null>(null);
  const mode = useLayoutMode();
  const [gateExpanded, setGateExpanded] = useState(mode === 'full');
  const [diffOpen, setDiffOpen] = useState(true);
  const [diffRefresh, setDiffRefresh] = useState(0);
  const [newSessionSignal, setNewSessionSignal] = useState(0);
  const [focusSignal, setFocusSignal] = useState(0);
  const [sessionToFocus, setSessionToFocus] = useState<string | null>(null);
  const [closedFromContent, setClosedFromContent] = useState<string | null>(null);
  const [task, setTask] = useState<TaskRequest | null>(null);
  const [quote, setQuote] = useState<{ worktreeId: string; text: string } | null>(null);
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const readInventory = useMemo(() => inventoryReader((id) => api.diffSummary(id), setInventory), [api]);
  const [jump, setJump] = useState<(LineLink & { worktreeId: string }) | null>(null);
  const [draftNote, setDraftNote] = useState<DraftNote | null>(null);
  const [publishing, setPublishing] = useState<{ worktreeId: string; kind: 'branch' | 'pull-request' } | null>(null);
  const [pushed, setPushed] = useState<{ worktreeId: string; outcome: PushOutcome } | null>(null);
  const [newChatSignal, setNewChatSignal] = useState(0);
  const [newShellSignal, setNewShellSignal] = useState(0);
  const [newCodexSignal, setNewCodexSignal] = useState(0);
  const [findSignal, setFindSignal] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [overviewRequested, setOverviewRequested] = useState<OverviewFilter | null>(null);
  const closeOverview = useCallback(() => setOverviewRequested(null), []);
  const [noticeBanners, setNoticeBanners] = useState<Notice[]>([]);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [gate, setGate] = useState<GateSnapshot>({ gates: [], queue: [], showUnread: [] });
  const [worktreeTitles, setWorktreeTitles] = useState<WorktreeTitles>({});
  const [approvalError, setApprovalError] = useState<string | null>(null);
  const [pluginDirsDismissed, setPluginDirsDismissed] = useState<string | null>(null);
  const [credentialHelperDismissed, setCredentialHelperDismissed] = useState<string | null>(null);
  const [keelSheetRequested, setKeelSheetRequested] = useState(false);
  const [preferencesRequested, setPreferencesRequested] = useState(false);
  const [ownPaneWidths, setOwnPaneWidths] = useState<StoredPaneWidths | null>(null);
  const [ownCollapsedRoots, setOwnCollapsedRoots] = useState<string[] | null>(null);
  const [updateView, setUpdateView] = useState<UpdateView | null>(null);
  const [updateChanges, setUpdateChanges] = useState(0);
  const [updateBannerLaterAt, setUpdateBannerLaterAt] = useState<number | null>(null);
  const [workspaceRef, workspaceWidth] = useElementWidth();
  const closeSheet = useCallback(() => setSheet(null), []);
  const [unseen, noteUnseen] = useReducer(unseenAfter, NOTHING_UNSEEN);
  const [nothingNeedsYouShown, setNothingNeedsYouShown] = useState(false);
  const windowFocused = useWindowFocused();
  useFocusKeptOnDisabledPress();
  const onScreenSessionId = sessionOnScreen(activeSessionId, windowFocused);
  const notePhase = useEffectEvent((sessionId: string, state: SessionState) => noteUnseen({ kind: 'state', sessionId, phase: state.phase, onScreenSessionId }));

  useEffect(() => {
    if (onScreenSessionId !== null) noteUnseen({ kind: 'viewed', sessionId: onScreenSessionId });
  }, [onScreenSessionId]);
  const showBanner = useEffectEvent((notice: Notice) => setNoticeBanners((shown) => bannersWith(shown, notice, onScreenSessionId)));
  useEffect(() => {
    if (onScreenSessionId !== null) setNoticeBanners((current) => withoutViewedNotices(current, onScreenSessionId));
  }, [onScreenSessionId]);

  useEffect(() => {
    const load = () =>
      void api.snapshot().then((latest) => {
        setSnapshot(latest);
        setProjects(latest.projects);
        setSessions(latest.sessions);
        noteUnseen({ kind: 'listed', sessions: latest.sessions });
        for (const session of latest.sessions.filter((candidate) => isTranscriptKind(candidate.kind))) {
          void api.chatItems(session.id).then((fetched) =>
            setChatItems((current) => ({ ...current, [session.id]: mergedItems(fetched, current[session.id] ?? []) })),
          );
          void api.chatDelivery(session.id).then((delivery) => setDeliveries((current) => withFetchedDelivery(current, session.id, delivery)));
        }
      });
    load();
    const stopData = api.onSessionData((sessionId, data) => router.push(sessionId, data));
    const stopState = api.onSessionState((sessionId, state) => {
      setSessions((current) => current.map((session) => (session.id === sessionId ? { ...session, state } : session)));
      notePhase(sessionId, state);
      if (state.phase === 'waiting' || state.phase === 'ended') setDiffRefresh((count) => count + 1);
      if (state.phase === 'stopped') {
        setPluginDirsDismissed(null);
        setCredentialHelperDismissed(null);
        load();
      }
    });
    const stopChanged = api.onAppChanged(load);
    const stopChat = api.onChatItem((sessionId, item) => setChatItems((current) => ({ ...current, [sessionId]: upsertItem(current[sessionId] ?? [], item) })));
    const stopDelivery = api.onChatDelivery((sessionId, delivery) => setDeliveries((current) => withPushedDelivery(current, sessionId, delivery)));
    return () => {
      stopDelivery();
      stopChat();
      stopData();
      stopState();
      stopChanged();
    };
  }, [api, router]);

  useEffect(() => {
    if (selectionRestored || snapshot === null) return;
    const last = snapshot.lastSelection;
    if (last.kind === 'starting') return;
    if (last.kind === 'restored') {
      setSelectedWorktreeId(last.worktreeId);
      setActiveSessionId(last.sessionId);
    }
    setSelectionRestored(true);
  }, [snapshot, selectionRestored]);

  useEffect(() => {
    if (!selectionRestored) return;
    const worktrees = projects.flatMap((project) => project.worktrees);
    const selected = worktrees.some((worktree) => worktree.id === selectedWorktreeId) ? selectedWorktreeId : (worktrees[0]?.id ?? null);
    if (selected !== selectedWorktreeId) setSelectedWorktreeId(selected);
    const tabIds = sessions.filter((session) => session.worktreeId === selected).map((session) => session.id);
    setActiveSessionId(selectedTabAfter(previousTabIds.current, tabIds, activeSessionId));
    previousTabIds.current = tabIds;
    if (selected !== null && activeSessionId !== null && tabIds.includes(activeSessionId)) lastTabOfWorktree.current.set(selected, activeSessionId);
  }, [selectionRestored, projects, sessions, selectedWorktreeId, activeSessionId]);

  useEffect(() => {
    if (!selectionRestored || selectedWorktreeId === null) return;
    void api.setSelection(selectedWorktreeId, activeSessionId);
  }, [api, selectionRestored, selectedWorktreeId, activeSessionId]);

  useEffect(() => {
    const load = () => void api.gateSnapshot().then(setGate);
    load();
    return api.onGateChanged(load);
  }, [api]);

  useEffect(() => {
    if (selectedWorktreeId !== null) void api.focusWorktree(selectedWorktreeId);
  }, [api, selectedWorktreeId]);

  useEffect(() => () => setStartError(selectedWorktreeId, null), [selectedWorktreeId, setStartError]);
  useEffect(() => setArchiveError(null), [selectedWorktreeId]);
  useEffect(() => setBulkNote((shown) => (shown?.worktreeId === selectedWorktreeId ? shown : null)), [selectedWorktreeId]);
  useEffect(() => setArchiveError((current) => withoutStaleArchiveError(current, sessions)), [sessions]);

  useEffect(() => {
    let pushed = false;
    void api.updateView().then((view) => {
      if (!pushed) setUpdateView(view);
    });
    return api.onUpdateChanged((view) => {
      pushed = true;
      setUpdateView(view);
      setUpdateChanges((count) => count + 1);
    });
  }, [api]);

  const openApproval = useCallback(
    async (chainId: string) => {
      const result = await api.openApproval(chainId);
      setApprovalError(result.ok ? null : result.error);
    },
    [api],
  );

  const gatesByWorktree = useMemo(() => new Map(gate.gates.map((view) => [view.worktreeId, view])), [gate]);

  useEffect(() => {
    const read = () => void api.metrics().then(setMetrics);
    read();
    const timer = setInterval(read, METRICS_POLL_MS);
    return () => clearInterval(timer);
  }, [api]);

  useEffect(() => {
    let current = true;
    const read = () =>
      void api.worktreeTitles().then(
        (titles) => current && setWorktreeTitles(titles),
        (error: unknown) => console.warn(`worktree titles unread: ${error instanceof Error ? error.message : String(error)}`),
      );
    read();
    const timer = setInterval(read, WORKTREE_TITLES_POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [api, projects]);

  const addProject = useCallback(async () => {
    const result = await api.addProject();
    if (result.ok) {
      setAddProjectError(null);
      setProjects((current) => [...current, result.project]);
      const firstListedId = result.project.worktrees[0]?.id ?? null;
      setSelectedWorktreeId(firstListedId);
      if (projects.length === 0 && firstListedId !== null) setSidebarFocusRequest({ worktreeId: firstListedId, archived: false });
    } else if (result.error === 'Cancelled') {
      setAddProjectError(null);
    } else {
      const existingWorktreeId = alreadyAddedWorktreeId(projects, result.projectId, result.worktreeId);
      setAddProjectError(addProjectErrorText(result, existingWorktreeId !== null));
      if (existingWorktreeId !== null) setSelectedWorktreeId(existingWorktreeId);
    }
  }, [api, projects]);

  const selectWorktree = useCallback(
    (worktreeId: string) => {
      setAddProjectError(null);
      setSelectedWorktreeId(worktreeId);
      selectedWorktreeNow.current = worktreeId;
      const tabIds = sessions.filter((session) => session.worktreeId === worktreeId).map((session) => session.id);
      setActiveSessionId(tabShownOnReturn(lastTabOfWorktree.current.get(worktreeId), tabIds));
      setSidebarFocusRequest((pending) => pending ?? movedSelectionFocusRequest(worktreeId, selectedWorktreeId, projects, snapshot?.archivedWorktrees ?? NO_ARCHIVED_PATHS));
    },
    [sessions, selectedWorktreeId, projects, snapshot],
  );

  useEffect(() => setGateExpanded(mode === 'full'), [mode]);

  const focusTarget = useCallback((target: NoticeTarget) => {
    if (target.kind === 'keel_setup') return setKeelSheetRequested(true);
    setAddProjectError(null);
    setSelectedWorktreeId(target.worktreeId);
    if (target.kind === 'session') setActiveSessionId(target.sessionId);
    else setGateExpanded(true);
    setPanelTab((shown) => panelTabAfterNotice(shown, target));
  }, []);

  useEffect(() => {
    const stopBanner = api.onNoticeBanner(showBanner);
    const stopFocus = api.onNoticeFocus(focusTarget);
    return () => {
      stopBanner();
      stopFocus();
    };
  }, [api, focusTarget]);

  const showSession = (worktreeId: string, sessionId: string) => {
    setAddProjectError(null);
    setSelectedWorktreeId(worktreeId);
    setActiveSessionId(sessionId);
  };
  const showSessionForUse = (worktreeId: string, sessionId: string) => {
    setSessionToFocus(sessionId);
    showSession(worktreeId, sessionId);
  };
  const selectTabForUse = (sessionId: string) => {
    setSessionToFocus(sessionId);
    setActiveSessionId(sessionId);
  };
  const needingYou = sessionsNeedingYou(projects, sessions, chatItems, unseen.ids);
  useEffect(() => setNothingNeedsYouShown(false), [selectedWorktreeId, activeSessionId]);

  const focusIsInContentOf = (sessionId: string | null) => sessionId !== null && (document.getElementById(sessionPanelId(sessionId))?.contains(document.activeElement) ?? false);
  const selectTabByCommand = (sessionId: string) => {
    if (tabCommandCarriesFocusIntoContent(sessionId, activeSessionId, focusIsInContentOf(activeSessionId))) setSessionToFocus(sessionId);
    setActiveSessionId(sessionId);
  };

  const showPanel = (requestedPanelTab: PanelTab) => {
    setPanelTab(requestedPanelTab);
    setGateExpanded(true);
    setPanelShowSignal((count) => count + 1);
  };
  const runMenuCommand = useRef<(command: MenuCommand, fromPalette?: boolean) => void>(() => undefined);
  runMenuCommand.current = (command, fromPalette = false) => {
    if (!tabCommandRuns(command, { ...openOverlays, modalDialog: modalDialogOpen(document) }, fromPalette)) return;
    const worktreeIds = drawnWorktreeIds(projects, snapshot?.archivedWorktrees ?? NO_ARCHIVED_PATHS, mode === 'compact' ? [] : archivedShownProjectIds, selectedWorktreeId);
    const tabs = sessions.filter((session) => session.worktreeId === selectedWorktreeId);
    const tabIndex = tabIndexOf(command);
    const requestedSheet = sheetRequestedBy(command);
    const requestedPanelTab = panelTabRequestedBy(command);
    if (requestedSheet === 'keel-setup') setKeelSheetRequested(true);
    else if (requestedSheet === 'preferences') setPreferencesRequested(true);
    else if (tabIndex !== null) {
      const tab = tabs[tabIndex];
      if (tab) selectTabByCommand(tab.id);
    } else if (command === 'toggle-diff') setDiffOpen((open) => !open);
    else if (command === 'toggle-gate-panel') setGateExpanded((expanded) => !expanded);
    else if (requestedPanelTab !== null) showPanel(requestedPanelTab);
    else if (command === 'new-session') setNewSessionSignal((count) => count + 1);
    else if (command === 'new-chat') setNewChatSignal((count) => count + 1);
    else if (command === 'new-shell') setNewShellSignal((count) => count + 1);
    else if (command === 'new-codex-chat') setNewCodexSignal((count) => count + 1);
    else if (command === 'find-in-chat') setFindSignal((count) => count + 1);
    else if (command === 'command-palette') setPaletteOpen(paletteOpen || paletteList().length > 0);
    else if (command === 'show-overview') setOverviewRequested('all');
    else if (command === 'focus-terminal') setFocusSignal((count) => count + 1);
    else if (command === 'close-tab') {
      const target = closeTabTarget(gateRegionsDrawn(gateInColumn, gateExpanded).includes('overlay-panel'), activeSessionId);
      if (target === 'overlay-panel') setGateExpanded(false);
      else if (target === 'tab' && activeSessionId !== null) requestCloseTab(activeSessionId);
    } else if (command === 'remove-worktree' || command === 'remove-project') {
      const removal = removalSheetFor(command, projects, selectedWorktreeId, projectIdOfFocusedRow((document.activeElement as HTMLElement | null)?.dataset.focusKey));
      if (removal !== null) setSheet(removal);
    } else if (command === 'next-tab' || command === 'previous-tab') {
      const next = neighborId(tabs.map((tab) => tab.id), activeSessionId, command === 'next-tab' ? 1 : -1);
      if (next !== null) selectTabByCommand(next);
    } else if (command === 'next-worktree' || command === 'previous-worktree') {
      const next = neighborId(worktreeIds, selectedWorktreeId, command === 'next-worktree' ? 1 : -1);
      if (next !== null) selectWorktree(next);
    } else if (command === 'next-session-needing-you') {
      const next = nextSessionNeedingYou(needingYou, activeSessionId);
      if (next === null) setNothingNeedsYouShown(true);
      else showSessionForUse(next.session.worktreeId, next.session.id);
    }
  };
  useEffect(() => api.onMenuCommand((command) => runMenuCommand.current(command)), [api]);

  const openNewWorktreeSheet = (projectId: string) => {
    const project = projects.find((candidate) => candidate.id === projectId);
    if (project) setSheet({ kind: 'newWorktree', project });
  };

  const worktreeWithId = (worktreeId: string | null) => ownedWorktree(projects, worktreeId)?.worktree;
  const archiveWorktreeWithId = (worktreeId: string, archived: boolean) => {
    const worktree = worktreeWithId(worktreeId);
    if (worktree) void setWorktreeArchivedFromRow(worktree, archived);
  };

  const openTask = (command: TaskCommand, selection?: string) => {
    if (selectedWorktreeId === null) return;
    if (command === 'progress') {
      showPanel('progress');
      return;
    }
    if (goneFolderOf(projects, selectedWorktreeId)) return;
    setTask({ command, worktreeId: selectedWorktreeId, selection });
  };

  const runPaletteEntry = (entry: PaletteEntry) => {
    const action = entry.action;
    if (action.kind === 'menu') runMenuCommand.current(action.command, true);
    else if (action.kind === 'task') {
      if (action.worktreeId === selectedWorktreeId) openTask(action.command);
    } else if (action.kind === 'add-project') void addProject();
    else if (action.kind === 'new-worktree') openNewWorktreeSheet(action.projectId);
    else if (action.kind === 'worktree') selectWorktree(action.worktreeId);
    else if (action.kind === 'session') showSessionForUse(action.worktreeId, action.sessionId);
    else archiveWorktreeWithId(action.worktreeId, action.archived);
  };

  const readPendingConfirmations = useCallback(() => {
    void api.snapshot().then(setSnapshot);
  }, [api]);

  const reopenConfirmSheets = useCallback(() => {
    setPluginDirsDismissed(null);
    setCredentialHelperDismissed(null);
    readPendingConfirmations();
  }, [readPendingConfirmations]);

  const noteChatId = chatForDiffNote(sessions, selectedWorktreeId, activeSessionId);
  const addDiffNoteToChat = (sessionId: string, text: string) => {
    setQuote(null);
    setActiveSessionId(sessionId);
    setDraftNote((current) => ({ sessionId, text, sequence: (current?.sequence ?? 0) + 1 }));
  };

  const showStartedTab = useCallback((worktreeId: string, sessionId: string, focusContent: boolean) => {
    if (selectedWorktreeNow.current !== worktreeId) {
      lastTabOfWorktree.current.set(worktreeId, sessionId);
      return;
    }
    setActiveSessionId(sessionId);
    if (focusContent) setSessionToFocus(sessionId);
  }, []);

  const selectCreatedWorktree = useCallback(
    async (projectId: string, branch: string, firstMessage: string) => {
      const latest = await api.snapshot();
      setSnapshot(latest);
      setProjects(latest.projects);
      const created = worktreeOnBranch(latest.projects, projectId, branch);
      if (!created) {
        if (firstMessage.trim() !== '') setStartError(selectedWorktreeNow.current, failedStart(worktreeNotListedError(firstMessage)));
        return;
      }
      selectWorktree(created.id);
      if (firstMessage.trim() === '') return setSidebarFocusRequest({ worktreeId: created.id, archived: false });
      const first = await startFirstChat(api, created.id, firstMessage);
      setStartError(created.id, failedStart(first.error));
      const session = first.session;
      if (session === null) return;
      setSessions((current) => (current.some((known) => known.id === session.id) ? current : [...current, session]));
      showStartedTab(created.id, session.id, false);
      if (session.state.phase === 'refused') readPendingConfirmations();
      if (first.draft !== null) setDraftNote((current) => ({ sessionId: session.id, text: first.draft!, sequence: (current?.sequence ?? 0) + 1 }));
    },
    [api, selectWorktree, showStartedTab, setStartError, readPendingConfirmations],
  );

  const runningSessions = sessions.filter((session) => isLiveSession(session.state)).length;
  const sessionCap = snapshot?.sessionCap ?? 0;
  useEffect(() => setStartErrors((current) => withoutStaleCapRefusals(current, runningSessions, sessionCap)), [runningSessions, sessionCap]);

  const publishSelectedWorktree = async (kind: 'branch' | 'pull-request') => {
    if (selectedWorktreeId === null || publishing !== null) return;
    const worktreeId = selectedWorktreeId;
    setPublishing({ worktreeId, kind });
    setPushed(null);
    const outcome = kind === 'branch' ? pushOutcome(await api.pushWorktree(worktreeId)) : pullRequestOutcome(await api.openPullRequest(worktreeId));
    setPublishing(null);
    setPushed({ worktreeId, outcome });
  };

  const createSession = useCallback(async (kind: SessionKind, size: TerminalSize, text?: string): Promise<string | null> => {
    if (selectedWorktreeId === null) return 'Select a worktree first.';
    const refusedAtCap = capRefusal(runningSessions, sessionCap);
    if (refusedAtCap !== null) {
      setStartError(selectedWorktreeId, refusedAtCap);
      return refusedAtCap.text;
    }
    const result = await startSessionOfKind(api, selectedWorktreeId, kind, size);
    if (!result.ok) {
      setStartError(selectedWorktreeId, failedStart(result.error));
      return result.error;
    }
    setStartError(selectedWorktreeId, null);
    if (result.session.state.phase === 'refused') readPendingConfirmations();
    if (text && isLiveSession(result.session.state)) {
      setDraftNote((current) => ({ sessionId: result.session.id, text, sequence: (current?.sequence ?? 0) + 1 }));
    }
    setSessions((current) => current.some((session) => session.id === result.session.id) ? current : [...current, result.session]);
    showStartedTab(selectedWorktreeId, result.session.id, true);
    return isLiveSession(result.session.state) ? null : 'The chat did not start. Its tab says why.';
  }, [api, selectedWorktreeId, showStartedTab, setStartError, readPendingConfirmations, runningSessions, sessionCap]);

  useEffect(() => {
    if (!sessionReadyForFocus(sessionToFocus, activeSessionId, sessions.map((session) => session.id))) return;
    setSessionToFocus(null);
    setFocusSignal((count) => count + 1);
  }, [sessionToFocus, activeSessionId, sessions]);

  useEffect(() => {
    if (closedFromContent === null) return;
    const focus = closedTabFocus(closedFromContent, activeSessionId, sessions.map((session) => session.id));
    if (focus === 'pending') return;
    setClosedFromContent(null);
    if (focus === 'content') setFocusSignal((count) => count + 1);
  }, [closedFromContent, activeSessionId, sessions]);

  const resumeSession = useCallback(
    async (sessionId: string, size: TerminalSize) => {
      const refusedAtCap = capRefusal(runningSessions, sessionCap);
      if (refusedAtCap !== null) {
        setStartError(selectedWorktreeId, refusedAtCap);
        return;
      }
      const result = await api.resumeSession(sessionId, size.cols, size.rows);
      setStartError(selectedWorktreeId, failedStart(result.ok ? null : result.error));
      if (!result.ok) return;
      if (result.session.state.phase === 'refused') readPendingConfirmations();
      setSessions((current) => (current.some((session) => session.id === result.session.id) ? current.map((session) => (session.id === result.session.id ? result.session : session)) : [...current, result.session]));
      showStartedTab(result.session.worktreeId, result.session.id, true);
    },
    [api, selectedWorktreeId, showStartedTab, setStartError, readPendingConfirmations, runningSessions, sessionCap],
  );

  const openWorktree = useCallback(
    async (opener: WorktreeOpener) => {
      if (selectedWorktreeId === null) return;
      const result = await api.openWorktree(selectedWorktreeId, opener);
      setStartError(selectedWorktreeId, failedStart(result.ok ? null : result.error));
    },
    [api, selectedWorktreeId, setStartError],
  );

  const sessionsNow = useRef(sessions);
  sessionsNow.current = sessions;

  const forgetSession = useCallback(
    (sessionId: string) => {
      setSessions((current) => withoutSession(current, sessionId));
      setChatItems(({ [sessionId]: _closed, ...rest }) => rest);
      setDeliveries(({ [sessionId]: _closed, ...rest }) => rest);
      router.forget(sessionId);
    },
    [router],
  );

  const closeSession = useCallback(
    async (sessionId: string, fromContent = false) => {
      if (fromContent) setClosedFromContent(sessionId);
      forgetSession(sessionId);
      await api.closeSession(sessionId, true);
    },
    [api, forgetSession],
  );

  const closeUnlessHeld = async (session: SessionView, fromContent: boolean) => {
    const closeAnswer = await api.closeSession(session.id, false);
    if (!closeAnswer.closed) {
      if (sessionsNow.current.some((open) => open.id === session.id)) setSheet((shown) => shown ?? { kind: 'closeTab', session, reason: closeAnswer.hold, fromContent });
      return;
    }
    if (fromContent) setClosedFromContent(session.id);
    forgetSession(session.id);
  };

  const startAgainAfterRefusal = useCallback(
    async (sessionId: string, kind: SessionKind, size: TerminalSize) => {
      await closeSession(sessionId);
      await createSession(kind, size);
    },
    [closeSession, createSession],
  );

  const requestCloseTab = (sessionId: string) => {
    const session = sessions.find((candidate) => candidate.id === sessionId);
    if (!session) return;
    const fromContent = focusIsInContentOf(session.id);
    const warning = closeTabWarning(session.state, chatItems[session.id] ?? []);
    if (warning !== null) setSheet({ kind: 'closeTab', session, reason: warning, fromContent });
    else if (session.kind === 'shell') void closeUnlessHeld(session, fromContent);
    else void closeSession(session.id, fromContent);
  };

  const removeProject = useCallback(
    async (project: ProjectView, ownFolderBeside: string | null) => {
      setAddProjectError(null);
      setSheet(null);
      setOwnCollapsedRoots((own) => own?.filter((root) => root !== project.root) ?? null);
      await api.removeProject(project.id);
      setSidebarFocusRequest(ownFolderBeside === null ? ADD_PROJECT_FOCUS : { worktreeId: ownFolderBeside, archived: false });
    },
    [api],
  );

  const dataDirsShell = snapshot && snapshot.loginShell.status !== 'reading' && !snapshot.firstLaunch.dataDirsConfirmed ? snapshot.loginShell : null;
  const dataDirsSheetOpen = dataDirsShell !== null;
  const pendingPluginDirs = snapshot?.pluginDirs.pending ?? null;
  const pendingCredentialHelper = snapshot?.credentialHelpers.pending ?? null;
  const pendingCredentialHelperId = pendingCredentialHelper && `${pendingCredentialHelper.file}\0${pendingCredentialHelper.key}\0${pendingCredentialHelper.digestPrefix}`;
  const pluginDirsSheetOpen = Boolean(snapshot?.firstLaunch.dataDirsConfirmed && pendingPluginDirs && pluginDirsDismissed !== pendingPluginDirs.value);
  const credentialHelperSheetOpen = Boolean(
    snapshot?.firstLaunch.dataDirsConfirmed && !pluginDirsSheetOpen && pendingCredentialHelper && credentialHelperDismissed !== pendingCredentialHelperId,
  );
  const keelSetup = snapshot?.keelSetup ?? null;
  const keelSheetOpenedUnasked = keelSheetOpensUnasked(keelSetup);
  useEffect(() => {
    if (keelSheetOpenedUnasked) setKeelSheetRequested(true);
  }, [keelSheetOpenedUnasked]);
  const keelLessBadge = keelLessBadgeFor(keelSetup ?? undefined);
  const missing = snapshot ? missingRequiredBinaries(snapshot.binaries) : [];
  const overviewOpen = overviewRequested !== null && missing.length === 0 && sheet === null && !dataDirsSheetOpen && !pluginDirsSheetOpen && !credentialHelperSheetOpen;
  const keelSheetView =
    snapshot?.firstLaunch.dataDirsConfirmed &&
    sheet === null &&
    !overviewOpen &&
    !pluginDirsSheetOpen &&
    !credentialHelperSheetOpen &&
    keelSetup?.state === 'read' &&
    (keelSheetRequested || keelSheetOpenedUnasked)
      ? keelSetup
      : null;
  const preferences = snapshot?.preferences ?? DEFAULT_PREFERENCES;
  const selectedWorktree = worktreeWithId(selectedWorktreeId);
  const goneFolder = goneFolderOf(projects, selectedWorktreeId);
  const taskOpen = task?.worktreeId === selectedWorktreeId && !goneFolder ? task : null;
  const taskSheetOpen = taskOpen !== null || quote !== null;
  const showPreferencesSheet = preferencesSheetOpen({
    requested: preferencesRequested,
    dataDirsConfirmed: snapshot?.firstLaunch.dataDirsConfirmed ?? false,
    anotherSheetOpen: pluginDirsSheetOpen || credentialHelperSheetOpen || Boolean(keelSheetView) || overviewOpen || taskSheetOpen || sheet !== null,
  });
  const openOverlays: Omit<OpenOverlays, 'modalDialog'> = {
    appSheet: sheet !== null || taskSheetOpen,
    palette: paletteOpen,
    preferences: showPreferencesSheet,
    keelSetup: Boolean(keelSheetView),
    dataDirs: dataDirsSheetOpen,
    pluginDirs: pluginDirsSheetOpen,
    credentialHelper: credentialHelperSheetOpen,
    overview: overviewOpen,
  };
  const clearSidebarFocusRequest = useCallback(() => setSidebarFocusRequest(null), []);
  const sheetShown = Object.values(openOverlays).some(Boolean);
  const sheetWasShown = useRef(sheetShown);
  const focusSelectedRow = useEffectEvent(() => setSidebarFocusRequest((pending) => pending ?? selectionFocusRequest(projects, selectedWorktreeId, archivedPaths)));
  useEffect(() => {
    const lost = closedWithFocusLost(sheetWasShown.current, sheetShown, document.activeElement === document.body);
    sheetWasShown.current = sheetShown;
    if (lost) focusSelectedRow();
  }, [sheetShown]);
  const sidebarRegion: SidebarRegion = mode === 'compact' ? 'sidebar-rail' : 'sidebar';
  const heldSidebar = useRef<HeldSidebarFocus | null>(null);
  const holdSidebarFocus = {
    onFocus: (event: FocusEvent<HTMLElement>) => {
      heldSidebar.current = { region: sidebarRegion, key: heldSidebarKey(event.target) };
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.isConnected) heldSidebar.current = null;
    },
  };
  const carrySidebarFocus = useEffectEvent(() => {
    const held = heldSidebar.current;
    if (held === null || !leftWithFocus([sidebarRegion], held.region, document.activeElement === document.body)) return;
    heldSidebar.current = null;
    setSidebarFocusRequest((pending) => pending ?? carriedFocusRequest(held.key, projects, selectedWorktreeId, archivedPaths));
  });
  useEffect(() => carrySidebarFocus(), [sidebarRegion]);
  const paletteList = () => paletteEntries(projects, sessions, archivedPaths, { ...openOverlays, palette: true, modalDialog: false }, sheetCommandsNotReady(snapshot?.firstLaunch.dataDirsConfirmed ?? false, keelSetup?.state === 'read'), selectedWorktreeId);
  const dismissKeelSheet = () => {
    setKeelSheetRequested(false);
    void api.dismissKeelSetup();
  };
  const restartWarning = restartWarningText(runningSessions);
  const readyUpdate = updateView?.state.phase === 'ready' && updateBannerLaterAt !== updateChanges ? updateView.state : null;
  const restartToUpdate = () => void api.updateInstall();
  const installFailure = updateView?.installFailure ?? null;
  const dismissInstallFailure = () => void api.dismissInstallFailure();
  const banners = useRef<HTMLDivElement>(null);
  const heldBanner = useRef(false);
  const holdBannerFocus = {
    onFocus: () => {
      heldBanner.current = true;
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (event.target.isConnected) heldBanner.current = false;
    },
  };
  const refocusAfterBannerLeft = useEffectEvent(() => {
    const nextButton = banners.current?.querySelector<HTMLElement>('button') ?? null;
    const target = bannerFocusAfterLoss(heldBanner.current, document.activeElement === document.body, nextButton !== null);
    if (target === null) return;
    heldBanner.current = false;
    if (target === 'next-banner') nextButton?.focus();
    else focusSelectedRow();
  });
  const railErrors = railErrorLines(mode, addProjectError, shownArchiveError(archiveError, sessions));
  const dismissRailError = (kind: SidebarErrorKind) => (kind === 'add-project' ? setAddProjectError(null) : setArchiveError(null));
  useEffect(() => refocusAfterBannerLeft(), [installFailure, readyUpdate, nothingNeedsYouShown, noticeBanners, railErrors.length]);
  const gateInColumn = mode === 'full' && gateExpanded;
  const heldGateRegion = useRef<GateRegion | null>(null);
  const railToggle = useRef<HTMLButtonElement>(null);
  const overlayOpener = useRef<HTMLElement | null>(null);
  const gateWasExpanded = useRef(gateExpanded);
  useEffect(() => {
    const drawn = gateRegionsDrawn(gateInColumn, gateExpanded);
    if (!leftWithFocus(drawn, heldGateRegion.current, document.activeElement === document.body)) return;
    heldGateRegion.current = null;
    if (gateFocusAfterLoss(drawn) === 'rail-toggle') focusFirstTaking([overlayOpener.current, railToggle.current], document);
    else document.getElementById(panelTabId(panelTab))?.focus();
  }, [gateInColumn, gateExpanded, panelTab]);
  useEffect(() => {
    const opened = overlayJustOpened(gateWasExpanded.current, gateExpanded, gateInColumn);
    gateWasExpanded.current = gateExpanded;
    if (!gateRegionsDrawn(gateInColumn, gateExpanded).includes('overlay-panel')) overlayOpener.current = null;
    if (!opened) return;
    const focused = document.activeElement;
    const fromToggle = focused === railToggle.current;
    overlayOpener.current = overlayOpenerAmong(focused instanceof HTMLElement ? focused : null, document.body, railToggle.current);
    if (!fromToggle) document.getElementById(panelTabId(panelTab))?.focus();
  }, [gateInColumn, gateExpanded, panelTab]);
  useEffect(() => {
    if (panelTabSwitchedUnderFocus(heldGateRegion.current, document.activeElement === document.body)) document.getElementById(panelTabId(panelTab))?.focus();
  }, [panelTab]);
  const focusShownTabOnCommand = useEffectEvent(() => {
    const focused = document.activeElement;
    const place = panelFocusPlace(focused, panelTabId(panelTab));
    if (!shownTabTakesFocus(place, gateRegionsDrawn(gateInColumn, gateExpanded))) return;
    if (place === 'outside') overlayOpener.current = overlayOpenerAmong(focused instanceof HTMLElement ? focused : null, document.body, railToggle.current);
    document.getElementById(panelTabId(panelTab))?.focus();
  });
  useEffect(() => {
    if (panelShowSignal > 0) focusShownTabOnCommand();
  }, [panelShowSignal]);
  useEffect(() => {
    overlayOpener.current = null;
  }, [activeSessionId, selectedWorktreeId]);
  const closeOverlayOnEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (openPopoverTakesEscape(document)) return;
    if (!overlayClosesOn(event.key, event.target instanceof HTMLInputElement ? event.target.value : null)) return;
    event.preventDefault();
    setGateExpanded(false);
  };
  const closeOverlayOnEscapeOutsideIt = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const claimedElsewhere = event.defaultPrevented || event.isComposing || sheetShown || modalDialogOpen(document) || openPopoverTakesEscape(document);
    if (!overlayTakesEscape(gateRegionsDrawn(gateInColumn, gateExpanded), claimedElsewhere)) return;
    if (overlayClosesOn(event.key, event.target instanceof HTMLInputElement ? event.target.value : null)) setGateExpanded(false);
  });
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => closeOverlayOnEscapeOutsideIt(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const closeOverlayUnderFocus = () => {
    if (overlayClosesUnderFocus(gateRegionsDrawn(gateInColumn, gateExpanded))) setGateExpanded(false);
  };
  const storedPaneWidths = ownPaneWidths ?? snapshot?.paneWidths ?? DEFAULT_PANE_WIDTHS;
  const resizable: Record<PaneSide, boolean> = { sidebar: mode !== 'compact', gate: gateInColumn };
  const tracks = fitPaneWidths(storedPaneWidths, workspaceWidth, resizable);
  const paneActions = paneWidthActions({
    workspaceWidth,
    tracks,
    update: (change) => setOwnPaneWidths((own) => change(own ?? storedPaneWidths)),
    persist: (side, px) => void api.setPaneWidth(side, px),
  });
  const splitter = (side: PaneSide) => (
    <PaneSplitter
      side={side}
      width={tracks[side]}
      max={paneActions.max(side)}
      onResize={(px) => paneActions.resize(side, px)}
      onCommit={(px) => paneActions.commit(side, px)}
      onReset={() => paneActions.reset(side)}
    />
  );
  const collapsedRoots = ownCollapsedRoots ?? snapshot?.collapsedProjects ?? [];
  const toggleProject = (project: ProjectView, collapsed: boolean) => {
    setOwnCollapsedRoots(collapsed ? [...collapsedRoots, project.root] : collapsedRoots.filter((root) => root !== project.root));
    void api.setProjectCollapsed(project.id, collapsed);
  };
  const archivedPaths = snapshot?.archivedWorktrees ?? NO_ARCHIVED_PATHS;
  const toggleArchivedShown = (project: ProjectView) =>
    setArchivedShownProjectIds((shown) => withToggledId(shown, project.id));
  useEffect(() => setMarkedWorktreeIds((marks) => marksStillListed(marks, projects)), [projects]);
  const markWorktree = (worktreeId: string, press: MarkPress) => {
    const openProjects = projects.filter((project) => !collapsedRoots.includes(project.root));
    const drawnIds = drawnWorktreeIds(openProjects, archivedPaths, archivedShownProjectIds, selectedWorktreeId);
    const anchorId = markAnchorId.current ?? selectedWorktreeId;
    setMarkedWorktreeIds((marks) => marksAfterPress(marks, press, worktreeId, anchorId, drawnIds, markableWorktreeIds(projects)));
    markAnchorId.current = worktreeId;
    setBulkNote(null);
  };
  const lastMarkedRowRequest = () => {
    const lastMarkedId = markedWorktreeIds.at(-1);
    const rowKey = lastMarkedId === undefined ? null : sidebarFocusKey({ kind: 'worktree', worktreeId: lastMarkedId });
    return carriedFocusRequest(rowKey, projects, selectedWorktreeId, archivedPaths);
  };
  const closeBulkBar = (nextFocus: SidebarFocusRequest | null) => {
    if (focusGoesWithBulkBar(document.activeElement, document.body)) setSidebarFocusRequest(nextFocus);
    setMarkedWorktreeIds(NO_MARKS);
    markAnchorId.current = null;
  };
  const clearMarks = () => closeBulkBar(lastMarkedRowRequest());
  const archiveMarked = async (archived: boolean) => {
    const plan = bulkArchivePlan(projects, sessions, archivedPaths, markedWorktreeIds, archived);
    const { doneIds, note } = await runBulkArchive(plan, archived, api.setWorktreeArchived);
    const lastDoneId = doneIds.at(-1);
    closeBulkBar(lastDoneId === undefined ? lastMarkedRowRequest() : { worktreeId: lastDoneId, archived });
    setArchiveError(null);
    const selected = selectedWorktreeNow.current;
    const nextSelected = selected !== null && archivesSelected(plan, archived, selected) ? ownFolderIdOfProjectWith(projects, selected) : selected;
    setSelectedWorktreeId(nextSelected);
    setBulkNote({ text: note, worktreeId: nextSelected });
  };
  const setWorktreeArchivedFromRow = async (worktree: WorktreeView, archived: boolean) => {
    setBulkNote(null);
    const result = await api.setWorktreeArchived(worktree.id, archived);
    setArchiveError(result.ok ? null : archiveRefusal(worktree.id, result.error, sessions));
    if (result.ok && archived && worktree.id === selectedWorktreeId) setSelectedWorktreeId(ownFolderIdOfProjectWith(projects, worktree.id));
    if (result.ok) setSidebarFocusRequest({ worktreeId: worktree.id, archived });
  };
  const worktreeRemoved = (worktree: WorktreeView) => {
    const ownFolderId = ownFolderIdOfProjectWith(projects, worktree.id);
    if (worktree.id === selectedWorktreeId) setSelectedWorktreeId(ownFolderId);
    if (ownFolderId !== null && ownFolderId !== worktree.id) setSidebarFocusRequest({ worktreeId: ownFolderId, archived: false });
    setSheet(null);
  };
  const selectedGate = selectedWorktreeId === null ? null : (gatesByWorktree.get(selectedWorktreeId) ?? null);
  useEffect(() => {
    if (!diffOpen && selectedWorktreeId && !goneFolder) void readInventory(selectedWorktreeId);
  }, [diffOpen, selectedWorktreeId, selectedWorktree?.head, goneFolder, diffRefresh, readInventory]);
  const currentDiff = inventory?.worktreeId === selectedWorktreeId ? inventory.summary : null;
  const workTabs = sessions.filter((session) => session.worktreeId === selectedWorktreeId);
  const replaceOpenTask = (next: TaskRequest | null) => setTask((current) => (current === taskOpen ? next : current));
  useEffect(() => {
    setTask(null);
    setQuote(null);
    setJump(null);
  }, [selectedWorktreeId, selectedWorktree?.folderGone, selectedWorktree?.path]);
  const overview = overviewRows({ projects, sessions, chatItems, needing: needingYou, gates: gatesByWorktree, queue: gate.queue, archivedPaths, keelLessBadge });
  const titleBar = (
    <TitleBar
      isDevBuild={snapshot !== null && !snapshot.isPackaged}
      loginShell={snapshot?.loginShell ?? null}
      dataDirs={snapshot?.dataDirs ?? []}
      dataDirChanges={snapshot?.firstLaunch.dataDirChanges ?? []}
      metrics={metrics}
      auth={latestChatAuth(sessions)}
      keelSetup={keelSetup}
      onOpenKeelSetup={() => setKeelSheetRequested(true)}
      overview={missing.length > 0 ? null : { needing: overview.filter((row) => row.group === 'needs-you').length, onOpen: () => setOverviewRequested('all') }}
    />
  );

  const closePanel = mode === 'full' ? undefined : () => setGateExpanded(false);
  const holdFocusIn = (region: GateRegion) => ({
    onFocus: () => {
      heldGateRegion.current = region;
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.isConnected) heldGateRegion.current = null;
    },
  });
  const gatePanel = (
    <SidePanel active={panelTab} onSelect={setPanelTab} busy={panelTab === 'gate' && (selectedGate?.checking ?? false)} {...holdFocusIn(gateInColumn ? 'column-panel' : 'overlay-panel')}>
      {panelTab === 'gate' ? (
        <GatePanel
          worktreeName={selectedWorktree ? shownWorktreeName(selectedWorktree) : null}
          folderGone={goneFolder !== null}
          view={selectedGate}
          openSessions={sessions}
          onJumpToSession={setActiveSessionId}
          onClose={closePanel}
          push={{ busy: publishing?.worktreeId === selectedWorktreeId ? publishing.kind : null, outcome: pushed?.worktreeId === selectedWorktreeId ? pushed.outcome : null, onPush: () => void publishSelectedWorktree('branch'), onOpenPullRequest: () => void publishSelectedWorktree('pull-request') }}
        />
      ) : panelTab === 'delivery' ? (
        <DeliveryPanel
          needing={needingYou}
          worktreeId={selectedWorktreeId}
          worktreeName={selectedWorktree ? shownWorktreeName(selectedWorktree) : null}
          folderGone={goneFolder !== null}
          view={selectedGate}
          sessions={sessions.filter((session) => session.worktreeId === selectedWorktreeId)}
          activeSessionId={activeSessionId}
          deliveries={deliveries}
          queue={gate.queue}
          onJumpToSession={setActiveSessionId}
          onOpenApproval={(chainId) => void openApproval(chainId)}
          onClose={closePanel}
        />
      ) : panelTab === 'artifacts' ? (
        <ArtifactsPanel
          api={api}
          worktreeId={selectedWorktreeId}
          worktreeName={selectedWorktree ? shownWorktreeName(selectedWorktree) : null}
          folderGone={goneFolder !== null}
          openName={openArtifact !== null && openArtifact.worktreeId === selectedWorktreeId ? openArtifact.name : null}
          onOpenName={(name) => setOpenArtifact(name === null || selectedWorktreeId === null ? null : { worktreeId: selectedWorktreeId, name })}
          filter={worktreeText(artifactFilters, selectedWorktreeId)}
          onFilter={(text) => setArtifactFilters((filters) => withWorktreeText(filters, selectedWorktreeId, text))}
          onClose={closePanel}
        />
      ) : (
        <ProgressPanel
          api={api}
          worktreeId={selectedWorktreeId}
          worktreeName={selectedWorktree ? shownWorktreeName(selectedWorktree) : null}
          folderGone={goneFolder !== null}
          text={worktreeText(progressDrafts, selectedWorktreeId)}
          onText={(text) => setProgressDrafts((drafts) => withWorktreeText(drafts, selectedWorktreeId, text))}
          onClose={closePanel}
        />
      )}
    </SidePanel>
  );

  if (missing.length > 0) {
    return (
      <div className="app-window">
        {titleBar}
        <TooltipLayer />
        <SetupScreen missing={missing} claudeChoice={snapshot!.claudeChoice} onChooseClaude={() => api.chooseClaude()} onClearClaudeChoice={() => api.clearClaudeChoice()} onCheckAgain={() => api.checkClaude()} onQuit={() => api.quit()} />
      </div>
    );
  }

  return (
    <div className="app-window">
      {titleBar}
      <TooltipLayer />
      {quote && quote.worktreeId === selectedWorktreeId && (
        <Sheet title="Add selection to a draft" onDismiss={() => setQuote(null)}>
          <pre className="task-note" tabIndex={0}>{quote.text}</pre>
          <div className="task-buttons">
            {workTabs.filter((tab) => isTranscriptKind(tab.kind) && isLiveSession(tab.state)).map((tab) => (
              <button key={tab.id} type="button" className={tab.id === noteChatId ? 'btn-ui primary' : 'btn-ui'} onClick={() => addDiffNoteToChat(tab.id, quote.text)}>
                {tab.kind === 'codex' ? 'Codex' : 'Claude'} · {tab.label}
              </button>
            ))}
            <button type="button" className="btn-ui" onClick={() => setQuote(null)}>Cancel</button>
          </div>
        </Sheet>
      )}
      {snapshot && dataDirsShell && (
        <DataDirsSheet loginShell={dataDirsShell} recheck={snapshot.firstLaunch.recheck} dataDirs={snapshot.dataDirs} onUse={() => void api.confirmDataDirs()} onQuit={() => api.quit()} />
      )}
      {pluginDirsSheetOpen && pendingPluginDirs && (
        <PluginDirsSheet
          file={pendingPluginDirs.file}
          value={pendingPluginDirs.value}
          onReview={() => void api.confirmPluginDirs()}
          onClose={() => setPluginDirsDismissed(pendingPluginDirs.value)}
        />
      )}
      {keelSheetView && (
        <KeelSetupSheet
          view={keelSheetView}
          onInstall={() => api.installKeel()}
          onUpdate={() => api.updateKeel()}
          onCopy={() => api.copyKeelCommands()}
          onCheckAgain={() => api.checkKeel().then((view) => setSnapshot((current) => (current ? { ...current, keelSetup: view } : current)))}
          onDismiss={dismissKeelSheet}
        />
      )}
      {showPreferencesSheet && (
        <PreferencesSheet
          preferences={preferences}
          binaries={snapshot?.binaries ?? []}
          claudeChoice={snapshot?.claudeChoice ?? NO_CLAUDE_CHOICE}
          onChooseClaude={() => api.chooseClaude()}
          onClearClaudeChoice={() => api.clearClaudeChoice()}
          onChange={(patch) => void api.setPreferences(patch)}
          onDismiss={() => setPreferencesRequested(false)}
          update={updateView}
          runningSessions={runningSessions}
          installFailure={installFailure}
          onCheckNow={() => void api.updateCheck()}
          onRestartToUpdate={restartToUpdate}
          onDismissInstallFailure={dismissInstallFailure}
          loginShell={snapshot?.loginShell ?? null}
          dataDirs={snapshot?.dataDirs ?? []}
          metrics={metrics}
        />
      )}
      {credentialHelperSheetOpen && pendingCredentialHelper && (
        <CredentialHelperSheet
          file={pendingCredentialHelper.file}
          settingKey={pendingCredentialHelper.key}
          digestPrefix={pendingCredentialHelper.digestPrefix}
          onReview={() => void api.confirmCredentialHelper(pendingCredentialHelper.key)}
          onClose={() => setCredentialHelperDismissed(pendingCredentialHelperId)}
        />
      )}
      {sheet?.kind === 'newWorktree' && <NewWorktreeSheet
          key={sheet.project.id}
          api={api}
          project={sheet.project}
          firstMessageRefusal={(message) => firstMessageRefusal(message, runningSessions, snapshot?.sessionCap ?? 0, { pluginDirs: pendingPluginDirs, credentialHelper: pendingCredentialHelper })}
          onCreated={(branch, firstMessage) => {
            setSheet(null);
            void selectCreatedWorktree(sheet.project.id, branch, firstMessage);
          }}
          onDone={closeSheet}
        />}
      {sheet?.kind === 'removeWorktree' && <RemoveWorktreeSheet api={api} worktree={sheet.worktree} onRemoved={() => worktreeRemoved(sheet.worktree)} onDone={closeSheet} />}
      {sheet?.kind === 'pastChats' && (
        <PastChatsSheet
          api={api}
          worktree={sheet.worktree}
          now={Date.now()}
          onOpened={(session) => {
            setSheet(null);
            setSessions((current) => (current.some((known) => known.id === session.id) ? current : [...current, session]));
            setActiveSessionId(session.id);
          }}
          onDone={closeSheet}
        />
      )}
      {sheet?.kind === 'removeProject' && (
        <RemoveProjectSheet
          project={sheet.project}
          runningSessions={sessions
            .filter((session) => sheet.project.worktrees.some((worktree) => worktree.id === session.worktreeId) && isLiveSession(session.state))
            .map((session) => ({ id: session.id, label: session.label }))}
          readHold={api.sessionHold}
          archivedCount={archivedWorktreeCount(sheet.project, archivedPaths)}
          onRemove={() => void removeProject(sheet.project, ownFolderIdBesideProject(projects, sheet.project.id))}
          onDone={closeSheet}
        />
      )}
      {sheet?.kind === 'closeTab' && (
        <CloseTabSheet
          session={sheet.session}
          reason={sheet.reason}
          onClose={() => {
            setSheet(null);
            void closeSession(sheet.session.id, sheet.fromContent);
          }}
          onDone={closeSheet}
          readHold={api.sessionHold}
          shellIsOpen={sessions.some((session) => session.id === sheet.session.id && session.state.phase === 'open')}
        />
      )}
      {overviewOpen && (
        <OverviewSheet
          api={api}
          rows={overview}
          initialFilter={overviewRequested}
          keelLessBadge={keelLessBadge}
          approvalError={approvalError}
          onOpenSession={(worktreeId, sessionId) => {
            closeOverview();
            showSessionForUse(worktreeId, sessionId);
          }}
          onOpenWorktree={(worktreeId) => {
            closeOverview();
            selectWorktree(worktreeId);
          }}
          onOpenApproval={(chainId) => void openApproval(chainId)}
          onOpenKeelSetup={() => {
            closeOverview();
            setKeelSheetRequested(true);
          }}
          onDismiss={closeOverview}
        />
      )}
      {paletteOpen && <CommandPalette entries={paletteList()} needingYou={needingYouEntries(projects, needingYou, { ...openOverlays, modalDialog: false })} onRun={runPaletteEntry} onClose={() => setPaletteOpen(false)} />}
      <div ref={banners} className="banners" role="status" {...holdBannerFocus}>
        {snapshot?.firstLaunch.dataDirsConfirmed && snapshot.firstLaunch.storage === 'saving' && (
          <div className="global-banner">Saving confirmations · Check for a macOS Keychain request.</div>
        )}
        {snapshot?.firstLaunch.dataDirsConfirmed && snapshot.isPackaged && snapshot.firstLaunch.storage === 'temporary' && (
          <div className="global-banner">Secure storage unavailable. Confirmations apply to this run only. Check Keychain access before restarting.</div>
        )}
        {metrics !== null && metrics.level !== 'normal' && <div className="global-banner">{memoryBannerText(metrics)}</div>}
        {installFailure !== null && <InstallFailureBanner reason={installFailure} onDismiss={dismissInstallFailure} />}
        {readyUpdate && (
          <div className="global-banner notice-banner">
            <span className="update-banner-text">
              <span>{readyBannerText(readyUpdate.version)}</span>
              {restartWarning !== null && <span>{restartWarning}</span>}
            </span>
            <button type="button" className="link-btn" onClick={restartToUpdate}>
              Restart to Update
            </button>
            <button type="button" className="link-btn" onClick={() => setUpdateBannerLaterAt(updateChanges)}>
              Later
            </button>
          </div>
        )}
        {railErrors.map((line) => (
          <div className="global-banner notice-banner" role="alert" key={line.kind}>
            <span>{line.text}</span>
            <button type="button" className="link-btn" onClick={() => dismissRailError(line.kind)}>
              Dismiss
            </button>
          </div>
        ))}
        {nothingNeedsYouShown && (
          <div className="global-banner notice-banner">
            <span>{NO_SESSION_NEEDS_YOU_TEXT}</span>
            <button type="button" className="link-btn" onClick={() => setNothingNeedsYouShown(false)}>
              Dismiss
            </button>
          </div>
        )}
        {noticeBanners.map((notice) => (
          <div className="global-banner notice-banner" key={noticeKey(notice)}>
            <span>{notice.text}</span>
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                focusTarget(notice.target);
                setNoticeBanners((current) => current.filter((shown) => shown !== notice));
              }}
            >
              Show
            </button>
            <button type="button" className="link-btn" onClick={() => setNoticeBanners((current) => current.filter((shown) => shown !== notice))}>
              Dismiss
            </button>
          </div>
        ))}
      </div>
      <div ref={workspaceRef} className={`workspace ${mode === 'compact' ? 'sidebar-railed' : ''} ${gateInColumn ? '' : 'gate-railed'}`} style={paneWidthVars(tracks, resizable)}>
        {mode === 'compact' ? (
          <SidebarRail
            projects={projects}
            sessions={sessions}
            unseen={unseen.ids}
            gates={gatesByWorktree}
            keelLessBadge={keelLessBadge}
            queue={gate.queue}
            selectedWorktreeId={selectedWorktreeId}
            collapsedRoots={collapsedRoots}
            archivedPaths={archivedPaths}
            focusRequest={sidebarFocusRequest}
            onFocused={clearSidebarFocusRequest}
            {...holdSidebarFocus}
            onSelectWorktree={selectWorktree}
            onToggleProject={toggleProject}
            onAddProject={() => void addProject()}
            onOpenApprovals={() => setOverviewRequested('needs-you')}
          />
        ) : (
          <Sidebar
            onOpenPalette={() => runMenuCommand.current('command-palette')}
            projects={projects}
            sessions={sessions}
            unseen={unseen.ids}
            worktreeTitles={worktreeTitles}
            selectedWorktreeId={selectedWorktreeId}
            collapsedRoots={collapsedRoots}
            archivedPaths={archivedPaths}
            archivedShownProjectIds={archivedShownProjectIds}
            archiveError={shownArchiveError(archiveError, sessions)}
            focusRequest={sidebarFocusRequest}
            onFocused={clearSidebarFocusRequest}
            {...holdSidebarFocus}
            addProjectError={addProjectError}
            gates={gatesByWorktree}
            keelLessBadge={keelLessBadge}
            queue={gate.queue}
            showUnread={gate.showUnread}
            approvalError={approvalError}
            onOpenApproval={(chainId) => void openApproval(chainId)}
            onSelectWorktree={selectWorktree}
            onToggleProject={toggleProject}
            onAddProject={() => void addProject()}
            onNewWorktree={(project) => setSheet({ kind: 'newWorktree', project })}
            onRemoveWorktree={(worktree) => setSheet({ kind: 'removeWorktree', worktree })}
            onArchiveWorktree={(worktree, archived) => void setWorktreeArchivedFromRow(worktree, archived)}
            onToggleArchivedShown={toggleArchivedShown}
            onRemoveProject={(project) => setSheet({ kind: 'removeProject', project })}
            markedWorktreeIds={markedWorktreeIds}
            bulkNote={bulkNote?.text ?? null}
            onMarkWorktree={markWorktree}
            onArchiveMarked={(archived) => void archiveMarked(archived)}
            onClearMarks={clearMarks}
          />
        )}
        {resizable.sidebar && splitter('sidebar')}
        <main className="center-pane" onFocus={closeOverlayUnderFocus}>
          <ChangeLinks.Provider value={selectedWorktree && currentDiff?.kind === 'read' && !goneFolder ? {
            root: selectedWorktree.path,
            files: currentDiff.files,
            jump: (link) => {
              setDiffOpen(true);
              setJump({ ...link, worktreeId: selectedWorktree.id });
            },
          } : null}>
          <SessionArea
            tasks={selectedWorktree && !goneFolder && (
              <WorktreeActions
                key={selectedWorktree.id}
                api={api}
                worktree={selectedWorktree}
                summary={currentDiff}
                empty={workTabs.length === 0}
                restored={workTabs.every((tab) => !isLiveSession(tab.state))}
                onRequest={openTask}
              />
            )}
            onCaptureTests={(selection) => openTask('handoff', selection)}
            api={api}
            router={router}
            hasProjects={(snapshot?.projects.length ?? 0) > 0}
            onAddProject={() => void addProject()}
            onOpenOverview={() => setOverviewRequested('all')}
            selectedWorktreeId={selectedWorktreeId}
            sessions={sessions}
            unseen={unseen.ids}
            chatItems={chatItems}
            activeSessionId={activeSessionId}
            sessionCap={snapshot?.sessionCap ?? 0}
            preferences={preferences}
            createError={shownStartError(startErrors.get(selectedWorktreeId) ?? null, runningSessions, sessionCap)}
            worktreeNote={selectedWorktreeNote(projects, selectedWorktreeId, archivedPaths)}
            goneFolder={goneFolder}
            onRemoveWorktree={() => {
              if (selectedWorktree) setSheet({ kind: 'removeWorktree', worktree: selectedWorktree });
            }}
            pendingConfirmations={{ pluginDirs: pendingPluginDirs, credentialHelper: pendingCredentialHelper }}
            onOpenConfirmation={reopenConfirmSheets}
            onStartAgain={(sessionId, kind, size) => void startAgainAfterRefusal(sessionId, kind, size)}
            newSessionSignal={newSessionSignal}
            newChatSignal={newChatSignal}
            newShellSignal={newShellSignal}
            newCodexSignal={newCodexSignal}
            focusSignal={focusSignal}
            draftNote={draftNote}
            findSignal={findSignal}
            onSelectSession={setActiveSessionId}
            onUseSession={selectTabForUse}
            onCreateSession={(kind, size) => void createSession(kind, size)}
            onCloseSession={requestCloseTab}
            onResumeSession={(sessionId, size) => void resumeSession(sessionId, size)}
            editor={preferences.editor}
            onOpenWorktree={(opener) => void openWorktree(opener)}
            onShowPastChats={() => {
              if (selectedWorktree) setSheet({ kind: 'pastChats', worktree: selectedWorktree });
            }}
            onDismissError={() => setStartError(selectedWorktreeId, null)}
            onStartRefused={(note) => setStartError(selectedWorktreeId, { kind: 'cap', text: note })}
          />
          {taskOpen && selectedWorktree && (
            <TaskSheet
              key={selectedWorktree.id + ':' + taskOpen.command}
              api={api}
              worktree={selectedWorktree}
              readInventory={readInventory}
              request={taskOpen}
              activeItems={activeSessionId ? chatItems[activeSessionId] ?? [] : []}
              transcripts={workTabs.map((tab) => chatItems[tab.id] ?? [])}
              refusal={capRefusal(runningSessions, sessionCap)?.text ?? null}
              onRequest={(command, selection) => replaceOpenTask({ command, worktreeId: selectedWorktree.id, selection })}
              onDraft={async (kind, text) => {
                const startError = await createSession(kind, FALLBACK_TERMINAL_SIZE, text);
                if (startError === null) replaceOpenTask(null);
                return startError;
              }}
              onDismiss={() => setTask(null)}
            />
          )}
          </ChangeLinks.Provider>
          <DiffDrawer
            readInventory={readInventory}
            jump={jump?.worktreeId === selectedWorktreeId ? jump : null}
            api={api}
            worktreeId={selectedWorktreeId}
            open={diffOpen}
            folderGone={goneFolder !== null}
            refreshSignal={diffRefresh}
            storedHeight={snapshot?.diffDrawerHeight ?? null}
            onToggle={() => setDiffOpen((open) => !open)}
            chatTakesNote={noteChatId !== null}
            onAddToChat={(text) => selectedWorktreeId && setQuote({ worktreeId: selectedWorktreeId, text })}
          />
        </main>
        {resizable.gate && splitter('gate')}
        {gateInColumn ? (
          gatePanel
        ) : (
          <GateRail view={selectedGate} keelLessBadge={keelLessBadge} folderGone={goneFolder !== null} expanded={gateExpanded} toggleRef={railToggle} {...holdFocusIn('rail')} onToggle={() => setGateExpanded((expanded) => !expanded)} />
        )}
        {!gateInColumn && gateExpanded && (
          <div className="gate-overlay" onKeyDown={closeOverlayOnEscape}>
            {gatePanel}
          </div>
        )}
      </div>
    </div>
  );
}

function paneWidthVars(tracks: PaneTracks, resizable: Record<PaneSide, boolean>): CSSProperties {
  return {
    ...(resizable.sidebar ? { '--sidebar-width': `${tracks.sidebar}px` } : {}),
    ...(resizable.gate ? { '--gate-width': `${tracks.gate}px` } : {}),
  } as CSSProperties;
}

function useElementWidth(): [(element: HTMLElement | null) => void, number] {
  const [width, setWidth] = useState(() => window.innerWidth);
  const [tracker] = useState(
    () =>
      new ElementWidthTracker(
        (report) =>
          new ResizeObserver(([entry]) => {
            if (entry) report(entry.contentRect.width);
          }),
        setWidth,
      ),
  );
  return [tracker.attach, width];
}

function useFocusKeptOnDisabledPress(): void {
  useEffect(() => {
    const keepFocus = (event: PointerEvent) => {
      if (pressLandsOnDisabledControl(event.target as Element | null)) event.preventDefault();
    };
    document.addEventListener('pointerdown', keepFocus, true);
    return () => document.removeEventListener('pointerdown', keepFocus, true);
  }, []);
}

function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
    };
  }, []);
  return focused;
}

function useLayoutMode(): LayoutMode {
  const [mode, setMode] = useState<LayoutMode>(() => layoutMode(window.innerWidth));
  useEffect(() => {
    const queries = [GATE_RAIL_BELOW_PX, SIDEBAR_RAIL_BELOW_PX].map((px) => window.matchMedia(`(max-width: ${px - 1}px)`));
    const update = () => setMode(layoutMode(window.innerWidth));
    for (const query of queries) query.addEventListener('change', update);
    return () => {
      for (const query of queries) query.removeEventListener('change', update);
    };
  }, []);
  return mode;
}
