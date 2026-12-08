export const FIRST_CHECK_DELAY_MS = 15 * 1000;
export const RECHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface ScheduleTimer {
  set(run: () => void, delayMs: number): unknown;
}

export interface UpdateScheduleDeps {
  check: () => Promise<void>;
  automatic: () => boolean;
  timer: ScheduleTimer;
}

export function startUpdateSchedule({ check, automatic, timer }: UpdateScheduleDeps): void {
  const tick = () => {
    if (automatic()) void check();
    timer.set(tick, RECHECK_INTERVAL_MS);
  };
  timer.set(tick, FIRST_CHECK_DELAY_MS);
}
