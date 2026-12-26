# BewlyCat 开发指南

## 项目约定

- 页面注入入口是 `src/contentScripts/index.ts`，扩展配置见 `src/manifest.ts`，设置定义见 `src/logic/storage.ts`。
- 主界面位于 Shadow DOM 内。复用 `src/styles/variables.scss` 的变量，修改共享控件、浮层或视频页沉浸式样式前查阅[样式约定](docs/agent-style-guide.md)。
- 修改 `src/_locales/` 时保留键的结构、顺序和注释。设置文案遵循[设置术语表](docs/settings-glossary.md)。

## 验证

- 按需运行 `pnpm exec oxlint <文件>`、`pnpm exec oxfmt --check <文件>`、`pnpm lint` 或 `pnpm typecheck`。依赖或导出变化时考虑 `pnpm knip`。
- 页面调试和验证须用户明确授权，普通修复、审查或测试请求不包含页面授权。只用真实项目和运行环境，禁止临时 HTML、复刻页和模拟页。注意操作可能影响真实账号。
- 日常验证不做生产构建或打包。加载扩展时参考[贡献指南](docs/CONTRIBUTING-cmn_CN.md)，优先复用开发进程。`pnpm dev` 和 `pnpm dev-firefox` 启动时会清理对应的 `extension/` 或 `extension-firefox/` 及同名前缀的打包文件。

## Git 与 PR

- 仅审查时不改源码。提交、合并、推送须用户明确授权。不得覆盖用户改动或将其混入提交。
- PR 审查与集成以实际目标分支和 `merge-base` 为准。工作区有改动时用独立 worktree。按[PR 策略](.github/scripts/pr-policy-check.mjs)，PR 不得改动 `AGENTS.md` 或夹带本地测试文件和产物。
- 使用 Conventional Commits，冒号后写中文，有对应议题时附 `#<issue>`。合并使用 `merge: 合并 PR #<number> <标题>`。
- 保留 Git hooks，除非用户明确要求跳过。无需为提交或推送重复预跑 hooks 已包含的检查。
