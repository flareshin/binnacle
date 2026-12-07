import { fileURLToPath } from 'node:url';
import type { IpcSender } from './ipcHandlers.ts';

export function isAppFrame(event: IpcSender, rendererIndex: string): boolean {
  const url = URL.parse(event.senderFrame?.url ?? '');
  if (url === null || url.protocol !== 'file:' || url.host !== '') return false;
  return fileURLToPath(url) === rendererIndex;
}
