import { effortLevelsFor, isEffortLevel, type ChatControls } from '../../shared/chat.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { DEFAULT_CHOICE, defaultModelLabel } from './chatView.ts';

interface ChatControlsBarProps {
  api: BinnacleApi;
  sessionId: string;
  controls: ChatControls | undefined;
  live: boolean;
}

export function ChatControlsBar({ api, sessionId, controls, live }: ChatControlsBarProps) {
  if (!controls || controls.models.length === 0) return <span className="chat-header-note">model: not read yet</span>;
  const efforts = effortLevelsFor(controls);
  return (
    <div className="chat-controls">
      <label className="chat-control">
        <span className="chat-control-label">model</span>
        <select
          className="chat-control-select"
          value={controls.model ?? DEFAULT_CHOICE}
          disabled={!live}
          onChange={(event) => void api.chatSetModel(sessionId, event.target.value === DEFAULT_CHOICE ? null : event.target.value)}
        >
          <option value={DEFAULT_CHOICE}>{defaultModelLabel(controls)}</option>
          {controls.models.map((model) => (
            <option key={model.value} value={model.value}>
              {model.label}
            </option>
          ))}
        </select>
      </label>
      <label className="chat-control">
        <span className="chat-control-label">effort</span>
        <select
          className="chat-control-select"
          value={controls.effort ?? DEFAULT_CHOICE}
          disabled={!live || efforts.length === 0}
          onChange={(event) => void api.chatSetEffort(sessionId, isEffortLevel(event.target.value) ? event.target.value : null)}
        >
          <option value={DEFAULT_CHOICE}>{efforts.length === 0 ? 'not supported' : 'default'}</option>
          {efforts.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
