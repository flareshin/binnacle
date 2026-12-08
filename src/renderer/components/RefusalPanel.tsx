import type { StartRefusal } from '../../shared/ipc.ts';
import { refusalText, settingsNextStepText } from '../state/viewModel.ts';

export function RefusalPanel({ refusal, visible, panelId }: { refusal: StartRefusal; visible: boolean; panelId?: string }) {
  const text = refusalText(refusal);
  return (
    <div className="refusal-panel" role="alert" hidden={!visible} id={panelId}>
      <h2>▲ Refused at start</h2>
      <p className="refusal-title">{text.title}</p>
      <p className="mono">{text.detail}</p>
      {refusal.kind === 'settings' && <p>{settingsNextStepText(refusal.finding)}</p>}
    </div>
  );
}
