import { randomBytes } from 'node:crypto'

export type WorkspacePreviewGrant = {
  /** Session that minted the grant, for diagnostics and tests. */
  sessionId?: string
  /** Canonical directory the previewed document and its relative assets live under. */
  canonicalRoot: string
  expiresAt: number
}

const DEFAULT_GRANT_TTL_MS = 30 * 60 * 1000
const MAX_ACTIVE_GRANTS = 512

const activeGrants = new Map<string, WorkspacePreviewGrant>()

function pruneExpiredGrants(now: number): void {
  for (const [token, grant] of activeGrants) {
    if (grant.expiresAt <= now) activeGrants.delete(token)
  }
}

/**
 * Issue a short-lived grant for an in-app HTML preview.
 *
 * Native iframes cannot attach `Authorization: Bearer`, and a generated page
 * loads sibling CSS/JS/images as separate requests. The token travels as a URL
 * path segment so every relative/root-relative asset inherits it, and the grant
 * is scoped to the entry document's canonical directory so no other part of
 * the workspace becomes readable through the preview route.
 */
export function issueWorkspacePreviewGrant(
  grant: Omit<WorkspacePreviewGrant, 'expiresAt'>,
  ttlMs = DEFAULT_GRANT_TTL_MS,
): string {
  const now = Date.now()
  pruneExpiredGrants(now)
  while (activeGrants.size >= MAX_ACTIVE_GRANTS) {
    const oldestKey = activeGrants.keys().next().value
    if (!oldestKey) break
    activeGrants.delete(oldestKey)
  }
  const token = randomBytes(24).toString('base64url')
  activeGrants.set(token, { ...grant, expiresAt: now + ttlMs })
  return token
}

export function lookupWorkspacePreviewGrant(
  token: string | null | undefined,
): WorkspacePreviewGrant | null {
  if (!token) return null
  const grant = activeGrants.get(token)
  if (!grant) return null
  if (grant.expiresAt <= Date.now()) {
    activeGrants.delete(token)
    return null
  }
  return grant
}

export function clearWorkspacePreviewGrantsForTests(): void {
  activeGrants.clear()
}
