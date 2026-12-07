export interface QuitGuardDeps {
  closeAll: () => Promise<void>;
  quit: () => void;
  log: (event: string, fields?: Record<string, unknown>) => void;
}

export function beforeQuitHandler({ closeAll, quit, log }: QuitGuardDeps): (event: { preventDefault(): void }) => void {
  let quitting: Promise<void> | null = null;
  let sessionsClosed = false;
  return (event) => {
    if (sessionsClosed) return;
    event.preventDefault();
    if (quitting) return;
    log('app.quit_requested');
    quitting = closeAll()
      .catch((error: unknown) => log('app.close_failed', { message: error instanceof Error ? error.message : String(error) }))
      .finally(() => {
        sessionsClosed = true;
        log('app.sessions_closed');
        quit();
      });
  };
}
