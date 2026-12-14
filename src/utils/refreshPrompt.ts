import browser from 'webextension-polyfill'

import type { ContentScriptIdentity } from '~/constants/contentScript'
import { CONTENT_SCRIPT_COMMIT, REFRESH_ALL_CONTENT_SCRIPT_TABS } from '~/constants/contentScript'
import { LanguageType } from '~/enums/appEnums'
import { getBuiltinTheme } from '~/theme/builtin'
import { resolveTheme, validateTheme } from '~/theme/core'
import type { ThemePackState } from '~/theme/protocol'
import { getThemePackRecordStorageKey, THEME_PACK_STATE_STORAGE_KEY } from '~/theme/protocol'
import type { RunningPageScriptIdentity } from '~/utils/pageScriptIdentity'

import { version as extensionVersion } from '../../package.json'

export type RefreshPromptReason =
  | 'version-mismatch'
  | 'identity-mismatch'
  | 'legacy-content-script'
  | 'content-script-unreachable'
  | 'content-script-check-failed'
  | 'context-invalidated'
  | 'background-unreachable'
  | 'extension-reloaded'

export interface RefreshPromptUpdate {
  at: number
  version: string
  commit?: string
  previousVersion?: string
}

export interface PageInjectionDiagnostic {
  pageLoadingInjected?: boolean
  contentScriptInitialized?: boolean
  hasBewlyHost?: boolean
  startupAutoReloadAttempted?: boolean
}

export const BACKGROUND_BOOT_STATE_KEY = 'backgroundBootState'

export interface BackgroundBootState {
  state: 'starting' | 'ready' | 'failed'
  startedAt: number
  readyAt?: number
  version: string
  commit?: string
  failedSetups?: string[]
}

export interface RefreshPromptDiagnostic {
  reason: RefreshPromptReason
  source: 'background' | 'content-script'
  expected?: ContentScriptIdentity
  received?: ContentScriptIdentity
  attempts?: number
  failure?: 'timeout' | 'receiver-missing' | 'invalid-response' | 'message-error'
  update?: RefreshPromptUpdate
  /** 页面中实际运行的 MAIN world 页面脚本版本；旧版本无法报告版本。 */
  pageScript?: RunningPageScriptIdentity
  /** 页面侧隔离环境注入痕迹，用于区分冷启动漏注入与脚本中途异常。 */
  pageInjection?: PageInjectionDiagnostic
  /** 后台通过 storage.session 留存的启动状态，用于区分 SW 未拉起、启动卡住与部分 setup 失败。 */
  backgroundBoot?: BackgroundBootState
}

export interface RefreshPromptAppearance {
  theme?: 'light' | 'dark' | 'auto' | 'scheduled'
  themeScheduleStart?: string
  themeScheduleEnd?: string
  adaptToOtherPageStyles?: boolean
  useOriginalBilibiliHomepage?: boolean
  videoPageFollowGlobalTheme?: boolean
  videoPageTheme?: 'light' | 'dark'
  videoPageGlassStyle?: boolean
  themeColor?: string
  darkModeBaseColor?: string
  enableFrostedGlass?: boolean
  frostedGlassStyle?: 'classic' | 'flat'
  enableShadow?: boolean
}

export interface RefreshPromptCopy {
  diagnostic?: RefreshPromptDiagnostic
  appearance?: RefreshPromptAppearance
  reasonTitle?: string
  reasonDescription?: string
  reloadedDescription?: string
  versionMismatchDescription?: string
  detailsLabel?: string
  recurringDescription?: string
  detailLabels?: RefreshReasonCopy['labels']
  failureDescription?: string
  refreshAllMessage: string
  refreshAll: string
  refreshAllHint: string
  refreshingAll: string
  currentVersion: string
  currentCommit?: string
  refresh: string
  later: string
  missingDescription: string
  missingTitle: string
  updatedDescription: string
  updatedTitle: string
}

function getBaseRefreshPromptCopy(locale: string, currentVersion: string): RefreshPromptCopy {
  const normalizedLocale = locale.toLowerCase()

  if (
    normalizedLocale === LanguageType.Mandarin_TW.toLowerCase() ||
    normalizedLocale === LanguageType.Cantonese ||
    normalizedLocale.startsWith('zh-tw') ||
    normalizedLocale.startsWith('zh-hk')
  ) {
    return {
      currentVersion,
      refreshAllMessage: REFRESH_ALL_CONTENT_SCRIPT_TABS,
      refreshAll: '重新整理全部頁面',
      refreshAllHint: '重新整理所有視窗中 BewlyCat 支援的 B 站頁面',
      refreshingAll: '正在重新整理…',
      refresh: '立即重新整理',
      later: '稍後',
      missingTitle: 'BewlyCat 需要重新整理頁面',
      missingDescription: '擴充功能已重新載入。重新整理頁面以恢復完整樣式與功能。',
      updatedTitle: 'BewlyCat 已更新',
      updatedDescription: '目前頁面仍在執行舊版本。重新整理後套用 v{version}。',
    }
  }

  if (
    normalizedLocale === LanguageType.Mandarin_CN.toLowerCase() ||
    normalizedLocale.startsWith('zh')
  ) {
    return {
      currentVersion,
      refreshAllMessage: REFRESH_ALL_CONTENT_SCRIPT_TABS,
      refreshAll: '刷新全部页面',
      refreshAllHint: '刷新所有窗口中 BewlyCat 支持的 B 站页面',
      refreshingAll: '正在刷新…',
      refresh: '立即刷新',
      later: '稍后',
      missingTitle: 'BewlyCat 需要刷新页面',
      missingDescription: '扩展已重新加载。刷新页面以恢复完整样式和功能。',
      updatedTitle: 'BewlyCat 已更新',
      updatedDescription: '当前页面仍在运行旧版本。刷新后应用 v{version}。',
    }
  }

  if (normalizedLocale.startsWith('ja')) {
    return {
      currentVersion,
      refreshAllMessage: REFRESH_ALL_CONTENT_SCRIPT_TABS,
      refreshAll: 'すべて再読み込み',
      refreshAllHint: 'すべてのウィンドウで BewlyCat が対応する Bilibili ページを再読み込み',
      refreshingAll: '再読み込み中…',
      refresh: '今すぐ再読み込み',
      later: '後で',
      missingTitle: 'BewlyCat の再読み込みが必要です',
      missingDescription:
        '拡張機能が再読み込みされました。ページを再読み込みして、スタイルと機能を復元してください。',
      updatedTitle: 'BewlyCat が更新されました',
      updatedDescription:
        'このページでは古いバージョンが実行されています。再読み込みして v{version} を適用してください。',
    }
  }

  if (normalizedLocale.startsWith('ko')) {
    return {
      currentVersion,
      refreshAllMessage: REFRESH_ALL_CONTENT_SCRIPT_TABS,
      refreshAll: '모든 페이지 새로고침',
      refreshAllHint: '모든 창에서 BewlyCat이 지원하는 Bilibili 페이지 새로고침',
      refreshingAll: '새로고침 중…',
      refresh: '지금 새로고침',
      later: '나중에',
      missingTitle: 'BewlyCat 페이지 새로고침 필요',
      missingDescription:
        '확장 프로그램이 다시 로드되었습니다. 전체 스타일과 기능을 복원하려면 페이지를 새로고침하세요.',
      updatedTitle: 'BewlyCat 업데이트됨',
      updatedDescription:
        '이 페이지는 이전 버전을 실행 중입니다. 새로고침하여 v{version}을 적용하세요.',
    }
  }

  return {
    currentVersion,
    refreshAllMessage: REFRESH_ALL_CONTENT_SCRIPT_TABS,
    refreshAll: 'Refresh all pages',
    refreshAllHint: 'Refresh Bilibili pages supported by BewlyCat in all windows',
    refreshingAll: 'Refreshing…',
    refresh: 'Refresh now',
    later: 'Later',
    missingTitle: 'BewlyCat needs a page refresh',
    missingDescription:
      'The extension was reloaded. Refresh this page to restore all styles and features.',
    updatedTitle: 'BewlyCat was updated',
    updatedDescription: 'This page is still running an older version. Refresh to apply v{version}.',
  }
}

interface RefreshReasonCopy {
  title: string
  details: string
  recurring: string
  reasons: Record<RefreshPromptReason, string>
  labels: {
    reason: string
    pageVersion: string
    extensionVersion: string
    attempts: string
    failure: string
    copy: string
    copied: string
    copyFailed: string
  }
  failures: Record<NonNullable<RefreshPromptDiagnostic['failure']>, string>
}

