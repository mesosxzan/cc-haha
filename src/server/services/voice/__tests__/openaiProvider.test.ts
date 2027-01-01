import { describe, expect, test } from 'bun:test'
import { VoiceServiceError } from '../errors.js'
import {
  OPENAI_COMPATIBLE_PROVIDER_ID,
  createOpenAICompatibleProvider,
  createOpenAICompatibleProviderFromEnv,
  resolveTranscriptionUrl,
} from '../openai/provider.js'
import type { VoiceTranscript } from '../types.js'

/** A 1.0625 s 16 kHz mono PCM16 WAV (44-byte header + 2000 samples). */
function wav(bytes = 44 + 2000 * 2): Uint8Array {
  return new Uint8Array(bytes)
}

interface Captured {
  url: string
  init: RequestInit
}

function fakeFetch(respond: (call: Captured) => Response | Promise<Response>) {
  const calls: Captured[] = []
  const fetch = (async (input: unknown, init?: unknown) => {
    const call = { url: String(input), init: (init ?? {}) as RequestInit }
    calls.push(call)
    return respond(call)
  }) as unknown as typeof globalThis.fetch
  return { calls, fetch }
}

function providerWith(fetch: typeof globalThis.fetch, patch = {}) {
  return createOpenAICompatibleProvider({
    baseUrl: 'https://asr.test/v1',
    model: 'sensevoice',
    apiKey: 'sk-test',
    fetch,
    ...patch,
  })
}

describe('resolveTranscriptionUrl', () => {
  test('appends the endpoint to a bare base', () => {
    expect(resolveTranscriptionUrl('https://api.openai.com')).toBe(
      'https://api.openai.com/v1/audio/transcriptions',
    )
  })
  test('keeps an explicit /v1 and trailing slashes', () => {
    expect(resolveTranscriptionUrl('https://api.openai.com/v1/')).toBe(
      'https://api.openai.com/v1/audio/transcriptions',
    )
  })
  test('accepts a full endpoint URL untouched', () => {
    expect(resolveTranscriptionUrl('https://x.test/v1/audio/transcriptions')).toBe(
      'https://x.test/v1/audio/transcriptions',
    )
  })
  test('rejects non-http(s) bases', () => {
    expect(() => resolveTranscriptionUrl('ftp://x.test/v1')).toThrow('http(s)')
  })
})

