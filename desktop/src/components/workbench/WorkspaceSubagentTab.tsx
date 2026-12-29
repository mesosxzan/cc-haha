import { useTranslation } from '@/i18n'
import { SubagentRunPage } from '@/pages/SubagentRunPage'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { WorkspaceSubagentTab as WorkspaceSubagentTabModel } from '@/lib/workspace/types'

export type WorkspaceSubagentTabProps = {
  workspaceSessionId: string
  tab: WorkspaceSubagentTabModel
  active?: boolean
}

/**
 * A SubAgent run rendered inside the right workspace panel. Closing the side
 * tab is the workspace equivalent of the old page's "back to parent" button.
 */
export function WorkspaceSubagentTab({ workspaceSessionId, tab, active = true }: WorkspaceSubagentTabProps) {
  const t = useTranslation()
  const title = tab.title.trim() || t('workspace.subagentTabTitle')
  return (
    <div
      data-testid={`workspace-subagent-${tab.toolUseId}`}
      className="flex min-h-0 flex-1 flex-col"
    >
      <SubagentRunPage
        sourceSessionId={tab.sourceSessionId}
        toolUseId={tab.toolUseId}
        taskId={tab.taskId}
        title={title}
        embedded
        active={active}
        onBack={() => useWorkspaceStore.getState().closeTab(workspaceSessionId, tab.id)}
      />
    </div>
  )
}
