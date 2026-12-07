import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { APPROVAL_DIALOG_BUTTONS, approvalDialogText, touchIdPromptText } from '../src/main/approvalDialog.ts';

const SIGNER = path.join(os.homedir(), 'git/keel/lib/approver/keel-approve-signer.swift');
const CHAIN = 'rv-20261207T101712Z-f58ac8';

test('the dialog text is exact: repos, verdicts, evidence ids, the check, the command and the Touch ID text', () => {
  const text = approvalDialogText({
    ok: true,
    chainId: CHAIN,
    heads: [
      { id: CHAIN, repo: 'flareshin/binnacle', verdict: 'PASS', headEvidenceId: 'review-20261207T110000Z-0000aaaa', approved: false },
      { id: CHAIN, repo: 'flareshin/keel', verdict: 'PASS', headEvidenceId: 'review-20261207T103906Z-04bdb856', approved: false },
    ],
    unread: [{ root: '/repos/scratch', detail: 'exit 2: keel: /repos/scratch is not a git repository with an origin remote' }],
  });
  assert.equal(text.message, `Approve review chain ${CHAIN} in Terminal.app`);
  assert.equal(
    text.detail,
    [
      'Repos: flareshin/binnacle, flareshin/keel',
      'flareshin/binnacle: head verdict PASS, evidence id review-20261207T110000Z-0000aaaa',
      'flareshin/keel: head verdict PASS, evidence id review-20261207T103906Z-04bdb856',
      '',
      `First check: keel evidence show --root ${CHAIN}`,
      `Then type: keel approve ${CHAIN}`,
      '',
      'Touch ID text:',
      `approve merging review chain ${CHAIN} in flareshin/binnacle, flareshin/keel`,
      '',
      'binnacle read only the repos open in it. If Touch ID names other repos, a chain with this id exists there too.',
      'Not read: /repos/scratch (exit 2: keel: /repos/scratch is not a git repository with an origin remote)',
    ].join('\n'),
  );
  assert.deepEqual(APPROVAL_DIALOG_BUTTONS, ['Close']);
});

test('the Touch ID text sorts the repos by code unit and joins them with ", "', () => {
  assert.equal(touchIdPromptText(CHAIN, ['owner/b', 'Owner/a', 'owner/a']), `approve merging review chain ${CHAIN} in Owner/a, owner/a, owner/b`);
});

test('the Touch ID text matches the format in keel-approve-signer.swift', { skip: !existsSync(SIGNER) && 'keel checkout not present' }, () => {
  const swift = readFileSync(SIGNER, 'utf8');
  assert.match(swift, /return "approve merging review chain \\\(root\) in \\\(heads\.keys\.sorted\(\)\.joined\(separator: ", "\)\)"/);
});
