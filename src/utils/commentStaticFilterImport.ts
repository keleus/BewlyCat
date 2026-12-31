import { parseCommentStaticRules } from './commentStaticFilter'

export const COMMENT_STATIC_FILTER_IMPORT_MAX_FILE_BYTES = 2 * 1024 * 1024
export const COMMENT_STATIC_FILTER_IMPORT_MAX_ENTRIES = 20_000
export const COMMENT_STATIC_FILTER_IMPORT_MAX_RULES = 5_000
export const COMMENT_STATIC_FILTER_IMPORT_PERFORMANCE_WARNING_THRESHOLD = 300

export type CommentStaticFilterImportFormat = 'json' | 'xml'

export type CommentStaticFilterImportErrorCode =
  | 'file_too_large'
  | 'unsupported_format'
  | 'invalid_json'
  | 'invalid_xml'
  | 'unsafe_xml'
  | 'invalid_structure'
  | 'too_many_entries'
  | 'too_many_rules'

export interface CommentStaticFilterImportSkipCounts {
  duplicate: number
  uid: number
  disabled: number
  empty: number
  multiline: number
  invalid: number
  unknown: number
}

export interface CommentStaticFilterImportSuccess {
  ok: true
  format: CommentStaticFilterImportFormat
  totalEntries: number
  rulesToAdd: string[]
  keywordCount: number
  regexCount: number
  existingRuleCount: number
  totalAfterImport: number
  skipped: CommentStaticFilterImportSkipCounts
  skippedTotal: number
}

export interface CommentStaticFilterImportFailure {
  ok: false
  errorCode: CommentStaticFilterImportErrorCode
  limit?: number
}

export type CommentStaticFilterImportResult =
  | CommentStaticFilterImportSuccess
  | CommentStaticFilterImportFailure

export interface ParseCommentStaticFilterImportOptions {
  content: string
  fileName?: string
  format?: CommentStaticFilterImportFormat
  existingRulesText?: string
}

export interface AppendCommentStaticFilterRulesResult {
  nextRulesText: string
  addedCount: number
  duplicateCount: number
}

const REGEX_LITERAL_META_CHARS = new Set([
  '.',
  '*',
  '+',
  '?',
  '^',
  '$',
  '{',
  '}',
  '(',
  ')',
  '|',
  '[',
  ']',
  '\\',
  '/',
])
const REGEX_KEYWORD_ESCAPE_PATTERN = /[.*+?^${}()|[\]\\/]/gu
const MULTILINE_PATTERN = /[\r\n\u2028\u2029]/u
const CASE_INSENSITIVE_REGEX_LINE_PATTERN = /^\/(.+)\/i$/u
const UNSAFE_XML_DECL_PATTERN = /<!(?:DOCTYPE|ENTITY)\b/iu
// 单条导入原始载荷上限（UTF-16 码元），与静态过滤正文截取上限保持一致，避免超大正则首次执行崩溃或预览过长。
const MAX_RULE_PAYLOAD_LENGTH = 2000

const ELEMENT_NODE = 1
const TEXT_NODE = 3
const CDATA_SECTION_NODE = 4
const COMMENT_NODE = 8

const textEncoder = new TextEncoder()

function isAsciiOnly(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 0x7f) return false
  }
  return true
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stripUtf8Bom(content: string): string {
  return content.startsWith('\uFEFF') ? content.slice(1) : content
}

function exceedsMaxBytes(content: string, maxBytes: number): boolean {
  if (content.length > maxBytes) return true
  if (content.length * 4 <= maxBytes) return false
  return textEncoder.encode(content).byteLength > maxBytes
}

function detectFormat(
  strippedContent: string,
  fileName?: string,
  explicitFormat?: CommentStaticFilterImportFormat,
): CommentStaticFilterImportFormat | null {
  if (explicitFormat) return explicitFormat

  if (typeof fileName === 'string' && fileName.trim()) {
    const lower = fileName.trim().toLowerCase()
    if (lower.endsWith('.json')) return 'json'
    if (lower.endsWith('.xml')) return 'xml'
    return null
  }

  const trimmed = strippedContent.trimStart()
  if (trimmed.startsWith('[')) return 'json'
  if (trimmed.startsWith('<')) return 'xml'
  return null
}

/**
 * If a rule line is a pure escaped literal `/.../i`, extracts its original literal text.
 * Returns null for any real regex pattern (e.g. `\d`, `.`, `[a-z]`).
 */
