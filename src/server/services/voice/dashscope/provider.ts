/**
 * Alibaba Cloud Bailian (DashScope) native speech recognition provider.
 *
 * Models such as `qwen-audio-3.0-asr-flash` are not served by OpenAI's
 * `/v1/audio/transcriptions` contract; they use the synchronous native
 * multimodal-generation endpoint:
 *
 *   POST {host}/api/v1/services/aigc/multimodal-generation/generation
 *   { model, input: { messages: [{ role: 'user', content: [{ type: 'input_audio',
 *     input_audio: { data: 'data:audio/wav;base64,…' } }] }] },
 *     parameters: { format: 'wav', sample_rate: '16000', language_hints?: ['zh'] } }
 *
 * `baseUrl` may be configured either as the compatible-mode endpoint the user
 * copies from the console (`…/compatible-mode/v1`) or as the bare host; both
 * resolve to the native endpoint above. Audio is uploaded to the configured
 * service, so the provider reports `location: 'cloud'`.
 */
import { VoiceServiceError } from '../errors.js'
import type {
  SpeechProvider,
  VoiceLanguage,
  VoiceProviderInfo,
  VoiceTranscript,
} from '../types.js'

export const DASHSCOPE_GENERATION_PATH = '/api/v1/services/aigc/multimodal-generation/generation'

export const DASHSCOPE_LANGUAGES: VoiceLanguage[] = ['auto', 'zh', 'en', 'ja', 'ko']

export interface DashscopeProviderOptions {
  id?: string
  name?: string
  /** Console base (`…/compatible-mode/v1`), bare host, or the full native endpoint. */
  baseUrl: string
  model: string
  apiKey?: string
  timeoutMs?: number
  /** Replaced in tests; defaults to the global fetch. */
  fetch?: typeof globalThis.fetch
  languages?: VoiceLanguage[]
}

const DEFAULT_NAME = 'Alibaba Cloud Bailian ASR'
const DEFAULT_TIMEOUT_MS = 120_000
const BYTES_PER_AUDIO_SECOND = 16_000 * 2
const MAX_ERROR_DETAIL_CHARS = 240

/** Resolve any of the copies from the Alibaba Cloud console to the native endpoint. */
export function resolveDashscopeTranscriptionUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new VoiceServiceError('voice/failed', `Voice endpoint URL must be an http(s) URL: ${trimmed}`)
  }
  if (trimmed.endsWith(DASHSCOPE_GENERATION_PATH)) return trimmed
  const root = trimmed
    .replace(/\/compatible-mode\/v1$/i, '')
    .replace(/\/api\/v1$/i, '')
    .replace(/\/compatible-mode$/i, '')
    .replace(/\/+$/, '')
  return `${root}${DASHSCOPE_GENERATION_PATH}`
}

function languageHints(language: VoiceLanguage): string[] | undefined {
  if (language === 'auto') return undefined
  return (['zh', 'en', 'ja', 'ko'] as const).includes(language as 'zh' | 'en' | 'ja' | 'ko')
    ? [language]
    : undefined
}

function describePayloadError(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
  const record = value as Record<string, unknown>
  const nested = record.error
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    const inner = nested as Record<string, unknown>
    const message = typeof inner.message === 'string' ? inner.message.trim() : ''
    const code = typeof inner.code === 'string' ? inner.code.trim() : ''
    if (message) return code && !message.includes(code) ? `${code}: ${message}` : message
    if (code) return code
  }
  const code = typeof record.code === 'string' ? record.code.trim() : ''
  const message = typeof record.message === 'string' ? record.message.trim() : ''
  if (message && code && !message.includes(code)) return `${code}: ${message}`
  return message || code
}

export function extractDashscopeTranscriptText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const record = payload as Record<string, unknown>
  const output = record.output && typeof record.output === 'object' && !Array.isArray(record.output)
    ? record.output as Record<string, unknown>
    : undefined
  const outputSentence = output?.sentence && typeof output.sentence === 'object' && !Array.isArray(output.sentence)
    ? output.sentence as Record<string, unknown>
    : undefined
  const sentence = record.sentence && typeof record.sentence === 'object' && !Array.isArray(record.sentence)
    ? record.sentence as Record<string, unknown>
    : undefined
  for (const candidate of [output?.text, outputSentence?.text, sentence?.text, record.text]) {
    if (typeof candidate === 'string') return candidate
  }
  return null
}

export function createDashscopeProvider(options: DashscopeProviderOptions): SpeechProvider {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const info: VoiceProviderInfo = {
    id: options.id ?? 'dashscope',
    name: options.name ?? DEFAULT_NAME,
    location: 'cloud',
    languages: options.languages ?? [...DASHSCOPE_LANGUAGES],
  }

  return {
    info,
    async transcribe(wav, { language }, signal): Promise<VoiceTranscript> {
      const started = performance.now()
      const endpoint = resolveDashscopeTranscriptionUrl(options.baseUrl)
      const hints = languageHints(language)
      const body = {
        model: options.model,
        input: {
          messages: [{
            role: 'user',
            content: [{
              type: 'input_audio',
              input_audio: {
                data: `data:audio/wav;base64,${Buffer.from(wav).toString('base64')}`,
              },
            }],
          }],
        },
        parameters: {
          format: 'wav',
          sample_rate: '16000',
          ...(hints ? { language_hints: hints } : {}),
        },
      }

      const controller = new AbortController()
      const abort = (): void => controller.abort(signal.reason)
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
      const timer = setTimeout(
        () => controller.abort(new Error(`Voice endpoint did not answer within ${timeoutMs} ms`)),
        timeoutMs,
      )
      timer.unref?.()

      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-DashScope-SSE': 'disable',
            ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        })
        if (!response.ok) {
          let detail = ''
          try {
            const raw = await response.text()
            try {
              detail = describePayloadError(JSON.parse(raw))
            } catch {
              detail = raw
            }
          } catch {
            detail = ''
          }
          detail = detail.slice(0, MAX_ERROR_DETAIL_CHARS).replace(/\s+/g, ' ').trim()
          throw new VoiceServiceError(
            'voice/failed',
            `Transcription endpoint returned ${response.status}${detail ? `: ${detail}` : ''}`,
          )
        }
        const payload = await response.json().catch(() => null)
        const text = extractDashscopeTranscriptText(payload)
        if (text === null) {
          throw new VoiceServiceError('voice/failed', 'Transcription endpoint returned a response without a text field')
        }
        return {
          text: text.trim(),
          audioSeconds: Math.max(0, (wav.byteLength - 44) / BYTES_PER_AUDIO_SECOND),
          inferenceSeconds: (performance.now() - started) / 1000,
        }
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
      }
    },
  }
}
