import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent } from 'react';
import { MAX_ARTIFACT_FILTER_CHARS, type ArtifactContent, type ArtifactList, type ArtifactMeta, type ArtifactTextFormat } from '../../shared/artifacts.ts';
import type { BinnacleApi } from '../../shared/ipc.ts';
import { FOLDER_GONE_TEXT } from '../../shared/worktreeFolder.ts';
import { useMarkdownDrawing } from '../chat/markdownDrawing.ts';
import { MarkdownTree } from '../chat/MarkdownView.tsx';
import {
  ARTIFACT_FILTER_DELAY_MS,
  ARTIFACTS_POLL_MS,
  artifactMetaText,
  CUT_TEXT,
  ARTIFACTS_LISTED_TEXT,
  folderAndStem,
  LatestRequest,
  listFilterFor,
  matchingFilesText,
  modifiedTip,
  moreArtifactsText,
  nameParts,
  NO_ARTIFACTS_TEXT,
  NO_LONGER_LISTED,
  noMatchingArtifactsText,
  PLAIN_MARKDOWN_TEXT,
  READING_TEXT,
  UNVERIFIED_FILE_NOTE,
  UNVERIFIED_FILE_TEXT,
  type RequestTicket,
} from '../state/artifactsView.ts';
import { useArtifactRendering, type ArtifactRenderingView } from '../state/artifactRendering.ts';
import { leftWithFocus } from '../state/focusLoss.ts';
import { moveRovingFocus } from '../state/rovingFocus.ts';
import { LargerPictureDialog, RenderedArtifact } from './ArtifactPicture.tsx';
import { tip } from './Tooltip.tsx';
import { PanelTitle } from './PanelTitle.tsx';

interface ArtifactsPanelProps {
  api: BinnacleApi;
  worktreeId: string | null;
  worktreeName: string | null;
  folderGone: boolean;
  openName: string | null;
  onOpenName: (name: string | null) => void;
  filter: string;
  onFilter: (text: string) => void;
  onClose?: () => void;
}

export function ArtifactsPanel({ api, worktreeId, worktreeName, folderGone, openName, onOpenName, filter, onFilter, onClose }: ArtifactsPanelProps) {
  const [list, setList] = useState<ArtifactList | null>(null);
  const [content, setContent] = useState<ArtifactContent | null>(null);
  const [focusName, setFocusName] = useState<string | null>(null);
  const [focusBack, setFocusBack] = useState(false);
  const requestedFilter = useRef(filter);
  const filterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const requests = useRef(new LatestRequest());
  const selectedWorktree = useRef(worktreeId);
  const openNameRef = useRef(openName);
  const rendering = useArtifactRendering(api.artifactsRender);
  useLayoutEffect(() => {
    selectedWorktree.current = worktreeId;
    openNameRef.current = openName;
    requestedFilter.current = filter;
  }, [worktreeId, openName, filter]);

  const readListed = useCallback(
    async (listed: ArtifactList, name: string, ticket: RequestTicket, redraw: boolean) => {
      if (listed.kind === 'failed') {
        setContent(null);
        rendering.clear();
        return;
      }
      const item = listed.items.find((candidate) => candidate.name === name);
      if (item === undefined) {
        setContent({ kind: 'refused', reason: NO_LONGER_LISTED });
        rendering.clear();
        return;
      }
      setContent(null);
      const read = await api.artifactsRead(ticket.worktreeId, item.id);
      const stillWanted = () => requests.current.accepts(ticket, selectedWorktree.current);
      if (!stillWanted()) return;
      setContent(read);
      if (read.kind === 'text') await rendering.show({ worktreeId: ticket.worktreeId, item, stamp: read.stamp }, stillWanted, redraw);
    },
    [api, rendering.clear, rendering.show],
  );

  const refresh = useCallback(
    async (reopen: string | null, redraw = false) => {
      if (worktreeId === null) return;
      const ticket = requests.current.start(worktreeId);
      const listed = await api.artifactsList(worktreeId, listFilterFor(reopen, requestedFilter.current));
      if (!requests.current.accepts(ticket, selectedWorktree.current)) return;
      setList(listed);
      if (reopen !== null) await readListed(listed, reopen, ticket, redraw);
    },
    [api, worktreeId, readListed],
  );

  useEffect(() => {
    clearTimeout(filterTimer.current);
    setList(null);
    setContent(null);
    void refresh(openNameRef.current);
  }, [refresh]);

  useEffect(() => {
    if (worktreeId === null || openName !== null) return;
    const timer = setInterval(() => void refresh(null), ARTIFACTS_POLL_MS);
    return () => clearInterval(timer);
  }, [worktreeId, openName, refresh]);

  useEffect(() => () => clearTimeout(filterTimer.current), []);

  const changeFilter = (text: string) => {
    onFilter(text);
    requestedFilter.current = text;
    clearTimeout(filterTimer.current);
    filterTimer.current = setTimeout(() => void refresh(null), ARTIFACT_FILTER_DELAY_MS);
  };

  const open = (name: string) => {
    if (worktreeId === null || list === null) return;
    onOpenName(name);
    setFocusBack(true);
    rendering.clear();
    void readListed(list, name, requests.current.start(worktreeId), false);
  };

  const back = () => {
    setFocusName(openName);
    onOpenName(null);
    setList(null);
    setContent(null);
    rendering.clear();
    void refresh(null);
  };

  return (
    <ArtifactsView
      worktreeId={worktreeId}
      worktreeName={worktreeName}
      folderGone={folderGone}
      list={list}
      filter={filter}
      onFilter={changeFilter}
      openName={openName}
      content={content}
      now={new Date()}
      focusName={focusName}
      focusBack={focusBack}
      onOpen={open}
      onBack={back}
      onRefresh={() => void refresh(openName, true)}
      onFocused={() => setFocusName(null)}
      onBackFocused={() => setFocusBack(false)}
      onClose={onClose}
      rendering={rendering}
    />
  );
}

