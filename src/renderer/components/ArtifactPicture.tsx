import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { ArtifactPicture } from '../../shared/artifacts.ts';
import { CUT_TEXT, LARGER_VIEW_LABEL, UNVERIFIED_FILE_TEXT, notRenderedText, PICTURE_CUT_TEXT, RENDERED_NOTE, RENDERING_TEXT, SOURCE_CUT_BESIDE_PICTURE, type ArtifactView, type RenderedState } from '../state/artifactsView.ts';

const VIEWS: ReadonlyArray<[ArtifactView, string]> = [
  ['rendered', 'Rendered'],
  ['source', 'Source'],
];

interface RenderedArtifactProps {
  name: string;
  text: string;
  cut: boolean;
  rendered: RenderedState;
  view: ArtifactView;
  onView: (view: ArtifactView) => void;
  onLarger: () => void;
}

export function RenderedArtifact({ name, text, cut, rendered, view, onView, onLarger }: RenderedArtifactProps) {
  const shown = rendered.status === 'shown' ? rendered.picture : null;
  return (
    <>
      <div className="artifact-view-row">
        <div className="artifact-view-toggle" role="group" aria-label="View">
          {VIEWS.map(([value, label]) => (
            <button key={value} type="button" className={view === value ? 'view-toggle-btn active' : 'view-toggle-btn'} aria-pressed={view === value} onClick={() => onView(value)}>
              {label}
            </button>
          ))}
        </div>
        {view === 'rendered' && shown?.kind === 'picture' && (
          <button type="button" className="link-btn" onClick={onLarger}>
            {LARGER_VIEW_LABEL}
          </button>
        )}
      </div>
      {view === 'source' || (shown !== null && shown.kind !== 'picture') ? (
        <>
          <pre className="artifact-content artifact-pre" {...contentRegion(name)}>
            {text}
          </pre>
          {cut && <div className="gp-detail">{CUT_TEXT}</div>}
          {view === 'rendered' && shown !== null && shown.kind !== 'picture' && <div className="gp-detail">{notRenderedText(shown, true)}</div>}
        </>
      ) : (
        <>
          <PictureBox name={name} picture={shown} />
          <div className="gp-detail">{RENDERED_NOTE}</div>
          {cut && shown?.kind === 'picture' && <div className="gp-detail">{SOURCE_CUT_BESIDE_PICTURE}</div>}
          {shown?.kind === 'picture' && shown.cut && <div className="gp-detail">{PICTURE_CUT_TEXT}</div>}
        </>
      )}
    </>
  );
}

function PictureBox({ name, picture }: { name: string; picture: Extract<ArtifactPicture, { kind: 'picture' }> | null }) {
  return (
    <div className="artifact-content artifact-picture-frame" {...contentRegion(name)}>
      {picture === null ? <div className="placeholder-note artifact-picture-wait">{RENDERING_TEXT}</div> : <PictureImage name={name} picture={picture} />}
    </div>
  );
}

function PictureImage({ name, picture }: { name: string; picture: Extract<ArtifactPicture, { kind: 'picture' }> }) {
  return <img className="artifact-picture" src={picture.dataUrl} width={picture.width} height={picture.height} alt={`Rendered picture of ${name}`} draggable={false} />;
}

interface LargerPictureDialogProps {
  name: string;
  rendered: RenderedState;
  onClose: () => void;
}

export function LargerPictureDialog({ name, rendered, onClose }: LargerPictureDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (dialog.current?.open === false) dialog.current.showModal();
  }, []);
  const picture = rendered.status === 'shown' ? rendered.picture : null;
  return (
    <dialog ref={dialog} className="full-output artifact-larger" aria-label={`Rendered ${name}`} onClose={onClose} onKeyDown={keepEscapeInDialog}>
      <header className="full-output-header">
        <div className="artifact-larger-title">
          <span className="artifact-larger-name">{name}</span>
          <span className="gp-unverified">{UNVERIFIED_FILE_TEXT}</span>
          <span className="gp-detail">{RENDERED_NOTE}</span>
        </div>
        <form method="dialog">
          <button type="submit" className="btn-ui">
            Close
          </button>
        </form>
      </header>
      <div className="artifact-larger-body" {...contentRegion(name)}>
        {picture === null && <div className="placeholder-note">{RENDERING_TEXT}</div>}
        {picture?.kind === 'picture' && <PictureImage name={name} picture={picture} />}
        {picture !== null && picture.kind !== 'picture' && <div className="gp-detail">{notRenderedText(picture, false)}</div>}
      </div>
      {picture?.kind === 'picture' && picture.cut && <div className="gp-detail artifact-larger-note">{PICTURE_CUT_TEXT}</div>}
    </dialog>
  );
}

function keepEscapeInDialog(event: KeyboardEvent<HTMLDialogElement>): void {
  if (event.key === 'Escape') event.stopPropagation();
}

function contentRegion(name: string) {
  return { role: 'region', 'aria-label': `Content of ${name}`, tabIndex: 0 } as const;
}
