import { describe, expect, test } from 'bun:test'
import { VoiceServiceError } from '../errors.js'
import {
  DASHSCOPE_GENERATION_PATH,
  DASHSCOPE_LANGUAGES,
  createDashscopeProvider,
  extractDashscopeTranscriptText,
  resolveDashscopeTranscriptionUrl,
} from './provider.js'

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

function providerWith(fetch: typeof globalThis.fetch) {
  return createDashscopeProvider({
    id: 'remote-ds',
    name: 'Bailian',
    baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-audio-3.0-asr-flash',
    apiKey: 'sk-ds-test',
    fetch,
  })
}

describe('resolveDashscopeTranscriptionUrl', () => {
  test('converts compatible-mode/v1, bare host and /api/v1 base URLs to the native endpoint', () => {
    expect(resolveDashscopeTranscriptionUrl('https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'))
      .toBe(`https://token-plan.cn-beijing.maas.aliyuncs.com${DASHSCOPE_GENERATION_PATH}`)
    expect(resolveDashscopeTranscriptionUrl('https://token-plan.cn-beijing.maas.aliyuncs.com/'))
      .toBe(`https://token-plan.cn-beijing.maas.aliyuncs.com${DASHSCOPE_GENERATION_PATH}`)
    expect(resolveDashscopeTranscriptionUrl('https://dashscope.aliyuncs.com/api/v1'))
      .toBe(`https://dashscope.aliyuncs.com${DASHSCOPE_GENERATION_PATH}`)
  })
  test('keeps a full native endpoint and rejects non-http bases', () => {
    const full = `https://host.test${DASHSCOPE_GENERATION_PATH}`
    expect(resolveDashscopeTranscriptionUrl(full)).toBe(full)
    expect(() => resolveDashscopeTranscriptionUrl('ftp://host.test')).toThrow('http(s)')
  })
})

describe('extractDashscopeTranscriptText', () => {
  test.each([
    [{ text: 'top' }, 'top'],
    [{ output: { text: 'out' } }, 'out'],
    [{ output: { sentence: { text: 'out-sentence' } } }, 'out-sentence'],
    [{ sentence: { text: 'sentence' } }, 'sentence'],
  ])('reads %j', (payload, expected) => {
    expect(extractDashscopeTranscriptText(payload)).toBe(expected)
  })
  test('returns null without a text field', () => {
    expect(extractDashscopeTranscriptText({})).toBeNull()
    expect(extractDashscopeTranscriptText(null)).toBeNull()
  })
})

describe('createDashscopeProvider', () => {
  test('reports a cloud provider without yue, matching the native language hints', () => {
    const provider = createDashscopeProvider({ baseUrl: 'https://host.test', model: 'm', apiKey: 'k' })
    expect(provider.info).toEqual({
      id: 'dashscope',
      name: 'Alibaba Cloud Bailian ASR',
      location: 'cloud',
      languages: [...DASHSCOPE_LANGUAGES],
    })
    expect(provider.info.languages).not.toContain('yue')
    expect(provider.preparation).toBeUndefined()
  })

  test('posts the native JSON + base64 Data URI contract', async () => {
    const audio = wav()
    const { calls, fetch } = fakeFetch(() => Response.json({
      output: { sentence: { text: '  你好百炼  ' } },
    }))
    const transcript = await providerWith(fetch).transcribe(audio, { language: 'zh' }, new AbortController().signal)

    expect(calls).toHaveLength(1)
    const { url, init } = calls[0]!
    expect(url).toBe(`https://token-plan.cn-beijing.maas.aliyuncs.com${DASHSCOPE_GENERATION_PATH}`)
    expect(init.method).toBe('POST')
    const headers = init.headers as Record<string, string>
    expect(headers.authorization).toBe('Bearer sk-ds-test')
    expect(headers['content-type']).toBe('application/json')
    expect(headers['X-DashScope-SSE']).toBe('disable')
    const body = JSON.parse(String(init.body)) as {
      model: string
      input: { messages: Array<{ role: string; content: Array<{ type: string; input_audio: { data: string } }> }> }
      parameters: { format: string; sample_rate: string; language_hints?: string[] }
    }
    expect(body.model).toBe('qwen-audio-3.0-asr-flash')
    expect(body.input.messages[0]!.role).toBe('user')
    const part = body.input.messages[0]!.content[0]!
    expect(part.type).toBe('input_audio')
    expect(part.input_audio.data.startsWith('data:audio/wav;base64,')).toBe(true)
    expect(Buffer.from(part.input_audio.data.split(',')[1]!, 'base64').equals(Buffer.from(audio))).toBe(true)
    expect(body.parameters).toEqual({ format: 'wav', sample_rate: '16000', language_hints: ['zh'] })
    expect(transcript.text).toBe('你好百炼')
    expect(transcript.audioSeconds).toBeCloseTo(4000 / 32_000)
  })

  test('omits language_hints for auto and passes en/ja/ko', async () => {
    const auto = fakeFetch(() => Response.json({ text: 'ok' }))
    await providerWith(auto.fetch).transcribe(wav(), { language: 'auto' }, new AbortController().signal)
    expect(JSON.parse(String(auto.calls[0]!.init.body)).parameters.language_hints).toBeUndefined()

    const ja = fakeFetch(() => Response.json({ text: 'ok' }))
    await providerWith(ja.fetch).transcribe(wav(), { language: 'ja' }, new AbortController().signal)
    expect(JSON.parse(String(ja.calls[0]!.init.body)).parameters.language_hints).toEqual(['ja'])
  })

  test('surfaces code/message from Alibaba error bodies and tolerates an empty 400', async () => {
    const coded = fakeFetch(() => new Response(JSON.stringify({
      request_id: 'r1',
      code: 'InvalidParameter',
      message: 'url error, please check url！',
    }), { status: 400 }))
    const codedError = await providerWith(coded.fetch)
      .transcribe(wav(), { language: 'auto' }, new AbortController().signal)
      .catch((error: unknown) => error)
    expect(codedError).toBeInstanceOf(VoiceServiceError)
    expect((codedError as Error).message).toContain('400')
    expect((codedError as Error).message).toContain('InvalidParameter')
    expect((codedError as Error).message).toContain('url error')

    const empty = fakeFetch(() => new Response('', { status: 400 }))
    const emptyError = await providerWith(empty.fetch)
      .transcribe(wav(), { language: 'auto' }, new AbortController().signal)
      .catch((error: unknown) => error)
    expect((emptyError as Error).message).toBe('Transcription endpoint returned 400')
  })

  test('rejects responses without a text field and aborts on caller cancellation', async () => {
    const noText = fakeFetch(() => Response.json({ output: {} }))
    await expect(
      providerWith(noText.fetch).transcribe(wav(), { language: 'auto' }, new AbortController().signal),
    ).rejects.toThrow('text field')

    const { calls, fetch } = fakeFetch(() => Response.json({ text: 'ok' }))
    const controller = new AbortController()
    controller.abort(new Error('stop'))
    await providerWith(fetch).transcribe(wav(), { language: 'auto' }, controller.signal)
    expect(calls[0]!.init.signal?.aborted).toBe(true)
  })
})