function extractLiteralFromCaseInsensitiveRegexLine(line: string): string | null {
  const match = CASE_INSENSITIVE_REGEX_LINE_PATTERN.exec(line)
  if (!match) return null

  const pattern = match[1]
  let literal = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]
    if (ch === '\\') {
      if (i + 1 >= pattern.length) return null
      const next = pattern[i + 1]
      if (!REGEX_LITERAL_META_CHARS.has(next)) return null
      literal += next
      i += 1
    } else if (REGEX_LITERAL_META_CHARS.has(ch)) {
      return null
    } else {
      literal += ch
    }
  }

  return literal
}

function createRuleDeduper(existingRulesText: string) {
  const exactLines = new Set<string>()
  // 非 ASCII 字面量在 JS 非 u 标志 /.../i 下不与 toLowerCase() 等价（如 k 与 K U+212A），
  // 仅对纯 ASCII 字面量做大小写折叠去重，非 ASCII 字面量保守按完整规则行精确去重。
  const asciiKeywordsLower = new Set<string>()

  if (typeof existingRulesText === 'string' && existingRulesText.length > 0) {
    for (const rawLine of existingRulesText.split(/\r?\n/u)) {
      const trimmed = rawLine.trim()
      if (trimmed) exactLines.add(trimmed)
    }
  }

  const parsed = parseCommentStaticRules(existingRulesText)
  for (const rule of parsed.rules) {
    if (rule.target !== 'text') continue
    if (rule.kind === 'keyword') {
      if (rule.raw.length <= MAX_RULE_PAYLOAD_LENGTH) {
        const equivalentRuleLine = convertKeywordToRuleLine(rule.raw)
        if (equivalentRuleLine) exactLines.add(equivalentRuleLine)
      }
      if (rule.keywordLower && isAsciiOnly(rule.raw)) asciiKeywordsLower.add(rule.keywordLower)
      continue
    }
    if (rule.kind === 'regex') {
      const literal = extractLiteralFromCaseInsensitiveRegexLine(rule.raw)
      if (literal !== null && isAsciiOnly(literal)) asciiKeywordsLower.add(literal.toLowerCase())
    }
  }

  return {
    validRuleCount: parsed.rules.length,
    tryAdd(ruleLine: string, asciiKeywordLower?: string): boolean {
      if (exactLines.has(ruleLine)) return false
      if (asciiKeywordLower !== undefined && asciiKeywordsLower.has(asciiKeywordLower)) return false
      exactLines.add(ruleLine)
      if (asciiKeywordLower !== undefined) asciiKeywordsLower.add(asciiKeywordLower)
      return true
    },
  }
}

function isValidRoundTripRegexRule(ruleLine: string): boolean {
  const parsed = parseCommentStaticRules(ruleLine)
  return (
    parsed.errors.length === 0 &&
    parsed.rules.length === 1 &&
    parsed.rules[0].target === 'text' &&
    parsed.rules[0].kind === 'regex'
  )
}

function convertKeywordToRuleLine(rawKeyword: string): string | null {
  const escaped = rawKeyword.replace(REGEX_KEYWORD_ESCAPE_PATTERN, '\\$&')
  const ruleLine = `/${escaped}/i`
  return isValidRoundTripRegexRule(ruleLine) ? ruleLine : null
}

function convertRegexToRuleLine(rawPattern: string): string | null {
  let source: string
  try {
    source = new RegExp(rawPattern).source
  } catch {
    return null
  }

  const ruleLine = `/${source}/`
  return isValidRoundTripRegexRule(ruleLine) ? ruleLine : null
}

interface ParsedXmlItem {
  enabledAttr?: string
  text: string
}

type XmlParseResult =
  | { ok: true; items: ParsedXmlItem[] }
  | { ok: false; errorCode: CommentStaticFilterImportErrorCode; limit?: number }

function parseBilibiliBlocklistXml(xml: string): XmlParseResult {
  if (!xml.trim()) return { ok: false, errorCode: 'invalid_xml' }
  if (UNSAFE_XML_DECL_PATTERN.test(xml)) return { ok: false, errorCode: 'unsafe_xml' }
  if (typeof DOMParser !== 'function') return { ok: false, errorCode: 'invalid_xml' }

  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.doctype) return { ok: false, errorCode: 'unsafe_xml' }

  const root = doc.documentElement
  if (
    !root ||
    root.localName === 'parsererror' ||
    doc.getElementsByTagNameNS('*', 'parsererror').length > 0
  ) {
    return { ok: false, errorCode: 'invalid_xml' }
  }

  if (root.tagName !== 'filters') {
    return { ok: false, errorCode: 'invalid_structure' }
  }

  const items: ParsedXmlItem[] = []

  for (let node = root.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === COMMENT_NODE) continue
    if (node.nodeType === TEXT_NODE) {
      if ((node.nodeValue ?? '').trim()) return { ok: false, errorCode: 'invalid_structure' }
      continue
    }
    if (node.nodeType !== ELEMENT_NODE) return { ok: false, errorCode: 'invalid_xml' }

    const element = node as Element
    if (element.tagName !== 'item') return { ok: false, errorCode: 'invalid_structure' }

    if (items.length >= COMMENT_STATIC_FILTER_IMPORT_MAX_ENTRIES) {
      return {
        ok: false,
        errorCode: 'too_many_entries',
        limit: COMMENT_STATIC_FILTER_IMPORT_MAX_ENTRIES,
      }
    }

    let text = ''
    for (let child = element.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === COMMENT_NODE) continue
      if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_SECTION_NODE) {
        text += child.nodeValue ?? ''
        continue
      }
      return { ok: false, errorCode: 'invalid_xml' }
    }

    items.push({
      enabledAttr: element.hasAttribute('enabled')
        ? (element.getAttribute('enabled') ?? '')
        : undefined,
      text,
    })
  }

  return { ok: true, items }
}

