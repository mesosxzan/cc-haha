import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settingsApi } from '@/api/settings'
import { themesApi } from '@/api/themes'
import { useCustomThemeStore } from '@/stores/customThemeStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { H5GeneralSettings } from './H5GeneralSettings'

function controls() {
  const input = screen.getByTestId('message-size-limit-input')
  const row = input.closest('[data-testid="message-size-limit-setting"]') as HTMLElement
  return { input, save: within(row).getByTestId('message-size-limit-save'), row }
}

describe('H5 general settings message size limit', () => {
  beforeEach(() => {
    useSettingsStore.setState(useSettingsStore.getInitialState(), true)
    useSettingsStore.setState({ locale: 'zh', maxMessageSizeMb: null })
    useCustomThemeStore.setState({ themes: [], loaded: true, loading: false })
    vi.spyOn(themesApi, 'getAll').mockResolvedValue({
      themes: [], state: { schemaVersion: 1, activeCustomThemeId: null, lightCustomThemeId: null, darkCustomThemeId: null },
      preview: null, canUndoPreview: false, revision: 0,
    })
    vi.spyOn(settingsApi, 'updateUser').mockResolvedValue({ ok: true })
    vi.spyOn(useSettingsStore.getState(), 'fetchAll').mockResolvedValue()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useSettingsStore.setState(useSettingsStore.getInitialState(), true)
    useCustomThemeStore.setState(useCustomThemeStore.getInitialState(), true)
  })

  it('saves a custom limit through the user settings patch and refetches', async () => {
    render(<H5GeneralSettings />)
    const { input, save } = controls()
    expect(input).toHaveValue('')
    expect(input).toHaveAttribute('placeholder', '50（默认）')
    fireEvent.change(input, { target: { value: '2' } })
    fireEvent.click(save)
    await waitFor(() => expect(save).not.toBeDisabled())
    expect(settingsApi.updateUser).toHaveBeenCalledExactlyOnceWith({ maxMessageSizeMb: 2 })
    expect(useSettingsStore.getState().fetchAll).toHaveBeenCalled()
  })

  it('restores the default when the field is cleared', async () => {
    useSettingsStore.setState({ maxMessageSizeMb: 2 })
    render(<H5GeneralSettings />)
    const { input, save } = controls()
    expect(input).toHaveValue('2')
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(save)
    await waitFor(() => expect(save).not.toBeDisabled())
    expect(settingsApi.updateUser).toHaveBeenCalledExactlyOnceWith({ maxMessageSizeMb: null })
  })

  it.each(['0', '65', 'abc', '1.5'])('keeps the invalid draft %s and does not submit it', async invalid => {
    useSettingsStore.setState({ maxMessageSizeMb: 8 })
    render(<H5GeneralSettings />)
    const { input, save, row } = controls()
    fireEvent.change(input, { target: { value: invalid } })
    fireEvent.click(save)
    expect(input).toHaveValue(invalid)
    expect(within(row).getByRole('alert')).toHaveTextContent('请输入 1–64 的整数，或留空使用默认 50 MB。')
    expect(settingsApi.updateUser).not.toHaveBeenCalled()
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(8)
  })

  it('surfaces the shared save failure banner when the patch is rejected', async () => {
    vi.mocked(settingsApi.updateUser).mockRejectedValueOnce(new Error('fixture write failed'))
    render(<H5GeneralSettings />)
    const { input, save } = controls()
    fireEvent.change(input, { target: { value: '4' } })
    fireEvent.click(save)
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(useSettingsStore.getState().fetchAll).not.toHaveBeenCalled()
  })
})
