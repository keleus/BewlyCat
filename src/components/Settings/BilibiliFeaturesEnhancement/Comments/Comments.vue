<script lang="ts" setup>
import { useI18n } from 'vue-i18n'

import { settings } from '~/logic'
import type { CommentReplyPaginationMode, CommentReplyTreeMode } from '~/logic/storage'
import {
  COMMENT_REPLY_TREE_CONTAINER_MAX_HEIGHT,
  COMMENT_REPLY_TREE_CONTAINER_MIN_HEIGHT,
} from '~/logic/storage'

import SettingsGrid from '../../components/SettingsGrid.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSelectRow from '../../components/SettingsSelectRow.vue'
import SettingsSliderRow from '../../components/SettingsSliderRow.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import CommentAiFilterSettings from './CommentAiFilterSettings.vue'
import CommentStaticFilterSettings from './CommentStaticFilterSettings.vue'

const { t } = useI18n()

type CommentToggleSetting = 'showIPLocation' | 'showSex' | 'showCommentHostTag'

interface CommentToggleOption {
  setting: CommentToggleSetting
  label: string
  description: string
  icon: string
}

const commentToggleOptions = computed<CommentToggleOption[]>(() => [
  {
    setting: 'showIPLocation',
    label: t('settings.show_ip_location'),
    description: t('settings.show_ip_location_desc'),
    icon: 'i-tabler-map-pin',
  },
  {
    setting: 'showSex',
    label: t('settings.show_sex'),
    description: t('settings.show_sex_desc'),
    icon: 'i-tabler-gender-bigender',
  },
  {
    setting: 'showCommentHostTag',
    label: t('settings.show_comment_host_tag'),
    description: t('settings.show_comment_host_tag_desc'),
    icon: 'i-tabler-user-star',
  },
])

const commentReplyTreeModeOptions = computed<{ label: string; value: CommentReplyTreeMode }[]>(
  () => [
    {
      label: t('settings.comment_reply_tree_mode.line_collapse_main'),
      value: 'lineCollapseMain',
    },
    {
      label: t('settings.comment_reply_tree_mode.line_keep_main'),
      value: 'lineKeepMain',
    },
    {
      label: t('settings.comment_reply_tree_mode.indent_only'),
      value: 'indentOnly',
    },
  ],
)

const commentReplyPaginationModeOptions = computed<
  { label: string; value: CommentReplyPaginationMode }[]
>(() => [
  {
    label: t('settings.comment_reply_pagination_mode.load_more'),
    value: 'loadMore',
  },
  {
    label: t('settings.comment_reply_pagination_mode.pagination'),
    value: 'pagination',
  },
])
</script>

<template>
  <SettingsItemGroup :title="$t('settings.group_comments')">
    <SettingsGrid role="group" :aria-label="$t('settings.group_comments')">
      <SettingsSwitch
        v-for="option in commentToggleOptions"
        :key="option.setting"
        v-model="settings[option.setting]"
        :title="option.label"
        :desc="option.description"
        :icon="option.icon"
      />
    </SettingsGrid>

    <SettingsSwitch
      :title="$t('settings.enable_comment_reply_tree_display')"
      :desc="$t('settings.enable_comment_reply_tree_display_desc')"
      v-model="settings.enableCommentReplyTreeDisplay"
    >
      <template v-if="settings.enableCommentReplyTreeDisplay" #bottom>
        <div class="reply-options">
          <SettingsSelectRow
            v-model="settings.commentReplyTreeMode"
            :title="$t('settings.comment_reply_tree_mode.title')"
            :desc="$t('settings.comment_reply_tree_mode.desc')"
            :options="commentReplyTreeModeOptions"
          />
          <SettingsSelectRow
            v-model="settings.commentReplyPaginationMode"
            :title="$t('settings.comment_reply_pagination_mode.title')"
            :desc="$t('settings.comment_reply_pagination_mode.desc')"
            :options="commentReplyPaginationModeOptions"
          />
          <SettingsSwitch
            v-model="settings.enableCommentReplyTreeContainer"
            :title="$t('settings.enable_comment_reply_tree_container')"
            :desc="$t('settings.enable_comment_reply_tree_container_desc')"
          >
            <template v-if="settings.enableCommentReplyTreeContainer" #bottom>
              <SettingsSliderRow
                v-model="settings.commentReplyTreeContainerHeight"
                :title="$t('settings.comment_reply_tree_container_height')"
                :desc="$t('settings.comment_reply_tree_container_height_desc')"
                :min="COMMENT_REPLY_TREE_CONTAINER_MIN_HEIGHT"
                :max="COMMENT_REPLY_TREE_CONTAINER_MAX_HEIGHT"
                editable
                unit="px"
              />
            </template>
          </SettingsSwitch>
        </div>
      </template>
    </SettingsSwitch>

    <SettingsSwitch
      :title="$t('settings.adjust_comment_image_height')"
      :desc="$t('settings.adjust_comment_image_height_desc')"
      v-model="settings.adjustCommentImageHeight"
    />

    <SettingsGrid>
      <SettingsSwitch
        :title="$t('settings.hide_comment_image_scrollbar')"
        :desc="$t('settings.hide_comment_image_scrollbar_desc')"
        v-model="settings.hideCommentImageScrollbar"
      />

      <SettingsSwitch
        :title="$t('settings.image_viewer_close_at_bottom')"
        :desc="$t('settings.image_viewer_close_at_bottom_desc')"
        v-model="settings.imageViewerCloseAtBottom"
      />
    </SettingsGrid>
  </SettingsItemGroup>

  <CommentStaticFilterSettings />

  <CommentAiFilterSettings />
</template>

<style lang="scss" scoped>
.reply-options {
  border-top: 1px solid var(--bew-border-color);
  padding-inline-start: var(--bew-space-4);

  > :deep(.b-settings-item:last-child) {
    padding-bottom: 0;
  }

  :deep(.settings-slider) {
    padding-block: 0;
  }
}
</style>
