import type { UpdateState, UpdateView } from '../../shared/update.ts';
import type { Logger } from '../log.ts';
import type { InstallPaths, Updater } from './updater.ts';

export type UpdaterLike = Pick<Updater, 'state' | 'check' | 'requestInstallOnQuit' | 'installPaths'>;

export interface UpdateControlsDeps {
  makeUpdater: (onChange: (state: UpdateState) => void) => UpdaterLike;
  runningVersion: string;
  automatic: () => boolean;
  installFailure: string | null;
  publish: (view: UpdateView) => void;
  quit: () => void;
  log: Logger;
}

export interface UpdateControls {
  view(): UpdateView;
  check(): Promise<void>;
  automaticCheck(): Promise<void>;
  install(): boolean;
  installRequested(): boolean;
  installPaths(): Promise<InstallPaths | null>;
}

export function updateControls({ makeUpdater, runningVersion, automatic, installFailure, publish, quit, log }: UpdateControlsDeps): UpdateControls {
  let lastInstallFailure = installFailure;
  let requested = false;
  const viewOf = (state: UpdateState): UpdateView => ({ runningVersion, automatic: automatic(), state, installFailure: state.phase === 'off' ? null : lastInstallFailure });
  const updater = makeUpdater((state) => publish(viewOf(state)));
  return {
    view: () => viewOf(updater.state()),
    check: () => {
      if (lastInstallFailure !== null) {
        lastInstallFailure = null;
        publish(viewOf(updater.state()));
      }
      return updater.check();
    },
    automaticCheck: () => updater.check(),
    install: () => {
      if (!updater.requestInstallOnQuit()) return false;
      requested = true;
      log('update.install_requested', { version: versionOf(updater.state()) });
      quit();
      return true;
    },
    installRequested: () => requested,
    installPaths: () => updater.installPaths(),
  };
}

function versionOf(state: UpdateState): string | null {
  return state.phase === 'ready' ? state.version : null;
}
