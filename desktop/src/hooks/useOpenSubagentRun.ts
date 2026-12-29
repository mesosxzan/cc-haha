import { useCallback } from 'react'
import { isDesktopRuntime } from '../lib/desktopRuntime'
import { workspaceOpen } from '../lib/workspace/openTarget'
import { useTabStore } from '../stores/tabStore'
import { useMobileViewport } from './useMobileViewport'

export type OpenSubagentRunRequest = {
  sourceSessionId: string
  toolUseId: string
  title?: string
  taskId?: string
  /** Only used by the mobile top-level tab fallback. */
  returnTabId?: string
  /** Top-level pages without a workspace panel (Agent Teams member runs) keep the tab path. */
  forceTab?: boolean
  background?: boolean
  focus?: boolean
}

export type OpenSubagentRunResult = {
  kind: 'tab' | 'workspace'
  tabId: string | null
}

/**
 * Open a SubAgent run in the right workspace panel on desktop, or fall back to
 * the legacy top-level tab on the phone/tablet shells where the workspace
 * sidebar is not a supported surface.
 */
export function useOpenSubagentRun() {
  const isMobileLayout = useMobileViewport() && !isDesktopRuntime()
  return useCallback((request: OpenSubagentRunRequest): OpenSubagentRunResult => {
    const title = request.title?.trim() || 'SubAgent'
    if (request.forceTab || isMobileLayout) {
      const tabId = useTabStore.getState().openSubagentTab(
        request.sourceSessionId,
        request.toolUseId,
        title,
        request.taskId,
        request.returnTabId,
      )
      return { kind: 'tab', tabId }
    }
    const tabId = workspaceOpen.subagent(request.sourceSessionId, request.toolUseId, {
      ...(request.title?.trim() ? { title: request.title.trim() } : {}),
      ...(request.taskId ? { taskId: request.taskId } : {}),
      ...(request.background ? { background: true } : {}),
      ...(request.focus === false ? { focus: false } : {}),
    })
    return { kind: 'workspace', tabId }
  }, [isMobileLayout])
}
