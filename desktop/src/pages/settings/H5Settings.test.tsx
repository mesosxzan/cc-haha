import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { H5Settings, H5SettingsShellContext, type H5SettingsSubpage } from './H5Settings'
import { Settings } from '../Settings'
import { ProviderSettings } from './ProviderSettings'
import { useUIStore } from '@/stores/uiStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useProviderStore } from '@/stores/providerStore'
import { providersApi } from '@/api/providers'
import { settingsApi } from '@/api/settings'
import { modelsApi } from '@/api/models'
import { themesApi, type CustomThemeItem, type ThemeStateSnapshot } from '@/api/themes'
import { setBaseUrl } from '@/api/client'
import { useCustomThemeStore } from '@/stores/customThemeStore'
import type { SavedProvider } from '@/types/provider'

vi.mock('../ActivitySettings', () => ({
  ActivitySettings: ({ browserMode }: { browserMode?: boolean }) => <div>{browserMode ? 'Connected personal homepage' : 'Editable personal homepage'}</div>,
}))

// The capability panels fetch on mount through their stores; mock them the
// same way as ActivitySettings so these tests stay about navigation.
vi.mock('../McpSettings', () => ({ McpSettings: () => <div>MCP panel</div> }))
vi.mock('./SkillSettings', () => ({ SkillSettings: () => <div>Skills panel</div> }))
vi.mock('./PluginSettings', () => ({ PluginSettings: () => <div>Plugins panel</div> }))
vi.mock('@/components/settings/AgentManager', () => ({ AgentManager: () => <div>Agents panel</div> }))
vi.mock('../MemorySettings', () => ({ MemorySettings: () => <div>Memory panel</div> }))

let publicAccess = false
vi.mock('@/lib/publicAccessRuntime', () => ({
  isPublicAccessRuntime: () => publicAccess,
}))

const saved: SavedProvider = {
  id: 'fixture-provider', name: 'Fixture provider', presetId: 'custom', baseUrl: 'https://fixture.example', apiKey: '', apiFormat: 'anthropic',
  models: { main: 'fixture-model', haiku: 'fixture-model', sonnet: 'fixture-model', opus: 'fixture-model' },
}

const fixtureSkin: CustomThemeItem = {
  schemaVersion: 1, id: 'fixture-skin', name: 'Fixture Skin', baseGround: 'light',
  tokens: { '--cc-bg': '#FFFFFF' }, windowBackground: '#FFFFFF',
  swatch: { sidebar: '#F6F6F6', background: '#FFFFFF', surface: '#FAFAFA', border: '#E8E8E8', borderStrong: '#737373', text: '#1A1C1F', mutedText: '#666666', accent: '#0169CC' },
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  compiledTokens: { '--cc-bg': '#FFFFFF' }, contrast: { passed: true, checkedPairs: 0, issues: [] },
}
let themeRevision = 0
const themeSnapshot = (): ThemeStateSnapshot => ({
  themes: [fixtureSkin],
  state: { schemaVersion: 1, activeCustomThemeId: null, lightCustomThemeId: null, darkCustomThemeId: null },
  preview: null, canUndoPreview: false, revision: ++themeRevision,
})

