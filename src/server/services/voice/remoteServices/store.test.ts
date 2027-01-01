import { describe, expect, test } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { ApiError } from '../../../middleware/errorHandler.js'
import {
  FileVoiceRemoteServicesStore,
  MemoryVoiceRemoteServicesStore,
  parseRemoteServiceInput,
  SELF_HOSTED_MODEL_PLACEHOLDER,
  VOICE_REMOTE_SERVICES_VERSION,
} from './store.js'

async function withTempFile<T>(run: (filePath: string, dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-haha-voice-remote-'))
  try {
    return await run(path.join(dir, 'voice-remote-services.json'), dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

describe('parseRemoteServiceInput', () => {
  const base = {
    kind: 'openai-compatible',
    name: '  OpenAI   Main ',
    baseUrl: 'https://api.openai.com/v1/',
    model: ' whisper-1 ',
    apiKey: ' sk-test ',
    timeoutMs: 30_000,
  }

  test('normalizes fields and strips trailing slashes from the base URL', () => {
    expect(parseRemoteServiceInput(base)).toEqual({
      kind: 'openai-compatible',
      name: 'OpenAI Main',
      baseUrl: 'https://api.openai.com/v1',
      model: 'whisper-1',
      apiKey: 'sk-test',
      timeoutMs: 30_000,
    })
  })

  test('defaults the hidden model and requires a token for deployed services', () => {
    expect(parseRemoteServiceInput({
      kind: 'deployed',
      name: 'Office worker',
      baseUrl: 'http://127.0.0.1:8787/v1',
      apiKey: 'token-token-token',
    })).toEqual({
      kind: 'deployed',
      name: 'Office worker',
      baseUrl: 'http://127.0.0.1:8787/v1',
      model: SELF_HOSTED_MODEL_PLACEHOLDER,
      apiKey: 'token-token-token',
    })
    expect(() => parseRemoteServiceInput({
      kind: 'deployed',
      name: 'Office worker',
      baseUrl: 'http://127.0.0.1:8787/v1',
    })).toThrow('requires an access token')
  })

  test('dashscope services require a model and API key', () => {
    const baseDashscope = {
      kind: 'dashscope',
      name: 'Bailian',
      baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-audio-3.0-asr-flash',
      apiKey: 'sk-ds',
    }
    expect(parseRemoteServiceInput(baseDashscope)).toMatchObject({
      kind: 'dashscope',
      model: 'qwen-audio-3.0-asr-flash',
      apiKey: 'sk-ds',
    })
    expect(() => parseRemoteServiceInput({ ...baseDashscope, model: '' })).toThrow('model')
    const { apiKey: _omit, ...withoutKey } = baseDashscope
    expect(() => parseRemoteServiceInput(withoutKey)).toThrow('requires an API key')
  })

  test('keeps the stored token when an update leaves apiKey empty or absent', () => {
    const existing = {
      id: 'remote-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      ...parseRemoteServiceInput(base),
    }
    const kept = parseRemoteServiceInput({ ...base, apiKey: '' }, existing)
    expect(kept.apiKey).toBe('sk-test')
    const { apiKey: _omit, ...withoutKey } = base
    expect(parseRemoteServiceInput(withoutKey, existing).apiKey).toBe('sk-test')
  })

  test('rejects invalid kinds, names, URLs, models, keys and timeouts', () => {
    const bad = (patch: Record<string, unknown>) =>
      parseRemoteServiceInput({ ...base, ...patch })
    expect(() => bad({ kind: 'whisper' })).toThrow('kind')
    expect(() => bad({ name: '   ' })).toThrow('name')
    expect(() => bad({ name: 'a\nb' })).toThrow('name')
    expect(() => bad({ baseUrl: 'ftp://example.com' })).toThrow('http(s)')
    expect(() => bad({ baseUrl: 'https://example.com/v1?x=1' })).toThrow('http(s)')
    expect(() => bad({ baseUrl: 'not a url' })).toThrow('http(s)')
    expect(() => bad({ model: '' })).toThrow('model')
    expect(() => bad({ apiKey: 'x\nkey' })).toThrow('apiKey')
    expect(() => bad({ timeoutMs: 999 })).toThrow('timeoutMs')
    expect(() => bad({ timeoutMs: 1.5 })).toThrow('timeoutMs')
    expect(() => parseRemoteServiceInput('nope')).toThrow(ApiError)
  })
})

describe('FileVoiceRemoteServicesStore', () => {
  test('round-trips services, preserves unknown fields and writes a 0600 file', async () => {
    await withTempFile(async (filePath, dir) => {
      await fs.writeFile(filePath, JSON.stringify({
        version: VOICE_REMOTE_SERVICES_VERSION,
        futureTopLevel: { keep: true },
        services: [{
          id: 'remote-legacy',
          kind: 'openai-compatible',
          name: 'Legacy',
          baseUrl: 'https://legacy.test/v1',
          model: 'whisper-1',
          apiKey: 'sk-old',
          futureEntryField: 42,
          createdAt: '2026-01-01T00:00:00.000Z',
        }],
      }))
      const store = new FileVoiceRemoteServicesStore({ filePath })
      const [legacy] = await store.list()
      expect(legacy).toMatchObject({
        id: 'remote-legacy',
        name: 'Legacy',
        apiKey: 'sk-old',
        futureEntryField: 42,
      })

      await store.create({
        id: 'remote-new',
        kind: 'deployed',
        name: 'Worker',
        baseUrl: 'http://127.0.0.1:8787/v1',
        model: SELF_HOSTED_MODEL_PLACEHOLDER,
        apiKey: 'token-token-token',
        timeoutMs: 20_000,
        createdAt: '2026-01-02T00:00:00.000Z',
      })
      await store.update('remote-legacy', { name: 'Renamed' })

      const saved = JSON.parse(await fs.readFile(filePath, 'utf-8'))
      expect(saved.version).toBe(VOICE_REMOTE_SERVICES_VERSION)
      expect(saved.futureTopLevel).toEqual({ keep: true })
      expect(saved.services[0]).toMatchObject({ id: 'remote-legacy', name: 'Renamed', futureEntryField: 42, apiKey: 'sk-old' })
      expect(saved.services[1]).toMatchObject({ id: 'remote-new', name: 'Worker', kind: 'deployed', apiKey: 'token-token-token', timeoutMs: 20_000 })
      if (process.platform !== 'win32') {
        expect((await fs.stat(filePath)).mode & 0o777).toBe(0o600)
      }
      expect((await store.list()).map(item => item.id)).toEqual(['remote-legacy', 'remote-new'])
    })
  })

  test('drops malformed entries and duplicate ids while keeping valid ones', async () => {
    await withTempFile(async (filePath) => {
      await fs.writeFile(filePath, JSON.stringify({
        version: 99,
        services: [
          { id: 'ok', kind: 'deployed', name: 'Ok', baseUrl: 'http://host:8787/v1', apiKey: 't', createdAt: '' },
          { id: 'ok', kind: 'deployed', name: 'Duplicate', baseUrl: 'http://host:8787/v1', apiKey: 't' },
          { id: 'bad-url', kind: 'openai-compatible', name: 'Bad', baseUrl: 'nope', model: 'm' },
          { id: 'bad-kind', kind: 'other', name: 'Bad', baseUrl: 'http://host', model: 'm' },
          null,
        ],
      }))
      const store = new FileVoiceRemoteServicesStore({ filePath })
      const records = await store.list()
      expect(records).toHaveLength(1)
      expect(records[0]).toMatchObject({ id: 'ok', model: SELF_HOSTED_MODEL_PLACEHOLDER })
    })
  })

  test('reads a corrupt file as empty and moves it aside on the next write', async () => {
    await withTempFile(async (filePath, dir) => {
      await fs.writeFile(filePath, '{ not json')
      const store = new FileVoiceRemoteServicesStore({ filePath })
      expect(await store.list()).toEqual([])

      await store.create({
        id: 'remote-1',
        kind: 'openai-compatible',
        name: 'New',
        baseUrl: 'https://api.test/v1',
        model: 'm',
        createdAt: '2026-01-01T00:00:00.000Z',
      })
      const files = await fs.readdir(dir)
      expect(files.some(name => name.startsWith('voice-remote-services.json.corrupt-'))).toBe(true)
      expect((await store.list()).map(item => item.id)).toEqual(['remote-1'])
    })
  })

  test('returns null / false-shaped results for missing ids', async () => {
    await withTempFile(async (filePath) => {
      const store = new FileVoiceRemoteServicesStore({ filePath })
      expect(await store.update('missing', { name: 'x' })).toBeNull()
      expect(await store.remove('missing')).toBeNull()
    })
  })
})

describe('MemoryVoiceRemoteServicesStore', () => {
  test('supports list/create/update/remove independently of files', async () => {
    const store = new MemoryVoiceRemoteServicesStore()
    await store.create({
      id: 'remote-1',
      kind: 'deployed',
      name: 'One',
      baseUrl: 'http://host:8787/v1',
      model: SELF_HOSTED_MODEL_PLACEHOLDER,
      apiKey: 'token',
      createdAt: 'now',
    })
    expect(await store.list()).toHaveLength(1)
    expect(await store.update('remote-1', { name: 'Two', timeoutMs: 5000 })).toMatchObject({ name: 'Two', timeoutMs: 5000 })
    expect(await store.remove('remote-1')).toMatchObject({ id: 'remote-1' })
    expect(await store.list()).toEqual([])
  })
})

describe('voice remote services file (persistence)', () => {
  const fixture = path.join(import.meta.dir, '__fixtures__', 'voice-remote-services.v1.json')

  test('reads an old fixture with unknown fields and keeps them across a write', async () => {
    await withTempFile(async (filePath) => {
      await fs.copyFile(fixture, filePath)
      const store = new FileVoiceRemoteServicesStore({ filePath })
      const [legacy] = await store.list()
      expect(legacy).toMatchObject({
        id: 'remote-legacy',
        name: 'Legacy OpenAI',
        apiKey: 'sk-legacy',
        legacyFlag: true,
      })

      await store.update('remote-legacy', { name: 'Updated Legacy' })
      const saved = JSON.parse(await fs.readFile(filePath, 'utf-8'))
      expect(saved.version).toBe(VOICE_REMOTE_SERVICES_VERSION)
      expect(saved.legacyNote).toBe('preserve me')
      expect(saved.services[0]).toMatchObject({
        id: 'remote-legacy',
        name: 'Updated Legacy',
        apiKey: 'sk-legacy',
        legacyFlag: true,
      })
    })
  })
})
