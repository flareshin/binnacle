import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatItem } from '../src/shared/chat.ts';
import { importTsx } from './helpers/renderTsx.ts';

const RENDERER = path.resolve(import.meta.dirname, '../src/renderer');
const CSS = readFileSync(path.join(RENDERER, 'styles/app.css'), 'utf8');
const CARDS = readFileSync(path.join(RENDERER, 'chat/ChatCards.tsx'), 'utf8');
const { ChatCard } = await importTsx<{ ChatCard: FunctionComponent<Record<string, unknown>> }>('src/renderer/chat/ChatCards.tsx');
const NO_ACTIONS = { permission: () => {}, answer: () => {}, showFull: () => {} };
const NO_VIEW = { answersHeld: false, openCalls: new Set<string>(), toggleCall: () => {}, findHit: null, answerDrafts: new Map<string, string[]>(), setAnswerDraft: () => {}, answerPicks: new Map<string, string[][]>(), toggleAnswerPick: () => {} };

function rule(selector: string): string {
  const start = CSS.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `no CSS rule ${selector}`);
  return CSS.slice(start, CSS.indexOf('}', start));
}

function component(name: string): string {
  const start = CARDS.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, name);
  const next = CARDS.indexOf('\nfunction ', start + 1);
  return CARDS.slice(start, next === -1 ? undefined : next);
}

function renderCard(item: ChatItem, view: Partial<typeof NO_VIEW> | Record<string, unknown> = {}): string {
  return renderToStaticMarkup(createElement(ChatCard, { item, actions: NO_ACTIONS, view: { ...NO_VIEW, ...view }, readOnly: false }));
}

function buttons(markup: string): Array<{ className: string; label: string }> {
  return [...markup.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([^<]*)<\/button>/g)].map((match) => ({ className: match[1]!, label: match[2]! }));
}

const PERMISSION: Extract<ChatItem, { kind: 'permission' }> = { kind: 'permission', id: 'p1', tool: 'Bash', target: 'git commit -m x', detail: null, input: '{\n  "command": "git commit -m x"\n}', allowSession: true, resolution: null };
const BLOCKED: ChatItem = { kind: 'blocked', id: 'b1', hook: 'git-guard', ruleId: 'F-force-push', command: 'git push --force origin main' };

test('blocked and permission cards differ without color: heavy versus light border, striped versus plain header, no buttons versus three', () => {
  assert.match(rule('.blocked-card'), /border: 2px solid var\(--crimson\)/);
  assert.match(rule('.permission-card'), /border: 1px solid var\(--sky\)/);
  assert.match(rule('.question-card'), /border: 1px solid var\(--indigo\)/);
  assert.match(rule('.blocked-header'), /repeating-linear-gradient/);
  assert.doesNotMatch(rule('.permission-header,\n.question-header'), /gradient/);
  const blocked = renderCard(BLOCKED);
  assert.doesNotMatch(blocked, /<button/);
  assert.match(blocked, /🛡/);
  const permission = renderCard(PERMISSION);
  assert.match(permission, /🔓/);
  assert.deepEqual(buttons(permission), [
    { className: 'btn-ui equal', label: 'Allow once' },
    { className: 'btn-ui equal', label: 'Allow for this session' },
    { className: 'btn-ui equal', label: 'Deny' },
  ]);
  assert.doesNotMatch(permission, /primary|danger|Always/i);
});

test('a deny-only card offers Deny alone and says why', () => {
  const card = renderCard({ ...PERMISSION, allowSession: false, denyOnly: 'It can only be denied: a reason.' });
  assert.deepEqual(buttons(card), [{ className: 'btn-ui equal', label: 'Deny' }]);
  assert.match(card, /It can only be denied: a reason\./);
  assert.doesNotMatch(renderCard(PERMISSION), /It can only be denied: a reason\./);
});

