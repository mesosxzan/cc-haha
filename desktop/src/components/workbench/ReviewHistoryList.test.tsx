import '@testing-library/jest-dom'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reviewApi = vi.hoisted(() => ({
  getStatus: vi.fn(),
  getDiff: vi.fn(),
  getRevision: vi.fn(),
  getLog: vi.fn(),
}))

vi.mock('../../api/review', () => ({ reviewApi }))

import { ReviewHistoryList } from './ReviewHistoryList'
import { useSettingsStore } from '../../stores/settingsStore'
import { useWorkspaceReviewStore } from '../../stores/workspaceReviewStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import type { ReviewLogEntry, ReviewStatusResult } from '../../api/review'
import type { WorkspaceReviewSource, WorkspaceReviewTab } from '../../lib/workspace/types'

const SESSION = 'session-history'

function commit(sha: string, overrides: Partial<ReviewLogEntry> = {}): ReviewLogEntry {
  return {
    sha,
    shortSha: sha.slice(0, 7),
    subject: `subject of ${sha}`,
    author: 'Tester',
    timestamp: Math.floor(Date.now() / 1000),
    ...overrides,
  }
}

function log(commits: ReviewLogEntry[], hasMore = false) {
  return { state: 'ok' as const, commits, hasMore }
}

function status(source: WorkspaceReviewSource): ReviewStatusResult {
  return {
    state: 'ok',
    source: source as ReviewStatusResult['source'],
    snapshot: 'snap-1',
    files: [],
    untracked: [],
    totals: { additions: 0, deletions: 0, files: 0 },
  }
}

function renderList(source: WorkspaceReviewSource = { kind: 'uncommitted' }) {
  // setReviewSource only touches an existing review tab, like in the real panel.
  const tabId = useWorkspaceStore.getState().openTarget(SESSION, { kind: 'review', source })!
  return { tabId, ...render(<ReviewHistoryList sessionId={SESSION} tabId={tabId} source={source} />) }
}

function tabSource(tabId: string): WorkspaceReviewSource | undefined {
  return (useWorkspaceStore.getState().getTab(SESSION, tabId) as WorkspaceReviewTab | null)?.source
}

beforeEach(() => {
  useSettingsStore.setState({ locale: 'en' })
  useWorkspaceStore.setState({ bySession: {} })
  useWorkspaceReviewStore.setState({ byKey: {}, historyBySession: {}, revisionBySession: {} })
  for (const mock of Object.values(reviewApi)) mock.mockReset()
  reviewApi.getLog.mockResolvedValue(log([]))
  reviewApi.getStatus.mockImplementation((_session: string, source: WorkspaceReviewSource) =>
    Promise.resolve(status(source)))
})

afterEach(() => {
  cleanup()
})

