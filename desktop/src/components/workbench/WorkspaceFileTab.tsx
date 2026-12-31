import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Binary, ChevronDown, CircleAlert, Code2, Database, ExternalLink, Eye, FolderClosed, FolderOpen, PanelLeftClose, PanelLeftOpen, Pencil, RotateCcw, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { IconButton } from '@/components/ui/IconButton'
import { TargetIcon } from '@/components/composite/TargetIcon'
import { useWorkspaceFileOpenTargets } from '@/components/workspace/workspaceFileOpenTargets'
import { useDismissable } from '@/hooks/useDismissable'
import { useWorkspaceFileEditor } from '@/hooks/useWorkspaceFileEditor'
import { useTranslation } from '../../i18n'
import { AudioPreview } from '../workspace/surfaces/AudioPreview'
import { CodeSurface } from '../workspace/surfaces/CodeSurface'
import { DocumentSurface } from '../workspace/surfaces/document/DocumentSurface'
import { isDocumentPreviewType } from '../workspace/surfaces/document/documentViewers'
import { HtmlPreview } from '../workspace/surfaces/HtmlPreview'
import { ImagePreview } from '../workspace/surfaces/ImagePreview'
import { MarkdownSurface } from '../workspace/surfaces/MarkdownSurface'
import { OpenInSystemButton } from '../workspace/surfaces/OpenInSystemButton'
import { PanelMessage } from '../workspace/surfaces/PanelMessage'
import { VideoPreview } from '../workspace/surfaces/VideoPreview'
import type { WorkspaceTextSelection } from '../workspace/surfaces/textSelection'
import { WorkspaceCodeEditor } from '../workspace/surfaces/WorkspaceCodeEditor'
import { WorkspaceFileOpenWith } from '../workspace/WorkspaceFileOpenWith'
import { WorkspaceTreeSidebar } from '@/components/workbench/WorkspaceTreeSidebar'
import { WorkspaceFileTreePane } from './WorkspaceFileTreePane'
import { useMenuKeyboard } from './menuKeyboard'
import { WorkspacePathBreadcrumb, buildFileBreadcrumbSegments } from './WorkspacePathBreadcrumb'
import { useWorkspaceContentStore, type WorkspaceFileView } from '../../stores/workspaceContentStore'
import { useWorkspaceChatContextStore } from '../../stores/workspaceChatContextStore'
import { workspaceOpen } from '../../lib/workspace/openTarget'
import { isRootedLocalPath } from '../../lib/handlePreviewLink'
import { isHtmlFilePath } from '../../lib/htmlPreviewPolicy'
import { resolveAbsoluteOpenPath } from '../../lib/systemFileOpen'
import { basenameOf, type WorkspaceFileTab as WorkspaceFileTabModel } from '../../lib/workspace/types'

const MARKDOWN_EXTENSIONS = ['.md', '.markdown', '.mdx']

export type WorkspaceFileTabProps = {
  sessionId: string
  tab: WorkspaceFileTabModel
}

function isMarkdown(path: string) {
  const lower = path.toLowerCase()
  return MARKDOWN_EXTENSIONS.some((extension) => lower.endsWith(extension))
}

/**
 * File content with its tree alongside it.
 *
 * The tree is a sibling of the content, not a mode the content replaces, so
 * opening a file never changes the shape of the panel — it changes what the
 * selected row points at. Narrow widths collapse the tree rather than dropping
 * the content, because the content is what was asked for.
 */
