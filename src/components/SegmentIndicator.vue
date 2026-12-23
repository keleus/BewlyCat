<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { useSegmentIndicator } from '~/composables/useSegmentIndicator'

const props = withDefaults(
  defineProps<{
    activeKey: unknown
    white?: boolean
  }>(),
  {
    white: false,
  },
)

const indicatorRef = ref<HTMLElement | null>(null)
const containerRef = ref<HTMLElement | null>(null)

// The indicator is always a direct child of the measured segmented-control
// container. Resolve it here so callers never repeat ref/composable wiring.
onMounted(() => {
  containerRef.value = indicatorRef.value?.parentElement ?? null
})

const { indicatorStyle, animated, updateIndicator } = useSegmentIndicator({
  containerRef,
  activeKey: () => props.activeKey,
})

defineExpose({
  updateIndicator,
})
</script>

<template>
  <div
    ref="indicatorRef"
    class="bew-segment-indicator"
    :class="{
      'bew-segment-indicator--animated': animated,
      'bew-segment-indicator--white': white,
    }"
    :style="indicatorStyle"
    aria-hidden="true"
  />
</template>
