export const ARTIFACT_TYPES = ['markdown', 'text', 'source', 'image'] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];
export type ArtifactTextFormat = Exclude<ArtifactType, 'image'>;

export const ARTIFACT_EXTENSIONS: Readonly<Record<string, ArtifactType>> = {
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.txt': 'text',
  '.log': 'text',
  '.json': 'text',
  '.jsonl': 'text',
  '.csv': 'text',
  '.tsv': 'text',
  '.yaml': 'text',
  '.yml': 'text',
  '.xml': 'text',
  '.html': 'source',
  '.htm': 'source',
  '.svg': 'source',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
};

export const MAX_LISTED_ARTIFACTS = 200;
export const MAX_ARTIFACT_FILTER_CHARS = 200;
export const MAX_ARTIFACT_TEXT_BYTES = 1024 * 1024;
export const MAX_ARTIFACT_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_ARTIFACT_IMAGE_PIXELS = 64_000_000;
export const MAX_RENDERED_SOURCE_BYTES = 4 * 1024 * 1024;
export const MIN_RENDER_WIDTH = 200;
export const MAX_RENDER_WIDTH = 1200;

export interface ArtifactMeta {
  id: string;
  name: string;
  type: ArtifactType;
  bytes: number;
  modifiedAt: string;
}

export type ArtifactList = { kind: 'read'; items: ArtifactMeta[]; more: boolean; filter: string } | { kind: 'failed'; error: string };

export type ArtifactContent =
  | { kind: 'text'; format: ArtifactTextFormat; text: string; cut: boolean; stamp: string }
  | { kind: 'image'; mime: string; dataUrl: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'failed'; error: string };

export type ArtifactPicture =
  | { kind: 'picture'; dataUrl: string; width: number; height: number; cut: boolean; stamp: string }
  | { kind: 'refused'; reason: string }
  | { kind: 'failed'; error: string };

const ARTIFACT_ID_PATTERN = /^f[0-9a-f]{24}$/;

export function isArtifactId(value: unknown): value is string {
  return typeof value === 'string' && ARTIFACT_ID_PATTERN.test(value);
}

export function isArtifactFilter(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_ARTIFACT_FILTER_CHARS;
}

export function artifactFilterText(filter: string): string {
  return filter.trim();
}

export function isRenderWidthHint(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function renderWidth(hint: number): number {
  return Math.min(MAX_RENDER_WIDTH, Math.max(MIN_RENDER_WIDTH, Math.round(hint)));
}

export function artifactTypeOf(name: string): ArtifactType | null {
  const dot = name.lastIndexOf('.');
  const slash = name.lastIndexOf('/');
  if (dot <= slash + 1) return null;
  return ARTIFACT_EXTENSIONS[name.slice(dot).toLowerCase()] ?? null;
}
