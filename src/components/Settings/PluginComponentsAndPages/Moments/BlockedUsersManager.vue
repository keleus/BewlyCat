<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import { settings } from '~/logic'
import type { MomentsBlockedUser } from '~/logic/storage'
import { normalizeMomentsBlockedUsers } from '~/utils/momentsBlockedUsers'

import UserSearchPicker from '../../components/UserSearchPicker.vue'
import type { UserSearchCandidate } from '../../types'

const toast = useToast()
const { t } = useI18n()

const blockedUsers = computed<MomentsBlockedUser[]>({
  get: () => normalizeMomentsBlockedUsers(settings.value.momentsBlockedUsers),
  set: (value) => {
    settings.value.momentsBlockedUsers = normalizeMomentsBlockedUsers(value)
  },
})

const blockedUserMids = computed(() => blockedUsers.value.map((user) => user.mid))

function avatarUrl(url = '') {
  const normalized = url.replace(/^http:/, 'https:').replace(/@[^/]*$/, '')
  return normalized ? `${normalized}@48w_48h_1c.webp` : ''
}

function addUser(user: UserSearchCandidate) {
  if (blockedUserMids.value.includes(user.mid)) return t('settings.up_picker.blocked_already')

  blockedUsers.value = [...blockedUsers.value, { mid: user.mid, name: user.name, face: user.face }]
  toast.success(t('settings.up_picker.blocked_added', { name: user.name }))
}

function removeUser(mid: string) {
  const user = blockedUsers.value.find((item) => item.mid === mid)
  blockedUsers.value = blockedUsers.value.filter((item) => item.mid !== mid)
  if (user) toast.info(t('settings.up_picker.blocked_removed', { name: user.name }))
}
</script>

<template>
  <div class="blocked-users-manager">
    <UserSearchPicker size="small" :select="addUser" :exclude="blockedUserMids" />
    <div v-if="blockedUsers.length" class="blocked-users-manager__chips">
      <span v-for="user in blockedUsers" :key="user.mid" class="blocked-users-manager__chip">
        <img v-if="user.face" :src="avatarUrl(user.face)" :alt="user.name" />
        <span v-else class="blocked-users-manager__avatar-fallback" aria-hidden="true">
          <span i-tabler-user />
        </span>
        <span class="blocked-users-manager__name" :title="`${user.name} (UID ${user.mid})`">
          {{ user.name }}
        </span>
        <button
          type="button"
          class="blocked-users-manager__remove"
          :aria-label="t('settings.up_picker.remove_blocked', { name: user.name })"
          :title="t('settings.up_picker.remove_blocked_title')"
          @click="removeUser(user.mid)"
        >
          <span class="bew-control-icon i-tabler-x" aria-hidden="true" />
        </button>
      </span>
    </div>
    <p v-else class="blocked-users-manager__empty">
      {{ t('settings.up_picker.blocked_empty') }}
    </p>
  </div>
</template>

<style scoped lang="scss">
.blocked-users-manager {
  width: 100%;
}

.blocked-users-manager__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
  margin-top: var(--bew-space-3);
}

.blocked-users-manager__chip {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-1);
  max-width: 100%;
  padding: 2px var(--bew-space-1) 2px var(--bew-space-1);
  border: 1px solid color-mix(in oklab, var(--bew-border-color), transparent 35%);
  border-radius: var(--bew-radius-full);
  background: var(--bew-fill-1);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);

  img,
  .blocked-users-manager__avatar-fallback {
    width: 20px;
    height: 20px;
    flex-shrink: 0;
    border-radius: 50%;
  }

  img {
    object-fit: cover;
  }
}

.blocked-users-manager__avatar-fallback {
  display: inline-grid;
  place-items: center;
  background: var(--bew-fill-2);
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
}

.blocked-users-manager__name {
  overflow: hidden;
  max-width: 140px;
  padding-inline: var(--bew-space-0-5);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.blocked-users-manager__remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--bew-text-3);
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    color: var(--bew-error-color);
    background: var(--bew-error-color-10);
  }
}

.blocked-users-manager__empty {
  margin: var(--bew-space-2) 0 0;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}
</style>
