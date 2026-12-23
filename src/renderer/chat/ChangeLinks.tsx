import { createContext, useContext, useMemo } from 'react';
import type { DiffFile } from '../../shared/diff.ts';
import { lineLinks, type LineLink } from '../state/taskFlow.ts';
import { withUnseenEscaped } from '../../shared/shownText.ts';

interface Changes {
  root: string;
  files: DiffFile[];
  jump: (link: LineLink) => void;
}

export const ChangeLinks = createContext<Changes | null>(null);

export function ReviewLinks({ text, reviewPrompt }: { text: string; reviewPrompt?: string }) {
  const changes = useContext(ChangeLinks);
  const links = useMemo(() => changes ? lineLinks(text, changes.root, changes.files) : [], [text, changes?.root, changes?.files]);
  if (!changes || !links.length) return null;
  return (
    <div className="task-buttons" aria-label="Open in diff">
      {links.map((link) => (
        <button type="button" className="link-btn" key={link.path + ':' + link.line} onClick={() => changes.jump({ ...link, reviewPrompt })}>
          ↳ {withUnseenEscaped(link.path)}:{link.line}
        </button>
      ))}
    </div>
  );
}
