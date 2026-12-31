<script lang="ts" setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from 'vue-toastification'

import Button from '~/components/Button.vue'
import Dialog from '~/components/Dialog.vue'
import Input from '~/components/Input.vue'
import Select from '~/components/Select.vue'
import WarningNotice from '~/components/WarningNotice.vue'
import { settings } from '~/logic'
import type { CommentAiFilterDisplayMode } from '~/utils/commentAiFilter'
import type { CommentStaticFilterPreset } from '~/utils/commentStaticFilter'
import { compileCommentStaticFilter, matchStaticCommentFilter } from '~/utils/commentStaticFilter'
import type {
  CommentStaticFilterImportErrorCode,
  CommentStaticFilterImportSkipCounts,
  CommentStaticFilterImportSuccess,
} from '~/utils/commentStaticFilterImport'
import {
  appendCommentStaticFilterRules,
  COMMENT_STATIC_FILTER_IMPORT_MAX_ENTRIES,
  COMMENT_STATIC_FILTER_IMPORT_MAX_FILE_BYTES,
  COMMENT_STATIC_FILTER_IMPORT_MAX_RULES,
  COMMENT_STATIC_FILTER_IMPORT_PERFORMANCE_WARNING_THRESHOLD,
  parseCommentStaticFilterImport,
} from '~/utils/commentStaticFilterImport'

import SettingsCollapsibleSection from '../../components/SettingsCollapsibleSection.vue'
import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import SettingsToggleTag from '../../components/SettingsToggleTag.vue'

const { t } = useI18n()
const toast = useToast()

const PREVIEW_SAMPLE_LIMIT = 8
const PREVIEW_SAMPLE_MAX_CHARS = 160
const MAX_IMPORT_FILE_MB = Math.round(COMMENT_STATIC_FILTER_IMPORT_MAX_FILE_BYTES / (1024 * 1024))

interface PendingImportPreview {
  fileName: string
  result: CommentStaticFilterImportSuccess
}

const testCommentText = ref('')
const testAuthorName = ref('')
const importInputRef = ref<HTMLInputElement>()
const importDialogRef = ref<InstanceType<typeof Dialog>>()
const pendingImport = ref<PendingImportPreview | null>(null)

const staticFilterEnabled = computed({
  get: () => settings.value.enableCommentStaticFilter === true,
  set: (enabled: boolean) => {
    settings.value.enableCommentStaticFilter = enabled
    if (!enabled && settings.value.enableCommentAiFilter) {
      // 关闭静态过滤时同步立即关闭 AI 过滤，防止未等后台写回就重开规则时旧 AI 值复活。
      settings.value.enableCommentAiFilter = false
    }
  },
})

const displayModeOptions = computed<{ label: string; value: CommentAiFilterDisplayMode }[]>(() => [
  {
    label: t('settings.comment_ai_filter.display_mode.collapse'),
    value: 'collapse',
  },
  {
    label: t('settings.comment_ai_filter.display_mode.mark'),
    value: 'mark',
  },
  {
    label: t('settings.comment_ai_filter.display_mode.hide'),
    value: 'hide',
  },
])

interface PresetOption {
  value: CommentStaticFilterPreset
  label: string
  description: string
  icon: string
}

const presetOptions = computed<PresetOption[]>(() => [
  {
    value: 'pureMention',
    label: t('settings.comment_static_filter.presets.pure_mention'),
    description: t('settings.comment_static_filter.presets.pure_mention_desc'),
    icon: 'i-tabler-at',
  },
  {
    value: 'aiSummarySummon',
    label: t('settings.comment_static_filter.presets.ai_summary_summon'),
    description: t('settings.comment_static_filter.presets.ai_summary_summon_desc'),
    icon: 'i-tabler-sparkles',
  },
  {
    value: 'requestResource',
    label: t('settings.comment_static_filter.presets.request_resource'),
    description: t('settings.comment_static_filter.presets.request_resource_desc'),
    icon: 'i-tabler-file-download',
  },
  {
    value: 'pureEmote',
    label: t('settings.comment_static_filter.presets.pure_emote'),
    description: t('settings.comment_static_filter.presets.pure_emote_desc'),
    icon: 'i-tabler-mood-off',
  },
  {
    value: 'checkInSpam',
    label: t('settings.comment_static_filter.presets.check_in_spam'),
    description: t('settings.comment_static_filter.presets.check_in_spam_desc'),
    icon: 'i-tabler-repeat',
  },
])

