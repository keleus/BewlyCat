<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import Button from '~/components/Button.vue' // Assuming Button component exists
import Radio from '~/components/Radio.vue'
import { originalSettings, settings } from '~/logic'
import type { BaseShortcutSetting, ShortcutsSettings } from '~/logic/storage'
import {
  formatShortcutKey,
  getShortcutKeyFromEvent,
  isSameShortcutKey,
  resolveEffectiveShortcutSetting,
} from '~/utils/shortcutKeys'

import SettingsItem from '../components/SettingsItem.vue'
import SettingsItemGroup from '../components/SettingsItemGroup.vue'
import SettingsSectionHeading from '../components/SettingsSectionHeading.vue'
import SettingsSwitch from '../components/SettingsSwitch.vue'
import ShortcutSection from './ShortcutSection.vue'

const { t } = useI18n()
const toast = useToast()

// --- 类型定义 ---
interface OfficialShortcut {
  key: string
  description: string
}

type ConfigurableShortcutId = keyof ShortcutsSettings

interface ConfigurableShortcutDefinition {
  id: ConfigurableShortcutId
  name: string
  description: string
  defaultKey: string
  playerOnly?: boolean
}

interface ShortcutGroup {
  title: string
  playerOnly?: boolean
  shortcuts: ConfigurableShortcutDefinition[]
}

// --- 快捷键数据 ---
const officialShortcuts: OfficialShortcut[] = [
  { key: 'Space', description: t('settings.shortcuts.official.play_pause') },
  { key: '→', description: t('settings.shortcuts.official.forward') },
  { key: '←', description: t('settings.shortcuts.official.backward') },
  { key: '↑', description: t('settings.shortcuts.official.volume_up') },
  { key: '↓', description: t('settings.shortcuts.official.volume_down') },
  { key: 'Esc', description: t('settings.shortcuts.official.exit_fullscreen') },
  { key: 'F', description: t('settings.shortcuts.official.fullscreen') },
  { key: 'D', description: t('settings.shortcuts.official.danmu_toggle') },
  { key: 'M', description: t('settings.shortcuts.official.mute') },
  { key: 'Q', description: t('settings.shortcuts.official.like') },
  { key: 'W', description: t('settings.shortcuts.official.coin') },
  { key: 'E', description: t('settings.shortcuts.official.favorite') },
  { key: '[', description: t('settings.shortcuts.official.prev_video') },
  { key: ']', description: t('settings.shortcuts.official.next_video') },
  { key: 'Shift + 1', description: t('settings.shortcuts.official.speed_1') },
  { key: 'Shift + 2', description: t('settings.shortcuts.official.speed_2') },
  { key: 'Enter', description: t('settings.shortcuts.official.input_danmu') },
]

