import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsStore } from '../../stores/settingsStore'
import { useSessionStore } from '../../stores/sessionStore'
import { useSkillStore } from '../../stores/skillStore'
import { useUIStore } from '../../stores/uiStore'

let publicAccess = false
vi.mock('../../lib/publicAccessRuntime', () => ({
  isPublicAccessRuntime: () => publicAccess,
}))
vi.mock('../../api/skills', () => ({
  skillsApi: { exportSkill: vi.fn(), exportSkills: vi.fn() },
}))
vi.mock('../../lib/downloadBlob', () => ({
  downloadBlobFile: vi.fn(),
}))

import { skillsApi } from '../../api/skills'
import { downloadBlobFile } from '../../lib/downloadBlob'
import { SkillList } from './SkillList'

const fetchSkills = vi.fn()
const fetchSkillDetail = vi.fn()

describe('SkillList', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    publicAccess = false
    useUIStore.setState({ toasts: [] })
    useSettingsStore.setState({ locale: 'en' })
    useSessionStore.setState({
      sessions: [
        {
          id: 'session-1',
          title: 'Active session',
          createdAt: '2026-04-20T00:00:00.000Z',
          modifiedAt: '2026-04-20T00:00:00.000Z',
          messageCount: 1,
          projectPath: '/workspace/project',
          workDir: '/workspace/project',
          workDirExists: true,
        },
      ],
      activeSessionId: 'session-1',
      isLoading: false,
      error: null,
    })
    useSkillStore.setState({
      skills: [],
      selectedSkill: null,
      selectedSkillReturnTab: 'skills',
      isLoading: false,
      isDetailLoading: false,
      error: null,
      fetchSkills,
      fetchSkillDetail,
      clearSelection: vi.fn(),
    })
  })

  it('renders browser summary and grouped skill cards', () => {
    useSkillStore.setState({
      skills: [
        {
          name: 'alpha',
          displayName: 'Alpha Skill',
          description: 'First skill description',
          source: 'user',
          userInvocable: true,
          version: '1.0.0',
          contentLength: 400,
          hasDirectory: true,
        },
        {
          name: 'beta',
          description: 'Second skill description',
          source: 'project',
          userInvocable: false,
          contentLength: 200,
          hasDirectory: true,
        },
        {
          name: 'telegram:access',
          displayName: 'Telegram Access',
          description: 'Plugin-provided access workflow',
          source: 'plugin',
          pluginName: 'telegram',
          userInvocable: true,
          contentLength: 280,
          hasDirectory: true,
        },
      ],
    })

    render(<SkillList />)

    // The host page head names the browser; the list opens on search and its
    // numbers rather than a second title block.
    expect(screen.queryByText('Browse installed skills')).not.toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'Search skills' })).toBeInTheDocument()
    expect(screen.getByText('Total skills')).toBeInTheDocument()
    expect(screen.getByText('Alpha Skill')).toBeInTheDocument()
    expect(screen.getByText('Second skill description')).toBeInTheDocument()
    expect(screen.getAllByText('Plugin').length).toBeGreaterThan(0)
    expect(screen.getByText('Telegram Access')).toBeInTheDocument()
  })

  it('filters installed skills locally by keyword and clears the search', () => {
    useSkillStore.setState({
      skills: [
        {
          name: 'alpha',
          displayName: 'Alpha Skill',
          description: 'First skill description',
          source: 'user',
          userInvocable: true,
          contentLength: 400,
          hasDirectory: true,
        },
        {
          name: 'telegram:access',
          displayName: 'Telegram Access',
          description: 'Plugin-provided access workflow',
          source: 'plugin',
          pluginName: 'telegram',
          userInvocable: true,
          contentLength: 280,
          hasDirectory: true,
        },
      ],
    })

    render(<SkillList />)

    const searchInput = screen.getByPlaceholderText('Search skills by name, description, or source...')
    fireEvent.change(searchInput, { target: { value: 'telegram' } })

    expect(screen.getByText('Telegram Access')).toBeInTheDocument()
    expect(screen.queryByText('Alpha Skill')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 2 skills match')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Clear skill search'))

    expect(screen.getByText('Telegram Access')).toBeInTheDocument()
    expect(screen.getByText('Alpha Skill')).toBeInTheDocument()
  })

  it('uses the active session workDir for project-scoped skills', () => {
    render(<SkillList />)

    expect(fetchSkills).toHaveBeenCalledWith('/workspace/project')
  })

  it('flags skills from the cross-client .agents directory', () => {
    useSkillStore.setState({
      skills: [
        {
          name: 'native',
          displayName: 'Native Skill',
          description: 'Lives in .claude/skills',
          source: 'user',
          rootFlavor: 'claude',
          userInvocable: true,
          contentLength: 400,
          hasDirectory: true,
        },
        {
          name: 'shared',
          displayName: 'Shared Skill',
          description: 'Lives in .agents/skills',
          source: 'user',
          rootFlavor: 'agents',
          userInvocable: true,
          contentLength: 400,
          hasDirectory: true,
        },
      ],
    })

    render(<SkillList />)

    // Only the `.agents` entry is badged — badging `.claude` would put a label
    // on every skill an existing user already has.
    const badges = screen.getAllByText('.agents')
    expect(badges).toHaveLength(1)
    // Anchor on the description: the row's export IconButton also names the
    // skill, so a name-only regex would match two buttons.
    expect(screen.getByRole('button', { name: /Lives in \.agents\/skills/ })).toContainElement(badges[0]!)
  })

  it('tells a repository-supplied .agents skill apart from one in the home directory', () => {
    // The same badge covers both scopes, so a hint that always names
    // ~/.agents/skills would describe a skill that shipped with the repository
    // as though the user had installed it themselves.
    useSkillStore.setState({
      skills: [
        {
          name: 'mine',
          displayName: 'Home Skill',
          description: 'Installed by another tool under $HOME',
          source: 'user',
          rootFlavor: 'agents',
          userInvocable: true,
          contentLength: 400,
          hasDirectory: true,
        },
        {
          name: 'theirs',
          displayName: 'Repo Skill',
          description: 'Shipped inside the checked-out project',
          source: 'project',
          rootFlavor: 'agents',
          userInvocable: true,
          contentLength: 400,
          hasDirectory: true,
        },
      ],
    })

    render(<SkillList />)

    // Anchor on the description: the export IconButton also names the skill.
    const hintOf = (name: RegExp) =>
      screen.getByRole('button', { name }).querySelector('[title]')?.getAttribute('title') ?? ''

    expect(hintOf(/Installed by another tool/)).toContain('~/.agents/skills/')
    expect(hintOf(/Shipped inside the checked-out project/)).not.toContain('~/.agents/skills/')
    expect(hintOf(/Shipped inside the checked-out project/)).toMatch(/project/i)
  })

  it('leaves skills without a rootFlavor unbadged', () => {
    // Older servers omit the field entirely; the list must not break or
    // mislabel them.
    useSkillStore.setState({
      skills: [
        {
          name: 'legacy',
          displayName: 'Legacy Skill',
          description: 'Server predating rootFlavor',
          source: 'user',
          userInvocable: true,
          contentLength: 400,
          hasDirectory: true,
        },
      ],
    })

    render(<SkillList />)

    expect(screen.getByText('Legacy Skill')).toBeInTheDocument()
    expect(screen.queryByText('.agents')).not.toBeInTheDocument()
  })

  function seedExportableSkills() {
    useSkillStore.setState({
      skills: [
        {
          name: 'alpha',
          displayName: 'Alpha Skill',
          description: 'First skill description',
          source: 'user',
          userInvocable: true,
          contentLength: 400,
          hasDirectory: true,
        },
        {
          name: 'beta',
          displayName: 'Beta Skill',
          description: 'Second skill description',
          source: 'project',
          userInvocable: false,
          contentLength: 200,
          hasDirectory: true,
        },
        {
          name: 'telegram:access',
          displayName: 'Telegram Access',
          description: 'Plugin-provided access workflow',
          source: 'plugin',
          pluginName: 'telegram',
          userInvocable: true,
          contentLength: 280,
          hasDirectory: true,
        },
      ],
    })
  }

  it('offers a row export only for user/project skills with a directory', () => {
    seedExportableSkills()
    render(<SkillList />)

    expect(screen.getByRole('button', { name: 'Export Alpha Skill' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Export Beta Skill' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Export Telegram Access' })).not.toBeInTheDocument()
  })

  it('downloads a single skill from the row action without opening the detail', async () => {
    const blob = new Blob(['zip'])
    vi.mocked(skillsApi.exportSkill).mockResolvedValue({ blob, filename: 'alpha.zip' })
    seedExportableSkills()
    render(<SkillList />)

    fireEvent.click(screen.getByRole('button', { name: 'Export Alpha Skill' }))

    await waitFor(() =>
      expect(skillsApi.exportSkill).toHaveBeenCalledWith('alpha', 'user', '/workspace/project'),
    )
    expect(downloadBlobFile).toHaveBeenCalledWith(blob, 'alpha.zip')
    expect(fetchSkillDetail).not.toHaveBeenCalled()
    expect(useUIStore.getState().toasts.some((toast) => toast.type === 'success')).toBe(true)
  })

  it('reports row export failures as an error toast', async () => {
    vi.mocked(skillsApi.exportSkill).mockRejectedValue(new Error('Skill not found: alpha'))
    seedExportableSkills()
    render(<SkillList />)

    fireEvent.click(screen.getByRole('button', { name: 'Export Alpha Skill' }))

    await waitFor(() =>
      expect(useUIStore.getState().toasts.some((toast) => toast.type === 'error')).toBe(true),
    )
    expect(downloadBlobFile).not.toHaveBeenCalled()
  })

  it('enters selection mode where row clicks toggle instead of opening the detail', () => {
    seedExportableSkills()
    render(<SkillList />)

    fireEvent.click(screen.getByTestId('skill-bulk-export-open'))

    // The bulk run starts disabled until something is ticked.
    expect(screen.getByTestId('skill-bulk-export-run')).toBeDisabled()
    expect(screen.getByText('0 selected')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Select Alpha Skill'))
    expect(screen.getByText('1 selected')).toBeInTheDocument()
    expect(screen.getByTestId('skill-bulk-export-run')).toBeEnabled()

    // Clicking the row body toggles the same checkbox rather than fetching detail.
    fireEvent.click(screen.getByRole('button', { name: /First skill description/ }))
    expect(screen.getByText('0 selected')).toBeInTheDocument()
    expect(fetchSkillDetail).not.toHaveBeenCalled()

    // Plugin skills cannot be ticked; their row is inert in selection mode.
    expect(screen.queryByLabelText('Select Telegram Access')).not.toBeInTheDocument()
  })

  it('selects all exportable skills and exports the batch, leaving selection mode on success', async () => {
    const blob = new Blob(['zip'])
    vi.mocked(skillsApi.exportSkills).mockResolvedValue({ blob, filename: 'skills-export.zip' })
    seedExportableSkills()
    render(<SkillList />)

    fireEvent.click(screen.getByTestId('skill-bulk-export-open'))
    fireEvent.click(screen.getByLabelText('Select all'))
    expect(screen.getByText('2 selected')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('skill-bulk-export-run'))

    await waitFor(() =>
      expect(skillsApi.exportSkills).toHaveBeenCalledWith(
        [
          { name: 'alpha', source: 'user' },
          { name: 'beta', source: 'project' },
        ],
        '/workspace/project',
      ),
    )
    expect(downloadBlobFile).toHaveBeenCalledWith(blob, 'skills-export.zip')
    // Success leaves selection mode; the toolbar button is back.
    expect(screen.getByTestId('skill-bulk-export-open')).toBeInTheDocument()
    expect(screen.queryByTestId('skill-bulk-export-run')).not.toBeInTheDocument()
    expect(useUIStore.getState().toasts.some((toast) => toast.type === 'success')).toBe(true)
  })

  it('keeps the selection when a bulk export fails so it can be retried', async () => {
    vi.mocked(skillsApi.exportSkills).mockRejectedValue(new Error('Skill not found: beta'))
    seedExportableSkills()
    render(<SkillList />)

    fireEvent.click(screen.getByTestId('skill-bulk-export-open'))
    fireEvent.click(screen.getByLabelText('Select all'))
    fireEvent.click(screen.getByTestId('skill-bulk-export-run'))

    await waitFor(() =>
      expect(useUIStore.getState().toasts.some((toast) => toast.type === 'error')).toBe(true),
    )
    expect(screen.getByText('2 selected')).toBeInTheDocument()
    expect(screen.getByTestId('skill-bulk-export-run')).toBeEnabled()
  })

  it('cancelling selection mode clears the ticks', () => {
    seedExportableSkills()
    render(<SkillList />)

    fireEvent.click(screen.getByTestId('skill-bulk-export-open'))
    fireEvent.click(screen.getByLabelText('Select Alpha Skill'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.getByTestId('skill-bulk-export-open')).toBeInTheDocument()
    // Re-entering starts fresh.
    fireEvent.click(screen.getByTestId('skill-bulk-export-open'))
    expect(screen.getByText('0 selected')).toBeInTheDocument()
  })

  it('hides every export entry point from public read-only share sessions', () => {
    publicAccess = true
    seedExportableSkills()
    render(<SkillList />)

    expect(screen.queryByTestId('skill-bulk-export-open')).not.toBeInTheDocument()
    expect(screen.queryByTestId('skill-row-export')).not.toBeInTheDocument()
  })
})
