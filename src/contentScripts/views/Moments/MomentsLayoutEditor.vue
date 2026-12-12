<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import { originalSettings, settings } from '~/logic'
import type {
  MomentsContainer,
  MomentsContainers,
  MomentsPreset,
  MomentsWidget,
} from '~/utils/momentsLayout'
import {
  acceptsMomentsWidget,
  momentsContainers,
  momentsPresets,
  momentsVisibilityKeys,
  moveMomentsWidget,
  normalizeMomentsLayout,
} from '~/utils/momentsLayout'

const emit = defineEmits<{ close: []; save: [] }>()
const { t } = useI18n()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())

const labels: Record<MomentsWidget, string> = {
  user: 'layout_editor.moments_user_card',
  publish: 'moments.publish',
  live: 'moments.live_now',
  hotSearch: 'search_bar.hot_search_title',
  frequent: 'moments.frequent_uploaders',
  pinned: 'settings.group_moments_pinned_users',
  groups: 'settings.group_moments_pinned_groups',
}

// 始终编辑存储中的三个容器，单栏合并、窄屏折叠和无数据时的占位都不改变原位置。
// 只暂存用户修改的字段，未编辑的开关、尺寸等继续跟随其他页面的设置。
const order = ref<MomentsContainers>()
const preset = ref<MomentsPreset>()
const visibility = ref<Partial<Record<MomentsWidget, boolean>>>({})
const resetting = ref(false)
const containers = computed(() => order.value ?? settings.value.momentsLayout.containers)
const currentPreset = computed(() => preset.value ?? settings.value.momentsLayout.preset)

function visible(widget: MomentsWidget) {
  return (
    visibility.value[widget] ??
    (resetting.value || settings.value[momentsVisibilityKeys[widget]] !== false)
  )
}

function visibilityAction(widget: MomentsWidget) {
  return t(visible(widget) ? 'layout_editor.moments_hide' : 'layout_editor.moments_restore')
}

function reset() {
  const defaults = normalizeMomentsLayout()
  resetting.value = true
  order.value = defaults.containers
  preset.value = defaults.preset
  visibility.value = {}
}

function save() {
  const layout = resetting.value ? originalSettings.momentsLayout : settings.value.momentsLayout
  settings.value.momentsLayout = normalizeMomentsLayout({
    ...layout,
    preset: currentPreset.value,
    containers: containers.value,
  })
  if (resetting.value) settings.value.momentsGridColumns = originalSettings.momentsGridColumns
  for (const widget of Object.keys(momentsVisibilityKeys) as MomentsWidget[]) {
    if (resetting.value || visibility.value[widget] !== undefined)
      settings.value[momentsVisibilityKeys[widget]] = visible(widget)
  }
  emit('save')
}

function move(
  widget: MomentsWidget,
  target: MomentsContainer,
  index: number,
  trigger?: EventTarget | null,
) {
  const next = moveMomentsWidget(containers.value, widget, target, index)
  if (next === containers.value) return
  order.value = next
  nextTick(() => {
    // 栏内可连续使用同一个排序按钮。到达边界或跨栏卸载按钮后，焦点跟随组件。
    if (trigger instanceof HTMLButtonElement && trigger.isConnected && !trigger.disabled)
      trigger.focus()
    else dialog.value?.querySelector<HTMLElement>(`[data-widget="${widget}"]`)?.focus()
  })
}

const dragging = ref<MomentsWidget>()
const insertion = ref<{ target: MomentsContainer; index: number }>()

function startDrag(event: DragEvent, widget: MomentsWidget) {
  if (!event.dataTransfer) return
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', t(labels[widget]))
  dragging.value = widget
}

function endDrag() {
  dragging.value = undefined
  insertion.value = undefined
}

// 其他页面同步布局可能在拖动中卸载源节点，此时不会收到冒泡的 dragend。
watch(containers, endDrag)

function leaveColumn(event: DragEvent) {
  if (
    event.relatedTarget instanceof Node &&
    (event.currentTarget as HTMLElement).contains(event.relatedTarget)
  )
    return
  insertion.value = undefined
}

