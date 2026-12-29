<script setup lang="ts" generic="T extends { id: string; label: string }">
import SettingsSearchContainer from '../../components/SettingsSearchContainer.vue'

defineProps<{ groups: T[] }>()
</script>

<template>
  <SettingsSearchContainer class="card-options">
    <SettingsSearchContainer
      v-for="group in groups"
      :key="group.id"
      class="card-options__row"
      role="group"
      :aria-label="group.label"
    >
      <span class="card-options__label">{{ group.label }}</span>
      <div class="card-options__tags">
        <slot :group="group" />
      </div>
    </SettingsSearchContainer>
  </SettingsSearchContainer>
</template>

<style scoped lang="scss">
.card-options {
  container-type: inline-size;
  padding-block: var(--bew-space-1);
}

.card-options__row {
  display: grid;
  grid-template-columns: 5rem minmax(0, 1fr);
  align-items: start;
  gap: var(--bew-space-2);
  padding-block: var(--bew-space-2);
}

:where(.card-options__row:not(.settings-search-hidden)) ~ .card-options__row {
  border-top: 1px solid var(--bew-border-color);
}

.card-options__label {
  display: flex;
  align-items: center;
  min-height: var(--bew-control-height);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-medium);
  line-height: var(--bew-line-height-control);
  overflow-wrap: anywhere;
}

.card-options__tags {
  display: flex;
  flex-wrap: wrap;
  min-width: 0;
  gap: var(--bew-space-1);

  > :deep(.settings-toggle-tag) {
    padding-inline: var(--bew-space-2);
  }
}

@container (width < 520px) {
  .card-options__row {
    grid-template-columns: minmax(0, 1fr);
  }

  .card-options__label {
    min-height: 0;
  }
}
</style>
