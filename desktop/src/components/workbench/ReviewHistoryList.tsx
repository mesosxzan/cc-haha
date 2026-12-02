import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, History, RefreshCw, Undo2 } from 'lucide-react'
import { IconButton } from '@/components/ui/IconButton'
import { useTranslation } from '../../i18n'
import { formatMessageTimestamp } from '../../lib/formatMessageTimestamp'
import { useSettingsStore } from '../../stores/settingsStore'
import { useWorkspaceReviewStore } from '../../stores/workspaceReviewStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { PanelMessage } from '../workspace/surfaces/PanelMessage'
import type { WorkspaceReviewSource } from '../../lib/workspace/types'

/**
 * Recent commits under the change tree, like the VS Code source-control graph.
 * Clicking a commit switches the panel to the existing read-only `commit`
 * comparison (parent → commit), so the diff pipeline is shared, not duplicated.
 */
export function ReviewHistoryList({ sessionId, tabId, source, active = true }: {
  sessionId: string
  tabId: string
  source: WorkspaceReviewSource
  active?: boolean
}) {
  const t = useTranslation()
  const locale = useSettingsStore(state => state.locale)
  const history = useWorkspaceReviewStore(state => state.historyBySession[sessionId])
  const revision = useWorkspaceReviewStore(state => state.revisionBySession[sessionId])
  const [expanded, setExpanded] = useState(true)
  const [selectingSha, setSelectingSha] = useState<string | null>(null)
  const [selectError, setSelectError] = useState<string | null>(null)

  useEffect(() => {
    if (!active) return
    void useWorkspaceReviewStore.getState().loadHistory(sessionId, { force: true })
  }, [active, revision, sessionId])

  const commits = history?.commits ?? []
  const selectedSha = source.kind === 'commit' ? source.commit : null

  const selectCommit = async (sha: string) => {
    if (selectingSha) return
    setSelectingSha(sha)
    setSelectError(null)
    try {
      // Same contract as the ref editor: keep the current comparison visible
      // until the requested commit can actually load.
      const store = useWorkspaceReviewStore.getState()
      const nextSource: WorkspaceReviewSource = { kind: 'commit', commit: sha }
      await store.load(sessionId, nextSource, { force: true })
      const result = store.getEntry(sessionId, nextSource)
      if (result.error || result.status?.state !== 'ok') {
        setSelectError(result.error ?? t('workspace.review.refUnavailable'))
        return
      }
      useWorkspaceStore.getState().setReviewSource(sessionId, tabId, nextSource)
    } finally {
      setSelectingSha(null)
    }
  }

  return (
    <section
      data-testid="workspace-review-history"
      className={`flex min-h-0 shrink-0 flex-col border-t border-[var(--color-border)] ${expanded ? 'max-h-[45%]' : ''}`}
    >
      <div className="flex shrink-0 items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(current => !current)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[var(--radius-xs)] px-1 py-0.5 text-left text-[12px] font-medium text-[var(--color-text-secondary)] outline-none transition-colors hover:text-[var(--color-text-primary)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-border-focus)]"
          aria-label={t(expanded ? 'workspace.review.history.collapse' : 'workspace.review.history.expand')}
        >
          {expanded
            ? <ChevronDown size={12} strokeWidth={2} aria-hidden="true" className="shrink-0" />
            : <ChevronRight size={12} strokeWidth={2} aria-hidden="true" className="shrink-0" />}
          <History size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-[var(--color-text-tertiary)]" />
          <span className="min-w-0 truncate">{t('workspace.review.history.title')}</span>
        </button>
        {selectedSha ? (
          <button
            type="button"
            data-testid="workspace-review-history-back"
            onClick={() => useWorkspaceStore.getState().setReviewSource(sessionId, tabId, { kind: 'uncommitted' })}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[var(--radius-xs)] px-1.5 text-[11px] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]"
          >
            <Undo2 size={12} strokeWidth={1.75} aria-hidden="true" />
            {t('workspace.review.history.backToChanges')}
          </button>
        ) : null}
        <IconButton
          icon={<RefreshCw size={13} strokeWidth={1.75} />}
          size="xs"
          tone="muted"
          label={t('workspace.review.history.refresh')}
          disabled={history?.loading}
          onClick={() => { void useWorkspaceReviewStore.getState().loadHistory(sessionId, { force: true }) }}
        />
      </div>
      {expanded ? (
        <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
          {selectError ? <PanelMessage compact tone="error" message={selectError} /> : null}
          {history?.error ? (
            <PanelMessage compact tone="error" message={t('workspace.review.history.error')} />
          ) : history?.loading && commits.length === 0 ? (
            <PanelMessage compact busy message={t('workspace.review.history.title')} />
          ) : commits.length === 0 ? (
            <PanelMessage compact message={t('workspace.review.history.empty')} />
          ) : (
            <ul aria-label={t('workspace.review.history.title')} className="m-0 list-none p-0">
              {commits.map((commit) => {
                const selected = selectedSha === commit.sha
                return (
                  <li key={commit.sha}>
                    <button
                      type="button"
                      data-testid={`workspace-review-history-${commit.sha}`}
                      aria-current={selected ? 'true' : undefined}
                      disabled={selectingSha !== null}
                      onClick={() => { void selectCommit(commit.sha) }}
                      className={[
                        'flex w-full flex-col gap-0.5 rounded-[var(--radius-xs)] px-1.5 py-1 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--color-border-focus)] disabled:cursor-wait',
                        selected
                          ? 'bg-[var(--color-surface-selected)] text-[var(--color-text-primary)]'
                          : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-hover)]',
                      ].join(' ')}
                    >
                      <span className={`min-w-0 truncate text-[12px] ${selected ? 'font-medium' : ''}`} title={commit.subject}>
                        {commit.subject}
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-[var(--color-text-tertiary)]">
                        <span className="min-w-0 truncate">{commit.author}</span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{formatMessageTimestamp(commit.timestamp * 1000, t, locale)}</span>
                        <span className="ml-auto shrink-0 font-mono">{commit.shortSha}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
              {history?.hasMore ? (
                <li>
                  <button
                    type="button"
                    data-testid="workspace-review-history-more"
                    disabled={history.loading}
                    onClick={() => { void useWorkspaceReviewStore.getState().loadHistory(sessionId, { append: true }) }}
                    className="mt-1 flex h-7 w-full items-center justify-center rounded-[var(--radius-xs)] text-[12px] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] disabled:opacity-50"
                  >
                    {t('workspace.review.history.loadMore')}
                  </button>
                </li>
              ) : null}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  )
}