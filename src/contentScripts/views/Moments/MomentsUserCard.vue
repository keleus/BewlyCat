<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { numFormatter } from '~/utils/dataFormatter'

import type { MomentsPortalUser } from './momentsWidgets'
import { getSidebarAvatarUrl } from './momentsWidgets'

defineProps<{ portalUser: MomentsPortalUser | null }>()
const { t } = useI18n()
</script>

<template>
  <article
    class="moments-user-card"
    :aria-label="t('moments.user_info')"
    data-layout-edit-target="moments-sidebar-user-card"
    data-layout-settings-menu="BewlyPages"
    data-layout-settings-page="moments"
    data-layout-settings-title-key="settings.moments_show_user_card"
  >
    <a
      v-if="portalUser"
      class="moments-user-card__profile"
      :href="`https://space.bilibili.com/${portalUser.mid}`"
      target="_blank"
      rel="noopener noreferrer"
    >
      <img :src="getSidebarAvatarUrl(portalUser.face)" :alt="portalUser.name" />
      <span class="moments-user-card__identity">
        <strong :style="{ color: portalUser.vip?.nickname_color || undefined }">{{
          portalUser.name
        }}</strong>
        <span class="moments-user-card__badges">
          <em v-if="portalUser.vip?.status === 1 && portalUser.vip.label?.text">{{
            portalUser.vip.label.text
          }}</em>
          <i v-if="portalUser.level_info?.current_level"
            >LV{{ portalUser.level_info.current_level }}</i
          >
        </span>
      </span>
    </a>
    <div v-if="portalUser" class="moments-user-card__stats">
      <a
        class="moments-user-card__stat"
        :href="`https://space.bilibili.com/${portalUser.mid}/fans/follow`"
        :title="`${portalUser.following}`"
        target="_blank"
        rel="noopener noreferrer"
      >
        <strong>{{ numFormatter(portalUser.following) }}</strong>
        <small>{{ t('moments.following') }}</small>
      </a>
      <a
        class="moments-user-card__stat"
        :href="`https://space.bilibili.com/${portalUser.mid}/fans/fans`"
        :title="`${portalUser.follower}`"
        target="_blank"
        rel="noopener noreferrer"
      >
        <strong>{{ numFormatter(portalUser.follower) }}</strong>
        <small>{{ t('moments.followers') }}</small>
      </a>
      <a
        class="moments-user-card__stat"
        :href="`https://space.bilibili.com/${portalUser.mid}/dynamic`"
        :title="`${portalUser.dyns}`"
        target="_blank"
        rel="noopener noreferrer"
      >
        <strong>{{ numFormatter(portalUser.dyns) }}</strong>
        <small>{{ t('moments.posts') }}</small>
      </a>
    </div>
    <div v-else class="moments-sidebar-editor-placeholder">
      {{ $t('settings.moments_show_user_card') }}
    </div>
  </article>
</template>

<style scoped lang="scss">
.moments-user-card {
  overflow: hidden;
  border-radius: var(--bew-panel-radius);
  background: var(--bew-elevated);
  padding: var(--bew-space-3) var(--bew-space-4);
}
.moments-sidebar-editor-placeholder {
  display: flex;
  min-height: 72px;
  align-items: center;
  justify-content: center;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);
  text-align: center;
}
.moments-user-card__profile {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
  color: inherit;
  text-decoration: none;
}
.moments-user-card__profile > img {
  flex: 0 0 auto;
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: var(--bew-fill-1);
  object-fit: cover;
}
.moments-user-card__identity {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--bew-space-2);
}
.moments-user-card__identity > strong {
  overflow: hidden;
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-heading);
  font-weight: var(--bew-font-weight-medium);
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-user-card__profile:hover .moments-user-card__identity > strong {
  color: var(--bew-theme-color);
}
.moments-user-card__badges {
  display: flex;
  align-items: center;
  gap: var(--bew-space-1);
}
.moments-user-card__badges em,
.moments-user-card__badges i {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 var(--bew-space-1);
  border-radius: var(--bew-radius-half);
  font-size: var(--bew-font-size-caption);
  font-style: normal;
  font-weight: var(--bew-font-weight-bold);
  line-height: var(--bew-line-height-caption);
}
.moments-user-card__badges em {
  color: #fff;
  background: var(--bew-bili-pink);
}
.moments-user-card__badges i {
  color: var(--bew-bili-pink);
  border: 1px solid currentcolor;
}
// 统计区对齐 UserPanelPop 的 channel-info-item：竖线分隔、hover 变主题色、可跳转
.moments-user-card__stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--bew-space-2);
  margin-top: var(--bew-space-3);
}
.moments-user-card__stat {
  display: flex;
  min-width: 0;
  flex-direction: column;
  align-items: center;
  gap: var(--bew-space-1);
  color: inherit;
  text-decoration: none;
}
.moments-user-card__stat:hover strong,
.moments-user-card__stat:hover small {
  color: var(--bew-theme-color);
}
.moments-user-card__stat strong {
  overflow: hidden;
  max-width: 100%;
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-heading);
  font-weight: var(--bew-font-weight-semibold);
  text-overflow: ellipsis;
  transition: color var(--bew-duration-normal) var(--bew-ease-standard);
}
.moments-user-card__stat small {
  color: var(--bew-text-2);
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-caption);
  transition: color var(--bew-duration-normal) var(--bew-ease-standard);
}
</style>
