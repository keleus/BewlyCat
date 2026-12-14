<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import type { MomentsPinnedGroup } from '~/logic/storage'
import { MAX_MOMENTS_PINNED_GROUPS, momentsPinnedGroups } from '~/logic/storage'
import api from '~/utils/api'
import type { FollowingGroup, FollowingGroupsResult } from '~/utils/followingGroups'

const toast = useToast()
const { t } = useI18n()

const groups = ref<FollowingGroup[]>([])
const loading = ref(false)
const loadFailed = ref(false)
const needLogin = ref(false)

const pinnedGroups = computed<MomentsPinnedGroup[]>({
  get: () => momentsPinnedGroups.value.slice(0, MAX_MOMENTS_PINNED_GROUPS),
  set: (value) => {
    momentsPinnedGroups.value = value.slice(0, MAX_MOMENTS_PINNED_GROUPS)
  },
})

const pinnedGroupIds = computed(() => new Set(pinnedGroups.value.map((group) => group.tagid)))
const reachedLimit = computed(() => pinnedGroups.value.length >= MAX_MOMENTS_PINNED_GROUPS)

const sortedGroups = computed(() =>
  [...groups.value].sort((a, b) => Number(a.tagid === 0) - Number(b.tagid === 0)),
)

const missingPinnedGroups = computed(() => {
  if (!groups.value.length) return []
  const availableIds = new Set(groups.value.map((group) => group.tagid))
  return pinnedGroups.value.filter((group) => !availableIds.has(group.tagid))
})

function syncPinnedGroupNames(fetchedGroups: FollowingGroup[]) {
  if (!pinnedGroups.value.length) return
  const nameById = new Map(fetchedGroups.map((group) => [group.tagid, group.name]))
  let changed = false
  const next = pinnedGroups.value.map((group) => {
    const latestName = nameById.get(group.tagid)
    if (latestName && latestName !== group.name) {
      changed = true
      return { ...group, name: latestName }
    }
    return group
  })
  if (changed) pinnedGroups.value = next
}

async function loadGroups() {
  if (loading.value) return
  loading.value = true
  loadFailed.value = false
  needLogin.value = false
  try {
    const response: FollowingGroupsResult = await api.user.getFollowingGroups()
    if (response.code === -101) {
      needLogin.value = true
      groups.value = []
      return
    }
    if (response.code !== 0 || !Array.isArray(response.data)) {
      throw new Error(response.message || 'Failed to load following groups')
    }
    groups.value = response.data
    syncPinnedGroupNames(response.data)
  } catch {
    loadFailed.value = true
  } finally {
    loading.value = false
  }
}

function toggleGroup(group: FollowingGroup) {
  if (pinnedGroupIds.value.has(group.tagid)) {
    pinnedGroups.value = pinnedGroups.value.filter((item) => item.tagid !== group.tagid)
    toast.info(t('settings.group_picker.pinned_removed', { name: group.name }))
    return
  }
  if (reachedLimit.value) {
    toast.warning(t('settings.group_picker.pinned_limit', { count: MAX_MOMENTS_PINNED_GROUPS }))
    return
  }
  pinnedGroups.value = [...pinnedGroups.value, { tagid: group.tagid, name: group.name }]
  toast.success(t('settings.group_picker.pinned_added', { name: group.name }))
}

function removePinnedGroup(tagid: number) {
  const target = pinnedGroups.value.find((group) => group.tagid === tagid)
  pinnedGroups.value = pinnedGroups.value.filter((group) => group.tagid !== tagid)
  if (target) toast.info(t('settings.group_picker.pinned_removed', { name: target.name }))
}

onMounted(() => {
  void loadGroups()
})
</script>