function handleDrag(event: DragEvent, target: MomentsContainer) {
  const widget = dragging.value
  if (!widget || !event.dataTransfer || !acceptsMomentsWidget(target, widget)) {
    insertion.value = undefined
    return
  }
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  const rows = (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-widget]')
  let index = 0
  for (const row of Array.from(rows)) {
    const rect = row.getBoundingClientRect()
    if (event.clientY < rect.top + rect.height / 2) break
    index++
  }
  if (event.type === 'drop') {
    endDrag()
    move(widget, target, index)
  } else {
    insertion.value = { target, index }
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="moments-editor"
    data-layout-edit-control
    :aria-label="t('layout_editor.moments_arrange')"
    @close="emit('close')"
    @keydown.stop
    @dragend="endDrag"
  >
    <div class="editor-body">
      <h2 class="bew-page-heading">{{ t('layout_editor.moments_arrange') }}</h2>
      <div
        class="bew-segment-control bew-segment-control--static presets"
        role="group"
        :aria-label="t('settings.moments_layout_preset')"
      >
        <button
          v-for="option in momentsPresets"
          :key="option"
          type="button"
          class="bew-segment-control__item"
          :aria-pressed="currentPreset === option"
          :data-active="currentPreset === option"
          @click="preset = option"
        >
          {{ t(`settings.moments_preset_${option}`) }}
        </button>
      </div>
      <p>{{ t('settings.moments_layout_preset_desc') }}</p>
      <p>{{ t('layout_editor.moments_drag_hint') }}</p>
      <div class="columns">
        <section
          v-for="location in momentsContainers"
          :key="location"
          class="column"
          :class="{
            invalid: dragging && !acceptsMomentsWidget(location, dragging),
            over: insertion?.target === location,
          }"
          @dragover="handleDrag($event, location)"
          @dragleave="leaveColumn"
          @drop="handleDrag($event, location)"
        >
          <h3>{{ t(`common.position.${location}`) }}</h3>
          <div
            v-for="(widget, index) in containers[location]"
            :key="widget"
            :data-widget="widget"
            class="widget"
            :class="{
              'hidden-widget': !visible(widget),
              before: insertion?.target === location && insertion.index === index,
              after:
                insertion?.target === location &&
                insertion.index === index + 1 &&
                index === containers[location].length - 1,
            }"
            role="group"
            :aria-label="t(labels[widget])"
            tabindex="-1"
          >
            <div class="widget-heading">
              <div class="handle" draggable="true" @dragstart="startDrag($event, widget)">
                <span i-tabler-grip-vertical aria-hidden="true" />
                {{ t(labels[widget]) }}
              </div>
              <Button
                type="tertiary"
                size="small"
                :title="visibilityAction(widget)"
                :aria-label="visibilityAction(widget)"
                @click="visibility[widget] = !visible(widget)"
              >
                <span
                  :class="visible(widget) ? 'i-tabler-eye' : 'i-tabler-eye-off'"
                  aria-hidden="true"
                />
              </Button>
            </div>
            <div class="actions">
              <div class="bew-segment-control bew-segment-control--static">
                <button
                  v-for="target in momentsContainers"
                  :key="target"
                  type="button"
                  class="bew-segment-control__item"
                  :disabled="!acceptsMomentsWidget(target, widget)"
                  :aria-pressed="location === target"
                  :data-active="location === target"
                  @click="location !== target && move(widget, target, containers[target].length)"
                >
                  {{ t(`common.position.${target}`) }}
                </button>
              </div>
              <div class="bew-segment-control bew-segment-control--static">
                <button
                  v-for="direction in ['up', 'down'] as const"
                  :key="direction"
                  type="button"
                  class="bew-segment-control__item bew-segment-control__item--icon"
                  :title="t(`layout_editor.moments_move_${direction}`)"
                  :aria-label="t(`layout_editor.moments_move_${direction}`)"
                  :disabled="
                    direction === 'up' ? index === 0 : index === containers[location].length - 1
                  "
                  @click="
                    move(
                      widget,
                      location,
                      direction === 'up' ? index - 1 : index + 2,
                      $event.currentTarget,
                    )
                  "
                >
                  <span
                    :class="direction === 'up' ? 'i-tabler-arrow-up' : 'i-tabler-arrow-down'"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
          </div>
          <p v-if="!containers[location].length" class="empty">
            {{ t('layout_editor.moments_empty') }}
          </p>
        </section>
      </div>
    </div>
    <footer>
      <p v-if="resetting" role="status">{{ t('layout_editor.moments_reset_hint') }}</p>
      <Button type="secondary" @click="reset">{{ t('layout_editor.moments_reset') }}</Button>
      <div class="actions">
        <Button @click="dialog?.close()">{{ t('common.operation.cancel') }}</Button>
        <Button type="primary" @click="save">{{ t('layout_editor.moments_save') }}</Button>
      </div>
    </footer>
  </dialog>
