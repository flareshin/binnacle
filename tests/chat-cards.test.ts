import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const RENDERER = path.resolve(import.meta.dirname, '../src/renderer');
const CSS = readFileSync(path.join(RENDERER, 'styles/app.css'), 'utf8');
const CARDS = readFileSync(path.join(RENDERER, 'chat/ChatCards.tsx'), 'utf8');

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

test('blocked and permission cards differ without color: heavy versus light border, striped versus plain header, no buttons versus three', () => {
  assert.match(rule('.blocked-card'), /border: 2px solid var\(--crimson\)/);
  assert.match(rule('.permission-card'), /border: 1px solid var\(--sky\)/);
  assert.match(rule('.question-card'), /border: 1px solid var\(--indigo\)/);
  assert.match(rule('.blocked-header'), /repeating-linear-gradient/);
  assert.doesNotMatch(rule('.permission-header,\n.question-header'), /gradient/);
  assert.doesNotMatch(component('BlockedCard'), /<button|onClick/);
  assert.match(component('BlockedCard'), /🛡/);
  assert.match(component('PermissionCard'), /🔓/);
  assert.match(CARDS, /\['allow_once', 'Allow once'\],\n  \['allow_session', 'Allow for this session'\],\n  \['deny', 'Deny'\],/);
  assert.match(component('PermissionCard'), /className="btn-ui equal"/);
  assert.doesNotMatch(component('PermissionCard'), /primary|danger|Always/i);
});

test('question options are answer chips, not primary buttons, and resolved cards are neutral lines', () => {
  assert.match(component('QuestionCard'), /className="answer-chip"/);
  assert.doesNotMatch(component('QuestionCard'), /primary/);
  assert.doesNotMatch(rule('.card-resolved'), /--(sky|rose|amber|crimson|indigo)/);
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
