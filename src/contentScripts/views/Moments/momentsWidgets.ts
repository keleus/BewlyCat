import { httpsUrl } from '~/components/MomentCard/utils'
import type { MomentsWidget } from '~/utils/momentsLayout'

export type NavigationWidget = 'groups' | 'frequent' | 'pinned'

export function isNavigationWidget(widget: MomentsWidget): widget is NavigationWidget {
  return widget === 'groups' || widget === 'frequent' || widget === 'pinned'
}

export interface MomentsPortalUser {
  mid: string
  name: string
  face: string
  following: string
  follower: string
  dyns: string
  vip?: {
    status?: number
    nickname_color?: string
    label?: {
      text?: string
    }
  }
  level_info?: {
    current_level?: number
  }
}

export interface MomentsSidebarLiveUser {
  key: string
  roomId?: string
  mid?: string
  link: string
  face: string
  uname: string
  title: string
}

export interface MomentsPortalUpItem {
  face: string
  has_update: boolean
  is_reserve_recall?: boolean
  mid: string
  uname: string
}

export function getSidebarAvatarUrl(url = '', size = 96) {
  const normalized = httpsUrl(url).replace(/@[^/]*$/, '')
  if (!normalized || !/hdslb\.com|biliimg\.com|bilibili\.com/.test(normalized)) return normalized
  return `${normalized}@${size}w_${size}h_1c.webp`
}
