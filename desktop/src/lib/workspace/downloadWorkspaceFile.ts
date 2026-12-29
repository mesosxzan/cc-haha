import { sessionsApi } from '../../api/sessions'
import { t } from '../../i18n'
import { useUIStore } from '../../stores/uiStore'
import { downloadBlobFile } from '../downloadBlob'

/** Safe attachment name derived from the workspace path (mirrors the mobile client). */
export function workspaceDownloadFilename(path: string): string {
  const name = path
    .split(/[\\/]/)
    .pop()
    ?.replace(/[\u0000-\u001f<>:"|?*]/g, '_')
    .slice(0, 160)
  return name && name !== '.' && name !== '..' ? name : 'cc-haha-file'
}

/**
 * Fetch one workspace file through the authenticated download route and hand it
 * to the browser as an attachment. Works in the packaged app, a LAN/H5 browser,
 * and a remote server profile alike — no native shell required.
 */
export async function downloadWorkspaceFile(sessionId: string, workspacePath: string): Promise<void> {
  const name = workspaceDownloadFilename(workspacePath)
  try {
    const blob = await sessionsApi.getWorkspaceDownload(sessionId, workspacePath)
    downloadBlobFile(blob, name)
  } catch {
    useUIStore.getState().addToast({
      type: 'error',
      message: t('openWith.downloadFailed', { name }),
    })
  }
}
