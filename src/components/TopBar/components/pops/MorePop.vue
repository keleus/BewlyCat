<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { getTopBarItemHref } from '~/components/TopBar/composables/useTopBarInteraction'
import { settings } from '~/logic'
import { buildNativeFavlistUrl } from '~/utils/favoriteFolderUrl'
import { getUserID } from '~/utils/main'

const emit = defineEmits<{
  (e: 'bewlyPageClick', event: MouseEvent, key: string): void
}>()
const { t } = useI18n()

const list = computed((): { name: string; url: string; icon: string; bewlyKey?: string }[] => [
  {
    name: t('topbar.notifications'),
    url: '//message.bilibili.com',
    icon: 'i-mingcute:notification-line',
  },
  {
    name: t('topbar.moments'),
    url: '//t.bilibili.com/',
    icon: 'i-tabler:windmill',
    bewlyKey: 'moments',
  },
  {
    name: t('topbar.favorites'),
    url: buildNativeFavlistUrl(getUserID()),
    icon: 'i-mingcute:star-line',
    bewlyKey: 'favorites',
  },
  {
    name: t('topbar.history'),
    url: '//www.bilibili.com/history',
    icon: 'i-mingcute:time-line',
    bewlyKey: 'history',
  },
  {
    name: t('topbar.watch_later'),
    url: '//www.bilibili.com/watchlater/#/list',
    icon: 'i-mingcute:carplay-line',
    bewlyKey: 'watchLater',
  },
  {
    name: t('topbar.creative_center'),
    url: '//member.bilibili.com/platform/home',
    icon: 'i-mingcute:bulb-line',
  },
])
</script>

<template>
  <div
    max-h-264px
    important-overflow-y-auto
    w="180px"
    bg="$bew-elevated"
    flex="~ col"
    shadow="[var(--bew-shadow-edge-glow-1),var(--bew-shadow-3)]"
    border="1 $bew-border-color"
    class="more-pop bew-popover bew-popover-inset"
    data-key="more"
  >
    <ALink
      v-for="item in list"
      :key="item.name"
      :href="item.bewlyKey ? getTopBarItemHref(item.bewlyKey, item.url) : item.url"
      type="topBar"
      :custom-click-event="
        !!item.bewlyKey &&
        !settings.touchScreenOptimization &&
        settings.openTopBarItemsInBewly &&
        !settings.useOriginalBilibiliHomepage
      "
      pos="relative"
      p="x-5 y-2"
      hover:bg="$bew-fill-2"
      rounded="$bew-menu-item-radius"
      transition="colors"
      duration="200"
      m="b-1 last:b-0"
      flex="~ items-center gap-3"
      @click="item.bewlyKey && emit('bewlyPageClick', $event, item.bewlyKey)"
    >
      <i :class="item.icon" />
      <span class="flex-1">{{ item.name }}</span>
    </ALink>
  </div>
</template>
