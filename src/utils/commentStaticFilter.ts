export const COMMENT_STATIC_FILTER_PRESETS = [
  'pureMention',
  'pureEmote',
  'checkInSpam',
  'aiSummarySummon',
  'requestResource',
] as const

export type CommentStaticFilterPreset = (typeof COMMENT_STATIC_FILTER_PRESETS)[number]

// 新增的「召唤 AI 总结」「求文档/资料/源码」预设默认保守关闭，不擅自改变老用户与默认过滤行为。
export const COMMENT_STATIC_FILTER_DEFAULT_PRESETS: CommentStaticFilterPreset[] = [
  'pureMention',
  'pureEmote',
  'checkInSpam',
]

export interface CommentStaticFilterInput {
  id: string
  author?: string
  text: string
  isReply?: boolean
  isUp?: boolean
  isSelf?: boolean
  hasPictures?: boolean
}

export function normalizePositiveMid(value: unknown): string {
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) return ''
    return String(value)
  }
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!/^[1-9]\d*$/u.test(trimmed)) return ''
  return trimmed
}

export function isExemptCommentAuthor(comment: { isUp?: boolean; isSelf?: boolean }): boolean {
  return comment.isUp === true || comment.isSelf === true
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

const URL_OR_EMAIL_PATTERN =
  /https?:\/\/|www\.|(?:github|gitee)\.com|pan\.baidu\.com|b23\.tv|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/iu
// 线性预处理尾标点/省略号，避免正则末尾多重重复量词导致回溯。
const TRAILING_PUNCT_PATTERN = /[\s？?！!。.~～….]+$/u

const AI_SUMMARY_MAX_LENGTH = 60
const AI_SUMMARY_GUARDRAIL_PATTERN =
  /好用|难用|错了|不准|漏了|胡说|瞎说|太强|厉害|能力|模型|接口|api|提示词|prompt|部署|显存|训练|微调|原理|对比|评测|为什么|为何|怎么用|如何用|教程|报错|bug|确实|感觉|觉得|认为|其实|但是|不过|虽然|因为|所以|以前|现在|今天我用|我用|自己看|不太行/iu
const KNOWN_AI_BOT_MENTION_PREFIX_PATTERN =
  /^@(?:豆包|元宝|腾讯元宝|千问|通义千问|通义|kimi|deepseek|深度求索|文心一言|文心|智谱清言|智谱|讯飞星火|星火|混元|chatgpt|claude|gemini|grok|copilot|perplexity|ai(?:视频)?小?助[理手]|ai总结(?:助手|机器人)?|视频总结(?:小?助[理手]|机器人|ai)?|省流(?:小?助[理手]|机器人|ai)|b站ai|哔哩哔哩ai|bilibili[_-]?ai|askai|总结(?:机器人|bot|ai))(?:官方|小?助[理手]|机器人|ai|bot)?[\s,，:：]+/iu
const KNOWN_AI_SUMMARY_CMD_PATTERN =
  /^(?:请|麻烦|帮我|帮忙|快|来|给我|替我|赶紧)?(?:总结|概括|提炼|归纳|省流|划重点|梳理|整理|记下来|小本本记下来|记小本本|做个?笔记|说说|讲讲|介绍一下|解释一下|分析一下|复盘|tldr|tl;dr)(?:一?下|个)?(?:(?:这个|这期|本期|本|该|上面|原)?(?:视频|内容|重点|要点|核心|大纲|摘要|观点|结论)?(?:讲的|讲了|说的|里的|的)?(?:什么|啥|内容|重点|要点|核心|大纲|摘要|三点|几点|东西|意思)?)?$/iu
// 仅识别明确以独立 AI/GPT/LLM/总结 + 助手/机器人 结尾的账号，排除 xiaobai/kailin 等含无关 ai 字母的普通用户名。
const EXPLICIT_AI_HANDLE_PATTERN =
  /(?:(?:^|[^a-z])(?:ai|gpt|llm)(?:小?助[理手]|机器人|总结|bot)|总结(?:机器人|bot))$/iu
const AI_NAMED_HANDLE_SUMMARY_CMD_PATTERN =
  /^@([^\s@[\]，。！？、；：,!?;"'()（）]+)[\s,，:：]+(?:请|麻烦|帮我|帮忙|给我|替我)?(?:总结|概括|提炼|归纳|省流|划重点)(?:一?下|个)?(?:(?:这个|这期|本期|本)?(?:视频(?:的)?|内容|重点|要点|核心|大纲|摘要))?$/iu
const DIRECT_AI_SUMMARY_SUMMON_PATTERN =
  /^(?:(?:召唤|呼叫|请|让|叫|求|麻烦)\s*(?:ai|豆包|元宝|千问|通义千问|kimi|deepseek|chatgpt|省流助手|视频小助理)\s*(?:帮我|帮忙|来|给我)?(?:总结|概括|提炼|归纳|省流|划重点)(?:一?下|个)?(?:(?:这个|这期|本期|本)?视频(?:讲的|讲了|说的|里的|的)?(?:什么|啥|内容|重点|要点|核心|大纲|摘要)?)?|(?:ai|豆包|元宝|千问|通义千问|kimi|deepseek|chatgpt|省流助手|视频小助理)\s*(?:(?:帮我|帮忙|来|给我)(?:总结|概括|提炼|归纳|省流|划重点)(?:一?下|个)?(?:(?:这个|这期|本期|本)?视频(?:讲的|讲了|说的|里的|的)?(?:什么|啥|内容|重点|要点|核心|大纲|摘要)?)?|(?:总结|概括|提炼|归纳|省流|划重点)(?:一?下|个)(?:(?:这个|这期|本期|本)?视频(?:讲的|讲了|说的|里的|的)?(?:什么|啥|内容|重点|要点|核心|大纲|摘要)?)?|(?:总结|概括|提炼|归纳|省流|划重点)(?:这个|这期|本期|本)视频(?:讲的|讲了|说的|里的|的)?(?:什么|啥|内容|重点|要点|核心|大纲|摘要)?))$/iu

const RESOURCE_REQUEST_MAX_LENGTH = 36
const RESOURCE_REQUEST_GUARDRAIL_PATTERN =
  /报错|错误|异常|失败|bug|问题|为什么|为何|怎么写|怎么用|如何|原理|区别|实现|第[一二三四五六七八九十\d]+[页行章段节集课]|配置|安装|运行|编译|调试|复现|已经|已上传|已发|已放|在这[里儿]|放[在到]|简介|置顶|分享给大家|给大家|欢迎|开源了|整理了|写了|做了|看完了|看完|学到了|讲得|不错|很清楚|推荐|哪里错/iu
const RESOURCE_PREFIX_PART =
  '(?:(?:已?一键三连|一键三连|已?三连了?|已?关注了?|已?点赞了?|已?投币了?|已?收藏了?|谢谢|感谢|多谢|辛苦了?|大佬|老师|博主|作者|老哥|佬|阿婆主?|up主?|请问|麻烦|拜托|好人一生平安|求问)[\\s,，!！。.~～]*){0,2}'
const RESOURCE_SCOPE_PART =
  '(?:一?[份下个套]|视频里的?|视频中的?|这期的?|本期的?|里面的?|上面(?:说的)?|提到的?|同款|完整版?|全套|配套|相关|学习|参考|课程|项目|教学|电子)?'
const RESOURCE_TARGET_PART =
  '(?:文档|资料|源码|源代码|代码|课件|笔记|ppt|pdf|工程文件|项目文件|项目源码|开源代码|开源地址|仓库地址|github(?:地址|链接)?|网盘(?:链接)?)(?:链接|地址|文件|包)?'
const RESOURCE_SUFFIX_PART =
  '(?:[\\s,，!！。.~～]*(?:吗|嘛|呢|呀|啊|呗|么|不|可以吗|行吗|好吗|谢谢|感谢|多谢|谢谢up主?|感谢up主?|谢谢大佬|感谢大佬|谢谢老师|万分感谢|感激不尽|辛苦了|好人一生平安|已?三连|已?关注)){0,2}[\\s？?！!。.~～…]*$'
const RESOURCE_DIRECT_BEG_PATTERN = new RegExp(
  `^${RESOURCE_PREFIX_PART}(?:跪?求|球|蹲(?:一?个)?)(?:一?[份下个]|(?:up主?|大佬|老师|博主)?(?:发|分享|给|私信?发?)(?:一?下|一?份|个)?)?${RESOURCE_SCOPE_PART}${RESOURCE_TARGET_PART}${RESOURCE_SUFFIX_PART}`,
  'iu',
)
const RESOURCE_MODAL_ASK_PATTERN = new RegExp(
  `^${RESOURCE_PREFIX_PART}(?:(?:能|可以|能否|能不能|麻烦|帮我|帮忙|求|请问)(?:发|分享|提供|给|私信|私发|传)(?:一?下|一?份|个|我一?份|我一?下|我个)?${RESOURCE_SCOPE_PART}${RESOURCE_TARGET_PART}|(?:发|分享|提供|给|私信|私发)(?:一?下|一?份|个|我一?份|我一?下|我个)?${RESOURCE_SCOPE_PART}${RESOURCE_TARGET_PART}[\\s,，]*(?:吗|嘛|呢|呗|可以吗|行吗|好吗|[?？]))${RESOURCE_SUFFIX_PART}`,
  'iu',
)
// 区分陈述句「有资料/有文档/有源码」与明确疑问句「有资料吗」「有没有源码」。
const RESOURCE_WHERE_ASK_PATTERN = new RegExp(
  `^${RESOURCE_PREFIX_PART}(?:有没有${RESOURCE_SCOPE_PART}${RESOURCE_TARGET_PART}|有${RESOURCE_SCOPE_PART}${RESOURCE_TARGET_PART}[\\s,，]*(?:吗|嘛|呢|么|不|[?？])|${RESOURCE_SCOPE_PART}${RESOURCE_TARGET_PART}(?:在[哪儿里]+|怎么(?:获取|拿|领|下载|找)|有吗|有没有|在哪领|在哪下|在哪看|能分享吗|可以分享吗|可以发一?下吗|发一?下))${RESOURCE_SUFFIX_PART}`,
  'iu',
)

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

function stripEmotesAndCompact(text: string): string {
  return text
    .replace(BILIBILI_EMOTE_PATTERN, ' ')
    .replace(EMOJI_PATTERN, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

export function matchPureMentionPreset(
  comment: CommentStaticFilterInput,
  normalizedText: string,
): CommentStaticFilterMatch | null {
  if (!normalizedText || isExemptCommentAuthor(comment) || comment.hasPictures) return null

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

export function matchAiSummarySummonPreset(
  comment: CommentStaticFilterInput,
  normalizedText: string,
): CommentStaticFilterMatch | null {
  if (!normalizedText || isExemptCommentAuthor(comment) || comment.hasPictures) return null

  const body = stripEmotesAndCompact(normalizedText)
  if (!body || body.length > AI_SUMMARY_MAX_LENGTH) return null
  if (URL_OR_EMAIL_PATTERN.test(body) || AI_SUMMARY_GUARDRAIL_PATTERN.test(body)) return null

  const trimmedBody = body.replace(TRAILING_PUNCT_PATTERN, '').trim()
  if (!trimmedBody) return null

  const knownBotMatch = KNOWN_AI_BOT_MENTION_PREFIX_PATTERN.exec(trimmedBody)
  if (knownBotMatch) {
    const rest = trimmedBody.slice(knownBotMatch[0].length).trim()
    if (rest && KNOWN_AI_SUMMARY_CMD_PATTERN.test(rest)) {
      return {
        id: comment.id,
        lowQuality: true,
        source: 'static',
        category: '召唤 AI 总结',
        reason: '召唤 AI 总结视频内容',
      }
    }
  }

  const aiHandleMatch = AI_NAMED_HANDLE_SUMMARY_CMD_PATTERN.exec(trimmedBody)
  if (aiHandleMatch && EXPLICIT_AI_HANDLE_PATTERN.test(aiHandleMatch[1])) {
    return {
      id: comment.id,
      lowQuality: true,
      source: 'static',
      category: '召唤 AI 总结',
      reason: '召唤 AI 总结视频内容',
    }
  }

  if (DIRECT_AI_SUMMARY_SUMMON_PATTERN.test(trimmedBody)) {
    return {
      id: comment.id,
      lowQuality: true,
      source: 'static',
      category: '召唤 AI 总结',
      reason: '召唤 AI 总结视频内容',
    }
  }

  return null
}

export function matchRequestResourcePreset(
  comment: CommentStaticFilterInput,
  normalizedText: string,
): CommentStaticFilterMatch | null {
  if (!normalizedText || isExemptCommentAuthor(comment) || comment.hasPictures) return null

  const body = stripEmotesAndCompact(normalizedText)
  if (!body || body.length > RESOURCE_REQUEST_MAX_LENGTH) return null
  if (URL_OR_EMAIL_PATTERN.test(body) || RESOURCE_REQUEST_GUARDRAIL_PATTERN.test(body)) return null

  if (
    RESOURCE_DIRECT_BEG_PATTERN.test(body) ||
    RESOURCE_MODAL_ASK_PATTERN.test(body) ||
    RESOURCE_WHERE_ASK_PATTERN.test(body)
  ) {
    return {
      id: comment.id,
      lowQuality: true,
      source: 'static',
      category: '求资料/源码',
      reason: '单纯求文档/资料/源码',
    }
  }

  return null
}

export function matchPureEmotePreset(
  comment: CommentStaticFilterInput,
  normalizedText: string,
): CommentStaticFilterMatch | null {
  if (!normalizedText || isExemptCommentAuthor(comment) || comment.hasPictures) return null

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
  if (!normalizedText || isExemptCommentAuthor(comment) || comment.hasPictures) return null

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

function testStaticRegexRule(rule: CompiledStaticCommentRule, subject: string): boolean {
  if (!rule.regex) return false
  try {
    return rule.regex.test(subject)
  } catch {
    // 某些超大/复杂正则会在首次执行 .test() 时抛出异常（如 V8 Regular expression too large）；
    // 最小范围隔离单条异常并停用该编译实例，继续匹配后续规则与内置预设。
    rule.regex = undefined
    return false
  }
}

export function matchStaticCommentFilter(
  comment: CommentStaticFilterInput,
  compiled: CompiledCommentStaticFilter,
): CommentStaticFilterMatch | null {
  // UP 主与当前登录者本人的主评和回复始终免过滤（包括自定义作者/关键词/正则与全部内置预设）。
  if (isExemptCommentAuthor(comment)) return null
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
        ? testStaticRegexRule(rule, subject)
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

  if (compiled.presets.has('aiSummarySummon')) {
    const hit = matchAiSummarySummonPreset(comment, normalizedText)
    if (hit) return hit
  }

  if (compiled.presets.has('requestResource')) {
    const hit = matchRequestResourcePreset(comment, normalizedText)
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
