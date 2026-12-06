import { reactive } from 'vue'

import type { CommentReplyPaginationMode, CommentReplyTreeMode } from '~/logic/storage'
import { normalizeCommentLocation } from '~/utils/commentUserInfo'

export const INITIAL_VISIBLE_COMMENTS = 10
export const VISIBLE_COMMENTS_STEP = 10
export const SUB_REPLY_PAGE_SIZE = 10
export const SUB_REPLY_LOAD_MORE_PAGE_SIZE = 20

export interface CommentTarget {
  oid: string
  type: number
}

interface RawComment {
  rpid?: number
  rpid_str?: string
  parent?: number
  parent_str?: string
  ctime?: number
  like?: number
  action?: number
  count?: number
  rcount?: number
  member?: { mid?: string; uname?: string; avatar?: string; sex?: string }
  reply_control?: {
    location?: string
    is_up_top?: boolean
    up_like?: boolean
    up_reply?: boolean
    time_desc?: string
  }
  up_action?: { like?: boolean; reply?: boolean }
  content?: {
    message?: string
    emote?: Record<string, { url?: string; size?: number }>
    pictures?: Array<{ img_src?: string; img_width?: number; img_height?: number }>
    at_name_to_mid?: Record<string, number | string>
    members?: Array<{ mid?: string; uname?: string }>
    jump_url?: Record<string, { title?: string; pc_url?: string; app_url_schema?: string }>
  }
  replies?: RawComment[] | null
}

export interface CommentPageData {
  replies?: RawComment[] | null
  top_replies?: RawComment[] | null
  top?: {
    admin?: RawComment | null
    upper?: RawComment | null
  } | null
  upper?: {
    mid?: number | string
    top?: RawComment | null
  } | null
  cursor?: {
    all_count?: number
    is_end?: boolean
    is_begin?: boolean
    mode?: number
    pagination_reply?: { next_offset?: string } | null
  } | null
  page?: { num?: number; count?: number; acount?: number; size?: number }
  control?: { input_disable?: boolean; root_input_text?: string; child_input_text?: string }
}

export type RawCommentData = RawComment

export interface CommentContentPart {
  text: string
  image?: string
  emojiSize?: 1 | 2
  url?: string
  /** 搜索词等跳转链接显示的标题，与原文不同时作为提示 */
  title?: string
}

export interface CommentPictureDim {
  width: number
  height: number
}

export interface PreviewComment {
  missing?: false
  id: string
  parentId: string
  mid: string
  author: string
  avatar: string
  sex: string
  location: string
  time: number
  timeDesc: string
  content: CommentContentPart[]
  pictures: string[]
  pictureDims: CommentPictureDim[]
  likeCount: number
  isTop?: boolean
  upLiked?: boolean
  upReplied?: boolean
  liked: boolean
  liking: boolean
  deleting: boolean
  collapsed: boolean
  replyCount: number
  hotReplies: PreviewComment[]
  repliesExpanded: boolean
  replies: PreviewComment[]
  replyPage: number
  /** 页码分页模式下的当前页（1-based）及页缓存 */
  replyCurrentPage: number
  replyTotalPages: number
  replyFailedPage?: number
  replyPages: Record<number, PreviewComment[]>
  repliesLoading: boolean
  repliesError: string
  repliesDone: boolean
}

export type CommentSort = 0 | 1

export interface CommentReplyTarget {
  root: PreviewComment
  comment: PreviewComment
}

export interface CommentPreviewState {
  sort: CommentSort
  expanded: boolean
  target?: CommentTarget
  /** 接口返回的评论区作者 mid，兜底识别 UP 主徽标 */
  upperMid: string
  /** 接口返回的真实评论总数 */
  totalCount?: number
  /** WBI 主评论接口下一页游标 */
  nextOffset: string
  /** 首屏 WBI 接口异常时降级至旧版 pn 分页接口 */
  useLegacyApi: boolean
  /** 当前流式展开展示的一级评论上限（支持首屏分批展示 + 点击查看更多） */
  visibleCount: number
  comments: PreviewComment[]
  page: number
  loading: boolean
  error: string
  done: boolean
  /** 评论区接口返回的输入控制，仅在首屏刷新 */
  inputDisabled: boolean
  rootPlaceholder: string
  childPlaceholder: string
  replyTarget?: CommentReplyTarget
}

