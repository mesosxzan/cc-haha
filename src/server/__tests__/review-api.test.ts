/**
 * Route-level regression for `/api/sessions/:id/review`.
 *
 * Everything runs against a throwaway git repository and a temporary
 * `CLAUDE_CONFIG_DIR`; no real user session, provider or home directory is
 * touched.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { handleSessionsApi } from '../api/sessions.js'
import { sessionService } from '../services/sessionService.js'

const BASE = 'http://127.0.0.1:3456'

let tmpDir: string
let previousConfigDir: string | undefined

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

async function createRepo(): Promise<string> {
  const repoDir = path.join(tmpDir, `repo-${Math.random().toString(36).slice(2)}`)
  await fs.mkdir(repoDir, { recursive: true })
  git(repoDir, 'init')
  git(repoDir, 'config', 'user.email', 'review-api@example.com')
  git(repoDir, 'config', 'user.name', 'Review API')
  git(repoDir, 'checkout', '-q', '-b', 'main')
  await fs.writeFile(path.join(repoDir, 'tracked.txt'), 'one\ntwo\n')
  git(repoDir, 'add', '-A')
  git(repoDir, 'commit', '-m', 'initial')
  await fs.writeFile(path.join(repoDir, 'tracked.txt'), 'one\ntwo\nthree\n')
  await fs.writeFile(path.join(repoDir, 'fresh.txt'), 'fresh\n')
  return repoDir
}

async function call(
  method: string,
  suffix: string,
  sessionId: string,
  body?: unknown,
): Promise<Response> {
  const target = `${BASE}/api/sessions/${sessionId}/review${suffix}`
  const url = new URL(target)
  const req = new Request(target, {
    method,
    ...(body === undefined
      ? {}
      : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
  })
  const segments = url.pathname.split('/').filter(Boolean)
  return handleSessionsApi(req, url, segments)
}

beforeEach(async () => {
  previousConfigDir = process.env.CLAUDE_CONFIG_DIR
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-api-'))
  await fs.mkdir(path.join(tmpDir, 'projects'), { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = tmpDir
})

afterEach(async () => {
  if (previousConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = previousConfigDir
  }
  await fs.rm(tmpDir, { recursive: true, force: true })
})

describe('session review routes', () => {
  it('serves an explicit source and its per-file diff', async () => {
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)

    const statusRes = await call('GET', '?source=unstaged', sessionId)
    expect(statusRes.status).toBe(200)
    const status = await statusRes.json() as {
      state: string
      snapshot: string
      files: Array<{ path: string }>
      untracked: string[]
    }
    expect(status.state).toBe('ok')
    expect(status.files.map((file) => file.path).sort()).toEqual(['fresh.txt', 'tracked.txt'])
    expect(status.untracked).toEqual(['fresh.txt'])
    expect(status.snapshot.length).toBeGreaterThan(0)

    const revision = await (await call('GET', '/revision?source=unstaged', sessionId)).json() as Record<string, unknown>
    expect(revision.snapshot).toBe(status.snapshot)
    expect(revision.state).toBe('ok')
    expect(revision).not.toHaveProperty('files')
    expect(revision).not.toHaveProperty('diff')
    expect((await call('POST', '/revision?source=unstaged', sessionId, {})).status).toBe(405)

    const fileDiffRes = await call('GET', '/diff?source=unstaged&path=tracked.txt', sessionId)
    expect(fileDiffRes.status).toBe(200)
    expect((await fileDiffRes.json() as { diff: string }).diff).toContain('+three')
  })

  it('runs a real stage through the route and reports the refreshed status', async () => {
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)

    const status = await (await call('GET', '?source=unstaged', sessionId)).json() as {
      snapshot: string
    }
    const res = await call('POST', '/stage', sessionId, {
      paths: ['tracked.txt'],
      snapshot: status.snapshot,
      source: { kind: 'unstaged' },
    })

    expect(res.status).toBe(200)
    const body = await res.json() as {
      state: string
      results: Array<{ path: string; ok: boolean; action?: string }>
      status: { files: Array<{ path: string }> }
    }
    expect(body.state).toBe('ok')
    expect(body.results).toEqual([{ path: 'tracked.txt', ok: true, action: 'staged' }])
    expect(body.status.files.map((file) => file.path)).toEqual(['fresh.txt'])
    expect(git(repoDir, 'status', '--porcelain=v1')).toContain('M  tracked.txt')
  })

  it('answers a stale write with a 200 body carrying state=stale', async () => {
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)

    const status = await (await call('GET', '?source=unstaged', sessionId)).json() as {
      snapshot: string
    }
    await fs.writeFile(path.join(repoDir, 'tracked.txt'), 'entirely different content here\n')

    const res = await call('POST', '/stage', sessionId, {
      paths: ['tracked.txt'],
      snapshot: status.snapshot,
    })
    expect(res.status).toBe(200)
    const body = await res.json() as { state: string; results: unknown[] }
    expect(body.state).toBe('stale')
    expect(body.results).toEqual([])
    expect(git(repoDir, 'status', '--porcelain=v1')).toContain(' M tracked.txt')
  })

  it('rejects the turn source with 400 instead of answering from current Git', async () => {
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)

    const res = await call('GET', '?source=turn&turnKey=turn-3', sessionId)
    expect(res.status).toBe(400)
    expect((await res.json() as { message: string }).message).toContain('turn history')
  })

  it('validates the requested source and its arguments', async () => {
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)

    expect((await call('GET', '', sessionId)).status).toBe(400)
    expect((await call('GET', '?source=nope', sessionId)).status).toBe(400)
    expect((await call('GET', '?source=branch', sessionId)).status).toBe(400)
    expect((await call('GET', '?source=commit', sessionId)).status).toBe(400)
    expect((await call('GET', '/diff?source=unstaged', sessionId)).status).toBe(400)
    expect(
      (await call('POST', '/stage', sessionId, { paths: ['tracked.txt'] })).status,
    ).toBe(400)
    expect(
      (await call('POST', '/stage', sessionId, { paths: [], snapshot: 'x' })).status,
    ).toBe(400)
  })

  it('maps traversal to 403, unknown resources to 404 and wrong methods to 405', async () => {
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)
    const status = await (await call('GET', '?source=unstaged', sessionId)).json() as {
      snapshot: string
    }

    const traversal = await call('POST', '/stage', sessionId, {
      paths: ['../escape.txt'],
      snapshot: status.snapshot,
    })
    expect(traversal.status).toBe(403)

    expect((await call('GET', '/nope?source=unstaged', sessionId)).status).toBe(404)
    expect((await call('POST', '?source=unstaged', sessionId, {})).status).toBe(405)
    expect((await call('GET', '/stage?source=unstaged', sessionId)).status).toBe(405)
  })

  it('refuses a write against a read-only branch or commit comparison', async () => {
    // Read-only was enforced only by the renderer not drawing the buttons, so
    // a direct POST ran a real working-tree write against a history
    // comparison — discarding current work while claiming to act on a commit.
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)
    const head = git(repoDir, 'rev-parse', 'HEAD').trim()
    const status = await (await call('GET', '?source=unstaged', sessionId)).json() as {
      snapshot: string
    }

    for (const source of [
      { kind: 'branch', baseRef: 'main' },
      { kind: 'commit', commit: head },
    ]) {
      for (const resource of ['/revert', '/stage', '/unstage']) {
        const res = await call('POST', resource, sessionId, {
          paths: ['tracked.txt'],
          snapshot: status.snapshot,
          source,
        })
        expect(res.status).toBe(400)
        expect((await res.json() as { message: string }).message).toContain('read-only')
      }
    }

    // Nothing was applied: the working tree still holds the uncommitted edit.
    expect(await fs.readFile(path.join(repoDir, 'tracked.txt'), 'utf8')).toBe('one\ntwo\nthree\n')
    expect(git(repoDir, 'status', '--porcelain=v1')).toContain(' M tracked.txt')
  })

  it('returns 404 for an unknown session', async () => {
    const res = await call('GET', '?source=unstaged', 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')
    expect(res.status).toBe(404)
  })
})

describe('session review log route', () => {
  type LogBody = {
    state: string
    commits: Array<{ sha: string; shortSha: string; subject: string; author: string; timestamp: number }>
    hasMore: boolean
    error?: string
  }

  async function addCommit(repoDir: string, subject: string): Promise<string> {
    const file = path.join(repoDir, 'tracked.txt')
    await fs.writeFile(file, `${await fs.readFile(file, 'utf8')}${subject}\n`)
    git(repoDir, 'add', '-A')
    git(repoDir, 'commit', '-m', subject)
    return git(repoDir, 'rev-parse', 'HEAD').trim()
  }

  it('lists commits newest first with author, subject and timestamp', async () => {
    const repoDir = await createRepo()
    const second = await addCommit(repoDir, 'second change')
    const { sessionId } = await sessionService.createSession(repoDir)

    const res = await call('GET', '/log', sessionId)
    expect(res.status).toBe(200)
    const body = await res.json() as LogBody
    expect(body.state).toBe('ok')
    expect(body.hasMore).toBe(false)
    expect(body.commits.map((commit) => commit.subject)).toEqual(['second change', 'initial'])
    const newest = body.commits[0]!
    expect(newest.sha).toBe(second)
    expect(newest.shortSha.length).toBeGreaterThan(0)
    expect(second.startsWith(newest.shortSha)).toBe(true)
    expect(newest.author).toBe('Review API')
    expect(newest.timestamp).toBeGreaterThan(0)
  })

  it('pages with limit and skip and reports hasMore from the extra record', async () => {
    const repoDir = await createRepo()
    await addCommit(repoDir, 'second change')
    await addCommit(repoDir, 'third change')
    const { sessionId } = await sessionService.createSession(repoDir)

    const first = await (await call('GET', '/log?limit=1', sessionId)).json() as LogBody
    expect(first.commits.map((commit) => commit.subject)).toEqual(['third change'])
    expect(first.hasMore).toBe(true)

    const next = await (await call('GET', '/log?limit=1&skip=1', sessionId)).json() as LogBody
    expect(next.commits.map((commit) => commit.subject)).toEqual(['second change'])
    expect(next.hasMore).toBe(true)

    const last = await (await call('GET', '/log?limit=1&skip=2', sessionId)).json() as LogBody
    expect(last.commits.map((commit) => commit.subject)).toEqual(['initial'])
    expect(last.hasMore).toBe(false)
  })

  it('returns the root commit of a single-commit repository', async () => {
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)
    const body = await (await call('GET', '/log', sessionId)).json() as LogBody
    expect(body.state).toBe('ok')
    expect(body.commits.map((commit) => commit.subject)).toEqual(['initial'])
    expect(body.hasMore).toBe(false)
  })

  it('reports no_head for a repository without commits and not_git_repo outside one', async () => {
    const emptyRepo = path.join(tmpDir, 'empty-repo')
    await fs.mkdir(emptyRepo, { recursive: true })
    git(emptyRepo, 'init')
    const emptySession = await sessionService.createSession(emptyRepo)
    const empty = await (await call('GET', '/log', emptySession.sessionId)).json() as LogBody
    expect(empty.state).toBe('no_head')
    expect(empty.commits).toEqual([])
    expect(empty.hasMore).toBe(false)

    const plainDir = path.join(tmpDir, 'plain')
    await fs.mkdir(plainDir, { recursive: true })
    const plainSession = await sessionService.createSession(plainDir)
    const plain = await (await call('GET', '/log', plainSession.sessionId)).json() as LogBody
    expect(plain.state).toBe('not_git_repo')
    expect(plain.commits).toEqual([])
  })

  it('rejects non-integer paging params with 400 and wrong methods with 405', async () => {
    const repoDir = await createRepo()
    const { sessionId } = await sessionService.createSession(repoDir)
    expect((await call('GET', '/log?limit=abc', sessionId)).status).toBe(400)
    expect((await call('GET', '/log?skip=-1', sessionId)).status).toBe(400)
    expect((await call('GET', '/log?limit=1.5', sessionId)).status).toBe(400)
    expect((await call('POST', '/log', sessionId, {})).status).toBe(405)
  })
})