test('the permission card shows the tool input below the target as plain wrapped text, never as markdown', () => {
  const input = '{\n  "command": "echo **bold** <b>tag</b> [link](http://example.com)"\n}';
  const markup = renderCard({ ...PERMISSION, input });
  const target = markup.indexOf('permission-target');
  const shown = markup.indexOf('<pre class="permission-input">');
  assert.ok(target !== -1 && shown > target, markup);
  assert.match(markup, /\*\*bold\*\* &lt;b&gt;tag&lt;\/b&gt; \[link\]\(http:\/\/example\.com\)/);
  assert.doesNotMatch(markup, /<strong|<b>|<a |class="md/);
  assert.match(CSS, /\n\.permission-input,\n\.full-output-text \{[^}]*white-space: pre-wrap/);
});

test('a permission card with no target to show offers only Allow once and Deny', () => {
  const markup = renderCard({ ...PERMISSION, target: '', allowSession: false });
  assert.deepEqual(
    buttons(markup).map((button) => button.label),
    ['Allow once', 'Deny'],
  );
});

test('a card that offers Allow for this session says, under the buttons, that it covers only this exact call again; a card without it says nothing of it', () => {
  const offered = renderCard(PERMISSION);
  assert.match(offered, /<\/div><p class="permission-note">Allow for this session lets only this exact call run again without asking: the same tool with the same input\.<\/p><\/section>$/);
  assert.equal(buttons(offered).length, 3);
  assert.doesNotMatch(renderCard({ ...PERMISSION, target: '', allowSession: false }), /permission-note|exact call/);
  assert.match(rule('.permission-note'), /color: var\(--text-secondary\)/);
});

test('question options are answer chips, not primary buttons, and resolved cards are neutral lines', () => {
  assert.match(component('QuestionCard'), /className="answer-chip"/);
  assert.doesNotMatch(component('QuestionCard'), /primary/);
  assert.doesNotMatch(rule('.card-resolved'), /--(sky|rose|amber|crimson|indigo)/);
});

test('a question card reads as answered or as cancelled once settled, and only an open one offers answers', () => {
  const question = { kind: 'question', id: 'q1', questions: [{ header: 'Base', question: 'Which base?', options: ['main'] }] } satisfies Partial<ChatItem>;
  assert.equal(renderCard({ ...question, resolution: { kind: 'cancelled' } }), '<p class="card-resolved">Cancelled: the turn stopped</p>');
  assert.equal(renderCard({ ...question, resolution: { kind: 'answered', answer: 'main' } }), '<p class="card-resolved">Answered: main</p>');
  const open = renderCard({ ...question, resolution: null });
  assert.match(open, /class="answer-chip"/);
  assert.match(open, /Send answer/);
});

test('a question card shows the answers typed before it left the list, and its drafts live outside the card', () => {
  const question: ChatItem = { kind: 'question', id: 'q1', questions: [{ header: 'Base', question: 'Which base?', options: ['main'] }, { header: 'Name', question: 'Which name?', options: [] }], resolution: null };
  const fresh = renderCard(question);
  assert.equal([...fresh.matchAll(/value=""/g)].length, 2);
  assert.match(fresh, /disabled="">Send answer/);
  const remounted = renderCard(question, { answerDrafts: new Map([['q1', ['develop', 'half typ']]]) });
  assert.match(remounted, /aria-label="Your answer to: Which base\?"[^>]*value="develop"/);
  assert.match(remounted, /aria-label="Your answer to: Which name\?"[^>]*value="half typ"/);
  assert.doesNotMatch(remounted, /disabled="">Send answer/);
  assert.doesNotMatch(renderCard(question, { answerDrafts: new Map([['q2', ['other']]]) }), /value="other"/);
  assert.doesNotMatch(component('QuestionCard'), /useState/);
});

test('a tool call opens from the chat, not from state of its own, so a find hit can open it and scrolling away does not fold it', () => {
  const call: ChatItem = { kind: 'tool_call', id: 't1', tool: 'Bash', summary: 'npm test', input: '{\n  "command": "npm test"\n}', status: 'error', durationMs: 900, output: 'Error: boom' };
  assert.doesNotMatch(renderCard(call), /tool-body/);
  const opened = renderCard(call, { openCalls: new Set(['t1']) });
  assert.match(opened, /aria-expanded="true"/);
  assert.match(opened, /Error: boom/);
  assert.doesNotMatch(component('ToolCallCard'), /useState/);
});

test('the call that holds the current find hit is marked, and a hit past the shown lines says to open the full output', () => {
  const lines = Array.from({ length: 230 }, (_, index) => `line ${index + 1}`);
  const call: ChatItem = { kind: 'tool_call', id: 't1', tool: 'Bash', summary: 'npm test', input: '{}', status: 'error', durationMs: 900, output: [...lines, 'Error: late failure'].join('\n') };
  const hit = (query: string) => ({ openCalls: new Set(['t1']), findHit: { query, callIds: new Set(['t1']) } });
  const late = renderCard(call, hit('late failure'));
  assert.match(late, /class="tool-card status-error tool-card-hit"/);
  assert.match(late, /<p class="tool-find-note">The match is past the first 200 lines of output\. Show full output to see it\.<\/p><button type="button" class="btn-ui">Show full output<\/button>/);
  const early = renderCard(call, hit('line 7'));
  assert.match(early, /tool-card-hit/);
  assert.doesNotMatch(early, /tool-find-note/);
  const elsewhere = renderCard(call, { openCalls: new Set(['t1']), findHit: { query: 'late failure', callIds: new Set(['t2']) } });
  assert.doesNotMatch(elsewhere, /tool-card-hit|tool-find-note/);
  assert.match(component('ToolCallCard'), /const revealed = open && hitQuery !== null;[\s\S]*if \(revealed\) cardRef\.current\?\.scrollIntoView\(\{ block: 'nearest' \}\);\n\s+\}, \[revealed\]\);/);
  assert.match(rule('.tool-card-hit,\n.tool-card-hit:hover'), /box-shadow: inset 3px 0 0 var\(--sky\)/);
});

