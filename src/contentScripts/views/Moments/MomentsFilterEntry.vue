<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import HeaderFilterPopover from '~/components/HeaderFilterPopover.vue'
import Input from '~/components/Input.vue'
import Radio from '~/components/Radio.vue'
import SettingsToggleTag from '~/components/Settings/components/SettingsToggleTag.vue'
import UserSearchPicker from '~/components/Settings/components/UserSearchPicker.vue'
import type { UserSearchCandidate } from '~/components/Settings/types'
import { useBewlyApp } from '~/composables/useAppProvider'
import type { MomentTypeFilterSetting } from '~/constants/momentFilters'
import { MOMENT_TYPE_FILTER_OPTIONS } from '~/constants/momentFilters'
import { settings } from '~/logic'
import type { MomentsBlockedUser } from '~/logic/storage'
import { normalizeMomentsBlockedUsers } from '~/utils/momentsBlockedUsers'

type MomentFilterDraft = Record<MomentTypeFilterSetting, boolean> & {
  momentsEnableKeywordFilter: boolean
  momentsBlockedKeywords: string
  momentsBlockedUsers: MomentsBlockedUser[]
}

const { t } = useI18n()
const { openSettings } = useBewlyApp()

function readDraft(): MomentFilterDraft {
  const draft = {
    momentsEnableKeywordFilter: settings.value.momentsEnableKeywordFilter,
    momentsBlockedKeywords: settings.value.momentsBlockedKeywords,
    momentsBlockedUsers: normalizeMomentsBlockedUsers(settings.value.momentsBlockedUsers),
  } as MomentFilterDraft
  for (const option of MOMENT_TYPE_FILTER_OPTIONS)
    draft[option.setting] = settings.value[option.setting]
  return draft
}

// 动态页在任一过滤设置变化时立即重新加载；面板内先改草稿，关闭时一次写回，只触发一次重新加载。
const draft = reactive<MomentFilterDraft>(readDraft())

const draftBlockedUserMids = computed(() => draft.momentsBlockedUsers.map((user) => user.mid))

const activeCount = computed(
  () =>
    [
      ...MOMENT_TYPE_FILTER_OPTIONS.map((option) => settings.value[option.setting]),
      settings.value.momentsEnableKeywordFilter &&
        settings.value.momentsBlockedKeywords.trim() !== '',
      normalizeMomentsBlockedUsers(settings.value.momentsBlockedUsers).length > 0,
    ].filter(Boolean).length,
)

const triggerLabel = computed(() =>
  activeCount.value
    ? t('moments.filter_panel.entry_active', { count: activeCount.value })
    : t('moments.filter_panel.entry'),
)

function avatarUrl(url = '') {
  const normalized = url.replace(/^http:/, 'https:').replace(/@[^/]*$/, '')
  return normalized ? `${normalized}@48w_48h_1c.webp` : ''
}

function addBlockedUser(user: UserSearchCandidate) {
  if (draftBlockedUserMids.value.includes(user.mid)) return t('settings.up_picker.blocked_already')
  draft.momentsBlockedUsers = [
    ...draft.momentsBlockedUsers,
    { mid: user.mid, name: user.name, face: user.face },
  ]
}

function removeBlockedUser(mid: string) {
  draft.momentsBlockedUsers = draft.momentsBlockedUsers.filter((user) => user.mid !== mid)
}

function handleOpen() {
  Object.assign(draft, readDraft())
}

function hasBlockedUsersChanged() {
  const current = normalizeMomentsBlockedUsers(settings.value.momentsBlockedUsers)
  if (current.length !== draft.momentsBlockedUsers.length) return true
  return current.some((user, index) => user.mid !== draft.momentsBlockedUsers[index]?.mid)
}

