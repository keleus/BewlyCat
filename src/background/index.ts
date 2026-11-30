import browser from 'webextension-polyfill'

import { isContentScriptTargetUrl } from '~/constants/contentScript'
import {
  BILIBILI_DESKTOP_USER_AGENT,
  getBilibiliDesktopNavigatorValues,
  isBilibiliWwwUrl,
  isPreventMobileRedirectEnabled,
} from '~/utils/bilibiliDesktopNavigation'
import { GET_BROWSER_INFO_MESSAGE, getExtensionBrowserInfo } from '~/utils/browserInfo'
import { onMessage } from '~/utils/messaging'

import { isAppClientRequestUrl, setupAppClient } from './appClient'
import { setupCommentAiFilter } from './commentAiFilter'
import { setupContentScriptRefreshPrompt } from './contentScriptRefreshPrompt'
import { setupHostPermissionsDiagnostics } from './hostPermissions'
import { setupLoginStateWatcher } from './loginStateWatcher'
import { setupApiMsgListeners } from './messageListeners/api'
import { setupTabMsgListeners } from './messageListeners/tabs'
import { setupSettingsCloudSync } from './settingsCloudSync'
import { setupSettingsPage } from './settingsPage'
import { setupSettingsStorageCoordinator } from './settingsStorageCoordinator'
import { setupTopBarStateBroker } from './topBarStateBroker'
import { setupWatchLaterStateBroker } from './watchLaterStateBroker'
import { initWbiKeys } from './wbiSign'

// Initialize extension and set up message handlers
browser.runtime.onInstalled.addListener(async () => {
  console.log('Extension installed')
})

const PREVENT_MOBILE_REDIRECT_RULE_ID = 1001
const preventMobileRedirectRule: browser.DeclarativeNetRequest.Rule = {
  id: PREVENT_MOBILE_REDIRECT_RULE_ID,
  priority: 2,
  action: {
    type: 'modifyHeaders',
    requestHeaders: [
      {
        header: 'user-agent',
        operation: 'set',
        value: BILIBILI_DESKTOP_USER_AGENT,
      },
      {
        header: 'sec-ch-ua-mobile',
        operation: 'set',
        value: '?0',
      },
      {
        header: 'sec-ch-ua-platform',
        operation: 'set',
        value: '"Windows"',
      },
    ],
  },
  condition: {
    regexFilter: '^https?://www\\.bilibili\\.com/',
    resourceTypes: ['main_frame'],
  },
}

const isFirefoxBuild = Boolean(process.env.FIREFOX)
let preventMobileRedirectEnabled = false

async function syncPreventMobileRedirectRule(enabled: boolean) {
  if (isFirefoxBuild) return

  try {
    await browser.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [PREVENT_MOBILE_REDIRECT_RULE_ID],
      addRules: enabled ? [preventMobileRedirectRule] : [],
    })
  } catch (error) {
    console.error('[BewlyCat] Failed to update the mobile redirect compatibility rule:', error)
  }
}

let preventMobileRedirectApplied = false

function applyPreventMobileRedirectSetting(storedSettings: unknown) {
  const enabled = isPreventMobileRedirectEnabled(storedSettings)
  // 任一设置项变化都会触发；规则重建在浏览器主进程执行，开关未变时跳过。
  if (preventMobileRedirectApplied && enabled === preventMobileRedirectEnabled)
    return Promise.resolve()

  preventMobileRedirectApplied = true
  preventMobileRedirectEnabled = enabled
  return syncPreventMobileRedirectRule(enabled)
}

const preventMobileRedirectReady = browser.storage.local.get('settings').then((result) => {
  // 启动读取期间已收到变更时，变更值更新，不能被启动快照覆盖。
  if (!preventMobileRedirectApplied) return applyPreventMobileRedirectSetting(result.settings)
})

browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local' || !changes.settings) return

  void applyPreventMobileRedirectSetting(changes.settings.newValue)
})

// 扩展启动时初始化 WBI 密钥
initWbiKeys().catch((error) => {
  console.error('[BewlyCat] WBI keys initialization error:', error)
})

const BILIBILI_SEARCH_GET_URL_PATTERN =
  /^https:\/\/api\.bilibili\.com\/x\/web-interface\/(?:wbi\/)?search\//

function isExtensionUri(url: string) {
  return new URL(url).origin === new URL(browser.runtime.getURL('')).origin
}