const configurableShortcutsGroups: ShortcutGroup[] = [
  {
    title: t('settings.shortcuts.group.homepage'),
    shortcuts: [
      {
        id: 'homeRefresh',
        name: t('settings.shortcuts.home_refresh'),
        description: t('settings.shortcuts.home_refresh_desc'),
        defaultKey: 'R',
      },
    ],
  },
  {
    title: t('settings.shortcuts.group.general'),
    playerOnly: true,
    shortcuts: [
      {
        id: 'danmuStatus',
        name: t('settings.shortcuts.danmu_status'),
        description: t('settings.shortcuts.danmu_status_desc'),
        defaultKey: 'Shift+D',
      },
      {
        id: 'webFullscreen',
        name: t('settings.shortcuts.web_fullscreen'),
        description: t('settings.shortcuts.web_fullscreen_desc'),
        defaultKey: 'Shift+W',
      },
      {
        id: 'widescreen',
        name: t('settings.shortcuts.widescreen'),
        description: t('settings.shortcuts.widescreen_desc'),
        defaultKey: 'T',
      },
      {
        id: 'bewlyWidescreen',
        name: t('settings.shortcuts.bewly_widescreen'),
        description: t('settings.shortcuts.bewly_widescreen_desc'),
        defaultKey: 'Shift+T',
      },
      {
        id: 'shortStepBackward',
        name: t('settings.shortcuts.short_step_backward'),
        description: t('settings.shortcuts.short_step_backward_desc'),
        defaultKey: 'J',
      },
      {
        id: 'longStepBackward',
        name: t('settings.shortcuts.long_step_backward'),
        description: t('settings.shortcuts.long_step_backward_desc'),
        defaultKey: 'Shift+J',
      },
      {
        id: 'playPause',
        name: t('settings.shortcuts.play_pause_ext'),
        description: t('settings.shortcuts.play_pause_ext_desc'),
        defaultKey: 'K',
      }, // Renamed to avoid conflict if 'playPause' is used for official
      {
        id: 'shortStepForward',
        name: t('settings.shortcuts.short_step_forward'),
        description: t('settings.shortcuts.short_step_forward_desc'),
        defaultKey: 'L',
      },
      {
        id: 'longStepForward',
        name: t('settings.shortcuts.long_step_forward'),
        description: t('settings.shortcuts.long_step_forward_desc'),
        defaultKey: 'Shift+L',
      },
      {
        id: 'pip',
        name: t('settings.shortcuts.pip'),
        description: t('settings.shortcuts.pip_desc'),
        defaultKey: 'P',
      },
      {
        id: 'turnOffLight',
        name: t('settings.shortcuts.turn_off_light'),
        description: t('settings.shortcuts.turn_off_light_desc'),
        defaultKey: 'I',
      },
      {
        id: 'caption',
        name: t('settings.shortcuts.caption'),
        description: t('settings.shortcuts.caption_desc'),
        defaultKey: 'C',
      },
      {
        id: 'videoScreenshot',
        name: t('settings.shortcuts.video_screenshot'),
        description: t('settings.shortcuts.video_screenshot_desc'),
        defaultKey: 'Shift+S',
      },
      {
        id: 'increasePlaybackRate',
        name: t('settings.shortcuts.increase_playback_rate'),
        description: t('settings.shortcuts.increase_playback_rate_desc'),
        defaultKey: '+',
      },
      {
        id: 'decreasePlaybackRate',
        name: t('settings.shortcuts.decrease_playback_rate'),
        description: t('settings.shortcuts.decrease_playback_rate_desc'),
        defaultKey: '-',
      },
      {
        id: 'resetPlaybackRate',
        name: t('settings.shortcuts.toggle_playback_rate'),
        description: t('settings.shortcuts.toggle_playback_rate_desc'),
        defaultKey: '0',
      },
      {
        id: 'previousFrame',
        name: t('settings.shortcuts.previous_frame'),
        description: t('settings.shortcuts.previous_frame_desc'),
        defaultKey: ',',
      },
      {
        id: 'nextFrame',
        name: t('settings.shortcuts.next_frame'),
        description: t('settings.shortcuts.next_frame_desc'),
        defaultKey: '.',
      },
      {
        id: 'replay',
        name: t('settings.shortcuts.replay'),
        description: t('settings.shortcuts.replay_desc'),
        defaultKey: 'Shift+Backspace',
      },
    ],
  },
  {
    title: t('settings.shortcuts.group.video_page'),
    shortcuts: [
      {
        id: 'toggleFollow',
        name: t('settings.shortcuts.toggle_follow'),
        description: t('settings.shortcuts.toggle_follow_desc'),
        defaultKey: 'Shift+F',
        playerOnly: true,
      },
      {
        id: 'quickFavorite',
        name: t('settings.shortcuts.quick_favorite'),
        description: t('settings.shortcuts.quick_favorite_desc'),
        defaultKey: 'Shift+E',
        playerOnly: false,
      },
    ],
  },
  {
    title: t('settings.shortcuts.group.fullscreen_mode'),
    playerOnly: true,
    shortcuts: [
      {
        id: 'increaseVideoSize',
        name: t('settings.shortcuts.increase_video_size'),
        description: t('settings.shortcuts.increase_video_size_desc'),
        defaultKey: '',
      },
      {
        id: 'decreaseVideoSize',
        name: t('settings.shortcuts.decrease_video_size'),
        description: t('settings.shortcuts.decrease_video_size_desc'),
        defaultKey: '',
      },
      {
        id: 'resetVideoSize',
        name: t('settings.shortcuts.reset_video_size'),
        description: t('settings.shortcuts.reset_video_size_desc'),
        defaultKey: '',
      },
      {
        id: 'videoTitle',
        name: t('settings.shortcuts.video_title'),
        description: t('settings.shortcuts.video_title_desc'),
        defaultKey: 'B',
      },
      {
        id: 'videoTime',
        name: t('settings.shortcuts.video_time'),
        description: t('settings.shortcuts.video_time_desc'),
        defaultKey: 'G',
      },
      {
        id: 'clockTime',
        name: t('settings.shortcuts.clock_time'),
        description: t('settings.shortcuts.clock_time_desc'),
        defaultKey: 'H',
      },
    ],
  },
]

