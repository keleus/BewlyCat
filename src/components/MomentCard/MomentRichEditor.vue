<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import api from '~/utils/api'
import { matchesShortcutKeyCmdEquivalent } from '~/utils/shortcutKeys'

import type { RepostNode } from './repostEditor'
import { findRepostCompletion, isRepostCompletionBoundary, readRepostEditor } from './repostEditor'

export interface RichEditorChoice {
  id: string
  name: string
  image?: string
  animated?: boolean
  type?: number
}
interface EmotePackage {
  id: string
  name: string
  items: RichEditorChoice[]
}

// 转发与评论共用的富文本输入：表情、@ 用户与话题都作为不可拆分的节点保存。
const props = withDefaults(
  defineProps<{
    placeholder: string
    maxLength: number
    maxMentions?: number
    disabled?: boolean
    commercialAllowed?: boolean
    autofocus?: boolean
    acceptsFiles?: boolean
    /** 失焦时仍保持工具栏展开（如转发面板、宿主有附件或正在提交），避免发送按钮被收起 */
    toolbarPinned?: boolean
  }>(),
  { maxMentions: 20 },
)
const emit = defineEmits<{
  submit: []
  commercial: [choice: RichEditorChoice]
  pasteFiles: [files: File[]]
}>()
const { t } = useI18n()
const { mainAppRef } = useBewlyApp()
const panelTriggers = ref<HTMLElement | null>(null)
const popup = ref<HTMLElement | null>(null)
const popupContent = ref<HTMLElement | null>(null)
const popupId = useId()
const activeChoice = ref(0)
const popupStyle = ref<Record<string, string>>({})
let anchorButton: HTMLElement | null = null
let positionFrame = 0
let eventRoot: Node | null = null
const editor = ref<HTMLElement | null>(null)
const nodes = ref<RepostNode[]>([])
const panel = ref<'' | 'emoji' | 'mention' | 'topic' | 'commercial'>('')
// @/#/商单共用同一选项列表结构，键盘导航与 ARIA 关联规则一致。
const isChoicePanel = computed(
  () => panel.value === 'mention' || panel.value === 'topic' || panel.value === 'commercial',
)
const query = ref('')
const choices = ref<RichEditorChoice[]>([])
const packages = ref<EmotePackage[]>([])
const packageId = ref('')
const loading = ref(false)
const panelError = ref('')
const length = computed(() => nodes.value.reduce((sum, node) => sum + node.raw_text.length, 0))
const remaining = computed(() => props.maxLength - length.value)
const showCount = computed(() => remaining.value <= 100)
const hasContent = computed(() => nodes.value.some((node) => node.raw_text.trim()))
// 空编辑器失焦才收起工具栏；有草稿、面板打开或宿主要求时保持展开。
// 提交时编辑器变为不可编辑会丢失焦点，也靠这里保住加载态与发送按钮。
const toolbarExpanded = computed(
  () => props.toolbarPinned || panel.value !== '' || hasContent.value,
)
const emotes = computed(
  () => packages.value.find((item) => item.id === packageId.value)?.items || [],
)
let savedRange: Range | null = null
let completionRange: Range | null = null
let sequence = 0
let timer: ReturnType<typeof setTimeout> | undefined
let alive = true
let history: RepostNode[][] = [[]]
let historyIndex = 0
let restoringHistory = false

function recordHistory() {
  if (restoringHistory || JSON.stringify(history[historyIndex]) === JSON.stringify(nodes.value))
    return
  history = history.slice(0, historyIndex + 1)
  history.push(nodes.value.map((node) => ({ ...node })))
  if (history.length > 100) history.shift()
  historyIndex = history.length - 1
}
function render(value: RepostNode[]) {
  editor.value?.replaceChildren(
    ...value.map((node) =>
      node.type === 1 && !node.topic ? document.createTextNode(node.raw_text) : token(node),
    ),
  )
}
function moveCaretToEnd() {
  if (!editor.value) return
  const range = document.createRange()
  range.selectNodeContents(editor.value)
  range.collapse(false)
  const selected = selection()
  selected?.removeAllRanges()
  selected?.addRange(range)
  savedRange = range
}
function restoreHistory(direction: -1 | 1) {
  const index = historyIndex + direction
  if (props.disabled || index < 0 || index >= history.length || !editor.value) return
  historyIndex = index
  restoringHistory = true
  closePanel()
  render(history[index])
  editor.value.focus({ preventScroll: true })
  moveCaretToEnd()
  sync()
  restoringHistory = false
}

