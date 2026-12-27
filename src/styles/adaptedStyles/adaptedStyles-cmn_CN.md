# 页面适配样式

[English](adaptedStyles.md) | [简体中文](adaptedStyles-cmn_CN.md) | [繁體中文](adaptedStyles-cmn_TW.md) | [廣東話](adaptedStyles-jyut.md)

这些样式用于将 Bilibili 的页面（Light DOM）适配到 BewlyCat 主题，包括主题色、暗色模式、布局和页面兼容性。修改共享控件、浮层或视频页样式时，请遵循[样式约定](../../../docs/agent-style-guide.md)。

[样式入口](index.ts)预先导入 `common/`、`shadowDom/` 和 `thirdParties/`。`setupStyles()` 去掉 URL 中的语言路径段后，按需加载 `pages/` 下的 CSS。站内导航时，只有仍与当前地址匹配的加载结果才会生效。

## 新增页面样式

1. 在 `PageStyleKey` 中声明样式键，在 `PAGE_STYLE_LOADERS` 中用 `?inline` 导入对应的 SCSS 文件。复用已有样式时可跳过这一步。
2. 在 `setupStyles()` 中匹配页面地址，调用 `await activatePage(['historyPage'], 'historyPage')`。第一个参数列出要加载的样式键，后续参数是根元素上的页面类名。
3. 将新增的类名加入 `PAGE_STYLE_CLASSES`，让导航时能移除旧类名。

将选择器限制在目标页面内。以下示例节选自[历史页样式](pages/historyPage.scss)。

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

优先复用[通用变量](../variables.scss)与[宿主页面变量](../hostVariables.scss)。样例沿用旧版历史页的 `:not(foobar)` 来提高选择器优先级。新增规则先检查作用范围和加载顺序，最后再考虑 `!important`。

切换明暗主题，再通过站内导航离开并返回。检查标题的常态和悬停颜色，确认旧页面类及样式没有残留。
