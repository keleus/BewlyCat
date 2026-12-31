// 由于是浏览器环境，所以引入的ts不能使用webextension-polyfill相关api，包含获取本地Storage，获取的是网页的localStorage
import injectMessages from 'virtual:bewly-inject-messages'

import { CONTENT_SCRIPT_COMMIT } from '~/constants/contentScript'
import { isSearchResultApiPath } from '~/constants/searchApi'
import {
  getBilibiliDesktopNavigatorValues,
  isBilibiliWwwUrl,
} from '~/utils/bilibiliDesktopNavigation'
import { isInBilibiliLiveContext } from '~/utils/bilibiliLive'
import { CommentReplyPageCache } from '~/utils/commentReplyPageCache'
import type { CommentReplyAvatarAnchor, CommentReplyTreeBranch } from '~/utils/commentReplyTree'
import {
  findSingleRepeatBlockInsertionReference,
  formatCommentReplyGuideCoordinate,
  getCommentReplyBranchPath,
  getCommentReplyBranchToggleY,
  resolveMergedCommentReplyFold,
  resolvePendingCommentReplyFoldTransition,
  sanitizeCommentReplyFoldForCache,
} from '~/utils/commentReplyTree'
import { normalizePositiveMid } from '~/utils/commentStaticFilter'
import { getCommentSexIcon, normalizeCommentLocation } from '~/utils/commentUserInfo'
import { isElectron } from '~/utils/main'
import type { NativeSelectController, NativeSelectOption } from '~/utils/nativeSelectDropdown'
import {
  createNativeSelectDropdown,
  NATIVE_SELECT_DROPDOWN_CSS,
} from '~/utils/nativeSelectDropdown'
import type {
  PageScriptIdentity,
  PageScriptInitializedMarker,
  RunningPageScriptIdentity,
} from '~/utils/pageScriptIdentity'
import {
  createPageScriptIdentityMessage,
  isPageScriptIdentity,
  PAGE_SCRIPT_PING,
} from '~/utils/pageScriptIdentity'
import type { PageSettingsPayload } from '~/utils/pageSettingsProtocol'
import { createPageSettingsPayload, readPageBootSnapshot } from '~/utils/pageSettingsProtocol'

import { version } from '../../package.json'
import { createLocalLoudnessController } from './audio/localLoudness'
import {
  COMMENT_AI_FILTER_HEADER_CSS,
  COMMENT_AI_FILTER_RENDERER_CSS,
  COMMENT_AI_FILTER_THREAD_CSS,
  createNativeCommentAiFilterController,
} from './commentAiFilter'

import COMMENT_REPLY_TREE_GUIDES_CSS from '~/styles/commentReplyTree.scss?inline'

// 存储当前设置状态
let currentSettings: PageSettingsPayload | null = null

// Matches vue-i18n's default/fallback locale; only `inject.*` messages are bundled here.
const DEFAULT_PAGE_LOCALE = 'en'

function pageT(key: string, params: Record<string, unknown> = {}) {
  const locale = currentSettings?.language || DEFAULT_PAGE_LOCALE
  const messageKey = key.replace(/^inject\./, '')
  const message =
    injectMessages[locale]?.[messageKey] ?? injectMessages[DEFAULT_PAGE_LOCALE]?.[messageKey]
  if (message === undefined) return key
  return message.replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    name in params ? String(params[name]) : placeholder,
  )
}
let settingsReady = false
let preventMobileRedirectEnabled = false
let resolveSettingsReady: (() => void) | null = null
const settingsReadyPromise = new Promise<void>((resolve) => {
  resolveSettingsReady = resolve
})

const pageScriptGlobal = globalThis as typeof globalThis & {
  __BEWLYCAT_PAGE_SCRIPT_INITIALIZED__?: PageScriptInitializedMarker
}
const ownPageScriptIdentity: PageScriptIdentity = Object.freeze({
  version,
  commit: CONTENT_SCRIPT_COMMIT,
})
const existingPageScriptMarker = pageScriptGlobal.__BEWLYCAT_PAGE_SCRIPT_INITIALIZED__
// 直播站及其内嵌框架中不改写任何页面全局对象。
const isPageScriptContext = !isInBilibiliLiveContext()
const shouldInitializePageScript = !existingPageScriptMarker && isPageScriptContext

// 标记保存在页面全局上，扩展更新后仍会保留；记录版本供后注入的脚本判断。
if (shouldInitializePageScript)
  pageScriptGlobal.__BEWLYCAT_PAGE_SCRIPT_INITIALIZED__ = ownPageScriptIdentity

const isElectronEnv = isElectron()

/**
 * 自定义首页下原版首页 #app 仅通过 CSS 隐藏，但原站脚本（laputa-home）注册在
 * window / document 上的 scroll 监听器仍会随原生滚动每帧执行布局查询与曝光上报。
 * 仅在主页顶层文档包装页面主世界的文档级 scroll 监听：自定义首页激活期间跳过原站回调，
 * 切回原版首页后自动恢复，同时不影响顶栏内部弹窗滚动及隔离世界中的扩展监听。
 */
function installCustomHomepageNativeScrollGuard() {
  if (window.self !== window.top || !isBilibiliWwwUrl(window.location.href)) return
  const pathname = window.location.pathname
  if (pathname !== '/' && pathname !== '/index.html') return

  const isDocumentScrollEvent = (event: Event): boolean => {
    const target = event.target
    return (
      !target ||
      target === document ||
      target === window ||
      target === document.documentElement ||
      target === document.body
    )
  }

  interface DocumentPermissionsPolicyLike {
    features?: () => string[]
    allowsFeature?: (feature: string) => boolean
  }

  let unloadDisallowedByPolicy: boolean | null = null
  const isUnloadDisallowedByPermissionsPolicy = (): boolean => {
    if (unloadDisallowedByPolicy !== null) return unloadDisallowedByPolicy
    try {
      const docWithPolicy = document as Document & {
        permissionsPolicy?: DocumentPermissionsPolicyLike
        featurePolicy?: DocumentPermissionsPolicyLike
      }
      const policy = docWithPolicy.permissionsPolicy ?? docWithPolicy.featurePolicy
      if (
        typeof policy?.allowsFeature === 'function' &&
        typeof policy.features === 'function' &&
        policy.features().includes('unload')
      ) {
        unloadDisallowedByPolicy = !policy.allowsFeature('unload')
        return unloadDisallowedByPolicy
      }
    } catch {
      // 策略查询不可用时回退到原生调用。
    }
    unloadDisallowedByPolicy = false
    return false
  }

  const patchTarget = (target: EventTarget) => {
    const originalAdd = target.addEventListener
    const originalRemove = target.removeEventListener
    const bubbleWrappers = new WeakMap<EventListenerOrEventListenerObject, EventListener>()
    const captureWrappers = new WeakMap<EventListenerOrEventListenerObject, EventListener>()

    const getCaptureFlag = (options?: boolean | AddEventListenerOptions | EventListenerOptions) =>
      typeof options === 'boolean' ? options : Boolean(options?.capture)

    target.addEventListener = function (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      // 文档权限策略已禁用 unload 时，透传原站注册会在本包装函数栈帧上触发
      // "Permissions policy violation: unload is not allowed in this document."，
      // 导致 Chrome 扩展管理页将该报错归因到本扩展的 inject.global.js。
      // 浏览器本来就会忽略该监听器，提前返回可保持一致行为且避免误报。
      if (type === 'unload' && listener && isUnloadDisallowedByPermissionsPolicy()) {
        return
      }
      if ((type !== 'scroll' && type !== 'scrollend') || !listener) {
        return originalAdd.call(this, type, listener, options)
      }

      const map = getCaptureFlag(options) ? captureWrappers : bubbleWrappers
      let wrapped = map.get(listener)
      if (!wrapped) {
        wrapped = function (this: EventTarget, event: Event) {
          if (
            document.documentElement?.classList.contains('bewly-custom-homepage') &&
            isDocumentScrollEvent(event)
          ) {
            return
          }
          if (typeof listener === 'function') listener.call(this, event)
          else listener.handleEvent(event)
        }
        map.set(listener, wrapped)
      }
      return originalAdd.call(this, type, wrapped, options)
    }

    target.removeEventListener = function (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ) {
      if ((type !== 'scroll' && type !== 'scrollend') || !listener) {
        return originalRemove.call(this, type, listener, options)
      }
      const map = getCaptureFlag(options) ? captureWrappers : bubbleWrappers
      const wrapped = map.get(listener)
      return originalRemove.call(this, type, wrapped ?? listener, options)
    }
  }

  patchTarget(window)
  patchTarget(document)
}

if (shouldInitializePageScript && !isElectronEnv) {
  installCustomHomepageNativeScrollGuard()
}

function installPageScriptIdentityResponder(identity: RunningPageScriptIdentity) {
  const announce = () => {
    try {
      window.postMessage(createPageScriptIdentityMessage(identity), window.location.origin)
    } catch {
      // 不透明来源的框架无法按来源投递消息，content script 也不会在其中提示刷新。
    }
  }
  window.addEventListener('message', (event) => {
    if (
      event.source !== window ||
      typeof event.data !== 'object' ||
      event.data === null ||
      event.data.type !== PAGE_SCRIPT_PING
    ) {
      return
    }
    announce()
  })
  // content script 可能先于本脚本发出询问，启动时主动报告一次。
  announce()
}

