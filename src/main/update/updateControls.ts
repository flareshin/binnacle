import type { UpdateState, UpdateView } from '../../shared/update.ts';
import type { Logger } from '../log.ts';
import type { SwapOutcome, Updater } from './updater.ts';

export type UpdaterLike = Pick<Updater, 'state' | 'check' | 'requestInstallOnQuit' | 'swapIfRequested'>;

export interface UpdateControlsDeps {
  makeUpdater: (onChange: (state: UpdateState) => void) => UpdaterLike;
  runningVersion: string;
  automatic: () => boolean;
  publish: (view: UpdateView) => void;
  quit: () => void;
  log: Logger;
}

export interface UpdateControls {
  view(): UpdateView;
  check(): Promise<void>;
  install(): boolean;
  swapIfRequested(): Promise<SwapOutcome>;
}

export function updateControls({ makeUpdater, runningVersion, automatic, publish, quit, log }: UpdateControlsDeps): UpdateControls {
  const viewOf = (state: UpdateState): UpdateView => ({ runningVersion, automatic: automatic(), state });
  const updater = makeUpdater((state) => publish(viewOf(state)));
  return {
    view: () => viewOf(updater.state()),
    check: () => updater.check(),
    install: () => {
      if (!updater.requestInstallOnQuit()) return false;
      log('update.install_requested', { version: versionOf(updater.state()) });
      quit();
      return true;
    },
    swapIfRequested: () => updater.swapIfRequested(),
  };
}

function versionOf(state: UpdateState): string | null {
  return state.phase === 'ready' ? state.version : null;
}
