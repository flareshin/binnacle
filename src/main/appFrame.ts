import { isAppIndexUrl } from './appProtocol.ts';
import type { IpcSender } from './ipcHandlers.ts';

export function isAppFrame(event: IpcSender): boolean {
  return isAppIndexUrl(event.senderFrame?.url);
}
