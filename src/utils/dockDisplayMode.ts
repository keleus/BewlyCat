/**
 * Dock 显示方式：常驻、半隐藏、自动隐藏三选一。
 *
 * 存储层仍沿用 `autoHideDock` / `halfHideDock` 两个布尔字段，保证历史配置、导入与云同步兼容；
 * 界面只通过这里读写，保证两者不会同时为 true。
 */
export const dockDisplayModes = ['always', 'halfHide', 'autoHide'] as const
export type DockDisplayMode = (typeof dockDisplayModes)[number]

export interface DockDisplayFlags {
  autoHideDock: boolean
  halfHideDock: boolean
}

/** 历史配置中两者可能同时为 true；Dock 此时按自动隐藏处理，这里保持一致且只读不写。 */
export function getDockDisplayMode(flags: DockDisplayFlags): DockDisplayMode {
  if (flags.autoHideDock) return 'autoHide'
  if (flags.halfHideDock) return 'halfHide'
  return 'always'
}

export function setDockDisplayMode(flags: DockDisplayFlags, mode: DockDisplayMode) {
  flags.autoHideDock = mode === 'autoHide'
  flags.halfHideDock = mode === 'halfHide'
}
