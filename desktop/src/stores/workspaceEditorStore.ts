import { create } from 'zustand'

/**
 * In-memory drafts for the workspace text editor.
 *
 * Keyed by `sessionId::path` so switching tabs or panels keeps unsaved edits.
 * Nothing here is persisted: a reload drops drafts (the UI guards the tab/close
 * paths) and no storage migration is involved.
 */

export type WorkspaceEditorMode = 'view' | 'edit'

export type WorkspaceEditorDraft = {
  mode: WorkspaceEditorMode
  /** Current editor text, possibly ahead of the file on disk. */
  draftContent: string
  /** Content of the last known on-disk version (loaded or saved). */
  baseContent: string
  /** Server content version matching baseContent. */
  baseVersion: string
  saving: boolean
  saveError: string | null
  conflict: boolean
  /** Disk changed underneath a dirty draft; save will need reload or overwrite. */
  externalChange: boolean
}

type WorkspaceEditorStore = {
  draftsByKey: Record<string, WorkspaceEditorDraft | undefined>
  openEditor: (sessionId: string, path: string, content: string, version: string) => void
  leaveEditor: (sessionId: string, path: string) => void
  updateDraft: (sessionId: string, path: string, content: string) => void
  markSaving: (sessionId: string, path: string) => void
  markSaved: (sessionId: string, path: string, saved: { content: string; version: string }) => void
  markConflict: (sessionId: string, path: string) => void
  markSaveError: (sessionId: string, path: string, message: string) => void
  syncFromDisk: (sessionId: string, path: string, file: {
    content: string
    version: string
    editable: boolean
  }) => void
  resetToDisk: (sessionId: string, path: string, content: string, version: string) => void
  discardDraft: (sessionId: string, path: string) => void
  discardSession: (sessionId: string) => void
}

export function workspaceEditorKey(sessionId: string, path: string) {
  return `${sessionId}::${path}`
}

export function isDraftDirty(draft: WorkspaceEditorDraft | undefined): boolean {
  return Boolean(draft && draft.draftContent !== draft.baseContent)
}

export const useWorkspaceEditorStore = create<WorkspaceEditorStore>((set) => ({
  draftsByKey: {},

  openEditor: (sessionId, path, content, version) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (existing) {
      if (isDraftDirty(existing)) {
        return {
          draftsByKey: {
            ...state.draftsByKey,
            [key]: { ...existing, mode: 'edit' },
          },
        }
      }
      return {
        draftsByKey: {
          ...state.draftsByKey,
          [key]: {
            ...existing,
            mode: 'edit',
            draftContent: content,
            baseContent: content,
            baseVersion: version,
            saving: false,
            saveError: null,
            conflict: false,
            externalChange: false,
          },
        },
      }
    }
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: {
          mode: 'edit',
          draftContent: content,
          baseContent: content,
          baseVersion: version,
          saving: false,
          saveError: null,
          conflict: false,
          externalChange: false,
        },
      },
    }
  }),

  leaveEditor: (sessionId, path) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (!existing) return state
    if (!isDraftDirty(existing)) {
      const { [key]: _removed, ...rest } = state.draftsByKey
      return { draftsByKey: rest }
    }
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: { ...existing, mode: 'view' },
      },
    }
  }),

  updateDraft: (sessionId, path, content) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (!existing) return state
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: { ...existing, draftContent: content, saveError: null },
      },
    }
  }),

  markSaving: (sessionId, path) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (!existing) return state
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: { ...existing, saving: true, saveError: null },
      },
    }
  }),

  markSaved: (sessionId, path, saved) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (!existing) return state
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: {
          ...existing,
          baseContent: saved.content,
          baseVersion: saved.version,
          saving: false,
          saveError: null,
          conflict: false,
          externalChange: false,
        },
      },
    }
  }),

  markConflict: (sessionId, path) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (!existing) return state
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: { ...existing, saving: false, conflict: true, saveError: null },
      },
    }
  }),

  markSaveError: (sessionId, path, message) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (!existing) return state
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: { ...existing, saving: false, saveError: message },
      },
    }
  }),

  syncFromDisk: (sessionId, path, file) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (!existing) return state
    if (!file.editable) {
      if (!isDraftDirty(existing)) {
        const { [key]: _removed, ...rest } = state.draftsByKey
        return { draftsByKey: rest }
      }
      return {
        draftsByKey: {
          ...state.draftsByKey,
          [key]: { ...existing, externalChange: true },
        },
      }
    }
    if (isDraftDirty(existing)) {
      if (file.version !== existing.baseVersion) {
        return {
          draftsByKey: {
            ...state.draftsByKey,
            [key]: { ...existing, externalChange: true },
          },
        }
      }
      return state
    }
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: {
          ...existing,
          draftContent: file.content,
          baseContent: file.content,
          baseVersion: file.version,
          externalChange: false,
        },
      },
    }
  }),

  resetToDisk: (sessionId, path, content, version) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    const existing = state.draftsByKey[key]
    if (!existing) return state
    return {
      draftsByKey: {
        ...state.draftsByKey,
        [key]: {
          ...existing,
          draftContent: content,
          baseContent: content,
          baseVersion: version,
          saving: false,
          saveError: null,
          conflict: false,
          externalChange: false,
        },
      },
    }
  }),

  discardDraft: (sessionId, path) => set((state) => {
    const key = workspaceEditorKey(sessionId, path)
    if (!(key in state.draftsByKey)) return state
    const { [key]: _removed, ...rest } = state.draftsByKey
    return { draftsByKey: rest }
  }),

  discardSession: (sessionId) => set((state) => {
    const prefix = `${sessionId}::`
    const draftsByKey = Object.fromEntries(
      Object.entries(state.draftsByKey).filter(([key]) => !key.startsWith(prefix)),
    ) as Record<string, WorkspaceEditorDraft | undefined>
    return { draftsByKey }
  }),
}))

export function editorDraftFor(sessionId: string, path: string): WorkspaceEditorDraft | undefined {
  return useWorkspaceEditorStore.getState().draftsByKey[workspaceEditorKey(sessionId, path)]
}

export function hasUnsavedEdits(sessionId: string, paths: readonly string[]): boolean {
  const drafts = useWorkspaceEditorStore.getState().draftsByKey
  return paths.some((path) => isDraftDirty(drafts[workspaceEditorKey(sessionId, path)]))
}

export function unsavedEditPaths(sessionId: string, paths: readonly string[]): string[] {
  const drafts = useWorkspaceEditorStore.getState().draftsByKey
  return paths.filter((path) => isDraftDirty(drafts[workspaceEditorKey(sessionId, path)]))
}
