import { useCallback, useEffect } from 'react'
import { ChevronRight, CircleAlert, Folder, FolderClosed, FolderOpen, RefreshCw, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { IconButton } from '@/components/ui/IconButton'
import { Spinner } from '@/components/ui/Spinner'
import { WorkspaceTreeSidebar } from '@/components/workbench/WorkspaceTreeSidebar'
import { useTranslation } from '../../i18n'
import { useWorkspaceContentStore } from '../../stores/workspaceContentStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { workspaceOpen } from '../../lib/workspace/openTarget'
import {
  normalizeWorkspaceDirectoryPath,
  type WorkspaceDirectoryTab as WorkspaceDirectoryTabModel,
} from '../../lib/workspace/types'
import { WorkspaceFileIcon } from './WorkspaceFileIcon'
import { WorkspaceFileTreePane } from './WorkspaceFileTreePane'
import { WorkspacePathBreadcrumb, buildDirectoryBreadcrumbSegments } from './WorkspacePathBreadcrumb'

/**
 * A folder listing opened from the file-path breadcrumb.
 *
 * The view reads the same `loadTree` cache the file tree uses, so the SSE
 * watcher refreshes it in place, and it keeps the file tree beside the list
 * expanded and pointing at the folder being shown.
 */
export function WorkspaceDirectoryTab({
  sessionId,
  tab,
}: {
  sessionId: string
  tab: WorkspaceDirectoryTabModel
}) {
  const t = useTranslation()
  const dirPath = normalizeWorkspaceDirectoryPath(tab.path)
  const treeOpen = useWorkspaceContentStore((state) => state.treeViewBySession[sessionId]?.open ?? true)
  const setTreeOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    const state = useWorkspaceContentStore.getState()
    const open = state.treeViewBySession[sessionId]?.open ?? true
    state.setTreeView(sessionId, { open: typeof next === 'function' ? next(open) : next })
  }, [sessionId])
  const loadStatus = useWorkspaceContentStore((state) => state.loadStatus)
  const loadTree = useWorkspaceContentStore((state) => state.loadTree)
  const repoName = useWorkspaceContentStore((state) => state.statusBySession[sessionId]?.repoName ?? null)
  const tree = useWorkspaceContentStore((state) => state.treeByKey[`${sessionId}::${dirPath}`])
  const loading = useWorkspaceContentStore((state) => state.treeLoadingByKey[`${sessionId}::${dirPath}`] === true)

  useEffect(() => {
    void loadStatus(sessionId)
  }, [loadStatus, sessionId])

  useEffect(() => {
    void loadTree(sessionId, dirPath)
  }, [dirPath, loadTree, sessionId])

  const navigateDirectory = useCallback((nextPath: string) => {
    useWorkspaceStore.getState().setDirectoryTabPath(sessionId, tab.id, nextPath)
  }, [sessionId, tab.id])

  const openFile = useCallback((filePath: string) => {
    workspaceOpen.file(sessionId, filePath, { replaceBlankPlaceholder: true })
  }, [sessionId])

  const refresh = useCallback(() => {
    void loadTree(sessionId, dirPath, { force: true })
  }, [dirPath, loadTree, sessionId])

  const rootLabel = repoName || t('workspace.files.projectRoot')
  const segments = buildDirectoryBreadcrumbSegments({ directoryPath: dirPath, rootLabel })
  const displayPath = dirPath || rootLabel

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        data-testid="workspace-directory-header"
        className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--color-border)] pl-3 pr-2"
      >
        <WorkspacePathBreadcrumb
          segments={segments}
          ariaLabel={t('workspace.files.breadcrumb')}
          onSelectDirectory={navigateDirectory}
        />
        <IconButton
          icon={treeOpen
            ? <FolderOpen size={14} strokeWidth={1.75} />
            : <FolderClosed size={14} strokeWidth={1.75} />}
          label={t('workspace.files.toggleTree')}
          size="sm"
          tone="muted"
          pressed={treeOpen}
          data-testid="workspace-directory-tree-toggle"
          onClick={() => setTreeOpen((open) => !open)}
        />
        <IconButton
          icon={<RefreshCw size={14} strokeWidth={1.75} />}
          label={t('workspace.directory.refresh')}
          size="sm"
          tone="muted"
          disabled={loading}
          aria-busy={loading}
          data-testid="workspace-directory-refresh"
          onClick={refresh}
        />
      </div>

      <div data-testid="workspace-directory-body" className="relative flex min-h-0 flex-1">
        <div
          data-testid="workspace-directory-view"
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--color-surface)]"
        >
          {(!tree || (loading && tree.state !== 'ok')) ? (
            <div className="flex min-h-0 flex-1 items-center justify-center">
              <Spinner size={16} label={t('workspace.directory.loading')} />
            </div>
          ) : tree.state === 'missing' ? (
            <div
              role="alert"
              className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center"
            >
              <SearchX size={18} strokeWidth={1.75} aria-hidden="true" className="text-[var(--color-text-tertiary)]" />
              <p className="text-[13px] text-[var(--color-text-tertiary)]">
                {t('workspace.files.directoryMissing', { path: displayPath })}
              </p>
              <Button variant="secondary" size="sm" onClick={refresh}>{t('common.retry')}</Button>
            </div>
          ) : tree.state === 'error' ? (
            <div
              role="alert"
              className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center"
            >
              <CircleAlert size={18} strokeWidth={1.75} aria-hidden="true" className="text-[var(--color-error)]" />
              <p className="text-[13px] text-[var(--color-text-primary)]">
                {t('workspace.files.directoryError', { path: displayPath })}
              </p>
              {tree.error ? (
                <p className="max-w-[520px] break-words text-[12px] text-[var(--color-text-tertiary)]">
                  {tree.error}
                </p>
              ) : null}
              <Button variant="secondary" size="sm" onClick={refresh}>{t('common.retry')}</Button>
            </div>
          ) : tree.entries.length === 0 ? (
            <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center">
              <p className="text-[13px] text-[var(--color-text-tertiary)]">
                {t('workspace.directory.empty')}
              </p>
            </div>
          ) : (
            <ul
              role="list"
              aria-label={t('workspace.directory.list', { path: displayPath })}
              className="min-h-0 flex-1 overflow-y-auto p-1.5"
            >
              {tree.entries.map((entry) => (
                <li key={entry.path}>
                  <button
                    type="button"
                    title={entry.path}
                    data-testid={`workspace-directory-row-${entry.path}`}
                    data-entry-kind={entry.isDirectory ? 'directory' : 'file'}
                    onClick={() => {
                      if (entry.isDirectory) navigateDirectory(entry.path)
                      else openFile(entry.path)
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-[var(--radius-md)] px-2 text-left text-[13px] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]"
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--color-text-tertiary)]">
                      {entry.isDirectory
                        ? <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
                        : <WorkspaceFileIcon path={entry.path} />}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                    {entry.isDirectory ? (
                      <ChevronRight
                        size={14}
                        strokeWidth={1.75}
                        aria-hidden="true"
                        className="shrink-0 text-[var(--color-text-tertiary)]"
                      />
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {tree?.state === 'ok' && tree.truncated ? (
            <p
              role="status"
              className="shrink-0 border-t border-[var(--color-border)] px-3 py-2 text-[12px] text-[var(--color-text-tertiary)]"
            >
              {t('workspace.files.directoryTruncated', {
                path: displayPath,
                shown: tree.entries.length,
                total: tree.totalCount ?? tree.entries.length,
              })}
            </p>
          ) : null}
        </div>

        <WorkspaceTreeSidebar open={treeOpen} onOpenChange={setTreeOpen}>
          <WorkspaceFileTreePane
            sessionId={sessionId}
            selectedPath={null}
            selectedDirectoryPath={dirPath}
            onOpen={openFile}
          />
        </WorkspaceTreeSidebar>
      </div>
    </div>
  )
}
