import { existsSync } from 'node:fs';
import path from 'node:path';

const DEV_ICON = ['build-resources', 'icon-dev.png'] as const;

export function devDockIconPath(isPackaged: boolean, appPath: string, exists: (file: string) => boolean = existsSync): string | null {
  if (isPackaged) return null;
  const icon = path.join(appPath, ...DEV_ICON);
  return exists(icon) ? icon : null;
}