const refreshReasonCopies: Record<string, RefreshReasonCopy> = {
  'zh-CN': {
    title: 'BewlyCat 连接需要恢复',
    details: '查看原因与诊断详情',
    labels: {
      reason: '检测结果',
      pageVersion: '页面版本',
      extensionVersion: '当前版本',
      attempts: '检测次数',
      failure: '检测问题',
      copy: '复制诊断信息',
      copied: '已复制，可粘贴到反馈中',
      copyFailed: '复制失败，请重试',
    },
    failures: {
      timeout: '等待页面回应超时',
      'receiver-missing': '未能建立连接',
      'invalid-response': '收到的回应无法识别',
      'message-error': '发送或接收消息时出错',
    },
    recurring:
      '刷新后仍有异常：请检查扩展的站点访问权限；若装有正式版和开发版，请只启用一份；也可在扩展管理页重新启用扩展后重试。',
    reasons: {
      'extension-reloaded':
        'BewlyCat 已重新加载，当前页面与扩展的旧连接已失效。请刷新页面恢复功能。',
      'version-mismatch': '当前页面使用的 BewlyCat 版本与已安装版本不同，刷新后加载当前版本。',
      'identity-mismatch':
        '当前页面中的 BewlyCat 与正在运行的扩展不匹配。请刷新页面；如果同时启用了多个版本，请只保留一个。',
      'legacy-content-script': '当前页面使用的 BewlyCat 通信方式较旧，无法确认版本，请刷新页面。',
      'content-script-unreachable':
        '多次尝试仍无法连接本页的 BewlyCat，可能尚未启动或加载失败，请刷新重试。',
      'content-script-check-failed':
        '本页的 BewlyCat 多次检查未正常回应，可能是页面忙碌或运行异常，请稍后重试或刷新。',
      'context-invalidated':
        '当前页面与 BewlyCat 的连接已失效，可能发生在扩展更新、重新加载或重新启用之后，请刷新恢复连接。',
      'background-unreachable':
        '多次尝试仍无法连接 BewlyCat 后台，原因暂不明确。请稍后重试；持续出现时，请检查扩展是否正常启用。',
    },
  },
  'zh-TW': {
    title: 'BewlyCat 連線需要恢復',
    details: '查看原因與診斷詳情',
    labels: {
      reason: '偵測結果',
      pageVersion: '頁面中的版本',
      extensionVersion: '目前擴充功能版本',
      attempts: '已嘗試偵測次數',
      failure: '偵測時遇到的問題',
      copy: '複製診斷資訊',
      copied: '已複製，可貼到回報中',
      copyFailed: '複製失敗，請重試',
    },
    failures: {
      timeout: '等待頁面回應逾時',
      'receiver-missing': '未能建立連線',
      'invalid-response': '收到的回應無法辨識',
      'message-error': '傳送或接收訊息時發生錯誤',
    },
    recurring:
      '重新整理後仍有異常：請檢查擴充功能的網站存取權限；若安裝了正式版和開發版，請只啟用一份；也可在擴充功能管理頁重新啟用後重試。',
    reasons: {
      'extension-reloaded':
        'BewlyCat 已重新載入，目前頁面與擴充功能的舊連線已失效。請重新整理頁面以恢復功能。',
      'version-mismatch':
        '頁面腳本與已安裝擴充功能的版本不一致。請重新整理；若仍提示，請重新安裝完整的擴充功能套件。',
      'identity-mismatch':
        '頁面腳本與目前擴充功能的安裝身分不一致。重新整理後仍出現時，請檢查是否同時啟用了開發版或另一份安裝。',
      'legacy-content-script': '頁面使用舊的通訊協定，無法確認腳本版本。請重新整理以載入目前腳本。',
      'content-script-unreachable':
        '多次偵測仍找不到頁面腳本的通訊接收端。腳本可能尚未啟動、啟動失敗或因擴充功能重載失效；請重新整理並檢查網站存取權限。',
      'content-script-check-failed':
        '多次偵測仍未收到有效的頁面腳本回應。可能是頁面忙碌、通訊中斷或腳本異常，暫時無法確認是版本問題。請稍後重試或重新整理。',
      'context-invalidated':
        '瀏覽器回報此頁面的擴充功能連線已失效，常見於更新、重載或停用後重新啟用。請重新整理以建立新連線。',
      'background-unreachable':
        '多次重試後仍無法連接擴充功能背景程式，暫時無法確認原因。請稍後重試；若持續出現，請檢查擴充功能狀態後重新整理。',
    },
  },
  en: {
    title: 'BewlyCat connection needs recovery',
    details: 'View reason and diagnostic details',
    labels: {
      reason: 'What we found',
      pageVersion: 'Version on this page',
      extensionVersion: 'Current extension version',
      attempts: 'Checks attempted',
      failure: 'Problem during the check',
      copy: 'Copy diagnostic info',
      copied: 'Copied — paste into your report',
      copyFailed: 'Copy failed. Try again',
    },
    failures: {
      timeout: 'The page took too long to respond',
      'receiver-missing': 'Could not establish a connection',
      'invalid-response': 'The response could not be understood',
      'message-error': 'An error occurred while sending or receiving a message',
    },
    recurring:
      'Still failing after a refresh: check extension site access, enable only one copy if both release and development editions are installed, or re-enable the extension and try again.',
    reasons: {
      'extension-reloaded':
        'BewlyCat was reloaded, so this page’s previous connection to the extension is no longer available. Refresh the page to restore its features.',
      'version-mismatch':
        'The page script and installed extension have different versions. Refresh to load the current version. If this persists, reinstall the complete extension package.',
      'identity-mismatch':
        'The page script and extension have different installation identities. If refreshing does not help, check for another enabled copy or development edition.',
      'legacy-content-script':
        'The page uses an older communication protocol, so its script version cannot be verified. Refresh to load the current script.',
      'content-script-unreachable':
        'Repeated checks found no page-script message receiver. The script may not have started, may have failed, or may have been invalidated by a reload. Refresh and check extension site access.',
      'content-script-check-failed':
        'Repeated checks received no valid page-script response. The page may be busy, communication may have stopped, or the script may have failed. A version issue is not confirmed. Try later or refresh.',
      'context-invalidated':
        'The browser reports that this page’s extension connection is invalid. This can follow an extension update, reload, or disable/re-enable. Refresh to establish a new connection.',
      'background-unreachable':
        'The extension background could not be reached after several attempts; the cause is not yet known. Try later. If this persists, check the extension status and refresh.',
    },
  },
  ja: {
    title: 'BewlyCat の接続を復旧してください',
    details: '原因と診断情報を表示',
    labels: {
      reason: '確認結果',
      pageVersion: 'ページのバージョン',
      extensionVersion: '現在の拡張機能バージョン',
      attempts: '確認回数',
      failure: '確認中の問題',
      copy: '診断情報をコピー',
      copied: 'コピーしました。報告に貼り付けてください',
      copyFailed: 'コピーに失敗しました。再試行してください',
    },
    failures: {
      timeout: 'ページの応答がタイムアウトしました',
      'receiver-missing': '接続できませんでした',
      'invalid-response': '応答を認識できませんでした',
      'message-error': 'メッセージの送受信中にエラーが発生しました',
    },
    recurring:
      '再読み込み後も発生する場合は、サイトへのアクセス権限を確認し、正式版と開発版を同時に有効にせず、拡張機能を有効にし直してください。',
    reasons: {
      'extension-reloaded':
        'BewlyCat が再読み込みされ、このページと拡張機能の以前の接続が失効しました。ページを再読み込みして機能を復旧してください。',
      'version-mismatch':
        'ページのスクリプトと拡張機能のバージョンが異なります。再読み込み後も続く場合は、完全なパッケージを再インストールしてください。',
      'identity-mismatch':
        'ページのスクリプトと拡張機能のインストール識別情報が異なります。再読み込み後も続く場合は、開発版など別のコピーが有効になっていないか確認してください。',
      'legacy-content-script':
        'ページが古い通信方式を使用しているため、バージョンを確認できません。ページを再読み込みしてください。',
      'content-script-unreachable':
        '複数回確認しましたが、ページスクリプトの受信先が見つかりません。起動待ち、起動失敗、接続失効の可能性があります。再読み込みとサイトへのアクセス権限の確認をお願いします。',
      'content-script-check-failed':
        '複数回確認しても有効な応答がありません。ページの高負荷、通信中断、スクリプトの異常が考えられます。バージョンの問題とは断定できません。後で再試行するか再読み込みしてください。',
      'context-invalidated':
        'ブラウザーが拡張機能の接続失効を報告しました。更新、再読み込み、再有効化後などに発生します。ページを再読み込みしてください。',
      'background-unreachable':
        '再試行後も拡張機能のバックグラウンドに接続できません。原因は未確認です。後で再試行し、続く場合は拡張機能の状態を確認して再読み込みしてください。',
    },
  },
  ko: {
    title: 'BewlyCat 연결 복구 필요',
    details: '원인 및 진단 정보 보기',
    labels: {
      reason: '확인 결과',
      pageVersion: '페이지의 버전',
      extensionVersion: '현재 확장 기능 버전',
      attempts: '확인 시도 횟수',
      failure: '확인 중 발생한 문제',
      copy: '진단 정보 복사',
      copied: '복사됨. 피드백에 붙여넣으세요',
      copyFailed: '복사 실패. 다시 시도하세요',
    },
    failures: {
      timeout: '페이지 응답 대기 시간이 초과되었습니다',
      'receiver-missing': '연결할 수 없습니다',
      'invalid-response': '응답을 인식할 수 없습니다',
      'message-error': '메시지를 보내거나 받는 중 오류가 발생했습니다',
    },
    recurring:
      '새로고침 후에도 계속되면 사이트 접근 권한을 확인하고, 정식 버전과 개발 버전 중 하나만 활성화하거나 확장 기능을 다시 활성화해 보세요.',
    reasons: {
      'extension-reloaded':
        'BewlyCat이 다시 로드되어 이 페이지와 확장 기능의 이전 연결이 끊어졌습니다. 기능을 복구하려면 페이지를 새로고침하세요.',
      'version-mismatch':
        '페이지 스크립트와 설치된 확장 기능의 버전이 다릅니다. 새로고침 후에도 계속되면 전체 패키지를 다시 설치하세요.',
      'identity-mismatch':
        '페이지 스크립트와 확장 기능의 설치 정보가 다릅니다. 새로고침 후에도 계속되면 다른 사본이나 개발 버전이 함께 활성화되어 있는지 확인하세요.',
      'legacy-content-script':
        '페이지가 이전 통신 방식을 사용하여 스크립트 버전을 확인할 수 없습니다. 페이지를 새로고침하세요.',
      'content-script-unreachable':
        '여러 번 확인해도 페이지 스크립트의 메시지 수신처를 찾지 못했습니다. 시작 지연, 시작 실패 또는 연결 무효화일 수 있습니다. 새로고침하고 사이트 접근 권한을 확인하세요.',
      'content-script-check-failed':
        '여러 번 확인해도 유효한 응답이 없습니다. 페이지 과부하, 통신 중단 또는 스크립트 오류일 수 있으며 버전 문제로 단정할 수 없습니다. 나중에 다시 시도하거나 새로고침하세요.',
      'context-invalidated':
        '브라우저가 이 페이지의 확장 기능 연결이 무효화되었다고 알렸습니다. 업데이트, 다시 로드 또는 재활성화 후 발생할 수 있습니다. 페이지를 새로고침하세요.',
      'background-unreachable':
        '여러 번 재시도해도 확장 기능 백그라운드에 연결할 수 없습니다. 원인은 아직 확인되지 않았습니다. 나중에 다시 시도하고, 계속되면 확장 기능 상태를 확인한 뒤 새로고침하세요.',
    },
  },
}

