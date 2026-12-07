import { Lexer, type Token, type Tokens } from 'marked';

export const BLOCK_TAGS = ['p', 'h3', 'h4', 'h5', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr'] as const;
export const INLINE_TAGS = ['em', 'strong', 'del', 'code', 'br'] as const;
export type MdTag = (typeof BLOCK_TAGS)[number] | (typeof INLINE_TAGS)[number];

export type MdNode =
  | { tag: 'text'; text: string }
  | { tag: 'pre' | 'code'; text: string }
  | { tag: 'hr' | 'br' }
  | { tag: Exclude<MdTag, 'pre' | 'code' | 'hr' | 'br'>; children: MdNode[] };

const MIN_HEADING = 3;
const MAX_HEADING = 5;

export function markdownTree(source: string): MdNode[] {
  return blocks(Lexer.lex(source, { gfm: true, breaks: false }));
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
