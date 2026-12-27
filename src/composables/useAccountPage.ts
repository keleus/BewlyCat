import { onBeforeUnmount } from 'vue'

import { useConfirmDialog } from '~/composables/useConfirmDialog'
import { useTopBarStore } from '~/stores/topBarStore'
import { getCSRF, getUserID } from '~/utils/main'

/** 账号页随登录身份重建。Cookie 可能先于顶栏更新，写入和回调还要核对页面所属账号。 */
export function useAccountPage() {
  const topBarStore = useTopBarStore()
  const accountId = getUserID()
  const lifetime = new AbortController()
  const { confirm } = useConfirmDialog()
  onBeforeUnmount(() => lifetime.abort())

  function isCurrentAccount() {
    return (
      !lifetime.signal.aborted &&
      topBarStore.isLogin &&
      Number(accountId) > 0 &&
      topBarStore.accountMid === Number(accountId) &&
      getUserID() === accountId
    )
  }

  async function confirmAccountAction(message: string) {
    if (!isCurrentAccount()) return false
    const csrf = getCSRF()
    if (!csrf) return false
    const confirmed = await confirm(message, { signal: lifetime.signal })
    return confirmed && isCurrentAccount() && getCSRF() === csrf
  }

  return { accountId, isCurrentAccount, confirmAccountAction }
}
