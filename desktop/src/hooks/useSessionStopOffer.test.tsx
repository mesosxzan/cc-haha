import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDefaultSessionState, useChatStore } from '../stores/chatStore'
import { useSessionStopOffer } from './useSessionStopOffer'

const RUN_SESSION = '__subagent__parent-session__tool-1'

describe('useSessionStopOffer', () => {
  beforeEach(() => {
    useChatStore.setState({ sessions: {} })
  })

  afterEach(() => {
    cleanup()
    act(() => useChatStore.setState({ sessions: {} }))
  })

  it('never offers Stop for a sidebar SubAgent run session tagged with its run target', () => {
    useChatStore.setState({
      sessions: {
        [RUN_SESSION]: {
          ...createDefaultSessionState(),
          chatState: 'thinking',
          subagentRunTarget: { sourceSessionId: 'parent-session', toolUseId: 'tool-1' },
        },
      },
    })

    const { result } = renderHook(() => useSessionStopOffer(RUN_SESSION))
    expect(result.current).toBeNull()
  })

  it('still offers Stop to an ordinary running session', () => {
    useChatStore.setState({
      sessions: {
        'normal-session': {
          ...createDefaultSessionState(),
          chatState: 'thinking',
        },
      },
    })

    const { result } = renderHook(() => useSessionStopOffer('normal-session'))
    expect(result.current).toBe('turn')
  })
})