</template>

<style scoped lang="scss">
.moments-editor[open] {
  display: flex;
  flex-direction: column;
  width: min(1080px, calc(100vw - var(--bew-space-6)));
  max-width: none;
  max-height: calc(100dvh - var(--bew-space-6));
  box-sizing: border-box;
  overflow: auto;
  overscroll-behavior: contain;
  margin: auto;
  padding: 0;
  color: var(--bew-text-1);
  background: var(--bew-elevated-alt-solid);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-modal-radius);
  box-shadow: var(--bew-shadow-4);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}
.editor-body,
.column,
.widget {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
}
.editor-body {
  padding: var(--bew-space-4);
  overflow-y: auto;
  overscroll-behavior: contain;
}
h2,
h3,
p {
  margin: 0;
}
h3 {
  font-size: var(--bew-font-size-title);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-title);
}
p {
  color: var(--bew-text-2);
}
.presets {
  flex: none;
  border-radius: var(--bew-panel-radius);
  height: auto;
  flex-wrap: wrap;
  align-self: flex-start;
  max-width: 100%;
}
.columns {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--bew-space-4);
}
.column {
  padding: var(--bew-space-3);
  background: var(--bew-fill-1);
  border: 1px dashed var(--bew-border-color);
  border-radius: var(--bew-panel-radius);
  &.invalid {
    opacity: 0.5;
  }
  &.over {
    border-color: var(--bew-theme-color);
    background: var(--bew-theme-color-10);
  }
}
.empty {
  padding: var(--bew-space-4);
  text-align: center;
}
.widget {
  padding: var(--bew-space-2);
  background: var(--bew-content-solid);
  border-radius: var(--bew-card-radius);
  box-shadow: var(--bew-shadow-1);
  &.before {
    box-shadow: 0 -2px var(--bew-theme-color);
  }
  &.after {
    box-shadow: 0 2px var(--bew-theme-color);
  }
}
.hidden-widget {
  background: var(--bew-fill-1);
  .handle {
    text-decoration: line-through;
    color: var(--bew-text-2);
  }
}
.actions,
.widget-heading,
.handle,
footer {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
}
.actions .bew-segment-control {
  flex-wrap: wrap;
  height: auto;
  max-width: 100%;
}
.actions,
footer {
  justify-content: space-between;
  flex-wrap: wrap;
}
.handle {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  align-self: stretch;
  font-weight: var(--bew-font-weight-semibold);
  user-select: none;
  cursor: grab;
  &:active {
    cursor: grabbing;
  }
}
.widget span {
  flex: none;
  font-size: var(--bew-icon-size-sm);
}
footer {
  flex: none;
  padding: var(--bew-space-3) var(--bew-space-4);
  border-top: 1px solid var(--bew-border-color);
  p {
    flex-basis: 100%;
  }
}
@media (max-height: 440px) {
  .editor-body {
    overflow-y: visible;
  }
}
@media (max-width: 920px) {
  .columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