test('no renderer file injects HTML, and agent content renders only through the markdown tree', () => {
  const files = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(ts|tsx)$/.test(file));
  for (const file of files) {
    const text = readFileSync(path.join(RENDERER, file), 'utf8');
    assert.doesNotMatch(text, /dangerouslySetInnerHTML|innerHTML\s*=|insertAdjacentHTML|setHTML\(/, file);
  }
});

test('chat headings are no larger than body text and chat columns have no max-width', () => {
  assert.match(rule('.md-h3,\n.md-h4,\n.md-h5'), /font-size: 13px/);
  const fontPx = (selector: string) => Number(/font-size: (\d+)px;/.exec(rule(selector))?.[1]);
  assert.ok(fontPx('.chat-message :is(.md-h3, .md-h4, .md-h5)') <= fontPx('.chat-message'));
  for (const selector of ['.chat-scroll', '.chat-composer', '.chat-message', '.chat-pane']) assert.doesNotMatch(rule(selector), /max-width/, selector);
});

test('a closed tool group shows one line and no call rows; opened, it shows every call and marks no success', async () => {
  const { ToolGroupCard } = await importTsx<{ ToolGroupCard: FunctionComponent<Record<string, unknown>> }>('src/renderer/chat/ChatCards.tsx');
  const calls = ['Bash', 'Read', 'Bash'].map((tool, index) => ({ kind: 'tool_call', id: `t${index}`, tool, summary: `call ${index}`, input: '{}', status: index === 1 ? 'error' : 'ok', durationMs: 100, output: '' }));
  const render = (open: boolean) => renderToStaticMarkup(createElement(ToolGroupCard, { calls, open, onToggle: () => {}, actions: NO_ACTIONS, view: NO_VIEW }));
  const closed = render(false);
  assert.match(closed, /aria-expanded="false"/);
  assert.match(closed, /3 tool calls · 1 failed · 300 ms/);
  assert.match(closed, /Bash ×2, Read/);
  assert.doesNotMatch(closed, /call 0/);
  const opened = render(true);
  for (const index of [0, 1, 2]) assert.match(opened, new RegExp(`call ${index}`));
  assert.doesNotMatch(opened, /[✓✔☑]/);
});

