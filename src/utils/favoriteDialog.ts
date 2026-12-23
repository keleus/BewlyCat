/**
 * 收藏弹窗增强工具函数
 * 用于在B站收藏弹窗添加清空已选按钮、放大样式以及按整理规则自动勾选收藏夹
 */

import { settings } from '~/logic'
import type { FavoriteDialogAutoCheckPlan } from '~/utils/favoriteOrganizer'
import {
  getFavoriteDialogAutoCheckPlan,
  hasActiveFavoriteOrganizerRules,
} from '~/utils/favoriteOrganizer'
import { i18n } from '~/utils/i18n'
import {
  getVideoPageSignature,
  getVideoTargetKey,
  reconcileNativeFavoriteButtonAfterDialogSubmit,
  resolveCurrentVideoTarget,
} from '~/utils/quickFavorite'

let observer: MutationObserver | null = null

interface AutoCheckSession {
  videoKey: string
  initialPageSignature: string
  plan?: FavoriteDialogAutoCheckPlan | null
  planLoaded: boolean
  partialAllowed: boolean
  isApplying: boolean
  completed: boolean
  cancelled: boolean
  processedInputs: WeakSet<HTMLInputElement>
  processedFolderIds: Set<number>
  fallbackTimer?: number
}

const dialogAutoCheckSessions = new WeakMap<Element, AutoCheckSession>()
const pendingSubmitDialogStates = new Map<Element, boolean>()

/**
 * 创建清空已选按钮
 */
function createClearButton(container: Element): HTMLElement {
  const clearBtn = document.createElement('button')
  clearBtn.className = 'bewly-clear-selection-btn btn'
  clearBtn.textContent = String(i18n.global.t('favorite_dialog.clear_selected'))

  // 添加点击事件
  clearBtn.addEventListener('click', (e) => {
    e.preventDefault()
    e.stopPropagation()
    clearAllSelections(container)
  })

  return clearBtn
}

/**
 * 清空所有选中的收藏夹
 */
function clearAllSelections(container: Element) {
  const session = dialogAutoCheckSessions.get(container)
  if (session) cancelAutoCheckSession(session)

  const checkboxes = container.querySelectorAll<HTMLInputElement>(
    '.group-list ul li input[type="checkbox"]:checked',
  )

  checkboxes.forEach((checkbox) => {
    // 模拟点击来取消选中，这样可以触发 Vue 的响应式更新
    checkbox.click()
  })
}

const FAV_MARKED_ATTR = 'bewlyFavMarked'
const FULL_GUARD_BOUND_ATTR = 'bewlyFullGuardBound'
const SUBMIT_SYNC_BOUND_ATTR = 'bewlySubmitSyncBound'
const AUTO_CHECK_INTERACTION_BOUND_ATTR = 'bewlyAutoCheckInteractionBound'
const ADD_GROUP_STATE_BOUND_ATTR = 'bewlyAddGroupStateBound'
const ADD_GROUP_INPUT_OPEN_ATTR = 'bewlyInputOpen'
const FULL_DISABLED_CLASS = 'bewly-full-disabled'
const AUTO_CHECK_PARTIAL_FALLBACK_DELAY = 180

const addGroupObservers = new Map<HTMLElement, MutationObserver>()

function isInlineHidden(el: HTMLElement | null): boolean {
  if (!el) return true
  return el.style.display.trim().toLowerCase() === 'none'
}

/**
 * 同步收藏弹窗「新建收藏夹」输入框展开态到 .add-group 的 data-bewly-input-open 属性，
 * 替代 CSS 中的 :has([style*=...])，避免全页 style 变更触发文档级样式失效（#1606）。
 */
function bindAddGroupInputState(dialog: Element) {
  const addGroup = dialog.querySelector<HTMLElement>('.content .group-list .add-group')
  if (!addGroup) return

  const sync = () => {
    const inputGroup = addGroup.querySelector<HTMLElement>(':scope > .input-group')
    if (inputGroup && !isInlineHidden(inputGroup))
      addGroup.dataset[ADD_GROUP_INPUT_OPEN_ATTR] = 'true'
    else delete addGroup.dataset[ADD_GROUP_INPUT_OPEN_ATTR]
  }

  sync()
  if (addGroup.dataset[ADD_GROUP_STATE_BOUND_ATTR]) return

  addGroup.dataset[ADD_GROUP_STATE_BOUND_ATTR] = '1'
  let observedInputGroup: HTMLElement | null = null
  const groupObserver = new MutationObserver(() => {
    const currentInputGroup = addGroup.querySelector<HTMLElement>(':scope > .input-group')
    if (currentInputGroup && currentInputGroup !== observedInputGroup) {
      observedInputGroup = currentInputGroup
      groupObserver.observe(currentInputGroup, {
        attributes: true,
        attributeFilter: ['style'],
      })
    }
    sync()
  })

  groupObserver.observe(addGroup, { childList: true })
  const initialInputGroup = addGroup.querySelector<HTMLElement>(':scope > .input-group')
  if (initialInputGroup) {
    observedInputGroup = initialInputGroup
    groupObserver.observe(initialInputGroup, {
      attributes: true,
      attributeFilter: ['style'],
    })
  }
  addGroupObservers.set(addGroup, groupObserver)
}