const visibleConfigurableShortcutsGroups = computed(() =>
  configurableShortcutsGroups
    .map((group) => ({
      ...group,
      shortcuts: group.shortcuts.filter(
        (shortcut) =>
          !(shortcut.playerOnly ?? group.playerOnly) || settings.value.enablePlayerEnhancements,
      ),
    }))
    .filter((group) => group.shortcuts.length > 0),
)

// --- Reactive State ---
const editingShortcutId = ref<ConfigurableShortcutId | null>(null)
const currentKeyCombo = ref('')

const vFocusShortcutEditor = {
  mounted(element: HTMLElement) {
    element.focus({ preventScroll: true })
  },
}

// --- Helper Functions ---
function getShortcutSetting(id: ConfigurableShortcutId): BaseShortcutSetting | undefined {
  return resolveEffectiveShortcutSetting(String(id), settings.value.shortcuts)
}

function getDefaultShortcutSetting(id: ConfigurableShortcutId): BaseShortcutSetting | undefined {
  return originalSettings.shortcuts?.[id]
}

// --- Conflict Detection ---
// Only extension shortcuts block each other. Official Bilibili shortcuts are
// intentionally allowed so extension actions can override them at runtime.
function checkShortcutConflict(
  key: string,
  currentId: ConfigurableShortcutId,
): { hasConflict: boolean; conflictInfo: { id: string; name: string } | null } {
  if (!settings.value.shortcuts) return { hasConflict: false, conflictInfo: null }

  for (const group of configurableShortcutsGroups) {
    for (const shortcut of group.shortcuts) {
      if (shortcut.id === currentId) continue

      const shortcutSetting = getShortcutSetting(shortcut.id)
      if (shortcutSetting && typeof shortcutSetting === 'object' && shortcutSetting.key) {
        if (isSameShortcutKey(shortcutSetting.key, key)) {
          return {
            hasConflict: true,
            conflictInfo: {
              id: String(shortcut.id), // Convert to string to fix type issue
              name: shortcut.name,
            },
          }
        }
      }
    }
  }

  return { hasConflict: false, conflictInfo: null }
}

// --- Edit Functions ---
function startEditShortcut(id: ConfigurableShortcutId) {
  editingShortcutId.value = id
  currentKeyCombo.value = '' // 重置当前按键组合
}

function saveShortcutKey(id: ConfigurableShortcutId, newKey: string) {
  // 确保settings.value.shortcuts存在
  if (!settings.value.shortcuts) {
    settings.value.shortcuts = {}
  }

  // 如果快捷键设置不存在，创建一个新的
  if (!settings.value.shortcuts[id]) {
    settings.value.shortcuts[id] = { key: newKey, enabled: true }
  } else {
    // 更新现有设置
    ;(settings.value.shortcuts[id] as BaseShortcutSetting).key = newKey
  }

  // Exit editing mode
  editingShortcutId.value = null
  currentKeyCombo.value = '' // 重置当前按键组合
}

function cancelEdit() {
  editingShortcutId.value = null
  currentKeyCombo.value = '' // 重置当前按键组合
}

function handleKeyDown(event: KeyboardEvent, id: ConfigurableShortcutId) {
  if (editingShortcutId.value !== id) return

  event.preventDefault()
  event.stopPropagation()

  // 单独的修饰键返回 null，保留已录到的组合
  const keyCombo = getShortcutKeyFromEvent(event)
  if (keyCombo) currentKeyCombo.value = keyCombo
}

