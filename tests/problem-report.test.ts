import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PROBLEM_REPORT_FIELDS, PROBLEM_REPORT_TEMPLATE, problemReportUrl } from '../src/main/problemReport.ts';

const TEMPLATE_DIR = path.join(import.meta.dirname, '..', '.github', 'ISSUE_TEMPLATE');

test('the report link opens the bug form of the binnacle repository with version, macOS and chip filled in', () => {
  const url = new URL(problemReportUrl({ appVersion: '0.1.0', macosVersion: '27.3.0', arch: 'arm64' }));
  assert.equal(url.origin + url.pathname, 'https://github.com/flareshin/binnacle/issues/new');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    template: 'bug_report.yml',
    'app-version': '0.1.0',
    'macos-version': '27.3.0',
    'mac-model': 'Apple silicon (arm64)',
  });
});

test('a fact that is not a short plain version text is left out, never sent', () => {
  const hostile = ['/Users/someone/project', 'a&title=x', '0.1.0\nbody', 'x'.repeat(41), '', '한글'];
  for (const value of hostile) {
    const url = new URL(problemReportUrl({ appVersion: value, macosVersion: value, arch: value }));
    assert.deepEqual([...url.searchParams.keys()], ['template'], JSON.stringify(value));
  }
});

test('the link carries nothing but the template name and the three fields', () => {
  const url = new URL(problemReportUrl({ appVersion: '0.1.0', macosVersion: '27.3.0', arch: 'arm64' }));
  assert.deepEqual([...url.searchParams.keys()].sort(), ['template', ...Object.values(PROBLEM_REPORT_FIELDS)].sort());
  assert.equal(url.hash, '');
});

test('every field the link fills in is an input of the bug form on the repository page', () => {
  const form = readFileSync(path.join(TEMPLATE_DIR, PROBLEM_REPORT_TEMPLATE), 'utf8');
  for (const field of Object.values(PROBLEM_REPORT_FIELDS)) {
    assert.match(form, new RegExp(`- type: input\\n    id: ${field}\\n`), field);
  }
});
