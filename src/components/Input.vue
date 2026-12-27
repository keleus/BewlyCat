<script lang="ts" setup>
type Size = 'small' | 'medium' | 'large'
interface Props {
  size?: Size
  type?: 'text' | 'password' | 'email' | 'number'
  min?: number
  max?: number
  step?: number
  placeholder?: string
  ariaLabel?: string
}
const props = withDefaults(defineProps<Props>(), { size: 'medium' })

const emit = defineEmits(['enter', 'blur'])

const modelValue = defineModel<string | number>()

const inputRef = ref<HTMLInputElement | null>(null)

const height = computed(() => {
  if (props.size === 'small') return '28px'
  if (props.size === 'medium') return 'var(--bew-control-height)'
  if (props.size === 'large') return '40px'
  return 'var(--bew-control-height)'
})

const padding = computed(() => {
  if (props.size === 'small') return '0 var(--bew-space-2)'
  return '0 var(--bew-space-3)'
})

function focus() {
  inputRef.value?.focus()
}

function handleEnter(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return
  emit('enter')
}

defineExpose({ focus })
</script>

<template>
  <div
    class="b-input"
    :class="`b-input--${size}`"
    :style="{ height, padding }"
    focus-within:ring="2px $bew-theme-color"
    p="x-4"
    rounded="$bew-interactive-radius"
    bg="$bew-fill-1"
    flex="~ gap-2"
  >
    <div v-if="$slots.prefix" class="prefix">
      <div>
        <slot name="prefix" />
      </div>
    </div>

    <input
      ref="inputRef"
      v-model="modelValue"
      :style="{ lineHeight: height }"
      :type="type"
      :min="min"
      :max="max"
      :step="step"
      :placeholder="placeholder"
      :aria-label="ariaLabel"
      w-inherit
      min-w-0
      h-inherit
      outline-none
      flex-1
      bg-transparent
      @keydown.enter="handleEnter"
      @blur="$emit('blur')"
    />

    <div v-if="$slots.suffix" class="suffix">
      <div>
        <slot name="suffix" />
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.b-input {
  transition:
    border-color var(--bew-duration-normal) var(--bew-ease-standard),
    background-color var(--bew-duration-normal) var(--bew-ease-standard),
    box-shadow var(--bew-duration-normal) var(--bew-ease-standard);
}

.prefix,
.suffix {
  --uno: 'flex items-center';
}

.b-input input {
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-body);
  font-weight: var(--bew-font-weight-regular);
  line-height: var(--bew-line-height-body);

  &:focus-visible {
    outline: none;
  }
}

.b-input--small input {
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}
</style>
