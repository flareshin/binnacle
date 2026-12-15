import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatItem } from '../src/shared/chat.ts';
import type { SessionState } from '../src/shared/ipc.ts';
import { importTsx } from './helpers/renderTsx.ts';

const { ChatView } = await importTsx<{ ChatView: (props: Record<string, unknown>) => unknown }>('src/renderer/chat/ChatView.tsx');
const SOURCE = readFileSync(new URL('../src/renderer/chat/ChatView.tsx', import.meta.url), 'utf8');
const MESSAGE: ChatItem = { kind: 'message', id: 'm1', author: 'You', text: 'Run the review.' };

function render(state: SessionState, props: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    createElement(ChatView as never, { api: {}, sessionId: 's1', agent: 'claude', worktreeId: 'w1', state, auth: undefined, controls: undefined, usage: undefined, resumable: false, resumeRefusal: null, onResume: () => {}, items: [MESSAGE], visible: true, focusSignal: 0, findSignal: 0, ...props }),
  );
}

test('while claude works, a quiet status row outside the message log says so with the time since the turn started', () => {
  const html = render({ phase: 'working' });
  assert.match(html, /<p class="chat-working" aria-live="off"><span class="act-mark act-working" aria-hidden="true">◌<\/span><span>claude is working · 0:00<\/span><\/p>/);
  const log = html.slice(html.indexOf('class="chat-scroll"'), html.indexOf('class="chat-dock"'));
  assert.doesNotMatch(log, /chat-working/);
  assert.doesNotMatch(render({ phase: 'waiting', estimated: false }), /chat-working/);
  assert.doesNotMatch(render({ phase: 'ended', exitCode: 0 }), /chat-working/);
});