export function getRefreshPromptCopy(
  locale: string,
  currentVersion: string,
  diagnostic?: RefreshPromptDiagnostic,
  appearance?: RefreshPromptAppearance,
): RefreshPromptCopy {
  const copy = {
    ...getBaseRefreshPromptCopy(locale, currentVersion),
    currentCommit: CONTENT_SCRIPT_COMMIT,
    appearance,
  }
  if (!diagnostic) return copy

  const normalized = locale.toLowerCase()
  const language =
    normalized === LanguageType.Mandarin_TW.toLowerCase() ||
    normalized === LanguageType.Cantonese ||
    normalized.startsWith('zh-tw') ||
    normalized.startsWith('zh-hk')
      ? 'zh-TW'
      : normalized === LanguageType.Mandarin_CN.toLowerCase() || normalized.startsWith('zh')
        ? 'zh-CN'
        : normalized.startsWith('ja')
          ? 'ja'
          : normalized.startsWith('ko')
            ? 'ko'
            : 'en'
  const reasonCopy = refreshReasonCopies[language]
  return {
    ...copy,
    diagnostic,
    reasonTitle: diagnostic.reason === 'version-mismatch' ? copy.missingTitle : reasonCopy.title,
    reasonDescription: reasonCopy.reasons[diagnostic.reason],
    reloadedDescription: reasonCopy.reasons['extension-reloaded'],
    versionMismatchDescription: reasonCopy.reasons['version-mismatch'],
    detailsLabel: reasonCopy.details,
    detailLabels: reasonCopy.labels,
    failureDescription: diagnostic.failure ? reasonCopy.failures[diagnostic.failure] : undefined,
    recurringDescription: reasonCopy.recurring,
  }
}

function parseStoredSettings(value: unknown): Record<string, unknown> | undefined {
  let storedSettings = value

  if (typeof storedSettings === 'string') {
    try {
      storedSettings = JSON.parse(storedSettings)
    } catch {
      return undefined
    }
  }

  if (
    typeof storedSettings !== 'object' ||
    storedSettings === null ||
    Array.isArray(storedSettings)
  )
    return undefined

  return storedSettings as Record<string, unknown>
}

function getStoredLanguage(storedSettings?: Record<string, unknown>): string | undefined {
  const language = storedSettings?.language
  return typeof language === 'string' && language ? language : undefined
}

function getStoredAppearance(
  storedSettings?: Record<string, unknown>,
  themeAppearance?: {
    baseStyle: 'classic' | 'flat'
    accentColor: string
    darkBaseColor: string
  },
): RefreshPromptAppearance | undefined {
  if (!storedSettings && !themeAppearance) return undefined

  const appearance: RefreshPromptAppearance = {}
  const {
    theme,
    themeScheduleStart,
    themeScheduleEnd,
    adaptToOtherPageStyles,
    useOriginalBilibiliHomepage,
    videoPageFollowGlobalTheme,
    videoPageTheme,
    videoPageGlassStyle,
    enableFrostedGlass,
    enableShadow,
  } = storedSettings ?? {}
  const themeColor = themeAppearance?.accentColor ?? storedSettings?.themeColor
  const darkModeBaseColor = themeAppearance?.darkBaseColor ?? storedSettings?.darkModeBaseColor
  const baseStyle = themeAppearance?.baseStyle

  if (theme === 'light' || theme === 'dark' || theme === 'auto' || theme === 'scheduled')
    appearance.theme = theme
  if (typeof themeScheduleStart === 'string' && themeScheduleStart)
    appearance.themeScheduleStart = themeScheduleStart
  if (typeof themeScheduleEnd === 'string' && themeScheduleEnd)
    appearance.themeScheduleEnd = themeScheduleEnd
  if (typeof adaptToOtherPageStyles === 'boolean')
    appearance.adaptToOtherPageStyles = adaptToOtherPageStyles
  if (typeof useOriginalBilibiliHomepage === 'boolean')
    appearance.useOriginalBilibiliHomepage = useOriginalBilibiliHomepage
  if (typeof videoPageFollowGlobalTheme === 'boolean')
    appearance.videoPageFollowGlobalTheme = videoPageFollowGlobalTheme
  if (videoPageTheme === 'light' || videoPageTheme === 'dark')
    appearance.videoPageTheme = videoPageTheme
  if (typeof videoPageGlassStyle === 'boolean') appearance.videoPageGlassStyle = videoPageGlassStyle
  if (typeof themeColor === 'string' && themeColor.trim()) appearance.themeColor = themeColor.trim()
  if (typeof darkModeBaseColor === 'string' && darkModeBaseColor.trim())
    appearance.darkModeBaseColor = darkModeBaseColor.trim()
  if (typeof enableFrostedGlass === 'boolean') appearance.enableFrostedGlass = enableFrostedGlass
  if (baseStyle === 'classic' || baseStyle === 'flat') appearance.frostedGlassStyle = baseStyle
  if (typeof enableShadow === 'boolean') appearance.enableShadow = enableShadow

  return Object.keys(appearance).length > 0 ? appearance : undefined
}

