<template>
  <a
    class="moments-publish-link"
    href="https://t.bilibili.com"
    target="_blank"
    rel="noopener noreferrer"
    data-layout-edit-target="moments-sidebar-publish"
    data-layout-settings-menu="BewlyPages"
    data-layout-settings-page="moments"
    data-layout-settings-title-key="settings.moments_show_publish"
  >
    <span i-tabler-edit />
    <span>{{ $t('moments.publish') }}</span>
    <span i-tabler-external-link />
  </a>
</template>

<style scoped lang="scss">
.moments-publish-link {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  min-height: 40px;
  padding: 0 var(--bew-space-4);
  border: 0;
  border-radius: var(--bew-panel-radius);
  color: var(--bew-text-1);
  background: var(--bew-elevated);
  box-shadow: var(--bew-control-action-edge);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-body);
  text-decoration: none;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    border-color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);
}
.moments-publish-link > :last-child {
  margin-left: auto;
  color: var(--bew-text-3);
}
.moments-publish-link:hover {
  background: var(--bew-control-action-hover);
}
@media (prefers-reduced-motion: reduce) {
  .moments-publish-link {
    transition: none;
  }
}
</style>