function selection() {
  const root = editor.value?.getRootNode() as ShadowRoot & { getSelection?: () => Selection | null }
  return root?.getSelection?.() || window.getSelection()
}
function rememberSelection() {
  const selected = selection()
  if (
    selected?.rangeCount &&
    editor.value?.contains(selected.getRangeAt(0).commonAncestorContainer)
  )
    savedRange = selected.getRangeAt(0).cloneRange()
}
function sync() {
  if (editor.value) {
    nodes.value = readRepostEditor(editor.value)
    // 全选删除后 contenteditable 常残留 <br>，清干净让占位符的 :empty 重新成立。
    // 只清纯换行残留，用户刚键入的空格等内容需保留。
    if (
      editor.value.hasChildNodes() &&
      nodes.value.every((node) => node.type === 1 && !node.topic && /^\n*$/.test(node.raw_text))
    )
      editor.value.innerHTML = ''
  }
  rememberSelection()
  recordHistory()
}
function closePanel() {
  ++sequence
  clearTimeout(timer)
  panel.value = ''
  anchorButton = null
  completionRange = null
  query.value = ''
  choices.value = []
  loading.value = false
}
function updateCompletion(event?: Event) {
  rememberSelection()
  if (
    (event as KeyboardEvent)?.isComposing ||
    ['Escape', 'ArrowUp', 'ArrowDown', 'Enter'].includes((event as KeyboardEvent)?.key)
  )
    return
  const match = editor.value && savedRange ? findRepostCompletion(editor.value, savedRange) : null
  if (!match) {
    if (panel.value === 'mention' || panel.value === 'topic') closePanel()
    return
  }
  completionRange = match.range
  anchorButton = null
  schedulePosition()
  if (panel.value === match.kind && query.value === match.query) return
  ++sequence
  clearTimeout(timer)
  panel.value = match.kind
  query.value = match.query
  choices.value = []
  activeChoice.value = 0
  panelError.value = ''
  loading.value = true
  timer = setTimeout(loadPanel, 250)
}
function input(event: Event) {
  sync()
  if ((event as InputEvent).isComposing) {
    if (panel.value === 'mention' || panel.value === 'topic') closePanel()
    return
  }
  updateCompletion()
}
function insert(node: Node) {
  const root = editor.value
  if (!root || props.disabled) return
  root.focus({ preventScroll: true })
  const range =
    savedRange && root.contains(savedRange.commonAncestorContainer)
      ? savedRange
      : document.createRange()
  if (range !== savedRange) {
    range.selectNodeContents(root)
    range.collapse(false)
  }
  const selected = selection()
  selected?.removeAllRanges()
  selected?.addRange(range)
  range.deleteContents()
  const end = node.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? node.lastChild : node
  range.insertNode(node)
  if (end) range.setStartAfter(end)
  range.collapse(true)
  selected?.removeAllRanges()
  selected?.addRange(range)
  savedRange = range.cloneRange()
  sync()
}
function token(node: RepostNode, image = node.image) {
  const el = document.createElement(node.type === 2 || node.topic ? 'a' : 'span')
  el.draggable = false
  if (el instanceof HTMLAnchorElement) {
    el.href = node.topic
      ? `https://www.bilibili.com/v/topic/detail/?topic_id=${node.topic.id}`
      : `https://space.bilibili.com/${node.biz_id}`
    el.tabIndex = -1
  }
  if (node.topic) {
    el.dataset.topicId = String(node.topic.id)
    el.dataset.topicName = node.topic.name
  }
  el.contentEditable = 'false'
  el.dataset.repostType = String(node.type)
  el.dataset.text = node.raw_text
  el.dataset.uid = node.biz_id
  el.dataset.animated = String(Boolean(node.animated))
  el.className = 'moment-rich-editor__token'
  if (image) {
    const img = document.createElement('img')
    img.draggable = false
    img.src = image
    img.alt = node.raw_text
    el.append(img)
  } else {
    el.textContent = node.raw_text
  }
  return el
}
function insertText(text: string) {
  insert(document.createTextNode(text.replace(/\r\n?/g, '\n')))
}
function paste(event: ClipboardEvent) {
  event.preventDefault()
  rememberSelection()
  const files = Array.from(event.clipboardData?.files || []).filter((file) =>
    file.type.startsWith('image/'),
  )
  if (files.length && props.acceptsFiles) emit('pasteFiles', files)
  const text = event.clipboardData?.getData('text/plain') || ''
  if (text || !files.length) insertText(text)
  updateCompletion()
}
// 拖拽图片入框：与粘贴共用 pasteFiles 通道，二者都仅在宿主声明收图时启用。
const dragging = ref(false)
let dragTimer: ReturnType<typeof setTimeout> | undefined
function dragOver(event: DragEvent) {
  if (!props.acceptsFiles || props.disabled || !event.dataTransfer?.types.includes('Files')) return
  event.preventDefault()
  dragging.value = true
  clearTimeout(dragTimer)
  dragTimer = setTimeout(() => (dragging.value = false), 500)
}
function dragLeave() {
  // 进入子元素会先触发 leave 再触发 over，延迟收起避免高亮闪烁。
  clearTimeout(dragTimer)
  dragTimer = setTimeout(() => (dragging.value = false), 100)
}
function drop(event: DragEvent) {
  clearTimeout(dragTimer)
  dragging.value = false
  if (!props.acceptsFiles || props.disabled) return
  const files = Array.from(event.dataTransfer?.files || []).filter((file) =>
    file.type.startsWith('image/'),
  )
  if (files.length) emit('pasteFiles', files)
}
function beforeInput(event: Event) {
  const input = event as InputEvent
  if (input.inputType === 'historyUndo' || input.inputType === 'historyRedo') {
    event.preventDefault()
    restoreHistory(input.inputType === 'historyUndo' ? -1 : 1)
    return
  }
  if (input.inputType === 'insertParagraph' || input.inputType === 'insertLineBreak') {
    event.preventDefault()
    rememberSelection()
    insertText('\n')
    updateCompletion()
  }
}
function keyboard(event: KeyboardEvent) {
  if (event.isComposing) return
  if (
    editor.value?.contains(event.target as Node) &&
    (event.ctrlKey || event.metaKey) &&
    ['z', 'y'].includes(event.key.toLowerCase())
  ) {
    event.preventDefault()
    restoreHistory(event.key.toLowerCase() === 'y' || event.shiftKey ? 1 : -1)
    return
  }
  if (isChoicePanel.value && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
    if (['ArrowDown', 'ArrowUp'].includes(event.key) && choices.value.length) {
      event.preventDefault()
      activeChoice.value =
        (activeChoice.value + (event.key === 'ArrowDown' ? 1 : -1) + choices.value.length) %
        choices.value.length
      void nextTick(() =>
        popup.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }),
      )
      return
    }
    if (event.key === 'Enter' && choices.value[activeChoice.value]) {
      event.preventDefault()
      choose(choices.value[activeChoice.value])
      return
    }
  }
  if (event.key === 'Escape' && panel.value) {
    event.preventDefault()
    closePanel()
    editor.value?.focus({ preventScroll: true })
  }
  if (isSendShortcut(event)) {
    event.preventDefault()
    sync()
    emit('submit')
  }
}

