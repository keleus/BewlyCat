<script setup lang="ts">
import { useThrottleFn } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import Select from '~/components/Select.vue'
import Slider from '~/components/Slider.vue'
import type {
  ThemeColorControl,
  ThemeControlDefinition,
  ThemeControlValue,
  ThemeControlValues,
  ThemeNumberControl,
  ThemeSelectControl,
  ThemeV1,
} from '~/theme/core'

import SettingsItem from '../components/SettingsItem.vue'
import SettingsSwitch from '../components/SettingsSwitch.vue'

const props = defineProps<{
  theme: ThemeV1
  values: ThemeControlValues
  disabled?: boolean
}>()

const emit = defineEmits<{
  update: [controlId: string, value: ThemeControlValue]
  reset: []
}>()

const { t, te } = useI18n()

const controls = computed(() => props.theme.manifest.controls ?? [])

const hasCustomValues = computed(() =>
  controls.value.some((control) => {
    const val = props.values[control.id]
    return val !== undefined && val !== control.defaultValue
  }),
)

function toI18nSegment(raw: string): string {
  return raw.replace(/[.-]/g, '_')
}

function getControlLabel(control: ThemeControlDefinition): string {
  const key = `settings.theme_pack.builtin_controls.${toI18nSegment(props.theme.manifest.id)}.${toI18nSegment(control.id)}.label`
  return te(key) ? t(key) : control.label
}

function getControlDesc(control: ThemeControlDefinition): string | undefined {
  const key = `settings.theme_pack.builtin_controls.${toI18nSegment(props.theme.manifest.id)}.${toI18nSegment(control.id)}.desc`
  if (te(key)) return t(key)
  return control.description
}

function getSelectOptionLabel(
  control: ThemeSelectControl,
  value: string,
  fallback: string,
): string {
  const key = `settings.theme_pack.builtin_controls.${toI18nSegment(props.theme.manifest.id)}.${toI18nSegment(control.id)}.options.${toI18nSegment(value)}`
  return te(key) ? t(key) : fallback
}

function getScopeBadge(control: ThemeControlDefinition): string | undefined {
  if (control.scope === 'dark') return t('settings.theme_opt.dark')
  if (control.scope === 'light') return t('settings.theme_opt.light')
  return undefined
}

function getNumberValue(control: ThemeNumberControl): number {
  const current = props.values[control.id]
  return typeof current === 'number' ? current : control.defaultValue
}

function getBooleanValue(control: ThemeControlDefinition): boolean {
  const current = props.values[control.id]
  return typeof current === 'boolean' ? current : Boolean(control.defaultValue)
}

function getSelectValue(control: ThemeSelectControl): string {
  const current = props.values[control.id]
  return typeof current === 'string' ? current : control.defaultValue
}

function getColorValue(control: ThemeColorControl): string {
  const current = props.values[control.id]
  return typeof current === 'string' ? current : control.defaultValue
}

function isCustomColor(control: ThemeColorControl): boolean {
  const current = getColorValue(control).toUpperCase()
  return !(control.presets ?? []).some((preset) => preset.toUpperCase() === current)
}

const emitColorThrottled = useThrottleFn(
  (controlId: string, color: string) => {
    emit('update', controlId, color.toUpperCase())
  },
  80,
  true,
)

const emitNumberThrottled = useThrottleFn(
  (controlId: string, value: number) => {
    emit('update', controlId, value)
  },
  50,
  true,
)

function formatNumberUnit(unit: ThemeNumberControl['unit']): string {
  if (unit === 'deg') return '°'
  return unit ?? ''
}
</script>

