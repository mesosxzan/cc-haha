import { cleanup, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { paintCustomThemeOverlay } from '@/theme/customThemeRuntime'
import { BUILTIN_WALLPAPER_URLS, getBuiltinMascotUrl, getBuiltinWallpaperUrl } from './themeVisualAssets'
import { ThemeVisualBackdrop } from './ThemeVisualBackdrop'
import { BUILTIN_THEME_SKINS } from '../../../../src/shared/themeBuiltinSkins'

function paintVisuals(visuals: Record<string, unknown>) {
  paintCustomThemeOverlay({
    id: 'fixture-skin',
    baseGround: 'light',
    compiledTokens: { '--cc-bg': '#FAE9E5' },
    windowBackground: '#FAE9E5',
    visuals,
  }, { persistCache: false, notifyHost: false })
}

afterEach(() => {
  cleanup()
  paintCustomThemeOverlay(null, { persistCache: false, notifyHost: false })
})

describe('ThemeVisualBackdrop built-in image wallpapers', () => {
  it('maps every built-in skin visual asset to a bundled URL (no server upload needed)', () => {
    for (const skin of BUILTIN_THEME_SKINS) {
      if (skin.visuals.mascot) {
        expect(getBuiltinMascotUrl(skin.visuals.mascot.assetId), skin.id).toBeTruthy()
      }
      const source = skin.visuals.wallpaper?.source
      if (source && BUILTIN_WALLPAPER_URLS[source]) {
        expect(getBuiltinWallpaperUrl(source), skin.id).toBeTruthy()
      }
    }
  })

  it.each(['blossom-dragon-clouds', 'moonlit-peaks', 'starry-sunflower-night', 'starry-dragon-night'] as const)('renders %s as an image layer without any asset fetch', (source) => {
    paintVisuals({ wallpaper: { source, scope: 'both', opacity: 0.4, blur: 1 } })
    render(<ThemeVisualBackdrop surface="canvas" />)
    const layer = screen.getByTestId('theme-wallpaper-image-canvas')
    expect(layer.querySelector('img')).toHaveAttribute('src', BUILTIN_WALLPAPER_URLS[source])
    expect(screen.queryByTestId('theme-wallpaper-ambient-canvas')).not.toBeInTheDocument()
  })

  it('renders the built-in dragon mascot in the canvas corner', () => {
    paintVisuals({ mascot: { assetId: 'blossom-dragon-mascot', placement: 'corner', opacity: 0.5 } })
    render(<ThemeVisualBackdrop surface="canvas" />)
    expect(screen.getByTestId('theme-mascot-corner').querySelector('img'))
      .toHaveAttribute('src', getBuiltinMascotUrl('blossom-dragon-mascot')!)
  })

  it('still renders ambient CSS presets as gradients, not images', () => {
    paintVisuals({ wallpaper: { source: 'starlight-study', scope: 'canvas' } })
    render(<ThemeVisualBackdrop surface="canvas" />)
    expect(screen.getByTestId('theme-wallpaper-ambient-canvas')).toBeInTheDocument()
    expect(screen.queryByTestId('theme-wallpaper-image-canvas')).not.toBeInTheDocument()
  })
})
