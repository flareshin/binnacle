import { useState } from 'react';
import { BLOCKED_HEADER, QUESTION_HEADER, type ChatItem, type PermissionChoice } from '../../shared/chat.ts';
import { imageCountText, questionLine, outputPreview, permissionLine, toolGroupNames, toolGroupSummary, toolStatusText, type ToolCallItem } from './chatView.ts';
import { MarkdownView } from './MarkdownView.tsx';

type Item<Kind extends ChatItem['kind']> = Extract<ChatItem, { kind: Kind }>;

export interface ChatCardActions {
  permission(itemId: string, choice: PermissionChoice): void;
  answer(itemId: string, answers: string[]): void;
  showFull(title: string, text: string): void;
}

export function ChatCard({ item, actions, readOnly }: { item: ChatItem; actions: ChatCardActions; readOnly: boolean }) {
  switch (item.kind) {
    case 'message':
      return <MessageBlock item={item} />;
    case 'tool_call':
      return <ToolCallCard item={item} actions={actions} />;
    case 'permission':
      return <PermissionCard item={item} actions={actions} readOnly={readOnly} />;
    case 'question':
      return <QuestionCard item={item} actions={actions} readOnly={readOnly} />;
    case 'blocked':
      return <BlockedCard item={item} />;
    case 'notice':
      return <p className="chat-notice">{item.text}</p>;
  }
}

function MessageBlock({ item }: { item: Item<'message'> }) {
  return (
    <article className={`chat-message author-${item.author === 'You' ? 'owner' : 'claude'}`}>
      <div className="chat-author">{item.author}</div>
      {item.author === 'You' ? <p className="chat-owner-text">{item.text}</p> : <MarkdownView source={item.text} />}
      {item.imageCount !== undefined && <p className="chat-image-count">{imageCountText(item.imageCount)}</p>}
    </article>
  );
}

export function ToolGroupCard({ calls, open, onToggle, actions }: { calls: ToolCallItem[]; open: boolean; onToggle: () => void; actions: ChatCardActions }) {
  return (
    <section className="tool-group" aria-label={toolGroupSummary(calls)}>
      <button type="button" className="tool-row tool-group-row" aria-expanded={open} onClick={onToggle}>
        <span className="tool-name">{toolGroupSummary(calls)}</span>
        <span className="tool-summary mono">{toolGroupNames(calls)}</span>
        <span className="tool-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="tool-group-calls">
          {calls.map((call) => (
            <ToolCallCard key={call.id} item={call} actions={actions} />
          ))}
        </div>
      )}
    </section>
  );
}

function ToolCallCard({ item, actions }: { item: Item<'tool_call'>; actions: ChatCardActions }) {
  const [open, setOpen] = useState(false);
  const preview = item.output === null ? null : outputPreview(item.output);
  return (
    <section className={`tool-card status-${item.status}`} aria-label={`tool ${item.tool}`}>
      <button type="button" className="tool-row" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        <span className="tool-name">tool · {item.tool}</span>
        <span className="tool-summary mono">{item.summary}</span>
        <span className="tool-status">{toolStatusText(item)}</span>
        <span className="tool-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
      </button>
      {open && (
        <div className="tool-body">
          <div className="tool-label">Input</div>
          <pre className="tool-pre">{item.input}</pre>
          {preview && (
            <>
              <div className="tool-label">Output</div>
              <pre className="tool-pre">{preview.text}</pre>
              {preview.hiddenLines > 0 && (
                <button type="button" className="btn-ui" onClick={() => actions.showFull(`tool · ${item.tool} output`, item.output ?? '')}>
                  Show full output
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

const PERMISSION_BUTTONS: Array<[PermissionChoice, string]> = [
  ['allow_once', 'Allow once'],
  ['allow_session', 'Allow for this session'],
  ['deny', 'Deny'],
];

function PermissionCard({ item, actions, readOnly }: { item: Item<'permission'>; actions: ChatCardActions; readOnly: boolean }) {
  if (item.resolution !== null) {
    return (
      <p className="card-resolved">
        {permissionLine(item.resolution)} · {item.tool} {item.target}
      </p>
    );
  }
  return (
    <section className="permission-card" aria-label="permission request">
      <header className="permission-header">
        <span className="permission-glyph" aria-hidden="true">
          🔓
        </span>
        PERMISSION REQUEST
      </header>
      <p className="permission-target mono">
        {item.tool} {item.target}
      </p>
      {item.detail && <p className="permission-detail">{item.detail}</p>}
      <pre className="permission-input">{item.input}</pre>
      <div className="permission-actions">
        {PERMISSION_BUTTONS.filter(([choice]) => choice !== 'allow_session' || item.allowSession).map(([choice, label]) => (
          <button key={choice} type="button" className="btn-ui equal" disabled={readOnly} onClick={() => actions.permission(item.id, choice)}>
            {label}
          </button>
        ))}
      </div>
    </section>
  );
}

function QuestionCard({ item, actions, readOnly }: { item: Item<'question'>; actions: ChatCardActions; readOnly: boolean }) {
  const [drafts, setDrafts] = useState<string[]>(() => item.questions.map(() => ''));
  if (item.resolution !== null) return <p className="card-resolved">{questionLine(item.resolution)}</p>;
  const single = item.questions.length === 1;
  const ready = drafts.every((draft) => draft.trim() !== '');
  const setDraft = (index: number, value: string) => setDrafts((current) => current.map((draft, position) => (position === index ? value : draft)));
  const choose = (index: number, label: string) => (single ? actions.answer(item.id, [label]) : setDraft(index, label));

  return (
    <section className="question-card" aria-label={QUESTION_HEADER}>
      <header className="question-header">{QUESTION_HEADER}</header>
      {item.questions.map((question, index) => (
        <div key={index} className="question-block">
          {question.header && <div className="question-topic">{question.header}</div>}
          <p className="question-text">{question.question}</p>
          <div className="answer-chips">
            {question.options.map((label) => (
              <button key={label} type="button" className="answer-chip" disabled={readOnly} onClick={() => choose(index, label)}>
                Answer: &quot;{label}&quot;
              </button>
            ))}
          </div>
          <input
            className="answer-input"
            aria-label={`Your answer to: ${question.question}`}
            placeholder="Or type an answer"
            value={drafts[index] ?? ''}
            disabled={readOnly}
            onChange={(event) => setDraft(index, event.target.value)}
          />
        </div>
      ))}
      <button type="button" className="btn-ui equal" disabled={readOnly || !ready} onClick={() => actions.answer(item.id, drafts.map((draft) => draft.trim()))}>
        Send answer
      </button>
    </section>
  );
}

function BlockedCard({ item }: { item: Item<'blocked'> }) {
  return (
    <section className="blocked-card" aria-label={BLOCKED_HEADER}>
      <header className="blocked-header">
        <span className="blocked-glyph" aria-hidden="true">
          🛡
        </span>
        {BLOCKED_HEADER}
      </header>
      <p className="blocked-rule">
        {item.hook} · {item.ruleId}
      </p>
      {item.command && <pre className="blocked-command">{item.command}</pre>}
    </section>
  );
}
