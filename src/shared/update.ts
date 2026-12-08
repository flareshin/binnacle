export const PREVIOUS_BUNDLE_NAME = '.binnacle-previous.app';

export type UpdateOffReason ='no_release_key' | 'development_build' | 'not_a_bundle' | 'translocated' | 'on_a_volume' | 'not_writable';

export type UpdateStep = 'check' | 'download' | 'verify' | 'install';

export type UpdateState =
  | { phase: 'off'; reason: UpdateOffReason }
  | { phase: 'idle'; checkedAt: number | null; foundNothing: boolean }
  | { phase: 'checking' }
  | { phase: 'downloading'; version: string; receivedBytes: number; totalBytes: number }
  | { phase: 'ready'; version: string; notes: string }
  | { phase: 'failed'; step: UpdateStep; reason: string };

export interface UpdateView {
  runningVersion: string;
  automatic: boolean;
  state: UpdateState;
  installFailure: string | null;
}

export const UPDATE_OFF_TEXT: Record<UpdateOffReason, string> = {
  no_release_key: 'This build has no release key, so it does not check for updates.',
  development_build: 'A development build does not update itself.',
  not_a_bundle: 'binnacle is not running from an app bundle, so it cannot update itself.',
  translocated: 'Move binnacle to the Applications folder and open it from there to get updates.',
  on_a_volume: 'binnacle is running from a disk image. Drag it to the Applications folder to get updates.',
  not_writable: 'binnacle cannot write to the folder it is installed in, so it cannot update itself.',
};
