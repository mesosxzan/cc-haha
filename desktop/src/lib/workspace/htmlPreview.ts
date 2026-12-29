/**
 * Build the grant-protected URL for a sandboxed HTML preview iframe.
 *
 * The token is a path segment so the document's own relative/root-relative
 * assets inherit it when the server rewrites them under the same prefix.
 */
export function htmlPreviewUrl(baseUrl: string, token: string, entry: string): string {
  const encodedEntry = entry
    .replaceAll('\\', '/')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')
  return `${baseUrl.replace(/\/$/, '')}/html-preview/${encodeURIComponent(token)}/${encodedEntry}`
}
