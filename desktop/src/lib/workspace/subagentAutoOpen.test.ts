import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDefaultSessionState, useChatStore } from '../../stores/chatStore'
import { useTabStore } from '../../stores/tabStore'
import { useWorkspaceStore } from '../../stores/workspaceStore'
import { installSubagentWorkspaceAutoOpen } from './subagentAutoOpen'

const SESSION = 'subagent-auto-open-session'

function startAgentTool(toolUseId = 'tool-1', input: unknown = { description: 'Audit auth' }) {
  useChatStore.getState().handleServerMessage(SESSION, {
    type: 'tool_use_complete',
    toolName: 'Agent',
    toolUseId,
    input,
  })
}

describe('installSubagentWorkspaceAutoOpen', () => {
  let uninstall: (() => void) | null = null

  beforeEach(() => {
    useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true)
    useTabStore.setState({
      tabs: [{ sessionId: SESSION, title: 'Main', type: 'session', status: 'idle' }],
      activeTabId: SESSION,
    })
    useChatStore.setState({
      sessions: { [SESSION]: createDefaultSessionState() },
    })
    uninstall = installSubagentWorkspaceAutoOpen()
  })

  afterEach(() => {
    uninstall?.()
    uninstall = null
  })

  it('opens the SubAgent run in the right workspace panel when the live Agent call starts', () => {
    startAgentTool()

    const workspace = useWorkspaceStore.getState().getSession(SESSION)
    expect(workspace.tabs).toEqual([
      expect.objectContaining({
        kind: 'subagent',
        sourceSessionId: SESSION,
        toolUseId: 'tool-1',
        title: 'Audit auth',
      }),
    ])
    expect(workspace.layout).toBe('split')
    expect(workspace.activeSideTabId).toBe(workspace.tabs[0]?.id)
    // Popping the panel out must not steal focus from the composer.
    expect(workspace.focus).toBeNull()
    expect(useTabStore.getState().tabs.some((tab) => tab.type === 'subagent')).toBe(false)
    expect(useTabStore.getState().activeTabId).toBe(SESSION)
  })

  it('ignores Agent Teams member launches', () => {
    startAgentTool('team-tool', {
      description: 'Review auth',
      name: 'reviewer',
      team_name: 'audit-team',
    })
    expect(useWorkspaceStore.getState().getSession(SESSION).tabs).toEqual([])
  })

  it('does not reopen the tab after the user closed it for the same start event', () => {
    startAgentTool()
    const tab = useWorkspaceStore.getState().getSession(SESSION).tabs[0]
    expect(tab?.kind).toBe('subagent')
    if (!tab) return
    useWorkspaceStore.getState().closeTab(SESSION, tab.id)
    expect(useWorkspaceStore.getState().getSession(SESSION).tabs).toEqual([])

    startAgentTool()
    expect(useWorkspaceStore.getState().getSession(SESSION).tabs).toEqual([])
  })

  it('ignores nested Agent calls streamed into an untagged synthetic session', () => {
    const runSessionId = '__subagent__parent-session__outer-tool'
    useChatStore.setState((state) => ({
      sessions: {
        ...state.sessions,
        [runSessionId]: createDefaultSessionState(),
      },
    }))
    useChatStore.getState().handleServerMessage(runSessionId, {
      type: 'tool_use_complete',
      toolName: 'Agent',
      toolUseId: 'nested-tool',
      input: { description: 'Nested audit' },
    })
    expect(useWorkspaceStore.getState().bySession).toEqual({})
  })

  it('opens a nested SubAgent under its canonical parent tool path', () => {
    const parentSession = 'nested-parent-session'
    useTabStore.setState({
      tabs: [{ sessionId: parentSession, title: 'Main', type: 'session', status: 'idle' }],
      activeTabId: parentSession,
    })
    const runSessionId = '__subagent__nested-parent-session__outer-tool'
    useChatStore.setState((state) => ({
      sessions: {
        ...state.sessions,
        [runSessionId]: {
          ...createDefaultSessionState(),
          subagentRunTarget: {
            sourceSessionId: parentSession,
            toolUseId: 'outer-tool',
            agentId: 'outer-agent',
          },
        },
      },
    }))
    useChatStore.getState().handleServerMessage(runSessionId, {
      type: 'tool_use_complete',
      toolName: 'Agent',
      toolUseId: 'nested-call',
      input: { description: 'Nested audit' },
    })

    const workspace = useWorkspaceStore.getState().getSession(parentSession)
    expect(workspace.tabs).toEqual([
      expect.objectContaining({
        kind: 'subagent',
        sourceSessionId: parentSession,
        toolUseId: 'outer-tool/outer-agent/nested-call',
        title: 'Nested audit',
      }),
    ])
    expect(workspace.layout).toBe('split')
  })
})
