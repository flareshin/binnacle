import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { importTsx } from './helpers/renderTsx.ts';

interface Boundary {
  state: { failed: boolean };
  render(): ReactNode;
  componentDidCatch(error: unknown, info: { componentStack?: string }): void;
}
const { WindowErrorBoundary } = await importTsx<{
  WindowErrorBoundary: { new (props: { children: ReactNode }): Boundary; getDerivedStateFromError(error: unknown): { failed: boolean } };
}>('src/renderer/components/WindowErrorBoundary.tsx');

function Broken(): ReactNode {
  throw new Error('row renderer broke');
}

function thrownBy(render: () => unknown): unknown {
  try {
    render();
  } catch (error) {
    return error;
  }
  assert.fail('the child did not throw');
}

test('a child that throws while rendering turns the window into a calm message with a Reload Window button', () => {
  const error = thrownBy(() => renderToStaticMarkup(createElement(Broken)));
  const boundary = new WindowErrorBoundary({ children: createElement(Broken) });
  boundary.state = WindowErrorBoundary.getDerivedStateFromError(error);
  const html = renderToStaticMarkup(createElement('div', null, boundary.render()));
  assert.match(html, /<main class="window-error" role="alert"><h1 class="welcome-title">Something in the window stopped working\.<\/h1><button type="button" class="btn-ui primary">Reload Window<\/button><\/main>/);
  assert.match(html, /<header class="titlebar">/);
  assert.doesNotMatch(html, /row renderer broke/);
});

test('the error and its component stack go to console.error, which main forwards to its log', (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const error = thrownBy(() => renderToStaticMarkup(createElement(Broken)));
  new WindowErrorBoundary({ children: null }).componentDidCatch(error, { componentStack: '\n    at Broken' });
  assert.equal(logged.mock.callCount(), 1);
  assert.match(String(logged.mock.calls[0]!.arguments[0]), /^renderer error: Error: row renderer broke[\s\S]*\n    at Broken$/);
});

test('without an error the boundary renders its children unchanged', () => {
  const boundary = new WindowErrorBoundary({ children: createElement('p', null, 'app') });
  assert.equal(renderToStaticMarkup(createElement('div', null, boundary.render())), '<div><p>app</p></div>');
});

test('the boundary wraps the whole app and Reload Window reloads the page', () => {
  const main = readFileSync(new URL('../src/renderer/main.tsx', import.meta.url), 'utf8');
  assert.match(main, /<WindowErrorBoundary>\n\s+<App api=\{window\.binnacle\} \/>\n\s+<\/WindowErrorBoundary>/);
  const boundary = readFileSync(new URL('../src/renderer/components/WindowErrorBoundary.tsx', import.meta.url), 'utf8');
  assert.match(boundary, /onClick=\{\(\) => window\.location\.reload\(\)\}/);
  assert.match(boundary, /static getDerivedStateFromError\(\): WindowErrorBoundaryState \{\n\s+return \{ failed: true \};/);
});
