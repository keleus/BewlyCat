import type { SettingsMenu } from '~/composables/useAppProvider'
import { settings } from '~/logic'
import { isFlatFrostedGlass } from '~/logic/appearance'
import { flatVisualKeys } from '~/logic/storage'

import type {
  CurrentPageBlock,
  CurrentPageComponentId,
  CurrentPageGroup,
  CurrentPageItem,
  CurrentPageTab,
  CurrentPageTarget,
  CurrentPageContent,
  ToggleKey,
} from '../types'

/**
 * 深链接目标统一从这里生成。保持 `to(菜单, 二级页, 标题键)` 的字面量写法，
 * 便于对照分类组件与 searchCatalog 检查标题键确实渲染在目标分类中。
 */
export function to(
  menu: SettingsMenu,
  secondaryPage: string | undefined,
  targetTitleKey: string,
): CurrentPageTarget {
  return secondaryPage ? { menu, secondaryPage, targetTitleKey } : { menu, targetTitleKey }
}

export function toggle(key: ToggleKey, titleKey: string, descKey?: string): CurrentPageItem {
  return { type: 'toggle', key, titleKey, descKey }
}

export function group(
  id: string,
  titleKey: string,
  target: CurrentPageTarget | undefined,
  items: (CurrentPageItem | false | undefined)[],
  options?: { titlePrefixKey?: string; descKey?: string },
): CurrentPageGroup {
  return {
    id,
    titleKey,
    titlePrefixKey: options?.titlePrefixKey,
    descKey: options?.descKey,
    target,
    items: items.filter((item): item is CurrentPageItem => Boolean(item)),
  }
}

export function groupBlock(currentGroup: CurrentPageGroup): CurrentPageBlock {
  return { type: 'group', group: currentGroup }
}

export function componentBlock(
  id: string,
  component: CurrentPageComponentId,
  target: CurrentPageTarget,
  props?: Record<string, unknown>,
): CurrentPageBlock {
  return { type: 'component', id, component, target, props }
}

export function tab(
  id: string,
  titleKey: string,
  icon: string,
  iconActivated: string,
  blocks: (CurrentPageBlock | false | undefined)[],
): CurrentPageTab {
  return {
    id,
    titleKey,
    icon,
    iconActivated,
    blocks: blocks.filter((block): block is CurrentPageBlock => Boolean(block)),
  }
}

export function pageView(
  blocks: (CurrentPageBlock | false | undefined)[],
  tabs: (CurrentPageTab | false | undefined)[] = [],
): CurrentPageContent {
  return {
    blocks: blocks.filter((block): block is CurrentPageBlock => Boolean(block)),
    tabs: tabs.filter((item): item is CurrentPageTab => Boolean(item)),
  }
}

/** 「侧栏封面模糊」只作用于收藏与稍后再看页面的侧栏。 */
export function sidebarCoverBlurBlock(): CurrentPageBlock | undefined {
  // 与外观分类一致：Bewly 页面关闭时不显示该项。
  if (settings.value.useOriginalBilibiliHomepage) return undefined
  return groupBlock(
    group(
      'sidebar-cover-blur',
      'settings.group_visual_effects',
      to('Appearance', 'theme', 'settings.sidebar_cover_blur'),
      [
        toggle(
          isFlatFrostedGlass.value
            ? flatVisualKeys.enableSidebarCoverBlur
            : 'enableSidebarCoverBlur',
          'settings.sidebar_cover_blur',
          'settings.sidebar_cover_blur_desc',
        ),
      ],
    ),
  )
}
