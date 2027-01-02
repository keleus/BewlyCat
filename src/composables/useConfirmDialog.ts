import { onKeyStroke } from '@vueuse/core'
import type { InjectionKey } from 'vue'
import { inject, nextTick, provide, ref } from 'vue'

export interface ConfirmDialogToggleField {
  id: string
  label: string
  value: boolean
  enabledLabel?: string
  disabledLabel?: string
}

export type ConfirmDialogVariant = 'default' | 'danger'
export type ConfirmDialogInitialFocus = 'panel' | 'cancel'

export interface ConfirmDialogOptions {
  title?: string
  confirmLabel?: string
  confirmVariant?: ConfirmDialogVariant
  initialFocus?: ConfirmDialogInitialFocus
  confirmOnEnter?: boolean
  confirmGuardMs?: number
  toggleFields?: ConfirmDialogToggleField[]
  signal?: AbortSignal
}

export interface ConfirmDialogService {
  confirm: (message: string, options?: ConfirmDialogOptions) => Promise<boolean>
}

export interface ConfirmDialogRequest {
  id: number
  message: string
  title?: string
  confirmLabel?: string
  confirmVariant?: ConfirmDialogVariant
  initialFocus?: ConfirmDialogInitialFocus
  confirmOnEnter?: boolean
  confirmGuardMs?: number
  toggleFields?: ConfirmDialogToggleField[]
  resolve: (confirmed: boolean) => void
  settled: boolean
}

export const confirmDialogKey: InjectionKey<ConfirmDialogService> = Symbol('CONFIRM_DIALOG')

export function useConfirmDialog(): ConfirmDialogService {
  const service = inject(confirmDialogKey)

  if (!service) throw new Error('ConfirmDialog service is not provided')

  return service
}

/**
 * Lightweight confirm host (no Dialog / Transition / Teleport).
 * Resolving the promise often mutates large page lists (favorites, history…);
 * doing that in the same tick as a Transition/Teleport teardown races Vue's
 * patcher and throws insertBefore NotFoundError under <App>.
 */
export function useConfirmDialogHost() {
  const activeConfirmDialog = ref<ConfirmDialogRequest>()
  const confirmDialogQueue: ConfirmDialogRequest[] = []
  let confirmDialogBusy = false
  let confirmDialogIdSeq = 0

  function showNextConfirmDialog() {
    activeConfirmDialog.value = confirmDialogQueue.shift()
  }

  function showConfirmDialog(
    message: string,
    options: ConfirmDialogOptions = {},
  ): Promise<boolean> {
    return new Promise((resolve) => {
      const { signal } = options
      if (signal?.aborted) return resolve(false)

      function cancel() {
        if (activeConfirmDialog.value?.id === request.id) {
          finishConfirmDialog(false)
          return
        }
        const index = confirmDialogQueue.indexOf(request)
        if (index === -1) return
        confirmDialogQueue.splice(index, 1)
        request.resolve(false)
      }

      const request: ConfirmDialogRequest = {
        id: ++confirmDialogIdSeq,
        message,
        title: options.title,
        confirmLabel: options.confirmLabel,
        confirmVariant: options.confirmVariant,
        initialFocus: options.initialFocus,
        confirmOnEnter: options.confirmOnEnter,
        confirmGuardMs: options.confirmGuardMs,
        toggleFields: options.toggleFields,
        resolve(confirmed) {
          signal?.removeEventListener('abort', cancel)
          resolve(confirmed && !signal?.aborted)
        },
        settled: false,
      }

      signal?.addEventListener('abort', cancel, { once: true })
      if (activeConfirmDialog.value || confirmDialogBusy) confirmDialogQueue.push(request)
      else activeConfirmDialog.value = request
    })
  }

  function finishConfirmDialog(confirmed: boolean) {
    const request = activeConfirmDialog.value
    if (!request || request.settled) return

    request.settled = true
    confirmDialogBusy = true
    // Unmount the overlay first; only then resolve so callers' DOM updates
    // (e.g. splicing favorite cards) never interleave with this node removal.
    activeConfirmDialog.value = undefined

    nextTick(() => {
      request.resolve(confirmed)
      confirmDialogBusy = false
      showNextConfirmDialog()
    })
  }

  onKeyStroke(
    'Escape',
    (e: KeyboardEvent) => {
      if (!activeConfirmDialog.value || e.defaultPrevented || e.isComposing || e.keyCode === 229)
        return
      e.preventDefault()
      e.stopPropagation()
      e.stopImmediatePropagation()
      finishConfirmDialog(false)
    },
    { dedupe: true },
  )

  provide(confirmDialogKey, {
    confirm: showConfirmDialog,
  })

  return {
    activeConfirmDialog,
    showConfirmDialog,
    finishConfirmDialog,
  }
}