// 发送评论等提交动作跟随设置中的「发送评论」快捷键（默认 Ctrl+Enter，Ctrl 与 ⌘ 等价）。
function isSendShortcut(event: KeyboardEvent): boolean {
  const config = settings.value.shortcuts?.sendComment
  if (!config?.enabled || !config.key) return false
  return matchesShortcutKeyCmdEquivalent(event, config.key)
}
function checkResponse(response: any) {
  if (response?.code !== 0)
    throw new Error(response?.message || response?.msg || t('moment_card.editor_load_failed'))
  return response.data
}
async function loadPanel() {
  const current = ++sequence
  const kind = panel.value
  activeChoice.value = 0
  panelError.value = ''
  choices.value = []
  if (!kind) return
  loading.value = true
  try {
    if (kind === 'emoji') {
      if (!packages.value.length) {
        const data = checkResponse(await api.moment.getRepostEmotes())
        if (!alive || current !== sequence) return
        packages.value = (data?.packages || []).map((pack: any) => ({
          id: String(pack.id),
          name: String(pack.text),
          items: (pack.emote || []).map((item: any) => ({
            id: String(item.id),
            name: String(item.text),
            type: Number(item.type ?? pack.type),
            image: String(item.webp_url || item.gif_url || item.url || '').replace(
              /^http:/,
              'https:',
            ),
            animated: Boolean(item.gif_url),
          })),
        }))
        packageId.value = packages.value[0]?.id || ''
      }
    } else {
      const response =
        kind === 'mention'
          ? await api.moment.searchRepostMentions({ keyword: query.value })
          : kind === 'topic'
            ? await api.moment.searchRepostTopics({ keywords: query.value })
            : await api.moment.getRepostCommercialOrders()
      if (!alive || current !== sequence) return
      if (kind === 'commercial') {
        if (response?.code !== 0)
          throw new Error(response?.message || t('moment_card.editor_load_failed'))
        choices.value = (response.result || []).map((item: any) => ({
          id: String(item.id),
          name: item.title,
        }))
      } else {
        const data = checkResponse(response)
        choices.value =
          kind === 'mention'
            ? (data.groups || []).flatMap((group: any) =>
                (group.items || []).map((item: any) => ({
                  id: String(item.uid),
                  name: item.name,
                  image: item.face,
                })),
              )
            : (data.topic_items || []).map((item: any) => ({
                id: String(item.id),
                name: item.name,
              }))
      }
    }
  } catch (cause) {
    if (alive && current === sequence)
      panelError.value =
        cause instanceof Error ? cause.message : t('moment_card.editor_load_failed')
  } finally {
    if (alive && current === sequence) loading.value = false
  }
}
function openPanel(kind: typeof panel.value, event?: MouseEvent) {
  rememberSelection()
  if (panel.value === kind) {
    closePanel()
    editor.value?.focus({ preventScroll: true })
    return
  }
  closePanel()
  if (kind === 'mention' || kind === 'topic') {
    const prefix =
      editor.value && savedRange && !isRepostCompletionBoundary(editor.value, savedRange) ? ' ' : ''
    const suffix =
      editor.value && savedRange && !isRepostCompletionBoundary(editor.value, savedRange, 'after')
        ? ' '
        : ''
    const trigger = document.createTextNode(`${prefix}${kind === 'mention' ? '@' : '#'}${suffix}`)
    insert(trigger)
    if (suffix && savedRange) {
      savedRange.setStart(trigger, trigger.length - suffix.length)
      savedRange.collapse(true)
      const selected = selection()
      selected?.removeAllRanges()
      selected?.addRange(savedRange)
    }
    updateCompletion()
    anchorButton = event?.currentTarget as HTMLElement | null
    schedulePosition()
    return
  }
  anchorButton = event?.currentTarget as HTMLElement | null
  panel.value = kind
  editor.value?.focus({ preventScroll: true })
  void loadPanel()
}
function choose(item: RichEditorChoice) {
  if (panel.value === 'mention') {
    if (nodes.value.filter((node) => node.type === 2).length >= props.maxMentions) {
      panelError.value = t('moment_card.repost_mentions_limit', { count: props.maxMentions })
      return
    }
    if (!completionRange) return
    savedRange = completionRange.cloneRange()
    const fragment = document.createDocumentFragment()
    fragment.append(
      token({ type: 2, raw_text: `@${item.name}`, biz_id: item.id }),
      document.createTextNode(' '),
    )
    insert(fragment)
  } else if (panel.value === 'emoji') {
    if (item.animated && nodes.value.filter((node) => node.animated).length >= 20) {
      panelError.value = t('moment_card.repost_emoji_limit')
      return
    }
    if (item.type === 4) insertText(item.name)
    else
      insert(
        token({ type: 9, raw_text: item.name, biz_id: '', animated: item.animated }, item.image),
      )
  } else if (panel.value === 'topic') {
    if (!completionRange) return
    savedRange = completionRange.cloneRange()
    const fragment = document.createDocumentFragment()
    fragment.append(
      token({
        type: 1,
        raw_text: `#${item.name}#`,
        biz_id: '',
        topic: { id: Number(item.id), name: item.name },
      }),
      document.createTextNode(' '),
    )
    insert(fragment)
  } else {
    emit('commercial', item)
  }
  if (panel.value !== 'emoji') closePanel()
}
function schedulePosition() {
  if (positionFrame || !panel.value) return
  positionFrame = requestAnimationFrame(() => {
    positionFrame = 0
    positionPopup()
  })
}
function positionPopup() {
  if (!panel.value || !editor.value || !popup.value) return
  const editorRect = editor.value.getBoundingClientRect()
  if (editorRect.bottom < 0 || editorRect.top > window.innerHeight) {
    closePanel()
    return
  }
  const caret = savedRange?.cloneRange()
  caret?.collapse(false)
  const caretRect = caret?.getClientRects()[0]
  const anchor =
    anchorButton?.getBoundingClientRect() || (caretRect?.height ? caretRect : editorRect)
  const margin = 8
  const width = Math.min(320, window.innerWidth - margin * 2)
  const below = window.innerHeight - anchor.bottom - margin * 2
  const above = anchor.top - margin * 2
  const openUp = below < (panel.value === 'emoji' ? 320 : 240) && above > below
  const left = `${Math.max(margin, Math.min(anchor.left, window.innerWidth - width - margin))}px`
  // 向上展开用 bottom 定位而非 translateY，把 transform 让位给共享的 bew-pop 缩放动画。
  popupStyle.value = openUp
    ? {
        left,
        bottom: `${window.innerHeight - anchor.top + margin}px`,
        width: `${width}px`,
        maxHeight: `${Math.max(0, Math.min(320, above))}px`,
        transformOrigin: 'bottom left',
      }
    : {
        left,
        top: `${Math.max(margin, anchor.bottom + margin)}px`,
        width: `${width}px`,
        maxHeight: `${Math.max(0, Math.min(320, below))}px`,
        transformOrigin: 'top left',
      }
}
function onOutsideInteraction(event: Event) {
  if (!panel.value) return
  const path = event.composedPath()
  if (
    path.includes(popup.value!) ||
    path.some(
      (target) => target instanceof HTMLButtonElement && panelTriggers.value?.contains(target),
    )
  ) {
    return
  }
  // Opening a picker and inserting a choice both return focus to the editor.
  if (event.type === 'focusin' && path.includes(editor.value!)) return
  closePanel()
}
function onEditorClick(event: MouseEvent) {
  if ((event.target as Element).closest('a')) event.preventDefault()
}
function focus() {
  editor.value?.focus({ preventScroll: true })
  if (!savedRange) moveCaretToEnd()
}
/** 用草稿或发送后的空内容替换编辑器，并以此作为撤销历史起点。 */
function setNodes(value: RepostNode[]) {
  closePanel()
  render(value)
  savedRange = null
  sync()
  history = [nodes.value.map((node) => ({ ...node }))]
  historyIndex = 0
}
watch([panel, choices, loading, packageId], () => {
  void nextTick(schedulePosition)
})
watch(
  packageId,
  () => {
    if (popupContent.value) popupContent.value.scrollTop = 0
  },
  { flush: 'post' },
)
watch(
  () => props.disabled,
  (disabled) => disabled && closePanel(),
)
onMounted(() => {
  eventRoot = editor.value?.getRootNode() || document
  eventRoot.addEventListener('pointerdown', onOutsideInteraction, true)
  eventRoot.addEventListener('focusin', onOutsideInteraction, true)
  eventRoot.addEventListener('scroll', schedulePosition, true)
  if (eventRoot !== document) {
    document.addEventListener('pointerdown', onOutsideInteraction, true)
    document.addEventListener('focusin', onOutsideInteraction, true)
  }
  window.addEventListener('resize', schedulePosition)
  window.addEventListener('scroll', schedulePosition, true)
  if (props.autofocus) editor.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  eventRoot?.removeEventListener('pointerdown', onOutsideInteraction, true)
  eventRoot?.removeEventListener('focusin', onOutsideInteraction, true)
  eventRoot?.removeEventListener('scroll', schedulePosition, true)
  document.removeEventListener('pointerdown', onOutsideInteraction, true)
  document.removeEventListener('focusin', onOutsideInteraction, true)
  window.removeEventListener('resize', schedulePosition)
  window.removeEventListener('scroll', schedulePosition, true)
  cancelAnimationFrame(positionFrame)
  alive = false
  ++sequence
  clearTimeout(timer)
})

