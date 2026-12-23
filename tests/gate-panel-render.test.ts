import { readFileSync } from 'node:fs';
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
    registryChanges: [],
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
  assert.match(ungated, /<div data-tip="An agent can edit a repo&#x27;s row in keel&#x27;s registry\. binnacle compares the row with the one it saw in its last run and again at every check, and lists a change here until you quit binnacle\.">no change to this repo&#x27;s registry row seen<\/div>/);
  assert.doesNotMatch(ungated, /REGISTRY ROW CHANGED/);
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
  assert.match(unapproved, /<div class="gp-row"><span class="gp-label">approval<\/span><div class="gp-plain">no approval recorded<\/div><\/div>/);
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

test('Push is offered while the last reading says gated, ready and approved, and stays while keel is being read again so the button keeps its focus', async () => {
  const { pullRequestOutcome, pushOutcome, pushStanding } = await import('../src/renderer/state/pushText.ts');
  const ready = gatedView(false);
  const readyCheck = ready.check!;
  const approvedChain = { id: 'rv-20261207T101712Z-f58ac8', repo: 'owner/web-app', verdict: 'PASS' as const, headEvidenceId: 'review-1', approved: true };
  const whyNot = (text: string) => ({ offered: false, whyNot: `Push and pull request are not offered: ${text}` });
  assert.deepEqual(pushStanding(readyCheck, ready.show), { offered: true });
  assert.deepEqual(pushStanding(gatedView(true).check!, gatedView(true).show), { offered: true });
  assert.deepEqual(pushStanding({ kind: 'unknown', detail: 'x' }, ready.show), whyNot("keel's check could not be read."));
  assert.deepEqual(pushStanding({ kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] }, ready.show), whyNot('keel does not gate this repo, and binnacle publishes only a worktree whose keel chain is approved.'));
  assert.deepEqual(pushStanding({ kind: 'read', ok: false, gated: true, risk: 'standard', rootRunId: null, reasons: [] }, ready.show), whyNot('keel says this push is not ready.'));
  assert.deepEqual(pushStanding(readyCheck, { kind: 'unknown', detail: 'x' }), whyNot('the keel chain could not be read.'));
  assert.deepEqual(pushStanding(readyCheck, { kind: 'not_read' }), whyNot('the keel chain could not be read.'));
  assert.deepEqual(pushStanding(readyCheck, { kind: 'read', repo: 'owner/web-app', chain: null, testsRecorded: true }), whyNot('this worktree has no keel chain yet.'));
  assert.deepEqual(pushStanding(readyCheck, { kind: 'read', repo: 'owner/web-app', chain: { ...approvedChain, approved: false }, testsRecorded: true }), whyNot('the keel chain is not approved yet.'));
  assert.deepEqual(pushStanding(readyCheck, { kind: 'read', repo: 'owner/web-app', chain: approvedChain, testsRecorded: true }), { offered: true });
  assert.deepEqual(pushOutcome({ ok: true, branch: 'feat/login', commit: '0123456789abcdef0123456789abcdef01234567' }), { ok: true, text: 'Pushed feat/login at 0123456' });
  assert.deepEqual(pushOutcome({ ok: false, error: 'Not pushed: cancelled' }), { ok: false, text: 'Not pushed: cancelled' });
  assert.deepEqual(pullRequestOutcome({ ok: true, url: 'https://github.com/owner/web-app/pull/12' }), { ok: true, text: 'Pull request opened: https://github.com/owner/web-app/pull/12' });
  assert.deepEqual(pullRequestOutcome({ ok: false, error: 'No pull request opened: cancelled' }), { ok: false, text: 'No pull request opened: cancelled' });
});

