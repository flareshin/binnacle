const NEW_ISSUE_URL = 'https://github.com/flareshin/binnacle/issues/new';
export const PROBLEM_REPORT_TEMPLATE = 'bug_report.yml';
export const PROBLEM_REPORT_FIELDS = { appVersion: 'app-version', macosVersion: 'macos-version', chip: 'mac-model' } as const;
const PLAIN_FACT = /^[0-9A-Za-z][0-9A-Za-z .+()-]{0,39}$/;
const CHIP_TEXT: Record<string, string> = { arm64: 'Apple silicon (arm64)' };

export interface ProblemReportFacts {
  appVersion: string;
  macosVersion: string;
  arch: string;
}

export function problemReportUrl(facts: ProblemReportFacts): string {
  const url = new URL(NEW_ISSUE_URL);
  url.searchParams.set('template', PROBLEM_REPORT_TEMPLATE);
  setPlainFact(url, PROBLEM_REPORT_FIELDS.appVersion, facts.appVersion);
  setPlainFact(url, PROBLEM_REPORT_FIELDS.macosVersion, facts.macosVersion);
  setPlainFact(url, PROBLEM_REPORT_FIELDS.chip, CHIP_TEXT[facts.arch] ?? '');
  return url.toString();
}

function setPlainFact(url: URL, field: string, value: string): void {
  if (!PLAIN_FACT.test(value)) return;
  url.searchParams.set(field, value);
}
