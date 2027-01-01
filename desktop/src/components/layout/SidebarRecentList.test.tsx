import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TranslationKey } from '@/i18n'
import { translate } from '@/i18n'
import type { SessionListItem } from '@/types/session'
import { SidebarRecentList, type SidebarRecentListProps } from './SidebarRecentList'

vi.mock('@/components/tasks/SessionScheduleMark', () => ({
  SessionScheduleMark: () => null,
}))

const BASE_TIME = Date.parse('2026-05-01T12:00:00.000Z')

function makeSession(index: number, overrides: Partial<SessionListItem> = {}): SessionListItem {
  const id = `session-${index}`
  return {
    id,
    title: `Recent Session ${index}`,
    createdAt: new Date(BASE_TIME - index * 60_000).toISOString(),
    modifiedAt: new Date(BASE_TIME - index * 60_000).toISOString(),
    messageCount: 2,
    projectPath: index % 2 === 0 ? '/workspace/alpha' : '/workspace/beta',
    projectRoot: index % 2 === 0 ? '/workspace/alpha' : '/workspace/beta',
    workDir: index % 2 === 0 ? '/workspace/alpha' : '/workspace/beta',
    workDirExists: true,
    ...overrides,
  }
}

function setup(overrides: Partial<SidebarRecentListProps> = {}) {
  const props: SidebarRecentListProps = {
    sessions: [],
    activeTabId: null,
    runningSessionIds: new Set(),
    attentionSessionIds: new Set(),
    pinnedSessionIds: new Set(),
    renamingId: null,
    renameValue: '',
    onRenameChange: vi.fn(),
    onFinishRename: vi.fn(),
    onCancelRename: vi.fn(),
    onSessionClick: vi.fn(),
    onSessionContextMenu: vi.fn(),
    onSessionOpenMenu: vi.fn(),
    t: (key: TranslationKey, params?: Record<string, string | number>) => translate('en', key, params),
    ...overrides,
  }
  return { ...render(<SidebarRecentList {...props} />), props }
}

afterEach(() => {
  cleanup()
})