interface ArtifactsViewProps {
  worktreeId: string | null;
  worktreeName: string | null;
  folderGone?: boolean;
  list: ArtifactList | null;
  filter: string;
  onFilter: (text: string) => void;
  openName: string | null;
  content: ArtifactContent | null;
  now: Date;
  focusName: string | null;
  focusBack: boolean;
  onOpen: (name: string) => void;
  onBack: () => void;
  onRefresh: () => void;
  onFocused: () => void;
  onBackFocused: () => void;
  onClose?: () => void;
  rendering?: ArtifactRenderingView;
}

export function ArtifactsView(props: ArtifactsViewProps) {
  const { worktreeId, worktreeName, list, openName, onClose } = props;
  const listed = list?.kind === 'read' ? list.items : [];
  return (
    <>
      <PanelTitle heading={worktreeName ? `ARTIFACTS · ${worktreeName}` : 'ARTIFACTS'} onClose={onClose} />
      {worktreeId === null ? (
        <div className="placeholder-note">Select a worktree</div>
      ) : props.folderGone ? (
        <div className="placeholder-note">{FOLDER_GONE_TEXT}</div>
      ) : openName === null ? (
        <ArtifactListView list={list} filter={props.filter} onFilter={props.onFilter} now={props.now} focusName={props.focusName} onOpen={props.onOpen} onRefresh={props.onRefresh} onFocused={props.onFocused} />
      ) : (
        <ArtifactDetail
          name={openName}
          item={listed.find((item) => item.name === openName) ?? null}
          listError={list?.kind === 'failed' ? list.error : null}
          content={props.content}
          now={props.now}
          focusBack={props.focusBack}
          onBack={props.onBack}
          onRefresh={props.onRefresh}
          onBackFocused={props.onBackFocused}
          rendering={props.rendering ?? null}
        />
      )}
    </>
  );
}

interface ArtifactListViewProps {
  list: ArtifactList | null;
  filter: string;
  onFilter: (text: string) => void;
  now: Date;
  focusName: string | null;
  onOpen: (name: string) => void;
  onRefresh: () => void;
  onFocused: () => void;
}

