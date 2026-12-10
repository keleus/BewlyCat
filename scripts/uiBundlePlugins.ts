// 内容脚本与独立设置页共用的多入口 UI 打包插件：
// - Shadow DOM 基础样式（全局 token/样式、共享基础组件、UnoCSS preflight/工具类与基础图标）输出为 chunks/shadowStyles.js；
// - 内容脚本与独立设置页各自的入口组件样式与入口图标分别输出为 chunks/contentShadowStyles.js 与 chunks/optionsShadowStyles.js；
// - 懒加载分块的组件样式与独占图标随对应 JS 分块同步注册并在挂载前注入 #bewly.shadowRoot，跨懒分块共享图标汇总到 chunks/shadowSharedIcons.js 去重按需注入；
// - 内容脚本的 B 站宿主样式单独输出为 chunks/contentHostStyles.js，并生成经典引导脚本 contentScripts/index.global.js；
// - 独立设置页的宿主样式（token、toast、options.scss）单独输出为 options/host.css，避免 B 站宿主样式与设置页样式互相污染。
import { Buffer } from 'node:buffer'
import { readdirSync } from 'node:fs'
import { posix } from 'node:path'

import { transform as transformCss } from 'lightningcss'
import type { Plugin } from 'vite'
import { isCSSRequest, normalizePath } from 'vite'

import { isDev, r } from './utils.ts'

const CHARSET_PREFIX_RE = /^\uFEFF?@charset\s+["'][^"']+["'];\s*/i

function stripLeadingCharset(css: string): string {
  return css.replace(CHARSET_PREFIX_RE, '')
}

function minifyCss(css: string, filename: string): string {
  if (!css.trim()) return ''
  const { code } = transformCss({
    filename,
    code: Buffer.from(css),
    minify: true,
  })
  return new TextDecoder().decode(code).trim()
}

function finalizeCss(parts: string[], filename: string): string {
  const raw = parts
    .map((part) => stripLeadingCharset(part).trim())
    .filter(Boolean)
    .join('\n')
  if (!raw) return ''
  return isDev ? raw : minifyCss(raw, filename)
}

const SHADOW_STYLE_REGISTRY_GLOBAL = '__BEWLYCAT_SHADOW_STYLES__'
const HOST_STYLE_GLOBAL = '__BEWLYCAT_HOST_STYLE_TEXT__'
const SHADOW_STYLES_CHUNK = 'chunks/shadowStyles.js'
const CONTENT_SHADOW_STYLES_CHUNK = 'chunks/contentShadowStyles.js'
const OPTIONS_SHADOW_STYLES_CHUNK = 'chunks/optionsShadowStyles.js'
const SHADOW_SHARED_ICONS_CHUNK = 'chunks/shadowSharedIcons.js'
const CONTENT_HOST_STYLES_CHUNK = 'chunks/contentHostStyles.js'
const CONTENT_ENTRY_FILE = 'contentScripts/main.js'
const CONTENT_BOOTSTRAP_FILE = 'contentScripts/index.global.js'
const OPTIONS_ENTRY_FILE = 'options/index.js'
const OPTIONS_HTML_FILE = 'options/index.html'
const OPTIONS_HOST_CSS_FILE = 'options/host.css'
const SRC_ROOT = `${normalizePath(r('src'))}/`

const ICON_COLLECTION_PREFIXES = [
  'mingcute',
  'tabler',
  'solar',
  'svg-spinners',
  'line-md',
  'uil',
  'ph',
  'mdi',
  'ic',
  'fluent',
]

type StyleTarget =
  | 'shared-all'
  | 'shared-host-only'
  | 'content-host-only'
  | 'content-host-and-shadow'
  | 'options-host-only'
  | 'shadow-only'

// 同时会在 B 站宿主文档（light DOM）与 Shadow DOM 内渲染的 Vue 组件
const CONTENT_HOST_SHARED_VUE_COMPONENTS = new Set([
  'components/Tooltip.vue',
  'components/TopBar/components/TopBarModeSwitcher.vue',
])

// 仅挂载在 B 站宿主文档（light DOM）内的 Vue 组件，无需注入 #bewly Shadow DOM
const CONTENT_HOST_ONLY_VUE_COMPONENTS = new Set(['components/PlayerLoudnessControl.vue'])

// 同时作用于 B 站宿主文档、独立设置页宿主文档与 #bewly Shadow DOM 的基础样式
const SHARED_ALL_STYLES = new Set([
  'styles/variables.scss',
  'styles/main.scss',
  'styles/fonts.scss',
])

// 同时作用于 B 站宿主文档与独立设置页宿主文档的样式（不注入 Shadow DOM）
const SHARED_HOST_ONLY_STYLES = new Set(['styles/toast.scss'])

// 仅用于 #bewly Shadow DOM 的全局样式，不注入宿主文档
const SHADOW_ONLY_STYLES = new Set([
  'styles/transitionAndTransitionGroup.scss',
  'styles/segmentLiquidIndicator.scss',
  'styles/segmentControl.scss',
  'styles/commentReplyTree.scss',
])

