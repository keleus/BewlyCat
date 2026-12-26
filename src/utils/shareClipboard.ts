import { cleanBilibiliUrl } from '~/utils/main'

/**
 * 分享复制：封面图、标题、链接各占一行。
 *
 * 剪贴板同时写入两种格式：
 * - text/html：真正的封面图片（优先内嵌 data URL）+ 换行 + 标题 + 换行 + 链接，
 * 粘贴到支持富文本的应用（Word、QQ、文档类应用等）会显示图片本身；
 * - text/plain：封面图片地址 + 换行 + 标题 + 换行 + 链接，
 * 粘贴到只接受纯文本的应用时也不会丢信息。
 *
 * 不写入 image/png：很多应用在剪贴板里同时有图片和文本时只取图片，
 * 标题和链接会被丢掉，与「图片+标题+链接一起分享」的目的相冲突。
 */

interface ShareParts {
  title?: string
  url: string
  /** 已知封面地址（如视频卡片自带的 cover），有则不再请求接口。 */
  cover?: string
}

interface ShareClipboardOptions {
  includeTitle?: boolean
  includeCover?: boolean
  removeTrackingParams?: boolean
}

interface ResolvedShare {
  title?: string
  url: string
  cover?: string
}

/** 从分享文本「【标题】 https://...」中解析标题与链接，标题可含嵌套的「」。 */
export function parseBilibiliShareText(text: string): { title?: string; url?: string } {
  let title: string | undefined
  const start = text.indexOf('【')
  if (start !== -1) {
    let depth = 0
    for (let i = start; i < text.length; i++) {
      if (text[i] === '【') depth++
      else if (text[i] === '】') depth--
      if (depth === 0 && i > start) {
        title = text.slice(start + 1, i)
        break
      }
    }
  }
  const url = text.match(/(https?:\/\/\S+)/)?.[1]
  return { title, url }
}

function extractBvid(url: string): string | undefined {
  return url.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1] ?? url.match(/[?&]bvid=(BV[0-9A-Za-z]+)/)?.[1]
}

/** 封面地址归一化：补 https、去掉 @672w_378h 这类缩略图后缀，拿到原图。 */
function normalizeCoverUrl(cover: string): string {
  let url = cover.trim()
  if (url.startsWith('//')) url = `https:${url}`
  else if (url.startsWith('http://')) url = `https://${url.slice('http://'.length)}`
  // hdslb 图片的裁剪参数跟在扩展名后面，如 xxx.jpg@672w_378h_1c.webp
  url = url.replace(/(\.(?:jpe?g|png|webp|gif))@[^/?#]*/i, '$1')
  return url
}

function isBilibiliCoverUrl(url: string): boolean {
  try {
    const { hostname, protocol } = new URL(url)
    return protocol === 'https:' && (hostname === 'hdslb.com' || hostname.endsWith('.hdslb.com'))
  } catch {
    return false
  }
}

/**
 * 同步从当前页面拿封面，不发请求。复制事件（copy）里只能同步写剪贴板，用这个。
 * - window.__INITIAL_STATE__.videoData.pic：首屏数据，bvid 对得上才用，
 * 避免 SPA 切视频后拿到上一个视频的封面；
 * - og:image 等 meta：仅当当前页面就是要分享的那个视频时才用。
 */
function getCoverFromPage(bvid?: string, shareUrl?: string): string | undefined {
  try {
    const initialState = (
      window as unknown as {
        __INITIAL_STATE__?: { videoData?: { bvid?: string; pic?: string } }
      }
    ).__INITIAL_STATE__
    const videoData = initialState?.videoData
    if (videoData?.pic && bvid && videoData.bvid === bvid) return normalizeCoverUrl(videoData.pic)

    // og:image 只在分享的正是当前页面时才可信：视频页比对 bvid，
    // 番剧/专栏等无 bvid 的页面比对路径，避免给别的链接错配当前页封面。
    const pageBvid = extractBvid(location.href)
    if (bvid) {
      if (bvid !== pageBvid) return undefined
    } else if (shareUrl) {
      const sharePath = new URL(shareUrl).pathname.replace(/\/$/, '')
      if (sharePath !== location.pathname.replace(/\/$/, '')) return undefined
    } else {
      return undefined
    }
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[property="og:image"], meta[name="twitter:image"], meta[itemprop="image"]',
    )
    const content = meta?.content?.trim()
    if (content) return normalizeCoverUrl(content)
  } catch {
    // 页面结构异常时按无封面处理
  }
  return undefined
}

/**
 * 通过 B 站接口按 bvid 取封面：GET https://api.bilibili.com/x/web-interface/view?bvid=xxx
 * 返回 data.pic（封面原图）与 data.title。开源项目 bilibili-API-collect
 * 记录的「获取视频详细信息」接口即此接口，扩展内 getVideoInfo 也在用它。
 */
async function fetchCoverFromApi(
  bvid: string,
): Promise<{ cover?: string; title?: string } | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(
      `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`,
      { credentials: 'include', signal: controller.signal },
    )
    if (!response.ok) return undefined
    const json = (await response.json()) as {
      code?: number
      data?: { pic?: string; title?: string }
    }
    if (json.code !== 0 || !json.data?.pic) return undefined
    return { cover: normalizeCoverUrl(json.data.pic), title: json.data.title }
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

async function resolveShare(
  parts: ShareParts,
  options: ShareClipboardOptions,
): Promise<ResolvedShare> {
  const url = options.removeTrackingParams === false ? parts.url : cleanBilibiliUrl(parts.url)
  let title = options.includeTitle ? parts.title?.trim() || undefined : undefined
  let cover: string | undefined

  if (options.includeCover) {
    if (parts.cover) {
      cover = normalizeCoverUrl(parts.cover)
    } else {
      const bvid = extractBvid(parts.url)
      // 首屏数据里 bvid 对得上的封面最可靠且不用发请求；
      // 对不上（SPA 切过视频）再走接口，最后才用 og:image 兜底。
      cover = getCoverFromPage(bvid, parts.url)
      const pageBvid = extractBvid(location.href)
      const coverMayBeStale = !!bvid && !!pageBvid && bvid === pageBvid && !!cover
      if (!cover || coverMayBeStale || (options.includeTitle && !title)) {
        const fromApi = bvid ? await fetchCoverFromApi(bvid) : undefined
        if (fromApi?.cover) {
          cover = fromApi.cover
          if (options.includeTitle && !title) title = fromApi.title?.trim() || undefined
        }
      }
    }
    if (cover && !isBilibiliCoverUrl(cover)) cover = undefined
  }

  return { title, url, cover }
}

function shareLines(share: ResolvedShare): string[] {
  return [share.cover, share.title, share.url].filter((line): line is string => !!line)
}

function buildSharePlainText(share: ResolvedShare): string {
  return shareLines(share).join('\n')
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function buildShareHtml(share: ResolvedShare, coverSrc?: string): string {
  const lines: string[] = []
  const imgSrc = coverSrc || share.cover
  if (imgSrc) {
    const alt = share.title ? ` alt="${escapeHtml(share.title)}"` : ''
    lines.push(`<img src="${escapeHtml(imgSrc)}"${alt}>`)
  }
  if (share.title) lines.push(escapeHtml(share.title))
  lines.push(`<a href="${escapeHtml(share.url)}">${escapeHtml(share.url)}</a>`)
  return lines.join('<br>')
}

/**
 * 把封面下载成 data URL 内嵌进 HTML，粘贴时不依赖对方应用去抓 hdslb 图片
 * （部分应用带 Referer 抓图会被防盗链挡下）。失败或过大时回退到远程地址。
 */
async function fetchCoverDataUrl(cover: string): Promise<string | undefined> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch(cover, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!response.ok) return undefined
    const blob = await response.blob()
    if (!blob.type.startsWith('image/') || blob.size === 0 || blob.size > 3 * 1024 * 1024)
      return undefined
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined)
      reader.onerror = () => resolve(undefined)
      reader.readAsDataURL(blob)
    })
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

