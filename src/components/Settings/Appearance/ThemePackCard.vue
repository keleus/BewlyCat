<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import { useDark } from '~/composables/useDark'
import { BUILTIN_APPLE_FLAT_THEME_ID, BUILTIN_CLASSIC_THEME_ID } from '~/theme/builtin'
import type { ThemeV1 } from '~/theme/core'
import {
  buildTopBarBackgroundCss,
  hexToCssRgba,
  resolveTheme,
  themeHasBilibiliCss,
  themeHasBilibiliStyles,
} from '~/theme/core'
import type { ThemeRecordOverrides } from '~/theme/protocol'

const props = defineProps<{
  recordId: string
  theme: ThemeV1
  overrides?: ThemeRecordOverrides
  builtin: boolean
  active: boolean
  previewing: boolean
  busy?: boolean
}>()

const emit = defineEmits<{
  preview: [recordId: string]
  apply: [recordId: string]
  export: [recordId: string]
  remove: [recordId: string]
}>()

const { t } = useI18n()
const { isDark } = useDark()

const displayName = computed(() => {
  if (props.theme.manifest.id === BUILTIN_CLASSIC_THEME_ID) {
    return t('settings.theme_pack.builtin_classic_name')
  }
  if (props.theme.manifest.id === BUILTIN_APPLE_FLAT_THEME_ID) {
    return t('settings.theme_pack.builtin_apple_flat_name')
  }
  return props.theme.manifest.name
})

const resolvedPreview = computed(() =>
  resolveTheme(props.theme, {
    isDark: isDark.value,
    wallpaperReady: false,
    useThemeWallpaperOverlay: props.overrides?.useThemeWallpaperOverlay ?? true,
    accentOverride: props.overrides?.accentOverride,
    controlValues: props.overrides?.controlValues,
    reduceTransparency: false,
    disableShadow: false,
    reduceMotion: true,
  }),
)

const activeVariant = computed(() => (isDark.value ? props.theme.dark : props.theme.light))

const miniTopBarBg = computed(() => buildTopBarBackgroundCss(resolvedPreview.value.topBar, 0))
const miniTopBarEdge = computed(() =>
  resolvedPreview.value.topBar.edgeVisible
    ? `1px solid ${resolvedPreview.value.topBar.edgeCss}`
    : 'none',
)
const miniSurfaceBg = computed(() =>
  hexToCssRgba(
    activeVariant.value.palette.surface.color,
    activeVariant.value.palette.surface.opacityPct,
  ),
)
const miniBorderColor = computed(() =>
  hexToCssRgba(
    activeVariant.value.palette.border.color,
    activeVariant.value.palette.border.opacityPct,
  ),
)
const miniCardRadius = computed(
  () => `${Math.min(10, Math.round(activeVariant.value.radii.cardPx * 0.65))}px`,
)
const miniSegRadius = computed(() => `${Math.min(999, activeVariant.value.radii.segmentPx)}px`)
const miniSelRadius = computed(() => `${Math.min(999, activeVariant.value.radii.selectionPx)}px`)

const swatches = computed(() => [
  props.theme.light.palette.canvas,
  props.theme.light.palette.accent,
  props.theme.dark.palette.canvas,
  props.theme.dark.palette.accent,
])

const hasBilibiliCss = computed(() => themeHasBilibiliCss(props.theme))
const hasBilibiliStyles = computed(() => themeHasBilibiliStyles(props.theme))
</script>

