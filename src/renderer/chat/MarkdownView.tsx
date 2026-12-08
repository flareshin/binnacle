import { memo, useMemo, type ReactNode } from 'react';
import { markdownTree, type MdNode } from './markdown.ts';

export function MarkdownView({ source }: { source: string }) {
  const tree = useMemo(() => markdownTree(source), [source]);
  return tree === null ? <p className="md-plain">{source}</p> : <MarkdownTree tree={tree} />;
}

export const MarkdownTree = memo(function MarkdownTree({ tree }: { tree: readonly MdNode[] }) {
  return <div className="md">{tree.map(renderNode)}</div>;
});

function renderNode(node: MdNode, index: number): ReactNode {
  switch (node.tag) {
    case 'text':
      return node.text;
    case 'pre':
      return (
        <pre key={index} className="md-pre">
          {node.text}
        </pre>
      );
    case 'code':
      return (
        <code key={index} className="md-code">
          {node.text}
        </code>
      );
    case 'hr':
      return <hr key={index} className="md-hr" />;
    case 'br':
      return <br key={index} />;
    default: {
      const Tag = node.tag;
      return (
        <Tag key={index} className={`md-${node.tag}`}>
          {node.children.map(renderNode)}
        </Tag>
      );
    }
  }
}
