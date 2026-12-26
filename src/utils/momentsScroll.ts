/** Only an upward gesture at the scroll boundary may acknowledge the unread feed. */
export function createMomentsScrollIntent(readTop: () => number, checkTop: () => void) {
  let upwardFrom: number | undefined
  let touchY: number | undefined

  function reset() {
    upwardFrom = undefined
    touchY = undefined
  }

  function upwardInput() {
    upwardFrom = readTop()
    // A wheel or Home key at the boundary does not produce a native scroll event.
    if (upwardFrom <= 1) checkTop()
  }

  function wheel(event: WheelEvent) {
    if (event.ctrlKey || event.deltaY >= 0) upwardFrom = undefined
    else upwardInput()
  }

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    const target = event.composedPath?.()[0] ?? event.target
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.matches('input, textarea, select'))
    )
      return
    if (['Home', 'ArrowUp', 'PageUp'].includes(event.key) || (event.key === ' ' && event.shiftKey))
      upwardInput()
    else upwardFrom = undefined
  }

  function touchstart(event: TouchEvent) {
    reset()
    if (event.touches.length === 1) touchY = event.touches[0].clientY
  }

  function touchmove(event: TouchEvent) {
    if (event.touches.length !== 1) return reset()
    const previousY = touchY
    touchY = event.touches[0].clientY
    if (previousY === undefined) return
    if (touchY > previousY) upwardInput()
    else if (touchY < previousY) upwardFrom = undefined
  }

  function pointerdown(event: PointerEvent, viewport?: HTMLElement | null) {
    reset()
    // A native scrollbar drag starts on the viewport. A click on a card has no scroll intent.
    if (event.pointerType === 'mouse' && event.target === viewport && readTop() > 1)
      upwardFrom = readTop()
  }

  function shift(delta: number) {
    if (upwardFrom !== undefined && Number.isFinite(delta))
      upwardFrom = Math.max(0, upwardFrom + delta)
  }

  function nearTop(scrollTop: number) {
    if (upwardFrom === undefined) return
    if (scrollTop > upwardFrom) {
      upwardFrom = undefined
      return
    }
    const allowReachTop = scrollTop <= 1
    upwardFrom = allowReachTop ? undefined : scrollTop
    return { allowReachTop }
  }

  return { wheel, keydown, touchstart, touchmove, pointerdown, nearTop, shift, reset }
}
