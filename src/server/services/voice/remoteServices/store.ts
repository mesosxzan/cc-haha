/**
 * User-configured remote speech services (OpenAI-compatible endpoints and
 * self-hosted workers). Stored in `<cc-haha>/voice-remote-services.json`:
 *   { version: 1, services: [{ id, kind, name, baseUrl, model, apiKey?, timeoutMs?, createdAt }] }
 *
 * The API key is a deployment secret: it lives only in this 0600 file and is
 * never returned by the API or included in the voice catalog. Writes are
 * serialized per file and atomic (tmp + rename); unknown top-level and
 * per-entry fields survive every write. An unparsable file reads as empty and
 * is moved aside on the next write rather than overwritten.
 */
import { randomBytes } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { ApiError } from '../../../middleware/errorHandler.js'
import { getCcHahaDir } from '../../../../utils/envUtils.js'
import type { VoiceRemoteServiceKind } from '../types.js'

export const VOICE_REMOTE_SERVICES_FILE_NAME = 'voice-remote-services.json'
export const VOICE_REMOTE_SERVICES_VERSION = 1
export const MAX_VOICE_REMOTE_SERVICES = 20
export const MAX_REMOTE_SERVICE_ID_LENGTH = 80
export const MAX_REMOTE_SERVICE_NAME_LENGTH = 80
export const MAX_REMOTE_SERVICE_URL_LENGTH = 2048
export const MAX_REMOTE_SERVICE_MODEL_LENGTH = 200
export const MAX_REMOTE_SERVICE_API_KEY_LENGTH = 4096
export const MIN_REMOTE_SERVICE_TIMEOUT_MS = 1000
export const MAX_REMOTE_SERVICE_TIMEOUT_MS = 600_000
/** The worker ignores `model`; self-hosted services still need a non-empty form field. */
export const SELF_HOSTED_MODEL_PLACEHOLDER = 'self-hosted'

export interface StoredVoiceRemoteService {
  id: string
  kind: VoiceRemoteServiceKind
  name: string
  baseUrl: string
  model: string
  apiKey?: string
  timeoutMs?: number
  createdAt: string
}

type StoredEntry = StoredVoiceRemoteService & Record<string, unknown>
type Extra = Record<string, unknown>

interface StoredFile {
  extra: Extra
  services: StoredEntry[]
  corrupt: boolean
}

export interface VoiceRemoteServiceFields {
  kind: VoiceRemoteServiceKind
  name: string
  baseUrl: string
  model: string
  apiKey?: string
  timeoutMs?: number
}

export interface VoiceRemoteServicesStore {
  list(): Promise<StoredVoiceRemoteService[]>
  create(record: StoredVoiceRemoteService): Promise<void>
  update(id: string, patch: Partial<Omit<StoredVoiceRemoteService, 'id' | 'createdAt'>>): Promise<StoredVoiceRemoteService | null>
  remove(id: string): Promise<StoredVoiceRemoteService | null>
}

export function isVoiceRemoteServiceKind(value: unknown): value is VoiceRemoteServiceKind {
  return value === 'openai-compatible' || value === 'deployed' || value === 'dashscope'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function errnoCode(error: unknown): string | undefined {
  return isRecord(error) && typeof error.code === 'string' ? error.code : undefined
}

function normalizeName(value: unknown, label = 'name'): string | null {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return null
  const name = value.trim().replace(/\s+/gu, ' ')
  const length = [...name].length
  if (length < 1 || length > MAX_REMOTE_SERVICE_NAME_LENGTH) return null
  return name
}

function normalizeBaseUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_REMOTE_SERVICE_URL_LENGTH) return null
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.search || url.hash) return null
  return trimmed.replace(/\/+$/, '')
}

function normalizeModel(value: unknown): string | null {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return null
  const model = value.trim()
  if (!model || model.length > MAX_REMOTE_SERVICE_MODEL_LENGTH) return null
  return model
}

function normalizeApiKey(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return null
  const key = value.trim()
  if (key.length > MAX_REMOTE_SERVICE_API_KEY_LENGTH) return null
  return key || undefined
}

function normalizeTimeout(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  if (value < MIN_REMOTE_SERVICE_TIMEOUT_MS || value > MAX_REMOTE_SERVICE_TIMEOUT_MS) return null
  return value
}

