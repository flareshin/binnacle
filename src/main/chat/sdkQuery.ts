import { query } from '@anthropic-ai/claude-agent-sdk';
import { chatQueryOptions, type ChatQueryStarter } from './chatQuery.ts';

export const startSdkQuery: ChatQueryStarter = (prompt, request) => query({ prompt, options: chatQueryOptions(request) });
