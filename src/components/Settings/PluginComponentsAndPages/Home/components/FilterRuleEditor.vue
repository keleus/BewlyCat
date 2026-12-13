<script lang="ts" setup>
import { onKeyStroke } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import Button from '~/components/Button.vue'
import Input from '~/components/Input.vue'
import { settings } from '~/logic'
import type { RuleFilter } from '~/utils/recommendationFilters'

const props = defineProps<{ rule: RuleFilter }>()
const rules = computed(() => settings.value[props.rule.listKey])

defineEmits<{
  import: []
  export: []
}>()

const { t } = useI18n()
const toast = useToast()

const addingFilter = ref<{ keyword: string; remark: string }>({ keyword: '', remark: '' })
const editingFilter = ref<{ keyword: string; remark: string }>({ keyword: '', remark: '' })
const editingIndex = ref<number>(-1)
const keywordRef = ref<InstanceType<typeof Input> | InstanceType<typeof Input>[] | null>(null)
const remarkRef = ref<InstanceType<typeof Input> | InstanceType<typeof Input>[] | null>(null)

function handleAddFilter() {
  const keyword = addingFilter.value.keyword.trim()
  if (!keyword) return

  const hasDuplicate = rules.value.some((item) => item.keyword === keyword)
  if (hasDuplicate) {
    toast.warning(t('settings.filter_item_already_exist'))
    return
  }

  editingIndex.value = -1
  if (!rules.value.length) settings.value[props.rule.enabledKey] = true
  rules.value.unshift({
    keyword,
    remark: addingFilter.value.remark.trim(),
  })
  nextTick(() => {
    addingFilter.value = { keyword: '', remark: '' }
  })
}

async function handleEditFilter(index: number, focusItem: 'keyword' | 'remark' = 'keyword') {
  editingIndex.value = index
  editingFilter.value = { ...rules.value[index] }
  await nextTick()

  const inputElement = focusItem === 'keyword' ? keywordRef.value : remarkRef.value
  if (Array.isArray(inputElement)) inputElement[0]?.focus()
  else inputElement?.focus()
}

function handleConfirmFilter(index: number) {
  const keyword = editingFilter.value.keyword.trim()
  if (!keyword) return

  const hasDuplicate = rules.value.some(
    (item, itemIndex) => item.keyword === keyword && itemIndex !== index,
  )
  if (hasDuplicate) {
    toast.warning(t('settings.filter_item_already_exist'))
    return
  }

  rules.value[index] = {
    keyword,
    remark: editingFilter.value.remark.trim(),
  }
  editingIndex.value = -1
}

function handleDeleteFilter(index: number) {
  rules.value.splice(index, 1)
  if (!rules.value.length) settings.value[props.rule.enabledKey] = false
  if (editingIndex.value === index) editingIndex.value = -1
  else if (editingIndex.value > index) editingIndex.value -= 1
}

// 导入会整体替换列表，旧行号不再对应当前规则。
watch(rules, () => {
  editingIndex.value = -1
})

onKeyStroke('Escape', () => {
  if (editingIndex.value >= 0) editingIndex.value = -1
})
</script>

