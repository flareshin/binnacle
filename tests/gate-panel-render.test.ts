import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { GateView } from '../src/shared/gate.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { GatePanel } = await importTsx<{ GatePanel: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/GatePanel.tsx');

function gatedView(checking: boolean): GateView {
  return {
    worktreeId: 'w1',
    git: null,
    checking,
    checkedAt: '2026-12-07T10:00:00.000Z',
    check: { kind: 'read', ok: true, gated: true, risk: 'standard', rootRunId: 'rv-20261207T101712Z-f58ac8', reasons: [] },
    show: { kind: 'read', repo: 'owner/web-app', chain: { id: 'rv-20261207T101712Z-f58ac8', repo: 'owner/web-app', verdict: 'PASS', headEvidenceId: 'review-1', approved: true }, testsRecorded: true },
    score: null,
    denies: { kind: 'read', rows: [] },
  };
}

function render(view: GateView): string {
  return renderToStaticMarkup(createElement(GatePanel, { worktreeName: 'feat-login', view, openSessions: [], onJumpToSession: () => {} }));
}

test('while keel is being read the rendered gate panel shows checking… in place of the signed, review and tests values', () => {
  const checking = render(gatedView(true));
  assert.doesNotMatch(checking, /signed approved/);
  assert.doesNotMatch(checking, />PASS</);
  assert.doesNotMatch(checking, />recorded</);
  assert.ok((checking.match(/checking…/g) ?? []).length >= 4, checking);
  assert.match(checking, /aria-busy="true"/);

  const settled = render(gatedView(false));
  assert.match(settled, /signed approved/);
  assert.match(settled, />PASS</);
  assert.match(settled, />recorded</);
  assert.doesNotMatch(settled, /checking…/);
});