async function getStoredThemeAppearance(
  storedSettings: Record<string, unknown> | undefined,
  rawState: unknown,
): Promise<
  { baseStyle: 'classic' | 'flat'; accentColor: string; darkBaseColor: string } | undefined
> {
  if (typeof rawState !== 'object' || rawState === null) return undefined
  const state = rawState as Partial<ThemePackState>
  if (state.version !== 1 || typeof state.activeRecordId !== 'string') return undefined

  let theme = getBuiltinTheme(state.activeRecordId)
  if (!theme) {
    try {
      const key = getThemePackRecordStorageKey(state.activeRecordId)
      const recordData = await browser.storage.local.get(key)
      const validated = validateTheme(recordData[key], { allowBuiltinNamespace: false })
      if (validated.ok) theme = validated.value
    } catch {
      // ignore
    }
  }
  if (!theme) return undefined

  const overrides = state.overrides?.[state.activeRecordId]
  const resolved = resolveTheme(theme, {
    isDark: true,
    wallpaperReady: false,
    useThemeWallpaperOverlay: overrides?.useThemeWallpaperOverlay ?? true,
    accentOverride: overrides?.accentOverride,
    controlValues: overrides?.controlValues,
    reduceTransparency: storedSettings?.enableFrostedGlass === false,
    disableShadow: storedSettings?.enableShadow === false,
    reduceMotion: storedSettings?.enableLiquidSegmentIndicator === false,
  })
  return {
    baseStyle: resolved.baseStyle,
    accentColor: resolved.accentColor,
    darkBaseColor: resolved.darkBaseColor,
  }
}

export async function getRefreshPromptSettings(): Promise<{
  locale: string
  appearance?: RefreshPromptAppearance
}> {
  let storedSettings: Record<string, unknown> | undefined
  let themeAppearance:
    | { baseStyle: 'classic' | 'flat'; accentColor: string; darkBaseColor: string }
    | undefined
  try {
    const stored = await browser.storage.local.get(['settings', THEME_PACK_STATE_STORAGE_KEY])
    storedSettings = parseStoredSettings(stored.settings)
    themeAppearance = await getStoredThemeAppearance(
      storedSettings,
      stored[THEME_PACK_STATE_STORAGE_KEY],
    )
  } catch {
    // storage may be unavailable after the extension context is invalidated
  }

  const appearance = getStoredAppearance(storedSettings, themeAppearance)
  const storedLanguage = getStoredLanguage(storedSettings)
  if (storedLanguage) return { locale: storedLanguage, appearance }

  try {
    return { locale: browser.i18n.getUILanguage(), appearance }
  } catch {
    return { locale: globalThis.navigator?.language || 'en', appearance }
  }
}

/**
 * Must stay self-contained: Chrome serializes this function for executeScript.
 * Do not close over module-level bindings.
 */
