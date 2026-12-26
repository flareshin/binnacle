import { useEffect, useId, useRef } from 'react';
import { BLOCKED_HEADER, QUESTION_HEADER, awaitsOwnerChoice, DELIVERY_TEXTS, QUEUED_CHOICE_LABELS, QUEUED_CHOICES, type ChatItem, type PermissionChoice, type QueuedChoice } from '../../shared/chat.ts';
import { isOnlyInFullOutput } from './chatSearch.ts';
import { answerLengthProblem, answerText, DENY_ONLY_TEXT, imageCountText, MATCH_IN_FULL_OUTPUT_TEXT, messageAuthorText, questionLine, outputPreview, permissionLine, PICK_SEVERAL_TEXT, SESSION_ALLOW_SCOPE_TEXT, toolGroupNames, toolGroupSummary, toolStatusText, type AnswerDrafts, type AnswerPicks, type ToolCallItem } from './chatView.ts';
import type { FileEdit } from '../../shared/fileEdit.ts';
import { plainShownText, type ShownText } from '../../shared/shownText.ts';
import { editHoldsUnseen, fileEditPreview, fileEditText, hiddenRowsText, SHOW_RAW_INPUT_TEXT, UNSEEN_CHARS_NOTE, type FileEditRowKind } from './fileEditView.ts';
import { ReviewLinks } from './ChangeLinks.tsx';
import { MarkdownView } from './MarkdownView.tsx';

type Item<Kind extends ChatItem['kind']> = Extract<ChatItem, { kind: Kind }>;

export interface ChatCardActions {
  permission(itemId: string, choice: PermissionChoice): void;
  answer(itemId: string, answers: string[]): void;
  queued(itemId: string, choice: QueuedChoice): void;
  showFull(title: string, text: string): void;
}

export interface FindHit {
  query: string;
  callIds: ReadonlySet<string>;
}

export interface ChatCardView {
  reviewPrompts?: ReadonlyMap<string, string>;
  answersHeld: boolean;
  openCalls: ReadonlySet<string>;
  toggleCall(callId: string): void;
  findHit: FindHit | null;
  answerDrafts: AnswerDrafts;
  setAnswerDraft(itemId: string, index: number, value: string): void;
  answerPicks: AnswerPicks;
  toggleAnswerPick(itemId: string, index: number, label: string): void;
}

export function ChatCard({ item, actions, view, readOnly }: { item: ChatItem; actions: ChatCardActions; view: ChatCardView; readOnly: boolean }) {
  switch (item.kind) {
    case 'message':
      return <MessageBlock reviewPrompt={view.reviewPrompts?.get(item.id)} item={item} actions={actions} readOnly={readOnly} />;
    case 'tool_call':
      return <ToolCallCard item={item} actions={actions} view={view} />;
    case 'permission':
      return <PermissionCard item={item} actions={actions} view={view} readOnly={readOnly} />;
    case 'question':
      return <QuestionCard item={item} actions={actions} view={view} readOnly={readOnly} />;
    case 'blocked':
      return <BlockedCard item={item} />;
    case 'notice':
      return <p className="chat-notice">{item.text}</p>;
  }
}

function MessageBlock({ item, actions, readOnly, reviewPrompt }: { reviewPrompt?: string; item: Item<'message'>; actions: ChatCardActions; readOnly: boolean }) {
  const delivery = item.delivery === 'withdrawn' ? undefined : item.delivery;
  const textId = `chat-message-${item.id}`;
  return (
    <article className={`chat-message author-${item.author === 'You' ? 'owner' : 'claude'}${delivery === undefined ? '' : ' queued'}`}>
      <div className="chat-author">{messageAuthorText(item)}</div>
      {item.author === 'You' ? (
        <p className="chat-owner-text" id={textId}>
          {item.text}
        </p>
      ) : (
        <>
          <MarkdownView source={item.text} />
          <ReviewLinks text={item.text} reviewPrompt={reviewPrompt} />
        </>
      )}
      {item.imageCount !== undefined && <p className="chat-image-count">{imageCountText(item.imageCount)}</p>}
      {delivery !== undefined && (
        <p className="chat-queued">
          <span>{DELIVERY_TEXTS[delivery]}</span>
          {!readOnly &&
            awaitsOwnerChoice(delivery) &&
            QUEUED_CHOICES.map((choice) => (
              <button key={choice} type="button" className="link-btn" aria-describedby={textId} onClick={() => actions.queued(item.id, choice)}>
                {QUEUED_CHOICE_LABELS[choice]}
              </button>
            ))}
        </p>
      )}
    </article>
  );
}