describe('SidebarRecentList', () => {
  it('renders nothing when there are no recent sessions', () => {
    const { container } = setup()
    expect(container).toBeEmptyDOMElement()
  })

  it('shows five rows by default and expands the remaining rows up to ten', () => {
    const sessions = Array.from({ length: 10 }, (_, index) => makeSession(index))
    const { container } = setup({ sessions })

    const section = screen.getByRole('region', { name: 'Recent' })
    expect(within(section).getAllByTestId('sidebar-recent-session-row')).toHaveLength(5)
    expect(within(section).queryByText('Recent Session 5')).not.toBeInTheDocument()
    expect(container.querySelectorAll('[data-sidebar-recent-session-id]')).toHaveLength(5)
    // Recent rows must not feed the sidebar scroll anchor or batch selection.
    expect(container.querySelectorAll('[data-sidebar-session-id]')).toHaveLength(0)

    const toggle = screen.getByTestId('sidebar-recent-toggle')
    expect(toggle).toHaveTextContent('Show more (5)')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(toggle)

    expect(within(section).getAllByTestId('sidebar-recent-session-row')).toHaveLength(10)
    expect(within(section).getByText('Recent Session 9')).toBeInTheDocument()
    expect(toggle).toHaveTextContent('Show less')
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(toggle)
    expect(within(section).getAllByTestId('sidebar-recent-session-row')).toHaveLength(5)
    expect(toggle).toHaveTextContent('Show more (5)')
  })

  it('labels the extra count when six rows need one more visible', () => {
    setup({ sessions: Array.from({ length: 6 }, (_, index) => makeSession(index)) })
    expect(screen.getByTestId('sidebar-recent-toggle')).toHaveTextContent('Show more (1)')
  })

  it('never renders more than ten rows even if more sessions are passed in', () => {
    const sessions = Array.from({ length: 13 }, (_, index) => makeSession(index))
    setup({ sessions })

    expect(screen.getByTestId('sidebar-recent-toggle')).toHaveTextContent('Show more (5)')
    fireEvent.click(screen.getByTestId('sidebar-recent-toggle'))
    expect(screen.getAllByTestId('sidebar-recent-session-row')).toHaveLength(10)
    expect(screen.queryByText('Recent Session 10')).not.toBeInTheDocument()
  })

  it('collapses and expands the whole module from its heading while keeping the row expansion state', () => {
    const sessions = Array.from({ length: 8 }, (_, index) => makeSession(index))
    setup({ sessions })

    fireEvent.click(screen.getByTestId('sidebar-recent-toggle'))
    expect(screen.getAllByTestId('sidebar-recent-session-row')).toHaveLength(8)

    const collapseToggle = screen.getByTestId('sidebar-recent-collapse-toggle')
    expect(collapseToggle).toHaveAttribute('aria-expanded', 'true')
    expect(collapseToggle).toHaveAccessibleName('Recent')

    fireEvent.click(collapseToggle)
    expect(collapseToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryAllByTestId('sidebar-recent-session-row')).toHaveLength(0)
    expect(screen.queryByTestId('sidebar-recent-toggle')).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Recent' })).toBeInTheDocument()

    fireEvent.click(collapseToggle)
    expect(collapseToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByTestId('sidebar-recent-session-row')).toHaveLength(8)
    expect(screen.getByTestId('sidebar-recent-toggle')).toHaveTextContent('Show less')
  })

  it('resets to five visible rows after the list shrinks and grows again', () => {
    const sessions = Array.from({ length: 8 }, (_, index) => makeSession(index))
    const { rerender, props } = setup({ sessions })

    fireEvent.click(screen.getByTestId('sidebar-recent-toggle'))
    expect(screen.getAllByTestId('sidebar-recent-session-row')).toHaveLength(8)

    rerender(<SidebarRecentList {...props} sessions={sessions.slice(0, 4)} />)
    rerender(<SidebarRecentList {...props} sessions={sessions.slice(0, 6)} />)

    expect(screen.getAllByTestId('sidebar-recent-session-row')).toHaveLength(5)
    expect(screen.getByTestId('sidebar-recent-toggle')).toHaveTextContent('Show more (1)')
  })

  it('omits the toggle for five or fewer sessions', () => {
    setup({ sessions: Array.from({ length: 5 }, (_, index) => makeSession(index)) })
    expect(screen.getAllByTestId('sidebar-recent-session-row')).toHaveLength(5)
    expect(screen.queryByTestId('sidebar-recent-toggle')).not.toBeInTheDocument()
  })

  it('uses a compact single-line recent row without project labels, and wires row callbacks', () => {
    const session = makeSession(0, {
      title: 'Locate this thread',
      workDir: '/workspace/alpha/.claude/worktrees/feature',
    })
    const { props } = setup({ sessions: [session], activeTabId: session.id })

    const section = screen.getByRole('region', { name: 'Recent' })
    const row = within(section).getByRole('button', { name: /Locate this thread/ })
    expect(row).toHaveClass('px-2.5', 'sidebar-session-row--active')
    expect(row).not.toHaveClass('pl-8')
    expect(within(row).queryByText('alpha')).not.toBeInTheDocument()
    expect(within(row).queryByTestId('sidebar-worktree-badge')).not.toBeInTheDocument()

    fireEvent.click(row)
    expect(props.onSessionClick).toHaveBeenCalledWith(expect.anything(), session)

    fireEvent.contextMenu(row)
    expect(props.onSessionContextMenu).toHaveBeenCalledWith(expect.anything(), session.id)

    fireEvent.click(within(row.parentElement!).getByRole('button', { name: 'More actions' }))
    expect(props.onSessionOpenMenu).toHaveBeenCalledWith(expect.anything(), session.id)
  })

  it('renders the inline rename input for the active rename target', () => {
    const session = makeSession(0, { title: 'Old title' })
    const { props } = setup({ sessions: [session], renamingId: session.id, renameValue: 'New title' })

    const input = screen.getByRole('textbox', { name: 'Rename' })
    expect(input).toHaveValue('New title')
    fireEvent.change(input, { target: { value: 'Updated title' } })
    expect(props.onRenameChange).toHaveBeenCalledWith('Updated title')
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(props.onFinishRename).toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(props.onCancelRename).toHaveBeenCalled()
  })
})
