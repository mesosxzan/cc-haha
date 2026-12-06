import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { themesApi, type CustomThemeItem, type ThemeStateSnapshot } from '@/api/themes'
import { useCustomThemeStore } from './customThemeStore'
import { BUILTIN_THEME_SKINS, getBuiltinThemeSkin } from '../../../src/shared/themeBuiltinSkins'

const emptySnapshot: ThemeStateSnapshot = {
  themes: [],
  state: { schemaVersion: 1, activeCustomThemeId: null, lightCustomThemeId: null, darkCustomThemeId: null },
  preview: null,
  canUndoPreview: false,
  revision: 0,
}

function themeFromPreset(id: string): CustomThemeItem {
  const preset = getBuiltinThemeSkin(id)!
  return {
    schemaVersion: 1,
    id: preset.id,
    name: preset.name,
    baseGround: preset.baseGround,
    tokens: preset.tokens,
    windowBackground: preset.windowBackground,
    swatch: preset.swatch,
    compiledTokens: { '--cc-bg': preset.tokens['--cc-bg']! },
    contrast: { passed: true, checkedPairs: 16, issues: [] },
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
  } as CustomThemeItem
}

describe('customThemeStore built-in skin presets', () => {
  beforeEach(() => {
    useCustomThemeStore.setState({ loaded: true, themes: [], preview: null, previewEnabled: false })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useCustomThemeStore.setState(useCustomThemeStore.getInitialState(), true)
  })

  it.each(['blossom-longyun', 'ye-shan-yue-bai', 'starry-sunflower', 'starry-dragon'] as const)('previews %s with its bundled visuals and terminal tokens', async (id) => {
    const preset = getBuiltinThemeSkin(id)!
    const previewSpy = vi.spyOn(themesApi, 'preview').mockResolvedValue({
      draft: themeFromPreset(id),
      snapshot: emptySnapshot,
    } as Awaited<ReturnType<typeof themesApi.preview>>)

    await useCustomThemeStore.getState().previewBuiltinSkin(id)

    expect(previewSpy).toHaveBeenCalledTimes(1)
    expect(previewSpy.mock.calls[0]![0]).toMatchObject({
      id,
      baseGround: preset.baseGround,
      terminalTokens: preset.terminalTokens,
      visuals: {
        wallpaper: { source: preset.visuals.wallpaper!.source },
        mascot: { assetId: preset.visuals.mascot!.assetId },
      },
    })
  })

  it.each(['blossom-longyun', 'ye-shan-yue-bai', 'starry-sunflower', 'starry-dragon'] as const)('applies %s by creating it with terminal tokens intact', async (id) => {
    const preset = getBuiltinThemeSkin(id)!
    const createSpy = vi.spyOn(themesApi, 'createTheme').mockResolvedValue({
      theme: themeFromPreset(id),
      snapshot: emptySnapshot,
    })

    await useCustomThemeStore.getState().applyBuiltinSkin(id)

    expect(createSpy).toHaveBeenCalledTimes(1)
    expect(createSpy.mock.calls[0]![0]).toMatchObject({
      id,
      activate: true,
      terminalTokens: preset.terminalTokens,
    })
  })

  it('ships the two Chinese landscape presets with image-backed built-in visuals', () => {
    const blossom = getBuiltinThemeSkin('blossom-longyun')!
    const moonlit = getBuiltinThemeSkin('ye-shan-yue-bai')!
    expect(BUILTIN_THEME_SKINS.map((s) => s.id)).toContain('blossom-longyun')
    expect(BUILTIN_THEME_SKINS.map((s) => s.id)).toContain('ye-shan-yue-bai')
    expect(blossom.visuals.wallpaper?.source).toBe('blossom-dragon-clouds')
    expect(blossom.visuals.mascot?.assetId).toBe('blossom-dragon-mascot')
    expect(moonlit.visuals.wallpaper?.source).toBe('moonlit-peaks')
    expect(moonlit.visuals.mascot?.assetId).toBe('moonlit-peaks-mascot')
    // WCAG-adjusted tokens, not the original draft values.
    expect(blossom.tokens['--cc-t3']).toBe('#6B504B')
    expect(moonlit.tokens['--cc-ac']).toBe('#C4523A')
  })

  it('ships the starry dragon preset with image-backed built-in visuals', () => {
    const dragon = getBuiltinThemeSkin('starry-dragon')!
    expect(BUILTIN_THEME_SKINS.map((s) => s.id)).toContain('starry-dragon')
    expect(dragon.baseGround).toBe('dark')
    expect(dragon.visuals.wallpaper?.source).toBe('starry-dragon-night')
    expect(dragon.visuals.mascot?.assetId).toBe('starry-dragon-mascot')
    expect(dragon.tokens['--cc-ac']).toBe('#EFC04E')
    expect(dragon.terminalTokens?.['--color-terminal-cursor']).toBe('#EFC04E')
  })

  it('ships the starry sunflower preset with image-backed built-in visuals', () => {
    const sunflower = getBuiltinThemeSkin('starry-sunflower')!
    expect(BUILTIN_THEME_SKINS.map((s) => s.id)).toContain('starry-sunflower')
    expect(sunflower.baseGround).toBe('dark')
    expect(sunflower.visuals.wallpaper?.source).toBe('starry-sunflower-night')
    expect(sunflower.visuals.mascot?.assetId).toBe('starry-sunflower-mascot')
    expect(sunflower.terminalTokens?.['--color-terminal-bg']).toBe('#0B1F36')
  })
})
