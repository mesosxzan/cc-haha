import { api } from '@/api/client'
import type { PermissionMode, ReasoningEffortLevel } from '@/types/settings'

export type SideChatSession = {
  sessionId: string
  parentSessionId: string
  workDir: string
  title: string
  ephemeral: true
  permissionMode?: PermissionMode
  runtimeProviderId?: string | null
  runtimeModelId?: string
  effortLevel?: ReasoningEffortLevel
}
function createSideChatId(): string {
  // Plain-http LAN H5 pages have no crypto.randomUUID (secure-context only).
  // The id is only an idempotency key for creating the child session.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = Math.floor(Math.random() * 16)
    const value = char === 'x' ? rand : (rand & 0x3) | 0x8
    return value.toString(16)
  })
}

export const sideChatsApi = {
  create(parentSessionId: string) {
    return api.post<SideChatSession>(`/api/sessions/${encodeURIComponent(parentSessionId)}/side-chats`, { sideChatId: createSideChatId() })
  },
  discard(parentSessionId: string, sideChatId: string) {
    return api.delete(`/api/sessions/${encodeURIComponent(parentSessionId)}/side-chats/${encodeURIComponent(sideChatId)}`)
  },
}