function handleKeyUp(event: KeyboardEvent, id: ConfigurableShortcutId) {
  if (editingShortcutId.value !== id) return

  // 如果按下的是 Escape 键，取消编辑
  if (event.key === 'Escape') {
    cancelEdit()
    return
  }

  // 如果按下的是 Backspace 键，且没有其他按键，取消编辑
  if (
    event.key === 'Backspace' &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey
  ) {
    cancelEdit()
    return
  }

  // 如果所有按键都已释放，保存快捷键
  if (
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey &&
    !event.metaKey &&
    currentKeyCombo.value
  ) {
    const keyCombo = currentKeyCombo.value
    const conflictResult = checkShortcutConflict(keyCombo, id)

    if (conflictResult.hasConflict && conflictResult.conflictInfo) {
      toast.warning(t('settings.shortcuts.conflict', { name: conflictResult.conflictInfo.name }))
      cancelEdit()
    } else {
      saveShortcutKey(id, keyCombo)
    }
  }
}

// --- Reset and Toggle Functions ---
function resetToDefault(shortcutDef: ConfigurableShortcutDefinition) {
  const defaultSetting = getDefaultShortcutSetting(shortcutDef.id)
  if (!defaultSetting) return

  const conflictResult = checkShortcutConflict(defaultSetting.key, shortcutDef.id)
  if (conflictResult.hasConflict && conflictResult.conflictInfo) {
    toast.warning(t('settings.shortcuts.conflict', { name: conflictResult.conflictInfo.name }))
    return
  }

  cancelEdit()
  if (!settings.value.shortcuts) settings.value.shortcuts = {}
  settings.value.shortcuts[shortcutDef.id] = { ...defaultSetting }
}

// 只保存最近一次重置前的配置，撤销时整体恢复。
const shortcutResetSnapshot = ref<ShortcutsSettings>()

function resetAllShortcuts() {
  cancelEdit()
  shortcutResetSnapshot.value = JSON.parse(JSON.stringify(settings.value.shortcuts ?? {}))
  if (!settings.value.shortcuts) settings.value.shortcuts = {}

  configurableShortcutsGroups.forEach((group) => {
    group.shortcuts.forEach((shortcutDef) => {
      const defaultSetting = getDefaultShortcutSetting(shortcutDef.id)
      if (defaultSetting)
        settings.value.shortcuts[shortcutDef.id] = JSON.parse(JSON.stringify(defaultSetting))
    })
  })
}

function undoResetAllShortcuts() {
  if (!shortcutResetSnapshot.value) return
  cancelEdit()
  settings.value.shortcuts = shortcutResetSnapshot.value
  shortcutResetSnapshot.value = undefined
}
</script>