test('the gate panel draws the Push button for an approved worktree, a busy label while it runs with both buttons held but still focusable, the outcome under it, and for an unapproved one the reason in place of the buttons', () => {
  const draw = (view: GateView, push: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(GatePanel, { worktreeName: 'feat-login', view, openSessions: [], onJumpToSession: () => {}, push: { busy: null, outcome: null, onPush: () => {}, onOpenPullRequest: () => {}, ...push } }));
  const offered = draw(gatedView(false), {});
  assert.match(offered, /<div class="gp-group" role="group" aria-label="Push and pull request"><div class="gp-push"><button type="button" class="btn-ui" data-tip="[^"]+" aria-description="[^"]+">Push…<\/button><button type="button" class="btn-ui" data-tip="[^"]+" aria-description="[^"]+">Open pull request…<\/button><\/div><\/div>/);
  assert.match(draw(gatedView(false), { busy: 'branch' }), /<button type="button" class="btn-ui"[^>]* aria-disabled="true">Pushing…<\/button><button type="button" class="btn-ui"[^>]* aria-disabled="true">Open pull request…<\/button>/);
  assert.match(draw(gatedView(false), { busy: 'pull-request' }), / aria-disabled="true">Push…<\/button><button type="button" class="btn-ui"[^>]* aria-disabled="true">Opening…<\/button>/);
  assert.doesNotMatch(draw(gatedView(false), { busy: 'branch' }), / disabled=""/);
  assert.match(draw(gatedView(false), { outcome: { ok: false, text: 'Not pushed: cancelled' } }), /<p class="inline-error" role="alert">Not pushed: cancelled<\/p>/);
  assert.match(draw(gatedView(false), { outcome: { ok: true, text: 'Pushed feat/login at 0123456' } }), /<p class="gp-plain" role="status">Pushed feat\/login at 0123456<\/p>/);
  const unapproved = { ...gatedView(false), check: { kind: 'read' as const, ok: false, gated: true, risk: 'standard', rootRunId: null, reasons: [] } };
  assert.match(draw(unapproved, {}), /<div class="gp-group" role="group" aria-label="Push and pull request"><p class="gp-plain">Push and pull request are not offered: keel says this push is not ready\.<\/p><\/div>/);
  assert.doesNotMatch(draw(unapproved, {}), /Push…|<button/);
  const refusedSinceUnapproved = draw(unapproved, { outcome: { ok: false, text: 'Not pushed: review chain rv-1 is not approved' } });
  assert.match(refusedSinceUnapproved, /<div class="gp-group" role="group" aria-label="Push and pull request"><p class="gp-plain">Push and pull request are not offered: keel says this push is not ready\.<\/p><p class="inline-error" role="alert">Not pushed: review chain rv-1 is not approved<\/p><\/div>/);
  assert.doesNotMatch(refusedSinceUnapproved, /Push…|Open pull request…/);
  assert.doesNotMatch(render(gatedView(false)), /Push…/);
  const reasons = [{ ruleId: 'K1', text: 'approval missing' }];
  const explained = draw({ ...unapproved, check: { ...unapproved.check, reasons }, git: { kind: 'unknown', detail: 'git not read' }, score: 91 } as GateView, {});
  const order = ['aria-label="Unverified"', 'WHY NOT READY', 'aria-label="Push and pull request"', 'aria-label="Git"', 'RECENT DENIES', 'gp-footer'].map((part) => explained.indexOf(part));
  assert.ok(order[0]! > 0);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('App runs one push or pull request at a time for the selected worktree and shows its busy state and outcome only on that worktree', () => {
  const app = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  assert.ok(
    app.includes(
      [
        "  const publishSelectedWorktree = async (kind: 'branch' | 'pull-request') => {",
        '    if (selectedWorktreeId === null || publishing !== null) return;',
        '    const worktreeId = selectedWorktreeId;',
        '    setPublishing({ worktreeId, kind });',
        '    setPushed(null);',
        "    const outcome = kind === 'branch' ? pushOutcome(await api.pushWorktree(worktreeId)) : pullRequestOutcome(await api.openPullRequest(worktreeId));",
        '    setPublishing(null);',
        '    setPushed({ worktreeId, outcome });',
        '  };\n',
      ].join('\n'),
    ),
  );
  assert.ok(
    app.includes(
      "          push={{ busy: publishing?.worktreeId === selectedWorktreeId ? publishing.kind : null, outcome: pushed?.worktreeId === selectedWorktreeId ? pushed.outcome : null, onPush: () => void publishSelectedWorktree('branch'), onOpenPullRequest: () => void publishSelectedWorktree('pull-request') }}\n",
    ),
  );
});

test('a changed registry row is listed with its earlier and current values, for an ungated repo too, in place of the no-change line', () => {
  const registryChanges = [
    { origin: 'owner/web-app', seenAt: '2026-12-07T10:42:00', kind: 'changed' as const, fields: [{ name: 'gate', previous: 'code', current: 'off' }] },
    { origin: 'owner/web-app', seenAt: '2026-12-07T10:44:00', kind: 'removed' as const, fields: [{ name: 'gate', previous: 'off', current: null }] },
  ];
  const ungated = render({ ...gatedView(false), check: { kind: 'read', ok: true, gated: false, risk: null, rootRunId: null, reasons: [] }, show: { kind: 'not_read' }, registryChanges });
  assert.match(
    ungated,
    /<div class="gp-group gp-registry-changed" role="group" aria-label="Registry row changed"><div class="gp-section-title">! REGISTRY ROW CHANGED<\/div><div class="gp-detail">This repo&#x27;s row in keel&#x27;s registry is not the one binnacle saw before\. An agent can edit that row\. Listed until you quit binnacle\.<\/div><ul class="gp-list"><li>10:42 gate code → off<\/li><li>10:44 row removed \(was gate off\)<\/li><\/ul><\/div>/,
  );
  assert.doesNotMatch(ungated, /no change to this repo&#x27;s registry row seen/);
  assert.ok(ungated.indexOf('REGISTRY ROW CHANGED') < ungated.indexOf('ungated: this repo is not in keel'), 'the warning comes before the ungated note');

  const unknown = render({ ...gatedView(false), check: { kind: 'unknown', detail: 'keel not found' }, show: { kind: 'not_read' }, registryChanges });
  assert.match(unknown, /! REGISTRY ROW CHANGED/);
  assert.match(render({ ...gatedView(false), registryChanges }), /! REGISTRY ROW CHANGED/);
});
