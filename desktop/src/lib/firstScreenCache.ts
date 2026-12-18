import type { SessionListItem } from '../types/session'
import type {
  ChatSendBehavior,
  EffortLevel,
  ModelInfo,
  PermissionMode,
} from '../types/settings'
import { LOCAL_SERVER_PROFILE_ID } from './desktopHost/serverProfileConfiguration'
import { useServerConnectionStore } from '../stores/serverConnectionStore'
import { useSessionStore } from '../stores/sessionStore'
import { useSessionRuntimeStore } from '../stores/sessionRuntimeStore'
import { useSettingsStore } from '../stores/settingsStore'

/**
 * Last-rendered first screen (sidebar session list + safe settings subset),
 * persisted so the next launch can paint real data before the local sidecar
 * is healthy. Scoped by server profile: a remote profile's rows must never
 * hydrate a local startup, and vice versa.
 *
 * Never store credentials here — the settings snapshot deliberately excludes
 * `h5Access` and anything else token-bearing.
 */
export const FIRST_SCREEN_CACHE_STORAGE_KEY = 'cc-haha-first-screen-cache'
export const FIRST_SCREEN_CACHE_VERSION = 1
const MAX_CACHED_SESSIONS = 300

export type FirstScreenSettingsSnapshot = {
  permissionMode: PermissionMode
  currentModel: ModelInfo | null
  availableModels: ModelInfo[]
  activeProviderName: string | null
  effortLevel: EffortLevel
  thinkingEnabled: boolean
  fastMode: boolean
  chatSendBehavior: ChatSendBehavior
  responseLanguage: string
}

export type FirstScreenCacheDocument = {
  version: typeof FIRST_SCREEN_CACHE_VERSION
  savedAt: number
  profileId: string
  sessions: SessionListItem[]
  projectSessionTotals: Record<string, number>
  projectArchivedTotals: Record<string, number>
  settings: FirstScreenSettingsSnapshot | null
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function getStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isSessionRow(value: unknown): value is SessionListItem {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.title === 'string' &&
    typeof value.createdAt === 'string' &&
    typeof value.modifiedAt === 'string' &&
    typeof value.messageCount === 'number' &&
    typeof value.projectPath === 'string' &&
    (value.workDir === null || typeof value.workDir === 'string') &&
    typeof value.workDirExists === 'boolean'
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'number')
}

function isModelInfo(value: unknown): value is ModelInfo {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.description === 'string' &&
    typeof value.context === 'string'
}

function parseSettingsSnapshot(value: unknown): FirstScreenSettingsSnapshot | null {
  if (!isRecord(value)) return null
  if (typeof value.permissionMode !== 'string') return null
  if (value.currentModel !== null && !isModelInfo(value.currentModel)) return null
  if (!Array.isArray(value.availableModels) || !value.availableModels.every(isModelInfo)) return null
  if (value.activeProviderName !== null && typeof value.activeProviderName !== 'string') return null
  if (typeof value.effortLevel !== 'string') return null
  if (typeof value.thinkingEnabled !== 'boolean' || typeof value.fastMode !== 'boolean') return null
  if (typeof value.chatSendBehavior !== 'string' || typeof value.responseLanguage !== 'string') return null
  return value as unknown as FirstScreenSettingsSnapshot
}

/** Parse and validate a stored document; invalid or foreign-version data reads as absent. */
export function parseFirstScreenCache(raw: string | null): FirstScreenCacheDocument | null {
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(parsed) || parsed.version !== FIRST_SCREEN_CACHE_VERSION) return null
  if (typeof parsed.profileId !== 'string' || !parsed.profileId) return null
  if (typeof parsed.savedAt !== 'number') return null
  if (!Array.isArray(parsed.sessions)) return null
  const sessions = parsed.sessions.filter(isSessionRow).slice(0, MAX_CACHED_SESSIONS)
  return {
    version: FIRST_SCREEN_CACHE_VERSION,
    savedAt: parsed.savedAt,
    profileId: parsed.profileId,
    sessions,
    projectSessionTotals: isNumberRecord(parsed.projectSessionTotals) ? parsed.projectSessionTotals : {},
    projectArchivedTotals: isNumberRecord(parsed.projectArchivedTotals) ? parsed.projectArchivedTotals : {},
    settings: parseSettingsSnapshot(parsed.settings),
  }
}

