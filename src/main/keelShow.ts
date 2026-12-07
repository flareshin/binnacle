import { isChainId, type ChainReading, type ShowReading, type Verdict } from '../shared/gate.ts';
import { exitDetail, KEEL_ABORTED, KEEL_TIMED_OUT, parseJsonObject, unknownReading, type KeelRun } from './gateCheck.ts';

const REPO_KEY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const EVIDENCE_ID = /^[A-Za-z0-9._-]{1,128}$/;
const VERDICTS: readonly Verdict[] = ['PASS', 'NEEDS_FIXES'];

export interface ShowResult {
  reading: Exclude<ShowReading, { kind: 'not_read' }>;
  chains: ChainReading[];
  droppedChainIds: string[];
}

const NAMED_FAILURES: readonly string[] = [KEEL_ABORTED, KEEL_TIMED_OUT];

export function showFailureKind(run: KeelRun): string {
  if (run.failure !== undefined) return NAMED_FAILURES.includes(run.failure) ? run.failure : 'keel could not run';
  if (run.exitCode !== 0) return `exit ${String(run.exitCode)}`;
  return 'exit 0 with output binnacle could not read';
}

export function readKeelShow(run: KeelRun, rootRunId: string | null): ShowResult {
  const failed = (detail: string): ShowResult => ({ reading: unknownReading(detail), chains: [], droppedChainIds: [] });
  if (run.failure !== undefined) return failed(run.failure);
  if (run.exitCode !== 0) return failed(exitDetail(run));
  const parsed = parseJsonObject(run.stdout);
  if (parsed === null) return failed('show output is not a JSON object');
  const { repo, chains, tests } = parsed;
  if (typeof repo !== 'string' || !REPO_KEY.test(repo)) return failed('show repo has an unknown shape');
  if (!Array.isArray(tests) || !tests.every((id) => typeof id === 'string')) return failed('show tests has an unknown shape');
  if (!Array.isArray(chains)) return failed('show chains has an unknown shape');

  const readChains: ChainReading[] = [];
  const droppedChainIds: string[] = [];
  for (const item of chains) {
    const parsedChain = chainReading(item, repo);
    if (parsedChain.kind === 'unknown') return failed('a show chain has an unknown shape');
    if (parsedChain.kind === 'invalid_id') droppedChainIds.push(parsedChain.id);
    else readChains.push(parsedChain.chain);
  }
  const joined = rootRunId === null ? null : (readChains.find((chain) => chain.id === rootRunId) ?? null);
  return { reading: { kind: 'read', repo, chain: joined, testsRecorded: tests.length > 0 }, chains: readChains, droppedChainIds };
}

type ParsedChain = { kind: 'chain'; chain: ChainReading } | { kind: 'invalid_id'; id: string } | { kind: 'unknown' };

function chainReading(item: unknown, repo: string): ParsedChain {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return { kind: 'unknown' };
  const { root_run_id: id, head_evidence_id: headEvidenceId, verdict, approved } = item as Record<string, unknown>;
  if (typeof id !== 'string') return { kind: 'unknown' };
  if (typeof headEvidenceId !== 'string' || !EVIDENCE_ID.test(headEvidenceId)) return { kind: 'unknown' };
  if (!VERDICTS.includes(verdict as Verdict) || typeof approved !== 'boolean') return { kind: 'unknown' };
  if (!isChainId(id)) return { kind: 'invalid_id', id };
  return { kind: 'chain', chain: { id, repo, verdict: verdict as Verdict, headEvidenceId, approved } };
}
