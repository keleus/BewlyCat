# Contribution Guide

[English](/docs/CONTRIBUTING.md) | [官话 - 简体中文](/docs/CONTRIBUTING-cmn_CN.md) | [官話 - 繁體中文](/docs/CONTRIBUTING-cmn_TW.md)

## Setting up the Development Environment

This project uses [Vite](https://vitejs.dev/). Install [Node.js](https://nodejs.org/) and the version of [pnpm](https://pnpm.io/) specified by `packageManager` in [package.json](../package.json).

## Developing and Building the Project

The development and build commands generate extension files in the corresponding output directory. They clear that directory and files with the same prefix before starting:

- `pnpm dev` clears `extension/` and `extension.*`, then watches the Chromium/Edge build.
- `pnpm dev-firefox` clears `extension-firefox/` and `extension-firefox.*`, then watches the Firefox build.
- `pnpm build` and `pnpm build-firefox` perform the same cleanup before their production builds.

Reuse a running watcher for the same browser if possible. Before starting a new one, move any files you want to keep out of the paths listed above.

### Development (Chrome or Edge)

#### Launch with `web-ext`

Start the watcher in one terminal. Wait for the first build to finish before starting the browser in the second terminal.

```bash
# Create the local web-ext profile directory to keep your login between runs
mkdir -p chromium-web-ext-profile

# Terminal 1: install dependencies and start the watcher
pnpm install
pnpm dev

# Terminal 2: launch Chromium with extension/ loaded
pnpm start:chromium
```

`pnpm start:chromium` uses the `extension/` directory and opens `https://www.bilibili.com/`. After a source change, let the watcher rebuild, reload the extension in the browser, and refresh the page.

#### Load the generated directory manually

1. Install dependencies and run `pnpm dev` in a terminal.
2. Open `chrome://extensions/` in Chrome or `edge://extensions/` in Edge.
3. Enable Developer mode and choose **Load unpacked**.
4. Select the generated `extension/` directory.

After a change, reload the extension from the browser's extensions page and refresh the Bilibili page.

#### Build (Chrome or Edge)

```bash
pnpm build
```

The production build is written to `extension/` after the `extension/` and `extension.*` cleanup.

### Development (Firefox)

#### Launch with `web-ext`

Start the watcher in one terminal. Wait for the first build to finish before starting the browser in the second terminal.

```bash
# Create the local web-ext profile directory to keep your login between runs
mkdir -p firefox-web-ext-profile

# Terminal 1: install dependencies and start the watcher
pnpm install
pnpm dev-firefox

# Terminal 2: launch Firefox with extension-firefox/ loaded
pnpm start:firefox
```

`pnpm start:firefox` uses the `extension-firefox/` directory and opens `https://www.bilibili.com/`. After a source change, let the watcher rebuild, reload the temporary add-on, and refresh the page.

#### Load the generated directory manually

1. Install dependencies and run `pnpm dev-firefox` in a terminal.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Choose **Load Temporary Add-on...** and select `extension-firefox/manifest.json`.

After a change, reload the temporary add-on from the debugging page and refresh the Bilibili page.

#### Build (Firefox)

```bash
pnpm build-firefox
```

The production build is written to `extension-firefox/` after the `extension-firefox/` and `extension-firefox.*` cleanup.

## Contribution

### Fixing a bug

Reproduce the problem and choose one related action that should keep working. For example, if clicking Delete opens the drawer, verify that clicking the title still opens the video after the fix. See the [regression checklist (Chinese)](lessons-learned.md) for more cases.

Use a command such as `git log --follow -p -- src/components/ALink.vue` to trace earlier changes and reverts. Document the steps, expected and actual results, and anything you could not check. Update the relevant instructions if a control moves or its behavior changes.

### Branches

The default branch is `main`. Confirm the target branch of your pull request and create a topic branch from it. [CI](../.github/workflows/ci.yml) runs on pushes and pull requests targeting `main` or `dev`. It skips changes confined to ignored paths such as `docs/`.

### Commit Convention

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/). Write the description in Chinese, as in `fix(ui): 修复浮窗样式 #123`.

- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation update
- `style`: Changes that do not affect code meaning (whitespace, formatting, missing semicolons, etc.)
- `refactor`: Code refactoring
- `test`: Add or update tests
- `build`: Build or packaging changes
- `chore`: Other tooling or maintenance changes
- `perf`: Performance improvement
- `ci`: Continuous integration/delivery changes

Use a scope or footer when helpful. Include `#<issue-number>` when applicable.

### I18n

- Maintain the files under `src/_locales/` manually. Preserve the key structure, order, placeholders, and comments. Use the [settings glossary](settings-glossary.md) for setting terminology.
- If you are not familiar with a target language, use an existing translation as a reference and state which language needs review in the pull request.
- Do not use i18n Ally or another extension to reorder or maintain the locale files.