export function showRefreshPrompt(...args: unknown[]): void {
  const [initialCopy, expectedUrl] = args as [RefreshPromptCopy, string?]
  if (expectedUrl && location.href !== expectedUrl) return

  let copy = initialCopy
  const bewlyContainer = document.querySelector<HTMLElement>('#bewly')
  const runningVersion = bewlyContainer?.dataset.version
  const runningCommit = bewlyContainer?.dataset.commit
  const update = copy.diagnostic?.update
  // 只把更新事件之前打开、如今已找不到接收端的旧文档归因于重载。
  // 新开或已刷新的页面继续使用实际检测结果，避免把加载失败误报为重载。
  if (
    copy.diagnostic?.source === 'background' &&
    copy.diagnostic.reason === 'content-script-unreachable' &&
    update &&
    update.version === copy.currentVersion &&
    update.commit === copy.currentCommit &&
    performance.timeOrigin > 0 &&
    performance.timeOrigin < update.at
  ) {
    const changed =
      (update.previousVersion && update.previousVersion !== copy.currentVersion) ||
      (runningVersion && runningVersion !== copy.currentVersion)
    copy = {
      ...copy,
      diagnostic: {
        ...copy.diagnostic,
        reason: changed ? 'version-mismatch' : 'extension-reloaded',
      },
      reasonDescription: changed ? copy.versionMismatchDescription : copy.reloadedDescription,
    }
  }

  const refreshAttemptKey = 'bewlycat-refresh-attempt'
  const recordRefreshAttempt = (promptHost: HTMLElement) => {
    try {
      sessionStorage.setItem(
        refreshAttemptKey,
        JSON.stringify({
          version: promptHost.dataset.promptVersion,
          commit: promptHost.dataset.promptCommit,
          runtimeUrl: promptHost.dataset.runtimeUrl,
          at: Date.now(),
        }),
      )
    } catch {
      // Refresh must still work when storage is unavailable.
    }
  }
  const bindRefreshAll = (promptHost: HTMLElement) => {
    const button = promptHost.shadowRoot?.querySelector<HTMLButtonElement>('[data-refresh-all]')
    promptHost.shadowRoot?.querySelector('[data-refresh-status]')?.remove()
    if (!button) return
    // 后台重新注入时接管旧弹窗的按钮，避免继续使用已失效的扩展连接。
    button.onclick = async (event) => {
      if (!event.isTrusted || button.disabled) return
      button.disabled = true
      button.textContent = copy.refreshingAll
      recordRefreshAttempt(promptHost)
      try {
        // 必须使用注入上下文的原生 API，不能引用无法随函数序列化的模块变量。
        const extensionGlobal = globalThis as typeof globalThis & {
          browser?: typeof browser
          chrome?: typeof browser
        }
        const extensionApi = extensionGlobal.browser ?? extensionGlobal.chrome
        if (!extensionApi?.runtime) throw new Error('Extension runtime unavailable')
        const result = (await extensionApi.runtime.sendMessage({
          type: copy.refreshAllMessage,
        })) as { failed?: number } | undefined
        if (typeof result?.failed !== 'number') throw new Error('Invalid refresh response')
        if (result.failed > 0)
          console.warn('[BewlyCat] Some pages could not be refreshed.', result.failed)
      } catch (error) {
        console.warn('[BewlyCat] Failed to refresh all pages.', error)
      } finally {
        button.disabled = false
        button.textContent = copy.refreshAll
      }
    }
  }

  const promptId = 'bewlycat-refresh-required'
  let existingPrompt = document.getElementById(promptId)
  if (existingPrompt && copy.diagnostic?.source === 'background') bindRefreshAll(existingPrompt)

  const health = (
    globalThis as typeof globalThis & {
      __BEWLYCAT_REFRESH_HEALTH__?: ContentScriptIdentity & { checkedAt: number }
    }
  ).__BEWLYCAT_REFRESH_HEALTH__
  if (
    copy.diagnostic?.source === 'background' &&
    health &&
    Date.now() - health.checkedAt < 10_000 &&
    (!update || health.checkedAt >= update.at) &&
    health.runtimeUrl === copy.diagnostic.expected?.runtimeUrl &&
    health.name === copy.diagnostic.expected?.name &&
    health.version === copy.diagnostic.expected?.version
  ) {
    return
  }
  if (existingPrompt) {
    const sameCommit = (existingPrompt.dataset.promptCommit ?? '') === (copy.currentCommit ?? '')
    if (existingPrompt.dataset.dismissedVersion === copy.currentVersion && sameCommit) return
    // 后收到的重载/版本证据应更新已显示的通用断连提示，且不降级已确认的原因。
    const reasonPriority: Record<string, number> = {
      'context-invalidated': 1,
      'extension-reloaded': 2,
      'legacy-content-script': 2,
      'version-mismatch': 3,
      'identity-mismatch': 3,
    }
    const hasMoreSpecificReason =
      (reasonPriority[copy.diagnostic?.reason ?? ''] ?? 0) >
      (reasonPriority[existingPrompt.dataset.reason ?? ''] ?? 0)
    if (
      !existingPrompt.hidden &&
      !hasMoreSpecificReason &&
      sameCommit &&
      existingPrompt.dataset.promptVersion === copy.currentVersion &&
      existingPrompt.dataset.themeSynced === '1' &&
      existingPrompt.shadowRoot?.querySelector('[data-refresh-all]')
    ) {
      return
    }
    // 兼容旧版提示；当前结构原位更新，避免在 pointerdown 和 click 之间移除按钮。
    const existingShadow = existingPrompt.shadowRoot
    if (
      !existingShadow?.querySelector('.prompt > .header') ||
      !existingShadow.querySelector('.actions > button') ||
      !existingShadow.querySelector('.actions > [data-refresh-all]') ||
      !existingShadow.querySelector('.actions > .primary')
    ) {
      existingPrompt.remove()
      existingPrompt = null
    }
  }

  type RefreshPromptHostElement = HTMLElement & {
    __bewlyCatCleanupThemeSync__?: () => void
  }

  const versionChanged = Boolean(runningVersion && runningVersion !== copy.currentVersion)
  const edgeOffset = matchMedia('(max-width: 560px)').matches ? '16px' : '24px'
  const host = (existingPrompt ?? document.createElement('div')) as RefreshPromptHostElement
  host.id = promptId
  host.hidden = false
  host.dataset.promptVersion = copy.currentVersion
  host.dataset.promptCommit = copy.currentCommit ?? ''
  host.dataset.reason = copy.diagnostic?.reason ?? 'unknown'
  host.dataset.source = copy.diagnostic?.source ?? 'unknown'
  host.dataset.runtimeUrl = copy.diagnostic?.expected?.runtimeUrl ?? ''
  host.style.setProperty('all', 'initial', 'important')
  host.style.setProperty('position', 'fixed', 'important')
  host.style.setProperty('left', edgeOffset, 'important')
  host.style.setProperty('bottom', edgeOffset, 'important')
  host.style.setProperty('z-index', '2147483647', 'important')
  host.style.setProperty('display', 'block', 'important')
  // 清理旧版本写入在宿主上的 --bew-* 内联变量，避免跨版本复用弹窗时残留旧主题值。
  for (const property of Array.from(host.style)) {
    if (property.startsWith('--bew-')) host.style.removeProperty(property)
  }

  const neutralTokenPairs: ReadonlyArray<readonly [string, string]> = [
    ['--bew-filter-glass-1', '--prompt-filter-glass-1'],
    ['--bew-radius', '--prompt-radius'],
    ['--bew-panel-radius', '--prompt-panel-radius'],
    ['--bew-interactive-radius', '--prompt-interactive-radius'],
    ['--bew-font-size-control', '--prompt-font-size-control'],
    ['--bew-font-size-title', '--prompt-font-size-title'],
    ['--bew-line-height-control', '--prompt-line-height-control'],
    ['--bew-line-height-title', '--prompt-line-height-title'],
    ['--bew-font-weight-regular', '--prompt-font-weight-regular'],
    ['--bew-font-weight-semibold', '--prompt-font-weight-semibold'],
    ['--bew-space-1', '--prompt-space-1'],
    ['--bew-space-2', '--prompt-space-2'],
    ['--bew-space-3', '--prompt-space-3'],
    ['--bew-control-height', '--prompt-control-height'],
    ['--bew-control-item-padding-x', '--prompt-control-item-padding-x'],
    ['--bew-duration-fast', '--prompt-duration-fast'],
    ['--bew-duration-moderate', '--prompt-duration-moderate'],
    ['--bew-ease-emphasized', '--prompt-ease-emphasized'],
    ['--bew-ease-standard', '--prompt-ease-standard'],
  ]
  const modeTokenPairs: ReadonlyArray<readonly [string, string]> = [
    ['--bew-text-1', '--prompt-text-1'],
    ['--bew-text-2', '--prompt-text-2'],
    ['--bew-border-color', '--prompt-border-color'],
    ['--bew-elevated-solid', '--prompt-elevated-solid'],
    ['--bew-fill-2', '--prompt-fill-2'],
    ['--bew-shadow-3', '--prompt-shadow-3'],
    ['--bew-shadow-edge-glow-1', '--prompt-shadow-edge-glow-1'],
  ]

  const isValidCssColor = (value?: string): value is string => {
    const trimmed = value?.trim()
    if (!trimmed) return false
    return typeof CSS === 'undefined' || typeof CSS.supports !== 'function'
      ? true
      : CSS.supports('color', trimmed)
  }

  const resolveAppearanceTheme = (
    appearance?: RefreshPromptAppearance,
  ): 'dark' | 'light' | undefined => {
    if (!appearance) return undefined
    const strippedPathname = location.pathname.replace(/^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/i, '')
    const isBilibiliWww =
      location.hostname === 'www.bilibili.com' || location.hostname === 'bilibili.com'
    const isVideoPlayback =
      isBilibiliWww &&
      /^\/(?:video|list|bangumi\/play|cheese\/play|medialist\/play)(?:\/|$)/.test(strippedPathname)
    if (
      isVideoPlayback &&
      appearance.videoPageFollowGlobalTheme === false &&
      (appearance.videoPageTheme === 'dark' || appearance.videoPageTheme === 'light')
    ) {
      return appearance.videoPageTheme
    }
    const isPluginHomepage =
      isBilibiliWww &&
      (strippedPathname === '/' || strippedPathname === '/index.html') &&
      appearance.useOriginalBilibiliHomepage !== true
    const isVideoGlassPage = isVideoPlayback && appearance.videoPageGlassStyle === true
    const isThemeManagedPage =
      appearance.adaptToOtherPageStyles !== false || isPluginHomepage || isVideoGlassPage
    if (!isThemeManagedPage) return 'light'
    if (appearance.theme === 'dark' || appearance.theme === 'light') return appearance.theme
    if (appearance.theme === 'scheduled') {
      const parseMinutes = (value: string | undefined, fallback: number) => {
        const match = typeof value === 'string' ? /^(\d{2}):(\d{2})$/.exec(value) : null
        if (!match) return fallback
        const hours = Number(match[1])
        const minutes = Number(match[2])
        if (hours > 23 || minutes > 59) return fallback
        return hours * 60 + minutes
      }
      const now = new Date()
      const current = now.getHours() * 60 + now.getMinutes()
      const start = parseMinutes(appearance.themeScheduleStart, 6 * 60)
      const end = parseMinutes(appearance.themeScheduleEnd, 18 * 60)
      const isLight =
        start === end
          ? true
          : start < end
            ? current >= start && current < end
            : current >= start || current < end
      return isLight ? 'light' : 'dark'
    }
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }

  const setOrRemovePromptProperty = (property: string, value?: string) => {
    const trimmed = value?.trim()
    if (trimmed) host.style.setProperty(property, trimmed)
    else host.style.removeProperty(property)
  }

  const syncPromptTheme = () => {
    const root = document.documentElement
    const currentBewly = document.querySelector<HTMLElement>('#bewly')
    const bewlyIsDark = currentBewly?.classList.contains('dark') === true
    const rootIsDark = root.classList.contains('dark')
    const pageUsesDarkTheme =
      rootIsDark ||
      root.classList.contains('bili_dark') ||
      document.body?.classList.contains('dark') === true
    const pageInitialized = Boolean(currentBewly) || root.classList.contains('bewly-design')
    const theme: 'dark' | 'light' = currentBewly
      ? bewlyIsDark || rootIsDark
        ? 'dark'
        : 'light'
      : pageUsesDarkTheme
        ? 'dark'
        : root.classList.contains('bewly-design')
          ? 'light'
          : (resolveAppearanceTheme(copy.appearance) ??
            (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))

    host.dataset.theme = theme

    const wantsDark = theme === 'dark'
    const themeSource =
      currentBewly && bewlyIsDark === wantsDark
        ? currentBewly
        : rootIsDark === wantsDark
          ? root
          : (currentBewly ?? root)
    const sourceMatchesTheme = themeSource.classList.contains('dark') === wantsDark
    const themeStyles = getComputedStyle(themeSource)

    neutralTokenPairs.forEach(([sourceProp, targetProp]) => {
      setOrRemovePromptProperty(targetProp, themeStyles.getPropertyValue(sourceProp))
    })

    // 仅当样式源的明暗态与弹窗目标明暗态一致时才镜像明暗敏感变量；
    // 否则移除内联覆盖，退回 Shadow DOM 自身对应明暗态的兜底配色，避免 document_start 阶段把浅色 :root 冻结到深色弹窗上。
    if (sourceMatchesTheme) {
      modeTokenPairs.forEach(([sourceProp, targetProp]) => {
        setOrRemovePromptProperty(targetProp, themeStyles.getPropertyValue(sourceProp))
      })
    } else {
      modeTokenPairs.forEach(([, targetProp]) => {
        host.style.removeProperty(targetProp)
      })
      if (wantsDark) {
        const darkBaseColor =
          currentBewly?.style.getPropertyValue('--bew-dark-base-color').trim() ||
          root.style.getPropertyValue('--bew-dark-base-color').trim() ||
          copy.appearance?.darkModeBaseColor?.trim()
        if (isValidCssColor(darkBaseColor)) {
          const supportsColorMix =
            typeof CSS !== 'undefined' &&
            typeof CSS.supports === 'function' &&
            CSS.supports('background', 'color-mix(in oklab, black, white)')
          host.style.setProperty(
            '--prompt-elevated-solid',
            supportsColorMix ? `color-mix(in oklab, ${darkBaseColor}, white 6%)` : darkBaseColor,
          )
        }
      }
    }

    // 优先读取页面已写入的内联主题色，其次使用当前扩展存储的主题色，最后才退回样式表默认值，
    // 避免 document_start 尚未应用主题色时把 :root 默认蓝色冻结到弹窗上。
    const themeColorCandidates = [
      currentBewly?.style.getPropertyValue('--bew-theme-color'),
      root.style.getPropertyValue('--bew-theme-color'),
      copy.appearance?.themeColor,
      themeStyles.getPropertyValue('--bew-theme-color'),
    ]
    const resolvedThemeColor = themeColorCandidates.find((candidate) => isValidCssColor(candidate))
    setOrRemovePromptProperty('--prompt-theme-color', resolvedThemeColor)

    const frostedGlassDisabled =
      currentBewly?.classList.contains('disable-frosted-glass') === true ||
      root.classList.contains('disable-frosted-glass') ||
      (!pageInitialized && copy.appearance?.enableFrostedGlass === false)
    const frostedGlassFlat =
      !frostedGlassDisabled &&
      (currentBewly?.classList.contains('frosted-glass-flat') === true ||
        root.classList.contains('frosted-glass-flat') ||
        (!pageInitialized && copy.appearance?.frostedGlassStyle === 'flat'))
    if (frostedGlassDisabled) {
      host.style.setProperty('--prompt-filter-glass-1', 'none')
      host.style.setProperty('--prompt-shadow-edge-glow-1', '0 0 0 transparent')
    } else if (frostedGlassFlat && !sourceMatchesTheme) {
      host.style.setProperty('--prompt-shadow-edge-glow-1', '0 0 0 transparent')
    }

    const shadowDisabled =
      currentBewly?.classList.contains('disable-shadow') === true ||
      root.classList.contains('disable-shadow') ||
      (!pageInitialized && copy.appearance?.enableShadow === false)
    if (shadowDisabled) {
      host.style.setProperty('--prompt-shadow-3', '0 0 0 transparent')
    }

    if (themeStyles.fontFamily)
      host.style.setProperty('font-family', themeStyles.fontFamily, 'important')
  }

  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  const style = shadow.querySelector('style') ?? document.createElement('style')
  style.textContent = `
    /*
     * This prompt runs in an isolated Shadow DOM after the previous content script
     * becomes unavailable. Mirror tokens onto prompt-scoped variables so light/dark
     * :root variables on <html> cannot leak into a mismatched prompt theme.
     */
    :host {
      font-family: inherit;
      --prompt-theme-color-80: color-mix(in oklab, var(--prompt-theme-color, #00aeec), transparent 20%);
      --prompt-theme-color-40: color-mix(in oklab, var(--prompt-theme-color, #00aeec), transparent 60%);
    }
    :host([data-theme="light"]) {
      color-scheme: light;
    }
    :host([data-theme="dark"]) {
      color-scheme: dark;
    }
    .prompt {
      position: relative;
      box-sizing: border-box;
      width: min(360px, calc(100vw - ${edgeOffset} - ${edgeOffset}));
      max-height: calc(100dvh - ${edgeOffset} - ${edgeOffset});
      overflow-y: auto;
      overscroll-behavior: contain;
      min-height: 0;
      padding: var(--prompt-space-3, 12px);
      color: var(--prompt-text-1, #18191c);
      background: var(--prompt-elevated-solid, rgb(255 255 255 / 96%));
      background: color-mix(in oklab, var(--prompt-elevated-solid, white) 90%, transparent);
      border: 1px solid var(--prompt-border-color, rgb(0 0 0 / 10%));
      border-radius: var(--prompt-panel-radius, var(--prompt-radius, 12px));
      box-shadow: var(--prompt-shadow-edge-glow-1, 0 0 0 transparent), var(--prompt-shadow-3, 0 8px 30px rgb(0 0 0 / 18%));
      backdrop-filter: var(--prompt-filter-glass-1, blur(12px));
      animation: prompt-in var(--prompt-duration-moderate, 300ms) var(--prompt-ease-emphasized, ease) both;
      overflow-x: hidden;
    }
    .content {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: var(--prompt-space-1, 4px);
    }
    .title {
      margin: 0;
      font-size: var(--prompt-font-size-title, 15px);
      font-weight: var(--prompt-font-weight-semibold, 600);
      line-height: var(--prompt-line-height-title, 22px);
      overflow-wrap: anywhere;
    }
    .description {
      margin: 0;
      color: var(--prompt-text-2, #61666d);
      font-size: var(--prompt-font-size-control, 13px);
      font-weight: var(--prompt-font-weight-regular, 400);
      line-height: var(--prompt-line-height-control, 18px);
      overflow-wrap: anywhere;
    }
    details {
      margin-top: var(--prompt-space-2, 8px);
      font-size: var(--prompt-font-size-control, 13px);
      line-height: var(--prompt-line-height-control, 18px);
      font-weight: var(--prompt-font-weight-regular, 400);
    }
    summary {
      min-height: 24px;
      cursor: pointer;
    }
    summary:focus-visible,
    .diagnostic-copy:focus-visible {
      outline: 2px solid var(--prompt-theme-color, #00aeec);
      outline-offset: 2px;
    }
    .diagnostic-lines {
      margin: var(--prompt-space-2, 8px) 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .diagnostic-copy {
      display: inline-flex;
      align-items: center;
      min-height: 24px;
      color: inherit;
      font-weight: var(--prompt-font-weight-regular, 400);
      text-decoration: underline;
      text-underline-offset: 2px;
      cursor: pointer;
    }
    .diagnostic-copy:hover {
      text-decoration-thickness: 2px;
    }
    .diagnostic-copy:active {
      opacity: 0.8;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: var(--prompt-space-2, 8px);
      margin-top: var(--prompt-space-3, 12px);
    }
    button {
      appearance: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      min-height: var(--prompt-control-height, 34px);
      max-width: 100%;
      overflow-wrap: anywhere;
      padding: 0 var(--prompt-control-item-padding-x, 12px);
      color: var(--prompt-text-1, #18191c);
      font: inherit;
      font-size: var(--prompt-font-size-control, 13px);
      font-weight: var(--prompt-font-weight-semibold, 600);
      line-height: var(--prompt-line-height-control, 18px);
      background: transparent;
      border: 0;
      border-radius: var(--prompt-interactive-radius, 8px);
      cursor: pointer;
      transition:
        background-color var(--prompt-duration-moderate, 300ms) var(--prompt-ease-standard, ease),
        transform var(--prompt-duration-moderate, 300ms) var(--prompt-ease-emphasized, ease);
    }
    button:hover:not(:disabled) {
      color: var(--prompt-text-1, #18191c);
      background: var(--prompt-fill-2, rgb(0 0 0 / 8%));
    }
    button:active:not(:disabled) {
      transform: scale(0.95);
    }
    button:focus-visible {
      outline: 2px solid var(--prompt-theme-color-40, rgb(0 174 236 / 40%));
      outline-offset: 2px;
    }
    button:disabled {
      cursor: wait;
      opacity: 0.6;
    }
    .primary {
      color: white;
      background: var(--prompt-theme-color, #00aeec);
    }
    .primary:hover {
      color: white;
      background: var(--prompt-theme-color-80, var(--prompt-theme-color, #00aeec));
    }
    :host([data-theme="dark"]) .prompt {
      color: var(--prompt-text-1, #f1f2f3);
      background: var(--prompt-elevated-solid, #2b2d31);
      background: color-mix(in oklab, var(--prompt-elevated-solid, #2b2d31) 90%, transparent);
      border-color: var(--prompt-border-color, rgb(255 255 255 / 12%));
      box-shadow: var(--prompt-shadow-edge-glow-1, 0 0 0 transparent), var(--prompt-shadow-3, 0 8px 30px rgb(0 0 0 / 38%));
    }
    :host([data-theme="dark"]) .description {
      color: var(--prompt-text-2, #c9ccd0);
    }
    :host([data-theme="dark"]) button {
      color: var(--prompt-text-2, #c9ccd0);
      border-color: var(--prompt-border-color, rgb(255 255 255 / 14%));
    }
    :host([data-theme="dark"]) button:hover:not(:disabled) {
      color: var(--prompt-text-1, #f1f2f3);
      background: var(--prompt-fill-2, rgb(255 255 255 / 14%));
    }
    :host([data-theme="dark"]) .primary,
    :host([data-theme="dark"]) .primary:hover {
      color: white;
    }
    :host([data-theme="dark"]) .primary {
      background: var(--prompt-theme-color, #00aeec);
    }
    :host([data-theme="dark"]) .primary:hover {
      background: var(--prompt-theme-color-80, var(--prompt-theme-color, #00aeec));
    }
    @supports not (background: color-mix(in oklab, black, white)) {
      :host {
        --prompt-theme-color-80: var(--prompt-theme-color, #00aeec);
        --prompt-theme-color-40: rgb(0 174 236 / 40%);
      }
      :host([data-theme="dark"]) .prompt {
        background: var(--prompt-elevated-solid, #2b2d31);
      }
    }
    @keyframes prompt-in {
      from {
        opacity: 0;
        filter: blur(3px);
        transform: translate3d(-18px, 4px, 0) scale(0.98);
      }
      to {
        opacity: 1;
        filter: blur(0);
        transform: translate3d(0, 0, 0) scale(1);
      }
    }
  `

  const prompt = shadow.querySelector<HTMLElement>('.prompt') ?? document.createElement('aside')
  prompt.className = 'prompt'
  prompt.setAttribute('role', 'alert')

  const header = document.createElement('div')
  header.className = 'header'

  const content = document.createElement('div')
  content.className = 'content'

  const title = document.createElement('p')
  title.className = 'title'
  title.textContent = copy.reasonTitle ?? (versionChanged ? copy.updatedTitle : copy.missingTitle)

  const description = document.createElement('p')
  description.className = 'description'
  description.textContent = (
    copy.reasonDescription ?? (versionChanged ? copy.updatedDescription : copy.missingDescription)
  ).replace('{version}', copy.currentVersion)

  let recurring = false
  try {
    const previous = JSON.parse(sessionStorage.getItem(refreshAttemptKey) || 'null')
    recurring =
      previous?.version === copy.currentVersion &&
      (previous?.commit ?? '') === (copy.currentCommit ?? '') &&
      previous?.runtimeUrl === host.dataset.runtimeUrl &&
      typeof previous.at === 'number' &&
      Date.now() - previous.at < 10 * 60 * 1000
  } catch {
    // Storage can be blocked by browser privacy settings.
  }
  if (recurring && copy.recurringDescription) {
    description.textContent += ` ${copy.recurringDescription}`
  }

  const actions = prompt.querySelector<HTMLElement>('.actions') ?? document.createElement('div')
  actions.className = 'actions'

  const laterButton =
    actions.querySelector<HTMLButtonElement>('button') ?? document.createElement('button')
  laterButton.type = 'button'
  laterButton.textContent = copy.later
  if (!existingPrompt) {
    laterButton.addEventListener('click', () => {
      host.dataset.dismissedVersion = host.dataset.promptVersion
      host.hidden = true
      host.style.setProperty('display', 'none', 'important')
      host.__bewlyCatCleanupThemeSync__?.()
    })
  }

  const refreshButton =
    actions.querySelector<HTMLButtonElement>('.primary') ?? document.createElement('button')
  refreshButton.type = 'button'
  refreshButton.className = 'primary'
  refreshButton.textContent = copy.refresh
  if (!existingPrompt) {
    refreshButton.addEventListener('click', () => {
      recordRefreshAttempt(host)
      location.reload()
    })
  }

  const refreshAllButton =
    actions.querySelector<HTMLButtonElement>('[data-refresh-all]') ??
    document.createElement('button')
  refreshAllButton.type = 'button'
  refreshAllButton.dataset.refreshAll = ''
  if (!refreshAllButton.disabled) refreshAllButton.textContent = copy.refreshAll
  refreshAllButton.title = copy.refreshAllHint
  refreshAllButton.setAttribute('aria-label', `${copy.refreshAll}：${copy.refreshAllHint}`)

  content.append(title, description)
  if (copy.diagnostic && copy.detailLabels) {
    const labels = copy.detailLabels
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = copy.detailsLabel ?? 'Diagnostic details'
    const diagnosticList = document.createElement('p')
    diagnosticList.className = 'diagnostic-lines'
    const diagnosticLines: string[] = []
    const addDetail = (label: string, value?: string) => {
      if (!value) return
      diagnosticLines.push(`${label}: ${value}`)
    }
    const formatVersion = (version?: string, commit?: string) =>
      version ? `v${version}${commit ? ` (${commit.slice(0, 8)})` : ''}` : undefined
    // 页面自身检测失败时无法确认已安装版本，不能把打包版本当作后台版本。
    if (copy.diagnostic.source === 'background')
      addDetail(
        labels.extensionVersion,
        formatVersion(copy.diagnostic.expected?.version ?? copy.currentVersion, copy.currentCommit),
      )
    const pageIdentity = copy.diagnostic.received
    const pageScript = copy.diagnostic.pageScript
    if (pageScript)
      addDetail(labels.extensionVersion, formatVersion(copy.currentVersion, copy.currentCommit))
    addDetail(
      labels.pageVersion,
      pageScript
        ? pageScript === 'legacy'
          ? undefined
          : formatVersion(pageScript.version, pageScript.commit)
        : pageIdentity
          ? formatVersion(pageIdentity.version, pageIdentity.commit)
          : runningVersion
            ? formatVersion(runningVersion, runningCommit)
            : copy.diagnostic.source === 'content-script'
              ? formatVersion(copy.currentVersion, copy.currentCommit)
              : undefined,
    )
    addDetail(labels.reason, copy.reasonDescription)
    addDetail(labels.attempts, copy.diagnostic.attempts?.toString())
    addDetail(labels.failure, copy.failureDescription)
    diagnosticList.textContent = diagnosticLines.join('\n')
    const isolatedGlobal = globalThis as typeof globalThis & {
      __BEWLYCAT_PAGE_LOADING__?: unknown
      __BEWLYCAT_CONTENT_SCRIPT_INITIALIZED__?: boolean
    }
    let startupAutoReloadRecorded = false
    try {
      startupAutoReloadRecorded = Boolean(sessionStorage.getItem('bewlycat-startup-auto-reload'))
    } catch {
      // Ignore storage restrictions.
    }
    const pageInjection: PageInjectionDiagnostic = {
      pageLoadingInjected:
        copy.diagnostic.pageInjection?.pageLoadingInjected ??
        Boolean(isolatedGlobal.__BEWLYCAT_PAGE_LOADING__),
      contentScriptInitialized:
        copy.diagnostic.pageInjection?.contentScriptInitialized ??
        Boolean(isolatedGlobal.__BEWLYCAT_CONTENT_SCRIPT_INITIALIZED__),
      hasBewlyHost: copy.diagnostic.pageInjection?.hasBewlyHost ?? Boolean(bewlyContainer),
      startupAutoReloadAttempted:
        copy.diagnostic.pageInjection?.startupAutoReloadAttempted ??
        (startupAutoReloadRecorded || undefined),
    }
    const diagnosticText = JSON.stringify(
      {
        reason: copy.diagnostic.reason,
        source: copy.diagnostic.source,
        attempts: copy.diagnostic.attempts,
        failure: copy.diagnostic.failure,
        update: copy.diagnostic.update,
        expected: copy.diagnostic.expected,
        received: copy.diagnostic.received,
        pageScript: copy.diagnostic.pageScript,
        pageInjection,
        backgroundBoot: copy.diagnostic.backgroundBoot,
        runningVersion,
        runningCommit,
        promptVersion: copy.currentVersion,
        promptCommit: copy.currentCommit,
        repeatedAfterRefresh: recurring,
      },
      null,
      2,
    )
    const copyLink = document.createElement('a')
    copyLink.href = '#'
    copyLink.className = 'diagnostic-copy'
    copyLink.setAttribute('role', 'button')
    copyLink.setAttribute('aria-live', 'polite')
    copyLink.textContent = labels.copy
    copyLink.addEventListener('keydown', (event) => {
      if (event.key === ' ') {
        event.preventDefault()
        copyLink.click()
      }
    })
    copyLink.addEventListener('click', async (event) => {
      event.preventDefault()
      try {
        await navigator.clipboard.writeText(diagnosticText)
        copyLink.textContent = labels.copied
      } catch {
        copyLink.textContent = labels.copyFailed
      }
    })
    details.append(summary, diagnosticList, copyLink)
    content.append(details)
  }
  header.append(content)
  if (existingPrompt) {
    if (!style.isConnected) shadow.prepend(style)
    prompt.querySelector('.header')!.replaceWith(header)
  } else {
    actions.append(laterButton, refreshAllButton, refreshButton)
    prompt.append(header, actions)
    shadow.append(style, prompt)
    document.documentElement.appendChild(host)
  }

  host.__bewlyCatCleanupThemeSync__?.()
  const syncRevision = String(Number(host.dataset.syncRevision || '0') + 1)
  host.dataset.syncRevision = syncRevision
  host.dataset.themeSynced = '1'
  syncPromptTheme()

  // document_start 或跨版本接管期间，#bewly 与根元素主题类/内联主题色会陆续就绪或切换，持续跟踪以保持样式一致。
  let observedBody: HTMLElement | null = null
  let observedBewly: HTMLElement | null = null
  let themeSyncFrame: number | undefined
  let themeSyncCleanedUp = false
  const colorSchemeQuery = matchMedia('(prefers-color-scheme: dark)')

  const cleanupThemeSync = () => {
    if (themeSyncCleanedUp) return
    themeSyncCleanedUp = true
    if (themeSyncFrame !== undefined) {
      cancelAnimationFrame(themeSyncFrame)
      themeSyncFrame = undefined
    }
    rootObserver.disconnect()
    bodyObserver.disconnect()
    bewlyObserver.disconnect()
    colorSchemeQuery.removeEventListener('change', scheduleThemeSync)
    if (host.__bewlyCatCleanupThemeSync__ === cleanupThemeSync)
      delete host.__bewlyCatCleanupThemeSync__
  }

  const bindDynamicObservers = () => {
    if (document.body && document.body !== observedBody) {
      bodyObserver.disconnect()
      observedBody = document.body
      bodyObserver.observe(observedBody, {
        childList: true,
        attributes: true,
        attributeFilter: ['class'],
      })
    }
    const nextBewly = document.querySelector<HTMLElement>('#bewly')
    if (nextBewly !== observedBewly) {
      bewlyObserver.disconnect()
      observedBewly = nextBewly
      if (observedBewly) {
        bewlyObserver.observe(observedBewly, {
          attributes: true,
          attributeFilter: ['class', 'style'],
        })
      }
    }
  }

  const scheduleThemeSync = () => {
    if (themeSyncCleanedUp) return
    if (!host.isConnected || host.hidden || host.dataset.syncRevision !== syncRevision) {
      cleanupThemeSync()
      return
    }
    bindDynamicObservers()
    if (themeSyncFrame !== undefined) return
    themeSyncFrame = requestAnimationFrame(() => {
      themeSyncFrame = undefined
      if (themeSyncCleanedUp) return
      if (!host.isConnected || host.hidden || host.dataset.syncRevision !== syncRevision) {
        cleanupThemeSync()
        return
      }
      bindDynamicObservers()
      syncPromptTheme()
    })
  }

  const rootObserver = new MutationObserver(scheduleThemeSync)
  const bodyObserver = new MutationObserver(scheduleThemeSync)
  const bewlyObserver = new MutationObserver(scheduleThemeSync)
  rootObserver.observe(document.documentElement, {
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  })
  bindDynamicObservers()
  colorSchemeQuery.addEventListener('change', scheduleThemeSync)
  host.__bewlyCatCleanupThemeSync__ = cleanupThemeSync

  bindRefreshAll(host)
}

