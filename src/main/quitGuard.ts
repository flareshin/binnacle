export interface QuitGuardDeps {
  closeAll: () => Promise<void>;
  beforeExit?: () => Promise<void>;
  exit: (code: number) => void;
  log: (event: string, fields?: Record<string, unknown>) => void;
  now: () => number;
}

export function beforeQuitHandler({ closeAll, beforeExit, exit, log, now }: QuitGuardDeps): (event: { preventDefault(): void }) => void {
  let quitting: Promise<void> | null = null;
  let sessionsClosed = false;
  return (event) => {
    if (sessionsClosed) return;
    event.preventDefault();
    if (quitting) return;
    log('app.quit_requested');
    const requestedAt = now();
    quitting = closeAll()
      .catch((error: unknown) => log('app.close_failed', { message: error instanceof Error ? error.message : String(error) }))
      .then(() => log('app.sessions_closed', { closeMs: Math.round(now() - requestedAt) }))
      .then(() => beforeExit?.())
      .catch((error: unknown) => log('app.before_exit_failed', { message: error instanceof Error ? error.message : String(error) }))
      .finally(() => {
        sessionsClosed = true;
        exit(0);
      });
  };
}
