import type { ThreePointV2 } from '~/models/video/appForYou'

/** Data-only interaction state survives offscreen card recycling. */
export interface VideoCardState {
  removed: boolean
  videoCurrentTime: number | null
}

export function createVideoCardState(): VideoCardState {
  return { removed: false, videoCurrentTime: null }
}

/**
 * 由页面持有的移除遮罩：移除后卡片保留在原位，显示「还原」用于重新加回，
 * 并可选提供右上角「收起」以移出本地占位卡片。
 */
export interface VideoCardRemovedState {
  message: string
  pending?: boolean
  onUndo?: (event?: MouseEvent) => void
  /** 收起已移除的占位卡片（条目已从服务器删除，纯本地操作） */
  onDismiss?: (event?: MouseEvent) => void
}

export interface Video {
  id: number
  duration?: number
  durationStr?: string
  /** 播放进度百分比（0–100）；不传时隐藏封面底部进度条。 */
  playbackProgress?: number
  title: string
  desc?: string
  cover: string

  /** `author` for individual submissions by UP; `authorList` for collaborative submissions by UP */
  author?: Author | Author[]
  /** UP 主投稿接口的查询范围；联合投稿的主投稿人可能是其他用户。 */
  sourceUploaderMid?: number

  view?: number
  viewStr?: string
  danmaku?: number
  danmakuStr?: string
  like?: number
  likeStr?: string

  publishedTimestamp?: number
  /** 收藏时间戳（Unix 秒）；仅收藏页在存在有效收藏时间时传入。 */
  favoriteTimestamp?: number
  capsuleText?: string

  bvid?: string
  aid?: number
  // used for live
  roomid?: number
  epid?: number
  goto?: string
  param?: string
  /** After set the `url`, clicking the video will navigate to this url. It won't be affected by aid, bvid or epid */
  url?: string
  /** Optional override URL used by VideoCardContextMenu actions (copy/open) when the card's primary link differs (e.g. Watch Later playlist). */
  contextMenuUrl?: string
  /** Better to provide cid, otherwise video preview will need to call another API to get it */
  cid?: number

  followed?: boolean
  liveStatus?: number
  trackId?: string

  /** API-provided display labels, such as recommendation reasons or “1万点赞”. */
  tag?: string | string[]
  /** Real content tags exposed on search-result pages; clicking these starts a search. */
  searchableTags?: string[]
  /** Searchable video partition name from APIs, such as `tname`, `typename` or history `tag_name`. */
  category?: string
  rank?: number
  type?: 'horizontal' | 'vertical' | 'bangumi' | 'ketang'
  threePointV2: ThreePointV2[]

  badge?: {
    bgColor: string
    color: string
    iconUrl?: string
    text: string
  }
}

export interface Author {
  name?: string
  /** After set the `authorUrl`, clicking the author's name or avatar will navigate to this url. It won't be affected by mid */
  authorUrl?: string
  authorFace: string
  followed?: boolean | undefined
  mid?: number
}