const compiledFilter = computed(() =>
  compileCommentStaticFilter(
    settings.value.commentStaticFilterPresets,
    settings.value.commentStaticFilterRules,
  ),
)

const testMatchResult = computed(() => {
  const text = testCommentText.value.trim()
  const author = testAuthorName.value.trim()
  if (!text && !author) return null

  return matchStaticCommentFilter(
    {
      id: 'preview-sample',
      text,
      author: author || undefined,
    },
    compiledFilter.value,
  )
})

function hasPreset(preset: CommentStaticFilterPreset): boolean {
  return settings.value.commentStaticFilterPresets.includes(preset)
}

function togglePreset(preset: CommentStaticFilterPreset, enabled: boolean) {
  const current = new Set(settings.value.commentStaticFilterPresets)
  if (enabled) current.add(preset)
  else current.delete(preset)
  settings.value.commentStaticFilterPresets = Array.from(current)
}

const SKIP_COUNT_KEYS: readonly {
  key: keyof CommentStaticFilterImportSkipCounts
  labelKey: string
}[] = [
  { key: 'duplicate', labelKey: 'settings.comment_static_filter.import_rules.skip_duplicate' },
  { key: 'uid', labelKey: 'settings.comment_static_filter.import_rules.skip_uid' },
  { key: 'disabled', labelKey: 'settings.comment_static_filter.import_rules.skip_disabled' },
  { key: 'empty', labelKey: 'settings.comment_static_filter.import_rules.skip_empty' },
  { key: 'multiline', labelKey: 'settings.comment_static_filter.import_rules.skip_multiline' },
  { key: 'invalid', labelKey: 'settings.comment_static_filter.import_rules.skip_invalid' },
  { key: 'unknown', labelKey: 'settings.comment_static_filter.import_rules.skip_unknown' },
]

const isApplyingImport = ref(false)

const pendingSkipSummaryItems = computed(() => {
  const preview = pendingImport.value?.result
  if (!preview) return []
  return SKIP_COUNT_KEYS.filter(({ key }) => preview.skipped[key] > 0).map(({ key, labelKey }) => ({
    key,
    label: t(labelKey, { count: preview.skipped[key] }),
  }))
})

const pendingPreviewSamples = computed(() => {
  const rules = pendingImport.value?.result.rulesToAdd ?? []
  return rules
    .slice(0, PREVIEW_SAMPLE_LIMIT)
    .map((rule) =>
      rule.length > PREVIEW_SAMPLE_MAX_CHARS ? `${rule.slice(0, PREVIEW_SAMPLE_MAX_CHARS)}…` : rule,
    )
})

const showImportPerfWarning = computed(() => {
  const preview = pendingImport.value?.result
  if (!preview || preview.rulesToAdd.length === 0) return false
  return preview.totalAfterImport >= COMMENT_STATIC_FILTER_IMPORT_PERFORMANCE_WARNING_THRESHOLD
})