export function readFirstScreenCache(storage: StorageLike | null = getStorage()): FirstScreenCacheDocument | null {
  if (!storage) return null
  try {
    return parseFirstScreenCache(storage.getItem(FIRST_SCREEN_CACHE_STORAGE_KEY))
  } catch {
    return null
  }
}

function writeDocument(next: FirstScreenCacheDocument, storage: StorageLike | null): void {
  if (!storage) return
  try {
    storage.setItem(FIRST_SCREEN_CACHE_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Quota or privacy-mode failures must never break a live refresh.
  }
}

function emptyDocument(profileId: string): FirstScreenCacheDocument {
  return {
    version: FIRST_SCREEN_CACHE_VERSION,
    savedAt: Date.now(),
    profileId,
    sessions: [],
    projectSessionTotals: {},
    projectArchivedTotals: {},
    settings: null,
  }
}

/**
 * The current document for the active profile. A profile switch starts a fresh
 * document instead of merging another server's rows into this one.
 */
function currentDocument(storage: StorageLike | null): FirstScreenCacheDocument {
  const profileId = useServerConnectionStore.getState().activeProfileId
  const existing = readFirstScreenCache(storage)
  return existing && existing.profileId === profileId ? existing : emptyDocument(profileId)
}

export function writeFirstScreenSessionList(
  sessions: SessionListItem[],
  projectSessionTotals: Record<string, number>,
  projectArchivedTotals: Record<string, number>,
  storage: StorageLike | null = getStorage(),
): void {
  const next = currentDocument(storage)
  next.savedAt = Date.now()
  next.sessions = sessions.slice(0, MAX_CACHED_SESSIONS)
  next.projectSessionTotals = projectSessionTotals
  next.projectArchivedTotals = projectArchivedTotals
  writeDocument(next, storage)
}

export function writeFirstScreenSettings(
  settings: FirstScreenSettingsSnapshot,
  storage: StorageLike | null = getStorage(),
): void {
  const next = currentDocument(storage)
  next.savedAt = Date.now()
  next.settings = settings
  writeDocument(next, storage)
}

/**
 * Whether the desktop shell may paint before the server bootstrap finishes.
 * A cache written by a remote profile means the last session was remote: keep
 * the startup gate until `hydrateFromHost` reveals the active mode, so local
 * rows never flash on a remote startup.
 */
export function firstScreenCacheAllowsImmediateShell(
  storage: StorageLike | null = getStorage(),
): boolean {
  const cache = readFirstScreenCache(storage)
  return !cache || cache.profileId === LOCAL_SERVER_PROFILE_ID
}

/**
 * Synchronously hydrate stores from the local-profile cache before the first
 * React render. Returns whether cached data was applied. Server responses
 * later overwrite everything here; pins already hydrate from their own key.
 */
export function hydrateFirstScreenCache(storage: StorageLike | null = getStorage()): boolean {
  const cache = readFirstScreenCache(storage)
  if (!cache || cache.profileId !== LOCAL_SERVER_PROFILE_ID) return false
  if (cache.sessions.length > 0) {
    useSessionStore.setState({
      sessions: cache.sessions,
      projectSessionTotals: cache.projectSessionTotals,
      projectArchivedTotals: cache.projectArchivedTotals,
    })
    useSessionRuntimeStore.getState().syncFromSessions(cache.sessions)
  }
  if (cache.settings) {
    useSettingsStore.setState({ ...cache.settings })
  }
  return cache.sessions.length > 0 || cache.settings !== null
}
