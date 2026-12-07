import type { AppMetrics } from '../../shared/ipc.ts';

const MB_PER_GB = 1024;

export function formatGb(mb: number): string {
  return `${(mb / MB_PER_GB).toFixed(2)} GB`;
}

export function memoryBannerText(metrics: AppMetrics): string | null {
  if (metrics.level === 'normal') return null;
  const heading = metrics.level === 'over' ? 'Memory over budget' : 'Memory high';
  return `${heading}: ${formatGb(metrics.totalMb)} of the ${formatGb(metrics.budgetMb)} budget`;
}
