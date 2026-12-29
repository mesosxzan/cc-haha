import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { startServer } from '../index.js'
import { WorkspaceService } from '../services/workspaceService.js'
import {
  SERVER_MODE_ENV,
  WORKSPACE_ROOTS_ENV,
} from '../services/serverRuntimeMode.js'

describe('grant-protected HTML preview route', () => {
  let tempRoot: string
  let configDir: string
  let workspaceDir: string
  let server: ReturnType<typeof startServer> | null = null
  const savedEnv: Record<string, string | undefined> = {}
  const envKeys = [
    'CLAUDE_CONFIG_DIR',
    'HOME',
    'USERPROFILE',
    SERVER_MODE_ENV,
    WORKSPACE_ROOTS_ENV,
    'CC_HAHA_LOCAL_ACCESS_TOKEN',
    'ANTHROPIC_API_KEY',
  ]

  beforeEach(async () => {
    for (const key of envKeys) savedEnv[key] = process.env[key]
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-haha-html-preview-route-'))
    configDir = path.join(tempRoot, '.claude')
    workspaceDir = path.join(tempRoot, 'workspace')
    await fs.mkdir(configDir, { recursive: true })
    await fs.mkdir(path.join(workspaceDir, 'site', 'assets'), { recursive: true })
    await fs.writeFile(
      path.join(workspaceDir, 'site', 'index.html'),
      '<!doctype html><html><head></head><body><h1>Generated</h1><script src="/assets/app.js"></script></body></html>',
    )
    await fs.writeFile(path.join(workspaceDir, 'site', 'assets', 'app.js'), 'console.log("generated")')
    process.env.HOME = tempRoot
    process.env.USERPROFILE = tempRoot
    process.env.CLAUDE_CONFIG_DIR = configDir
    process.env[SERVER_MODE_ENV] = 'remote'
    process.env[WORKSPACE_ROOTS_ENV] = workspaceDir
    process.env.CC_HAHA_LOCAL_ACCESS_TOKEN = 'local-internal-secret-token-123456'
  })

  afterEach(async () => {
    server?.stop(true)
    server = null
    for (const key of envKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    await fs.rm(tempRoot, { recursive: true, force: true })
  })

  test('mints a grant from readFile and serves the document without bearer credentials', async () => {
    const service = new WorkspaceService(async () => workspaceDir)
    const file = await service.readFile('fixture-session', 'site/index.html')
    expect(file.state).toBe('ok')
    expect(file.htmlPreviewToken).toBeTruthy()
    expect(file.htmlPreviewEntry).toBe('index.html')

    server = startServer(0, '127.0.0.1')
    const baseUrl = `http://127.0.0.1:${server.port}`
    const previewUrl = `${baseUrl}/html-preview/${encodeURIComponent(file.htmlPreviewToken!)}/${encodeURIComponent(file.htmlPreviewEntry!)}`

    const withoutGrant = await fetch(`${baseUrl}/html-preview/invalid/index.html`)
    expect(withoutGrant.status).toBe(403)

    const documentRes = await fetch(previewUrl, { headers: { Origin: 'null' } })
    expect(documentRes.status).toBe(200)
    expect(documentRes.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(documentRes.headers.get('access-control-allow-origin')).toBe('null')
    const csp = documentRes.headers.get('content-security-policy') ?? ''
    expect(csp).toContain('sandbox allow-scripts')
    expect(csp).not.toContain('allow-same-origin')
    const body = await documentRes.text()
    expect(body).toContain(`<base href="/html-preview/${encodeURIComponent(file.htmlPreviewToken!)}/">`)

    const assetRes = await fetch(
      `${baseUrl}/html-preview/${encodeURIComponent(file.htmlPreviewToken!)}/assets/app.js`,
      { headers: { Origin: 'null' } },
    )
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
  })
})
