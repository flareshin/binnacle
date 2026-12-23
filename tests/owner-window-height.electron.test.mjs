import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { showcaseTest } from './helpers/showcaseWindow.mjs';

const HEAD = 'bd303ca9f00dbd303ca9f00dbd303ca9f00dbd30';
const CHAIN = 'rv-20261207T101712Z-f58ac8';
const CANCEL = 0;
const FOUR_COMMITS = ['Add the limiter test', 'Fix cart rounding', 'Update electron', 'Update vite'];
const LONG_COMMITS = ['Read the account id once and pass it to every limiter call, so two requests at the same time share one count', 'Update vite'];

function publishDeps(subjects, branch, askOwner) {
  const gitOutput = {
    headCommit: HEAD,
    checkedOutBranch: branch,
    originHead: 'origin/main',
    pushConfigKeys: '',
    originPushUrl: 'git@github.com:owner/web-app.git',
    originBranchTip: HEAD,
    branchCommits: subjects.map((subject) => subject + '\0').join(''),
  };
  const chain = { root_run_id: CHAIN, head_evidence_id: 'review-1', verdict: 'PASS', approved: true };
  return {
    locate: () => ({ path: '/r/web-deps', projectRoot: '/r/web', branch, folderGone: false, unlisted: false }),
    git: async (name) => ({ ok: true, stdout: gitOutput[name] }),
    runKeel: async (_keelPath, args) => ({ exitCode: 0, stdout: JSON.stringify(args[1] === 'check' ? { gated: true, ok: true, risk: 'standard', root_run_id: CHAIN, reasons: [] } : { repo: 'owner/web-app', tests: [], chains: [chain] }), stderr: '' }),
    keelPath: '/opt/keel/bin/keel',
    env: {},
    askOwner,
    log: () => {},
    ghPath: () => '/opt/homebrew/bin/gh',
    runGh: async () => { throw new Error('gh must not run'); },
    pushedThisRun: () => null,
  };
}