// 正在运行的页面脚本负责回应版本询问；旧版本不支持握手，由被跳过的新版脚本代为报告。
if (
  isPageScriptContext &&
  !isElectronEnv &&
  (shouldInitializePageScript || !isPageScriptIdentity(existingPageScriptMarker))
) {
  installPageScriptIdentityResponder(shouldInitializePageScript ? ownPageScriptIdentity : 'legacy')
}
if (isElectronEnv) {
  console.warn('[BewlyCat] Detected Electron environment, extension disabled.')
} else if (shouldInitializePageScript) {
  let localLoudness: ReturnType<typeof createLocalLoudnessController> | undefined
  if (typeof AudioContext !== 'undefined') {
    try {
      localLoudness = createLocalLoudnessController()
    } catch (error) {
      console.warn('[BewlyCat] Failed to install local loudness control.', error)
    }
  }
  const isBilibiliWwwPage = isBilibiliWwwUrl(location.href)
  // 启动快照来自主站上一次加载；跨子域或快照缺失时为 null，按默认行为处理。
  const pageBootSnapshot = isBilibiliWwwPage ? readPageBootSnapshot() : null

  // 根据兼容性设置动态返回桌面 UA，默认保持浏览器原始值。
  // 防移动端跳转默认关闭，快照确认关闭时不改写 navigator；刚开启时由网络层
  // 规则兜底，页面内覆盖在快照更新后的下一次加载生效。
  if (isBilibiliWwwPage && pageBootSnapshot?.preventMobileRedirect !== false) {
    const originalNavigatorValues = {
      appVersion: navigator.appVersion,
      platform: navigator.platform,
      userAgent: navigator.userAgent,
      oscpu: (navigator as Navigator & { oscpu?: string }).oscpu,
    }
    const desktopNavigatorValues = getBilibiliDesktopNavigatorValues(
      originalNavigatorValues.userAgent,
    )
    const defineNavigatorValue = (
      property: keyof typeof originalNavigatorValues,
      value: string,
    ) => {
      try {
        Object.defineProperty(navigator, property, {
          configurable: true,
          get: () => (preventMobileRedirectEnabled ? value : originalNavigatorValues[property]),
        })
      } catch {
        // 个别浏览器不允许覆盖 Navigator 实例属性，网络层规则仍会提供桌面 UA。
      }
    }

    defineNavigatorValue('userAgent', desktopNavigatorValues.userAgent)
    defineNavigatorValue('appVersion', desktopNavigatorValues.appVersion)
    defineNavigatorValue('platform', desktopNavigatorValues.platform)
    if (desktopNavigatorValues.oscpu && originalNavigatorValues.oscpu !== undefined)
      defineNavigatorValue('oscpu', desktopNavigatorValues.oscpu)

    const userAgentData = (
      navigator as Navigator & {
        userAgentData?: {
          mobile?: boolean
          platform?: string
        }
      }
    ).userAgentData

    if (userAgentData) {
      const originalMobile = userAgentData.mobile
      const originalUserAgentDataPlatform = userAgentData.platform
      try {
        Object.defineProperties(userAgentData, {
          mobile: {
            configurable: true,
            get: () => (preventMobileRedirectEnabled ? false : originalMobile),
          },
          platform: {
            configurable: true,
            get: () => (preventMobileRedirectEnabled ? 'Windows' : originalUserAgentDataPlatform),
          },
        })
      } catch {
        // UA Client Hints 不可配置时交由网络层请求头规则处理。
      }
    }
  }

  // B 站灰度的三档弹幕开关（开 → 精简 → 关）由 dm_three_state_switch 实验控制，
  // 页面实验值优先于 KV 配置；覆盖为 false 即恢复开/关两档。播放器按首次读到的值
  // 创建开关组件，因此首次读取后锁定本页结果，设置变更在刷新后生效。
  const danmakuThreeStateExpKey = 'dm_three_state_switch'
  const patchedAbTests = new WeakSet<object>()
  let skipConciseDanmaku: boolean | undefined
  const patchDanmakuThreeStateExp = (abTest: unknown) => {
    if (!abTest || typeof abTest !== 'object' || patchedAbTests.has(abTest)) return

    try {
      const descriptor = Object.getOwnPropertyDescriptor(abTest, danmakuThreeStateExpKey)
      // 已被其他脚本改成访问器时不再叠加覆盖
      if (descriptor && !('value' in descriptor)) return
      let originalValue: unknown = descriptor?.value
      Object.defineProperty(abTest, danmakuThreeStateExpKey, {
        configurable: true,
        enumerable: descriptor?.enumerable ?? false,
        get: () => {
          // 设置未送达时按默认值（跳过）处理
          skipConciseDanmaku ??=
            currentSettings?.skipConciseDanmaku ?? pageBootSnapshot?.skipConciseDanmaku ?? true
          return skipConciseDanmaku ? 'false' : originalValue
        },
        set: (value: unknown) => {
          originalValue = value
        },
      })
      patchedAbTests.add(abTest)
    } catch {
      // 实验对象不可扩展时保持 B 站原行为
    }
  }

  // 只有主站播放页使用该实验；其他子域不改写全局实验对象，已被其他脚本接管时也不叠加。
  // 快照确认已关闭「跳过精简弹幕」时不安装；快照缺失按默认开启处理。
  const windowAbTestDescriptor = Object.getOwnPropertyDescriptor(window, 'webAbTest')
  if (
    isBilibiliWwwPage &&
    pageBootSnapshot?.skipConciseDanmaku !== false &&
    (!windowAbTestDescriptor || 'value' in windowAbTestDescriptor)
  ) {
    try {
      let webAbTest: unknown = windowAbTestDescriptor?.value
      patchDanmakuThreeStateExp(webAbTest)
      // 页面内联脚本会整体赋值 window.webAbTest，需要在赋值时补上覆盖
      Object.defineProperty(window, 'webAbTest', {
        configurable: true,
        enumerable: true,
        get: () => webAbTest,
        set: (value: unknown) => {
          webAbTest = value
          patchDanmakuThreeStateExp(value)
        },
      })
    } catch {
      // window.webAbTest 不可重定义时保持 B 站原行为
    }
  }

  // 之前inject.js的内容
  const isArray = (val: any): boolean => Array.isArray(val)
  function injectFunction(origin: any, keys: string | string[], cb: (...args: any[]) => void) {
    let keysArray: string[]
    if (!isArray(keys)) {
      keysArray = [keys as string]
    } else {
      keysArray = keys as string[]
    }

    const originKeysValue = keysArray.reduce((obj: any, key: string) => {
      obj[key] = origin[key]
      return obj
    }, {})

    keysArray.forEach((key: string) => {
      const fn = (...args: any[]) => {
        cb(...args)
        return originKeysValue[key].apply(origin, args)
      }
      fn.toString = origin[key].toString
      origin[key] = fn
    })

    return {
      originKeysValue,
      restore: () => {
        for (const key in originKeysValue) {
          origin[key] = originKeysValue[key].bind(origin)
        }
      },
    }
  }

  const COMMENT_COMPONENT_PATCHED = Symbol('bewly-comment-component-patched')
  const COMMENT_REPLY_PAGINATION_PATCHED = Symbol('bewly-comment-reply-pagination-patched')
  const COMMENT_REPLIES_DISCONNECT_PATCHED = Symbol('bewly-comment-replies-disconnect-patched')
  const COMMENT_RICH_TEXTAREA_PATCHED = Symbol('bewly-comment-rich-textarea-patched')
  const BILI_COMMENTS_LIFECYCLE_PATCHED = Symbol('bewly-bili-comments-lifecycle-patched')
  const BILI_COMMENTS_STALE_OP_WAIT_TIMEOUT_MS = 3000

  interface BiliCommentsLifecycleState {
    epoch: number
    inFlightOps: Set<Promise<void>>
    staleOps: Set<Promise<void>>
    epochWaiters: Set<() => void>
    needsCleanUnload: boolean
    waitingForStaleOps: boolean
    epochLoadStarted: boolean
    recovering: boolean
  }

  const biliCommentsLifecycleStates = new WeakMap<object, BiliCommentsLifecycleState>()
  const pendingCommentEnhancements = new WeakSet<object>()
  const commentRepliesRenderers = new Set<any>()
  const commentReplyTreeStates = new WeakMap<object, CommentReplyTreeState>()
  const commentReplyTreeEpochs = new WeakMap<object, number>()
  interface CommentReplyConfirmedSnapshot {
    scope: string
    page: number
    list: any[]
    fold: any | null
  }

  interface CommentReplyActiveListBaseline {
    scope: string
    list: unknown
    interactions?: Map<string, CommentReplyInteractionState>
  }

  interface CommentReplyRequestQueue {
    /** 每次新请求、原生收起或失效操作递增；用于取消排队中的旧意图并识别过期在途请求。 */
    epoch: number
    /** 同一 renderer 的串行执行链尾（永远 fulfilled，失败不卡队）。 */
    tail: Promise<void> | null
    /** 当前已入队且尚未完成结算的请求数，用于阻塞中间态缓存写入。 */
    pendingCount: number
    /** 当前在途原生 getList 的 list 基准与期间本地交互，用于区分扩展回写与原站写入。 */
    activeListBaseline?: CommentReplyActiveListBaseline
    /** 最近一次原生 handleRevert 后的收起态快照，供累计与分页模式迟到请求恢复。 */
    revertedSnapshot?: {
      scope: string
      list: any[]
    }
  }

  const commentReplyPaginationStates = new WeakMap<object, CommentReplyPaginationState>()
  const commentReplyRendererDataScopes = new WeakMap<object, string>()
  const commentReplyConfirmedSnapshots = new WeakMap<object, CommentReplyConfirmedSnapshot>()
  const commentReplyRequestQueues = new WeakMap<object, CommentReplyRequestQueue>()
  const commentReplyFoldHooked = new WeakSet<object>()
  const commentReplyActiveInFlightFolds = new WeakSet<object>()
  const commentReplySettledInFlightFolds = new WeakSet<object>()
  const commentReplyPaginationModeStates = new WeakMap<object, boolean>()
  const commentReplyPageSelectControllers = new WeakMap<object, NativeSelectController>()
  // B 站切页时可能销毁并重建 replies renderer；按楼层身份保留已见回复的
  // parent/root 与正文摘要，重建后仍能解析跨页父子关系。
  const commentReplyCrossPageMetaCaches = new Map<string, Map<string, CommentReplyTreeCachedMeta>>()
  const commentReplyPageCaches = new Map<string, CommentReplyPageCache>()
  const MAX_COMMENT_REPLY_CROSS_PAGE_CACHE_THREADS = 64
  const MAX_COMMENT_REPLY_TREE_DEPTH = 10
  const MIN_COMMENT_REPLY_TREE_CONTENT_WIDTH = 150
  const COMPACT_COMMENT_REPLY_TREE_CONTAINER_WIDTH = 640
  const DEFAULT_COMMENT_REPLY_TREE_INDENT_STEP = 32
  const COMPACT_COMMENT_REPLY_TREE_INDENT_STEP = 24
  const COMMENT_REPLY_TREE_MIN_GUIDE_GAP = 4
  const COMMENT_REPLY_TREE_FALLBACK_AVATAR_RADIUS = 12
  const COMMENT_REPLY_TREE_INDENT_STEP =
    'var(--bew-comment-reply-indent-step, var(--bew-space-8, 32px))'
  const COMMENT_REPLY_TREE_GUIDES_ID = 'bewly-comment-reply-tree-guides'
  const COMMENT_REPLY_EXPAND_ALL_ID = 'bewly-comment-expand-all-replies'
  const COMMENT_REPLY_PAGE_SELECT_ID = 'bewly-comment-reply-page-select'
  const COMMENT_REPLY_PAGE_HEAD_ID = 'bewly-comment-reply-page-head'
  const COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE = 'data-bewly-comment-expand-all-loading'
  // B 站分页项使用从 0 开始的 idx；-1 已被原生用于省略号，-2 留给我们的
  // 「展开全部」动作，避免把它误当成真实页码。
  const COMMENT_REPLY_EXPAND_ALL_IDX = -2
  const COMMENT_REPLY_BATCH_PAGE_LIMIT = 5
  const COMMENT_REPLY_TREE_ROOT_KEY = 'thread-root'
  const COMMENT_REPLY_CONTAINER_ATTRIBUTE = 'data-bewly-comment-reply-container'
  const COMMENT_REPLY_FOOTER_STUCK_ATTRIBUTE = 'data-bewly-comment-reply-footer-stuck'
  const COMMENT_REPLY_CONTAINER_HEIGHT_VAR = '--bew-comment-reply-container-height'
  const COMMENT_REPLY_TREE_CONTAINER_MIN_HEIGHT = 240
  const COMMENT_REPLY_TREE_CONTAINER_MAX_HEIGHT = 960
  const COMMENT_REPLY_TREE_CONTAINER_DEFAULT_HEIGHT = 480
  const WIDESCREEN_COMMENT_EMOJI_OPEN_ATTRIBUTE = 'data-bewly-comment-emoji-open'
  const SVG_NAMESPACE = 'http://www.w3.org/2000/svg'

  /** 楼中楼已见过的回复关系（跨分页保留，用于父节点不在当前页时回溯挂载） */
  interface CommentReplyTreeCachedMeta {
    authorName: string | null
    avatarUrl: string | null
    ctime: number | null
    /** 纯文本正文（已去掉「回复 @」前缀），用于离页父评引用 */
    messageText: string | null
    parentRpid: string | null
    rootRpid: string | null
  }

  interface CommentReplyTreeState {
    metaIdentity?: string
    collapsedNodeKeys: Set<string>
    /** 收起某条评论之后的全部同级评论（及子树） */
    collapsedTailKeys: Set<string>
    /**
     * 按 rpid 缓存回复的 parent/root 等关系。
     * 翻页后用缓存补齐缺失的父评论占位层级。
     */
    replyMetaByRpid: Map<string, CommentReplyTreeCachedMeta>
    enabled: boolean
    nextOriginalOrder: number
    originalOrderByRenderer: WeakMap<HTMLElement, number>
    observedTargets?: Set<HTMLElement>
    resizeObserver?: ResizeObserver
    observedReplyContainer?: HTMLElement
    replyContainerMutationObserver?: MutationObserver
    replyContainerScrollAbort?: AbortController
    imageLoadAbort?: AbortController
    imageLoadListeners?: WeakSet<HTMLImageElement>
    layoutUpdateRaf?: number
    /** 锚点未就绪时的重试次数，防止无限 rAF */
    layoutRetryCount?: number
  }

  const pendingCommentReplyTreeLayoutUpdates = new WeakSet<object>()

  interface CommentReplyTreeNode {
    authorName: string | null
    renderer: HTMLElement
    rpid: string | null
    parentRpid: string | null
    rootRpid: string | null
    ctime: number | null
    originalOrder: number
    children: CommentReplyTreeNode[]
    /**
     * 直接 parent 是否在当前页 DOM。
     * 缺失的父评论由独立占位节点表达层级。
     */
    directParentVisible: boolean
    /** 直接父回复作者（当前页或跨页缓存） */
    directParentAuthorName: string | null
    /** 直接父回复正文摘要（跨页缓存） */
    directParentMessageText: string | null
  }

  interface CommentReplyPaginationState {
    identity: string
    userScope: string
    pages: Map<number, any[]>
    pageFolds?: Map<number, any>
    currentPage: number
    mergedList?: any[]
    mergedFold?: any
    collapsedList?: any[]
    suppressInvalidatedResultRestore?: boolean
    pending?: {
      page: number
      beforeList: any[]
      beforeFold?: any
      layoutReservation?: CommentReplyLayoutReservation
    }
    loading?: Promise<any>
    expandAllLoading?: Promise<void>
    allRepliesExpanded?: boolean
    /** 直接选页只显示目标页；之后的「加载更多」从该页继续追加。 */
    pageJump?: { previousPage: number; allRepliesExpanded?: boolean }
    /**
     * 从已渲染回复组件捕获的用户交互状态。楼中楼接口可能返回点赞前的
     * 缓存数据，后续分页合并时需要以本地刚完成的操作为准。
     */
    interactionByRpid?: Map<string, CommentReplyInteractionState>
    /** 批量加载期间固定树缩进，避免每个用户信息更新都横向重排。 */
    frozenTreeIndentStep?: number
    expandAllLayoutKey?: string
  }

  interface CommentReplyInteractionState {
    action?: number
    like?: number
  }

  const COMMENT_WIDESCREEN_COMPACT_METADATA_CSS = `
    :host-context(#bewly-widescreen-root) #footer {
      display: flex !important;
      align-items: center !important;
      flex-wrap: wrap !important;
      min-width: 0 !important;
      max-width: 100% !important;
      column-gap: var(--bew-space-3, 12px) !important;
      row-gap: var(--bew-space-1, 4px) !important;
    }

    :host-context(#bewly-widescreen-root) #footer > * {
      flex: 0 0 auto !important;
      width: max-content !important;
      min-width: max-content !important;
      white-space: nowrap !important;
      word-break: keep-all !important;
    }
  `

  const COMMENT_SHADOW_STYLE_PATCHES: Record<string, { id: string; css: string }> = {
    'bili-comments-header-renderer': {
      id: 'bewly-comment-header-style',
      css: `
        .bili-comments-bottom-fixed-wrapper > div {
          --_bew-box-bg: var(--bew-comment-bottom-fixed-box-bg);
          --_bew-box-bg-hover: var(--bew-comment-bottom-fixed-box-bg-hover);
          --_bew-box-bg-active: var(--bew-comment-bottom-fixed-box-bg-active);
          --_bew-box-filter: var(--bew-comment-bottom-fixed-box-filter);
          --_bew-box-shadow: var(--bew-comment-bottom-fixed-box-shadow);
          background-color: var(--bew-comment-bottom-fixed-bg, var(--bg1)) !important;
          -webkit-backdrop-filter: var(--bew-comment-bottom-fixed-filter, none);
          backdrop-filter: var(--bew-comment-bottom-fixed-filter, none);
          border-top-color: var(--bew-comment-bottom-fixed-border, var(--Ga2, var(--line_regular))) !important;
          border-radius: var(--bew-comment-bottom-fixed-radius, 0);
          box-shadow: var(--bew-comment-bottom-fixed-shadow, none) !important;
          transition:
            background-color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease),
            border-color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease),
            box-shadow var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease);
        }

        .bili-comments-bottom-fixed-wrapper > div:focus-within {
          --_bew-box-bg: initial;
          --_bew-box-bg-hover: initial;
          --_bew-box-bg-active: initial;
          --_bew-box-filter: none;
          --_bew-box-shadow: none;
          background-color: var(--bew-comment-bottom-fixed-active-bg, var(--bew-comment-bottom-fixed-bg, var(--bg1))) !important;
          -webkit-backdrop-filter: var(--bew-comment-bottom-fixed-active-filter, var(--bew-comment-bottom-fixed-filter, none));
          backdrop-filter: var(--bew-comment-bottom-fixed-active-filter, var(--bew-comment-bottom-fixed-filter, none));
          border-top-color: var(--bew-comment-bottom-fixed-active-border, var(--bew-comment-bottom-fixed-border, var(--Ga2, var(--line_regular)))) !important;
          border-radius: var(--bew-comment-bottom-fixed-active-radius, var(--bew-comment-bottom-fixed-radius, 0));
          box-shadow: var(--bew-comment-bottom-fixed-active-shadow, var(--bew-comment-bottom-fixed-shadow, none)) !important;
        }

        /* 外层由原站内联设置 width: 100%，在内层留白，避免撑宽面板或挪动左侧头像。 */
        .bili-comments-bottom-fixed-wrapper > div:focus-within > bili-comment-box {
          padding-inline-end: var(--bew-comment-bottom-fixed-active-padding-end, 0);
        }

        ${COMMENT_AI_FILTER_HEADER_CSS}
      `,
    },
    'bili-comment-thread-renderer': {
      id: 'bewly-comment-thread-style',
      css: `
        :host {
          position: relative;
        }

        :is(#comment, bili-comment-renderer)[data-bewly-comment-reply-collapsed] {
          box-sizing: border-box;
          height: var(--bew-space-6, 24px) !important;
          min-height: var(--bew-space-6, 24px) !important;
          overflow: hidden !important;
          visibility: hidden !important;
        }

        ${COMMENT_REPLY_TREE_GUIDES_CSS}
        ${COMMENT_AI_FILTER_THREAD_CSS}
      `,
    },
    'bili-comment-replies-renderer': {
      id: 'bewly-comment-replies-style',
      css: `
        #spinner {
          z-index: 10;
          background: var(--bew-comment-replies-mask-bg, rgba(var(--bg1_rgb), 0.85)) !important;
          -webkit-backdrop-filter: var(--bew-comment-replies-mask-filter, none);
          backdrop-filter: var(--bew-comment-replies-mask-filter, none);
          border-radius: var(--bew-comment-replies-mask-radius, 0);
          box-shadow: var(--bew-comment-replies-mask-shadow, none);
        }

        :host([${COMMENT_REPLY_CONTAINER_ATTRIBUTE}]) #spinner {
          top: var(--bew-comment-reply-scroll-top, 0px);
          bottom: auto;
          height: 100%;
        }

        #pagination {
          flex-wrap: wrap;
          row-gap: var(--bew-space-1, 4px);
          color: var(--bew-text-3) !important;
        }

        #pagination-head:has(+ #${COMMENT_REPLY_PAGE_HEAD_ID}) {
          display: none !important;
        }

        #${COMMENT_REPLY_PAGE_HEAD_ID} {
          display: inline-flex;
          align-items: center;
          white-space: nowrap;
        }

        ${NATIVE_SELECT_DROPDOWN_CSS}

        /* 分页加载中保留等待光标，覆盖公共禁用态的 not-allowed */
        #${COMMENT_REPLY_PAGE_SELECT_ID}:disabled {
          cursor: wait;
        }

        #view-more:has(> #${COMMENT_REPLY_EXPAND_ALL_ID}) {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          row-gap: var(--bew-space-1, 4px);
          width: 100%;
          box-sizing: border-box;
        }

        /* 展开后的按钮属于 Lit 分页列表，用 CSS 排列，不移动其 DOM 节点。 */
        #pagination:has(#pagination-body > [data-idx="${COMMENT_REPLY_EXPAND_ALL_IDX}"]) {
          width: 100%;
          box-sizing: border-box;
        }

        #pagination:has(#pagination-body > [data-idx="${COMMENT_REPLY_EXPAND_ALL_IDX}"]) #pagination-body {
          display: contents;
        }

        #pagination:has(#pagination-body > [data-idx="${COMMENT_REPLY_EXPAND_ALL_IDX}"]) #pagination-foot {
          order: 1;
        }

        #pagination #pagination-body > [data-idx="${COMMENT_REPLY_EXPAND_ALL_IDX}"] {
          order: 2;
          flex-shrink: 0;
          margin-inline-start: var(--bew-space-6, 24px);
          margin-inline-end: 0;
        }

        #${COMMENT_REPLY_EXPAND_ALL_ID} {
          flex-shrink: 0;
          min-height: var(--bew-space-6, 24px);
          margin-inline-start: var(--bew-space-6, 24px);
          padding: 0;
          border: 0;
          background: transparent;
          color: var(--bew-text-3, var(--text3, #9499a0));
          font: inherit;
          line-height: inherit;
          cursor: pointer;
          white-space: nowrap;
          transition: color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease);
        }

        #${COMMENT_REPLY_EXPAND_ALL_ID}:hover:not(:disabled) {
          color: var(--bew-theme-color, #00aeec);
        }

        #${COMMENT_REPLY_EXPAND_ALL_ID}:active:not(:disabled) {
          transform: scale(0.98);
        }

        #${COMMENT_REPLY_EXPAND_ALL_ID}:focus-visible {
          outline: 2px solid var(--bew-theme-color, #00aeec);
          outline-offset: 2px;
          border-radius: var(--bew-radius-sm, 4px);
        }

        #${COMMENT_REPLY_EXPAND_ALL_ID}:disabled {
          color: var(--bew-text-3, var(--text3, #9499a0));
          cursor: wait;
        }

        :host([${COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE}]) {
          cursor: wait;
        }

        /* 批量加载时统一使用单层遮罩与旋转指示器，避免与原生 #spinner 叠加两层遮罩 */
        :host([${COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE}]) #spinner {
          display: none !important;
        }

        :host([${COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE}]) #expander-contents {
          position: relative;
          min-height: var(--bew-space-10, 40px);
          isolation: isolate;
        }

        :host([${COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE}]) #expander-contents::before {
          content: '';
          position: absolute;
          inset: 0;
          z-index: 2147483646;
          background: var(--bew-comment-replies-mask-bg, rgba(var(--bg1_rgb), 0.85));
          -webkit-backdrop-filter: var(--bew-comment-replies-mask-filter, none);
          backdrop-filter: var(--bew-comment-replies-mask-filter, none);
          border-radius: var(--bew-comment-replies-mask-radius, 0);
          box-shadow: var(--bew-comment-replies-mask-shadow, none);
          pointer-events: auto;
        }

        :host([${COMMENT_REPLY_CONTAINER_ATTRIBUTE}][${COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE}]) #expander-contents::before {
          top: var(--bew-comment-reply-scroll-top, 0px);
          bottom: auto;
          height: 100%;
        }

        :host([${COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE}]) #expander-contents::after {
          content: '';
          position: sticky;
          bottom: var(--bew-space-6, 24px);
          z-index: 2147483647;
          order: 2147483647;
          flex-shrink: 0;
          align-self: center;
          width: var(--bew-space-6, 24px);
          height: var(--bew-space-6, 24px);
          margin-top: calc(var(--bew-space-6, 24px) * -1);
          box-sizing: border-box;
          border: 2px solid color-mix(in srgb, var(--bew-comment-spinner-color, var(--brand_blue, #00aeec)) 25%, transparent);
          border-top-color: var(--bew-comment-spinner-color, var(--brand_blue, #00aeec));
          border-radius: 50%;
          animation: bewly-comment-expand-all-spin 0.8s linear infinite;
          pointer-events: none;
        }

        :host([${COMMENT_REPLY_CONTAINER_ATTRIBUTE}][${COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE}]) #expander-contents::after {
          position: absolute;
          top: calc(var(--bew-comment-reply-scroll-top, 0px) + 50%);
          left: 50%;
          bottom: auto;
          margin: calc(var(--bew-space-6, 24px) / -2) 0 0 calc(var(--bew-space-6, 24px) / -2);
        }

        @keyframes bewly-comment-expand-all-spin {
          to {
            transform: rotate(360deg);
          }
        }

        @media (prefers-reduced-motion: reduce) {
          :host([${COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE}]) #expander-contents::after {
            animation-duration: 1.6s;
          }
        }

        :host([data-bewly-comment-reply-tree]) {
          --bew-comment-reply-branch-radius: var(--bew-radius-lg, 12px);
          --bew-comment-reply-indent-step: var(--bew-space-8, 32px);
        }

        :host([data-bewly-comment-reply-tree]) #expander-contents {
          position: relative;
          /*
           * 树序优先连同 repeat 边界注释整段写入 DOM（见 setCommentReplyRendererOrder）；
           * flex order 作为兜底，在识别不到边界时仍保持正确的视觉顺序。
           */
          display: flex;
          flex-direction: column;
          align-items: stretch;
        }

        :host([data-bewly-comment-reply-tree]) #expander-contents > :is(bili-comment-reply-renderer, bili-comment-renderer, .bewly-comment-missing-parent)[data-bewly-comment-reply-depth] {
          box-sizing: border-box;
          display: block;
          padding-inline-start: var(--bew-comment-reply-indent, 0px);
          width: 100%;
          order: var(--bew-comment-reply-order, 0);
        }

        /*
         * B 站原生楼中楼折叠区 #fold 与加载指示器 #spinner 等非回复直系子块
         * 不能以默认 order: 0 插在 order: 0 与 order: 1 的回复之间，否则树线会穿过它们。
         * 其他未知非回复直系子节点（含未来原生区块或第三方脚本插入节点）用 :where() 降权兜底排在回复树之后，
         * 不覆盖其样式且不使用 !important，避免过度侵入。
         */
        :host([data-bewly-comment-reply-tree]) #expander-contents > :where(:not(bili-comment-reply-renderer, bili-comment-renderer, .bewly-comment-missing-parent, #fold, #spinner, #expander-footer, #${COMMENT_REPLY_TREE_GUIDES_ID})) {
          order: 2147483644;
        }

        :host([data-bewly-comment-reply-tree]) #expander-contents > #fold {
          order: 2147483645;
        }

        :host([data-bewly-comment-reply-tree]) #expander-contents > #spinner {
          order: 2147483646;
        }

        :host([data-bewly-comment-reply-tree]) #expander-contents > #expander-footer {
          order: 2147483647;
        }

        :host([data-bewly-comment-reply-tree]) #expander-contents > :is(bili-comment-reply-renderer, bili-comment-renderer, .bewly-comment-missing-parent)[data-bewly-comment-reply-hidden] {
          display: none !important;
        }

        :host([data-bewly-comment-reply-tree]) #expander-contents > :is(bili-comment-reply-renderer, bili-comment-renderer, .bewly-comment-missing-parent)[data-bewly-comment-reply-collapsed] {
          box-sizing: border-box;
          height: var(--bew-space-6, 24px) !important;
          min-height: var(--bew-space-6, 24px) !important;
          overflow: hidden !important;
          visibility: hidden !important;
        }

        /*
         * 展开后的回复树放进固定高度容器，超出时只在容器内滚动，
         * 避免回复很多（尤其「展开全部」）时把整层评论和页面撑得过长。
         */
        :host([${COMMENT_REPLY_CONTAINER_ATTRIBUTE}]) #expander-contents {
          max-height: var(${COMMENT_REPLY_CONTAINER_HEIGHT_VAR}, 480px);
          overflow-y: auto;
          overflow-x: hidden;
          /*
           * 容器嵌在页面正文流中，不能使用 overscroll-behavior: contain：
           * Chrome 会对未溢出的滚动容器同样生效，指针停在回复区时滚轮会被吞掉；
           * 溢出时滚到边界也无法继续滚动页面。保留默认滚动链。
           */
          /* 滚动条出现/消失都不改变可用宽度，避免缩进与线条被反复重算 */
          scrollbar-gutter: stable;
          /*
           * 吸底收起栏的 z-index 只在容器内比较。B 站吸底评论框（fixed, z-index: 1）
           * 在 DOM 中位于楼层之前，同级比较时会被收起栏/「共 x 条回复」盖住。
           */
          isolation: isolate;
        }

        /* 原生「收起回复」在回复列表末尾；滚动时钉在容器底边保持可达 */
        :host([${COMMENT_REPLY_CONTAINER_ATTRIBUTE}]) #expander-contents > #expander-footer {
          position: sticky;
          bottom: 0;
          z-index: 1;
          box-sizing: border-box;
          /* 为分页触发器的 2px outline + 2px offset 焦点环预留上下空间，避免紧贴或被滚动容器边缘裁切 */
          padding-block: calc(var(--bew-space-1, 4px) + var(--bew-space-0-5, 2px));
          border-radius: var(--bew-comment-sticky-footer-radius, 0);
          transition:
            background-color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease),
            box-shadow var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease);
        }

        :host([${COMMENT_REPLY_CONTAINER_ATTRIBUTE}]) #expander-contents > #expander-footer:has(#pagination) {
          /* 与毛玻璃/环境光模式一致，默认保留横向留白，避免左侧焦点框被 overflow-x: hidden 裁切 */
          padding-inline: var(--bew-comment-sticky-footer-padding-x, var(--bew-space-2, 8px));
        }

        /* 仅在容器溢出且未滚到底部（底栏压在下方回复上）时铺底防叠字，避免未展开的「共 x 条回复」出现实色横条 */
        :host([${COMMENT_REPLY_CONTAINER_ATTRIBUTE}][${COMMENT_REPLY_FOOTER_STUCK_ATTRIBUTE}]) #expander-contents > #expander-footer {
          /* 宽屏侧栏和原生评论区可有独立底色，不能优先取全局页面背景。 */
          padding-inline: var(--bew-comment-sticky-footer-padding-x, var(--bew-space-2, 8px));
          background-color: var(--bew-comment-sticky-footer-bg, var(--bewly-widescreen-sidebar-bg, var(--bg1, var(--bew-bg, #fff))));
          box-shadow: var(--bew-comment-sticky-footer-shadow, none);
          -webkit-backdrop-filter: var(--bew-comment-sticky-footer-filter, none);
          backdrop-filter: var(--bew-comment-sticky-footer-filter, none);
        }

        .bewly-comment-missing-parent__body {
          display: flex;
          align-items: flex-start;
          gap: var(--bew-space-2, 8px);
          padding-block: var(--bew-space-3, 12px);
          color: var(--bew-text-2, var(--text2, #61666d));
          font-size: var(--bew-font-size-caption, 12px);
          line-height: var(--bew-line-height-caption, 16px);
          overflow-wrap: anywhere;
        }

        .bewly-comment-missing-parent__avatar {
          display: grid;
          place-items: center;
          flex: 0 0 var(--bew-space-6, 24px);
          height: var(--bew-space-6, 24px);
          border-radius: var(--bew-radius-full, 50%);
          background: var(--bew-fill-2, var(--bg2, #f1f2f3));
          overflow: hidden;
        }

        .bewly-comment-missing-parent__avatar img {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }

        .bewly-comment-missing-parent[data-cached] .bewly-comment-missing-parent__body {
          color: var(--bew-text-1, var(--text1, #18191c));
          font-size: var(--bew-font-size-body, 15px);
          line-height: var(--bew-line-height-body, 24px);
        }

        ${COMMENT_REPLY_TREE_GUIDES_CSS}
      `,
    },
    'bili-comment-renderer': {
      id: 'bewly-comment-renderer-style',
      css: `
        ${COMMENT_WIDESCREEN_COMPACT_METADATA_CSS}

        /* 外层主题变量会跨 Shadow DOM 继承，无需等待原生 #body 同步 dark 类。 */
        #body .tag {
          color: var(--bew-comment-tag-color, var(--bili-comment-tag-color)) !important;
          background-color: var(--bew-comment-tag-bg, var(--bili-comment-tag-bg)) !important;
        }

        #body.dark .tag {
          --bili-comment-tag-color: var(--bew-comment-tag-color, var(--bili-comment-tag-color-dark)) !important;
          --bili-comment-tag-bg: var(--bew-comment-tag-bg, var(--bili-comment-tag-bg-dark)) !important;
        }

        #body .tag:empty {
          display: none !important;
        }

        ${COMMENT_AI_FILTER_RENDERER_CSS}
      `,
    },
    'bili-comment-reply-renderer': {
      id: 'bewly-comment-reply-renderer-style',
      css: `
        ${COMMENT_WIDESCREEN_COMPACT_METADATA_CSS}
        ${COMMENT_AI_FILTER_RENDERER_CSS}
      `,
    },
    'bili-comment-action-buttons-renderer': {
      id: 'bewly-comment-action-buttons-style',
      css: `
        :host-context(#bewly-widescreen-root),
        :host-context(#bewly-widescreen-root) :is(#body, #like, #dislike, #reply, button, span) {
          white-space: nowrap !important;
          word-break: keep-all !important;
        }

        :host-context(#bewly-widescreen-root) {
          display: inline-flex !important;
          flex: 0 0 auto !important;
          width: max-content !important;
          min-width: max-content !important;
        }
      `,
    },
    'bili-comment-box': {
      id: 'bewly-comment-box-style',
      css: `
        /* 表情/@/图片等工具按钮与编辑框共用同一条适配边框（B 站原生为 var(--Ga1)） */
        #editor:not(:hover):not(.active) {
          border-color: var(--bew-comment-box-border, var(--Ga1)) !important;
        }

        /* 编辑框底色、边框、圆角与毛玻璃钩子：未设置时回落到原生样式，供视频页玻璃风格统一处理 */
        #editor {
          border-radius: var(--bew-comment-box-radius, 6px) !important;
          -webkit-backdrop-filter: var(--_bew-box-filter, var(--bew-comment-box-filter, none));
          backdrop-filter: var(--_bew-box-filter, var(--bew-comment-box-filter, none));
          box-shadow: var(--_bew-box-shadow, var(--bew-comment-box-shadow, none));
        }

        #editor:not(:hover):not(.active) {
          background-color: var(--_bew-box-bg, var(--bew-comment-box-bg, var(--bg3))) !important;
        }

        #editor:hover:not(.active) {
          background-color: var(--_bew-box-bg-hover, var(--bew-comment-box-bg-hover, var(--bew-comment-box-bg-active, var(--bg1)))) !important;
          border-color: var(--bew-comment-box-border-hover, var(--Ga2)) !important;
        }

        #editor.active {
          background-color: var(--_bew-box-bg-active, var(--bew-comment-box-bg-active, var(--bg1))) !important;
          border-color: var(--bew-comment-box-border-active, var(--Ga2)) !important;
          box-shadow: var(--_bew-box-shadow, var(--bew-comment-box-active-shadow, var(--bew-comment-box-shadow, none)));
        }

        .tool-btn {
          background-color: var(--bew-comment-tool-btn-bg, var(--bg1)) !important;
          border-color: var(--bew-comment-tool-btn-border, var(--bew-comment-box-border, var(--Ga1))) !important;
          border-radius: var(--bew-comment-tool-btn-radius, 4px) !important;
          -webkit-backdrop-filter: var(--_bew-box-filter, var(--bew-comment-tool-btn-filter, none));
          backdrop-filter: var(--_bew-box-filter, var(--bew-comment-tool-btn-filter, none));
          transition:
            background-color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease),
            border-color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease),
            color var(--bew-duration-fast, 150ms) var(--bew-ease-standard, ease);
        }

        .tool-btn:hover:not(.disabled) {
          background-color: var(--bew-comment-tool-btn-bg-hover, var(--bew-comment-tool-btn-bg, var(--bg1))) !important;
          border-color: var(--bew-comment-tool-btn-border-hover, var(--bew-comment-box-border-hover, var(--Ga2))) !important;
          color: var(--bew-text-1, var(--text1)) !important;
        }

        .tool-btn:active:not(.disabled) {
          background-color: var(--bew-comment-tool-btn-bg-active, var(--bew-comment-tool-btn-bg-hover, var(--bg1))) !important;
        }

        .tool-btn:focus-visible {
          outline: var(--bew-space-0-5, 2px) solid var(--bew-theme-color, #00aeec);
          outline-offset: var(--bew-space-0-5, 2px);
        }

        #pub button {
          border-radius: var(--bew-comment-pub-btn-radius, 4px) !important;
        }

        :is(#pub button, button[data-v-risk="fingerprint"]):not(:hover, :active, .active) {
          background-color: var(--bew-theme-color-60) !important;
        }
      `,
    },
    'bili-checkbox': {
      id: 'bewly-comment-checkbox-style',
      css: `
        #input:not([checked]) #inner {
          background-color: var(--bew-comment-checkbox-bg, var(--bg1_float)) !important;
          border-color: var(--bew-comment-checkbox-border, var(--text4)) !important;
          border-radius: var(--bew-comment-checkbox-radius, var(--bili-checkbox-border-radius, 2px));
        }

        #input:not([checked]) #inner:hover,
        :host(:hover) #input:not([checked]) #inner {
          background-color: var(--bew-comment-checkbox-bg-hover, var(--bew-comment-checkbox-bg, var(--bg1_float))) !important;
          border-color: var(--bew-comment-checkbox-border-hover, var(--bili-checkbox-checked-color)) !important;
        }

        #input[checked] #inner {
          border-radius: var(--bew-comment-checkbox-radius, var(--bili-checkbox-border-radius, 2px));
        }

        #input:has(input:focus-visible) {
          outline: var(--bew-space-0-5, 2px) solid var(--bew-theme-color, #00aeec);
          outline-offset: var(--bew-space-0-5, 2px);
        }
      `,
    },
    'bili-comments-spinner': {
      id: 'bewly-comments-spinner-style',
      css: `
        :host {
          display: block;
          --_bew-comment-spinner-color: var(--bew-comment-spinner-color, var(--brand_blue, #00aeec));
        }

        #spinner {
          display: flex !important;
          align-items: center !important;
          justify-content: center !important;
          gap: var(--bew-space-2, 8px) !important;
          box-sizing: border-box;
          line-height: 20px;
        }

        #spinner img {
          display: none !important;
        }

        #spinner::before {
          content: '';
          flex-shrink: 0;
          width: 20px;
          height: 20px;
          box-sizing: border-box;
          border: 2px solid color-mix(in srgb, var(--_bew-comment-spinner-color) 25%, transparent);
          border-top-color: var(--_bew-comment-spinner-color);
          border-radius: 50%;
          animation: bewly-comments-spinner-spin 0.8s linear infinite;
          pointer-events: none;
        }

        @keyframes bewly-comments-spinner-spin {
          to {
            transform: rotate(360deg);
          }
        }

        @media (prefers-reduced-motion: reduce) {
          #spinner::before {
            animation-duration: 1.6s;
          }
        }
      `,
    },
    'bili-comments-vote-card': {
      id: 'bewly-vote-card-style',
      css: `
        :host {
          --option-color: var(--bew-text-1, #18191c) !important;
        }

        /* 投票卡片底色与边框钩子：未设置时回落到原生 var(--bg1) / var(--Ga2)，供深色与视频页玻璃风格统一为半透明填充 */
        #card {
          background: var(--bew-comment-vote-card-bg, var(--bg1, #fff)) !important;
          border-color: var(--bew-comment-vote-card-border, var(--Ga2, var(--line_regular, #e3e5e7))) !important;
          box-shadow: none !important;
        }

        #card:hover {
          background: var(--bew-comment-vote-card-bg-hover, var(--bew-comment-vote-card-bg, var(--bg1, #fff))) !important;
          border-color: var(--bew-comment-vote-card-border-hover, var(--bew-comment-vote-card-border, var(--Ga2, var(--line_regular, #e3e5e7)))) !important;
        }
      `,
    },
    'bili-user-profile': {
      id: 'bewly-user-profile-style',
      css: `
        #action button#follow:not(.active):hover {
          background-color: var(--bew-user-profile-follow-hover-bg, #00b8f6) !important;
          border-color: var(--bew-user-profile-follow-hover-bg, #00b8f6) !important;
        }
      `,
    },
  }

  function ensureCommentShadowStyle(root: ShadowRoot, id: string, css: string) {
    if (root.querySelector(`#${id}`)) return

    const style = document.createElement('style')
    style.id = id
    style.textContent = css
    root.appendChild(style)
  }

  function patchMountedCommentSpinners(root: ParentNode = document) {
    const spinnerPatch = COMMENT_SHADOW_STYLE_PATCHES['bili-comments-spinner']
    if (!spinnerPatch) return

    const visitedRoots = new Set<ParentNode>()
    const patchTree = (currentRoot: ParentNode | null | undefined) => {
      if (!currentRoot || visitedRoots.has(currentRoot)) return
      visitedRoots.add(currentRoot)

      currentRoot.querySelectorAll('bili-comments-spinner').forEach((spinner) => {
        if (spinner.shadowRoot)
          ensureCommentShadowStyle(spinner.shadowRoot, spinnerPatch.id, spinnerPatch.css)
      })

      currentRoot
        .querySelectorAll(
          'bili-comments, bili-comment-thread-renderer, bili-comment-replies-renderer, bili-comments-webview',
        )
        .forEach((host) => {
          if (host.shadowRoot) patchTree(host.shadowRoot)
        })
    }

    patchTree(root)
  }

  function updateWidescreenCommentEmojiOverflow(component: HTMLElement, root: ShadowRoot) {
    const emojiPopover = root.querySelector<HTMLElement>('#emoji-popover')
    const emojiPickerOpen =
      (component as HTMLElement & { showEmojiPicker?: boolean }).showEmojiPicker === true ||
      emojiPopover?.style.display === 'block'
    const componentRoot = component.getRootNode()
    const shadowHost = componentRoot instanceof ShadowRoot ? componentRoot.host : null
    const panel =
      component.closest('.bewly-widescreen-panel') ?? shadowHost?.closest('.bewly-widescreen-panel')

    if (!(panel instanceof HTMLElement)) return

    panel.toggleAttribute(WIDESCREEN_COMMENT_EMOJI_OPEN_ATTRIBUTE, emojiPickerOpen)

    const panels = panel.parentElement
    if (panels?.classList.contains('bewly-widescreen-panels')) {
      panels.toggleAttribute(
        WIDESCREEN_COMMENT_EMOJI_OPEN_ATTRIBUTE,
        Boolean(
          panels.querySelector(
            `.bewly-widescreen-panel[${WIDESCREEN_COMMENT_EMOJI_OPEN_ATTRIBUTE}]`,
          ),
        ),
      )
    }
  }

  function findCommentComponentLifecycleMethod(
    prototype: object,
    methodName: string,
  ): ((...args: any[]) => any) | null {
    let current: object | null = prototype
    while (current && current !== Object.prototype) {
      const descriptor = Object.getOwnPropertyDescriptor(current, methodName)
      if (descriptor) {
        if (typeof descriptor.value === 'function') return descriptor.value
        return null
      }
      current = Object.getPrototypeOf(current)
    }
    return null
  }

  /**
   * 在评论相关自定义元素的生命周期后执行增强逻辑。
   * 优先 patch update（Lit）；若无 update 则回退 connectedCallback / updated。
   */
  function patchCommentComponentUpdate(
    name: string,
    classConstructor: any,
    enhance: (component: any) => void,
    options?: { silent?: boolean; immediate?: boolean },
  ) {
    const prototype = classConstructor?.prototype as object | undefined
    if (!prototype) {
      if (!options?.silent)
        console.warn(`[BewlyCat] Skip patching ${name}: prototype is unavailable.`)
      return false
    }

    if ((prototype as any)[COMMENT_COMPONENT_PATCHED]) return true

    const runImmediateEnhance = (instance: any) => {
      try {
        enhance(instance)
      } catch (error) {
        console.warn(`[BewlyCat] Failed to enhance ${name}.`, error)
      }
    }

    const scheduleEnhance = (instance: any) => {
      // Do not run BewlyCat DOM work inside Bilibili's render lifecycle.
      if (pendingCommentEnhancements.has(instance)) return
      pendingCommentEnhancements.add(instance)
      const runAfterBilibiliRender = () => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            pendingCommentEnhancements.delete(instance)
            if (instance instanceof Node && !instance.isConnected) return

            try {
              enhance(instance)
            } catch (error) {
              console.warn(`[BewlyCat] Failed to enhance ${name}.`, error)
            }
          })
        })
      }

      // 设置读取和两个渲染帧都完成后再增强，避免与 B 站首次水合争抢 DOM。
      if (settingsReady) runAfterBilibiliRender()
      else void settingsReadyPromise.then(runAfterBilibiliRender)
    }

    const lifecycleMethods = ['update', 'updated', 'connectedCallback'] as const
    let patchedMethod: (typeof lifecycleMethods)[number] | null = null
    let originalMethod: ((...args: any[]) => any) | null = null

    for (const methodName of lifecycleMethods) {
      const method = findCommentComponentLifecycleMethod(prototype, methodName)
      if (typeof method === 'function') {
        patchedMethod = methodName
        originalMethod = method
        break
      }
    }

    if (!patchedMethod || !originalMethod) {
      if (!options?.silent)
        console.warn(`[BewlyCat] Skip patching ${name}: no suitable lifecycle method.`)
      return false
    }

    const boundOriginal = originalMethod
    const patched = function (this: any, ...updateArgs: any[]) {
      const result = Reflect.apply(boundOriginal, this, updateArgs)
      if (options?.immediate) runImmediateEnhance(this)
      else scheduleEnhance(this)
      return result
    }

    Object.defineProperty(prototype, patchedMethod, {
      configurable: true,
      writable: true,
      value: patched,
    })
    if (
      name === 'bili-comment-renderer' ||
      name === 'bili-comment-reply-renderer' ||
      name === 'bili-comments-header-renderer'
    ) {
      const disconnected = findCommentComponentLifecycleMethod(prototype, 'disconnectedCallback')
      const connected = findCommentComponentLifecycleMethod(prototype, 'connectedCallback')
      const detached = new WeakSet<HTMLElement>()
      Object.defineProperty(prototype, 'disconnectedCallback', {
        configurable: true,
        writable: true,
        value(this: HTMLElement, ...args: unknown[]) {
          // Lit 重排节点时会在同一轮重新接入，避免注销后反复注册。
          queueMicrotask(() => {
            if (this.isConnected) return
            detached.add(this)
            commentAiFilter.release(this)
          })
          if (disconnected) return Reflect.apply(disconnected, this, args)
        },
      })
      Object.defineProperty(prototype, 'connectedCallback', {
        configurable: true,
        writable: true,
        value(this: HTMLElement, ...args: unknown[]) {
          const result = connected && Reflect.apply(connected, this, args)
          // 复用已经渲染过的实例时 Lit 不一定再次调用 update。
          if (detached.delete(this)) scheduleEnhance(this)
          return result
        },
      })
    }
    Object.defineProperty(prototype, COMMENT_COMPONENT_PATCHED, {
      configurable: true,
      value: true,
    })
    return true
  }

  injectFunction(window.history, ['pushState'], (...args: any[]) => {
    window.dispatchEvent(new CustomEvent('pushstate', { detail: args }))
  })
  injectFunction(window.history, ['replaceState'], (...args: any[]) => {
    window.dispatchEvent(new CustomEvent('replacestate', { detail: args }))
  })

  // 获取IP地理位置字符串
  function getLocationString(replyItem: any) {
    return normalizeCommentLocation(replyItem?.reply_control?.location)
  }

  function getSexString(replyItem: any) {
    return replyItem?.member?.sex
  }

  const HOST_TAG_TEXTS: Record<string, string> = {
    en: 'OP',
    'cmn-TW': '樓主',
    jyut: '樓主',
    'cmn-CN': '楼主',
  }

  const COMMENT_REPLY_BRANCH_LABELS: Record<string, { collapse: string; expand: string }> = {
    en: { collapse: 'Collapse comment and replies', expand: 'Expand comment and replies' },
    'cmn-TW': { collapse: '收合此評論及回覆', expand: '展開此評論及回覆' },
    jyut: { collapse: '收起呢條評論同回覆', expand: '展開呢條評論同回覆' },
    'cmn-CN': { collapse: '收起此评论及回复', expand: '展开此评论及回复' },
  }

  const COMMENT_REPLY_TAIL_LABELS: Record<string, { collapse: string; expand: string }> = {
    en: {
      collapse: 'Collapse following sibling comments',
      expand: 'Expand following sibling comments',
    },
    'cmn-TW': { collapse: '收合後續同層評論', expand: '展開後續同層評論' },
    jyut: { collapse: '收起後面嘅同層留言', expand: '展開後面嘅同層留言' },
    'cmn-CN': { collapse: '收起后续同级评论', expand: '展开后续同级评论' },
  }

  /** 父回复不在本页时的标题文案 */
  const COMMENT_REPLY_OFFPAGE_PARENT_LABELS: Record<string, (name: string) => string> = {
    en: (name) => `Reply to @${name} · not on this page`,
    'cmn-TW': (name) => `回覆 @${name} · 不在本頁`,
    jyut: (name) => `回覆 @${name} · 唔喺呢一頁`,
    'cmn-CN': (name) => `回复 @${name} · 不在本页`,
  }

  /** 离页父评引用块最大展示字数 */
  const COMMENT_REPLY_OFFPAGE_PARENT_SNIPPET_MAX = 96

  function getCommentReplyOffpageParentLabel(authorName: string): string {
    const language = currentSettings?.language || 'cmn-CN'
    const formatter =
      COMMENT_REPLY_OFFPAGE_PARENT_LABELS[language] ?? COMMENT_REPLY_OFFPAGE_PARENT_LABELS['cmn-CN']
    return formatter(authorName)
  }

  /** 从子回复正文「回复 @xxx」前缀解析被回复者昵称（父评未缓存时的回退） */
  function getReplyAtAuthorFromMessage(replyItem: any): string | null {
    const raw =
      typeof replyItem?.content?.message === 'string'
        ? replyItem.content.message
        : typeof replyItem?.message === 'string'
          ? replyItem.message
          : null
    if (!raw) return null
    // 用单一 \s+ 避免 \s*@?\s* 回溯；@ 可选，捕获昵称
    const match = raw.match(/^(?:回复|回覆|Reply(?:\s+to)?)\s+@?([^\s:：]+)/iu)
    const name = match?.[1]?.trim()
    return name || null
  }

  /** 去掉「回复 @xxx :」前缀并压空白，供缓存与引用展示 */
  function normalizeReplyMessageText(text: string | null | undefined): string | null {
    if (typeof text !== 'string') return null
    // @ 已可由 [^\s:：]+ 吞掉，无需再写 @?
    const stripped = text
      .replace(/^(?:回复|回覆|Reply(?:\s+to)?)\s+[^\s:：]+(?:\s*[:：]\s*|\s+)/iu, '')
      .replace(/\s+/gu, ' ')
      .trim()
    return stripped || null
  }

  function getReplyMessageText(replyItem: any): string | null {
    if (!replyItem || typeof replyItem !== 'object') return null

    const candidates = [
      replyItem?.content?.message,
      replyItem?.content?.text,
      replyItem?.message,
      replyItem?.text,
    ]
    for (const candidate of candidates) {
      const normalized = normalizeReplyMessageText(typeof candidate === 'string' ? candidate : null)
      if (normalized) return normalized
    }
    return null
  }

  function pickRicherReplyMessageText(
    a: string | null | undefined,
    b: string | null | undefined,
  ): string | null {
    if (!a) return b ?? null
    if (!b) return a
    return b.length > a.length ? b : a
  }

  function truncateReplyMessageSnippet(
    text: string,
    maxLen = COMMENT_REPLY_OFFPAGE_PARENT_SNIPPET_MAX,
  ): string {
    if (text.length <= maxLen) return text
    return `${text.slice(0, maxLen).trimEnd()}…`
  }

  function getCommentRendererMessageText(renderer: HTMLElement): string | null {
    const contentsList = findCommentRichTextContents(renderer)
    if (contentsList.length === 0) return null

    const raw = contentsList
      .map((contents) => {
        // 忽略我们隐藏的「回复 @」前缀节点，避免污染正文缓存
        const clone = contents.cloneNode(true) as HTMLElement
        clone.querySelectorAll('[data-bewly-hide-reply-at]').forEach((el) => el.remove())
        return clone.textContent || ''
      })
      .join(' ')
    return normalizeReplyMessageText(raw)
  }

  function getHostTagText() {
    const language = currentSettings?.language || 'cmn-CN'
    return HOST_TAG_TEXTS[language] ?? '楼主'
  }

  function getCommentReplyBranchLabel(collapsed: boolean): string {
    const language = currentSettings?.language || 'cmn-CN'
    const labels = COMMENT_REPLY_BRANCH_LABELS[language] ?? COMMENT_REPLY_BRANCH_LABELS['cmn-CN']
    return collapsed ? labels.expand : labels.collapse
  }

  function getCommentReplyTailLabel(collapsed: boolean): string {
    const language = currentSettings?.language || 'cmn-CN'
    const labels = COMMENT_REPLY_TAIL_LABELS[language] ?? COMMENT_REPLY_TAIL_LABELS['cmn-CN']
    return collapsed ? labels.expand : labels.collapse
  }

  const rootReplyAuthorByThread = new Map<string, string>()

  function toIdString(id: unknown): string | null {
    if (id === null || id === undefined || id === '') return null
    return String(id)
  }

  function getReplyOid(replyItem: any): string | null {
    return toIdString(replyItem?.oid_str ?? replyItem?.oid)
  }

  function getReplyRpid(replyItem: any): string | null {
    return toIdString(replyItem?.rpid_str ?? replyItem?.rpid)
  }

  function getReplyRootRpid(replyItem: any): string | null {
    return toIdString(replyItem?.root_str ?? replyItem?.root)
  }

  function getReplyParentRpid(replyItem: any): string | null {
    return toIdString(replyItem?.parent_str ?? replyItem?.parent)
  }

  function getReplyMemberMid(replyItem: any): string | null {
    return toIdString(replyItem?.member?.mid)
  }

  function getReplyAuthorName(replyItem: any): string | null {
    const authorName =
      replyItem?.member?.uname ?? replyItem?.member?.name ?? replyItem?.uname ?? replyItem?.name
    return typeof authorName === 'string' && authorName.trim() ? authorName.trim() : null
  }

  /** 从评论组件解析作者昵称（含 DOM 回退，折叠后 data 偶发缺失） */
  function getCommentRendererAuthorName(renderer: HTMLElement | null | undefined): string | null {
    if (!renderer) return null

    const fromData = getReplyAuthorName(getCommentReplyData(renderer))
    if (fromData) return fromData

    const shadow = renderer.shadowRoot
    if (!shadow) return null

    const nameCandidates = [
      shadow.querySelector('#user-name'),
      shadow.querySelector('.user-name'),
      shadow.querySelector('bili-comment-user-info'),
    ]
    for (const el of nameCandidates) {
      const text = el?.textContent?.trim()
      if (text) return text
    }
    return null
  }

  function getThreadRootKey(replyItem: any, rootRpid: string): string {
    const oid = getReplyOid(replyItem)
    return oid ? `${oid}:${rootRpid}` : rootRpid
  }

  function getCommentReplyData(component: any): any | null {
    const userInfoData = component?.shadowRoot?.querySelector('bili-comment-user-info')?.data
    const candidates = [component?.data, component?.reply, component?.replyItem, userInfoData]
    return candidates.find((candidate) => candidate && typeof candidate === 'object') ?? null
  }

  function findCommentPropertyDescriptor(
    prototype: object,
    property: string,
  ): PropertyDescriptor | null {
    let current: object | null = prototype
    while (current && current !== Object.prototype) {
      const descriptor = Object.getOwnPropertyDescriptor(current, property)
      if (descriptor) return descriptor
      current = Object.getPrototypeOf(current)
    }
    return null
  }

  function getCommentReplyPaginationIdentity(renderer: any): string {
    const data = getCommentReplyData(renderer) ?? {}
    const oid = toIdString(renderer.oid) ?? getReplyOid(data)
    const type = toIdString(renderer.type) ?? toIdString(data.type ?? data.business)
    const root = toIdString(renderer.root) ?? getReplyRpid(data) ?? getReplyRootRpid(data)
    return [oid ?? '', type ?? '', root ?? ''].join('|')
  }

  function isCommentReplyLoadMoreEnabled(): boolean {
    return (
      getCommentReplyTreeMode() !== null &&
      currentSettings?.commentReplyPaginationMode !== 'pagination'
    )
  }

  function getCommentReplyUserScope(renderer: any): string {
    const user = renderer?.user
    if (!user) return 'guest'
    const mid = toIdString(user.mid ?? user.uid ?? user.id)
    return mid ? `u:${mid}` : 'auth'
  }

  function getCommentReplyDataScope(renderer: any): string {
    return `${getCommentReplyPaginationIdentity(renderer)}|${getCommentReplyUserScope(renderer)}`
  }

  function getCommentReplyPageCache(renderer: any): CommentReplyPageCache | undefined {
    const identity = getCommentReplyPaginationIdentity(renderer)
    if (!identity.split('|').every((part) => /^\d+$/.test(part))) return undefined
    const pageSize = Number(renderer.pageSize) || 20
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) return undefined
    const key = `${identity}|${pageSize}|${getCommentReplyUserScope(renderer)}`
    let cache = commentReplyPageCaches.get(key)
    if (!cache) cache = new CommentReplyPageCache(pageSize)
    // 按最近使用淘汰；同一楼层的组件重建后仍可复用完整单页。
    commentReplyPageCaches.delete(key)
    commentReplyPageCaches.set(key, cache)
    while (commentReplyPageCaches.size > MAX_COMMENT_REPLY_CROSS_PAGE_CACHE_THREADS) {
      const oldest = commentReplyPageCaches.keys().next().value!
      commentReplyPageCaches.get(oldest)?.stop()
      commentReplyPageCaches.delete(oldest)
    }
    return cache
  }

  function rememberCommentReplyPages(renderer: any, cache: CommentReplyPageCache) {
    const currentScope = getCommentReplyDataScope(renderer)
    const ownerScope = commentReplyRendererDataScopes.get(renderer)
    // 身份或账号变更后、新身份尚未完成有效请求前，renderer 上的 list/fold 仍属旧身份，禁止写入新缓存。
    if (ownerScope && ownerScope !== currentScope) return
    if (!ownerScope) commentReplyRendererDataScopes.set(renderer, currentScope)

    const state = commentReplyPaginationStates.get(renderer)
    const invisibleIds = getCommentReplyInvisibleIds(renderer)
    if (invisibleIds.size) {
      cache.updateReplies((replies) =>
        replies.filter((reply) => !invisibleIds.has(getReplyRpid(reply) ?? '')),
      )
    }
    if (
      renderer.showPagination !== true ||
      renderer.showSpinner ||
      state?.loading ||
      hasActiveCommentReplyRequest(renderer)
    )
      return
    const page = Number(renderer.currentPage) || 1
    const isMergedView = state?.mergedList === renderer.list
    // 累计列表并非完整单页，不能当作当前页写进缓存。
    const replies = isMergedView ? state?.pages.get(page) : renderer.list
    if (Array.isArray(replies)) {
      // 原生组件可能原地修改 list，缓存保留独立的单页数组。
      const visible = replies.filter((reply) => !invisibleIds.has(getReplyRpid(reply) ?? ''))
      const hasFoldProperty = 'fold' in renderer
      let foldMeta: { hasFoldMeta: boolean; fold: any | null } | undefined
      if (hasFoldProperty) {
        if (isMergedView) {
          if (state?.pageFolds?.has(page)) {
            const pageFold = state.pageFolds.get(page)
            const syncedFold =
              pageFold &&
              renderer.fold &&
              !renderer.fold.loading &&
              pageFold.paginationStr &&
              pageFold.paginationStr === renderer.fold.paginationStr
                ? renderer.fold
                : pageFold
            foldMeta = {
              hasFoldMeta: true,
              fold: renderer.user ? sanitizeCommentReplyFoldForCache(syncedFold) : null,
            }
          } else {
            foldMeta = { hasFoldMeta: false, fold: null }
          }
        } else {
          foldMeta = {
            hasFoldMeta: true,
            fold: renderer.user ? sanitizeCommentReplyFoldForCache(renderer.fold) : null,
          }
        }
      }
      cache.remember(page, visible, foldMeta)
      rememberCommentReplyRelations(renderer, visible)
    }
  }

  function preserveAdjacentCommentReplyPages(
    renderer: any,
    state: CommentReplyPaginationState,
    cache: CommentReplyPageCache | undefined,
    targetPage: number,
    invisibleIds: Set<string>,
  ) {
    if (!cache) return
    const hasFoldProperty = 'fold' in renderer
    for (const neighborPage of [targetPage - 1, targetPage + 1]) {
      const existing = cache.getEntry(neighborPage)
      const neighborFold = hasFoldProperty ? state.pageFolds?.get(neighborPage) : undefined
      const hasNewerLoadedFold = Boolean(
        hasFoldProperty && neighborFold?.loaded && !existing?.fold?.loaded,
      )
      if (existing && (!hasFoldProperty || (existing.hasFoldMeta && !hasNewerLoadedFold))) continue
      const neighbor = state.pages.get(neighborPage)
      if (!Array.isArray(neighbor)) continue
      const visible = restoreCommentReplyInteractionState(
        state,
        invisibleIds.size
          ? neighbor.filter((reply) => !invisibleIds.has(getReplyRpid(reply) ?? ''))
          : neighbor.slice(),
      )
      const foldMeta = hasFoldProperty
        ? state.pageFolds?.has(neighborPage)
          ? {
              hasFoldMeta: true,
              fold: renderer.user
                ? sanitizeCommentReplyFoldForCache(state.pageFolds.get(neighborPage))
                : null,
            }
          : { hasFoldMeta: false, fold: null }
        : undefined
      cache.remember(neighborPage, visible, foldMeta)
      rememberCommentReplyRelations(renderer, visible)
    }
  }

  function prefetchAdjacentCommentReplyPages(renderer: any) {
    const cache = getCommentReplyPageCache(renderer)
    if (!cache || getCommentReplyTreeMode() === null) return
    rememberCommentReplyPages(renderer, cache)
    const identity = getCommentReplyPaginationIdentity(renderer)
    const userScope = getCommentReplyUserScope(renderer)
    const [oid, type, root] = identity.split('|')
    const currentPage = Number(renderer.currentPage) || 1
    const isActive = () =>
      renderer.isConnected &&
      !document.hidden &&
      !renderer.showSpinner &&
      !commentReplyPaginationStates.get(renderer)?.expandAllLoading &&
      (Number(renderer.currentPage) || 1) === currentPage &&
      renderer.showPagination === true &&
      getCommentReplyTreeMode() !== null &&
      identity === getCommentReplyPaginationIdentity(renderer) &&
      userScope === getCommentReplyUserScope(renderer)
    const refreshParents = (replies?: any[]) => {
      if (
        !isActive() ||
        commentReplyPaginationStates.get(renderer)?.loading ||
        renderer.showSpinner
      )
        return
      const missing = renderer.shadowRoot?.querySelectorAll('.bewly-comment-missing-parent') as
        | NodeListOf<HTMLElement>
        | undefined
      if (!missing?.length) return
      const loadedIds = replies ? new Set(replies.map(getReplyRpid)) : undefined
      if (
        loadedIds &&
        !Array.from(missing).some((node) => loadedIds.has(node.dataset.parentRpid ?? ''))
      )
        return
      const snapshot = captureCommentReplyScrollSnapshot(renderer)
      updateCommentReplyTree(renderer)
      restoreCommentReplyScrollSnapshot(snapshot)
    }
    void cache
      .prefetch(
        {
          oid,
          type,
          root,
          currentPage,
          totalPage: getCommentReplyTotalPage(renderer),
          hasUser: Boolean(renderer.user),
        },
        isActive,
        (replies) => {
          rememberCommentReplyRelations(renderer, replies)
          refreshParents(replies)
        },
      )
      .catch((error) => console.warn('[BewlyCat] Failed to cache other reply pages.', error))
      .finally(() => refreshParents())
    refreshParents()
  }

  function updateCommentReplyPaginationHead(component: any) {
    const head = component?.shadowRoot?.querySelector('#pagination-head') as
      | HTMLElement
      | null
      | undefined
    if (!head) return
    const totalPage = getCommentReplyTotalPage(component)
    if (
      component.showPagination !== true ||
      totalPage <= 1 ||
      typeof component.handleChangePage !== 'function'
    ) {
      restoreCommentReplyPaginationHead(component)
      return
    }

    // 单独渲染完整分页头，不改写 Lit 管理的文本（原生可能把总页数放在同一节点）。
    let pageHead = head.parentElement?.querySelector<HTMLElement>(`#${COMMENT_REPLY_PAGE_HEAD_ID}`)
    if (!pageHead) {
      pageHead = document.createElement('span')
      pageHead.id = COMMENT_REPLY_PAGE_HEAD_ID
      head.after(pageHead)
    }
    let controller = commentReplyPageSelectControllers.get(component)
    let select = pageHead.querySelector<HTMLButtonElement>(`#${COMMENT_REPLY_PAGE_SELECT_ID}`)
    if (!controller || !select) {
      controller?.destroy()
      controller = createNativeSelectDropdown({
        triggerId: COMMENT_REPLY_PAGE_SELECT_ID,
        gap: 4,
        minMenuWidth: 96,
        onChange: (value) => {
          void jumpToCommentReplyPage(component, Number(value))
        },
      })
      commentReplyPageSelectControllers.set(component, controller)
      select = controller.trigger
      pageHead.replaceChildren(select, document.createElement('span'))
    }
    const state = commentReplyPaginationStates.get(component)
    const allExpanded = state?.allRepliesExpanded === true
    const optionsKey = `${totalPage}|${allExpanded}|${currentSettings?.language ?? DEFAULT_PAGE_LOCALE}`
    if (select.dataset.optionsKey !== optionsKey) {
      const options: NativeSelectOption[] = []
      if (allExpanded) {
        options.push({
          value: '',
          label: pageT('inject.all_pages'),
          disabled: true,
          hidden: true,
        })
      }
      for (let page = 1; page <= totalPage; page += 1) {
        options.push({
          value: String(page),
          label: pageT('inject.page_number', { current: page }),
        })
      }
      controller.setOptions(options)
      select.dataset.optionsKey = optionsKey
    }
    controller.setValue(allExpanded ? '' : String(Number(component.currentPage) || 1))
    controller.setDisabled(
      Boolean(state?.loading || state?.expandAllLoading || component.showSpinner),
    )
    controller.setAriaLabel(pageT('inject.select_reply_page'))
    const totalLabel = pageT('inject.page_total', { total: totalPage })
    const summary = select.nextElementSibling
    if (summary && summary.textContent !== totalLabel) summary.textContent = totalLabel
  }

  function restoreCommentReplyPaginationHead(component: any) {
    commentReplyPageSelectControllers.get(component)?.destroy()
    commentReplyPageSelectControllers.delete(component)
    const head = component?.shadowRoot?.querySelector('#pagination-head') as
      | HTMLElement
      | null
      | undefined
    if (!head) return
    head.parentElement?.querySelector(`#${COMMENT_REPLY_PAGE_HEAD_ID}`)?.remove()
  }

  async function jumpToCommentReplyPage(renderer: any, page: number) {
    const identity = getCommentReplyPaginationIdentity(renderer)
    const userScope = getCommentReplyUserScope(renderer)
    const currentScope = `${identity}|${userScope}`
    const ownerScope = commentReplyRendererDataScopes.get(renderer)
    const existingState = commentReplyPaginationStates.get(renderer)
    const scopeChanged = Boolean(
      (ownerScope && ownerScope !== currentScope) ||
      (existingState &&
        (existingState.identity !== identity || existingState.userScope !== userScope)),
    )
    const state = isCommentReplyLoadMoreEnabled()
      ? getCommentReplyPaginationState(renderer)
      : existingState
    if (
      !Number.isInteger(page) ||
      page < 1 ||
      page > getCommentReplyTotalPage(renderer) ||
      renderer.showPagination !== true ||
      renderer.showSpinner ||
      state?.loading ||
      state?.expandAllLoading
    ) {
      updateCommentReplyPaginationHead(renderer)
      return
    }
    if (scopeChanged && 'fold' in renderer) renderer.fold = null
    const previousPage = Number(renderer.currentPage) || 1
    const previousList = Array.isArray(renderer.list) ? renderer.list.slice() : []
    const cache = getCommentReplyPageCache(renderer)
    if (cache) {
      if (!scopeChanged) rememberCommentReplyPages(renderer, cache)
      // 用户选页优先于后台预取；迟到的旧请求不能覆盖选中的页。
      cache.stop()
    }
    if (page === previousPage && !state?.mergedList && !scopeChanged) {
      if (!renderer.user && 'fold' in renderer) renderer.fold = null
      updateCommentReplyPaginationHead(renderer)
      prefetchAdjacentCommentReplyPages(renderer)
      return
    }
    const scrollSnapshot = captureCommentReplyScrollSnapshot(renderer)
    // 已访问过的页直接从缓存恢复，避免再次请求时 B 站暂时只返回当前页，
    // 也避免切页过程中旧回复短暂消失导致树关系被判定为「不在本页」。
    // 折叠元数据未知时回退原生请求，避免误清空原生折叠入口。
    {
      const hasFoldProperty = 'fold' in renderer
      const cachedEntry = cache?.getEntry(page)
      const statePage = state?.pages.get(page)
      const hasStateFold = Boolean(state?.pageFolds?.has(page))
      const cachedPage = cachedEntry?.replies ?? statePage
      const foldMetaKnown = !hasFoldProperty
        ? true
        : Boolean(cachedEntry?.hasFoldMeta || hasStateFold)
      if (cachedPage && foldMetaKnown) {
        const invisibleIds = getCommentReplyInvisibleIds(renderer)
        const visiblePage = cachedPage.filter(
          (reply) => !invisibleIds.has(getReplyRpid(reply) ?? ''),
        )
        const restoredPage = state
          ? restoreCommentReplyInteractionState(state, visiblePage)
          : visiblePage
        const rawFold = hasStateFold
          ? state?.pageFolds?.get(page)
          : cachedEntry?.hasFoldMeta
            ? cachedEntry.fold
            : null
        const restoredFold =
          hasFoldProperty && renderer.user ? sanitizeCommentReplyFoldForCache(rawFold) : null
        if (state) {
          // 选页后只展示目标页；释放累计旧页前保留相邻页进单页缓存，避免随后空闲预取重复请求。
          preserveAdjacentCommentReplyPages(renderer, state, cache, page, invisibleIds)
          state.pages.clear()
          state.pages.set(page, restoredPage)
          state.pageFolds?.clear()
          if (hasFoldProperty) (state.pageFolds ??= new Map()).set(page, restoredFold)
          state.currentPage = page
          state.mergedList = restoredPage
          state.mergedFold = hasFoldProperty ? restoredFold : undefined
          state.allRepliesExpanded = false
        }
        renderer.currentPage = page
        renderer.list = restoredPage
        if (hasFoldProperty) renderer.fold = restoredFold
        const queue = getCommentReplyRequestQueue(renderer)
        queue.epoch += 1
        queue.revertedSnapshot = undefined
        commentReplyRendererDataScopes.set(renderer, currentScope)
        commentReplyConfirmedSnapshots.set(renderer, {
          scope: currentScope,
          page,
          list: restoredPage,
          fold: hasFoldProperty ? restoredFold : null,
        })
        renderer.requestUpdate?.()
        scheduleCommentReplyPaginationTreeUpdate(renderer)
        restoreCommentReplyScrollSnapshot(scrollSnapshot)
        updateCommentReplyPaginationHead(renderer)
        prefetchAdjacentCommentReplyPages(renderer)
        return
      }
    }
    if (isCommentReplyLoadMoreEnabled() && state) {
      state.pageJump = {
        previousPage,
        allRepliesExpanded: state?.allRepliesExpanded,
      }
    }
    try {
      const result = renderer.handleChangePage({ idx: page - 1, clickable: true })
      updateCommentReplyPaginationHead(renderer)
      await result
      const currentState = commentReplyPaginationStates.get(renderer)
      if (currentState?.loading) await currentState.loading
    } catch (error) {
      if (
        !isCommentReplyLoadMoreEnabled() &&
        renderer.showPagination === true &&
        identity === getCommentReplyPaginationIdentity(renderer)
      ) {
        renderer.currentPage = previousPage
        renderer.list = previousList
        renderer.requestUpdate?.()
      }
      console.warn('[BewlyCat] Failed to change comment reply page.', error)
    } finally {
      if (state) state.pageJump = undefined
      if (!renderer.isConnected || identity !== getCommentReplyPaginationIdentity(renderer))
        scrollSnapshot.controller.abort()
      restoreCommentReplyScrollSnapshot(scrollSnapshot)
      updateCommentReplyPaginationHead(renderer)
      if (
        identity === getCommentReplyPaginationIdentity(renderer) &&
        Number(renderer.currentPage) === page &&
        !renderer.showSpinner
      ) {
        prefetchAdjacentCommentReplyPages(renderer)
      }
    }
  }

  function getCommentReplyInvisibleIds(renderer: any): Set<string> {
    if (!renderer.invisibleID || typeof renderer.invisibleID !== 'object') return new Set()
    return new Set(Object.keys(renderer.invisibleID).filter((rpid) => renderer.invisibleID[rpid]))
  }

  function clearCommentReplyPaginationState(renderer: any, restoreCurrentPage: boolean) {
    const state = commentReplyPaginationStates.get(renderer)
    if (!state) return
    const original = state.pages.get(state.currentPage)
    if (restoreCurrentPage && state.mergedList && renderer.list === state.mergedList && original) {
      const restoredList = original.slice()
      renderer.list = restoredList
      if ('fold' in renderer && state.pageFolds?.has(state.currentPage)) {
        const pageFold = state.pageFolds.get(state.currentPage)
        renderer.fold = resolveMergedCommentReplyFold(renderer.fold, pageFold, {
          hasUser: Boolean(renderer.user),
          pageJump: renderer.fold?.paginationStr !== pageFold?.paginationStr,
        })
      }
      commentReplyConfirmedSnapshots.set(renderer, {
        scope: getCommentReplyDataScope(renderer),
        page: state.currentPage,
        list: restoredList,
        fold: 'fold' in renderer ? (renderer.user ? renderer.fold : null) : null,
      })
      renderer.requestUpdate?.()
    } else if ((!restoreCurrentPage || !renderer.user) && 'fold' in renderer) {
      // 评论身份/账号切换或登出时立即清空旧折叠区，避免残留到新会话或污染新账号缓存。
      renderer.fold = null
    }
    releaseCommentReplyLayoutReservation(state.pending?.layoutReservation)
    state.pending = undefined
    state.loading = undefined
    state.expandAllLoading = undefined
    state.frozenTreeIndentStep = undefined
    state.expandAllLayoutKey = undefined
    state.mergedFold = undefined
    renderer.removeAttribute?.(COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE)
    renderer.removeAttribute?.('aria-busy')
    state.pages.clear()
    state.pageFolds?.clear()
    commentReplyPaginationStates.delete(renderer)
    // 切换分页模式或评论身份时立即刷新，不再等旧 Promise 结算。
    renderer.requestUpdate?.()
  }

  /**
   * 结束当前「加载更多」的 UI 会话，但保留已累计页。请求本身由 B 站
   * 组件持有，无法可靠 abort；树分支收起时可恢复迟到结果，原生收起则必须忽略它。
   */
  function invalidateCommentReplyPaginationLoading(renderer: any) {
    const state = commentReplyPaginationStates.get(renderer)
    if (!state || (!state.pending && !state.loading)) return

    releaseCommentReplyLayoutReservation(state.pending?.layoutReservation)
    if (!state.mergedList && state.pages.size > 0)
      state.mergedList = mergeCommentReplyPaginationPages(state)
    if (state.mergedList) renderer.list = state.mergedList
    if ('fold' in renderer && state.pending) state.mergedFold = state.pending.beforeFold
    getCommentReplyRequestQueue(renderer).epoch += 1
    state.pending = undefined
    state.loading = undefined
    renderer.requestUpdate?.()
  }

  function suspendCommentReplyPaginationForNativeCollapse(
    renderer: any,
    captureCollapsedList: boolean,
  ) {
    const state = commentReplyPaginationStates.get(renderer)
    if (!state) return
    state.suppressInvalidatedResultRestore = true
    state.allRepliesExpanded = false
    state.frozenTreeIndentStep = undefined
    state.expandAllLayoutKey = undefined
    state.mergedFold = undefined
    if (captureCollapsedList && Array.isArray(renderer.list))
      state.collapsedList = renderer.list.slice()
    invalidateCommentReplyPaginationLoading(renderer)
  }

  function getCommentReplyPaginationState(renderer: any): CommentReplyPaginationState {
    const identity = getCommentReplyPaginationIdentity(renderer)
    const userScope = getCommentReplyUserScope(renderer)
    const currentScope = `${identity}|${userScope}`
    const existing = commentReplyPaginationStates.get(renderer)
    if (existing && existing.identity === identity && existing.userScope === userScope)
      return existing
    if (existing) {
      // 确保记录旧数据归属，防止清空状态后紧接着的缓存写入把旧数据写进新账号缓存。
      if (!commentReplyRendererDataScopes.has(renderer)) {
        commentReplyRendererDataScopes.set(renderer, `${existing.identity}|${existing.userScope}`)
      }
      clearCommentReplyPaginationState(renderer, false)
    } else if (!commentReplyRendererDataScopes.has(renderer)) {
      commentReplyRendererDataScopes.set(renderer, currentScope)
    }
    const state: CommentReplyPaginationState = {
      identity,
      userScope,
      pages: new Map(),
      currentPage: Number(renderer.currentPage) || 1,
      allRepliesExpanded: false,
    }
    commentReplyPaginationStates.set(renderer, state)
    return state
  }

  function mergeCommentReplyPaginationPageFolds(
    state: CommentReplyPaginationState,
    hasUser: boolean,
    excludePage?: number,
  ): any | null {
    if (!hasUser || !state.pageFolds?.size) return null
    let mergedFold: any = null
    for (const [pageNumber, pageFold] of [...state.pageFolds.entries()].sort(([a], [b]) => a - b)) {
      if (excludePage !== undefined && pageNumber === excludePage) continue
      mergedFold = resolveMergedCommentReplyFold(mergedFold, pageFold, {
        hasUser,
        pageJump: false,
      })
    }
    return mergedFold
  }

  function getCommentReplyRequestQueue(renderer: any): CommentReplyRequestQueue {
    let queue = commentReplyRequestQueues.get(renderer)
    if (!queue) {
      queue = { epoch: 0, tail: null, pendingCount: 0 }
      commentReplyRequestQueues.set(renderer, queue)
    }
    return queue
  }

  function hasActiveCommentReplyRequest(renderer: any): boolean {
    return (commentReplyRequestQueues.get(renderer)?.pendingCount ?? 0) > 0
  }

  /**
   * 对同一 renderer 的原生列表请求做按实例串行化：
   * - 无前序在途请求时同步启动，零额外微任务开销，保持原站行为；
   * - 有前序在途请求时严格排队等待其完成并清理后再执行，消除同微任务交错与共享 list/fold 覆写；
   * - 任何同步抛出或异步拒绝均不会阻塞队列后续请求，且不阻塞其他 renderer 实例。
   */
  function enqueueSerializedCommentReplyRequest<T>(
    queue: CommentReplyRequestQueue,
    run: () => T | Promise<T>,
  ): T | Promise<T> {
    const prevTail = queue.tail
    queue.pendingCount += 1
    let released = false
    const release = () => {
      if (released) return
      released = true
      queue.pendingCount = Math.max(0, queue.pendingCount - 1)
      if (queue.pendingCount === 0) queue.tail = null
    }
    const invoke = (): T | Promise<T> => {
      let result: T | Promise<T>
      try {
        result = run()
      } catch (error) {
        release()
        throw error
      }
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        return Promise.resolve(result).then(
          (value) => {
            release()
            return value
          },
          (error) => {
            release()
            throw error
          },
        )
      }
      release()
      return result
    }

    if (!prevTail) {
      const result = invoke()
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        const tail = Promise.resolve(result).then(
          () => undefined,
          () => undefined,
        )
        queue.tail = tail
        void tail.finally(() => {
          if (queue.tail === tail && queue.pendingCount === 0) queue.tail = null
        })
      }
      return result
    }

    const queued = prevTail.then(() => invoke())
    const tail = queued.then(
      () => undefined,
      () => undefined,
    )
    queue.tail = tail
    void tail.finally(() => {
      if (queue.tail === tail && queue.pendingCount === 0) queue.tail = null
    })
    return queued
  }

  function hasCommentReplyListChanged(
    currentList: unknown,
    listBeforeCall: unknown,
    listBeforeSnapshot: unknown[] | null,
  ): boolean {
    if (currentList !== listBeforeCall) return true
    if (!Array.isArray(currentList) || listBeforeSnapshot === null) return false
    if (currentList.length !== listBeforeSnapshot.length) return true
    return currentList.some(
      (reply: any, idx: number) => (getReplyRpid(reply) ?? reply) !== listBeforeSnapshot[idx],
    )
  }

  function restoreCommentReplyViewMoreRetryIfNeeded(renderer: any) {
    if (
      renderer.showPagination !== true &&
      renderer.showViewMore === false &&
      (renderer.count === undefined ||
        (Array.isArray(renderer.list) && Number(renderer.count) > renderer.list.length))
    ) {
      renderer.showViewMore = true
    }
  }

  function restoreConfirmedCommentReplySnapshot(
    renderer: any,
    liveScope: string,
    confirmed: CommentReplyConfirmedSnapshot,
  ) {
    renderer.currentPage = confirmed.page
    renderer.list = confirmed.list
    if ('fold' in renderer) {
      const restoredFold = renderer.user
        ? confirmed.fold &&
          typeof confirmed.fold === 'object' &&
          commentReplySettledInFlightFolds.has(confirmed.fold)
          ? sanitizeCommentReplyFoldForCache(confirmed.fold)
          : confirmed.fold
        : null
      renderer.fold = restoredFold
    }
    const liveState = commentReplyPaginationStates.get(renderer)
    if (liveState && `${liveState.identity}|${liveState.userScope}` === liveScope) {
      liveState.mergedList = confirmed.list
      if ('fold' in renderer) liveState.mergedFold = renderer.fold
    }
    renderer.requestUpdate?.()
  }

  /** 当前身份的正常请求失败（原站吞错未改写 list）时恢复：有快照回滚快照，无快照保留原生预览并恢复重试入口。 */
  function restoreAfterFailedCommentReplyRequest(renderer: any) {
    const liveScope = getCommentReplyDataScope(renderer)
    const confirmed = commentReplyConfirmedSnapshots.get(renderer)
    if (confirmed && confirmed.scope === liveScope) {
      restoreConfirmedCommentReplySnapshot(renderer, liveScope, confirmed)
      return
    }
    // 首次展开失败：保留请求前可信的原生预览，不清空 renderer.list，并恢复「点击查看」重试入口，
    // 同时标记未确认以禁止将预览列表登记为完整单页缓存。
    commentReplyRendererDataScopes.set(renderer, '__unconfirmed__')
    const liveState = commentReplyPaginationStates.get(renderer)
    if (liveState && `${liveState.identity}|${liveState.userScope}` === liveScope) {
      liveState.mergedList = undefined
      liveState.mergedFold = undefined
    }
    restoreCommentReplyViewMoreRetryIfNeeded(renderer)
    renderer.requestUpdate?.()
  }

  /** 已失效请求（收起、跨身份或已被新请求取代）完成后，撤销其对共享 list/fold 的改写。 */
  function restoreAfterStaleCommentReplyRequest(renderer: any, queue: CommentReplyRequestQueue) {
    const liveScope = getCommentReplyDataScope(renderer)
    if (queue.revertedSnapshot && queue.revertedSnapshot.scope === liveScope) {
      renderer.list = queue.revertedSnapshot.list.slice()
      if ('fold' in renderer) renderer.fold = null
      renderer.requestUpdate?.()
      return
    }
    const confirmed = commentReplyConfirmedSnapshots.get(renderer)
    if (confirmed && confirmed.scope === liveScope) {
      restoreConfirmedCommentReplySnapshot(renderer, liveScope, confirmed)
      return
    }
    // 跨身份过期请求且新身份尚无确认快照：清空旧请求写入的 list 与 fold 并标为未确认，阻止污染新缓存。
    renderer.list = []
    if ('fold' in renderer) renderer.fold = null
    commentReplyRendererDataScopes.set(renderer, '__unconfirmed__')
    const liveState = commentReplyPaginationStates.get(renderer)
    if (liveState && `${liveState.identity}|${liveState.userScope}` === liveScope) {
      liveState.mergedList = undefined
      liveState.mergedFold = undefined
    }
    renderer.requestUpdate?.()
  }

  function onCommentReplyFoldWrite(renderer: any, _previousFold: any, nextFold: any) {
    const state = commentReplyPaginationStates.get(renderer)
    const pending = state?.pending
    if (!pending) {
      // 无在途分页请求时，仅同步已加载态（`nextFold.loaded`）的用户交互/折叠成功结果，
      // 避免失效的迟到 getList 写入同 paginationStr 的未加载初始对象覆盖 state.mergedFold。
      if (nextFold && !nextFold.loading && nextFold.loaded) {
        if (state) {
          if (
            state.mergedFold &&
            nextFold.paginationStr &&
            state.mergedFold.paginationStr === nextFold.paginationStr
          ) {
            state.mergedFold = nextFold
          }
          state.pageFolds?.forEach((pageFold, pageNumber) => {
            if (
              pageFold &&
              nextFold.paginationStr &&
              pageFold.paginationStr === nextFold.paginationStr
            ) {
              state.pageFolds?.set(pageNumber, nextFold)
            }
          })
        }
        const confirmed = commentReplyConfirmedSnapshots.get(renderer)
        if (
          confirmed &&
          confirmed.scope === getCommentReplyDataScope(renderer) &&
          confirmed.fold &&
          nextFold.paginationStr &&
          confirmed.fold.paginationStr === nextFold.paginationStr
        ) {
          confirmed.fold = nextFold
        }
      }
      return
    }
    pending.beforeFold = resolvePendingCommentReplyFoldTransition(pending.beforeFold, nextFold, {
      beforeFoldStillActive: Boolean(
        pending.beforeFold &&
        typeof pending.beforeFold === 'object' &&
        commentReplyActiveInFlightFolds.has(pending.beforeFold),
      ),
    })
  }

  function ensureCommentReplyFoldObserver(renderer: any) {
    if (!renderer || typeof renderer !== 'object' || commentReplyFoldHooked.has(renderer)) return
    const ownDescriptor = Object.getOwnPropertyDescriptor(renderer, 'fold')
    if (!ownDescriptor || !ownDescriptor.configurable) return
    if ('value' in ownDescriptor) {
      let currentValue = ownDescriptor.value
      Object.defineProperty(renderer, 'fold', {
        configurable: true,
        enumerable: ownDescriptor.enumerable ?? true,
        get() {
          return currentValue
        },
        set(value: any) {
          const previousFold = currentValue
          currentValue = value
          onCommentReplyFoldWrite(renderer, previousFold, value)
        },
      })
      commentReplyFoldHooked.add(renderer)
    } else if (typeof ownDescriptor.set === 'function') {
      Object.defineProperty(renderer, 'fold', {
        configurable: true,
        enumerable: ownDescriptor.enumerable ?? true,
        get() {
          return ownDescriptor.get ? Reflect.apply(ownDescriptor.get, renderer, []) : undefined
        },
        set(value: any) {
          const previousFold = ownDescriptor.get
            ? Reflect.apply(ownDescriptor.get, renderer, [])
            : undefined
          Reflect.apply(ownDescriptor.set!, renderer, [value])
          onCommentReplyFoldWrite(renderer, previousFold, value)
        },
      })
      commentReplyFoldHooked.add(renderer)
    }
  }

  function mergeCommentReplyPaginationPages(state: CommentReplyPaginationState): any[] {
    return mergeCommentReplyLists(
      ...[...state.pages.entries()].sort(([a], [b]) => a - b).map(([, page]) => page),
    )
  }

  function mergeCommentReplyLists(...lists: any[][]): any[] {
    const merged: any[] = []
    const seen = new Set<string>()
    lists.forEach((list) => {
      list.forEach((reply) => {
        const rpid = getReplyRpid(reply)
        if (rpid) {
          if (seen.has(rpid)) return
          seen.add(rpid)
        }
        merged.push(reply)
      })
    })
    return merged
  }

  /** 保留第一次出现的位置，但用最后一次出现的数据覆盖同一条回复。 */
  function mergeCommentReplyListsPreferringLatest(...lists: any[][]): any[] {
    const merged: any[] = []
    const indexByRpid = new Map<string, number>()
    const indexByReply = new Map<any, number>()
    lists.forEach((list) => {
      list.forEach((reply) => {
        const rpid = getReplyRpid(reply)
        const existingIndex = rpid ? indexByRpid.get(rpid) : indexByReply.get(reply)
        if (existingIndex !== undefined) {
          merged[existingIndex] = reply
          return
        }
        const index = merged.length
        merged.push(reply)
        if (rpid) indexByRpid.set(rpid, index)
        else indexByReply.set(reply, index)
      })
    })
    return merged
  }

  function getCommentReplyInteractionState(component: any): CommentReplyInteractionState | null {
    const reply = getCommentReplyData(component)
    const actionRenderer =
      component?.localName === 'bili-comment-action-buttons-renderer'
        ? component
        : component?.shadowRoot?.querySelector('bili-comment-action-buttons-renderer')
    if (!actionRenderer) {
      if (!reply) return null
      const interaction: CommentReplyInteractionState = {}
      const action = Number(reply.action)
      const like = Number(reply.like)
      if (Number.isFinite(action)) interaction.action = action
      if (Number.isFinite(like)) interaction.like = like
      return interaction.action !== undefined || interaction.like !== undefined ? interaction : null
    }

    const interaction: CommentReplyInteractionState = {}
    if (typeof actionRenderer.isLike === 'boolean' && typeof actionRenderer.isDislike === 'boolean')
      interaction.action = actionRenderer.isLike ? 1 : actionRenderer.isDislike ? 2 : 0

    const likeCount = Number(actionRenderer.likeCount)
    if (Number.isFinite(likeCount)) interaction.like = likeCount

    return interaction.action !== undefined || interaction.like !== undefined ? interaction : null
  }

  function applyCommentReplyInteraction(
    reply: any,
    rpid: string,
    interaction: CommentReplyInteractionState,
  ): any {
    if (getReplyRpid(reply) !== rpid) return reply
    const actionMatches =
      interaction.action === undefined || Number(reply?.action) === interaction.action
    const likeMatches = interaction.like === undefined || Number(reply?.like) === interaction.like
    if (actionMatches && likeMatches) return reply
    return {
      ...reply,
      ...(interaction.action === undefined ? {} : { action: interaction.action }),
      ...(interaction.like === undefined ? {} : { like: interaction.like }),
    }
  }

  function applyCommentReplyInteractionToList(
    list: any[] | undefined,
    rpid: string,
    interaction: CommentReplyInteractionState,
  ): any[] | undefined {
    if (!Array.isArray(list)) return list
    let changed = false
    const nextList = list.map((reply) => {
      const nextReply = applyCommentReplyInteraction(reply, rpid, interaction)
      changed ||= nextReply !== reply
      return nextReply
    })
    return changed ? nextList : list
  }

  function syncRenderedCommentReplyInteraction(actionRenderer: any) {
    const reply = getCommentReplyData(actionRenderer)
    const rpid = getReplyRpid(reply)
    const interaction = getCommentReplyInteractionState(actionRenderer)
    const repliesRenderer = findCommentRepliesRendererHost(actionRenderer) as any
    if (!rpid || !interaction || !repliesRenderer) return

    const previousList = repliesRenderer.list
    const nextList = applyCommentReplyInteractionToList(previousList, rpid, interaction)
    const currentScope = getCommentReplyDataScope(repliesRenderer)
    const queue = commentReplyRequestQueues.get(repliesRenderer)
    if (nextList !== previousList) {
      repliesRenderer.list = nextList
      if (queue?.activeListBaseline && queue.activeListBaseline.scope === currentScope) {
        // 仅当原站尚未改写 list（仍为上次基准）时推进基准，避免将扩展自身点赞回写误判为原站成功。
        if (queue.activeListBaseline.list === previousList) queue.activeListBaseline.list = nextList
        ;(queue.activeListBaseline.interactions ??= new Map()).set(rpid, interaction)
      }
    }
    if (queue?.revertedSnapshot && queue.revertedSnapshot.scope === currentScope) {
      queue.revertedSnapshot.list =
        applyCommentReplyInteractionToList(queue.revertedSnapshot.list, rpid, interaction) ??
        queue.revertedSnapshot.list
    }
    const confirmed = commentReplyConfirmedSnapshots.get(repliesRenderer)
    if (confirmed && confirmed.scope === currentScope) {
      confirmed.list =
        confirmed.list === previousList && Array.isArray(nextList)
          ? nextList
          : (applyCommentReplyInteractionToList(confirmed.list, rpid, interaction) ??
            confirmed.list)
    }

    getCommentReplyPageCache(repliesRenderer)?.updateReplies(
      (page) => applyCommentReplyInteractionToList(page, rpid, interaction) ?? page,
    )
    const state = commentReplyPaginationStates.get(repliesRenderer)
    if (!state) return
    const interactionByRpid = state.interactionByRpid ?? new Map()
    interactionByRpid.set(rpid, interaction)
    state.interactionByRpid = interactionByRpid
    state.mergedList =
      state.mergedList === previousList
        ? nextList
        : applyCommentReplyInteractionToList(state.mergedList, rpid, interaction)
    state.collapsedList = applyCommentReplyInteractionToList(state.collapsedList, rpid, interaction)
    if (state.pending) {
      state.pending.beforeList =
        applyCommentReplyInteractionToList(state.pending.beforeList, rpid, interaction) ??
        state.pending.beforeList
    }
    state.pages.forEach((page, pageNumber) => {
      const nextPage = applyCommentReplyInteractionToList(page, rpid, interaction)
      if (nextPage && nextPage !== page) state.pages.set(pageNumber, nextPage)
    })
  }

  function getRenderedCommentReplyData(renderer: any): any[] {
    const root = renderer?.shadowRoot as ShadowRoot | null | undefined
    const container = root?.querySelector<HTMLElement>('#expander-contents')
    if (!container) return []
    return Array.from(container.children)
      .filter(isCommentReplyRenderer)
      .map((component) => {
        const reply = getCommentReplyData(component)
        const rpid = getReplyRpid(reply)
        const interaction = getCommentReplyInteractionState(component)
        return reply && rpid && interaction
          ? applyCommentReplyInteraction(reply, rpid, interaction)
          : reply
      })
      .filter((reply): reply is object => Boolean(reply))
  }

  function captureCommentReplyInteractionState(state: CommentReplyPaginationState, replies: any[]) {
    const interactionByRpid = state.interactionByRpid ?? new Map()
    replies.forEach((reply) => {
      const rpid = getReplyRpid(reply)
      if (!rpid) return
      const interaction: CommentReplyInteractionState = {}
      if (Number.isFinite(Number(reply?.action))) interaction.action = Number(reply.action)
      if (Number.isFinite(Number(reply?.like))) interaction.like = Number(reply.like)
      if (interaction.action !== undefined || interaction.like !== undefined)
        interactionByRpid.set(rpid, interaction)
    })
    state.interactionByRpid = interactionByRpid
  }

  function restoreCommentReplyInteractionState(
    state: CommentReplyPaginationState,
    replies: any[],
  ): any[] {
    const interactionByRpid = state.interactionByRpid
    if (!interactionByRpid?.size) return replies
    return replies.map((reply) => {
      const rpid = getReplyRpid(reply)
      const interaction = rpid ? interactionByRpid.get(rpid) : undefined
      if (!interaction) return reply
      const actionMatches =
        interaction.action === undefined || Number(reply?.action) === interaction.action
      const likeMatches = interaction.like === undefined || Number(reply?.like) === interaction.like
      if (actionMatches && likeMatches) return reply
      return {
        ...reply,
        ...(interaction.action === undefined ? {} : { action: interaction.action }),
        ...(interaction.like === undefined ? {} : { like: interaction.like }),
      }
    })
  }

  function getNewCommentReplyPage(beforeList: any[], loadedList: any[]): any[] {
    const existingRpids = new Set(
      beforeList.map(getReplyRpid).filter((rpid): rpid is string => Boolean(rpid)),
    )
    const existingReplies = new Set(beforeList)
    const newRpids = new Set<string>()
    return loadedList.filter((reply) => {
      const rpid = getReplyRpid(reply)
      if (rpid) {
        if (existingRpids.has(rpid) || newRpids.has(rpid)) return false
        newRpids.add(rpid)
        return true
      }
      return !existingReplies.has(reply)
    })
  }

  function getCommentReplyTotalPage(renderer: any): number {
    const totalPage = Number(renderer?.totalPage)
    if (Number.isSafeInteger(totalPage) && totalPage > 0) return totalPage
    const count = Number(renderer?.count)
    const pageSize = Number(renderer?.pageSize)
    const estimatedPages = Math.ceil(count / pageSize)
    return pageSize > 0 && Number.isSafeInteger(estimatedPages) && estimatedPages > 0
      ? estimatedPages
      : 1
  }

  function isCommentReplyPaginationComplete(renderer: any): boolean {
    const totalPage = getCommentReplyTotalPage(renderer)
    const pages = commentReplyPaginationStates.get(renderer)?.pages
    return Boolean(
      pages &&
      pages.size === totalPage &&
      [...pages.keys()].every((page) => page >= 1 && page <= totalPage),
    )
  }

  function getCommentReplyBatchLabel(renderer: any): string {
    const totalPage = getCommentReplyTotalPage(renderer)
    const pages = commentReplyPaginationStates.get(renderer)?.pages
    const loadedPages = pages
      ? [...pages.keys()].filter((page) => page >= 1 && page <= totalPage).length
      : 0
    return totalPage - loadedPages > COMMENT_REPLY_BATCH_PAGE_LIMIT
      ? pageT('inject.load_reply_pages', { count: COMMENT_REPLY_BATCH_PAGE_LIMIT })
      : pageT('inject.expand_all_replies')
  }

  /** 等待一次 B 站回复请求结算；兼容旧版本组件未返回 Promise 的情况。 */
  async function waitForCommentReplyPaginationRequest(
    renderer: any,
    state: CommentReplyPaginationState,
  ): Promise<void> {
    const loading = state.loading
    if (loading) {
      await loading
      return
    }

    // getList 在少数 B 站版本中不是 async 方法，但会先打开 spinner，
    // 所以短暂轮询状态，避免「展开全部」在请求刚发出时提前结束。
    for (let attempt = 0; attempt < 120; attempt += 1) {
      if (state.loading) {
        await state.loading
        return
      }
      // 某些旧版组件没有公开 showSpinner 属性；只有明确回到 false
      // 时才认为请求已结束，避免在 Promise 尚未挂上 state 时提前退出。
      if (renderer?.showSpinner === false) return
      await new Promise<void>((resolve) => window.setTimeout(resolve, 50))
    }
  }

  /**
   * 每次顺序加载最多 5 个未加载的回复页，后续点击继续补齐。
   *
   * 必须逐页等待：B 站回复接口按页返回，且组件自身只允许一个在途
   * 请求。复用已 patch 的 getList 可以继续使用去重、树关系缓存和布局
   * 占位逻辑，不会额外发起绕过 B 站组件的请求。
   */
  function expandAllCommentReplies(renderer: any): Promise<void> {
    const state = getCommentReplyPaginationState(renderer)
    if (state.expandAllLoading) return state.expandAllLoading

    getCommentReplyPageCache(renderer)?.stop()
    state.allRepliesExpanded = false
    state.frozenTreeIndentStep = undefined
    state.expandAllLayoutKey = undefined
    renderer.setAttribute?.(COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE, '')
    renderer.setAttribute?.('aria-busy', 'true')

    const operation = (async () => {
      if (!isCommentReplyLoadMoreEnabled() || !renderer?.user) return

      let loadedPages = 0
      const pagesBeforeExpand = new Set(state.pages.keys())
      // 首次展开请求的页也计入本次额度，避免第一次实际加载 6 页。
      // 允许在原生「点击查看」尚未打开分页时直接使用本按钮。
      if (renderer.showPagination !== true) {
        const handleViewMore = renderer.handleViewMore
        if (typeof handleViewMore !== 'function') return
        handleViewMore.call(renderer, { stopPropagation() {} })
        await waitForCommentReplyPaginationRequest(renderer, state)
        loadedPages = [...state.pages.keys()].filter((page) => !pagesBeforeExpand.has(page)).length
      }

      while (
        isCommentReplyLoadMoreEnabled() &&
        renderer.showPagination === true &&
        commentReplyPaginationStates.get(renderer) === state &&
        !isCommentReplyPaginationComplete(renderer) &&
        loadedPages < COMMENT_REPLY_BATCH_PAGE_LIMIT
      ) {
        const handleChangePage = renderer.handleChangePage
        if (typeof handleChangePage !== 'function') break

        // 直接跳页后前面的页可能尚未加载，从最早缺失页补齐。
        let nextPage = 1
        while (state.pages.has(nextPage) && nextPage <= getCommentReplyTotalPage(renderer))
          nextPage += 1
        handleChangePage.call(renderer, {
          idx: nextPage - 1,
          clickable: true,
        })
        await waitForCommentReplyPaginationRequest(renderer, state)
        loadedPages += 1

        // 防止某个版本的原生组件在请求失败后不推进页码而陷入循环。
        if (!state.pages.has(nextPage) && !state.loading) break
      }

      state.allRepliesExpanded = Boolean(
        renderer.showPagination === true && isCommentReplyPaginationComplete(renderer),
      )
      // 每批完成后合并已加载页；跳页后也能重新显示之前加载的回复。
      if (
        renderer.showPagination === true &&
        commentReplyPaginationStates.get(renderer) === state &&
        state.pages.size > 0
      ) {
        state.mergedList = restoreCommentReplyInteractionState(
          state,
          mergeCommentReplyPaginationPages(state),
        )
        renderer.list = state.mergedList
        const currentScope = getCommentReplyDataScope(renderer)
        if (`${state.identity}|${state.userScope}` === currentScope) {
          commentReplyConfirmedSnapshots.set(renderer, {
            scope: currentScope,
            page: Number(renderer.currentPage) || state.currentPage,
            list: state.mergedList,
            fold: 'fold' in renderer ? (renderer.user ? renderer.fold : null) : null,
          })
        }
        scheduleCommentReplyPaginationTreeUpdate(renderer)
      }
    })()

    state.expandAllLoading = operation
    operation
      .finally(() => {
        if (commentReplyPaginationStates.get(renderer) !== state) return
        state.expandAllLoading = undefined
        state.frozenTreeIndentStep = undefined
        state.expandAllLayoutKey = undefined
        renderer.removeAttribute?.(COMMENT_REPLY_EXPAND_ALL_LOADING_ATTRIBUTE)
        renderer.removeAttribute?.('aria-busy')
        renderer.requestUpdate?.()
        requestAnimationFrame(() => {
          if (renderer.isConnected && getCommentReplyTreeMode() !== null) {
            updateCommentReplyPaginationHead(renderer)
            updateCommentReplyTree(renderer)
          }
        })
      })
      .catch(() => {
        // 调用方会在控制台记录错误；finally 中的状态清理仍需执行。
      })
    return operation
  }

  function updateCommentReplyExpandAllControl(renderer: any) {
    const root = renderer?.shadowRoot as ShadowRoot | null | undefined
    if (!root) return

    const existing = root.querySelector<HTMLButtonElement>(`#${COMMENT_REPLY_EXPAND_ALL_ID}`)
    const state = commentReplyPaginationStates.get(renderer)
    // 分页状态下按钮由 paginationItems 提供；如果再把 DOM 快捷按钮
    // 插入 pagination-foot，就会出现两个「展开全部回复」。
    if (renderer.showPagination === true) {
      existing?.remove()
      return
    }
    const canShow = Boolean(
      isCommentReplyLoadMoreEnabled() &&
      renderer.user &&
      state?.allRepliesExpanded !== true &&
      (renderer.showViewMore === true
        ? Number(renderer.count) > Number(renderer.pageSize || 0)
        : false),
    )

    if (!canShow) {
      existing?.remove()
      return
    }

    const target = root.querySelector<HTMLElement>('#view-more')
    if (!target) return

    const button = existing ?? document.createElement('button')
    button.id = COMMENT_REPLY_EXPAND_ALL_ID
    button.type = 'button'
    button.className = 'bewly-comment-expand-all-replies'
    button.textContent = state?.expandAllLoading
      ? pageT('inject.loading')
      : getCommentReplyBatchLabel(renderer)
    button.disabled = Boolean(state?.expandAllLoading)
    button.setAttribute('aria-label', button.textContent)
    button.title = button.textContent
    button.onclick = (event) => {
      event.preventDefault()
      event.stopPropagation()
      void expandAllCommentReplies(renderer).catch((error) => {
        console.warn('[BewlyCat] Failed to expand all comment replies.', error)
      })
    }
    if (button.parentElement !== target) target.appendChild(button)
  }

  interface CommentReplyLayoutReservation {
    appliedMinHeight: string
    anchorHost: HTMLElement
    container: HTMLElement
    previousMinHeight: string
    previousOverflowAnchor: string
  }

  interface CommentReplyScrollSnapshot {
    controller: AbortController
    windowX: number
    windowY: number
    anchor: HTMLElement | null
    anchorTop: number
    elements: Array<{ element: HTMLElement; left: number; top: number }>
  }

  const activeCommentReplyScrollRestores = new WeakMap<HTMLElement, AbortController>()

  /** B 站替换回复节点时可能触发 scroll anchoring，切页后恢复原视口位置。 */
  function captureCommentReplyScrollSnapshot(renderer: any): CommentReplyScrollSnapshot {
    const elements: CommentReplyScrollSnapshot['elements'] = []
    const anchor =
      (renderer?.shadowRoot?.querySelector?.(
        `#${COMMENT_REPLY_PAGE_HEAD_ID}, #pagination-head:not(:has(+ #${COMMENT_REPLY_PAGE_HEAD_ID}))`,
      ) as HTMLElement | null) ?? null
    const anchorTop = anchor?.getBoundingClientRect().top ?? 0
    const controller = new AbortController()
    if (anchor) {
      activeCommentReplyScrollRestores.get(anchor)?.abort()
      activeCommentReplyScrollRestores.set(anchor, controller)
    }
    // 从请求前捕获位置时就监听用户操作，等待响应期间的滚动也应取消恢复。
    for (const name of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      window.addEventListener(name, () => controller.abort(), {
        signal: controller.signal,
        passive: true,
        capture: true,
      })
    }
    let node: Node | null = renderer ?? null
    const visited = new Set<Node>()
    while (node && !visited.has(node)) {
      visited.add(node)
      if (node instanceof HTMLElement) {
        const style = getComputedStyle(node)
        const canScroll = /auto|scroll|overlay/.test(
          `${style.overflow} ${style.overflowY} ${style.overflowX}`,
        )
        if (
          canScroll &&
          (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth)
        ) {
          elements.push({ element: node, left: node.scrollLeft, top: node.scrollTop })
        }
      }
      if (node.parentNode) {
        node = node.parentNode
      } else if (node instanceof ShadowRoot) {
        node = node.host
      } else {
        const root = node.getRootNode()
        node = root instanceof ShadowRoot ? root.host : null
      }
    }
    // 回复容器在 renderer 的 shadow root 内部，向上遍历祖先不会包含它。
    // 必须放在最后：elements[0] 仍需是最外层滚动容器，否则恢复时的锚点校正
    // 会不断把内层容器往下推。
    const replyContainer = renderer?.shadowRoot?.querySelector?.(
      '#expander-contents',
    ) as HTMLElement | null
    if (replyContainer && replyContainer.scrollHeight > replyContainer.clientHeight)
      elements.push({
        element: replyContainer,
        left: replyContainer.scrollLeft,
        top: replyContainer.scrollTop,
      })
    return {
      controller,
      anchor,
      anchorTop,
      elements,
      windowX: window.scrollX,
      windowY: window.scrollY,
    }
  }

  function restoreCommentReplyScrollSnapshot(snapshot: CommentReplyScrollSnapshot | undefined) {
    if (!snapshot || snapshot.controller.signal.aborted) return
    const { controller } = snapshot
    const restore = () => {
      if (controller.signal.aborted) return
      // B 站页面可能全局开启 smooth scrolling；切页定位必须使用即时滚动，
      // 否则恢复动作尚未完成时下一帧又会被平滑动画推走。
      try {
        window.scrollTo({ left: snapshot.windowX, top: snapshot.windowY, behavior: 'instant' })
      } catch {
        window.scrollTo(snapshot.windowX, snapshot.windowY)
      }
      snapshot.elements.forEach(({ element, left, top }) => {
        if (element.isConnected) {
          element.scrollLeft = left
          element.scrollTop = top
        }
      })
      if (snapshot.anchor?.isConnected) {
        const offset = snapshot.anchor.getBoundingClientRect().top - snapshot.anchorTop
        if (Math.abs(offset) > 0.5) {
          const container = snapshot.elements[0]?.element
          if (container?.isConnected) {
            container.scrollTop += offset
          } else {
            try {
              window.scrollBy({ top: offset, left: 0, behavior: 'instant' })
            } catch {
              window.scrollBy(0, offset)
            }
          }
        }
      }
    }
    restore()
    // Lit 更新、树状布局和图片尺寸结算可能跨越多个 frame；持续约 1 秒
    // 校正锚点，覆盖异步内容到达造成的二次位移。
    let remainingFrames = 60
    const settle = () => {
      if (controller.signal.aborted) return
      restore()
      remainingFrames -= 1
      if (remainingFrames > 0) requestAnimationFrame(settle)
      else controller.abort()
    }
    requestAnimationFrame(settle)
  }

  const activeCommentReplyLayoutReservations = new WeakMap<
    HTMLElement,
    CommentReplyLayoutReservation
  >()

  function reserveCommentReplyLayoutHeight(
    renderer: any,
  ): CommentReplyLayoutReservation | undefined {
    const root = renderer?.shadowRoot as ShadowRoot | null | undefined
    const container = root?.querySelector<HTMLElement>('#expander-contents')
    if (!container) return undefined

    const height = Math.ceil(container.getBoundingClientRect().height)
    if (height <= 0) return undefined

    const existingReservation = activeCommentReplyLayoutReservations.get(container)
    const anchorHost = renderer instanceof HTMLElement ? renderer : container
    const reservation = {
      appliedMinHeight: `${height}px`,
      anchorHost,
      container,
      previousMinHeight: existingReservation?.previousMinHeight ?? container.style.minHeight,
      previousOverflowAnchor:
        existingReservation?.previousOverflowAnchor ??
        anchorHost.style.getPropertyValue('overflow-anchor'),
    }
    container.style.minHeight = reservation.appliedMinHeight
    anchorHost.style.setProperty('overflow-anchor', 'none')
    activeCommentReplyLayoutReservations.set(container, reservation)
    return reservation
  }

  function releaseCommentReplyLayoutReservation(
    reservation: CommentReplyLayoutReservation | undefined,
  ) {
    if (!reservation) return
    const { anchorHost, appliedMinHeight, container, previousMinHeight, previousOverflowAnchor } =
      reservation
    if (activeCommentReplyLayoutReservations.get(container) !== reservation) return
    activeCommentReplyLayoutReservations.delete(container)
    if (container.style.minHeight === appliedMinHeight)
      container.style.minHeight = previousMinHeight
    if (anchorHost.style.getPropertyValue('overflow-anchor') === 'none') {
      if (previousOverflowAnchor)
        anchorHost.style.setProperty('overflow-anchor', previousOverflowAnchor)
      else anchorHost.style.removeProperty('overflow-anchor')
    }
  }

  function scheduleCommentReplyPaginationTreeUpdate(
    renderer: any,
    layoutReservation?: CommentReplyLayoutReservation,
  ) {
    const treeEpoch = commentReplyTreeEpochs.get(renderer) ?? 0
    try {
      renderer.requestUpdate?.()
    } catch (error) {
      releaseCommentReplyLayoutReservation(layoutReservation)
      throw error
    }
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        try {
          // 先释放加载期占位高度，再重算树状线条与吸底栏状态，避免沿用旧高度误判溢出。
          releaseCommentReplyLayoutReservation(layoutReservation)
          if (
            renderer.isConnected &&
            getCommentReplyTreeMode() !== null &&
            (commentReplyTreeEpochs.get(renderer) ?? 0) === treeEpoch
          ) {
            updateCommentReplyTree(renderer)
          }
        } finally {
          releaseCommentReplyLayoutReservation(layoutReservation)
        }
      }),
    )
  }

  function patchCommentReplyPaginationPrototype(classConstructor: any) {
    const prototype = classConstructor?.prototype as object | undefined
    if (!prototype || (prototype as any)[COMMENT_REPLY_PAGINATION_PATCHED]) return
    const getListDescriptor = findCommentPropertyDescriptor(prototype, 'getList')
    const originalGetList = getListDescriptor?.value
    if (typeof originalGetList === 'function') {
      Object.defineProperty(prototype, 'getList', {
        configurable: true,
        writable: true,
        value(this: any, ...args: any[]) {
          getCommentReplyPageCache(this)?.stop()
          const queue = getCommentReplyRequestQueue(this)
          const requestScope = getCommentReplyDataScope(this)
          const targetPage = Number(this.currentPage) || 1
          if (!isCommentReplyLoadMoreEnabled()) {
            const ownerScopeAtCall = commentReplyRendererDataScopes.get(this)
            const isScopeStaleAtCall = Boolean(
              ownerScopeAtCall && ownerScopeAtCall !== requestScope,
            )
            clearCommentReplyPaginationState(this, !isScopeStaleAtCall)
            const requestEpoch = (queue.epoch += 1)
            queue.revertedSnapshot = undefined
            return enqueueSerializedCommentReplyRequest(queue, () => {
              if (queue.epoch !== requestEpoch || getCommentReplyDataScope(this) !== requestScope) {
                return undefined
              }
              this.currentPage = targetPage
              const ownerScope = commentReplyRendererDataScopes.get(this)
              if (ownerScope && ownerScope !== requestScope && 'fold' in this) this.fold = null
              const listBaseline: CommentReplyActiveListBaseline = {
                scope: requestScope,
                list: this.list,
              }
              const listBeforeSnapshot = Array.isArray(listBaseline.list)
                ? listBaseline.list.map((reply: any) => getReplyRpid(reply) ?? reply)
                : null
              queue.activeListBaseline = listBaseline
              const clearActiveListBaseline = () => {
                if (queue.activeListBaseline === listBaseline) queue.activeListBaseline = undefined
              }
              const finalizePaginationModeGetList = () => {
                clearActiveListBaseline()
                const isLatest =
                  queue.epoch === requestEpoch && getCommentReplyDataScope(this) === requestScope
                if (!isLatest) {
                  restoreAfterStaleCommentReplyRequest(this, queue)
                  return
                }
                if (!hasCommentReplyListChanged(this.list, listBaseline.list, listBeforeSnapshot)) {
                  restoreAfterFailedCommentReplyRequest(this)
                  return
                }
                if (listBaseline.interactions?.size && Array.isArray(this.list)) {
                  let updatedList = this.list
                  listBaseline.interactions.forEach((interaction, rpid) => {
                    updatedList =
                      applyCommentReplyInteractionToList(updatedList, rpid, interaction) ??
                      updatedList
                  })
                  this.list = updatedList
                }
                this.currentPage = targetPage
                commentReplyRendererDataScopes.set(this, requestScope)
                commentReplyConfirmedSnapshots.set(this, {
                  scope: requestScope,
                  page: targetPage,
                  list: this.list,
                  fold: 'fold' in this ? (this.user ? this.fold : null) : null,
                })
              }
              let res: any
              try {
                res = Reflect.apply(originalGetList, this, args)
              } catch (error) {
                clearActiveListBaseline()
                throw error
              }
              if (res && typeof (res as PromiseLike<unknown>).then === 'function') {
                return Promise.resolve(res).then(
                  (val) => {
                    finalizePaginationModeGetList()
                    return val
                  },
                  (error) => {
                    clearActiveListBaseline()
                    throw error
                  },
                )
              }
              finalizePaginationModeGetList()
              return res
            })
          }
          const state = getCommentReplyPaginationState(this)
          if (state.loading) return state.loading
          const requestEpoch = (queue.epoch += 1)
          queue.revertedSnapshot = undefined
          const pageJump = state.pageJump
          state.pageJump = undefined
          // 重新展开后进入了新的加载会话，不再受上次原生收起限制。
          state.suppressInvalidatedResultRestore = false
          state.collapsedList = undefined
          state.allRepliesExpanded = false
          if (!state.expandAllLoading) {
            state.frozenTreeIndentStep = undefined
            state.expandAllLayoutKey = undefined
          }
          const layoutReservation = reserveCommentReplyLayoutHeight(this)
          const pending = {
            page: targetPage,
            beforeList: [] as any[],
            beforeFold: undefined as any,
            layoutReservation,
          }
          state.pending = pending
          const promise = Promise.resolve(
            enqueueSerializedCommentReplyRequest(queue, () => {
              // 排队期间已被更新请求、原生收起或身份切换作废：直接放弃，不触发原站请求。
              if (
                state.pending !== pending ||
                queue.epoch !== requestEpoch ||
                getCommentReplyDataScope(this) !== requestScope ||
                commentReplyPaginationStates.get(this) !== state
              ) {
                releaseCommentReplyLayoutReservation(layoutReservation)
                if (state.pending === pending) {
                  state.pending = undefined
                  state.loading = undefined
                }
                return undefined
              }
              this.currentPage = targetPage
              const ownerScope = commentReplyRendererDataScopes.get(this)
              const isScopeStale = Boolean(ownerScope && ownerScope !== requestScope)
              const invisibleIds = getCommentReplyInvisibleIds(this)
              if (invisibleIds.size) {
                state.pages.forEach((page, pageNumber) => {
                  state.pages.set(
                    pageNumber,
                    page.filter((reply: any) => !invisibleIds.has(getReplyRpid(reply) ?? '')),
                  )
                })
                if (state.mergedList) {
                  state.mergedList = state.mergedList.filter(
                    (reply: any) => !invisibleIds.has(getReplyRpid(reply) ?? ''),
                  )
                }
              }
              // 原生组件可能替换 list，也可能原地改写。请求前先保存独立的
              // 累计列表快照，后续始终以它为基础追加新页；若身份或账号已切换，
              // 禁止携带旧身份的展示列表与折叠态进入新会话。
              const currentList =
                !isScopeStale && Array.isArray(this.list)
                  ? this.list.filter((reply: any) => !invisibleIds.has(getReplyRpid(reply) ?? ''))
                  : []
              const renderedList = !isScopeStale
                ? getRenderedCommentReplyData(this).filter(
                    (reply: any) => !invisibleIds.has(getReplyRpid(reply) ?? ''),
                  )
                : []
              // 回复组件会先更新本地点赞/发表评论结果，但 renderer.list 与分页
              // 缓存不一定同步。保留原顺序，同时让当前 list 和实际 DOM 数据
              // 覆盖旧缓存，避免下一页返回的旧数据把交互状态回滚。
              captureCommentReplyInteractionState(state, renderedList)
              const beforeList = isScopeStale
                ? []
                : restoreCommentReplyInteractionState(
                    state,
                    mergeCommentReplyListsPreferringLatest(
                      state.mergedList ?? [],
                      currentList,
                      renderedList,
                    ),
                  )
              const previousMergedList = state.mergedList
              state.mergedList = beforeList
              const hasFoldProperty = 'fold' in this
              if (hasFoldProperty) ensureCommentReplyFoldObserver(this)
              if (isScopeStale && hasFoldProperty) this.fold = null
              // 重建收起前保留的累计折叠状态时排除本次正在重新请求的页，
              // 避免同页服务端已取消折叠时把该页旧折叠内容重新拼回来。
              const retainedPageFold =
                !pageJump && !isScopeStale && hasFoldProperty
                  ? mergeCommentReplyPaginationPageFolds(state, Boolean(this.user), targetPage)
                  : null
              const beforeFold = hasFoldProperty
                ? isScopeStale
                  ? null
                  : (this.fold ?? retainedPageFold)
                : undefined
              pending.beforeList = beforeList
              pending.beforeFold = beforeFold
              const restoreFailedPageJump = () => {
                if (!pageJump || state.pending !== pending) return
                this.currentPage = pageJump.previousPage
                this.list = restoreCommentReplyInteractionState(
                  state,
                  previousMergedList ?? pending.beforeList,
                )
                if (hasFoldProperty) {
                  const restoredFold = this.user
                    ? pending.beforeFold &&
                      typeof pending.beforeFold === 'object' &&
                      commentReplySettledInFlightFolds.has(pending.beforeFold)
                      ? sanitizeCommentReplyFoldForCache(pending.beforeFold)
                      : pending.beforeFold
                    : null
                  this.fold = restoredFold
                  state.mergedFold = restoredFold
                }
                state.mergedList = this.list
                state.allRepliesExpanded = pageJump.allRepliesExpanded
                const confirmed = commentReplyConfirmedSnapshots.get(this)
                if (
                  confirmed &&
                  confirmed.scope === requestScope &&
                  confirmed.page === pageJump.previousPage
                ) {
                  confirmed.list = this.list
                }
                this.requestUpdate?.()
              }
              const listBaseline: CommentReplyActiveListBaseline = {
                scope: requestScope,
                list: this.list,
              }
              const listBeforeSnapshot = Array.isArray(listBaseline.list)
                ? listBaseline.list.map((reply: any) => getReplyRpid(reply) ?? reply)
                : null
              queue.activeListBaseline = listBaseline
              const clearActiveListBaseline = () => {
                if (queue.activeListBaseline === listBaseline) queue.activeListBaseline = undefined
              }
              let result: any
              try {
                result = Reflect.apply(originalGetList, this, args)
              } catch (error) {
                clearActiveListBaseline()
                restoreFailedPageJump()
                if (state.pending === pending) {
                  releaseCommentReplyLayoutReservation(layoutReservation)
                  state.pending = undefined
                  state.loading = undefined
                }
                throw error
              }
              return Promise.resolve(result).then(
                (value) => {
                  clearActiveListBaseline()
                  const isLatestRequest =
                    queue.epoch === requestEpoch && getCommentReplyDataScope(this) === requestScope
                  if (state.pending === pending) {
                    if (!isLatestRequest) {
                      releaseCommentReplyLayoutReservation(layoutReservation)
                      state.pending = undefined
                      state.loading = undefined
                      restoreAfterStaleCommentReplyRequest(this, queue)
                      return value
                    }
                    if (
                      !hasCommentReplyListChanged(this.list, listBaseline.list, listBeforeSnapshot)
                    ) {
                      // 原站 getList 在网络或业务错误时会内部吞错并直接 resolve，不修改 list；
                      // 区分跳页失败与普通/首次展开失败：首次展开保留可信预览并恢复重试入口。
                      if (pageJump) {
                        restoreFailedPageJump()
                      } else {
                        restoreAfterFailedCommentReplyRequest(this)
                      }
                      releaseCommentReplyLayoutReservation(layoutReservation)
                      state.pending = undefined
                      state.loading = undefined
                      this.requestUpdate?.()
                      return value
                    }
                    state.pending = undefined
                    state.loading = undefined
                    if (
                      isCommentReplyLoadMoreEnabled() &&
                      state.identity === getCommentReplyPaginationIdentity(this) &&
                      state.userScope === getCommentReplyUserScope(this) &&
                      Array.isArray(this.list)
                    ) {
                      commentReplyRendererDataScopes.set(this, requestScope)
                      const latestInvisibleIds = getCommentReplyInvisibleIds(this)
                      const retainedBeforeList = (pageJump ? [] : pending.beforeList).filter(
                        (reply: any) => !latestInvisibleIds.has(getReplyRpid(reply) ?? ''),
                      )
                      const loadedList = restoreCommentReplyInteractionState(
                        state,
                        this.list.filter(
                          (reply: any) => !latestInvisibleIds.has(getReplyRpid(reply) ?? ''),
                        ),
                      )
                      const loadedFold = hasFoldProperty ? this.fold : undefined
                      const page = getNewCommentReplyPage(retainedBeforeList, loadedList)
                      if (pageJump) {
                        preserveAdjacentCommentReplyPages(
                          this,
                          state,
                          getCommentReplyPageCache(this),
                          pending.page,
                          latestInvisibleIds,
                        )
                        state.pages.clear()
                        state.pageFolds?.clear()
                      }
                      state.pages.forEach((cachedPage, pageNumber) => {
                        state.pages.set(
                          pageNumber,
                          cachedPage.filter(
                            (reply: any) => !latestInvisibleIds.has(getReplyRpid(reply) ?? ''),
                          ),
                        )
                      })
                      // pages 始终保存原生完整单页，供切回「分页」模式时恢复。
                      state.pages.set(pending.page, loadedList)
                      if (hasFoldProperty) {
                        ;(state.pageFolds ??= new Map()).set(
                          pending.page,
                          this.user ? sanitizeCommentReplyFoldForCache(loadedFold) : null,
                        )
                      }
                      state.pages.forEach((cachedPage, pageNumber) => {
                        state.pages.set(
                          pageNumber,
                          restoreCommentReplyInteractionState(state, cachedPage),
                        )
                      })
                      this.currentPage = pending.page
                      state.currentPage = pending.page
                      const merged = mergeCommentReplyLists(retainedBeforeList, page)
                      state.allRepliesExpanded =
                        !pageJump &&
                        isCommentReplyPaginationComplete(this) &&
                        merged.length === mergeCommentReplyPaginationPages(state).length
                      state.mergedList = merged
                      this.list = merged
                      if (hasFoldProperty) {
                        const effectiveBeforeFold =
                          pending.beforeFold &&
                          typeof pending.beforeFold === 'object' &&
                          commentReplySettledInFlightFolds.has(pending.beforeFold)
                            ? sanitizeCommentReplyFoldForCache(pending.beforeFold)
                            : pending.beforeFold
                        const mergedFold = resolveMergedCommentReplyFold(
                          effectiveBeforeFold,
                          loadedFold,
                          {
                            hasUser: Boolean(this.user),
                            pageJump: Boolean(pageJump),
                          },
                        )
                        state.mergedFold = mergedFold
                        this.fold = mergedFold
                      }
                      commentReplyConfirmedSnapshots.set(this, {
                        scope: requestScope,
                        page: pending.page,
                        list: merged,
                        fold: hasFoldProperty ? this.fold : null,
                      })
                      scheduleCommentReplyPaginationTreeUpdate(this, layoutReservation)
                    } else {
                      releaseCommentReplyLayoutReservation(layoutReservation)
                    }
                  } else if (
                    commentReplyPaginationStates.get(this) === state &&
                    state.identity === getCommentReplyPaginationIdentity(this) &&
                    state.userScope === getCommentReplyUserScope(this)
                  ) {
                    if (state.suppressInvalidatedResultRestore && state.collapsedList) {
                      // 原生收起后迟到的请求会先将 list/fold 改成展开单页，立即恢复收起态缓存。
                      this.list = state.collapsedList
                      if (hasFoldProperty) this.fold = null
                      this.requestUpdate?.()
                    } else if (!state.pending && !state.loading && state.mergedList) {
                      // 树分支折叠后的迟到请求恢复折叠前有效会话的列表与折叠区，丢弃失效请求的折叠结果。
                      this.list = state.mergedList
                      if (hasFoldProperty) {
                        const restoredFold = this.user
                          ? state.mergedFold &&
                            typeof state.mergedFold === 'object' &&
                            commentReplySettledInFlightFolds.has(state.mergedFold)
                            ? sanitizeCommentReplyFoldForCache(state.mergedFold)
                            : (state.mergedFold ?? null)
                          : null
                        this.fold = restoredFold
                      }
                      scheduleCommentReplyPaginationTreeUpdate(this)
                    } else if (!isLatestRequest) {
                      restoreAfterStaleCommentReplyRequest(this, queue)
                    }
                  } else {
                    // 旧账号/旧楼层请求在身份切换后迟到完成，立即恢复新会话已确认快照或清空脏写。
                    releaseCommentReplyLayoutReservation(layoutReservation)
                    restoreAfterStaleCommentReplyRequest(this, queue)
                  }
                  return value
                },
                (error) => {
                  clearActiveListBaseline()
                  restoreFailedPageJump()
                  if (state.pending === pending) {
                    releaseCommentReplyLayoutReservation(layoutReservation)
                    state.pending = undefined
                    state.loading = undefined
                  }
                  throw error
                },
              )
            }),
          )
          state.loading = promise
          this.requestUpdate?.()
          return promise
        },
      })
    }

    const changePageDescriptor = findCommentPropertyDescriptor(prototype, 'handleChangePage')
    const originalChangePage = changePageDescriptor?.value
    if (typeof originalChangePage === 'function') {
      Object.defineProperty(prototype, 'handleChangePage', {
        configurable: true,
        writable: true,
        value(this: any, ...args: any[]) {
          if (!isCommentReplyLoadMoreEnabled()) return Reflect.apply(originalChangePage, this, args)
          const pageItem = args[0]
          if (pageItem?.idx === COMMENT_REPLY_EXPAND_ALL_IDX) {
            return expandAllCommentReplies(this).catch((error) => {
              console.warn('[BewlyCat] Failed to expand all comment replies.', error)
            })
          }
          const currentScope = getCommentReplyDataScope(this)
          const ownerScope = commentReplyRendererDataScopes.get(this)
          const isScopeCurrent = ownerScope === currentScope
          const state = getCommentReplyPaginationState(this)
          if (state.loading) return state.loading
          const currentPage = Number(this.currentPage) || 1
          if (
            isScopeCurrent &&
            !state.pages.has(currentPage) &&
            Array.isArray(this.list) &&
            this.list !== state.mergedList
          ) {
            state.pages.set(currentPage, this.list.slice())
            state.currentPage = currentPage
          }
          // 有些原生版本会忽略相同页码；跳页、展开全部补齐缺失页或身份切换后当前页未加载时直接发起 getList。
          if (
            pageItem?.idx === currentPage - 1 &&
            (state.pageJump || !state.pages.has(currentPage) || !isScopeCurrent)
          ) {
            return this.getList()
          }
          return Reflect.apply(originalChangePage, this, args)
        },
      })
    }

    const paginationDescriptor = findCommentPropertyDescriptor(prototype, 'paginationItems')
    const originalPaginationItems = paginationDescriptor?.get
    if (typeof originalPaginationItems === 'function') {
      Object.defineProperty(prototype, 'paginationItems', {
        configurable: true,
        get(this: any) {
          const items = Reflect.apply(originalPaginationItems, this, [])
          queueMicrotask(() => updateCommentReplyPaginationHead(this))
          if (
            !isCommentReplyLoadMoreEnabled() ||
            this.showPagination !== true ||
            !Array.isArray(items)
          )
            return items
          // 该 getter 在 Lit 渲染中调用，增强失败时退回原生分页，不能中断渲染。
          try {
            const state = getCommentReplyPaginationState(this)
            const currentPage = Number(this.currentPage) || 1
            if (state.loading || state.expandAllLoading) {
              return [{ text: pageT('inject.loading'), idx: currentPage, clickable: false }]
            }
            if (state.allRepliesExpanded) {
              return []
            }
            const totalPage = Number(this.totalPage) || 0
            const hasNext = currentPage < totalPage
            return [
              ...(hasNext
                ? [{ text: pageT('inject.load_more'), idx: currentPage, clickable: true }]
                : []),
              {
                text: getCommentReplyBatchLabel(this),
                idx: COMMENT_REPLY_EXPAND_ALL_IDX,
                clickable: true,
              },
            ]
          } catch (error) {
            console.warn('[BewlyCat] Failed to build reply pagination items.', error)
            return items
          }
        },
      })
    }

    const revertDescriptor = findCommentPropertyDescriptor(prototype, 'handleRevert')
    const originalRevert = revertDescriptor?.value
    if (typeof originalRevert === 'function') {
      Object.defineProperty(prototype, 'handleRevert', {
        configurable: true,
        writable: true,
        value(this: any, ...args: any[]) {
          const queue = getCommentReplyRequestQueue(this)
          queue.epoch += 1
          const cleanup = (captureCollapsedList: boolean) => {
            try {
              // 原生收起只结束未完成请求；已加载页必须留给下次展开继续追加。
              suspendCommentReplyPaginationForNativeCollapse(this, captureCollapsedList)
              clearCommentReplyTreeState(this)
              if (captureCollapsedList) {
                queue.revertedSnapshot = {
                  scope: getCommentReplyDataScope(this),
                  list: Array.isArray(this.list) ? this.list.slice() : [],
                }
              }
            } catch (error) {
              console.warn('[BewlyCat] Failed to reset reply pagination state.', error)
            }
          }
          cleanup(false)
          let result: any
          try {
            result = Reflect.apply(originalRevert, this, args)
          } catch (error) {
            cleanup(true)
            throw error
          }
          // 原生收起会同步改写 list/展示状态，调用后再清一次布局会话。
          cleanup(true)
          return result
        },
      })
    }

    const foldDescriptor = findCommentPropertyDescriptor(prototype, 'fold')
    if (
      foldDescriptor &&
      foldDescriptor.configurable !== false &&
      (typeof foldDescriptor.get === 'function' || typeof foldDescriptor.set === 'function')
    ) {
      Object.defineProperty(prototype, 'fold', {
        configurable: true,
        enumerable: foldDescriptor.enumerable ?? false,
        get(this: any) {
          return foldDescriptor.get ? Reflect.apply(foldDescriptor.get, this, []) : undefined
        },
        set(this: any, value: any) {
          const previousFold = foldDescriptor.get
            ? Reflect.apply(foldDescriptor.get, this, [])
            : undefined
          if (foldDescriptor.set) Reflect.apply(foldDescriptor.set, this, [value])
          onCommentReplyFoldWrite(this, previousFold, value)
        },
      })
    }

    const foldToggleDescriptor = findCommentPropertyDescriptor(prototype, 'handleFoldToggle')
    const originalFoldToggle = foldToggleDescriptor?.value
    if (typeof originalFoldToggle === 'function') {
      Object.defineProperty(prototype, 'handleFoldToggle', {
        configurable: true,
        writable: true,
        value(this: any, ...args: any[]) {
          const foldBefore = 'fold' in this ? this.fold : undefined
          const result = Reflect.apply(originalFoldToggle, this, args)
          const foldAfterStart = 'fold' in this ? this.fold : undefined
          if (
            foldAfterStart &&
            foldAfterStart !== foldBefore &&
            foldAfterStart.loading === true &&
            result &&
            typeof (result as PromiseLike<unknown>).then === 'function'
          ) {
            const inFlight = foldAfterStart
            commentReplyActiveInFlightFolds.add(inFlight)
            return Promise.resolve(result).finally(() => {
              commentReplyActiveInFlightFolds.delete(inFlight)
              commentReplySettledInFlightFolds.add(inFlight)
              const currentPending = commentReplyPaginationStates.get(this)?.pending
              if (currentPending && currentPending.beforeFold === inFlight) {
                const liveFold = 'fold' in this ? this.fold : undefined
                currentPending.beforeFold =
                  liveFold &&
                  !liveFold.loading &&
                  liveFold.paginationStr &&
                  liveFold.paginationStr === inFlight.paginationStr
                    ? liveFold
                    : sanitizeCommentReplyFoldForCache(inFlight)
              }
              if ('fold' in this && this.fold === inFlight && this.fold?.loading) {
                this.fold = sanitizeCommentReplyFoldForCache(inFlight)
              }
            })
          }
          return result
        },
      })
    }

    Object.defineProperty(prototype, COMMENT_REPLY_PAGINATION_PATCHED, {
      configurable: true,
      value: true,
    })
  }

  /** 从评论子组件向上找到所属的 bili-comment-replies-renderer */
  function findCommentRepliesRendererHost(
    component: HTMLElement | null | undefined,
  ): HTMLElement | null {
    let node: Node | null = component ?? null
    for (let depth = 0; depth < 10 && node; depth++) {
      if (node instanceof ShadowRoot) {
        node = node.host
        continue
      }
      if (node instanceof HTMLElement && node.localName === 'bili-comment-replies-renderer')
        return node
      node = node.parentNode
    }
    return null
  }

  /** 从主评论内的图片等子组件向上找到同一楼层的回复容器 */
  function findCommentThreadRepliesRenderer(
    component: HTMLElement | null | undefined,
  ): HTMLElement | null {
    let node: Node | null = component ?? null
    for (let depth = 0; depth < 12 && node; depth++) {
      if (node instanceof ShadowRoot) {
        if (node.host.localName === 'bili-comment-thread-renderer')
          return node.querySelector<HTMLElement>('bili-comment-replies-renderer')
        node = node.host
        continue
      }
      if (node instanceof HTMLElement && node.localName === 'bili-comment-thread-renderer')
        return node.shadowRoot?.querySelector<HTMLElement>('bili-comment-replies-renderer') ?? null
      node = node.parentNode
    }
    return null
  }

  function getCommentReplyTreeState(component: object): CommentReplyTreeState {
    let state = commentReplyTreeStates.get(component)
    if (!state) {
      state = {
        collapsedNodeKeys: new Set(),
        collapsedTailKeys: new Set(),
        replyMetaByRpid: new Map(),
        enabled: false,
        nextOriginalOrder: 0,
        originalOrderByRenderer: new WeakMap(),
      }
      commentReplyTreeStates.set(component, state)
    } else {
      if (!state.collapsedTailKeys) state.collapsedTailKeys = new Set()
      if (!state.replyMetaByRpid) state.replyMetaByRpid = new Map()
    }
    const identity = getCommentReplyPaginationIdentity(component)
    const shared = getCommentReplyCrossPageMeta(identity)
    if (shared && state.replyMetaByRpid !== shared) {
      // 身份补齐或楼层缓存被淘汰后重建时，保留此实例已见的关系。
      if (!state.metaIdentity || state.metaIdentity === identity) {
        for (const [rpid, meta] of state.replyMetaByRpid) {
          if (!shared.has(rpid)) shared.set(rpid, meta)
        }
      }
      state.replyMetaByRpid = shared
      state.metaIdentity = identity
    }
    return state
  }

  function isCommentReplyTreeRootParent(
    parentRpid: string | null,
    rootRpid: string | null,
    selfRpid: string | null,
  ): boolean {
    if (!parentRpid || parentRpid === '0') return true
    if (selfRpid && parentRpid === selfRpid) return true
    if (rootRpid && parentRpid === rootRpid) return true
    return false
  }

  /** 写入/合并当前页见到的回复关系，供跨页挂载回溯 */
  function cacheCommentReplyTreeMeta(
    metaByRpid: Map<string, CommentReplyTreeCachedMeta>,
    replyItem: any,
    extras?: { messageText?: string | null },
  ): CommentReplyTreeCachedMeta | null {
    const rpid = getReplyRpid(replyItem)
    if (!rpid) return null

    const previous = metaByRpid.get(rpid)
    const fromData = getReplyMessageText(replyItem)
    const messageText = pickRicherReplyMessageText(
      pickRicherReplyMessageText(previous?.messageText, fromData),
      extras?.messageText ?? null,
    )
    const next: CommentReplyTreeCachedMeta = {
      authorName: getReplyAuthorName(replyItem) ?? previous?.authorName ?? null,
      avatarUrl: replyItem?.member?.avatar ?? previous?.avatarUrl ?? null,
      ctime: getCommentReplyCtime(replyItem) ?? previous?.ctime ?? null,
      messageText,
      parentRpid: getReplyParentRpid(replyItem) ?? previous?.parentRpid ?? null,
      rootRpid: getReplyRootRpid(replyItem) ?? previous?.rootRpid ?? null,
    }
    metaByRpid.set(rpid, next)
    return next
  }

  /** 把已访问页的回复关系同步到树缓存；切到另一页时父评仍可被解析。 */
  function cacheCommentReplyTreeMetaList(state: CommentReplyTreeState, replies: any[] | undefined) {
    if (!Array.isArray(replies)) return
    replies.forEach((reply) => cacheCommentReplyTreeMeta(state.replyMetaByRpid, reply))
  }

  function getCommentReplyCrossPageMeta(identity: string) {
    if (!identity.split('|').every(Boolean)) return
    let cached = commentReplyCrossPageMetaCaches.get(identity)
    if (!cached) {
      cached = new Map()
    } else {
      commentReplyCrossPageMetaCaches.delete(identity)
    }
    commentReplyCrossPageMetaCaches.set(identity, cached)
    while (commentReplyCrossPageMetaCaches.size > MAX_COMMENT_REPLY_CROSS_PAGE_CACHE_THREADS) {
      const oldest = commentReplyCrossPageMetaCaches.keys().next().value
      if (oldest === undefined) break
      commentReplyCrossPageMetaCaches.delete(oldest)
    }
    return cached
  }

  function rememberCommentReplyRelations(renderer: any, replies: any[]) {
    if (getCommentReplyTreeMode() === null) return
    const meta = getCommentReplyCrossPageMeta(getCommentReplyPaginationIdentity(renderer))
    if (meta) replies.forEach((reply) => cacheCommentReplyTreeMeta(meta, reply))
  }

  interface CommentReplyTreeParentResolve {
    /** 用于缩进/引导线的最近可见祖先；undefined 表示挂在楼中楼根下 */
    visualParent: CommentReplyTreeNode | undefined
    /** 直接 parent 是否在当前页 */
    directParentVisible: boolean
    /** 直接父回复作者（用于跨页时展示「回复了谁」） */
    directParentAuthorName: string | null
    /** 直接父回复正文（跨页缓存摘要） */
    directParentMessageText: string | null
  }

  /**
   * 在当前可见节点中解析父节点：直接 parent 不在页内时，
   * 沿 replyMetaByRpid 向上找最近仍在 DOM 的祖先。
   * 同时记录真实直接父是否在本页，供 UI 保留「回复 @xxx」。
   */
  function resolveCommentReplyTreeParentNode(
    node: CommentReplyTreeNode,
    nodeByRpid: Map<string, CommentReplyTreeNode>,
    metaByRpid: Map<string, CommentReplyTreeCachedMeta>,
  ): CommentReplyTreeParentResolve {
    const directParentRpid = node.parentRpid
    if (
      !directParentRpid ||
      isCommentReplyTreeRootParent(directParentRpid, node.rootRpid, node.rpid)
    ) {
      return {
        visualParent: undefined,
        directParentVisible: true,
        directParentAuthorName: null,
        directParentMessageText: null,
      }
    }

    const directInDom = nodeByRpid.get(directParentRpid)
    const directMeta = metaByRpid.get(directParentRpid)
    const directParentAuthorName = directInDom?.authorName ?? directMeta?.authorName ?? null
    const directParentMessageText = directMeta?.messageText ?? null

    if (directInDom && directInDom !== node) {
      return {
        visualParent: directInDom,
        directParentVisible: true,
        directParentAuthorName,
        directParentMessageText,
      }
    }

    // 直接父不在本页：沿缓存向上找最近可见祖先
    let parentRpid: string | null = directMeta?.parentRpid ?? null
    if (!node.rootRpid && directMeta?.rootRpid) node.rootRpid = directMeta.rootRpid

    const seen = new Set<string>([directParentRpid])
    if (node.rpid) seen.add(node.rpid)

    while (parentRpid) {
      if (seen.has(parentRpid)) break
      seen.add(parentRpid)

      if (isCommentReplyTreeRootParent(parentRpid, node.rootRpid, node.rpid)) {
        return {
          visualParent: undefined,
          directParentVisible: false,
          directParentAuthorName,
          directParentMessageText,
        }
      }

      const parentNode = nodeByRpid.get(parentRpid)
      if (parentNode && parentNode !== node) {
        return {
          visualParent: parentNode,
          directParentVisible: false,
          directParentAuthorName,
          directParentMessageText,
        }
      }

      const cachedParent = metaByRpid.get(parentRpid)
      if (!cachedParent) {
        return {
          visualParent: undefined,
          directParentVisible: false,
          directParentAuthorName,
          directParentMessageText,
        }
      }

      if (!node.rootRpid && cachedParent.rootRpid) node.rootRpid = cachedParent.rootRpid

      parentRpid = cachedParent.parentRpid
    }

    return {
      visualParent: undefined,
      directParentVisible: false,
      directParentAuthorName,
      directParentMessageText,
    }
  }

  function disconnectCommentReplyTreeResizeObserver(state: CommentReplyTreeState) {
    state.resizeObserver?.disconnect()
    state.resizeObserver = undefined
    state.observedTargets = undefined
    state.replyContainerMutationObserver?.disconnect()
    state.replyContainerMutationObserver = undefined
    state.replyContainerScrollAbort?.abort()
    state.replyContainerScrollAbort = undefined
    state.observedReplyContainer = undefined
    state.imageLoadAbort?.abort()
    state.imageLoadAbort = undefined
    state.imageLoadListeners = undefined
    if (state.layoutUpdateRaf !== undefined) {
      cancelAnimationFrame(state.layoutUpdateRaf)
      state.layoutUpdateRaf = undefined
    }
  }

  /**
   * 原生「收起回复」会在后续展开时复用组件实例。此时上一次展开的
   * 折叠状态、父子关系和布局偏移都已失效，必须作为同一个会话整体清理。
   */
  function clearCommentReplyTreeState(component: any) {
    commentReplyTreeEpochs.set(component, (commentReplyTreeEpochs.get(component) ?? 0) + 1)
    const state = commentReplyTreeStates.get(component)
    if (state) disconnectCommentReplyTreeResizeObserver(state)

    if (component instanceof HTMLElement) {
      const root = component.shadowRoot
      const replyContainer = root?.querySelector<HTMLElement>('#expander-contents')
      if (replyContainer) {
        removeCommentReplyTreeGuides(component, replyContainer)
        replyContainer
          .querySelectorAll('.bewly-comment-missing-parent')
          .forEach((node) => node.remove())
        const replyRenderers = Array.from(replyContainer.children).filter(isCommentReplyRenderer)
        // 树序已写入 DOM；原生收起/重新展开前按首次出现顺序还原，与列表数据一致。
        if (state?.enabled) {
          const getOrder = (renderer: HTMLElement) =>
            state.originalOrderByRenderer.get(renderer) ?? Number.MAX_SAFE_INTEGER
          moveCommentReplyRendererNodes(
            replyContainer,
            [...replyRenderers].sort((a, b) => getOrder(a) - getOrder(b)),
          )
        }
        replyRenderers.forEach((renderer) => {
          delete renderer.dataset.bewlyCommentReplyDepth
          delete renderer.dataset.bewlyCommentReplyHidden
          delete renderer.dataset.bewlyCommentReplyCollapsed
          renderer.style.removeProperty('--bew-comment-reply-indent')
          renderer.style.removeProperty('--bew-comment-reply-order')
          setCommentReplyAtPrefixHidden(renderer, false)
          clearCommentReplyOffpageParentLabel(renderer)
        })
      }
      getCommentReplyTreeRootRenderer(component)?.removeAttribute(
        'data-bewly-comment-reply-collapsed',
      )
      root?.querySelector(`#${COMMENT_REPLY_EXPAND_ALL_ID}`)?.remove()
      restoreCommentReplyPaginationHead(component)
      component.removeAttribute('data-bewly-comment-reply-tree')
      applyCommentReplyContainer(component, false)
      component.style.removeProperty('--bew-comment-reply-indent-step')
    }

    pendingCommentReplyTreeLayoutUpdates.delete(component)
    commentReplyTreeStates.delete(component)
    commentRepliesRenderers.delete(component)
  }

  /**
   * B 站 SPA 会直接移除整层回复组件，不一定触发 handleRevert。普通 Set
   * 若不在 disconnectedCallback 清理，会把旧组件、Shadow DOM 与分页数据
   * 永久保留到下一次设置刷新。
   */
  function patchCommentRepliesRendererDisconnect(classConstructor: any) {
    const prototype = classConstructor?.prototype as object | undefined
    if (!prototype || (prototype as any)[COMMENT_REPLIES_DISCONNECT_PATCHED]) return

    const originalDisconnected = findCommentComponentLifecycleMethod(
      prototype,
      'disconnectedCallback',
    )
    Object.defineProperty(prototype, 'disconnectedCallback', {
      configurable: true,
      writable: true,
      value(this: any, ...args: any[]) {
        let result: any
        try {
          if (originalDisconnected) result = Reflect.apply(originalDisconnected, this, args)
          return result
        } finally {
          // 分页状态保存在 WeakMap 中；临时折叠后若复用同一实例仍可恢复，
          // 这里只释放会形成强引用的树布局与全局可迭代集合。
          try {
            suspendCommentReplyPaginationForNativeCollapse(this, true)
            getCommentReplyPageCache(this)?.stop()
            clearCommentReplyTreeState(this)
          } catch (error) {
            console.warn('[BewlyCat] Failed to clean up reply renderer state.', error)
          }
        }
      },
    })
    Object.defineProperty(prototype, COMMENT_REPLIES_DISCONNECT_PATCHED, {
      configurable: true,
      value: true,
    })
  }

  function getBiliCommentsLifecycleState(component: object): BiliCommentsLifecycleState {
    let state = biliCommentsLifecycleStates.get(component)
    if (!state) {
      state = {
        epoch: 0,
        inFlightOps: new Set(),
        staleOps: new Set(),
        epochWaiters: new Set(),
        needsCleanUnload: false,
        waitingForStaleOps: false,
        epochLoadStarted: false,
        recovering: false,
      }
      biliCommentsLifecycleStates.set(component, state)
    }
    return state
  }

  function hasUnloginStateWithLoggedInUser(component: any): boolean {
    if (!component?.user) return false
    return (
      component.commentBoxDisabledState?.source === 'unlogin' ||
      component.limitMaskState?.type === 'unlogin'
    )
  }

  /**
   * 宽屏接管或还原 #commentapp 时会触发 bili-comments 的 disconnectedCallback -> unload()
   * 与 connectedCallback -> load()；原站 unload() 会清空 user，但不会中止上一轮仍在飞行
   * 中的 getList()/load()。若旧请求在 unload() 之后、新一轮 initUser() 完成之前返回，
   * 会以 user=null 写入 unlogin 与 showEnd=true，导致后续新 load 的 getList() 直接早退并
   * 长期停留在“请先登录后发表评论”与仅 2 条评论的错态（#1603）。
   *
   * 通过记录每轮卸载代次，让新 load() 先等待遗留的旧周期异步收尾、清干净旧周期写入的
   * 脏状态后再执行原生加载；若旧请求超出等待上限仍造成“已登录却显示 unlogin”的矛盾状态，
   * 再触发一次兜底重载。
   */
  function patchBiliCommentsLifecycle(classConstructor: any) {
    const prototype = classConstructor?.prototype as object | undefined
    if (!prototype || (prototype as any)[BILI_COMMENTS_LIFECYCLE_PATCHED]) return

    const originalUnload = findCommentComponentLifecycleMethod(prototype, 'unload')
    const originalLoad = findCommentComponentLifecycleMethod(prototype, 'load')
    if (!originalUnload || !originalLoad) return

    const originalGetList = findCommentComponentLifecycleMethod(prototype, 'getList')
    const originalInitUser = findCommentComponentLifecycleMethod(prototype, 'initUser')

    const scrubStaleState = (component: any) => {
      Reflect.apply(originalUnload, component, [])
      if ('commentBoxDisabledState' in component) component.commentBoxDisabledState = null
    }

    const scrubIfIdleAfterStaleSettlement = (component: any, state: BiliCommentsLifecycleState) => {
      if (
        state.staleOps.size === 0 &&
        state.inFlightOps.size === 0 &&
        !state.waitingForStaleOps &&
        state.needsCleanUnload
      ) {
        state.needsCleanUnload = false
        scrubStaleState(component)
        if (component.isConnected) component.showSpinner = true
      }
    }

    const trackOp = (
      component: any,
      state: BiliCommentsLifecycleState,
      opEpoch: number,
      result: unknown,
    ) => {
      if (!result || typeof (result as PromiseLike<unknown>).then !== 'function') return

      const tracked = Promise.resolve(result).then(
        () => undefined,
        () => undefined,
      )
      state.inFlightOps.add(tracked)
      void tracked.finally(() => {
        state.inFlightOps.delete(tracked)
        state.staleOps.delete(tracked)
        if (opEpoch !== state.epoch) scrubIfIdleAfterStaleSettlement(component, state)
      })
    }

    const waitForStaleOps = (
      state: BiliCommentsLifecycleState,
      expectedEpoch: number,
    ): Promise<void> => {
      if (state.staleOps.size === 0) return Promise.resolve()

      return new Promise((resolve) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const finish = () => {
          if (settled) return
          settled = true
          state.epochWaiters.delete(finish)
          if (timer !== undefined) clearTimeout(timer)
          resolve()
        }

        state.epochWaiters.add(finish)
        timer = setTimeout(finish, BILI_COMMENTS_STALE_OP_WAIT_TIMEOUT_MS)

        const drain = () => {
          if (settled) return
          if (state.epoch !== expectedEpoch || state.staleOps.size === 0) {
            finish()
            return
          }
          void Promise.all(Array.from(state.staleOps)).then(drain, drain)
        }
        drain()
      })
    }

    const maybeRecoverUnloginState = (component: any, state: BiliCommentsLifecycleState) => {
      if (state.recovering || !hasUnloginStateWithLoggedInUser(component)) return

      state.recovering = true
      Promise.resolve()
        .then(() => {
          if (!component.isConnected || !hasUnloginStateWithLoggedInUser(component)) return
          if (typeof component.initData === 'function') {
            component.unload()
            component.initData()
            return
          }
          if (typeof component.reload === 'function') return component.reload()
        })
        .catch(() => {})
        .finally(() => {
          state.recovering = false
        })
    }

    Object.defineProperty(prototype, 'unload', {
      configurable: true,
      writable: true,
      value(this: any, ...args: any[]) {
        const state = getBiliCommentsLifecycleState(this)
        state.epoch += 1
        state.waitingForStaleOps = false
        state.epochLoadStarted = false
        if (state.epochWaiters.size > 0) {
          for (const wake of Array.from(state.epochWaiters)) wake()
        }
        if (state.inFlightOps.size > 0) {
          for (const op of state.inFlightOps) state.staleOps.add(op)
          state.inFlightOps.clear()
          state.needsCleanUnload = true
        }
        const result = Reflect.apply(originalUnload, this, args)
        if ('commentBoxDisabledState' in this) this.commentBoxDisabledState = null
        commentAiFilter.onNavigation()
        return result
      },
    })

    Object.defineProperty(prototype, 'load', {
      configurable: true,
      writable: true,
      value(this: any, ...args: any[]) {
        const state = getBiliCommentsLifecycleState(this)
        const myEpoch = state.epoch

        const runLoad = (requireConnected: boolean) => {
          if (myEpoch !== state.epoch || (requireConnected && !this.isConnected))
            return Promise.resolve()

          state.waitingForStaleOps = false
          state.epochLoadStarted = true
          if (state.needsCleanUnload) {
            state.needsCleanUnload = false
            scrubStaleState(this)
          }

          const result = Reflect.apply(originalLoad, this, args)
          trackOp(this, state, myEpoch, result)
          if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
            return (result as Promise<unknown>).then((value) => {
              if (myEpoch === state.epoch && this.isConnected && !state.waitingForStaleOps) {
                maybeRecoverUnloginState(this, state)
                commentAiFilter.refreshMetaAndExemptions()
              }
              return value
            })
          }
          return result
        }

        // 常见路径无旧周期遗留请求，零额外异步开销直接进入原生 load。
        if (state.staleOps.size === 0) return runLoad(false)

        state.waitingForStaleOps = true
        this.showSpinner = true
        return waitForStaleOps(state, myEpoch).then(() => runLoad(true))
      },
    })

    if (originalGetList) {
      Object.defineProperty(prototype, 'getList', {
        configurable: true,
        writable: true,
        value(this: any, ...args: any[]) {
          const state = getBiliCommentsLifecycleState(this)
          // 旧周期卸载后、新周期原生 load 尚未启动前（包含等待旧周期收尾期间），
          // 忽略旧周期尾部补拉与滚动触发，避免污染即将开始的新周期。
          if (state.waitingForStaleOps || (state.staleOps.size > 0 && !state.epochLoadStarted))
            return Promise.resolve()

          const myEpoch = state.epoch
          const result = Reflect.apply(originalGetList, this, args)
          trackOp(this, state, myEpoch, result)
          if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
            return (result as Promise<unknown>).then((value) => {
              if (myEpoch === state.epoch && this.isConnected && !state.waitingForStaleOps)
                commentAiFilter.refreshMetaAndExemptions()
              return value
            })
          }
          return result
        },
      })
    }

    if (originalInitUser) {
      Object.defineProperty(prototype, 'initUser', {
        configurable: true,
        writable: true,
        value(this: any, ...args: any[]) {
          const state = getBiliCommentsLifecycleState(this)
          const myEpoch = state.epoch
          const result = Reflect.apply(originalInitUser, this, args)
          trackOp(this, state, myEpoch, result)
          if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
            return (result as Promise<unknown>).then((value) => {
              if (myEpoch === state.epoch && this.isConnected && !state.waitingForStaleOps) {
                maybeRecoverUnloginState(this, state)
                commentAiFilter.refreshMetaAndExemptions()
              }
              return value
            })
          }
          return result
        },
      })
    }

    Object.defineProperty(prototype, BILI_COMMENTS_LIFECYCLE_PATCHED, {
      configurable: true,
      value: true,
    })
  }

  /**
   * 原站 `bili-comment-rich-textarea` 在 `connectedCallback` 中通过 `setTimeout`
   * 异步调用 `initEditor()`，但 `disconnectedCallback` 仅执行 `disposables.dispose()`，
   * 不会取消尚未触发的旧定时器。宽屏搬运或底部吸底重挂期间若短时间内发生断连再重连，
   * 多个 `initEditor()` 回调会依次在同一 `#input` 容器内重复挂载编辑器与占位节点，
   * 且旧 `brt` 实例失去引用后无法随卸载清理（#1635）。
   */
  function patchCommentRichTextareaLifecycle(classConstructor: any) {
    const prototype = classConstructor?.prototype as object | undefined
    if (!prototype || (prototype as any)[COMMENT_RICH_TEXTAREA_PATCHED]) return

    const originalInitEditor = findCommentComponentLifecycleMethod(prototype, 'initEditor')
    if (!originalInitEditor) return

    Object.defineProperty(prototype, 'initEditor', {
      configurable: true,
      writable: true,
      value(this: any, ...args: any[]) {
        if (!this.isConnected) return

        const input = this.input
        const brt = this.brt
        const currentEl = brt?.el?.current
        // 仅当编辑器节点仍真实挂载在当前 `#input` 容器内时跳过重复初始化。
        // 原站 `unmount()` 仅在父节点仍包含旧节点时才清空 `parent`；
        // 同时核对 `el.current` 仍在当前容器内，确保旧节点先被移除或容器更换后仍能恢复。
        if (
          input &&
          brt?.parent === input &&
          currentEl &&
          currentEl !== input &&
          !(typeof Node !== 'undefined' && input instanceof Node && !(currentEl instanceof Node)) &&
          typeof input.contains === 'function' &&
          input.contains(currentEl)
        ) {
          return
        }

        return Reflect.apply(originalInitEditor, this, args)
      },
    })
    Object.defineProperty(prototype, COMMENT_RICH_TEXTAREA_PATCHED, {
      configurable: true,
      value: true,
    })
  }

  /**
   * 主评论图文加载/展开会把楼中楼整体下推；仅 observe 回复容器时
   * ResizeObserver 不会因「上方变高导致位移」触发，线条会错位。
   * 同时监听楼层 host、主评论与回复容器，并在图片 load 后重算。
   */
  function scheduleCommentReplyTreeLayoutUpdate(component: any) {
    if (!component || pendingCommentReplyTreeLayoutUpdates.has(component)) return

    const treeEpoch = commentReplyTreeEpochs.get(component) ?? 0
    pendingCommentReplyTreeLayoutUpdates.add(component)
    requestAnimationFrame(() => {
      if ((commentReplyTreeEpochs.get(component) ?? 0) !== treeEpoch) return
      // 分页、折叠等同步操作可能已经完成本轮更新。
      if (!pendingCommentReplyTreeLayoutUpdates.delete(component) || !component.isConnected) return
      try {
        updateCommentReplyTree(component)
      } catch (error) {
        console.warn('[BewlyCat] Failed to update comment reply tree.', error)
      }
    })
  }

  function observeCommentReplyTreeLayout(
    component: any,
    state: CommentReplyTreeState,
    replyContainer: HTMLElement,
  ) {
    const threadRoot = getCommentReplyTreeThreadRoot(component)
    const threadHost = threadRoot?.host instanceof HTMLElement ? threadRoot.host : null
    const mainRenderer = getCommentReplyTreeRootRenderer(component)
    const targets = new Set<HTMLElement>()
    const addTarget = (target: Element | null | undefined) => {
      if (target instanceof HTMLElement) targets.add(target)
    }
    addTarget(replyContainer)
    addTarget(threadHost)
    addTarget(mainRenderer)
    addTarget(component)

    // 主评论图片和正文可能分别位于多层 shadow root；只观察外层 renderer
    // 在某些布局下无法捕获内部图片高度变化，导致回复坐标仍停留在旧位置。
    const layoutTargetSelector =
      '#body, #main, #header, #content, #pictures, #footer, #user-avatar, #fold, bili-comment-pictures-renderer, bili-rich-text, img'
    const collectNestedLayoutTargets = (root: ParentNode) => {
      root.querySelectorAll<HTMLElement>(layoutTargetSelector).forEach(addTarget)
      root.querySelectorAll<HTMLElement>('*').forEach((element) => {
        if (element.shadowRoot) collectNestedLayoutTargets(element.shadowRoot)
      })
    }
    if (threadRoot) collectNestedLayoutTargets(threadRoot)
    else if (component instanceof HTMLElement && component.shadowRoot)
      collectNestedLayoutTargets(component.shadowRoot)

    const targetsUnchanged =
      Boolean(state.resizeObserver) &&
      state.observedTargets?.size === targets.size &&
      Array.from(targets).every((target) => state.observedTargets!.has(target))

    if (!targetsUnchanged) {
      disconnectCommentReplyTreeResizeObserver(state)
      state.observedTargets = targets
      state.resizeObserver = new ResizeObserver(() => {
        if (!component?.isConnected) {
          disconnectCommentReplyTreeResizeObserver(state)
          return
        }
        scheduleCommentReplyTreeLayoutUpdate(component)
      })
      targets.forEach((target) => state.resizeObserver?.observe(target))
    }

    // 删除/屏蔽回复时，B 站有时直接从列表移除 renderer，不触发回复组件自身的
    // update；仅依赖 ResizeObserver 可能错过这一帧，导致楼层 shadow root 内的线条
    // 没有按剩余回复重新绘制。
    if (state.observedReplyContainer !== replyContainer || !state.replyContainerMutationObserver) {
      state.replyContainerMutationObserver?.disconnect()
      const observer = new MutationObserver((mutations) => {
        if (!component?.isConnected) {
          observer.disconnect()
          return
        }

        const isTreeGuideNode = (node: Node) =>
          node instanceof Element &&
          (node.id === COMMENT_REPLY_TREE_GUIDES_ID ||
            Boolean(node.closest('.bewly-comment-missing-parent')) ||
            Boolean(node.closest(`#${COMMENT_REPLY_TREE_GUIDES_ID}`)))
        const hasExternalChildListMutation = mutations.some(
          ({ target, addedNodes, removedNodes }) => {
            if (
              target instanceof Element &&
              (target.id === COMMENT_REPLY_TREE_GUIDES_ID ||
                target.closest('.bewly-comment-missing-parent') ||
                target.closest(`#${COMMENT_REPLY_TREE_GUIDES_ID}`))
            ) {
              return false
            }

            return [...Array.from(addedNodes), ...Array.from(removedNodes)].some(
              (node) => !isTreeGuideNode(node),
            )
          },
        )
        if (hasExternalChildListMutation) scheduleCommentReplyTreeLayoutUpdate(component)
      })
      observer.observe(replyContainer, { childList: true })
      state.replyContainerScrollAbort?.abort()
      const scrollAbort = new AbortController()
      replyContainer.addEventListener(
        'scroll',
        () => syncCommentReplyFooterStuckState(component, replyContainer),
        { passive: true, signal: scrollAbort.signal },
      )
      state.replyContainerScrollAbort = scrollAbort
      state.observedReplyContainer = replyContainer
      state.replyContainerMutationObserver = observer
    }

    // 每次更新都补一次图片监听，避免图片/嵌套 shadow 在首次更新后才挂载时漏监听。
    // 主评论/回复内图片异步解码完成也会改变高度。
    const imageRoot = threadHost ?? component
    if (imageRoot instanceof HTMLElement) {
      const abort = state.imageLoadAbort ?? new AbortController()
      state.imageLoadAbort = abort
      const imageLoadListeners = state.imageLoadListeners ?? new WeakSet<HTMLImageElement>()
      state.imageLoadListeners = imageLoadListeners
      const onImageLayout = () => scheduleCommentReplyTreeLayoutUpdate(component)
      const listenImages = (root: ParentNode) => {
        root.querySelectorAll('img').forEach((img) => {
          if (img.complete || imageLoadListeners.has(img)) return
          imageLoadListeners.add(img)
          img.addEventListener('load', onImageLayout, { once: true, signal: abort.signal })
          img.addEventListener('error', onImageLayout, { once: true, signal: abort.signal })
        })
        root.querySelectorAll<HTMLElement>('*').forEach((element) => {
          if (element.shadowRoot) listenImages(element.shadowRoot)
        })
      }
      listenImages(imageRoot)
      if (imageRoot.shadowRoot) listenImages(imageRoot.shadowRoot)
    }
  }

  function getCommentReplyOriginalOrder(
    state: CommentReplyTreeState,
    renderer: HTMLElement,
  ): number {
    let originalOrder = state.originalOrderByRenderer.get(renderer)
    if (originalOrder === undefined) {
      originalOrder = state.nextOriginalOrder
      state.nextOriginalOrder += 1
      state.originalOrderByRenderer.set(renderer, originalOrder)
    }
    return originalOrder
  }

  function getCommentReplyCtime(replyItem: any): number | null {
    const ctime = replyItem?.ctime
    if (ctime === null || ctime === undefined || ctime === '') return null

    const numericCtime = Number(ctime)
    return Number.isFinite(numericCtime) ? numericCtime : null
  }

  function compareCommentReplyTreeNodes(a: CommentReplyTreeNode, b: CommentReplyTreeNode): number {
    if (a.ctime !== null && b.ctime !== null && a.ctime !== b.ctime) return a.ctime - b.ctime
    if (a.ctime !== null && b.ctime === null) return -1
    if (a.ctime === null && b.ctime !== null) return 1
    return a.originalOrder - b.originalOrder
  }

  function getCommentReplyIndent(depth: number): string {
    if (depth <= 0) return '0px'
    if (depth === 1) return COMMENT_REPLY_TREE_INDENT_STEP

    return `calc(${Array.from({ length: depth }, () => COMMENT_REPLY_TREE_INDENT_STEP).join(' + ')})`
  }

  function getCommentReplyTreeIndentStep(
    replyContainer: HTMLElement,
    orderedNodes: Array<{ depth: number; node: CommentReplyTreeNode }>,
    maxDepthOverride?: number,
  ): number {
    const preferredIndentStep =
      replyContainer.clientWidth <= COMPACT_COMMENT_REPLY_TREE_CONTAINER_WIDTH
        ? COMPACT_COMMENT_REPLY_TREE_INDENT_STEP
        : DEFAULT_COMMENT_REPLY_TREE_INDENT_STEP
    const observedMaxDepth = orderedNodes.reduce(
      (maximum, { depth }) => Math.max(maximum, depth),
      0,
    )
    const maxDepth = Math.max(observedMaxDepth, maxDepthOverride ?? 0)
    if (maxDepth <= 0) return preferredIndentStep

    const availableIndentWidth = Math.max(
      0,
      replyContainer.clientWidth - MIN_COMMENT_REPLY_TREE_CONTENT_WIDTH,
    )
    const fittedIndentStep = availableIndentWidth / maxDepth
    const minimumGuideIndentStep = orderedNodes.reduce((minimum, { node }) => {
      const avatar =
        node.renderer.shadowRoot?.querySelector<HTMLElement>('#user-avatar') ??
        node.renderer.shadowRoot?.querySelector<HTMLElement>('bili-avatar')
      const avatarWidth = avatar?.getBoundingClientRect().width ?? 0
      const avatarRadius =
        avatarWidth > 0 ? avatarWidth / 2 : COMMENT_REPLY_TREE_FALLBACK_AVATAR_RADIUS
      return Math.max(minimum, avatarRadius + COMMENT_REPLY_TREE_MIN_GUIDE_GAP)
    }, COMMENT_REPLY_TREE_FALLBACK_AVATAR_RADIUS + COMMENT_REPLY_TREE_MIN_GUIDE_GAP)

    // 优先保留正文最小宽度；空间不足时也至少让子头像位于父头像中心右侧，
    // 否则深层节点会落在同一列，引导线会因没有水平分支空间而消失。
    return Math.max(minimumGuideIndentStep, Math.min(preferredIndentStep, fittedIndentStep))
  }

  /** 平级评论之间的「收起后续」控件 */
  interface CommentReplyTreeTailCollapse {
    collapsed: boolean
    hiddenCount: number
    key: string
    x: number
    y: number
  }

  type CommentReplyTreeMode = 'lineCollapseMain' | 'lineKeepMain' | 'indentOnly'

  function getCommentReplyTreeMode(): CommentReplyTreeMode | null {
    if (!currentSettings) return null

    if (currentSettings.enableCommentReplyTreeDisplay === false) return null

    const mode = currentSettings.commentReplyTreeMode
    if (mode === 'lineCollapseMain' || mode === 'lineKeepMain' || mode === 'indentOnly') return mode

    // 兼容尚未迁移的旧设置载荷
    if ((currentSettings as { enableCommentReplyTree?: boolean }).enableCommentReplyTree === true)
      return 'lineCollapseMain'

    return 'lineKeepMain'
  }

  function isCommentReplyContainerEnabled(): boolean {
    return (
      getCommentReplyTreeMode() !== null &&
      currentSettings?.enableCommentReplyTreeContainer === true
    )
  }

  function getCommentReplyContainerHeight(): number {
    const height = Number(currentSettings?.commentReplyTreeContainerHeight)
    if (!Number.isFinite(height)) return COMMENT_REPLY_TREE_CONTAINER_DEFAULT_HEIGHT

    return Math.min(
      COMMENT_REPLY_TREE_CONTAINER_MAX_HEIGHT,
      Math.max(COMMENT_REPLY_TREE_CONTAINER_MIN_HEIGHT, height),
    )
  }

  /** 仅在回复容器产生纵向溢出且尚未滚到底部时，才将吸底栏标为遮挡态以显示底衬 */
  function syncCommentReplyFooterStuckState(component: any, replyContainer: HTMLElement | null) {
    if (!(component instanceof HTMLElement)) return

    if (!component.hasAttribute(COMMENT_REPLY_CONTAINER_ATTRIBUTE) || !replyContainer) {
      component.removeAttribute(COMMENT_REPLY_FOOTER_STUCK_ATTRIBUTE)
      replyContainer?.style.removeProperty('--bew-comment-reply-scroll-top')
      return
    }

    const isOverflowing = replyContainer.scrollHeight > replyContainer.clientHeight + 1
    const isAtBottom =
      replyContainer.scrollTop + replyContainer.clientHeight >= replyContainer.scrollHeight - 1
    component.toggleAttribute(COMMENT_REPLY_FOOTER_STUCK_ATTRIBUTE, isOverflowing && !isAtBottom)
    const nextScrollTop = `${isOverflowing ? Math.max(0, Math.round(replyContainer.scrollTop)) : 0}px`
    if (replyContainer.style.getPropertyValue('--bew-comment-reply-scroll-top') !== nextScrollTop)
      replyContainer.style.setProperty('--bew-comment-reply-scroll-top', nextScrollTop)
  }

  /** 回复容器由 CSS 驱动：属性切换生效范围，变量承载用户配置的高度 */
  function applyCommentReplyContainer(component: any, enabled: boolean) {
    if (!(component instanceof HTMLElement)) return

    component.toggleAttribute(COMMENT_REPLY_CONTAINER_ATTRIBUTE, enabled)
    if (enabled) {
      component.style.setProperty(
        COMMENT_REPLY_CONTAINER_HEIGHT_VAR,
        `${getCommentReplyContainerHeight()}px`,
      )
    } else {
      component.style.removeProperty(COMMENT_REPLY_CONTAINER_HEIGHT_VAR)
      component.removeAttribute(COMMENT_REPLY_FOOTER_STUCK_ATTRIBUTE)
      component.shadowRoot
        ?.querySelector<HTMLElement>('#expander-contents')
        ?.style.removeProperty('--bew-comment-reply-scroll-top')
    }
  }

  /**
   * 引导线坐标原点。回复容器开启后图层挂在滚动容器内部，
   * 原点需要从视口 rect 换算到滚动内容坐标系。
   */
  interface CommentReplyGuideOrigin {
    height: number
    left: number
    top: number
    width: number
  }

  function getCommentReplyAvatarAnchor(
    renderer: HTMLElement,
    containerRect: CommentReplyGuideOrigin,
  ): CommentReplyAvatarAnchor | null {
    const avatar =
      renderer.shadowRoot?.querySelector<HTMLElement>('#user-avatar') ??
      renderer.shadowRoot?.querySelector<HTMLElement>('bili-avatar') ??
      renderer.querySelector<HTMLElement>('.bewly-comment-missing-parent__avatar')
    const avatarRect = avatar?.getBoundingClientRect()
    const hasValidAvatar = Boolean(avatarRect && avatarRect.width > 0 && avatarRect.height > 0)

    // 折叠后主体 visibility:hidden + overflow:hidden，头像尺寸可能不可用，回退到渲染器自身矩形
    if (renderer.hasAttribute('data-bewly-comment-reply-collapsed')) {
      const rendererRect = renderer.getBoundingClientRect()
      const fallbackHeight =
        Number.parseFloat(getComputedStyle(renderer).getPropertyValue('--bew-space-6')) || 24
      const height = rendererRect.height > 0 ? rendererRect.height : fallbackHeight
      if (rendererRect.width <= 0 && height <= 0) return null

      const centerY = rendererRect.top + height / 2 - containerRect.top
      const centerX = hasValidAvatar
        ? avatarRect!.left + avatarRect!.width / 2 - containerRect.left
        : rendererRect.left + 20 - containerRect.left
      const left = hasValidAvatar ? avatarRect!.left - containerRect.left : centerX - 12

      return {
        bottom: centerY,
        centerX,
        centerY,
        left,
        toggleY: centerY,
      }
    }

    if (!hasValidAvatar || !avatarRect) return null

    const footer = renderer.shadowRoot?.querySelector<HTMLElement>('#footer')
    const footerRect = footer?.getBoundingClientRect()
    const avatarBottom = avatarRect.bottom - containerRect.top
    const footerCenterY =
      footerRect && footerRect.height > 0
        ? footerRect.top + footerRect.height / 2 - containerRect.top
        : avatarBottom

    return {
      bottom: avatarBottom,
      centerX: avatarRect.left + avatarRect.width / 2 - containerRect.left,
      centerY: avatarRect.top + avatarRect.height / 2 - containerRect.top,
      left: avatarRect.left - containerRect.left,
      toggleY: Math.max(avatarBottom, footerCenterY),
    }
  }

  function getCommentReplyTreeThreadRoot(component: HTMLElement): ShadowRoot | null {
    const rootNode = component.getRootNode()
    if (
      !(rootNode instanceof ShadowRoot) ||
      rootNode.host.localName !== 'bili-comment-thread-renderer'
    )
      return null

    return rootNode
  }

  function getCommentReplyTreeRootRenderer(component: HTMLElement): HTMLElement | null {
    const threadRoot = getCommentReplyTreeThreadRoot(component)
    if (!threadRoot) return null

    return (
      threadRoot.querySelector<HTMLElement>('#comment') ??
      threadRoot.querySelector<HTMLElement>('bili-comment-renderer')
    )
  }

  function getCommentReplyTreeNodeKey(node: CommentReplyTreeNode): string {
    return node.rpid ? `reply:${node.rpid}` : `order:${node.originalOrder}`
  }

  /** 收起 parent 下 afterSibling 之后的全部同级评论 */
  function getCommentReplyTailCollapseKey(parentKey: string, afterSiblingKey: string): string {
    return `tail:${parentKey}:after:${afterSiblingKey}`
  }

  function removeCommentReplyTreeGuides(component: HTMLElement, replyContainer: HTMLElement) {
    replyContainer.querySelector(`#${COMMENT_REPLY_TREE_GUIDES_ID}`)?.remove()
    getCommentReplyTreeThreadRoot(component)
      ?.querySelector(`#${COMMENT_REPLY_TREE_GUIDES_ID}`)
      ?.remove()
  }

  function collectCommentReplyTailHiddenRenderers(
    state: CommentReplyTreeState,
    parentKey: string,
    siblings: CommentReplyTreeNode[],
    hiddenRenderers: Set<HTMLElement>,
  ) {
    let hideRemaining = false
    siblings.forEach((sibling, index) => {
      if (hideRemaining) {
        const markSubtree = (node: CommentReplyTreeNode) => {
          hiddenRenderers.add(node.renderer)
          node.children.forEach(markSubtree)
        }
        markSubtree(sibling)
        return
      }

      if (index >= siblings.length - 1) return

      const tailKey = getCommentReplyTailCollapseKey(parentKey, getCommentReplyTreeNodeKey(sibling))
      if (state.collapsedTailKeys.has(tailKey)) hideRemaining = true
    })
  }

  function updateCommentReplyTreeVisibility(
    component: HTMLElement,
    state: CommentReplyTreeState,
    orderedNodes: Array<{ depth: number; node: CommentReplyTreeNode }>,
    rootNodes: CommentReplyTreeNode[],
    collapseParentBody: boolean,
  ) {
    const hideDescendantsAtDepth: boolean[] = []
    const rootBranchCollapsed = state.collapsedNodeKeys.has(COMMENT_REPLY_TREE_ROOT_KEY)
    // 仅「收起主评论」模式才折叠父节点本体；「不收起主评论」只隐藏子回复
    getCommentReplyTreeRootRenderer(component)?.toggleAttribute(
      'data-bewly-comment-reply-collapsed',
      collapseParentBody && rootBranchCollapsed,
    )

    const hiddenByTail = new Set<HTMLElement>()
    collectCommentReplyTailHiddenRenderers(
      state,
      COMMENT_REPLY_TREE_ROOT_KEY,
      rootNodes,
      hiddenByTail,
    )
    orderedNodes.forEach(({ node }) => {
      if (node.children.length > 1)
        collectCommentReplyTailHiddenRenderers(
          state,
          getCommentReplyTreeNodeKey(node),
          node.children,
          hiddenByTail,
        )
    })

    orderedNodes.forEach(({ depth, node }) => {
      const hiddenByAncestor =
        depth === 0 ? rootBranchCollapsed : hideDescendantsAtDepth[depth - 1] === true
      const hiddenByAi = node.renderer.hasAttribute('data-bewly-ai-hidden')
      const hidden = hiddenByAncestor || hiddenByTail.has(node.renderer)
      const branchCollapsed = state.collapsedNodeKeys.has(getCommentReplyTreeNodeKey(node))
      const collapsedBody = !hidden && !hiddenByAi && collapseParentBody && branchCollapsed
      node.renderer.toggleAttribute('data-bewly-comment-reply-hidden', hidden)
      node.renderer.toggleAttribute('data-bewly-comment-reply-collapsed', collapsedBody)
      // 父分支收起或父回复被 AI 隐藏时一并隐藏子树，避免子回复浮空或残留引导线
      hideDescendantsAtDepth[depth] = hidden || hiddenByAi || branchCollapsed
      hideDescendantsAtDepth.length = depth + 1
    })
  }

  function toggleCommentReplyTreeBranch(
    component: HTMLElement,
    state: CommentReplyTreeState,
    branchKey: string,
  ) {
    if (state.collapsedNodeKeys.has(branchKey)) {
      state.collapsedNodeKeys.delete(branchKey)
    } else {
      invalidateCommentReplyPaginationLoading(component)
      state.collapsedNodeKeys.add(branchKey)
    }
    updateCommentReplyTree(component)
  }

  function toggleCommentReplyTreeTail(
    component: HTMLElement,
    state: CommentReplyTreeState,
    tailKey: string,
  ) {
    if (state.collapsedTailKeys.has(tailKey)) {
      state.collapsedTailKeys.delete(tailKey)
    } else {
      invalidateCommentReplyPaginationLoading(component)
      state.collapsedTailKeys.add(tailKey)
    }
    updateCommentReplyTree(component)
  }

  function createCommentReplyTreeTailElement(
    component: HTMLElement,
    state: CommentReplyTreeState,
    tail: CommentReplyTreeTailCollapse,
    toggleHitRadius: number,
    toggleNodeRadius: number,
  ): SVGGElement {
    const coordinate = formatCommentReplyGuideCoordinate
    const symbolHalfSize = toggleNodeRadius / 2
    const tailGroup = document.createElementNS(SVG_NAMESPACE, 'g')
    tailGroup.classList.add('bewly-comment-reply-tail')
    tailGroup.setAttribute('role', 'button')
    tailGroup.setAttribute('tabindex', '0')
    tailGroup.setAttribute('aria-expanded', String(!tail.collapsed))
    tailGroup.setAttribute('aria-label', getCommentReplyTailLabel(tail.collapsed))

    const nodeHitArea = document.createElementNS(SVG_NAMESPACE, 'circle')
    nodeHitArea.classList.add('bewly-comment-reply-tail__node-hit')
    nodeHitArea.setAttribute('cx', coordinate(tail.x))
    nodeHitArea.setAttribute('cy', coordinate(tail.y))
    nodeHitArea.setAttribute('r', coordinate(toggleHitRadius))
    tailGroup.appendChild(nodeHitArea)

    const focusRing = document.createElementNS(SVG_NAMESPACE, 'circle')
    focusRing.classList.add('bewly-comment-reply-tail__focus')
    focusRing.setAttribute('cx', coordinate(tail.x))
    focusRing.setAttribute('cy', coordinate(tail.y))
    focusRing.setAttribute('r', coordinate(toggleHitRadius - 2))
    tailGroup.appendChild(focusRing)

    const toggleNode = document.createElementNS(SVG_NAMESPACE, 'circle')
    toggleNode.classList.add('bewly-comment-reply-tail__node')
    toggleNode.setAttribute('cx', coordinate(tail.x))
    toggleNode.setAttribute('cy', coordinate(tail.y))
    toggleNode.setAttribute('r', coordinate(toggleNodeRadius))
    tailGroup.appendChild(toggleNode)

    const toggleSymbol = document.createElementNS(SVG_NAMESPACE, 'path')
    toggleSymbol.classList.add('bewly-comment-reply-tail__symbol')
    const horizontalSymbol = `M ${coordinate(tail.x - symbolHalfSize)} ${coordinate(tail.y)} H ${coordinate(tail.x + symbolHalfSize)}`
    const verticalSymbol = `M ${coordinate(tail.x)} ${coordinate(tail.y - symbolHalfSize)} V ${coordinate(tail.y + symbolHalfSize)}`
    toggleSymbol.setAttribute(
      'd',
      tail.collapsed ? `${horizontalSymbol} ${verticalSymbol}` : horizontalSymbol,
    )
    tailGroup.appendChild(toggleSymbol)

    const toggleTail = () => toggleCommentReplyTreeTail(component, state, tail.key)
    tailGroup.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      toggleTail()
    })
    tailGroup.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      toggleTail()
    })

    return tailGroup
  }

  function buildCommentReplyTreeTailCollapses(
    state: CommentReplyTreeState,
    parentKey: string,
    parentAnchor: CommentReplyAvatarAnchor,
    siblings: CommentReplyTreeNode[],
    avatarAnchorByNode: Map<CommentReplyTreeNode, CommentReplyAvatarAnchor>,
    toggleHitRadius: number,
  ): CommentReplyTreeTailCollapse[] {
    if (siblings.length < 2) return []

    let firstHiddenIndex = siblings.length
    for (let index = 0; index < siblings.length - 1; index += 1) {
      const tailKey = getCommentReplyTailCollapseKey(
        parentKey,
        getCommentReplyTreeNodeKey(siblings[index]),
      )
      if (state.collapsedTailKeys.has(tailKey)) {
        firstHiddenIndex = index + 1
        break
      }
    }

    const tails: CommentReplyTreeTailCollapse[] = []

    // 收起后按当前可见评论定位，旧的间隔可能已随子树折叠而消失。
    if (firstHiddenIndex < siblings.length) {
      const afterSibling = siblings[firstHiddenIndex - 1]
      const afterAnchor = avatarAnchorByNode.get(afterSibling)
      if (afterAnchor) {
        const key = getCommentReplyTailCollapseKey(
          parentKey,
          getCommentReplyTreeNodeKey(afterSibling),
        )
        const y = Math.max(afterAnchor.bottom + toggleHitRadius, afterAnchor.toggleY)
        tails.push({
          collapsed: true,
          hiddenCount: siblings.length - firstHiddenIndex,
          key,
          x: parentAnchor.centerX,
          y,
        })
      }
      return tails
    }

    // 未收起：在相邻平级评论之间放置收起后续控件
    for (let index = 0; index < siblings.length - 1; index += 1) {
      const current = siblings[index]
      const next = siblings[index + 1]
      const currentAnchor = avatarAnchorByNode.get(current)
      const nextAnchor = avatarAnchorByNode.get(next)
      if (!currentAnchor || !nextAnchor) continue

      const gap = nextAnchor.centerY - currentAnchor.centerY
      if (gap < toggleHitRadius * 2) continue

      const key = getCommentReplyTailCollapseKey(parentKey, getCommentReplyTreeNodeKey(current))
      const y = currentAnchor.centerY + gap / 2
      tails.push({
        collapsed: false,
        hiddenCount: siblings.length - index - 1,
        key,
        x: parentAnchor.centerX,
        y,
      })
    }

    return tails
  }

  function createCommentReplyTreeBranchElement(
    component: HTMLElement,
    state: CommentReplyTreeState,
    branch: CommentReplyTreeBranch,
    pathData: string,
    toggleHitRadius: number,
    toggleNodeRadius: number,
    toggleY: number,
  ): SVGGElement {
    const coordinate = formatCommentReplyGuideCoordinate
    const symbolHalfSize = toggleNodeRadius / 2
    const branchGroup = document.createElementNS(SVG_NAMESPACE, 'g')
    branchGroup.classList.add('bewly-comment-reply-branch')
    branchGroup.setAttribute('role', 'button')
    branchGroup.setAttribute('tabindex', '0')
    branchGroup.setAttribute('aria-expanded', String(!branch.collapsed))
    branchGroup.setAttribute('aria-label', getCommentReplyBranchLabel(branch.collapsed))

    const visiblePath = document.createElementNS(SVG_NAMESPACE, 'path')
    visiblePath.classList.add('bewly-comment-reply-branch__line')
    visiblePath.setAttribute('d', pathData)
    branchGroup.appendChild(visiblePath)

    const hitPath = document.createElementNS(SVG_NAMESPACE, 'path')
    hitPath.classList.add('bewly-comment-reply-branch__hit')
    hitPath.setAttribute('d', pathData)
    branchGroup.appendChild(hitPath)

    const nodeHitArea = document.createElementNS(SVG_NAMESPACE, 'circle')
    nodeHitArea.classList.add('bewly-comment-reply-branch__node-hit')
    nodeHitArea.setAttribute('cx', coordinate(branch.parentAnchor.centerX))
    nodeHitArea.setAttribute('cy', coordinate(toggleY))
    nodeHitArea.setAttribute('r', coordinate(toggleHitRadius))
    branchGroup.appendChild(nodeHitArea)

    const focusRing = document.createElementNS(SVG_NAMESPACE, 'circle')
    focusRing.classList.add('bewly-comment-reply-branch__focus')
    focusRing.setAttribute('cx', coordinate(branch.parentAnchor.centerX))
    focusRing.setAttribute('cy', coordinate(toggleY))
    focusRing.setAttribute('r', coordinate(toggleHitRadius - 2))
    branchGroup.appendChild(focusRing)

    const toggleNode = document.createElementNS(SVG_NAMESPACE, 'circle')
    toggleNode.classList.add('bewly-comment-reply-branch__node')
    toggleNode.setAttribute('cx', coordinate(branch.parentAnchor.centerX))
    toggleNode.setAttribute('cy', coordinate(toggleY))
    toggleNode.setAttribute('r', coordinate(toggleNodeRadius))
    branchGroup.appendChild(toggleNode)

    const toggleSymbol = document.createElementNS(SVG_NAMESPACE, 'path')
    toggleSymbol.classList.add('bewly-comment-reply-branch__symbol')
    const horizontalSymbol = `M ${coordinate(branch.parentAnchor.centerX - symbolHalfSize)} ${coordinate(toggleY)} H ${coordinate(branch.parentAnchor.centerX + symbolHalfSize)}`
    const verticalSymbol = `M ${coordinate(branch.parentAnchor.centerX)} ${coordinate(toggleY - symbolHalfSize)} V ${coordinate(toggleY + symbolHalfSize)}`
    toggleSymbol.setAttribute(
      'd',
      branch.collapsed ? `${horizontalSymbol} ${verticalSymbol}` : horizontalSymbol,
    )
    branchGroup.appendChild(toggleSymbol)

    // 仅「收起主评论」且父节点本体被折叠时显示昵称；「不收起主评论」父正文仍在，无需昵称
    if (branch.collapsed && branch.collapseParentBody) {
      const authorLabel = document.createElementNS(SVG_NAMESPACE, 'text')
      authorLabel.classList.add('bewly-comment-reply-branch__author')
      authorLabel.setAttribute('x', coordinate(branch.parentAnchor.centerX + toggleHitRadius + 4))
      authorLabel.setAttribute('y', coordinate(toggleY))
      authorLabel.setAttribute('dominant-baseline', 'middle')
      authorLabel.textContent = branch.parentAuthorName || '…'
      branchGroup.appendChild(authorLabel)
    }

    const toggleBranch = () => toggleCommentReplyTreeBranch(component, state, branch.key)
    branchGroup.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      toggleBranch()
    })
    branchGroup.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      toggleBranch()
    })

    return branchGroup
  }

  function isCommentReplyTreeNodeVisible(node: CommentReplyTreeNode): boolean {
    return (
      !node.renderer.hasAttribute('data-bewly-comment-reply-hidden') &&
      !node.renderer.hasAttribute('data-bewly-ai-hidden')
    )
  }

  function renderCommentReplyTreeGuides(
    component: HTMLElement,
    state: CommentReplyTreeState,
    replyContainer: HTMLElement,
    orderedNodes: Array<{ depth: number; node: CommentReplyTreeNode }>,
    rootNodes: CommentReplyTreeNode[],
    collapseParentBody: boolean,
  ) {
    const threadRoot = getCommentReplyTreeThreadRoot(component)
    if (
      threadRoot?.host instanceof HTMLElement &&
      threadRoot.host.hasAttribute('data-bewly-ai-hidden')
    ) {
      removeCommentReplyTreeGuides(component, replyContainer)
      return
    }
    // 属性挂在回复渲染器 host 上（CSS 用 :host([...]) 匹配），不是 #expander-contents
    const containerEnabled = component.hasAttribute(COMMENT_REPLY_CONTAINER_ATTRIBUTE)
    const replyRect = replyContainer.getBoundingClientRect()
    /*
     * 容器模式下引导线图层改挂在滚动容器内部：线条随内容一起滚动、由容器自身裁切，
     * 滚动时无需逐帧重算整棵树。坐标必须换算到滚动内容坐标系，否则线条会停在旧位置。
     */
    const origin: CommentReplyGuideOrigin = containerEnabled
      ? {
          height: replyRect.height,
          left: replyRect.left,
          top: replyRect.top - replyContainer.scrollTop,
          width: replyRect.width,
        }
      : threadRoot
        ? threadRoot.host.getBoundingClientRect()
        : replyRect
    const guideContainer: HTMLElement | ShadowRoot = containerEnabled
      ? replyContainer
      : (threadRoot ?? replyContainer)
    // 布局未就绪（宽度为 0 或高度异常小）时不画线，避免未展开/图片未加载时的错位
    if (origin.width <= 0 || origin.height <= 0) return

    if (threadRoot) {
      const threadStylePatch = COMMENT_SHADOW_STYLE_PATCHES['bili-comment-thread-renderer']
      ensureCommentShadowStyle(threadRoot, threadStylePatch.id, threadStylePatch.css)
    }

    const nodes = orderedNodes.map(({ node }) => node)
    const avatarAnchorByNode = new Map<CommentReplyTreeNode, CommentReplyAvatarAnchor>()
    let missingVisibleAvatar = false
    nodes.forEach((node) => {
      if (!isCommentReplyTreeNodeVisible(node)) return
      const anchor = getCommentReplyAvatarAnchor(node.renderer, origin)
      if (anchor) {
        avatarAnchorByNode.set(node, anchor)
        return
      }
      // 可见节点却拿不到锚点：多半是删除/屏蔽后的过渡节点或尚未完成布局。
      // 跳过该节点继续绘制其余分支，避免单个异常节点清空整棵树。
      missingVisibleAvatar = true
    })
    const retryLayout = () => {
      const retries = state.layoutRetryCount ?? 0
      if (retries >= 12) return
      state.layoutRetryCount = retries + 1
      scheduleCommentReplyTreeLayoutUpdate(component)
    }

    // 主评论锚点同样需要有效，否则根分支线会整体错位；容器模式不画根分支，无需校验
    if (threadRoot && !containerEnabled) {
      const mainRenderer = getCommentReplyTreeRootRenderer(component)
      if (mainRenderer && !getCommentReplyAvatarAnchor(mainRenderer, origin)) {
        retryLayout()
        return
      }
    }

    if (!missingVisibleAvatar) state.layoutRetryCount = 0

    const componentStyle = getComputedStyle(component)
    const branchRadius =
      Number.parseFloat(componentStyle.getPropertyValue('--bew-comment-reply-branch-radius')) || 12
    const toggleHitRadius =
      Number.parseFloat(componentStyle.getPropertyValue('--bew-space-3')) || 12
    const toggleNodeRadius =
      Number.parseFloat(componentStyle.getPropertyValue('--bew-radius-half')) || 6
    const branches: CommentReplyTreeBranch[] = []
    const tails: CommentReplyTreeTailCollapse[] = []

    const visibleRootNodes = rootNodes.filter(isCommentReplyTreeNodeVisible)
    const threadRootRenderer = getCommentReplyTreeRootRenderer(component)
    const rootBranchCollapsed = state.collapsedNodeKeys.has(COMMENT_REPLY_TREE_ROOT_KEY)
    /*
     * 容器模式下主评论位于滚动区上方，根分支的锚点、主干与 −/+ 都会落在
     * 滚动内容坐标系之外，既裁切又没法稳定对齐。这里直接不画主评论那条线，
     * 收起整层改用容器底边的原生「收起回复」。
     */
    const threadRootAnchor = containerEnabled
      ? null
      : threadRootRenderer
        ? getCommentReplyAvatarAnchor(threadRootRenderer, origin)
        : null
    // 分支收起后即使子回复全隐藏，也保留控件以便展开；若所有子回复均被 AI 隐藏则不再画空线
    if (threadRootAnchor && (visibleRootNodes.length > 0 || rootBranchCollapsed)) {
      let rootTrunkExtendY: number | undefined
      // 父分支未收起时，才在可见同级回复间提供「收起后续」
      if (!rootBranchCollapsed && visibleRootNodes.length > 1) {
        const rootTails = buildCommentReplyTreeTailCollapses(
          state,
          COMMENT_REPLY_TREE_ROOT_KEY,
          threadRootAnchor,
          visibleRootNodes,
          avatarAnchorByNode,
          toggleHitRadius,
        )
        tails.push(...rootTails)
        rootTrunkExtendY = rootTails.find((tail) => tail.collapsed)?.y
      }

      branches.push({
        childAnchors: visibleRootNodes
          .map((node) => avatarAnchorByNode.get(node))
          .filter((anchor): anchor is CommentReplyAvatarAnchor => Boolean(anchor))
          .filter((anchor) => anchor.left > threadRootAnchor.centerX),
        collapsed: rootBranchCollapsed,
        collapseParentBody,
        key: COMMENT_REPLY_TREE_ROOT_KEY,
        parentAnchor: threadRootAnchor,
        parentAuthorName: getCommentRendererAuthorName(threadRootRenderer),
        trunkExtendY: rootTrunkExtendY,
      })
    }

    nodes.forEach((node) => {
      if (!isCommentReplyTreeNodeVisible(node)) return

      let parentAnchor = avatarAnchorByNode.get(node)
      if (!parentAnchor) {
        // 折叠后可能首次未写入 map，再解析一次锚点
        const resolvedAnchor = getCommentReplyAvatarAnchor(node.renderer, origin)
        if (resolvedAnchor) {
          parentAnchor = resolvedAnchor
          avatarAnchorByNode.set(node, resolvedAnchor)
        }
      }
      if (!parentAnchor || node.children.length === 0) return

      const nodeBranchCollapsed = state.collapsedNodeKeys.has(getCommentReplyTreeNodeKey(node))
      const visibleChildren = node.children.filter(isCommentReplyTreeNodeVisible)
      if (visibleChildren.length === 0 && !nodeBranchCollapsed) return

      let nodeTrunkExtendY: number | undefined
      if (!nodeBranchCollapsed && visibleChildren.length > 1) {
        const nodeTails = buildCommentReplyTreeTailCollapses(
          state,
          getCommentReplyTreeNodeKey(node),
          parentAnchor,
          visibleChildren,
          avatarAnchorByNode,
          toggleHitRadius,
        )
        tails.push(...nodeTails)
        nodeTrunkExtendY = nodeTails.find((tail) => tail.collapsed)?.y
      }

      branches.push({
        childAnchors: visibleChildren
          .map((child) => avatarAnchorByNode.get(child))
          .filter((anchor): anchor is CommentReplyAvatarAnchor => Boolean(anchor))
          .filter((anchor) => anchor.left > parentAnchor.centerX),
        collapsed: nodeBranchCollapsed,
        collapseParentBody,
        key: getCommentReplyTreeNodeKey(node),
        parentAnchor,
        parentAuthorName: node.authorName ?? getCommentRendererAuthorName(node.renderer),
        trunkExtendY: nodeTrunkExtendY,
      })
    })

    const renderedBranches = branches
      .map((branch) => {
        const pathData = getCommentReplyBranchPath(branch, branchRadius, toggleHitRadius)
        if (!pathData) return null

        const toggleY = getCommentReplyBranchToggleY(branch, toggleHitRadius)
        return { branch, pathData, toggleY }
      })
      .filter(
        (
          entry,
        ): entry is {
          branch: CommentReplyTreeBranch
          pathData: string
          toggleY: number
        } => Boolean(entry),
      )
    if (renderedBranches.length === 0 && tails.length === 0) {
      if (missingVisibleAvatar) {
        // 新布局尚未具备足够锚点时保留上一帧，避免先清空线条再等待重试。
        retryLayout()
        return
      }
      // 布局有效但已经没有可绘制分支（例如最后一条回复被删除），清理旧线条。
      removeCommentReplyTreeGuides(component, replyContainer)
      return
    }

    const minimumX = Math.min(
      0,
      ...renderedBranches.map(({ branch }) => branch.parentAnchor.centerX - toggleHitRadius),
      ...tails.map((tail) => tail.x - toggleHitRadius),
    )
    const minimumY = Math.min(
      0,
      ...renderedBranches.map(({ branch, toggleY }) =>
        Math.min(branch.parentAnchor.bottom, toggleY - toggleHitRadius),
      ),
      ...tails.map((tail) => tail.y - toggleHitRadius),
    )
    const maximumY = Math.max(
      // 容器内只覆盖实际线条和控件。旧 SVG 会参与 scrollHeight 计算，
      // 以容器高度作为下限会让折叠后的图层持续撑住旧的滚动范围。
      containerEnabled ? 0 : origin.height,
      ...renderedBranches.flatMap(({ branch, toggleY }) => [
        branch.parentAnchor.centerY,
        branch.parentAnchor.bottom + toggleHitRadius * 2,
        toggleY + toggleHitRadius,
        ...branch.childAnchors.map((anchor) => anchor.centerY),
      ]),
      ...tails.map((tail) => tail.y + toggleHitRadius),
    )
    const layerWidth = Math.max(1, origin.width - minimumX)
    const layerHeight = Math.max(1, maximumY - minimumY)
    const guideLayer = document.createElementNS(SVG_NAMESPACE, 'svg')
    guideLayer.id = COMMENT_REPLY_TREE_GUIDES_ID
    guideLayer.classList.add('bewly-comment-reply-tree-guides')
    guideLayer.setAttribute('focusable', 'false')
    guideLayer.setAttribute('viewBox', `${minimumX} ${minimumY} ${layerWidth} ${layerHeight}`)
    guideLayer.setAttribute('preserveAspectRatio', 'none')
    guideLayer.style.left = `${minimumX}px`
    guideLayer.style.top = `${minimumY}px`
    guideLayer.style.right = 'auto'
    guideLayer.style.bottom = 'auto'
    guideLayer.style.width = `${layerWidth}px`
    guideLayer.style.height = `${layerHeight}px`

    renderedBranches.forEach(({ branch, pathData, toggleY }) => {
      guideLayer.appendChild(
        createCommentReplyTreeBranchElement(
          component,
          state,
          branch,
          pathData,
          toggleHitRadius,
          toggleNodeRadius,
          toggleY,
        ),
      )
    })
    tails.forEach((tail) => {
      guideLayer.appendChild(
        createCommentReplyTreeTailElement(
          component,
          state,
          tail,
          toggleHitRadius,
          toggleNodeRadius,
        ),
      )
    })
    // 只有新图层已完整创建后才替换旧图层；中途布局失败时旧线条仍可保留。
    removeCommentReplyTreeGuides(component, replyContainer)
    guideContainer.appendChild(guideLayer)
    if (missingVisibleAvatar) retryLayout()
  }

  function isCommentReplyRenderer(element: Element): element is HTMLElement {
    return (
      element.localName === 'bili-comment-reply-renderer' ||
      element.localName === 'bili-comment-renderer'
    )
  }

  /**
   * 线条模式下，有父级引导线的回复会隐藏正文前的「回复 @xxx :」
   * 实际 DOM：
   * <p id="contents">
   *   <span>回复 </span>
   *   <a data-type="mention">@用户</a>
   *   <span> : 正文...</span>
   * </p>
   */
  const REPLY_AT_PREFIX_WORD = /^(?:回复|回覆|Reply(?:\s+to)?)\s*$/i
  const REPLY_AT_PREFIX_SINGLE = /^(?:回复|回覆|Reply(?:\s+to)?)\s*[^\s:：]+\s*[:：]\s*/i
  const REPLY_AT_COLON_PREFIX = /^\s*[:：]\s*/

  function unwrapBewlyHiddenReplyAtPrefix(contents: HTMLElement) {
    // 还原被改写的正文 span（: 前缀拆分）
    contents.querySelectorAll<HTMLElement>('[data-bewly-reply-at-rest]').forEach((el) => {
      const original = el.dataset.bewlyReplyAtOriginal
      if (original !== undefined) el.textContent = original
      delete el.dataset.bewlyReplyAtRest
      delete el.dataset.bewlyReplyAtOriginal
    })

    contents.querySelectorAll('[data-bewly-hide-reply-at]').forEach((el) => {
      const parent = el.parentNode
      if (!parent) return
      while (el.firstChild) parent.insertBefore(el.firstChild, el)
      parent.removeChild(el)
    })
  }

  function wrapNodesAndHideReplyAtPrefix(nodes: Node[]) {
    if (nodes.length === 0) return

    const first = nodes[0]
    const parent = first.parentNode
    if (!parent) return

    const wrapper = document.createElement('span')
    wrapper.dataset.bewlyHideReplyAt = 'true'
    wrapper.style.display = 'none'
    parent.insertBefore(wrapper, first)
    nodes.forEach((node) => wrapper.appendChild(node))
  }

  function findFirstReplyAtTextNode(root: Node): Text | null {
    for (const node of Array.from(root.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        if ((node.textContent || '').trim()) return node as Text
        continue
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue
      const textNode = findFirstReplyAtTextNode(node)
      if (textNode) return textNode
    }
    return null
  }

  function hideSingleTextReplyAtPrefix(textNode: Text): boolean {
    const match = textNode.data.match(REPLY_AT_PREFIX_SINGLE)
    if (!match) return false

    const parent = textNode.parentNode
    if (!parent) return false

    const prefix = match[0]
    const rest = textNode.data.slice(prefix.length)
    const wrapper = document.createElement('span')
    wrapper.dataset.bewlyHideReplyAt = 'true'
    wrapper.style.display = 'none'
    wrapper.textContent = prefix

    if (rest) {
      const restNode = document.createTextNode(rest)
      parent.replaceChild(restNode, textNode)
      parent.insertBefore(wrapper, restNode)
    } else {
      parent.replaceChild(wrapper, textNode)
    }
    return true
  }

  function isReplyAtMentionElement(node: Node): node is HTMLElement {
    if (!(node instanceof HTMLElement)) return false
    if (node.getAttribute('data-type') === 'mention') return true
    if (node.localName === 'a' && (node.textContent || '').trim().startsWith('@')) return true
    return Boolean(node.querySelector?.('a[data-type="mention"], a[href*="space.bilibili.com"]'))
  }

  function hideLeadingReplyAtPrefixInContents(contents: HTMLElement) {
    if (contents.querySelector('[data-bewly-hide-reply-at], [data-bewly-reply-at-rest]')) {
      contents.querySelectorAll<HTMLElement>('[data-bewly-hide-reply-at]').forEach((el) => {
        el.style.display = 'none'
      })
      return
    }

    const nodes = Array.from(contents.childNodes).filter((node) => {
      if (node.nodeType === Node.TEXT_NODE) return Boolean((node.textContent || '').trim())
      return node.nodeType === Node.ELEMENT_NODE
    })
    if (nodes.length === 1) {
      const [onlyNode] = nodes
      if (onlyNode?.nodeType === Node.TEXT_NODE) {
        hideSingleTextReplyAtPrefix(onlyNode as Text)
      } else if (onlyNode instanceof HTMLElement) {
        const firstTextNode = findFirstReplyAtTextNode(onlyNode)
        if (firstTextNode) hideSingleTextReplyAtPrefix(firstTextNode)
      }
      return
    }
    if (nodes.length < 2) return

    const first = nodes[0]
    const second = nodes[1]
    const third = nodes[2] as Node | undefined

    // 主路径：<span>回复 </span><a data-type="mention">@xxx</a><span> : 正文</span>
    const firstText = (first.textContent || '').trimEnd()
    const isReplyWord = REPLY_AT_PREFIX_WORD.test(firstText)

    if (isReplyWord && isReplyAtMentionElement(second)) {
      const toHide: Node[] = [first, second]

      if (third && (third.nodeType === Node.ELEMENT_NODE || third.nodeType === Node.TEXT_NODE)) {
        const colonHost = third
        const colonText = colonHost.textContent || ''
        const colonMatch = colonText.match(REPLY_AT_COLON_PREFIX)
        if (colonMatch) {
          const prefix = colonMatch[0]
          const rest = colonText.slice(prefix.length)
          if (colonHost instanceof HTMLElement) {
            // 第三段常为 <span> : 正文</span>，只去掉冒号前缀
            colonHost.dataset.bewlyReplyAtRest = 'true'
            colonHost.dataset.bewlyReplyAtOriginal = colonText
            colonHost.textContent = rest
          } else if (colonHost.nodeType === Node.TEXT_NODE) {
            if (rest) {
              const hideColon = document.createTextNode(prefix)
              const restAfterColon = document.createTextNode(rest)
              const parent = colonHost.parentNode
              if (parent) {
                parent.replaceChild(restAfterColon, colonHost)
                parent.insertBefore(hideColon, restAfterColon)
                toHide.push(hideColon)
              }
            } else {
              toHide.push(colonHost)
            }
          }
        }
      }

      wrapNodesAndHideReplyAtPrefix(toHide)
      return
    }

    // 兼容单文本节点：回复 @name : 内容
    if (first.nodeType === Node.TEXT_NODE) {
      hideSingleTextReplyAtPrefix(first as Text)
    }
  }

  function findCommentRichTextContents(renderer: HTMLElement): HTMLElement[] {
    const root = renderer.shadowRoot
    if (!root) return []

    const richTexts = Array.from(root.querySelectorAll('bili-rich-text'))
    const contentsList: HTMLElement[] = []
    richTexts.forEach((richText) => {
      const contents = richText.shadowRoot?.querySelector<HTMLElement>('#contents')
      if (contents) contentsList.push(contents)
    })

    // 兼容未再套一层 shadow 的正文容器
    const directContents = root.querySelector<HTMLElement>('#content #contents, #contents')
    if (directContents && !contentsList.includes(directContents)) contentsList.push(directContents)

    return contentsList
  }

  const commentReplyAtPrefixObservers = new WeakMap<HTMLElement, MutationObserver>()

  function disconnectCommentReplyAtPrefixObserver(renderer: HTMLElement) {
    const observer = commentReplyAtPrefixObservers.get(renderer)
    if (!observer) return
    observer.disconnect()
    commentReplyAtPrefixObservers.delete(renderer)
  }

  function ensureCommentReplyAtPrefixObserver(renderer: HTMLElement) {
    // 每次重建，确保新挂载的 bili-rich-text shadow 也被监听到
    disconnectCommentReplyAtPrefixObserver(renderer)

    const observer = new MutationObserver(() => {
      if (!renderer.isConnected || !renderer.hasAttribute('data-bewly-hide-reply-at')) {
        disconnectCommentReplyAtPrefixObserver(renderer)
        return
      }
      // 富文本重绘后重新隐藏前缀（自身改 DOM 时若已处理会直接 return）
      applyCommentReplyAtPrefixHidden(renderer, true)
    })

    const observeTargets = new Set<Node>()
    if (renderer.shadowRoot) observeTargets.add(renderer.shadowRoot)
    findCommentRichTextContents(renderer).forEach((contents) => {
      observeTargets.add(contents)
      const root = contents.getRootNode()
      if (root instanceof ShadowRoot) observeTargets.add(root)
    })
    renderer.shadowRoot?.querySelectorAll('bili-rich-text').forEach((richText) => {
      if (richText.shadowRoot) observeTargets.add(richText.shadowRoot)
    })

    observeTargets.forEach((target) => {
      observer.observe(target, { childList: true, subtree: true, characterData: true })
    })
    commentReplyAtPrefixObservers.set(renderer, observer)
  }

  function applyCommentReplyAtPrefixHidden(renderer: HTMLElement, hidden: boolean) {
    findCommentRichTextContents(renderer).forEach((contents) => {
      if (!hidden) {
        unwrapBewlyHiddenReplyAtPrefix(contents)
        return
      }
      hideLeadingReplyAtPrefixInContents(contents)
    })
  }

  function setCommentReplyAtPrefixHidden(renderer: HTMLElement, hidden: boolean) {
    renderer.toggleAttribute('data-bewly-hide-reply-at', hidden)
    applyCommentReplyAtPrefixHidden(renderer, hidden)

    if (hidden) ensureCommentReplyAtPrefixObserver(renderer)
    else disconnectCommentReplyAtPrefixObserver(renderer)
  }

  const COMMENT_REPLY_OFFPAGE_PARENT_ID = 'bewly-reply-offpage-parent'
  const COMMENT_REPLY_OFFPAGE_PARENT_STYLE_ID = 'bewly-reply-offpage-parent-style'
  const COMMENT_REPLY_OFFPAGE_PARENT_CSS = `
    #${COMMENT_REPLY_OFFPAGE_PARENT_ID} {
      display: block;
      box-sizing: border-box;
      margin: 0 0 var(--bew-space-2, 8px);
      padding: 0;
      border: none;
      background: transparent;
      font-size: var(--bew-font-size-caption, 12px);
      line-height: var(--bew-line-height-caption, 16px);
      color: var(--bew-text-3, var(--text3, #9499a0));
    }

    #${COMMENT_REPLY_OFFPAGE_PARENT_ID} .bewly-reply-offpage-parent__head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--bew-space-1, 4px) var(--bew-space-2, 8px);
      margin: 0;
      font-weight: var(--bew-font-weight-regular, 400);
      color: var(--bew-text-3, var(--text3, #9499a0));
    }

    #${COMMENT_REPLY_OFFPAGE_PARENT_ID} .bewly-reply-offpage-parent__reply-word {
      flex: 0 0 auto;
    }

    #${COMMENT_REPLY_OFFPAGE_PARENT_ID} .bewly-reply-offpage-parent__at {
      flex: 0 1 auto;
      color: var(--bew-theme-color, #00a1d6);
      font-weight: var(--bew-font-weight-medium, 500);
      word-break: break-all;
    }

    #${COMMENT_REPLY_OFFPAGE_PARENT_ID} .bewly-reply-offpage-parent__badge {
      flex: 0 0 auto;
      padding: 0 var(--bew-space-1, 4px);
      border-radius: var(--bew-badge-radius, 9999px);
      border: 1px solid var(--bew-text-3, var(--text3, #9499a0));
      background: transparent;
      font-size: 11px;
      line-height: 16px;
      font-weight: var(--bew-font-weight-regular, 400);
      color: var(--bew-text-3, var(--text3, #9499a0));
    }

    /* 有正文缓存：仅文字下方浅色虚线，不拉满整行 */
    #${COMMENT_REPLY_OFFPAGE_PARENT_ID} .bewly-reply-offpage-parent__quote {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      margin: var(--bew-space-1, 4px) 0 0;
      padding: 0;
      border: none;
      background: transparent;
      overflow: hidden;
      font-weight: var(--bew-font-weight-regular, 400);
      color: var(--bew-text-3, var(--text3, #9499a0));
      word-break: break-word;
      text-decoration: underline;
      text-decoration-style: dashed;
      text-decoration-thickness: 1px;
      text-underline-offset: 3px;
      text-decoration-color: color-mix(in srgb, var(--bew-text-3, #9499a0) 45%, transparent);
    }

    #${COMMENT_REPLY_OFFPAGE_PARENT_ID}[data-mode="compact"] .bewly-reply-offpage-parent__quote {
      display: none;
    }
  `

  type CommentReplyOffpageParentMode = 'quote' | 'compact'

  /**
   * 直接父回复不在本页时的标注：
   * - 有正文缓存 → quote：带样式引用原正文
   * - 无正文但有父 rpid → compact：回复 + @昵称 + 不在本页
   * 父在本页时移除标注。
   */
  function updateCommentReplyOffpageParentLabel(
    renderer: HTMLElement,
    options: {
      authorName: string | null
      messageText: string | null
      parentRpid: string | null
      show: boolean
    },
  ) {
    const { authorName, messageText, parentRpid, show } = options
    const root = renderer.shadowRoot
    const fullQuote = messageText?.trim() || ''
    const mode: CommentReplyOffpageParentMode | null = !show
      ? null
      : fullQuote
        ? 'quote'
        : parentRpid
          ? 'compact'
          : null

    if (!root) {
      if (!mode) {
        delete renderer.dataset.bewlyParentOffpage
        delete renderer.dataset.bewlyParentAuthor
        delete renderer.dataset.bewlyParentRpid
      }
      return
    }

    let label = root.querySelector<HTMLElement>(`#${COMMENT_REPLY_OFFPAGE_PARENT_ID}`)

    if (!mode) {
      label?.remove()
      delete renderer.dataset.bewlyParentOffpage
      delete renderer.dataset.bewlyParentAuthor
      delete renderer.dataset.bewlyParentRpid
      return
    }

    renderer.dataset.bewlyParentOffpage = mode
    if (authorName) renderer.dataset.bewlyParentAuthor = authorName
    else delete renderer.dataset.bewlyParentAuthor
    if (parentRpid) renderer.dataset.bewlyParentRpid = parentRpid
    else delete renderer.dataset.bewlyParentRpid

    ensureCommentShadowStyle(
      root,
      COMMENT_REPLY_OFFPAGE_PARENT_STYLE_ID,
      COMMENT_REPLY_OFFPAGE_PARENT_CSS,
    )

    if (!label) {
      label = document.createElement('div')
      label.id = COMMENT_REPLY_OFFPAGE_PARENT_ID
      label.innerHTML = [
        '<div class="bewly-reply-offpage-parent__head">',
        '<span class="bewly-reply-offpage-parent__reply-word"></span>',
        '<span class="bewly-reply-offpage-parent__at"></span>',
        '<span class="bewly-reply-offpage-parent__badge"></span>',
        '</div>',
        '<div class="bewly-reply-offpage-parent__quote"></div>',
      ].join('')
      const richText = root.querySelector('bili-rich-text')
      const body = root.querySelector('#body') ?? root.querySelector('#main')
      if (richText?.parentElement) richText.parentElement.insertBefore(label, richText)
      else if (body) body.insertAdjacentElement('afterbegin', label)
      else root.appendChild(label)
    }

    label.dataset.mode = mode

    const language = currentSettings?.language || 'cmn-CN'
    const replyWord =
      language === 'en'
        ? 'Reply to'
        : language === 'cmn-TW' || language === 'jyut'
          ? '回覆'
          : '回复'
    const badgeText =
      language === 'en'
        ? 'off-page'
        : language === 'cmn-TW'
          ? '不在本頁'
          : language === 'jyut'
            ? '唔喺呢頁'
            : '不在本页'
    // compact 无昵称时仍展示 @ 占位，避免只剩「回复 / 不在本页」语义不清
    const atText = authorName ? `@${authorName}` : '@…'

    const replyWordEl = label.querySelector<HTMLElement>('.bewly-reply-offpage-parent__reply-word')
    const atEl = label.querySelector<HTMLElement>('.bewly-reply-offpage-parent__at')
    const badgeEl = label.querySelector<HTMLElement>('.bewly-reply-offpage-parent__badge')
    const quoteEl = label.querySelector<HTMLElement>('.bewly-reply-offpage-parent__quote')

    if (replyWordEl) replyWordEl.textContent = replyWord
    if (atEl) atEl.textContent = atText
    if (badgeEl) badgeEl.textContent = badgeText

    if (quoteEl) {
      if (mode === 'quote') {
        quoteEl.textContent = truncateReplyMessageSnippet(fullQuote)
        quoteEl.hidden = false
      } else {
        quoteEl.textContent = ''
        quoteEl.hidden = true
      }
    }

    const tooltipHead = authorName
      ? getCommentReplyOffpageParentLabel(authorName)
      : `${replyWord} ${atText} · ${badgeText}`
    label.setAttribute(
      'title',
      mode === 'quote' && fullQuote ? `${tooltipHead}\n${fullQuote}` : tooltipHead,
    )
  }

  function clearCommentReplyOffpageParentLabel(renderer: HTMLElement) {
    updateCommentReplyOffpageParentLabel(renderer, {
      authorName: null,
      messageText: null,
      parentRpid: null,
      show: false,
    })
  }

  /**
   * 给回复设置视觉顺序，并在结构可识别时同步调整 DOM 顺序。
   *
   * `bili-comment-replies-renderer` 的列表由 keyed repeat 渲染。回复 host
   * 两侧的注释节点是 repeat 的边界；以前通过 insertBefore 只移动 host 会把
   * host 与边界拆开，下一次列表更新时 Lit 会把旧节点再插入一次。
   *
   * 只用 flex order 时视觉顺序与 DOM 顺序不一致，跨多条回复拖选/复制会按
   * DOM 顺序跳过子回复（#1327）。因此按 repeat 自身移动 part 的方式，把
   * 「边界注释 + host + 边界注释」整段移动；识别不到边界时只保留 flex order。
   */
  function setCommentReplyRendererOrder(
    currentRenderers: HTMLElement[],
    orderedRenderers: HTMLElement[],
    replyContainer?: HTMLElement,
  ): boolean {
    const orderByRenderer = new Map(
      orderedRenderers.map((renderer, index) => [renderer, index] as const),
    )
    currentRenderers.forEach((renderer) => {
      const order = orderByRenderer.get(renderer)
      if (order === undefined) renderer.style.removeProperty('--bew-comment-reply-order')
      else renderer.style.setProperty('--bew-comment-reply-order', String(order))
    })
    return replyContainer ? moveCommentReplyRendererNodes(replyContainer, orderedRenderers) : false
  }

  function isLitRepeatItemMarker(node: Node | null): node is Comment {
    return node?.nodeType === Node.COMMENT_NODE && (node as Comment).data === ''
  }

  /** repeat 的每一项是 `<!----> host <!---->`；缺失父评占位不属于任何 part。 */
  function getCommentReplyRendererNodeGroup(renderer: HTMLElement): Node[] | null {
    if (!isCommentReplyRenderer(renderer)) return [renderer]

    const start = renderer.previousSibling
    const end = renderer.nextSibling
    return isLitRepeatItemMarker(start) && isLitRepeatItemMarker(end)
      ? [start, renderer, end]
      : null
  }

  /** 返回是否实际移动了节点，调用方据此丢弃自身引起的 childList 记录。 */
  function moveCommentReplyRendererNodes(
    replyContainer: HTMLElement,
    orderedRenderers: HTMLElement[],
  ): boolean {
    const groups: Node[][] = []
    const litGroupStarts = new Set<Node>()
    for (const renderer of orderedRenderers) {
      if (renderer.parentNode !== replyContainer) return false
      const group = getCommentReplyRendererNodeGroup(renderer)
      if (!group) return false
      if (isCommentReplyRenderer(renderer)) litGroupStarts.add(group[0])
      groups.push(group)
    }

    // 仅当全部 Lit repeat 回复位于同一个连续 repeat 区块内时才同步 DOM 顺序；
    // 存在 #fold 或 this.list + this.newItems 等多区块边界时退回纯 flex order，
    // 避免把节点跨过 #fold 或 repeat 边界搬入另一区块破坏 Lit 渲染。
    const insertion = findSingleRepeatBlockInsertionReference(
      Array.from(replyContainer.childNodes),
      groups,
      litGroupStarts,
    )
    if (!insertion) return false
    let reference: Node | null = insertion.reference

    let moved = false
    for (let index = groups.length - 1; index >= 0; index--) {
      const group = groups[index]
      if (group[group.length - 1].nextSibling !== reference) {
        group.forEach((node) => replyContainer.insertBefore(node, reference))
        moved = true
      }
      reference = group[0]
    }
    return moved
  }

  function getCommentReplyTreeLayoutKey(replyRenderers: HTMLElement[]): string {
    return replyRenderers
      .map((renderer, index) => {
        const rpid = getReplyRpid(getCommentReplyData(renderer))
        return rpid ? `r:${rpid}` : `i:${index}`
      })
      .join('|')
  }

  /** 缺失父评也占据真实树节点；相同父 ID 共用占位，加载到原评论后移除。 */
  function addMissingCommentReplyTreeParents(
    nodes: CommentReplyTreeNode[],
    metaByRpid: Map<string, CommentReplyTreeCachedMeta>,
    replyContainer: HTMLElement,
  ) {
    const nodeByRpid = new Map(nodes.filter((node) => node.rpid).map((node) => [node.rpid!, node]))
    const existing = new Map(
      Array.from(replyContainer.querySelectorAll<HTMLElement>('.bewly-comment-missing-parent')).map(
        (renderer) => [renderer.dataset.parentRpid!, renderer],
      ),
    )
    const retained = new Set<string>()
    const language = currentSettings?.language || 'cmn-CN'
    const labels: Record<string, string> = {
      en: 'Comment not on this page or unavailable',
      'cmn-TW': '評論不在本頁或已遺失',
      jyut: '留言唔喺呢一頁或已遺失',
      'cmn-CN': '评论不在本页或已丢失',
    }
    // 新增的占位也继续补齐已知父链；ID 去重同时阻止循环缓存无限扩展。
    for (let index = 0; index < nodes.length; index++) {
      const child = nodes[index]
      const rpid = child.parentRpid
      if (
        isCommentReplyTreeRootParent(rpid, child.rootRpid, child.rpid) ||
        !rpid ||
        nodeByRpid.has(rpid)
      )
        continue

      const meta = metaByRpid.get(rpid)
      const authorName =
        meta?.authorName ?? getReplyAtAuthorFromMessage(getCommentReplyData(child.renderer))
      let renderer = existing.get(rpid)
      if (!renderer) {
        renderer = document.createElement('div')
        renderer.className = 'bewly-comment-missing-parent'
        renderer.dataset.parentRpid = rpid
        const body = document.createElement('div')
        body.className = 'bewly-comment-missing-parent__body'
        const avatar = document.createElement('span')
        avatar.className = 'bewly-comment-missing-parent__avatar'
        avatar.textContent = '?'
        avatar.setAttribute('aria-hidden', 'true')
        const text = document.createElement('span')
        text.className = 'bewly-comment-missing-parent__text'
        body.append(avatar, text)
        renderer.append(body)
      }
      const label = labels[language] ?? labels['cmn-CN']
      const text = renderer.querySelector<HTMLElement>('.bewly-comment-missing-parent__text')!
      // 缓存已提供原正文时直接载入父评论，不能仍标记为「不在本页」。
      const content = `${authorName ? `@${authorName} · ` : ''}${meta?.messageText || label}`
      if (text.textContent !== content) text.textContent = content
      renderer.toggleAttribute('data-cached', Boolean(meta?.messageText))
      const avatar = renderer.querySelector<HTMLElement>('.bewly-comment-missing-parent__avatar')!
      const avatarUrl =
        typeof meta?.avatarUrl === 'string' && /^(?:https?:)?\/\//.test(meta.avatarUrl)
          ? meta.avatarUrl
          : null
      if (meta?.messageText && avatarUrl) {
        let image = avatar.querySelector('img')
        if (!image) {
          image = document.createElement('img')
          image.alt = ''
          avatar.replaceChildren(image)
        }
        if (image.getAttribute('src') !== avatarUrl) image.setAttribute('src', avatarUrl)
      } else {
        const avatarText = meta?.messageText ? authorName?.slice(0, 1) || '·' : '?'
        if (avatar.textContent !== avatarText) avatar.textContent = avatarText
      }
      if (renderer.parentElement !== replyContainer) replyContainer.append(renderer)
      retained.add(rpid)
      const parent: CommentReplyTreeNode = {
        authorName,
        renderer,
        rpid,
        parentRpid: meta?.parentRpid ?? null,
        rootRpid: meta?.rootRpid ?? child.rootRpid,
        ctime: meta?.ctime ?? child.ctime,
        originalOrder: child.originalOrder,
        children: [],
        directParentVisible: true,
        directParentAuthorName: null,
        directParentMessageText: null,
      }
      nodeByRpid.set(rpid, parent)
      nodes.push(parent)
    }
    existing.forEach((renderer, rpid) => {
      if (!retained.has(rpid)) renderer.remove()
    })
  }

  function buildCommentReplyTreeOrder(
    nodes: CommentReplyTreeNode[],
    metaByRpid: Map<string, CommentReplyTreeCachedMeta> = new Map(),
  ): Array<{
    depth: number
    node: CommentReplyTreeNode
  }> {
    const nodeByRpid = new Map<string, CommentReplyTreeNode>()
    nodes.forEach((node) => {
      if (node.rpid && !nodeByRpid.has(node.rpid)) nodeByRpid.set(node.rpid, node)
    })

    const rootNodes: CommentReplyTreeNode[] = []
    nodes.forEach((node) => {
      // 当前页没有直接父节点时，沿缓存的 parent 链挂到最近可见祖先
      const resolved = resolveCommentReplyTreeParentNode(node, nodeByRpid, metaByRpid)
      node.directParentVisible = resolved.directParentVisible
      node.directParentAuthorName = resolved.directParentAuthorName
      node.directParentMessageText = resolved.directParentMessageText
      // 父评昵称未缓存时，从子评正文「回复 @xxx」回退
      if (!node.directParentAuthorName && node.parentRpid && !node.directParentVisible) {
        const replyItem = getCommentReplyData(node.renderer)
        node.directParentAuthorName = getReplyAtAuthorFromMessage(replyItem)
      }
      if (resolved.visualParent) resolved.visualParent.children.push(node)
      else rootNodes.push(node)
    })

    rootNodes.sort(compareCommentReplyTreeNodes)
    nodes.forEach((node) => node.children.sort(compareCommentReplyTreeNodes))

    // Keep every branch contiguous: parent first, then its time-ordered children.
    const orderedNodes: Array<{ depth: number; node: CommentReplyTreeNode }> = []
    const visitedRenderers = new Set<HTMLElement>()
    const visitNode = (node: CommentReplyTreeNode, depth: number) => {
      if (visitedRenderers.has(node.renderer)) return

      visitedRenderers.add(node.renderer)
      orderedNodes.push({ node, depth: Math.min(depth, MAX_COMMENT_REPLY_TREE_DEPTH) })
      node.children.forEach((child) => visitNode(child, depth + 1))
    }

    rootNodes.forEach((node) => visitNode(node, 0))
    // 兜底遍历循环引用等没有根的分支，确保每个渲染器都恰好处理一次。
    nodes
      .filter((node) => !visitedRenderers.has(node.renderer))
      .sort(compareCommentReplyTreeNodes)
      .forEach((node) => visitNode(node, 0))

    return orderedNodes
  }

  function updateCommentReplyTree(component: any) {
    pendingCommentReplyTreeLayoutUpdates.delete(component)
    const root = component?.shadowRoot as ShadowRoot | null | undefined
    if (!root) return

    commentRepliesRenderers.add(component)
    const treeMode = getCommentReplyTreeMode()
    const paginationEnabled = isCommentReplyLoadMoreEnabled()
    if (commentReplyPaginationModeStates.get(component) !== paginationEnabled) {
      commentReplyPaginationModeStates.set(component, paginationEnabled)
      component.requestUpdate?.()
    }
    if (!paginationEnabled) {
      clearCommentReplyPaginationState(component, true)
    }
    updateCommentReplyPaginationHead(component)
    const existingState = commentReplyTreeStates.get(component)
    const paginationState = commentReplyPaginationStates.get(component)
    const pageCache = getCommentReplyPageCache(component)
    if (pageCache) rememberCommentReplyPages(component, pageCache)
    if (treeMode === null && !existingState?.enabled) {
      component.removeAttribute('data-bewly-comment-reply-tree')
      applyCommentReplyContainer(component, false)
      return
    }

    const replyContainer = root.querySelector<HTMLElement>('#expander-contents')
    if (!replyContainer) return

    // 在原生「点击查看」旁补充快捷入口；进入分页后改由 paginationItems
    // 提供同一个动作项。控件只在登录且「更多」模式下显示。
    updateCommentReplyExpandAllControl(component)

    const replyRenderers = Array.from(replyContainer.children).filter(isCommentReplyRenderer)
    const state = getCommentReplyTreeState(component)
    // 分页缓存中的其他页不会出现在当前 DOM，但其中的 parent/root 关系
    // 仍应参与树解析，避免切页后出现「评论不在本页或已丢失」的空占位。
    paginationState?.pages.forEach((page) => cacheCommentReplyTreeMetaList(state, page))
    getCommentReplyInvisibleIds(component).forEach((rpid) => state.replyMetaByRpid.delete(rpid))
    replyRenderers.forEach((renderer) => getCommentReplyOriginalOrder(state, renderer))

    // 批量加载时，回复节点本身会先后经历 data、用户信息、IP 标签等多次
    // 更新。节点集合没有变化时无需反复重画整棵树；等新页挂载或批量结束
    // 后再统一计算，避免现有评论随每个 IP 标签的到达而来回缩进。
    const expandAllLoading = Boolean(paginationState?.expandAllLoading)
    const layoutKey = expandAllLoading ? getCommentReplyTreeLayoutKey(replyRenderers) : ''
    if (
      treeMode !== null &&
      expandAllLoading &&
      state.enabled &&
      paginationState?.expandAllLayoutKey === layoutKey
    ) {
      updateCommentReplyExpandAllControl(component)
      return
    }
    if (paginationState)
      paginationState.expandAllLayoutKey = expandAllLoading ? layoutKey : undefined

    const enabled = treeMode !== null
    const showGuides = treeMode === 'lineCollapseMain' || treeMode === 'lineKeepMain'
    // true：收起时折叠所有父节点本体；false：收起时父节点保持显示，仅隐藏子回复
    const collapseParentBody = treeMode === 'lineCollapseMain'
    const containerEnabled = enabled && isCommentReplyContainerEnabled()
    component.toggleAttribute('data-bewly-comment-reply-tree', enabled)
    applyCommentReplyContainer(component, containerEnabled)
    /*
     * 容器模式不再绘制主评论那条线，根分支的 −/+ 也就没有入口。
     * 必须在应用可见性之前复位，否则此前收起过的楼层会一直隐藏且无法展开。
     */
    if (containerEnabled) {
      state.collapsedNodeKeys.delete(COMMENT_REPLY_TREE_ROOT_KEY)
      // 根级「收起后续」也失去了展开入口；保留分支内部仍可操作的折叠。
      const rootTailPrefix = getCommentReplyTailCollapseKey(COMMENT_REPLY_TREE_ROOT_KEY, '')
      for (const key of state.collapsedTailKeys) {
        if (key.startsWith(rootTailPrefix)) {
          state.collapsedTailKeys.delete(key)
        }
      }
    }

    if (!enabled) {
      disconnectCommentReplyTreeResizeObserver(state)
      component.style.removeProperty('--bew-comment-reply-indent-step')
      removeCommentReplyTreeGuides(component, replyContainer)
      replyContainer
        .querySelectorAll('.bewly-comment-missing-parent')
        .forEach((node) => node.remove())
      state.collapsedNodeKeys.clear()
      state.collapsedTailKeys.clear()
      if (state.enabled) {
        const originalOrder = [...replyRenderers].sort(
          (a, b) => getCommentReplyOriginalOrder(state, a) - getCommentReplyOriginalOrder(state, b),
        )
        setCommentReplyRendererOrder(replyRenderers, originalOrder, replyContainer)
      }

      replyRenderers.forEach((replyRenderer) => {
        delete replyRenderer.dataset.bewlyCommentReplyDepth
        delete replyRenderer.dataset.bewlyCommentReplyHidden
        delete replyRenderer.dataset.bewlyCommentReplyCollapsed
        replyRenderer.style.removeProperty('--bew-comment-reply-indent')
        replyRenderer.style.removeProperty('--bew-comment-reply-order')
        setCommentReplyAtPrefixHidden(replyRenderer, false)
        clearCommentReplyOffpageParentLabel(replyRenderer)
      })
      delete getCommentReplyTreeRootRenderer(component)?.dataset.bewlyCommentReplyCollapsed
      state.enabled = false
      return
    }

    // 仅缩进模式关闭全部折叠
    if (!showGuides) {
      state.collapsedNodeKeys.clear()
      state.collapsedTailKeys.clear()
    }

    observeCommentReplyTreeLayout(component, state, replyContainer)

    const nodes: CommentReplyTreeNode[] = replyRenderers.map((replyRenderer) => {
      const replyItem = getCommentReplyData(replyRenderer)
      // 同步 data + DOM 正文进缓存，翻页后仍可引用父评摘要
      const fromDomMessage = getCommentRendererMessageText(replyRenderer)
      const cachedMeta = cacheCommentReplyTreeMeta(state.replyMetaByRpid, replyItem, {
        messageText: fromDomMessage,
      })
      const rpid = getReplyRpid(replyItem) ?? null
      // 当前页 data 偶发缺字段时回退到跨页缓存
      const parentRpid = getReplyParentRpid(replyItem) ?? cachedMeta?.parentRpid ?? null
      const rootRpid = getReplyRootRpid(replyItem) ?? cachedMeta?.rootRpid ?? null
      return {
        authorName: getReplyAuthorName(replyItem) ?? cachedMeta?.authorName ?? null,
        renderer: replyRenderer,
        rpid,
        parentRpid: isCommentReplyTreeRootParent(parentRpid, rootRpid, rpid) ? null : parentRpid,
        rootRpid,
        ctime: getCommentReplyCtime(replyItem) ?? cachedMeta?.ctime ?? null,
        originalOrder: getCommentReplyOriginalOrder(state, replyRenderer),
        children: [],
        directParentVisible: true,
        directParentAuthorName: null,
        directParentMessageText: null,
      }
    })

    // DOM 兜底数据也可能来自已隐藏的回复。
    getCommentReplyInvisibleIds(component).forEach((rpid) => state.replyMetaByRpid.delete(rpid))
    addMissingCommentReplyTreeParents(nodes, state.replyMetaByRpid, replyContainer)
    const orderedNodes = buildCommentReplyTreeOrder(nodes, state.replyMetaByRpid)
    const rootNodes = orderedNodes.filter(({ depth }) => depth === 0).map(({ node }) => node)
    if (expandAllLoading && paginationState && paginationState.frozenTreeIndentStep === undefined) {
      // 按最大支持深度预留空间，保证后续页出现更深层回复时也不需要
      // 重新缩放已有节点；批量结束后再恢复正常的自适应计算。
      paginationState.frozenTreeIndentStep = getCommentReplyTreeIndentStep(
        replyContainer,
        orderedNodes,
        MAX_COMMENT_REPLY_TREE_DEPTH,
      )
    }
    const indentStep =
      expandAllLoading && paginationState?.frozenTreeIndentStep !== undefined
        ? paginationState.frozenTreeIndentStep
        : getCommentReplyTreeIndentStep(replyContainer, orderedNodes)
    component.style.setProperty('--bew-comment-reply-indent-step', `${indentStep}px`)
    orderedNodes.forEach(({ depth, node }) => {
      node.renderer.dataset.bewlyCommentReplyDepth = String(depth)
      node.renderer.style.setProperty('--bew-comment-reply-indent', getCommentReplyIndent(depth))
    })
    updateCommentReplyTreeVisibility(component, state, orderedNodes, rootNodes, collapseParentBody)
    const movedReplyNodes = setCommentReplyRendererOrder(
      nodes.map((node) => node.renderer),
      orderedNodes.map(({ node }) => node.renderer),
      replyContainer,
    )
    // 本次重排已基于当前 DOM 完成，丢弃自身移动产生的记录，避免多排一帧。
    if (movedReplyNodes) state.replyContainerMutationObserver?.takeRecords()
    // 父节点展示：
    // - 直接父在本页：引导线/缩进表达层级；线条模式隐藏正文「回复 @xxx」
    // - 直接父不在本页且有正文缓存：引用卡展示原正文
    // - 直接父不在本页无正文但有 parent rpid：紧凑「回复 @… + 不在本页」
    orderedNodes.forEach(({ node }) => {
      const parentOffpage = Boolean(node.parentRpid && !node.directParentVisible)
      const hasCachedBody = Boolean(node.directParentMessageText?.trim())
      // 有正文缓存 或 仅有离页父 ID 都展示我们的标注
      const showOffpageLabel = Boolean(parentOffpage && (hasCachedBody || node.parentRpid))
      // 展示自有标注时隐藏原生前缀，避免「回复 @」重复
      const hideNativePrefix = showOffpageLabel ? true : showGuides && !parentOffpage
      setCommentReplyAtPrefixHidden(node.renderer, hideNativePrefix)
      updateCommentReplyOffpageParentLabel(node.renderer, {
        authorName: node.directParentAuthorName,
        messageText: node.directParentMessageText,
        parentRpid: node.parentRpid,
        show: showOffpageLabel,
      })
    })
    if (showGuides) {
      renderCommentReplyTreeGuides(
        component,
        state,
        replyContainer,
        orderedNodes,
        rootNodes,
        collapseParentBody,
      )
    } else {
      removeCommentReplyTreeGuides(component, replyContainer)
    }
    syncCommentReplyFooterStuckState(component, replyContainer)
    updateCommentReplyExpandAllControl(component)
    state.enabled = true
  }

  function refreshCommentReplyTrees() {
    commentRepliesRenderers.forEach((component) => {
      if (!component?.isConnected) {
        // 原生收起可能暂时移除同一组件实例，保留其已加载页。
        suspendCommentReplyPaginationForNativeCollapse(component, true)
        clearCommentReplyTreeState(component)
        return
      }

      updateCommentReplyTree(component)
    })
  }

  /**
   * 带 #reply{rpid} 的深链会触发 B 站：滚动定位、展开楼中楼、高亮目标评论。
   * 这些步骤常在我们首次画线之后才完成，导致线条错位。在结算窗口内多次重算。
   */
  const COMMENT_REPLY_DEEP_LINK_RE = /#reply(\d+)/i
  const commentReplyDeepLinkSettleTimers: number[] = []
  let commentReplyDeepLinkScrollUntil = 0
  let commentReplyDeepLinkScrollScheduled = false

  function getCommentReplyDeepLinkId(): string | null {
    const match = location.hash.match(COMMENT_REPLY_DEEP_LINK_RE)
    return match?.[1] ?? null
  }

  function clearCommentReplyDeepLinkSettlement() {
    while (commentReplyDeepLinkSettleTimers.length > 0) {
      const timer = commentReplyDeepLinkSettleTimers.pop()
      if (timer !== undefined) window.clearTimeout(timer)
    }
    commentReplyDeepLinkScrollUntil = 0
  }

  function scheduleCommentReplyDeepLinkSettlement(reason: 'immediate' | 'hash' = 'hash') {
    if (!getCommentReplyDeepLinkId() || getCommentReplyTreeMode() === null) return

    // 单条回复的更新已经按楼层调度，不再因此重绘全页所有回复树。
    if (commentReplyDeepLinkSettleTimers.length > 0 && reason !== 'immediate') {
      return
    }

    clearCommentReplyDeepLinkSettlement()
    // 覆盖：首屏渲染、展开楼中楼、滚动动画、高亮样式、图片解码
    const delays =
      reason === 'immediate'
        ? [0, 50, 120, 280, 500, 900, 1500, 2500, 4000]
        : [0, 100, 300, 600, 1000, 1800, 3000, 5000]
    commentReplyDeepLinkScrollUntil = Date.now() + Math.max(...delays) + 500

    delays.forEach((delay) => {
      const timer = window.setTimeout(() => {
        // 深链结算时允许更多锚点重试
        commentRepliesRenderers.forEach((component) => {
          const state = commentReplyTreeStates.get(component)
          if (state) state.layoutRetryCount = 0
        })
        refreshCommentReplyTrees()
      }, delay)
      commentReplyDeepLinkSettleTimers.push(timer)
    })
  }

  function onCommentReplyDeepLinkScrollOrResize() {
    if (
      Date.now() > commentReplyDeepLinkScrollUntil ||
      !getCommentReplyDeepLinkId() ||
      getCommentReplyTreeMode() === null
    ) {
      return
    }
    if (commentReplyDeepLinkScrollScheduled) return
    commentReplyDeepLinkScrollScheduled = true
    requestAnimationFrame(() => {
      commentReplyDeepLinkScrollScheduled = false
      refreshCommentReplyTrees()
    })
  }

  window.addEventListener('hashchange', () => {
    clearCommentReplyDeepLinkSettlement()
    if (getCommentReplyDeepLinkId()) scheduleCommentReplyDeepLinkSettlement('hash')
  })
  window.addEventListener('scroll', onCommentReplyDeepLinkScrollOrResize, {
    passive: true,
    capture: true,
  })
  window.addEventListener('resize', onCommentReplyDeepLinkScrollOrResize, { passive: true })
  // 部分浏览器滚动结束事件
  window.addEventListener('scrollend', onCommentReplyDeepLinkScrollOrResize, {
    passive: true,
    capture: true,
  } as AddEventListenerOptions)

  if (getCommentReplyDeepLinkId()) scheduleCommentReplyDeepLinkSettlement('immediate')

  function cacheRootReplyAuthor(replyItem: any) {
    const replyRpid = getReplyRpid(replyItem)
    const rootRpid = getReplyRootRpid(replyItem)
    const authorMid = getReplyMemberMid(replyItem)
    if (!replyRpid || !authorMid) return

    const isRootReply = !rootRpid || rootRpid === '0' || rootRpid === replyRpid
    if (!isRootReply) return

    const threadRootKey = getThreadRootKey(replyItem, replyRpid)
    rootReplyAuthorByThread.set(threadRootKey, authorMid)
  }

  function tryResolveRootAuthorFromDom(replyItem: any, rootRpid: string): string | null {
    const rootReplyElements = document.querySelectorAll('bili-comment-user-info')
    for (let i = 0; i < rootReplyElements.length; i += 1) {
      const component = rootReplyElements[i] as any
      const data = component?.data
      if (!data) continue

      const dataRpid = getReplyRpid(data)
      if (dataRpid !== rootRpid) continue

      const rootAuthorMid = getReplyMemberMid(data)
      if (rootAuthorMid) return rootAuthorMid
    }

    return null
  }

  function isSubReplyByRootAuthor(replyItem: any): boolean {
    const rootRpid = getReplyRootRpid(replyItem)
    if (!rootRpid || rootRpid === '0') return false

    const authorMid = getReplyMemberMid(replyItem)
    if (!authorMid) return false

    const threadRootKey = getThreadRootKey(replyItem, rootRpid)
    let rootAuthorMid = rootReplyAuthorByThread.get(threadRootKey)
    if (!rootAuthorMid) {
      rootAuthorMid = tryResolveRootAuthorFromDom(replyItem, rootRpid) ?? undefined
      if (rootAuthorMid) rootReplyAuthorByThread.set(threadRootKey, rootAuthorMid)
    }

    return rootAuthorMid === authorMid
  }

  function updateInfoElement(
    root: ShadowRoot | null | undefined,
    id: string,
    shouldShow: boolean,
    text: any,
    anchor: Element | null | undefined,
  ): HTMLElement | null {
    if (!root) return null

    let element = root.querySelector<HTMLElement>(`#${id}`)

    if (!shouldShow || !anchor) {
      if (element) element.remove()
      return null
    }

    if (!element) {
      element = document.createElement('div')
      element.id = id
      anchor.insertAdjacentElement('afterend', element)
    }

    // 原生评论和动态预览共用性别图标；保密或未知性别不显示。
    if (id === 'sex') {
      const icon = getCommentSexIcon(String(text))
      if (!icon) {
        element.remove()
        return null
      }
      element.style.cssText =
        'display: inline-flex; align-items: center; margin-left: 4px; vertical-align: middle;'
      element.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="${icon.color}" style="display: block;"><path d="${icon.path}"/></svg>`
    }
    // 如果是IP地理位置元素，使用Tag样式显示
    else if (id === 'location') {
      // 批量加载楼中楼时 user-info 会多次异步更新；固定标签的最小宽度，
      // 并避免每次更新都重写 style/text，减少 IP 标签造成的横向抖动。
      if (element.dataset.bewlyLocationStyled !== 'true') {
        element.style.cssText =
          'display: inline-block; min-width: 3em; box-sizing: border-box; margin-left: 4px; padding: 1px 4px; font-size: 11px; color: var(--bew-ip-tag-text); background-color: var(--bew-ip-tag-bg); border-radius: 3px; text-align: center; vertical-align: middle; line-height: 1.4;'
        element.dataset.bewlyLocationStyled = 'true'
      }
      const locationText = String(text)
      if (element.textContent !== locationText) element.textContent = locationText
    }
    // 楼主标签使用主题色，明暗模式由主题变量自动适配
    else if (id === 'host-tag') {
      element.style.cssText = `display: inline-block; margin-left: 4px; padding: 1px 4px; font-size: 11px; font-weight: 500; color: var(--bew-theme-color); background-color: var(--bew-theme-color-10); border-radius: 3px; vertical-align: middle; line-height: 1.4;`
      element.textContent = String(text)
    } else {
      element.textContent = String(text)
    }

    return element
  }

  const commentAiFilter = createNativeCommentAiFilterController({
    pageT,
    extractMeta: (renderer) =>
      extractNativeCommentMeta(renderer, renderer.localName === 'bili-comment-reply-renderer'),
    onLayoutChanged: (renderer) => {
      const repliesRenderer =
        findCommentRepliesRendererHost(renderer) ?? findCommentThreadRepliesRenderer(renderer)
      if (repliesRenderer) scheduleCommentReplyTreeLayoutUpdate(repliesRenderer)
    },
  })

  function readCookieDedeUserId(): string {
    try {
      const match = document.cookie.match(/(?:^|;\s*)DedeUserID=([1-9]\d*)(?:;|$)/)
      return match?.[1] ?? ''
    } catch {
      return ''
    }
  }

  function findEnclosingBiliComments(element: HTMLElement): any | null {
    let current: Node | null = element
    for (let depth = 0; depth < 12 && current; depth += 1) {
      const rootNode: Node | undefined = current.getRootNode?.()
      if (!(rootNode instanceof ShadowRoot) || !(rootNode.host instanceof HTMLElement)) break
      const host: HTMLElement = rootNode.host
      if (host.localName === 'bili-comments') return host
      current = host
    }
    return null
  }

  function getBiliCommentsElementOid(biliComments: any): string {
    if (!biliComments) return ''
    const directOid = normalizePositiveMid(biliComments.oid ?? biliComments.data?.oid)
    if (directOid) return directOid
    const params =
      typeof biliComments.getAttribute === 'function'
        ? biliComments.getAttribute('data-params')
        : null
    const paramOid = typeof params === 'string' ? params.split(',')[1]?.trim() : ''
    return normalizePositiveMid(paramOid)
  }

  function resolveNativeUpperMid(
    component: HTMLElement,
    data: any,
    biliComments: any,
    commentOid: string | null,
  ): string {
    const normalizedCommentOid = normalizePositiveMid(commentOid)

    // 1. 优先读取所属 bili-comments 评论组件持有的 upperMid，校验 oid 防止 SPA 切视频残留。
    if (biliComments) {
      const commentsOid = getBiliCommentsElementOid(biliComments)
      const oidMatches =
        !normalizedCommentOid || !commentsOid || normalizedCommentOid === commentsOid
      if (oidMatches) {
        const candidates = [
          biliComments.upperMid,
          biliComments.upper?.mid,
          biliComments.data?.upper?.mid,
          biliComments.apiData?.upper?.mid,
          biliComments.pub?.mid,
          biliComments.userProfile?.upperMid,
        ]
        for (const candidate of candidates) {
          const mid = normalizePositiveMid(candidate)
          if (mid) return mid
        }
      }
    }

    // 2. 尝试当前节点或其数据上的 upper 字段。
    const localCandidates = [
      data?.upper?.mid,
      (component as any)?.upperMid,
      (component.shadowRoot?.querySelector('bili-comment-user-info') as any)?.upperMid,
    ]
    for (const candidate of localCandidates) {
      const mid = normalizePositiveMid(candidate)
      if (mid) return mid
    }

    // 3. 回退到原站 __INITIAL_STATE__，仅在与当前评论 oid 或 URL 严格匹配时采信，避免 SPA 串视频。
    try {
      const initialState = (window as any).__INITIAL_STATE__
      const videoData = initialState?.videoData
      if (videoData && typeof videoData === 'object') {
        const stateAid = normalizePositiveMid(videoData.aid)
        const stateBvid = typeof videoData.bvid === 'string' ? videoData.bvid : ''
        const videoMatched =
          (normalizedCommentOid && stateAid && normalizedCommentOid === stateAid) ||
          (!normalizedCommentOid && stateBvid && location.pathname.includes(stateBvid))
        if (videoMatched) {
          const upMid =
            normalizePositiveMid(initialState?.upData?.mid) ||
            normalizePositiveMid(videoData.owner?.mid)
          if (upMid) return upMid
        }
      }

      const detail = initialState?.detail
      if (detail && typeof detail === 'object') {
        const detailOid = normalizePositiveMid(detail.basic?.comment_id_str)
        const detailId = typeof detail.id_str === 'string' ? detail.id_str : ''
        const opusMatched =
          (normalizedCommentOid && detailOid && normalizedCommentOid === detailOid) ||
          (detailId && location.pathname.includes(detailId))
        if (opusMatched) {
          const authorModule = Array.isArray(detail.modules)
            ? detail.modules.find((mod: any) => mod?.module_author?.mid)
            : null
          const opusUpMid =
            normalizePositiveMid(authorModule?.module_author?.mid) ||
            normalizePositiveMid(detail.basic?.uid)
          if (opusUpMid) return opusUpMid
        }
      }
    } catch {
      // 忽略异常页面状态
    }

    return ''
  }

  function getRawCommentMessageText(replyItem: any): string | null {
    if (!replyItem || typeof replyItem !== 'object') return null
    const candidates = [
      replyItem?.content?.message,
      replyItem?.content?.text,
      replyItem?.message,
      replyItem?.text,
    ]
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
    }
    return null
  }

  function extractNativeCommentMeta(component: HTMLElement, isReplyHint: boolean) {
    const data = getCommentReplyData(component)
    const rpid = getReplyRpid(data)
    if (!rpid) return null

    const isReply = isReplyHint || Boolean(findCommentRepliesRendererHost(component))
    // 保留原始正文，由 commentStaticFilter.normalizeCommentBodyText 按 isReply 精确剥离「回复 @xxx :」前缀。
    const text =
      getRawCommentMessageText(data) ??
      getReplyMessageText(data) ??
      getCommentRendererMessageText(component) ??
      ''
    const author = getReplyAuthorName(data) ?? getCommentRendererAuthorName(component) ?? undefined
    if (!text.trim() && !author) return null

    const userInfo = component.shadowRoot?.querySelector('bili-comment-user-info') as any
    const rawMid =
      getReplyMemberMid(data) ??
      toIdString(data?.mid) ??
      getReplyMemberMid(userInfo?.data) ??
      toIdString(userInfo?.data?.mid)
    const authorMid = normalizePositiveMid(rawMid)
    const isInvalidExplicitMid = rawMid !== null && rawMid !== '' && !authorMid

    const commentOid = getReplyOid(data)
    const biliComments = findEnclosingBiliComments(component)
    const upperMid = resolveNativeUpperMid(component, data, biliComments, commentOid)
    const currentUserMid = readCookieDedeUserId()

    let isUp = false
    if (!isInvalidExplicitMid) {
      if (authorMid && upperMid) {
        // 有可靠作者 MID 与 UP MID 时严格按 ID 比对，避免异步渲染 UP 标签漏判或 DOM 复用残留误判。
        isUp = authorMid === upperMid
      } else {
        const uiRpid = getReplyRpid(userInfo?.data)
        const uiMid = normalizePositiveMid(getReplyMemberMid(userInfo?.data))
        const userInfoMatchesComment =
          (!uiRpid || uiRpid === rpid) && (!authorMid || !uiMid || uiMid === authorMid)
        if (userInfoMatchesComment) {
          isUp = Boolean(userInfo?.shadowRoot?.querySelector('#user-up'))
        }
      }
    }

    const isSelf = Boolean(authorMid && currentUserMid && authorMid === currentUserMid)
    const isTop = Boolean(
      data?.reply_control?.is_up_top || component.shadowRoot?.querySelector('#top'),
    )
    const upLiked = Boolean(data?.up_action?.like || data?.reply_control?.up_like)
    const hasPictures = Boolean(
      (Array.isArray(data?.content?.pictures) && data.content.pictures.length > 0) ||
      component.shadowRoot?.querySelector('bili-comment-pictures-renderer'),
    )
    return {
      rpid,
      text,
      author,
      isReply,
      isUp,
      isSelf,
      isTop,
      upLiked,
      likeCount: typeof data?.like === 'number' ? data.like : undefined,
      hasPictures,
    }
  }

  let lastObservedUserMid = readCookieDedeUserId()
  const handleUserIdentityCheck = () => {
    const nextUserMid = readCookieDedeUserId()
    if (nextUserMid !== lastObservedUserMid) {
      lastObservedUserMid = nextUserMid
      commentAiFilter.refreshMetaAndExemptions()
    }
  }
  window.addEventListener('focus', handleUserIdentityCheck)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) handleUserIdentityCheck()
  })

  let lastAiFilterPath = `${location.pathname}${location.search}`
  const handleAiFilterRouteCheck = () => {
    const nextPath = `${location.pathname}${location.search}`
    if (nextPath !== lastAiFilterPath) {
      lastAiFilterPath = nextPath
      commentAiFilter.onNavigation()
    }
  }
  // 页面钩子先发事件，再调用原生 history 方法；本轮结束后才能读到新地址。
  const scheduleAiFilterRouteCheck = () => queueMicrotask(handleAiFilterRouteCheck)
  window.addEventListener('pushstate', scheduleAiFilterRouteCheck)
  window.addEventListener('replacestate', scheduleAiFilterRouteCheck)
  window.addEventListener('popstate', handleAiFilterRouteCheck)

  if (window.customElements) {
    const patchCommentCustomElement = (name: string, classConstructor: unknown) => {
      if (typeof classConstructor !== 'function') return

      if (name === 'bili-comments') {
        patchBiliCommentsLifecycle(classConstructor)
        return
      }

      if (name === 'bili-comment-rich-textarea') {
        patchCommentRichTextareaLifecycle(classConstructor)
        return
      }

      if (name === 'bili-comment-replies-renderer') {
        patchCommentReplyPaginationPrototype(classConstructor)
        patchCommentRepliesRendererDisconnect(classConstructor)
      }

      if (name === 'bili-comment-action-buttons-renderer') {
        try {
          patchCommentComponentUpdate(name, classConstructor, (component) => {
            const root = component.shadowRoot
            const stylePatch = COMMENT_SHADOW_STYLE_PATCHES[name]
            if (root && stylePatch) ensureCommentShadowStyle(root, stylePatch.id, stylePatch.css)
            syncRenderedCommentReplyInteraction(component)
          })
        } catch (error) {
          console.warn(`[BewlyCat] Failed to patch ${name}.`, error)
        }
        return
      }

      const shadowStylePatch = COMMENT_SHADOW_STYLE_PATCHES[name]
      if (shadowStylePatch) {
        try {
          patchCommentComponentUpdate(
            name,
            classConstructor,
            (component) => {
              const root = component.shadowRoot
              if (!root) return

              ensureCommentShadowStyle(root, shadowStylePatch.id, shadowStylePatch.css)
              if (name === 'bili-comments-header-renderer') {
                commentAiFilter.observeHeader(component)
              }
              if (name === 'bili-comment-box') {
                const checkboxPatch = COMMENT_SHADOW_STYLE_PATCHES['bili-checkbox']
                if (checkboxPatch) {
                  root.querySelectorAll('bili-checkbox').forEach((checkbox: Element) => {
                    if (checkbox.shadowRoot)
                      ensureCommentShadowStyle(
                        checkbox.shadowRoot,
                        checkboxPatch.id,
                        checkboxPatch.css,
                      )
                  })
                }
              }
              if (name === 'bili-comment-renderer') {
                commentAiFilter.observeRenderer(component)
              }
              if (name === 'bili-comment-thread-renderer') {
                if (commentAiFilter.isEnabled()) {
                  const rootComment = root.querySelector(
                    '#comment, bili-comment-renderer',
                  ) as HTMLElement | null
                  if (rootComment) commentAiFilter.observeRenderer(rootComment)
                }
                // 删除/屏蔽回复可能让楼层组件整体重绘，之前挂在其 shadow root
                // 内的 SVG 线条会随渲染结果一并被移除；重绘完成后从当前回复容器恢复。
                const repliesRenderer = root.querySelector(
                  'bili-comment-replies-renderer',
                ) as HTMLElement | null
                if (repliesRenderer) {
                  scheduleCommentReplyTreeLayoutUpdate(repliesRenderer)
                  if (getCommentReplyDeepLinkId()) scheduleCommentReplyDeepLinkSettlement('hash')
                }
              } else if (name === 'bili-comment-replies-renderer') {
                patchMountedCommentSpinners(root)
                scheduleCommentReplyTreeLayoutUpdate(component)
                // 深链目标楼中楼刚挂载/更新时再结算一次
                if (getCommentReplyDeepLinkId()) scheduleCommentReplyDeepLinkSettlement('hash')
              } else if (name === 'bili-comment-box') {
                updateWidescreenCommentEmojiOverflow(component, root)
              } else if (name === 'bili-comment-reply-renderer') {
                commentAiFilter.observeRenderer(component)
                const rootNode = component.getRootNode?.()
                const repliesRenderer = rootNode instanceof ShadowRoot ? rootNode.host : null
                if (repliesRenderer?.localName === 'bili-comment-replies-renderer') {
                  scheduleCommentReplyTreeLayoutUpdate(repliesRenderer)
                  if (getCommentReplyDeepLinkId()) scheduleCommentReplyDeepLinkSettlement('hash')
                }
              }
            },
            name === 'bili-comments-spinner' ? { immediate: true } : undefined,
          )
          if (name === 'bili-comments-spinner') patchMountedCommentSpinners()
        } catch (error) {
          console.warn(`[BewlyCat] Failed to patch ${name}.`, error)
        }
        return
      }

      // 处理评论区图片组件
      if (name === 'bili-comment-pictures-renderer') {
        try {
          patchCommentComponentUpdate(name, classConstructor, (component) => {
            const root = component.shadowRoot
            if (!root) return

            // 根据设置决定是否修复图片长宽比问题
            if (currentSettings?.adjustCommentImageHeight) {
              // 非1:1图片（非flex布局）保持宽度，高度按实际比例自适应
              const content = root.querySelector('#content')
              if (content && !content.classList.contains('flex')) {
                const images = content.querySelectorAll('img')
                images.forEach((img: HTMLImageElement) => {
                  // 移除固定的 height 属性，让图片按实际比例显示
                  img.removeAttribute('height')
                  img.style.height = 'auto'
                })
              }
            }

            // 图片组件位于主评论的嵌套 shadow DOM 中，图片尺寸变化不一定能
            // 通过回复容器的 ResizeObserver 传递出来；样式调整后主动重算树线。
            const repliesRenderer = findCommentThreadRepliesRenderer(component)
            if (repliesRenderer) scheduleCommentReplyTreeLayoutUpdate(repliesRenderer)
          })
        } catch (error) {
          console.warn(`[BewlyCat] Failed to patch ${name}.`, error)
        }
        return
      }

      // 处理评论用户信息组件
      if (name === 'bili-comment-user-info') {
        try {
          patchCommentComponentUpdate(name, classConstructor, (component) => {
            const root = component.shadowRoot
            if (!root) return

            // 找到用户名元素
            const userNameEl = root.querySelector('#user-name')
            if (!userNameEl) return

            cacheRootReplyAuthor(component.data)

            // 楼中楼 user-info 先于/并行于 replies 树更新时也写入关系缓存，避免跨页丢 parent
            const repliesRenderer = findCommentRepliesRendererHost(component)
            if (repliesRenderer && component.data && getCommentReplyTreeMode() !== null)
              cacheCommentReplyTreeMeta(
                getCommentReplyTreeState(repliesRenderer).replyMetaByRpid,
                component.data,
              )

            // 显示性别
            const sexString = getSexString(component.data)
            const shouldShowSex = Boolean(currentSettings?.showSex && sexString)
            const sexEl = updateInfoElement(root, 'sex', shouldShowSex, sexString, userNameEl)

            // 在楼中楼里给最外层楼主的回复添加标识
            const shouldShowHostTag = Boolean(
              currentSettings?.showCommentHostTag && isSubReplyByRootAuthor(component.data),
            )
            const hostAnchor = sexEl ?? userNameEl
            const hostEl = updateInfoElement(
              root,
              'host-tag',
              shouldShowHostTag,
              getHostTagText(),
              hostAnchor,
            )

            // 显示IP地理位置
            const locationString = getLocationString(component.data)
            const shouldShowLocation = Boolean(currentSettings?.showIPLocation && locationString)
            const locationAnchor = hostEl ?? sexEl ?? userNameEl
            updateInfoElement(root, 'location', shouldShowLocation, locationString, locationAnchor)

            // user-info 晚于父级 comment-renderer 拿到 data 时补触发一次 AI 评论注册。
            const hostRoot = component.getRootNode?.()
            const hostRenderer = hostRoot instanceof ShadowRoot ? hostRoot.host : null
            if (
              hostRenderer instanceof HTMLElement &&
              (hostRenderer.localName === 'bili-comment-renderer' ||
                hostRenderer.localName === 'bili-comment-reply-renderer')
            ) {
              commentAiFilter.observeRenderer(hostRenderer)
            }
          })
        } catch (error) {
          console.warn(`[BewlyCat] Failed to patch ${name}.`, error)
        }
      }
    }

    // 补丁异常只能影响 BewlyCat 自身增强，不能抛进 B 站的组件注册流程，
    // 否则调用方脚本会在 define 处中断，评论、懒加载等后续初始化随之失效。
    const safePatchCommentCustomElement = (name: string, classConstructor: unknown) => {
      try {
        patchCommentCustomElement(name, classConstructor)
      } catch (error) {
        console.warn(`[BewlyCat] Failed to patch ${name}.`, error)
      }
    }

    try {
      const { define: originalDefine } = window.customElements
      window.customElements.define = new Proxy(originalDefine, {
        apply: (target, thisArg, args) => {
          const [name, classConstructor] = args
          if (typeof name === 'string') safePatchCommentCustomElement(name, classConstructor)
          return Reflect.apply(target, thisArg, args)
        },
      })
    } catch (error) {
      console.warn('[BewlyCat] Failed to hook customElements.define.', error)
    }

    // document_start 仍可能晚于页面内联脚本；回补已经注册的评论组件。
    const commentElementNames = new Set([
      ...Object.keys(COMMENT_SHADOW_STYLE_PATCHES),
      'bili-comments',
      'bili-comment-rich-textarea',
      'bili-comment-action-buttons-renderer',
      'bili-comment-reply-renderer',
      'bili-comment-pictures-renderer',
      'bili-comment-user-info',
    ])
    for (const name of commentElementNames)
      safePatchCommentCustomElement(name, window.customElements.get(name))
  }

  // 添加消息监听器
  window.addEventListener('message', (event) => {
    // 确保消息来源是插件环境
    if (event.source !== window) return

    if (!event.data || typeof event.data !== 'object' || Array.isArray(event.data)) return

    const { type, data } = event.data

    // 处理来自插件环境的消息
    if (type === 'BEWLY_SETTINGS_UPDATE') {
      const pageSettings = createPageSettingsPayload(data)
      if (!pageSettings) return

      const isFirstTime = !settingsReady
      const previous = currentSettings
      currentSettings = pageSettings
      if (
        !previous ||
        previous.localLoudnessEnabled !== pageSettings.localLoudnessEnabled ||
        previous.localLoudnessTarget !== pageSettings.localLoudnessTarget ||
        previous.localLoudnessStrength !== pageSettings.localLoudnessStrength
      ) {
        localLoudness?.update({
          enabled: pageSettings.localLoudnessEnabled,
          target: pageSettings.localLoudnessTarget,
          strength: pageSettings.localLoudnessStrength / 100,
        })
      }
      localLoudness?.setAudioDelayEnabled(pageSettings.audioDelayEnabled)
      preventMobileRedirectEnabled = pageSettings.preventMobileRedirect
      if (pageSettings.observeTripleRequests) installTripleRequestHooks()
      settingsReady = true
      commentAiFilter.updateSettings(
        {
          enabled: pageSettings.enableCommentAiFilter,
          autoScan: pageSettings.commentAiFilterAutoScan,
          displayMode: pageSettings.commentAiFilterDisplayMode,
          includeReplies: pageSettings.commentAiFilterIncludeReplies,
          batchSize: pageSettings.commentAiFilterBatchSize,
          staticEnabled: pageSettings.enableCommentStaticFilter,
          staticDisplayMode: pageSettings.commentStaticFilterDisplayMode,
          staticIncludeReplies: pageSettings.commentStaticFilterIncludeReplies,
          staticPresets: pageSettings.commentStaticFilterPresets,
          staticRules: pageSettings.commentStaticFilterRules,
        },
        previous?.language !== pageSettings.language,
      )
      if (
        !previous ||
        previous.language !== pageSettings.language ||
        previous.enableCommentReplyTreeDisplay !== pageSettings.enableCommentReplyTreeDisplay ||
        previous.commentReplyTreeMode !== pageSettings.commentReplyTreeMode ||
        previous.commentReplyPaginationMode !== pageSettings.commentReplyPaginationMode ||
        previous.enableCommentReplyTreeContainer !== pageSettings.enableCommentReplyTreeContainer ||
        previous.commentReplyTreeContainerHeight !== pageSettings.commentReplyTreeContainerHeight
      ) {
        refreshCommentReplyTrees()
        if (getCommentReplyTreeMode() === null) clearCommentReplyDeepLinkSettlement()
        // 设置就绪后 B 站可能才开始 #reply 定位/展开
        if (getCommentReplyDeepLinkId())
          scheduleCommentReplyDeepLinkSettlement(isFirstTime ? 'immediate' : 'hash')
      }
      resolveSettingsReady?.()
      resolveSettingsReady = null
    }
  })

  // 请求初始设置
  window.postMessage(
    {
      type: 'BEWLY_REQUEST_SETTINGS',
    },
    window.location.origin,
  )

  function getFetchInputUrl(input: RequestInfo | URL): string {
    if (typeof input === 'string') return input
    if (input instanceof URL) return input.href
    return input.url
  }

  function isSearchResultFetch(input: RequestInfo | URL): boolean {
    if (window.location.hostname !== 'search.bilibili.com') return false

    try {
      const requestUrl = new URL(getFetchInputUrl(input), window.location.href)
      return (
        requestUrl.hostname === 'api.bilibili.com' && isSearchResultApiPath(requestUrl.pathname)
      )
    } catch {
      return false
    }
  }

  let originalFetch: typeof window.fetch | undefined
  let tripleRequestHooksInstalled = false

  function fetchWithSearchSettings(thisArg: unknown, input: RequestInfo | URL, init?: RequestInit) {
    if (!currentSettings?.depersonalizeSearchResults)
      return originalFetch!.call(thisArg, input, init)

    const newInit: RequestInit = {
      ...init,
      credentials: 'omit',
    }

    if (input instanceof Request) return originalFetch!.call(thisArg, new Request(input, newInit))

    return originalFetch!.call(thisArg, input, newInit)
  }

  // 一键三连成功后通知插件环境，由其按收藏夹整理规则同步到对应收藏夹。
  const TRIPLE_API_PATH = '/x/web-interface/archive/like/triple'

  function isTripleRequestUrl(url: string): boolean {
    try {
      const requestUrl = new URL(url, window.location.href)
      return requestUrl.hostname === 'api.bilibili.com' && requestUrl.pathname === TRIPLE_API_PATH
    } catch {
      return false
    }
  }

  function readTripleTarget(body: unknown): { aid?: number; bvid?: string } {
    let params: URLSearchParams | null = null
    if (typeof body === 'string') {
      params = new URLSearchParams(body)
    } else if (body instanceof URLSearchParams) {
      params = body
    } else if (body instanceof FormData) {
      const formParams = new URLSearchParams()
      body.forEach((value, key) => {
        if (typeof value === 'string') formParams.append(key, value)
      })
      params = formParams
    }

    const aid = Number(params?.get('aid') || 0)
    const bvid = params?.get('bvid') || ''
    return {
      aid: Number.isSafeInteger(aid) && aid > 0 ? aid : undefined,
      bvid: bvid || undefined,
    }
  }

  function notifyTripleResult(response: unknown, body: unknown) {
    const result = response as { code?: number; data?: { fav?: boolean } } | null
    if (result?.code !== 0 || !result.data?.fav) return
    window.postMessage(
      { type: 'BEWLY_VIDEO_TRIPLE', ...readTripleTarget(body) },
      window.location.origin,
    )
  }

  function observeTripleFetch(response: Promise<Response>, init?: RequestInit) {
    void response
      .then((res) => res.clone().json())
      .then((data) => notifyTripleResult(data, init?.body))
      .catch(() => {})
    return response
  }

  function isTripleFetch(input: RequestInfo | URL): boolean {
    try {
      return tripleRequestHooksInstalled && isTripleRequestUrl(getFetchInputUrl(input))
    } catch {
      return false
    }
  }

  // 只在确有需要的页面或设置下改写 fetch/XHR，减少与 B 站及其他插件的
  // 请求拦截叠加；包装层自身的判断失败时直接走原始请求。
  function installFetchHook() {
    if (originalFetch) return
    originalFetch = window.fetch
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      if (isTripleFetch(input))
        return observeTripleFetch(originalFetch!.call(this, input, init), init)
      if (isSearchResultFetch(input) && !settingsReady) {
        return settingsReadyPromise.then(() => {
          return fetchWithSearchSettings(this, input, init)
        })
      }
      if (isSearchResultFetch(input)) return fetchWithSearchSettings(this, input, init)
      return originalFetch!.call(this, input, init)
    }
  }

  function installTripleRequestHooks() {
    if (tripleRequestHooksInstalled) return
    tripleRequestHooksInstalled = true
    installFetchHook()

    const originalXhrOpen = XMLHttpRequest.prototype.open
    const originalXhrSend = XMLHttpRequest.prototype.send
    const tripleXhrs = new WeakSet<XMLHttpRequest>()

    XMLHttpRequest.prototype.open = function (
      this: XMLHttpRequest,
      ...args: Parameters<XMLHttpRequest['open']>
    ) {
      try {
        if (isTripleRequestUrl(String(args[1]))) tripleXhrs.add(this)
        else tripleXhrs.delete(this)
      } catch {}
      return (originalXhrOpen as (...openArgs: Parameters<XMLHttpRequest['open']>) => void).apply(
        this,
        args,
      )
    } as XMLHttpRequest['open']

    XMLHttpRequest.prototype.send = function (
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) {
      if (tripleXhrs.has(this)) {
        this.addEventListener(
          'load',
          () => {
            try {
              const response =
                this.responseType === 'json'
                  ? this.response
                  : this.responseType === '' || this.responseType === 'text'
                    ? JSON.parse(this.responseText)
                    : null
              notifyTripleResult(response, body)
            } catch {}
          },
          { once: true },
        )
      }
      return originalXhrSend.call(this, body)
    }
  }

  // 搜索请求在页面启动时发出，需在 document_start 安装；三连监听等设置送达后再按需安装。
  if (window.location.hostname === 'search.bilibili.com') installFetchHook()

  // 页面加载完成后初始化随机播放（功能已迁移到contentScripts）

  // Bilibili tracking parameters to be removed from URLs
  const BILIBILI_TRACKING_PARAMS = [
    'spm_id_from',
    'hcfrom',
    'vd_source',
    'share_source',
    'share_medium',
    'share_plat',
    'share_session_id',
    'share_tag',
    'share_times',
    'unique_k',
    'bbid',
    'ts',
    'from_source',
    'from_spmid',
    'from',
    'buvid',
    'is_story_h5',
    'mid',
    'plat_id',
    'share_from',
    'timestamp',
    'csource',
    'launch_id',
    '-Arouter',
  ]

  function cleanUrl(url: string): string {
    try {
      const urlObj = new URL(url)
      const hostname = urlObj.hostname.toLowerCase()
      const isBilibiliHost =
        hostname === 'bilibili.com' ||
        hostname === 'b23.tv' ||
        hostname.endsWith('.bilibili.com') ||
        hostname.endsWith('.b23.tv')
      if (!isBilibiliHost) return url
      for (const param of BILIBILI_TRACKING_PARAMS) urlObj.searchParams.delete(param)
      let cleaned = urlObj.toString()
      if (urlObj.searchParams.toString() === '') cleaned = cleaned.replace(/\?$/, '')
      return cleaned
    } catch {
      return url
    }
  }

  // 提取文本中第一个成对的「【...】」内容，支持嵌套
  function extractFirstBracketContent(text: string): string | null {
    const start = text.indexOf('【')
    if (start === -1) return null
    let depth = 0
    for (let i = start; i < text.length; i++) {
      if (text[i] === '【') depth++
      else if (text[i] === '】') depth--
      if (depth === 0 && i > start) return text.slice(start + 1, i)
    }
    return null
  }

  function cleanShareText(text: string, includeTitle: boolean, removeTracking: boolean): string {
    // 分别解析标题与链接，标题内部可能存在嵌套的「【...】」
    const title = extractFirstBracketContent(text)
    const urlMatch = text.match(/(https?:\/\/\S+)/)
    const url = urlMatch?.[1]

    if (url) {
      const cleanedUrl = removeTracking ? cleanUrl(url) : url
      if (title) return includeTitle ? `${title} ${cleanedUrl}` : cleanedUrl
      return cleanedUrl
    }

    if (removeTracking) return text.replace(/(https?:\/\/\S+)/g, (u) => cleanUrl(u))
    return text
  }

  // 番剧模块被搬出 #__next 后，React 根节点收不到它们的事件。
  // 除选集点击外，追番/分享菜单需要进入、离开事件，点赞长按需要完整的
  // 按下、移动、释放序列；仅转发 click 会让这些原生交互失效。
  const WIDESCREEN_REACT_EVENT_BRIDGE_ATTRIBUTE = 'data-bewly-react-bridge'

  function getPageReactProps(element: Element) {
    const key = Object.keys(element).find(
      (name) => name.startsWith('__reactProps$') || name.startsWith('__reactEventHandlers$'),
    )
    if (!key) return null

    const props = (element as unknown as Record<string, unknown>)[key]
    return props && typeof props === 'object' ? (props as Record<string, unknown>) : null
  }

  function invokeMovedReactEvent(event: Event, propName: string, enterLeave = false) {
    const target = event.target
    if (!(target instanceof Element)) return

    const boundary = target.closest<HTMLElement>(
      `[${WIDESCREEN_REACT_EVENT_BRIDGE_ATTRIBUTE}="true"]`,
    )
    if (!boundary) return

    const path: Element[] = []
    const relatedTarget = enterLeave ? (event as MouseEvent).relatedTarget : null
    let node: Element | null = target
    while (node && boundary.contains(node)) {
      // 在按钮的图标、文字和菜单之间移动不算离开整个按钮。
      if (!enterLeave || !(relatedTarget instanceof Node) || !node.contains(relatedTarget))
        path.push(node)
      if (node === boundary) break
      node = node.parentElement
    }

    // React 的 enter 从外向内触发，leave 与普通冒泡事件从内向外触发。
    if (propName === 'onMouseEnter') path.reverse()

    for (const currentTarget of path) {
      const handler = getPageReactProps(currentTarget)?.[propName]
      if (typeof handler !== 'function') continue

      // 长按库会调用 persist() 并保存事件。不要修改原生事件；通过代理保留
      // 坐标、触摸点与原生方法，同时提供 React handler 所需的事件接口。
      const forwardedEvent = new Proxy(event, {
        get(nativeEvent, key) {
          if (key === 'nativeEvent') return nativeEvent
          if (key === 'currentTarget') return currentTarget
          if (key === 'persist') return () => {}
          if (key === 'isDefaultPrevented') return () => nativeEvent.defaultPrevented
          if (key === 'isPropagationStopped') return () => nativeEvent.cancelBubble
          if (key === 'type' && enterLeave)
            return propName === 'onMouseEnter' ? 'mouseenter' : 'mouseleave'
          const value = Reflect.get(nativeEvent, key, nativeEvent)
          return typeof value === 'function' ? value.bind(nativeEvent) : value
        },
      })
      ;(handler as (event: Event) => void)(forwardedEvent)
      if (event.cancelBubble) break
    }
  }

  const movedReactEvents = {
    click: 'onClick',
    mousedown: 'onMouseDown',
    mousemove: 'onMouseMove',
    mouseup: 'onMouseUp',
    touchstart: 'onTouchStart',
    touchmove: 'onTouchMove',
    touchend: 'onTouchEnd',
    touchcancel: 'onTouchCancel',
    mouseover: 'onMouseEnter',
    mouseout: 'onMouseLeave',
  }
  for (const [eventName, propName] of Object.entries(movedReactEvents)) {
    document.addEventListener(
      eventName,
      (event) =>
        invokeMovedReactEvent(
          event,
          propName,
          eventName === 'mouseover' || eventName === 'mouseout',
        ),
      { capture: true, passive: false },
    )
  }

  // 拦截 navigator.clipboard.writeText，启用净化分享链接功能
  const clipboard = navigator.clipboard as Clipboard | undefined
  if (clipboard?.writeText) {
    const originalWriteText = clipboard.writeText.bind(clipboard)
    const getCleanShareText = (text: string) => {
      if (!currentSettings?.enableCleanShareLink || typeof text !== 'string') return text

      const isBilibiliShare = /【.+?】\s*https?:\/\//.test(text)
      const hasBilibiliUrl =
        /https?:\/\/(?:www\.)?bilibili\.com\//.test(text) || /https?:\/\/b23\.tv\//.test(text)
      if (!isBilibiliShare && !hasBilibiliUrl) return text

      const includeTitle = currentSettings?.cleanShareLinkIncludeTitle ?? false
      const removeTracking = currentSettings?.cleanShareLinkRemoveTrackingParams !== false
      return cleanShareText(text, includeTitle, removeTracking)
    }
    try {
      clipboard.writeText = function (text: string) {
        let finalText = text
        try {
          finalText = getCleanShareText(text)
        } catch {}
        return originalWriteText(finalText)
      }
    } catch {
      // writeText 不可改写时保留原生复制
    }
  }
}