beforeEach(() => {
  publicAccess = false
  useSettingsStore.setState({ locale: 'en', outputStyle: 'default', responseLanguage: '', effortLevel: 'high', currentModel: { id: 'fixture-model', name: 'Fixture model', context: '', description: '', supportedReasoningEfforts: ['low', 'high'] } })
  useUIStore.setState({ activeSettingsTab: 'providers', pendingSettingsTab: null, sidebarPosition: 'left' })
  useProviderStore.setState({ providers: [saved], activeId: null, hasLoadedProviders: true })
  // Skins are shared server state on every runtime, including LAN browsers and
  // the public tunnel; the theme store starts unloaded and fetches via the API.
  setBaseUrl('http://192.168.1.20:3456')
  useCustomThemeStore.setState({ themes: [], state: { schemaVersion: 1, activeCustomThemeId: null, lightCustomThemeId: null, darkCustomThemeId: null }, preview: null, canUndoPreview: false, revision: 0, loaded: false, loading: false, studioOpen: false, diySessionId: null, diySessionLoading: false, diySessionError: null })
  vi.spyOn(themesApi, 'getAll').mockImplementation(async () => themeSnapshot())
  vi.spyOn(themesApi, 'setActive').mockImplementation(async () => ({ snapshot: themeSnapshot() }))
  vi.spyOn(themesApi, 'createTheme').mockImplementation(async () => ({ theme: fixtureSkin, snapshot: themeSnapshot() }))
  vi.spyOn(themesApi, 'createDiySession').mockResolvedValue({ sessionId: 'side-theme-fixture', workDir: '/fixture', title: 'Theme DIY Studio', ephemeral: true })
  vi.spyOn(themesApi, 'closeDiySession').mockResolvedValue({ sessionId: 'side-theme-fixture', closed: true })
  vi.spyOn(providersApi, 'list').mockResolvedValue({ providers: [saved], activeId: null })
  vi.spyOn(useSettingsStore.getState(), 'fetchAll').mockResolvedValue()
  vi.spyOn(providersApi, 'getSettings').mockResolvedValue({})
  vi.spyOn(providersApi, 'updateSettings').mockResolvedValue({ ok: true })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })
it('shows one grouped list: connection, provider, phone-editable preferences, and computer-only settings read-only', async () => {
  useUIStore.setState({ activeSettingsTab: 'terminal' })
  render(<H5Settings />)
  // No tab strip of two pills any more, and nothing desktop-only opens.
  expect(screen.queryByRole('navigation', { name: 'Settings' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Terminal' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Disconnect' })).toBeInTheDocument()
  expect(screen.getByText('Base appearance and interface language apply only to this browser; skins are shared with the desktop client.')).toBeInTheDocument()
  const update = vi.spyOn(settingsApi, 'updateUser').mockResolvedValue({ ok: true })
  fireEvent.change(screen.getByLabelText('Output Style'), { target: { value: 'Learning' } })
  await waitFor(() => expect(update).toHaveBeenCalledWith({ outputStyle: 'Learning' }))
  await waitFor(() => expect(screen.getByLabelText('Reasoning effort')).not.toBeDisabled())
  const effort = vi.spyOn(modelsApi, 'setEffort').mockResolvedValue({ ok: true, level: 'low' })
  fireEvent.change(screen.getByLabelText('Reasoning effort'), { target: { value: 'low' } })
  await waitFor(() => expect(effort).toHaveBeenCalledWith('low'))
  expect(screen.queryByLabelText(/ngrok Authtoken/)).not.toBeInTheDocument()
  // The computer-only settings are listed so the phone knows they exist, and
  // offer nothing to press. The five capability panels moved out of this group
  // into their own navigable section.
  const desktopOnly = screen.getByTestId('h5-settings-desktop-only')
  expect(desktopOnly).toHaveTextContent('IM Adapters')
  expect(desktopOnly).toHaveTextContent('Voice Input')
  expect(desktopOnly).not.toHaveTextContent('MCP')
  expect(within(desktopOnly).queryAllByRole('button')).toHaveLength(0)
})

it.each([
  ['mcp', 'MCP panel'],
  ['skills', 'Skills panel'],
  ['plugins', 'Plugins panel'],
  ['agents', 'Agents panel'],
  ['memory', 'Memory panel'],
] as const)('opens the %s capability panel from the list and comes back', (page, panelText) => {
  render(<H5Settings />)
  fireEvent.click(screen.getByTestId(`h5-settings-${page}`))
  const subpage = screen.getByTestId('h5-settings-subpage')
  expect(within(subpage).getByText(panelText)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'All settings' }))
  expect(screen.getByTestId(`h5-settings-${page}`)).toBeInTheDocument()
})

it('honours a deep link to a capability panel without changing the remembered desktop settings section', () => {
  useUIStore.setState({ activeSettingsTab: 'general', pendingSettingsTab: 'mcp' })
  render(<H5Settings />)
  expect(screen.getByText('MCP panel')).toBeInTheDocument()
  expect(useUIStore.getState().pendingSettingsTab).toBeNull()
  expect(useUIStore.getState().activeSettingsTab).toBe('general')
})

