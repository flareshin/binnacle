export const BLOCK_TAGS = ['p', 'h3', 'h4', 'h5', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr'] as const;
export const INLINE_TAGS = ['em', 'strong', 'del', 'code', 'br'] as const;
export type MdTag = (typeof BLOCK_TAGS)[number] | (typeof INLINE_TAGS)[number];

export type MdNode =
  | { tag: 'text'; text: string }
  | { tag: 'pre' | 'code'; text: string }
  | { tag: 'hr' | 'br' }
  | { tag: Exclude<MdTag, 'pre' | 'code' | 'hr' | 'br'>; children: MdNode[] };

export const MAX_MARKDOWN_CHARS = 96 * 1024;
export const MAX_TREE_NODES = 24 * 1024;
export const MAX_TREE_DEPTH = 128;
export const TREE_TEXT_PER_SOURCE_CHAR = 2;
export const TREE_TEXT_ALLOWANCE = 16 * 1024;
export const MAX_TREE_TEXT_CHARS = TREE_TEXT_PER_SOURCE_CHAR * MAX_MARKDOWN_CHARS + TREE_TEXT_ALLOWANCE;

export type MarkdownParse = { kind: 'drawn'; tree: MdNode[] } | { kind: 'refused' } | { kind: 'out_of_time' };

export interface AcceptedTree {
  tree: MdNode[];
  nodes: number;
  parents: number;
  textChars: number;
}

const TEXT_TAGS = new Set<string>(['text', 'pre', 'code']);
const EMPTY_TAGS = new Set<string>(['hr', 'br']);
const PARENT_TAGS = new Set<string>([...BLOCK_TAGS, ...INLINE_TAGS].filter((tag) => !TEXT_TAGS.has(tag) && !EMPTY_TAGS.has(tag)));
const NO_CHILDREN: unknown[] = [];

export function treeTextLimit(sourceChars: number): number {
  return Math.min(TREE_TEXT_PER_SOURCE_CHAR * sourceChars + TREE_TEXT_ALLOWANCE, MAX_TREE_TEXT_CHARS);
}

export function acceptedTree(value: unknown, sourceChars: number): AcceptedTree | null {
  if (!Array.isArray(value)) return null;
  const textLimit = treeTextLimit(sourceChars);
  const pending: Array<{ nodes: unknown[]; depth: number }> = [{ nodes: value, depth: 1 }];
  let nodeCount = 0;
  let parents = 0;
  let textChars = 0;
  while (pending.length > 0) {
    const { nodes, depth } = pending.pop()!;
    if (depth > MAX_TREE_DEPTH) return null;
    nodeCount += nodes.length;
    if (nodeCount > MAX_TREE_NODES) return null;
    for (const node of nodes) {
      const drawn = drawnNode(node);
      if (drawn === null) return null;
      textChars += drawn.textChars;
      if (textChars > textLimit) return null;
      if (!drawn.parent) continue;
      parents += 1;
      if (drawn.children.length > 0) pending.push({ nodes: drawn.children, depth: depth + 1 });
    }
  }
  return { tree: value as MdNode[], nodes: nodeCount, parents, textChars };
}

function drawnNode(node: unknown): { parent: boolean; textChars: number; children: unknown[] } | null {
  if (typeof node !== 'object' || node === null) return null;
  const { tag, text, children } = node as Record<string, unknown>;
  if (typeof tag !== 'string') return null;
  if (TEXT_TAGS.has(tag)) return typeof text === 'string' ? { parent: false, textChars: text.length, children: NO_CHILDREN } : null;
  if (EMPTY_TAGS.has(tag)) return { parent: false, textChars: 0, children: NO_CHILDREN };
  if (PARENT_TAGS.has(tag)) return Array.isArray(children) ? { parent: true, textChars: 0, children } : null;
  return null;
}