function formatImportError(errorCode: CommentStaticFilterImportErrorCode, limit?: number): string {
  switch (errorCode) {
    case 'file_too_large':
      return t('settings.comment_static_filter.import_rules.error_file_too_large', {
        limit: MAX_IMPORT_FILE_MB,
      })
    case 'unsupported_format':
      return t('settings.comment_static_filter.import_rules.error_unsupported_format')
    case 'invalid_json':
      return t('settings.comment_static_filter.import_rules.error_invalid_json')
    case 'invalid_xml':
      return t('settings.comment_static_filter.import_rules.error_invalid_xml')
    case 'unsafe_xml':
      return t('settings.comment_static_filter.import_rules.error_unsafe_xml')
    case 'invalid_structure':
      return t('settings.comment_static_filter.import_rules.error_invalid_structure')
    case 'too_many_entries':
      return t('settings.comment_static_filter.import_rules.error_too_many_entries', {
        limit: limit ?? COMMENT_STATIC_FILTER_IMPORT_MAX_ENTRIES,
      })
    case 'too_many_rules':
      return t('settings.comment_static_filter.import_rules.error_too_many_rules', {
        limit: limit ?? COMMENT_STATIC_FILTER_IMPORT_MAX_RULES,
      })
  }
}

function triggerImportFile() {
  importInputRef.value?.click()
}

async function handleImportFile(event: Event) {
  const input = event.target as HTMLInputElement
  const selectedFile = input.files?.[0]
  // 立即清空 input 值，确保取消或完成后再次选择同一个文件仍可触发 change。
  input.value = ''

  if (!selectedFile) return

  if (selectedFile.size > COMMENT_STATIC_FILTER_IMPORT_MAX_FILE_BYTES) {
    toast.error(formatImportError('file_too_large'))
    return
  }

  let content: string
  try {
    content = await selectedFile.text()
  } catch {
    toast.error(t('settings.comment_static_filter.import_rules.error_read_failed'))
    return
  }

  const parsed = parseCommentStaticFilterImport({
    content,
    fileName: selectedFile.name,
    existingRulesText: settings.value.commentStaticFilterRules,
  })

  if (!parsed.ok) {
    toast.error(formatImportError(parsed.errorCode, parsed.limit))
    return
  }

  isApplyingImport.value = false
  pendingImport.value = {
    fileName: selectedFile.name,
    result: parsed,
  }
}

function handleConfirmImport() {
  if (!pendingImport.value || isApplyingImport.value) return
  isApplyingImport.value = true

  const merged = appendCommentStaticFilterRules(
    settings.value.commentStaticFilterRules,
    pendingImport.value.result.rulesToAdd,
  )

  if (merged.addedCount > 0) {
    settings.value.commentStaticFilterRules = merged.nextRulesText
    toast.success(
      t('settings.comment_static_filter.import_rules.import_success', {
        added: merged.addedCount,
      }),
    )
  } else {
    toast.info(t('settings.comment_static_filter.import_rules.import_no_new'))
  }

  importDialogRef.value?.close()
}

function handleCancelImport() {
  importDialogRef.value?.close()
}

function handleCloseImportDialog() {
  pendingImport.value = null
  isApplyingImport.value = false
}
</script>