test('the working time ticks each second from a timer the row owns, so the message list does not re-render on each tick', () => {
  assert.match(SOURCE, /function WorkingStatus\({ agent }: \{ agent: ChatAgent \}\) \{\n  const \[startedAt\] = useState\(\(\) => Date\.now\(\)\);/);
  assert.match(SOURCE, /const WORKING_TICK_MS = 1000;/);
  assert.match(SOURCE, /\{state\.phase === 'working' && <WorkingStatus agent=\{agent\} \/>\}/);
});

test('a full session cap keeps restored chats readable but disables Resume chat with the new-session reason', () => {
  const ended: SessionState = { phase: 'ended', exitCode: 0 };
  const full = render(ended, { resumable: true, resumeRefusal: '8/8 running' });
  assert.match(full, /Chat ended · read-only/);
  assert.match(full, /<button [^>]*disabled=""[^>]*data-tip="8\/8 running" aria-description="8\/8 running">Resume chat<\/button>/);
  const available = render(ended, { resumable: true, resumeRefusal: null });
  assert.match(available, /<button type="button" class="btn-ui">Resume chat<\/button>/);
  assert.doesNotMatch(render(ended, { resumable: false, resumeRefusal: '8/8 running' }), /<button [^>]*>Resume chat/);
});

test('an empty ended chat with no composer never invites a message, and a restored one points at Resume chat', () => {
  const ended = render({ phase: 'ended', exitCode: 0 }, { items: [] });
  assert.match(ended, /<p class="chat-empty">This chat ended before any message was sent\.<\/p>/);
  assert.doesNotMatch(ended, /chat-composer/);
  assert.match(render({ phase: 'ended', exitCode: 0 }, { items: [], resumable: true }), /<p class="chat-empty">No saved messages to show\. Resume chat to go on with this conversation\.<\/p>/);
  assert.match(render({ phase: 'ended', exitCode: 0 }, { items: [], resumable: true, agent: 'codex' }), /<p class="chat-empty">binnacle keeps no copy of this chat, so its earlier messages are not shown\. Resume chat to go on in the same Codex thread\.<\/p>/);
  assert.match(render({ phase: 'waiting', estimated: false }, { items: [] }), /<p class="chat-empty">Send a message to start\.<\/p>/);
});

test('the composer and the ended footer sit in one dock, which the Jump to latest pill is placed against', () => {
  assert.match(render({ phase: 'waiting', estimated: false }), /<div class="chat-dock"><div class="chat-composer">/);
  assert.match(render({ phase: 'ended', exitCode: 0 }), /<div class="chat-dock"><div class="terminal-footer">/);
  assert.match(SOURCE, /<div className="chat-dock">\n\s+\{pill !== null && \(\n\s+<button type="button" className="jump-latest" onClick=\{\(\) => followPill\(pill\)\}>\n\s+\{pill\.text\}/);
});

test('the pill is worked out from the rows the list shows now, and a press on a waiting card goes to that card\'s row', () => {
  assert.match(SOURCE, /const pill = jumpPill\(following, rowAwaitingOwnerOutside\(rows, virtualizer\.calculateRange\(\)\)\);/);
  assert.match(SOURCE, /const followPill = \(followed: JumpPill\) => \{\n\s+if \(followed\.rowIndex !== null\) \{\n\s+setFollowing\('held'\);\n\s+virtualizer\.scrollToIndex\(followed\.rowIndex, \{ align: 'center' \}\);\n\s+return;\n\s+\}\n\s+setFollowing\('following'\);\n\s+jumpToLatest\(\);\n\s+\};/);
});

test('a send locks until the request settles, clears the box at once and puts back what the request did not take', () => {
  assert.match(SOURCE, /if \(sendingRef\.current \|\| \(text\.trim\(\) === '' && submittedImages\.length === 0\)\) return;/);
  assert.match(SOURCE, /sendingRef\.current = true;\n\s+setSending\(true\);\n\s+setDraft\(''\);/);
  assert.match(SOURCE, /\.catch\(\(error: unknown\) => \{[\s\S]*?return false;\n\s+\}\);\n\s+sendingRef\.current = false;\n\s+setSending\(false\);\n\s+setDraft\(\(current\) => textAfterSend\(text, current, accepted\)\);\n\s+setImages\(\(current\) => imagesAfterSend\(submittedImages, current, accepted\)\);/);
  assert.match(SOURCE, /disabled=\{sending \|\| \(draft\.trim\(\) === '' && images\.length === 0\)\}>\n\s+\{sending \? 'Sending…' : 'Send'\}/);
  assert.match(render({ phase: 'waiting', estimated: false }), /<button type="button" class="btn-ui" disabled="">Send<\/button>/);
});

test('a chat named as a tab panel carries the panel id and the id of its tab', () => {
  assert.match(render({ phase: 'waiting', estimated: false }, { panelId: 'session-panel-s1', tabId: 'session-tab-s1' }), /^<div class="chat-pane" id="session-panel-s1" role="tabpanel" aria-labelledby="session-tab-s1">/);
});

test('a find hit opens the tool calls of its row that hold the text, as it opens a folded group', () => {
  assert.match(SOURCE, /const findHit = useMemo\(\(\): FindHit \| null => \(currentHitRow === undefined \? null : \{ query: findQuery, callIds: new Set\(callsHoldingQuery\(currentHitRow, findQuery\)\) \}\)/);
  assert.match(SOURCE, /if \(row\?\.kind === 'tool_group'\) setOpenGroups\([^\n]*\n\s+if \(findHit !== null\) setOpenCalls\(\(current\) => withIds\(current, \[\.\.\.findHit\.callIds\]\)\);\n\s+setFollowing\('stopped'\);\n\s+virtualizer\.scrollToIndex\(currentHit, \{ align: 'center' \}\);/);
  assert.match(SOURCE, /<ToolGroupCard [^\n]*view=\{cardView\} \/>/);
  assert.match(SOURCE, /<ChatCard [^\n]*view=\{cardView\} /);
});

test('typed answers live in the chat, not in the card the list unmounts, and are dropped once their question is settled', () => {
  assert.match(SOURCE, /const \[answerDrafts, setAnswerDrafts\] = useState<AnswerDrafts>\(new Map\(\)\);/);
  assert.match(SOURCE, /useEffect\(\(\) => setAnswerDrafts\(\(current\) => draftsOfOpenQuestions\(current, items\)\), \[items\]\);/);
  assert.match(SOURCE, /setAnswerDraft: \(itemId, index, value\) => setAnswerDrafts\(\(current\) => withAnswerDraft\(current, itemId, index, value\)\),/);
});

test('a Codex chat draws its own composer hint, its limits in the footer and no model control, and says codex is working', () => {
  const waiting = render({ phase: 'waiting', estimated: false }, { agent: 'codex' });
  assert.match(waiting, /placeholder="Message Codex… \(@ for files\)"/);
  assert.match(waiting, /<span class="chat-box-note">Codex · Read-only requested · No MCP servers<\/span>/);
  assert.doesNotMatch(waiting, /model: /);
  assert.match(render({ phase: 'waiting', estimated: false }), /placeholder="Message… \(\/ for commands, @ for files\)"/);
  assert.match(render({ phase: 'working' }, { agent: 'codex' }), /<span>codex is working · 0:00<\/span>/);
});

test('only a waiting empty Codex chat offers editable prompts, with the limits visible', () => {
  const waiting = { phase: 'waiting', estimated: false } as const;
  const chat = { agent: 'codex', items: [] };
  const html = render(waiting, chat);
  assert.match(html, /Codex Chat/);
  assert.match(html, /Read-only mode requested/);
  assert.match(html, /cannot verify/);
  assert.match(html, /Text only/);
  assert.match(html, /role="group" aria-label="Insert a draft for editing".*Review changes.*Summarize progress/);
  assert.doesNotMatch(render(waiting, { items: [] }), /Review changes/);
  assert.doesNotMatch(render(waiting, { agent: 'codex' }), /Review changes/);
  assert.doesNotMatch(render({ phase: 'working' }, chat), /Review changes/);
  assert.doesNotMatch(render({ phase: 'ended', exitCode: 0 }, chat), /Review changes/);
});

test('holding Enter after inserting a prompt cannot send it or add a newline', () => {
  assert.match(SOURCE, /composerKeyAction\(\{ key: event.key, repeat: event.repeat,/);
  assert.match(SOURCE, /event\.preventDefault\(\);\s+if \(action === 'suppress'\) return;\s+const sendsTypedCommand/);
});

test('a Codex draft goes into an empty composer only, with the caret at its end and focus in the input, and the two drafts are these texts', () => {
  assert.ok(SOURCE.includes("  const canInsertDraft = draft === '' && !sending;\n  const insertPrompt = (text: string) => {\n    if (!canInsertDraft || sendingRef.current) return;\n    setDraft(text);\n    setCaret(text.length);\n    inputRef.current?.focus();\n  };"));
  assert.ok(SOURCE.includes("<CodexWelcome canInsert={canInsertDraft} onInsert={insertPrompt} />"));
  assert.ok(SOURCE.includes("onClick={() => onInsert('Review the changes in this worktree. List likely regressions with file and line references.')}"));
  assert.ok(SOURCE.includes("onClick={() => onInsert('Read the progress notes at $' + PROGRESS_FILE_ENV + ' if available. Summarize what changed and what remains open.')}"));
});

test('the composer reads its keys against the menu state: options while the menu is open, note while only its note shows, closed otherwise', () => {
  assert.ok(SOURCE.includes("menuOpen ? 'options' : menuNote !== null ? 'note' : 'closed');"));
});

test('a scroll event is read against the last scroll position, and a list that follows its end goes back to it when the list changes size', () => {
  assert.ok(SOURCE.includes("    const reading = { top: element.scrollTop, distanceFromEnd: element.scrollHeight - element.scrollTop - element.clientHeight };\n    const previousTop = lastScrollTop.current;\n    lastScrollTop.current = reading.top;\n    setFollowing((current) => followingAfterScroll(current, previousTop, reading));"));
  assert.ok(SOURCE.includes("  const keepEndInView = useEffectEvent(() => {\n    if (following === 'following' && visible) jumpToLatest();\n  });"));
  assert.ok(SOURCE.includes("    const observer = new ResizeObserver(() => keepEndInView());\n    observer.observe(element);\n    return () => observer.disconnect();"));
});

test('a following list goes to its end when its items change and after a message is taken, and both scroll readers leave when the list is not mounted', () => {
  assert.ok(SOURCE.includes("  useLayoutEffect(() => {\n    if (following === 'following' && visible) jumpToLatest();\n  }, [items, following, visible, jumpToLatest]);"));
  assert.ok(SOURCE.includes("    if (accepted) {\n      setSendError(null);\n      setFollowing('following');"));
  assert.ok(SOURCE.includes("    const element = scrollRef.current;\n    if (element === null) return;\n    const observer = new ResizeObserver("));
  assert.ok(SOURCE.includes("    const element = scrollRef.current;\n    if (!element) return;\n    const reading = {"));
});

test('a change of items is read against the cards in view before the list is drawn, so a held list never goes to its end first', () => {
  assert.ok(SOURCE.includes("  const [readItems, setReadItems] = useState(items);\n  if (items !== readItems) {\n    setReadItems(items);\n    setFollowing(followingAfterItems(following, readItems, items, idsAwaitingOwnerInView(chatRows(readItems), virtualizer.calculateRange())));\n    if (idsSettled(readItems, items).length > 0) setSettleCount(settleCount + 1);\n  }"));
});

test('each settled card starts the hold on answers anew, and no other change of the chat restarts or ends it', () => {
  assert.ok(SOURCE.includes("  const [settleCount, setSettleCount] = useState(0);\n  const [releasedSettleCount, setReleasedSettleCount] = useState(0);\n  const answersHeld = settleCount !== releasedSettleCount;"));
  assert.ok(SOURCE.includes("  useEffect(() => startAnswerHold(() => setReleasedSettleCount(settleCount)), [settleCount]);"));
  assert.ok(SOURCE.includes("  const cardView: ChatCardView = {\n    answersHeld,"));
});