interface ClipboardWriters {
  write?: (items: ClipboardItem[]) => Promise<void>
  writeText?: (text: string) => Promise<void>
}

/**
 * 把分享内容写入剪贴板。ClipboardItem 的值传 Promise 并同步调用 write，
 * 这样在点击分享按钮的用户激活窗口内就发起写入，封面接口/图片下载
 * 在后台完成，不会因为等待网络请求而丢掉剪贴板权限。
 */
export async function writeShareToClipboard(
  parts: ShareParts,
  options: ShareClipboardOptions,
  writers: ClipboardWriters = {},
): Promise<void> {
  const write = writers.write ?? navigator.clipboard?.write?.bind(navigator.clipboard)
  const writeText = writers.writeText ?? navigator.clipboard?.writeText?.bind(navigator.clipboard)

  const resolved = resolveShare(parts, options).catch((): ResolvedShare => ({
    title: options.includeTitle ? parts.title?.trim() || undefined : undefined,
    url: options.removeTrackingParams === false ? parts.url : cleanBilibiliUrl(parts.url),
  }))
  const plainText = resolved.then(buildSharePlainText)

  if (write && typeof ClipboardItem !== 'undefined') {
    try {
      const html = resolved.then(async (share) => {
        const dataUrl = share.cover ? await fetchCoverDataUrl(share.cover) : undefined
        return buildShareHtml(share, dataUrl)
      })
      await write([
        new ClipboardItem({
          'text/plain': plainText.then((text) => new Blob([text], { type: 'text/plain' })),
          'text/html': html.then((text) => new Blob([text], { type: 'text/html' })),
        }),
      ])
      return
    } catch {
      // 浏览器不支持 Promise 型 ClipboardItem 等情况，回退纯文本
    }
  }

  if (!writeText) throw new Error('Clipboard API unavailable')
  await writeText(await plainText)
}

/**
 * 同步版：给 copy 事件用。封面只能从当前页面同步取得（og:image / 首屏数据），
 * 拿不到封面时返回 null，调用方按原有纯文本逻辑处理。
 */
export function buildShareClipboardDataSync(
  parts: ShareParts,
  options: ShareClipboardOptions,
): { plainText: string; html: string } | null {
  if (!options.includeCover) return null
  const cover = parts.cover
    ? normalizeCoverUrl(parts.cover)
    : getCoverFromPage(extractBvid(parts.url), parts.url)
  if (!cover || !isBilibiliCoverUrl(cover)) return null
  const share: ResolvedShare = {
    cover,
    title: options.includeTitle ? parts.title?.trim() || undefined : undefined,
    url: options.removeTrackingParams === false ? parts.url : cleanBilibiliUrl(parts.url),
  }
  return { plainText: buildSharePlainText(share), html: buildShareHtml(share) }
}
