import { subscribeSubagentStarted } from '../subagentRunSessions'
import { workspaceOpen } from './openTarget'

/**
 * A SubAgent starting used to require a click to leave the parent chat. Keep
 * it visible by opening its run in the right workspace panel as soon as the
 * live stream completes the `Agent` tool call. The panel pops out without
 * stealing focus from the composer, and a closed tab is not reopened by the
 * same event.
 */
export function installSubagentWorkspaceAutoOpen(): () => void {
  const opened = new Set<string>()
  return subscribeSubagentStarted((event) => {
    const key = `${event.sourceSessionId}\u0000${event.toolUseId}`
    if (opened.has(key)) return
    opened.add(key)
    workspaceOpen.subagent(event.sourceSessionId, event.toolUseId, {
      ...(event.title ? { title: event.title } : {}),
      ...(event.taskId ? { taskId: event.taskId } : {}),
      focus: false,
    })
  })
}
