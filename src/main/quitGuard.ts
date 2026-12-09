export interface PreventableEvent {
  preventDefault(): void;
}

export interface QuitGuardDeps {
  sessionsToEnd: () => number;
  askToQuit: (sessions: number) => Promise<boolean>;
  requestQuit: () => void;
  whenQuitting?: () => void;
  closeAll: () => Promise<void>;
  beforeExit?: (sessionsClosed: boolean) => Promise<void>;
  exit: (code: number) => void;
  log: (event: string, fields?: Record<string, unknown>) => void;
  now: () => number;
}

export interface QuitGuard {
  beforeQuit(event: PreventableEvent): void;
  windowClose(event: PreventableEvent): void;
}

type QuitPhase = 'open' | 'asking' | 'closing' | 'closed';

export interface QuitAskInputs {
  liveSessions: number;
  installRequested: boolean;
  unattended: boolean;
}

export function sessionsToAskAbout({ liveSessions, installRequested, unattended }: QuitAskInputs): number {
  return installRequested || unattended ? 0 : liveSessions;
}

export const QUIT_RESPONSE = 0;
const CANCEL_RESPONSE = 1;

export interface QuitPrompt {
  type: 'warning';
  buttons: string[];
  defaultId: number;
  cancelId: number;
  message: string;
  detail: string;
}

const AGENT_TABS_AFTER_QUIT_TEXT = 'A Chat or Agent Terminal tab comes back ended and read-only at the next launch';
const SHELL_TABS_AFTER_QUIT_TEXT = 'a Shell tab does not come back';

export function quitPrompt(sessions: number, shells: number): QuitPrompt {
  const detail = `${sessions === 1 ? '1 running session' : `${sessions} running sessions`} will stop. ${tabsAfterQuitText(sessions, shells)}`;
  return { type: 'warning', buttons: ['Quit', 'Cancel'], defaultId: QUIT_RESPONSE, cancelId: CANCEL_RESPONSE, message: 'Quit binnacle?', detail };
}

export function quitGuard({ sessionsToEnd, askToQuit, requestQuit, whenQuitting, closeAll, beforeExit, exit, log, now }: QuitGuardDeps): QuitGuard {
  let phase: QuitPhase = 'open';

  const closeSessionsThenExit = () => {
    phase = 'closing';
    whenQuitting?.();
    const requestedAt = now();
    let closedCleanly = true;
    void closeAll()
      .catch((error: unknown) => {
        closedCleanly = false;
        log('app.close_failed', { message: messageOf(error) });
      })
      .then(() => log('app.sessions_closed', { closeMs: Math.round(now() - requestedAt) }))
      .then(() => beforeExit?.(closedCleanly))
      .catch((error: unknown) => log('app.before_exit_failed', { message: messageOf(error) }))
      .finally(() => {
        phase = 'closed';
        exit(0);
      });
  };

  const askThenQuit = (sessions: number) => {
    phase = 'asking';
    log('app.quit_asked', { sessions });
    void askToQuit(sessions)
      .catch((error: unknown) => {
        log('app.quit_ask_failed', { message: messageOf(error) });
        return false;
      })
      .then((quit) => {
        if (quit) {
          closeSessionsThenExit();
          return;
        }
        phase = 'open';
        log('app.quit_cancelled', { sessions });
      });
  };

  return {
    beforeQuit(event) {
      if (phase === 'closed') return;
      event.preventDefault();
      if (phase !== 'open') return;
      log('app.quit_requested');
      const sessions = sessionsToEnd();
      if (sessions === 0) closeSessionsThenExit();
      else askThenQuit(sessions);
    },
    windowClose(event) {
      if (phase === 'closed') return;
      if (phase === 'open' && sessionsToEnd() === 0) return;
      event.preventDefault();
      requestQuit();
    },
  };
}

function tabsAfterQuitText(sessions: number, shells: number): string {
  if (shells === 0) return `${AGENT_TABS_AFTER_QUIT_TEXT}.`;
  if (shells === sessions) return 'A Shell tab does not come back.';
  return `${AGENT_TABS_AFTER_QUIT_TEXT}; ${SHELL_TABS_AFTER_QUIT_TEXT}.`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
