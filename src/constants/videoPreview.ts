// 卡片与动态的悬停计时、设置面板显示的时间共用这一组值。
export function getVideoPreviewDelay(delayed: boolean) {
  return delayed ? 1200 : 500
}
