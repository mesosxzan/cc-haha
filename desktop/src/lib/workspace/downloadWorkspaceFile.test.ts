import { beforeEach, describe, expect, it, vi } from 'vitest'

const getWorkspaceDownload = vi.hoisted(() => vi.fn())
const addToast = vi.hoisted(() => vi.fn())
const downloadBlobFile = vi.hoisted(() => vi.fn())

vi.mock('../../api/sessions', () => ({
  sessionsApi: { getWorkspaceDownload },
}))
vi.mock('../../stores/uiStore', () => ({
  useUIStore: { getState: () => ({ addToast }) },
}))
vi.mock('../downloadBlob', () => ({ downloadBlobFile }))
vi.mock('../../i18n', () => ({
  t: (key: string, vars?: Record<string, string>) =>
    vars ? `${key}:${Object.values(vars).join(',')}` : key,
}))

import { downloadWorkspaceFile, workspaceDownloadFilename } from './downloadWorkspaceFile'

describe('workspaceDownloadFilename', () => {
  it('keeps ordinary names and strips invalid filename characters', () => {
    expect(workspaceDownloadFilename('docs/完整 报告.pdf')).toBe('完整 报告.pdf')
    expect(workspaceDownloadFilename('C:\\tmp\\a<b>:"|?*.txt')).toBe('a_b______.txt')
    expect(workspaceDownloadFilename('.')).toBe('cc-haha-file')
    expect(workspaceDownloadFilename('..')).toBe('cc-haha-file')
  })
})

describe('downloadWorkspaceFile', () => {
  beforeEach(() => {
    getWorkspaceDownload.mockReset()
    addToast.mockReset()
    downloadBlobFile.mockReset()
  })

  it('downloads through the authenticated API and saves with the path filename', async () => {
    const blob = new Blob(['hello'])
    getWorkspaceDownload.mockResolvedValueOnce(blob)

    await downloadWorkspaceFile('s1', 'docs/report.txt')

    expect(getWorkspaceDownload).toHaveBeenCalledWith('s1', 'docs/report.txt')
    expect(downloadBlobFile).toHaveBeenCalledWith(blob, 'report.txt')
    expect(addToast).not.toHaveBeenCalled()
  })

  it('surfaces a toast naming the file when the server refuses or the request fails', async () => {
    getWorkspaceDownload.mockRejectedValueOnce(new Error('Forbidden'))

    await downloadWorkspaceFile('s1', 'secrets/.env')

    expect(downloadBlobFile).not.toHaveBeenCalled()
    expect(addToast).toHaveBeenCalledWith({
      type: 'error',
      message: 'openWith.downloadFailed:.env',
    })
  })
})
