export type CreativeCenterStyleKey =
  | 'creativeCenterShell'
  | 'creativeCenterMessageIframe'
  | 'creativeCenterHomeAndContent'
  | 'creativeCenterUpload'
  | 'creativeCenterEditorIframe'
  | 'creativeCenterDataAndTools'

const CREATIVE_CENTER_HOST_URL_RE = /^https?:\/\/member\.bilibili\.com\/platform(?:[/?#]|$)/i
const CREATIVE_CENTER_EDITOR_IFRAME_URL_RE =
  /^https?:\/\/(?:www\.)?bilibili\.com\/web\/player\/index\.html(?:[?#]|$)/i
const CREATIVE_CENTER_MESSAGE_IFRAME_URL_RE =
  /^https?:\/\/message\.bilibili\.com\/pages\/nav\/index_creator_pc_sync(?:[?#]|$)/i

// 视频投稿与稿件编辑页（micro-app[name='video-up']，独立懒加载以减轻首页与管理页样式体积）
const UPLOAD_VIDEO_PLATFORM_ROUTE_RE =
  /^\/platform\/(?:upload\/(?:video|playlet)(?:\/|$)|upload\/?$)/i

// 数据中心、互动管理（评论/精选评论/弹幕/筛选/反馈/粉丝/勋章）、创作变现（收益/激励/充电/动画数据）、任务中心、创作权益、创作设置与版权保护
const DATA_AND_TOOLS_PLATFORM_ROUTE_RE =
  /^\/platform\/(?:data-up|comment|selectComment|inter-active|danmu|fans|my-fans|medal|allowance|upower|upower-manage|growingUp|railgun|setting|up-setting|my-rights)(?:\/|$)/i

// 创作中心首页、专栏/图文投稿与内容管理（稿件/互动视频/处理进度/合集/图文/申诉/字幕/动画激励）
const HOME_AND_CONTENT_PLATFORM_ROUTE_RE =
  /^\/platform(?:\/(?:home|upload|upload-manager|upanimation|archive-process|appeal|zimu|my-zimu|audience-zimu)(?:\/|$)|\/?$)/i

// member.bilibili.com/york/* 同源微应用 iframe 按已验证应用路径段分别归类，避免全量归入 DataAndTools
const YORK_UPLOAD_VIDEO_ROUTE_RE = /^\/york\/(?:video-up|videoup)(?:\/|$)/i
const YORK_HOME_AND_CONTENT_ROUTE_RE =
  /^\/york\/(?:archive-process|upanimation-dashboard|read-editor|read-draft)(?:\/|$)/i
const YORK_DATA_AND_TOOLS_ROUTE_RE =
  /^\/york\/(?:data-center-web|allowance-incomeCenter|allowance-excitation|income|excitation|upower-manage|up-rating-web|up-copyright-web)(?:\/|$)/i

export function isCreativeCenterHostUrl(currentUrl: string): boolean {
  return CREATIVE_CENTER_HOST_URL_RE.test(currentUrl)
}

function resolvePlatformSubpageStyleKeys(pathname: string): CreativeCenterStyleKey[] {
  if (UPLOAD_VIDEO_PLATFORM_ROUTE_RE.test(pathname))
    return ['creativeCenterShell', 'creativeCenterUpload']

  if (DATA_AND_TOOLS_PLATFORM_ROUTE_RE.test(pathname))
    return ['creativeCenterShell', 'creativeCenterDataAndTools']

  if (HOME_AND_CONTENT_PLATFORM_ROUTE_RE.test(pathname))
    return ['creativeCenterShell', 'creativeCenterHomeAndContent']

  // 未识别的 /platform/* 路由仅注入共享壳层（顶栏/侧栏/骨架/通用控件与 /askb 变量），避免全量回退。
  return ['creativeCenterShell']
}

/**
 * 按当前规范化 URL 与上下文选择创作中心所需的最少独立样式块（保持壳层在前、子模块在后的级联顺序）。
 * 返回 null 表示不属于创作中心宿主或受允许的创作中心内嵌 iframe。
 */
export function resolveCreativeCenterStyleKeys(
  currentUrl: string,
  options: { isInIframe: boolean; isStyleOnlyIframe: boolean },
): CreativeCenterStyleKey[] | null {
  const { isInIframe, isStyleOnlyIframe } = options

  if (!isInIframe) {
    if (!isCreativeCenterHostUrl(currentUrl)) return null
    try {
      return resolvePlatformSubpageStyleKeys(new URL(currentUrl).pathname)
    } catch {
      return ['creativeCenterShell']
    }
  }

  if (!isStyleOnlyIframe) return null

  if (CREATIVE_CENTER_MESSAGE_IFRAME_URL_RE.test(currentUrl)) return ['creativeCenterMessageIframe']

  if (CREATIVE_CENTER_EDITOR_IFRAME_URL_RE.test(currentUrl))
    return ['creativeCenterShell', 'creativeCenterEditorIframe']

  try {
    const urlObj = new URL(currentUrl)
    if (urlObj.hostname !== 'member.bilibili.com') return null

    const { pathname } = urlObj
    if (/^\/platform(?:\/|$)/i.test(pathname)) return resolvePlatformSubpageStyleKeys(pathname)
    if (YORK_UPLOAD_VIDEO_ROUTE_RE.test(pathname))
      return ['creativeCenterShell', 'creativeCenterUpload']
    if (YORK_HOME_AND_CONTENT_ROUTE_RE.test(pathname))
      return ['creativeCenterShell', 'creativeCenterHomeAndContent']
    if (YORK_DATA_AND_TOOLS_ROUTE_RE.test(pathname))
      return ['creativeCenterShell', 'creativeCenterDataAndTools']
    if (/^\/opus(?:\/|$)/i.test(pathname))
      return ['creativeCenterShell', 'creativeCenterHomeAndContent']

    return ['creativeCenterShell']
  } catch {
    return null
  }
}
