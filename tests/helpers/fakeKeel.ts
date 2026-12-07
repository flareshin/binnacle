import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface FakeReply {
  stdout: string;
  stderr?: string;
  exit: number;
}

const SCRIPT = `#!/bin/sh
dir=$(dirname "$0")
printf '%s\\n' "$*" >> "$dir/calls.log"
env > "$dir/env.log"
case "$2" in
  check) name=check ;;
  show) if [ "$5" = "--root" ]; then name="show-$6"; else name=show; fi ;;
  *) echo "fake keel: unexpected $*" >&2; exit 64 ;;
esac
if [ ! -f "$dir/$name.exit" ]; then name=show; fi
if [ -f "$dir/$name.hold" ]; then echo $$ > "$dir/$name.pid"; exec sleep "$(cat "$dir/$name.hold")"; fi
cat "$dir/$name.out"
cat "$dir/$name.err" >&2
exit "$(cat "$dir/$name.exit")"
`;

export class FakeKeel {
  readonly dir: string;
  readonly path: string;

  constructor() {
    this.dir = mkdtempSync(path.join(os.tmpdir(), 'binnacle-fake-keel-'));
    this.path = path.join(this.dir, 'keel');
    writeFileSync(this.path, SCRIPT);
    chmodSync(this.path, 0o755);
  }

  replyToCheck(reply: FakeReply): this {
    return this.#reply('check', reply);
  }

  replyToShow(reply: FakeReply, rootRunId: string | null = null): this {
    return this.#reply(rootRunId === null ? 'show' : `show-${rootRunId}`, reply);
  }

  holdCheckOpen(seconds: number): this {
    writeFileSync(path.join(this.dir, 'check.hold'), String(seconds));
    return this;
  }

  heldPid(name: 'check' | 'show'): number | null {
    const file = path.join(this.dir, `${name}.pid`);
    return existsSync(file) ? Number(readFileSync(file, 'utf8').trim()) : null;
  }

  calls(): string[] {
    const file = path.join(this.dir, 'calls.log');
    return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  }

  envNames(): string[] {
    return readFileSync(path.join(this.dir, 'env.log'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => line.slice(0, line.indexOf('=')));
  }

  remove(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }

  #reply(name: string, reply: FakeReply): this {
    writeFileSync(path.join(this.dir, `${name}.out`), reply.stdout);
    writeFileSync(path.join(this.dir, `${name}.err`), reply.stderr ?? '');
    writeFileSync(path.join(this.dir, `${name}.exit`), String(reply.exit));
    return this;
  }
}

export function checkJson(fields: Record<string, unknown>): string {
  return `${JSON.stringify({ gated: true, head: 'a'.repeat(40), ok: true, reasons: [], repo: 'owner/web-app', risk: 'standard', root_run_id: null, ...fields })}\n`;
}

export function showJson(chains: Array<Record<string, unknown>>, fields: Record<string, unknown> = {}): string {
  return `${JSON.stringify({ chains, repo: 'owner/web-app', smoke: [], tests: ['tests-20261207T000000Z-00000001'], ...fields })}\n`;
}

export function chainJson(fields: Record<string, unknown>): Record<string, unknown> {
  return {
    acked: false,
    approved: false,
    auto_merge: true,
    head_evidence_id: 'review-20261207T103906Z-04bdb856',
    paths: 8,
    review_kind: 'lens-review',
    root_run_id: 'rv-20261207T101712Z-f58ac8',
    verdict: 'PASS',
    ...fields,
  };
}