<template>
  <div>
    <SettingsSectionHeading
      :title="t('settings.shortcuts.title')"
      :desc="t('settings.category_shortcuts_desc')"
      icon="i-mingcute:keyboard-fill"
    />

    <!-- General Keyboard Toggle -->
    <SettingsItemGroup>
      <SettingsSwitch
        :title="t('settings.shortcuts.enable_all_shortcuts_toggle')"
        v-model="settings.keyboard"
      />
      <SettingsItem :title="t('settings.shortcuts.reset_all_ext_shortcuts')" right-width="auto">
        <template #desc>
          <span v-if="shortcutResetSnapshot" role="status">{{
            t('settings.shortcuts.reset_undo_hint')
          }}</span>
        </template>
        <div class="shortcut-reset-actions">
          <Button @click="resetAllShortcuts">
            {{ t('settings.shortcuts.reset_all_button') }}
          </Button>
          <Button v-if="shortcutResetSnapshot" @click="undoResetAllShortcuts">
            {{ t('settings.shortcuts.undo_reset') }}
          </Button>
        </div>
      </SettingsItem>
    </SettingsItemGroup>

    <!-- Configurable Extension Shortcuts -->
    <template v-for="group in visibleConfigurableShortcutsGroups" :key="group.title">
      <ShortcutSection :title="group.title" default-open>
        <template v-for="shortcutDef in group.shortcuts" :key="shortcutDef.id">
          <SettingsItem
            :title="shortcutDef.name"
            :desc="shortcutDef.description"
            right-width="auto"
          >
            <div class="shortcut-item-config">
              <!-- Key Configuration with Enabled Toggle -->
              <div class="shortcut-config-row">
                <!-- Shortcut Key Display/Edit -->
                <div
                  v-if="editingShortcutId === shortcutDef.id"
                  v-focus-shortcut-editor
                  class="shortcut-edit-box px-3 py-1 text-center"
                  tabindex="0"
                  @keydown="handleKeyDown($event, shortcutDef.id)"
                  @keyup="handleKeyUp($event, shortcutDef.id)"
                  @blur="cancelEdit"
                >
                  {{
                    currentKeyCombo
                      ? formatShortcutKey(currentKeyCombo)
                      : t('settings.shortcuts.press_keys')
                  }}
                </div>
                <div v-else class="shortcut-key px-3 py-1">
                  {{
                    formatShortcutKey(
                      getShortcutSetting(shortcutDef.id)?.key || shortcutDef.defaultKey,
                    ) || t('settings.shortcuts.not_set')
                  }}
                </div>

                <!-- Action Buttons -->
                <div class="shortcut-actions flex gap-1">
                  <button
                    v-if="editingShortcutId !== shortcutDef.id"
                    type="button"
                    :title="t('settings.shortcuts.item.edit_key')"
                    @click="startEditShortcut(shortcutDef.id)"
                  >
                    <i class="bew-control-icon i-mingcute:edit-line" aria-hidden="true" />
                  </button>
                  <button
                    v-if="editingShortcutId === shortcutDef.id"
                    type="button"
                    :title="t('settings.shortcuts.item.cancel_edit')"
                    @click="cancelEdit"
                  >
                    <i class="bew-control-icon i-tabler-x" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    :title="t('settings.shortcuts.item.reset_default')"
                    @click="resetToDefault(shortcutDef)"
                  >
                    <i class="bew-control-icon i-tabler-refresh" aria-hidden="true" />
                  </button>
                </div>
                <Radio
                  :model-value="getShortcutSetting(shortcutDef.id)?.enabled ?? false"
                  @update:model-value="
                    (value) => {
                      if (!settings.shortcuts[shortcutDef.id]) {
                        settings.shortcuts[shortcutDef.id] = {
                          key: shortcutDef.defaultKey,
                          enabled: value,
                        }
                      } else {
                        ;(settings.shortcuts[shortcutDef.id] ??= {
                          key: shortcutDef.defaultKey,
                          enabled: false,
                        }).enabled = value
                      }
                    }
                  "
                />
              </div>
            </div>
          </SettingsItem>
        </template>
      </ShortcutSection>
    </template>

    <!-- Official Bilibili Shortcuts (Read-only) -->
    <ShortcutSection :title="t('settings.shortcuts.group.official_bilibili')">
      <SettingsItem
        v-for="shortcut in officialShortcuts"
        :key="shortcut.key"
        :title="shortcut.key"
        :desc="shortcut.description"
        right-width="auto"
      >
        <div class="shortcut-key-readonly px-3 py-1">
          {{ shortcut.key }}
        </div>
      </SettingsItem>
    </ShortcutSection>
  </div>
</template>

<style lang="scss" scoped>
.shortcut-reset-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--bew-space-2);
}

.shortcut-key-readonly,
.shortcut-key,
.shortcut-edit-box {
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-elevated);
  box-shadow: var(--bew-control-action-edge);
}

.shortcut-key-readonly,
.shortcut-key {
  min-width: 60px; /* Ensure a minimum width for better alignment */
  text-align: center;
}

.shortcut-config-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.shortcut-key,
.shortcut-edit-box {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shortcut-edit-box {
  min-width: 120px;
  cursor: text;
  user-select: none;

  &:focus {
    outline: 2px solid var(--bew-theme-color);
  }
}

.shortcut-actions button {
  display: grid;
  place-items: center;
  width: var(--bew-control-item-height);
  height: var(--bew-control-item-height);
  border-radius: var(--bew-interactive-radius);
  color: var(--bew-text-2);
  cursor: pointer;

  &:hover {
    background: var(--bew-control-action-accent);
    color: var(--bew-text-1);
  }

  @media (prefers-reduced-motion: no-preference) {
    transition:
      background-color var(--bew-duration-fast) var(--bew-ease-standard),
      color var(--bew-duration-fast) var(--bew-ease-standard);
  }
}

.shortcut-actions,
.shortcut-config-row :deep(label) {
  flex-shrink: 0;
}

// Add some spacing to SettingsItem content for better readability
:deep(.settings-item .content) {
  padding-top: 0.5rem;
  padding-bottom: 0.5rem;
}
</style>