function cleanupDisconnectedAddGroupObservers() {
  for (const [addGroup, groupObserver] of addGroupObservers) {
    if (addGroup.isConnected) continue
    groupObserver.disconnect()
    addGroupObservers.delete(addGroup)
  }
}

/**
 * 判断收藏夹是否已满（原生会为其 label 添加 disable 类）
 */
function isFullFolder(label: HTMLElement): boolean {
  return label.classList.contains('disable')
}

/**
 * 标记「已满且视频原本不在其中」的收藏夹，用于灰色禁用外观与点击拦截
 */
function markFullDisabledFolders(dialog: Element) {
  dialog.querySelectorAll<HTMLElement>('.group-list li label').forEach((label) => {
    if (label.dataset[FAV_MARKED_ATTR]) return

    const input = label.querySelector<HTMLInputElement>('input[type="checkbox"]')
    if (!input) return

    if (!input.checked && isFullFolder(label)) label.classList.add(FULL_DISABLED_CLASS)

    label.dataset[FAV_MARKED_ATTR] = '1'
  })
}

/**
 * 是否应阻止勾选：收藏夹已满、当前未勾选，且视频原本不在其中
 */
function shouldBlockFullFolderToggle(label: HTMLElement, target: Element): boolean {
  if (!label.classList.contains(FULL_DISABLED_CLASS)) return false

  const input = label.querySelector<HTMLInputElement>('input[type="checkbox"]')
  // checkbox 的 click 捕获阶段已经执行预激活并翻转 checked；点击 label 时则尚未翻转。
  // preventDefault 会让 checkbox 恢复预激活前的状态，同时仍允许取消已选项。
  return !!input && (target === input ? input.checked : !input.checked)
}

/**
 * 显示与 B 站一致的「收藏夹已满」提示
 */
function showFolderFullMessage(anchor: HTMLElement) {
  document.querySelectorAll('.bili-msg').forEach((el) => el.remove())

  const message = document.createElement('div')
  message.className = 'bili-msg error'
  message.textContent = String(i18n.global.t('favorite_dialog.folder_full'))
  document.body.appendChild(message)

  const rect = anchor.getBoundingClientRect()
  const scrollTop = (document.scrollingElement || document.documentElement).scrollTop
  message.style.left = `${rect.left + rect.width / 2 - message.offsetWidth / 2}px`
  message.style.top = `${rect.top + scrollTop - (message.offsetHeight + 10)}px`
  message.classList.add('show')

  window.setTimeout(() => message.remove(), 2000)
}

/**
 * 拦截对已满收藏夹的勾选，并弹出提示
 */
function bindFullFolderGuard(dialog: Element) {
  const element = dialog as HTMLElement
  if (element.dataset[FULL_GUARD_BOUND_ATTR]) return

  element.dataset[FULL_GUARD_BOUND_ATTR] = '1'

  element.addEventListener(
    'click',
    (event) => {
      const target = event.target
      if (!(target instanceof Element)) return

      const label = target.closest<HTMLElement>('.group-list li label')
      if (!label || !shouldBlockFullFolderToggle(label, target)) return

      event.preventDefault()
      event.stopPropagation()
      showFolderFullMessage(label)
    },
    true,
  )
}

/**
 * 监听原生收藏弹窗确认按钮，关闭后与快速收藏手动点亮的按钮状态对齐。
 */
function bindDialogSubmitSync(dialog: Element) {
  const element = dialog as HTMLElement
  if (element.dataset[SUBMIT_SYNC_BOUND_ATTR]) return

  element.dataset[SUBMIT_SYNC_BOUND_ATTR] = '1'
  element.addEventListener(
    'click',
    (event) => {
      const target = event.target
      if (!(target instanceof Element)) return

      const submitBtn = target.closest<HTMLElement>('.bottom .btn')
      if (
        !submitBtn ||
        submitBtn.classList.contains('bewly-clear-selection-btn') ||
        submitBtn.classList.contains('disable')
      )
        return

      const hasCheckedFolders =
        element.querySelectorAll('.group-list ul li input[type="checkbox"]:checked').length > 0
      pendingSubmitDialogStates.set(element, hasCheckedFolders)
    },
    true,
  )
}