it('keeps the capability panels locked on the public tunnel where the server denies them', () => {
  publicAccess = true
  useUIStore.setState({ pendingSettingsTab: 'mcp' })
  render(<H5Settings />)
  expect(screen.queryByTestId('h5-settings-mcp')).not.toBeInTheDocument()
  expect(screen.queryByText('MCP panel')).not.toBeInTheDocument()
  const desktopOnly = screen.getByTestId('h5-settings-desktop-only')
  expect(desktopOnly).toHaveTextContent('MCP')
  expect(desktopOnly).toHaveTextContent('Skills')
  expect(desktopOnly).toHaveTextContent('Plugins')
  expect(desktopOnly).toHaveTextContent('Agents')
  expect(desktopOnly).toHaveTextContent('Memory')
  expect(desktopOnly).toHaveTextContent('Browser Use')
  expect(within(desktopOnly).queryAllByRole('button')).toHaveLength(0)
})
it('explains thinking mode and Ultracode on the browser settings list too', () => {
  render(<H5Settings />)
  const thinking = screen.getByRole('button', { name: 'What is thinking mode?' })
  expect(thinking.previousElementSibling).toHaveTextContent('Enable thinking mode')
  expect(screen.getByRole('button', { name: 'What is Ultracode?' })).toBeInTheDocument()
  fireEvent.click(thinking)
  expect(screen.getByRole('dialog', { name: 'What is thinking mode?' })).toHaveTextContent('non-thinking mode')
})