// 仅作用于 B 站宿主文档的样式，不注入 #bewly Shadow DOM 与独立设置页
const CONTENT_HOST_ONLY_STYLES = new Set([
  'styles/hostVariables.scss',
  'styles/hostIcons.scss',
  'styles/blockAds.scss',
  'styles/removeTopBar.scss',
])

// 仅作用于独立设置页宿主文档的壳样式，严禁注入 B 站宿主文档与 Shadow DOM
const OPTIONS_HOST_ONLY_STYLES = new Set(['options/options.scss'])

// 确保基础全局样式在并行编译或生产树摇场景下始终维持固定级联顺序。
const BASE_GLOBAL_STYLE_ORDER = new Map<string, number>([
  ['styles/variables.scss', 0],
  ['styles/main.scss', 1],
  ['styles/transitionAndTransitionGroup.scss', 2],
  ['styles/segmentLiquidIndicator.scss', 3],
  ['styles/segmentControl.scss', 4],
  ['styles/fonts.scss', 5],
])

// 宿主基础样式的固定级联顺序：codeSplitting 会把 vue-toastification 等双入口共享模块拆入
// vendor 分块，若按 chunk 顺序拼接宿主样式，库默认样式会落到项目覆盖样式之后（同特异性
// 规则后者胜出，曾导致 toast 表面被库默认彩色底整块覆盖）。
// 优先级分段对齐 src/styles/index.ts 与 src/options/main.ts：
// - 0：第三方宿主基础库样式（vue-toastification）
// - 1..6：前置基础 token / 主样式 / toast / 字体
// - 100：未收录模块（adaptedStyles、options.scss、宿主 Vue 组件样式等，保持 chunk 顺序）
// - 200+：后置覆盖规则（blockAds、removeTopBar）
const HOST_STYLE_DEFAULT_PRIORITY = 100
const HOST_GLOBAL_STYLE_ORDER = new Map<string, number>([
  ['styles/variables.scss', 1],
  ['styles/hostVariables.scss', 2],
  ['styles/main.scss', 3],
  ['styles/toast.scss', 4],
  ['styles/hostIcons.scss', 5],
  ['styles/fonts.scss', 6],
  ['styles/blockAds.scss', 200],
  ['styles/removeTopBar.scss', 201],
])

