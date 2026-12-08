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

function renderCard(item: ChatItem): string {
  return renderToStaticMarkup(createElement(ChatCard, { item, actions: NO_ACTIONS, readOnly: false }));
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

test('the permission card shows the tool input below the target as plain wrapped text, never as markdown', () => {
  const input = '{\n  "command": "echo **bold** <b>tag</b> [link](http://example.com)"\n}';
  const markup = renderCard({ ...PERMISSION, input });
  const target = markup.indexOf('permission-target');
  const shown = markup.indexOf('<pre class="permission-input">');
  assert.ok(target !== -1 && shown > target, markup);
  assert.match(markup, /\*\*bold\*\* &lt;b&gt;tag&lt;\/b&gt; \[link\]\(http:\/\/example\.com\)/);
  assert.doesNotMatch(markup, /<strong|<b>|<a |class="md/);
  assert.match(rule('.permission-input'), /white-space: pre-wrap/);
});

test('a permission card with no target to show offers only Allow once and Deny', () => {
  const markup = renderCard({ ...PERMISSION, target: '', allowSession: false });
  assert.deepEqual(
    buttons(markup).map((button) => button.label),
    ['Allow once', 'Deny'],
  );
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

test('no renderer file injects HTML, and agent content renders only through the markdown tree', () => {
  const files = readdirSync(RENDERER, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(ts|tsx)$/.test(file));
  for (const file of files) {
    const text = readFileSync(path.join(RENDERER, file), 'utf8');
    assert.doesNotMatch(text, /dangerouslySetInnerHTML|innerHTML\s*=|insertAdjacentHTML|setHTML\(/, file);
  }
});

test('chat headings are no larger than body text and chat columns have no max-width', () => {
  assert.match(rule('.md-h3,\n.md-h4,\n.md-h5'), /font-size: 13px/);
  for (const selector of ['.chat-scroll', '.chat-composer', '.chat-message', '.chat-pane']) assert.doesNotMatch(rule(selector), /max-width/, selector);
});

test('a closed tool group shows one line and no call rows; opened, it shows every call and marks no success', async () => {
  const { ToolGroupCard } = await importTsx<{ ToolGroupCard: FunctionComponent<Record<string, unknown>> }>('src/renderer/chat/ChatCards.tsx');
  const calls = ['Bash', 'Read', 'Bash'].map((tool, index) => ({ kind: 'tool_call', id: `t${index}`, tool, summary: `call ${index}`, input: '{}', status: index === 1 ? 'error' : 'ok', durationMs: 100, output: '' }));
  const render = (open: boolean) => renderToStaticMarkup(createElement(ToolGroupCard, { calls, open, onToggle: () => {}, actions: NO_ACTIONS }));
  const closed = render(false);
  assert.match(closed, /aria-expanded="false"/);
  assert.match(closed, /3 tool calls · 1 failed · 300 ms/);
  assert.match(closed, /Bash ×2, Read/);
  assert.doesNotMatch(closed, /call 0/);
  const opened = render(true);
  for (const index of [0, 1, 2]) assert.match(opened, new RegExp(`call ${index}`));
  assert.doesNotMatch(opened, /[✓✔☑]/);
});