function flushDisconnectedSubmitDialogs() {
  for (const [dialog, hasCheckedFolders] of pendingSubmitDialogStates) {
    if (dialog.isConnected) continue
    pendingSubmitDialogStates.delete(dialog)
    reconcileNativeFavoriteButtonAfterDialogSubmit(hasCheckedFolders)
  }
}

function cancelAutoCheckSession(session: AutoCheckSession) {
  session.cancelled = true
  if (session.fallbackTimer !== undefined) {
    window.clearTimeout(session.fallbackTimer)
    session.fallbackTimer = undefined
  }
}

function bindAutoCheckUserInteractionCancel(dialog: HTMLElement, session: AutoCheckSession) {
  if (dialog.dataset[AUTO_CHECK_INTERACTION_BOUND_ATTR]) return

  dialog.dataset[AUTO_CHECK_INTERACTION_BOUND_ATTR] = '1'
  const handleUserInteraction = (event: Event) => {
    if (!event.isTrusted || session.isApplying || session.completed || session.cancelled) return
    if (event instanceof KeyboardEvent && event.key !== ' ' && event.key !== 'Enter') return
    const target = event.target
    if (!(target instanceof Element)) return

    if (target.closest('.group-list ul li, .bewly-clear-selection-btn, .bottom .btn'))
      cancelAutoCheckSession(session)
  }

  dialog.addEventListener('click', handleUserInteraction, true)
  dialog.addEventListener('keydown', handleUserInteraction, true)
  dialog.addEventListener('change', handleUserInteraction, true)
}

function collectPendingMatchedCheckboxes(
  listItems: HTMLElement[],
  plan: FavoriteDialogAutoCheckPlan,
  session: AutoCheckSession,
): HTMLInputElement[] {
  const rows = listItems.map((item) => {
    const label = item.querySelector<HTMLElement>('label')
    const input = label?.querySelector<HTMLInputElement>('input[type="checkbox"]') ?? null
    const title = label?.querySelector<HTMLElement>('.fav-title')?.textContent?.trim() ?? ''
    return { label, input, title }
  })

  const planFolderIds = new Set(plan.folders.map((folder) => folder.id))
  const prefixOrderMatch =
    rows.length > 0 &&
    rows.length <= plan.folders.length &&
    rows.every((row, index) => row.title === plan.folders[index].title.trim())

  const remainingMatchedIdsByTitle = new Map<string, number[]>()
  for (const folder of plan.folders) {
    if (!plan.matchedFolderIds.has(folder.id) || session.processedFolderIds.has(folder.id)) continue
    const title = folder.title.trim()
    const bucket = remainingMatchedIdsByTitle.get(title)
    if (bucket) bucket.push(folder.id)
    else remainingMatchedIdsByTitle.set(title, [folder.id])
  }

  const targets: HTMLInputElement[] = []
  rows.forEach((row, index) => {
    if (!row.label || !row.input) return
    if (session.processedInputs.has(row.input)) return

    let resolvedFolderId: number | null = null
    let matchedFolderId: number | null = null
    const valueId = Number(row.input.value)
    if (Number.isSafeInteger(valueId) && valueId > 0 && planFolderIds.has(valueId)) {
      resolvedFolderId = valueId
      if (plan.matchedFolderIds.has(valueId)) matchedFolderId = valueId
    } else if (prefixOrderMatch) {
      resolvedFolderId = plan.folders[index].id
      if (plan.matchedFolderIds.has(resolvedFolderId)) matchedFolderId = resolvedFolderId
    } else if (row.title) {
      const candidates = remainingMatchedIdsByTitle.get(row.title)
      while (candidates?.length) {
        const candidateId = candidates.shift()!
        if (!session.processedFolderIds.has(candidateId)) {
          matchedFolderId = candidateId
          break
        }
      }
    }

    if (resolvedFolderId !== null) session.processedInputs.add(row.input)
    if (matchedFolderId === null) return

    session.processedInputs.add(row.input)
    if (session.processedFolderIds.has(matchedFolderId)) return
    session.processedFolderIds.add(matchedFolderId)

    if (
      isFullFolder(row.label) ||
      row.label.classList.contains(FULL_DISABLED_CLASS) ||
      row.input.disabled ||
      row.input.checked
    )
      return

    targets.push(row.input)
  })

  return targets
}

