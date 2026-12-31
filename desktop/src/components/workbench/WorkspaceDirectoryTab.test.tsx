import '@testing-library/jest-dom'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  openFile: vi.fn(),
  loadTree: vi.fn().mockResolvedValue(undefined),
  loadStatus: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../lib/workspace/openTarget', () => ({
  workspaceOpen: { file: mocks.openFile },
}))

vi.mock('./WorkspaceFileTreePane', () => ({
  WorkspaceFileTreePane: ({ sessionId, selectedDirectoryPath, onOpen }: {
    sessionId: string
    selectedDirectoryPath?: string | null
    onOpen: (path: string) => void
  }) => (
    <div
      data-testid="tree-pane"
      data-session={sessionId}
      data-selected-directory={selectedDirectoryPath ?? ''}
    >
      <button type="button" onClick={() => onOpen('src/a.ts')}>tree open file</button>
    </div>
  ),
}))

import { useSettingsStore } from '../../stores/settingsStore'
import { useWorkspaceContentStore } from '../../stores/workspaceContentStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import type { WorkspaceDirectoryTab as WorkspaceDirectoryTabModel } from '../../lib/workspace/types'
import { WorkspaceDirectoryTab } from './WorkspaceDirectoryTab'

const SESSION = 'session-a'

function seedTree(path: string, tree: Record<string, unknown> | undefined) {
  useWorkspaceContentStore.setState((state) => ({
    treeByKey: tree ? { ...state.treeByKey, [`${SESSION}::${path}`]: tree as never } : {},
  }))
}

function openDirectory(path: string) {
  useWorkspaceStore.setState({ bySession: {} })
  const tabId = useWorkspaceStore.getState().openTarget(SESSION, { kind: 'directory', path })!
  return {
    tabId,
    tab: useWorkspaceStore.getState().getTab(SESSION, tabId) as WorkspaceDirectoryTabModel,
  }
}

function renderDirectory(path: string) {
  const opened = openDirectory(path)
  const view = render(<WorkspaceDirectoryTab sessionId={SESSION} tab={opened.tab} />)
  return { ...opened, ...view }
}

beforeEach(() => {
  useSettingsStore.setState({ locale: 'en' })
  useWorkspaceContentStore.setState({
    filesByKey: {},
    treeByKey: {},
    treeLoadingByKey: {},
    expandedBySession: {},
    treeViewBySession: {},
    fileViewByKey: {},
    statusBySession: {
      [SESSION]: {
        state: 'ok',
        workDir: '/repo',
        repoName: 'easy-tdx',
        branch: 'main',
        isGitRepo: true,
        changedFiles: [],
      },
    },
    loadTree: mocks.loadTree,
    loadStatus: mocks.loadStatus,
  })
  mocks.openFile.mockReset()
  mocks.loadTree.mockClear()
  mocks.loadStatus.mockClear()
})

afterEach(() => {
  cleanup()
})