test('while answers are held, every button that answers a permission card or a question is disabled, the typed answer stays editable and nothing is added or taken away', () => {
  const question: ChatItem = { kind: 'question', id: 'q1', questions: [{ header: 'Expiry', question: 'How?', options: ['Sweep', 'Keep'] }], resolution: null };
  const typed = { answerDrafts: new Map([['q1', ['Later']]]) };
  const cards = [(held: boolean) => renderCard(PERMISSION, { answersHeld: held }), (held: boolean) => renderCard(question, { ...typed, answersHeld: held })];
  for (const card of cards) {
    assert.equal(card(true).match(/<button[^>]* disabled=""/g)?.length, 3);
    assert.doesNotMatch(card(false), /disabled=""/);
    assert.equal(card(true).replaceAll(' disabled=""', ''), card(false));
  }
  assert.doesNotMatch(renderCard(question, { ...typed, answersHeld: true }), /<input[^>]*disabled/);
});

test('a hold on answers leaves the choices of a message that was not delivered in place', () => {
  const unsent: ChatItem = { kind: 'message', id: 'm1', author: 'You', text: 'Go on.', delivery: 'queued' };
  assert.equal(renderCard(unsent, { answersHeld: true }), renderCard(unsent));
});

test('in a chat that has ended, a card left waiting offers no enabled button, held or not', () => {
  const question: ChatItem = { kind: 'question', id: 'q1', questions: [{ header: 'Expiry', question: 'How?', options: ['Sweep', 'Keep'] }], resolution: null };
  const view = { ...NO_VIEW, answerDrafts: new Map([['q1', ['Later']]]) };
  for (const item of [PERMISSION, question]) {
    const markup = renderToStaticMarkup(createElement(ChatCard, { item, actions: NO_ACTIONS, view, readOnly: true }));
    assert.equal(markup.match(/<button[^>]* disabled=""/g)?.length, 3);
    assert.equal(markup.match(/<button/g)?.length, 3);
  }
});

test('a question card shows what claude wrote about each option as plain text tied to its button', () => {
  const question: ChatItem = { kind: 'question', id: 'q1', questions: [{ header: '', question: 'How?', options: ['Sweep', 'Keep'], descriptions: ['A **job** deletes old rows.', ''] }], resolution: null };
  const markup = renderCard(question);
  const described = /aria-describedby="([^"]+)"[^>]*>Answer: &quot;Sweep&quot;<\/button><span class="answer-description" id="([^"]+)">A \*\*job\*\* deletes old rows\.<\/span>/.exec(markup);
  assert.ok(described, markup);
  assert.equal(described[1], described[2]);
  assert.equal(markup.match(/answer-description/g)?.length, 1);
  assert.doesNotMatch(markup, /aria-pressed/);
});

test('a question that allows several says so, shows its picked options as pressed, and can be sent once one is picked', () => {
  const question: ChatItem = { kind: 'question', id: 'q1', questions: [{ header: '', question: 'Which?', options: ['A', 'B'], multiSelect: true }], resolution: null };
  const open = renderCard(question);
  assert.match(open, /Pick one or more, then press Send answer\./);
  assert.match(open, /<button type="button" class="btn-ui equal" disabled="">Send answer<\/button>/);
  const picked = renderCard(question, { answerPicks: new Map([['q1', [['B']]]]) });
  assert.match(picked, /aria-pressed="false"[^>]*>Answer: &quot;A&quot;/);
  assert.match(picked, /aria-pressed="true"[^>]*>Answer: &quot;B&quot;/);
  assert.match(picked, /<button type="button" class="btn-ui equal">Send answer<\/button>/);
});

test('an answer over the limit says its length and the limit and cannot be sent', () => {
  const question: ChatItem = { kind: 'question', id: 'q1', questions: [{ header: '', question: 'How?', options: [] }], resolution: null };
  const card = (length: number) => renderCard(question, { answerDrafts: new Map([['q1', ['a'.repeat(length)]]]) });
  assert.match(card(4097), /Too long to send: an answer holds at most 4,096 characters; this one has 4,097\.<\/p>/);
  assert.match(card(4097), /disabled="">Send answer</);
  assert.doesNotMatch(card(4096), /Too long|disabled=""/);
});
