/**
 * Identity and discovery helpers for SubAgent run sessions.
 *
 * A SubAgent transcript is rendered in a synthetic chat session keyed by the
 * source session and the Agent tool call that spawned it. Both the legacy
 * top-level `subagent` tab and the workspace side tab use the same key so the
 * stream routing (`registerAgentRunSession`) and cached transcript stay shared.
 */

export const SUBAGENT_RUN_SESSION_PREFIX = '__subagent__'

export type SubagentRunTarget = {
  sourceSessionId: string
  toolUseId: string
  taskId?: string
  agentId?: string
}

export function subagentRunSessionId(sourceSessionId: string, toolUseId: string): string {
  return `${SUBAGENT_RUN_SESSION_PREFIX}${sourceSessionId}__${toolUseId}`
}

/**
 * A nested Agent call is addressed through its parent run's tool path so the
 * server can locate it in the parent transcript. Keep the composition in one
 * place for auto-open and the card's "Open run" action.
 */
export function canonicalNestedAgentToolUseId(
  runToolUseId: string | undefined,
  runAgentId: string | undefined,
  childToolUseId: string,
): string {
  if (runAgentId && runToolUseId) {
    return childToolUseId.includes('/')
      ? `${runToolUseId}/${childToolUseId}`
      : `${runToolUseId}/${runAgentId}/${childToolUseId}`
  }
  return childToolUseId
}

export function isSubagentRunSessionId(sessionId: string): boolean {
  return sessionId.startsWith(SUBAGENT_RUN_SESSION_PREFIX)
}

export type SubagentStartedEvent = {
  sourceSessionId: string
  toolUseId: string
  title: string
  taskId?: string
}

const startedListeners = new Set<(event: SubagentStartedEvent) => void>()

/**
 * Emitted when the live stream finishes a top-level `Agent` tool call (its
 * input is complete and the run is actually starting). History loads and
 * replays never reach this path, so they cannot auto-open stale runs.
 */
export function notifySubagentStarted(event: SubagentStartedEvent): void {
  for (const listener of [...startedListeners]) {
    try {
      listener(event)
    } catch (error) {
      console.error('[subagentRunSessions] listener failed:', error)
    }
  }
}

export function subscribeSubagentStarted(
  listener: (event: SubagentStartedEvent) => void,
): () => void {
  startedListeners.add(listener)
  return () => {
    startedListeners.delete(listener)
  }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

/**
 * Agent Teams member launches ride the same `Agent` tool name, but the runtime
 * only treats a call as a teammate spawn when `team_name` is explicitly set
 * (a plain `name` still addresses an ordinary SubAgent). Those belong to the
 * team workbench, not to the SubAgent sidebar, so auto-open must skip them.
 */
export function isTeamMemberAgentSpawnInput(input: unknown): boolean {
  const record = recordValue(input)
  if (!record) return false
  return typeof record.team_name === 'string' && record.team_name.trim().length > 0
}

export function subagentStartTitleFromInput(input: unknown): string {
  const record = recordValue(input)
  if (!record) return ''
  const description = typeof record.description === 'string' ? record.description.trim() : ''
  if (description) return description
  const prompt = typeof record.prompt === 'string' ? record.prompt.trim() : ''
  return prompt ? prompt.slice(0, 120) : ''
}

type VisibleSubagentWorkspaceTab = {
  kind?: string
  sourceSessionId?: string
  toolUseId?: string
  taskId?: string
}

type VisibleWorkspaceSession = {
  tabs?: ReadonlyArray<VisibleSubagentWorkspaceTab> | undefined
} | undefined

const visibleWorkspaceRuns = new Map<string, SubagentRunTarget>()
const workspaceSessionBySubagentRun = new Map<string, string>()

/**
 * Mirror the SubAgent tabs currently present in any workspace dock. The
 * registry keeps `chatStore` (cache retention) and lifecycle code from having
 * to import `workspaceStore` and form a store import cycle.
 */
export function syncVisibleWorkspaceSubagentRuns(
  bySession: Record<string, VisibleWorkspaceSession>,
): void {
  const next = new Map<string, SubagentRunTarget>()
  const nextWorkspaceByRun = new Map<string, string>()
  for (const [workspaceSessionId, state] of Object.entries(bySession)) {
    for (const tab of state?.tabs ?? []) {
      if (tab.kind !== 'subagent' || !tab.sourceSessionId || !tab.toolUseId) continue
      const runSessionId = subagentRunSessionId(tab.sourceSessionId, tab.toolUseId)
      next.set(runSessionId, {
        sourceSessionId: tab.sourceSessionId,
        toolUseId: tab.toolUseId,
        ...(tab.taskId ? { taskId: tab.taskId } : {}),
      })
      nextWorkspaceByRun.set(runSessionId, workspaceSessionId)
    }
  }
  visibleWorkspaceRuns.clear()
  for (const [sessionId, target] of next) visibleWorkspaceRuns.set(sessionId, target)
  workspaceSessionBySubagentRun.clear()
  for (const [runSessionId, workspaceSessionId] of nextWorkspaceByRun) {
    workspaceSessionBySubagentRun.set(runSessionId, workspaceSessionId)
  }
}

export function getVisibleWorkspaceSubagentRunSessionIds(): string[] {
  return [...visibleWorkspaceRuns.keys()]
}

export function isVisibleWorkspaceSubagentRunSession(sessionId: string): boolean {
  return visibleWorkspaceRuns.has(sessionId)
}

/**
 * A SubAgent side tab lives in its parent's workspace. Opens from the run's
 * own conversation (file links, previews, browser activity) must land in that
 * workspace instead of creating an unreachable one keyed by the run id.
 */
export function getWorkspaceSessionIdForSubagentRun(sessionId: string): string | null {
  return workspaceSessionBySubagentRun.get(sessionId) ?? null
}
