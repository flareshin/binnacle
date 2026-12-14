export type RegistryRow = Record<string, string>;
export type RegistryRows = Record<string, RegistryRow>;

export interface RegistryFieldChange {
  name: string;
  previous: string | null;
  current: string | null;
}

export interface RegistryRowChange {
  origin: string;
  seenAt: string;
  kind: 'changed' | 'added' | 'removed';
  fields: RegistryFieldChange[];
}

export const MAX_REGISTRY_ROWS = 512;
export const MAX_REGISTRY_COLUMNS = 32;
export const MAX_REGISTRY_VALUE_CHARS = 200;
const VALUE_NOT_SET = 'not set';

export function boundedRegistryRows(entries: Iterable<readonly [string, Iterable<readonly [string, string]>]>): RegistryRows {
  const rows: RegistryRows = {};
  for (const [origin, values] of entries) {
    if (Object.keys(rows).length === MAX_REGISTRY_ROWS) break;
    rows[origin] = Object.fromEntries([...values].slice(0, MAX_REGISTRY_COLUMNS).map(([name, value]) => [name, value.slice(0, MAX_REGISTRY_VALUE_CHARS)]));
  }
  return rows;
}

export function storedRegistryRows(value: unknown): RegistryRows | null {
  if (!isRecord(value)) return null;
  const rows = Object.entries(value).filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]));
  return boundedRegistryRows(rows.map(([origin, row]) => [origin, Object.entries(row).filter((field): field is [string, string] => typeof field[1] === 'string')]));
}

export function registryRowChanges(previous: RegistryRows, current: RegistryRows, seenAt: string): RegistryRowChange[] {
  const changes: RegistryRowChange[] = [];
  for (const [origin, before] of Object.entries(previous)) {
    const after = current[origin];
    if (after === undefined) {
      changes.push({ origin, seenAt, kind: 'removed', fields: Object.entries(before).map(([name, value]) => ({ name, previous: value, current: null })) });
      continue;
    }
    const fields = changedFields(before, after);
    if (fields.length > 0) changes.push({ origin, seenAt, kind: 'changed', fields });
  }
  for (const [origin, after] of Object.entries(current)) {
    if (previous[origin] !== undefined) continue;
    changes.push({ origin, seenAt, kind: 'added', fields: Object.entries(after).map(([name, value]) => ({ name, previous: null, current: value })) });
  }
  return changes;
}

export function registryChangeText(change: RegistryRowChange): string {
  if (change.kind === 'removed') return `row removed (was ${change.fields.map((field) => `${field.name} ${field.previous}`).join(' · ')})`;
  if (change.kind === 'added') return `row added (${change.fields.map((field) => `${field.name} ${field.current}`).join(' · ')})`;
  return change.fields.map((field) => `${field.name} ${field.previous ?? VALUE_NOT_SET} → ${field.current ?? VALUE_NOT_SET}`).join(' · ');
}

function changedFields(before: RegistryRow, after: RegistryRow): RegistryFieldChange[] {
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return names
    .map((name) => ({ name, previous: before[name] ?? null, current: after[name] ?? null }))
    .filter((field) => field.previous !== field.current);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
