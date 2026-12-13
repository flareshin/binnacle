import type { ChatSession } from './chatSession.ts';

export type Transcript = Pick<ChatSession, 'pid' | 'items' | 'delivery' | 'send' | 'sendFromSession' | 'withdrawQueued' | 'sendQueuedNow' | 'setModel' | 'setEffort' | 'stop' | 'answerPermission' | 'answerQuestion' | 'close'>;