defineExpose({ nodes, remaining, focus, sync, setNodes, closePanel })
</script>

<template>
  <div class="moment-rich-editor" @keydown="keyboard">
    <div
      class="moment-rich-editor__wrap"
      :class="{ 'is-dropping': dragging }"
      @dragover="dragOver"
      @dragleave="dragLeave"
      @drop.prevent="drop"
    >
      <div
        ref="editor"
        class="moment-rich-editor__input"
        role="textbox"
        aria-multiline="true"
        aria-autocomplete="list"
        :aria-controls="isChoicePanel ? popupId : undefined"
        :aria-activedescendant="
          isChoicePanel && choices.length ? `${popupId}-${activeChoice}` : undefined
        "
        :aria-label="placeholder"
        :data-placeholder="placeholder"
        :contenteditable="!disabled"
        :aria-readonly="disabled"
        @input="input"
        @compositionend="input"
        @mouseup="rememberSelection"
        @keyup="updateCompletion"
        @beforeinput="beforeInput"
        @paste="paste"
        @click="onEditorClick"
        @dragstart.prevent
        @drop.prevent
      />
      <slot name="attachments" />
      <!-- 工具栏与正文共用浅填充容器；聚焦时展开，失焦后按 toolbarExpanded 决定是否收起 -->
      <div
        class="bew-expand-host moment-rich-editor__toolbar-host"
        :class="{ 'is-entered': toolbarExpanded }"
      >
        <div class="moment-rich-editor__toolbar">
          <div
            ref="panelTriggers"
            class="moment-rich-editor__tools bew-segment-control bew-segment-control--static"
          >
            <button
              class="bew-segment-control__item bew-segment-control__item--icon"
              type="button"
              :title="t('moments.emoji')"
              :aria-label="t('moments.emoji')"
              :aria-expanded="panel === 'emoji'"
              :data-active="panel === 'emoji'"
              :disabled="disabled"
              @mousedown.prevent
              @click="openPanel('emoji', $event)"
            >
              <span i-tabler-mood-smile />
            </button>
            <button
              class="bew-segment-control__item bew-segment-control__item--icon"
              type="button"
              :title="t('moment_card.repost_mention')"
              :aria-label="t('moment_card.repost_mention')"
              :aria-expanded="panel === 'mention'"
              :data-active="panel === 'mention'"
              :disabled="disabled"
              @mousedown.prevent
              @click="openPanel('mention', $event)"
            >
              <span i-tabler-at />
            </button>
            <button
              class="bew-segment-control__item bew-segment-control__item--icon"
              type="button"
              :title="t('moment_card.repost_topic')"
              :aria-label="t('moment_card.repost_topic')"
              :aria-expanded="panel === 'topic'"
              :data-active="panel === 'topic'"
              :disabled="disabled"
              @mousedown.prevent
              @click="openPanel('topic', $event)"
            >
              <span i-tabler-hash />
            </button>
            <button
              v-if="commercialAllowed"
              class="bew-segment-control__item bew-segment-control__item--icon"
              :data-active="panel === 'commercial'"
              type="button"
              :title="t('moment_card.repost_commercial')"
              :aria-label="t('moment_card.repost_commercial')"
              :aria-expanded="panel === 'commercial'"
              :disabled="disabled"
              @mousedown.prevent
              @click="openPanel('commercial', $event)"
            >
              <span i-tabler-ad />
            </button>
            <slot name="tools" />
          </div>
          <span
            v-if="showCount"
            class="moment-rich-editor__count"
            :class="{ 'is-over': remaining < 0 }"
            aria-live="polite"
            >{{ remaining }}</span
          >
          <div class="moment-rich-editor__actions">
            <slot name="actions" />
          </div>
        </div>
      </div>
    </div>
    <Teleport :to="mainAppRef" :disabled="!mainAppRef">
      <Transition name="bew-pop">
        <div
          v-if="panel"
          :id="popupId"
          ref="popup"
          class="moment-rich-editor__panel bew-popover-surface"
          style="backdrop-filter: var(--bew-pop-glass, var(--bew-filter-glass-1))"
          :class="{ 'moment-rich-editor__panel--emoji': panel === 'emoji' }"
          :style="popupStyle"
          @click.stop
          @keydown.stop="keyboard"
          @mousedown.prevent
        >
          <div v-if="panel === 'emoji' && packages.length" class="moment-rich-editor__packages">
            <button
              v-for="pack in packages"
              :key="pack.id"
              class="bew-ghost-button"
              type="button"
              :aria-pressed="pack.id === packageId"
              @click="packageId = pack.id"
            >
              {{ pack.name }}
            </button>
          </div>
          <div ref="popupContent" class="moment-rich-editor__panel-content">
            <p v-if="loading" role="status">
              <span i-svg-spinners:ring-resize aria-hidden="true" />
              {{ t('common.loading') }}
            </p>
            <p v-else-if="panelError" role="alert">
              {{ panelError }}
              <button class="bew-ghost-button" type="button" @click="loadPanel">
                {{ t('moment_card.repost_retry') }}
              </button>
            </p>
            <div
              v-else-if="panel === 'emoji'"
              class="moment-rich-editor__emotes"
              :class="{
                'moment-rich-editor__emotes--text': emotes.some((item) => item.type === 4),
              }"
            >
              <button
                v-for="item in emotes"
                :key="item.id"
                class="bew-ghost-button"
                type="button"
                :title="item.name"
                :aria-label="item.name"
                @click="choose(item)"
              >
                <span v-if="item.type === 4">{{ item.name }}</span>
                <img v-else :src="item.image" :alt="item.name" loading="lazy" />
              </button>
            </div>
            <div
              v-else
              class="moment-rich-editor__choices"
              role="listbox"
              :aria-label="
                t(
                  panel === 'mention'
                    ? 'moment_card.repost_mention'
                    : panel === 'topic'
                      ? 'moment_card.repost_topic'
                      : 'moment_card.repost_commercial',
                )
              "
            >
              <button
                v-for="(item, index) in choices"
                :id="`${popupId}-${index}`"
                :key="`${item.id}-${index}`"
                class="bew-ghost-button"
                type="button"
                role="option"
                :aria-selected="activeChoice === index"
                @mouseenter="activeChoice = index"
                @click="choose(item)"
              >
                <img v-if="item.image" :src="item.image" alt="" loading="lazy" />{{ item.name }}
              </button>
              <p v-if="!choices.length">
                {{ t('moment_card.repost_no_results') }}
              </p>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<style scoped lang="scss">
