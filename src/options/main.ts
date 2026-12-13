// uno.css 已由统一 UI 构建在 src/contentScripts/index.ts 引入并通过 chunks/shadowStyles.js 共享，避免重复导入告警。
import 'vue-toastification/dist/index.css'
import '~/styles/variables.scss'
import '~/styles/main.scss'
import '~/styles/toast.scss'
import '~/styles/transitionAndTransitionGroup.scss'
import '~/styles/segmentLiquidIndicator.scss'
import '~/styles/segmentControl.scss'
import '~/styles/menu.scss'
import '~/styles/fonts.scss'
import './options.scss'
import { createApp } from 'vue'

import { localSettingsReady, settings, settingsReady } from '~/logic'
import { setupApp } from '~/logic/common-setup'
import { setActiveLocale } from '~/utils/i18n'
import { setBilibiliCookieSnapshot } from '~/utils/main'
import { mountShadowStyles } from '~/utils/shadowStyles'
import { isDownloadsPermissionPromptUrl } from '~/utils/videoScreenshotDownload'

import Options from './Options.vue'
import { registerSettingsComponents } from './settingsComponents'

import RESET_BEWLY_CSS from '~/styles/reset.css?raw'

const BILIBILI_URL = 'https://www.bilibili.com/'

// 扩展页的 document.cookie 读不到 B 站登录态，收藏夹整理等功能依赖这份快照。
async function syncBilibiliCookies() {
  try {
    const cookies = await browser.cookies.getAll({ url: BILIBILI_URL })
    setBilibiliCookieSnapshot(new Map(cookies.map((cookie) => [cookie.name, cookie.value])))
  } catch (error) {
    console.error('[BewlyCat] 读取 B 站 Cookie 失败:', error)
  }
}

function mountOptionsPage() {
  // 与内容脚本共享 Shadow DOM 基础样式（chunks/shadowStyles.js），
  // 入口与懒加载分块样式按需注册并同步注入 shadowRoot；宿主页面仅通过 ./host.css 加载页面壳与 toast 样式。
  const host = document.createElement('div')
  host.id = 'bewly'

  const shadowRoot = host.attachShadow({ mode: 'open' })
  const resetStyle = document.createElement('style')
  resetStyle.textContent = RESET_BEWLY_CSS
  shadowRoot.appendChild(resetStyle)
  mountShadowStyles(shadowRoot)

  const root = document.createElement('div')
  shadowRoot.appendChild(root)
  document.body.appendChild(host)

  const app = createApp(Options)
  setupApp(app)
  registerSettingsComponents(app)
  app.mount(root)
}

async function bootstrap() {
  setBilibiliCookieSnapshot(new Map())
  const isPermissionPrompt = isDownloadsPermissionPromptUrl()

  if (!isPermissionPrompt) {
    browser.cookies.onChanged.addListener(({ cookie }) => {
      const normalizedDomain = cookie.domain.trim().toLowerCase().replace(/^\.+/, '')
      if (normalizedDomain === 'bilibili.com' || normalizedDomain.endsWith('.bilibili.com'))
        void syncBilibiliCookies()
    })
  }

  await Promise.all(
    isPermissionPrompt
      ? [settingsReady, localSettingsReady]
      : [settingsReady, localSettingsReady, syncBilibiliCookies()],
  )
  await setActiveLocale(settings.value.language)
  mountOptionsPage()
}

void bootstrap()
