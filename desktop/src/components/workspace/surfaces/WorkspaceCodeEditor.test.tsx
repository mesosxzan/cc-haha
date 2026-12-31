import '@testing-library/jest-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { WorkspaceCodeEditor } from './WorkspaceCodeEditor'

beforeAll(() => {
  // CodeMirror measures the DOM through Range APIs that jsdom does not implement.
  if (typeof Range !== 'undefined') {
    Range.prototype.getClientRects = Range.prototype.getClientRects ?? (() => [] as unknown as DOMRectList)
    Range.prototype.getBoundingClientRect = Range.prototype.getBoundingClientRect
      ?? (() => new DOMRect(0, 0, 0, 0))
  }
})

describe('WorkspaceCodeEditor', () => {
  it('renders the document and exposes the accessible editor name', async () => {
    const onChange = vi.fn()
    render(
      <WorkspaceCodeEditor
        value={'const value = 1\nconsole.log(value)\n'}
        language="typescript"
        ariaLabel="Edit app.ts"
        onChange={onChange}
      />,
    )

    const content = await waitFor(() => {
      const node = document.querySelector('.cm-content')
      if (!node) throw new Error('CodeMirror content not mounted yet')
      return node as HTMLElement
    })
    expect(content).toHaveAttribute('aria-label', 'Edit app.ts')
    expect(content).toHaveAttribute('contenteditable', 'true')
    expect(content.textContent).toContain('const value = 1')
    expect(screen.getByTestId('workspace-code-editor')).toContainElement(content)
  })

  it('routes Mod-s from the editor to save instead of the browser save dialog', async () => {
    const onSave = vi.fn()
    render(
      <WorkspaceCodeEditor
        value="one"
        language="text"
        ariaLabel="Edit notes"
        onChange={vi.fn()}
        onSave={onSave}
      />,
    )

    const content = await waitFor(() => {
      const node = document.querySelector('.cm-content')
      if (!node) throw new Error('CodeMirror content not mounted yet')
      return node as HTMLElement
    })
    fireEvent.keyDown(content, { key: 's', code: 'KeyS', ctrlKey: true })

    expect(onSave).toHaveBeenCalledTimes(1)
  })

  it('reports document changes with the original CRLF line separator', async () => {
    const onChange = vi.fn()
    render(
      <WorkspaceCodeEditor
        value={'one\r\ntwo'}
        language="text"
        ariaLabel="Edit windows.txt"
        onChange={onChange}
      />,
    )
    const content = await waitFor(() => {
      const node = document.querySelector('.cm-content')
      if (!node) throw new Error('CodeMirror content not mounted yet')
      return node as HTMLElement
    })
    const view = EditorView.findFromDOM(content)
    if (!view) throw new Error('CodeMirror view not found')

    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'three\r\nfour' } })

    expect(onChange).toHaveBeenLastCalledWith('three\r\nfour')
  })
})