function ArtifactListView({ list, filter, onFilter, now, focusName, onOpen, onRefresh, onFocused }: ArtifactListViewProps) {
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const refreshButton = useRef<HTMLButtonElement>(null);
  const [stopName, setStopName] = useState<string | null>(null);
  const items = list?.kind === 'read' ? list.items : [];
  const tabStop = items.some((item) => item.name === stopName) ? stopName : (items[0]?.name ?? null);

  const heldRow = useRef<string | null>(null);

  const focusRowOrRefresh = useCallback((wantedName: string | null) => {
    const rowName = wantedName !== null && rows.current.has(wantedName) ? wantedName : (rows.current.keys().next().value ?? null);
    if (rowName === null) refreshButton.current?.focus();
    else {
      rows.current.get(rowName)?.focus();
      setStopName(rowName);
    }
  }, []);

  useEffect(() => {
    if (focusName === null) return;
    if (list === null) return;
    focusRowOrRefresh(focusName);
    onFocused();
  }, [focusName, list, onFocused, focusRowOrRefresh]);

  useEffect(() => {
    if (list?.kind !== 'read') return;
    const listed = list.items.map((item) => item.name);
    if (!leftWithFocus(listed, heldRow.current, document.activeElement === document.body)) return;
    heldRow.current = null;
    focusRowOrRefresh(null);
  }, [list, focusRowOrRefresh]);

  return (
    <>
      <div className="artifact-toolbar">
        <input
          type="search"
          className="artifact-filter"
          aria-label="Filter result files by path"
          placeholder="Filter by path"
          value={filter}
          maxLength={MAX_ARTIFACT_FILTER_CHARS}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => onFilter(event.target.value)}
        />
        <button type="button" className="btn-ui" ref={refreshButton} onClick={onRefresh}>
          Refresh
        </button>
      </div>
      {list?.kind === 'read' && list.filter !== '' && items.length > 0 && (
        <div className="gp-detail artifact-count" role="status">
          {matchingFilesText(items.length, list.more)}
        </div>
      )}
      {list === null && <div className="placeholder-note">{READING_TEXT}</div>}
      {list?.kind === 'failed' && <ListFailure error={list.error} />}
      {list?.kind === 'read' && items.length === 0 && (list.filter === '' ? <NoArtifacts /> : <div className="placeholder-note">{noMatchingArtifactsText(list.filter)}</div>)}
      {items.length > 0 && (
        <ul
          className="artifact-list"
          aria-label="Result files"
          onKeyDown={(event) => {
            const index = moveRovingFocus(event, '.artifact-row', 'vertical');
            const item = index === null ? undefined : items[index];
            if (item) setStopName(item.name);
          }}
        >
          {items.map((item) => (
            <li key={item.name}>
              <ArtifactRow
                item={item}
                now={now}
                isTabStop={item.name === tabStop}
                rowRef={(element) => {
                  if (element) rows.current.set(item.name, element);
                  else rows.current.delete(item.name);
                }}
                onOpen={() => onOpen(item.name)}
                onFocus={() => {
                  heldRow.current = item.name;
                  setStopName(item.name);
                }}
                onBlur={(event) => {
                  if (event.currentTarget.isConnected) heldRow.current = null;
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {list?.kind === 'read' && list.more && <div className="gp-detail artifact-more">{moreArtifactsText(items.length, list.filter)}</div>}
      {items.length > 0 && <div className="artifact-rule">{ARTIFACTS_LISTED_TEXT}</div>}
    </>
  );
}

function NoArtifacts() {
  return (
    <div className="artifact-empty">
      <div className="gp-plain">{NO_ARTIFACTS_TEXT}</div>
      <div className="gp-detail">{ARTIFACTS_LISTED_TEXT}</div>
    </div>
  );
}

interface ArtifactRowProps {
  item: ArtifactMeta;
  now: Date;
  isTabStop: boolean;
  rowRef: (element: HTMLButtonElement | null) => void;
  onOpen: () => void;
  onFocus: () => void;
  onBlur: (event: FocusEvent<HTMLButtonElement>) => void;
}

function ArtifactRow({ item, now, isTabStop, rowRef, onOpen, onFocus, onBlur }: ArtifactRowProps) {
  const { head, tail } = nameParts(item.name);
  const { folder, stem } = folderAndStem(head);
  const modified = modifiedTip(item.modifiedAt);
  return (
    <button
      type="button"
      className="artifact-row"
      tabIndex={isTabStop ? 0 : -1}
      ref={rowRef}
      onClick={onOpen}
      onFocus={onFocus}
      onBlur={onBlur}
      {...tip(`${item.name}\n${modified}`)}
      aria-description={modified}
    >
      <span className="artifact-name">
        {folder !== '' && <span className="artifact-folder">{folder}</span>}
        <span className="artifact-name-head">{stem}</span>
        <span className="artifact-name-tail">{tail}</span>
      </span>
      <span className="artifact-meta">{artifactMetaText(item.type, item.bytes, item.modifiedAt, now)}</span>
    </button>
  );
}

interface ArtifactDetailProps {
  name: string;
  item: ArtifactMeta | null;
  listError: string | null;
  content: ArtifactContent | null;
  now: Date;
  focusBack: boolean;
  onBack: () => void;
  onRefresh: () => void;
  onBackFocused: () => void;
  rendering: ArtifactRenderingView | null;
}

function ArtifactDetail({ name, item, listError, content, now, focusBack, onBack, onRefresh, onBackFocused, rendering }: ArtifactDetailProps) {
  const backButton = useRef<HTMLButtonElement>(null);
  const { folder, stem } = folderAndStem(name);
  useEffect(() => {
    if (!focusBack) return;
    backButton.current?.focus();
    onBackFocused();
  }, [focusBack, onBackFocused]);
  const goBackOnEscape = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onBack();
  };
  return (
    <div className="artifact-detail" ref={rendering?.detailRef} onKeyDown={goBackOnEscape}>
      <div className="artifact-toolbar">
        <button type="button" className="btn-ui artifact-back" ref={backButton} onClick={onBack}>
          Back
        </button>
        <button type="button" className="btn-ui" onClick={onRefresh}>
          Refresh
        </button>
      </div>
      <div className="artifact-detail-name">
        {folder !== '' && <span className="artifact-detail-folder">{folder}</span>}
        {stem}
      </div>
      {item !== null && <div className="artifact-meta">{artifactMetaText(item.type, item.bytes, item.modifiedAt, now)}</div>}
      <div className="gp-unverified">{UNVERIFIED_FILE_TEXT}</div>
      <div className="artifact-meta">{UNVERIFIED_FILE_NOTE}</div>
      {listError === null ? <ArtifactBody name={name} content={content} rendering={rendering} /> : <ListFailure error={listError} />}
      {rendering?.larger && <LargerPictureDialog name={name} rendered={rendering.larger} onClose={rendering.onCloseLarger} />}
    </div>
  );
}

function ListFailure({ error }: { error: string }) {
  return (
    <div className="inline-error artifact-error" role="alert">
      Files could not be listed: {error}
    </div>
  );
}

function ArtifactBody({ name, content, rendering }: { name: string; content: ArtifactContent | null; rendering: ArtifactRenderingView | null }) {
  if (content === null) return <div className="placeholder-note">{READING_TEXT}</div>;
  if (content.kind === 'refused' || content.kind === 'failed') {
    return (
      <div className="inline-error artifact-error" role="alert">
        {content.kind === 'refused' ? `Not shown: ${content.reason}` : `Could not be read: ${content.error}`}
      </div>
    );
  }
  if (content.kind === 'image') {
    return (
      <div className="artifact-content artifact-image-frame" {...contentRegion(name)}>
        <img className="artifact-image" src={content.dataUrl} alt={name} />
      </div>
    );
  }
  if (content.format === 'source' && rendering?.rendered) {
    return <RenderedArtifact name={name} text={content.text} cut={content.cut} rendered={rendering.rendered} view={rendering.view} onView={rendering.onView} onLarger={rendering.onLarger} />;
  }
  return <ArtifactText name={name} format={content.format} text={content.text} cut={content.cut} read={content} />;
}

function ArtifactText({ name, format, text, cut, read }: { name: string; format: ArtifactTextFormat; text: string; cut: boolean; read: ArtifactContent }) {
  return (
    <>
      {format === 'markdown' ? <ArtifactMarkdown name={name} text={text} read={read} /> : <ArtifactPlainText name={name} text={text} />}
      {cut && <div className="gp-detail">{CUT_TEXT}</div>}
    </>
  );
}

function ArtifactMarkdown({ name, text, read }: { name: string; text: string; read: ArtifactContent }) {
  const drawing = useMarkdownDrawing(text, 'artifact', read);
  if (drawing.status === 'drawn') {
    return (
      <div className="artifact-content artifact-md" {...contentRegion(name)}>
        <MarkdownTree tree={drawing.tree} />
      </div>
    );
  }
  return (
    <>
      <ArtifactPlainText name={name} text={text} />
      {drawing.status === 'plain' && <div className="gp-detail">{PLAIN_MARKDOWN_TEXT}</div>}
    </>
  );
}

function ArtifactPlainText({ name, text }: { name: string; text: string }) {
  return (
    <pre className="artifact-content artifact-pre" {...contentRegion(name)}>
      {text}
    </pre>
  );
}

function contentRegion(name: string) {
  return { role: 'region', 'aria-label': `Content of ${name}`, tabIndex: 0 } as const;
}
