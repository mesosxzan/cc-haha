/**
 * Save a fetched blob as a local file through an anchor download.
 *
 * Same pattern as downloadTextFile (sessionMarkdown.ts) and the gallery image
 * saver: the packaged renderer runs on file://, so a bare API link cannot
 * carry the Authorization header — the bytes arrive via the authenticated
 * client and the DOM only ever sees a blob URL. Chromium requires the object
 * URL to outlive the click, hence the delayed revoke.
 */
export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const revoke = typeof URL.revokeObjectURL === 'function' ? URL.revokeObjectURL.bind(URL) : undefined
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  if (revoke) setTimeout(() => revoke(url), 1000)
}