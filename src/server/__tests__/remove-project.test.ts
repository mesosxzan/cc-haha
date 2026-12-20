import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { handleSessionsApi } from '../api/sessions.js'
import { sessionService } from '../services/sessionService.js'
import { sanitizePath } from '../../utils/sessionStoragePortable.js'

let configDir: string
let previousConfigDir: string | undefined
let projectA: string
let projectB: string
const idFor = (n: number) => `${String(n).padStart(8, '0')}-aaaa-bbbb-cccc-dddddddddddd`

beforeEach(async () => {
  previousConfigDir = process.env.CLAUDE_CONFIG_DIR
  configDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'remove-project-')))
  process.env.CLAUDE_CONFIG_DIR = configDir
  projectA = path.join(configDir, 'project-a')
  projectB = path.join(configDir, 'project-b')
  await fs.mkdir(projectA)
  await fs.mkdir(projectB)
})

afterEach(async () => {
  if (previousConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = previousConfigDir
  await fs.rm(configDir, { recursive: true, force: true })
})

async function seed(n: number, root: string) {
  const filePath = path.join(configDir, 'projects', sanitizePath(root), `${idFor(n)}.jsonl`)
  const timestamp = new Date(Date.UTC(2020, 0, 1, 0, n)).toISOString()
  const entries = [
    { type: 'session-meta', workDir: root, future: { preserve: true } },
    { type: 'user', uuid: `user-${n}`, timestamp, message: { role: 'user', content: `Remove project fixture ${n}` } },
    { type: 'assistant', uuid: `assistant-${n}`, timestamp, message: { role: 'assistant', content: [{ type: 'text', text: 'Reply' }] } },
  ]
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n')
  return filePath
}

function request(method = 'GET', body?: unknown, rawBody?: string) {
  const url = new URL('http://127.0.0.1/api/sessions/remove-project')
  const init: RequestInit = { method }
  if (rawBody !== undefined) {
    init.body = rawBody
    init.headers = { 'content-type': 'application/json' }
  } else if (body !== undefined) {
    init.body = JSON.stringify(body)
    init.headers = { 'content-type': 'application/json' }
  }
  return handleSessionsApi(new Request(url, init), url, url.pathname.split('/').filter(Boolean))
}

async function writeDesktopUiPreferences() {
  const ccHahaDir = path.join(configDir, 'cc-haha')
  await fs.mkdir(ccHahaDir, { recursive: true })
  await fs.writeFile(path.join(ccHahaDir, 'desktop-ui.json'), JSON.stringify({
    schemaVersion: 11,
    futureTopLevel: { keep: true },
    sidebar: {
      projectOrder: [projectA, projectB],
      pinnedProjects: [projectA, projectB],
      pinnedSessions: [],
      hiddenProjects: [projectA, projectB],
      projectOrganization: 'project',
      projectSortBy: 'name',
      futureSidebar: 'keep',
    },
    projectDisplayNames: { [projectA]: 'Alpha', [projectB]: 'Beta' },
    explicitProjectRoots: [projectA, projectB],
    projectAdditionalDirectories: { [projectA]: ['/alpha/extra'], [projectB]: ['/beta/extra'] },
  }, null, 2) + '\n')
}

async function writeArchiveState() {
  const ccHahaDir = path.join(configDir, 'cc-haha')
  await fs.mkdir(ccHahaDir, { recursive: true })
  await fs.writeFile(path.join(ccHahaDir, 'session-archives.json'), JSON.stringify({
    schemaVersion: 1,
    futureArchiveField: 'keep',
    sessions: {
      [idFor(0)]: { archived: true, futureRecord: 'keep' },
      [idFor(2)]: { archived: true, futureRecord: 'keep-b' },
    },
  }, null, 2) + '\n')
}

describe('remove project API', () => {
  it('removes every session and project preference while leaving project folders untouched', async () => {
    const fileA0 = await seed(0, projectA)
    const fileA1 = await seed(1, projectA)
    const fileB = await seed(2, projectB)
    await fs.writeFile(path.join(projectA, 'keep-me.txt'), 'project source')
    await writeDesktopUiPreferences()
    await writeArchiveState()

    const response = await request('POST', { projectRoot: projectA })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toEqual({
      ok: true,
      projectRoot: projectA,
      successes: expect.arrayContaining([idFor(0), idFor(1)]),
      failures: [],
    })
    expect(body.successes).toHaveLength(2)

    // Transcripts for the removed project (including the archived one) are gone.
    await expect(fs.access(fileA0)).rejects.toThrow()
    await expect(fs.access(fileA1)).rejects.toThrow()
    // Other projects' transcripts remain.
    expect((await fs.stat(fileB)).isFile()).toBe(true)
    // The actual project directory and its files are never deleted.
    expect(await fs.readFile(path.join(projectA, 'keep-me.txt'), 'utf8')).toBe('project source')
    expect((await fs.stat(projectA)).isDirectory()).toBe(true)

    const preferences = JSON.parse(await fs.readFile(path.join(configDir, 'cc-haha', 'desktop-ui.json'), 'utf8'))
    expect(preferences.futureTopLevel).toEqual({ keep: true })
    expect(preferences.sidebar.futureSidebar).toBe('keep')
    expect(preferences.sidebar.projectOrder).toEqual([projectB])
    expect(preferences.sidebar.pinnedProjects).toEqual([projectB])
    expect(preferences.sidebar.hiddenProjects).toEqual([projectB])
    expect(preferences.projectDisplayNames).toEqual({ [projectB]: 'Beta' })
    expect(preferences.explicitProjectRoots).toEqual([projectB])
    expect(preferences.projectAdditionalDirectories).toEqual({ [projectB]: ['/beta/extra'] })

    const archives = JSON.parse(await fs.readFile(path.join(configDir, 'cc-haha', 'session-archives.json'), 'utf8'))
    expect(archives.futureArchiveField).toBe('keep')
    expect(archives.sessions).toEqual({ [idFor(2)]: { archived: true, futureRecord: 'keep-b' } })

    const remaining = await sessionService.listSessions({ archived: true })
    expect(remaining.sessions.map(session => session.id)).toEqual([idFor(2)])
    expect((await sessionService.listSessions()).total).toBe(0)
  })

  it('clears project preferences even when the project has no sessions', async () => {
    await writeDesktopUiPreferences()

    const response = await request('POST', { projectRoot: projectA })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      ok: true,
      projectRoot: projectA,
      successes: [],
      failures: [],
    })

    const preferences = JSON.parse(await fs.readFile(path.join(configDir, 'cc-haha', 'desktop-ui.json'), 'utf8'))
    expect(preferences.sidebar.projectOrder).toEqual([projectB])
    expect(preferences.projectDisplayNames).toEqual({ [projectB]: 'Beta' })
    expect(preferences.explicitProjectRoots).toEqual([projectB])
  })

  it('keeps project preferences when any session fails to delete', async () => {
    await seed(0, projectA)
    await seed(1, projectA)
    await writeDesktopUiPreferences()
    const before = await fs.readFile(path.join(configDir, 'cc-haha', 'desktop-ui.json'), 'utf8')
    const originalDeleteSessions = sessionService.deleteSessions.bind(sessionService)
    const partial = spyOn(sessionService, 'deleteSessions').mockImplementation(async (ids) => {
      const first = ids[0]
      const rest = ids.slice(1)
      if (first) await originalDeleteSessions([first])
      return {
        successes: first ? [first] : [],
        failures: rest.map(sessionId => ({ sessionId, message: 'delete failed' })),
      }
    })
    try {
      const response = await request('POST', { projectRoot: projectA })
      expect(response.status).toBe(200)
      const body = await response.json()
      expect(body.ok).toBe(false)
      expect(body.successes).toHaveLength(1)
      expect(body.failures).toHaveLength(1)
    } finally {
      partial.mockRestore()
    }
    // Preferences stay so remaining sessions are not re-grouped under a wrong label.
    expect(await fs.readFile(path.join(configDir, 'cc-haha', 'desktop-ui.json'), 'utf8')).toBe(before)
  })

  it('validates method and request body', async () => {
    expect((await request('GET')).status).toBe(405)
    expect((await request('DELETE')).status).toBe(405)
    for (const body of [{}, { projectRoot: '' }, { projectRoot: 42 }, { projectRoot: 'a\0b' }, [], null]) {
      expect((await request('POST', body)).status).toBe(400)
    }
    expect((await request('POST', undefined, '{broken')).status).toBe(400)
  })
})