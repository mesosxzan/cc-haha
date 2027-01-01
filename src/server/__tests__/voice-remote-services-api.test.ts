import { describe, expect, test } from 'bun:test'
import { handleVoiceApi } from '../api/voice.js'
import { memoryPreferencesStore } from '../services/voice/__tests__/fakeProvider.js'
import { fakeTargets } from '../services/voice/__tests__/fakeCorrection.js'
import { VoiceProviderRegistry } from '../services/voice/registry.js'
import { MemoryVoiceRemoteServicesStore, SELF_HOSTED_MODEL_PLACEHOLDER } from '../services/voice/remoteServices/store.js'
import { VoiceService } from '../services/voice/voiceService.js'
import { FakeProvider, makeWav } from '../services/voice/__tests__/fakeProvider.js'

function setup(initialStore?: MemoryVoiceRemoteServicesStore) {
  const local = new FakeProvider({ id: 'sensevoice-local', name: 'Alpha', text: 'local text' })
  const remoteStore = initialStore ?? new MemoryVoiceRemoteServicesStore()
  const service = new VoiceService({
    registry: new VoiceProviderRegistry().register(local),
    preferences: memoryPreferencesStore(),
    correctionTargets: fakeTargets(),
    remoteServices: remoteStore,
  })
  return { service, remoteStore, local }
}

async function call(
  service: VoiceService,
  method: string,
  target: string,
  body?: object | string,
) {
  const url = new URL(target, 'http://localhost:3456')
  const init: RequestInit = { method }
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
    init.headers = { 'Content-Type': 'application/json' }
  }
  const req = new Request(url, init)
  return handleVoiceApi(req, url, url.pathname.split('/').filter(Boolean), service)
}

const openAiBody = {
  kind: 'openai-compatible',
  name: 'OpenAI',
  baseUrl: 'https://api.openai.com/v1',
  model: 'whisper-1',
  apiKey: 'sk-secret',
  timeoutMs: 30_000,
}

const deployedBody = {
  kind: 'deployed',
  name: 'Office worker',
  baseUrl: 'http://127.0.0.1:8787/v1',
  apiKey: 'token-token-token-token',
}

describe('remote voice services in VoiceService', () => {
  test('create registers the provider as a ready cloud entry and hides the secret', async () => {
    const requests: Array<{ path: string; auth: string | null }> = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const url = new URL(request.url)
        requests.push({ path: url.pathname + url.search, auth: request.headers.get('authorization') })
        await request.arrayBuffer()
        return Response.json({ text: 'remote text' })
      },
    })
    try {
    const { service } = setup()
    const baseUrl = `http://127.0.0.1:${server.port}/v1`
    const created = await service.createRemoteService({ ...openAiBody, baseUrl })
    expect(created.id).toMatch(/^remote-/)
    expect(created).toMatchObject({
      kind: 'openai-compatible',
      name: 'OpenAI',
      baseUrl,
      model: 'whisper-1',
      hasApiKey: true,
      timeoutMs: 30_000,
    })
    expect('apiKey' in created).toBe(false)

    const catalog = await service.catalog()
    const entry = catalog.providers.find(item => item.info.id === created.id)
    expect(entry).toEqual({
      info: {
        id: created.id,
        name: 'OpenAI',
        location: 'cloud',
        languages: ['auto', 'zh', 'en', 'ja', 'ko', 'yue'],
      },
      preparation: { phase: 'ready' },
    })
    expect(JSON.stringify(catalog)).not.toContain('sk-secret')
    expect(JSON.stringify(catalog)).not.toContain(String(server.port))

    // Selecting the new provider works without a restart and transcribes through it.
    await service.updatePreferences({ providerId: created.id })
    const transcript = await service.transcribe(undefined, makeWav(0.25), 'zh', new AbortController().signal)
    expect(transcript.text).toBe('remote text')
    expect(requests).toEqual([{ path: '/v1/audio/transcriptions', auth: 'Bearer sk-secret' }])
    } finally {
      server.stop(true)
    }
  })

  test('a stored service is loaded on first use', async () => {
    const remoteStore = new MemoryVoiceRemoteServicesStore([{
      id: 'remote-existing',
      kind: 'deployed',
      name: 'Stored',
      baseUrl: 'http://voice.test:8787/v1',
      model: SELF_HOSTED_MODEL_PLACEHOLDER,
      apiKey: 'token-token-token-token',
      createdAt: '2026-01-01T00:00:00.000Z',
    }])
    const { service } = setup(remoteStore)
    const catalog = await service.catalog()
    expect(catalog.providers.map(item => item.info.id)).toContain('remote-existing')
    expect(await service.listRemoteServices()).toEqual([{
      id: 'remote-existing',
      kind: 'deployed',
      name: 'Stored',
      baseUrl: 'http://voice.test:8787/v1',
      model: SELF_HOSTED_MODEL_PLACEHOLDER,
      hasApiKey: true,
    }])
  })

  test('update replaces the provider config and keeps the token when omitted', async () => {
    const { service } = setup()
    const created = await service.createRemoteService(openAiBody)
    const updated = await service.updateRemoteService(created.id, {
      ...openAiBody,
      name: 'Renamed',
      baseUrl: 'https://new.test/v1',
      timeoutMs: undefined,
      apiKey: '',
    })
    expect(updated).toMatchObject({ id: created.id, name: 'Renamed', baseUrl: 'https://new.test/v1', hasApiKey: true })
    expect(updated.timeoutMs).toBeUndefined()
    const catalog = await service.catalog()
    expect(catalog.providers.find(item => item.info.id === created.id)?.info.name).toBe('Renamed')
    expect(JSON.stringify(await service.listRemoteServices())).not.toContain('sk-secret')
  })

  test('refuses to delete the active provider, then deletes once switched away', async () => {
    const { service } = setup()
    const created = await service.createRemoteService(openAiBody)
    await service.updatePreferences({ providerId: created.id })
    await expect(service.deleteRemoteService(created.id)).rejects.toThrow('currently in use')
    await service.updatePreferences({ providerId: 'sensevoice-local' })
    await service.deleteRemoteService(created.id)
    const catalog = await service.catalog()
    expect(catalog.providers.map(item => item.info.id)).toEqual(['sensevoice-local'])
  })

  test('a dashscope service uses the native multimodal-generation endpoint and parses output text', async () => {
    const requests: Array<{ path: string; auth: string | null; body: Record<string, unknown> }> = []
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(request) {
        const url = new URL(request.url)
        const body = await request.json() as Record<string, unknown>
        requests.push({ path: url.pathname, auth: request.headers.get('authorization'), body })
        return Response.json({ output: { text: '百炼转写' }, sentence: { text: '百炼转写' }, text: '百炼转写' })
      },
    })
    try {
      const { service } = setup()
      const created = await service.createRemoteService({
        kind: 'dashscope',
        name: 'Bailian',
        baseUrl: `http://127.0.0.1:${server.port}/compatible-mode/v1`,
        model: 'qwen-audio-3.0-asr-flash',
        apiKey: 'sk-ds',
      })
      expect(created).toMatchObject({ kind: 'dashscope', hasApiKey: true })
      expect(JSON.stringify(created)).not.toContain('sk-ds')
      await service.updatePreferences({ providerId: created.id })

      const transcript = await service.transcribe(undefined, makeWav(0.25), 'zh', new AbortController().signal)
      expect(transcript.text).toBe('百炼转写')
      expect(requests).toHaveLength(1)
      expect(requests[0]!.path).toBe('/api/v1/services/aigc/multimodal-generation/generation')
      expect(requests[0]!.auth).toBe('Bearer sk-ds')
      expect(requests[0]!.body).toMatchObject({
        model: 'qwen-audio-3.0-asr-flash',
        parameters: { format: 'wav', sample_rate: '16000', language_hints: ['zh'] },
      })
    } finally {
      server.stop(true)
    }
  })

  test('dashscope services require an API key', async () => {
    const { service } = setup()
    await expect(service.createRemoteService({
      kind: 'dashscope',
      name: 'Bailian',
      baseUrl: 'https://host.test/compatible-mode/v1',
      model: 'qwen-audio-3.0-asr-flash',
    })).rejects.toThrow('requires an API key')
  })

  test('deployed services require a token and malformed input is a 400 boundary', async () => {
    const { service } = setup()
    await expect(service.createRemoteService(deployedBody)).resolves.toMatchObject({
      kind: 'deployed',
      model: SELF_HOSTED_MODEL_PLACEHOLDER,
      hasApiKey: true,
    })
    await expect(service.createRemoteService({ ...deployedBody, apiKey: '' })).rejects.toThrow('requires an access token')
    await expect(service.createRemoteService({ ...openAiBody, baseUrl: 'ftp://x' })).rejects.toThrow('http(s)')
  })
})

