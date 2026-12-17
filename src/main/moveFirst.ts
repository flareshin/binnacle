import type { Logger } from './log.ts';
import type { UpdaterDeps } from './update/updater.ts';

const QUIT_RESPONSE = 0;
const CONTINUE_RESPONSE = 1;
const NO_ESCAPE_BUTTON = -1;

export interface MoveFirstPrompt {
  type: 'info';
  buttons: string[];
  defaultId: number;
  cancelId: number;
  message: string;
  detail: string;
}

export interface MoveFirstDeps {
  ask: (prompt: MoveFirstPrompt) => Promise<number>;
  log: Logger;
}

export async function startsFromHere(place: UpdaterDeps['place'], { ask, log }: MoveFirstDeps): Promise<boolean> {
  if (place.kind === 'ok' || (place.reason !== 'on_a_volume' && place.reason !== 'translocated')) return true;
  const { reason } = place;
  try {
    const starts = (await ask(MOVE_FIRST_PROMPT)) === CONTINUE_RESPONSE;
    log('app.move_first', { reason, starts });
    return starts;
  } catch (error) {
    log('app.move_first_failed', { reason, message: error instanceof Error ? error.message : String(error) });
    return true;
  }
}

const MOVE_FIRST_PROMPT: MoveFirstPrompt = {
  type: 'info',
  buttons: ['Quit', 'Continue Anyway'],
  defaultId: QUIT_RESPONSE,
  cancelId: NO_ESCAPE_BUTTON,
  message: 'Move binnacle to Applications first',
  detail: 'This copy is not in your Applications folder yet. Quit, drag binnacle to Applications, then open it from there.',
};