const ICON_RULE_RE = /--un-icon\s*:\s*url\(/

function isInlineOrRawQuery(query: string): boolean {
  return /(?:^|&)(?:inline|raw|url)(?:=|&|$)/.test(query)
}

function isUnoVirtualCss(normalizedId: string, code: string): boolean {
  return (
    /(?:^|\/|\0)__uno(?::[^/?]+)?\.css(?:$|\?)/.test(normalizedId) || code.includes('#--unocss--')
  )
}

function isVueStyleModule(normalizedId: string): boolean {
  const [filePath] = normalizedId.split('?')
  return filePath.endsWith('.vue')
}

function classifyUiStyleModule(normalizedId: string): StyleTarget | null {
  const [filePath, query = ''] = normalizedId.split('?')

  // ?inline / ?raw / ?url 是显式按字符串或资源导入（如按页加载的 adaptedStyles/pages/*.scss?inline），
  // 不参与主样式表的宿主 / Shadow DOM 拆分。
  if (isInlineOrRawQuery(query)) return null

  // vue-toastification 的容器直接挂载在 document.body（宿主文档）
  if (filePath.endsWith('/vue-toastification/dist/index.css')) return 'shared-host-only'

  if (!filePath.startsWith(SRC_ROOT)) return 'shadow-only'

  const relPath = filePath.slice(SRC_ROOT.length)

  if (relPath.endsWith('.vue')) {
    if (CONTENT_HOST_ONLY_VUE_COMPONENTS.has(relPath)) return 'content-host-only'
    if (CONTENT_HOST_SHARED_VUE_COMPONENTS.has(relPath)) return 'content-host-and-shadow'
    return 'shadow-only'
  }

  if (OPTIONS_HOST_ONLY_STYLES.has(relPath)) return 'options-host-only'
  if (relPath.startsWith('styles/adaptedStyles/')) return 'content-host-only'
  if (CONTENT_HOST_ONLY_STYLES.has(relPath)) return 'content-host-only'
  if (SHARED_HOST_ONLY_STYLES.has(relPath)) return 'shared-host-only'
  if (SHARED_ALL_STYLES.has(relPath)) return 'shared-all'
  if (SHADOW_ONLY_STYLES.has(relPath)) return 'shadow-only'

  // src/styles/ 下未来新增的未分类样式默认保底三端注入，避免意外缺失样式
  if (relPath.startsWith('styles/')) return 'shared-all'

  return 'shadow-only'
}

function createContentScriptBootstrap(entryFileName: string): string {
  const entryPath = JSON.stringify(`dist/${entryFileName}`)
  return [
    ';(() => {',
    '  if (globalThis.__BEWLYCAT_CONTENT_SCRIPT_BOOTSTRAPPED__) return',
    '  globalThis.__BEWLYCAT_CONTENT_SCRIPT_BOOTSTRAPPED__ = true',
    '  const runtime = globalThis.browser?.runtime ?? globalThis.chrome?.runtime',
    '  if (!runtime?.getURL) return',
    `  void import(runtime.getURL(${entryPath})).catch((error) => {`,
    '    globalThis.__BEWLYCAT_CONTENT_SCRIPT_BOOTSTRAPPED__ = false',
    '    globalThis.__BEWLYCAT_PAGE_LOADING__?.dispose()',
    "    console.error('[BewlyCat] Failed to load content script module:', error)",
    '  })',
    '})()',
    '',
  ].join('\n')
}

interface ChunkLike {
  fileName: string
  isEntry: boolean
  moduleIds: string[]
  imports: string[]
  code: string
}

interface ModuleInfoLike {
  importers?: readonly string[]
  dynamicImporters?: readonly string[]
}

interface OrderedCssPart {
  id: string
  css: string
}

function collectOrderedCss(
  chunks: ChunkLike[],
  preferredEntryFile: string,
  cssById: Map<string, string>,
  hasModuleInfo: (id: string) => boolean,
): OrderedCssPart[] {
  const ordered: OrderedCssPart[] = []
  const seenIds = new Set<string>()
  const sorted = [...chunks].sort((a, b) => {
    const aPreferred = Number(a.fileName === preferredEntryFile)
    const bPreferred = Number(b.fileName === preferredEntryFile)
    if (aPreferred !== bPreferred) return bPreferred - aPreferred
    return Number(b.isEntry) - Number(a.isEntry)
  })

  for (const chunk of sorted) {
    for (const moduleId of chunk.moduleIds) {
      if (seenIds.has(moduleId)) continue
      const cssPart = cssById.get(moduleId)
      if (cssPart) {
        ordered.push({ id: moduleId, css: cssPart })
        seenIds.add(moduleId)
      }
    }
  }
  for (const [moduleId, cssPart] of cssById) {
    if (!seenIds.has(moduleId) && hasModuleInfo(moduleId) && cssPart)
      ordered.push({ id: moduleId, css: cssPart })
  }
  return ordered
}

function getHostStylePriority(moduleId: string): number {
  const filePath = normalizePath(moduleId).split('?')[0]
  if (filePath.endsWith('/vue-toastification/dist/index.css')) return 0
  if (!filePath.startsWith(SRC_ROOT)) return HOST_STYLE_DEFAULT_PRIORITY
  return HOST_GLOBAL_STYLE_ORDER.get(filePath.slice(SRC_ROOT.length)) ?? HOST_STYLE_DEFAULT_PRIORITY
}

function prioritizeHostBaseCss(parts: OrderedCssPart[]): OrderedCssPart[] {
  return parts
    .map((part, index) => ({ part, index, priority: getHostStylePriority(part.id) }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map(({ part }) => part)
}

function splitTopLevelCssRules(css: string): string[] {
  const rules: string[] = []
  let depth = 0
  let start = 0
  let quote: string | null = null
  let inComment = false

  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    const next = css[i + 1]

    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false
        i++
      }
      continue
    }

    if (quote) {
      if (ch === '\\') {
        i++
        continue
      }
      if (ch === quote) quote = null
      continue
    }

    if (ch === '/' && next === '*') {
      inComment = true
      i++
      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }

    if (ch === '{') {
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0) {
        const rule = css.slice(start, i + 1).trim()
        if (rule) rules.push(rule)
        start = i + 1
      }
    } else if (depth === 0 && ch === ';') {
      const statement = css.slice(start, i + 1).trim()
      if (statement) rules.push(statement)
      start = i + 1
    }
  }

  const trailing = css.slice(start).trim()
  if (trailing) rules.push(trailing)
  return rules
}

function splitUnoCss(unoCss: string): {
  preflightCss: string
  iconRules: string[]
  utilityCss: string
} {
  const cleaned = stripLeadingCharset(unoCss).trim()
  const rules = splitTopLevelCssRules(cleaned)
  const preflightRules: string[] = []
  const iconRules: string[] = []
  const utilityRules: string[] = []
  let seenIcon = false

  for (const rule of rules) {
    if (!rule.startsWith('@') && ICON_RULE_RE.test(rule)) {
      seenIcon = true
      iconRules.push(rule)
      continue
    }
    if (!seenIcon) preflightRules.push(rule)
    else utilityRules.push(rule)
  }

  const sep = isDev ? '\n' : ''
  return {
    preflightCss: preflightRules.join(sep),
    iconRules,
    utilityCss: utilityRules.join(sep),
  }
}