function tryApplyAutoCheck(dialog: HTMLElement, allowPartial = false) {
  const session = dialogAutoCheckSessions.get(dialog)
  if (!session || session.completed || session.cancelled || !session.planLoaded) return
  if (!dialog.isConnected || !settings.value.favoriteOrganizerAutoCheckDialog) {
    cancelAutoCheckSession(session)
    return
  }

  const plan = session.plan
  if (!plan || plan.isAlreadyFavorited || !plan.matchedFolderIds.size) {
    session.completed = true
    if (session.fallbackTimer !== undefined) {
      window.clearTimeout(session.fallbackTimer)
      session.fallbackTimer = undefined
    }
    return
  }

  if (getVideoPageSignature() !== session.initialPageSignature) {
    cancelAutoCheckSession(session)
    return
  }

  const listItems = Array.from(dialog.querySelectorAll<HTMLElement>('.group-list ul li'))
  if (!listItems.length) return

  if (allowPartial) session.partialAllowed = true

  if (!session.partialAllowed && listItems.length < plan.folders.length) {
    if (session.fallbackTimer === undefined) {
      session.fallbackTimer = window.setTimeout(() => {
        session.fallbackTimer = undefined
        tryApplyAutoCheck(dialog, true)
      }, AUTO_CHECK_PARTIAL_FALLBACK_DELAY)
    }
    return
  }

  if (session.fallbackTimer !== undefined) {
    window.clearTimeout(session.fallbackTimer)
    session.fallbackTimer = undefined
  }

  markFullDisabledFolders(dialog)
  const checkboxes = collectPendingMatchedCheckboxes(listItems, plan, session)
  session.isApplying = true
  try {
    for (const checkbox of checkboxes) {
      if (session.cancelled || !dialog.isConnected) break
      if (checkbox.disabled || checkbox.checked) continue
      checkbox.click()
    }
  } finally {
    session.isApplying = false
  }

  if (session.processedFolderIds.size >= plan.matchedFolderIds.size) session.completed = true
}

function startDialogAutoCheck(dialog: Element) {
  if (!(dialog instanceof HTMLElement)) return
  if (dialogAutoCheckSessions.has(dialog)) return
  if (!settings.value.favoriteOrganizerAutoCheckDialog || !hasActiveFavoriteOrganizerRules()) return

  const initialHref = location.href
  const session: AutoCheckSession = {
    videoKey: '',
    initialPageSignature: getVideoPageSignature(initialHref),
    planLoaded: false,
    partialAllowed: false,
    isApplying: false,
    completed: false,
    cancelled: false,
    processedInputs: new WeakSet<HTMLInputElement>(),
    processedFolderIds: new Set<number>(),
  }
  dialogAutoCheckSessions.set(dialog, session)
  bindAutoCheckUserInteractionCancel(dialog, session)

  void resolveCurrentVideoTarget(initialHref)
    .then((target) => {
      if (!target || !dialog.isConnected || session.cancelled) return null
      session.videoKey = getVideoTargetKey(target)
      return getFavoriteDialogAutoCheckPlan(target)
    })
    .then((plan) => {
      if (!dialog.isConnected || session.cancelled) return
      session.plan = plan
      session.planLoaded = true
      tryApplyAutoCheck(dialog)
    })
    .catch((error) => {
      console.error('[BewlyCat] 原生收藏弹窗自动勾选计算失败:', error)
      cancelAutoCheckSession(session)
    })
}

/**
 * 应用放大样式到收藏弹窗
 */
function applyEnlargedStyle(dialog: Element) {
  if (settings.value.enlargeFavoriteDialog) {
    dialog.classList.add('bewly-enlarged-favorite-dialog')
  } else {
    dialog.classList.remove('bewly-enlarged-favorite-dialog')
  }
}

/**
 * 注入清空按钮到收藏弹窗
 */
function injectClearButton(dialog: Element) {
  // 检查是否已经注入过
  if (dialog.querySelector('.bewly-clear-selection-btn')) {
    return
  }

  // 找到底部按钮容器
  const bottomContainer = dialog.querySelector('.bottom')
  if (!bottomContainer) {
    return
  }

  // 创建清空按钮
  const clearBtn = createClearButton(dialog)

  // 找到确认按钮
  const submitBtn = bottomContainer.querySelector('.btn')
  if (submitBtn) {
    // 将清空按钮插入到确认按钮之前
    bottomContainer.insertBefore(clearBtn, submitBtn)
  } else {
    // 如果没有确认按钮，直接追加到容器开头
    bottomContainer.prepend(clearBtn)
  }
}

/**
 * 增强收藏弹窗
 */
