/**
 * OpenAI-compatible transcription provider.
 *
 * Calls `POST {base}/audio/transcriptions` with a multipart body (`file`,
 * `model`, optional `language`) — the shape shared by OpenAI's speech-to-text
 * API, DashScope compatible-mode, SiliconFlow, faster-whisper servers, and
 * this repository's standalone worker (`../sherpa/standalone.ts`). Audio is
 * uploaded to the configured endpoint, so the provider reports
 * `location: 'cloud'`.
 *
 * The endpoint and its key are deployment-level secrets: they live in the
 * server environment (see `defaultRegistry.ts`) and never enter voice
 * preferences, the catalog response, or any log line.
 */
import { VoiceServiceError } from '../errors.js'
import { VOICE_LANGUAGES } from '../preferences.js'
import type {
  SpeechProvider,
  VoiceLanguage,
  VoiceProviderInfo,
  VoiceTranscript,
} from '../types.js'

export const OPENAI_COMPATIBLE_PROVIDER_ID = 'openai-compatible'

/** Environment variables this provider reads; all on the hosting server. */
export const OPENAI_ENV = {
  baseUrl: 'CC_HAHA_VOICE_OPENAI_BASE_URL',
  apiKey: 'CC_HAHA_VOICE_OPENAI_API_KEY',
  model: 'CC_HAHA_VOICE_OPENAI_MODEL',
  name: 'CC_HAHA_VOICE_OPENAI_NAME',
  timeoutMs: 'CC_HAHA_VOICE_OPENAI_TIMEOUT_MS',
} as const

export interface OpenAICompatibleProviderOptions {
  /** API base, with or without the `/v1` suffix; the full endpoint URL also works. */
  baseUrl: string
  /** Model name sent as the `model` field (the endpoint decides what is valid). */
  model: string
  /** Sent as `Authorization: Bearer …` when present; optional for local servers. */
  apiKey?: string
  id?: string
  name?: string
  /** Defaults to every language the voice UI offers. */
  languages?: VoiceLanguage[]
  /** Replaced in tests; defaults to the global fetch. */
  fetch?: typeof globalThis.fetch
  /** Wall-clock cap for one transcription request. Default 120000. */
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 120_000
/** 16 kHz mono PCM16 bytes per second (the WAV the recorder always produces). */
const BYTES_PER_AUDIO_SECOND = 16_000 * 2
const MAX_ERROR_DETAIL_CHARS = 200

/** Resolve a base URL to the transcriptions endpoint, tolerating either form. */
export function resolveTranscriptionUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new VoiceServiceError('voice/failed', `Voice endpoint URL must be an http(s) URL: ${trimmed}`)
  }
  if (trimmed.endsWith('/audio/transcriptions')) return trimmed
  const versioned = /\/v1$/.test(trimmed) ? trimmed : `${trimmed}/v1`
  return `${versioned}/audio/transcriptions`
}

export function createOpenAICompatibleProvider(
  options: OpenAICompatibleProviderOptions,
): SpeechProvider {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const languages = options.languages ?? [...VOICE_LANGUAGES]

  const info: VoiceProviderInfo = {
    id: options.id ?? OPENAI_COMPATIBLE_PROVIDER_ID,
    name: options.name ?? 'OpenAI-compatible ASR',
    location: 'cloud',
    languages,
  }

  return {
    info,
    // No `preparation`: the endpoint is already running wherever it runs, and
    // voiceService reports providers without local assets as ready.
    async transcribe(wav, { language }, signal): Promise<VoiceTranscript> {
      const started = performance.now()
      const endpoint = resolveTranscriptionUrl(options.baseUrl)

      const form = new FormData()
      form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav')
      form.append('model', options.model)
      // OpenAI's contract: omitting `language` means automatic detection.
      if (language !== 'auto') form.append('language', language)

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
          ...(options.apiKey ? { headers: { authorization: `Bearer ${options.apiKey}` } } : {}),
          body: form,
          signal: controller.signal,
        })
        if (!response.ok) {
          const detail = (await response.text().catch(() => ''))
            .slice(0, MAX_ERROR_DETAIL_CHARS)
            .replace(/\s+/g, ' ')
            .trim()
          throw new VoiceServiceError(
            'voice/failed',
            `Transcription endpoint returned ${response.status}${detail ? `: ${detail}` : ''}`,
          )
        }
        const payload = (await response.json().catch(() => null)) as { text?: unknown } | null
        if (!payload || typeof payload.text !== 'string') {
          throw new VoiceServiceError('voice/failed', 'Transcription endpoint returned a response without a text field')
        }
        return {
          text: payload.text.trim(),
          // Approximation from the PCM16 payload; voiceService replaces this
          // with the value parsed from the validated WAV header.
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

/**
 * Build the provider from the server environment. Returns undefined unless
 * both the endpoint and the model are configured, so an unset deployment keeps
 * the local-only provider list byte-for-byte unchanged.
 */
export function createOpenAICompatibleProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): SpeechProvider | undefined {
  const baseUrl = env[OPENAI_ENV.baseUrl]?.trim()
  const model = env[OPENAI_ENV.model]?.trim()
  if (!baseUrl || !model) return undefined
  const timeout = Number(env[OPENAI_ENV.timeoutMs])
  const apiKey = env[OPENAI_ENV.apiKey]?.trim()
  const name = env[OPENAI_ENV.name]?.trim()
  return createOpenAICompatibleProvider({
    baseUrl,
    model,
    ...(apiKey ? { apiKey } : {}),
    ...(name ? { name } : {}),
    ...(Number.isFinite(timeout) && timeout > 0 ? { timeoutMs: timeout } : {}),
  })
}
