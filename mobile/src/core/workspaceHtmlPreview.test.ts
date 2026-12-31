import { expect, test } from 'bun:test'
import { htmlPreviewGrant, htmlPreviewUrl } from './workspaceHtmlPreview'

test('只有可读且带 grant 的 HTML 文件才提供渲染入口', () => {
  expect(htmlPreviewGrant(null, 'index.html')).toBeNull()
  expect(htmlPreviewGrant({ state: 'loading' }, 'index.html')).toBeNull()
  expect(htmlPreviewGrant({ state: 'too_large' }, 'index.html')).toBeNull()
  expect(htmlPreviewGrant({ state: 'ok' }, 'index.html')).toBeNull()
  expect(htmlPreviewGrant({ state: 'ok', htmlPreviewToken: 'tok' }, 'index.html')).toEqual({
    token: 'tok',
    entry: 'index.html',
  })
  expect(
    htmlPreviewGrant(
      { state: 'ok', htmlPreviewToken: 'tok', htmlPreviewEntry: 'demo.html' },
      'ignored.html'
    )
  ).toEqual({ token: 'tok', entry: 'demo.html' })
  expect(htmlPreviewGrant({ state: 'ok', htmlPreviewToken: 'tok' }, '')).toBeNull()
})

test('HTML 预览 URL 编码 token 与入口路径段', () => {
  expect(htmlPreviewUrl('http://127.0.0.1:3456', 'tok', 'index.html')).toBe(
    'http://127.0.0.1:3456/html-preview/tok/index.html'
  )
  expect(htmlPreviewUrl('https://pc.example///', 'a/b?c', '演示 页面.html')).toBe(
    'https://pc.example/html-preview/a%2Fb%3Fc/%E6%BC%94%E7%A4%BA%20%E9%A1%B5%E9%9D%A2.html'
  )
  expect(htmlPreviewUrl('http://host:1', 'tok', 'pages\\sub//index.html')).toBe(
    'http://host:1/html-preview/tok/pages/sub/index.html'
  )
})
