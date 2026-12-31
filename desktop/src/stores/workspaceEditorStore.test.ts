import { beforeEach, describe, expect, it } from 'vitest'
import {
  hasUnsavedEdits,
  isDraftDirty,
  unsavedEditPaths,
  useWorkspaceEditorStore,
  workspaceEditorKey,
  editorDraftFor,
} from './workspaceEditorStore'

const SESSION = 's1'
const PATH = 'src/app.ts'
const KEY = workspaceEditorKey(SESSION, PATH)

function draft() {
  return editorDraftFor(SESSION, PATH)
}

beforeEach(() => {
  useWorkspaceEditorStore.setState({ draftsByKey: {} })
})

describe('workspaceEditorStore', () => {
  it('creates a clean draft on open, tracks edits, and keeps a dirty draft across view mode', () => {
    const store = useWorkspaceEditorStore.getState()
    store.openEditor(SESSION, PATH, 'a\n', 'v1')
    expect(draft()).toMatchObject({ mode: 'edit', draftContent: 'a\n', baseContent: 'a\n', baseVersion: 'v1' })
    expect(isDraftDirty(draft())).toBe(false)

    store.updateDraft(SESSION, PATH, 'b\n')
    expect(isDraftDirty(draft())).toBe(true)
    expect(hasUnsavedEdits(SESSION, [PATH])).toBe(true)
    expect(unsavedEditPaths(SESSION, [PATH, 'other.ts'])).toEqual([PATH])

    store.leaveEditor(SESSION, PATH)
    expect(draft()).toMatchObject({ mode: 'view', draftContent: 'b\n' })
    store.openEditor(SESSION, PATH, 'ignored-from-disk', 'v2')
    expect(draft()).toMatchObject({ mode: 'edit', draftContent: 'b\n', baseVersion: 'v1' })
  })

  it('removes a clean draft when leaving edit mode and re-opens with the latest disk content', () => {
    const store = useWorkspaceEditorStore.getState()
    store.openEditor(SESSION, PATH, 'a\n', 'v1')
    store.leaveEditor(SESSION, PATH)
    expect(draft()).toBeUndefined()

    store.openEditor(SESSION, PATH, 'fresh\n', 'v2')
    expect(draft()).toMatchObject({ draftContent: 'fresh\n', baseContent: 'fresh\n', baseVersion: 'v2' })
  })

  it('marks save state and preserves edits typed while a save was in flight', () => {
    const store = useWorkspaceEditorStore.getState()
    store.openEditor(SESSION, PATH, 'old', 'v1')
    store.updateDraft(SESSION, PATH, 'sent')
    store.markSaving(SESSION, PATH)
    expect(draft()?.saving).toBe(true)

    // The user kept typing before the response landed.
    store.updateDraft(SESSION, PATH, 'sent + more')
    store.markSaved(SESSION, PATH, { content: 'sent', version: 'v2' })
    expect(draft()).toMatchObject({
      draftContent: 'sent + more',
      baseContent: 'sent',
      baseVersion: 'v2',
      saving: false,
    })
    expect(isDraftDirty(draft())).toBe(true)
  })

  it('reports conflicts and external disk changes without clobbering a dirty draft', () => {
    const store = useWorkspaceEditorStore.getState()
    store.openEditor(SESSION, PATH, 'base', 'v1')
    store.updateDraft(SESSION, PATH, 'mine')

    store.syncFromDisk(SESSION, PATH, { content: 'theirs', version: 'v2', editable: true })
    expect(draft()).toMatchObject({ draftContent: 'mine', baseContent: 'base', externalChange: true })

    store.markConflict(SESSION, PATH)
    expect(draft()).toMatchObject({ conflict: true, saving: false })
    store.markSaveError(SESSION, PATH, 'disk full')
    expect(draft()).toMatchObject({ saveError: 'disk full', saving: false })

    store.resetToDisk(SESSION, PATH, 'theirs', 'v2')
    expect(draft()).toMatchObject({
      draftContent: 'theirs',
      baseContent: 'theirs',
      baseVersion: 'v2',
      conflict: false,
      externalChange: false,
      saveError: null,
    })
    expect(isDraftDirty(draft())).toBe(false)
  })

  it('updates a clean editor from disk but closes it when the file stops being editable', () => {
    const store = useWorkspaceEditorStore.getState()
    store.openEditor(SESSION, PATH, 'a', 'v1')
    store.syncFromDisk(SESSION, PATH, { content: 'b', version: 'v2', editable: true })
    expect(draft()).toMatchObject({ draftContent: 'b', baseContent: 'b', baseVersion: 'v2' })

    store.syncFromDisk(SESSION, PATH, { content: '', version: '', editable: false })
    expect(draft()).toBeUndefined()

    store.openEditor(SESSION, PATH, 'c', 'v3')
    store.updateDraft(SESSION, PATH, 'dirty')
    store.syncFromDisk(SESSION, PATH, { content: '', version: '', editable: false })
    expect(draft()).toMatchObject({ draftContent: 'dirty', externalChange: true })
  })

  it('discards one draft, one session, and reports no unsaved work afterwards', () => {
    const store = useWorkspaceEditorStore.getState()
    store.openEditor(SESSION, PATH, 'a', 'v1')
    store.updateDraft(SESSION, PATH, 'b')
    store.openEditor('s2', PATH, 'x', 'v1')
    store.updateDraft('s2', PATH, 'y')

    store.discardDraft(SESSION, PATH)
    expect(draft()).toBeUndefined()
    expect(isDraftDirty(useWorkspaceEditorStore.getState().draftsByKey[workspaceEditorKey('s2', PATH)])).toBe(true)

    store.discardSession('s2')
    expect(useWorkspaceEditorStore.getState().draftsByKey[KEY]).toBeUndefined()
    expect(useWorkspaceEditorStore.getState().draftsByKey[workspaceEditorKey('s2', PATH)]).toBeUndefined()
  })
})
