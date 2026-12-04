import { api } from './client'
import type { SkillMeta, SkillDetail } from '../types/skill'
import type { SlashCommandOption } from '../types/slashCommand'
import type { SkillBundleFile } from '../lib/skillBundle'

export type SkillUploadResult = {
  ok: true
  status: 'uploaded' | 'overwritten' | 'skipped'
  name: string
  reason?: string
}

export const skillsApi = {
  list: (cwd?: string) => {
    const query = cwd ? `?cwd=${encodeURIComponent(cwd)}` : ''
    return api.get<{ skills: SkillMeta[] }>(`/api/skills${query}`, { timeout: 120_000 })
  },

  commands: (cwd?: string, agentProfile?: 'lean', providerId?: string) => {
    const query = new URLSearchParams()
    if (cwd) query.set('cwd', cwd)
    if (agentProfile) query.set('agentProfile', agentProfile)
    if (providerId) query.set('providerId', providerId)
    const suffix = query.size > 0 ? `?${query.toString()}` : ''
    return api.get<{ commands: SlashCommandOption[] }>(
      `/api/skills/commands${suffix}`,
      { timeout: 120_000 },
    )
  },

  detail: (source: string, name: string, cwd?: string) => {
    const query = new URLSearchParams({
      source,
      name,
    })
    if (cwd) query.set('cwd', cwd)

    return api.get<{ detail: SkillDetail }>(
      `/api/skills/detail?${query.toString()}`,
      { timeout: 120_000 },
    )
  },

  upload: (payload: {
    name: string
    files: SkillBundleFile[]
    conflictStrategy?: 'skip' | 'overwrite'
  }) => api.post<SkillUploadResult>('/api/skills/upload', payload, { timeout: 120_000 }),

  delete: (name: string) =>
    api.delete<{ ok: true; deleted: string }>(`/api/skills/${encodeURIComponent(name)}`),
}
