import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, type FunctionComponent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTsx } from './helpers/renderTsx.ts';

const { SessionEmptyState } = await importTsx<{ SessionEmptyState: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/SessionEmptyState.tsx');
const { PluginDirsSheet } = await importTsx<{ PluginDirsSheet: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/Sheets.tsx');

const emptyState = (props: { hasProjects: boolean; worktreeSelected: boolean }) => renderToStaticMarkup(createElement(SessionEmptyState, { ...props, onAddProject: () => {} }));

test('with no project the centre says what a project is and offers the one next step; later empty states stay one line', () => {
  const welcome = emptyState({ hasProjects: false, worktreeSelected: false });
  assert.match(welcome, /<h2[^>]*>Add a project<\/h2>/);
  assert.match(welcome, /Pick a git repository on this Mac\./);
  assert.deepEqual([...welcome.matchAll(/<button[^>]*>([^<]*)</g)].map((match) => match[1]), ['Add project…']);

  assert.equal(emptyState({ hasProjects: true, worktreeSelected: false }), '<div class="empty-state">Select a worktree</div>');
  assert.equal(emptyState({ hasProjects: true, worktreeSelected: true }), '<div class="empty-state">Open Agent Terminal or Chat</div>');
});

test('the plugin directories to confirm are listed one per line, each whole, in the saved order', () => {
  const value = '/Users/owner/.claude/mods/one:/Users/owner/.claude/mods/two words:/Users/owner/.claude/mods/three';
  const html = renderToStaticMarkup(createElement(PluginDirsSheet, { file: '/Users/owner/.claude/settings.json', value, onReview: () => {}, onClose: () => {} }));
  assert.deepEqual(
    [...html.matchAll(/<li class="kv-line">([^<]*)<\/li>/g)].map((match) => match[1]),
    ['/Users/owner/.claude/mods/one', '/Users/owner/.claude/mods/two words', '/Users/owner/.claude/mods/three'],
  );
});

test('an empty or blank entry in the plugin directories is shown as such, not as an empty line', () => {
  const html = renderToStaticMarkup(createElement(PluginDirsSheet, { file: '/Users/owner/.claude/settings.json', value: '/a/one::/a/two: :', onReview: () => {}, onClose: () => {} }));
  assert.deepEqual(
    [...html.matchAll(/<li class="kv-line">([^<]*)<\/li>/g)].map((match) => match[1]),
    ['/a/one', '(blank entry)', '/a/two', '(blank entry)', '(blank entry)'],
  );
});

test('the new-session menu and its button share one name, and both items are disabled with the reason on the button when no session may start', async () => {
  const { NewSessionMenu } = await importTsx<{ NewSessionMenu: FunctionComponent<Record<string, unknown>> }>('src/renderer/components/NewSessionMenu.tsx');
  const menu = (allowed: boolean) => renderToStaticMarkup(createElement(NewSessionMenu, { allowed, refusedReason: 'session cap reached', onCreate: () => {} }));
  assert.match(menu(true), /<div[^>]*role="menu"[^>]*aria-label="New session"/);
  assert.match(menu(true), /<button[^>]*class="new-tab-btn"[^>]*title="New session"[^>]*aria-label="New session"/);
  assert.deepEqual([...menu(true).matchAll(/role="menuitem" aria-label="([^"]*)"/g)].map((match) => match[1]), ['New Agent Terminal', 'New Chat']);
  assert.match(menu(false), /class="new-tab-btn" disabled="" title="session cap reached"/);
  assert.equal([...menu(false).matchAll(/role="menuitem"[^>]*disabled=""/g)].length, 2);
});
