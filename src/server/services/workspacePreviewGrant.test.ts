import { beforeEach, describe, expect, it } from 'bun:test'
import {
  clearWorkspacePreviewGrantsForTests,
  issueWorkspacePreviewGrant,
  lookupWorkspacePreviewGrant,
} from './workspacePreviewGrant.js'

beforeEach(() => {
  clearWorkspacePreviewGrantsForTests()
})

describe('workspacePreviewGrant', () => {
  it('issues a token scoped to the preview directory and session', () => {
    const token = issueWorkspacePreviewGrant({
      sessionId: 's1',
      canonicalRoot: '/workspace/outputs',
    })

    expect(lookupWorkspacePreviewGrant(token)).toMatchObject({
      sessionId: 's1',
      canonicalRoot: '/workspace/outputs',
    })
  })

  it('rejects unknown and expired tokens', () => {
    expect(lookupWorkspacePreviewGrant('missing')).toBeNull()
    expect(lookupWorkspacePreviewGrant(null)).toBeNull()

    const expired = issueWorkspacePreviewGrant(
      { sessionId: 's1', canonicalRoot: '/workspace' },
      -1,
    )
    expect(lookupWorkspacePreviewGrant(expired)).toBeNull()
    expect(lookupWorkspacePreviewGrant(expired)).toBeNull()
  })
})
