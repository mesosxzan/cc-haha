import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { handleHtmlPreview, htmlPreviewGrantToken } from '../htmlPreview.js'
import type { WorkspacePreviewGrant } from '../../services/workspacePreviewGrant.js'

const ORIGIN = 'http://127.0.0.1:3456'
const TOKEN = 'fixture-grant'
const roots: string[] = []

function setupWorkspace() {
  const root = mkdtempSync(path.join(tmpdir(), 'html-preview-'))
  roots.push(root)
  const previewDir = path.join(root, 'site')
  mkdirSync(path.join(previewDir, 'assets'), { recursive: true })
  writeFileSync(
    path.join(previewDir, 'index.html'),
    '<!doctype html><html><head><title>Todo</title></head><body><h1>Todo</h1><script src="/assets/app.js"></script><img src="./assets/logo.png"></body></html>',
  )
  writeFileSync(path.join(previewDir, 'assets', 'app.js'), 'console.log("ok")')
  writeFileSync(path.join(previewDir, 'assets', 'logo.png'), 'png')
  writeFileSync(path.join(root, 'outside.html'), '<h1>outside</h1>')
  return { root, previewDir }
}

function grantFor(previewDir: string): WorkspacePreviewGrant {
  return { sessionId: 's1', canonicalRoot: previewDir, expiresAt: Date.now() + 60_000 }
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('htmlPreviewGrantToken', () => {
  it('reads the first path segment after the prefix', () => {
    expect(htmlPreviewGrantToken(`/html-preview/${TOKEN}/site/index.html`)).toBe(TOKEN)
    expect(htmlPreviewGrantToken('/preview-fs/s1/a.html')).toBeNull()
    expect(htmlPreviewGrantToken('/html-preview/')).toBeNull()
  })
})

describe('handleHtmlPreview', () => {
  it('serves HTML with an opaque-origin CSP, rewritten asset base and grant-scoped assets', async () => {
    const { previewDir } = setupWorkspace()
    const res = await handleHtmlPreview(
      new URL(`${ORIGIN}/html-preview/${TOKEN}/index.html`),
      grantFor(previewDir),
    )

    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toContain('sandbox allow-scripts allow-modals allow-downloads allow-popups')
    expect(csp).not.toContain('allow-same-origin')
    expect(csp).toContain('script-src http://127.0.0.1:3456 https://127.0.0.1:3456')
    expect(csp).toContain("connect-src 'none'")
    expect(csp).toContain("frame-src 'none'")

    const body = await res.text()
    expect(body).toContain(`<base href="/html-preview/${TOKEN}/">`)
    expect(body).toContain(`src="/html-preview/${TOKEN}/assets/app.js"`)
    expect(body).toContain('__cc_haha_preview_probe__')

    const script = await handleHtmlPreview(
      new URL(`${ORIGIN}/html-preview/${TOKEN}/assets/app.js`),
      grantFor(previewDir),
    )
    expect(script.status).toBe(200)
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(script.headers.get('access-control-allow-origin')).toBe('*')
  })

  it('rejects missing grants and paths that escape the granted directory', async () => {
    const { root, previewDir } = setupWorkspace()
    const grant = grantFor(previewDir)
    expect((await handleHtmlPreview(
      new URL(`${ORIGIN}/html-preview/${TOKEN}/index.html`),
      null,
    )).status).toBe(403)
    expect((await handleHtmlPreview(
      new URL(`${ORIGIN}/html-preview/${TOKEN}/%2e%2e%2foutside.html`),
      grant,
    )).status).toBe(403)

    if (process.platform !== 'win32') {
      symlinkSync(path.join(root, 'outside.html'), path.join(previewDir, 'link.html'))
      expect((await handleHtmlPreview(
        new URL(`${ORIGIN}/html-preview/${TOKEN}/link.html`),
        grant,
      )).status).toBe(403)
    }
  })

  it('refuses credential-like or non-web-asset files inside the granted directory', async () => {
    const { previewDir } = setupWorkspace()
    writeFileSync(path.join(previewDir, '.env'), 'SECRET=fixture')
    writeFileSync(path.join(previewDir, 'notes.txt'), 'ok')
    const grant = grantFor(previewDir)

    expect((await handleHtmlPreview(
      new URL(`${ORIGIN}/html-preview/${TOKEN}/.env`),
      grant,
    )).status).toBe(403)
    expect((await handleHtmlPreview(
      new URL(`${ORIGIN}/html-preview/${TOKEN}/notes.txt`),
      grant,
    )).status).toBe(200)
  })
})