<template>
  <SettingsItemGroup
    :title="$t('settings.comment_static_filter.group_title')"
    :desc="$t('settings.comment_static_filter.group_desc')"
    icon="i-tabler-filter"
  >
    <SettingsSwitch
      :title="$t('settings.comment_static_filter.enable')"
      :desc="$t('settings.comment_static_filter.enable_desc')"
      v-model="staticFilterEnabled"
    />

    <template v-if="staticFilterEnabled">
      <SettingsItem
        :title="$t('settings.comment_static_filter.display_mode.title')"
        :desc="$t('settings.comment_static_filter.display_mode.desc')"
        right-width="auto"
      >
        <Select
          v-model="settings.commentStaticFilterDisplayMode"
          :options="displayModeOptions"
          w="220px"
        />
      </SettingsItem>
      <SettingsSwitch
        v-model="settings.commentStaticFilterIncludeReplies"
        :title="$t('settings.comment_static_filter.include_replies')"
        :desc="$t('settings.comment_static_filter.include_replies_desc')"
        icon="i-tabler-messages"
      />

      <SettingsItem
        :title="$t('settings.comment_static_filter.presets.title')"
        :desc="$t('settings.comment_static_filter.presets.desc')"
        right-width="auto"
      >
        <template #bottom>
          <div
            class="static-preset-tags"
            role="group"
            :aria-label="$t('settings.comment_static_filter.presets.title')"
          >
            <SettingsToggleTag
              v-for="option in presetOptions"
              :key="option.value"
              :model-value="hasPreset(option.value)"
              :label="option.label"
              :description="option.description"
              :icon="option.icon"
              state-icon="check"
              @update:model-value="togglePreset(option.value, $event)"
            />
          </div>
        </template>
      </SettingsItem>

      <SettingsItem
        :title="$t('settings.comment_static_filter.rules')"
        :desc="$t('settings.comment_static_filter.rules_desc')"
        right-width="auto"
      >
        <template #bottom>
          <div class="static-rules-editor">
            <textarea
              v-model="settings.commentStaticFilterRules"
              class="static-rules-textarea"
              rows="3"
              spellcheck="false"
              :placeholder="$t('settings.comment_static_filter.rules_placeholder')"
              :aria-label="$t('settings.comment_static_filter.rules')"
            />
            <div v-if="compiledFilter.errors.length" class="rule-feedback is-error" role="alert">
              <span i-tabler-alert-circle class="rule-feedback__icon" aria-hidden="true" />
              <div class="rule-feedback__list">
                <p
                  v-for="err in compiledFilter.errors"
                  :key="`${err.line}:${err.raw}`"
                  class="rule-feedback__line"
                >
                  {{
                    $t('settings.comment_static_filter.rule_error_line', {
                      line: err.line,
                      error: err.error,
                    })
                  }}
                </p>
              </div>
            </div>
            <p v-else-if="compiledFilter.rules.length" class="rule-summary">
              {{
                $t('settings.comment_static_filter.rules_active_count', {
                  count: compiledFilter.rules.length,
                })
              }}
            </p>
          </div>
        </template>
      </SettingsItem>

      <SettingsItem
        :title="$t('settings.comment_static_filter.import_rules.title')"
        :desc="$t('settings.comment_static_filter.import_rules.desc')"
        right-width="auto"
      >
        <input
          ref="importInputRef"
          type="file"
          accept=".json,.xml,application/json,application/xml,text/xml"
          hidden
          @change="handleImportFile"
        />
        <Button type="secondary" size="small" @click="triggerImportFile">
          <template #left>
            <div i-uil:import aria-hidden="true" />
          </template>
          {{ $t('settings.comment_static_filter.import_rules.button') }}
        </Button>
      </SettingsItem>

      <SettingsCollapsibleSection
        :title="$t('settings.comment_static_filter.test_rule')"
        :search-title="$t('settings.comment_static_filter.test_rule')"
        icon="i-tabler-flask"
      >
        <div class="rule-tester-wrap">
          <p class="rule-tester-desc">
            {{ $t('settings.comment_static_filter.test_rule_desc') }}
          </p>
          <div class="rule-tester">
            <div class="rule-tester__inputs">
              <Input
                v-model="testCommentText"
                size="small"
                class="rule-tester__text"
                :placeholder="$t('settings.comment_static_filter.test_text_placeholder')"
              />
              <Input
                v-model="testAuthorName"
                size="small"
                class="rule-tester__author"
                :placeholder="$t('settings.comment_static_filter.test_author_placeholder')"
              />
            </div>
            <p
              v-if="testCommentText.trim() || testAuthorName.trim()"
              class="rule-feedback"
              :class="testMatchResult ? 'is-matched' : 'is-clean'"
              role="status"
            >
              <span
                class="rule-feedback__icon"
                :class="testMatchResult ? 'i-tabler-filter' : 'i-tabler-circle-check'"
                aria-hidden="true"
              />
              <span>
                {{
                  testMatchResult
                    ? $t('settings.comment_static_filter.test_matched', {
                        category: testMatchResult.category,
                        reason: testMatchResult.reason,
                      })
                    : $t('settings.comment_static_filter.test_not_matched')
                }}
              </span>
            </p>
          </div>
        </div>
      </SettingsCollapsibleSection>
    </template>

    <Dialog
      v-if="pendingImport"
      ref="importDialogRef"
      :title="$t('settings.comment_static_filter.import_rules.preview_title')"
      :desc="
        $t('settings.comment_static_filter.import_rules.preview_file_meta', {
          name: pendingImport.fileName,
          format: pendingImport.result.format.toUpperCase(),
          total: pendingImport.result.totalEntries,
        })
      "
      width="520px"
      max-width="calc(100vw - 32px)"
      content-max-height="calc(100vh - 220px)"
      :show-footer="false"
      :confirm-on-enter="false"
      append-to-bewly-body
      @close="handleCloseImportDialog"
    >
      <div class="import-preview">
        <div
          class="import-preview__summary"
          :class="pendingImport.result.rulesToAdd.length > 0 ? 'is-ready' : 'is-empty'"
        >
          <span
            class="rule-feedback__icon"
            :class="
              pendingImport.result.rulesToAdd.length > 0
                ? 'i-tabler-playlist-add'
                : 'i-tabler-info-circle'
            "
            aria-hidden="true"
          />
          <span>
            {{
              pendingImport.result.rulesToAdd.length > 0
                ? $t('settings.comment_static_filter.import_rules.preview_append_summary', {
                    count: pendingImport.result.rulesToAdd.length,
                    keywords: pendingImport.result.keywordCount,
                    regexes: pendingImport.result.regexCount,
                  })
                : $t('settings.comment_static_filter.import_rules.preview_nothing_to_append')
            }}
          </span>
        </div>

        <div v-if="pendingSkipSummaryItems.length" class="import-preview__section">
          <p class="import-preview__label">
            {{
              $t('settings.comment_static_filter.import_rules.preview_skipped_summary', {
                count: pendingImport.result.skippedTotal,
              })
            }}
          </p>
          <div class="import-preview__chips">
            <span
              v-for="item in pendingSkipSummaryItems"
              :key="item.key"
              class="import-preview__chip"
            >
              {{ item.label }}
            </span>
          </div>
        </div>

        <div v-if="pendingPreviewSamples.length" class="import-preview__section">
          <p class="import-preview__label">
            {{
              $t('settings.comment_static_filter.import_rules.preview_sample_title', {
                shown: pendingPreviewSamples.length,
                total: pendingImport.result.rulesToAdd.length,
              })
            }}
          </p>
          <ul class="import-preview__samples">
            <li
              v-for="(ruleLine, index) in pendingPreviewSamples"
              :key="`${index}:${ruleLine}`"
              class="import-preview__sample-item"
            >
              {{ ruleLine }}
            </li>
          </ul>
        </div>

        <WarningNotice v-if="showImportPerfWarning" role="status">
          {{
            $t('settings.comment_static_filter.import_rules.preview_perf_warning', {
              total: pendingImport.result.totalAfterImport,
              regexes: pendingImport.result.regexCount,
            })
          }}
        </WarningNotice>

        <div class="import-preview__notes">
          <p class="import-preview__note">
            {{ $t('settings.comment_static_filter.import_rules.preview_preserve_notice') }}
          </p>
          <p class="import-preview__note">
            {{ $t('settings.comment_static_filter.import_rules.preview_trust_notice') }}
          </p>
        </div>

        <div class="import-preview__actions">
          <Button
            v-if="pendingImport.result.rulesToAdd.length > 0"
            type="tertiary"
            @click="handleCancelImport"
          >
            {{ $t('common.operation.cancel') }}
          </Button>
          <Button
            v-if="pendingImport.result.rulesToAdd.length > 0"
            type="primary"
            :disabled="isApplyingImport"
            @click="handleConfirmImport"
          >
            {{ $t('settings.comment_static_filter.import_rules.confirm_append') }}
          </Button>
          <Button v-else type="secondary" @click="handleCancelImport">
            {{ $t('common.operation.close') }}
          </Button>
        </div>
      </div>
    </Dialog>
  </SettingsItemGroup>
