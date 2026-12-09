export const DIFF_CONCURRENT_READS = 3;

export type LimitedRead = <T>(read: () => Promise<T>) => Promise<T>;

export function readLimiter(limit: number): LimitedRead {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async (read) => {
    while (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    running += 1;
    try {
      return await read();
    } finally {
      running -= 1;
      waiting.shift()?.();
    }
  };
}

export const limitedDiffRead = readLimiter(DIFF_CONCURRENT_READS);