function handleClose() {
  const scalarChanged = (Object.keys(draft) as (keyof MomentFilterDraft)[]).some(
    (key) => key !== 'momentsBlockedUsers' && draft[key] !== settings.value[key],
  )
  const blockedUsersChanged = hasBlockedUsersChanged()
  if (scalarChanged || blockedUsersChanged) {
    settings.value = {
      ...settings.value,
      ...draft,
      momentsBlockedUsers: normalizeMomentsBlockedUsers(draft.momentsBlockedUsers),
    }
  }
}

function openFilterSettings(close: () => void) {
  close()
  openSettings({
    menu: 'BewlyPages',
    secondaryPage: 'moments',
    targetTitleKey: 'settings.group_moments_filters',
  })
}
</script>

<template>
  <HeaderFilterPopover
    :label="triggerLabel"
    :title="t('settings.group_moments_filters')"
    :active="activeCount > 0"
    @open="handleOpen"
    @close="handleClose"
  >
    <template #actions="{ close }">
      <button type="button" class="header-filter-link" @click="openFilterSettings(close)">
        {{ t('moments.filter_panel.more_settings') }}
      </button>
    </template>

    <div class="header-filter-section">
      <div class="header-filter-item">
        <span class="header-filter-caption">{{ t('moments.filter_panel.shown_types') }}</span>
        <div
          class="moments-filter-tags"
          role="group"
          :aria-label="t('settings.moments_filtered_types')"
        >
          <SettingsToggleTag
            v-for="option in MOMENT_TYPE_FILTER_OPTIONS"
            :key="option.setting"
            v-model="draft[option.setting]"
            :label="t(option.labelKey)"
            :icon="option.icon"
            inverted
            :show-state-icon="false"
          />
        </div>
      </div>
    </div>

    <div class="header-filter-section">
      <div class="header-filter-item">
        <Radio
          v-model="draft.momentsEnableKeywordFilter"
          class="header-filter-switch"
          :label="t('settings.moments_keyword_filter')"
        />
        <Input
          v-if="draft.momentsEnableKeywordFilter"
          v-model="draft.momentsBlockedKeywords"
          size="small"
          :placeholder="t('settings.moments_keyword_filter_placeholder')"
          :aria-label="t('settings.moments_keyword_filter')"
        />
      </div>
    </div>

    <div class="header-filter-section">
      <div class="header-filter-item">
        <span class="header-filter-caption">{{ t('settings.moments_blocked_users') }}</span>
        <UserSearchPicker size="small" :select="addBlockedUser" :exclude="draftBlockedUserMids" />
        <div v-if="draft.momentsBlockedUsers.length" class="moments-blocked-users">
          <span
            v-for="user in draft.momentsBlockedUsers"
            :key="user.mid"
            class="moments-blocked-users__chip"
          >
            <img v-if="user.face" :src="avatarUrl(user.face)" :alt="user.name" />
            <span class="moments-blocked-users__name" :title="`${user.name} (UID ${user.mid})`">{{
              user.name
            }}</span>
            <button
              type="button"
              class="moments-blocked-users__remove"
              :aria-label="t('settings.up_picker.remove_blocked', { name: user.name })"
              @click="removeBlockedUser(user.mid)"
            >
              <span i-tabler-x aria-hidden="true" />
            </button>
          </span>
        </div>
      </div>
      <p class="header-filter-caption">
        {{ t('moments.filter_panel.apply_hint') }}
      </p>
    </div>
  </HeaderFilterPopover>
</template>

<style scoped lang="scss">
.moments-filter-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
}

.moments-blocked-users {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-1);
}

.moments-blocked-users__chip {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-1);
  max-width: 100%;
  padding: 2px var(--bew-space-1) 2px 3px;
  border-radius: var(--bew-radius-full);
  background: var(--bew-fill-1);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);

  img {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    object-fit: cover;
    flex-shrink: 0;
  }
}

.moments-blocked-users__name {
  overflow: hidden;
  max-width: 120px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.moments-blocked-users__remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--bew-text-3);
  cursor: pointer;

  &:hover {
    color: var(--bew-error-color);
    background: var(--bew-error-color-10);
  }
}
</style>
