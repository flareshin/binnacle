const MAX_FIELD_CHARS = 200;
const FIELD_SEPARATOR = ' · ';

export interface AboutPanel {
  applicationName: string;
  applicationVersion: string;
  copyright?: string;
}

export function aboutPanelOptions(name: string, version: string, packageJson: string | null): AboutPanel {
  const fields = packageFields(packageJson);
  const parts = [fields.author === null ? null : `Copyright ${fields.author}`, fields.license === null ? null : `License: ${fields.license}`].filter((part) => part !== null);
  const panel: AboutPanel = { applicationName: name, applicationVersion: version };
  return parts.length === 0 ? panel : { ...panel, copyright: parts.join(FIELD_SEPARATOR) };
}

function packageFields(packageJson: string | null): { author: string | null; license: string | null } {
  const none = { author: null, license: null };
  if (packageJson === null) return none;
  let parsed: unknown;
  try {
    parsed = JSON.parse(packageJson);
  } catch {
    return none;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return none;
  const record = parsed as Record<string, unknown>;
  const author = record.author;
  const authorName = typeof author === 'object' && author !== null ? (author as Record<string, unknown>).name : author;
  return { author: plainField(authorName), license: plainField(record.license) };
}

function plainField(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text.length === 0 || text.length > MAX_FIELD_CHARS ? null : text;
}