describe('createOpenAICompatibleProvider', () => {
  test('reports a cloud provider with the UI languages and no download', () => {
    const provider = createOpenAICompatibleProvider({ baseUrl: 'https://x.test/v1', model: 'm' })
    expect(provider.info).toEqual({
      id: OPENAI_COMPATIBLE_PROVIDER_ID,
      name: 'OpenAI-compatible ASR',
      location: 'cloud',
      languages: ['auto', 'zh', 'en', 'ja', 'ko', 'yue'],
    })
    expect(provider.preparation).toBeUndefined()
  })

  test('posts the OpenAI multipart contract and maps the answer', async () => {
    const { calls, fetch } = fakeFetch(() => Response.json({ text: '  你好世界  ' }))
    const provider = providerWith(fetch)

    const transcript: VoiceTranscript = await provider.transcribe(
      wav(),
      { language: 'zh' },
      new AbortController().signal,
    )

    expect(calls).toHaveLength(1)
    const { url, init } = calls[0]!
    expect(url).toBe('https://asr.test/v1/audio/transcriptions')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer sk-test')
    const form = init.body as FormData
    expect(form.get('model')).toBe('sensevoice')
    expect(form.get('language')).toBe('zh')
    expect(form.get('response_format')).toBeNull()
    const file = form.get('file') as File
    expect(file).toBeInstanceOf(Blob)
    expect(file.name).toBe('speech.wav')
    expect(file.type).toBe('audio/wav')
    expect(transcript.text).toBe('你好世界')
    // 44-byte header + 4000 PCM16 bytes at 32000 B/s = 0.125 s.
    expect(transcript.audioSeconds).toBeCloseTo(4000 / 32_000)
    expect(transcript.inferenceSeconds).toBeGreaterThanOrEqual(0)
  })

  test('omits the language for auto and passes yue through', async () => {
    const auto = fakeFetch(() => Response.json({ text: 'ok' }))
    await providerWith(auto.fetch).transcribe(wav(), { language: 'auto' }, new AbortController().signal)
    expect((auto.calls[0]!.init.body as FormData).get('language')).toBeNull()

    const yue = fakeFetch(() => Response.json({ text: 'ok' }))
    await providerWith(yue.fetch).transcribe(wav(), { language: 'yue' }, new AbortController().signal)
    expect((yue.calls[0]!.init.body as FormData).get('language')).toBe('yue')
  })

  test('sends no authorization header without an API key', async () => {
    const { calls, fetch } = fakeFetch(() => Response.json({ text: 'ok' }))
    const provider = createOpenAICompatibleProvider({ baseUrl: 'https://x.test', model: 'm', fetch })
    await provider.transcribe(wav(), { language: 'auto' }, new AbortController().signal)
    expect(calls[0]!.init.headers).toBeUndefined()
  })

  test('classifies endpoint failures as voice/failed with status and detail', async () => {
    const { fetch } = fakeFetch(() => new Response('invalid api key', { status: 401 }))
    const error = await providerWith(fetch)
      .transcribe(wav(), { language: 'auto' }, new AbortController().signal)
      .catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(VoiceServiceError)
    expect((error as VoiceServiceError).code).toBe('voice/failed')
    expect((error as Error).message).toContain('401')
    expect((error as Error).message).toContain('invalid api key')
  })

  test('rejects a body without a text field', async () => {
    const { fetch } = fakeFetch(() => new Response('not json at all'))
    await expect(
      providerWith(fetch).transcribe(wav(), { language: 'auto' }, new AbortController().signal),
    ).rejects.toThrow('text field')
  })

  test('aborts the request when the caller cancels first', async () => {
    const { calls, fetch } = fakeFetch(() => Response.json({ text: 'ok' }))
    const controller = new AbortController()
    controller.abort(new Error('user pressed stop'))
    await providerWith(fetch).transcribe(wav(), { language: 'auto' }, controller.signal)
    expect(calls[0]!.init.signal?.aborted).toBe(true)
  })
})

describe('createOpenAICompatibleProviderFromEnv', () => {
  test('needs both the endpoint and the model', () => {
    expect(createOpenAICompatibleProviderFromEnv({})).toBeUndefined()
    expect(createOpenAICompatibleProviderFromEnv({ CC_HAHA_VOICE_OPENAI_BASE_URL: 'https://x.test' })).toBeUndefined()
    expect(createOpenAICompatibleProviderFromEnv({ CC_HAHA_VOICE_OPENAI_MODEL: 'm' })).toBeUndefined()
  })

  test('honours name and timeout overrides, ignores junk timeouts', () => {
    const named = createOpenAICompatibleProviderFromEnv({
      CC_HAHA_VOICE_OPENAI_BASE_URL: 'https://x.test',
      CC_HAHA_VOICE_OPENAI_MODEL: 'm',
      CC_HAHA_VOICE_OPENAI_NAME: '公司 ASR',
      CC_HAHA_VOICE_OPENAI_TIMEOUT_MS: '5000',
    })
    expect(named!.info.name).toBe('公司 ASR')

    const junk = createOpenAICompatibleProviderFromEnv({
      CC_HAHA_VOICE_OPENAI_BASE_URL: 'https://x.test',
      CC_HAHA_VOICE_OPENAI_MODEL: 'm',
      CC_HAHA_VOICE_OPENAI_TIMEOUT_MS: 'soon',
    })
    expect(junk).toBeDefined()
  })
})
