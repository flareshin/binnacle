import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ownerWindowText } from '../src/main/ownerWindowPage.ts';
import { APPROVAL_DIALOG_BUTTONS, approvalDialogText, openApprovalDialog, touchIdPromptText, type ApprovalDialogOptions } from '../src/main/approvalDialog.ts';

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
    unread: [{ root: '/repos/scratch', failure: 'exit 2' }],
  });
  assert.equal(text.message, `Approve review chain ${CHAIN} in Terminal.app`);
  assert.deepEqual(text.blocks, [
    {
      kind: 'rows',
      rows: [
        { key: 'repos', value: 'flareshin/binnacle, flareshin/keel' },
        { key: 'flareshin/binnacle', value: 'head verdict PASS, evidence id review-20261207T110000Z-0000aaaa' },
        { key: 'flareshin/keel', value: 'head verdict PASS, evidence id review-20261207T103906Z-04bdb856' },
        { key: 'first check', value: `keel evidence show --root ${CHAIN}` },
        { key: 'then type', value: `keel approve ${CHAIN}` },
        { key: 'Touch ID text', value: `approve merging review chain ${CHAIN} in flareshin/binnacle, flareshin/keel` },
      ],
    },
    { kind: 'text', text: 'binnacle read only the repos open in it. If Touch ID names other repos, a chain with this id exists there too.' },
    { kind: 'rows', rows: [{ key: 'not read', value: '/repos/scratch (exit 2)' }] },
  ]);
  assert.deepEqual(APPROVAL_DIALOG_BUTTONS, ['Close']);
});

test('the Touch ID text sorts the repos by code unit and joins them with ", "', () => {
  assert.equal(touchIdPromptText(CHAIN, ['owner/b', 'Owner/a', 'owner/a']), `approve merging review chain ${CHAIN} in Owner/a, owner/a, owner/b`);
});

test('the Touch ID text matches the format in keel-approve-signer.swift', { skip: !existsSync(SIGNER) && 'keel checkout not present' }, () => {
  const swift = readFileSync(SIGNER, 'utf8');
  assert.match(swift, /return "approve merging review chain \\\(root\) in \\\(heads\.keys\.sorted\(\)\.joined\(separator: ", "\)\)"/);
});

test('the approval dialog is shown with only the Close button, and whatever it returns changes nothing', async () => {
  const shown: ApprovalDialogOptions[] = [];
  const logged: Array<[string, unknown]> = [];
  const heads = [{ id: CHAIN, repo: 'flareshin/binnacle', verdict: 'PASS' as const, headEvidenceId: 'review-20261207T110000Z-0000aaaa', approved: false }];
  for (const answer of [{ response: 0 }, { response: 7, checkboxChecked: true }, undefined]) {
    const result = await openApprovalDialog(
      {
        confirmChain: async () => ({ ok: true, chainId: CHAIN, heads, unread: [] }),
        showOwnerWindow: async (options) => {
          shown.push(options);
          return answer;
        },
        log: (event, fields) => logged.push([event, fields]),
      },
      CHAIN,
    );
    assert.deepEqual(result, { ok: true });
  }
  const shownText = [
    'repos: flareshin/binnacle',
    'flareshin/binnacle: head verdict PASS, evidence id review-20261207T110000Z-0000aaaa',
    `first check: keel evidence show --root ${CHAIN}`,
    `then type: keel approve ${CHAIN}`,
    `Touch ID text: approve merging review chain ${CHAIN} in flareshin/binnacle`,
    'binnacle read only the repos open in it. If Touch ID names other repos, a chain with this id exists there too.',
  ].join('\n');
  assert.equal(shown.length, 3);
  for (const options of shown) {
    assert.equal(ownerWindowText(options.blocks), shownText);
    assert.deepEqual(options.buttons, [...APPROVAL_DIALOG_BUTTONS]);
    assert.deepEqual([options.type, options.defaultId, options.cancelId], ['none', 0, 0]);
  }
  assert.deepEqual(logged, Array(3).fill(['approval.dialog_shown', { chainId: CHAIN, message: `Approve review chain ${CHAIN} in Terminal.app`, detail: shownText }]));
});

test('a chain that is no longer confirmed shows no dialog and returns the refusal', async () => {
  let shown = 0;
  const result = await openApprovalDialog(
    { confirmChain: async () => ({ ok: false, error: 'This chain is not in the approval queue' }), showOwnerWindow: async () => void shown++, log: () => {} },
    CHAIN,
  );
  assert.deepEqual(result, { ok: false, error: 'This chain is not in the approval queue' });
  assert.equal(shown, 0);
});
