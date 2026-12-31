import { useCallback } from 'react'
import { ApiError } from '@/api/client'
import { sessionsApi } from '@/api/sessions'
import { useTranslation } from '@/i18n'
import { useServerConnectionStore } from '@/stores/serverConnectionStore'
import { useUIStore } from '@/stores/uiStore'
import {
  useWorkspaceContentStore,
  type WorkspaceFileEntry,
} from '@/stores/workspaceContentStore'
import {
  isDraftDirty,
  useWorkspaceEditorStore,
  workspaceEditorKey,
} from '@/stores/workspaceEditorStore'
import { useWorkspaceReviewStore } from '@/stores/workspaceReviewStore'

/**
 * Coordinates the in-memory editor draft with the workspace content cache and
 * the write API: enter/leave edit mode, save with optimistic version checks,
 * conflict reporting, and reloading the disk version.
 */
export function useWorkspaceFileEditor(
  sessionId: string,
  path: string,
  entry: WorkspaceFileEntry | undefined,
) {
  const t = useTranslation()
  const workspaceEditCapability = useServerConnectionStore((state) => state.capabilities.workspaceEdit === true)
  const draft = useWorkspaceEditorStore((state) => state.draftsByKey[workspaceEditorKey(sessionId, path)])
  const editing = draft?.mode === 'edit'
  const dirty = isDraftDirty(draft)
  const canEdit = workspaceEditCapability
    && path.length > 0
    && entry?.state === 'ok'
    && entry.editable === true
    && Boolean(entry.version)
  const content = draft?.draftContent ?? entry?.content ?? ''

  const startEditing = useCallback(() => {
    if (!canEdit || !entry) return
    useWorkspaceEditorStore.getState().openEditor(sessionId, path, entry.content ?? '', entry.version ?? '')
  }, [canEdit, entry, path, sessionId])

  const leaveEditing = useCallback(() => {
    useWorkspaceEditorStore.getState().leaveEditor(sessionId, path)
  }, [path, sessionId])

  const updateContent = useCallback((value: string) => {
    useWorkspaceEditorStore.getState().updateDraft(sessionId, path, value)
  }, [path, sessionId])

  const save = useCallback(async (options?: { force?: boolean }): Promise<boolean> => {
    const key = workspaceEditorKey(sessionId, path)
    const current = useWorkspaceEditorStore.getState().draftsByKey[key]
    if (!current || current.saving) return false
    const force = options?.force === true
    if (!force && !isDraftDirty(current)) return false
    const contentToSave = current.draftContent
    useWorkspaceEditorStore.getState().markSaving(sessionId, path)
    try {
      const result = await sessionsApi.saveWorkspaceFile(sessionId, path, {
        content: contentToSave,
        expectedVersion: current.baseVersion,
        ...(force ? { force: true } : {}),
      })
      useWorkspaceContentStore.getState().applySavedFile(sessionId, path, {
        content: contentToSave,
        version: result.version,
        size: result.size,
      })
      useWorkspaceEditorStore.getState().markSaved(sessionId, path, {
        content: contentToSave,
        version: result.version,
      })
      useWorkspaceReviewStore.getState().invalidateSession(sessionId)
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        useWorkspaceEditorStore.getState().markConflict(sessionId, path)
      } else {
        useWorkspaceEditorStore.getState().markSaveError(
          sessionId,
          path,
          error instanceof Error ? error.message : String(error),
        )
      }
      return false
    }
  }, [path, sessionId])

  const reloadFromDisk = useCallback(async (): Promise<boolean> => {
    try {
      await useWorkspaceContentStore.getState().loadFile(sessionId, path, { force: true })
      const fresh = useWorkspaceContentStore.getState().filesByKey[workspaceEditorKey(sessionId, path)]
      if (fresh?.state === 'ok' && fresh.editable === true && fresh.version) {
        useWorkspaceEditorStore.getState().resetToDisk(sessionId, path, fresh.content ?? '', fresh.version)
        return true
      }
    } catch {
      // Fall through to the error toast below.
    }
    useUIStore.getState().addToast({ type: 'error', message: t('workspace.editor.reloadFailed') })
    return false
  }, [path, sessionId, t])

  const discardChanges = useCallback(async () => {
    const ok = await reloadFromDisk()
    if (!ok) return
    const current = useWorkspaceEditorStore.getState().draftsByKey[workspaceEditorKey(sessionId, path)]
    if (current?.mode === 'view') {
      useWorkspaceEditorStore.getState().leaveEditor(sessionId, path)
    }
  }, [path, reloadFromDisk, sessionId])

  return {
    draft,
    editing,
    dirty,
    canEdit,
    content,
    saving: draft?.saving === true,
    conflict: draft?.conflict === true,
    externalChange: draft?.externalChange === true,
    saveError: draft?.saveError ?? null,
    startEditing,
    leaveEditing,
    updateContent,
    save,
    reloadFromDisk,
    discardChanges,
  }
}
