import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubagentRunResponse } from '../../api/subagents'

vi.mock('../../api/subagents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/subagents')>()),
  subagentsApi: {
    getRunByTool: vi.fn(),
    getRunByAgent: vi.fn(),
    sendMessage: vi.fn(),
  },
}))

import { subagentsApi } from '../../api/subagents'
import { setComposerText } from '../chat/composerTestUtils'
import { useChatStore } from '../../stores/chatStore'
import { useSettingsStore } from '../../stores/settingsStore'
import { useTabStore } from '../../stores/tabStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { resolveWorkspaceSessionId } from '../../lib/sideChatSessions'
import { WorkspaceSubagentTab } from './WorkspaceSubagentTab'
import type { WorkspaceSubagentTab as WorkspaceSubagentTabModel } from '../../lib/workspace/types'

const PARENT_SESSION = 'parent-session'
const WORKSPACE_SESSION = PARENT_SESSION
const TOOL_USE_ID = 'tool-1'
const TASK_ID = 'agent-1'
const RUN_SESSION_ID = `__subagent__${PARENT_SESSION}__${TOOL_USE_ID}`

function subagentRun(overrides: Partial<SubagentRunResponse> = {}): SubagentRunResponse {
  return {
    sessionId: PARENT_SESSION,
    toolUseId: TOOL_USE_ID,
    agentId: 'abc123',
    status: 'completed',
    description: 'Audit auth',
    prompt: 'Read the auth module',
    summary: 'Found a seam',
    messages: [
      {
        id: 'msg-user',
        type: 'user',
        content: 'Read the auth module',
        timestamp: '2026-07-03T10:20:11.000Z',
      },
      {
        id: 'msg-assistant',
        type: 'assistant',
        content: [{ type: 'text', text: 'Auth module checked.' }],
        timestamp: '2026-07-03T10:20:11.000Z',
      },
    ],
    truncated: false,
    source: 'subagent-jsonl',
    ...overrides,
  }
}

function openWorkspaceTab(): WorkspaceSubagentTabModel {
  const tabId = useWorkspaceStore.getState().openTarget(WORKSPACE_SESSION, {
    kind: 'subagent',
    sourceSessionId: PARENT_SESSION,
    toolUseId: TOOL_USE_ID,
    taskId: TASK_ID,
    title: 'Audit auth',
  })
  const tab = tabId ? useWorkspaceStore.getState().getTab(WORKSPACE_SESSION, tabId) : null
  if (!tab || tab.kind !== 'subagent') throw new Error('subagent workspace tab was not created')
  return tab
}

describe('WorkspaceSubagentTab', () => {
  beforeEach(() => {
    useSettingsStore.setState({ locale: 'en' })
    useChatStore.setState({ sessions: {} })
    useTabStore.setState({
      tabs: [{ sessionId: PARENT_SESSION, title: 'Parent', type: 'session', status: 'idle' }],
      activeTabId: PARENT_SESSION,
    })
    useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true)
    vi.mocked(subagentsApi.getRunByTool).mockReset()
    vi.mocked(subagentsApi.getRunByAgent).mockReset()
    vi.mocked(subagentsApi.sendMessage).mockReset()
  })

  afterEach(() => {
    for (const session of Object.values(useChatStore.getState().sessions)) {
      if (session.elapsedTimer) clearInterval(session.elapsedTimer)
    }
    cleanup()
  })

  it('renders the run in the sidebar, tags its synthetic session, and sends follow-ups through the source session', async () => {
    vi.mocked(subagentsApi.getRunByTool).mockResolvedValue(subagentRun({ canSendMessage: true }))
    vi.mocked(subagentsApi.sendMessage).mockResolvedValue({ ok: true, agent_id: 'abc123', delivery: 'resumed' })
    const tab = openWorkspaceTab()

    render(<WorkspaceSubagentTab workspaceSessionId={WORKSPACE_SESSION} tab={tab} />)

    expect(await screen.findByTestId('subagent-conversation')).toBeInTheDocument()
    expect(screen.getByTestId(`workspace-subagent-${TOOL_USE_ID}`)).toBeInTheDocument()
    expect(screen.getByTestId('session-chat-surface')).toHaveAttribute('data-session-chat-kind', 'agent')
    const conversationColumn = screen.getByTestId('agent-run-conversation-column')
    expect(conversationColumn).toHaveClass('min-w-0')
    expect(conversationColumn).not.toHaveClass('min-w-[360px]')

    await waitFor(() => {
      expect(useChatStore.getState().sessions[RUN_SESSION_ID]?.subagentRunTarget).toEqual({
        sourceSessionId: PARENT_SESSION,
        toolUseId: TOOL_USE_ID,
        taskId: TASK_ID,
        agentId: 'abc123',
      })
    })
    // Links and previews opened from the run land in the hosting workspace.
    expect(resolveWorkspaceSessionId(RUN_SESSION_ID)).toBe(WORKSPACE_SESSION)
    // No top-level subagent tab is created for the sidebar presentation.
    expect(useTabStore.getState().tabs.some((candidate) => candidate.type === 'subagent')).toBe(false)

    setComposerText('Please continue.')
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })

    await waitFor(() => {
      expect(subagentsApi.sendMessage).toHaveBeenCalledWith(
        PARENT_SESSION,
        TOOL_USE_ID,
        'Please continue.',
        TASK_ID,
      )
    })
  })

  it('opens a nested Agent in the same workspace sidebar with its canonical tool path', async () => {
    vi.mocked(subagentsApi.getRunByTool).mockResolvedValue(subagentRun({
      messages: [
        {
          id: 'nested-agent-use',
          type: 'assistant',
          content: [{
            type: 'tool_use',
            id: 'nested-call',
            name: 'Agent',
            input: { description: 'Nested audit' },
          }],
          timestamp: '2026-07-03T10:20:11.000Z',
        },
      ],
    }))
    const tab = openWorkspaceTab()
    render(<WorkspaceSubagentTab workspaceSessionId={WORKSPACE_SESSION} tab={tab} />)

    const conversation = await screen.findByTestId('subagent-conversation')
    fireEvent.click(within(conversation).getByRole('button', { name: /dispatched an agent/i }))
    fireEvent.click(within(conversation).getByRole('button', { name: /Open run Nested audit/ }))

    const workspace = useWorkspaceStore.getState().getSession(WORKSPACE_SESSION)
    expect(workspace.tabs).toHaveLength(2)
    expect(workspace.tabs).toContainEqual(expect.objectContaining({
      kind: 'subagent',
      sourceSessionId: PARENT_SESSION,
      toolUseId: `${TOOL_USE_ID}/abc123/nested-call`,
      title: 'Nested audit',
    }))
    expect(workspace.activeSideTabId).toBe(
      workspace.tabs.find((candidate) => candidate.kind === 'subagent' && candidate.toolUseId.includes('/'))?.id,
    )
    expect(useTabStore.getState().tabs.some((candidate) => candidate.type === 'subagent')).toBe(false)
  })

  it('closes the workspace tab when Back is pressed', async () => {
    vi.mocked(subagentsApi.getRunByTool).mockResolvedValue(subagentRun())
    const tab = openWorkspaceTab()
    render(<WorkspaceSubagentTab workspaceSessionId={WORKSPACE_SESSION} tab={tab} />)
    await screen.findByTestId('subagent-conversation')

    fireEvent.click(screen.getByRole('button', { name: /back to parent/i }))

    const workspace = useWorkspaceStore.getState().getSession(WORKSPACE_SESSION)
    expect(workspace.tabs).toEqual([])
    expect(workspace.layout).toBe('hidden')
  })
})
