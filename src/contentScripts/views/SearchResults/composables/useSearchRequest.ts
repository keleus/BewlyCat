import { onScopeDispose, ref, shallowRef } from 'vue'

import type { ApiRequestOptions } from '~/utils/api'
import { isBilibiliRiskControl } from '~/utils/bilibiliApiError'
import { i18n } from '~/utils/i18n'

import type { SearchCategory } from '../types'

export interface SearchRequestOptions {
  page?: number
  pageSize?: number
  context?: string
  [key: string]: any
}

export interface SearchRequestState<T = any> {
  isLoading: boolean
  error: string
  results: T
  totalResults: number
  totalPages: number
  context: string
}

/**
 * 搜索请求的通用 composable
 * 管理搜索状态、错误处理和请求取消
 */
export function useSearchRequest<T = any>(category: SearchCategory) {
  const isLoading = ref(false)
  const error = ref('')
  const results = shallowRef<T | null>(null)
  const totalResults = ref(0)
  const totalPages = ref(0)
  const context = ref('')
  const lastResponse = shallowRef<any>(null)

  // 请求令牌，用于取消过期的请求
  let activeRequestToken: symbol | null = null
  let activeController: AbortController | null = null
  let disposed = false

  function cancelActiveRequest() {
    activeRequestToken = null
    activeController?.abort()
    activeController = null
  }

  onScopeDispose(() => {
    disposed = true
    cancelActiveRequest()
  })

  /**
   * 执行搜索请求
   * @param keyword 搜索关键词
   * @param searchFn 实际的搜索函数
   * @param options 额外的搜索参数
   * @returns 搜索是否成功
   */
  async function search(
    keyword: string,
    searchFn: (params: any, request: ApiRequestOptions) => Promise<any>,
    options: SearchRequestOptions = {},
  ): Promise<boolean> {
    if (disposed) return false
    cancelActiveRequest()
    if (!keyword.trim()) {
      isLoading.value = false
      error.value = ''
      results.value = null
      return false
    }

    isLoading.value = true
    error.value = ''

    const requestToken = Symbol('search-request')
    const controller = new AbortController()
    activeRequestToken = requestToken
    activeController = controller

    try {
      const response = await searchFn(
        {
          keyword,
          ...options,
        },
        { signal: controller.signal },
      )

      // 检查请求是否已过期
      if (activeRequestToken !== requestToken) return false

      if (isBilibiliRiskControl(response)) {
        error.value = i18n.global.t('search.risk_control')
        return false
      }

      if (!response || response.code !== 0) {
        error.value = i18n.global.t('search.search_failed')
        return false
      }

      // 保存响应数据供外部使用
      lastResponse.value = response

      return true
    } catch (err) {
      if (activeRequestToken !== requestToken) return false
      console.error(`Search error for ${category}:`, err)
      error.value = isBilibiliRiskControl(err)
        ? i18n.global.t('search.risk_control')
        : i18n.global.t('search.search_error')
      return false
    } finally {
      if (activeRequestToken === requestToken) {
        isLoading.value = false
        activeController = null
      }
    }
  }

  /**
   * 重置搜索状态
   */
  function reset() {
    isLoading.value = false
    results.value = null
    totalResults.value = 0
    totalPages.value = 0
    context.value = ''
    error.value = ''
    lastResponse.value = null
    cancelActiveRequest()
  }

  return {
    isLoading,
    error,
    results,
    totalResults,
    totalPages,
    context,
    lastResponse,
    search,
    reset,
  }
}
