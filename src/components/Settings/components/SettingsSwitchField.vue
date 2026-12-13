<script setup lang="ts">
import Input from '~/components/Input.vue'

import SettingsSwitch from './SettingsSwitch.vue'

const props = defineProps<{
  title: string
  desc: string
  disabled?: boolean
  fieldTitle: string
  fieldHelp: string
  min: number
  max: number
  step: number
  unit: string
  normalize: (value: number) => number
}>()

const enabled = defineModel<boolean>({ required: true })
const value = defineModel<number>('value', { required: true })
const draft = ref<number | string>(value.value)

watch(value, (next) => (draft.value = next))

// 允许输入过程中暂时留空或输入小数，提交时再按对应设置的规则校正。
function commit() {
  const next = props.normalize(draft.value === '' ? Number.NaN : Number(draft.value))
  draft.value = next
  value.value = next
}

onBeforeUnmount(() => {
  if (draft.value !== value.value && draft.value !== '' && Number.isFinite(Number(draft.value)))
    commit()
})
</script>

<template>
  <SettingsSwitch v-model="enabled" :title="title" :desc="desc" :disabled="disabled">
    <template v-if="enabled && !disabled" #actions>
      <Input
        v-model="draft"
        class="switch-field"
        type="number"
        :aria-label="fieldTitle"
        :title="fieldHelp"
        :min="min"
        :max="max"
        :step="step"
        @blur="commit"
        @enter="commit"
      >
        <template #suffix>
          <span class="switch-field__unit" aria-hidden="true">{{ unit }}</span>
        </template>
      </Input>
    </template>
  </SettingsSwitch>
</template>

<style scoped lang="scss">
.switch-field {
  width: 112px;
  max-width: 100%;
  min-width: 0;
}

.switch-field__unit {
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}
</style>