</template>

<style lang="scss" scoped>
.static-preset-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
}

.static-rules-editor {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
}

.static-rules-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: var(--bew-space-2) var(--bew-space-3);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
  color: var(--bew-text-1);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-body);
  resize: vertical;
  transition:
    border-color var(--bew-duration-fast) var(--bew-ease-standard),
    box-shadow var(--bew-duration-fast) var(--bew-ease-standard);

  &:focus {
    outline: none;
    border-color: var(--bew-theme-color);
    box-shadow: 0 0 0 2px var(--bew-theme-color-20);
  }
}

.rule-summary {
  margin: 0;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.rule-tester-wrap {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
  padding: var(--bew-space-3) 0 var(--bew-space-4);
}

.rule-tester-desc {
  margin: 0;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
}

.rule-tester {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-2);
}

.rule-tester__inputs {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-2);
}

.rule-tester__text {
  flex: 2 1 240px;
  min-width: 0;
}

.rule-tester__author {
  flex: 1 1 140px;
  min-width: 0;
}

.rule-feedback {
  display: flex;
  align-items: flex-start;
  gap: var(--bew-space-2);
  margin: 0;
  padding: var(--bew-space-2) var(--bew-space-3);
  border-radius: var(--bew-interactive-radius);
  font-size: var(--bew-font-size-control);
  line-height: var(--bew-line-height-control);
  word-break: break-word;

  &.is-error {
    color: var(--bew-error-color);
    background: var(--bew-error-color-10);
  }

  &.is-matched {
    color: var(--bew-theme-color);
    background: var(--bew-theme-color-10);
  }

  &.is-clean {
    color: var(--bew-success-color);
    background: var(--bew-success-color-10);
  }
}

