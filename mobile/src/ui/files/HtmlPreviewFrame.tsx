import { createElement, useState } from 'react'
import { View } from 'react-native'
import { Spinner, useColors } from '../kit'

/**
 * web 页面专用：在工作区文件页里把 HTML 文件嵌进无凭据的 sandbox iframe。
 *
 * 与桌面端 HtmlPreview 同规则：sandbox 不带 allow-same-origin（页面是 opaque
 * origin），grant token 在 URL 路径里授权文档和它加载的相对资源，所以 iframe
 * 不需要携带登录凭据。原生端没有 iframe，调用方按 Platform.OS 分支不渲染。
 */
export function HtmlPreviewFrame({ src, title }: { src: string; title: string }) {
  const colors = useColors()
  const [loaded, setLoaded] = useState(false)
  return (
    <View style={{ flex: 1, backgroundColor: '#ffffff' }}>
      {!loaded ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Spinner size={18} color={colors.ink2} track={colors.fill} />
        </View>
      ) : null}
      {createElement('iframe', {
        src,
        title,
        sandbox: 'allow-scripts allow-modals allow-downloads allow-popups',
        referrerPolicy: 'no-referrer',
        onLoad: () => setLoaded(true),
        style: { flex: 1, width: '100%', height: '100%', border: 0, background: '#ffffff' },
      })}
    </View>
  )
}
