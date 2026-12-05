import { expect, it, vi } from 'vitest'
import { api, apiGetBlob, apiPostBlob } from '@/api/client'
import { skillsApi } from './skills'

vi.mock('@/api/client', () => ({
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
  apiGetBlob: vi.fn(),
  apiPostBlob: vi.fn(),
}))

it('requests draft slash commands with optional cwd and agentProfile parameters', () => {
  skillsApi.commands()
  expect(api.get).toHaveBeenLastCalledWith('/api/skills/commands', { timeout: 120_000 })

  skillsApi.commands('/workspace/project')
  expect(api.get).toHaveBeenLastCalledWith(
    '/api/skills/commands?cwd=%2Fworkspace%2Fproject',
    { timeout: 120_000 },
  )

  skillsApi.commands('/workspace/project', 'lean')
  expect(api.get).toHaveBeenLastCalledWith(
    '/api/skills/commands?cwd=%2Fworkspace%2Fproject&agentProfile=lean',
    { timeout: 120_000 },
  )

  skillsApi.commands('/workspace/project', undefined, 'antigravity-acp')
  expect(api.get).toHaveBeenLastCalledWith(
    '/api/skills/commands?cwd=%2Fworkspace%2Fproject&providerId=antigravity-acp',
    { timeout: 120_000 },
  )
})

it('uploads a skill bundle as JSON with the conflict strategy', () => {
  const payload = {
    name: 'my-skill',
    files: [{ path: 'SKILL.md', contentBase64: 'QUJD' }],
    conflictStrategy: 'overwrite' as const,
  }
  skillsApi.upload(payload)
  expect(api.post).toHaveBeenLastCalledWith('/api/skills/upload', payload, { timeout: 120_000 })
})

it('deletes a user skill with the name URL-encoded', () => {
  skillsApi.delete('my skill/../x')
  expect(api.delete).toHaveBeenLastCalledWith('/api/skills/my%20skill%2F..%2Fx')
})

it('exports one skill as a zip blob with encoded query parameters', async () => {
  const blob = new Blob(['zip'])
  vi.mocked(apiGetBlob).mockResolvedValue(blob)

  const result = await skillsApi.exportSkill('my skill', 'project', '/workspace/project')

  expect(apiGetBlob).toHaveBeenLastCalledWith(
    '/api/skills/export?name=my+skill&source=project&cwd=%2Fworkspace%2Fproject',
    { timeout: 120_000 },
  )
  expect(result).toEqual({ blob, filename: 'my skill.zip' })

  await skillsApi.exportSkill('solo', 'user')
  expect(apiGetBlob).toHaveBeenLastCalledWith(
    '/api/skills/export?name=solo&source=user',
    { timeout: 120_000 },
  )
})

it('exports a batch via POST and names the archive with a timestamp', async () => {
  const blob = new Blob(['zip'])
  vi.mocked(apiPostBlob).mockResolvedValue(blob)
  const items = [
    { name: 'alpha', source: 'user' as const },
    { name: 'beta', source: 'project' as const },
  ]

  const result = await skillsApi.exportSkills(items, '/workspace/project')

  expect(apiPostBlob).toHaveBeenLastCalledWith(
    '/api/skills/export',
    { items, cwd: '/workspace/project' },
    { timeout: 120_000 },
  )
  expect(result.blob).toBe(blob)
  expect(result.filename).toMatch(/^skills-export-\d{8}-\d{6}\.zip$/)

  await skillsApi.exportSkills(items)
  expect(apiPostBlob).toHaveBeenLastCalledWith('/api/skills/export', { items }, { timeout: 120_000 })
})

it('propagates export failures to the caller', async () => {
  vi.mocked(apiGetBlob).mockRejectedValue(new Error('Skill not found: ghost'))
  await expect(skillsApi.exportSkill('ghost', 'user')).rejects.toThrow('Skill not found: ghost')
})
