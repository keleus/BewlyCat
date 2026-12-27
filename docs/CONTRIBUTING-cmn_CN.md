# 贡献指南

[English](/docs/CONTRIBUTING.md) | [官话 - 简体中文](/docs/CONTRIBUTING-cmn_CN.md) | [官話 - 繁體中文](/docs/CONTRIBUTING-cmn_TW.md)

## 设置开发环境

项目使用 [Vite](https://vitejs.dev/)。请安装 [Node.js](https://nodejs.org/) 和 [pnpm](https://pnpm.io/)。pnpm 版本以 [package.json](../package.json) 中的 `packageManager` 为准。

## 开发和构建项目

开发和构建命令会把扩展文件生成到对应目录，并在启动前清理该目录及同名前缀的文件：

- `pnpm dev` 会清理 `extension/` 和 `extension.*`，然后监听 Chromium/Edge 构建。
- `pnpm dev-firefox` 会清理 `extension-firefox/` 和 `extension-firefox.*`，然后监听 Firefox 构建。
- `pnpm build` 和 `pnpm build-firefox` 也会在生产构建前执行对应清理。

如果已有对应的开发进程，可直接复用。启动新进程前，先把要保留的文件移出清理范围。

### 开发（Chrome 或 Edge）

#### 使用 `web-ext` 启动

在第一个终端启动监听器，等首次构建完成后再在第二个终端启动浏览器。

```bash
# 创建 web-ext 使用的本地配置目录，保留登录状态
mkdir -p chromium-web-ext-profile

# 终端 1：安装依赖并启动监听器
pnpm install
pnpm dev

# 终端 2：使用 extension/ 启动 Chromium
pnpm start:chromium
```

`pnpm start:chromium` 使用 `extension/` 目录，并打开 `https://www.bilibili.com/`。修改源码后，等待监听器重新构建，在浏览器中重新加载扩展，再刷新页面。

#### 手动加载生成目录

1. 安装依赖，并在终端中运行 `pnpm dev`。
2. 在 Chrome 中打开 `chrome://extensions/`，或在 Edge 中打开 `edge://extensions/`。
3. 打开「开发者模式」，选择「加载已解压的扩展程序」。
4. 选择生成的 `extension/` 目录。

修改后，在浏览器扩展管理页重新加载扩展，并刷新 Bilibili 页面。

#### 构建（Chrome 或 Edge）

```bash
pnpm build
```

生产构建会先清理 `extension/` 和 `extension.*`，再将结果写入 `extension/`。

### 开发（Firefox）

#### 使用 `web-ext` 启动

在第一个终端启动监听器，等首次构建完成后再在第二个终端启动浏览器。

```bash
# 创建 web-ext 使用的本地配置目录，保留登录状态
mkdir -p firefox-web-ext-profile

# 终端 1：安装依赖并启动监听器
pnpm install
pnpm dev-firefox

# 终端 2：使用 extension-firefox/ 启动 Firefox
pnpm start:firefox
```

`pnpm start:firefox` 使用 `extension-firefox/` 目录，并打开 `https://www.bilibili.com/`。修改源码后，等待监听器重新构建，在 Firefox 中重新加载临时扩展，再刷新页面。

#### 手动加载生成目录

1. 安装依赖，并在终端中运行 `pnpm dev-firefox`。
2. 在 Firefox 中打开 `about:debugging#/runtime/this-firefox`。
3. 选择「临时加载附加组件…」，然后选择 `extension-firefox/manifest.json`。

修改后，在调试页面重新加载临时扩展，并刷新 Bilibili 页面。

#### 构建（Firefox）

```bash
pnpm build-firefox
```

生产构建会先清理 `extension-firefox/` 和 `extension-firefox.*`，再将结果写入 `extension-firefox/`。

## 贡献

### 修复问题时

先复现问题，再选一个应保持原样的相邻操作。比如修复点击删除按钮误开抽屉时，也要检查点击标题仍能打开视频。更多场景见[回归检查要点](lessons-learned.md)。

用 `git log --follow -p -- src/components/ALink.vue` 这样的命令追查文件的修改和回退。验证时记录操作顺序、预期、实际结果和未覆盖的范围。若入口或行为改变，同步更新相关说明。

### 分支

默认分支是 `main`。先确认 Pull Request 的目标分支，再从该分支创建主题分支。[CI](../.github/workflows/ci.yml) 检查推送到 `main`、`dev` 的提交和以这两个分支为目标的 Pull Request。若只修改了 `docs/` 等被忽略的路径，CI 会跳过该次检查。

### Commit 规范

请使用 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/v1.0.0/)，冒号后写中文，例如 `fix(ui): 修复浮窗样式 #123`。

- `feat`：新功能
- `fix`：Bug 修复
- `docs`：文档更新
- `style`：不影响代码含义的更改（空格、格式、缺少分号等）
- `refactor`：代码重构
- `test`：添加或更新测试
- `build`：构建或打包变更
- `chore`：其他工具链或维护变更
- `perf`：性能改进
- `ci`：持续集成/交付变更

可按需填写 scope 和 footer。有对应议题时附上 `#<issue-number>`。

### I18n

- 请手动维护 `src/_locales/` 下的文件，保留键的结构、顺序、占位符和注释。设置术语请参考[设置术语表](settings-glossary.md)。
- 如果不熟悉目标语言，可以参考已有翻译，并在 Pull Request 中说明需要复核的语言。
- 不要使用 i18n Ally 或其他扩展来重排或维护语言文件。
