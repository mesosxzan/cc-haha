import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ mobile: false }))

vi.mock('./useMobileViewport', () => ({
  useMobileViewport: () => mocks.mobile,
}))
vi.mock('../lib/desktopRuntime', () => ({
  isDesktopRuntime: () => false,
}))

import { useTabStore } from '../stores/tabStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { useOpenSubagentRun } from './useOpenSubagentRun'

describe('useOpenSubagentRun', () => {
  beforeEach(() => {
    mocks.mobile = false
    useTabStore.setState({ tabs: [], activeTabId: null })
    useWorkspaceStore.setState(useWorkspaceStore.getInitialState(), true)
  })

  it('opens a surface-side workspace tab on desktop', () => {
    const { result } = renderHook(() => useOpenSubagentRun())
    result.current({
      sourceSessionId: 'parent-session',
      toolUseId: 'tool-1',
      title: 'Audit auth',
      taskId: 'agent-1',
    })

    expect(useWorkspaceStore.getState().getSession('parent-session').tabs).toEqual([
      expect.objectContaining({
        kind: 'subagent',
        sourceSessionId: 'parent-session',
        toolUseId: 'tool-1',
        taskId: 'agent-1',
        title: 'Audit auth',
      }),
    ])
    expect(useTabStore.getState().tabs).toEqual([])
  })

  it('keeps the top-level tab fallback on the phone/tablet shells', () => {
    mocks.mobile = true
    const { result } = renderHook(() => useOpenSubagentRun())
    const opened = result.current({
      sourceSessionId: 'parent-session',
      toolUseId: 'tool-1',
      title: 'Audit auth',
      taskId: 'agent-1',
      returnTabId: 'team-member:reviewer',
    })

    expect(opened).toEqual({
      kind: 'tab',
      tabId: '__subagent__parent-session__tool-1',
    })
    expect(useTabStore.getState().tabs).toEqual([
      expect.objectContaining({
        sessionId: '__subagent__parent-session__tool-1',
        type: 'subagent',
        sourceSessionId: 'parent-session',
        subagentToolUseId: 'tool-1',
        subagentTaskId: 'agent-1',
        returnTabId: 'team-member:reviewer',
      }),
    ])
    expect(useTabStore.getState().activeTabId).toBe('__subagent__parent-session__tool-1')
    expect(useWorkspaceStore.getState().bySession).toEqual({})
  })

  it('keeps the tab path for top-level pages that have no workspace panel', () => {
    const { result } = renderHook(() => useOpenSubagentRun())
    const opened = result.current({
      sourceSessionId: 'reviewer-session',
      toolUseId: 'nested-tool',
      title: 'Nested review',
      returnTabId: 'team-member:reviewer',
      forceTab: true,
    })

    expect(opened).toEqual({
      kind: 'tab',
      tabId: '__subagent__reviewer-session__nested-tool',
    })
    expect(useTabStore.getState().tabs).toEqual([
      expect.objectContaining({
        type: 'subagent',
        sourceSessionId: 'reviewer-session',
        subagentToolUseId: 'nested-tool',
        returnTabId: 'team-member:reviewer',
      }),
    ])
    expect(useWorkspaceStore.getState().bySession).toEqual({})
  })
})