<template>
  <article
    class="theme-pack-card"
    :class="{
      'theme-pack-card--active': active,
      'theme-pack-card--previewing': previewing,
    }"
    tabindex="0"
    role="button"
    :aria-pressed="active || previewing"
    :aria-label="displayName"
    @click="emit('preview', recordId)"
    @keydown.enter.prevent="emit('preview', recordId)"
    @keydown.space.prevent="emit('preview', recordId)"
  >
    <!-- 由主题参数实时绘制的微型顶栏、标签、卡片与 Dock 预览 -->
    <div
      class="theme-pack-card__stage"
      :style="{
        background: resolvedPreview.cssVariables['--bew-bg'],
        borderColor: miniBorderColor,
      }"
      aria-hidden="true"
    >
      <div
        class="theme-pack-card__topbar"
        :style="{
          background: miniTopBarBg,
          borderBottom: miniTopBarEdge,
          color: resolvedPreview.topBar.foreground,
        }"
      >
        <span
          class="theme-pack-card__logo-dot"
          :style="{ background: resolvedPreview.accentColor }"
        />
        <span
          class="theme-pack-card__search-pill"
          :style="{
            background: miniSurfaceBg,
            borderColor: miniBorderColor,
          }"
        />
        <span class="theme-pack-card__topbar-dots">
          <i :style="{ background: resolvedPreview.topBar.foreground }" />
          <i :style="{ background: resolvedPreview.topBar.foreground }" />
        </span>
      </div>

      <div class="theme-pack-card__body">
        <div
          class="theme-pack-card__dock"
          :style="{
            background: resolvedPreview.cssVariables['--bew-dock-track-bg'],
            borderColor: miniBorderColor,
          }"
        >
          <span
            class="theme-pack-card__dock-dot theme-pack-card__dock-dot--active"
            :style="{ background: resolvedPreview.cssVariables['--bew-dock-active-bg'] }"
          />
          <span
            class="theme-pack-card__dock-dot"
            :style="{ background: activeVariant.palette.secondary }"
          />
          <span
            class="theme-pack-card__dock-dot"
            :style="{ background: activeVariant.palette.secondary }"
          />
        </div>

        <div class="theme-pack-card__main">
          <div
            class="theme-pack-card__segment"
            :style="{
              background: resolvedPreview.cssVariables['--bew-segment-surface-background'],
              borderRadius: miniSegRadius,
            }"
          >
            <span
              class="theme-pack-card__segment-pill"
              :style="{
                background: resolvedPreview.cssVariables['--bew-segment-item-active-bg'],
                color: resolvedPreview.cssVariables['--bew-segment-item-active-color'],
                borderRadius: miniSelRadius,
              }"
            >
              Aa
            </span>
            <span
              class="theme-pack-card__segment-idle"
              :style="{ color: activeVariant.segment.text }"
            >
              Bb
            </span>
          </div>

          <div class="theme-pack-card__cards">
            <div
              v-for="idx in 2"
              :key="idx"
              class="theme-pack-card__mini-card"
              :style="{
                background: miniSurfaceBg,
                borderColor: miniBorderColor,
                borderRadius: miniCardRadius,
              }"
            >
              <span
                class="theme-pack-card__line theme-pack-card__line--title"
                :style="{ background: activeVariant.palette.text }"
              />
              <span
                class="theme-pack-card__line theme-pack-card__line--meta"
                :style="{ background: activeVariant.palette.secondary }"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="theme-pack-card__meta">
      <div class="theme-pack-card__title-row">
        <strong class="theme-pack-card__name">{{ displayName }}</strong>
        <span v-if="active" class="theme-pack-card__badge theme-pack-card__badge--active">
          {{ $t('settings.theme_pack.badge_active') }}
        </span>
        <span v-else-if="previewing" class="theme-pack-card__badge theme-pack-card__badge--preview">
          {{ $t('settings.theme_pack.badge_previewing') }}
        </span>
        <span v-else-if="builtin" class="theme-pack-card__badge">
          {{ $t('settings.theme_pack.badge_builtin') }}
        </span>
      </div>

      <div class="theme-pack-card__sub-row">
        <span class="theme-pack-card__author">
          {{ theme.manifest.author }} · v{{ theme.manifest.version }}
        </span>
        <span class="theme-pack-card__swatches" :title="$t('settings.theme_pack.swatches_title')">
          <i
            v-for="(color, index) in swatches"
            :key="`${color}-${index}`"
            class="theme-pack-card__swatch"
            :style="{ background: color }"
          />
        </span>
      </div>

      <div class="theme-pack-card__tags">
        <span class="theme-pack-card__tag">
          {{
            theme.manifest.baseStyle === 'flat'
              ? $t('settings.theme_pack.base_style_flat')
              : $t('settings.theme_pack.base_style_classic')
          }}
        </span>
        <span v-if="theme.manifest.controls?.length" class="theme-pack-card__tag">
          {{ $t('settings.theme_pack.controls_count', { count: theme.manifest.controls.length }) }}
        </span>
        <span v-if="hasBilibiliStyles" class="theme-pack-card__tag">
          {{
            hasBilibiliCss
              ? $t('settings.theme_pack.badge_has_bilibili_css')
              : $t('settings.theme_pack.badge_has_bilibili_styles')
          }}
        </span>
      </div>
    </div>

    <div class="theme-pack-card__actions" @click.stop>
      <Button
        v-if="!active"
        size="small"
        type="primary"
        :disabled="busy"
        @click="emit('apply', recordId)"
      >
        {{ $t('settings.theme_pack.btn_apply') }}
      </Button>
      <Button
        size="small"
        type="secondary"
        :disabled="busy"
        :title="$t('settings.theme_pack.btn_export_copy')"
        @click="emit('export', recordId)"
      >
        {{ $t('settings.theme_pack.btn_export_copy') }}
      </Button>
      <Button
        v-if="!builtin"
        size="small"
        type="secondary"
        :disabled="busy || active"
        :title="
          active
            ? $t('settings.theme_pack.remove_active_disabled')
            : $t('settings.theme_pack.btn_remove')
        "
        @click="emit('remove', recordId)"
      >
        {{ $t('settings.theme_pack.btn_remove') }}
      </Button>
    </div>
  </article>