describe('voice remote-services HTTP API', () => {
  test('lists, creates, updates and deletes without exposing secrets', async () => {
    const { service } = setup()
    const list = await call(service, 'GET', '/api/voice/remote-services')
    expect(list.status).toBe(200)
    expect(await list.json()).toEqual({ services: [] })

    const createRes = await call(service, 'POST', '/api/voice/remote-services', openAiBody)
    expect(createRes.status).toBe(200)
    const { service: created } = await createRes.json() as { service: { id: string; hasApiKey: boolean } }
    expect(created).toMatchObject({ hasApiKey: true })

    const dup = await call(service, 'GET', '/api/voice/remote-services')
    expect(JSON.stringify(await dup.json())).not.toContain('sk-secret')

    const putRes = await call(service, 'PUT', `/api/voice/remote-services/${created.id}`, { ...openAiBody, name: 'Updated', apiKey: '' })
    expect(putRes.status).toBe(200)
    expect((await putRes.json() as { service: { name: string; hasApiKey: boolean } }).service).toMatchObject({
      name: 'Updated',
      hasApiKey: true,
    })

    await call(service, 'PUT', '/api/voice/preferences', { providerId: created.id })
    const blocked = await call(service, 'DELETE', `/api/voice/remote-services/${created.id}`)
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({ error: 'CONFLICT', message: expect.stringContaining('currently in use') })

    await call(service, 'PUT', '/api/voice/preferences', { providerId: 'sensevoice-local' })
    const deleted = await call(service, 'DELETE', `/api/voice/remote-services/${created.id}`)
    expect(deleted.status).toBe(200)
    expect(await deleted.json()).toEqual({ services: [] })
  })

  test('rejects bad payloads and unknown services with 400 / 404 / 405', async () => {
    const { service } = setup()
    const bad = await call(service, 'POST', '/api/voice/remote-services', { ...openAiBody, baseUrl: 'not-a-url' })
    expect(bad.status).toBe(400)
    const badJson = await call(service, 'POST', '/api/voice/remote-services', '{ nope')
    expect(badJson.status).toBe(400)

    const missing = await call(service, 'PUT', '/api/voice/remote-services/remote-nope', openAiBody)
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ error: 'NOT_FOUND', message: expect.stringContaining('Unknown remote voice service') })
    const missingDelete = await call(service, 'DELETE', '/api/voice/remote-services/remote-nope')
    expect(missingDelete.status).toBe(404)

    expect((await call(service, 'DELETE', '/api/voice/remote-services')).status).toBe(405)
    expect((await call(service, 'POST', '/api/voice/remote-services/a/b', openAiBody)).status).toBe(404)
  })
})
