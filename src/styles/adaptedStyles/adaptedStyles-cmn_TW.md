# 頁面適配樣式

[English](adaptedStyles.md) | [簡體中文](adaptedStyles-cmn_CN.md) | [繁體中文](adaptedStyles-cmn_TW.md) | [廣東話](adaptedStyles-jyut.md)

這些樣式用於將 Bilibili 頁面（Light DOM）適配到 BewlyCat 主題，包括主題色、深色模式、版面和頁面相容性。修改共用控制項、浮層或影片頁樣式時，請遵循[樣式約定](../../../docs/agent-style-guide.md)。

[樣式入口](index.ts)會預先匯入 `common/`、`shadowDom/` 和 `thirdParties/`。`setupStyles()` 移除網址中的語言路徑片段後，會依需要載入 `pages/` 下的 CSS。站內導覽時，只有仍符合目前網址的載入結果才會生效。

## 新增頁面樣式

1. 在 `PageStyleKey` 中宣告樣式鍵，並在 `PAGE_STYLE_LOADERS` 中以 `?inline` 匯入對應的 SCSS 檔案。沿用現有樣式時可略過這一步。
2. 在 `setupStyles()` 中比對頁面網址，呼叫 `await activatePage(['historyPage'], 'historyPage')`。第一個參數列出要載入的樣式鍵，後續參數是根元素上的頁面類別名稱。
3. 將新增的類別名稱加入 `PAGE_STYLE_CLASSES`，讓站內導覽時能移除舊類別。

將選取器限制在目標頁面內。以下範例節錄自[觀看記錄頁樣式](pages/historyPage.scss)。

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

優先沿用[共用變數](../variables.scss)與[宿主頁面變數](../hostVariables.scss)。範例沿用舊版觀看記錄頁的 `:not(foobar)` 來提高選取器優先度。新增規則時先檢查作用範圍及載入順序，最後才考慮 `!important`。

切換淺色與深色主題，再透過站內導覽離開並返回。檢查標題在一般狀態及滑鼠停留時的顏色，確認舊頁面的類別及樣式沒有殘留。
