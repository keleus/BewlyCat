import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { settings } from '~/logic'
import { formatShortcutKey, normalizeShortcutKey } from '~/utils/shortcutKeys'

/**
 * 评论、转发与发动态共用编辑器的发送快捷键提示。
 * 默认 Ctrl+Enter 沿用「Ctrl / ⌘ + Enter」的双平台文案，自定义时按录制结果展示；禁用时为空。
 */
export function useSendCommentShortcutHint() {
  const { t } = useI18n()

  return computed(() => {
    const config = settings.value.shortcuts?.sendComment
    if (!config?.enabled || !config.key) return ''
    return normalizeShortcutKey(config.key) === 'Ctrl+Enter'
      ? t('moment_card.comment_send_keys')
      : formatShortcutKey(config.key)
  })
}
