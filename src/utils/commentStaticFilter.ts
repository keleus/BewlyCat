export const COMMENT_STATIC_FILTER_PRESETS = ['pureMention', 'pureEmote', 'checkInSpam'] as const

export type CommentStaticFilterPreset = (typeof COMMENT_STATIC_FILTER_PRESETS)[number]

export const COMMENT_STATIC_FILTER_DEFAULT_PRESETS: CommentStaticFilterPreset[] = [
  ...COMMENT_STATIC_FILTER_PRESETS,
]

export interface CommentStaticFilterInput {
  id: string
  author?: string
  text: string
  isReply?: boolean
  isUp?: boolean
  hasPictures?: boolean
}

export interface CommentStaticFilterMatch {
  id: string
  lowQuality: true
  source: 'static'
  category: string
  reason: string
}

export interface CompiledStaticCommentRule {
  line: number
  raw: string
  target: 'text' | 'author'
  kind: 'keyword' | 'regex'
  keywordLower?: string
  regex?: RegExp
}

export interface CommentStaticRuleError {
  line: number
  raw: string
  error: string
}

export interface ParsedCommentStaticRules {
  rules: CompiledStaticCommentRule[]
  errors: CommentStaticRuleError[]
}

export interface CompiledCommentStaticFilter {
  presets: Set<CommentStaticFilterPreset>
  rules: CompiledStaticCommentRule[]
  errors: CommentStaticRuleError[]
  hasAnyRule: boolean
}

const REPLY_PREFIX_PATTERN = /^(?:回复|回覆|Reply(?:\s+to)?)\s+[^\s:：]+(?:\s*[:：]\s*|\s+)/iu
const BILIBILI_EMOTE_PATTERN = /\[[^[\]\n]{1,24}\]/gu
const EMOJI_PATTERN = /[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]/gu
const NON_CONTENT_PUNCT_PATTERN = /[\s\p{P}\p{S}]/gu
// 匹配独立 @ 提及（排除邮箱中的 local@domain）
const AT_MENTION_PATTERN = /(?<![A-Za-z0-9._%+-])@[^\s@[\]，。！？、；：,!?;"'()（）]+/gu
const CHECK_IN_SPAM_PATTERN =
  /^(?:第一|第1|前排|前排占座|沙发|板凳|打卡|路过|来了|签到|水经验|每日一水|每日打卡|占座)[！!。.~～]*$/u
const REPEATED_DIGIT_SPAM_PATTERN = /^(\d)\1{5,}$/u

const AUTHOR_RULE_PREFIX_PATTERN = /^author\s*:\s*/iu
const REGEX_LITERAL_PATTERN = /^\/(.+)\/([a-zA-Z]*)$/u
const VALID_REGEX_FLAGS_PATTERN = /^[dgimsuvy]*$/u
const MAX_MATCH_TEXT_LENGTH = 2000

export function normalizeCommentStaticFilterPresets(value: unknown): CommentStaticFilterPreset[] {
  if (!Array.isArray(value)) return [...COMMENT_STATIC_FILTER_DEFAULT_PRESETS]

  const valid = new Set<CommentStaticFilterPreset>()
  for (const item of value) {
    if (
      typeof item === 'string' &&
      (COMMENT_STATIC_FILTER_PRESETS as readonly string[]).includes(item)
    ) {
      valid.add(item as CommentStaticFilterPreset)
    }
  }
  return Array.from(valid)
}

/**
 * 归一化评论正文：子回复剥离系统自动生成的「回复 @xxx :」前缀，避免影响纯 @ 与正则首部匹配。
 */
export function normalizeCommentBodyText(text: string, isReply = false): string {
  let normalized = text.trim()
  if (isReply && normalized) normalized = normalized.replace(REPLY_PREFIX_PATTERN, '').trim()
  return normalized.replace(/\s+/gu, ' ').trim()
}

function stripStatefulRegexFlags(flags: string): string {
  const unique = new Set<string>()
  for (const ch of flags) {
    if (ch === 'g' || ch === 'y') continue
    unique.add(ch)
  }
  return Array.from(unique).join('')
}

export function parseCommentStaticRules(rulesText: string): ParsedCommentStaticRules {
  const rules: CompiledStaticCommentRule[] = []
  const errors: CommentStaticRuleError[] = []
  if (typeof rulesText !== 'string' || !rulesText.trim()) return { rules, errors }

  const lines = rulesText.split(/\r?\n/u)
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index].trim()
    if (!raw) continue

    const line = index + 1
    let target: 'text' | 'author' = 'text'
    let expr = raw
    if (AUTHOR_RULE_PREFIX_PATTERN.test(raw)) {
      target = 'author'
      expr = raw.replace(AUTHOR_RULE_PREFIX_PATTERN, '').trim()
      if (!expr) continue
    }

    const regexMatch = REGEX_LITERAL_PATTERN.exec(expr)
    if (regexMatch) {
      const pattern = regexMatch[1]
      const rawFlags = regexMatch[2]
      if (!VALID_REGEX_FLAGS_PATTERN.test(rawFlags)) {
        errors.push({
          line,
          raw,
          error: `Invalid regex flags: ${rawFlags}`,
        })
        continue
      }

      try {
        const regex = new RegExp(pattern, stripStatefulRegexFlags(rawFlags))
        rules.push({
          line,
          raw,
          target,
          kind: 'regex',
          regex,
        })
      } catch (err) {
        errors.push({
          line,
          raw,
          error: err instanceof Error ? err.message : String(err),
        })
      }
      continue
    }

    rules.push({
      line,
      raw,
      target,
      kind: 'keyword',
      keywordLower: expr.toLowerCase(),
    })
  }

  return { rules, errors }
}

