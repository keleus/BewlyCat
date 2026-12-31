export interface RecommendedLiveResult {
  code: number
  message: string
  msg?: string
  data?: {
    count?: number
    list?: RecommendedLiveItem[]
  }
}

export interface RecommendedLiveWatchedShow {
  switch?: boolean
  num?: number
  text_small?: string
  text_large?: string
}

export interface RecommendedLiveItem {
  roomid: number
  uid: number
  uname: string
  title: string
  face: string
  cover?: string
  user_cover?: string
  system_cover?: string
  show_cover?: string
  area_id?: number
  area_name?: string
  area_v2_id?: number
  area_v2_name?: string
  area_v2_parent_id?: number
  area_v2_parent_name?: string
  parent_id?: number
  parent_name?: string
  online?: number
  watched_show?: RecommendedLiveWatchedShow
}
