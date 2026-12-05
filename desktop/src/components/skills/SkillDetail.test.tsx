import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'

vi.mock('../../api/skills', () => ({
  skillsApi: { delete: vi.fn(), exportSkill: vi.fn() },
}))
vi.mock('../../lib/downloadBlob', () => ({
  downloadBlobFile: vi.fn(),
}))
vi.mock('../../api/market', () => ({
  marketApi: { uninstall: vi.fn() },
}))

vi.mock('../markdown/MarkdownRenderer', () => ({
  MarkdownRenderer: ({
    content,
    variant,
    className,
  }: {
    content: string
    variant?: string
    className?: string
  }) => (
    <div
      data-testid="markdown-renderer"
      data-content={content}
      data-variant={variant}
      data-classname={className}
    />
  ),
}))

vi.mock('../chat/CodeViewer', () => ({
  CodeViewer: ({ code }: { code: string }) => <div data-testid="code-viewer">{code}</div>,
}))

import { SkillDetail } from './SkillDetail'
import { skillsApi } from '../../api/skills'
import { downloadBlobFile } from '../../lib/downloadBlob'
import { useSkillStore } from '../../stores/skillStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useUIStore } from '../../stores/uiStore'

const fetchSkills = vi.fn()
const fetchSkillDetail = vi.fn()
const clearSelection = vi.fn(() => {
  useSkillStore.setState({ selectedSkill: null })
})

beforeEach(() => {
  useSettingsStore.setState({ locale: 'en' })
  useSkillStore.setState({
    skills: [],
    selectedSkill: null,
    isLoading: false,
    isDetailLoading: false,
    error: null,
    fetchSkills,
    fetchSkillDetail,
    clearSelection,
  })
  fetchSkills.mockReset()
  fetchSkillDetail.mockReset()
  clearSelection.mockClear()
})

describe('SkillDetail markdown presentation', () => {
  it('renders markdown files with the document variant and readable width', () => {
    useSkillStore.setState({
      selectedSkill: {
        meta: {
          name: 'skill-test',
          displayName: 'Skill Test',
          description: 'Skill description',
          source: 'user',
          userInvocable: true,
          contentLength: 120,
          hasDirectory: true,
        },
        tree: [{ name: 'SKILL.md', path: 'SKILL.md', type: 'file' }],
        files: [
          {
            path: 'SKILL.md',
            content: '# Skill Body',
            language: 'markdown',
            isEntry: true,
          },
        ],
        skillRoot: '/tmp/skill-test',
      },
    })

    render(<SkillDetail />)

    const markdown = screen.getByTestId('markdown-renderer')
    expect(markdown).toBeInTheDocument()
    expect(markdown).toHaveAttribute('data-variant', 'document')
    expect(markdown).toHaveAttribute('data-classname', 'mx-auto max-w-[72ch]')
    expect(markdown).toHaveAttribute('data-content', '# Skill Body')
  })
})