</template>

<style scoped lang="scss">
.theme-pack-card {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-3);
  padding: var(--bew-space-3);
  border-radius: var(--bew-card-radius);
  background: var(--bew-content);
  border: 1px solid var(--bew-border-color);
  cursor: pointer;
  transition:
    border-color var(--bew-duration-normal) var(--bew-ease-standard),
    box-shadow var(--bew-duration-normal) var(--bew-ease-standard),
    transform var(--bew-duration-normal) var(--bew-ease-standard);

  &:hover {
    border-color: var(--bew-theme-color-40);
  }

  &:focus-visible {
    outline: 2px solid var(--bew-theme-color);
    outline-offset: 2px;
  }

  &--active {
    border-color: var(--bew-theme-color);
    box-shadow: 0 0 0 1px var(--bew-theme-color-40);
  }

  &--previewing {
    border-color: var(--bew-theme-color);
    border-style: dashed;
    box-shadow: 0 0 0 2px var(--bew-theme-color-20);
  }
}

.theme-pack-card__stage {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 108px;
  overflow: hidden;
  border-radius: var(--bew-interactive-radius);
  border: 1px solid var(--bew-border-color);
}

.theme-pack-card__topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 22px;
  padding: 0 8px;
  flex: none;
}

.theme-pack-card__logo-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  flex: none;
}

.theme-pack-card__search-pill {
  flex: 1 1 auto;
  max-width: 88px;
  height: 10px;
  border-radius: 999px;
  border: 1px solid transparent;
}

.theme-pack-card__topbar-dots {
  display: inline-flex;
  gap: 4px;

  i {
    display: block;
    width: 6px;
    height: 6px;
    border-radius: 999px;
    opacity: 0.72;
  }
}

.theme-pack-card__body {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 1 1 auto;
  padding: 8px;
  min-height: 0;
}

.theme-pack-card__dock {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
  padding: 5px 4px;
  border-radius: 999px;
  border: 1px solid transparent;
  flex: none;
}

.theme-pack-card__dock-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  opacity: 0.55;

  &--active {
    opacity: 1;
  }
}

.theme-pack-card__main {
  display: flex;
  flex-direction: column;
  gap: 7px;
  flex: 1 1 auto;
  min-width: 0;
}

.theme-pack-card__segment {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  width: fit-content;
  padding: 2px;
  font-size: 9px;
  line-height: 1;
  font-weight: 600;
}

.theme-pack-card__segment-pill,
.theme-pack-card__segment-idle {
  padding: 3px 6px;
}

.theme-pack-card__cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.theme-pack-card__mini-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px;
  border: 1px solid transparent;
}

.theme-pack-card__line {
  display: block;
  height: 4px;
  border-radius: 999px;

  &--title {
    width: 72%;
    opacity: 0.78;
  }

  &--meta {
    width: 48%;
    opacity: 0.55;
  }
}

.theme-pack-card__meta {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
  min-width: 0;
}

.theme-pack-card__title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  min-width: 0;
}

.theme-pack-card__name {
  min-width: 0;
  overflow: hidden;
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-semibold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.theme-pack-card__badge {
  flex: none;
  padding: 2px 7px;
  border-radius: var(--bew-badge-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);

  &--active {
    background: var(--bew-theme-color-20);
    color: var(--bew-theme-color);
    font-weight: var(--bew-font-weight-semibold);
  }

  &--preview {
    background: var(--bew-warning-color-20);
    color: var(--bew-warning-text-color);
    font-weight: var(--bew-font-weight-semibold);
  }
}

.theme-pack-card__sub-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  min-width: 0;
}

.theme-pack-card__author {
  min-width: 0;
  overflow: hidden;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.theme-pack-card__swatches {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}

.theme-pack-card__swatch {
  display: block;
  width: 11px;
  height: 11px;
  border-radius: 999px;
  border: 1px solid var(--bew-border-color);
}

.theme-pack-card__tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-1);
}

.theme-pack-card__tag {
  padding: 1px 6px;
  border-radius: var(--bew-radius-sm);
  background: var(--bew-fill-1);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.theme-pack-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
  margin-top: auto;
  padding-top: var(--bew-space-1);
}
</style>