<template>
  <div class="pinned-groups-manager">
    <div class="pinned-groups-manager__header">
      <span class="pinned-groups-manager__count">
        {{
          t('settings.group_picker.selected_count', {
            count: pinnedGroups.length,
            max: MAX_MOMENTS_PINNED_GROUPS,
          })
        }}
      </span>
      <button
        type="button"
        class="pinned-groups-manager__refresh"
        :disabled="loading"
        @click="loadGroups"
      >
        <span
          class="bew-control-icon"
          :class="loading ? 'i-svg-spinners:ring-resize' : 'i-tabler-refresh'"
          aria-hidden="true"
        />
        {{ t('common.operation.refresh') }}
      </button>
    </div>

    <p v-if="loading && !groups.length" class="pinned-groups-manager__status" role="status">
      {{ t('common.loading') }}
    </p>
    <p v-else-if="needLogin" class="pinned-groups-manager__status">
      {{ t('common.please_log_in_first') }}
    </p>
    <div v-else-if="loadFailed && !groups.length" class="pinned-groups-manager__status">
      <span>{{ t('home.following_groups_load_failed') }}</span>
      <button type="button" class="pinned-groups-manager__retry" @click="loadGroups">
        {{ t('home.following_groups_retry') }}
      </button>
    </div>
    <div v-else-if="sortedGroups.length" class="pinned-groups-manager__list" role="group">
      <button
        v-for="group in sortedGroups"
        :key="group.tagid"
        type="button"
        class="pinned-groups-manager__item"
        :class="{
          'is-selected': pinnedGroupIds.has(group.tagid),
          'is-disabled': !pinnedGroupIds.has(group.tagid) && reachedLimit,
        }"
        :aria-pressed="pinnedGroupIds.has(group.tagid)"
        :aria-disabled="!pinnedGroupIds.has(group.tagid) && reachedLimit"
        @click="toggleGroup(group)"
      >
        <span
          class="pinned-groups-manager__icon"
          :class="group.tagid === -10 ? 'i-mingcute:star-fill' : 'i-mingcute:folder-2-line'"
          aria-hidden="true"
        />
        <span class="pinned-groups-manager__info">
          <strong>{{ group.name }}</strong>
          <small>{{ t('settings.group_picker.member_count', { count: group.count }) }}</small>
        </span>
        <span
          class="pinned-groups-manager__check"
          :class="pinnedGroupIds.has(group.tagid) ? 'i-tabler-pin-filled' : 'i-tabler-pin'"
          aria-hidden="true"
        />
      </button>
    </div>
    <p v-else class="pinned-groups-manager__status">
      {{ t('settings.group_picker.empty') }}
    </p>

    <div v-if="missingPinnedGroups.length" class="pinned-groups-manager__missing">
      <article v-for="group in missingPinnedGroups" :key="group.tagid">
        <span class="pinned-groups-manager__info">
          <strong>{{ group.name }}</strong>
          <small>{{ t('settings.group_picker.group_unavailable') }}</small>
        </span>
        <button
          type="button"
          class="pinned-groups-manager__remove"
          :aria-label="t('settings.group_picker.remove_pinned', { name: group.name })"
          :title="t('settings.group_picker.remove_pinned_title')"
          @click="removePinnedGroup(group.tagid)"
        >
          <span class="bew-control-icon i-tabler-trash" aria-hidden="true" />
        </button>
      </article>
    </div>
  </div>
</template>

<style scoped lang="scss">
.pinned-groups-manager {
  width: 100%;
}

.pinned-groups-manager__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--bew-space-2);
  margin-bottom: var(--bew-space-3);
}

.pinned-groups-manager__count {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.pinned-groups-manager__refresh,
.pinned-groups-manager__retry {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-1);
  padding: var(--bew-space-1) var(--bew-space-2);
  border: 0;
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-caption);
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover:not(:disabled) {
    color: var(--bew-text-1);
    background: var(--bew-fill-2);
  }

  &:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
}

.pinned-groups-manager__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: var(--bew-space-2);
}

.pinned-groups-manager__item {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
  min-width: 0;
  padding: var(--bew-space-2) var(--bew-space-3);
  border: 1px solid transparent;
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-1);
  text-align: left;
  cursor: pointer;
  transition:
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    border-color var(--bew-duration-fast) var(--bew-ease-standard),
    color var(--bew-duration-fast) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover:not(.is-disabled, .is-selected) {
    background: var(--bew-fill-2);
  }

  &.is-selected {
    border-color: var(--bew-flat-tag-border, var(--bew-theme-color));
    background: var(--bew-flat-selection-bg, var(--bew-theme-color-10));

    .pinned-groups-manager__info strong,
    .pinned-groups-manager__icon,
    .pinned-groups-manager__check {
      color: var(--bew-flat-selection-color, var(--bew-theme-color));
    }
  }

  &.is-disabled {
    opacity: 0.5;
  }
}

.pinned-groups-manager__icon {
  width: var(--bew-icon-size-md);
  height: var(--bew-icon-size-md);
  flex: 0 0 auto;
  font-size: var(--bew-icon-size-md);
  color: var(--bew-text-2);
}

.pinned-groups-manager__info {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;

  strong,
  small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  strong {
    color: var(--bew-text-1);
    font-size: var(--bew-font-size-control);
    font-weight: var(--bew-font-weight-medium);
    line-height: var(--bew-line-height-control);
  }

  small {
    color: var(--bew-text-3);
    font-size: var(--bew-font-size-caption);
    line-height: var(--bew-line-height-caption);
  }
}

.pinned-groups-manager__check {
  width: var(--bew-icon-size-sm);
  height: var(--bew-icon-size-sm);
  flex: 0 0 auto;
  font-size: var(--bew-icon-size-sm);
  color: var(--bew-text-3);
}

.pinned-groups-manager__status {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  margin: 0;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.pinned-groups-manager__missing {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
  gap: var(--bew-space-2);
  margin-top: var(--bew-space-2);

  article {
    display: flex;
    align-items: center;
    gap: var(--bew-space-2);
    padding: var(--bew-space-2) var(--bew-space-3);
    border: 1px dashed var(--bew-border-color);
    border-radius: var(--bew-interactive-radius);
    background: var(--bew-fill-1);
  }
}

.pinned-groups-manager__remove {
  display: grid;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: var(--bew-interactive-radius);
  color: var(--bew-text-3);
  background: transparent;
  place-items: center;
  cursor: pointer;

  &:hover {
    color: var(--bew-error-color);
    background: var(--bew-error-color-10);
  }
}
</style>