// Firefox specific header handling
if (isFirefoxBuild) {
  browser.webRequest.onBeforeSendHeaders.addListener(
    async (details: any) => {
      const requestHeaders: browser.WebRequest.HttpHeaders = []
      await preventMobileRedirectReady
      if (
        preventMobileRedirectEnabled &&
        details.type === 'main_frame' &&
        isBilibiliWwwUrl(details.url)
      ) {
        let hasUserAgent = false
        for (const header of details.requestHeaders || []) {
          const headerName = header.name.toLowerCase()
          if (headerName === 'user-agent') {
            requestHeaders.push({
              name: header.name,
              value: getBilibiliDesktopNavigatorValues(header.value || navigator.userAgent)
                .userAgent,
            })
            hasUserAgent = true
          } else if (headerName === 'sec-ch-ua-mobile') {
            requestHeaders.push({ name: header.name, value: '?0' })
          } else if (headerName === 'sec-ch-ua-platform') {
            requestHeaders.push({ name: header.name, value: '"Windows"' })
          } else {
            requestHeaders.push(header)
          }
        }

        if (!hasUserAgent)
          requestHeaders.push({
            name: 'User-Agent',
            value: getBilibiliDesktopNavigatorValues(navigator.userAgent).userAgent,
          })

        return { ...details, requestHeaders }
      }

      // 后台发出的 APP 接口请求与 PiliPlus 一致：不带 Origin，Referer 固定为主站
      if (
        details.documentUrl &&
        isExtensionUri(details.documentUrl) &&
        isAppClientRequestUrl(details.url)
      ) {
        for (const header of details.requestHeaders || []) {
          const headerName = header.name.toLowerCase()
          if (headerName !== 'origin' && headerName !== 'referer') requestHeaders.push(header)
        }
        requestHeaders.push({ name: 'Referer', value: 'https://www.bilibili.com' })
        return { ...details, requestHeaders }
      }

      if (
        details.documentUrl &&
        (isExtensionUri(details.documentUrl) || isContentScriptTargetUrl(details.documentUrl))
      ) {
        const url = new URL(details.documentUrl)
        const extensionUri = isExtensionUri(details.documentUrl)
        details.requestHeaders = details.requestHeaders || []
        const multiAccountCookieHeader = details.requestHeaders.find(
          (header: browser.WebRequest.HttpHeaders[number]) =>
            header.name.toLowerCase() === 'firefox-multi-account-cookie',
        )

        const isExtensionSearchGet =
          extensionUri &&
          details.method?.toUpperCase() === 'GET' &&
          BILIBILI_SEARCH_GET_URL_PATTERN.test(details.url)
        let hasOrigin = false
        let hasReferer = false

        for (const header of details.requestHeaders) {
          const headerName = header.name.toLowerCase()
          if (headerName === 'firefox-multi-account-cookie') continue
          if (multiAccountCookieHeader && headerName === 'cookie') continue
          if (headerName === 'origin') {
            hasOrigin = true
            requestHeaders.push({
              name: header.name,
              value: extensionUri ? 'https://www.bilibili.com' : url.origin,
            })
          } else if (headerName === 'referer') {
            hasReferer = true
            requestHeaders.push({
              name: header.name,
              value: isExtensionSearchGet
                ? 'https://www.bilibili.com/'
                : extensionUri
                  ? 'https://www.bilibili.com'
                  : url.origin,
            })
          } else {
            requestHeaders.push(header)
          }
        }

        // 与 assets/rules.json 中 Chrome DNR 规则保持一致：
        // Firefox 后台 GET 搜索请求缺失 Origin/Referer 时主动补齐，避免触发风控。
        if (isExtensionSearchGet) {
          if (!hasOrigin) requestHeaders.push({ name: 'Origin', value: 'https://www.bilibili.com' })
          if (!hasReferer)
            requestHeaders.push({ name: 'Referer', value: 'https://www.bilibili.com/' })
        }

        if (multiAccountCookieHeader)
          requestHeaders.push({ name: 'cookie', value: multiAccountCookieHeader.value ?? '' })

        return { ...details, requestHeaders }
      }
    },
    { urls: ['<all_urls>'] },
    ['blocking', 'requestHeaders'],
  )
}

// 消息接收端必须早于其余初始化：模块求值期间一旦抛错，后面所有注册都不会执行，
// content script 就会把所有消息都当成「没有接收端」，误判后台已停用。
onMessage(GET_BROWSER_INFO_MESSAGE, getExtensionBrowserInfo)

// 单个 setup 抛错不应连坐其余监听器，也不应让模块求值中断。
function runBackgroundSetup(name: string, setup: () => void) {
  try {
    setup()
  } catch (error) {
    console.error(`[BewlyCat] background setup failed: ${name}`, error)
  }
}

console.log('[BewlyCat] boot:start')
runBackgroundSetup('settingsPage', setupSettingsPage)
runBackgroundSetup('settingsStorageCoordinator', setupSettingsStorageCoordinator)
runBackgroundSetup('settingsCloudSync', setupSettingsCloudSync)
runBackgroundSetup('apiMsgListeners', setupApiMsgListeners)
runBackgroundSetup('commentAiFilter', setupCommentAiFilter)
runBackgroundSetup('appClient', setupAppClient)
runBackgroundSetup('tabMsgListeners', setupTabMsgListeners)
runBackgroundSetup('topBarStateBroker', setupTopBarStateBroker)
runBackgroundSetup('watchLaterStateBroker', setupWatchLaterStateBroker)
runBackgroundSetup('contentScriptRefreshPrompt', setupContentScriptRefreshPrompt)
runBackgroundSetup('hostPermissionsDiagnostics', setupHostPermissionsDiagnostics)
runBackgroundSetup('loginStateWatcher', setupLoginStateWatcher)
console.log('[BewlyCat] boot:ready')

// 动态列表缓存已随「想看」移除，清理旧版本留在 IndexedDB 中的缓存。
indexedDB.deleteDatabase('bewlycat-cache').onerror = () => {}
