import { useEffect, useMemo, useState } from 'react'
import { Spinner } from '@/components/ui/Spinner'
import { useTranslation } from '@/i18n'
import { getServerBaseUrl } from '@/lib/desktopRuntime'
import { htmlPreviewUrl } from '@/lib/workspace/htmlPreview'
import { basenameOf } from '@/lib/workspace/types'

export type HtmlPreviewProps = {
  path: string
  token: string
  entry?: string
  version?: string
}

/**
 * Render a generated HTML file in a credential-free sandboxed iframe.
 *
 * The grant token in the URL authorizes the document and the assets it loads,
 * so the preview works in a server deployment (browser UI or remote desktop)
 * where neither the native workspace browser nor an Authorization header on
 * subresource requests is available.
 */
export function HtmlPreview({ path, token, entry, version }: HtmlPreviewProps) {
  const t = useTranslation()
  const [loaded, setLoaded] = useState(false)
  const src = useMemo(
    () => htmlPreviewUrl(getServerBaseUrl(), token, entry ?? basenameOf(path)),
    [entry, path, token],
  )
  const name = basenameOf(path) || path

  useEffect(() => {
    setLoaded(false)
  }, [src, version])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-white">
      {!loaded ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Spinner size={18} label={t('common.loading')} />
        </div>
      ) : null}
      <iframe
        key={`${src}\u0000${version ?? ''}`}
        data-testid="workspace-html-preview"
        title={t('workspace.htmlPreview.title', { name })}
        src={src}
        sandbox="allow-scripts allow-modals allow-downloads allow-popups"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
        className="h-full w-full flex-1 border-0 bg-white"
      />
    </div>
  )
}