function sumSkipCounts(skipped: CommentStaticFilterImportSkipCounts): number {
  return (
    skipped.duplicate +
    skipped.uid +
    skipped.disabled +
    skipped.empty +
    skipped.multiline +
    skipped.invalid +
    skipped.unknown
  )
}

export function parseCommentStaticFilterImport(
  options: ParseCommentStaticFilterImportOptions,
): CommentStaticFilterImportResult {
  const { content, fileName, format: explicitFormat, existingRulesText = '' } = options

  if (exceedsMaxBytes(content, COMMENT_STATIC_FILTER_IMPORT_MAX_FILE_BYTES)) {
    return {
      ok: false,
      errorCode: 'file_too_large',
      limit: COMMENT_STATIC_FILTER_IMPORT_MAX_FILE_BYTES,
    }
  }

  const stripped = stripUtf8Bom(content)
  const format = detectFormat(stripped, fileName, explicitFormat)
  if (!format) return { ok: false, errorCode: 'unsupported_format' }

  if (stripped.includes('\u0000')) {
    return {
      ok: false,
      errorCode: format === 'json' ? 'invalid_json' : 'invalid_xml',
    }
  }

  const deduper = createRuleDeduper(existingRulesText)
  const rulesToAdd: string[] = []
  let keywordCount = 0
  let regexCount = 0
  const skipped: CommentStaticFilterImportSkipCounts = {
    duplicate: 0,
    uid: 0,
    disabled: 0,
    empty: 0,
    multiline: 0,
    invalid: 0,
    unknown: 0,
  }

  function acceptRule(
    kind: 'keyword' | 'regex',
    rawPayload: string,
  ): CommentStaticFilterImportFailure | null {
    if (!rawPayload.trim()) {
      skipped.empty += 1
      return null
    }
    if (MULTILINE_PATTERN.test(rawPayload)) {
      skipped.multiline += 1
      return null
    }
    if (rawPayload.length > MAX_RULE_PAYLOAD_LENGTH) {
      skipped.invalid += 1
      return null
    }

    const ruleLine =
      kind === 'keyword' ? convertKeywordToRuleLine(rawPayload) : convertRegexToRuleLine(rawPayload)
    if (!ruleLine) {
      skipped.invalid += 1
      return null
    }

    const asciiKeywordLower =
      kind === 'keyword' && isAsciiOnly(rawPayload) ? rawPayload.toLowerCase() : undefined
    if (!deduper.tryAdd(ruleLine, asciiKeywordLower)) {
      skipped.duplicate += 1
      return null
    }

    if (rulesToAdd.length >= COMMENT_STATIC_FILTER_IMPORT_MAX_RULES) {
      return {
        ok: false,
        errorCode: 'too_many_rules',
        limit: COMMENT_STATIC_FILTER_IMPORT_MAX_RULES,
      }
    }

    rulesToAdd.push(ruleLine)
    if (kind === 'keyword') keywordCount += 1
    else regexCount += 1
    return null
  }

  let totalEntries = 0

  if (format === 'json') {
    let parsed: unknown
    try {
      parsed = JSON.parse(stripped)
    } catch {
      return { ok: false, errorCode: 'invalid_json' }
    }

    if (!Array.isArray(parsed)) return { ok: false, errorCode: 'invalid_structure' }
    if (parsed.length > COMMENT_STATIC_FILTER_IMPORT_MAX_ENTRIES) {
      return {
        ok: false,
        errorCode: 'too_many_entries',
        limit: COMMENT_STATIC_FILTER_IMPORT_MAX_ENTRIES,
      }
    }

    if (
      parsed.length > 0 &&
      !parsed.some(
        (item) =>
          isPlainRecord(item) && Object.hasOwn(item, 'type') && Object.hasOwn(item, 'filter'),
      )
    ) {
      return { ok: false, errorCode: 'invalid_structure' }
    }

    totalEntries = parsed.length

    for (const item of parsed) {
      if (!isPlainRecord(item)) {
        skipped.invalid += 1
        continue
      }

      if (Object.hasOwn(item, 'opened') && item.opened !== undefined) {
        if (typeof item.opened !== 'boolean') {
          skipped.invalid += 1
          continue
        }
        if (item.opened === false) {
          skipped.disabled += 1
          continue
        }
      }

      if (
        !Object.hasOwn(item, 'type') ||
        !Object.hasOwn(item, 'filter') ||
        typeof item.filter !== 'string'
      ) {
        skipped.invalid += 1
        continue
      }

      if (item.type === 2) {
        if (!item.filter.trim()) skipped.empty += 1
        else skipped.uid += 1
        continue
      }

      if (item.type === 0 || item.type === 1) {
        const failure = acceptRule(item.type === 0 ? 'keyword' : 'regex', item.filter)
        if (failure) return failure
        continue
      }

      if (typeof item.type === 'number' || typeof item.type === 'string') skipped.unknown += 1
      else skipped.invalid += 1
    }
  } else {
    const xmlResult = parseBilibiliBlocklistXml(stripped)
    if (!xmlResult.ok) return xmlResult

    totalEntries = xmlResult.items.length

    for (const item of xmlResult.items) {
      if (item.enabledAttr !== undefined) {
        const normalizedEnabled = item.enabledAttr.trim().toLowerCase()
        if (normalizedEnabled === 'false') {
          skipped.disabled += 1
          continue
        }
        if (normalizedEnabled !== 'true') {
          skipped.invalid += 1
          continue
        }
      }

      const rawText = item.text
      if (!rawText.trim()) {
        skipped.empty += 1
        continue
      }

      if (rawText.startsWith('u=')) {
        if (!rawText.slice(2).trim()) skipped.empty += 1
        else skipped.uid += 1
        continue
      }

      if (rawText.startsWith('t=') || rawText.startsWith('r=')) {
        const failure = acceptRule(rawText.startsWith('t=') ? 'keyword' : 'regex', rawText.slice(2))
        if (failure) return failure
        continue
      }

      if (MULTILINE_PATTERN.test(rawText)) skipped.multiline += 1
      else skipped.unknown += 1
    }
  }

  return {
    ok: true,
    format,
    totalEntries,
    rulesToAdd,
    keywordCount,
    regexCount,
    existingRuleCount: deduper.validRuleCount,
    totalAfterImport: deduper.validRuleCount + rulesToAdd.length,
    skipped,
    skippedTotal: sumSkipCounts(skipped),
  }
}

