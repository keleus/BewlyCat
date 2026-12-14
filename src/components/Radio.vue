<script lang="ts" setup>
defineProps<{
  label?: string
  ariaLabel?: string
  ariaDescription?: string
  inputId?: string
  disabled?: boolean
}>()

const model = defineModel<boolean>({ required: true })

async function handleChange(event: Event) {
  const input = event.target as HTMLInputElement
  model.value = input.checked
  // 父级可能需要弹窗确认，未接受变更时原生勾选状态也应保持原值。
  await nextTick()
  input.checked = model.value
}
</script>

<template>
  <label :class="{ disabled }" cursor="pointer" pointer="auto" flex items-center gap-3>
    <span>{{ label }}</span>
    <input
      :id="inputId"
      :aria-label="ariaLabel"
      :aria-description="ariaDescription"
      type="checkbox"
      class="radio-input"
      :checked="model"
      :disabled="disabled"
      @change="handleChange"
    />
    <span class="radio-switch" aria-hidden="true" />
  </label>
</template>

<style lang="scss" scoped>
label {
  --b-switch-width: 44px;
  --b-switch-height: 24px;
  --b-switch-border-width: 1px;
  --b-switch-edge-inset: 2px;
  --b-switch-thumb-size: 20px;

  position: relative;

  &.disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
}

.radio-input {
  position: absolute;
  z-index: 1;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  cursor: inherit;
  opacity: 0;
}

.radio-switch {
  position: relative;
  display: inline-block;
  box-sizing: border-box;
  width: var(--b-switch-width);
  height: var(--b-switch-height);
  flex: 0 0 auto;
  background: var(--bew-fill-1);
  border: var(--b-switch-border-width) solid var(--bew-border-color);
  border-radius: var(--bew-badge-radius);

  &::after {
    --b-switch-thumb-offset: 0px;
    --b-switch-thumb-scale: 1;

    position: absolute;
    top: 50%;
    // Absolute horizontal offsets start at the padding edge, so subtract the
    // track border to retain the intended outer-edge inset.
    left: calc(var(--b-switch-edge-inset) - var(--b-switch-border-width));
    width: var(--b-switch-thumb-size);
    height: var(--b-switch-thumb-size);
    background: white;
    border-radius: var(--bew-badge-radius);
    box-shadow: var(--bew-switch-thumb-shadow);
    content: '';
    transform: translate(var(--b-switch-thumb-offset), -50%) scale(var(--b-switch-thumb-scale));
  }
}

input[type='checkbox'] {
  &:focus-visible + .radio-switch {
    outline: 2px solid var(--bew-theme-color-40);
    outline-offset: var(--bew-space-0-5);
  }

  &:hover + .radio-switch {
    background: var(--bew-fill-2);
  }

  &:disabled + .radio-switch {
    background: var(--bew-fill-1);
  }

  &:active + .radio-switch::after {
    --b-switch-thumb-scale: 0.9;
  }

  &:checked + .radio-switch {
    background: var(--bew-switch-checked-bg);
    border-color: var(--bew-theme-color);
  }

  &:checked:hover + .radio-switch {
    background: var(--bew-switch-checked-hover-bg);
    border-color: var(--bew-theme-color);
    box-shadow: var(--bew-switch-checked-hover-shadow);
  }

  & + .radio-switch,
  & + .radio-switch::after {
    transition:
      transform 0.25s var(--bew-ease-emphasized, cubic-bezier(0.34, 1.3, 0.64, 1)),
      background-color 0.25s ease,
      border-color 0.25s ease,
      box-shadow 0.25s ease;
  }

  &:checked + .radio-switch::after {
    // Track width minus the thumb and equal outer-edge inset on both sides.
    --b-switch-thumb-offset: calc(
      var(--b-switch-width) - var(--b-switch-thumb-size) - var(--b-switch-edge-inset) -
        var(--b-switch-edge-inset)
    );
  }
}
</style>
