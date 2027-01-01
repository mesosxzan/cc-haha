import { useEffect, useId, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { TranslationKey } from '../../i18n'
import type { SessionListItem } from '../../types/session'
import { SidebarSessionCard } from './SidebarSessionCard'
import {
  SIDEBAR_RECENT_MAX_COUNT,
  SIDEBAR_RECENT_VISIBLE_COUNT,
} from './sidebarRecentSessions'

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string

export type SidebarRecentListProps = {
  sessions: SessionListItem[]
  activeTabId: string | null
  runningSessionIds: ReadonlySet<string>
  attentionSessionIds: ReadonlySet<string>
  pinnedSessionIds?: ReadonlySet<string>
  renamingId: string | null
  renameValue: string
  onRenameChange: (value: string) => void
  onFinishRename: () => void
  onCancelRename: () => void
  onSessionClick: (event: React.MouseEvent, session: SessionListItem) => void
  onSessionContextMenu: (event: React.MouseEvent, sessionId: string) => void
  onSessionOpenMenu?: (event: React.MouseEvent<HTMLButtonElement>, sessionId: string) => void
  t: Translate
}

/**
 * Top-level Recent group, a peer of the grouped project/task sections. Five
 * rows show by default; the rest of the ten-row cap unfolds in place, and the
 * whole module can collapse/expand from its heading. Rows show only the thread
 * title and relative time, never the owning project.
 */
export function SidebarRecentList({
  sessions,
  activeTabId,
  runningSessionIds,
  attentionSessionIds,
  pinnedSessionIds,
  renamingId,
  renameValue,
  onRenameChange,
  onFinishRename,
  onCancelRename,
  onSessionClick,
  onSessionContextMenu,
  onSessionOpenMenu,
  t,
}: SidebarRecentListProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const titleId = useId()
  const listId = useId()
  const cappedSessions = sessions.slice(0, SIDEBAR_RECENT_MAX_COUNT)
  const hasMore = cappedSessions.length > SIDEBAR_RECENT_VISIBLE_COUNT

  useEffect(() => {
    if (!hasMore) setExpanded(false)
  }, [hasMore])

  if (cappedSessions.length === 0) return null

  const visibleSessions = expanded || !hasMore
    ? cappedSessions
    : cappedSessions.slice(0, SIDEBAR_RECENT_VISIBLE_COUNT)
  const hiddenCount = cappedSessions.length - SIDEBAR_RECENT_VISIBLE_COUNT

  return (
    <section
      data-testid="sidebar-recent-sessions-section"
      aria-labelledby={titleId}
      className="mb-3"
    >
      <div className="flex h-7 items-center pl-2 pr-0.5">
        <h2 id={titleId} className="min-w-0 flex-1">
          <button
            type="button"
            data-testid="sidebar-recent-collapse-toggle"
            aria-expanded={!collapsed}
            aria-controls={collapsed ? undefined : listId}
            onClick={() => setCollapsed((current) => !current)}
            className="-ml-1 flex min-w-0 items-center gap-0.5 rounded-[var(--radius-sm)] px-1 py-0.5 text-[12px] font-semibold text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-sidebar-item-hover)] hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]"
          >
            <span className="truncate">{t('sidebar.recentSessions')}</span>
            {collapsed ? (
              <ChevronRight size={13} strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </h2>
      </div>
      {!collapsed && (
        <>
          <div id={listId}>
            {visibleSessions.map((session) => (
              <div
                key={session.id}
                data-testid="sidebar-recent-session-row"
                data-sidebar-recent-session-id={session.id}
                className="group/session-row relative mb-px last:mb-0"
              >
                {renamingId === session.id ? (
                  <input
                    autoFocus
                    aria-label={t('common.rename')}
                    value={renameValue}
                    onChange={(event) => onRenameChange(event.target.value)}
                    onBlur={onFinishRename}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') onFinishRename()
                      if (event.key === 'Escape') onCancelRename()
                    }}
                    className="v6c-field h-[30px] w-full rounded-[var(--radius-control)] border border-[var(--color-border-focus)] px-2.5 text-[13px] text-[var(--color-text-primary)] outline-none"
                  />
                ) : (
                  <SidebarSessionCard
                    session={session}
                    variant="recent"
                    isPinned={Boolean(pinnedSessionIds?.has(session.id))}
                    isActive={session.id === activeTabId}
                    isSelected={false}
                    isRunning={runningSessionIds.has(session.id)}
                    needsAttention={attentionSessionIds.has(session.id)}
                    isBatchMode={false}
                    onClick={onSessionClick}
                    onContextMenu={onSessionContextMenu}
                    onOpenMenu={onSessionOpenMenu}
                    t={t}
                  />
                )}
              </div>
            ))}
          </div>
          {hasMore && (
            <div className="mt-px flex justify-start">
              <button
                type="button"
                data-testid="sidebar-recent-toggle"
                aria-expanded={expanded}
                onClick={() => setExpanded((current) => !current)}
                className="inline-flex h-7 items-center justify-start rounded-[var(--radius-control)] px-2 text-[12px] text-[var(--color-text-tertiary)] transition-colors hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]"
              >
                {expanded
                  ? t('sidebar.recentShowLess')
                  : t('sidebar.recentShowMore', { count: hiddenCount })}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
