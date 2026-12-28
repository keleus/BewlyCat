<script lang="ts" setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Input from '~/components/Input.vue'
import Select from '~/components/Select.vue'
import { settings } from '~/logic'
import type { CommentAiFilterDisplayMode } from '~/utils/commentAiFilter'
import type { CommentStaticFilterPreset } from '~/utils/commentStaticFilter'
import { compileCommentStaticFilter, matchStaticCommentFilter } from '~/utils/commentStaticFilter'

import SettingsCollapsibleSection from '../../components/SettingsCollapsibleSection.vue'
import SettingsItem from '../../components/SettingsItem.vue'
import SettingsItemGroup from '../../components/SettingsItemGroup.vue'
import SettingsSwitch from '../../components/SettingsSwitch.vue'
import SettingsToggleTag from '../../components/SettingsToggleTag.vue'

const { t } = useI18n()

const testCommentText = ref('')
const testAuthorName = ref('')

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
</style>