/**
 * Appends imported rules to the existing textarea text without altering existing lines or draft text,
 * re-checking against the latest existing rules for deduplication.
 */
export function appendCommentStaticFilterRules(
  existingRulesText: string,
  rulesToAdd: readonly string[],
): AppendCommentStaticFilterRulesResult {
  const safeExisting = typeof existingRulesText === 'string' ? existingRulesText : ''
  if (rulesToAdd.length === 0) {
    return { nextRulesText: safeExisting, addedCount: 0, duplicateCount: 0 }
  }

  const deduper = createRuleDeduper(safeExisting)
  const uniqueToAppend: string[] = []
  let duplicateCount = 0

  for (const ruleLine of rulesToAdd) {
    const trimmed = ruleLine.trim()
    if (!trimmed) continue

    const literal = extractLiteralFromCaseInsensitiveRegexLine(trimmed)
    const asciiKeywordLower =
      literal !== null && isAsciiOnly(literal) ? literal.toLowerCase() : undefined
    if (!deduper.tryAdd(trimmed, asciiKeywordLower)) {
      duplicateCount += 1
      continue
    }

    uniqueToAppend.push(trimmed)
  }

  if (uniqueToAppend.length === 0) {
    return { nextRulesText: safeExisting, addedCount: 0, duplicateCount }
  }

  const appendedBlock = uniqueToAppend.join('\n')
  // parseCommentStaticRules 只按 /\r?\n/ 分行，因此末尾单独的 \r 仍需补 \n。
  const nextRulesText =
    safeExisting.length === 0
      ? appendedBlock
      : safeExisting.endsWith('\n')
        ? `${safeExisting}${appendedBlock}`
        : `${safeExisting}\n${appendedBlock}`

  return {
    nextRulesText,
    addedCount: uniqueToAppend.length,
    duplicateCount,
  }
}
