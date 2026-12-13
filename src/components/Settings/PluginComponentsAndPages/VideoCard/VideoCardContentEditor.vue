<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { settings } from '~/logic'

import SettingsToggleTag from '../../components/SettingsToggleTag.vue'
import VideoCardOptionGroups from './VideoCardOptionGroups.vue'

const { t } = useI18n()

type ContentSettingKey =
  | 'showVideoCardAuthorAvatar'
  | 'showVideoCardAuthorName'
  | 'showVideoCardCategory'
  | 'showVideoCardVideoTag'
  | 'showVideoCardRecommendTag'
  | 'showVideoCardPublishTime'
  | 'showVideoCardViewCount'
  | 'showVideoCardDanmakuCount'
  | 'showVideoCardLikeCount'
  | 'showVideoCardDuration'
  | 'showVideoCardWatchLater'
  | 'showVideoCardMoreButton'
  | 'showVideoWatchedBadge'

interface ContentElement {
  setting: ContentSettingKey
  shortLabel?: string
  label: string
  icon: string
}

interface ContentGroup {
  id: string
  label: string
  elements: ContentElement[]
}

const groups = computed<ContentGroup[]>(() => [
  {
    id: 'stats',
    label: t('settings.video_card_content_region_stats'),
    elements: [
      {
        setting: 'showVideoCardViewCount',
        label: t('settings.show_video_card_view_count'),
        shortLabel: t('settings.video_card_content_label.view_count'),
        icon: 'i-mingcute:play-circle-line',
      },
      {
        setting: 'showVideoCardDanmakuCount',
        label: t('settings.show_video_card_danmaku_count'),
        shortLabel: t('settings.video_card_content_label.danmaku_count'),
        icon: 'i-mingcute:danmaku-line',
      },
      {
        setting: 'showVideoCardLikeCount',
        label: t('settings.show_video_card_like_count'),
        shortLabel: t('settings.video_card_content_label.like_count'),
        icon: 'i-mingcute:thumb-up-2-line',
      },
      {
        setting: 'showVideoCardDuration',
        label: t('settings.show_video_card_duration'),
        shortLabel: t('settings.video_card_content_label.duration'),
        icon: 'i-mingcute:time-line',
      },
    ],
  },
  {
    id: 'tags',
    label: t('settings.video_card_content_region_tags'),
    elements: [
      {
        setting: 'showVideoCardPublishTime',
        label: t('settings.show_video_card_publish_time'),
        shortLabel: t('settings.video_card_content_label.publish_time'),
        icon: 'i-mingcute:calendar-time-add-line',
      },
      {
        setting: 'showVideoCardCategory',
        label: t('settings.show_video_card_category'),
        shortLabel: t('settings.video_card_content_label.category'),
        icon: 'i-mingcute:classify-2-line',
      },
      {
        setting: 'showVideoCardVideoTag',
        label: t('settings.show_video_card_video_tag'),
        shortLabel: t('settings.video_card_content_label.video_tag'),
        icon: 'i-mingcute:tag-line',
      },
      {
        setting: 'showVideoCardRecommendTag',
        label: t('settings.show_video_card_recommend_tag'),
        shortLabel: t('settings.video_card_content_label.recommend_tag'),
        icon: 'i-mingcute:sparkles-line',
      },
    ],
  },
  {
    id: 'other',
    label: t('settings.video_card_content_region_other'),
    elements: [
      {
        setting: 'showVideoCardAuthorAvatar',
        label: t('settings.show_video_card_author_avatar'),
        shortLabel: t('settings.video_card_content_label.author_avatar'),
        icon: 'i-mingcute:user-4-line',
      },
      {
        setting: 'showVideoCardAuthorName',
        label: t('settings.show_video_card_author_name'),
        shortLabel: t('settings.video_card_content_label.author_name'),
        icon: 'i-mingcute:edit-3-line',
      },
      {
        setting: 'showVideoWatchedBadge',
        label: t('settings.show_video_watched_badge'),
        icon: 'i-mingcute:eye-2-line',
      },
      {
        setting: 'showVideoCardWatchLater',
        label: t('settings.show_video_card_watch_later'),
        shortLabel: t('settings.video_card_content_label.watch_later'),
        icon: 'i-mingcute:carplay-line',
      },
      {
        setting: 'showVideoCardMoreButton',
        label: t('settings.show_video_card_more_button'),
        shortLabel: t('settings.video_card_content_label.more_button'),
        icon: 'i-mingcute:more-2-line',
      },
    ],
  },
])
</script>

<template>
  <VideoCardOptionGroups v-slot="{ group }" :groups="groups" class="card-content-options">
    <SettingsToggleTag
      v-for="element in group.elements"
      :key="element.setting"
      v-model="settings[element.setting]"
      :label="element.label"
      :short-label="element.shortLabel"
      :icon="element.icon"
      searchable
    />
  </VideoCardOptionGroups>
</template>

<style scoped lang="scss">
.card-content-options {
  border-bottom: 1px solid var(--bew-border-color);
}
</style>
