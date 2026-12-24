<script setup lang="ts">
import SettingsSearchContainer from './SettingsSearchContainer.vue'

const props = defineProps<{
  title: string
  fieldTitle: string
  secondaryFieldTitle?: string
  switchTitle: string
}>()

const hasSecondaryField = computed(() => Boolean(props.secondaryFieldTitle))
</script>

<template>
  <SettingsSearchContainer
    class="control-list"
    :class="{ 'control-list--two-fields': hasSecondaryField }"
    role="group"
    :aria-label="title"
  >
    <div class="control-list__head" aria-hidden="true">
      <span>{{ title }}</span>
      <span>{{ fieldTitle }}</span>
      <span v-if="hasSecondaryField">{{ secondaryFieldTitle }}</span>
      <span>{{ switchTitle }}</span>
    </div>
    <slot />
  </SettingsSearchContainer>
</template>

<style scoped lang="scss">
.control-list {
  container-type: inline-size;
  --control-list-columns: minmax(0, 1fr) 160px 44px;
}

.control-list--two-fields {
  --control-list-columns: minmax(0, 1fr) 160px 148px 44px;
}

.control-list__head {
  display: grid;
  grid-template-columns: var(--control-list-columns);
  gap: var(--bew-space-4);
  padding-block: var(--bew-space-3) var(--bew-space-2);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-control);
  overflow-wrap: anywhere;

  > :last-child {
    text-align: center;
  }
}

@container (width < 560px) {
  .control-list--two-fields .control-list__head {
    display: none;
  }
}

@container (width < 420px) {
  .control-list:not(.control-list--two-fields) .control-list__head {
    display: none;
  }
}
</style>