<template>
  <div v-if="controls.length > 0" class="theme-control-panel">
    <div class="theme-control-panel__header">
      <span class="theme-control-panel__title">
        {{ $t('settings.theme_pack.controls_heading') }}
      </span>
      <Button
        v-if="hasCustomValues"
        size="small"
        type="secondary"
        :disabled="disabled"
        @click="emit('reset')"
      >
        <template #left>
          <div i-mingcute:back-line />
        </template>
        {{ $t('settings.theme_pack.btn_reset_controls') }}
      </Button>
    </div>

    <template v-for="control in controls" :key="control.id">
      <!-- 数值滑杆 -->
      <SettingsItem
        v-if="control.type === 'number'"
        :title="getControlLabel(control)"
        :desc="getControlDesc(control)"
        :badge="getScopeBadge(control)"
        right-width="auto"
      >
        <div class="theme-control-panel__slider">
          <Slider
            :model-value="getNumberValue(control)"
            :min="control.min"
            :max="control.max"
            :step="control.step"
            :label="`${getNumberValue(control)}${formatNumberUnit(control.unit)}`"
            @update:model-value="(val) => emitNumberThrottled(control.id, Number(val))"
          />
        </div>
      </SettingsItem>

      <!-- 开关 -->
      <SettingsSwitch
        v-else-if="control.type === 'boolean'"
        :title="getControlLabel(control)"
        :desc="getControlDesc(control)"
        :badge="getScopeBadge(control)"
        :model-value="getBooleanValue(control)"
        @update:model-value="(val) => emit('update', control.id, val)"
      />

      <!-- 选项（<= 3 项使用分段按钮，更多项使用下拉菜单） -->
      <SettingsItem
        v-else-if="control.type === 'select'"
        :title="getControlLabel(control)"
        :desc="getControlDesc(control)"
        :badge="getScopeBadge(control)"
        right-width="auto"
      >
        <div
          v-if="control.options.length <= 3"
          class="bew-segment-control bew-segment-control--surface bew-segment-control--static"
          role="radiogroup"
          :aria-label="getControlLabel(control)"
        >
          <button
            v-for="option in control.options"
            :key="option.value"
            type="button"
            class="bew-segment-control__item"
            data-segment-item
            :data-active="getSelectValue(control) === option.value"
            role="radio"
            :aria-checked="getSelectValue(control) === option.value"
            :disabled="disabled"
            @click="emit('update', control.id, option.value)"
          >
            <span>{{ getSelectOptionLabel(control, option.value, option.label) }}</span>
          </button>
        </div>
        <Select
          v-else
          :model-value="getSelectValue(control)"
          :aria-label="getControlLabel(control)"
          :options="
            control.options.map((opt) => ({
              value: opt.value,
              label: getSelectOptionLabel(control, opt.value, opt.label),
            }))
          "
          :disabled="disabled"
          w="180px"
          @update:model-value="(val) => emit('update', control.id, String(val))"
        />
      </SettingsItem>

      <!-- 颜色取色器 -->
      <SettingsItem
        v-else-if="control.type === 'color'"
        :title="getControlLabel(control)"
        :desc="getControlDesc(control)"
        :badge="getScopeBadge(control)"
        right-width="auto"
      >
        <div class="theme-control-panel__colors">
          <button
            v-for="preset in control.presets ?? []"
            :key="preset"
            type="button"
            class="theme-control-panel__swatch"
            :class="{
              'theme-control-panel__swatch--active':
                preset.toUpperCase() === getColorValue(control).toUpperCase(),
            }"
            :style="{ background: preset }"
            :aria-label="preset"
            :disabled="disabled"
            @click="emit('update', control.id, preset.toUpperCase())"
          />
          <div
            class="theme-control-panel__swatch theme-control-panel__swatch--picker"
            :class="{ 'theme-control-panel__swatch--active': isCustomColor(control) }"
            :style="{
              borderColor: isCustomColor(control) ? 'white' : getColorValue(control),
            }"
          >
            <span
              class="i-mingcute:color-picker-line theme-control-panel__picker-icon"
              aria-hidden="true"
            />
            <input
              :value="getColorValue(control)"
              type="color"
              :aria-label="getControlLabel(control)"
              :disabled="disabled"
              @change="
                (e) =>
                  emit('update', control.id, (e.target as HTMLInputElement).value.toUpperCase())
              "
              @input="(e) => emitColorThrottled(control.id, (e.target as HTMLInputElement).value)"
            />
          </div>
        </div>
      </SettingsItem>
    </template>
  </div>
</template>

<style scoped lang="scss">
.theme-control-panel {
  display: flex;
  flex-direction: column;
  margin-top: var(--bew-space-2);
  padding-top: var(--bew-space-2);
  border-top: 1px dashed var(--bew-border-color);
}

.theme-control-panel__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  padding: var(--bew-space-1) 0 var(--bew-space-2);
}

.theme-control-panel__title {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
}

.theme-control-panel__slider {
  width: 220px;
}

.theme-control-panel__colors {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--bew-space-2);
  max-width: 260px;
}

.theme-control-panel__swatch {
  position: relative;
  width: 20px;
  height: 20px;
  padding: 0;
  border-radius: 8px;
  border: 2px solid transparent;
  cursor: pointer;
  transition:
    transform var(--bew-duration-normal) var(--bew-ease-standard),
    border-color var(--bew-duration-normal) var(--bew-ease-standard),
    box-shadow var(--bew-duration-normal) var(--bew-ease-standard);

  &:hover {
    filter: brightness(1.12);
    outline: 1px solid var(--bew-border-color);
    outline-offset: 2px;
  }

  &--active {
    transform: scale(1.25);
    border-color: white;
    box-shadow:
      0 0 0 1px var(--bew-border-color),
      var(--bew-shadow-1);
  }

  &--picker {
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;

    input {
      width: 30px;
      height: 30px;
      padding: 0;
      margin: 0;
      border: 0;
      cursor: pointer;
      flex: none;
    }
  }
}

.theme-control-panel__picker-icon {
  position: absolute;
  width: 12px;
  height: 12px;
  color: white;
  pointer-events: none;
}
</style>