function canShowRefreshPrompt(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false

  try {
    return window.top === window
  } catch {
    return false
  }
}

type ContentScriptRefreshReason =
  | 'context-invalidated'
  | 'background-unreachable'
  | 'version-mismatch'
  | 'legacy-content-script'

// 页面脚本版本不一致是已确认的原因，优先于连接类的推测原因。
const contentScriptReasonPriority: Record<ContentScriptRefreshReason, number> = {
  'background-unreachable': 0,
  'context-invalidated': 1,
  'legacy-content-script': 2,
  'version-mismatch': 3,
}

function isPageScriptReason(reason: ContentScriptRefreshReason): boolean {
  return reason === 'version-mismatch' || reason === 'legacy-content-script'
}

interface PendingRefreshPrompt {
  reason: ContentScriptRefreshReason
  attempts: number
  pageScript?: RunningPageScriptIdentity
}

let pendingRefreshPrompt: PendingRefreshPrompt | null = null
let backgroundRecoveryRevision = 0

export function markContentScriptHealthy(identity: ContentScriptIdentity) {
  if (!canShowRefreshPrompt()) return
  const healthGlobal = globalThis as typeof globalThis & {
    __BEWLYCAT_REFRESH_HEALTH__?: ContentScriptIdentity & { checkedAt: number }
  }
  healthGlobal.__BEWLYCAT_REFRESH_HEALTH__ = { ...identity, checkedAt: Date.now() }
  const prompt = document.getElementById('bewlycat-refresh-required')
  if (
    prompt?.dataset.source === 'background' &&
    prompt.dataset.runtimeUrl === identity.runtimeUrl &&
    prompt.dataset.promptVersion === identity.version &&
    !prompt.hidden
  ) {
    prompt.remove()
  }
}

