import {
  previewFsSupportedExtensions,
  servePreviewPathFromRoot,
} from './previewFs.js'
import type { WorkspacePreviewGrant } from '../services/workspacePreviewGrant.js'

export const HTML_PREVIEW_PREFIX = '/html-preview/'

/**
 * Files a grant-protected HTML preview may load beside the entry document.
 * Built from the preview MIME table so a newly streamable preview asset is
 * available to generated pages without widening the route to arbitrary files.
 */
const HTML_PREVIEW_ALLOWED_EXTENSIONS: ReadonlySet<string> = new Set([
  ...previewFsSupportedExtensions(),
  'xhtml',
  'wasm',
  'ttf',
  'otf',
  'eot',
  'map',
  'xml',
  'csv',
  'tsv',
])

export function htmlPreviewGrantToken(pathname: string): string | null {
  if (!pathname.startsWith(HTML_PREVIEW_PREFIX)) return null
  const rest = pathname.slice(HTML_PREVIEW_PREFIX.length)
  const slash = rest.indexOf('/')
  const token = slash < 0 ? rest : rest.slice(0, slash)
  if (!token) return null
  try {
    return decodeURIComponent(token)
  } catch {
    return null
  }
}

function cspSourceOrigins(origin: string): string {
  try {
    const parsed = new URL(origin)
    const alternateProtocol = parsed.protocol === 'https:' ? 'http:' : 'https:'
    const alternate = `${alternateProtocol}//${parsed.host}`
    return alternate === origin ? origin : `${origin} ${alternate}`
  } catch {
    return origin
  }
}

/**
 * CSP for a grant-protected preview embedded in a sandboxed iframe.
 *
 * The document runs in an opaque origin (`sandbox` deliberately omits
 * `allow-same-origin`), so it cannot touch the app's DOM or storage even when
 * the web UI is served from the same host. URLs are allowed by explicit
 * server origin instead of `'self'`, because `'self'` matches nothing for an
 * opaque origin and would block the page's own relative scripts and styles.
 * Both schemes for that host are listed: behind a TLS-terminating reverse
 * proxy the request reaches Bun as `http:` even though the browser loads the
 * preview (and its assets) over `https:`.
 */
export function buildEmbeddedHtmlPreviewCsp(origin: string): string {
  const sources = cspSourceOrigins(origin)
  return [
    'sandbox allow-scripts allow-modals allow-downloads allow-popups',
    "default-src 'none'",
    `script-src ${sources} 'unsafe-inline'`,
    `style-src ${sources} 'unsafe-inline'`,
    `img-src ${sources} data: blob:`,
    `font-src ${sources} data:`,
    `media-src ${sources} blob:`,
    `worker-src ${sources} blob:`,
    `manifest-src ${sources}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ')
}

/**
 * Serve a generated HTML document (and its relative assets) under a
 * short-lived preview grant. The grant token is the first path segment, so
 * every subresource URL rewritten by `rewritePreviewHtml` stays authorized.
 */
export async function handleHtmlPreview(
  url: URL,
  grant: WorkspacePreviewGrant | null,
  reqHeaders?: Headers,
): Promise<Response> {
  if (!url.pathname.startsWith(HTML_PREVIEW_PREFIX)) {
    return new Response('forbidden', { status: 403 })
  }
  if (!grant) return new Response('forbidden', { status: 403 })

  const rest = url.pathname.slice(HTML_PREVIEW_PREFIX.length)
  const slash = rest.indexOf('/')
  if (slash <= 0) return new Response('bad request', { status: 400 })

  let relRaw: string
  try {
    relRaw = decodeURIComponent(rest.slice(slash + 1))
  } catch {
    return new Response('bad request', { status: 400 })
  }
  if (!relRaw) return new Response('bad request', { status: 400 })

  return servePreviewPathFromRoot(grant.canonicalRoot, relRaw, url.pathname, reqHeaders, {
    htmlCsp: buildEmbeddedHtmlPreviewCsp(url.origin),
    extraHeaders: {
      // Module scripts and web fonts are fetched in CORS mode from an opaque
      // origin (`Origin: null`); allow them without cookies or credentials.
      'Access-Control-Allow-Origin': '*',
    },
    injectSandboxStorage: true,
    allowedExtensions: HTML_PREVIEW_ALLOWED_EXTENSIONS,
  })
}
