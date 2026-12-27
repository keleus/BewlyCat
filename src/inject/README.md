# Page scripts

[The injection entry](index.ts) runs alongside Bilibili's own scripts. Use it for page hooks, native player integration and page-level request handling. [The inject build](../../vite.config.inject.ts) bundles this entry as `inject.global.js`.

[The manifest](../manifest.ts) registers the bundle in the `MAIN` world at `document_start` for every frame that matches its URL rules. Check the exclusions too. Some frames, such as the creator center navigation frame, have a separate content-script entry.

[The content script](../contentScripts/index.ts) owns the Bewly UI and Shadow DOM and has access to extension APIs and settings. Keep `webextension-polyfill` and extension storage access there. In the page world, `localStorage` belongs to the site. Use the existing `window.postMessage` message types to communicate between the two contexts.

When extending page support, verify the manifest match, the page hook and the decision to mount UI separately. A share or voting frame on the same host as the feed must remain usable without an extra toolbar. See [page and frame checks (Chinese)](../../docs/lessons-learned.md#页面与路由).
