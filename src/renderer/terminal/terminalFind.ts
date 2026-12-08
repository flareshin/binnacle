import type { ISearchOptions, ISearchResultChangeEvent } from '@xterm/addon-search';
export const TERMINAL_FIND_LIMIT = 1000;
const NO_ACTIVE_MATCH = -1;

export type FindStep = 1 | -1;

export interface TerminalSearch {
  findNext(term: string, options?: ISearchOptions): boolean;
  findPrevious(term: string, options?: ISearchOptions): boolean;
  clearDecorations(): void;
}

const FIND_COLORS = {
  dark: { match: '#2B3546', active: '#D29922' },
  light: { match: '#D0D7DE', active: '#7D4E00' },
} as const;

export function findOptions(prefersDark: boolean, incremental: boolean): ISearchOptions {
  const { match, active } = FIND_COLORS[prefersDark ? 'dark' : 'light'];
  return {
    incremental,
    decorations: { matchBackground: match, matchOverviewRuler: match, activeMatchBorder: active, activeMatchColorOverviewRuler: active },
  };
}

export function searchTerminal(search: TerminalSearch, query: string, prefersDark: boolean): void {
  if (query === '') {
    search.clearDecorations();
    return;
  }
  search.findNext(query, findOptions(prefersDark, true));
}

export function stepTerminalSearch(search: TerminalSearch, query: string, step: FindStep, prefersDark: boolean): void {
  if (query === '') return;
  if (step === 1) search.findNext(query, findOptions(prefersDark, false));
  else search.findPrevious(query, findOptions(prefersDark, false));
}

export function terminalHitText(query: string, results: ISearchResultChangeEvent | null): string {
  if (query === '' || results === null) return '';
  const { resultIndex, resultCount } = results;
  if (resultCount === 0) return 'No results';
  const total = resultCount >= TERMINAL_FIND_LIMIT ? `${TERMINAL_FIND_LIMIT} or more` : String(resultCount);
  if (resultIndex === NO_ACTIVE_MATCH) return resultCount === 1 ? '1 result' : `${total} results`;
  return `${resultIndex + 1} of ${total}`;
}
