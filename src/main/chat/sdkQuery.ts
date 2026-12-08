import { query } from '@anthropic-ai/claude-agent-sdk';
import { CHAT_SETTING_SOURCES, chatQueryOptions, smokeSettingSources, type ChatQueryStarter } from './chatQuery.ts';

export const RUN_SETTING_SOURCES = __BINNACLE_SMOKE_BUILD__ ? smokeSettingSources(process.env) : CHAT_SETTING_SOURCES;

export const startSdkQuery: ChatQueryStarter = (prompt, request) => query({ prompt, options: chatQueryOptions(request, RUN_SETTING_SOURCES) });
