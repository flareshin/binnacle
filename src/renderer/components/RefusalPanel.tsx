import type { StartRefusal } from '../../shared/ipc.ts';
import { refusalText, settingsNextStepText, START_AGAIN_TEXT } from '../state/viewModel.ts';

interface RefusalPanelProps {
  refusal: StartRefusal;
  visible: boolean;
  panelId?: string;
  onOpenConfirmation?: () => void;
  onStartAgain?: () => void;
}

export function RefusalPanel({ refusal, visible, panelId, onOpenConfirmation, onStartAgain }: RefusalPanelProps) {
  const text = refusalText(refusal);
  return (
    <div className="refusal-panel" role="alert" hidden={!visible} id={panelId}>
      <h2>▲ Refused at start</h2>
      <p className="refusal-title">{text.title}</p>
      <p className="mono">{text.detail}</p>
      {refusal.kind === 'settings' && <p>{onStartAgain ? START_AGAIN_TEXT : settingsNextStepText(refusal.finding)}</p>}
      {onOpenConfirmation && (
        <button type="button" className="btn-ui" onClick={onOpenConfirmation}>
          Open the confirmation sheet
        </button>
      )}
      {onStartAgain && (
        <button type="button" className="btn-ui" onClick={onStartAgain}>
          Start again
        </button>
      )}
    </div>
  );
}