<template>
  <div class="compact-rule-editor">
    <div class="compact-rule-editor__bar">
      <Input
        v-model="addingFilter.keyword"
        size="small"
        class="compact-rule-editor__keyword-input"
        :placeholder="$t(rule.placeholderKey)"
        :aria-label="$t(rule.placeholderKey)"
        @click="editingIndex = -1"
        @enter="handleAddFilter"
      />
      <Input
        v-model="addingFilter.remark"
        size="small"
        class="compact-rule-editor__remark-input"
        :placeholder="$t('common.table.remark')"
        @click="editingIndex = -1"
        @enter="handleAddFilter"
      />
      <Button size="small" type="primary" shrink-0 @click="handleAddFilter">
        <template #left>
          <i class="bew-control-icon i-tabler-plus" aria-hidden="true" />
        </template>
        {{ $t('common.operation.add') }}
      </Button>
      <div class="compact-rule-editor__io">
        <button
          type="button"
          class="compact-rule-editor__icon-btn"
          :aria-label="$t('common.operation.import')"
          :title="$t('common.operation.import')"
          @click="$emit('import')"
        >
          <i class="bew-control-icon i-tabler-file-import" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="compact-rule-editor__icon-btn"
          :aria-label="$t('common.operation.export')"
          :title="$t('common.operation.export')"
          @click="$emit('export')"
        >
          <i class="bew-control-icon i-tabler-file-export" aria-hidden="true" />
        </button>
      </div>
    </div>

    <div v-if="rules.length" class="compact-rule-editor__list">
      <div
        v-for="(item, index) in rules"
        :key="item.keyword"
        class="compact-rule-editor__row"
        :class="{ 'is-editing': editingIndex === index }"
      >
        <template v-if="editingIndex === index">
          <Input
            ref="keywordRef"
            v-model="editingFilter.keyword"
            size="small"
            class="compact-rule-editor__keyword-input"
            :placeholder="$t(rule.placeholderKey)"
            :aria-label="$t(rule.placeholderKey)"
            @enter="handleConfirmFilter(index)"
          />
          <Input
            ref="remarkRef"
            v-model="editingFilter.remark"
            size="small"
            class="compact-rule-editor__remark-input"
            :placeholder="$t('common.table.remark')"
            @enter="handleConfirmFilter(index)"
          />
          <div class="compact-rule-editor__actions">
            <button
              type="button"
              class="compact-rule-editor__icon-btn"
              :aria-label="$t('common.operation.confirm')"
              :title="$t('common.operation.confirm')"
              @click="handleConfirmFilter(index)"
            >
              <i class="bew-control-icon i-tabler-check" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="compact-rule-editor__icon-btn"
              :aria-label="$t('common.operation.cancel')"
              :title="$t('common.operation.cancel')"
              @click="editingIndex = -1"
            >
              <i class="bew-control-icon i-tabler-x" aria-hidden="true" />
            </button>
          </div>
        </template>
        <template v-else>
          <span class="compact-rule-editor__keyword" @dblclick="handleEditFilter(index, 'keyword')">
            {{ item.keyword }}
          </span>
          <span
            v-if="item.remark"
            class="compact-rule-editor__remark"
            :title="item.remark"
            @dblclick="handleEditFilter(index, 'remark')"
          >
            {{ item.remark }}
          </span>
          <div class="compact-rule-editor__actions">
            <button
              type="button"
              class="compact-rule-editor__icon-btn"
              :aria-label="$t('common.operation.edit')"
              :title="$t('common.operation.edit')"
              @click="handleEditFilter(index)"
            >
              <i class="bew-control-icon i-tabler-pencil" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="compact-rule-editor__icon-btn is-danger"
              :aria-label="$t('common.operation.delete')"
              :title="$t('common.operation.delete')"
              @click="handleDeleteFilter(index)"
            >
              <i class="bew-control-icon i-tabler-trash" aria-hidden="true" />
            </button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style lang="scss" scoped>
.compact-rule-editor {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
}

.compact-rule-editor__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--bew-space-2);
}

.compact-rule-editor__keyword-input {
  flex: 2 1 160px;
  min-width: 0;
}

.compact-rule-editor__remark-input {
  flex: 1 1 120px;
  min-width: 0;
}

.compact-rule-editor__io,
.compact-rule-editor__actions {
  display: inline-flex;
  align-items: center;
  gap: var(--bew-space-1);
  flex-shrink: 0;
}

.compact-rule-editor__list {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
  max-height: 220px;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: var(--bew-space-1);
  border: 1px solid color-mix(in oklab, var(--bew-border-color), transparent 35%);
  border-radius: var(--bew-interactive-radius);
  background: color-mix(in oklab, var(--bew-fill-1), transparent 55%);
}

.compact-rule-editor__row {
  display: flex;
  align-items: center;
  gap: var(--bew-space-2);
  min-height: 32px;
  padding: var(--bew-space-1) var(--bew-space-2);
  border-radius: var(--bew-radius-half);
  transition: background-color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    background: var(--bew-fill-1);
  }

  &.is-editing {
    flex-wrap: wrap;
    background: var(--bew-theme-color-20);
  }
}

.compact-rule-editor__keyword {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--bew-text-1);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  overflow-wrap: anywhere;
}

.compact-rule-editor__remark {
  max-width: 40%;
  overflow: hidden;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.compact-rule-editor__icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: var(--bew-radius-half);
  background: transparent;
  color: var(--bew-text-2);
  font-size: var(--bew-icon-size-sm);
  cursor: pointer;
  transition:
    color var(--bew-duration-fast) var(--bew-ease-standard),
    background-color var(--bew-duration-fast) var(--bew-ease-standard);

  &:hover {
    color: var(--bew-text-1);
    background: var(--bew-fill-2);
  }

  &.is-danger:hover {
    color: var(--bew-error-color);
    background: var(--bew-error-color-10);
  }
}
</style>
