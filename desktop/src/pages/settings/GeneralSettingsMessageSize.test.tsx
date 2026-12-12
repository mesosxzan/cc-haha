import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settingsApi } from '@/api/settings'
import * as desktopNotifications from '@/lib/desktopNotifications'
import { useOpenTargetStore } from '@/stores/openTargetStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { GeneralSettings } from './GeneralSettings'

function controls() {
  const input = screen.getByTestId('message-size-limit-input')
  const row = input.closest('[data-testid="message-size-limit-setting"]') as HTMLElement
  return { input, save: within(row).getByTestId('message-size-limit-save') }
}

/**
 * The General page is tabbed; the message-size row lives in the Workflow tab,
 * so it is inside a `hidden` panel until that tab is selected. Roles only
 * resolve once the panel is visible.
 */
function renderGeneral() {
  const view = render(<GeneralSettings />)
  fireEvent.click(screen.getByTestId('general-tab-workflow'))
  return view
}

describe('General settings message size limit', () => {
  beforeEach(() => {
    useSettingsStore.setState({
      locale: 'zh',
      maxMessageSizeMb: null,
      fetchOutputStyles: async () => {},
      fetchAppMode: async () => {},
    })
    useOpenTargetStore.setState({ ensureTargets: async () => {} })
    vi.spyOn(settingsApi, 'updateUser').mockResolvedValue({ ok: true })
    vi.spyOn(desktopNotifications, 'getDesktopNotificationPermission').mockResolvedValue('default')
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    useSettingsStore.setState(useSettingsStore.getInitialState(), true)
    useOpenTargetStore.setState(useOpenTargetStore.getInitialState(), true)
  })

  it('defaults to 50 MB, explains the range, and saves a custom limit then the default', async () => {
    renderGeneral()
    const { input, save } = controls()
    expect(input).toHaveValue('')
    expect(input).toHaveAttribute('inputmode', 'numeric')
    expect(input).toHaveAttribute('placeholder', '50（默认）')
    expect(screen.getByText(/默认 50 MB，可配置 1–64 MB/)).toHaveTextContent('留空保存即恢复默认')

    fireEvent.change(input, { target: { value: '8' } })
    expect(settingsApi.updateUser).not.toHaveBeenCalled()
    fireEvent.click(save)
    await waitFor(() => expect(save).not.toBeDisabled())
    expect(settingsApi.updateUser).toHaveBeenLastCalledWith({ maxMessageSizeMb: 8 })
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(8)
    expect(input).toHaveValue('8')

    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(save)
    await waitFor(() => expect(save).not.toBeDisabled())
    expect(settingsApi.updateUser).toHaveBeenLastCalledWith({ maxMessageSizeMb: null })
    expect(useSettingsStore.getState().maxMessageSizeMb).toBeNull()
    expect(input).toHaveValue('')
    expect(settingsApi.updateUser).toHaveBeenCalledTimes(2)
  })

  it('hydrates the field when settings arrive after mount', async () => {
    renderGeneral()
    await act(async () => {
      useSettingsStore.setState({ maxMessageSizeMb: 16 })
    })
    expect(controls().input).toHaveValue('16')
  })

  it.each(['0', '-1', '1.5', '65', 'abc', '1e3'])('preserves the invalid draft %s and does not submit it', async invalid => {
    useSettingsStore.setState({ maxMessageSizeMb: 6 })
    renderGeneral()
    const { input, save } = controls()
    fireEvent.change(input, { target: { value: invalid } })
    fireEvent.click(save)

    expect(input).toHaveValue(invalid)
    expect(within(input.closest('[data-testid="message-size-limit-setting"]') as HTMLElement).getByRole('alert'))
      .toHaveTextContent('请输入 1–64 的整数，或留空使用默认 50 MB。')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(settingsApi.updateUser).not.toHaveBeenCalled()
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(6)

    fireEvent.change(input, { target: { value: '9' } })
    expect(within(input.closest('[data-testid="message-size-limit-setting"]') as HTMLElement).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('disables editing during save, shows failure, rolls back, and allows retry', async () => {
    let reject!: (error: Error) => void
    vi.mocked(settingsApi.updateUser).mockImplementationOnce(() => new Promise((_resolve, rejectSave) => { reject = rejectSave }))
    useSettingsStore.setState({ maxMessageSizeMb: 4 })
    renderGeneral()
    const { input, save } = controls()
    fireEvent.change(input, { target: { value: '12' } })
    fireEvent.click(save)
    expect(input).toBeDisabled()
    expect(save).toBeDisabled()
    reject(new Error('fixture write failed'))

    await waitFor(() => expect(within(input.closest('[data-testid="message-size-limit-setting"]') as HTMLElement).getByRole('alert'))
      .toHaveTextContent('消息大小上限保存失败，请重试。'))
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(4)
    expect(input).not.toBeDisabled()
    expect(save).not.toBeDisabled()
    fireEvent.change(input, { target: { value: '12' } })
    fireEvent.click(save)
    await waitFor(() => expect(save).not.toBeDisabled())
    expect(useSettingsStore.getState().maxMessageSizeMb).toBe(12)
  })
})
