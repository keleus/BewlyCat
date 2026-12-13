<script setup lang="ts">
import Input from '~/components/Input.vue'
import { parseMomentKeywords } from '~/utils/momentKeywords'

const enabled = defineModel<boolean>('enabled', { required: true })
const keywords = defineModel<string>('keywords', { required: true })
const input = ref<InstanceType<typeof Input>>()

// 关闭但仍有历史关键词的配置允许恢复，显式清空才移除关键词。
const paused = computed(() => !enabled.value && parseMomentKeywords(keywords.value).length > 0)
function update(value: string | number | undefined) {
  const next = String(value ?? '')
  const active = parseMomentKeywords(next).length > 0
  keywords.value = active ? next : ''
  enabled.value = active
}

function clear() {
  update('')
  input.value?.focus()
}
</script>

<template>
  <div class="moment-keyword-filter">
    <Input
      ref="input"
      :model-value="enabled ? keywords : ''"
      size="small"
      :placeholder="$t('settings.moments_keyword_filter_placeholder')"
      :aria-label="$t('settings.moments_keyword_filter')"
      @update:model-value="update"
    >
      <template v-if="enabled && keywords" #suffix>
        <button
          type="button"
          class="bew-filter-clear"
          :aria-label="$t('settings.filter_clear') + ' ' + $t('settings.moments_keyword_filter')"
          :title="$t('settings.filter_clear')"
          @mousedown.prevent
          @click="clear"
        >
          <i class="bew-control-icon i-tabler-x" aria-hidden="true" />
        </button>
      </template>
    </Input>
    <button
      v-if="paused"
      type="button"
      class="moment-keyword-filter__restore"
      @click="enabled = true"
    >
      {{ $t('settings.filter_paused_keywords_hint') }}
    </button>
  </div>
</template>

<style scoped lang="scss">
.moment-keyword-filter {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
  min-width: 0;
}

.moment-keyword-filter__restore {
  align-self: flex-start;
  min-height: 24px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--bew-theme-color);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  text-align: start;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    text-decoration: underline;
  }
}
</style>
