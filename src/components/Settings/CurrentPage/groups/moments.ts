import type { CurrentPageViewResolver } from '../types'
import { componentBlock, group, groupBlock, pageView, to } from './shared'

/**
 * 动态页：
 * - Bewly 动态页：复用 `Moments.vue`（scope='bewly'，含基础/组件/列数/预览/打开方式 + 过滤 + 固定分组 + 固定 UP 主），
 *   并在播放器增强开启时把原本聚合在播放器里的「动态弹窗播放模式」转化为单条聚焦控件。
 * - 原版动态页：复用 `Moments.vue`（scope='original'，含组件显隐/折叠评论 + 过滤开关与共享规则）。
 */
export const resolveMomentsView: CurrentPageViewResolver = (context) => {
  if (!context.bewly) {
    return pageView([
      componentBlock(
        'original-moments',
        'moments',
        to('BewlyPages', 'moments', 'settings.group_original_moments_page'),
        { scope: 'original' },
      ),
    ])
  }

  return pageView([
    componentBlock(
      'bewly-moments',
      'moments',
      to('BewlyPages', 'moments', 'settings.group_new_moments_page'),
      { scope: 'bewly' },
    ),
    groupBlock(
      group(
        'moments-dialog-player-mode',
        'settings.group_player_display_mode',
        to('Playback', 'player', 'settings.video_player_mode.enable_overrides'),
        [{ type: 'inline-control', control: 'moments-dialog-player-mode' }],
      ),
    ),
  ])
}
