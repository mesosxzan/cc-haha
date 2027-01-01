import { describe, expect, it } from 'vitest'
import type { SessionListItem } from '../../types/session'
import {
  SIDEBAR_RECENT_MAX_COUNT,
  SIDEBAR_RECENT_VISIBLE_COUNT,
  selectSidebarRecentSessions,
} from './sidebarRecentSessions'

function makeSession(
  id: string,
  projectRoot: string,
  modifiedAt: string,
  overrides: Partial<SessionListItem> = {},
): SessionListItem {
  return {
    id,
    title: id,
    createdAt: modifiedAt,
    modifiedAt,
    messageCount: 1,
    projectPath: projectRoot,
    projectRoot,
    workDir: projectRoot,
    workDirExists: true,
    ...overrides,
  }
}

describe('selectSidebarRecentSessions', () => {
  it('keeps the sidebar limits at five visible rows and ten total', () => {
    expect(SIDEBAR_RECENT_VISIBLE_COUNT).toBe(5)
    expect(SIDEBAR_RECENT_MAX_COUNT).toBe(10)
  })

  it('orders recent history newest first and ignores duplicate ids', () => {
    const sessions = [
      makeSession('older', '/workspace/alpha', '2026-05-01T08:00:00.000Z'),
      makeSession('newest', '/workspace/beta', '2026-05-01T10:00:00.000Z'),
      makeSession('middle', '/workspace/alpha', '2026-05-01T09:00:00.000Z'),
    ]

    const picked = selectSidebarRecentSessions({
      sessions,
      recentSessionIds: ['older', 'newest', 'middle', 'newest'],
    })

    expect(picked.map((session) => session.id)).toEqual(['newest', 'middle', 'older'])
  })

  it('breaks identical timestamps by id like the server history ordering', () => {
    const at = '2026-05-01T10:00:00.000Z'
    const sessions = [
      makeSession('b', '/workspace/alpha', at),
      makeSession('a', '/workspace/alpha', at),
    ]

    expect(selectSidebarRecentSessions({
      sessions,
      recentSessionIds: ['b', 'a'],
    }).map((session) => session.id)).toEqual(['a', 'b'])
  })

  it('excludes hidden projects, archived sessions, empty drafts, and unloaded ids', () => {
    const sessions = [
      makeSession('visible', '/workspace/alpha', '2026-05-01T10:00:00.000Z'),
      makeSession('hidden', '/workspace/hidden', '2026-05-01T11:00:00.000Z'),
      makeSession('archived', '/workspace/alpha', '2026-05-01T12:00:00.000Z', { archived: true }),
      makeSession('draft', '/workspace/alpha', '2026-05-01T13:00:00.000Z', { messageCount: 0 }),
    ]

    const picked = selectSidebarRecentSessions({
      sessions,
      recentSessionIds: ['hidden', 'archived', 'draft', 'missing', 'visible'],
      hiddenProjectKeys: new Set(['/workspace/hidden']),
    })

    expect(picked.map((session) => session.id)).toEqual(['visible'])
  })

  it('caps the result at ten rows even when more history is loaded', () => {
    const sessions = Array.from({ length: 15 }, (_, index) => (
      makeSession(
        `session-${String(index).padStart(2, '0')}`,
        '/workspace/alpha',
        new Date(Date.UTC(2026, 4, 1, 12, index)).toISOString(),
      )
    ))

    const picked = selectSidebarRecentSessions({
      sessions,
      recentSessionIds: sessions.map((session) => session.id),
    })

    expect(picked).toHaveLength(10)
    expect(picked[0]?.id).toBe('session-14')
    expect(picked[9]?.id).toBe('session-05')
  })
})
