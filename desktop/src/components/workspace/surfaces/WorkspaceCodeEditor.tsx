import { useEffect, useRef } from 'react'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import {
  HighlightStyle,
  bracketMatching,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language'
import { searchKeymap } from '@codemirror/search'
import { Compartment, EditorState } from '@codemirror/state'
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { loadCodeMirrorLanguage } from '@/lib/workspace/codeMirrorLanguages'
import { detectLineEnding } from '@/lib/workspace/textLineEndings'

const highlightStyle = HighlightStyle.define([
  { tag: t.comment, color: 'var(--color-code-comment)' },
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword, t.definitionKeyword], color: 'var(--color-code-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--color-code-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--color-code-number)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: 'var(--color-code-function)' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--color-code-type)' },
  { tag: [t.propertyName, t.definition(t.propertyName), t.attributeName], color: 'var(--color-code-property)' },
  { tag: [t.variableName, t.definition(t.variableName)], color: 'var(--color-code-parameter)' },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator, t.meta, t.processingInstruction], color: 'var(--color-code-punctuation)' },
  { tag: t.invalid, color: 'var(--color-error)' },
])

const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-code-fg)',
    fontSize: '13px',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font-mono)',
    lineHeight: '22px',
    overflow: 'auto',
  },
  '.cm-content': {
    fontFamily: 'var(--font-mono)',
    caretColor: 'var(--color-text-primary)',
    padding: '8px 0',
  },
  '.cm-line': { padding: '0 12px 0 8px' },
  '.cm-gutters': {
    backgroundColor: 'var(--color-surface)',
    color: 'var(--color-text-tertiary)',
    border: 'none',
    paddingLeft: '8px',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    minWidth: '32px',
    padding: '0 8px 0 0',
    textAlign: 'right',
  },
  '.cm-activeLine': { backgroundColor: 'var(--color-surface-hover)' },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--color-surface-hover)',
    color: 'var(--color-text-primary)',
  },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--color-brand-soft)',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-text-primary)' },
  '.cm-matchingBracket': {
    backgroundColor: 'var(--color-brand-soft)',
    outline: '1px solid var(--color-border-focus)',
  },
})

export type WorkspaceCodeEditorProps = {
  value: string
  language: string
  ariaLabel: string
  lineWrapping?: boolean
  onChange: (value: string) => void
  onSave?: () => void
}

/**
 * Editable plain-text/code surface backed by CodeMirror 6.
 *
 * The document is created with the source file's line separator so a save
 * round-trips CRLF intact. Untouched external updates are applied as a whole
 * document change; dirty drafts are protected by the editor store before they
 * reach this component.
 */
export function WorkspaceCodeEditor({
  value,
  language,
  ariaLabel,
  lineWrapping = false,
  onChange,
  onSave,
}: WorkspaceCodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const languageCompartmentRef = useRef(new Compartment())
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  onChangeRef.current = onChange
  onSaveRef.current = onSave

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          EditorState.lineSeparator.of(detectLineEnding(value)),
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          dropCursor(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          keymap.of([
            {
              key: 'Mod-s',
              preventDefault: true,
              run: () => {
                onSaveRef.current?.()
                return true
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
            ...searchKeymap,
            indentWithTab,
          ]),
          syntaxHighlighting(highlightStyle),
          editorTheme,
          ...(lineWrapping ? [EditorView.lineWrapping] : []),
          languageCompartmentRef.current.of([]),
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel, 'aria-multiline': 'true' }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.sliceDoc())
          }),
        ],
      }),
    })
    viewRef.current = view
    view.focus()
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // Mounted once per file; the parent keys this component by the file view key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    let cancelled = false
    void loadCodeMirrorLanguage(language)
      .then((extension) => {
        if (cancelled || viewRef.current !== view) return
        view.dispatch({ effects: languageCompartmentRef.current.reconfigure(extension) })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [language])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (view.state.sliceDoc() !== value) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
    }
  }, [value])

  return (
    <div
      ref={hostRef}
      data-testid="workspace-code-editor"
      className="min-h-0 flex-1 overflow-hidden bg-[var(--color-surface)]"
    />
  )
}
