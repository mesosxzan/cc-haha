import { createDashscopeProvider } from '../dashscope/provider.js'
import { createOpenAICompatibleProvider } from '../openai/provider.js'
import type { SpeechProvider, VoiceRemoteService } from '../types.js'
import type { StoredVoiceRemoteService } from './store.js'

/** Builds the runtime provider for one stored remote service. */
export function createRemoteServiceProvider(record: StoredVoiceRemoteService): SpeechProvider {
  const options = {
    id: record.id,
    name: record.name,
    baseUrl: record.baseUrl,
    model: record.model,
    ...(record.apiKey ? { apiKey: record.apiKey } : {}),
    ...(record.timeoutMs !== undefined ? { timeoutMs: record.timeoutMs } : {}),
  }
  return record.kind === 'dashscope'
    ? createDashscopeProvider(options)
    : createOpenAICompatibleProvider(options)
}

/** What the settings UI may see: configuration without the secret. */
export function toVoiceRemoteServiceView(record: StoredVoiceRemoteService): VoiceRemoteService {
  return {
    id: record.id,
    kind: record.kind,
    name: record.name,
    baseUrl: record.baseUrl,
    model: record.model,
    hasApiKey: Boolean(record.apiKey),
    ...(record.timeoutMs !== undefined ? { timeoutMs: record.timeoutMs } : {}),
  }
}
