import { useCallback, useRef, useState } from 'react';
import type { ArtifactMeta, ArtifactPicture } from '../../shared/artifacts.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { CHANGED_BETWEEN_READS, isRendered, largerPictureWidth, panelPictureWidth, PictureCache, pictureKey, type ArtifactView, type RenderedState } from './artifactsView.ts';

const DARK_SCHEME = '(prefers-color-scheme: dark)';

export interface RenderedFile {
  worktreeId: string;
  item: ArtifactMeta;
  stamp: string;
}

export interface ArtifactRenderingView {
  rendered: RenderedState | null;
  larger: RenderedState | null;
  view: ArtifactView;
  onView: (view: ArtifactView) => void;
  onLarger: () => void;
  onCloseLarger: () => void;
  detailRef: (element: HTMLElement | null) => void;
}

export interface ArtifactRendering extends ArtifactRenderingView {
  show(file: RenderedFile, stillWanted: () => boolean, redraw: boolean): Promise<void>;
  clear(): void;
}

type RenderPicture = BinnacleApi['artifactsRender'];

export function useArtifactRendering(render: RenderPicture): ArtifactRendering {
  const [rendered, setRendered] = useState<RenderedState | null>(null);
  const [larger, setLarger] = useState<RenderedState | null>(null);
  const [view, setView] = useState<ArtifactView>('rendered');
  const detail = useRef<HTMLElement | null>(null);
  const shownFile = useRef<RenderedFile | null>(null);
  const largerFile = useRef<RenderedFile | null>(null);

  const [drawer] = useState(() => new PictureDrawer(render, prefersDark));
  const draw = useCallback((...args: Parameters<PictureDrawer['draw']>) => drawer.draw(...args), [drawer]);

  const show = useCallback(
    async (file: RenderedFile, stillWanted: () => boolean, redraw: boolean) => {
      if (!isRendered(file.item)) {
        shownFile.current = null;
        setRendered(null);
        return;
      }
      shownFile.current = file;
      await draw(file, panelPictureWidth(detail.current?.clientWidth ?? 0), redraw, () => stillWanted() && shownFile.current === file, setRendered);
    },
    [draw],
  );

  const clear = useCallback(() => {
    shownFile.current = null;
    largerFile.current = null;
    setRendered(null);
    setLarger(null);
    setView('rendered');
  }, []);

  const onLarger = useCallback(() => {
    const file = shownFile.current;
    if (file === null) return;
    largerFile.current = file;
    void draw(file, largerPictureWidth(window.innerWidth), false, () => largerFile.current === file, setLarger);
  }, [draw]);

  const onCloseLarger = useCallback(() => {
    largerFile.current = null;
    setLarger(null);
  }, []);

  const detailRef = useCallback((element: HTMLElement | null) => {
    detail.current = element;
  }, []);

  return { rendered, larger, view, onView: setView, onLarger, onCloseLarger, detailRef, show, clear };
}

export class PictureDrawer {
  readonly #render: RenderPicture;
  readonly #prefersDark: () => boolean;
  readonly #pictures = new PictureCache();

  constructor(render: RenderPicture, prefersDark: () => boolean) {
    this.#render = render;
    this.#prefersDark = prefersDark;
  }

  async draw(file: RenderedFile, width: number, redraw: boolean, stillWanted: () => boolean, apply: (state: RenderedState) => void): Promise<void> {
    const key = pictureKey(file.item, width, this.#prefersDark());
    const kept = redraw ? undefined : this.#pictures.get(key);
    if (kept?.kind === 'picture' && kept.stamp === file.stamp) {
      apply({ status: 'shown', picture: kept });
      return;
    }
    apply({ status: 'drawing' });
    const picture: ArtifactPicture = await this.#render(file.worktreeId, file.item.id, width);
    this.#pictures.keep(key, picture);
    if (stillWanted()) apply({ status: 'shown', picture: sameVersion(picture, file.stamp) });
  }
}

function sameVersion(picture: ArtifactPicture, sourceStamp: string): ArtifactPicture {
  if (picture.kind !== 'picture' || picture.stamp === sourceStamp) return picture;
  return { kind: 'refused', reason: CHANGED_BETWEEN_READS };
}

function prefersDark(): boolean {
  return window.matchMedia(DARK_SCHEME).matches;
}
