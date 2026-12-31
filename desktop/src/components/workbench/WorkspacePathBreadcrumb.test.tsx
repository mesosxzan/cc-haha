import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  WorkspacePathBreadcrumb,
  buildDirectoryBreadcrumbSegments,
  buildFileBreadcrumbSegments,
} from './WorkspacePathBreadcrumb'

describe('buildFileBreadcrumbSegments', () => {
  it('maps project, folders and filename to cumulative directory targets', () => {
    expect(buildFileBreadcrumbSegments({
      relativePath: 'src\\lib\\a.ts',
      projectLabel: 'repo',
    })).toEqual([
      { key: 'project', label: 'repo', directoryPath: '' },
      { key: '0:src', label: 'src', directoryPath: 'src' },
      { key: '1:lib', label: 'lib', directoryPath: 'src/lib' },
      { key: '2:a.ts', label: 'a.ts', current: true },
    ])
  })

  it('keeps folders clickable without a project label and leaves rooted paths inert', () => {
    expect(buildFileBreadcrumbSegments({
      relativePath: 'src/lib/a.ts',
      projectLabel: null,
    })).toEqual([
      { key: '0:src', label: 'src', directoryPath: 'src' },
      { key: '1:lib', label: 'lib', directoryPath: 'src/lib' },
      { key: '2:a.ts', label: 'a.ts', current: true },
    ])

    expect(buildFileBreadcrumbSegments({
      relativePath: '/outside/place/todo.html',
      projectLabel: 'repo',
    })).toEqual([
      { key: '0:outside', label: 'outside' },
      { key: '1:place', label: 'place' },
      { key: '2:todo.html', label: 'todo.html', current: true },
    ])
    expect(buildFileBreadcrumbSegments({ relativePath: '', projectLabel: 'repo' })).toEqual([])
  })
})

describe('buildDirectoryBreadcrumbSegments', () => {
  it('shows the root as current and makes ancestors navigable', () => {
    expect(buildDirectoryBreadcrumbSegments({ directoryPath: '', rootLabel: 'repo' })).toEqual([
      { key: 'root', label: 'repo', current: true },
    ])
    expect(buildDirectoryBreadcrumbSegments({ directoryPath: 'web-ui/dist', rootLabel: 'repo' })).toEqual([
      { key: 'root', label: 'repo', directoryPath: '' },
      { key: '0:web-ui', label: 'web-ui', directoryPath: 'web-ui' },
      { key: '1:dist', label: 'dist', current: true },
    ])
  })
})

describe('WorkspacePathBreadcrumb', () => {
  it('renders folder segments as buttons and reports the directory path', () => {
    const onSelect = vi.fn()
    render(
      <WorkspacePathBreadcrumb
        ariaLabel="File path"
        segments={buildFileBreadcrumbSegments({ relativePath: 'web-ui/dist/index.html', projectLabel: 'easy-tdx' })}
        onSelectDirectory={onSelect}
      />,
    )

    const root = screen.getByRole('button', { name: 'easy-tdx' })
    const folder = screen.getByRole('button', { name: 'dist' })
    fireEvent.click(root)
    fireEvent.click(folder)
    expect(onSelect).toHaveBeenNthCalledWith(1, '')
    expect(onSelect).toHaveBeenNthCalledWith(2, 'web-ui/dist')

    const file = screen.getByText('index.html')
    expect(file).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('button', { name: 'index.html' })).toBeNull()
  })

  it('falls back to the empty label when there are no segments', () => {
    render(<WorkspacePathBreadcrumb ariaLabel="File path" segments={[]} />)
    expect(screen.getByRole('navigation', { name: 'File path' })).toHaveTextContent('/')
  })
})
