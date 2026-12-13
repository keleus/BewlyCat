import type { VideoCardContextMenuKey } from '~/logic/storage'

// 卡片菜单、动态菜单和设置预览共用同一组图标。
export const videoMenuIcons = {
  notInterested: 'i-tabler-mood-sad',
  notInterestedUploader: 'i-tabler-user-x',
  openInNewTab: 'i-tabler-external-link',
  openInBackground: 'i-tabler-browser-plus',
  openInNewWindow: 'i-tabler-app-window',
  openInCurrentTab: 'i-tabler-browser',
  openInDrawer: 'i-tabler-layout-sidebar-right',
  openInDialog: 'i-tabler-window-maximize',
  favorite: 'i-tabler-star',
  copyVideoLink: 'i-tabler-copy',
  copyCleanVideoLink: 'i-tabler-link',
  copyBVNumber: 'i-tabler-copy',
  copyAVNumber: 'i-tabler-copy',
  viewOriginalCover: 'i-tabler-photo',
  followUser: 'i-tabler-user-plus',
  blockUser: 'i-tabler-user-off',
  customizeMenu: 'i-tabler-settings',
} satisfies Record<VideoCardContextMenuKey, string>
