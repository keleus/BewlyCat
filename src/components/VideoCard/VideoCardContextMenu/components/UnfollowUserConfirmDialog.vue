<script setup lang="ts">
import type { Video } from '~/components/VideoCard/types'
import WarningNotice from '~/components/WarningNotice.vue'

const props = defineProps<{
  modelValue: boolean
  video: Pick<Video, 'author'>
}>()

const emit = defineEmits<{
  (event: 'confirm'): void
  (event: 'close'): void
}>()

const showDialog = defineModel<boolean>()

const authorName = computed(() => {
  if (Array.isArray(props.video.author)) {
    return props.video.author[0]?.name || ''
  }
  return props.video.author?.name || ''
})

function handleConfirm() {
  // Only notify parent — Dialog closes itself and then emits @close.
  // Setting v-if false here races Teleport/Transition and can throw insertBefore.
  emit('confirm')
}

function handleClose() {
  showDialog.value = false
  emit('close')
}
</script>

<template>
  <Dialog
    v-if="showDialog"
    :title="$t('video_card.unfollow_user_confirm.title')"
    width="420px"
    append-to-bewly-body
    @close="handleClose"
    @confirm="handleConfirm"
  >
    <div flex="~ col gap-4">
      <p text="$bew-text-1">
        {{ $t('video_card.unfollow_user_confirm.message', { name: authorName }) }}
      </p>
      <WarningNotice>
        {{ $t('video_card.unfollow_user_confirm.warning') }}
      </WarningNotice>
    </div>
  </Dialog>
</template>