export function markBackgroundConnectionHealthy() {
  if (!canShowRefreshPrompt()) return
  backgroundRecoveryRevision++
  const prompt = document.getElementById('bewlycat-refresh-required')
  if (
    prompt?.dataset.reason === 'background-unreachable' &&
    prompt.dataset.runtimeUrl === browser.runtime.getURL('') &&
    !prompt.hidden
  ) {
    prompt.remove()
  }
}

export function promptPageRefreshFromContentScript(
  reason: ContentScriptRefreshReason,
  attempts: number,
  pageScript?: RunningPageScriptIdentity,
): void {
  if (!canShowRefreshPrompt()) return
  if (pendingRefreshPrompt) {
    // 等待语言设置期间也保留已确认的失效原因，后续暂时断连不能将其降级。
    if (
      contentScriptReasonPriority[reason] > contentScriptReasonPriority[pendingRefreshPrompt.reason]
    ) {
      pendingRefreshPrompt.reason = reason
      pendingRefreshPrompt.attempts = attempts
      pendingRefreshPrompt.pageScript = pageScript
    }
    return
  }
  // 已有提示时只让更明确的原因更新它，是否替换由 showRefreshPrompt 按优先级决定。
  const existingPrompt = document.getElementById('bewlycat-refresh-required')
  if (
    existingPrompt &&
    !isPageScriptReason(reason) &&
    (reason !== 'context-invalidated' || existingPrompt.dataset.reason !== 'background-unreachable')
  ) {
    return
  }

  const revision = backgroundRecoveryRevision
  const request: PendingRefreshPrompt = { reason, attempts, pageScript }
  pendingRefreshPrompt = request
  void (async () => {
    try {
      const { locale, appearance } = await getRefreshPromptSettings()
      if (request.reason === 'background-unreachable' && revision !== backgroundRecoveryRevision)
        return
      let expected: ContentScriptIdentity | undefined
      try {
        expected = {
          name: browser.runtime.getManifest().name,
          version: extensionVersion,
          commit: CONTENT_SCRIPT_COMMIT,
          runtimeUrl: browser.runtime.getURL(''),
        }
      } catch {
        // Identity APIs may already be unavailable for an invalidated context.
      }
      let backgroundBoot: BackgroundBootState | undefined
      if (request.reason === 'background-unreachable') {
        try {
          const stored = await browser.storage.session?.get(BACKGROUND_BOOT_STATE_KEY)
          const raw = stored?.[BACKGROUND_BOOT_STATE_KEY] as BackgroundBootState | undefined
          if (raw && typeof raw === 'object' && typeof raw.state === 'string') {
            backgroundBoot = raw
          }
        } catch {
          // 部分浏览器或未开放 session storage 访问级别时忽略。
        }
      }
      const copy = getRefreshPromptCopy(
        locale,
        extensionVersion,
        {
          reason: request.reason,
          source: 'content-script',
          attempts: request.attempts,
          expected,
          pageScript: request.pageScript,
          backgroundBoot,
        },
        appearance,
      )
      showRefreshPrompt(copy)
    } catch (error) {
      console.warn('[BewlyCat] Failed to show the refresh prompt.', error)
    } finally {
      pendingRefreshPrompt = null
    }
  })()
}
