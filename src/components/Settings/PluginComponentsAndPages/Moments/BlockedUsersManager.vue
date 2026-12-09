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
  return normalized ? `${normalized}@64w_64h_1c.webp` : ''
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
    <UserSearchPicker :select="addUser" :exclude="blockedUserMids" />
    <div v-if="blockedUsers.length" class="blocked-users-manager__list">
      <article v-for="user in blockedUsers" :key="user.mid">
        <img v-if="user.face" :src="avatarUrl(user.face)" :alt="user.name" />
        <span v-else class="blocked-users-manager__avatar-fallback" aria-hidden="true">
          <span i-tabler-user />
        </span>
        <span class="blocked-users-manager__info">
          <strong>{{ user.name }}</strong>
          <small>UID {{ user.mid }}</small>
        </span>
        <button
          type="button"
          :aria-label="t('settings.up_picker.remove_blocked', { name: user.name })"
          :title="t('settings.up_picker.remove_blocked_title')"
          @click="removeUser(user.mid)"
        >
          <span i-tabler-trash />
        </button>
      </article>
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
.blocked-users-manager__list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: var(--bew-space-2);
  margin-top: var(--bew-space-4);
}
.blocked-users-manager__list article {
  display: flex;
  align-items: center;
  gap: var(--bew-space-3);
  min-width: 0;
  padding: var(--bew-space-2);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
}
.blocked-users-manager__list img,
.blocked-users-manager__avatar-fallback {
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  border-radius: 50%;
}
.blocked-users-manager__list img {
  object-fit: cover;
}
.blocked-users-manager__avatar-fallback {
  display: grid;
  place-items: center;
  background: var(--bew-fill-2);
  color: var(--bew-text-3);
}
.blocked-users-manager__info {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
}
.blocked-users-manager__info strong,
.blocked-users-manager__info small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.blocked-users-manager__info strong {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  line-height: var(--bew-line-height-body);
}
.blocked-users-manager__info small,
.blocked-users-manager__empty {
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}
.blocked-users-manager__list button {
  display: grid;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: var(--bew-interactive-radius);
  color: var(--bew-text-3);
  background: transparent;
  place-items: center;
  cursor: pointer;
}
.blocked-users-manager__list button:hover {
  color: var(--bew-error-color);
  background: var(--bew-error-color-10);
}
.blocked-users-manager__empty {
  margin: var(--bew-space-3) 0 0;
}
</style>
