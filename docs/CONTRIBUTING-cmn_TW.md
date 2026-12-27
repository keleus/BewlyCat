# 貢獻指南

[English](/docs/CONTRIBUTING.md) | [官話 - 簡體中文](/docs/CONTRIBUTING-cmn_CN.md) | [官話 - 繁體中文](/docs/CONTRIBUTING-cmn_TW.md)

## 設定開發環境

專案使用 [Vite](https://vitejs.dev/)。請安裝 [Node.js](https://nodejs.org/) 和 [pnpm](https://pnpm.io/)。pnpm 版本以 [package.json](../package.json) 中的 `packageManager` 為準。

## 開發與建置專案

開發與建置指令會把擴充功能檔案輸出到對應資料夾，並在啟動前清理該資料夾及相同前綴的檔案：

- `pnpm dev` 會清理 `extension/` 和 `extension.*`，然後監聽 Chromium/Edge 建置。
- `pnpm dev-firefox` 會清理 `extension-firefox/` 和 `extension-firefox.*`，然後監聽 Firefox 建置。
- `pnpm build` 和 `pnpm build-firefox` 也會在生產建置前執行對應清理。

若已有對應的開發程序，可直接沿用。啟動新程序前，請先把要保留的檔案移出清理範圍。

### 開發（Chrome 或 Edge）

#### 使用 `web-ext` 啟動

在第一個終端機啟動監聽器，等首次建置完成後，再到第二個終端機啟動瀏覽器。

```bash
# 建立 web-ext 使用的本機設定檔目錄，保留登入狀態
mkdir -p chromium-web-ext-profile

# 終端機 1：安裝依賴並啟動監聽器
pnpm install
pnpm dev

# 終端機 2：使用 extension/ 啟動 Chromium
pnpm start:chromium
```

`pnpm start:chromium` 使用 `extension/` 資料夾，並開啟 `https://www.bilibili.com/`。修改原始碼後，等待監聽器重新建置，在瀏覽器中重新載入擴充功能，再重新整理頁面。

#### 手動載入生成資料夾

1. 安裝依賴，並在終端機中執行 `pnpm dev`。
2. 在 Chrome 開啟 `chrome://extensions/`，或在 Edge 開啟 `edge://extensions/`。
3. 開啟「開發人員模式」，選擇「載入解壓縮」。
4. 選擇生成的 `extension/` 資料夾。

修改後，在瀏覽器擴充功能管理頁重新載入擴充功能，並重新整理 Bilibili 頁面。

#### 建置（Chrome 或 Edge）

```bash
pnpm build
```

生產建置會先清理 `extension/` 和 `extension.*`，再將結果寫入 `extension/`。

### 開發（Firefox）

#### 使用 `web-ext` 啟動

在第一個終端機啟動監聽器，等首次建置完成後，再到第二個終端機啟動瀏覽器。

```bash
# 建立 web-ext 使用的本機設定檔目錄，保留登入狀態
mkdir -p firefox-web-ext-profile

# 終端機 1：安裝依賴並啟動監聽器
pnpm install
pnpm dev-firefox

# 終端機 2：使用 extension-firefox/ 啟動 Firefox
pnpm start:firefox
```

`pnpm start:firefox` 使用 `extension-firefox/` 資料夾，並開啟 `https://www.bilibili.com/`。修改原始碼後，等待監聽器重新建置，在 Firefox 中重新載入臨時擴充功能，再重新整理頁面。

#### 手動載入生成資料夾

1. 安裝依賴，並在終端機中執行 `pnpm dev-firefox`。
2. 在 Firefox 開啟 `about:debugging#/runtime/this-firefox`。
3. 選擇「載入臨時附加元件…」，然後選擇 `extension-firefox/manifest.json`。

修改後，在除錯頁面重新載入臨時擴充功能，並重新整理 Bilibili 頁面。

#### 建置（Firefox）

```bash
pnpm build-firefox
```

生產建置會先清理 `extension-firefox/` 和 `extension-firefox.*`，再將結果寫入 `extension-firefox/`。

## 貢獻

### 修正問題時

先重現問題，再選一個應維持原樣的相關操作。例如修正點選刪除按鈕誤開抽屜的問題時，也要確認點選標題仍能開啟影片。更多情境請參考[回歸檢查要點](lessons-learned.md)。

可以用 `git log --follow -p -- src/components/ALink.vue` 這類指令追查檔案的修改與還原紀錄。驗證時記錄操作順序、預期結果、實際結果及未涵蓋的範圍。若入口或行為改變，請一併更新相關說明。

### 分支

預設分支是 `main`。先確認 Pull Request 的目標分支，再從該分支建立主題分支。[CI](../.github/workflows/ci.yml) 會檢查推送至 `main`、`dev` 的提交，以及以這兩個分支為目標的 Pull Request。若只修改了 `docs/` 等忽略路徑中的檔案，CI 會略過該次檢查。

### Commit 規範

請使用 [Conventional Commits](https://www.conventionalcommits.org/zh-hant/v1.0.0/)，冒號後寫中文，例如 `fix(ui): 修復浮窗樣式 #123`。

- `feat`：新功能
- `fix`：錯誤修復
- `docs`：文件更新
- `style`：不影響程式碼含義的更改（空白、格式、缺少分號等）
- `refactor`：程式碼重構
- `test`：新增或更新測試
- `build`：建置或打包變更
- `chore`：其他工具鏈或維護變更
- `perf`：效能改進
- `ci`：持續整合／交付變更

可視需要加上 scope 和 footer。有對應議題時附上 `#<issue-number>`。

### I18n

- 請手動維護 `src/_locales/` 下的檔案，保留鍵的結構、順序、預留位置和註解。設定術語請參考[設定術語表](settings-glossary.md)。
- 如果不熟悉目標語言，可以參考現有翻譯，並在 Pull Request 中說明需要複核的語言。
- 不要使用 i18n Ally 或其他擴充套件來重排或維護語系檔案。