describe('SkillDetail user-skill delete', () => {
  function selectSkill(overrides: { source?: string; marketMeta?: unknown } = {}) {
    useSkillStore.setState({
      selectedSkill: {
        meta: {
          name: 'uploaded-skill',
          displayName: 'Uploaded Skill',
          description: 'A hand-uploaded skill',
          source: (overrides.source ?? 'user') as 'user',
          userInvocable: true,
          contentLength: 120,
          hasDirectory: true,
        },
        tree: [{ name: 'SKILL.md', path: 'SKILL.md', type: 'file' }],
        files: [{ path: 'SKILL.md', content: '# Body', language: 'markdown', isEntry: true }],
        skillRoot: '/tmp/uploaded-skill',
        ...(overrides.marketMeta ? { marketMeta: overrides.marketMeta as never } : {}),
      },
      selectedSkillContext: '/workspace/project',
    })
  }

  beforeEach(() => {
    useUIStore.setState({ toasts: [] })
    vi.mocked(skillsApi.delete).mockReset()
  })

  it('deletes a plain user skill after confirmation and refreshes the list', async () => {
    vi.mocked(skillsApi.delete).mockResolvedValue({ ok: true, deleted: 'uploaded-skill' })
    selectSkill()
    render(<SkillDetail />)

    fireEvent.click(screen.getByTestId('user-skill-delete-button'))
    expect(screen.getByText('Delete this skill?')).toBeInTheDocument()
    // The confirm dialog's danger action shares the label; pick it inside the dialog.
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => expect(skillsApi.delete).toHaveBeenCalledWith('uploaded-skill'))
    expect(clearSelection).toHaveBeenCalled()
    expect(fetchSkills).toHaveBeenCalledWith('/workspace/project')
    expect(useUIStore.getState().toasts.some((toast) => toast.type === 'success')).toBe(true)
  })

  it('keeps the uninstall flow for market installs and hides delete for project skills', () => {
    selectSkill({ marketMeta: { id: 'market-id', installedAt: '2026-01-01T00:00:00Z' } })
    const { unmount } = render(<SkillDetail />)
    expect(screen.getByTestId('local-skill-uninstall-button')).toBeInTheDocument()
    expect(screen.queryByTestId('user-skill-delete-button')).not.toBeInTheDocument()
    unmount()

    selectSkill({ source: 'project' })
    render(<SkillDetail />)
    expect(screen.queryByTestId('user-skill-delete-button')).not.toBeInTheDocument()
    expect(screen.queryByTestId('local-skill-uninstall-button')).not.toBeInTheDocument()
  })
})

describe('SkillDetail export', () => {
  function selectSkill(source: 'user' | 'project' | 'plugin') {
    useSkillStore.setState({
      selectedSkill: {
        meta: {
          name: 'portable-skill',
          displayName: 'Portable Skill',
          description: 'A skill worth taking along',
          source,
          userInvocable: true,
          contentLength: 120,
          hasDirectory: true,
        },
        tree: [{ name: 'SKILL.md', path: 'SKILL.md', type: 'file' }],
        files: [{ path: 'SKILL.md', content: '# Body', language: 'markdown', isEntry: true }],
        skillRoot: '/tmp/portable-skill',
      },
      selectedSkillContext: '/workspace/project',
    })
  }

  beforeEach(() => {
    useUIStore.setState({ toasts: [] })
    vi.mocked(skillsApi.exportSkill).mockReset()
    vi.mocked(downloadBlobFile).mockReset()
    clearSelection.mockClear()
  })

  it('exports a user skill as a read-only action: toast, download, selection kept', async () => {
    const blob = new Blob(['zip'])
    vi.mocked(skillsApi.exportSkill).mockResolvedValue({ blob, filename: 'portable-skill.zip' })
    selectSkill('user')
    render(<SkillDetail />)

    fireEvent.click(screen.getByTestId('skill-detail-export-button'))

    await waitFor(() =>
      expect(skillsApi.exportSkill).toHaveBeenCalledWith('portable-skill', 'user', '/workspace/project'),
    )
    expect(downloadBlobFile).toHaveBeenCalledWith(blob, 'portable-skill.zip')
    expect(useUIStore.getState().toasts.some((toast) => toast.type === 'success')).toBe(true)
    // Export is read-only: it must not navigate away or refresh the list.
    expect(clearSelection).not.toHaveBeenCalled()
    expect(fetchSkills).not.toHaveBeenCalled()
  })

  it('offers export for project skills but not for plugin skills', () => {
    selectSkill('project')
    const { unmount } = render(<SkillDetail />)
    expect(screen.getByTestId('skill-detail-export-button')).toBeInTheDocument()
    unmount()

    selectSkill('plugin')
    render(<SkillDetail />)
    expect(screen.queryByTestId('skill-detail-export-button')).not.toBeInTheDocument()
  })

  it('surfaces export failures as an error toast and keeps the detail open', async () => {
    vi.mocked(skillsApi.exportSkill).mockRejectedValue(new Error('Skill not found: portable-skill'))
    selectSkill('user')
    render(<SkillDetail />)

    fireEvent.click(screen.getByTestId('skill-detail-export-button'))

    await waitFor(() =>
      expect(useUIStore.getState().toasts.some((toast) => toast.type === 'error')).toBe(true),
    )
    expect(downloadBlobFile).not.toHaveBeenCalled()
    expect(clearSelection).not.toHaveBeenCalled()
  })
})