it('opens the model provider page from the list and comes back', async () => {
  useUIStore.setState({ activeSettingsTab: 'general' })
  render(<H5Settings />)
  fireEvent.click(screen.getByTestId('h5-settings-providers'))
  expect(await screen.findByTestId('provider-fixture-provider')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'All settings' }))
  expect(screen.getByTestId('h5-settings-providers')).toBeInTheDocument()
})
it('opens on the list even when the providers page was the last one seen', () => {
  useUIStore.setState({ activeSettingsTab: 'providers' })
  render(<H5Settings />)
  expect(screen.getByTestId('h5-settings-providers')).toBeInTheDocument()
})
it('opens the token usage page from the list in browser mode and returns to settings', () => {
  render(<H5Settings />)
  fireEvent.click(screen.getByRole('button', { name: /Token usage/ }))
  expect(screen.getByText('Connected personal homepage')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'All settings' }))
  expect(screen.getByRole('button', { name: /Token usage/ })).toBeInTheDocument()
})
it('honours a link to the token usage page without changing the remembered desktop settings section', () => {
  useUIStore.setState({ activeSettingsTab: 'general', pendingSettingsTab: 'activity' })
  render(<H5Settings />)
  expect(screen.getByText('Connected personal homepage')).toBeInTheDocument()
  expect(useUIStore.getState().pendingSettingsTab).toBeNull()
  expect(useUIStore.getState().activeSettingsTab).toBe('general')
})
it('honours a link that asks for the providers page', async () => {
  useUIStore.setState({ pendingSettingsTab: 'providers' })
  render(<H5Settings />)
  expect(await screen.findByTestId('provider-fixture-provider')).toBeInTheDocument()
})
it('edits saved providers without reading or overwriting stored keys or global settings', async () => {
  const update = vi.spyOn(providersApi, 'update').mockResolvedValue({ provider: saved })
  render(<ProviderSettings browserMode />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.queryByRole('textbox', { name: 'Settings JSON' })).not.toBeInTheDocument()
  expect(dialog.queryByRole('button', { name: 'Test Connection' })).not.toBeInTheDocument()
  expect(dialog.queryByRole('button', { name: /Fetch Models/ })).not.toBeInTheDocument()
  expect(dialog.getByLabelText('API Key')).toHaveValue('')
  expect(providersApi.getSettings).not.toHaveBeenCalled()
  fireEvent.click(dialog.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(update).toHaveBeenCalled())
  expect(update.mock.calls[0]![0]).toBe('fixture-provider')
  expect(update.mock.calls[0]![1]).not.toHaveProperty('apiKey')
  expect(providersApi.updateSettings).not.toHaveBeenCalled()
})
it('creates a provider using the existing form and reports save errors without leaking details', async () => {
  const create = vi.spyOn(providersApi, 'create').mockRejectedValue(new Error('secret upstream credential'))
  render(<ProviderSettings browserMode />)
  fireEvent.click(screen.getByRole('button', { name: /Add Model/ }))
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByPlaceholderText('sk-...'), { target: { value: 'fake-test-key' } })
  fireEvent.click(dialog.getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(create).toHaveBeenCalled())
  expect(await dialog.findByRole('alert')).toHaveTextContent('The action failed. Please retry.')
  expect(screen.queryByText('secret upstream credential')).not.toBeInTheDocument()
})
it('activates and deletes providers through the existing API without connection probes', async () => {
  const activate = vi.spyOn(providersApi, 'activate').mockResolvedValue({ ok: true })
  const remove = vi.spyOn(providersApi, 'delete').mockResolvedValue({ ok: true })
  const probe = vi.spyOn(providersApi, 'test')
  render(<ProviderSettings browserMode />)
  const row = within(await screen.findByTestId('provider-fixture-provider'))
  fireEvent.click(row.getByRole('button', { name: 'Set default' }))
  await waitFor(() => expect(activate).toHaveBeenCalledWith('fixture-provider'))
  fireEvent.click(row.getByRole('button', { name: 'Delete' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(remove).toHaveBeenCalledWith('fixture-provider'))
  expect(probe).not.toHaveBeenCalled()
})
it.each(['dark', 'white'] as const)('changes browser appearance to %s without writing connected computer settings', async (theme) => {
  useUIStore.setState({ activeSettingsTab: 'general', followSystemTheme: true })
  const update = vi.spyOn(settingsApi, 'updateUser')
  render(<H5Settings />)
  expect(screen.getByRole('option', { name: theme === 'dark' ? 'Dark' : 'Light' })).toHaveValue(theme)
  fireEvent.change(screen.getByLabelText('Appearance'), { target: { value: theme } })
  expect(useUIStore.getState().theme).toBe(theme)
  expect(useUIStore.getState().followSystemTheme).toBe(false)
  expect(window.localStorage.getItem('cc-haha-theme')).toBe(theme)
  expect(document.documentElement.style.colorScheme).toBe(theme === 'dark' ? 'dark' : 'light')
  expect(update).not.toHaveBeenCalled()
})

it.each([false, true])('shows the skin gallery and DIY studio entry on remote browsers (publicAccess=%s)', async (isPublic) => {
  publicAccess = isPublic
  useUIStore.setState({ activeSettingsTab: 'general' })
  render(<H5Settings />)
  expect(screen.getByTestId('open-theme-diy-button')).toBeInTheDocument()
  expect(screen.getByTestId('builtin-claude-skins-grid')).toBeInTheDocument()
  expect(await screen.findByTestId('custom-theme-card-fixture-skin')).toBeInTheDocument()
  expect(themesApi.getAll).toHaveBeenCalled()
})

it('applies a saved skin through the shared theme API without writing connected computer settings', async () => {
  useUIStore.setState({ activeSettingsTab: 'general', theme: 'white', followSystemTheme: false })
  const update = vi.spyOn(settingsApi, 'updateUser')
  render(<H5Settings />)
  const card = await screen.findByTestId('custom-theme-card-fixture-skin')
  fireEvent.click(within(card).getByRole('button', { name: 'Fixture Skin' }))
  await waitFor(() => expect(themesApi.setActive).toHaveBeenCalledWith({ customThemeId: 'fixture-skin', scope: 'active', clearPreview: true }))
  expect(update).not.toHaveBeenCalled()
})

it('clears the shared skin slot when switching base appearance on a remote browser', async () => {
  useUIStore.setState({ activeSettingsTab: 'general', theme: 'white', followSystemTheme: false })
  const update = vi.spyOn(settingsApi, 'updateUser')
  render(<H5Settings />)
  fireEvent.change(screen.getByLabelText('Appearance'), { target: { value: 'dark' } })
  await waitFor(() => expect(themesApi.setActive).toHaveBeenCalledWith({ customThemeId: null, scope: 'active', clearPreview: true }))
  expect(useUIStore.getState().theme).toBe('dark')
  expect(update).not.toHaveBeenCalled()
})

it('routes the actual Settings page to the browser-safe panels', async () => {
  useUIStore.setState({ activeSettingsTab: 'general' })
  render(<Settings />)
  expect(screen.queryByTestId('settings-navigation')).not.toBeInTheDocument()
  fireEvent.click(screen.getByTestId('h5-settings-providers'))
  expect(await screen.findByTestId('provider-fixture-provider')).toBeInTheDocument()
})

it.each([true, false])('shows beta details on focus without overflowing narrow forms (browserMode=%s)', async (browserMode) => {
  render(<ProviderSettings browserMode={browserMode} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }))
  expect(screen.queryByText(/CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1/)).not.toBeInTheDocument()
  fireEvent.focus(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disable experimental beta headers' }))
  const description = await screen.findByRole('tooltip')
  expect(description).toHaveTextContent('CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1')
  expect(description.classList.contains('[overflow-wrap:anywhere]')).toBe(true)
})

it('renders a clean desktop page header and autohide scroller without modal-close padding workarounds', () => {
  render(<H5Settings />)
  const header = screen.getByTestId('h5-settings-desktop-header')
  expect(header).toHaveTextContent('Settings')
  expect(header.className).toContain('md:flex')
  expect(header.className).not.toContain('pr-10')
  expect(screen.getByTestId('h5-settings-scroll').className).toContain('scrollbar-autohide')
})

it('keeps H5Settings and its subpages wallpaper-transparent through v6c-main-canvas', async () => {
  // Regression: both surfaces used `bg-[var(--color-surface)]` utilities,
  // which outrank the components-layer `data-custom-wallpaper` transparency
  // override — the browser/web settings page hid the theme wallpaper.
  render(<H5Settings />)
  const scroll = screen.getByTestId('h5-settings-scroll')
  expect(scroll).toHaveClass('v6c-main-canvas')
  expect(scroll.className).not.toContain('bg-[var(--color-surface)]')
  fireEvent.click(screen.getByTestId('h5-settings-providers'))
  const subpage = await screen.findByTestId('h5-settings-subpage')
  expect(subpage).toHaveClass('v6c-main-canvas')
  expect(subpage.className).not.toContain('bg-[var(--color-surface)]')
})

it('lists built-in skins of both grounds on the browser even while following the system appearance', async () => {
  // Regression: groundFilter followed the current theme, so follow-system +
  // dark hid the light skins (e.g. Blossom Dragon Clouds) that the desktop
  // gallery always shows. The web list must match the desktop list.
  useUIStore.setState({ activeSettingsTab: 'general', theme: 'dark', followSystemTheme: true })
  render(<H5Settings />)
  const grid = screen.getByTestId('builtin-claude-skins-grid')
  expect(await within(grid).findByTestId('builtin-theme-card-blossom-longyun')).toBeInTheDocument()
  expect(within(grid).getByTestId('builtin-theme-card-starry-sunflower')).toBeInTheDocument()
  expect(within(grid).getByTestId('builtin-theme-card-starry-dragon')).toBeInTheDocument()
  expect(within(grid).getAllByTestId(/^builtin-theme-card-/)).toHaveLength(6)
})

it('routes a saved skin picked under follow-system to its own ground slot, not the current theme', async () => {
  useUIStore.setState({ activeSettingsTab: 'general', theme: 'dark', followSystemTheme: true })
  render(<H5Settings />)
  const card = await screen.findByTestId('custom-theme-card-fixture-skin')
  fireEvent.click(within(card).getByRole('button', { name: 'Fixture Skin' }))
  await waitFor(() => expect(themesApi.setActive).toHaveBeenCalledWith({ customThemeId: 'fixture-skin', scope: 'light', clearPreview: true }))
  expect(useUIStore.getState().followSystemTheme).toBe(true)
})

it('supports Follow the system appearance in H5GeneralSettings without writing connected computer settings', () => {
  useUIStore.setState({ theme: 'dark', followSystemTheme: false })
  const update = vi.spyOn(settingsApi, 'updateUser')
  render(<H5Settings />)
  const select = screen.getByLabelText('Appearance')
  expect(screen.getByRole('option', { name: 'Follow the system' })).toHaveValue('system')
  expect(select).toHaveValue('dark')
  fireEvent.change(select, { target: { value: 'system' } })
  expect(useUIStore.getState().followSystemTheme).toBe(true)
  expect(select).toHaveValue('system')
  expect(update).not.toHaveBeenCalled()
})

it('applies V6C pressable and hover feedback to interactive navigation rows', () => {
  render(<H5Settings />)
  const activityRow = screen.getByRole('button', { name: /Token usage/ })
  const providersRow = screen.getByTestId('h5-settings-providers')
  for (const row of [activityRow, providersRow]) {
    expect(row).toHaveClass('v6c-pressable', 'hover:bg-[var(--color-surface-hover)]')
  }
})

it('suppresses the duplicate inline subpage back bar when MobileShell owns back navigation', async () => {
  let current: H5SettingsSubpage = null
  const setSubpage = vi.fn((next: H5SettingsSubpage) => {
    current = next
  })
  const { rerender } = render(
    <H5SettingsShellContext.Provider value={{ subpage: current, setSubpage }}>
      <H5Settings />
    </H5SettingsShellContext.Provider>,
  )
  fireEvent.click(screen.getByTestId('h5-settings-providers'))
  expect(setSubpage).toHaveBeenCalledWith('providers')

  rerender(
    <H5SettingsShellContext.Provider value={{ subpage: 'providers', setSubpage }}>
      <H5Settings />
    </H5SettingsShellContext.Provider>,
  )
  expect(await screen.findByTestId('provider-fixture-provider')).toBeInTheDocument()
  expect(screen.queryByTestId('h5-settings-subpage-backbar')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'All settings' })).not.toBeInTheDocument()
})

