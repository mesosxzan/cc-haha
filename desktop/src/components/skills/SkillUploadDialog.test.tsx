import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { strToU8, zipSync } from 'fflate'

vi.mock('@/api/skills', () => ({
  skillsApi: {
    upload: vi.fn(),
    delete: vi.fn(),
  },
}))

import { SkillUploadDialog } from './SkillUploadDialog'
import { skillsApi } from '@/api/skills'
import { useSkillStore } from '@/stores/skillStore'
import { useSettingsStore } from '@/stores/settingsStore'
import { useUIStore } from '@/stores/uiStore'

const SKILL_MD = '---\nname: fixture-skill\n---\nBody'

function zipFile(): File {
  const bytes = zipSync({ 'SKILL.md': strToU8(SKILL_MD) })
  const file = new File([bytes], 'fixture-skill.zip', { type: 'application/zip' })
  Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(bytes.buffer) })
  return file
}

const fetchSkills = vi.fn()
const onClose = vi.fn()

function renderDialog() {
  return render(<SkillUploadDialog open onClose={onClose} cwd="/workspace/project" />)
}

beforeEach(() => {
  vi.clearAllMocks()
  useSettingsStore.setState({ locale: 'en' })
  useSkillStore.setState({ fetchSkills })
  useUIStore.setState({ toasts: [] })
})

describe('SkillUploadDialog', () => {
  it('names the dialog and offers zip and markdown entry points', () => {
    renderDialog()
    expect(screen.getByRole('dialog', { name: 'Upload a skill' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose .zip' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Choose SKILL.md' })).toBeInTheDocument()
    expect(screen.getByTestId('skill-upload-submit')).toBeDisabled()
  })

  it('hides the folder entry point when the browser lacks a directory picker (jsdom/iOS Safari)', () => {
    // jsdom's input has no webkitdirectory — the same shape as iOS Safari.
    renderDialog()
    expect(screen.queryByRole('button', { name: 'Choose folder' })).not.toBeInTheDocument()
  })

  it('previews a picked zip and uploads it with skip strategy, then refreshes the list', async () => {
    vi.mocked(skillsApi.upload).mockResolvedValue({ ok: true, status: 'uploaded', name: 'fixture-skill' })
    renderDialog()

    fireEvent.change(screen.getByTestId('skill-upload-zip-input'), { target: { files: [zipFile()] } })
    expect(await screen.findByTestId('skill-upload-preview')).toHaveTextContent('1 files')
    expect(screen.getByTestId('skill-upload-name-input')).toHaveValue('fixture-skill')

    fireEvent.click(screen.getByTestId('skill-upload-submit'))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(skillsApi.upload).toHaveBeenCalledWith({
      name: 'fixture-skill',
      files: [{ path: 'SKILL.md', contentBase64: btoa(SKILL_MD) }],
      conflictStrategy: 'skip',
    })
    expect(fetchSkills).toHaveBeenCalledWith('/workspace/project')
    expect(useUIStore.getState().toasts.some((toast) => toast.type === 'success')).toBe(true)
  })

  it('asks before overwriting a same-name skill and resubmits with overwrite', async () => {
    vi.mocked(skillsApi.upload)
      .mockResolvedValueOnce({ ok: true, status: 'skipped', name: 'fixture-skill', reason: 'already_exists' })
      .mockResolvedValueOnce({ ok: true, status: 'overwritten', name: 'fixture-skill' })
    renderDialog()

    fireEvent.change(screen.getByTestId('skill-upload-zip-input'), { target: { files: [zipFile()] } })
    await screen.findByTestId('skill-upload-preview')
    fireEvent.click(screen.getByTestId('skill-upload-submit'))

    expect(await screen.findByText('Skill already exists')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Overwrite' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(skillsApi.upload).toHaveBeenLastCalledWith(expect.objectContaining({ conflictStrategy: 'overwrite' }))
  })

  it('shows a localized error for a zip without SKILL.md and keeps the dialog open', async () => {
    renderDialog()
    const bytes = zipSync({ 'README.md': strToU8('no entry') })
    const file = new File([bytes], 'bad.zip', { type: 'application/zip' })
    Object.defineProperty(file, 'arrayBuffer', { value: () => Promise.resolve(bytes.buffer) })

    fireEvent.change(screen.getByTestId('skill-upload-zip-input'), { target: { files: [file] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('The selection must include a top-level SKILL.md')
    expect(skillsApi.upload).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('blocks submit while the edited name is invalid', async () => {
    renderDialog()
    fireEvent.change(screen.getByTestId('skill-upload-zip-input'), { target: { files: [zipFile()] } })
    await screen.findByTestId('skill-upload-preview')

    fireEvent.change(screen.getByTestId('skill-upload-name-input'), { target: { value: '../evil' } })
    expect(screen.getByTestId('skill-upload-submit')).toBeDisabled()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })
})