.rule-feedback__icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.rule-feedback__list {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
  min-width: 0;
}

.rule-feedback__line {
  margin: 0;
}

.import-preview {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-3);
}

.import-preview__summary {
  display: flex;
  align-items: flex-start;
  gap: var(--bew-space-2);
  padding: var(--bew-space-2) var(--bew-space-3);
  border-radius: var(--bew-interactive-radius);
  font-size: var(--bew-font-size-control);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-control);

  &.is-ready {
    color: var(--bew-theme-color);
    background: var(--bew-theme-color-10);
  }

  &.is-empty {
    color: var(--bew-text-2);
    background: var(--bew-fill-1);
  }
}

.import-preview__section {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1-5);
}

.import-preview__label {
  margin: 0;
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  font-weight: var(--bew-font-weight-semibold);
  line-height: var(--bew-line-height-caption);
}

.import-preview__chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--bew-space-1-5);
}

.import-preview__chip {
  padding: var(--bew-space-0-5) var(--bew-space-2);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-radius-sm);
  background: var(--bew-fill-1);
  color: var(--bew-text-2);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.import-preview__samples {
  margin: 0;
  padding: var(--bew-space-2) var(--bew-space-3);
  border: 1px solid var(--bew-border-color);
  border-radius: var(--bew-interactive-radius);
  background: var(--bew-fill-1);
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
  max-height: 160px;
  overflow-y: auto;
}

.import-preview__sample-item {
  color: var(--bew-text-1);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
  word-break: break-all;
}

.import-preview__notes {
  display: flex;
  flex-direction: column;
  gap: var(--bew-space-1);
}

.import-preview__note {
  margin: 0;
  color: var(--bew-text-3);
  font-size: var(--bew-font-size-caption);
  line-height: var(--bew-line-height-caption);
}

.import-preview__actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--bew-space-2);
  padding-top: var(--bew-space-1);
}
</style>