export function createCommentPreview(): CommentPreviewState {
  return reactive({
    sort: 1,
    expanded: false,
    upperMid: '',
    totalCount: undefined,
    nextOffset: '',
    useLegacyApi: false,
    visibleCount: INITIAL_VISIBLE_COMMENTS,
    comments: [],
    page: 0,
    loading: false,
    error: '',
    done: false,
    inputDisabled: false,
    rootPlaceholder: '',
    childPlaceholder: '',
  })
}

export function toggleCommentPreview(state: CommentPreviewState) {
  state.expanded = !state.expanded
}

function safeImageUrl(value?: string) {
  if (!value) return ''
  try {
    const url = new URL(value, 'https://www.bilibili.com')
    if (!['http:', 'https:'].includes(url.protocol)) return ''
    url.protocol = 'https:'
    return url.href
  } catch {
    return ''
  }
}

function safeLinkUrl(value?: string) {
  const url = safeImageUrl(value)
  return url && /^https:\/\/(?:[\w-]+\.)*(?:bilibili\.com|b23\.tv)\//.test(url) ? url : ''
}

function getJumpUrl(keyword: string, jump: { pc_url?: string; app_url_schema?: string }) {
  const pcUrl = safeLinkUrl(jump.pc_url)
  if (pcUrl) return pcUrl
  if (/^(?:av\d+|BV[\dA-Z]{10})$/i.test(keyword)) return `https://www.bilibili.com/video/${keyword}`
  if (jump.app_url_schema?.startsWith('bilibili://search'))
    return `https://search.bilibili.com/all?keyword=${encodeURIComponent(keyword)}`
  return ''
}

/** 只替换接口明确给出的表情、@ 用户和跳转词，不向页面插入评论 HTML。 */
function normalizeContent(content: RawComment['content']): CommentContentPart[] {
  const message = content?.message || ''
  const emotes = content?.emote || {}
  const mentions = new Map<string, string>()
  for (const member of content?.members || []) {
    if (member.uname && member.mid) mentions.set(`@${member.uname}`, String(member.mid))
  }
  for (const [name, mid] of Object.entries(content?.at_name_to_mid || {})) {
    if (name && mid) mentions.set(`@${name}`, String(mid))
  }
  const jumps = new Map<string, CommentContentPart>()
  for (const [keyword, jump] of Object.entries(content?.jump_url || {})) {
    const url = keyword && jump ? getJumpUrl(keyword, jump) : ''
    if (url)
      jumps.set(keyword, {
        text: keyword,
        url,
        title: jump.title && jump.title !== keyword ? jump.title : undefined,
      })
  }
  const tokens = [...new Set([...Object.keys(emotes), ...mentions.keys(), ...jumps.keys()])]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
  if (!tokens.length) return message ? [{ text: message }] : []
  const pattern = new RegExp(
    `(${tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'g',
  )
  return message
    .split(pattern)
    .filter(Boolean)
    .map((text) => {
      const emote = emotes[text]
      const image = safeImageUrl(emote?.url)
      if (image) return { text, image, emojiSize: Number(emote?.size) === 2 ? 2 : 1 }
      const mid = mentions.get(text)
      if (mid && /^\d+$/.test(mid)) return { text, url: `https://space.bilibili.com/${mid}` }
      return jumps.get(text) || { text }
    })
}

export function normalizeComment(raw: RawComment, forceTop = false): PreviewComment {
  const replies = normalizeComments(raw.replies)
  const replyCount = Math.max(Number(raw.rcount ?? raw.count) || 0, replies.length)
  const hotReplies = replies.slice(0, 3)
  const pictureEntries = (raw.content?.pictures || [])
    .map((picture) => ({
      url: safeImageUrl(picture.img_src),
      width: Math.max(0, Number(picture.img_width) || 0),
      height: Math.max(0, Number(picture.img_height) || 0),
    }))
    .filter((entry) => Boolean(entry.url))

  return {
    id: String(raw.rpid_str || raw.rpid || ''),
    parentId: String(raw.parent_str || raw.parent || '0'),
    mid: String(raw.member?.mid || ''),
    author: raw.member?.uname || '',
    avatar: safeImageUrl(raw.member?.avatar),
    sex: raw.member?.sex || '',
    location: normalizeCommentLocation(raw.reply_control?.location),
    time: Number(raw.ctime) || 0,
    timeDesc: String(raw.reply_control?.time_desc || '').trim(),
    content: normalizeContent(raw.content),
    pictures: pictureEntries.map((entry) => entry.url),
    pictureDims: pictureEntries.map((entry) => ({ width: entry.width, height: entry.height })),
    likeCount: Math.max(0, Number(raw.like) || 0),
    isTop: forceTop || Boolean(raw.reply_control?.is_up_top),
    upLiked: Boolean(raw.up_action?.like || raw.reply_control?.up_like),
    upReplied: Boolean(raw.up_action?.reply || raw.reply_control?.up_reply),
    liked: Number(raw.action) === 1,
    liking: false,
    deleting: false,
    collapsed: false,
    replyCount,
    // 列表接口的 replies 是热门摘要；与按顺序分页的完整回复分开保存。
    hotReplies,
    repliesExpanded: false,
    replies: [],
    replyPage: 0,
    replyCurrentPage: 1,
    replyTotalPages: Math.max(1, Math.ceil(replyCount / SUB_REPLY_PAGE_SIZE)),
    replyPages: {},
    repliesLoading: false,
    repliesError: '',
    repliesDone: replyCount <= hotReplies.length,
  }
}

