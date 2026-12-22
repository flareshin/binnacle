import { Lexer, Tokenizer, type Token, type Tokens } from 'marked';
import { acceptedTree, MAX_MARKDOWN_CHARS, type MarkdownParse, type MdNode } from './markdownNodes.ts';

export { BLOCK_TAGS, INLINE_TAGS, MAX_MARKDOWN_CHARS, type MarkdownParse, type MdNode, type MdTag } from './markdownNodes.ts';
export const MAX_INLINE_DELIMITERS = 48;
const MIN_HEADING = 3;
const MAX_HEADING = 5;
const MAX_MARKDOWN_NESTING = 32;
const MAX_MARKDOWN_INDENT_COLUMNS = 128;
const TAB_COLUMNS = 4;
const MAX_TABLE_CELLS = 16 * 1024;
const MAX_UNBROKEN_CHARS = 1024;
const UNBROKEN_RUN = new RegExp(`\\S{${MAX_UNBROKEN_CHARS + 1}}`);
const TABLE_DELIMITER_ROW = /^[\s>|:*+\-\d.)]*$/;
const BLOCK_LEAD = /^(?:[ \t]|>|[*+-](?=[ \t]|$)|\d{1,9}[.)](?=[ \t]|$))*/;
const BLOCK_MARKER = />|[*+-]|\d{1,9}[.)]/g;
const DELIMITER_RUN = /[*_~`]+|[[!]|<\?/g;
const BLANK_LINE = /^ *$/;
export const MARKDOWN_BUDGET_MS = 250;
export const STEPS_MARKED_COMPARES_BY_IDENTITY: readonly string[] = ['paragraph', 'emStrong', 'del', 'url', 'inlineText'];
const LINE_BREAKS = /\r\n?/g;

export type Clock = () => number;

class MarkdownBudgetSpent extends Error {}

const REFUSED: MarkdownParse = { kind: 'refused' };

export function markdownTree(source: string, clock: Clock = () => performance.now()): MdNode[] | null {
  const parse = parseMarkdown(source, clock);
  return parse.kind === 'drawn' ? parse.tree : null;
}

export function parseMarkdown(source: string, clock: Clock = () => performance.now()): MarkdownParse {
  if (source.length > MAX_MARKDOWN_CHARS) return REFUSED;
  const text = source.replace(LINE_BREAKS, '\n');
  if (UNBROKEN_RUN.test(text)) return REFUSED;
  const lines = text.split('\n');
  if (markdownNestsTooDeep(text) || tableIsTooLarge(lines)) return REFUSED;
  try {
    const lexer = new Lexer({ gfm: true, breaks: false, tokenizer: tokenizerWithDeadline(clock) });
    const tokens = lexer.blockTokens(text, lexer.tokens);
    if (lexer.inlineQueue.some((run) => delimiterRuns(run.src) > MAX_INLINE_DELIMITERS)) return REFUSED;
    for (const run of lexer.inlineQueue) {
      lexer.state.inRawBlock = false;
      lexer.inlineTokens(run.src, run.tokens);
    }
    const accepted = acceptedTree(blocks(tokens), source.length);
    return accepted === null ? REFUSED : { kind: 'drawn', tree: accepted.tree };
  } catch (error) {
    if (error instanceof MarkdownBudgetSpent) return { kind: 'out_of_time' };
    if (error instanceof RangeError) return REFUSED;
    throw error;
  }
}

export function markdownNestsTooDeep(text: string): boolean {
  return text.split('\n').some(lineNestsTooDeep);
}

function lineNestsTooDeep(line: string): boolean {
  const lead = BLOCK_LEAD.exec(line)?.[0] ?? '';
  const markers = lead.match(BLOCK_MARKER)?.length ?? 0;
  const columns = lead.length + (lead.match(/\t/g)?.length ?? 0) * (TAB_COLUMNS - 1);
  return markers > MAX_MARKDOWN_NESTING || columns > MAX_MARKDOWN_INDENT_COLUMNS;
}

function tableIsTooLarge(lines: readonly string[]): boolean {
  let cells = 0;
  let linesUntilBlank = 0;
  let rowsBelow = 0;
  let belowIsDelimiterRow = false;
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]!;
    const columns = (line.match(/\|/g)?.length ?? 0) + 1;
    if (belowIsDelimiterRow && columns > 1) cells += columns * rowsBelow;
    if (cells > MAX_TABLE_CELLS) return true;
    linesUntilBlank = BLANK_LINE.test(line) ? 0 : linesUntilBlank + 1;
    rowsBelow = linesUntilBlank;
    belowIsDelimiterRow = line.includes('-') && TABLE_DELIMITER_ROW.test(line);
  }
  return false;
}

export function tokenizerWithDeadline(clock: Clock): Tokenizer {
  const deadline = clock() + MARKDOWN_BUDGET_MS;
  const tokenizer = new Tokenizer();
  const steps = tokenizer as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const name of Object.getOwnPropertyNames(Tokenizer.prototype)) {
    const step = steps[name];
    if (name === 'constructor' || typeof step !== 'function' || STEPS_MARKED_COMPARES_BY_IDENTITY.includes(name)) continue;
    steps[name] = (...args) => {
      if (clock() > deadline) throw new MarkdownBudgetSpent();
      return step.apply(tokenizer, args);
    };
  }
  return tokenizer;
}

function delimiterRuns(text: string): number {
  return text.match(DELIMITER_RUN)?.length ?? 0;
}

function blocks(tokens: readonly Token[]): MdNode[] {
  return tokens.flatMap(block);
}

function block(token: Token): MdNode[] {
  switch (token.type) {
    case 'space':
    case 'def':
      return [];
    case 'paragraph':
      return [{ tag: 'p', children: inlines((token as Tokens.Paragraph).tokens) }];
    case 'heading':
      return [{ tag: headingTag((token as Tokens.Heading).depth), children: inlines((token as Tokens.Heading).tokens) }];
    case 'code':
      return [{ tag: 'pre', text: (token as Tokens.Code).text }];
    case 'blockquote':
      return [{ tag: 'blockquote', children: blocks((token as Tokens.Blockquote).tokens) }];
    case 'list': {
      const list = token as Tokens.List;
      return [{ tag: list.ordered ? 'ol' : 'ul', children: list.items.map((item) => ({ tag: 'li', children: listItem(item) })) }];
    }
    case 'hr':
      return [{ tag: 'hr' }];
    case 'table':
    case 'html':
      return [{ tag: 'pre', text: token.raw.replace(/\n+$/, '') }];
    case 'text': {
      const text = token as Tokens.Text;
      return [{ tag: 'p', children: text.tokens ? inlines(text.tokens) : [{ tag: 'text', text: text.text }] }];
    }
    default:
      return [{ tag: 'p', children: [{ tag: 'text', text: token.raw }] }];
  }
}

function listItem(item: Tokens.ListItem): MdNode[] {
  const mark: MdNode[] = item.task ? [{ tag: 'text', text: item.checked ? '[x] ' : '[ ] ' }] : [];
  const content = item.tokens.flatMap((token) => (token.type === 'text' ? inlineText(token as Tokens.Text) : token.type === 'checkbox' ? [] : block(token)));
  return [...mark, ...content];
}

function inlineText(token: Tokens.Text): MdNode[] {
  return token.tokens ? inlines(token.tokens) : [{ tag: 'text', text: token.text }];
}

function inlines(tokens: readonly Token[] | undefined): MdNode[] {
  return (tokens ?? []).flatMap(inline);
}

function inline(token: Token): MdNode[] {
  switch (token.type) {
    case 'text':
      return inlineText(token as Tokens.Text);
    case 'escape':
      return [{ tag: 'text', text: (token as Tokens.Escape).text }];
    case 'strong':
    case 'em':
    case 'del':
      return [{ tag: token.type, children: inlines((token as Tokens.Strong).tokens) }];
    case 'codespan':
      return [{ tag: 'code', text: (token as Tokens.Codespan).text }];
    case 'br':
      return [{ tag: 'br' }];
    case 'link': {
      const link = token as Tokens.Link;
      return [...inlines(link.tokens), { tag: 'text', text: ` (${link.href})` }];
    }
    case 'image': {
      const image = token as Tokens.Image;
      return [{ tag: 'text', text: `[image: ${image.text || 'no description'}] (${image.href})` }];
    }
    case 'checkbox':
      return [];
    default:
      return [{ tag: 'text', text: token.raw }];
  }
}

function headingTag(depth: number): 'h3' | 'h4' | 'h5' {
  const level = Math.min(MAX_HEADING, Math.max(MIN_HEADING, depth));
  return `h${level}` as 'h3' | 'h4' | 'h5';
}