describe('ReviewHistoryList', () => {
  it('loads the session history on mount and renders subject, author and short SHA', async () => {
    const entry = commit('abc1234def5678')
    reviewApi.getLog.mockResolvedValue(log([entry]))

    renderList()

    await waitFor(() => expect(screen.getByTestId(`workspace-review-history-${entry.sha}`)).toBeInTheDocument())
    expect(reviewApi.getLog).toHaveBeenCalledWith(SESSION, { skip: 0 })
    const row = screen.getByTestId(`workspace-review-history-${entry.sha}`)
    expect(row).toHaveTextContent(entry.subject)
    expect(row).toHaveTextContent('Tester')
    expect(row).toHaveTextContent('abc1234')
  })

  it('opens a clicked commit as the read-only commit comparison', async () => {
    const entry = commit('abc1234def5678')
    reviewApi.getLog.mockResolvedValue(log([entry]))
    const { tabId } = renderList()
    await waitFor(() => expect(screen.getByTestId(`workspace-review-history-${entry.sha}`)).toBeInTheDocument())

    fireEvent.click(screen.getByTestId(`workspace-review-history-${entry.sha}`))

    const source: WorkspaceReviewSource = { kind: 'commit', commit: entry.sha }
    await waitFor(() => expect(reviewApi.getStatus).toHaveBeenCalledWith(SESSION, source))
    await waitFor(() => expect(tabSource(tabId)).toEqual(source))
  })

  it('keeps the current comparison and shows an alert when the commit cannot load', async () => {
    // Regression anchor: switching the source before the load succeeds would
    // replace a working view with a broken one.
    const entry = commit('abc1234def5678')
    reviewApi.getLog.mockResolvedValue(log([entry]))
    const { tabId } = renderList()
    await waitFor(() => expect(screen.getByTestId(`workspace-review-history-${entry.sha}`)).toBeInTheDocument())
    reviewApi.getStatus.mockResolvedValueOnce({ ...status({ kind: 'commit', commit: entry.sha }), state: 'error', error: 'Unknown commit' })

    fireEvent.click(screen.getByTestId(`workspace-review-history-${entry.sha}`))

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unknown commit'))
    expect(tabSource(tabId)).toEqual({ kind: 'uncommitted' })
  })

  it('offers a way back to the working tree while a commit is selected', async () => {
    const entry = commit('abc1234def5678')
    reviewApi.getLog.mockResolvedValue(log([entry]))
    const { tabId } = renderList({ kind: 'commit', commit: entry.sha })
    await waitFor(() => expect(screen.getByTestId(`workspace-review-history-${entry.sha}`)).toBeInTheDocument())
    expect(screen.getByTestId(`workspace-review-history-${entry.sha}`)).toHaveAttribute('aria-current', 'true')

    fireEvent.click(screen.getByTestId('workspace-review-history-back'))

    expect(tabSource(tabId)).toEqual({ kind: 'uncommitted' })
  })

  it('hides the back button on working-tree comparisons', async () => {
    renderList()
    await waitFor(() => expect(reviewApi.getLog).toHaveBeenCalled())
    expect(screen.queryByTestId('workspace-review-history-back')).not.toBeInTheDocument()
  })

  it('refetches after a write invalidates the session (e.g. a fresh commit)', async () => {
    renderList()
    await waitFor(() => expect(reviewApi.getLog).toHaveBeenCalledTimes(1))

    reviewApi.getLog.mockResolvedValue(log([commit('new0000commit')]))
    act(() => useWorkspaceReviewStore.getState().invalidateSession(SESSION))

    await waitFor(() => expect(screen.getByTestId('workspace-review-history-new0000commit')).toBeInTheDocument())
    expect(reviewApi.getLog).toHaveBeenCalledTimes(2)
  })

  it('appends the next page with skip set to the loaded count', async () => {
    const first = commit('page1commit')
    reviewApi.getLog.mockResolvedValueOnce(log([first], true))
    renderList()
    await waitFor(() => expect(screen.getByTestId('workspace-review-history-more')).toBeInTheDocument())

    const second = commit('page2commit')
    reviewApi.getLog.mockResolvedValueOnce(log([second]))
    fireEvent.click(screen.getByTestId('workspace-review-history-more'))

    await waitFor(() => expect(screen.getByTestId(`workspace-review-history-${second.sha}`)).toBeInTheDocument())
    expect(reviewApi.getLog).toHaveBeenLastCalledWith(SESSION, { skip: 1 })
    expect(screen.getByTestId(`workspace-review-history-${first.sha}`)).toBeInTheDocument()
    expect(screen.queryByTestId('workspace-review-history-more')).not.toBeInTheDocument()
  })

  it('reports a failed history load as an alert', async () => {
    reviewApi.getLog.mockRejectedValue(new Error('log exploded'))

    renderList()

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Failed to load commit history'))
  })

  it('shows the empty hint for a repository without commits', async () => {
    renderList()
    await waitFor(() => expect(screen.getByText('No commits yet.')).toBeInTheDocument())
  })

  it('collapses and expands the list from the header', async () => {
    const entry = commit('abc1234def5678')
    reviewApi.getLog.mockResolvedValue(log([entry]))
    renderList()
    await waitFor(() => expect(screen.getByTestId(`workspace-review-history-${entry.sha}`)).toBeInTheDocument())

    fireEvent.click(screen.getByRole('button', { name: 'Collapse commit history' }))
    expect(screen.queryByTestId(`workspace-review-history-${entry.sha}`)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Expand commit history' }))
    expect(screen.getByTestId(`workspace-review-history-${entry.sha}`)).toBeInTheDocument()
  })

  it('does not load while the tab is inactive', async () => {
    render(<ReviewHistoryList sessionId={SESSION} tabId="tab-inactive" source={{ kind: 'uncommitted' }} active={false} />)
    await act(async () => { await Promise.resolve() })
    expect(reviewApi.getLog).not.toHaveBeenCalled()
  })
})