function extractIconMatchTokens(rule: string): string[] | null {
  const braceIdx = rule.indexOf('{')
  if (braceIdx <= 0) return null
  const selector = rule.slice(0, braceIdx).trim()
  if (!selector) return null

  const tokens = new Set<string>()
  const parts = selector.split(',')

  for (const rawPart of parts) {
    const part = rawPart.trim()
    if (!part || /\s/.test(part)) return null

    const attrMatch = /^\[([^\]=]+)(?:=(?:""|''))?\]$/.exec(part)
    if (attrMatch) {
      const name = attrMatch[1].replace(/\\(.)/g, '$1')
      if (!name.startsWith('i-')) return null
      tokens.add(name)
      continue
    }

    const classMatch = /^\.((?:[^.:,\s\\]|\\.)+)$/.exec(part)
    if (classMatch) {
      const name = classMatch[1].replace(/\\(.)/g, '$1')
      if (!name.startsWith('i-')) return null
      tokens.add(name)
      continue
    }

    return null
  }

  if (tokens.size === 0) return null

  for (const token of tokens) {
    if (!token.startsWith('i-')) continue
    const bare = token.slice(2)
    if (bare.includes(':')) {
      tokens.add(bare)
      continue
    }
    for (const prefix of ICON_COLLECTION_PREFIXES) {
      if (bare.startsWith(`${prefix}-`)) {
        tokens.add(bare)
        tokens.add(`${prefix}:${bare.slice(prefix.length + 1)}`)
        break
      }
    }
  }

  return [...tokens]
}

function buildStaticReachability(chunks: ChunkLike[]): Map<string, Set<string>> {
  const importsByFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk.imports]))
  const reachability = new Map<string, Set<string>>()

  for (const chunk of chunks) {
    const visited = new Set<string>([chunk.fileName])
    const queue = [chunk.fileName]
    while (queue.length > 0) {
      const current = queue.shift()!
      for (const imported of importsByFile.get(current) ?? []) {
        if (!visited.has(imported)) {
          visited.add(imported)
          queue.push(imported)
        }
      }
    }
    reachability.set(chunk.fileName, visited)
  }

  return reachability
}

function pruneToMinimalOwners(owners: string[], reachability: Map<string, Set<string>>): string[] {
  const unique = [...new Set(owners)]
  if (unique.length <= 1) return unique

  return unique.filter((candidate) => {
    const candidateReach = reachability.get(candidate)
    return !unique.some((other) => {
      if (other === candidate) return false
      const candidateReachesOther = candidateReach?.has(other) ?? false
      if (!candidateReachesOther) return false
      const otherReachesCandidate = reachability.get(other)?.has(candidate) ?? false
      if (!otherReachesCandidate) return true
      return other < candidate
    })
  })
}

function resolveModuleOwners(
  moduleId: string,
  chunkByModuleId: Map<string, { fileName: string; index: number }>,
  getModuleInfo: (id: string) => ModuleInfoLike | null,
): Array<{ fileName: string; index: number }> {
  const direct = chunkByModuleId.get(moduleId)
  if (direct) return [direct]

  const owners = new Map<string, number>()
  const visited = new Set<string>([moduleId])
  const queue = [moduleId]

  while (queue.length > 0) {
    const current = queue.shift()!
    const info = getModuleInfo(current)
    if (!info) continue

    const parents =
      info.importers && info.importers.length > 0 ? info.importers : (info.dynamicImporters ?? [])
    for (const parent of parents) {
      const parentChunk = chunkByModuleId.get(parent)
      if (parentChunk) {
        const prev = owners.get(parentChunk.fileName)
        if (prev === undefined || parentChunk.index < prev)
          owners.set(parentChunk.fileName, parentChunk.index)
        continue
      }
      if (!visited.has(parent)) {
        visited.add(parent)
        queue.push(parent)
      }
    }
  }

  return [...owners.entries()].map(([fileName, index]) => ({ fileName, index }))
}

function toRelativeImportPath(fromFile: string, targetFile: string): string {
  const rel = posix.relative(posix.dirname(fromFile), targetFile)
  return rel.startsWith('.') ? rel : `./${rel}`
}

function createShadowBaseChunkSource(baseCss: string, unoUtilityCss: string): string {
  return [
    `const registry=(globalThis.${SHADOW_STYLE_REGISTRY_GLOBAL}??={baseCss:'',unoUtilityCss:'',chunks:new Map(),sharedIcons:new Map(),onChunk:null});`,
    `registry.baseCss=${JSON.stringify(baseCss)};`,
    `registry.unoUtilityCss=${JSON.stringify(unoUtilityCss)};`,
    'export function registerShadowStyle(chunkId,componentCss,iconCss,sharedIcons){',
    '  if(registry.chunks.has(chunkId))return;',
    "  let mergedIconCss=iconCss||'';",
    '  if(sharedIcons){',
    "    let extra='';",
    '    for(let i=0;i<sharedIcons.length;i++){',
    '      const [iconId,ruleCss]=sharedIcons[i];',
    '      if(!ruleCss||registry.sharedIcons.has(iconId))continue;',
    '      registry.sharedIcons.set(iconId,ruleCss);',
    "      extra+=extra?'\\n'+ruleCss:ruleCss;",
    '    }',
    "    if(extra)mergedIconCss=mergedIconCss?mergedIconCss+'\\n'+extra:extra;",
    '  }',
    '  if(!componentCss&&!mergedIconCss)return;',
    "  const entry={componentCss:componentCss||'',iconCss:mergedIconCss};",
    '  registry.chunks.set(chunkId,entry);',
    '  registry.onChunk?.(chunkId,entry);',
    '}',
    '',
  ].join('\n')
}

