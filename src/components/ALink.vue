<script lang="ts" setup>
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import {
  isActualHomepage,
  isHomePage,
  isInIframe,
  isVideoOrBangumiPage,
  isVideoPlaybackPage,
} from '~/utils/main'
import { openLinkInBackground } from '~/utils/tabs'

const props = defineProps<{
  href?: string
  title?: string
  rel?: string
  type: 'topBar' | 'videoCard' | 'searchBar'
  disabled?: boolean
  customClickEvent?: boolean
  customClickEventIncludesModifiers?: boolean
  stopPropagation?: boolean
  disableDragging?: boolean
}>()

const emit = defineEmits<{
  /** 每次点击都会触发，包括修饰键和由浏览器原生打开的情况。 */
  (e: 'activate', value: MouseEvent): void
  /** 仅在 customClickEvent 接管打开行为时触发。 */
  (e: 'click', value: MouseEvent): void
}>()

const { openIframeDrawer, openVideoDialog } = useBewlyApp()

const processedHref = computed(() => {
  if (!props.href) return 'javascript:void(0)'

  return props.href
})

const openMode = computed(() => {
  if (props.type === 'topBar') return settings.value.topBarLinkOpenMode
  else if (props.type === 'videoCard') return settings.value.videoCardLinkOpenMode
  else if (props.type === 'searchBar') return settings.value.searchBarLinkOpenMode
  return 'newTab'
})

// Since BewlyBewly sometimes uses an iframe to open the original Bilibili page in the current tab
// please set the target to `_top` instead of `_self`
function getTarget() {
  if (openMode.value === 'newTab') {
    return '_blank'
  }
  if (openMode.value === 'currentTabIfNotHomepage') {
    // When in iframe, treat as homepage by default
    if (isInIframe()) {
      return '_blank'
    }
    return isHomePage() ? '_blank' : '_top'
  }
  if (openMode.value === 'currentTabIfHomepage') {
    return isActualHomepage() ? '_top' : '_blank'
  }
  if (openMode.value === 'currentTabIfNotVideoPage') {
    return isVideoOrBangumiPage() || isVideoPlaybackPage() ? '_blank' : '_top'
  }
  if (openMode.value === 'currentTab') {
    return '_top'
  }
  return '_top'
}

function handleClick(event: MouseEvent) {
  if (props.disabled) return

  // Dock navigation can change the URL without remounting this link.
  const link = event.currentTarget as HTMLAnchorElement
  link.target = getTarget()

  // 鼠标打开的卡片不应在原标签页保留焦点，否则键盘操作会重新显示
  // :focus-visible 描边。键盘激活的点击事件 detail 为 0，继续保留焦点反馈。
  if (props.type === 'videoCard' && event.detail > 0) setTimeout(() => link.blur(), 0)

  if (props.stopPropagation) {
    event.stopPropagation()
  }

  emit('activate', event)

  if (props.customClickEvent) {
    if (
      !props.customClickEventIncludesModifiers &&
      (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)
    )
      return

    event.preventDefault()
    emit('click', event)
    return
  }

  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return

  // 在触屏模式下，topBar 类型的链接不执行打开操作，只显示弹窗
  // 但有以下例外情况应该允许点击并响应打开行为设置：
  // 1. 链接在弹窗内部（.bew-popover）
  // 2. Home按钮（.home-button）
  // 3. 固定分区（.pinned-channels__item）
  if (props.type === 'topBar' && settings.value.touchScreenOptimization) {
    const target = event.target as HTMLElement
    const isInsidePopup = target.closest('.bew-popover')
    const isHomeButton = target.closest('.home-button')
    const isPinnedChannel = target.closest('.pinned-channels__item')

    if (!isInsidePopup && !isHomeButton && !isPinnedChannel) {
      event.preventDefault()
      return
    }
  }

  if (openMode.value === 'drawer') {
    event.preventDefault()
    if (props.href) {
      openIframeDrawer(processedHref.value)
    }
    return
  }

  if (openMode.value === 'dialog') {
    event.preventDefault()
    if (props.href) {
      openVideoDialog(processedHref.value)
    }
    return
  }

  if (openMode.value === 'background' && props.href) {
    event.preventDefault()
    openLinkInBackground(processedHref.value)
  }
}
</script>

<template>
  <a
    :href="disabled ? undefined : processedHref"
    :target="disabled ? undefined : getTarget()"
    :title="title"
    :rel="rel"
    :draggable="disableDragging ? false : undefined"
    @click="handleClick"
  >
    <slot />
  </a>
</template>