export function normalizeComments(raw?: RawComment[] | null, forceTop = false): PreviewComment[] {
  const seen = new Set<string>()
  return (Array.isArray(raw) ? raw : [])
    .map((item) => normalizeComment(item, forceTop))
    .filter((comment) => {
      if (!comment.id || seen.has(comment.id)) return false
      seen.add(comment.id)
      return true
    })
}

/** 提取并去重接口返回的置顶评论（兼容 WBI main 的 top_replies 及旧版 top.admin / top.upper / upper.top）。 */
export function extractTopComments(data: CommentPageData): PreviewComment[] {
  const rawTops: RawComment[] = []
  if (Array.isArray(data.top_replies)) rawTops.push(...data.top_replies)
  if (data.top?.admin) rawTops.push(data.top.admin)
  if (data.top?.upper) rawTops.push(data.top.upper)
  if (data.upper?.top) rawTops.push(data.upper.top)
  return normalizeComments(rawTops, true)
}

export function mergeComments(
  existing: PreviewComment[],
  incoming: PreviewComment[],
  replace = false,
) {
  const byId = new Map(existing.map((comment) => [comment.id, comment]))
  // 复用已显示对象，避免翻页覆盖刚完成的点赞及树折叠状态。
  const result = replace ? [] : [...existing]
  const seen = new Set(result.map((comment) => comment.id))
  for (const comment of incoming) {
    if (!seen.has(comment.id)) {
      const cached = byId.get(comment.id)
      if (cached) {
        // 完整回复可能补齐摘要里缺失的父节点和用户信息，交互状态仍沿用原对象。
        Object.assign(cached, {
          parentId: comment.parentId,
          mid: comment.mid,
          author: comment.author,
          avatar: comment.avatar,
          sex: comment.sex,
          location: comment.location,
          time: comment.time,
          timeDesc: comment.timeDesc,
          content: comment.content,
          pictures: comment.pictures,
          pictureDims: comment.pictureDims,
          isTop: cached.isTop || comment.isTop,
          upLiked: comment.upLiked,
          upReplied: comment.upReplied,
        })
      }
      result.push(cached || comment)
      seen.add(comment.id)
    }
  }
  return result
}

export function isCommentPageDone(data: CommentPageData, page: number) {
  if (data.cursor) {
    if (data.cursor.is_end) return true
    if (!data.cursor.pagination_reply?.next_offset) return true
    if (!data.replies?.length && !extractTopComments(data).length) return true
    return false
  }
  if (!data.replies?.length) return true
  const pageSize = Number(data.page?.size) || 20
  return data.page?.count !== undefined
    ? page * pageSize >= data.page.count
    : data.replies.length < pageSize
}

export function getActiveSubReplies(
  root: PreviewComment,
  paginationMode: CommentReplyPaginationMode = 'loadMore',
): PreviewComment[] {
  if (!root.repliesExpanded) return root.hotReplies
  if (paginationMode === 'pagination') {
    const pageReplies = root.replyPages[root.replyCurrentPage]
    if (pageReplies) return pageReplies
  }
  return root.replyPage > 0 ? root.replies : root.hotReplies
}

export interface CommentRow {
  comment: CommentTreeComment
  parentId: string | null
  depth: number
  hasChildren: boolean
  collapsed: boolean
  hideBody: boolean
}

export interface MissingComment {
  missing: true
  id: string
  parentId: string
  author: string
  message: string
  collapsed: boolean
}

export type CommentTreeComment = PreviewComment | MissingComment

