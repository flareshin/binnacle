export function PanelTitle({ heading, onClose }: { heading: string; onClose?: () => void }) {
  return (
    <div className="gp-title-row">
      <div className="gp-section-title">{heading}</div>
      {onClose && (
        <button type="button" className="link-btn" onClick={onClose}>
          Close
        </button>
      )}
    </div>
  );
}
