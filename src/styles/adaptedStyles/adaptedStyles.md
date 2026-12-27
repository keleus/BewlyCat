# Adapted Styles

[English](adaptedStyles.md) | [简体中文](adaptedStyles-cmn_CN.md) | [繁體中文](adaptedStyles-cmn_TW.md) | [廣東話](adaptedStyles-jyut.md)

These styles adapt Bilibili's light-DOM pages to the BewlyCat theme, including theme colors, dark mode, layout, and page compatibility. Follow the shared [style guide](../../../docs/agent-style-guide.md) when changing common controls, overlays, or video-page styles.

[The style entry point](index.ts) imports `common/`, `shadowDom/` and `thirdParties/` eagerly. `setupStyles()` strips the locale segment from the URL before loading CSS from `pages/` on demand. When navigation overlaps a pending load, only the result for the current URL takes effect.

## Adding a page style

1. Declare the style key in `PageStyleKey` and import the SCSS file with `?inline` in `PAGE_STYLE_LOADERS`. Skip this step when reusing an existing style.
2. Match the URL in `setupStyles()` and call `await activatePage(['historyPage'], 'historyPage')`. The first argument lists the style keys to load. The remaining arguments name the page classes to add to the root element.
3. Include each new class in `PAGE_STYLE_CLASSES` so navigation can remove stale classes.

Scope selectors to the target page. This example uses rules from the [history page](pages/historyPage.scss).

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

Reuse the [shared variables](../variables.scss) and [host variables](../hostVariables.scss). The older history page uses `:not(foobar)` to increase specificity. For new rules, check the scope and loading order first. Reserve `!important` for cases where those adjustments are insufficient.

Switch between light and dark themes, then navigate away and back without reloading. Check the title in its normal and hovered states. Verify that the previous page's classes and styles are gone.
