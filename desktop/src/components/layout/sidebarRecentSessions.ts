import type { SessionListItem } from '../../types/session'
import { getSessionProjectKey } from './sidebarTaskGroups'

export const SIDEBAR_RECENT_VISIBLE_COUNT = 5
export const SIDEBAR_RECENT_MAX_COUNT = 10

type SelectSidebarRecentSessionsOptions = {
  sessions: readonly SessionListItem[]
  recentSessionIds: Iterable<string>
  hiddenProjectKeys?: ReadonlySet<string>
  limit?: number
}

function sessionModifiedTime(session: SessionListItem): number {
  const timestamp = Date.parse(session.modifiedAt)
  return Number.isFinite(timestamp) ? timestamp : 0
}

/**
 * Pick the most recently active sessions loaded through the global recent
 * history. Hidden projects and empty drafts never enter the sidebar's Recent
 * group, even though they remain available to global search and the task view
 * keeps its own visibility rules.
 */
export function selectSidebarRecentSessions({
  sessions,
  recentSessionIds,
  hiddenProjectKeys,
  limit = SIDEBAR_RECENT_MAX_COUNT,
}: SelectSidebarRecentSessionsOptions): SessionListItem[] {
  const sessionsById = new Map(sessions.map((session) => [session.id, session]))
  const selected: SessionListItem[] = []
  const seen = new Set<string>()
  for (const id of recentSessionIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const session = sessionsById.get(id)
    if (!session || session.archived || session.messageCount <= 0) continue
    if (hiddenProjectKeys?.has(getSessionProjectKey(session))) continue
    selected.push(session)
  }
  selected.sort((a, b) => (
    sessionModifiedTime(b) - sessionModifiedTime(a)
    || a.id.localeCompare(b.id)
  ))
  return selected.slice(0, Math.min(Math.max(0, limit), SIDEBAR_RECENT_MAX_COUNT))
}
