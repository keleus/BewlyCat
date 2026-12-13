<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import type { ContextMenuOption } from '~/components/ContextMenu.vue'
import ContextMenu from '~/components/ContextMenu.vue'
import type { SettingsNavigationTarget } from '~/composables/useAppProvider'
import { useBewlyApp } from '~/composables/useAppProvider'
import { useLayoutEditMode } from '~/composables/useLayoutEditMode'
import { settings } from '~/logic'

/** 快捷菜单项直接读写原设置字段，checked 由调用方从同一字段计算。 */
export interface QuickSettingsMenuItem extends Omit<ContextMenuOption, 'value'> {
  key: string
  select: () => void
}

const props = defineProps<{
  items: QuickSettingsMenuItem[]
  /** 「更多设置」定位到的完整设置项 */
  settingsTarget?: SettingsNavigationTarget
}>()

const emit = defineEmits<{
  open: []
  close: []
}>()

const { t } = useI18n()
const toast = useToast()
const { openSettings } = useBewlyApp()
const { isLayoutEditing } = useLayoutEditMode()

const visible = ref(false)
const openedByKeyboard = ref(false)
const cursorPosition = ref({ x: 0, y: 0 })

const MORE_SETTINGS_KEY = '__quick-settings-more'
const DISABLE_MENU_KEY = '__quick-settings-disable'

// 输入框、弹出面板与嵌套菜单保留浏览器原生右键菜单（复制、粘贴等）。
const IGNORED_TARGET_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [data-quick-settings-ignore]'

const options = computed<ContextMenuOption[]>(() => [
  ...props.items.map(({ key, select: _select, ...option }) => ({ ...option, value: key })),
  ...(props.settingsTarget
    ? [
        {
          value: MORE_SETTINGS_KEY,
          label: t('quick_settings.more_settings'),
          icon: 'i-tabler-settings',
          divider: true,
          restoreFocus: false,
        },
      ]
    : []),
  {
    value: DISABLE_MENU_KEY,
    label: t('quick_settings.disable_menu'),
    icon: 'i-tabler-eye-off',
    divider: !props.settingsTarget,
    restoreFocus: false,
  },
])

function open(event: MouseEvent) {
  if (!settings.value.enableQuickSettingsMenu || isLayoutEditing.value) return

  const ignored = event.composedPath().some((target) => {
    return target instanceof Element && target.matches(IGNORED_TARGET_SELECTOR)
  })
  if (ignored) return

  event.preventDefault()
  event.stopPropagation()
  openedByKeyboard.value = event.button === 0
  cursorPosition.value = { x: event.clientX, y: event.clientY }
  if (!visible.value) {
    visible.value = true
    emit('open')
  }
}

function close() {
  if (!visible.value) return
  visible.value = false
  emit('close')
}

watch([() => settings.value.enableQuickSettingsMenu, isLayoutEditing], ([enabled, editing]) => {
  if (!enabled || editing) close()
})

function handleSelect(value: string | number) {
  if (value === MORE_SETTINGS_KEY) {
    close()
    if (props.settingsTarget) openSettings(props.settingsTarget)
    return
  }

  if (value === DISABLE_MENU_KEY) {
    close()
    settings.value.enableQuickSettingsMenu = false
    toast.info(t('quick_settings.disabled_toast'))
    return
  }

  props.items.find((item) => item.key === value)?.select()
}

defineExpose({ open, close })
</script>

<template>
  <ContextMenu
    v-if="visible"
    :options="options"
    :menu-styles="{}"
    :cursor-position="cursorPosition"
    :restore-focus="openedByKeyboard"
    @select="handleSelect"
    @close="close"
  />
</template>
