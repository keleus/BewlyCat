export interface DisplayRichTextSegment {
  type: 'text' | 'emoji' | 'link'
  text: string
  imageUrl?: string
  url?: string
  size?: number
  isLottery?: boolean
}

export interface DisplayForwardVideo {
  title: string
  desc?: string
  cover: string
  duration: string
  play: string
  danmaku: string
  url: string
  aid?: number | string
  bvid?: string
}

export interface DisplayAdditional {
  title: string
  desc: string
  cover: string
  action: string
  url: string
  isUpRecommendation: boolean
  isVideoReservation: boolean
  isLiveReservation: boolean
  /** 投票附加卡（ADDITIONAL_TYPE_VOTE），由卡片内的投票组件展示 */
  isVote?: boolean
  /** 投票业务 id */
  voteId?: string
  /** 投票截止时间戳（秒）；0 表示未知 */
  voteEndTime?: number
  /** 预约卡片的业务 id（接口字段 rid） */
  reservationId?: string
  /** 接口返回的当前预约人数 */
  reservationTotal?: number
  /** 当前账号是否已经预约 */
  isReserved?: boolean
}

export interface DisplayMoment {
  id: string
  /** 非用户作者（合集/番剧等）的 mid 为空串，跳转链接通过 url（来自接口 jump_url）提供 */
  author: { mid: string; name: string; face: string; url?: string }
  publishedAt: number
  title: string
  text: string
  /** desc 继承自视频/专栏元数据（简介）而非发布者本人文字，卡片内做弱化展示 */
  descInherited?: boolean
  richText: DisplayRichTextSegment[]
  images: string[]
  /** 与 images 对齐的宽高比（宽/高），用于多图横向画廊计算共用高度 */
  imageRatios?: Array<number | undefined>
  /** 接口将图片主体标记为九宫格；仅 3/6/9 图时按完整行网格展示 */
  isNineGrid?: boolean
  time: string
  likeCount: number
  isLiked: boolean
  isLikeDisabled: boolean
  /** 当前账号佩戴的个性点赞动效资源地址（SVGA 2.x .bin） */
  likeIconActionUrl?: string
  forwardCount?: number
  isForwardDisabled?: boolean
  /** 占位对象（如转发内嵌原动态）缺少列表统计，需按真实动态 ID 补拉详情统计后再允许互动 */
  isDetailStatsPending?: boolean
  commentCount: number
  /** 接口三点菜单是否提供删除；旧缓存缺少该字段时按作者是否为当前账号推断。 */
  canDelete?: boolean
  /** 三点菜单删除项附带的提交参数 */
  deleteParams?: Record<string, unknown>
  /** 接口三点菜单是否提供举报 */
  canReport?: boolean
  /** 使用当前动态的 basic 字段定位评论区，转发不能继承原动态的评论区。 */
  commentTarget?: { oid: string; type: number }
  /** 动态列表接口附带的评论互动摘要（type = 1） */
  hotComment?: {
    text: string
    richText: DisplayRichTextSegment[]
    /** 热评作者 mid，取自摘要富文本的 @ 节点；用于在评论区匹配同一条评论 */
    authorMid?: string
  }
  url: string
  isVideo: boolean
  /** 普通视频动态（不含合集订阅） */
  isRegularVideo: boolean
  /** 合集视频动态 */
  isUgcSeason: boolean
  /** 图文动态 */
  isDraw: boolean
  /** 追番追剧类 PGC 动态 */
  isPgc: boolean
  isLive: boolean
  /** 充电专属动态（未解锁时列表可能无正文/图片） */
  isChargeExclusive: boolean
  /** 转发动态：详情不做图片左置分栏，快速直出 */
  isForward: boolean
  /** 专栏动态：详情走专栏布局（可有目录） */
  isArticle: boolean
  /** 是否带有“UP主的推荐”附加信息，用于整条动态过滤 */
  isUpRecommendation: boolean
  /** 是否为视频预约动态，用于整条动态过滤 */
  isVideoReservation: boolean
  /** 是否为直播预约动态，用于整条动态过滤 */
  isLiveReservation: boolean
  chargeBadge?: string
  chargeHint?: string
  chargeCover?: string
  mediaMeta: string
  liveArea: string
  livePopularity: string
  roomId?: number
  duration: string
  videoPlay: string
  videoDanmaku: string
  aid?: number | string
  bvid?: string
  epid?: number
  videoUrl?: string
  additional?: DisplayAdditional
  forward?: {
    author: string
    authorMid?: string
    authorUrl?: string
    authorFace?: string
    authorAction?: string
    title: string
    text: string
    richText?: DisplayRichTextSegment[]
    fallback: string
    /** 被转发原动态 id，用于直接打开原图文 */
    id?: string
    /** 被转发原动态详情地址 */
    url?: string
    isArticle?: boolean
    /** 转发原动态的图片，用于在嵌套卡片中保持原卡片形态 */
    images?: string[]
    imageRatios?: Array<number | undefined>
    /** 被转发原动态是否使用完整行九宫格布局 */
    isNineGrid?: boolean
    video?: DisplayForwardVideo
  }
}
