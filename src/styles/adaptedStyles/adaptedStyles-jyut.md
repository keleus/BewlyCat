# 頁面適配樣式

[English](adaptedStyles.md) | [簡體中文](adaptedStyles-cmn_CN.md) | [繁體中文](adaptedStyles-cmn_TW.md) | [廣東話](adaptedStyles-jyut.md)

呢啲樣式係用嚟將 Bilibili 頁面（Light DOM）配合 BewlyCat 嘅主題，包括主題色、深色模式、版面同埋頁面相容性。改共用控制項、浮層或者影片頁樣式嗰陣，請跟返[樣式約定](../../../docs/agent-style-guide.md)。

[樣式入口](index.ts)會預先匯入 `common/`、`shadowDom/` 同 `thirdParties/`。`setupStyles()` 會先移除網址入面嘅語言路徑，再按需要載入 `pages/` 入面嘅 CSS。喺站內轉頁嗰陣，淨係同而家個網址吻合嘅載入結果先會生效。

## 加入頁面樣式

1. 喺 `PageStyleKey` 加入樣式鍵，再喺 `PAGE_STYLE_LOADERS` 用 `?inline` 匯入對應嘅 SCSS 檔案。沿用現有樣式就可以跳過呢一步。
2. 喺 `setupStyles()` 比對頁面網址，呼叫 `await activatePage(['historyPage'], 'historyPage')`。第一個參數列出要載入嘅樣式鍵，之後嘅參數係根元素上面嘅頁面類別名。
3. 將新嘅類別名加落 `PAGE_STYLE_CLASSES`，等轉頁嗰陣可以移除舊類別。

將選取器限制喺目標頁面入面。以下例子嚟自[觀看記錄頁樣式](pages/historyPage.scss)。

```scss
.bewly-design.historyPage {
  :not(foobar) .history-list .r-info .title:hover {
    color: var(--bew-theme-color);
  }

  &.dark .history-list .r-info .title {
    color: var(--bew-text-1);
  }
}
```

優先用返[共用變數](../variables.scss)同[宿主頁面變數](../hostVariables.scss)。例子沿用舊版觀看記錄頁嘅 `:not(foobar)` 去提高選取器優先度。加規則嗰陣先檢查作用範圍同載入次序，最後先考慮 `!important`。

切換淺色同深色主題，再喺站內轉去另一頁然後返嚟。檢查標題平時同滑鼠停留嗰陣嘅顏色，確認冇留低上一頁嘅類別同樣式。