export function compileCommentStaticFilter(
  presets: readonly CommentStaticFilterPreset[],
  rulesText: string,
): CompiledCommentStaticFilter {
  const presetSet = new Set<CommentStaticFilterPreset>(presets)
  const parsed = parseCommentStaticRules(rulesText)
  return {
    presets: presetSet,
    rules: parsed.rules,
    errors: parsed.errors,
    hasAnyRule: presetSet.size > 0 || parsed.rules.length > 0,
  }
}

export function matchPureMentionPreset(
  comment: CommentStaticFilterInput,
  normalizedText: string,
): CommentStaticFilterMatch | null {
  if (!normalizedText || comment.isUp || comment.hasPictures) return null

  AT_MENTION_PATTERN.lastIndex = 0
  if (!AT_MENTION_PATTERN.test(normalizedText)) return null
  AT_MENTION_PATTERN.lastIndex = 0

  const remaining = normalizedText
    .replace(AT_MENTION_PATTERN, '')
    .replace(BILIBILI_EMOTE_PATTERN, '')
    .replace(EMOJI_PATTERN, '')
    .replace(NON_CONTENT_PUNCT_PATTERN, '')

  if (!remaining) {
    return {
      id: comment.id,
      lowQuality: true,
      source: 'static',
      category: '仅 @ 他人',
      reason: '仅 @ 他人无实质内容',
    }
  }

  return null
}

export function matchPureEmotePreset(
  comment: CommentStaticFilterInput,
  normalizedText: string,
): CommentStaticFilterMatch | null {
  if (!normalizedText || comment.isUp || comment.hasPictures) return null

  const hasEmote = BILIBILI_EMOTE_PATTERN.test(normalizedText) || EMOJI_PATTERN.test(normalizedText)
  BILIBILI_EMOTE_PATTERN.lastIndex = 0
  EMOJI_PATTERN.lastIndex = 0

  const withoutEmotes = normalizedText
    .replace(BILIBILI_EMOTE_PATTERN, '')
    .replace(EMOJI_PATTERN, '')
    .trim()

  const remainingText = withoutEmotes.replace(NON_CONTENT_PUNCT_PATTERN, '')
  if (!remainingText) {
    if (hasEmote) {
      return {
        id: comment.id,
        lowQuality: true,
        source: 'static',
        category: '无意义水评',
        reason: '纯表情无实质内容',
      }
    }
    if (withoutEmotes.length >= 6) {
      return {
        id: comment.id,
        lowQuality: true,
        source: 'static',
        category: '无意义水评',
        reason: '纯符号刷屏无内容',
      }
    }
  }

  return null
}

export function matchCheckInSpamPreset(
  comment: CommentStaticFilterInput,
  normalizedText: string,
): CommentStaticFilterMatch | null {
  if (!normalizedText || comment.isUp || comment.hasPictures) return null

  const withoutEmotes = normalizedText
    .replace(BILIBILI_EMOTE_PATTERN, '')
    .replace(EMOJI_PATTERN, '')
    .trim()
  if (!withoutEmotes) return null

  if (CHECK_IN_SPAM_PATTERN.test(withoutEmotes)) {
    return {
      id: comment.id,
      lowQuality: true,
      source: 'static',
      category: '无意义水评',
      reason: '纯占座打卡无内容',
    }
  }

  const remainingText = withoutEmotes.replace(NON_CONTENT_PUNCT_PATTERN, '')
  if (REPEATED_DIGIT_SPAM_PATTERN.test(remainingText)) {
    return {
      id: comment.id,
      lowQuality: true,
      source: 'static',
      category: '无意义水评',
      reason: '纯数字刷屏无内容',
    }
  }

  return null
}

function truncateRulePreview(raw: string, maxLen = 24): string {
  if (raw.length <= maxLen) return raw
  return `${raw.slice(0, maxLen)}…`
}

export function matchStaticCommentFilter(
  comment: CommentStaticFilterInput,
  compiled: CompiledCommentStaticFilter,
): CommentStaticFilterMatch | null {
  if (!compiled.hasAnyRule) return null

  const normalizedText = normalizeCommentBodyText(comment.text, comment.isReply).slice(
    0,
    MAX_MATCH_TEXT_LENGTH,
  )
  const author = (comment.author?.trim() ?? '').slice(0, 120)
  if (!normalizedText && !author) return null

  const textLower = normalizedText.toLowerCase()
  const authorLower = author.toLowerCase()

  // 先匹配用户自定义关键词 / 正则规则，便于明确反馈命中的自定义规则。
  for (const rule of compiled.rules) {
    const subject = rule.target === 'author' ? author : normalizedText
    if (!subject) continue

    const hit =
      rule.kind === 'regex'
        ? Boolean(rule.regex?.test(subject))
        : (rule.target === 'author' ? authorLower : textLower).includes(rule.keywordLower ?? '')

    if (hit) {
      return {
        id: comment.id,
        lowQuality: true,
        source: 'static',
        category: rule.kind === 'regex' ? '正则规则' : '关键词规则',
        reason: truncateRulePreview(rule.raw),
      }
    }
  }

  if (!normalizedText) return null

  if (compiled.presets.has('pureMention')) {
    const hit = matchPureMentionPreset(comment, normalizedText)
    if (hit) return hit
  }

  if (compiled.presets.has('pureEmote')) {
    const hit = matchPureEmotePreset(comment, normalizedText)
    if (hit) return hit
  }

  if (compiled.presets.has('checkInSpam')) {
    const hit = matchCheckInSpamPreset(comment, normalizedText)
    if (hit) return hit
  }

  return null
}
