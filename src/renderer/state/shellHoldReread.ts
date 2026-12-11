import type { CloseHold } from '../../shared/ipc.ts';
import { startTicking, type TickTimer } from '../chat/chatView.ts';

export const SHELL_HOLD_REREAD_MS = 1000;

export function rereadShellHold(readHold: () => Promise<CloseHold | null>, onHold: (hold: CloseHold | null) => void, timer?: TickTimer): () => void {
  let watching = true;
  let reading = false;
  const reread = () => {
    if (reading) return;
    reading = true;
    const finish = () => {
      reading = false;
    };
    void readHold().then((hold) => {
      finish();
      if (watching) onHold(hold);
    }, finish);
  };
  const stopTicking = startTicking(reread, SHELL_HOLD_REREAD_MS, timer);
  return () => {
    watching = false;
    stopTicking();
  };
}

export function readShellHolds(sessionIds: readonly string[], readHold: (sessionId: string) => Promise<CloseHold | null>, onHold: (sessionId: string, hold: CloseHold) => void): () => void {
  let watching = true;
  for (const sessionId of sessionIds) {
    void readHold(sessionId).then(
      (hold) => {
        if (watching && hold !== null) onHold(sessionId, hold);
      },
      () => undefined,
    );
  }
  return () => {
    watching = false;
  };
}