// 按主评论保留占位节点，分页和重新计算树时仍可复用其折叠状态。
const missingParentsByRoot = new WeakMap<PreviewComment, Map<string, MissingComment>>()

export function getCommentRows(
  root: PreviewComment,
  tree: boolean,
  mode: CommentReplyTreeMode,
  paginationMode: CommentReplyPaginationMode = 'loadMore',
): CommentRow[] {
  const replies = getActiveSubReplies(root, paginationMode)
  const all = [root, ...replies.filter((reply) => reply.id !== root.id)]
  if (!tree)
    // 关闭树状连线时仍保持 B 站原生的一级主评论与二级楼中楼视觉缩进层级。
    return all.map((comment) => ({
      comment,
      parentId: comment === root ? null : root.id,
      depth: comment === root ? 0 : 1,
      hasChildren: false,
      collapsed: false,
      hideBody: false,
    }))

  const byId = new Map<string, CommentTreeComment>(all.map((comment) => [comment.id, comment]))
  const orderById = new Map(all.map((comment, index) => [comment.id, index]))
  const knownComments = new Map(
    [...root.hotReplies, ...root.replies, ...Object.values(root.replyPages).flat()].map(
      (comment) => [comment.id, comment],
    ),
  )
  let missingParents = missingParentsByRoot.get(root)
  if (!missingParents) {
    missingParents = new Map()
    missingParentsByRoot.set(root, missingParents)
  }
  const retained = new Set<string>()
  // 遍历新增占位以补齐已知父链；按 ID 去重，多个回复共享同一个父节点。
  for (const comment of byId.values()) {
    const parentId = comment.parentId
    if (comment === root || !parentId || parentId === '0' || parentId === comment.id) continue
    if (byId.has(parentId) && !byId.get(parentId)!.missing) continue
    const known = knownComments.get(parentId)
    const message = comment.missing ? '' : comment.content.map((part) => part.text).join('')
    const author =
      known?.author || message.match(/^(?:回复|回覆|Reply(?:\s+to)?)\s+@?([^\s:：]+)/iu)?.[1] || ''
    let parent = missingParents.get(parentId)
    if (!parent) {
      parent = reactive<MissingComment>({
        missing: true,
        id: parentId,
        parentId: root.id,
        author: '',
        message: '',
        collapsed: false,
      })
      missingParents.set(parentId, parent)
    }
    parent.parentId = known?.parentId || root.id
    parent.author = author || parent.author
    parent.message = known?.content.map((part) => part.text).join('') || ''
    byId.set(parentId, parent)
    if (!orderById.has(parentId)) orderById.set(parentId, orderById.get(comment.id)!)
    retained.add(parentId)
  }
  for (const id of missingParents.keys()) {
    if (!retained.has(id)) missingParents.delete(id)
  }

  const children = new Map<string, CommentTreeComment[]>()
  for (const comment of byId.values()) {
    if (comment.id === root.id) continue
    let parentId = byId.has(comment.parentId) ? comment.parentId : root.id
    const visited = new Set([comment.id])
    let ancestor = byId.get(parentId)
    while (ancestor && ancestor !== root) {
      if (visited.has(ancestor.id)) {
        parentId = root.id
        break
      }
      visited.add(ancestor.id)
      ancestor = byId.get(ancestor.parentId)
    }
    const siblings = children.get(parentId) || []
    siblings.push(comment)
    children.set(parentId, siblings)
  }
  // 占位分支保留首条子回复的位置，避免统一被追加到楼层末尾。
  children.forEach((siblings) =>
    siblings.sort((a, b) => orderById.get(a.id)! - orderById.get(b.id)!),
  )

  const rows: CommentRow[] = []
  const queue: Array<{ comment: CommentTreeComment; depth: number; parentId: string | null }> = [
    { comment: root, depth: 0, parentId: null },
  ]
  while (queue.length) {
    const { comment, depth, parentId } = queue.pop()!
    const descendants = children.get(comment.id) || []
    const hasChildren = descendants.length > 0 || (comment === root && !root.repliesDone)
    const collapsed = mode !== 'indentOnly' && hasChildren && comment.collapsed
    rows.push({
      comment,
      parentId,
      depth,
      hasChildren,
      collapsed,
      hideBody: collapsed && mode === 'lineCollapseMain',
    })
    if (!collapsed) {
      for (let index = descendants.length - 1; index >= 0; index--)
        queue.push({ comment: descendants[index], depth: depth + 1, parentId: comment.id })
    }
  }
  return rows
}
