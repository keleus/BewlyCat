import type { APIMAP } from '../../utils'
import { AHS } from '../../utils'

const API_LIVE = {
  // https://socialsisteryi.github.io/bilibili-API-collect/docs/live/follow_up_live.html#%E7%94%A8%E6%88%B7%E5%85%B3%E6%B3%A8%E7%9A%84%E6%89%80%E6%9C%89up%E7%9A%84%E7%9B%B4%E6%92%AD%E6%83%85%E5%86%B5
  getFollowingLiveList: {
    url: 'https://api.live.bilibili.com/xlive/web-ucenter/user/following',
    _fetch: {
      method: 'get',
    },
    params: {
      page: 1,
      page_size: 9,
      ignoreRecord: 1,
      hit_ab: true,
    },
    afterHandle: AHS.J_D,
  },

  // 公开直播分区房间列表（parent_area_id=0&area_id=0 返回全站热门在播，支持真实页码分页且无需登录）
  getRecommendedLiveList: {
    url: 'https://api.live.bilibili.com/room/v3/area/getRoomList',
    _fetch: {
      method: 'get',
    },
    params: {
      platform: 'web',
      parent_area_id: 0,
      area_id: 0,
      sort_type: 'online',
      page: 1,
      page_size: 30,
    },
    afterHandle: AHS.J_D,
  },

  // 公开直播父/子分区目录（无需登录，用于首页推荐直播分区筛选；仅在前端缓存有效非空目录）
  getLiveAreaList: {
    url: 'https://api.live.bilibili.com/xlive/web-interface/v1/index/getWebAreaList',
    _fetch: {
      method: 'get',
      credentials: 'omit',
    },
    params: {
      source_id: 2,
    },
    afterHandle: AHS.J_D,
  },

  // https://socialsisteryi.github.io/bilibili-API-collect/docs/live/live_stream.html
  getLivePlayUrl: {
    url: 'https://api.live.bilibili.com/room/v1/Room/playUrl',
    _fetch: {
      method: 'get',
    },
    params: {
      cid: 0,
      platform: 'web', // 使用web平台获取FLV格式，加载更快
      qn: 80, // 流畅画质，适合预览
    },
    afterHandle: AHS.J_D,
  },
} satisfies APIMAP

export default API_LIVE