it('lets desktop browser users switch primary sidebar position and hides it on touch H5', () => {
  render(<H5Settings />)

  const positionSelect = screen.getByLabelText('Primary sidebar position')
  expect(positionSelect).toHaveValue('left')
  fireEvent.change(positionSelect, { target: { value: 'right' } })
  expect(useUIStore.getState().sidebarPosition).toBe('right')

  cleanup()
  document.documentElement.setAttribute('data-touch-h5', 'true')
  try {
    render(<H5Settings />)
    expect(screen.queryByLabelText('Primary sidebar position')).not.toBeInTheDocument()
  } finally {
    document.documentElement.removeAttribute('data-touch-h5')
  }
})

it('exposes autoQuestion toggle and timeout selector in H5 General Settings', async () => {
  useSettingsStore.setState({ autoQuestion: { enabled: false, timeoutMinutes: 5 } })
  const update = vi.spyOn(settingsApi, 'updateUser').mockResolvedValue({ ok: true })

  const { rerender } = render(<H5Settings />)

  const toggle = screen.getByRole('switch', { name: 'Answer questions automatically after a timeout' })
  expect(toggle).not.toBeChecked()
  expect(screen.queryByLabelText('Wait before answering')).not.toBeInTheDocument()

  fireEvent.click(toggle)
  await waitFor(() => {
    expect(update).toHaveBeenCalledWith({
      autoQuestion: { enabled: true, timeoutMinutes: 5 },
    })
  })

  useSettingsStore.setState({ autoQuestion: { enabled: true, timeoutMinutes: 5 } })
  rerender(<H5Settings />)

  const timeoutSelect = screen.getByLabelText('Wait before answering')
  fireEvent.change(timeoutSelect, { target: { value: '10' } })
  await waitFor(() => {
    expect(update).toHaveBeenCalledWith({
      autoQuestion: { enabled: true, timeoutMinutes: 10 },
    })
  })
})
