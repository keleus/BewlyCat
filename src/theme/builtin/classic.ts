import type { ThemeV1 } from '../core'
import { validateTheme } from '../core'

const SOFT_FOG_AT_TOP = [82, 81, 79, 75, 69, 62, 54, 45, 37, 28, 20, 13, 7, 3, 1, 0]
const SOFT_FOG_SCROLLED = [96, 95, 93, 90, 86, 80, 73, 64, 54, 43, 32, 22, 13, 6, 2, 0]
const DARK_SHADOW_AT_TOP = [60, 59, 57, 54, 50, 45, 39, 33, 27, 20, 14, 9, 5, 2, 1, 0]
const DARK_SHADOW_SCROLLED = [76, 75, 73, 70, 66, 61, 55, 48, 40, 32, 24, 16, 10, 5, 1, 0]
const FROSTED_BAR_AT_TOP = [72, 72, 72, 72, 72, 72, 72, 72, 72, 72, 72, 72, 72, 72, 72, 72]
const FROSTED_BAR_SCROLLED = [86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86, 86]

const rawClassicTheme: ThemeV1 = {
  manifest: {
    schemaVersion: 1,
    id: 'builtin.classic',
    name: '经典',
    author: 'BewlyCat',
    version: '1.0.0',
    baseStyle: 'classic',
    controls: [
      {
        id: 'top-bar-style',
        type: 'select',
        label: '顶栏风格',
        description: '在柔和渐隐雾面、均匀磨砂栏与经典暗色阴影之间切换',
        defaultValue: 'softFog',
        options: [
          {
            value: 'softFog',
            label: '柔和雾面',
            patch: {
              topBar: {
                blurPx: 16,
                edge: { opacityPct: 0 },
                atTopPct: SOFT_FOG_AT_TOP,
                scrolledPct: SOFT_FOG_SCROLLED,
              },
            },
            lightPatch: {
              topBar: { tint: '#F2F2F8', foreground: '#15181F' },
            },
            darkPatch: {
              topBar: { tint: '#1A1D21', foreground: '#F1F2F4' },
            },
          },
          {
            value: 'frostedBar',
            label: '均匀磨砂',
            patch: {
              topBar: {
                blurPx: 18,
                atTopPct: FROSTED_BAR_AT_TOP,
                scrolledPct: FROSTED_BAR_SCROLLED,
              },
            },
            lightPatch: {
              topBar: {
                tint: '#FFFFFF',
                foreground: '#15181F',
                edge: { color: '#838391', opacityPct: 14 },
              },
            },
            darkPatch: {
              topBar: {
                tint: '#2A2D32',
                foreground: '#F1F2F4',
                edge: { color: '#FFFFFF', opacityPct: 10 },
              },
            },
          },
          {
            value: 'darkShadow',
            label: '暗色阴影',
            patch: {
              topBar: {
                tint: '#000000',
                foreground: '#FFFFFF',
                blurPx: 0,
                edge: { color: '#000000', opacityPct: 0 },
                atTopPct: DARK_SHADOW_AT_TOP,
                scrolledPct: DARK_SHADOW_SCROLLED,
              },
            },
          },
        ],
      },
      {
        id: 'blur-intensity',
        type: 'number',
        label: '毛玻璃模糊强度',
        description: '调节面板与弹层的背景模糊半径',
        target: 'glass.blurPx',
        min: 0,
        max: 20,
        step: 1,
        unit: 'px',
        defaultValue: 20,
      },
      {
        id: 'surface-opacity',
        type: 'number',
        label: '面板不透明度',
        description: '控制卡片与悬浮面板的透底程度',
        target: 'palette.surface.opacityPct',
        min: 48,
        max: 100,
        step: 2,
        unit: '%',
        defaultValue: 68,
      },
      {
        id: 'dark-base-color',
        type: 'color',
        label: '深色模式底色',
        description: '调整深色模式下的页面与面板基准色调',
        scope: 'dark',
        target: 'palette.canvas',
        defaultValue: '#202327',
        syncSurfaces: true,
        presets: [
          '#202327',
          '#151619',
          '#242126',
          '#202523',
          '#262420',
          '#1D2021',
          '#242121',
          '#222325',
        ],
      },
    ],
  },
  light: {
    palette: {
      accent: '#00A1D6',
      canvas: '#F2F2F8',
      text: '#15181F',
      secondary: '#4C5666',
      surface: {
        color: '#FFFFFF',
        opacityPct: 68,
      },
      border: {
        color: '#838391',
        opacityPct: 18,
      },
    },
    glass: {
      blurPx: 20,
      saturationPct: 180,
    },
    radii: {
      cardPx: 12,
      controlPx: 8,
      segmentPx: 16,
      selectionPx: 16,
    },
    shadow: 'normal',
    topBar: {
      tint: '#F2F2F8',
      foreground: '#15181F',
      blurPx: 16,
      edge: {
        color: '#838391',
        opacityPct: 0,
      },
      atTopPct: SOFT_FOG_AT_TOP,
      scrolledPct: SOFT_FOG_SCROLLED,
      scrollDistancePx: 120,
    },
    segment: {
      track: {
        color: '#FFFFFF',
        opacityPct: 68,
      },
      selection: {
        color: '#00A1D6',
        opacityPct: 20,
      },
      text: '#4C5666',
      selectedText: '#00A1D6',
    },
    dock: {
      track: {
        color: '#EFEFF6',
        opacityPct: 68,
      },
      selection: {
        color: '#00A1D6',
        opacityPct: 100,
      },
    },
    wallpaperOverlay: {
      blurPx: 0,
      angleDeg: 180,
      stops: [
        {
          atPct: 0,
          color: '#F2F2F8',
          opacityPct: 24,
        },
      ],
    },
  },
  dark: {
    palette: {
      accent: '#00A1D6',
      canvas: '#202327',
      text: '#F1F2F4',
      secondary: '#C6CBD4',
      surface: {
        color: '#32353B',
        opacityPct: 68,
      },
      border: {
        color: '#838391',
        opacityPct: 16,
      },
    },
    glass: {
      blurPx: 20,
      saturationPct: 180,
    },
    radii: {
      cardPx: 12,
      controlPx: 8,
      segmentPx: 16,
      selectionPx: 16,
    },
    shadow: 'normal',
    topBar: {
      tint: '#1A1D21',
      foreground: '#F1F2F4',
      blurPx: 16,
      edge: {
        color: '#FFFFFF',
        opacityPct: 0,
      },
      atTopPct: SOFT_FOG_AT_TOP,
      scrolledPct: SOFT_FOG_SCROLLED,
      scrollDistancePx: 120,
    },
    segment: {
      track: {
        color: '#34373C',
        opacityPct: 68,
      },
      selection: {
        color: '#00A1D6',
        opacityPct: 22,
      },
      text: '#C6CBD4',
      selectedText: '#00A1D6',
    },
    dock: {
      track: {
        color: '#34373C',
        opacityPct: 68,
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
          color: '#1A1D21',
          opacityPct: 40,
        },
      ],
    },
  },
}

// 启动时经由协议校验器自检，保证内置经典主题始终严格满足 Theme v1 规范。
const validated = validateTheme(rawClassicTheme, { allowBuiltinNamespace: true })
if (!validated.ok) {
  throw new Error(
    `Invalid builtin.classic theme: ${validated.errors.map((e) => `${e.path}: ${e.detail}`).join('; ')}`,
  )
}

export const CLASSIC_THEME: ThemeV1 = validated.value
