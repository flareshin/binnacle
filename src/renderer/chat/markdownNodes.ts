export const BLOCK_TAGS = ['p', 'h3', 'h4', 'h5', 'ul', 'ol', 'li', 'blockquote', 'pre', 'hr'] as const;
export const INLINE_TAGS = ['em', 'strong', 'del', 'code', 'br'] as const;
export type MdTag = (typeof BLOCK_TAGS)[number] | (typeof INLINE_TAGS)[number];

export type MdNode =
  | { tag: 'text'; text: string }
  | { tag: 'pre' | 'code'; text: string }
  | { tag: 'hr' | 'br' }
  | { tag: Exclude<MdTag, 'pre' | 'code' | 'hr' | 'br'>; children: MdNode[] };

export const MAX_MARKDOWN_CHARS = 96 * 1024;
export const MAX_TREE_NODES = 96 * 1024;
export const MAX_TREE_DEPTH = 128;

const TEXT_TAGS = new Set<string>(['text', 'pre', 'code']);
const EMPTY_TAGS = new Set<string>(['hr', 'br']);
const PARENT_TAGS = new Set<string>([...BLOCK_TAGS, ...INLINE_TAGS].filter((tag) => !TEXT_TAGS.has(tag) && !EMPTY_TAGS.has(tag)));

export function acceptedTree(value: unknown): MdNode[] | null {
  if (!Array.isArray(value)) return null;
  const pending: Array<{ nodes: unknown[]; depth: number }> = [{ nodes: value, depth: 1 }];
  let count = 0;
  while (pending.length > 0) {
    const { nodes, depth } = pending.pop()!;
    if (depth > MAX_TREE_DEPTH) return null;
    count += nodes.length;
    if (count > MAX_TREE_NODES) return null;
    for (const node of nodes) {
      const children = childrenOfDrawnNode(node);
      if (children === null) return null;
      if (children.length > 0) pending.push({ nodes: children, depth: depth + 1 });
    }
  }
  return value as MdNode[];
}

function childrenOfDrawnNode(node: unknown): unknown[] | null {
  if (typeof node !== 'object' || node === null) return null;
  const { tag, text, children } = node as Record<string, unknown>;
  if (typeof tag !== 'string') return null;
  if (TEXT_TAGS.has(tag)) return typeof text === 'string' ? [] : null;
  if (EMPTY_TAGS.has(tag)) return [];
  if (PARENT_TAGS.has(tag)) return Array.isArray(children) ? children : null;
  return null;
}
