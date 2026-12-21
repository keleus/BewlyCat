<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import Button from '~/components/Button.vue'
import { videoMenuIcons } from '~/components/VideoCard/VideoCardContextMenu/menuIcons'
import WarningNotice from '~/components/WarningNotice.vue'
import { useBewlyApp } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import type { VideoCardContextMenuKey } from '~/logic/storage'

import SettingsToggleTag from '../../components/SettingsToggleTag.vue'
import VideoCardOptionGroups from './VideoCardOptionGroups.vue'

const { t } = useI18n()
const { openSettings } = useBewlyApp()

interface MenuElement {
  key: VideoCardContextMenuKey
  label: string
  description?: string
}

interface MenuGroup {
  id: string
  label: string
  elements: MenuElement[]
}

const groups = computed<MenuGroup[]>(() => [
  {
    id: 'recommendation',
    label: t('settings.video_card_context_menu_region_recommendation'),
    elements: [
      {
        key: 'notInterested',
        label: t('video_card.operation.not_interested'),
      },
      {
        key: 'notInterestedUploader',
        label: t('video_card.operation.not_interested_uploader'),
      },
    ],
  },
  {
    id: 'opening',
    label: t('settings.video_card_context_menu_region_opening'),
    elements: [
      {
        key: 'openInNewTab',
        label: t('video_card.operation.open_in_new_tab'),
      },
      {
        key: 'openInBackground',
        label: t('video_card.operation.open_in_background'),
      },
      {
        key: 'openInNewWindow',
        label: t('video_card.operation.open_in_new_window'),
      },
      {
        key: 'openInCurrentTab',
        label: t('video_card.operation.open_in_current_tab'),
      },
      {
        key: 'openInDrawer',
        label: t('video_card.operation.open_in_drawer'),
      },
      {
        key: 'openInDialog',
        label: t('video_card.operation.open_in_dialog'),
      },
      {
        key: 'favorite',
        label: t('video_card.operation.favorite'),
      },
    ],
  },
  {
    id: 'copying',
    label: t('settings.video_card_context_menu_region_copying'),
    elements: [
      {
        key: 'copyVideoLink',
        label: t('video_card.operation.copy_video_link'),
      },
      {
        key: 'copyCleanVideoLink',
        label: t('video_card.operation.copy_clean_video_link'),
        description: settings.value.enableCleanShareLink
          ? undefined
          : t('settings.video_card_context_menu_clean_link_requires_enable'),
      },
      {
        key: 'copyBVNumber',
        label: t('video_card.operation.copy_bv_number'),
      },
      {
        key: 'copyAVNumber',
        label: t('video_card.operation.copy_av_number'),
      },
      {
        key: 'viewOriginalCover',
        label: t('video_card.operation.view_the_original_cover'),
      },
    ],
  },
  {
    id: 'user',
    label: t('settings.video_card_context_menu_region_user'),
    elements: [
      {
        key: 'followUser',
        label: t('settings.video_card_context_menu_follow_user'),
      },
      {
        key: 'blockUser',
        label: t('video_card.operation.block_user'),
      },
    ],
  },
  {
    id: 'other',
    label: t('settings.video_card_context_menu_region_other'),
    elements: [
      {
        key: 'customizeMenu',
        label: t('video_card.operation.customize_menu'),
      },
    ],
  },
])

function isVisible(key: VideoCardContextMenuKey) {
  return settings.value.videoCardContextMenuConfig.find((item) => item.key === key)?.visible ?? true
}

function setVisible(key: VideoCardContextMenuKey, visible: boolean) {
  const config = settings.value.videoCardContextMenuConfig.filter((item) => item.key !== key)
  settings.value.videoCardContextMenuConfig = [...config, { key, visible }]
}

function openCleanShareLinkSettings() {
  openSettings({
    menu: 'Bilibili',
    secondaryPage: 'compatibility',
    targetTitleKey: 'settings.enable_clean_share_link',
  })
}
</script>

<template>
  <VideoCardOptionGroups v-slot="{ group }" :groups="groups">
    <SettingsToggleTag
      v-for="element in group.elements"
      :key="element.key"
      :model-value="isVisible(element.key)"
      :label="element.label"
      :description="element.description"
      :icon="videoMenuIcons[element.key]"
      searchable
      @update:model-value="setVisible(element.key, $event)"
    />
  </VideoCardOptionGroups>

  <WarningNotice v-if="!settings.enableCleanShareLink" class="clean-link-notice">
    <div class="clean-link-notice__body">
      <span>{{ t('settings.video_card_context_menu_clean_link_requires_enable') }}</span>
      <Button
        type="secondary"
        size="small"
        class="clean-link-notice__action"
        @click="openCleanShareLinkSettings"
      >
        <span>{{ t('settings.video_card_context_menu_open_clean_share_link_settings') }}</span>
        <template #right>
          <i class="bew-control-icon i-tabler-chevron-right" aria-hidden="true" />
        </template>
      </Button>
    </div>
  </WarningNotice>
</template>

<style scoped lang="scss">
.clean-link-notice {
  margin-top: var(--bew-space-2);
}

.clean-link-notice__body {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2) var(--bew-space-3);
}

.clean-link-notice__action {
  flex-shrink: 0;
}
</style>