function createShadowSharedIconsChunkSource(sharedIconRules: string[]): string {
  return `${sharedIconRules
    .map((rule, index) => `export const _${index}=${JSON.stringify(rule)};`)
    .join('\n')}\n`
}

function buildShadowRegistrationSnippet(
  fromFile: string,
  chunkId: string,
  componentCss: string,
  iconCss: string,
  sharedIconIds: number[],
): { imports: string; call: string } {
  const shadowStylesPath = JSON.stringify(toRelativeImportPath(fromFile, SHADOW_STYLES_CHUNK))
  const importLines = [
    `import { registerShadowStyle as __bewlyCatRegShadowStyle__ } from ${shadowStylesPath};`,
  ]
  let sharedArg = ''
  if (sharedIconIds.length > 0) {
    const sharedIconsPath = JSON.stringify(
      toRelativeImportPath(fromFile, SHADOW_SHARED_ICONS_CHUNK),
    )
    const specifiers = sharedIconIds.map((id, idx) => `_${id} as __bewlyCatIcon${idx}__`).join(', ')
    importLines.push(`import { ${specifiers} } from ${sharedIconsPath};`)
    const pairs = sharedIconIds
      .map((id, idx) => `[${JSON.stringify(String(id))},__bewlyCatIcon${idx}__]`)
      .join(',')
    sharedArg = `, [${pairs}]`
  }

  let call: string
  if (sharedArg) {
    call = `__bewlyCatRegShadowStyle__(${JSON.stringify(chunkId)}, ${JSON.stringify(componentCss)}, ${JSON.stringify(iconCss)}${sharedArg});`
  } else if (iconCss) {
    call = `__bewlyCatRegShadowStyle__(${JSON.stringify(chunkId)}, ${JSON.stringify(componentCss)}, ${JSON.stringify(iconCss)});`
  } else {
    call = `__bewlyCatRegShadowStyle__(${JSON.stringify(chunkId)}, ${JSON.stringify(componentCss)});`
  }

  return {
    imports: `${importLines.join('\n')}\n`,
    call,
  }
}