.moment-rich-editor {
  display: grid;
  gap: var(--bew-space-2);
  min-width: 0;
}
.moment-rich-editor__panel {
  p {
    margin: 0;
  }
}
.moment-rich-editor__wrap {
  display: grid;
  gap: var(--bew-space-2);
  // 底部工具组自带 4px 内边距，收窄底边让图标与四周留白视觉一致。
  padding: var(--bew-space-3) var(--bew-space-3) var(--bew-space-2);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
  cursor: text;
  // 输入框本体不画焦点轮廓，由容器主题色环提供整框的聚焦指示；聚焦时底色透明，露出卡片表面。
  transition:
    box-shadow var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);

  &:focus-within {
    background: transparent;
    box-shadow: 0 0 0 2px var(--bew-theme-color-40);
  }
}
// 聚焦时工具栏自动展开；失焦后由 is-entered（面板打开、有草稿或宿主固定）保持展开。
.moment-rich-editor__wrap:focus-within .moment-rich-editor__toolbar-host {
  grid-template-rows: 1fr;
}
// 拖拽图片悬停时复用聚焦色环作为可投放反馈。
.moment-rich-editor__wrap.is-dropping {
  background: transparent;
  box-shadow: 0 0 0 2px var(--bew-theme-color-40);
}
.moment-rich-editor__input {
  min-height: var(--moment-rich-editor-min-height, 64px);
  max-height: 240px;
  overflow: auto;
  // Empty/short drafts must pass the wheel to the feed; contain traps it even without overflow.
  overscroll-behavior: auto;
  cursor: text;
  user-select: text;
  -webkit-user-select: text;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: var(--bew-font-size-body);
  line-height: var(--bew-line-height-body);
  // The wrapper provides the focus indicator for the whole input.
  &:focus,
  &:focus-visible {
    outline: none;
    box-shadow: none;
  }
  &:empty::before {
    content: attr(data-placeholder);
    color: var(--bew-text-3);
    pointer-events: none;
  }
  :deep(.moment-rich-editor__token) {
    color: var(--bew-theme-color);
    cursor: text;
    text-decoration: none;
    user-select: text;
    -webkit-user-select: text;
    -webkit-user-drag: none;
  }
  :deep(img) {
    pointer-events: none;
    -webkit-user-drag: none;
    display: inline-block;
    width: 24px;
    height: 24px;
    vertical-align: middle;
  }
}
.moment-rich-editor__toolbar {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  flex-wrap: wrap;
  cursor: default;
}
.moment-rich-editor__tools {
  // 图标按钮缩小后适当放宽间距，避免挤在一起（默认 4px）。
  --bew-control-gap: 6px;
  // 抵消工具组内边距，让图标的悬停底色与正文左缘对齐。
  margin-inline-start: calc(-1 * var(--bew-control-padding));
}
// 只降图标按钮一号；开关等文字项保持原高度，避免 hover 底色被压扁。
.moment-rich-editor__tools :deep(.bew-segment-control__item--icon) {
  width: 20px;
  height: 20px;
}
.moment-rich-editor__tools :deep(span) {
  font-size: var(--bew-icon-size-sm);
}
.moment-rich-editor__count {
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
}
// 发送/取消等操作恒定居于工具行右下角。
.moment-rich-editor__actions {
  margin-left: auto;
  display: inline-flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  gap: var(--bew-space-2);
}
// 提交中的加载环以按钮为定位父级。
.moment-rich-editor__actions :deep(.b-button) {
  position: relative;
}
.moment-rich-editor__count.is-over {
  color: var(--bew-error-color);
}
.moment-rich-editor__panel {
  position: fixed;
  z-index: 10004;
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
  padding: var(--bew-space-2);
  box-sizing: border-box;
  overflow: hidden;
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}
.moment-rich-editor__panel--emoji {
  height: 320px;
}
.moment-rich-editor__panel-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
// 加载/错误/空态：居中、次要色、caption 字号；错误文案与重试按钮纵向堆叠。
.moment-rich-editor__panel-content > p,
.moment-rich-editor__choices p {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--bew-space-1);
  padding: var(--bew-space-3) var(--bew-space-2);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  text-align: center;
}
.moment-rich-editor__packages {
  display: flex;
  flex: none;
  gap: var(--bew-space-1);
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior: contain;
}
.moment-rich-editor__packages button {
  flex-shrink: 0;
}
.moment-rich-editor__emotes {
  display: grid;
  gap: var(--bew-space-1);
  align-content: start;
  grid-template-columns: repeat(auto-fill, minmax(40px, 1fr));
}
.moment-rich-editor__emotes--text {
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  overflow-wrap: anywhere;
}
.moment-rich-editor__emotes button {
  justify-content: center;
  min-width: 0;
}
.moment-rich-editor__emotes img {
  width: 32px;
  height: 32px;
  object-fit: contain;
}
.moment-rich-editor__choices {
  display: grid;
  gap: var(--bew-space-1);
}
.moment-rich-editor__choices button {
  justify-content: flex-start;
  text-align: left;
}
.moment-rich-editor__choices img {
  width: 24px;
  height: 24px;
  border-radius: 50%;
}
.moment-rich-editor__choices,
.moment-rich-editor__emotes {
  min-height: 0;
}
</style>