function enhanceFavoriteDialog(dialog: Element) {
  // 同步新建收藏夹输入展开态（替代 CSS :has([style*=])）
  bindAddGroupInputState(dialog)

  // 应用放大样式
  applyEnlargedStyle(dialog)

  // 注入清空按钮
  injectClearButton(dialog)

  // 标记已满且原本不在其中的收藏夹，并拦截对它们的勾选
  markFullDisabledFolders(dialog)
  bindFullFolderGuard(dialog)
  bindDialogSubmitSync(dialog)
  startDialogAutoCheck(dialog)
  if (dialog instanceof HTMLElement) tryApplyAutoCheck(dialog)
}

/**
 * 初始化收藏弹窗增强功能
 * 监听 DOM 变化，当收藏弹窗出现时应用增强功能（清空按钮和放大样式）
 */
export function initFavoriteDialogEnhancement() {
  // 如果已经初始化过，先清理
  if (observer) {
    observer.disconnect()
  }

  const PLAYER_CONTAINER_SELECTOR = '.bpx-player-container, .bilibili-player'
  const pendingDisabledContexts = new Set<HTMLElement>()
  let markFoldersQueued = false

  const flushDisabledFolders = () => {
    markFoldersQueued = false
    for (const context of pendingDisabledContexts) {
      if (context.isConnected) {
        bindAddGroupInputState(context)
        markFullDisabledFolders(context)
        tryApplyAutoCheck(context)
      }
    }
    pendingDisabledContexts.clear()
  }

  const scheduleMarkDisabledFolders = (context: HTMLElement) => {
    pendingDisabledContexts.add(context)
    if (markFoldersQueued) return
    markFoldersQueued = true
    queueMicrotask(flushDisabledFolders)
  }

  // 创建 MutationObserver 监听 DOM 变化
  observer = new MutationObserver((mutations) => {
    let hasRemovedNodes = false
    for (const mutation of mutations) {
      if (
        (pendingSubmitDialogStates.size > 0 || addGroupObservers.size > 0) &&
        mutation.removedNodes.length > 0
      )
        hasRemovedNodes = true
      if (mutation.addedNodes.length === 0) continue
      // 跳过播放器内部高频弹幕与控件变更，收藏弹窗不会挂载在播放器内。
      if (mutation.target instanceof Element && mutation.target.closest(PLAYER_CONTAINER_SELECTOR))
        continue

      // 检查新增的节点
      for (let i = 0; i < mutation.addedNodes.length; i++) {
        const node = mutation.addedNodes[i]
        if (!(node instanceof HTMLElement)) {
          const context =
            mutation.target instanceof Element
              ? mutation.target.closest<HTMLElement>('.collection-m-exp')
              : null
          if (context) scheduleMarkDisabledFolders(context)
          continue
        }

        if (node.classList.contains('collection-m-exp')) {
          bindAddGroupInputState(node)
          startDialogAutoCheck(node)
          // 延迟一点注入，确保弹窗内容已渲染
          setTimeout(() => {
            enhanceFavoriteDialog(node)
          }, 100)
          continue
        }

        // 收藏夹行异步渲染时补打灰色禁用标记并尝试自动勾选（同批微任务合并）
        const context = node.closest<HTMLElement>('.collection-m-exp')
        if (context) {
          scheduleMarkDisabledFolders(context)
          continue
        }

        if (node.childElementCount > 0) {
          const dialog = node.querySelector<HTMLElement>('.collection-m-exp')
          if (dialog) {
            bindAddGroupInputState(dialog)
            startDialogAutoCheck(dialog)
            setTimeout(() => {
              enhanceFavoriteDialog(dialog)
            }, 100)
          }
        }
      }
    }
    if (hasRemovedNodes) {
      if (pendingSubmitDialogStates.size > 0) flushDisconnectedSubmitDialogs()
      if (addGroupObservers.size > 0) cleanupDisconnectedAddGroupObservers()
    }
  })

  // 开始监听 body 的子节点变化
  observer.observe(document.body, {
    childList: true,
    subtree: true,
  })

  // 同时检查页面上是否已存在收藏弹窗
  const existingDialog = document.querySelector('.collection-m-exp')
  if (existingDialog) {
    enhanceFavoriteDialog(existingDialog)
  }
}

/**
 * 停止收藏弹窗增强功能
 */
export function stopFavoriteDialogEnhancement() {
  if (observer) {
    observer.disconnect()
    observer = null
  }

  pendingSubmitDialogStates.clear()
  for (const groupObserver of addGroupObservers.values()) groupObserver.disconnect()
  addGroupObservers.clear()

  // 移除所有已注入的按钮
  document.querySelectorAll('.bewly-clear-selection-btn').forEach((btn) => btn.remove())
}
