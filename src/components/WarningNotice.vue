<template>
  <div class="bew-warning-notice">
    <i class="bew-control-icon i-tabler-alert-triangle" aria-hidden="true" />
    <div class="bew-warning-notice__content"><slot /></div>
  </div>
</template>

<style scoped lang="scss">
.bew-warning-notice {
  display: flex;
  align-items: flex-start;
  gap: var(--bew-space-2);
  padding: var(--bew-space-2) var(--bew-space-3);
  border: 1px solid var(--bew-warning-color-20);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-warning-color-10);
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-control);

  > i {
    margin-top: 1px;
    color: var(--bew-warning-text-color);
  }
}

.bew-warning-notice__content {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
