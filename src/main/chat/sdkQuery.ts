import { query, type Options, type SDKUserMessage, type SettingSource } from '@anthropic-ai/claude-agent-sdk';
import { gitRunnerFor } from '../git.ts';
import { CHAT_SETTING_SOURCES, chatQueryOptions, deferredChatQuery, smokeSettingSources, smokeStepAsks, type ChatQuery, type ChatQueryRequest, type ChatQueryStarter } from './chatQuery.ts';

export type SdkQuery = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => ChatQuery;

const smokeChosenSources = new Map<string, Promise<readonly SettingSource[]>>();

export function sdkQueryStarter(sdkQuery: SdkQuery): ChatQueryStarter {
  return (prompt, request) => (__BINNACLE_SMOKE_BUILD__ && smokeStepAsks(process.env) ? startSmokeQuery(sdkQuery, prompt, request) : sdkQuery({ prompt, options: chatQueryOptions(request) }));
}

export const startSdkQuery: ChatQueryStarter = sdkQueryStarter(query);

export function chatSettingSources(sessionId: string): Promise<readonly SettingSource[]> {
  return (__BINNACLE_SMOKE_BUILD__ && smokeChosenSources.get(sessionId)) || Promise.resolve(CHAT_SETTING_SOURCES);
}

function startSmokeQuery(sdkQuery: SdkQuery, prompt: AsyncIterable<SDKUserMessage>, request: ChatQueryRequest): ChatQuery {
  const chosen = smokeSettingSources(process.env, request.cwd, gitRunnerFor(request.env));
  smokeChosenSources.set(request.sessionId, chosen);
  return deferredChatQuery(chosen.then((settingSources) => sdkQuery({ prompt, options: { ...chatQueryOptions(request), settingSources: [...settingSources] } })));
}