describe('WorkspaceDirectoryTab', () => {
  it('shows the folder breadcrumb, listing and synchronized tree selection', () => {
    seedTree('web-ui/dist', {
      state: 'ok',
      path: 'web-ui/dist',
      entries: [
        { name: 'assets', path: 'web-ui/dist/assets', isDirectory: true },
        { name: 'index.html', path: 'web-ui/dist/index.html', isDirectory: false },
      ],
    })
    renderDirectory('web-ui/dist')

    const breadcrumb = screen.getByRole('navigation', { name: 'File path' })
    expect(breadcrumb).toHaveTextContent('easy-tdx')
    expect(breadcrumb).toHaveTextContent('web-ui')
    expect(breadcrumb).toHaveTextContent('dist')
    expect(screen.getByRole('button', { name: 'easy-tdx' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'web-ui' })).toBeInTheDocument()
    expect(screen.getByText('dist')).toHaveAttribute('aria-current', 'page')

    expect(screen.getByRole('list', { name: 'Items in web-ui/dist' })).toBeInTheDocument()
    expect(screen.getByTestId('workspace-directory-row-web-ui/dist/assets')).toHaveAttribute('data-entry-kind', 'directory')
    expect(screen.getByTestId('tree-pane')).toHaveAttribute('data-selected-directory', 'web-ui/dist')
  })

  it('drills into a folder and opens files from the list or the file tree', () => {
    seedTree('web-ui/dist', {
      state: 'ok',
      path: 'web-ui/dist',
      entries: [
        { name: 'assets', path: 'web-ui/dist/assets', isDirectory: true },
        { name: 'index.html', path: 'web-ui/dist/index.html', isDirectory: false },
      ],
    })
    const { tabId } = renderDirectory('web-ui/dist')

    fireEvent.click(screen.getByTestId('workspace-directory-row-web-ui/dist/assets'))
    expect(useWorkspaceStore.getState().getTab(SESSION, tabId)).toMatchObject({
      kind: 'directory',
      path: 'web-ui/dist/assets',
    })

    fireEvent.click(screen.getByTestId('workspace-directory-row-web-ui/dist/index.html'))
    expect(mocks.openFile).toHaveBeenCalledWith(SESSION, 'web-ui/dist/index.html', { replaceBlankPlaceholder: true })

    fireEvent.click(screen.getByRole('button', { name: 'tree open file' }))
    expect(mocks.openFile).toHaveBeenLastCalledWith(SESSION, 'src/a.ts', { replaceBlankPlaceholder: true })
  })

  it('navigates through breadcrumb folder buttons', () => {
    seedTree('web-ui/dist', { state: 'ok', path: 'web-ui/dist', entries: [] })
    const { tabId } = renderDirectory('web-ui/dist')

    fireEvent.click(screen.getByRole('button', { name: 'web-ui' }))
    expect(useWorkspaceStore.getState().getTab(SESSION, tabId)).toMatchObject({ path: 'web-ui' })

    cleanup()
    const next = useWorkspaceStore.getState().getTab(SESSION, tabId) as WorkspaceDirectoryTabModel
    render(<WorkspaceDirectoryTab sessionId={SESSION} tab={next} />)
    fireEvent.click(screen.getByRole('button', { name: 'easy-tdx' }))
    expect(useWorkspaceStore.getState().getTab(SESSION, tabId)).toMatchObject({ path: '' })
  })

  it('renders empty, loading, missing, error and truncated directory states', async () => {
    seedTree('empty', { state: 'ok', path: 'empty', entries: [] })
    renderDirectory('empty')
    expect(screen.getByText('This folder is empty')).toBeInTheDocument()
    cleanup()

    useWorkspaceContentStore.setState({ treeByKey: {} })
    renderDirectory('loading')
    expect(screen.getByRole('status', { name: 'Loading folder…' })).toBeInTheDocument()
    cleanup()

    seedTree('missing', { state: 'missing', path: 'missing', entries: [] })
    renderDirectory('missing')
    expect(screen.getByRole('alert')).toHaveTextContent('Directory not found: missing')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(mocks.loadTree).toHaveBeenLastCalledWith(SESSION, 'missing', { force: true })
    cleanup()

    seedTree('broken', { state: 'error', path: 'broken', entries: [], error: 'EACCES' })
    renderDirectory('broken')
    expect(screen.getByRole('alert')).toHaveTextContent('Unable to read directory: broken')
    expect(screen.getByText('EACCES')).toBeInTheDocument()
    cleanup()

    seedTree('large', {
      state: 'ok',
      path: 'large',
      entries: [{ name: 'a.txt', path: 'large/a.txt', isDirectory: false }],
      truncated: true,
      totalCount: 1200,
    })
    renderDirectory('large')
    expect(screen.getByRole('status')).toHaveTextContent('Showing the first 1 of 1200 items in large.')
  })

  it('supports refreshing and toggling the synchronized file tree', () => {
    seedTree('src', {
      state: 'ok',
      path: 'src',
      entries: [{ name: 'a.ts', path: 'src/a.ts', isDirectory: false }],
    })
    renderDirectory('src')

    fireEvent.click(screen.getByTestId('workspace-directory-refresh'))
    expect(mocks.loadTree).toHaveBeenLastCalledWith(SESSION, 'src', { force: true })

    act(() => {
      fireEvent.click(screen.getByTestId('workspace-directory-tree-toggle'))
    })
    expect(useWorkspaceContentStore.getState().treeViewBySession[SESSION]?.open).toBe(false)
    expect(screen.getByTestId('workspace-directory-tree-toggle')).toHaveAttribute('aria-pressed', 'false')
  })

  it('labels the workspace root and loads its children', () => {
    seedTree('', {
      state: 'ok',
      path: '',
      entries: [
        { name: 'src', path: 'src', isDirectory: true },
        { name: 'README.md', path: 'README.md', isDirectory: false },
      ],
    })
    renderDirectory('')
    expect(screen.getByText('easy-tdx')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('list', { name: 'Items in easy-tdx' })).toBeInTheDocument()
    expect(screen.getByTestId('workspace-directory-row-src')).toBeInTheDocument()
    expect(mocks.loadTree).toHaveBeenCalledWith(SESSION, '')
  })
})
