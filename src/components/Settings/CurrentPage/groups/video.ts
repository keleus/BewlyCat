// @unocss-include
import { settings } from '~/logic'
import type { CustomPlayOrderContext, VideoPlayerModeContext } from '~/logic/storage'
import { shouldShowBewlyTopBar } from '~/utils/bilibiliTopBar'

import type { CurrentPagePlayback, CurrentPageViewResolver } from '../types'
import { componentBlock, group, groupBlock, pageView, tab, to, toggle } from './shared'

type AutoPlayContext = 'multipart' | 'collection' | 'watchLater' | 'playlist' | 'recommend'

function getVideoPlaybackProps(playback: CurrentPagePlayback): Record<string, unknown> {
  const overrideContextsByPlayback: Record<CurrentPagePlayback, readonly VideoPlayerModeContext[]> =
    {
      video: ['multipart', 'collection'],
      bangumi: ['bangumi'],
      'watch-later': ['watchLater'],
      playlist: ['playlist'],
      cheese: [],
      festival: [],
    }

  return {
    overrideContexts: overrideContextsByPlayback[playback],
    showVerticalVideoZoom: playback !== 'cheese',
    showBewlyWidescreenShortcut: false,
  }
}

function getAutoPlayProps(playback: CurrentPagePlayback): Record<string, unknown> {
  if (playback === 'video') {
    return {
      sections: ['playback-end', 'random-play'] as const,
      showWatchLaterRemove: false,
      autoPlayContexts: [
        'multipart',
        'collection',
        'recommend',
      ] satisfies readonly AutoPlayContext[],
      customPlayOrderContexts: [
        'multipart',
        'collection',
      ] satisfies readonly CustomPlayOrderContext[],
    }
  }

  if (playback === 'watch-later') {
    return {
      sections: ['playback-end', 'random-play'] as const,
      showWatchLaterRemove: true,
      autoPlayContexts: ['watchLater'] satisfies readonly AutoPlayContext[],
      customPlayOrderContexts: ['watchLater'] satisfies readonly CustomPlayOrderContext[],
    }
  }

  if (playback === 'playlist') {
    return {
      sections: ['playback-end', 'random-play'] as const,
      showWatchLaterRemove: false,
      autoPlayContexts: ['playlist'] satisfies readonly AutoPlayContext[],
      customPlayOrderContexts: ['playlist'] satisfies readonly CustomPlayOrderContext[],
    }
  }

  // bangumi / cheese / festival：运行时不走分 P/合集/列表连播与自定义播放，仅保留播完退出全屏。
  return {
    sections: ['playback-end'] as const,
    showWatchLaterRemove: false,
    autoPlayContexts: [] satisfies readonly AutoPlayContext[],
  }
}

/**
 * 视频/番剧/稍后再看/播放列表/课程/活动播放页：
 * 按功能模块拆分为顶部胶囊子标签，仅懒加载当前激活子标签的真实设置组件，
 * 并按 `playback` 场景过滤跨场景聚合项，严格不展示无关播放场景的设置。
 * 模块（播放器/评论/顶栏）关闭时，由注册表自动过滤对应子标签与分组。
 */
export const resolveVideoView: CurrentPageViewResolver = (context) => {
  const playback = context.playback ?? 'video'
  const supportsAppearance = playback !== 'festival'
  const supportsGlass = playback !== 'cheese'
  const supportsVideoToolbarActions =
    playback !== 'bangumi' && playback !== 'cheese' && playback !== 'festival'
  const showBewlyTopBar = shouldShowBewlyTopBar(
    settings.value.enableTopBarModule,
    settings.value.enableTopBar,
    settings.value.useOriginalBilibiliTopBar,
  )

  return pageView(
    [],
    [
      tab(
        'video-playback',
        settings.value.enablePlayerEnhancements
          ? 'settings.bilibili_features.video_playback'
          : 'settings.group_video_toolbar_actions',
        settings.value.enablePlayerEnhancements
          ? 'i-mingcute:play-circle-line'
          : 'i-mingcute:star-line',
        settings.value.enablePlayerEnhancements
          ? 'i-mingcute:play-circle-fill'
          : 'i-mingcute:star-fill',
        [
          componentBlock(
            'video-playback',
            'video-playback',
            to('Playback', 'player', 'settings.group_player_display_mode'),
            getVideoPlaybackProps(playback),
          ),
          playback !== 'festival' &&
            componentBlock(
              'bewly-widescreen',
              'bewly-widescreen',
              to('Playback', 'bewly-widescreen', 'settings.group_bewly_widescreen'),
              { embedded: true },
            ),
          supportsVideoToolbarActions &&
            groupBlock(
              group(
                'video-toolbar-actions',
                'settings.group_video_toolbar_actions',
                to('Bilibili', 'favorite-organizer', 'settings.group_video_toolbar_actions'),
                [
                  toggle(
                    'enlargeFavoriteDialog',
                    'settings.enlarge_favorite_dialog',
                    'settings.enlarge_favorite_dialog_desc',
                  ),
                  toggle(
                    'externalWatchLaterButton',
                    'settings.external_watch_later_button',
                    'settings.external_watch_later_button_desc',
                  ),
                ],
              ),
            ),
        ],
      ),
      tab(
        'auto-play',
        'settings.bilibili_features.auto_play',
        'i-mingcute:list-check-line',
        'i-mingcute:list-check-fill',
        [
          componentBlock(
            'auto-play',
            'auto-play',
            to('Playback', 'auto-play', 'settings.group_playback_end_behavior'),
            getAutoPlayProps(playback),
          ),
        ],
      ),
      playback !== 'cheese' &&
        tab(
          'ambilight',
          'settings.bilibili_features.ambilight',
          'i-mingcute:light-line',
          'i-mingcute:light-fill',
          [
            componentBlock(
              'ambilight',
              'ambilight',
              to('Playback', 'ambilight', 'settings.ambilight.title'),
            ),
          ],
        ),
      tab(
        'volume-balance',
        'settings.bilibili_features.volume_balance',
        'i-mingcute:volume-line',
        'i-mingcute:volume-fill',
        [
          componentBlock(
            'volume-balance',
            'volume-balance',
            to('Playback', 'volume-balance', 'settings.local_loudness.title'),
          ),
        ],
      ),
      (supportsAppearance || showBewlyTopBar) &&
        tab(
          'video-page-style',
          'settings.group_page_style',
          'i-mingcute:paint-brush-line',
          'i-mingcute:paint-brush-fill',
          [
            supportsAppearance &&
              componentBlock(
                'video-page-appearance',
                'video-page-appearance',
                to(
                  'Appearance',
                  'theme',
                  supportsGlass
                    ? 'settings.video_page_glass_style'
                    : 'settings.rounded_video_player',
                ),
                { supportsGlass },
              ),
            showBewlyTopBar &&
              groupBlock(
                group(
                  'video-page-top-bar',
                  'settings.group_topbar',
                  to('BewlyComponents', 'topbar', 'settings.video_page_top_bar_config'),
                  [{ type: 'inline-control', control: 'video-page-top-bar' }],
                ),
              ),
          ],
        ),
      tab(
        'comments',
        'settings.bilibili_features.comments',
        'i-mingcute:comment-line',
        'i-mingcute:comment-fill',
        [
          componentBlock(
            'comments',
            'comments',
            to('Bilibili', 'comments', 'settings.group_comments'),
          ),
        ],
      ),
    ],
  )
}