export function WorkspaceFileTab({ sessionId, tab }: WorkspaceFileTabProps) {
  const t = useTranslation()
  const treeToggleRef = useRef<HTMLButtonElement>(null)
  const treeOpen = useWorkspaceContentStore((state) => state.treeViewBySession[sessionId]?.open ?? true)
  const setTreeOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    const state = useWorkspaceContentStore.getState()
    const open = state.treeViewBySession[sessionId]?.open ?? true
    const nextOpen = typeof next === 'function' ? next(open) : next
    if (!nextOpen && document.activeElement?.closest('[data-testid="workspace-tree-sidebar"]')) {
      treeToggleRef.current?.focus({ preventScroll: true })
    }
    state.setTreeView(sessionId, { open: nextOpen })
  }, [sessionId])
  const [openWithOpen, setOpenWithOpen] = useState(false)
  const [htmlPreviewVisible, setHtmlPreviewVisible] = useState(true)
  const openWithRef = useRef<HTMLDivElement>(null)
  const openWithTriggerRef = useRef<HTMLButtonElement>(null)
  const openWithMenuId = useId()
  const loadFile = useWorkspaceContentStore((state) => state.loadFile)
  const loadStatus = useWorkspaceContentStore((state) => state.loadStatus)
  const entry = useWorkspaceContentStore((state) => state.filesByKey[`${sessionId}::${tab.path}`])
  /**
   * The working directory is read here rather than taken as a prop: it used to
   * be an optional prop that the only render site never passed, so every
   * "open with" and every Markdown asset resolved against a workspace-relative
   * path and opened the wrong target (or nothing at all).
   */
  const workDir = useWorkspaceContentStore((state) => state.statusBySession[sessionId]?.workDir) ?? null
  const repoName = useWorkspaceContentStore((state) => state.statusBySession[sessionId]?.repoName) ?? null
  const path = tab.path
  const editor = useWorkspaceFileEditor(sessionId, path, entry)
  const editorSaveRef = useRef(editor.save)
  editorSaveRef.current = editor.save
  const editorEditingRef = useRef(editor.editing)
  editorEditingRef.current = editor.editing

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!editorEditingRef.current || event.defaultPrevented) return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        void editorSaveRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
  const fileContentRef = useRef<HTMLDivElement>(null)
  const restoredSurface = useRef<{ node: HTMLElement; revealNonce: number | undefined }>()
  const [consumedReveal, setConsumedReveal] = useState<string | null>(null)
  const viewKey = `${sessionId}::${path}`
  // Explicit file opens replace the tab model, including same-path chat links.
  // Keep collapse local to this activation so a later open can reveal content.
  const [hiddenPreviewTab, setHiddenPreviewTab] = useState<WorkspaceFileTabModel | null>(null)
  const previewVisible = !!path && hiddenPreviewTab !== tab
  const revealKey = `${viewKey}::${tab.reveal?.nonce}`
  const restoredView = useRef<{ key: string; view: WorkspaceFileView | undefined }>()
  if (restoredView.current?.key !== viewKey) {
    restoredView.current = { key: viewKey, view: useWorkspaceContentStore.getState().fileViewByKey[viewKey] }
  }
  const savedView = restoredView.current.view
  const revealScroll = tab.reveal?.nonce !== savedView?.revealNonce && consumedReveal !== revealKey

  useLayoutEffect(() => {
    const surface = fileContentRef.current?.querySelector<HTMLElement>('[data-workspace-scroll-surface]')
    if (!surface) return
    // A surface whose content lays out asynchronously (a rendered document) has
    // nothing to scroll yet: restoring here would clamp the saved offset to 0 and
    // then write that 0 back over it. It restores its own position once laid out;
    // `onScrollCapture` below still records where the reader leaves it.
    if (surface.getAttribute('data-workspace-scroll-surface') === 'deferred') return
    if (restoredSurface.current?.node === surface && restoredSurface.current.revealNonce === tab.reveal?.nonce) return
    restoredSurface.current = { node: surface, revealNonce: tab.reveal?.nonce }
    surface.scrollTop = revealScroll ? 0 : savedView?.scrollTop ?? 0
    surface.scrollLeft = savedView?.scrollLeft ?? 0
    useWorkspaceContentStore.getState().setFileView(sessionId, path, {
      scrollTop: surface.scrollTop,
      scrollLeft: surface.scrollLeft,
      revealNonce: tab.reveal?.nonce,
    })
  }, [entry?.state, entry?.previewType, path, revealScroll, savedView, sessionId, tab.reveal?.nonce])

  useEffect(() => {
    const openSearch = (event: Event) => {
      if ((event as CustomEvent<{ sessionId: string }>).detail.sessionId === sessionId) setTreeOpen(true)
    }
    window.addEventListener('workspace-quick-open', openSearch)
    return () => window.removeEventListener('workspace-quick-open', openSearch)
  }, [sessionId, setTreeOpen])

  useEffect(() => {
    if (!path) setTreeOpen(true)
  }, [path, setTreeOpen])

  useEffect(() => {
    void loadStatus(sessionId)
  }, [loadStatus, sessionId])

  useEffect(() => {
    if (!path) return
    void loadFile(sessionId, path)
  }, [loadFile, path, sessionId])

  const addSelectionToChat = useCallback((selection: WorkspaceTextSelection) => {
    useWorkspaceChatContextStore.getState().addReference(sessionId, {
      kind: 'code-selection',
      path,
      name: basenameOf(path),
      lineStart: selection.startLine,
      lineEnd: selection.endLine,
      quote: selection.text,
    })
  }, [path, sessionId])

  const addLineComment = useCallback((
    lineStart: number,
    lineEnd: number,
    note: string,
    quote: string,
  ) => {
    useWorkspaceChatContextStore.getState().addReference(sessionId, {
      kind: 'code-comment',
      path,
      name: basenameOf(path),
      lineStart,
      lineEnd,
      quote,
      note,
    })
  }, [path, sessionId])

  const closeOpenWith = useCallback(() => setOpenWithOpen(false), [])

  const openBreadcrumbDirectory = useCallback((directoryPath: string) => {
    setTreeOpen(true)
    workspaceOpen.directory(sessionId, directoryPath)
  }, [sessionId, setTreeOpen])

  useDismissable({
    open: openWithOpen,
    refs: [openWithRef, openWithTriggerRef],
    onDismiss: closeOpenWith,
  })

  const handleOpenWithKeyDown = useMenuKeyboard({
    open: openWithOpen,
    menuRef: openWithRef,
    triggerRef: openWithTriggerRef,
    onClose: closeOpenWith,
  })

  const normalizedPath = path.replaceAll('\\', '/')
  const rootPrefix = workDir ? `${workDir.replaceAll('\\', '/').replace(/\/+$/, '')}/` : null
  const windowsRoot = rootPrefix && /^(?:[A-Za-z]:|\/\/)/.test(rootPrefix)
  const insideRoot = rootPrefix && (windowsRoot
    ? normalizedPath.toLowerCase().startsWith(rootPrefix.toLowerCase())
    : normalizedPath.startsWith(rootPrefix))
  // The server's canonical identity also resolves aliases and external chat
  // paths. Until it arrives, normalize separators without labelling a path
  // outside the project as project-relative.
  const relativePath = (entry?.watchPath ?? (insideRoot ? normalizedPath.slice(rootPrefix.length) : normalizedPath)).replaceAll('\\', '/')
  const projectSegment = repoName && relativePath && !isRootedLocalPath(relativePath) ? repoName : null
  const breadcrumbSegments = buildFileBreadcrumbSegments({
    relativePath,
    projectLabel: projectSegment,
  })
  const absolutePath = resolveAbsoluteOpenPath(path, workDir ?? undefined)
  const fileOpen = useWorkspaceFileOpenTargets(path ? absolutePath : null)
  const htmlPreviewToken = path && isHtmlFilePath(path) && entry?.state === 'ok'
    ? entry.htmlPreviewToken
    : undefined

  useEffect(() => {
    setHtmlPreviewVisible(true)
  }, [viewKey])
  // Every state below that cannot show the file offers the way out that always
  // works. It needs a real absolute path: until the workdir is known a relative
  // one would have the OS open nothing.
  const canOpenInSystem = !!path && isRootedLocalPath(absolutePath)
  const systemAction = canOpenInSystem ? <OpenInSystemButton absolutePath={absolutePath} /> : undefined

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        data-testid="workspace-file-header"
        className="flex h-10 shrink-0 items-center gap-1 border-b border-[var(--color-border)] pl-3 pr-2"
      >
        <WorkspacePathBreadcrumb
          segments={breadcrumbSegments}
          ariaLabel={t('workspace.files.breadcrumb')}
          onSelectDirectory={openBreadcrumbDirectory}
        />
        {previewVisible ? <IconButton
          ref={treeToggleRef}
          icon={treeOpen
            ? <FolderOpen size={14} strokeWidth={1.75} />
            : <FolderClosed size={14} strokeWidth={1.75} />}
          label={t('workspace.files.toggleTree')}
          size="sm"
          tone="muted"
          pressed={treeOpen}
          data-testid="workspace-file-tree-toggle"
          onClick={() => setTreeOpen((open) => !open)}
        /> : null}
        {path ? (
          <>
            <IconButton
              icon={previewVisible ? <PanelLeftClose size={14} strokeWidth={1.75} /> : <PanelLeftOpen size={14} strokeWidth={1.75} />}
              label={t(previewVisible ? 'workspace.files.hidePreview' : 'workspace.files.showPreview')}
              size="sm"
              tone="muted"
              pressed={previewVisible}
              onClick={() => {
                setHiddenPreviewTab(previewVisible ? tab : null)
                if (previewVisible) setTreeOpen(true)
              }}
            />
            {editor.canEdit ? (
              <IconButton
                icon={editor.editing
                  ? <Eye size={14} strokeWidth={1.75} />
                  : <Pencil size={14} strokeWidth={1.75} />}
                label={t(editor.editing ? 'workspace.editor.preview' : 'workspace.editor.edit')}
                size="sm"
                tone="muted"
                pressed={editor.editing}
                data-testid="workspace-file-edit-toggle"
                onClick={() => {
                  if (editor.editing) editor.leaveEditing()
                  else editor.startEditing()
                }}
              />
            ) : htmlPreviewToken ? (
              <IconButton
                icon={htmlPreviewVisible
                  ? <Code2 size={14} strokeWidth={1.75} />
                  : <Eye size={14} strokeWidth={1.75} />}
                label={t(htmlPreviewVisible ? 'workspace.files.showSource' : 'workspace.files.showHtmlPreview')}
                size="sm"
                tone="muted"
                pressed={htmlPreviewVisible}
                data-testid="workspace-file-html-toggle"
                onClick={() => setHtmlPreviewVisible((visible) => !visible)}
              />
            ) : null}
            {editor.dirty ? (
              <span
                data-testid="workspace-file-dirty"
                className="shrink-0 text-[11px] text-[var(--color-text-secondary)]"
              >
                {t('workspace.editor.unsaved')}
              </span>
            ) : null}
            {editor.canEdit && (editor.editing || editor.dirty) ? (
              <Button
                variant="primary"
                size="sm"
                className="shrink-0"
                data-testid="workspace-file-save"
                disabled={!editor.dirty || editor.saving}
                loading={editor.saving}
                onClick={() => { void editor.save() }}
              >
                {t(editor.saving ? 'workspace.editor.saving' : 'workspace.editor.save')}
              </Button>
            ) : null}
            {editor.canEdit && editor.dirty ? (
              <IconButton
                icon={<RotateCcw size={14} strokeWidth={1.75} />}
                label={t('workspace.editor.discard')}
                size="sm"
                tone="muted"
                data-testid="workspace-file-discard"
                onClick={() => { void editor.discardChanges() }}
              />
            ) : null}
            <span className="v6c-raised relative ml-1 flex h-7 shrink-0 items-stretch rounded-[var(--radius-control)] border border-[var(--color-border)]">
              <button
                type="button"
                data-testid="workspace-file-open-primary"
                disabled={!fileOpen.primaryTarget}
                aria-label={fileOpen.primaryTarget ? t('openWith.openInTarget', { target: fileOpen.primaryTarget.label }) : t('workspace.files.openWith')}
                onClick={() => { if (fileOpen.primaryTarget) fileOpen.openTarget(fileOpen.primaryTarget) }}
                className="flex min-w-0 items-center gap-1.5 rounded-l-[var(--radius-control)] pl-2 pr-2.5 text-[12px] text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)] disabled:opacity-50"
              >
                <span aria-hidden="true" className="flex">{fileOpen.primaryTarget ? <TargetIcon target={fileOpen.primaryTarget} size={14} /> : <ExternalLink size={14} strokeWidth={1.75} />}</span>
                {t('workspace.files.openWith')}
              </button>
              <button
                ref={openWithTriggerRef}
                type="button"
                data-testid="workspace-file-open-with"
                aria-haspopup="menu"
                aria-expanded={openWithOpen}
                aria-controls={openWithOpen ? openWithMenuId : undefined}
                onClick={() => setOpenWithOpen((open) => !open)}
                aria-label={t('workspace.files.openWith')}
                className="flex w-6 items-center justify-center rounded-r-[var(--radius-control)] border-l border-[var(--color-border)] text-[var(--color-text-tertiary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-border-focus)]"
              >
                <ChevronDown size={12} strokeWidth={1.75} aria-hidden="true" />
              </button>
              {openWithOpen ? (
                <div
                  ref={openWithRef}
                  id={openWithMenuId}
                  role="menu"
                  aria-label={t('workspace.files.openWith')}
                  onKeyDown={handleOpenWithKeyDown}
                  className="dropdown-glass popover-motion absolute right-0 top-[30px] z-[var(--z-dropdown)] max-h-[65vh] w-[220px] max-w-[calc(100vw-24px)] overflow-y-auto rounded-[var(--radius-xl)] p-[5px]"
                >
                  <WorkspaceFileOpenWith
                    absolutePath={absolutePath}
                    sessionId={sessionId}
                    workspacePath={path}
                    targets={fileOpen.targets}
                    loading={fileOpen.loading}
                    error={fileOpen.error}
                    onRefresh={() => { void loadFile(sessionId, path, { force: true }) }}
                    onAfterSelect={closeOpenWith}
                  />
                </div>
              ) : null}
            </span>
          </>
        ) : null}
      </div>

      {editor.dirty && (editor.conflict || editor.externalChange) ? (
        <div
          role="alert"
          data-testid="workspace-editor-conflict"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface-container)] px-3 py-2 text-[12px] text-[var(--color-text-primary)]"
        >
          <span className="min-w-0 flex-1">
            {t(editor.conflict ? 'workspace.editor.conflict' : 'workspace.editor.externalChange')}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              void editor.reloadFromDisk().then((ok) => {
                if (ok && !editor.editing) editor.leaveEditing()
              })
            }}
          >
            {t('workspace.editor.reload')}
          </Button>
          {editor.canEdit ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={editor.saving}
              loading={editor.saving}
              onClick={() => { void editor.save({ force: true }) }}
            >
              {t('workspace.editor.forceOverwrite')}
            </Button>
          ) : null}
        </div>
      ) : null}
      {editor.saveError ? (
        <p
          role="alert"
          data-testid="workspace-editor-error"
          className="shrink-0 border-b border-[var(--color-border)] px-3 py-2 text-[12px] text-[var(--color-error)]"
        >
          {t('workspace.editor.saveFailed', { reason: editor.saveError })}
        </p>
      ) : null}

      <div data-testid="workspace-file-body" className="relative flex min-h-0 flex-1">
        {path ? <div key={viewKey} ref={fileContentRef} data-testid="workspace-file-preview" hidden={!previewVisible} className={`${previewVisible ? 'flex' : 'hidden'} min-h-0 min-w-0 flex-1 flex-col`} onScrollCapture={(event) => {
          const surface = event.target
          if (!(surface instanceof HTMLElement) || !surface.hasAttribute('data-workspace-scroll-surface')) return
          setConsumedReveal(revealKey)
          useWorkspaceContentStore.getState().setFileView(sessionId, path, {
            scrollTop: surface.scrollTop,
            scrollLeft: surface.scrollLeft,
            revealNonce: tab.reveal?.nonce,
          })
        }}>
          {!entry || entry.state === 'loading' ? (
            <PanelMessage busy message={t('workspace.previewState.loading')} />
          ) : entry.state === 'missing' ? (
            <PanelMessage icon={SearchX} message={t('workspace.previewState.missing')} />
          ) : entry.state === 'too_large' ? (
            <PanelMessage icon={Database} message={t('workspace.previewState.tooLarge')} action={systemAction} />
          ) : entry.state === 'binary' ? (
            <PanelMessage icon={Binary} message={t('workspace.previewState.binary')} action={systemAction} />
          ) : entry.state === 'error' ? (
            <PanelMessage icon={CircleAlert} tone="error" message={entry.error || t('workspace.loadError')} action={systemAction} />
          ) : editor.canEdit && editor.editing ? (
            <WorkspaceCodeEditor
              key={`${viewKey}:edit`}
              value={editor.content}
              language={entry.language ?? (isMarkdown(path) ? 'markdown' : 'text')}
              ariaLabel={t('workspace.editor.ariaLabel', { name: basenameOf(path) || path })}
              lineWrapping={isMarkdown(path)}
              onChange={editor.updateContent}
              onSave={() => { void editor.save() }}
            />
          ) : htmlPreviewToken && (editor.canEdit ? !editor.editing : htmlPreviewVisible) ? (
            <HtmlPreview
              path={path}
              token={htmlPreviewToken}
              entry={entry.htmlPreviewEntry}
              version={entry.version}
            />
          ) : entry.previewType === 'image' ? (
            <ImagePreview
              sessionId={sessionId}
              dataUrl={entry.dataUrl}
              path={path}
              absolutePath={canOpenInSystem ? absolutePath : undefined}
              error={entry.error}
              initialView={savedView}
            />
          ) : entry.previewType === 'video' ? (
            <VideoPreview
              sessionId={sessionId}
              path={path}
              watchPath={entry.watchPath}
              absolutePath={canOpenInSystem ? absolutePath : undefined}
              size={entry.size}
              version={entry.version}
              mediaToken={entry.mediaToken}
              onRetry={() => { void loadFile(sessionId, path, { force: true }) }}
            />
          ) : entry.previewType === 'audio' ? (
            <AudioPreview
              sessionId={sessionId}
              path={path}
              watchPath={entry.watchPath}
              absolutePath={canOpenInSystem ? absolutePath : undefined}
              size={entry.size}
              version={entry.version}
              mediaToken={entry.mediaToken}
              onRetry={() => { void loadFile(sessionId, path, { force: true }) }}
            />
          ) : isDocumentPreviewType(entry.previewType) ? (
            <DocumentSurface
              sessionId={sessionId}
              path={path}
              absolutePath={absolutePath}
              previewType={entry.previewType}
              version={entry.version}
              initialView={savedView}
              source={{
                reveal: tab.reveal,
                revealScroll,
                onAddLineComment: addLineComment,
                onAddSelection: addSelectionToChat,
              }}
            />
          ) : isMarkdown(path) ? (
            <MarkdownSurface
              value={editor.content}
              path={relativePath || path}
              sessionId={sessionId}
              workDir={workDir}
              onAddSelection={addSelectionToChat}
            />
          ) : (
            <CodeSurface
              value={editor.content}
              language={entry.language ?? 'text'}
              reveal={tab.reveal}
              revealScroll={revealScroll}
              onAddLineComment={addLineComment}
              onAddSelection={addSelectionToChat}
            />
          )}
          {entry?.refreshError ? (
            <p
              role="status"
              className="shrink-0 border-t border-[var(--color-border)] px-3 py-1.5 text-[12px] text-[var(--color-text-tertiary)]"
            >
              {t('workspace.files.refreshFailed', { reason: entry.refreshError })}
            </p>
          ) : null}
        </div> : null}

      <WorkspaceTreeSidebar open={!previewVisible || treeOpen} onOpenChange={setTreeOpen} fullWidth={!previewVisible}>
          <WorkspaceFileTreePane
            sessionId={sessionId}
            selectedPath={path || null}
            autoFocus={!path}
            onOpen={(nextPath) => {
              setHiddenPreviewTab(null)
              // A pick from the tree is a permanent tab of its own. Only the
              // empty Files launcher this tree is hosted in gets replaced —
              // everything else adds, so ten picks mean ten tabs.
              workspaceOpen.file(sessionId, nextPath, { replaceBlankPlaceholder: true })
            }}
          />
      </WorkspaceTreeSidebar>
      </div>
    </div>
  )
}
