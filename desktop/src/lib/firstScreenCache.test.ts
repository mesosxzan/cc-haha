import { beforeEach, describe, expect, it } from 'vitest'
import {
  FIRST_SCREEN_CACHE_STORAGE_KEY,
  FIRST_SCREEN_CACHE_VERSION,
  firstScreenCacheAllowsImmediateShell,
  hydrateFirstScreenCache,
  parseFirstScreenCache,
  readFirstScreenCache,
  writeFirstScreenSessionList,
  writeFirstScreenSettings,
  type FirstScreenSettingsSnapshot,
} from './firstScreenCache'
import { useSessionStore } from '../stores/sessionStore'
import { useSessionRuntimeStore } from '../stores/sessionRuntimeStore'
import { useSettingsStore } from '../stores/settingsStore'
import { useServerConnectionStore } from '../stores/serverConnectionStore'
import type { SessionListItem } from '../types/session'

function makeSession(id: string): SessionListItem {
  return {
    id,
    title: `Session ${id}`,
    createdAt: '2026-12-01T00:00:00.000Z',
    modifiedAt: '2026-12-01T01:00:00.000Z',
    messageCount: 3,
    projectPath: '/workspace/project',
    projectRoot: '/workspace/project',
    workDir: '/workspace/project',
    workDirExists: true,
    runtimeProviderId: null,
    runtimeModelId: 'claude-opus-5-5',
  }
}

const settingsSnapshot: FirstScreenSettingsSnapshot = {
  permissionMode: 'default',
  currentModel: {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    description: 'Most capable',
    context: '200K',
  },
  availableModels: [],
  activeProviderName: 'Claude Official',
  effortLevel: 'high',
  thinkingEnabled: true,
  fastMode: false,
  chatSendBehavior: 'enter',
  responseLanguage: 'zh',
}

beforeEach(() => {
  localStorage.clear()
  useServerConnectionStore.setState({ activeProfileId: 'local', activeMode: 'local' })
  useSessionStore.setState({
    sessions: [],
    projectSessionTotals: {},
    projectArchivedTotals: {},
    isLoading: false,
    error: null,
  })
  useSettingsStore.setState({ currentModel: null, availableModels: [], activeProviderName: null })
})

describe('parseFirstScreenCache', () => {
  it('rejects junk, foreign versions and incomplete documents', () => {
    expect(parseFirstScreenCache(null)).toBeNull()
    expect(parseFirstScreenCache('not json')).toBeNull()
    expect(parseFirstScreenCache(JSON.stringify({ version: 999, profileId: 'local', sessions: [] }))).toBeNull()
    expect(parseFirstScreenCache(JSON.stringify({ version: FIRST_SCREEN_CACHE_VERSION, sessions: [] }))).toBeNull()
    expect(parseFirstScreenCache(JSON.stringify({
      version: FIRST_SCREEN_CACHE_VERSION,
      profileId: 'local',
      savedAt: 1,
      sessions: 'nope',
    }))).toBeNull()
  })

  it('drops invalid session rows but keeps valid ones', () => {
    const doc = parseFirstScreenCache(JSON.stringify({
      version: FIRST_SCREEN_CACHE_VERSION,
      profileId: 'local',
      savedAt: 1,
      sessions: [makeSession('a'), { id: 'broken' }, null],
      projectSessionTotals: { '/workspace/project': 1 },
      projectArchivedTotals: {},
      settings: null,
    }))
    expect(doc?.sessions.map((session) => session.id)).toEqual(['a'])
    expect(doc?.projectSessionTotals).toEqual({ '/workspace/project': 1 })
  })

  it('caps the cached row count so a huge rendered list cannot exhaust localStorage', () => {
    const sessions = Array.from({ length: 400 }, (_, index) => makeSession(`s-${index}`))
    writeFirstScreenSessionList(sessions, {}, {})
    expect(readFirstScreenCache()?.sessions).toHaveLength(300)
  })
})

describe('profile scoping', () => {
  it('starts a fresh document when the active profile changed instead of mixing servers', () => {
    writeFirstScreenSessionList([makeSession('local-row')], {}, {})
    useServerConnectionStore.setState({ activeProfileId: 'srv-remote', activeMode: 'remote' })
    writeFirstScreenSessionList([makeSession('remote-row')], {}, {})
    const doc = readFirstScreenCache()
    expect(doc?.profileId).toBe('srv-remote')
    expect(doc?.sessions.map((session) => session.id)).toEqual(['remote-row'])
  })

  it('never hydrates a remote profile cache into a local startup', () => {
    useServerConnectionStore.setState({ activeProfileId: 'srv-remote', activeMode: 'remote' })
    writeFirstScreenSessionList([makeSession('remote-row')], {}, {})
    useServerConnectionStore.setState({ activeProfileId: 'local', activeMode: 'local' })
    expect(hydrateFirstScreenCache()).toBe(false)
    expect(useSessionStore.getState().sessions).toEqual([])
    expect(firstScreenCacheAllowsImmediateShell()).toBe(false)
  })

  it('allows the immediate shell with no cache or a local cache', () => {
    expect(firstScreenCacheAllowsImmediateShell()).toBe(true)
    writeFirstScreenSessionList([makeSession('a')], {}, {})
    expect(firstScreenCacheAllowsImmediateShell()).toBe(true)
  })
})

describe('hydrateFirstScreenCache', () => {
  it('applies cached sidebar rows, totals and runtime selections before first render', () => {
    writeFirstScreenSessionList(
      [makeSession('cached-1')],
      { '/workspace/project': 4 },
      { '/workspace/project': 1 },
    )
    expect(hydrateFirstScreenCache()).toBe(true)
    const state = useSessionStore.getState()
    expect(state.sessions.map((session) => session.id)).toEqual(['cached-1'])
    expect(state.projectSessionTotals).toEqual({ '/workspace/project': 4 })
    expect(state.projectArchivedTotals).toEqual({ '/workspace/project': 1 })
    expect(useSessionRuntimeStore.getState().selections['cached-1']).toMatchObject({
      providerId: null,
      modelId: 'claude-opus-5-5',
    })
  })

  it('applies the safe settings subset and never persists credentials', () => {
    writeFirstScreenSettings(settingsSnapshot)
    const raw = localStorage.getItem(FIRST_SCREEN_CACHE_STORAGE_KEY)!
    expect(raw).not.toContain('h5Access')
    expect(raw).not.toContain('token')
    expect(hydrateFirstScreenCache()).toBe(true)
    const settings = useSettingsStore.getState()
    expect(settings.currentModel?.id).toBe('claude-opus-5-5')
    expect(settings.activeProviderName).toBe('Claude Official')
    expect(settings.effortLevel).toBe('high')
    expect(settings.responseLanguage).toBe('zh')
    // The credential-bearing slice keeps its untouched default.
    expect(settings.h5Access.token).toBeNull()
  })

  it('returns false when nothing is cached', () => {
    expect(hydrateFirstScreenCache()).toBe(false)
  })
})
