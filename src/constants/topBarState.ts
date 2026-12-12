import type { UnReadDm, UnReadMessage } from '~/components/TopBar/types'

export interface TopBarSharedState {
  unReadMessage: UnReadMessage
  unReadDm: UnReadDm
  newMomentsCount: number
  latestUnreadMomentId?: string
  momentsCountUpdatedAt?: number
  watchLaterCount: number
  hasBCoinToReceive: boolean
  bCoinAlreadyReceived: boolean
  vipExpAlreadyReceived: boolean
  bCoinNextReceiveAt?: number | null
  vipExpNextReceiveAt?: number | null
}

export interface TopBarStateClaim {
  accountId: number
  maxAge: number
  force?: boolean
  scope?: 'messages' | 'moments' | 'watchLater'
}

export interface TopBarRefreshClaim {
  shouldRefresh: boolean
  snapshot?: Partial<TopBarSharedState>
  refreshId?: number
}

export interface TopBarStatePublish {
  accountId: number
  snapshot: Partial<TopBarSharedState>
  /** Confirmed moments reads can update their fields while a full refresh is in flight. */
  refreshId?: number
}

export interface TopBarStateRelease {
  accountId: number
  refreshId: number
}

export interface TopBarStateInvalidate {
  accountId: number
}

export interface TopBarFavoritesChanged {
  accountId: number
}

export interface MomentsSeenGetRequest {
  accountId: number
}

export interface MomentsSeenAdvanceRequest {
  accountId: number
  dynId: string
}

export interface MomentsSeenClearRequest {
  accountId: number
  /** 仅当已存游标不比该值更新时才清除（CAS，防止按旧快照判过期误删他页新进度）。 */
  ifNotNewerThan?: string
}

export interface MomentsSeenResponse {
  seenDynId: string | null
  /** Normal cookie-store key assigned by the background for this sender. */
  storageKey?: string
}

export const TOP_BAR_STATE_MESSAGE = {
  CLAIM_REFRESH: 'topBarState:claimRefresh',
  PUBLISH: 'topBarState:publish',
  RELEASE_REFRESH: 'topBarState:releaseRefresh',
  INVALIDATE: 'topBarState:invalidate',
  INVALIDATED: 'topBarState:invalidated',
  FAVORITES_CHANGED: 'topBarState:favoritesChanged',
  UPDATED: 'topBarState:updated',
  LOGIN_STATE_CHANGED: 'topBarState:loginStateChanged',
  GET_MOMENTS_SEEN: 'topBarState:getMomentsSeen',
  ADVANCE_MOMENTS_SEEN: 'topBarState:advanceMomentsSeen',
  CLEAR_MOMENTS_SEEN: 'topBarState:clearMomentsSeen',
} as const