/** Validates a create / replace payload; throws ApiError 400 with a pointed message. */
export function parseRemoteServiceInput(
  input: unknown,
  existing?: StoredVoiceRemoteService,
): VoiceRemoteServiceFields {
  if (!isRecord(input)) throw ApiError.badRequest('Remote voice service must be an object')

  const kind = input.kind
  if (!isVoiceRemoteServiceKind(kind)) {
    throw ApiError.badRequest('kind must be openai-compatible, deployed or dashscope')
  }
  const name = normalizeName(input.name)
  if (!name) {
    throw ApiError.badRequest(`name must be 1-${MAX_REMOTE_SERVICE_NAME_LENGTH} characters on one line`)
  }
  const baseUrl = normalizeBaseUrl(input.baseUrl)
  if (!baseUrl) {
    throw ApiError.badRequest('baseUrl must be an http(s) URL without query or fragment')
  }

  let model: string | null
  if (kind === 'deployed') {
    const raw = input.model === undefined || input.model === null || input.model === ''
      ? SELF_HOSTED_MODEL_PLACEHOLDER
      : input.model
    model = normalizeModel(raw)
  } else {
    model = normalizeModel(input.model)
  }
  if (!model) throw ApiError.badRequest(`model must be 1-${MAX_REMOTE_SERVICE_MODEL_LENGTH} characters`)

  const parsedKey = normalizeApiKey(input.apiKey)
  if (parsedKey === null) {
    throw ApiError.badRequest(`apiKey must be up to ${MAX_REMOTE_SERVICE_API_KEY_LENGTH} characters on one line`)
  }
  const apiKey = parsedKey ?? existing?.apiKey
  if (kind === 'deployed' && !apiKey) {
    throw ApiError.badRequest('A self-hosted voice service requires an access token (apiKey)')
  }
  if (kind === 'dashscope' && !apiKey) {
    throw ApiError.badRequest('An Alibaba Cloud Bailian service requires an API key (apiKey)')
  }

  const timeoutMs = normalizeTimeout(input.timeoutMs)
  if (timeoutMs === null) {
    throw ApiError.badRequest(
      `timeoutMs must be an integer between ${MIN_REMOTE_SERVICE_TIMEOUT_MS} and ${MAX_REMOTE_SERVICE_TIMEOUT_MS}`,
    )
  }

  return {
    kind,
    name,
    baseUrl,
    model,
    ...(apiKey ? { apiKey } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  }
}

function emptyFile(corrupt = false): StoredFile {
  return { extra: {}, services: [], corrupt }
}

function normalizeStoredEntry(value: unknown): StoredEntry | null {
  if (!isRecord(value)) return null
  const id = typeof value.id === 'string' ? value.id.trim() : ''
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || id.length > MAX_REMOTE_SERVICE_ID_LENGTH) return null
  if (!isVoiceRemoteServiceKind(value.kind)) return null
  const name = normalizeName(value.name)
  const baseUrl = normalizeBaseUrl(value.baseUrl)
  if (!name || !baseUrl) return null
  const model = normalizeModel(value.model) ?? (value.kind === 'deployed' ? SELF_HOSTED_MODEL_PLACEHOLDER : null)
  if (!model) return null
  const { apiKey: rawKey, timeoutMs: rawTimeout, ...rest } = value
  const parsedKey = normalizeApiKey(rawKey)
  if (parsedKey === null) return null
  const timeoutMs = normalizeTimeout(rawTimeout)
  if (timeoutMs === null) return null
  const createdAt = typeof value.createdAt === 'string' && value.createdAt ? value.createdAt : ''
  return {
    ...rest,
    id,
    kind: value.kind,
    name,
    baseUrl,
    model,
    createdAt,
    ...(parsedKey ? { apiKey: parsedKey } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  }
}

function normalizeStoredFile(record: Record<string, unknown>): StoredFile {
  const { version: _version, services, ...extra } = record
  const entries: StoredEntry[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(services) ? services : []) {
    const entry = normalizeStoredEntry(item)
    if (!entry || seen.has(entry.id)) continue
    seen.add(entry.id)
    entries.push(entry)
  }
  return { extra, services: entries, corrupt: false }
}

function serialize(state: StoredFile): string {
  return JSON.stringify({
    ...state.extra,
    version: VOICE_REMOTE_SERVICES_VERSION,
    services: state.services,
  }, null, 2) + '\n'
}

function toRecord(entry: StoredEntry): StoredVoiceRemoteService {
  const { apiKey, timeoutMs, ...rest } = entry
  return {
    id: entry.id,
    kind: entry.kind,
    name: entry.name,
    baseUrl: entry.baseUrl,
    model: entry.model,
    createdAt: entry.createdAt,
    ...(apiKey ? { apiKey } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    // Unknown fields stay on the stored entry and are preserved by writes.
    ...Object.fromEntries(Object.entries(rest).filter(([key]) => !['id', 'kind', 'name', 'baseUrl', 'model', 'createdAt'].includes(key))),
  } as StoredVoiceRemoteService
}

/** Every mutation of one file runs after the previous one finished. */
const fileLocks = new Map<string, Promise<unknown>>()

function withFileLock<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const previous = fileLocks.get(filePath) ?? Promise.resolve()
  const run = previous.then(task, task)
  const settled = run.then(() => {}, () => {})
  fileLocks.set(filePath, settled)
  void settled.then(() => {
    if (fileLocks.get(filePath) === settled) fileLocks.delete(filePath)
  })
  return run
}

export function defaultVoiceRemoteServicesPath(): string {
  return path.join(getCcHahaDir(), VOICE_REMOTE_SERVICES_FILE_NAME)
}

export class FileVoiceRemoteServicesStore implements VoiceRemoteServicesStore {
  private readonly resolvePath: () => string

  constructor(options: { filePath?: string | (() => string) } = {}) {
    const { filePath } = options
    this.resolvePath = typeof filePath === 'function'
      ? filePath
      : filePath ? () => filePath : defaultVoiceRemoteServicesPath
  }

  private async load(filePath: string): Promise<StoredFile> {
    let text: string
    try {
      text = await fs.readFile(filePath, 'utf-8')
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') return emptyFile()
      throw ApiError.internal(`Failed to read remote voice services: ${error instanceof Error ? error.message : String(error)}`)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return emptyFile(true)
    }
    return isRecord(parsed) ? normalizeStoredFile(parsed) : emptyFile(true)
  }

  private async save(filePath: string, state: StoredFile): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
    if (state.corrupt) {
      try {
        await fs.rename(filePath, `${filePath}.corrupt-${Date.now()}`)
      } catch (error) {
        if (errnoCode(error) !== 'ENOENT') throw error
      }
      state.corrupt = false
    }
    const tmpFile = `${filePath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
    try {
      await fs.writeFile(tmpFile, serialize(state), { encoding: 'utf-8', mode: 0o600 })
      await fs.rename(tmpFile, filePath)
    } catch (error) {
      await fs.unlink(tmpFile).catch(() => {})
      throw ApiError.internal(`Failed to write remote voice services: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private mutate<T>(change: (state: StoredFile) => T): Promise<T> {
    const filePath = this.resolvePath()
    return withFileLock(filePath, async () => {
      const state = await this.load(filePath)
      const result = change(state)
      await this.save(filePath, state)
      return result
    })
  }

  async list(): Promise<StoredVoiceRemoteService[]> {
    const state = await this.load(this.resolvePath())
    return state.services.map(toRecord)
  }

  create(record: StoredVoiceRemoteService): Promise<void> {
    return this.mutate((state) => {
      if (state.services.some(entry => entry.id === record.id)) {
        throw ApiError.conflict(`Remote voice service already exists: ${record.id}`)
      }
      state.services.push({ ...record })
    })
  }

  update(
    id: string,
    patch: Partial<Omit<StoredVoiceRemoteService, 'id' | 'createdAt'>>,
  ): Promise<StoredVoiceRemoteService | null> {
    return this.mutate((state) => {
      const index = state.services.findIndex(entry => entry.id === id)
      if (index < 0) return null
      const current = state.services[index]!
      const next: StoredEntry = { ...current, ...patch }
      // An explicit undefined clears optional keys instead of leaving stale values.
      if (!('apiKey' in patch) && !current.apiKey) delete next.apiKey
      if (!next.apiKey) delete next.apiKey
      if (next.timeoutMs === undefined) delete next.timeoutMs
      state.services[index] = next
      return toRecord(next)
    })
  }

  remove(id: string): Promise<StoredVoiceRemoteService | null> {
    return this.mutate((state) => {
      const index = state.services.findIndex(entry => entry.id === id)
      if (index < 0) return null
      const [removed] = state.services.splice(index, 1)
      return removed ? toRecord(removed) : null
    })
  }
}

/** In-memory store for tests and for VoiceService instances without a file store. */
export class MemoryVoiceRemoteServicesStore implements VoiceRemoteServicesStore {
  private services: StoredVoiceRemoteService[]

  constructor(initial: StoredVoiceRemoteService[] = []) {
    this.services = initial.map(record => ({ ...record }))
  }

  async list(): Promise<StoredVoiceRemoteService[]> {
    return this.services.map(record => ({ ...record }))
  }

  async create(record: StoredVoiceRemoteService): Promise<void> {
    if (this.services.some(entry => entry.id === record.id)) {
      throw ApiError.conflict(`Remote voice service already exists: ${record.id}`)
    }
    this.services.push({ ...record })
  }

  async update(
    id: string,
    patch: Partial<Omit<StoredVoiceRemoteService, 'id' | 'createdAt'>>,
  ): Promise<StoredVoiceRemoteService | null> {
    const index = this.services.findIndex(entry => entry.id === id)
    if (index < 0) return null
    const next = { ...this.services[index]!, ...patch }
    if (!next.apiKey) delete next.apiKey
    if (next.timeoutMs === undefined) delete next.timeoutMs
    this.services[index] = next
    return { ...next }
  }

  async remove(id: string): Promise<StoredVoiceRemoteService | null> {
    const index = this.services.findIndex(entry => entry.id === id)
    if (index < 0) return null
    const [removed] = this.services.splice(index, 1)
    return removed ? { ...removed } : null
  }
}
