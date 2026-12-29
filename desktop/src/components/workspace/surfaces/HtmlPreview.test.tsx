// @vitest-environment jsdom
import '@testing-library/jest-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/desktopRuntime', () => ({
  getServerBaseUrl: () => 'http://127.0.0.1:3456',
}))
vi.mock('@/i18n', () => ({
  useTranslation: () => (key: string, vars?: Record<string, string>) =>
    vars?.name ? `${key}:${vars.name}` : key,
}))

import { HtmlPreview } from './HtmlPreview'

describe('HtmlPreview', () => {
  it('renders the generated HTML inside a credential-free sandboxed iframe', () => {
    render(<HtmlPreview path="out/todo.html" token="tok en" entry="todo.html" version="v1" />)

    const frame = screen.getByTestId('workspace-html-preview') as HTMLIFrameElement
    expect(frame.getAttribute('src')).toBe(
      'http://127.0.0.1:3456/html-preview/tok%20en/todo.html',
    )
    expect(frame.getAttribute('sandbox')).toBe(
      'allow-scripts allow-modals allow-downloads allow-popups',
    )
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(frame).toHaveAttribute('title', 'workspace.htmlPreview.title:todo.html')
  })

  it('falls back to the file basename when the server omits an explicit entry name', () => {
    render(<HtmlPreview path="dir/page.htm" token="tok" />)

    const frame = screen.getByTestId('workspace-html-preview') as HTMLIFrameElement
    expect(frame.getAttribute('src')).toBe('http://127.0.0.1:3456/html-preview/tok/page.htm')
  })

  it('shows the loading indicator until the iframe reports load', () => {
    render(<HtmlPreview path="todo.html" token="tok" />)
    expect(screen.getByRole('status', { name: 'common.loading' })).toBeInTheDocument()

    fireEvent.load(screen.getByTestId('workspace-html-preview'))

    expect(screen.queryByRole('status')).toBeNull()
  })

  it('remounts the iframe for a refreshed grant token or file version', () => {
    const view = render(<HtmlPreview path="todo.html" token="tok-1" version="v1" />)
    const first = screen.getByTestId('workspace-html-preview')
    expect(first.getAttribute('src')).toContain('/html-preview/tok-1/todo.html')

    view.rerender(<HtmlPreview path="todo.html" token="tok-2" version="v2" />)
    const second = screen.getByTestId('workspace-html-preview')
    expect(second.getAttribute('src')).toContain('/html-preview/tok-2/todo.html')
    expect(second).not.toBe(first)
  })
})
