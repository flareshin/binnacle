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
  assert.doesNotMatch(checking, /approval recorded/);
  assert.doesNotMatch(checking, />PASS</);
  assert.doesNotMatch(checking, />recorded</);
  assert.ok((checking.match(/checking…/g) ?? []).length >= 4, checking);

  const settled = render(gatedView(false));
  assert.match(settled, /approval recorded/);
  assert.match(settled, />PASS</);
  assert.match(settled, />recorded</);
  assert.doesNotMatch(settled, /checking…/);
});

test('an ungated repo says what ungated means, and the risk and gated rows carry their glossary meaning', () => {
  const ungated = render({ ...gatedView(false), check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] }, show: { kind: 'not_read' } } as GateView);
  assert.match(ungated, /ungated: this repo is not in keel&#x27;s registry<div class="gp-detail">keel does not check its pushes and merges, so no review or approval shows here\. Where keel&#x27;s hooks are on, they still run in sessions started here, and what they stop is listed under Recent denies\.<\/div>/);
  assert.match(ungated, /<div data-tip="An agent can edit a repo&#x27;s row in keel&#x27;s registry\. binnacle is meant to warn when that row changes; that warning is not built yet\.">changes to keel&#x27;s registry are not shown yet<\/div>/);
  assert.doesNotMatch(ungated, /registry not tracked yet/);
  assert.match(ungated, /data-tip="The registry&#x27;s label for how strict keel&#x27;s gate is for this repo"[^>]*><span class="gp-label">risk</);
  assert.match(ungated, /data-tip="A gated repo is listed in keel&#x27;s registry: keel checks its pushes and merges"[^>]*><span class="gp-label">gated</);

  const gated = render(gatedView(false));
  assert.doesNotMatch(gated, /keel does not check its pushes and merges/);
  assert.match(gated, /data-tip="The latest review&#x27;s result: PASS or NEEDS_FIXES"[^>]*><span class="gp-label">review</);
});

test('the gated row says yes or no, and a check that could not be read is not called ungated', () => {
  const gatedRow = (html: string) => /<span class="gp-label">gated<\/span><span class="gp-value">([^<]*)</.exec(html)?.[1];
  const ungated = render({ ...gatedView(false), check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] } } as GateView);
  assert.equal(gatedRow(render(gatedView(false))), 'yes');
  assert.equal(gatedRow(ungated), 'no');

  const unread = render({ ...gatedView(false), check: { kind: 'unknown', detail: 'keel not found' } } as GateView);
  assert.match(unread, /keel not found/);
  assert.doesNotMatch(unread, /ungated: this repo is not in keel/);
});

test('only a NEEDS_FIXES review is drawn in the warning tone, and the chain row appears only when a chain was read', () => {
  const reviewRow = (html: string) => /<span class="gp-label">review<\/span><span class="([^"]*)">([^<]*)</.exec(html)?.slice(1);
  const view = gatedView(false);
  const withChain = (chain: unknown) => render({ ...view, show: { ...view.show, chain } } as GateView);

  assert.deepEqual(reviewRow(render(view)), ['gp-value', 'PASS']);
  assert.deepEqual(reviewRow(withChain({ id: 'rv-1', repo: 'owner/web-app', verdict: 'NEEDS_FIXES', headEvidenceId: 'review-1', approved: false })), ['gp-value tone-rose', 'NEEDS_FIXES']);
  assert.match(render(view), /<span class="gp-label">chain<\/span><span class="gp-value mono">rv-20261207T101712Z-f58ac8</);

  const noChain = withChain(null);
  assert.deepEqual(reviewRow(noChain), ['gp-value', 'none']);
  assert.doesNotMatch(noChain, /<span class="gp-label">chain</);
});

test('the signed group and the chain row carry their glossary meaning', () => {
  const html = render(gatedView(false));
  assert.match(html, /aria-label="Owner approval" data-tip="An approval of a passed review chain, which keel records without a signature"/);
  assert.match(html, /data-tip="The id of the review chain: one code review and its follow-up re-reviews"[^>]*><span class="gp-label">chain</);
});

test('a chain without an approval reads no approval recorded, and an unread chain reads approval unknown with the reason', () => {
  const view = gatedView(false);
  const unapproved = render({ ...view, show: { kind: 'read', repo: 'owner/web-app', chain: { id: 'rv-1', repo: 'owner/web-app', verdict: 'PASS', headEvidenceId: 'review-1', approved: false }, testsRecorded: true } });
  assert.match(unapproved, /<div class="gp-plain">no approval recorded<\/div>/);
  assert.doesNotMatch(unapproved, /signed-approved/);

  const unread = render({ ...view, show: { kind: 'unknown', detail: 'keel evidence show failed' } });
  assert.match(unread, />approval<\/[a-z]+><[^>]+>unknown</);
  assert.match(unread, /<div class="gp-detail">keel evidence show failed<\/div>/);
});

test('no badge tooltip says an approval is signed or asks for Touch ID, and the approval badge says keel reports it', async () => {
  const { gateBadgeTip } = await import('../src/renderer/state/gateText.ts');
  const { GATE_BADGES } = await import('../src/shared/types.ts');
  assert.equal(gateBadgeTip('approval recorded'), 'keel reports an approval for this chain');
  for (const badge of GATE_BADGES) assert.doesNotMatch(gateBadgeTip(badge), /sign|touch id/i, badge);
});