async function check() {
  const { BrowserWindow } = await import('electron');
  const { pushWorktree } = await import('../src/main/pushWorktree.ts');
  const { openPullRequest } = await import('../src/main/pullRequest.ts');
  const { credentialHelperDialog, pluginDirsDialog } = await import('../src/main/ownerConfirm.ts');
  const { approvalDialogText } = await import('../src/main/approvalDialog.ts');
  const { ownerWindowHeight, ownerWindowHtml, OWNER_WINDOW_WIDTH } = await import('../src/main/ownerWindowPage.ts');
  const appCss = readFileSync(new URL('../src/renderer/styles/app.css', import.meta.url), 'utf8');
  const file = '/Users/dev/.claude/settings.json';
  const asked = async (publish, subjects, branch = 'chore-deps') => {
    const shown = [];
    await publish(publishDeps(subjects, branch, async (options) => { shown.push(options); return CANCEL; }), 'w2');
    assert.equal(shown.length, 1);
    return shown[0];
  };
  const letters = (count, from) => Array.from({ length: count }, (_unused, index) => String.fromCodePoint(from + index)).join('');
  const everyWarning = {
    file: `/Users/\u{3163}\t/.\u{b514}aude/${letters(17, 0xac00)}/${'x'.repeat(300)}/settings.json`,
    value: ` /b\u{ef}n/\u{b514}aude QUJDREVG/0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODk= ${letters(17, 0xb000)} ${'y'.repeat(2000)}`.slice(0, 1024),
  };
  const approval = approvalDialogText({ ok: true, chainId: CHAIN, heads: [{ repo: 'owner/web-app', verdict: 'PASS', headEvidenceId: 'review-1' }], unread: [] });
  const windows = {
    push: await asked(pushWorktree, []),
    credential: credentialHelperDialog({ file, key: 'apiKeyHelper', value: '/usr/local/bin/helper' }).options,
    plugin: pluginDirsDialog({ file, value: '/Users/dev/plugins/one' }).options,
    'pull request of one commit': await asked(openPullRequest, ['Update vite']),
    'pull request of four commits': await asked(openPullRequest, FOUR_COMMITS),
    'push of a 25 character branch': await asked(pushWorktree, [], 'fix-cart-total-rounding-2'),
    'push of a 38 character branch': await asked(pushWorktree, [], 'fix-cart-total-rounding-for-every-shop'),
    'push of a 64 character branch': await asked(pushWorktree, [], 'fix-cart-total-rounding-for-every-shop-and-every-currency-we-sel'),
    'push of a capital letter branch': await asked(pushWorktree, [], 'FIX-CART-TOTAL-ROUNDING-FOR-WWW'),
    'push of a Korean branch': await asked(pushWorktree, [], '장바구니-합계-반올림-오류-수정-그리고-테스트-추가'),
    'pull request of a 20 character branch': await asked(openPullRequest, FOUR_COMMITS, 'fix-cart-total-round'),
    'pull request of a Korean branch': await asked(openPullRequest, FOUR_COMMITS, '장바구니-합계-반올림-오류-수정-그리고-테스트-추가'),
    'push of a Chinese branch': await asked(pushWorktree, [], 'fix/购物车合计金额四舍五入错误并增加测试用例'),
    'push of a Japanese branch': await asked(pushWorktree, [], 'カート合計の丸め誤差を修正してテストを追加する'),
    'push of a branch of wide letters': await asked(pushWorktree, [], 'mmmmmm-mmmmmm-mmmmmm-mmmm'),
    'push of a branch of one wide word': await asked(pushWorktree, [], 'W'.repeat(27)),
    'push of a Cyrillic branch': await asked(pushWorktree, [], 'Щ'.repeat(16)),
    'push of a branch without a hyphen': await asked(pushWorktree, [], 'fix_cart_total_rounding_for_every_shop_and_every_currency'),
    'pull request of a Chinese commit': await asked(openPullRequest, ['修正购物车的合计'.repeat(8)]),
    'refused plugin directories': pluginDirsDialog({ file, value: 'x'.repeat(1025) }).options,
    'pull request with a long commit line': await asked(openPullRequest, LONG_COMMITS),
    approval: { type: 'none', ...approval, buttons: ['Close'], defaultId: 0, cancelId: 0 },
    'every warning': credentialHelperDialog({ ...everyWarning, key: 'apiKeyHelper' }).options,
  };

  const cut = [];
  const pastTheEdge = [];
  for (const [name, options] of Object.entries(windows)) {
    const window = new BrowserWindow({ show: false, frame: false, useContentSize: true, enableLargerThanScreen: true, width: OWNER_WINDOW_WIDTH, height: ownerWindowHeight(options) });
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(ownerWindowHtml(options, appCss, '3f0c9a52-7d1e-4b8a-9c2f-5e6d7a8b9c0d')));
    const { needed, shown, titleRight } = await window.webContents.executeJavaScript("(({ scrollHeight, clientHeight }) => { const title = document.createRange(); title.selectNodeContents(document.querySelector('.sheet-title')); return { needed: scrollHeight, shown: clientHeight, titleRight: title.getBoundingClientRect().right }; })(document.querySelector('.owner-window-content'))");
    console.log(name + ': needs ' + needed + ' px, shows ' + shown + ' px');
    if (needed > shown) cut.push(name);
    if (titleRight > OWNER_WINDOW_WIDTH) pastTheEdge.push(name);
    if (process.env.BINNACLE_SHOT_DIR) writeFileSync(path.join(process.env.BINNACLE_SHOT_DIR, 'owner-' + name.replaceAll(' ', '-') + '.png'), (await window.webContents.capturePage()).toPNG());
    window.destroy();
  }
  assert.deepEqual({ cut, pastTheEdge }, { cut: [], pastTheEdge: [] }, 'some text of a window is out of view');
  console.log('Every owner window shows its text in full');
}

await showcaseTest('an owner window is tall enough for all of its text', import.meta.filename, '', check, /Every owner window shows its text in full/);
