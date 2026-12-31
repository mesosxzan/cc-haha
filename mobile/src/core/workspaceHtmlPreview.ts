/**
 * 手机浏览器（H5）里把工作区 HTML 文件渲染为网页。
 *
 * 服务端对 HTML 文件的 readFile 响应带一个短时 grant（htmlPreviewToken），
 * 授权 `/html-preview/<token>/<entry>` 路由及它的相对资源。原生 App 没有 iframe，
 * 只有 web 页面（Platform.OS === 'web'）使用这里的函数。
 */

export type WorkspaceHtmlPreviewGrant = { token: string; entry: string }

/** 从文件响应里取出可渲染的 grant；不是可读的 HTML 文件时返回 null。 */
export function htmlPreviewGrant(
  file:
    | { state?: string; htmlPreviewToken?: string; htmlPreviewEntry?: string }
    | null
    | undefined,
  fallbackEntry: string
): WorkspaceHtmlPreviewGrant | null {
  if (!file || file.state !== 'ok' || !file.htmlPreviewToken) return null
  const entry = file.htmlPreviewEntry || fallbackEntry
  return entry ? { token: file.htmlPreviewToken, entry } : null
}

/**
 * 拼出 grant 预览 URL：token 是路径段，服务端改写过的相对资源也继承同一个前缀。
 * 与桌面端 htmlPreviewUrl 同规则：入口按路径段分别编码、反斜杠归一化。
 */
export function htmlPreviewUrl(baseUrl: string, token: string, entry: string): string {
  const encodedEntry = entry
    .replaceAll('\\', '/')
    .split('/')
    .filter(Boolean)
    .map(encodeURIComponent)
    .join('/')
  return `${baseUrl.replace(/\/+$/, '')}/html-preview/${encodeURIComponent(token)}/${encodedEntry}`
}
