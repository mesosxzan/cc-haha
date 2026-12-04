import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settingsApi } from '../api/settings'
import { modelsApi } from '../api/models'
import { h5AccessApi } from '../api/h5Access'
import { tracesApi } from '../api/traces'
import { USER_MESSAGE_MAX_BYTES } from '../lib/userMessageBudget'
import type { UserSettings } from '../types/settings'
import { selectMessageLimitBytes, useSettingsStore } from './settingsStore'

const invalidLimits = [0, -1, 1.5, 65, '8', Number.NaN, Infinity, true, {}]

describe('settingsStore message size limit', () => {
  beforeEach(() => {
    useSettingsStore.setState(useSettingsStore.getInitialState(), true)
    vi.spyOn(settingsApi, 'getPermissionMode').mockResolvedValue({ mode: 'default' })
    vi.spyOn(settingsApi, 'getUser').mockResolvedValue({})
    vi.spyOn(settingsApi, 'updateUser').mockResolvedValue({ ok: true })
    vi.spyOn(modelsApi, 'list').mockResolvedValue({ models: [], provider: null })
    vi.spyOn(modelsApi, 'getCurrent').mockResolvedValue({ model: { id: 'fixture', name: 'Fixture', description: '', context: '' } })
    vi.spyOn(modelsApi, 'getEffort').mockResolvedValue({ level: 'low', available: ['low'] })
    vi.spyOn(h5AccessApi, 'get').mockResolvedValue({ settings: { enabled: false } } as Awaited<ReturnType<typeof h5AccessApi.get>>)
    vi.spyOn(tracesApi, 'getSettings').mockResolvedValue({ enabled: true, storageDir: '' })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useSettingsStore.setState(useSettingsStore.getInitialState(), true)
  })

  it('reads old settings without the field as the built-in default and never writes back', async () => {
    const oldSettings = { env: { FIXTURE_ENV: 'keep' }, unknownFuturePreference: { keep: true } }
    vi.mocked(settingsApi.getUser).mockResolvedValue(oldSettings)

    await useSettingsStore.getState().fetchAll()

    expect(useSettingsStore.getState().maxMessageSizeMb).toBeNull()
    expect(selectMessageLimitBytes(useSettingsStore.getState())).toBe(USER_MESSAGE_MAX_BYTES)
    expect(settingsApi.updateUser).not.toHaveBeenCalled()
    expect(oldSettings).toEqual({ env: { FIXTURE_ENV: 'keep' }, unknownFuturePreference: { keep: true } })
  })

  it.each([null, 1, 50, 64])('hydrates a valid saved limit %s', async limit => {
    vi.mocked(settingsApi.getUser).mockResolvedValue({ maxMessageSizeMb: limit })
    await useSettingsStore.getState().fetchAll()
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(limit)
    expect(selectMessageLimitBytes(useSettingsStore.getState())).toBe(
      limit === null ? USER_MESSAGE_MAX_BYTES : limit * 1024 * 1024,
    )
  })

  it.each(invalidLimits)('normalizes an invalid saved limit %s to the default', async limit => {
    vi.mocked(settingsApi.getUser).mockResolvedValue({ maxMessageSizeMb: limit } as UserSettings)
    await useSettingsStore.getState().fetchAll()
    expect(useSettingsStore.getState().maxMessageSizeMb).toBeNull()
    expect(settingsApi.updateUser).not.toHaveBeenCalled()
  })

  it('persists a custom limit, reloads it, and restores the default using only the independent field', async () => {
    const persisted: UserSettings = { env: { FIXTURE_ENV: 'keep' }, unknownFuturePreference: true }
    vi.mocked(settingsApi.getUser).mockImplementation(async () => ({ ...persisted }))
    vi.mocked(settingsApi.updateUser).mockImplementation(async patch => {
      Object.assign(persisted, patch)
      return { ok: true }
    })

    await useSettingsStore.getState().setMaxMessageSizeMb(4)
    expect(selectMessageLimitBytes(useSettingsStore.getState())).toBe(4 * 1024 * 1024)
    useSettingsStore.setState(useSettingsStore.getInitialState(), true)
    await useSettingsStore.getState().fetchAll()
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(4)

    await useSettingsStore.getState().setMaxMessageSizeMb(null)
    expect(useSettingsStore.getState().maxMessageSizeMb).toBeNull()
    expect(vi.mocked(settingsApi.updateUser).mock.calls).toEqual([
      [{ maxMessageSizeMb: 4 }], [{ maxMessageSizeMb: null }],
    ])
    expect(persisted).toEqual({ env: { FIXTURE_ENV: 'keep' }, unknownFuturePreference: true, maxMessageSizeMb: null })
  })

  it.each([null, 8])('rolls back and rethrows when saving from %s fails', async previous => {
    const failure = new Error('fixture disk unavailable')
    vi.mocked(settingsApi.updateUser).mockRejectedValueOnce(failure)
    useSettingsStore.setState({ maxMessageSizeMb: previous })
    const next = previous === null ? 8 : null
    const saving = useSettingsStore.getState().setMaxMessageSizeMb(next)
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(next)
    await expect(saving).rejects.toBe(failure)
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(previous)
  })

  it.each([...invalidLimits, undefined])('rejects invalid setter input %s without submitting or mutating state', async limit => {
    useSettingsStore.setState({ maxMessageSizeMb: 8 })
    await expect(useSettingsStore.getState().setMaxMessageSizeMb(limit as number)).rejects.toThrow()
    expect(settingsApi.updateUser).not.toHaveBeenCalled()
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(8)
  })
})
