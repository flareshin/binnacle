import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PREVIOUS_BUNDLE_NAME, UPDATE_OFF_TEXT, type UpdateOffReason, type UpdateState } from '../src/shared/update.ts';
import { INSTALL_FAILURE_REASONS, UNKNOWN_INSTALL_FAILURE } from '../src/main/update/installHelper.ts';
import { checkNowDisabled, INSTALL_FAILURE_TEXT, installFailureText, readyBannerText, restartWarningText, updateStatusText } from '../src/renderer/state/updateText.ts';

function status(state: UpdateState): string {
  return updateStatusText({ runningVersion: '0.1.0', automatic: true, state, installFailure: null });
}

test('every off reason shows its own text', () => {
  for (const reason of Object.keys(UPDATE_OFF_TEXT) as UpdateOffReason[]) assert.equal(status({ phase: 'off', reason }), UPDATE_OFF_TEXT[reason]);
});

test('idle reads as never checked, up to date, or no release published', () => {
  assert.equal(status({ phase: 'idle', checkedAt: null, foundNothing: false }), 'Not checked yet.');
  assert.equal(status({ phase: 'idle', checkedAt: 1_000, foundNothing: false }), 'binnacle is up to date.');
  assert.equal(status({ phase: 'idle', checkedAt: 1_000, foundNothing: true }), 'No release has been published yet.');
});

test('checking, downloading, ready and failed each say where the update is', () => {
  assert.equal(status({ phase: 'checking' }), 'Checking…');
  assert.equal(status({ phase: 'downloading', version: '0.2.0', receivedBytes: 0, totalBytes: 400 }), 'Downloading 0.2.0: 0%');
  assert.equal(status({ phase: 'downloading', version: '0.2.0', receivedBytes: 133, totalBytes: 400 }), 'Downloading 0.2.0: 33%');
  assert.equal(status({ phase: 'downloading', version: '0.2.0', receivedBytes: 400, totalBytes: 400 }), 'Downloading 0.2.0: 100%');
  assert.equal(status({ phase: 'downloading', version: '0.2.0', receivedBytes: 10, totalBytes: 0 }), 'Downloading 0.2.0: 0%');
  assert.equal(status({ phase: 'ready', version: '0.2.0', notes: 'n' }), '0.2.0 is ready to install.');
  assert.equal(status({ phase: 'failed', step: 'verify', reason: 'signature_not_ours' }), 'Update failed at verify: signature_not_ours');
});

test('Check Now is held only while a check cannot start', () => {
  assert.equal(checkNowDisabled({ phase: 'off', reason: 'development_build' }), true);
  assert.equal(checkNowDisabled({ phase: 'checking' }), true);
  assert.equal(checkNowDisabled({ phase: 'downloading', version: '0.2.0', receivedBytes: 0, totalBytes: 1 }), true);
  assert.equal(checkNowDisabled({ phase: 'ready', version: '0.2.0', notes: '' }), true);
  assert.equal(checkNowDisabled({ phase: 'idle', checkedAt: null, foundNothing: false }), false);
  assert.equal(checkNowDisabled({ phase: 'failed', step: 'download', reason: 'network: reset' }), false);
});

test('the banner names the version, and the restart warning counts the running sessions only when there are any', () => {
  assert.equal(readyBannerText('0.2.0'), 'binnacle 0.2.0 is ready. Restart to update.');
  assert.equal(restartWarningText(0), null);
  assert.equal(restartWarningText(1), '1 running session will stop.');
  assert.equal(restartWarningText(3), '3 running sessions will stop.');
});

test('the main window shows the ready banner with Restart to Update and Later as buttons, and Later hides it until the next update change', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.includes("const runningSessions = sessions.filter((session) => isLiveSession(session.state)).length;"));
  assert.ok(app.includes("const readyUpdate = updateView?.state.phase === 'ready' && updateBannerLaterAt !== updateChanges ? updateView.state : null;"));
  assert.ok(app.includes('const restartToUpdate = () => void api.updateInstall();'));
  assert.ok(app.includes('      setUpdateChanges((count) => count + 1);'));
  assert.match(
    app,
    /<span>\{readyBannerText\(readyUpdate\.version\)\}<\/span>\n {14}\{restartWarning !== null && <span>\{restartWarning\}<\/span>\}\n {12}<\/span>\n {12}<button type="button" className="link-btn" onClick=\{restartToUpdate\}>\n {14}Restart to Update\n {12}<\/button>\n {12}<button type="button" className="link-btn" onClick=\{\(\) => setUpdateBannerLaterAt\(updateChanges\)\}>\n {14}Later\n/,
  );
});

test('every install failure main can report has its own sentence, and a failed re-check at quit names its reason', () => {
  for (const reason of [...INSTALL_FAILURE_REASONS, UNKNOWN_INSTALL_FAILURE]) assert.ok(INSTALL_FAILURE_TEXT.has(reason), reason);
  assert.equal(status({ phase: 'failed', step: 'install', reason: 'still_running' }), 'The update could not be installed: binnacle was still running.');
  assert.equal(status({ phase: 'failed', step: 'install', reason: 'old_not_moved' }), 'The update could not be installed: the installed app could not be moved aside, so it was left as it was.');
  assert.equal(status({ phase: 'failed', step: 'install', reason: 'new_not_moved' }), 'The update could not be installed: the new version could not be moved into place, so the installed app was put back.');
  assert.equal(status({ phase: 'failed', step: 'install', reason: 'unknown' }), 'The update could not be installed.');
  assert.equal(installFailureText('not_restored'), `The update could not be installed, and the previous app could not be put back. It is in the hidden folder ${PREVIOUS_BUNDLE_NAME} beside where binnacle was installed. Download binnacle again.`);
  assert.equal(PREVIOUS_BUNDLE_NAME, '.binnacle-previous.app');
  assert.equal(installFailureText('check_failed'), 'The update could not be installed: the downloaded version failed its check again at restart, so the installed app was left as it was.');
  assert.equal(installFailureText('sessions_not_closed'), 'The update could not be installed: the sessions did not close cleanly, so the installed app was left as it was.');
  assert.equal(installFailureText('new_not_moved'), 'The update could not be installed: the new version could not be moved into place, so the installed app was put back.');
  assert.equal(installFailureText('rm -rf ~'), 'The update could not be installed.');
  assert.equal(status({ phase: 'failed', step: 'install', reason: 'signature_broken' }), 'The update could not be installed: the downloaded version failed its check (signature_broken).');
  assert.equal(status({ phase: 'failed', step: 'install', reason: 'constructor' }), 'The update could not be installed: the downloaded version failed its check (constructor).');
});

test('a system tool that could not run gets its own sentence at verify and at install, not a failed check', () => {
  const sentence = 'The update could not be installed: a system tool could not run, so the installed app was left as it was. binnacle tries the update again at the next check.';
  assert.equal(status({ phase: 'failed', step: 'verify', reason: 'tool_failed' }), sentence);
  assert.equal(status({ phase: 'failed', step: 'install', reason: 'tool_failed' }), sentence);
  assert.equal(installFailureText('tool_failed'), sentence);
  assert.equal(status({ phase: 'failed', step: 'verify', reason: 'signature_not_ours' }), 'Update failed at verify: signature_not_ours');
});