export function ToolGroupCard({ calls, open, onToggle, actions, view }: { calls: ToolCallItem[]; open: boolean; onToggle: () => void; actions: ChatCardActions; view: ChatCardView }) {
  return (
    <section className="tool-group" aria-label={toolGroupSummary(calls)}>
      <button type="button" className="tool-row tool-group-row" aria-expanded={open} onClick={onToggle}>
        <span className="tool-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span className="tool-name">{toolGroupSummary(calls)}</span>
        <span className="tool-summary mono">{toolGroupNames(calls)}</span>
      </button>
      {open && (
        <div className="tool-group-calls">
          {calls.map((call) => (
            <ToolCallCard key={call.id} item={call} actions={actions} view={view} />
          ))}
        </div>
      )}
    </section>
  );
}

function ToolCallCard({ item, actions, view }: { item: Item<'tool_call'>; actions: ChatCardActions; view: ChatCardView }) {
  const open = view.openCalls.has(item.id);
  const hitQuery = view.findHit?.callIds.has(item.id) ? view.findHit.query : null;
  const revealed = open && hitQuery !== null;
  const cardRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (revealed) cardRef.current?.scrollIntoView({ block: 'nearest' });
  }, [revealed]);
  const preview = item.output === null ? null : outputPreview(item.output);
  return (
    <section ref={cardRef} className={`tool-card status-${item.status}${hitQuery === null ? '' : ' tool-card-hit'}`} aria-label={`tool ${item.tool}`}>
      <button type="button" className="tool-row" aria-expanded={open} onClick={() => view.toggleCall(item.id)}>
        <span className="tool-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span className="tool-name">{item.tool}</span>
        <span className="tool-summary mono">{item.edit ? <Shown text={item.edit.path} /> : item.summary}</span>
        <span className="tool-status">{toolStatusText(item)}</span>
      </button>
      {open && (
        <div className="tool-body">
          <div className="tool-label">Input</div>
          {item.edit ? (
            <>
              <FileEditView edit={item.edit} tool={item.tool} actions={actions} />
              <RawInput input={item.input} preClassName="tool-pre" open={hitQuery !== null} />
            </>
          ) : (
            <pre className="tool-pre">{item.input}</pre>
          )}
          {preview && (
            <>
              <div className="tool-label">Output</div>
              <pre className="tool-pre">{preview.text}</pre>
              {hitQuery !== null && isOnlyInFullOutput(item, hitQuery) && <p className="tool-find-note">{MATCH_IN_FULL_OUTPUT_TEXT}</p>}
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

function permissionButtons({ allowSession, denyOnly }: Item<'permission'>): Array<[PermissionChoice, string]> {
  if (denyOnly) return PERMISSION_BUTTONS.filter(([choice]) => choice === 'deny');
  return PERMISSION_BUTTONS.filter(([choice]) => choice !== 'allow_session' || allowSession);
}

function PermissionCard({ item, actions, view, readOnly }: { item: Item<'permission'>; actions: ChatCardActions; view: ChatCardView; readOnly: boolean }) {
  if (item.resolution !== null) {
    return (
      <p className="card-resolved">
        {permissionLine(item.resolution)} · {item.tool} {item.edit ? <Shown text={item.edit.path} /> : item.target}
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
        {item.tool} {item.edit ? <Shown text={item.edit.path} /> : item.target}
      </p>
      {item.detail && <p className="permission-detail">{item.detail}</p>}
      {item.edit ? (
        <>
          <FileEditView edit={item.edit} tool={item.tool} actions={actions} showPath={false} />
          <RawInput input={item.input} preClassName="permission-input" open={false} />
        </>
      ) : (
        <pre className="permission-input">{item.input}</pre>
      )}
      <div className="permission-actions">
        {permissionButtons(item).map(([choice, label]) => (
          <button key={choice} type="button" className="btn-ui equal" disabled={readOnly || view.answersHeld} onClick={() => actions.permission(item.id, choice)}>
            {label}
          </button>
        ))}
      </div>
      {item.denyOnly && <p className="permission-note">{DENY_ONLY_TEXT}</p>}
      {item.allowSession && <p className="permission-note">{SESSION_ALLOW_SCOPE_TEXT}</p>}
    </section>
  );
}

const FILE_EDIT_ROW_CLASS: Record<FileEditRowKind, string> = { context: 'line-context', removed: 'line-deleted', added: 'line-added', heading: 'line-hunk' };

function FileEditView({ edit, tool, actions, showPath = true }: { edit: FileEdit; tool: string; actions: ChatCardActions; showPath?: boolean }) {
  const preview = fileEditPreview(edit);
  const path = plainShownText(edit.path);
  return (
    <div className="chat-edit">
      {showPath && (
        <p className="chat-edit-path mono">
          <Shown text={edit.path} />
        </p>
      )}
      {editHoldsUnseen(edit) && <p className="chat-edit-note">{UNSEEN_CHARS_NOTE}</p>}
      {edit.notes.map((note, index) => (
        <p key={index} className="chat-edit-note">
          <Shown text={note} />
        </p>
      ))}
      <div className="diff-lines" role="region" aria-label={`Change to ${path}`} tabIndex={0}>
        {preview.rows.map((row, index) => (
          <div key={index} className={`chat-edit-line ${FILE_EDIT_ROW_CLASS[row.kind]}`}>
            <Shown text={row.text} />
          </div>
        ))}
      </div>
      {preview.hiddenRows > 0 && (
        <p className="chat-edit-note">
          {hiddenRowsText(preview.hiddenRows)}{' '}
          <button type="button" className="btn-ui" onClick={() => actions.showFull(`${tool} · ${path}`, fileEditText(edit))}>
            Show all
          </button>
        </p>
      )}
    </div>
  );
}

function Shown({ text }: { text: ShownText }) {
  return text.map((part, index) =>
    part.kind === 'text' ? (
      part.text
    ) : (
      <span key={index} className="unseen-char" role="img" aria-label={`invisible or direction-changing character ${part.codePoint}`}>
        {part.codePoint}
      </span>
    ),
  );
}

function RawInput({ input, preClassName, open }: { input: string; preClassName: string; open: boolean }) {
  return (
    <details className="chat-raw-input" open={open}>
      <summary>{SHOW_RAW_INPUT_TEXT}</summary>
      <pre className={preClassName}>{input}</pre>
    </details>
  );
}

function QuestionCard({ item, actions, view, readOnly }: { item: Item<'question'>; actions: ChatCardActions; view: ChatCardView; readOnly: boolean }) {
  const cardId = useId();
  if (item.resolution !== null) return <p className="card-resolved">{questionLine(item.resolution)}</p>;
  const drafts = view.answerDrafts.get(item.id) ?? [];
  const picks = view.answerPicks.get(item.id) ?? [];
  const answers = item.questions.map((question, index) => answerText(question, picks[index] ?? [], drafts[index] ?? ''));
  const ready = answers.every((answer) => answer !== '' && answerLengthProblem(answer) === null);
  const setDraft = (index: number, value: string) => view.setAnswerDraft(item.id, index, value);
  const choose = (index: number, label: string) => {
    if (item.questions[index]?.multiSelect) view.toggleAnswerPick(item.id, index, label);
    else if (item.questions.length === 1) actions.answer(item.id, [label]);
    else setDraft(index, label);
  };
  const isSingle = item.questions.length === 1;
  const sendButton = (
    <button type="button" className="btn-ui equal" disabled={readOnly || view.answersHeld || !ready} onClick={() => actions.answer(item.id, answers)}>
      Send answer
    </button>
  );

  return (
    <section className="question-card" aria-label={QUESTION_HEADER}>
      <header className="question-header">{QUESTION_HEADER}</header>
      {item.questions.map((question, index) => {
        const lengthProblem = answerLengthProblem(answers[index] ?? '');
        const problemId = `${cardId}-problem-${index}`;
        const answerField = (
          <input
            className="answer-input"
            aria-label={`Your answer to: ${question.question}`}
            aria-invalid={lengthProblem === null ? undefined : true}
            aria-describedby={lengthProblem === null ? undefined : problemId}
            placeholder={question.multiSelect ? 'Or add an answer of your own' : 'Or type an answer'}
            value={drafts[index] ?? ''}
            disabled={readOnly}
            onChange={(event) => setDraft(index, event.target.value)}
          />
        );
        return (
          <div key={index} className="question-block">
            {question.header && <div className="question-topic">{question.header}</div>}
            <p className="question-text">{question.question}</p>
            {question.multiSelect && <p className="question-note">{PICK_SEVERAL_TEXT}</p>}
            <div className="answer-chips">
              {question.options.map((label, position) => {
                const description = question.descriptions?.[position] ?? '';
                const descriptionId = `${cardId}-option-${index}-${position}`;
                const chip = (
                  <button
                    key={label}
                    type="button"
                    className="answer-chip"
                    aria-pressed={question.multiSelect && (picks[index] ?? []).includes(label)}
                    aria-describedby={description === '' ? undefined : descriptionId}
                    disabled={readOnly || view.answersHeld}
                    onClick={() => choose(index, label)}
                  >
                    Answer: &quot;{label}&quot;
                  </button>
                );
                if (description === '') return chip;
                return (
                  <div key={label} className="answer-option">
                    {chip}
                    <span className="answer-description" id={descriptionId}>
                      {description}
                    </span>
                  </div>
                );
              })}
            </div>
            {isSingle ? (
              <div className="answer-row">
                {answerField}
                {sendButton}
              </div>
            ) : (
              answerField
            )}
            {lengthProblem !== null && (
              <p className="inline-error" id={problemId}>
                {lengthProblem}
              </p>
            )}
          </div>
        );
      })}
      {!isSingle && sendButton}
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
