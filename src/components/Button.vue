<script lang="ts" setup>
interface Props {
  type?: 'default' | 'primary' | 'secondary' | 'tertiary' | 'info' | 'success' | 'warning' | 'error'
  size?: 'small' | 'medium' | 'large'
  color?: string
  textColor?: string
  strong?: boolean
  round?: boolean
  block?: boolean
  center?: boolean
}

defineProps<Props>()

const emit = defineEmits(['click'])

function handleClick(evt: MouseEvent) {
  emit('click', evt)
}
</script>

<template>
  <button
    class="b-button"
    :class="[
      `b-button--type-${type ?? 'default'}`,
      `b-button--size-${size ?? 'medium'}`,
      `${strong ? 'b-button--strong' : ''}`,
      `${color || textColor ? 'b-button--custom-color' : ''}`,
    ]"
    :style="{
      backgroundColor: color,
      color: textColor,
      '--b-button-radius': round ? 'var(--bew-badge-radius)' : '',
      width: block ? '100%' : 'var(--b-button-width)',
      justifyContent: center ? 'center' : '',
    }"
    @click="handleClick"
  >
    <slot name="left" />
    <slot />
    <slot name="right" />
  </button>
</template>

<style lang="scss" scoped>
.b-button {
  --b-button-color: var(--bew-content-solid);
  --b-button-color-hover: var(--bew-content-solid-hover);
  --b-button-text-color: var(--bew-text-1);
  --b-button-radius: var(--bew-interactive-radius);
  --b-button-padding: var(--bew-space-3);
  --b-button-font-size: var(--bew-font-size-control);
  --b-button-font-weight: var(--bew-font-weight-semibold);
  --b-button-line-height: var(--bew-line-height-control);
  --b-button-icon-size: var(--bew-control-icon-size);
  --b-button-width: fit-content;
  --b-button-height: var(--bew-control-height);
  --b-button-border-width: 0px;
  --b-button-border-color: var(--bew-border-color);
  --b-button-shadow: none;
  --b-button-shadow-hover: var(--b-button-shadow);
  --b-button-shadow-active: var(--b-button-shadow);

  --uno: 'box-border rounded-$b-button-radius p-x-$b-button-padding';
  --uno: 'flex items-center gap-$bew-space-2 text-size-$b-button-font-size';
  --uno: 'text-$b-button-text-color lh-$b-button-line-height h-$b-button-height';
  --uno: 'border-solid border-width-$b-button-border-width border-$b-button-border-color';

  background-color: var(--b-button-color);
  box-shadow: var(--b-button-shadow);

  appearance: none;
  font-weight: var(--b-button-font-weight);
  cursor: pointer;
  -webkit-user-select: none;
  user-select: none;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard),
    border-color var(--bew-duration-fast) var(--bew-ease-standard),
    box-shadow var(--bew-duration-fast) var(--bew-ease-standard),
    opacity var(--bew-duration-fast) var(--bew-ease-standard),
    scale var(--bew-duration-fast) var(--bew-ease-emphasized);

  &:enabled:hover {
    background-color: var(--b-button-color-hover);
    box-shadow: var(--b-button-shadow-hover);
  }

  &:enabled:active {
    box-shadow: var(--b-button-shadow-active);
  }

  @media (prefers-reduced-motion: no-preference) {
    &:enabled:active {
      scale: 0.97;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }

  &:focus-visible {
    outline: 2px solid var(--bew-theme-color-40);
    outline-offset: var(--bew-space-0-5);
  }

  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }

  & svg {
    --uno: 'text-size-$b-button-icon-size';
  }

  &--type-default {
    --b-button-color: var(--bew-elevated);
    --b-button-color-hover: var(--bew-control-action-hover);
    --b-button-shadow: var(--bew-control-action-edge);
  }

  &.bew-floating-action {
    backdrop-filter: var(--bew-filter-glass-1);
  }

  &--type-primary {
    --b-button-color: var(--bew-theme-color);
    --b-button-color-hover: var(--bew-theme-color);
    --b-button-text-color: white;
  }

  &--type-secondary {
    --b-button-color: var(--bew-fill-1);
    --b-button-color-hover: var(--bew-fill-2);
    --b-button-text-color: var(--bew-text-1);
  }

  &--type-tertiary {
    --b-button-color: transparent;
    --b-button-color-hover: var(--bew-fill-2);
    --b-button-text-color: var(--bew-text-1);
  }

  &--type-error {
    --b-button-color: var(--bew-error-color);
    --b-button-color-hover: var(--bew-error-color);
    --b-button-text-color: white;
  }

  &--size-small {
    --b-button-padding: var(--bew-space-2);
    --b-button-font-size: var(--bew-font-size-caption);
    --b-button-line-height: var(--bew-line-height-caption);
    --b-button-icon-size: 14px;
    --b-button-height: 28px;
  }

  &--size-large {
    --b-button-padding: var(--bew-space-4);
    --b-button-font-size: var(--bew-font-size-body);
    --b-button-line-height: var(--bew-line-height-body);
    --b-button-icon-size: var(--bew-control-icon-size);
    --b-button-height: 40px;
  }

  &--custom-color:enabled:hover {
    opacity: 0.7;
  }

  &--strong {
    --b-button-font-weight: var(--bew-font-weight-bold);
  }
}
</style>
