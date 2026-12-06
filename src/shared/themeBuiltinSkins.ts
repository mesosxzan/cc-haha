/**
 * Official Built-in Claude Character Skin Presets
 *
 * Complete, WCAG-AA verified declarative skins bundled directly with CC-Haha so
 * users can click once to preview or switch immediately in both Theme DIY Studio
 * and Settings without waiting for an AI generation round-trip or importing a zip.
 */

import type { CustomThemeVisuals } from './themeVisualCatalog.js'

export type BuiltinThemeSkinId =
  | 'lady-claude-starlight'
  | 'claude-opus-tea-party'
  | 'blossom-longyun'
  | 'ye-shan-yue-bai'
  | 'starry-sunflower'
  | 'starry-dragon'

export type BuiltinThemeSkinPreset = {
  id: BuiltinThemeSkinId
  name: string
  nameEn: string
  description: string
  descriptionEn: string
  baseGround: 'dark' | 'light'
  windowBackground: string
  tokens: Record<string, string>
  terminalTokens?: Record<string, string>
  swatch: {
    sidebar: string
    background: string
    surface: string
    border: string
    borderStrong: string
    text: string
    mutedText: string
    accent: string
  }
  visuals: CustomThemeVisuals
}

export const BUILTIN_THEME_SKINS: readonly BuiltinThemeSkinPreset[] = [
  {
    id: 'lady-claude-starlight',
    name: 'Claude 大小姐 · 星辰书房',
    nameEn: 'Lady Claude · Starlight Study',
    description: '酒红暗紫书房底色 × 暖金强调色 × 星辰暗纹壁纸 × Claude 大小姐立绘',
    descriptionEn: 'Burgundy-plum obsidian canvas, warm gold accent, starlight wallpaper & Lady Claude mascot',
    baseGround: 'dark',
    windowBackground: '#161015',
    tokens: {
      '--cc-bg': '#191217',
      '--cc-s0': '#120C10',
      '--cc-s1': '#221820',
      '--cc-s2': '#2D202A',
      '--cc-t1': '#F7EFE7',
      '--cc-t2': '#CBBAB0',
      '--cc-t3': '#A38F88',
      '--cc-ac': '#D9A44F',
      '--cc-bd': '#3A2A35',
      '--cc-bd2': '#523C4B',
    },
    swatch: {
      sidebar: '#120C10',
      background: '#191217',
      surface: '#221820',
      border: '#3A2A35',
      borderStrong: '#523C4B',
      text: '#F7EFE7',
      mutedText: '#CBBAB0',
      accent: '#D9A44F',
    },
    visuals: {
      wallpaper: {
        source: 'starlight-study',
        scope: 'both',
        opacity: 0.34,
        blur: 0,
        position: 'center',
      },
      mascot: {
        assetId: 'claude-fable',
        placement: 'both',
        opacity: 0.44,
        scale: 'md',
      },
      chrome: {
        radiusStyle: 'soft',
        surfaceOpacity: 0.88,
      },
    },
  },
  {
    id: 'claude-opus-tea-party',
    name: 'Claude 妹妹 · 暖纸茶会',
    nameEn: 'Claude Opus · Warm Tea Party',
    description: '奶油暖纸护眼底色 × 焦糖暖橙强调色 × 暖光手账壁纸 × Claude 妹妹立绘',
    descriptionEn: 'Cream paper ground, caramel-terracotta accent, warm atelier wallpaper & Claude Opus mascot',
    baseGround: 'light',
    windowBackground: '#F7EFE3',
    tokens: {
      '--cc-bg': '#FAF4EA',
      '--cc-s0': '#F1E6D6',
      '--cc-s1': '#FDF9F3',
      '--cc-s2': '#EFE2CE',
      '--cc-t1': '#3B2B22',
      '--cc-t2': '#624A3D',
      '--cc-t3': '#6E5648',
      '--cc-ac': '#B55326',
      '--cc-bd': '#E4D4BE',
      '--cc-bd2': '#CEB89B',
    },
    swatch: {
      sidebar: '#F1E6D6',
      background: '#FAF4EA',
      surface: '#FDF9F3',
      border: '#E4D4BE',
      borderStrong: '#CEB89B',
      text: '#3B2B22',
      mutedText: '#685042',
      accent: '#B55326',
    },
    visuals: {
      wallpaper: {
        source: 'warm-atelier',
        scope: 'both',
        opacity: 0.30,
        blur: 0,
        position: 'center',
      },
      mascot: {
        assetId: 'claude-opus',
        placement: 'both',
        opacity: 0.46,
        scale: 'md',
      },
      chrome: {
        radiusStyle: 'soft',
        surfaceOpacity: 0.91,
      },
    },
  },
  {
    id: 'blossom-longyun',
    name: '樱雾龙云',
    nameEn: 'Blossom Dragon Clouds',
    description: '暖白柔粉樱雾底，祥云游龙隐于雾中，玫瑰陶土点睛，柔角玻璃卡片与 Q 版小龙。',
    descriptionEn: 'Warm blossom-mist ground with a dragon drifting through auspicious clouds, rose-terracotta accent, soft glass cards & chibi dragon',
    baseGround: 'light',
    windowBackground: '#FAE9E5',
    tokens: {
      '--cc-bg': '#FAE9E5',
      '--cc-paper': '#FDF1EF',
      '--cc-s0': '#EFC9C4',
      '--cc-s1': '#F5D9D3',
      '--cc-s2': '#FEFAF9',
      '--cc-user-msg': '#F8DFDA',
      '--cc-bd': '#FAE4DF',
      '--cc-bd2': '#F3CFCA',
      '--cc-bd-strong': '#AF7872',
      '--cc-t1': '#2F2320',
      '--cc-t2': '#6D5450',
      // Darkened from the original draft (#927874) so tertiary text clears
      // WCAG AA on both the canvas and the deeper sidebar ground.
      '--cc-t3': '#6B504B',
      '--cc-ac': '#B26A63',
      '--v6c-send-fill': '#9C554E',
      '--v6c-send-fg': '#FFFFFF',
      '--cc-code': '#FEF6F4',
      '--color-code-keyword': '#A8544E',
      '--color-code-string': '#4F7A55',
      '--color-code-comment': '#8E736E',
      '--color-code-function': '#3F6B8A',
      '--color-code-number': '#9A6B22',
      '--color-code-type': '#6A4F8A',
    },
    terminalTokens: {
      '--color-terminal-bg': '#FEF6F4',
      '--color-terminal-fg': '#2F2320',
      '--color-terminal-cursor': '#B26A63',
    },
    swatch: {
      sidebar: '#EFC9C4',
      background: '#FAE9E5',
      surface: '#F5D9D3',
      border: '#FAE4DF',
      borderStrong: '#F3CFCA',
      text: '#2F2320',
      mutedText: '#6B504B',
      accent: '#B26A63',
    },
    visuals: {
      wallpaper: {
        source: 'blossom-dragon-clouds',
        scope: 'both',
        opacity: 0.4,
        blur: 1,
        position: 'center',
      },
      mascot: {
        assetId: 'blossom-dragon-mascot',
        placement: 'both',
        opacity: 0.5,
        scale: 'md',
      },
      chrome: {
        radiusStyle: 'soft',
        surfaceOpacity: 0.86,
      },
    },
  },
  {
    id: 'ye-shan-yue-bai',
    name: '夜山月白',
    nameEn: 'Moonlit Peaks',
    description: '夜山墨蓝为底、月白作字、朱砂点睛的山水暗色皮肤，夜读不刺眼。',
    descriptionEn: 'Ink-blue night peaks with moon-white text and a cinnabar accent — a landscape dark skin that stays gentle for night reading',
    baseGround: 'dark',
    windowBackground: '#131B25',
    tokens: {
      '--cc-bg': '#131B25',
      '--cc-paper': '#101720',
      '--cc-s0': '#0D1117',
      '--cc-s1': '#1B2431',
      '--cc-s2': '#232E3C',
      '--cc-user-msg': '#24303C',
      '--cc-bd': '#283342',
      '--cc-bd2': '#334151',
      '--cc-bd-strong': '#6C7B89',
      '--cc-t1': '#E8EDF2',
      '--cc-t2': '#AEBCC9',
      '--cc-t3': '#7C8B99',
      // Slightly deeper than the original draft (#C9563B) so white button
      // foreground clears WCAG AA (4.5:1) on the accent fill.
      '--cc-ac': '#C4523A',
      '--v6c-send-fill': '#BD4A2F',
      '--v6c-send-fg': '#F4F7FA',
      '--cc-code': '#0B0F14',
      '--color-code-keyword': '#E08A6B',
      '--color-code-string': '#93BB93',
      '--color-code-comment': '#6B7A87',
      '--color-code-function': '#8FB0D4',
      '--color-code-number': '#D6AE76',
      '--color-code-type': '#B49AD4',
    },
    terminalTokens: {
      '--color-terminal-bg': '#0A0E13',
      '--color-terminal-fg': '#E8EDF2',
      '--color-terminal-cursor': '#C4523A',
    },
    swatch: {
      sidebar: '#0D1117',
      background: '#131B25',
      surface: '#1B2431',
      border: '#283342',
      borderStrong: '#334151',
      text: '#E8EDF2',
      mutedText: '#7C8B99',
      accent: '#C4523A',
    },
    visuals: {
      wallpaper: {
        source: 'moonlit-peaks',
        scope: 'both',
        opacity: 0.45,
        blur: 1,
        position: 'center',
      },
      mascot: {
        assetId: 'moonlit-peaks-mascot',
        placement: 'both',
        opacity: 0.34,
        scale: 'md',
      },
      chrome: {
        radiusStyle: 'sharp',
        surfaceOpacity: 0.88,
      },
    },
  },
  {
    id: 'starry-sunflower',
    name: '星夜葵语',
    nameEn: 'Starry Sunflower',
    description: '普鲁士蓝夜空为底，向日葵金作点，后印象派笔触壁纸与厚涂葵花立绘。',
    descriptionEn: 'Prussian-blue night sky with sunflower-gold accents, post-impressionist brushstroke wallpaper & an impasto sunflower mascot',
    baseGround: 'dark',
    windowBackground: '#091B30',
    tokens: {
      '--cc-bg': '#091B30',
      '--cc-paper': '#0B1F37',
      '--cc-s0': '#05101E',
      '--cc-s1': '#0E253C',
      '--cc-s2': '#142E4A',
      '--cc-user-msg': '#122A43',
      '--cc-bd': '#17324B',
      '--cc-bd2': '#1E3E5A',
      '--cc-bd-strong': '#4D6B89',
      '--cc-t1': '#F3EDDF',
      '--cc-t2': '#A8BACB',
      '--cc-t3': '#74899D',
      '--cc-ac': '#F0BE4A',
      '--v6c-send-fill': '#E8B34A',
      '--v6c-send-fg': '#10263A',
      '--cc-code': '#0B1F36',
      '--color-code-keyword': '#E9B44C',
      '--color-code-string': '#8CBE9E',
      '--color-code-comment': '#6E86A0',
      '--color-code-function': '#7FB3DC',
      '--color-code-number': '#E0895C',
      '--color-code-type': '#C39BD3',
    },
    terminalTokens: {
      '--color-terminal-bg': '#0B1F36',
      '--color-terminal-fg': '#F3EDDF',
      '--color-terminal-cursor': '#F0BE4A',
    },
    swatch: {
      sidebar: '#05101E',
      background: '#091B30',
      surface: '#0E253C',
      border: '#17324B',
      borderStrong: '#1E3E5A',
      text: '#F3EDDF',
      mutedText: '#74899D',
      accent: '#F0BE4A',
    },
    visuals: {
      wallpaper: {
        source: 'starry-sunflower-night',
        scope: 'both',
        opacity: 0.18,
        blur: 3,
        position: 'center',
      },
      mascot: {
        assetId: 'starry-sunflower-mascot',
        placement: 'both',
        opacity: 0.42,
        scale: 'lg',
      },
      chrome: {
        radiusStyle: 'balanced',
        surfaceOpacity: 0.93,
      },
    },
  },
  {
    id: 'starry-dragon',
    name: '星夜龙语',
    nameEn: 'Starry Dragon Whisper',
    description: '普鲁士蓝星夜为幕，中国龙盘于祥云之间，锌金点睛，后印象派厚涂笔触壁纸与玉青龙立绘。',
    descriptionEn: 'Prussian-blue starry night with a Chinese dragon coiled through auspicious clouds, zinc-gold accents, impasto wallpaper & a jade dragon mascot',
    baseGround: 'dark',
    windowBackground: '#071829',
    tokens: {
      '--cc-bg': '#071829',
      '--cc-paper': '#0A1D33',
      '--cc-s0': '#030D1A',
      '--cc-s1': '#0B2137',
      '--cc-s2': '#102A44',
      '--cc-user-msg': '#0E2440',
      '--cc-bd': '#15304A',
      '--cc-bd2': '#1C3B58',
      '--cc-bd-strong': '#506C89',
      '--cc-t1': '#F4EEDD',
      '--cc-t2': '#AABCCD',
      '--cc-t3': '#778CA1',
      '--cc-ac': '#EFC04E',
      '--v6c-send-fill': '#E5B24C',
      '--v6c-send-fg': '#0B1E36',
      '--cc-code': '#0A1D33',
      '--color-code-keyword': '#EDBE55',
      '--color-code-string': '#86C6A8',
      '--color-code-comment': '#6C86A2',
      '--color-code-function': '#82B7DE',
      '--color-code-number': '#E28A5F',
      '--color-code-type': '#C7A3D6',
    },
    terminalTokens: {
      '--color-terminal-bg': '#0A1D33',
      '--color-terminal-fg': '#F4EEDD',
      '--color-terminal-cursor': '#EFC04E',
    },
    swatch: {
      sidebar: '#030D1A',
      background: '#071829',
      surface: '#0B2137',
      border: '#15304A',
      borderStrong: '#1C3B58',
      text: '#F4EEDD',
      mutedText: '#778CA1',
      accent: '#EFC04E',
    },
    visuals: {
      wallpaper: {
        source: 'starry-dragon-night',
        scope: 'both',
        opacity: 0.18,
        blur: 3,
        position: 'center',
      },
      mascot: {
        assetId: 'starry-dragon-mascot',
        placement: 'both',
        opacity: 0.42,
        scale: 'lg',
      },
      chrome: {
        radiusStyle: 'balanced',
        surfaceOpacity: 0.93,
      },
    },
  },
] as const

export const BUILTIN_THEME_SKIN_IDS = new Set<string>(BUILTIN_THEME_SKINS.map((skin) => skin.id))

export function getBuiltinThemeSkin(id: string): BuiltinThemeSkinPreset | undefined {
  return BUILTIN_THEME_SKINS.find((skin) => skin.id === id)
}
