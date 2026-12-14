import type { ThemeV1 } from '../core'
import { validateTheme } from '../core'

const APPLE_LIGHT_AT_TOP = [74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74, 74]
const APPLE_LIGHT_SCROLLED = [86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86]
const APPLE_DARK_AT_TOP = [76, 76, 76, 76, 76, 76, 76, 76, 76, 76, 76, 76, 76, 76, 76, 76]
const APPLE_DARK_SCROLLED = [88, 88, 88, 88, 88, 88, 88, 88, 88, 88, 88, 88, 88, 88, 88, 88]

const rawAppleFlatTheme: ThemeV1 = {
  manifest: {
    schemaVersion: 1,
    id: 'builtin.apple-flat',
    name: 'Apple Flat',
    author: 'BewlyCat',
    version: '1.0.0',
    baseStyle: 'flat',
    controls: [
      {
        id: 'blur-intensity',
        type: 'number',
        label: '雾面模糊强度',
        description: '调节扁平雾面材质的背景模糊半径',
        target: 'glass.blurPx',
        min: 0,
        max: 20,
        step: 1,
        unit: 'px',
        defaultValue: 18,
      },
      {
        id: 'surface-opacity',
        type: 'number',
        label: '面板不透明度',
        description: '控制卡片与浮层雾面的透底程度',
        target: 'palette.surface.opacityPct',
        min: 0,
        max: 100,
        step: 1,
        unit: '%',
        defaultValue: 78,
      },
      {
        id: 'top-bar-opacity',
        type: 'number',
        label: '顶栏基础不透明度',
        description: '控制扁平磨砂顶栏在页面顶部时的浓度',
        target: 'topBar.opacityPct',
        min: 0,
        max: 100,
        step: 1,
        unit: '%',
        defaultValue: 74,
      },
      {
        id: 'top-bar-hairline',
        type: 'boolean',
        label: '顶栏底部分割线',
        description: '在磨砂顶栏下沿显示 1px 细腻发丝边框',
        defaultValue: true,
        whenTrueLight: {
          topBar: {
            edge: { color: '#0F172A', opacityPct: 9 },
          },
        },
        whenTrueDark: {
          topBar: {
            edge: { color: '#FFFFFF', opacityPct: 10 },
          },
        },
        whenFalse: {
          topBar: {
            edge: { opacityPct: 0 },
          },
        },
      },
    ],
  },
  light: {
    palette: {
      accent: '#0070E0',
      canvas: '#F4F5F7',
      text: '#15181F',
      secondary: '#4B5565',
      surface: {
        color: '#F9FAFC',
        opacityPct: 78,
      },
      border: {
        color: '#0F172A',
        opacityPct: 9,
      },
    },
    glass: {
      blurPx: 18,
      saturationPct: 180,
    },
    radii: {
      cardPx: 12,
      controlPx: 8,
      segmentPx: 12,
      selectionPx: 8,
    },
    shadow: 'soft',
    topBar: {
      tint: '#FCFCFD',
      foreground: '#2D323B',
      blurPx: 18,
      edge: {
        color: '#0F172A',
        opacityPct: 9,
      },
      atTopPct: APPLE_LIGHT_AT_TOP,
      scrolledPct: APPLE_LIGHT_SCROLLED,
      scrollDistancePx: 120,
    },
    segment: {
      track: {
        color: '#E2E5EB',
        opacityPct: 76,
      },
      selection: {
        color: '#FFFFFF',
        opacityPct: 92,
      },
      text: '#4B5565',
      selectedText: '#15181F',
    },
    dock: {
      track: {
        color: '#F9FAFB',
        opacityPct: 76,
      },
      selection: {
        color: '#0070E0',
        opacityPct: 100,
      },
    },
    wallpaperOverlay: {
      blurPx: 0,
      angleDeg: 180,
      stops: [
        {
          atPct: 0,
          color: '#F4F6FA',
          opacityPct: 22,
        },
      ],
    },
    bilibili: {
      videoPanelOpacityPct: 58,
      videoControlOpacityPct: 64,
    },
  },
  dark: {
    palette: {
      accent: '#4DA3FF',
      canvas: '#1C1E22',
      text: '#F1F2F4',
      secondary: '#C4C9D4',
      surface: {
        color: '#2D3036',
        opacityPct: 78,
      },
      border: {
        color: '#FFFFFF',
        opacityPct: 10,
      },
    },
    glass: {
      blurPx: 18,
      saturationPct: 155,
    },
    radii: {
      cardPx: 12,
      controlPx: 8,
      segmentPx: 12,
      selectionPx: 8,
    },
    shadow: 'soft',
    topBar: {
      tint: '#2A2D33',
      foreground: '#D7DBE2',
      blurPx: 18,
      edge: {
        color: '#FFFFFF',
        opacityPct: 10,
      },
      atTopPct: APPLE_DARK_AT_TOP,
      scrolledPct: APPLE_DARK_SCROLLED,
      scrollDistancePx: 120,
    },
    segment: {
      track: {
        color: '#32353B',
        opacityPct: 74,
      },
      selection: {
        color: '#FFFFFF',
        opacityPct: 16,
      },
      text: '#C4C9D4',
      selectedText: '#F1F2F4',
    },
    dock: {
      track: {
        color: '#2D3036',
        opacityPct: 78,
      },
      selection: {
        color: '#FFFFFF',
        opacityPct: 100,
      },
    },
    wallpaperOverlay: {
      blurPx: 0,
      angleDeg: 180,
      stops: [
        {
          atPct: 0,
          color: '#14171D',
          opacityPct: 36,
        },
      ],
    },
    bilibili: {
      videoPanelOpacityPct: 54,
      videoControlOpacityPct: 60,
    },
  },
}

const validated = validateTheme(rawAppleFlatTheme, { allowBuiltinNamespace: true })
if (!validated.ok) {
  throw new Error(
    `Invalid builtin.apple-flat theme: ${validated.errors.map((e) => `${e.path}: ${e.detail}`).join('; ')}`,
  )
}

export const APPLE_FLAT_THEME: ThemeV1 = validated.value