export function bundleUiStyles(): Plugin[] {
  // Rolldown 监听模式会复用未改动模块的转换缓存，不能在 buildStart 中清空，
  // 而是由 generateBundle 按当次构建的所有 chunk.moduleIds 精确挑选有效模块。
  const contentHostCssById = new Map<string, string>()
  const optionsHostCssById = new Map<string, string>()
  const shadowCssById = new Map<string, string>()

  return [
    {
      name: 'collect-ui-host-styles',
      apply: 'build',
      transform(code, id) {
        if (!isCSSRequest(id)) return null

        const normalizedId = normalizePath(id)
        if (isUnoVirtualCss(normalizedId, code)) return null

        const target = classifyUiStyleModule(normalizedId)
        if (!target) return null

        if (
          target === 'shared-all' ||
          target === 'shared-host-only' ||
          target === 'content-host-only' ||
          target === 'content-host-and-shadow'
        ) {
          contentHostCssById.set(id, code)
        }
        if (
          target === 'shared-all' ||
          target === 'shared-host-only' ||
          target === 'options-host-only'
        ) {
          optionsHostCssById.set(id, code)
        }
        if (
          target === 'shared-all' ||
          target === 'content-host-and-shadow' ||
          target === 'shadow-only'
        ) {
          shadowCssById.set(id, code)
        }

        // 所有非 uno.css 的样式均已在 transform 阶段收集，返回空模块让 Vite 主样式产物仅承载纯 UnoCSS。
        return { code: '', map: null }
      },
    },
    {
      name: 'emit-unified-ui-styles',
      apply: 'build',
      enforce: 'post',
      async generateBundle(_options, bundle) {
        const styleEntry = Object.entries(bundle).find(
          ([, output]) => output.type === 'asset' && output.fileName.endsWith('.css'),
        )
        const htmlEntry = Object.entries(bundle).find(
          ([, output]) => output.type === 'asset' && output.fileName === OPTIONS_HTML_FILE,
        )
        const chunks = Object.values(bundle).filter(
          (output): output is typeof output & ChunkLike => output.type === 'chunk',
        )
        const contentEntry = chunks.find((chunk) => chunk.fileName === CONTENT_ENTRY_FILE)
        const optionsEntry = chunks.find((chunk) => chunk.fileName === OPTIONS_ENTRY_FILE)

        if (!styleEntry || styleEntry[1].type !== 'asset') {
          this.error('Unable to bundle UI styles: bundled UnoCSS asset was not emitted.')
          return
        }
        if (!contentEntry) {
          this.error(`Unable to bundle UI styles: ${CONTENT_ENTRY_FILE} was not emitted.`)
          return
        }
        if (!optionsEntry) {
          this.error(`Unable to bundle UI styles: ${OPTIONS_ENTRY_FILE} was not emitted.`)
          return
        }
        if (!htmlEntry || htmlEntry[1].type !== 'asset') {
          this.error(`Unable to bundle UI styles: ${OPTIONS_HTML_FILE} was not emitted.`)
          return
        }

        const [styleKey, styleAsset] = styleEntry
        const rawUnoCss =
          typeof styleAsset.source === 'string'
            ? styleAsset.source
            : new TextDecoder().decode(styleAsset.source)

        if (rawUnoCss.includes('#--unocss--')) {
          this.error('Unable to bundle UI styles: UnoCSS placeholder was not expanded.')
          return
        }

        const getModuleInfo = (id: string) => this.getModuleInfo(id) as ModuleInfoLike | null
        const hasModuleInfo = (id: string) => Boolean(getModuleInfo(id))

        const orderedContentHostCss = prioritizeHostBaseCss(
          collectOrderedCss(chunks, CONTENT_ENTRY_FILE, contentHostCssById, hasModuleInfo),
        )
        const orderedOptionsHostCss = prioritizeHostBaseCss(
          collectOrderedCss(chunks, OPTIONS_ENTRY_FILE, optionsHostCssById, hasModuleInfo),
        )

        if (orderedContentHostCss.length === 0) {
          this.error('Unable to bundle UI styles: no content host style modules were collected.')
          return
        }
        if (orderedOptionsHostCss.length === 0) {
          this.error('Unable to bundle UI styles: no options host style modules were collected.')
          return
        }

        const contentHostCss = finalizeCss(
          orderedContentHostCss.map((part) => part.css),
          'bewly-content-host-styles.css',
        )
        const optionsHostCss = finalizeCss(
          orderedOptionsHostCss.map((part) => part.css),
          'bewly-options-host-styles.css',
        )

        // 计算静态导入可达集合，用于精准划分基础共享样式、入口独占样式与按需懒加载分块样式。
        const reachability = buildStaticReachability(chunks)
        const contentStaticChunks = reachability.get(CONTENT_ENTRY_FILE) ?? new Set<string>()
        const optionsStaticChunks = reachability.get(OPTIONS_ENTRY_FILE) ?? new Set<string>()
        const sharedStaticChunks = new Set(
          [...contentStaticChunks].filter((fileName) => optionsStaticChunks.has(fileName)),
        )

        const chunkByModuleId = new Map<string, { fileName: string; index: number }>()
        for (const chunk of chunks) {
          for (let index = 0; index < chunk.moduleIds.length; index++) {
            const moduleId = chunk.moduleIds[index]
            if (!chunkByModuleId.has(moduleId)) {
              chunkByModuleId.set(moduleId, { fileName: chunk.fileName, index })
            }
          }
        }

        const baseGlobalParts: Array<{ priority: number; order: number; id: string; css: string }> =
          []
        const baseSharedComponentParts: Array<{
          chunkOrder: number
          modOrder: number
          id: string
          css: string
        }> = []
        const chunkComponentEntries = new Map<
          string,
          Array<{ order: number; id: string; css: string }>
        >()
        const chunkOrderByFile = new Map(chunks.map((chunk, idx) => [chunk.fileName, idx]))

        for (const [moduleId, css] of shadowCssById) {
          if (!css.trim() || !hasModuleInfo(moduleId)) continue

          const resolvedOwners = resolveModuleOwners(moduleId, chunkByModuleId, getModuleInfo)
          if (resolvedOwners.length === 0) continue

          const ownerFiles = pruneToMinimalOwners(
            resolvedOwners.map((owner) => owner.fileName),
            reachability,
          )
          const normalizedId = normalizePath(moduleId)
          const isVue = isVueStyleModule(normalizedId)
          const inShared = ownerFiles.some((fileName) => sharedStaticChunks.has(fileName))
          const inBothEntries =
            ownerFiles.some((fileName) => contentStaticChunks.has(fileName)) &&
            ownerFiles.some((fileName) => optionsStaticChunks.has(fileName))

          if (inShared || inBothEntries || ownerFiles.length > 1) {
            if (!isVue) {
              const relPath = normalizedId.startsWith(SRC_ROOT)
                ? normalizedId.slice(SRC_ROOT.length).split('?')[0]
                : normalizedId
              const priority = BASE_GLOBAL_STYLE_ORDER.get(relPath) ?? BASE_GLOBAL_STYLE_ORDER.size
              const contentOwner = resolvedOwners.find(
                (owner) => owner.fileName === CONTENT_ENTRY_FILE,
              )
              const order = contentOwner?.index ?? resolvedOwners[0].index
              baseGlobalParts.push({ priority, order, id: normalizedId, css })
            } else {
              const primary = resolvedOwners[0]
              baseSharedComponentParts.push({
                chunkOrder: chunkOrderByFile.get(primary.fileName) ?? 0,
                modOrder: primary.index,
                id: normalizedId,
                css,
              })
            }
            continue
          }

          const targetFile = ownerFiles[0]
          const ownerInfo = resolvedOwners.find((owner) => owner.fileName === targetFile)
          let list = chunkComponentEntries.get(targetFile)
          if (!list) {
            list = []
            chunkComponentEntries.set(targetFile, list)
          }
          list.push({ order: ownerInfo?.index ?? 0, id: normalizedId, css })
        }

        baseGlobalParts.sort(
          (a, b) => a.priority - b.priority || a.order - b.order || a.id.localeCompare(b.id),
        )
        baseSharedComponentParts.sort(
          (a, b) =>
            a.chunkOrder - b.chunkOrder || a.modOrder - b.modOrder || a.id.localeCompare(b.id),
        )

        const chunkComponentCssByFile = new Map<string, string>()
        for (const [fileName, entries] of chunkComponentEntries) {
          entries.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
          const css = finalizeCss(
            entries.map((entry) => entry.css),
            `${fileName}.css`,
          )
          if (css) chunkComponentCssByFile.set(fileName, css)
        }

        // 将纯 UnoCSS 拆分为 preflight、276 条图标规则与非图标原子类；
        // 图标规则按实际引用分块归属拆包，非图标原子类保留在基础工具层且始终晚于图标注入。
        const { preflightCss, iconRules, utilityCss } = splitUnoCss(rawUnoCss)

        const searchTextByChunk = new Map<string, string>()
        for (const chunk of chunks) {
          const compCss = chunkComponentCssByFile.get(chunk.fileName)
          searchTextByChunk.set(chunk.fileName, compCss ? `${chunk.code}\n${compCss}` : chunk.code)
        }

        const baseIconRules: string[] = []
        const sharedLazyIconRules: string[] = []
        const chunkOwnIconRules = new Map<string, string[]>()
        const chunkSharedIconIds = new Map<string, number[]>()

        for (const iconRule of iconRules) {
          const tokens = extractIconMatchTokens(iconRule)
          if (!tokens) {
            baseIconRules.push(iconRule)
            continue
          }

          const matchedFiles: string[] = []
          for (const chunk of chunks) {
            const haystack = searchTextByChunk.get(chunk.fileName)!
            if (tokens.some((token) => haystack.includes(token))) matchedFiles.push(chunk.fileName)
          }

          const minimalOwners = pruneToMinimalOwners(matchedFiles, reachability)
          if (minimalOwners.length === 0) {
            baseIconRules.push(iconRule)
            continue
          }

          const inShared = minimalOwners.some((fileName) => sharedStaticChunks.has(fileName))
          const inContentStatic = minimalOwners.some((fileName) =>
            contentStaticChunks.has(fileName),
          )
          const inOptionsStatic = minimalOwners.some((fileName) =>
            optionsStaticChunks.has(fileName),
          )

          if (inShared || (inContentStatic && inOptionsStatic)) {
            baseIconRules.push(iconRule)
            continue
          }

          if (minimalOwners.length === 1) {
            const ownerFile = minimalOwners[0]
            let list = chunkOwnIconRules.get(ownerFile)
            if (!list) {
              list = []
              chunkOwnIconRules.set(ownerFile, list)
            }
            list.push(iconRule)
            continue
          }

          // 内容脚本首屏已必需且同时被懒加载设置子页复用的图标归入基础层，
          // 避免内容脚本入口为少数共享图标静态拉取懒加载图标池。
          if (inContentStatic) {
            baseIconRules.push(iconRule)
            continue
          }

          const sharedIconId = sharedLazyIconRules.length
          sharedLazyIconRules.push(iconRule)
          for (const ownerFile of minimalOwners) {
            let ids = chunkSharedIconIds.get(ownerFile)
            if (!ids) {
              ids = []
              chunkSharedIconIds.set(ownerFile, ids)
            }
            ids.push(sharedIconId)
          }
        }

        const cssRuleSeparator = isDev ? '\n' : ''
        const baseShadowPreUnoCss = finalizeCss(
          [
            ...baseGlobalParts.map((part) => part.css),
            ...baseSharedComponentParts.map((part) => part.css),
          ],
          'bewly-shadow-base.css',
        )
        const baseShadowCss = [
          baseShadowPreUnoCss,
          preflightCss,
          baseIconRules.join(cssRuleSeparator),
        ]
          .filter(Boolean)
          .join(cssRuleSeparator)

        delete bundle[styleKey]

        this.emitFile({
          type: 'asset',
          fileName: SHADOW_STYLES_CHUNK,
          source: createShadowBaseChunkSource(baseShadowCss, utilityCss),
        })

        if (sharedLazyIconRules.length > 0) {
          this.emitFile({
            type: 'asset',
            fileName: SHADOW_SHARED_ICONS_CHUNK,
            source: createShadowSharedIconsChunkSource(sharedLazyIconRules),
          })
        }

        const emitEntryShadowStyles = (entryFile: string, outputFile: string): boolean => {
          const componentCss = chunkComponentCssByFile.get(entryFile) ?? ''
          const iconCss = (chunkOwnIconRules.get(entryFile) ?? []).join(cssRuleSeparator)
          const sharedIds = chunkSharedIconIds.get(entryFile) ?? []
          if (!componentCss && !iconCss && sharedIds.length === 0) return false

          const { imports, call } = buildShadowRegistrationSnippet(
            outputFile,
            entryFile,
            componentCss,
            iconCss,
            sharedIds,
          )
          this.emitFile({
            type: 'asset',
            fileName: outputFile,
            source: `${imports}${call}\n`,
          })
          return true
        }

        const hasContentEntryShadowStyles = emitEntryShadowStyles(
          CONTENT_ENTRY_FILE,
          CONTENT_SHADOW_STYLES_CHUNK,
        )
        const hasOptionsEntryShadowStyles = emitEntryShadowStyles(
          OPTIONS_ENTRY_FILE,
          OPTIONS_SHADOW_STYLES_CHUNK,
        )

        // 为非入口分块注入同步样式注册调用：ESM 模块求值完成后才解析 import()，零 FOUC。
        for (const chunk of chunks) {
          if (chunk.fileName === CONTENT_ENTRY_FILE || chunk.fileName === OPTIONS_ENTRY_FILE)
            continue

          const componentCss = chunkComponentCssByFile.get(chunk.fileName) ?? ''
          const iconCss = (chunkOwnIconRules.get(chunk.fileName) ?? []).join(cssRuleSeparator)
          const sharedIds = chunkSharedIconIds.get(chunk.fileName) ?? []
          if (!componentCss && !iconCss && sharedIds.length === 0) continue

          const { imports, call } = buildShadowRegistrationSnippet(
            chunk.fileName,
            chunk.fileName,
            componentCss,
            iconCss,
            sharedIds,
          )
          chunk.code = `${imports}${chunk.code}\n${call}\n`
        }

        this.emitFile({
          type: 'asset',
          fileName: CONTENT_HOST_STYLES_CHUNK,
          source: `globalThis.${HOST_STYLE_GLOBAL}=${JSON.stringify(contentHostCss)};\n`,
        })
        this.emitFile({
          type: 'asset',
          fileName: CONTENT_BOOTSTRAP_FILE,
          source: createContentScriptBootstrap(contentEntry.fileName),
        })
        this.emitFile({
          type: 'asset',
          fileName: OPTIONS_HOST_CSS_FILE,
          source: optionsHostCss,
        })

        // 入口首行静态导入基础与入口样式模块，保证所有业务模块求值前就绪且保持合法 ESM 语法。
        const contentEntryImports = [
          `import ${JSON.stringify(toRelativeImportPath(CONTENT_ENTRY_FILE, SHADOW_STYLES_CHUNK))};`,
          ...(hasContentEntryShadowStyles
            ? [
                `import ${JSON.stringify(toRelativeImportPath(CONTENT_ENTRY_FILE, CONTENT_SHADOW_STYLES_CHUNK))};`,
              ]
            : []),
          `import ${JSON.stringify(toRelativeImportPath(CONTENT_ENTRY_FILE, CONTENT_HOST_STYLES_CHUNK))};`,
        ]
        contentEntry.code = `${contentEntryImports.join('\n')}\n${contentEntry.code}`

        const optionsEntryImports = [
          `import ${JSON.stringify(toRelativeImportPath(OPTIONS_ENTRY_FILE, SHADOW_STYLES_CHUNK))};`,
          ...(hasOptionsEntryShadowStyles
            ? [
                `import ${JSON.stringify(toRelativeImportPath(OPTIONS_ENTRY_FILE, OPTIONS_SHADOW_STYLES_CHUNK))};`,
              ]
            : []),
        ]
        optionsEntry.code = `${optionsEntryImports.join('\n')}\n${optionsEntry.code}`

        const [, htmlAsset] = htmlEntry
        const htmlSource =
          typeof htmlAsset.source === 'string'
            ? htmlAsset.source
            : new TextDecoder().decode(htmlAsset.source)
        const hostLinkTag = '    <link rel="stylesheet" href="./host.css">'
        const stylesheetTagRE = /^[ \t]*<link\s[^>]*rel=["']stylesheet["'][^>]*>/im
        htmlAsset.source = stylesheetTagRE.test(htmlSource)
          ? htmlSource.replace(stylesheetTagRE, hostLinkTag)
          : htmlSource.replace('</head>', `${hostLinkTag}\n  </head>`)
      },
    },
  ]
}

// 补登记 locale 文件监听，确保开发模式下改动翻译文件时稳定触发重建。
export function watchLocaleFiles(): Plugin {
  const localesDir = r('src/_locales')
  return {
    name: 'watch-locale-files',
    apply: 'build',
    buildStart() {
      for (const fileName of readdirSync(localesDir).filter((name) => /\.ya?ml$/.test(name)))
        this.addWatchFile(r('src/_locales', fileName))
    },
  }
}
